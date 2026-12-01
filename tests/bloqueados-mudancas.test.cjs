// Bloqueios: o que mudou desde a última carga. Só o conjunto de pedidos da carga anterior é guardado (pequeno); o snapshot não é tocado.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const M = require('../bloqueados-mudancas.js');
const B = require('../bloqueados.js');

const RAIZ = path.join(__dirname, '..');
const AGORA = new Date('2026-12-01T12:00:00.000Z');
const bloq = (extra) => Object.assign({ c: ['01'], e: [], n: 1, qt: 4, nome: 'CLIENTE A', arm: 'Cambuci', dt: '2026-11-28T12:00:00.000Z' }, extra);
const carga = (em, pedidos, extra) => Object.assign({ savedAt: em, orders: [], bloqueioPorPedido: pedidos.map((p) => [p, bloq()]) }, extra || {});

test('comparar: novos, liberados e mais antigos; mesmo total e mesmas regras da lista de bloqueados', () => {
  const c1 = carga('2026-12-01T10:00:00.000Z', ['400001', '400002']), c2 = carga('2026-12-01T16:00:00.000Z', ['400002', '400003', '400004']);
  let meta = { bloqueios: M.registrarCarga(null, c1, null) };
  meta = { bloqueios: M.registrarCarga(meta, c2, c1) };
  const r = M.comparar({ snapshot: c2, meta, agora: AGORA });
  assert.equal(r.semComparacao, false); assert.equal(r.total, B.listar(c2, { agora: AGORA }).resumo.total, 'mesmo total do cartão e da aba');
  assert.deepEqual([r.novos, r.liberados], [2, 1]);
  assert.deepEqual(r.novosLista.map((x) => x.pedido).sort(), ['400003', '400004']); assert.deepEqual(r.liberadosLista, ['400001']);
  assert.equal(r.anteriorEm, '2026-12-01T10:00:00.000Z'); assert.equal(r.maisAntigos.length, 3);
  // contagem leve: só números
  const leve = M.comparar({ snapshot: c2, meta, agora: AGORA, soContagem: true });
  assert.equal(leve.novos, 2); assert.equal(leve.novosLista, undefined); assert.equal(leve.maisAntigos, undefined);
});

test('registro: guarda só os números; primeira carga usa a carga que já estava salva; salvar a mesma carga de novo não desloca; pedido liberado e bloqueado de novo volta a ser novo', () => {
  const c0 = carga('2026-12-01T08:00:00.000Z', ['400001']), c1 = carga('2026-12-01T10:00:00.000Z', ['400001', '400002']), c2 = carga('2026-12-01T16:00:00.000Z', ['400002']), c3 = carga('2026-12-02T09:00:00.000Z', ['400001', '400002']);
  const m1 = { bloqueios: M.registrarCarga(null, c1, c0) };
  assert.deepEqual(m1.bloqueios.anterior.pedidos, ['400001'], 'sem registro: parte da carga que estava salva');
  assert.deepEqual(m1.bloqueios.atual, { em: c1.savedAt, pedidos: ['400001', '400002'] });
  assert.deepEqual(Object.keys(m1.bloqueios.atual).sort(), ['em', 'pedidos'], 'sem cliente, valor nem código');
  assert.deepEqual(M.registrarCarga(m1, c1, c0), m1.bloqueios, 'mesma carga de novo: nada muda');
  const m2 = { bloqueios: M.registrarCarga(m1, c2, c1) };
  assert.equal(M.comparar({ snapshot: c2, meta: m2, agora: AGORA }).liberados, 1);
  const m3 = { bloqueios: M.registrarCarga(m2, c3, c2) };
  const r3 = M.comparar({ snapshot: c3, meta: m3, agora: AGORA });
  assert.deepEqual(r3.novosLista.map((x) => x.pedido), ['400001'], 'liberado numa carga e bloqueado de novo na seguinte: aparece como novo');
  assert.ok(JSON.stringify(m3).length < 400);
});

test('sem registro, sem campo ou fora de sincronia: pede nova carga em vez de mostrar zero falso', () => {
  const c = carga('2026-12-01T10:00:00.000Z', ['400001']);
  const sem = M.comparar({ snapshot: c, meta: null, agora: AGORA });
  assert.equal(sem.semComparacao, true); assert.match(sem.motivoSem, /próxima carga/); assert.equal(sem.novos, 0); assert.equal(sem.maisAntigos.length, 1);
  const antiga = M.comparar({ snapshot: { savedAt: '2026-11-01T00:00:00Z', orders: [] }, meta: null, agora: AGORA });
  assert.equal(antiga.semBase, true); assert.equal(antiga.semComparacao, true); assert.match(antiga.motivoSem, /Carregue o SC9 de novo/);
  assert.equal(M.registrarCarga({ bloqueios: { atual: { em: 'x', pedidos: ['1'] } } }, { orders: [] }, null).atual.pedidos[0], '1', 'carga sem o campo não apaga o registro');
  // registro atrás da carga salva (ex.: gravação do registro falhou): compara com o próprio "atual" do registro
  const atras = { bloqueios: { atual: { em: '2026-12-01T09:00:00.000Z', pedidos: ['400009'] } } };
  const r = M.comparar({ snapshot: c, meta: atras, agora: AGORA });
  assert.deepEqual([r.novos, r.liberados], [1, 1]);
  assert.equal(M.comparar({ snapshot: carga('2026-12-01T11:00:00.000Z', []), meta: { bloqueios: M.registrarCarga(null, c, null) }, agora: AGORA }).liberados, 1);
});

async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-mud-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, cookie) => { const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, data: await r.json().catch(() => ({})), headers: r.headers }; };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  return { dir, call, login, admin: await login({ password: process.env.APP_PASSWORD }), fechar: () => new Promise((r) => server.close(r)) };
}

test('rota: duas cargas seguidas mostram novos e liberados; o snapshot não cresce; permissões; contagem leve; carga sem o campo', async () => {
  const { dir, call, login, admin, fechar } = await subir();
  try {
    const salvar = (extra) => call('/api/save', Object.assign({ orders: [], items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: '2026-12-01', faturamento: [], entregaInfo: [], valores: [] }, extra), admin);
    const lista = (...ps) => ps.map((p) => [p, bloq({ nome: p === '400003' ? '<script>alert(1)</script>' : 'CLIENTE ' + p })]);
    assert.equal((await call('/api/bloqueados/mudancas')).status, 401);
    assert.equal((await call('/api/bloqueados/mudancas', null, admin)).data.semBase, true, 'nenhuma carga ainda');
    assert.equal((await salvar({ bloqueioPorPedido: lista('400001', '400002') })).status, 200);
    const primeira = (await call('/api/bloqueados/mudancas', null, admin)).data;
    assert.equal(primeira.semComparacao, true); assert.equal(primeira.total, 2);
    const antes = JSON.stringify((await call('/api/load', null, admin)).data).length;
    assert.equal((await salvar({ bloqueioPorPedido: lista('400002', '400003') })).status, 200);
    const r = (await call('/api/bloqueados/mudancas', null, admin)).data;
    assert.deepEqual([r.semComparacao, r.novos, r.liberados, r.total], [false, 1, 1, 2]);
    assert.equal(r.novosLista[0].pedido, '400003'); assert.equal(r.novosLista[0].cliente, '<script>alert(1)</script>', 'texto hostil só como texto (a tela usa textContent)');
    assert.deepEqual(r.liberadosLista, ['400001']);
    const depois = JSON.stringify((await call('/api/load', null, admin)).data);
    assert.ok(!depois.includes('anterior') && !depois.includes('cargas-meta'), 'o snapshot não leva o conjunto anterior');
    assert.ok(Math.abs(depois.length - antes) < 400, 'snapshot do mesmo tamanho');
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'cargas-meta.json'), 'utf8'));
    assert.deepEqual(meta.bloqueios.anterior.pedidos, ['400001', '400002']); assert.ok(JSON.stringify(meta.bloqueios).length < 500);
    const leve = (await call('/api/bloqueados/mudancas?contar=1', null, admin)).data;
    assert.deepEqual([leve.total, leve.novos, leve.liberados, leve.novosLista], [2, 1, 1, undefined]);
    // as linhas bloqueadas continuam fora das contas: a lista de bloqueados e o resumo seguem iguais
    assert.equal((await call('/api/bloqueados', null, admin)).data.resumo.total, r.total);
    // carga sem o campo (bundle antigo): avisa em vez de zerar, e o registro anterior fica
    assert.equal((await salvar({})).status, 200);
    const sem = (await call('/api/bloqueados/mudancas', null, admin)).data;
    assert.equal(sem.semBase, true); assert.equal(sem.semComparacao, true);
    for (const [usuario, perfis, esperado] of [['qa_sem', ['geral'], 403], ['qa_oc', ['ocorrencias'], 200]]) {
      assert.equal((await call('/api/usuarios', { acao: 'criar', usuario, nome: 'QA ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, admin)).status, 200);
      assert.equal((await call('/api/bloqueados/mudancas', null, await login({ usuario, password: 'senha-' + usuario + '-xyz' }))).status, esperado, usuario);
    }
    const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, admin)).data.token;
    assert.notEqual((await call('/api/vendedoras/bloqueados/mudancas?k=' + encodeURIComponent(k))).status, 200, 'a vendedora não tem esta rota');
  } finally { await fechar(); }
});
