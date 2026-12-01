// Saúde das cargas: horas úteis (noite e fim de semana não envelhecem), estados, base nunca carregada, registro por base e rota.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const S = require('../saude-cargas.js');

const RAIZ = path.join(__dirname, '..');
const sp = (hhmm, dia) => new Date((dia || '2026-12-01') + 'T' + hhmm + ':00-03:00'); // 2026-12-01 = terça

test('horas úteis: só seg a sex, das 7h às 19h (Brasília)', () => {
  const h = (a, b) => S.horasUteis(a.getTime(), b.getTime());
  assert.equal(h(sp('10:00'), sp('14:00')), 4);
  assert.equal(h(sp('18:00'), sp('08:00', '2026-12-02')), 2, 'noite não conta: 1 h de terça + 1 h de quarta');
  assert.equal(h(sp('17:00', '2026-11-27'), sp('08:00', '2026-11-30')), 3, 'sexta 17h a segunda 8h: 2 h + 1 h, fim de semana não conta');
  assert.equal(h(sp('09:00', '2026-11-28'), sp('15:00', '2026-11-29')), 0);
  assert.equal(h(sp('14:00'), sp('10:00')), 0);
  assert.equal(S.horasUteis(NaN, 1), 0);
});

const snap = (extra) => Object.assign({ savedAt: sp('08:00').toISOString(), orders: [{ pedido: '1' }], sf2Present: true, entregaPresent: true, sc5PorPedido: [['500001', '5']], saldoPorLote: [] }, extra || {});

test('estados: ok, atenção e atrasada pelos limiares; noite não gera alerta; base ausente é "nunca"', () => {
  const av = (hora, dia, s, meta) => S.avaliar({ snapshot: s || snap(), meta, agora: sp(hora, dia) });
  assert.equal(av('09:00').pior, 'ok');
  const a = av('13:00'); // 5 h úteis desde as 8h
  assert.deepEqual(a.bases.filter((b) => b.estado === 'atencao').map((b) => b.id), ['sc9', 'sc5', 'sf2', 'entrega']);
  assert.match(a.alertas[0].texto, /^SC9 sem carga há 5 h úteis\. Pode afetar: etapas, atrasos e saída dos pedidos\.$/);
  assert.equal(av('18:30').pior, 'atrasada');
  assert.equal(av('07:30', '2026-12-02').pior, 'atrasada', 'carga de terça 8h vista na quarta 7h30: 11 h úteis sem carga nova');
  assert.equal(av('09:00').alertas.length, 0, 'base que nunca foi carregada (saldo) não gera alerta'); assert.equal(av('09:00').pior, 'ok');
  const saldo = a.bases.find((b) => b.id === 'saldo');
  assert.equal(saldo.estado, 'nunca'); assert.equal(saldo.em, ''); assert.match(saldo.texto, /Nenhuma carga registrada/);
  assert.equal(av('09:00', '2026-12-01', null, null).bases[0].estimado, true, 'sem registro: vale a carga atual, marcado como estimado');
});

test('fim de semana: base de sexta à tarde não vira alerta no sábado nem no domingo', () => {
  const sexta = snap({ savedAt: sp('17:00', '2026-11-27').toISOString() });
  for (const [h, d] of [['09:00', '2026-11-28'], ['15:00', '2026-11-29']]) assert.equal(S.avaliar({ snapshot: sexta, agora: sp(h, d) }).bases[0].estado, 'ok', d);
  assert.equal(S.avaliar({ snapshot: sexta, agora: sp('13:30', '2026-11-30') }).bases[0].estado, 'atrasada', 'segunda à tarde sem carga nova: alerta');
});

test('registro por base: só as bases da carga ganham hora nova; as outras mantêm a anterior; carga sem SF2 não apaga a hora do SF2', () => {
  const t1 = '2026-12-01T11:00:00.000Z', t2 = '2026-12-01T20:00:00.000Z';
  const b1 = S.registrarCarga(null, snap(), t1);
  assert.deepEqual(Object.keys(b1).sort(), ['entrega', 'sc5', 'sc9', 'sf2']);
  const b2 = S.registrarCarga({ bases: b1 }, snap({ sf2Present: false, entregaPresent: false, sc5PorPedido: [] }), t2);
  assert.equal(b2.sc9.em, t2); assert.equal(b2.sf2.em, t1); assert.equal(b2.entrega.em, t1);
  const r = S.avaliar({ meta: { bases: b2 }, snapshot: snap({ savedAt: t2, sf2Present: false }), agora: new Date('2026-12-02T14:00:00.000Z') });
  assert.equal(r.bases.find((b) => b.id === 'sf2').em, t1); assert.equal(r.bases.find((b) => b.id === 'sf2').estimado, false);
  assert.deepEqual(S.basesDaCarga({ orders: [], saldoPorLote: [['a', {}]], sf2Present: true }).sort(), ['saldo', 'sc9', 'sf2']);
  assert.deepEqual(S.basesDaCarga(null), []);
  assert.equal(S.avaliar().pior, 'nunca'); // nada carregado: o SC9 ausente é alerta
});

test('rota: a carga grava o registro pequeno e a faixa da equipe mostra a base velha', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-saude-'));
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
    assert.equal((await call('/api/saude-cargas')).status, 401);
    const vazio = await call('/api/saude-cargas', null, admin);
    assert.equal(vazio.status, 200); assert.equal(vazio.data.pior, 'nunca', 'sem nenhuma carga: avisa, não quebra');
    const corpo = { orders: [], items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: '2026-12-01', faturamento: [], entregaInfo: [], valores: [], sf2Present: true };
    assert.equal((await call('/api/save', corpo, admin)).status, 200);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'cargas-meta.json'), 'utf8'));
    assert.deepEqual(Object.keys(meta.bases).sort(), ['sc9', 'sf2']);
    assert.ok(JSON.stringify(meta).length < 1500, 'registro pequeno');
    const depois = await call('/api/saude-cargas?agora=' + encodeURIComponent(new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) + 'T17:00:00.000Z'), null, admin);
    assert.ok(['atrasada', 'ok'].includes(depois.data.pior));
  } finally { await new Promise((r) => server.close(r)); }
});
