const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const V = require('../expedicao-vinculo.js');

// A planilha de Entrega carregada na base é CONTROLE do SC9: não introduz pedido no Recebimento (só o bipe cria entrada).
// Para o que JÁ foi bipado ela continua completando nota, transportadora, volume (se a base trouxer) e o andamento (saiu/data de entrega).
// ENTREGA_ALIMENTA_RECEBIMENTO=1 volta a deixar a Entrega criar entradas (comportamento antigo). Entradas antigas importadas ficam gravadas, mas escondidas.
const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const hojeSP = () => fmt.format(new Date());
const add = (dia, n) => V.addDias(dia, n);

async function subir({ flag, mostrar, antes } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-entr-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
  if (antes) antes(dir);
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  if (flag) process.env.ENTREGA_ALIMENTA_RECEBIMENTO = '1'; else delete process.env.ENTREGA_ALIMENTA_RECEBIMENTO;
  if (mostrar) process.env.RECEB_MOSTRAR_IMPORTADOS = '1'; else delete process.env.RECEB_MOSTRAR_IMPORTADOS;
  const server = require(path.join(dir, 'server.js'));
  delete process.env.ENTREGA_ALIMENTA_RECEBIMENTO; delete process.env.RECEB_MOSTRAR_IMPORTADOS;
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const hdr = { 'Content-Type': 'application/json', 'X-Sc9-App': '1' };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: hdr, body: JSON.stringify(corpo) }); return r.headers.get('set-cookie') ? r.headers.get('set-cookie').split(';')[0] : ''; };
  const adm = (rota, corpo) => fetch(base + rota, { method: corpo ? 'POST' : 'GET', headers: Object.assign({}, hdr, { Cookie: adminCk }), body: corpo ? JSON.stringify(corpo) : undefined });
  const adminCk = await login({ password: process.env.APP_PASSWORD });
  const lerDia = (dia) => JSON.parse(fs.readFileSync(path.join(dir, 'data', `recebimento-exp-${dia}.json`), 'utf8'));
  return { server, adm, dir, lerDia };
}
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: '2026-11-18', dtLiberacaoHora: '2026-11-18T12:10:00.000Z', qt: 5, itens: 2, status: 'Pendente', transportadora: 'Retira 02', separador: '', conferente: '', pickEnd: '2026-11-18T15:00:00.000Z' }, extra || {});
const snapshot = (orders, entregaInfo) => ({ orders, items: [], itemNames: [], warehousesPresent: ['Cambuci'], cutoff: hojeSP(), entregaInfo, faturamento: [], valores: [] });
const lista = async (adm, dia) => (await (await adm('/api/recebimento' + (dia ? '?dia=' + dia : ''))).json()).entries;
const bipa = async (adm, p) => { const r = await adm('/api/recebimento/bipar', { pedido: p }); assert.equal(r.status, 200, 'bipar ' + p); return (await r.json()).entry; };

// ---------------------------------------------------------------- módulo puro
test('planejarImportacao sem criarEntradas: não cria nada, conta os não bipados e ainda confirma o bipado e preenche o "1 automático" com o volume da base', () => {
  const hoje = '2026-11-25';
  const rec = { [hoje]: [
    { id: 'a', pedido: '100001', volumes: 1, volumeAuto: true },                  // bipado, volume automático: ganha o da base
    { id: 'b', pedido: '100002', volumes: 3, volumeAuto: false, saiuEntrega: null }, // volume digitado: nunca é trocado
  ] };
  const entrega = V.normalizarEntrega([['100001', { data: hoje, transportadora: 'TCS', volumes: 4 }], ['100002', { data: hoje, volumes: 9 }], ['100003', { data: hoje }], ['100004', { data: hoje }]]);
  const args = { de: hoje, ate: hoje, hoje, agora: new Date('2026-11-25T18:00:00Z'), entrega, recebPorDia: rec, saidaPorDia: {}, resolver: () => null };
  const p = V.planejarImportacao(args);
  assert.deepEqual([p.novos, p.naoBipados, p.confirmados, p.volumesPreenchidos], [0, 2, 2, 1]);
  assert.equal(p.alteracoes.reduce((n, a) => n + a.novas.length, 0), 0);
  const novo = V.aplicarAlteracao(rec[hoje], p.alteracoes[0]);
  const a = novo.find((e) => e.id === 'a'), b = novo.find((e) => e.id === 'b');
  assert.equal(a.volumes, 4); assert.equal(a.volumeAuto, false); assert.ok(a.saiuEntrega); assert.ok(a.volumeDaBase);
  assert.equal(b.volumes, 3, 'volume digitado fica'); assert.equal(b.volumeDaBase, undefined); assert.ok(b.saiuEntrega, 'o andamento (saiu) continua sendo aplicado');
  assert.equal(novo.length, 2);
  // com criarEntradas ligado volta a criar os não bipados
  const p2 = V.planejarImportacao(Object.assign({ criarEntradas: true }, args));
  assert.equal(p2.novos, 2); assert.equal(p2.naoBipados, 0);
  // 2ª rodada: nada muda
  const p3 = V.planejarImportacao(Object.assign({}, args, { recebPorDia: { [hoje]: novo } }));
  assert.deepEqual([p3.confirmados, p3.volumesPreenchidos], [0, 0]);
});

test('normalizarEntrega: volume só entra quando a planilha traz um número maior que zero', () => {
  const m = V.normalizarEntrega([['100001', { data: '2026-11-20', volumes: '3' }], ['100002', { data: '2026-11-20', volumes: 0 }], ['100003', { data: '2026-11-20' }]]);
  assert.equal(m.get('100001').volumes, 3); assert.equal('volumes' in m.get('100002'), false); assert.equal('volumes' in m.get('100003'), false);
});

test('ehImportadaDaEntrega / semImportadasDaEntrega / resumoImportadas', () => {
  const l = [{ id: '1', origem: 'entrega' }, { id: '2', origem: 'bipe' }, { id: '3' }, { id: '4', origem: 'bipe', saiuEntrega: { arquivo: V.ORIGEM_IMPORTACAO } }];
  assert.deepEqual(V.semImportadasDaEntrega(l).map((e) => e.id), ['2', '3', '4']);
  assert.deepEqual(V.resumoImportadas({ '2026-11-20': l }), { total: 1, bipadasConfirmadas: 1, dias: [{ dia: '2026-11-20', importadas: 1, bipadasConfirmadasPelaEntrega: 1 }] });
});

// ---------------------------------------------------------------- servidor, padrão DESLIGADO
test('padrão: base + Entrega com pedidos NÃO bipados não cria nada no Recebimento; o bipado ganha nota, transportadora, volume da base e andamento; telas funcionam', async () => {
  const { server, adm, lerDia } = await subir();
  try {
    const hoje = hojeSP(), ontem = add(hoje, -1);
    // 1ª carga: C e E já existem no SC9 sem nota; A e B só estão na Entrega (ninguém bipou)
    const orders = [ordem('820001', { nf: '' }), ordem('820002', { nf: '' }), ordem('820003'), ordem('820004', { nf: '' })];
    const ent1 = [['820001', { data: hoje, transportadora: 'Retira 02' }], ['820002', { data: hoje, transportadora: 'Brasil' }], ['820003', { data: ontem, transportadora: 'TCE' }], ['820004', { data: hoje, transportadora: 'Retira 02' }], ['820099', { data: hoje, transportadora: 'Brasil' }]];
    assert.equal((await adm('/api/save', snapshot(orders, ent1))).status, 200);
    assert.equal((await lista(adm)).length, 0, 'a Entrega não introduz pedido no Recebimento');

    // bipe de C (820001), D (820004) e E (820002); D recebe volume digitado; E troca de transportadora à mão
    const c = await bipa(adm, '820001'), d = await bipa(adm, '820004'), e = await bipa(adm, '820002');
    assert.equal((await adm('/api/recebimento/atualizar', { id: d.id, volumes: 3 })).status, 200);
    assert.equal((await adm('/api/expedicao/transportadora', { id: e.id, dia: hoje, para: 'TCE', motivo: 'saiu pela TCE' })).status, 200);
    // 2ª carga: nota nova, Entrega com volume para C e D, transportadora diferente para E
    const orders2 = [ordem('820001', { nf: '5501' }), ordem('820002', { nf: '5502' }), ordem('820003'), ordem('820004', { nf: '5504' })];
    const ent2 = [['820001', { data: hoje, transportadora: 'Retira 02', volumes: 4 }], ['820002', { data: hoje, transportadora: 'Brasil' }], ['820003', { data: ontem, transportadora: 'TCE' }], ['820004', { data: hoje, transportadora: 'Retira 02', volumes: 9 }], ['820099', { data: hoje, transportadora: 'Brasil' }]];
    assert.equal((await adm('/api/save', snapshot(orders2, ent2))).status, 200);

    const ent = await lista(adm);
    assert.deepEqual(ent.map((x) => x.pedido).sort(), ['820001', '820002', '820004'], 'só os bipados');
    const por = (p) => ent.find((x) => x.pedido === p);
    assert.equal(por('820001').info.nf, '5501'); assert.equal(por('820004').info.nf, '5504');
    assert.ok(por('820001').saiuEntrega && por('820001').saiuEntrega.dataEntrega === hoje, 'andamento (saiu na Entrega) continua');
    assert.equal(por('820001').volumes, 4); assert.equal(por('820001').volumeAuto, false, '"1 automático" substituído pelo volume da base');
    assert.equal(por('820004').volumes, 3, 'volume digitado não é sobrescrito');
    assert.equal(por('820002').info.transportadora, 'TCE', 'troca manual de transportadora não é desfeita'); assert.equal(por('820002').trocada, true);
    // gravado em disco: só 3 entradas, nenhuma de origem entrega
    const disco = lerDia(hoje).entries; assert.equal(disco.length, 3); assert.ok(disco.every((x) => x.origem !== 'entrega'));
    assert.equal((await lista(adm, ontem)).length, 0, 'ontem: nada (820003 só está na Entrega)');

    // telas: planilha de entrega, lista de impressão, POD, fechamento, pesquisa, painel, pedidos, exportação
    const pl = await (await adm('/api/expedicao/planilha')).json();
    assert.deepEqual(pl.linhas.map((l) => l.pedido).sort(), ['820001', '820002', '820004']);
    const lj = await (await adm('/api/expedicao/lista', { dia: hoje, ids: ent.map((x) => x.id) })).json();
    assert.equal(lj.totalPedidos, 3);
    const pod = await (await adm('/api/expedicao/entregas')).json();
    assert.deepEqual(pod.linhas.map((l) => l.pedido).sort(), ['820001', '820002', '820004'], 'POD só com o que foi bipado');
    const fe = await (await adm('/api/recebimento/fechamento')).json(); assert.ok(fe && !fe.error);
    const pq = await (await adm('/api/recebimento/pesquisar?q=820003')).json();
    assert.equal(pq.resultados.length, 0); assert.equal(pq.total, 0);
    const painel = await (await adm('/api/expedicao/painel?de=' + ontem + '&ate=' + hoje)).json();
    assert.equal(painel.totais.recebidos, 3); assert.ok(painel.totais.saiuSemRecebimento >= 2, 'a análise do SC9 enxerga o que saiu na Entrega e não foi bipado');
    assert.equal(painel.podeImportar, false, 'o botão "Trazer da planilha de Entrega" some com a chave desligada');
    const ped = await (await adm('/api/expedicao/pedidos?situacao=saiu_sem_recebimento&de=' + ontem + '&ate=' + hoje + '&limite=50')).json();
    assert.ok(ped.linhas.some((l) => l.pedido === '820003') && ped.linhas.some((l) => l.pedido === '820099'));
    assert.equal((await adm('/api/expedicao/exportar?de=' + ontem + '&ate=' + hoje)).status, 200);
    // importar à mão com a chave desligada: só simula/enriquece, nunca cria
    const im = await (await adm('/api/expedicao/importar-entrega', { de: ontem, ate: hoje, simular: false })).json();
    assert.equal(im.novos, 0); assert.equal(im.criaEntradas, false); assert.ok(im.naoBipados >= 2);
    assert.equal((await lista(adm)).length, 3); assert.equal(lerDia(hoje).entries.length, 3);
    // 2ª carga igual: nada muda (idempotente)
    const antes = JSON.stringify(lerDia(hoje).entries);
    await adm('/api/save', snapshot(orders2, ent2));
    assert.equal(JSON.stringify(lerDia(hoje).entries), antes);
  } finally { await new Promise((r) => server.close(r)); }
});

// ---------------------------------------------------------------- chave LIGADA = comportamento antigo
test('ENTREGA_ALIMENTA_RECEBIMENTO ligada: a Entrega volta a criar entradas (origem "entrega") e o botão reaparece', async () => {
  const { server, adm, lerDia } = await subir({ flag: true });
  try {
    const hoje = hojeSP();
    await adm('/api/save', snapshot([ordem('830001', { nf: '9' })], [['830001', { data: hoje, transportadora: 'Retira 02' }]]));
    const ent = await lista(adm);
    assert.deepEqual(ent.map((x) => x.pedido), ['830001']);
    assert.equal(ent[0].origem, 'entrega'); assert.ok(ent[0].saiuEntrega);
    assert.equal(lerDia(hoje).entries.length, 1);
    const painel = await (await adm('/api/expedicao/painel')).json(); assert.equal(painel.podeImportar, true);
  } finally { await new Promise((r) => server.close(r)); }
});

// ---------------------------------------------------------------- o que a importação antiga já criou
function gravarLegado(dir) {
  const hoje = hojeSP();
  const e = { id: 'rx_840001_legado', pedido: '840001', recebidoPorUsuario: 'sistema', recebidoPorNome: 'Planilha de Entrega', recebidoEm: hoje + 'T15:00:00.000Z', horaEstimada: true, origem: 'entrega', semDadoSC9: false, info: { armazem: 'Cambuci', cliente: 'CLIENTE 840001', transportadora: 'Retira 02', nf: '' }, desceuNaHora: 'sem_saida', volumes: 1, volumeAuto: true, naoSaiHoje: null, saiuEntrega: { em: hoje + 'T15:00:00.000Z', por: 'sistema', nome: 'SC9 carregado', dataEntrega: hoje, transportadora: 'Retira 02', arquivo: 'SC9 carregado' }, importadoEm: hoje + 'T15:00:00.000Z' };
  fs.writeFileSync(path.join(dir, 'data', `recebimento-exp-${hoje}.json`), JSON.stringify({ dia: hoje, versao: 1, entries: [e], removidos: [] }));
  return e;
}
test('entradas já importadas antes: continuam gravadas (nada apagado), somem da leitura, o admin vê a contagem, e o bipe cria a entrada de verdade sem tocar na antiga', async () => {
  let legado;
  const { server, adm, lerDia } = await subir({ antes: (dir) => { legado = gravarLegado(dir); } });
  try {
    const hoje = hojeSP();
    await adm('/api/save', snapshot([ordem('840001', { nf: '777' }), ordem('840002')], [['840001', { data: hoje, transportadora: 'Retira 02' }]]));
    assert.deepEqual(await lista(adm), [], 'a importada antiga não aparece');
    assert.equal((await (await adm('/api/expedicao/planilha')).json()).linhas.length, 0);
    assert.equal((await (await adm('/api/expedicao/entregas')).json()).linhas.length, 0);
    const pq = await (await adm('/api/recebimento/pesquisar?q=840001')).json(); assert.equal(pq.resultados.length, 0);
    const rec = await (await adm('/api/recebimento')).json(); assert.deepEqual(rec.entries, []); assert.ok(Array.isArray(rec.faltando));
    const diag = await (await adm('/api/expedicao/importados-entrega')).json();
    assert.equal(diag.total, 1); assert.equal(diag.entregaAlimentaRecebimento, false); assert.equal(diag.mostrandoImportados, false); assert.equal(diag.dias[0].dia, hoje);
    // a antiga segue intacta no arquivo (origem, quem, hora e saída)
    const noDisco = lerDia(hoje).entries.find((x) => x.id === legado.id);
    assert.ok(noDisco); assert.equal(noDisco.origem, 'entrega'); assert.equal(noDisco.recebidoPorNome, 'Planilha de Entrega'); assert.deepEqual(noDisco.saiuEntrega, legado.saiuEntrega);
    // bipe do pedido: entra como bipe de verdade (200, sem 409), a antiga continua guardada
    const novo = await bipa(adm, '840001');
    assert.equal(novo.origem, undefined); assert.notEqual(novo.id, legado.id);
    const e = lerDia(hoje).entries; assert.equal(e.length, 2); assert.ok(e.some((x) => x.id === legado.id && x.origem === 'entrega'));
    assert.deepEqual((await lista(adm)).map((x) => x.id), [novo.id]);
    // 2º bipe do mesmo pedido continua dando duplicado
    assert.equal((await adm('/api/recebimento/bipar', { pedido: '840001' })).status, 409);
  } finally { await new Promise((r) => server.close(r)); }
});

test('RECEB_MOSTRAR_IMPORTADOS=1 mostra de novo as entradas importadas antes (reversível)', async () => {
  const { server, adm } = await subir({ mostrar: true, antes: gravarLegado });
  try {
    const hoje = hojeSP();
    await adm('/api/save', snapshot([ordem('840001')], []));
    assert.deepEqual((await lista(adm)).map((x) => x.pedido), ['840001']);
    assert.equal((await (await adm('/api/expedicao/planilha')).json()).linhas.length, 1);
    assert.equal((await (await adm('/api/expedicao/importados-entrega')).json()).mostrandoImportados, true);
    assert.equal(hoje.length, 10);
  } finally { await new Promise((r) => server.close(r)); }
});

test('Recebimento vazio de importados: painel, pedidos, entregas, fechamento, pesquisa e faltando respondem sem quebrar', async () => {
  const { server, adm } = await subir({ antes: gravarLegado });
  try {
    const hoje = hojeSP();
    await adm('/api/save', snapshot([ordem('850001', { nf: '1' })], [['850001', { data: hoje, transportadora: 'Brasil' }]]));
    for (const r of ['/api/recebimento', '/api/recebimento/fechamento', '/api/recebimento/pesquisar?q=850001', '/api/expedicao/painel', '/api/expedicao/pedidos', '/api/expedicao/planilha', '/api/expedicao/entregas', '/api/expedicao/exportar', '/api/expedicao/importados-entrega']) {
      const res = await adm(r); assert.equal(res.status, 200, r); await res.json();
    }
    const pq = await (await adm('/api/recebimento/pesquisar?q=850001')).json();
    assert.ok(pq.naoRecebidos.some((x) => x.pedido === '850001'), '"só no SC9" continua mostrando o pedido não bipado');
  } finally { await new Promise((r) => server.close(r)); }
});
