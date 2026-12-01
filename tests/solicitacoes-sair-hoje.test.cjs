// Cumprimento do "sair hoje": definição (despachado no mesmo dia do pedido), casos que ficam fora, amostra pequena, só agregado, rota do dashboard.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const SH = require('../sair-hoje.js');
const D = require('../solicitacoes-dashboard.js');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const AGORA = Date.parse('2026-12-01T18:00:00.000Z'); // terça 15h em Brasília
const sol = (pedido, criadoEm, extra) => Object.assign({ id: 's' + pedido + criadoEm, tipo: 'sair_hoje', pedido, pedidos: [], status: 'concluida', criadoEm, atualizadoEm: criadoEm, pedidoPor: 'Ana Vendedora' }, extra || {});
const snap = (entregas, extra) => Object.assign({ savedAt: '2026-12-01T12:00:00.000Z', entregaPresent: true, orders: ['500001', '500002', '500003', '500004', '500005', '500006', '500007'].map((p) => ({ pedido: p, armazem: p === '500006' ? 'BH' : 'Cambuci' })), entregaInfo: entregas }, extra || {});

test('cumprido = despachado no mesmo dia; não cumprido = despachado depois ou nunca (dia já fechado); aguardando e outros casos ficam fora do percentual', () => {
  const s = [
    sol('500001', '2026-11-30T13:00:00.000Z'), // segunda: despachou segunda
    sol('500002', '2026-11-30T13:00:00.000Z', { status: 'negada' }), // despachou terça: não cumpriu (negada entra na conta)
    sol('500003', '2026-11-30T14:00:00.000Z'), // nunca despachou e o dia já fechou
    sol('500004', '2026-12-01T13:00:00.000Z'), // hoje, ainda sem despacho: aguardando
    sol('500005', '2026-11-30T13:00:00.000Z'), // já tinha saído no dia anterior
    sol('500006', '2026-11-30T13:00:00.000Z'), // BH: a Entrega só registra Cambuci
    sol('500099', '2026-11-30T13:00:00.000Z'), // não está na base
    sol('500001', '2026-11-30T15:00:00.000Z') // pediu de novo no mesmo dia: não duplica
  ];
  const r = SH.calcular({ solicitacoes: s, snapshot: snap([['500001', { data: '2026-11-30T20:00:00.000Z' }], ['500002', { data: '2026-12-01T15:00:00.000Z' }], ['500005', { data: '2026-11-29T15:00:00.000Z' }]]), agora: AGORA, dias: 30 });
  assert.deepEqual([r.cumpridos, r.naoCumpridos, r.total, r.pct], [1, 2, 3, 33]);
  assert.deepEqual([r.aguardando, r.jaTinhaSaido, r.foraDaConta, r.negadasNaConta], [1, 1, 2, 1]);
  assert.equal(r.amostraPequena, true, 'menos de 10 pedidos: poucos dados');
  assert.equal(r.definicao, 'despachado no mesmo dia do pedido');
});

test('amostra grande dá percentual; só agregado (nenhum nome, pedido ou login no resultado); outros tipos e fora do período não entram', () => {
  const pedidos = Array.from({ length: 12 }, (_, i) => String(510000 + i));
  const s = pedidos.map((p) => sol(p, '2026-11-25T13:00:00.000Z')).concat([sol('510100', '2026-11-25T13:00:00.000Z', { tipo: 'falta_item' }), sol('510101', '2026-09-01T13:00:00.000Z')]);
  const sn = snap(pedidos.slice(0, 9).map((p) => [p, { data: '2026-11-25T20:00:00.000Z' }]), { orders: pedidos.map((p) => ({ pedido: p, armazem: 'Cambuci' })) });
  const r = SH.calcular({ solicitacoes: s, snapshot: sn, agora: AGORA, dias: 30 });
  assert.deepEqual([r.total, r.cumpridos, r.pct, r.amostraPequena], [12, 9, 75, false]);
  const txt = JSON.stringify(r);
  assert.ok(!txt.includes('Ana') && !txt.includes('510000') && !/vendedora/i.test(txt), 'sem pessoa nem pedido');
  assert.equal(SH.calcular({ solicitacoes: s, snapshot: sn, agora: AGORA, dias: 7 }).total, 12);
  assert.equal(SH.calcular({ solicitacoes: s, snapshot: sn, agora: AGORA, dias: 2 }).total, 0, 'período menor deixa de fora o que é mais antigo');
});

test('lote de pedidos conta cada pedido; base sem Entrega ou sem nada nunca dá erro nem percentual falso', () => {
  const lote = sol('500001', '2026-11-30T13:00:00.000Z', { pedidos: [{ pedido: '500001' }, { pedido: '500002' }] });
  const ok = SH.calcular({ solicitacoes: [lote], snapshot: snap([['500001', { data: '2026-11-30T20:00:00.000Z' }]]), agora: AGORA });
  assert.deepEqual([ok.cumpridos, ok.naoCumpridos], [1, 1]);
  const semEntrega = SH.calcular({ solicitacoes: [lote], snapshot: snap(null, { entregaPresent: false }), agora: AGORA });
  assert.equal(semEntrega.semBaseEntrega, true); assert.equal(semEntrega.pct, null); assert.equal(semEntrega.total, 0);
  for (const a of [{}, { solicitacoes: null }, { solicitacoes: [lote], snapshot: null }]) assert.equal(SH.calcular(a).pct, null);
  // o dashboard existente continua igual sem o campo novo
  assert.equal(D.montarDashboard({ solicitacoes: [], prioridades: [], avisos: [], agora: AGORA }).sairHoje, undefined);
});

test('tela e README: bloco no dashboard com a definição escrita; só textContent', () => {
  const ui = ler('solicitacoes-ui.js');
  assert.ok(ui.includes('blocoSairHoje') && ui.includes('d.sairHoje ? blocoSairHoje(d.sairHoje) : null') && ui.includes('Suposição a confirmar'));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(ui.replace(/ilustracao[^\n]*/g, '')));
});

test('rota do dashboard: acrescenta sairHoje sem mudar o resto; cache entre chamadas; equipe com perfil de ocorrências', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-sair-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, cookie) => { const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})) }; };
  const lr = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
  const admin = (lr.headers.get('set-cookie') || '').split(';')[0];
  try {
    assert.equal((await call('/api/solicitacoes/dashboard')).status, 401);
    const vazio = await call('/api/solicitacoes/dashboard?dias=30', null, admin);
    assert.equal(vazio.status, 200); assert.equal(vazio.data.sairHoje.total, 0); assert.ok(vazio.data.kpis && vazio.data.porTipo, 'o resto do dashboard segue igual');
    const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' }), ontem = new Date(Date.now() - 86400000).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    const dia = (d, h) => new Date(d + 'T' + h + '-03:00').toISOString();
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'solicitacoes-vendedoras.json'), JSON.stringify({ linhas: [sol('500001', dia(ontem, '10:00:00')), sol('500002', dia(ontem, '10:00:00'))] }));
    const corpo = { orders: ['500001', '500002'].map((p) => ({ pedido: p, armazem: 'Cambuci', dt: dia(ontem, '08:00:00'), nome: 'C' })), items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: hoje, faturamento: [], entregaPresent: true, entregaInfo: [['500001', { data: dia(ontem, '17:00:00') }]], valores: [] };
    assert.equal((await call('/api/save', corpo, admin)).status, 200);
    const r = await call('/api/solicitacoes/dashboard?dias=30', null, admin);
    assert.deepEqual([r.data.sairHoje.cumpridos, r.data.sairHoje.naoCumpridos, r.data.sairHoje.pct], [1, 1, 50]);
    assert.equal((await call('/api/solicitacoes/dashboard?dias=30', null, admin)).data.sairHoje.pct, 50);
  } finally { await new Promise((r) => server.close(r)); }
});
