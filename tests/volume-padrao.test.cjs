// Volume não preenchido = 1 (padrão), em todo lugar onde o volume é lido; volume realmente preenchido nunca muda; arquivo antigo não é reescrito.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Vol = require('../volume-padrao.js');

const RAIZ = path.join(__dirname, '..');
const hojeSP = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format(new Date());

test('Vol.volume: vazio, null, undefined, "", "  ", 0, "abc", negativo e booleano valem 1; número de verdade fica como está', () => {
  for (const v of [undefined, null, '', '  ', 0, '0', 'abc', -2, NaN, true, false, {}, []]) assert.equal(Vol.volume(v), 1, 'valor ' + JSON.stringify(v));
  for (const [v, esperado] of [[5, 5], ['5', 5], [' 7 ', 7], [2, 2], [3, 3], [10, 10], ['2,0', 2], [999, 999]]) assert.equal(Vol.volume(v), esperado, 'valor ' + JSON.stringify(v));
  assert.equal(Vol.PADRAO, 1);
  assert.equal(Vol.informado(5), true); assert.equal(Vol.informado(0), false); assert.equal(Vol.informado('abc'), false); assert.equal(Vol.informado(null), false);
});

test('Vol.entradaComVolume / automatico: marca "volumeAuto" só quando o volume foi defaultado; não altera o original', () => {
  const orig = { pedido: '1', volumes: null };
  const v = Vol.entradaComVolume(orig);
  assert.deepEqual([v.volumes, v.volumeAuto], [1, true]); assert.equal(orig.volumes, null, 'objeto original intacto'); assert.equal('volumeAuto' in orig, false);
  for (const x of [undefined, '', '  ', 0, 'abc']) { const r = Vol.entradaComVolume({ volumes: x }); assert.deepEqual([r.volumes, r.volumeAuto], [1, true], JSON.stringify(x)); }
  for (const n of [2, 3, 5, 10]) { const r = Vol.entradaComVolume({ volumes: n }); assert.deepEqual([r.volumes, r.volumeAuto], [n, false]); }
  assert.equal(Vol.automatico({ volumes: 4, volumeAuto: true }), true, 'a marca gravada pelo servidor vale');
  assert.equal(Vol.entradaComVolume(null), null);
});

const SEMENTE = [ // [pedido, volumes guardado no arquivo antigo] (o campo some quando "undefined")
  ['950001', undefined], ['950002', null], ['950003', ''], ['950004', '  '], ['950005', 0], ['950006', 'abc'], ['950007', 5], ['950008', 2]];
// soma esperada: seis pedidos sem volume (1 cada) + 5 + 2
const TOTAL_ESPERADO = 6 + 5 + 2;

async function subir() {
  const hoje = hojeSP(), agora = new Date().toISOString();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-volpad-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
  const entries = SEMENTE.map(([ped, vol], i) => {
    const e = { id: 'rx_' + ped, pedido: ped, recebidoPorUsuario: 'u', recebidoPorNome: 'U', recebidoEm: new Date(Date.now() - (20 - i) * 60000).toISOString(), semDadoSC9: false, info: { armazem: 'Cambuci', cliente: 'CLIENTE ' + ped, transportadora: i < 6 ? 'Retira 02' : 'Brasil', nf: '8' + ped.slice(-3) } };
    if (vol !== undefined) e.volumes = vol;
    return e;
  });
  const arq = path.join(dir, 'data', 'recebimento-exp-' + hoje + '.json');
  fs.writeFileSync(arq, JSON.stringify({ dia: hoje, versao: 1, entries, removidos: [] }));
  const original = fs.readFileSync(arq, 'utf8');
  fs.writeFileSync(path.join(dir, 'data', 'pedidos-indice.json'), JSON.stringify({ savedAt: agora, nomes: {}, pedidos: {} }));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port, hdr = { 'Content-Type': 'application/json', 'X-Sc9-App': '1' };
  const login = await fetch(base + '/api/login', { method: 'POST', headers: hdr, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
  const ck = login.headers.get('set-cookie').split(';')[0];
  const api = async (rota, corpo) => { const r = await fetch(base + rota, { method: corpo ? 'POST' : 'GET', headers: { ...hdr, Cookie: ck }, body: corpo ? JSON.stringify(corpo) : undefined }); const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) { /* texto */ } return { status: r.status, json: j, texto: t }; };
  return { server, api, hoje, arq, original, base };
}

test('registro antigo sem volume: na leitura vale 1 em planilha, totais, por transportadora e Fechamento; o arquivo não é reescrito', async () => {
  const { server, api, hoje, arq, original } = await subir();
  try {
    const pl = (await api('/api/expedicao/planilha?dia=' + hoje)).json;
    const porPedido = Object.fromEntries(pl.linhas.map((l) => [l.pedido, l]));
    assert.deepEqual(SEMENTE.map(([p]) => porPedido[p].volumes), [1, 1, 1, 1, 1, 1, 5, 2]);
    assert.deepEqual(SEMENTE.map(([p]) => porPedido[p].volumeAuto), [true, true, true, true, true, true, false, false], 'só os não preenchidos levam a marca');
    assert.equal(pl.totais.volumes, TOTAL_ESPERADO, 'totais somam o 1 automático');
    assert.equal(pl.totalDia.volumes, TOTAL_ESPERADO, 'o chip "volumes" do topo é a mesma soma');
    assert.equal(pl.totalDia.volumesPadrao, 6);
    assert.deepEqual(pl.totalDia.porTransportadora.map((g) => [g.nome, g.pedidos, g.volumes]), [['Retira 02', 6, 6], ['Brasil', 2, 7]]);
    assert.equal(pl.transportadoras.find((t) => t.nome === 'Retira 02').volumes, 6);
    // Fechamento do dia
    const f = await api('/api/recebimento/fechamento?dia=' + hoje); assert.equal(f.status, 200, f.texto);
    assert.equal(f.json.totais.volumes, TOTAL_ESPERADO); assert.equal(f.json.totais.semVolume, 6);
    // nada foi reescrito só por ler
    assert.equal(fs.readFileSync(arq, 'utf8'), original, 'o arquivo antigo continua byte a byte igual');
  } finally { await new Promise((r) => server.close(r)); }
});

test('lista impressa: pedidos sem volume saem com 1 e somam; total do grupo e geral batem com a planilha', async () => {
  const { server, api, hoje } = await subir();
  try {
    const r = await api('/api/expedicao/lista', { dia: hoje, transportadoras: ['Retira 02', 'Brasil'] });
    assert.equal(r.status, 200);
    const g = r.json.grupos; assert.deepEqual(g.map((x) => [x.transportadora, x.totalPedidos, x.totalVolumes]), [['Retira 02', 6, 6], ['Brasil', 2, 7]]);
    assert.ok(g[0].linhas.every((l) => l.volumes === 1), 'volumes enviados à lista já vêm como 1');
    assert.equal(r.json.totalDia.volumes, TOTAL_ESPERADO);
    // papel: o texto da célula é só "1", sem marcador "auto"
    global.document = (() => {
      const texto = (t) => ({ tag: '#text', textContent: String(t), children: [] });
      const el = (tag) => ({ tag, className: '', attrs: {}, children: [], _t: '', set textContent(v) { this._t = String(v); }, get textContent() { return this._t + this.children.map((c) => c.textContent).join(''); }, append(...n) { for (const x of n) this.children.push(typeof x === 'string' ? texto(x) : x); }, setAttribute(k, v) { this.attrs[k] = v; } });
      return { createElement: el, getElementById: () => null, body: { classList: { add() {}, remove() {} }, appendChild() {} } };
    })();
    try {
      delete require.cache[require.resolve(path.join(RAIZ, 'expedicao-lista.js'))];
      const L = require(path.join(RAIZ, 'expedicao-lista.js'));
      const raiz = L.montar(r.json);
      const acha = (no, f, acc = []) => { if (f(no)) acc.push(no); for (const c of no.children || []) acha(c, f, acc); return acc; };
      const cel = acha(raiz, (n) => /(^| )c-vol( |$)/.test(n.className) && n.tag === 'td').map((n) => n.textContent);
      assert.equal(cel.length, 8); assert.deepEqual(cel, ['1', '1', '1', '1', '1', '1', '5', '2']);
      assert.doesNotMatch(raiz.textContent, /auto|padrão|não anotad|—\s*vol/i);
      assert.match(raiz.textContent, /8 pedidos · 13 volumes/);
      // mesmo com linhas cruas (volume null/''/0/'abc') a lista imprime 1
      const crua = { dia: hoje, grupos: [{ transportadora: 'Brasil', linhas: [null, '', 0, 'abc', '  ', undefined, 5].map((v, i) => ({ pedido: 'P' + i, nf: '1', cliente: 'C', volumes: v })) }] };
      const cel2 = acha(L.montar(crua), (n) => /(^| )c-vol( |$)/.test(n.className) && n.tag === 'td').map((n) => n.textContent);
      assert.deepEqual(cel2, ['1', '1', '1', '1', '1', '1', '5']);
      assert.equal(L.totaisGrupo(crua.grupos[0]).volumes, 11);
    } finally { delete global.document; }
  } finally { await new Promise((r) => server.close(r)); }
});

test('exportações (CSV e planilha): volume vazio sai 1 e a soma por transportadora conta o 1', async () => {
  const { server, api, hoje } = await subir();
  try {
    const pl = (await api('/api/expedicao/planilha?dia=' + hoje)).json;
    delete require.cache[require.resolve(path.join(RAIZ, 'expedicao-xlsx.js'))];
    global.window = global.window || {}; 
    let X; try { X = require(path.join(RAIZ, 'expedicao-xlsx.js')); } finally { /* ok */ }
    const plan = X.linhasPlanilha(pl.linhas), iVol = X.CAB_PLAN.indexOf('Volumes');
    const ord = (a) => a.slice().sort((x, y) => x - y);
    assert.deepEqual(ord(plan.map((r) => r[iVol])), [1, 1, 1, 1, 1, 1, 2, 5]);
    const csv = X.linhasCsv(pl.linhas), iV = X.CAB_CSV.indexOf('Volumes');
    assert.deepEqual(ord(csv.map((r) => r[iV])), [1, 1, 1, 1, 1, 1, 2, 5]);
    // pedido que só desceu e ainda não foi recebido não ganha volume (não existe volume ali)
    assert.equal(X.linhasCsv([{ pedido: '9', situacao: 'desceu_nao_recebido', volumes: null }])[0][iV], '');
  } finally { delete global.window; await new Promise((r) => server.close(r)); }
});

test('escrita: bipar grava 1 (volumeAuto); anotar volume muda e tira a marca; vazio/0 volta a 1; 5 nunca vira 1; valor inválido é recusado', async () => {
  const { server, api, hoje, arq } = await subir();
  try {
    const lido = () => JSON.parse(fs.readFileSync(arq, 'utf8')).entries;
    const b = await api('/api/recebimento/bipar', { pedido: '950100' });
    assert.equal(b.status, 200, b.texto);
    const novo = lido().find((e) => e.pedido === '950100');
    assert.ok(novo, 'bipe gravado'); assert.deepEqual([novo.volumes, novo.volumeAuto], [1, true]);
    const atualiza = (id, volumes) => api('/api/recebimento/atualizar', { id, volumes });
    let r = await atualiza(novo.id, 4); assert.equal(r.status, 200, r.texto);
    let e = lido().find((x) => x.id === novo.id); assert.equal(e.volumes, 4); assert.equal('volumeAuto' in e, false, 'volume anotado tira a marca');
    assert.equal(r.json.entry.volumes, 4); assert.equal(r.json.entry.volumeAuto, false);
    for (const vazio of [null, '', 0, '0']) {
      r = await atualiza(novo.id, 4); assert.equal(r.status, 200);
      r = await atualiza(novo.id, vazio); assert.equal(r.status, 200, 'vazio ' + JSON.stringify(vazio) + ': ' + r.texto);
      e = lido().find((x) => x.id === novo.id); assert.deepEqual([e.volumes, e.volumeAuto], [1, true], 'vazio/0 vira 1 padrão');
      assert.deepEqual([r.json.entry.volumes, r.json.entry.volumeAuto], [1, true]);
    }
    r = await atualiza(novo.id, 5); e = lido().find((x) => x.id === novo.id); assert.deepEqual([r.status, e.volumes], [200, 5]);
    // um registro antigo com 5 continua 5; o outro com 2 continua 2
    const planilha = (await api('/api/expedicao/planilha?dia=' + hoje)).json;
    assert.equal(planilha.linhas.find((l) => l.pedido === '950007').volumes, 5); assert.equal(planilha.linhas.find((l) => l.pedido === '950008').volumes, 2);
    for (const ruim of ['abc', -1, 1000, 2.5]) assert.equal((await atualiza(novo.id, ruim)).status, 400, 'inválido ' + JSON.stringify(ruim));
    assert.equal(lido().find((x) => x.id === novo.id).volumes, 5, 'recusa não muda o que estava gravado');
  } finally { await new Promise((r) => server.close(r)); }
});

test('tela: coluna Volumes mostra o número (1) com marca discreta "auto" só na tela; zero é avisado; a marca some na impressão', () => {
  const UI = fs.readFileSync(path.join(RAIZ, 'expedicao-ui.js'), 'utf8'), CSS = fs.readFileSync(path.join(RAIZ, 'expedicao.css'), 'utf8');
  const HTML = fs.readFileSync(path.join(RAIZ, 'expedicao.html'), 'utf8'), FECH = fs.readFileSync(path.join(RAIZ, 'fechamento-dia.html'), 'utf8');
  assert.match(UI, /AJUDA_VOL_AUTO/); assert.match(UI, /Volume padrão: 1, não informado/); assert.match(UI, /vol-auto/);
  assert.match(UI, /Zero conta como não preenchido/);
  assert.match(CSS, /\.vol-auto \{/); assert.match(CSS, /\.lista-impressao \.vol-auto \{ display: none; \}/);
  assert.ok(HTML.includes('/volume-padrao.js') && FECH.includes('/volume-padrao.js'), 'o módulo é carregado nas duas páginas');
  assert.ok(HTML.indexOf('/volume-padrao.js') < HTML.indexOf('/expedicao-ui.js'));
});

test('módulo é servido ao navegador', async () => {
  const { server, base } = await subir();
  try { const t = await (await fetch(base + '/volume-padrao.js')).text(); assert.match(t, /SC9Volume/); } finally { await new Promise((r) => server.close(r)); }
});
