const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createService, seal, open, loadDeliveryWorkbook } = require('../sharepoint-delivery.js');
const ExcelJS = require('../vendor-exceljs.js');
const config = { ...require('../sharepoint-delivery.config.example.json'), fileId: 'test-file' };
const key = 'chave-ficticia-de-teste-com-mais-de-32-caracteres';
async function fixture(storage = new Map()) {
  let time = Date.UTC(2026, 11, 14, 12), version = 1, mode = '', calls = [], cachePlugin, deserialize = '';
  const identity = {
    getTokenCache: () => ({ getAllAccounts: async () => [{ tenantId: config.tenantId }], deserialize: value => { deserialize = value; } }),
    acquireTokenSilent: async () => {
      if (mode === 'token-network') throw Object.assign(Error('TOKEN-FICTICIO'), { errorCode: 'post_request_failed' });
      return { accessToken: 'TOKEN-FICTICIO' };
    },
    getAuthCodeUrl: async options => 'https://login.microsoftonline.com/test?state=' + options.state,
    acquireTokenByCode: async () => {
      await cachePlugin.afterCacheAccess({ cacheHasChanged: true, tokenCache: { serialize: () => 'CREDENCIAL-FICTICIA' } });
      return { account: { tenantId: config.tenantId } };
    }
  };
  const make = () => createService({ config, key, now: () => time,
    load: async name => storage.get(name), save: async (name, data) => { storage.set(name, JSON.parse(JSON.stringify(data))); },
    createIdentity: plugin => { cachePlugin = plugin; return identity; },
    fetch: async (url, options) => {
      calls.push({ url: String(url), options });
      if (mode === 'network') throw Error('TOKEN-FICTICIO detalhe privado');
      if (mode === '429') return new Response('{}', { status: 429, headers: { 'retry-after': '120' } });
      if (mode === '401') return new Response('{}', { status: 401 });
      if (String(url).includes('sharepoint.com/download')) return new Response('bytes');
      if (String(url).endsWith('/content')) return mode === 'redirect'
        ? new Response(null, { status: 302, headers: { location: 'https://' + config.host + '/download' } })
        : mode === 'foreign' ? new Response(null, { status: 302, headers: { location: 'https://foreign.example/download' } }) : new Response('bytes');
      return new Response(JSON.stringify({ name: config.fileName, eTag: String(version), webUrl: 'https://' + config.host + '/book', lastModifiedDateTime: new Date(time).toISOString() }));
    },
    parseWorkbook: async () => {
      const book = new ExcelJS.Workbook(); book.addWorksheet(config.sheet).addRows(mode === 'bad-sheet' ? [['Nome'], ['X']] : [['Pedidos'], [version === 1 ? '000001' : '1 / 2']]); return book;
    }
  });
  const service = make();
  return { service, storage, make, advance: () => { time += 121000; }, mode: value => { mode = value; }, version: value => { version = value; }, calls: () => calls, decoded: () => deserialize };
}
test('compartilha consultas, respeita intervalo, reaproveita eTag e omite lista inalterada da resposta', async () => {
  const f = await fixture(); await Promise.all([f.service.synchronize(), f.service.synchronize()]);
  assert.equal(f.calls().length, 2);
  const state = await f.service.state(); assert.deepEqual(state.pedidos, ['1']);
  assert.equal((await f.service.state({ since: state.version })).pedidos, undefined);
  await f.service.synchronize(); assert.equal(f.calls().length, 2);
  await f.service.synchronize({ manual: true }); assert.equal(f.calls().length, 3);
});
test('nova leitura substitui a anterior e preserva a última válida em falha ou cabeçalho inválido', async () => {
  const f = await fixture(); await f.service.synchronize();
  const before = await f.service.state();
  for (const mode of ['network', 'bad-sheet']) {
    f.advance(); f.version(2); f.mode(mode); await assert.rejects(f.service.synchronize());
    const state = await f.service.state(); assert.equal(state.version, before.version); assert.equal(state.lastSuccess, before.lastSuccess);
    assert(!state.lastError.includes('TOKEN-FICTICIO')); assert.equal(state.ready, true);
  }
  f.advance(); f.mode(''); await f.service.synchronize(); assert.deepEqual((await f.service.state()).pedidos, ['1', '2']);
});
test('última posição sobrevive a reinício e não se mistura com outra configuração', async () => {
  const f = await fixture(); await f.service.synchronize();
  assert.deepEqual((await f.make().state()).pedidos, ['1']);
  const other = createService({ config: { ...config, fileId: 'other' }, key, load: async name => f.storage.get(name), save: async () => {}, createIdentity: () => ({ getTokenCache: () => ({ getAllAccounts: async () => [] }) }) });
  assert.equal((await other.state()).ready, false);
});
test('Retry-After também bloqueia tentativas manuais até o prazo solicitado', async () => {
  const f = await fixture(); f.mode('429'); await assert.rejects(f.service.synchronize(), /pausa/);
  const calls = f.calls().length; await f.service.synchronize({ manual: true }); assert.equal(f.calls().length, calls);
  f.advance(); f.mode(''); await f.service.synchronize(); assert.equal((await f.service.state()).ready, true);
});
test('download não recebe token Microsoft e recusa redirecionamento para outra origem', async () => {
  const f = await fixture(); f.mode('redirect'); await f.service.synchronize();
  const download = f.calls().find(value => value.url.includes('/download')); assert.equal(download.options.headers, undefined);
  f.advance(); f.version(2); f.mode('foreign'); await assert.rejects(f.service.synchronize(), /endereço de download/);
  assert.equal((await f.service.state()).pedidos.length, 1);
});
test('autorização exige estado, prazo e sessão corretos e persiste credencial cifrada', async () => {
  const f = await fixture(); const url = new URL(await f.service.connect('session-a')), state = url.searchParams.get('state');
  await assert.rejects(f.service.callback(new URLSearchParams({ state, code: 'code' }), 'session-b'), /expirou/);
  const valid = new URL(await f.service.connect('session-a')).searchParams.get('state');
  await f.service.callback(new URLSearchParams({ state: valid, code: 'code' }), 'session-a');
  assert(!JSON.stringify([...f.storage.values()]).includes('CREDENCIAL-FICTICIA'));
  await f.make().state(); assert.equal(f.decoded(), 'CREDENCIAL-FICTICIA');
});
test('cache cifrado recusa chave ou contexto diferentes', () => {
  const encrypted = seal('conteudo', key, 'context'); assert.equal(open(encrypted, key, 'context'), 'conteudo');
  assert.throws(() => open(encrypted, key + 'x', 'context')); assert.throws(() => open(encrypted, key, 'other'));
});

test('falha transitória conserva a conexão e erro de autorização permite reconectar sem perder a posição', async () => {
  const f = await fixture(); await f.service.synchronize();
  f.advance(); f.mode('token-network'); await assert.rejects(f.service.synchronize());
  assert.equal((await f.service.state()).connected, true);
  f.advance(); f.mode('401'); await assert.rejects(f.service.synchronize());
  const state = await f.service.state(); assert.equal(state.connected, false); assert.equal(state.ready, true);
});

test('autorização válida volta ao painel mesmo quando a planilha está temporariamente inválida', async () => {
  const f = await fixture(); f.mode('bad-sheet');
  const state = new URL(await f.service.connect('session-a')).searchParams.get('state');
  await f.service.callback(new URLSearchParams({ state, code: 'code' }), 'session-a');
  const result = await f.service.state(); assert.equal(result.connected, true); assert.equal(result.ready, false); assert(result.lastError);
});
test('desabilitado ou mal configurado não faz consultas externas nem revela detalhes privados', async () => {
  const disabled = createService({ fetch: () => { throw Error('não deve consultar'); } });
  assert.equal((await disabled.state()).configured, false); await disabled.synchronize();
  const invalid = createService({ config: { ...config, warehouse: 'RJ' }, key });
  const state = await invalid.state(); assert.equal(state.ready, false); assert.match(state.lastError, /Cambuci/);
});

test('tabela com filtro inconsistente não impede ler os pedidos e não altera o arquivo original', async () => {
  const JSZip = require('../vendor-jszip.js'), { parseDelivery } = require('../experiments/sharepoint-local/delivery.cjs');
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet(config.sheet);
  sheet.addTable({ name: 'Entrega', ref: 'A1', headerRow: true, columns: [{ name: 'Pedidos', filterButton: true }], rows: [['000001'], ['2']] });
  const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
  const tablePath = Object.keys(zip.files).find(name => /^xl\/tables\/.*\.xml$/.test(name)); assert(tablePath);
  const xml = await zip.file(tablePath).async('string');
  zip.file(tablePath, xml.replace('</autoFilter>', '<filterColumn colId="1" hiddenButton="0"/></autoFilter>'));
  const bytes = await zip.generateAsync({ type: 'nodebuffer' }), before = Buffer.from(bytes);
  await assert.rejects(new ExcelJS.Workbook().xlsx.load(bytes), /filterButton/);
  const parsed = parseDelivery(await loadDeliveryWorkbook(bytes), config.sheet);
  assert.deepEqual([...parsed.orders.keys()], ['1', '2']); assert.deepEqual(bytes, before);
});
