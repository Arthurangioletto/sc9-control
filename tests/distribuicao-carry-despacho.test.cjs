const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const C = require('../distribuicao-core.js');

// Distribuição: (1) o Andamento passa a incluir os pedidos distribuídos em dias anteriores que ainda não estão finalizados (até 7 dias), sem duplicar e sem apagar nada;
// (2) aviso do Despacho: pedidos distribuídos que ficaram prontos, com "marcar como visto" que só acrescenta; só administrador vê o separador.
const agora = Date.now();
const diaSP = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const HOJE = diaSP(agora), ONTEM = diaSP(agora - 86400e3), ANTES = diaSP(agora - 2 * 86400e3), VELHO = diaSP(agora - 9 * 86400e3);
const iso = (ms) => new Date(ms).toISOString();
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: iso(agora - 3 * 3600e3), dtLiberacaoHora: iso(agora - 3 * 3600e3), qt: 10, itens: 3, status: 'Liberado', transportadora: '', separador: '', conferente: '' }, extra || {});
const PRONTO = { pickStart: iso(agora - 3 * 3600e3), pickEnd: iso(agora - 2 * 3600e3), confEnd: iso(agora - 3600e3) };
const vinc = (sep, extra) => Object.assign({ sep: { id: sep.toLowerCase(), nome: sep }, em: iso(agora - 5 * 3600e3), por: 'lider', porNome: 'Lider', lote: 'L1', pecas: 10, linhas: 3, grupo: 'outros', cliente: 'CLIENTE', versao: 1 }, extra || {});
const diaArq = (dia, vinculos) => ({ v: 1, dia, versao: 1, vinculos, lotes: [], historico: [] });
const SNAP = () => ({
  orders: [
    ordem('920001'),                                   // A: pendente, distribuído ontem -> carry-over
    ordem('920002', PRONTO),                           // B: pronto, distribuído ontem -> finalizado, NÃO entra no andamento
    ordem('920003'),                                   // C: redistribuído hoje (vale hoje, sem duplicar)
    ordem('920004'),                                   // D: distribuído há 9 dias -> fora da janela de 7
    ordem('920005', Object.assign({ status: 'Enviado' }, PRONTO)), // E: já despachado -> nada de aviso
    ordem('920006', PRONTO),                           // G: pronto, distribuído hoje
    ordem('920007', { armazem: 'RJ' })                 // H: outro armazém -> fora
  ],
  items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci', 'RJ'], cutoff: HOJE, faturamento: [], entregaInfo: [], valores: [], sc5PorPedido: [], bloqueioPorPedido: []
});

test('núcleo: carry-over entra só se continua pendente, está na base e é de Cambuci; finalizados lista só o que ficou pronto e não foi visto', () => {
  const snap = Object.assign(SNAP(), { savedAt: iso(agora) });
  const v = { 920001: vinc('Ana', { deDia: ONTEM }), 920002: vinc('Bia', { deDia: ONTEM }), 920003: vinc('Caio'), 920006: vinc('Ana'), 920007: vinc('Bia', { deDia: ONTEM }), 999999: vinc('Ana', { deDia: ONTEM }) };
  const r = C.andamento(v, snap, { agora: new Date() });
  assert.deepEqual(r.faltam.map((f) => [f.pedido, f.deDia]).sort(), [['920001', ONTEM], ['920003', '']].sort());
  assert.equal(r.totais.deAnteriores, 1); assert.equal(r.totais.distribuidos, 3, 'A (de ontem), C e G (hoje, pronto)'); assert.equal(r.totais.prontos, 1);
  assert.equal(r.fora.outroArmazem, 0, 'carry-over de outro armazém nem entra na conta');
  const f = C.finalizados(v, snap, {});
  assert.deepEqual(f.map((x) => x.pedido).sort(), ['920002', '920006'], 'B (de ontem) e G; E, A, C, H e o que não está na base ficam de fora');
  assert.equal(f.find((x) => x.pedido === '920002').distribuidoDia, ONTEM); assert.ok(f[0].prontoEm >= f[1].prontoEm, 'mais recente primeiro');
  assert.equal(f[0].prontoEm, snap.orders[1].confEnd, 'hora = a do último passo (conferência)');
  assert.deepEqual(C.finalizados(v, snap, { vistos: new Set(['920002']) }).map((x) => x.pedido), ['920006'], 'o que já foi visto não volta');
  const saiu = C.finalizados({ 920001: vinc('Ana') }, snap, { saidas: new Map([['920001', iso(agora - 600e3)]]) });
  assert.equal(saiu.length, 1); assert.equal(saiu[0].saiuEm, iso(agora - 600e3)); assert.equal(saiu[0].prontoEm, iso(agora - 600e3), 'sem separado+conferido no SC9, a saída prova que está pronto');
});

async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-carry-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  const data = path.join(dir, 'data'); fs.mkdirSync(data);
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const hdr = { 'Content-Type': 'application/json', 'X-Sc9-App': '1' };
  const login = async (c) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: hdr, body: JSON.stringify(c) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  const como = (cookie) => (rota, corpo, extra) => fetch(base + rota, { method: corpo ? 'POST' : 'GET', headers: Object.assign({}, hdr, cookie ? { Cookie: cookie } : {}, extra || {}), body: corpo ? JSON.stringify(corpo) : undefined });
  const adm = como(await login({ password: process.env.APP_PASSWORD }));
  const criar = async (usuario, perfis) => { const r = await adm('/api/usuarios', { acao: 'criar', usuario, nome: 'Pessoa ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }); assert.equal(r.status, 200); return como(await login({ usuario, password: 'senha-' + usuario + '-xyz' })); };
  return { adm, criar, sem: como(null), data, fechar: () => new Promise((r) => server.close(r)) };
}
const gravar = (data, dia, vinculos) => fs.writeFileSync(path.join(data, 'distribuicao-' + dia + '.json'), JSON.stringify(diaArq(dia, vinculos)));

test('Andamento no servidor: inclui pendentes de dias anteriores (até 7) marcados "de DD/MM", sem duplicar com a redistribuição de hoje; nada é apagado e o ETag acompanha', async () => {
  const { adm, data, fechar } = await subir();
  try {
    gravar(data, ONTEM, { 920001: vinc('Ana'), 920002: vinc('Bia'), 920003: vinc('Ana'), 920007: vinc('Bia') });
    gravar(data, ANTES, { 920001: vinc('Caio'), 920005: vinc('Caio') });
    gravar(data, VELHO, { 920004: vinc('Ana') });
    gravar(data, HOJE, { 920003: vinc('Dani'), 920006: vinc('Ana') });
    const antes = { ontem: fs.readFileSync(path.join(data, 'distribuicao-' + ONTEM + '.json'), 'utf8'), hoje: fs.readFileSync(path.join(data, 'distribuicao-' + HOJE + '.json'), 'utf8') };
    assert.equal((await adm('/api/save', SNAP())).status, 200);
    const r = await adm('/api/distribuicao/andamento'); assert.equal(r.status, 200);
    const j = await r.json(), por = Object.fromEntries(j.faltam.map((f) => [f.pedido, f]));
    assert.deepEqual(Object.keys(por).sort(), ['920001', '920003'], 'A (carry-over) e C (hoje); B pronto, D fora dos 7 dias, E despachado, H de outro armazém não entram');
    assert.equal(por['920001'].deDia, ONTEM, 'vale o vínculo do dia mais recente (ontem, não anteontem)'); assert.equal(por['920001'].separador, 'Ana');
    assert.equal(por['920003'].deDia, '', 'redistribuído hoje: aparece uma vez, com o separador de hoje'); assert.equal(por['920003'].separador, 'Dani');
    assert.equal(j.totais.deAnteriores, 1); assert.equal(j.totais.distribuidos, 3); assert.equal(j.faltamTotal, 2); assert.equal(j.diasAnteriores, 7);
    // ETag/304 continua valendo
    const et = r.headers.get('etag'); assert.ok(et);
    assert.equal((await adm('/api/distribuicao/andamento', null, { 'If-None-Match': et })).status, 304);
    // nada foi gravado nem apagado nos arquivos dos dias
    assert.equal(fs.readFileSync(path.join(data, 'distribuicao-' + ONTEM + '.json'), 'utf8'), antes.ontem); assert.equal(fs.readFileSync(path.join(data, 'distribuicao-' + HOJE + '.json'), 'utf8'), antes.hoje);
    assert.ok(fs.existsSync(path.join(data, 'distribuicao-' + VELHO + '.json')));
  } finally { await fechar(); }
});

test('aviso do Despacho: administrador e perfil despacho veem; só o administrador vê o separador; visto só acrescenta, não repete e vale para a lista toda; 401/403 por perfil', async () => {
  const { adm, criar, sem, data, fechar } = await subir();
  try {
    const desp = await criar('so.despacho', ['despacho']), dist = await criar('so.dist', ['distribuicao']), receb = await criar('so.receb', ['recebimento']), saida = await criar('so.saida', ['saida']);
    gravar(data, ONTEM, { 920001: vinc('Ana'), 920002: vinc('Bia'), 920005: vinc('Caio') });
    gravar(data, HOJE, { 920006: vinc('Dani'), 920007: vinc('Ana') });
    const R = '/api/despacho/finalizados';
    assert.equal((await sem(R)).status, 401); assert.equal((await sem(R + '/visto', { todos: true })).status, 401);
    for (const [nome, u] of [['distribuição', dist], ['recebimento', receb], ['saída', saida]]) { assert.equal((await u(R)).status, 403, 'GET ' + nome); assert.equal((await u(R + '/visto', { todos: true })).status, 403, 'POST ' + nome); }
    assert.equal((await adm('/api/save', SNAP())).status, 200);
    const a = await (await adm(R)).json(), d = await (await desp(R)).json();
    assert.deepEqual(a.itens.map((x) => x.pedido).sort(), ['920002', '920006'], 'B e G ficaram prontos; E já foi despachado; A ainda falta; H é de outro armazém');
    assert.equal(a.total, 2); assert.equal(a.admin, true); assert.deepEqual(a.itens.map((x) => x.separador).sort(), ['Bia', 'Dani']);
    assert.deepEqual(d.itens.map((x) => x.pedido).sort(), ['920002', '920006']); assert.equal(d.admin, false);
    assert.ok(d.itens.every((x) => x.separador === undefined && /^\d{4}-\d{2}-\d{2}T/.test(x.prontoEm)), 'o Despacho vê pedido e hora, nunca o separador');
    assert.ok(!/Bia|Dani|Ana|Caio/.test(JSON.stringify(d)), 'nenhum nome de separador na resposta do Despacho');
    assert.equal(d.itens.find((x) => x.pedido === '920002').distribuidoDia, ONTEM);
    // ETag/304 (e perfis diferentes não compartilham ETag)
    const r1 = await desp(R), et = r1.headers.get('etag'); assert.equal((await desp(R, null, { 'If-None-Match': et })).status, 304);
    assert.notEqual((await adm(R)).headers.get('etag'), et);
    // visto: valida, só marca o que está na lista, grava em arquivo próprio que só acrescenta
    assert.equal((await desp(R + '/visto', {})).status, 400); assert.equal((await desp(R + '/visto', { pedidos: [] })).status, 400);
    const v1 = await desp(R + '/visto', { pedidos: ['920002', '920001', '000000'] }); assert.equal(v1.status, 200);
    const j1 = await v1.json(); assert.equal(j1.marcados, 1, 'só o que está na lista de finalizados'); assert.deepEqual(j1.itens.map((x) => x.pedido), ['920006']); assert.equal(j1.itens[0].separador, undefined);
    const arq = path.join(data, 'distribuicao-vistos-' + HOJE + '.json'), g1 = JSON.parse(fs.readFileSync(arq, 'utf8'));
    assert.equal(g1.itens.length, 1); assert.equal(g1.itens[0].pedido, '920002'); assert.equal(g1.itens[0].por, 'so.despacho'); assert.equal(g1.itens[0].distribuidoDia, ONTEM); assert.match(g1.itens[0].em, /^\d{4}-\d{2}-\d{2}T/);
    assert.notEqual((await desp(R)).headers.get('etag'), et, 'o visto muda a resposta (ETag novo)');
    assert.deepEqual((await (await adm(R)).json()).itens.map((x) => x.pedido), ['920006'], 'visto vale para todos: o administrador também não vê mais');
    // repetir não duplica; marcar todos acrescenta o resto sem reescrever o que já existia
    assert.equal((await (await desp(R + '/visto', { pedidos: ['920002'] })).json()).marcados, 0);
    const v2 = await (await adm(R + '/visto', { todos: true })).json(); assert.equal(v2.marcados, 1); assert.deepEqual(v2.itens, []); assert.equal(v2.total, 0);
    const g2 = JSON.parse(fs.readFileSync(arq, 'utf8')); assert.deepEqual(g2.itens.map((x) => x.pedido), ['920002', '920006']); assert.deepEqual(g2.itens[0], g1.itens[0], 'o registro anterior ficou intacto');
    // um SC9 novo com outro pedido pronto: aparece de novo só o novo
    const snap2 = SNAP(); snap2.orders.push(ordem('920008', PRONTO)); snap2.orders.find((o) => o.pedido === '920001').pickEnd = iso(agora - 1000); snap2.orders.find((o) => o.pedido === '920001').confEnd = iso(agora - 500);
    gravar(data, HOJE, { 920006: vinc('Dani'), 920007: vinc('Ana'), 920008: vinc('Eva') });
    assert.equal((await adm('/api/save', snap2)).status, 200);
    const nov = await (await desp(R)).json(); assert.deepEqual(nov.itens.map((x) => x.pedido).sort(), ['920001', '920008'], 'A ficou pronta no SC9 novo (saiu do carry-over do Andamento) e o 920008 é novo; os vistos não voltam');
    const and = await (await adm('/api/distribuicao/andamento')).json(); assert.ok(!and.faltam.some((f) => f.pedido === '920001'), 'pronto: sai da lista de pendentes do Andamento');
  } finally { await fechar(); }
});

test('sem SC9 carregado o aviso vem vazio e avisa; a Distribuição continua só para administrador e perfil distribuicao', async () => {
  const { adm, criar, fechar } = await subir();
  try {
    const desp = await criar('so.despacho', ['despacho']);
    const j = await (await desp('/api/despacho/finalizados')).json(); assert.deepEqual([j.itens.length, j.total, j.semBase], [0, 0, true]);
    assert.equal((await desp('/api/distribuicao/andamento')).status, 403, 'despacho não acessa a Distribuição');
  } finally { await fechar(); }
});
