const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const crypto = require('node:crypto');

// Abas da Operação: "Conferência de erros" (ao lado de "Saída p/ Expedição", dentro do app principal) e o atalho "Distribuição" (no fim da Operação; a tela continua em /distribuicao.html).
// Quem vê (administrador, perfil da Saída, perfis próprios), posição no menu e na barra de abas, só a Conferência é embutida (mesma origem), 401/403 intactos.
const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');

/* ---------- navegador falso: o suficiente para rodar abas-extras.js e navigation.js sem DOM de verdade ---------- */
function elemento() {
  const e = { dataset: {}, style: {}, children: [], classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, appendChild(c) { e.children.push(c); return c; }, append() {}, addEventListener() {}, setAttribute() {}, remove() {}, isConnected: true };
  return e;
}
function navegador(sessao) {
  const doc = {
    readyState: 'complete', getElementById: () => elemento(), querySelector: () => null, querySelectorAll: () => [], createElement: () => elemento(), addEventListener() {}
  };
  class Obs { observe() {} takeRecords() { return []; } }
  const R = (() => {
    const estados = []; let cursor = 0;
    return {
      Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: { ...props, children }, key: props && props.key }),
      useState: (inicial) => { const i = cursor++; if (!(i in estados)) estados[i] = typeof inicial === 'function' ? inicial() : inicial; return [estados[i], (n) => { estados[i] = typeof n === 'function' ? n(estados[i]) : n; }]; },
      useEffect() {}, _zerar: () => { cursor = 0; }
    };
  })();
  const root = {
    document: doc, React: R, MutationObserver: Obs, addEventListener() {}, setTimeout: (f) => { f(); return 1; }, innerHeight: 800, scrollY: 0,
    localStorage: { getItem: () => 'false', setItem() {} }, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    fetch: async (url) => ({ ok: true, json: async () => sessao })
  };
  const ctx = vm.createContext({ window: root, React: R, console });
  vm.runInContext(ler('abas-extras.js'), ctx);
  return { root, R, ctx };
}
const sessaoDe = (role, perfis, authed = true) => ({ authed, role: authed ? role : null, usuario: 'x', nome: 'Pessoa x', perfis });
async function comSessao(sessao) {
  const n = navegador(sessao);
  await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r));
  return n;
}
const ids = (n) => Array.from(n.root.SC9AbasExtras.itens(), (i) => i.id);

test('quem vê cada aba: administrador vê as duas; Saída p/ Expedição e conferencia_erros veem só a Conferência; distribuicao vê só a Distribuição; os demais perfis e sessão sem login não veem nenhuma', async () => {
  assert.deepEqual(ids(await comSessao(sessaoDe('admin', []))), ['conferencia-erros', 'pedido-romaneio', 'distribuicao']);
  assert.deepEqual(ids(await comSessao(sessaoDe('operador', ['saida']))), ['conferencia-erros', 'pedido-romaneio'], 'a Conferência e o Pedido seguem o acesso à Saída p/ Expedição');
  assert.deepEqual(ids(await comSessao(sessaoDe('operador', ['conferencia_erros']))), ['conferencia-erros'], 'perfil antigo continua valendo');
  assert.deepEqual(ids(await comSessao(sessaoDe('operador', ['distribuicao']))), ['pedido-romaneio', 'distribuicao']);
  assert.deepEqual(ids(await comSessao(sessaoDe('operador', ['saida', 'distribuicao']))), ['conferencia-erros', 'pedido-romaneio', 'distribuicao']);
  for (const p of [['geral'], ['recebimento'], ['despacho'], ['exp_bipar'], ['exp_planilha'], ['exp_pod'], ['ocorrencias'], ['controle0201'], ['gestao_setor'], ['alteracoes', 'cadastro']]) assert.deepEqual(ids(await comSessao(sessaoDe('operador', p))), [], 'sem aba para ' + p.join(','));
  assert.deepEqual(ids(await comSessao(sessaoDe('admin', [], false))), [], 'sem sessão: nada');
  const sem = navegador(sessaoDe('admin', [])); assert.deepEqual(ids(sem), [], 'antes de a sessão chegar não aparece nada');
});

test('posição: Conferência de erros logo depois de Saída p/ Expedição e Distribuição por último, na Operação', async () => {
  const n = await comSessao(sessaoDe('admin', []));
  const itens = Array.from(n.root.SC9AbasExtras.itens());
  assert.equal(itens.find((i) => i.id === 'conferencia-erros').apos, 'saida');
  assert.equal(itens.find((i) => i.id === 'distribuicao').apos, '', 'Distribuição não acompanha nenhuma tela: vai para o fim');
  assert.equal(itens.find((i) => i.id === 'distribuicao').link, '/distribuicao.html', 'Distribuição é um atalho para a página própria, não uma tela embutida'); assert.equal(itens.find((i) => i.id === 'conferencia-erros').link, '');
  assert.deepEqual(Array.from(itens, (i) => i.id), ['conferencia-erros', 'pedido-romaneio', 'distribuicao']); assert.equal(itens.find((i) => i.id === 'pedido-romaneio').link, '', 'Pedido abre embutido, na mesma origem');
  // menu lateral (navigation.js)
  vm.runInContext(ler('navigation.js'), n.ctx);
  const links = (tree) => { const achados = []; (function visita(no) { if (!no || typeof no !== 'object') return; if (String(no.props && no.props.className || '').split(' ').includes('sc9-nav-link')) achados.push(no); for (const f of ((no.props && no.props.children) || []).flat(Infinity)) visita(f); })(tree); return achados; };
  const render = (tabs, active, query) => { n.R._zerar(); let tree = n.root.SC9Navigation({ tabs, active, onNavigate() {} }); if (query) { tree = n.root.SC9Navigation({ tabs, active, onNavigate() {} }); } return tree; };
  const completo = [['geral', 'Geral'], ['fluxo', 'Fluxo'], ['controle0201', 'Controle'], ['saida', 'Saída p/ Expedição'], ['recebimento', 'Recebimento'], ['expedicao', 'Expedição'], ['movimentacao', 'Movimentação'], ['separadores', 'Separadores']];
  const chaves = (tabs) => links(render(tabs, 'saida')).map((l) => String(l.key));
  assert.deepEqual(chaves(completo), ['geral', 'fluxo', 'controle0201', 'saida', 'extra-conferencia-erros', 'extra-pedido-romaneio', 'recebimento', 'expedicao', 'movimentacao', 'extra-distribuicao', 'separadores']);
  assert.deepEqual(chaves([['retem26', 'Retem'], ['gaveta', 'Gaveta'], ['ocorrencias', 'Ocorrências']]), ['retem26', 'gaveta', 'ocorrencias', 'extra-conferencia-erros', 'extra-pedido-romaneio', 'extra-distribuicao'], 'tela inicial do administrador (sem Saída): as duas ficam no fim da Operação');
  assert.deepEqual(chaves([['geral', 'Geral']]), ['geral', 'extra-conferencia-erros', 'extra-pedido-romaneio', 'extra-distribuicao'], 'a seção Operação aparece mesmo sem nenhuma tela dela');
  // clicar abre a aba extra e fecha o menu; clicar numa tela do SC9 fecha a aba extra
  const dl = links(render(completo, 'saida')).find((l) => l.key === 'extra-distribuicao'); assert.equal(dl.type, 'a'); assert.equal(dl.props.href, '/distribuicao.html');
  const todos = links(render(completo, 'saida')), conf = todos.find((l) => l.key === 'extra-conferencia-erros');
  conf.props.onClick(); assert.equal(n.root.SC9AbasExtras.ativo(), 'conferencia-erros');
  const nativo = links(render(completo, 'saida')).find((l) => l.key === 'saida'); assert.ok(!/is-active/.test(nativo.props.className), 'com a aba extra aberta, a Saída deixa de parecer ativa');
  nativo.props.onClick(); assert.equal(n.root.SC9AbasExtras.ativo(), null);
  // quem não tem o perfil não recebe item nenhum e o menu fica como antes
  const so = await comSessao(sessaoDe('operador', ['geral'])); vm.runInContext(ler('navigation.js'), so.ctx);
  so.R._zerar(); assert.deepEqual(links(so.root.SC9Navigation({ tabs: completo, active: 'geral', onNavigate() {} })).map((l) => String(l.key)), completo.map((t) => t[0]));
});

test('arquivos: index.html carrega o script e o CSS das abas antes do bundle; o bundle.js e o parser do SC9 não foram tocados', () => {
  const html = ler('index.html');
  assert.ok(html.indexOf('/abas-extras.js') > 0 && html.indexOf('/abas-extras.js') < html.indexOf('/bundle.js'), 'o script entra antes do bundle');
  assert.ok(html.includes('/abas-extras.css')); assert.ok(html.indexOf('/despacho-avisos.js') > html.indexOf('/abas-extras.js') && html.indexOf('/despacho-avisos.js') < html.indexOf('/bundle.js'));
  const js = ler('abas-extras.js');
  assert.match(js, /\/conferencia-erros\.html/); assert.match(js, /link: '\/distribuicao\.html'/); assert.match(js, /embed=1/); assert.ok(!/url: '\/distribuicao\.html'/.test(js), 'a Distribuição não é embutida');
  assert.ok(!/https?:\/\//.test(js.replace(/\/\*[\s\S]*?\*\//g, '')), 'nenhum endereço externo');
  assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|eval\(|new Function/.test(js), 'nada de HTML montado como texto');
  assert.ok(ler('erros-ui.js').includes("get('embed') === '1'") && ler('distribuicao-ui.js').includes("get('embed') === '1'"), 'as páginas entendem ?embed=1 (sem a faixa da marca)');
  assert.match(ler('erros.css'), /body\.embed \.topo \{ display: none; \}/); assert.match(ler('distribuicao.css'), /body\.embed \.topo \{ display: none; \}/);
});

/* ---------- servidor de verdade ---------- */
async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-abas-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const hdr = { 'Content-Type': 'application/json', 'X-Sc9-App': '1' };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: hdr, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  const admin = await login({ password: process.env.APP_PASSWORD });
  const como = (cookie) => (rota, corpo, extra) => fetch(base + rota, { method: corpo ? 'POST' : 'GET', headers: Object.assign({}, hdr, cookie ? { Cookie: cookie } : {}, extra || {}), body: corpo ? JSON.stringify(corpo) : undefined });
  const adm = como(admin);
  const criar = async (usuario, perfis) => { const r = await adm('/api/usuarios', { acao: 'criar', usuario, nome: 'Pessoa ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }); assert.equal(r.status, 200, 'criar ' + usuario); return como(await login({ usuario, password: 'senha-' + usuario + '-xyz' })); };
  return { base, adm, criar, sem: como(null), fechar: () => new Promise((r) => server.close(r)) };
}

test('servidor: script e CSS das abas são servidos; a Conferência só abre embutida na mesma origem (X-Frame-Options SAMEORIGIN e frame-ancestors self, inclusive no 304); o resto continua protegido', async () => {
  const { base, fechar } = await subir();
  try {
    for (const f of ['abas-extras.js', 'abas-extras.css', 'despacho-avisos.js']) { const r = await fetch(base + '/' + f); assert.equal(r.status, 200, f); assert.match(r.headers.get('content-type') || '', f.endsWith('.js') ? /javascript/ : /css/); }
    for (const pagina of ['conferencia-erros.html']) {
      const r = await fetch(base + '/' + pagina); assert.equal(r.status, 200);
      const csp = r.headers.get('content-security-policy') || '';
      assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN', pagina);
      assert.match(csp, /frame-ancestors 'self'/); assert.match(csp, /default-src 'none'/); assert.match(csp, /script-src 'self'/); assert.match(csp, /connect-src 'self'/);
      assert.ok(!/https?:\/\//.test(csp), 'nada de origem externa na política: ' + csp);
      assert.ok(!/frame-ancestors[^;]*(\*|https?:)/.test(csp), 'só a própria origem pode embutir');
      assert.doesNotMatch(r.headers.get('content-security-policy-report-only') || '', /frame-ancestors 'none'/, 'o relatório global não acusa a moldura legítima');
      const r2 = await fetch(base + '/' + pagina, { headers: { 'If-None-Match': r.headers.get('etag') } }); assert.equal(r2.status, 304);
      assert.equal(r2.headers.get('x-frame-options'), 'SAMEORIGIN', pagina + ' (304)'); assert.match(r2.headers.get('content-security-policy'), /frame-ancestors 'self'/, pagina + ' (304)');
    }
    for (const pagina of ['distribuicao.html']) { const r = await fetch(base + '/' + pagina); assert.equal(r.status, 200); assert.equal(r.headers.get('x-frame-options'), 'DENY', pagina + ' não é embutida'); assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/); }
    const inicio = await fetch(base + '/'); assert.equal(inicio.headers.get('x-frame-options'), 'DENY', 'o app principal continua não embutível');
    assert.match(inicio.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
    for (const f of ['vendedoras.html', 'prioridades.html', 'fechamento-dia.html']) { const r = await fetch(base + '/' + f); assert.equal(r.headers.get('x-frame-options'), 'DENY', f); assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/, f); }
    assert.ok(!(await (await fetch(base + '/server.js')).text()).includes('SERVABLE'), 'o código do servidor continua não servido');
  } finally { await fechar(); }
});

test('acesso: Saída p/ Expedição lança a conferência (sem perfil extra) mas não lê nada de análise; Distribuição só para administrador e perfil distribuicao; 401 sem sessão', async () => {
  const { adm, criar, sem, fechar } = await subir();
  try {
    const saida = await criar('so.saida', ['saida']), conf = await criar('so.conf', ['conferencia_erros']), dist = await criar('so.dist', ['distribuicao']), receb = await criar('so.receb', ['recebimento']);
    // sessão (usada pelo script das abas para decidir o que mostrar)
    const sess = async (u) => (await (await u('/api/session')).json());
    assert.deepEqual((await sess(saida)).perfis, ['saida']); assert.equal((await sess(adm)).role, 'admin'); assert.equal((await sess(sem)).authed, false);
    // lançar
    for (const [nome, u] of [['saída', saida], ['conferencia_erros', conf], ['administrador', adm]]) { assert.equal((await u('/api/erros/eu')).status, 200, 'eu ' + nome); assert.equal((await u('/api/erros/pedido?pedido=345001')).status, 200, 'pedido ' + nome); }
    for (const [nome, u] of [['distribuição', dist], ['recebimento', receb]]) { assert.equal((await u('/api/erros/eu')).status, 403, 'eu ' + nome); assert.equal((await u('/api/erros/registrar', { pedido: '1' })).status, 403, 'registrar ' + nome); }
    assert.equal((await sem('/api/erros/eu')).status, 401); assert.equal((await sem('/api/erros/registrar', { pedido: '1' })).status, 401);
    // ler análise: só o administrador, inclusive para quem tem a Saída
    for (const rota of ['/api/erros/painel', '/api/erros/lista', '/api/erros/config', '/api/erros/acessos', '/api/erros/historico?pedido=345001']) {
      assert.equal((await sem(rota)).status, 401, rota + ' sem sessão');
      for (const [nome, u] of [['saída', saida], ['conferencia_erros', conf], ['distribuição', dist]]) assert.equal((await u(rota)).status, 403, rota + ' ' + nome);
      assert.equal((await adm(rota)).status, 200, rota + ' administrador');
    }
    // Distribuição
    for (const rota of ['/api/distribuicao/config', '/api/distribuicao/estado', '/api/distribuicao/andamento']) {
      assert.equal((await sem(rota)).status, 401, rota); assert.equal((await saida(rota)).status, 403, rota + ' saída'); assert.equal((await conf(rota)).status, 403, rota + ' conferência');
      assert.equal((await dist(rota)).status, 200, rota + ' distribuição'); assert.equal((await adm(rota)).status, 200, rota + ' administrador');
    }
    // painel de acessos do administrador: quem tem a Saída aparece como "automático" para a Conferência
    const painel = await (await adm('/api/acessos-qualidade')).json();
    const u = (l) => painel.usuarios.find((x) => x.usuario === l);
    assert.equal(u('so.saida').conferenciaViaSaida, true); assert.equal(u('so.conf').conferenciaViaSaida, false); assert.equal(u('so.dist').conferenciaViaSaida, false);
    assert.equal((await saida('/api/acessos-qualidade')).status, 403);
    // a tela "Acessos" do bundle não conhece os perfis novos e não os tira ao salvar
    await adm('/api/acessos-qualidade', { usuario: 'so.saida', perfil: 'distribuicao', conceder: true });
    assert.equal((await adm('/api/usuarios', { acao: 'perfis', usuario: 'so.saida', perfis: ['saida', 'gaveta'] })).status, 200);
    const perfis = (await (await adm('/api/usuarios')).json()).usuarios.find((x) => x.usuario === 'so.saida').perfis.slice().sort();
    assert.deepEqual(perfis, ['distribuicao', 'gaveta', 'saida']);
    assert.equal((await saida('/api/distribuicao/estado')).status, 200, 'a Distribuição concedida continua depois de salvar a tela Acessos');
  } finally { await fechar(); }
});

test('aviso do Despacho (cliente): só administrador e despacho, texto como textContent, consulta leve com ETag, sem nome de separador para o Despacho', () => {
  const js = ler('despacho-avisos.js');
  assert.match(js, /s\.admin \|\| s\.perfis\.includes\('despacho'\)/, 'só administrador e perfil despacho');
  assert.ok(!/\.innerHTML\s*=|insertAdjacentHTML|eval\(|new Function/.test(js), 'nada de HTML montado como texto');
  assert.match(js, /If-None-Match/); assert.match(js, /INTERVALO_MS = 120000/); assert.match(js, /visibilityState === 'visible'/);
  assert.match(js, /\/api\/despacho\/finalizados\/visto/); assert.match(js, /admin \? \['Separador'\]/, 'a coluna do separador só existe para o administrador');
  assert.ok(!/https?:\/\//.test(js.replace(/\/\*[\s\S]*?\*\//g, '')), 'nenhum endereço externo');
});
