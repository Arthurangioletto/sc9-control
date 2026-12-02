// Central de acompanhamento (vendedoras): nomes das etapas, etapa deduzida, itens/peças, atualização automática (polling, aba oculta, recuo),
// faixa "Sem conexão" e resposta condicional (ETag/304) do rastreio de um pedido.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const R = require('../rastreio.js');
const A = require('../vendedoras-auto.js');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const AGORA = new Date('2026-11-24T15:00:00.000Z');
const linha = (o) => Object.assign({ pedido: '0355386', armazem: 'Cambuci', nf: '', nome: 'CLIENTE ALFA', cliente: '001', dt: '2026-11-18', dtLiberacaoHora: '2026-11-18T12:10:00.000Z', qt: 5, itens: 2, status: 'Pendente', transportadora: '4', separador: '', conferente: '' }, o || {});
const snap = (orders, extra) => Object.assign({ savedAt: '2026-11-24T14:00:00.000Z', orders, faturamento: [], entregaInfo: [] }, extra || {});
const por = (r, cod) => r.etapas.find((e) => e.cod === cod);

/* ---------- 1) nomes das etapas ---------- */
test('etapas: nomes novos na tela da vendedora, mesmos códigos e mesma ordem', () => {
  const s = snap([linha({ pickEnd: '2026-11-18T15:00:00.000Z', confEnd: '2026-11-19T11:00:00.000Z' })]);
  let r = R.montarRastreio(s, '355386', { agora: AGORA });
  assert.deepEqual(r.etapas.map((e) => e.cod), ['liberado', 'sep', 'conf', 'fat', 'saida', 'desp']);
  assert.equal(por(r, 'liberado').titulo, 'Pedido recebido');
  assert.equal(por(r, 'fat').titulo, 'Aguardando faturamento');
  assert.match(r.resumo.texto, /Separação e conferência registradas, mas o pedido ainda não desceu para a expedição\. Falta emitir a nota fiscal\./);
  r = R.montarRastreio(snap([linha({ nf: '885234', pickEnd: '2026-11-18T15:00:00.000Z', confEnd: '2026-11-19T11:00:00.000Z' })], { faturamento: [['885234', '2026-11-20T18:00:00.000Z']] }), '355386', { agora: AGORA });
  assert.equal(por(r, 'fat').titulo, 'Faturado');
  const todos = JSON.stringify(r);
  for (const velho of ['Pedido liberado', 'Faturado (nota fiscal)', 'Aguardando nota fiscal']) assert.ok(!todos.includes(velho), velho);
  // a mensagem para a cliente e a etapa do store seguem pelo código, não pelo título
  assert.match(R.mensagemParaCliente(R.montarRastreio(s, '355386', { agora: AGORA })), /em preparação no estoque e ainda não foi levado para a expedição/);
  assert.equal(require('../solicitacoes-store.js').etapaDoRastreio(R.montarRastreio(s, '355386', { agora: AGORA })), 'conferido');
});

/* ---------- 2) etapa deduzida ---------- */
test('etapa inferida: só a que está feita por dedução da seguinte (sem confirmação e sem horário) e nunca inventa horário', () => {
  // só a nota existe: separação e conferência não têm nenhuma confirmação própria
  let r = R.montarRastreio(snap([linha({ nf: '885234', status: 'Enviado' })]), '355386', { agora: AGORA });
  for (const cod of ['sep', 'conf']) { const e = por(r, cod); assert.equal(e.estado, 'feita'); assert.equal(e.inferida, true, cod); assert.equal(e.quando, '', 'sem horário inventado'); assert.equal(e.semHorario, true); }
  assert.equal(por(r, 'liberado').inferida, undefined, 'a liberação é o próprio dado do pedido');
  assert.equal(por(r, 'fat').inferida, undefined, 'a nota existe: é confirmação própria, mesmo sem data de emissão');
  assert.equal(por(r, 'fat').semHorario, true);
  assert.equal(por(r, 'fat').nota, 'Horário não registrado');
  // separador/conferente gravados (confirmação própria) mas sem horário: feita, sem horário, mas NÃO deduzida
  r = R.montarRastreio(snap([linha({ nf: '885234', status: 'Enviado', separador: 'JOSE', conferente: 'MARIA' })]), '355386', { agora: AGORA });
  for (const cod of ['sep', 'conf']) { const e = por(r, cod); assert.equal(e.estado, 'feita'); assert.equal(e.inferida, undefined, cod); assert.equal(e.semHorario, true); }
  assert.ok(!JSON.stringify(r).includes('JOSE'));
  // separação com horário e conferência sem nada, mas a nota saiu: só a conferência é deduzida
  r = R.montarRastreio(snap([linha({ nf: '885234', status: 'Enviado', pickEnd: '2026-11-18T15:00:00.000Z', separador: 'JOSE' })]), '355386', { agora: AGORA });
  assert.equal(por(r, 'sep').inferida, undefined); assert.equal(por(r, 'sep').quando, '2026-11-18T15:00:00.000Z');
  assert.equal(por(r, 'conf').inferida, true);
  // etapas pendentes/atuais nunca são inferidas; o estado e os cálculos seguem iguais (feita)
  r = R.montarRastreio(snap([linha({ pickEnd: '2026-11-18T15:00:00.000Z', separador: 'JOSE' })]), '355386', { agora: AGORA });
  assert.ok(r.etapas.every((e) => !e.inferida));
  // despachado só pela planilha de entrega: tudo antes do despacho, menos a liberação, é deduzido; o despacho tem a data
  r = R.montarRastreio(snap([linha({ status: 'Enviado' })], { entregaInfo: [['0355386', { data: '2026-11-22T03:00:00.000Z' }]] }), '355386', { agora: AGORA });
  assert.deepEqual(r.etapas.map((e) => e.estado), Array(6).fill('feita'));
  assert.deepEqual(r.etapas.map((e) => Boolean(e.inferida)), [false, true, true, true, true, false]);
  assert.equal(r.etapas[5].soData, true); assert.equal(r.resumo.nivel, 'concluido');
  assert.equal(require('../solicitacoes-store.js').etapaDoRastreio(r), 'despachado');
});

test('tela: etapa deduzida mostra "Concluído (horário não registrado)" com visual próprio e sem texto de servidor em HTML', () => {
  const v = ler('vendedoras.js'), css = ler('central.css');
  assert.match(v, /e\.inferida\) return \['Concluído \(horário não registrado\)'\]/);
  assert.match(v, /'ped-passo ' \+ e\.estado \+ \(e\.inferida \? ' inferida' : ''\)/);
  assert.match(css, /\.orbe\.feita\.inferida/); assert.match(css, /\.ped-passo\.feita\.inferida/);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(v + ler('vendedoras-auto.js')));
});

/* ---------- 3) itens e peças, data de entrada ---------- */
test('detalhes: peças e itens (linhas) reais do rastreio, somando os armazéns; a tela mostra Peças, Itens (linhas) e Data de entrada', () => {
  const r = R.montarRastreio(snap([linha({ qt: 3, itens: 2 }), linha({ armazem: 'BH', qt: 2, itens: 4 })]), '355386', { agora: AGORA });
  assert.equal(r.detalhes.pecas, 5); assert.equal(r.detalhes.linhas, 6);
  assert.equal(r.detalhes.liberadoEm, '2026-11-18T12:10:00.000Z');
  const v = ler('vendedoras.js');
  assert.match(v, /C\.fato\('pacote', 'Peças', d\.pecas \? String\(d\.pecas\) : ''\), C\.fato\('lista', 'Itens \(linhas\)', d\.linhas \? String\(d\.linhas\) : ''\), C\.fato\('calendario', 'Data de entrada', d\.liberadoEm/);
});

/* ---------- 4) atualização automática ---------- */
function relogio() {
  const r = { t: 0, timers: new Map(), id: 0 };
  r.setTimeout = (f, ms) => { const id = ++r.id; r.timers.set(id, { f, em: r.t + ms, ms }); return id; };
  r.clearTimeout = (id) => r.timers.delete(id);
  r.agora = () => r.t;
  r.ativos = () => [...r.timers.values()];
  r.avancar = async (ms) => { r.t += ms; for (const [id, x] of [...r.timers]) if (x.em <= r.t) { r.timers.delete(id); x.f(); await new Promise((ok) => setImmediate(ok)); } };
  return r;
}
function montar(extra) {
  const c = relogio(), est = { visivel: true, pedido: true, chamadas: 0, resultado: { ok: true, status: 200 } };
  const auto = A.criar(Object.assign({ consultar: async () => { est.chamadas++; return est.resultado; }, visivel: () => est.visivel, temPedido: () => est.pedido, agora: c.agora, setTimeout: c.setTimeout, clearTimeout: c.clearTimeout }, extra || {}));
  return { c, est, auto };
}

test('auto: consulta a cada 90 s com a aba visível e pedido aberto', async () => {
  const { c, est, auto } = montar();
  auto.registrar(true); // acabou de consultar
  assert.equal(c.ativos().length, 1); assert.equal(c.ativos()[0].ms, 90000);
  await c.avancar(89000); assert.equal(est.chamadas, 0);
  await c.avancar(1000); assert.equal(est.chamadas, 1);
  assert.equal(c.ativos()[0].ms, 90000, 'reagenda no mesmo ritmo');
  await c.avancar(90000); assert.equal(est.chamadas, 2);
});

test('auto: aba oculta não consulta; ao voltar consulta na hora; sem pedido aberto não há relógio', async () => {
  const { c, est, auto } = montar();
  auto.registrar(true);
  est.visivel = false; auto.aoVisibilidade();
  assert.equal(c.ativos().length, 0, 'pausou');
  await c.avancar(10 * 60000); assert.equal(est.chamadas, 0, 'nenhuma consulta com a aba oculta');
  est.visivel = true; auto.aoVisibilidade();
  await new Promise((ok) => setImmediate(ok));
  assert.equal(est.chamadas, 1, 'voltou: consulta imediata');
  assert.equal(c.ativos().length, 1); assert.equal(c.ativos()[0].ms, 90000, 'e retoma o ritmo normal');
  // timer que dispara com a aba oculta não consulta
  est.visivel = false; await c.avancar(90000); assert.equal(est.chamadas, 1);
  // sem pedido aberto: voltar à aba não consulta e não agenda
  est.visivel = true; est.pedido = false; auto.aoVisibilidade(); auto.garantir(); auto.registrar(true);
  await c.avancar(10 * 60000); assert.equal(est.chamadas, 1); assert.equal(c.ativos().length, 0);
  // abriu um pedido de novo: garantir() liga o relógio sem reiniciar o que já corre
  est.pedido = true; auto.garantir(); assert.equal(c.ativos().length, 1);
  const id = [...c.timers.keys()][0]; auto.garantir(); assert.deepEqual([...c.timers.keys()], [id]);
});

test('auto: voltar à aba logo depois de uma consulta não repete a consulta (limite de requisições)', async () => {
  const { c, est, auto } = montar();
  auto.registrar(true); await c.avancar(5000);
  est.visivel = false; auto.aoVisibilidade(); est.visivel = true; auto.aoVisibilidade();
  await new Promise((ok) => setImmediate(ok));
  assert.equal(est.chamadas, 0, 'foi há 5 s: só reagenda'); assert.equal(c.ativos().length, 1);
});

test('auto: falha recua 90 -> 180 -> 300 s (e fica em 300) e o primeiro sucesso volta a 90 s', async () => {
  const { c, est, auto } = montar();
  est.resultado = { ok: false, status: 0 };
  auto.registrar(true);
  const esperas = [];
  for (let i = 0; i < 4; i++) { const ms = c.ativos()[0].ms; esperas.push(ms / 1000); await c.avancar(ms); }
  esperas.push(c.ativos()[0].ms / 1000);
  assert.deepEqual(esperas, [90, 180, 300, 300, 300]);
  est.resultado = { ok: true, status: 200 };
  await c.avancar(300000);
  assert.equal(c.ativos()[0].ms, 90000, 'voltou ao normal');
  // consulta que lança erro também conta como falha
  const b = montar({ consultar: async () => { throw Object.assign(new Error('x'), { status: 503 }); } });
  b.auto.registrar(true); await b.c.avancar(90000); assert.equal(b.c.ativos()[0].ms, 180000);
  // 429 (limite de requisições) vai direto ao intervalo mais longo
  const l = montar(); l.est.resultado = { ok: false, status: 429 };
  l.auto.registrar(true); await l.c.avancar(90000); assert.equal(l.c.ativos()[0].ms, 300000);
  // consulta manual que falha também recua; manual que dá certo volta ao normal
  const m = montar(); m.auto.registrar(false, 0); assert.equal(m.c.ativos()[0].ms, 180000); m.auto.registrar(true); assert.equal(m.c.ativos()[0].ms, 90000);
});

test('auto: nunca duas consultas ao mesmo tempo e o ritmo máximo é 1 consulta a cada 90 s (bem abaixo do limite do servidor)', async () => {
  let abertas = 0, maximo = 0, total = 0, solta;
  const { c, est, auto } = montar({ consultar: () => { abertas++; total++; maximo = Math.max(maximo, abertas); return new Promise((ok) => { solta = () => { abertas--; ok({ ok: true, status: 200 }); }; }); } });
  auto.registrar(true); await c.avancar(90000);
  est.visivel = false; auto.aoVisibilidade(); est.visivel = true; auto.aoVisibilidade(); // volta com uma consulta ainda em andamento
  assert.equal(maximo, 1); solta(); await new Promise((ok) => setImmediate(ok));
  assert.equal(total, 1);
  const porMinuto = 60 / A.INTERVALOS_S[0];
  assert.ok(porMinuto < 1, 'menos de 1 consulta por minuto por aba');
  const srv = ler('server.js');
  assert.match(srv, /limiteVendedoras\("vc\|" \+ ip, 120, 60 \* 1000\)/, 'limite do servidor continua valendo (120/min por IP)');
});

test('tela: a página liga o relógio (visibilitychange), mostra "Atualizado às", botão Atualizar e a faixa "Sem conexão" sem apagar o último resultado', () => {
  const v = ler('vendedoras.js'), h = ler('vendedoras.html');
  assert.match(h, /vendedoras-auto\.js/); assert.ok(h.indexOf('/vendedoras-auto.js') < h.indexOf('/vendedoras.js'));
  assert.match(v, /addEventListener\('visibilitychange', \(\) => auto\.aoVisibilidade\(\)\)/);
  assert.match(v, /'Atualizado às '/); assert.match(v, /text: estado\.atualizando \? 'Atualizando…' : 'Atualizar'/);
  assert.match(v, /'Sem conexão\. Mostrando o que foi visto às ' \+ /);
  assert.match(v, /if \(silencioso && estado\.consulta\) estado\.semConexao = true;/, 'falha silenciosa mantém o resultado');
  assert.match(v, /else \{ estado\.erro = e\.message/, 'primeira consulta que falha continua mostrando o erro de sempre');
  assert.match(v, /'If-None-Match'/); assert.match(v, /if \(r\.status === 304\) return \{ naoMudou: true \}/);
  assert.match(v, /pedidoAberto = \(\) => estado\.tela === 'rastrear'/);
  assert.ok(!/estado\.tela === 'rastrear' && estado\.consulta && estado\.consulta\.achado && !estado\.carregando\) consultar/.test(v), 'o antigo poll de 60 s do pedido aberto saiu (agora é o relógio com recuo)');
  const css = ler('central.css'); assert.match(css, /\.atualiza-linha/); assert.match(css, /\.aviso\.sem-conexao/);
  assert.match(ler('server.js'), /SERVABLE\.add\("vendedoras-auto\.js"\)/);
});

/* execução real do desenho: texto da faixa e da barra, com DOM mínimo (sem innerHTML) */
test('tela (execução): faixa "Sem conexão" e barra "Atualizado às" saem como textContent', () => {
  const vm = require('node:vm');
  const src = ler('vendedoras.js');
  const no = (tag) => ({ tag, filhos: [], attrs: {}, set textContent(v) { this._t = String(v); }, get textContent() { return this._t != null ? this._t : this.filhos.map((f) => f.textContent).join(''); } });
  const h = (tag, attrs, ...filhos) => { const n = no(tag); Object.assign(n.attrs, attrs || {}); if (attrs && attrs.text != null) n._t = String(attrs.text); const add = (f) => { if (Array.isArray(f)) f.forEach(add); else if (f != null) n.filhos.push(typeof f === 'object' ? f : Object.assign(no('#t'), { _t: String(f) })); }; filhos.forEach(add); return n; };
  const doc = { getElementById: () => ({ replaceChildren() {} }), addEventListener() {}, hidden: false, activeElement: null, querySelector: () => null, body: { appendChild() {} }, title: '' };
  const C = { h, icone: () => no('svg'), horaBR: (iso) => '10:35', dataHora: (x) => x, dataBR: (x) => x, diaSP: () => '2026-11-24', duracao: () => '1 h', selo: () => no('selo'), fato: (i, r, v) => h('fato', null, r + ': ' + (v || '—')), ICONE_ETAPA: {}, toast() {}, copiar() {}, baixarCsv() {}, cabecalho: () => no('cab'), marca: () => no('marca'), vazio: () => no('v'), esqueleto: () => no('e'), NIVEL: {}, STATUS: {}, MOTIVO: {}, TIPO_AVISO: {}, STATUS_AVISO: {} };
  const win = { Central: C, document: doc, location: { search: '?k=abc', href: 'http://x/?k=abc' }, localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} }, fetch: () => Promise.reject(new Error('sem rede')), setInterval() {}, setTimeout() {}, clearTimeout() {}, scrollTo() {}, scrollY: 0, matchMedia: () => ({ matches: false }), VendAuto: A, URLSearchParams, URL, Promise };
  win.window = win;
  let exposto = null; win.__expor = (o) => { exposto = o; };
  vm.runInNewContext(src.replace('desenhar();\n  if (chaveLink && pedidoDaUrl)', 'window.__expor({ faixaSemConexao, barraAtualizacao, estado });\n  if (chaveLink && pedidoDaUrl)'), win);
  assert.ok(exposto, 'não conseguiu expor as funções para o teste');
  exposto.estado.consultadoEm = '2026-11-24T13:35:00.000Z';
  assert.equal(exposto.faixaSemConexao(), null, 'sem falha, sem faixa');
  exposto.estado.semConexao = true;
  assert.equal(exposto.faixaSemConexao().textContent, 'Sem conexão. Mostrando o que foi visto às 10:35.');
  const barra = exposto.barraAtualizacao();
  assert.match(barra.textContent, /Atualizado às 10:35/); assert.match(barra.textContent, /Atualizar$/);
});

/* ---------- 4e) resposta condicional ---------- */
async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-central-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((ok) => server.once('listening', ok));
  const base = 'http://127.0.0.1:' + server.address().port;
  const login = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const adm = (rota, corpo) => fetch(base + rota, { method: corpo ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', Cookie: cookie }, body: corpo ? JSON.stringify(corpo) : undefined });
  return { server, adm, base };
}
test('servidor: /api/vendedoras/pedido manda ETag e responde 304 (sem corpo) quando nada mudou; muda o ETag quando muda; página nova é servida', async () => {
  const { server, adm, base } = await subir();
  try {
    const ordem = (extra) => Object.assign({ pedido: '0355386', armazem: 'Cambuci', nf: '', nome: 'CLIENTE 1', cliente: '001', dt: '2026-11-18', dtLiberacaoHora: '2026-11-18T12:10:00.000Z', qt: 5, itens: 2, status: 'Pendente', transportadora: '4', separador: '', conferente: '' }, extra || {});
    const salvar = (o) => adm('/api/save', { orders: [o], items: [], itemNames: [], warehousesPresent: ['Cambuci'], cutoff: '2026-11-24' });
    await salvar(ordem());
    const k = (await (await adm('/api/vendedoras-link', { acao: 'gerar' })).json()).token;
    const pedir = (extra) => fetch(base + '/api/vendedoras/pedido?k=' + k + '&pedido=355386&auto=1', { headers: Object.assign({ 'X-Sc9-App': '1' }, extra || {}) });
    const a = await pedir();
    assert.equal(a.status, 200); const etag = a.headers.get('etag'); assert.match(etag, /^W\/"[0-9a-f]{32}"$/);
    const corpo = await a.json(); assert.equal(corpo.achado, true); assert.equal(corpo.etapas[0].titulo, 'Pedido recebido');
    const b = await pedir({ 'If-None-Match': etag });
    assert.equal(b.status, 304); assert.equal((await b.text()).length, 0); assert.equal(b.headers.get('etag'), etag);
    assert.equal((await pedir({ 'If-None-Match': 'W/"outro"' })).status, 200, 'etag diferente: manda o corpo');
    assert.equal((await fetch(base + '/api/vendedoras/pedido?pedido=355386&auto=1', { headers: { 'X-Sc9-App': '1', 'If-None-Match': etag } })).status === 304, false, 'sem o código do link não há 304');
    // mudou o andamento: ETag novo, 200 com o corpo novo
    await salvar(ordem({ pickEnd: '2026-11-18T15:00:00.000Z', separador: 'JOSE' }));
    const c2 = await pedir({ 'If-None-Match': etag });
    assert.equal(c2.status, 200); assert.notEqual(c2.headers.get('etag'), etag); assert.equal((await c2.json()).etapas[1].estado, 'feita');
    // pedido que não existe também responde normal (sem 304 indevido)
    const nx = await fetch(base + '/api/vendedoras/pedido?k=' + k + '&pedido=999999', { headers: { 'X-Sc9-App': '1' } });
    assert.equal(nx.status, 200); assert.equal((await nx.json()).achado, false);
    const js = await fetch(base + '/vendedoras-auto.js'); assert.equal(js.status, 200);
  } finally { server.close(); }
});
