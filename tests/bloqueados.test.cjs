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

test('lista: pedido bloqueado em mais de uma filial mostra e filtra por todas; base antiga (só arm) continua valendo', () => {
  const base = [['500001', bloq({ arm: 'Cambuci', fil: ['Cambuci', 'Tambore'] })], ['500002', bloq({ arm: 'BH' })], ['500003', bloq({ arm: 'Tambore', fil: ['Tambore', 'Tambore', ' ', 'Cambuci'] })]];
  const r = B.listar({ bloqueioPorPedido: base, orders: [] }, { agora: AGORA });
  const por = Object.fromEntries(r.pedidos.map((x) => [x.pedido, x]));
  assert.deepEqual(por['500001'].filiais, ['Cambuci', 'Tambore']); assert.equal(por['500001'].filial, 'Cambuci');
  assert.deepEqual(por['500002'].filiais, ['BH']);
  assert.deepEqual(por['500003'].filiais, ['Tambore', 'Cambuci'], 'sem repetir nem vazio');
  assert.deepEqual(r.filiais, ['BH', 'Cambuci', 'Tambore']);
  const f = (o) => B.listar({ bloqueioPorPedido: base, orders: [] }, Object.assign({ agora: AGORA }, o)).pedidos.map((x) => x.pedido).sort();
  assert.deepEqual(f({ filial: 'Tambore' }), ['500001', '500003']);
  assert.deepEqual(f({ filial: 'Cambuci' }), ['500001', '500003']);
  assert.deepEqual(f({ filial: 'BH' }), ['500002']);
});

test('contagem leve: soContagem devolve só o total (sem a lista) e igual ao da lista', () => {
  const snap = { savedAt: '2026-12-01T10:00:00Z', orders: [], bloqueioPorPedido: BASE };
  const leve = B.listar(snap, { agora: AGORA, soContagem: true }), cheia = B.listar(snap, { agora: AGORA });
  assert.deepEqual(Object.keys(leve).sort(), ['atualizadoEm', 'resumo', 'semBase']);
  assert.deepEqual(leve.resumo, { total: cheia.resumo.total }); assert.equal(leve.semBase, false);
  assert.equal(B.listar({ orders: [] }, { soContagem: true }).semBase, true);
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

// ---- tela com DOM de mentira: contagem leve, toques rápidos e foco ----
function telaDeMentira() {
  const h = (tag, props, ...filhos) => ({ tag, props: props || {}, filhos: filhos.flat(Infinity).filter((x) => x != null) });
  const Central = new Proxy({ h, icone: () => null, selo: () => null, esqueleto: () => null, vazio: () => null, dataHora: () => '' }, { get: (o, k) => (k in o ? o[k] : () => null) });
  const focos = [], elementos = new Map();
  const doc = { activeElement: null, getElementById: (id) => elementos.get(id) || null, querySelector: () => null };
  const win = { Central, document: doc, AbortController, setTimeout, clearTimeout };
  win.window = win;
  require('node:vm').runInNewContext(ler('bloqueados-ui.js'), win);
  const achar = (no, f, saida = []) => { if (no && typeof no === 'object') { if (f(no)) saida.push(no); for (const c of no.filhos || []) achar(c, f, saida); } return saida; };
  return { UI: win.BloqueadosUI, achar, focos, elementos, doc };
}

test('tela: cartão do Início pede só a contagem (?contar=1), nunca a lista inteira', async () => {
  const { UI } = telaDeMentira();
  const pedidos = [];
  const ctx = { chave: 'cartao', pedir: (c) => { pedidos.push(c); return Promise.resolve({ resumo: { total: 7 }, semBase: false }); }, redesenhar: () => {} };
  assert.equal(UI.total(ctx), null);
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(pedidos, ['?contar=1']);
  assert.equal(UI.total(ctx), 7);
  assert.equal(pedidos.length, 1, 'dentro de 1 minuto não pede de novo');
});

test('tela: toques rápidos cancelam a consulta antiga, ignoram resposta velha e não repetem a mesma consulta', async () => {
  const { UI, achar } = telaDeMentira();
  const chamadas = [];
  const ctx = {
    chave: 'rapido', redesenhar: () => {},
    pedir: (c, opc) => new Promise((resolve, reject) => {
      const x = { consulta: c, signal: opc && opc.signal, resolve, reject, abortada: false };
      if (x.signal) x.signal.addEventListener('abort', () => { x.abortada = true; reject(Object.assign(new Error('abortada'), { name: 'AbortError' })); });
      chamadas.push(x);
    })
  };
  const dados = (total) => ({ resumo: { total, credito: total, estoque: 0, ambos: 0, parciais: 0, pecas: 0 }, filiais: [], mostrando: total, total, pedidos: [], semBase: false, atualizadoEm: '' });
  const arvore = UI.tela(ctx);
  const select = achar({ filhos: arvore }, (n) => n.props && n.props.id === 'blq-motivo-rapido')[0];
  assert.equal(chamadas.length, 1, 'abrir a tela pede a lista uma vez');
  const espera = () => new Promise((r) => setTimeout(r, 10));
  select.props.onchange({ target: { value: 'credito' } }); await espera();
  select.props.onchange({ target: { value: 'estoque' } }); select.props.onchange({ target: { value: 'estoque' } }); await espera();
  select.props.onchange({ target: { value: 'estoque' } }); await espera();
  assert.deepEqual(chamadas.map((c) => c.consulta), ['', '?motivo=credito', '?motivo=estoque'], 'a mesma consulta repetida não vai de novo');
  assert.deepEqual(chamadas.map((c) => c.abortada), [true, true, false], 'as antigas foram canceladas');
  chamadas[2].resolve(dados(2));
  await new Promise((r) => setTimeout(r, 10));
  chamadas[0].resolve(dados(99)); // resposta velha chegando atrasada
  await new Promise((r) => setTimeout(r, 10));
  const lista = UI.tela(ctx);
  const resumo = achar({ filhos: lista }, (n) => n.props && n.props.id === 'blq-num-todos-rapido')[0];
  assert.equal(achar(resumo, (n) => n.props && n.props.class === 'num')[0].props.text, '2', 'vale a última consulta, não a resposta velha');
  assert.equal(chamadas.length, 3);
});

async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-blq-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test'; process.env.VENDEDORAS_LISTA_BLOQUEADOS = '1'; // a lista das vendedoras vem desligada por padrão; aqui ligamos para testar a rota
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
    const leve = await call('/api/vendedoras/bloqueados?contar=1&k=' + encodeURIComponent(k));
    assert.equal(leve.status, 200); assert.deepEqual(Object.keys(leve.data).sort(), ['atualizadoEm', 'resumo', 'semBase']); assert.deepEqual(leve.data.resumo, { total: 3 });
    assert.equal((await call('/api/bloqueados?contar=1')).status, 401, 'a contagem leve também exige login da equipe');
    assert.deepEqual((await call('/api/bloqueados?contar=1', null, admin)).data.resumo, { total: 3 });
    const e = await call('/api/bloqueados?motivo=zzz', null, admin);
    assert.equal(e.data.resumo.total, 3);
    for (const [usuario, perfis, esperado] of [['qa_sem', ['transferencia'], 403], ['qa_com', ['ocorrencias'], 200]]) {
      assert.equal((await call('/api/usuarios', { acao: 'criar', usuario, nome: 'QA ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, admin)).status, 200);
      assert.equal((await call('/api/bloqueados', null, await login({ usuario, password: 'senha-' + usuario + '-xyz' }))).status, esperado, usuario);
    }
    for (const f of ['/bloqueados-ui.js', '/bloqueados.js']) assert.match((await fetch(base + f)).headers.get('content-type'), /javascript/);
  } finally { await fechar(); }
});
