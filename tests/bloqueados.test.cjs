// Pedidos bloqueados: módulo puro, rotas (equipe e link das vendedoras), permissões, texto hostil e base antiga sem o campo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const B = require('../bloqueados.js');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const AGORA = new Date('2026-12-01T12:00:00.000Z');
const bloq = (extra) => Object.assign({ c: ['01'], e: [], n: 1, qt: 4, nome: 'CLIENTE A', arm: 'Cambuci', dt: '2026-11-28T12:00:00.000Z' }, extra);
const BASE = [['400001', bloq()], ['400002', bloq({ c: [], e: ['02'], n: 2, qt: 6, nome: 'CLIENTE B', arm: 'BH', dt: '2026-11-20T12:00:00.000Z' })],
  ['400003', bloq({ e: ['02'], nome: '<img src=x onerror=alert(1)>', dt: '' })], ['400004', bloq({ nome: 'IMPLACIL FILIAL' })], ['12', bloq()], ['400005', bloq({ c: [], e: [] })]];

test('lista: resumo, ordem (mais parado primeiro, sem data no fim), parcial, IMPLACIL fora e filtros', () => {
  const r = B.listar({ savedAt: '2026-12-01T10:00:00Z', orders: [{ pedido: '400002' }], bloqueioPorPedido: BASE }, { agora: AGORA });
  assert.equal(r.semBase, false);
  assert.deepEqual(r.pedidos.map((x) => x.pedido), ['400002', '400001', '400003']);
  assert.deepEqual(r.resumo, { total: 3, credito: 2, estoque: 2, ambos: 1, parciais: 1, pecas: 14 });
  assert.deepEqual([r.pedidos[0].dias, r.pedidos[0].parcial, r.pedidos[0].motivo, r.pedidos[2].dias], [11, true, 'estoque', null]);
  assert.deepEqual(r.filiais, ['BH', 'Cambuci']);
  const f = (o) => B.listar({ bloqueioPorPedido: BASE, orders: [] }, Object.assign({ agora: AGORA }, o)).pedidos.map((x) => x.pedido);
  assert.deepEqual(f({ motivo: 'credito' }), ['400001', '400003']);
  assert.deepEqual(f({ motivo: 'ambos' }), ['400003']);
  assert.deepEqual(f({ filial: 'BH' }), ['400002']);
  assert.deepEqual(f({ busca: 'cliente b' }), ['400002']);
  assert.deepEqual(f({ busca: '400001' }), ['400001']);
});

test('base sem o campo não é "lista vazia": semBase avisa; base nova sem bloqueio é vazia de verdade', () => {
  assert.equal(B.listar({ orders: [] }).semBase, true);
  assert.equal(B.listar(null).semBase, true);
  const vazia = B.listar({ orders: [], bloqueioPorPedido: [] });
  assert.equal(vazia.semBase, false); assert.equal(vazia.resumo.total, 0);
  assert.ok(ler('bundle.js').includes('bloqueioPorPedido:sc9Bq}'), 'o parser grava o mapa mesmo vazio');
});

test('tela: sem HTML cru, CSV com as colunas da lista, ganchos nas duas páginas e arquivos servidos', () => {
  const ui = ler('bloqueados-ui.js');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(ui));
  const win = { Central: { h: () => ({}), icone: () => ({}) } }; win.window = win;
  require('node:vm').runInNewContext(ui, win);
  const t = win.BloqueadosUI._teste, x = B.listar({ bloqueioPorPedido: BASE, orders: [] }, { agora: AGORA }).pedidos[0];
  assert.equal(t.linhaCsv(x).length, t.CAB_CSV.length);
  assert.equal(t.consultaDe({ motivo: 'credito', filial: '', busca: ' a&b ' }), '?motivo=credito&busca=a%26b');
  assert.equal(t.diasTxt(0), 'desde hoje'); assert.equal(t.diasTxt(null), 'sem data');
  for (const p of ['vendedoras.html', 'prioridades.html']) assert.ok(ler(p).includes('/bloqueados-ui.js'), p);
  assert.ok(ler('prioridades.js').includes("['bloqueados'") && ler('vendedoras.js').includes('/api/vendedoras/bloqueados') && ler('vendedoras-inicio.js').includes("irPara('bloqueados')"));
});

async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-blq-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, cookie) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => ({})), headers: r.headers };
  };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  return { server, call, login, base, admin: await login({ password: process.env.APP_PASSWORD }), fechar: () => new Promise((r) => server.close(r)) };
}

test('rotas: só equipe com perfil de ocorrências e o link das vendedoras; filtros; script servido', async () => {
  const { call, login, base, admin, fechar } = await subir();
  try {
    const salvar = (extra) => call('/api/save', Object.assign({ orders: [], items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: '2026-12-01', faturamento: [], entregaInfo: [], valores: [] }, extra), admin);
    assert.equal((await salvar()).status, 200);
    const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, admin)).data.token;
    assert.equal((await call('/api/bloqueados', null, admin)).data.semBase, true);
    assert.equal((await salvar({ bloqueioPorPedido: BASE })).status, 200);
    assert.equal((await call('/api/bloqueados')).status, 401);
    assert.equal((await call('/api/vendedoras/bloqueados')).status, 401);
    assert.equal((await call('/api/vendedoras/bloqueados?k=errado')).status, 401);
    const v = await call('/api/vendedoras/bloqueados?motivo=estoque&filial=BH&k=' + encodeURIComponent(k));
    assert.equal(v.status, 200); assert.deepEqual(v.data.pedidos.map((x) => x.pedido), ['400002']); assert.equal(v.headers.get('cache-control'), 'no-store');
    const e = await call('/api/bloqueados?motivo=zzz', null, admin);
    assert.equal(e.data.resumo.total, 3);
    for (const [usuario, perfis, esperado] of [['qa_sem', ['transferencia'], 403], ['qa_com', ['ocorrencias'], 200]]) {
      assert.equal((await call('/api/usuarios', { acao: 'criar', usuario, nome: 'QA ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, admin)).status, 200);
      assert.equal((await call('/api/bloqueados', null, await login({ usuario, password: 'senha-' + usuario + '-xyz' }))).status, esperado, usuario);
    }
    for (const f of ['/bloqueados-ui.js', '/bloqueados.js']) assert.match((await fetch(base + f)).headers.get('content-type'), /javascript/);
  } finally { await fechar(); }
});
