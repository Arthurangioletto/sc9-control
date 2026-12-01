// Correções da revisão independente do PR #162 (pesquisa de painéis): escopo de fim de semana, texto da saúde das cargas, formatadores únicos,
// corpo estável (304), repara arquivo de registro corrompido, normalização do SC5, gancho do rastreio e comportamento da tela (foco, retry, aviso parcial).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const Module = require('node:module');
const crypto = require('node:crypto');
const RH = require('../risco-hoje.js');
const PF = require('../pedidos-fixados.js');
const SC = require('../saude-cargas.js');
const SH = require('../sair-hoje.js');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const sp = (hhmm, dia) => new Date((dia || '2026-12-01') + 'T' + hhmm + ':00-03:00'); // 2026-12-01 é terça

test('escopo do risco: segunda inclui sexta, sábado e domingo; sexta inclui quinta; nunca futuro nem mais antigo', () => {
  const E = RH.dentroDoEscopo;
  // segunda 2026-11-30: sexta 27, sábado 28, domingo 29
  for (const d of ['2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30']) assert.equal(E(d, '2026-11-30'), true, 'segunda aceita ' + d);
  assert.equal(E('2026-11-26', '2026-11-30'), false, 'quinta fica nos antigos');
  assert.equal(E('2026-12-01', '2026-11-30'), false, 'futuro não entra');
  // sexta 2026-11-27: quinta 26 e sexta
  assert.equal(E('2026-11-26', '2026-11-27'), true); assert.equal(E('2026-11-27', '2026-11-27'), true); assert.equal(E('2026-11-25', '2026-11-27'), false);
  // terça: segunda e terça
  assert.equal(E('2026-11-30', '2026-12-01'), true); assert.equal(E('2026-11-29', '2026-12-01'), false);
  assert.equal(E('', '2026-12-01'), false);
  // lista completa na segunda: pedido liberado no sábado entra em risco (antes caía em "antigos")
  const o = (pedido, lib) => ({ pedido, armazem: 'Cambuci', nome: 'C', dtLiberacaoHora: lib, status: 'Pendente', transportadora: 'Retira 02' });
  const r = RH.calcular({ orders: [o('500001', '2026-11-28T13:00:00.000Z'), o('500002', '2026-11-29T13:00:00.000Z'), o('500003', '2026-11-27T13:00:00.000Z'), o('500004', '2026-11-26T13:00:00.000Z')], nomeTransportadora: (x) => x.transportadora, agora: sp('15:00', '2026-11-30') });
  assert.deepEqual(r.itens.map((x) => x.pedido).sort(), ['500001', '500002', '500003']); assert.equal(r.resumo.antigos, 1);
  assert.ok(r.itens.every((x) => x.corteEm && x.desdeEm), 'itens levam horário fixo do corte e da etapa');
  assert.equal(r.itens[0].corteEm, sp('16:00', '2026-11-30').toISOString());
});

test('saúde das cargas: o texto usa as horas úteis do estado (carga de sexta 18h vista na segunda 11h)', () => {
  const snap = { savedAt: '2026-11-27T21:00:00.000Z', orders: [{}], sc5PorPedido: [['1', '2']] }; // sexta 18h
  const a = SC.avaliar({ snapshot: snap, meta: null, agora: sp('11:00', '2026-11-30') });
  const sc9 = a.bases.find((b) => b.id === 'sc9');
  assert.equal(sc9.estado, 'atencao'); assert.equal(sc9.idadeUtilHoras, 5);
  assert.match(sc9.texto, /^SC9 sem carga há 5 h úteis \(3 dias no relógio\)\. Pode afetar/);
  assert.ok(!/há 3 dias\./.test(sc9.texto));
  const b = SC.avaliar({ snapshot: { savedAt: sp('08:00').toISOString(), orders: [{}] }, agora: sp('13:00') }).alertas[0].texto;
  assert.match(b, /^SC9 sem carga há 5 h úteis\. Pode/, 'sem noite no meio: sem parênteses');
});

test('formatadores únicos: nenhuma chamada cria Intl.DateTimeFormat e o resultado é o mesmo de antes', () => {
  PF.relogio(sp('10:00')); RH.calcular({ orders: [], agora: sp('10:00') }); SH.calcular({ solicitacoes: [], agora: Date.now() }); SC.horasUteis(1, 2e9); // aquece
  const Original = Intl.DateTimeFormat; let criados = 0;
  Intl.DateTimeFormat = function (...a) { criados++; return new Original(...a); }; Intl.DateTimeFormat.prototype = Original.prototype;
  try {
    const orders = Array.from({ length: 800 }, (_, i) => ({ pedido: String(700000 + i), armazem: 'Cambuci', nome: 'C', dtLiberacaoHora: '2026-12-01T11:00:00.000Z', status: 'Pendente', transportadora: 'Brasil' }));
    const r = RH.calcular({ orders, nomeTransportadora: (x) => x.transportadora, agora: sp('16:30') });
    assert.equal(r.emRisco, 800);
    for (let i = 0; i < 300; i++) PF.relogio(new Date(1.7e12 + i * 7e6));
    SH.calcular({ solicitacoes: [{ tipo: 'sair_hoje', pedido: '700001', criadoEm: '2026-12-01T12:00:00.000Z' }], agora: sp('12:00').getTime() });
    SC.horasUteis(sp('08:00', '2026-11-20').getTime(), sp('08:00').getTime());
  } finally { Intl.DateTimeFormat = Original; }
  assert.equal(criados, 0, 'formatador criado dentro do laço');
  // mesmo resultado do formato antigo (dia em Brasília) em horários de virada de dia
  for (const iso of ['2026-12-01T02:59:59Z', '2026-12-01T03:00:00Z', '2026-12-01T05:30:00Z', '2026-03-08T02:00:00Z']) {
    const esperado = new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    assert.equal(PF.relogio(iso).dia, esperado, iso);
    const o = RH.calcular({ orders: [{ pedido: '700001', armazem: 'Cambuci', dtLiberacaoHora: iso, status: 'Pendente', transportadora: 'Brasil' }], nomeTransportadora: (x) => x.transportadora, agora: new Date(iso) });
    assert.equal(o.dia, esperado, iso);
  }
});

test('rastreio: o gancho dos acréscimos carrega UMA vez e registra o erro UMA vez', () => {
  const alvo = path.join(RAIZ, 'rastreio.js'), extrasPath = path.join(RAIZ, 'rastreio-extras.js');
  const linha = { pedido: '0500001', armazem: 'Cambuci', nf: '', nome: 'CLIENTE', cliente: '001', dt: '2026-12-01', dtLiberacaoHora: '2026-12-01T11:00:00.000Z', pickEnd: '2026-12-01T12:00:00.000Z', confEnd: null, status: 'Pendente', transportadora: '2', qt: 1, itens: 1 };
  const snap = { savedAt: '2026-12-01T12:00:00.000Z', orders: [linha], faturamento: [], entregaInfo: [], valores: [] };
  const carregar = () => { delete require.cache[alvo]; return require(alvo); };
  const cargaOriginal = Module._load, errOriginal = console.error;
  for (const modo of ['falha-ao-carregar', 'falha-ao-decorar']) {
    let cargas = 0; const logs = [];
    console.error = (...a) => logs.push(a.join(' '));
    Module._load = function (req, parent, ...r) {
      if (req === './rastreio-extras.js' && parent && parent.filename === alvo) { cargas++; if (modo === 'falha-ao-carregar') throw new Error('arquivo ausente'); return { decorar() { throw new Error('quebrou'); } }; }
      return cargaOriginal.call(this, req, parent, ...r);
    };
    try {
      const R = carregar();
      for (let i = 0; i < 4; i++) { const r = R.montarRastreio(snap, '500001', { agora: sp('14:00'), saidaIso: '' }); assert.equal(r.achado, true, 'o rastreio segue funcionando'); }
    } finally { Module._load = cargaOriginal; console.error = errOriginal; delete require.cache[alvo]; }
    assert.equal(cargas, 1, modo + ': um require só'); assert.equal(logs.length, 1, modo + ': um log só'); assert.match(logs[0], /rastreio-extras/);
  }
  assert.ok(fs.existsSync(extrasPath));
});

test('vendedoras: a assinatura do cartão de risco inclui os minutos em blocos de 5', () => {
  const fonte = ler('vendedoras.js').match(/const chaveDe = \(r\) => \{[\s\S]*?\n  \};/);
  assert.ok(fonte, 'chaveDe encontrado');
  const chaveDe = new Function('return ' + fonte[0].replace(/^const chaveDe = /, '').replace(/;$/, ''))();
  const r = (nivel, minutos) => ({ achado: true, etapas: [{ estado: 'atual', cod: 'conf' }], resumo: { nivel: 'andamento' }, riscoHoje: { nivel, minutos } });
  assert.equal(chaveDe(r('atencao', 47)), chaveDe(r('atencao', 45))); assert.notEqual(chaveDe(r('atencao', 47)), chaveDe(r('atencao', 44)));
  assert.match(chaveDe(r('atencao', 47)), /risco-atencao-45/);
  assert.equal(chaveDe(r('perdeu', -3)), chaveDe(r('perdeu', -40)), 'passou do corte: o texto não tem minutos, não muda à toa');
});

/* ---------- servidor: corpo estável, 304, SC5 normalizado, registro corrompido ---------- */
async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-corr162-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, cookie, cab) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}), ...(cab || {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => ({})), headers: r.headers };
  };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  return { dir, call, base, admin: await login({ password: process.env.APP_PASSWORD }), fechar: () => new Promise((r) => server.close(r)) };
}
const salvarCom = (call, admin) => (extra) => call('/api/save', Object.assign({ orders: [], items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: '2026-12-01', faturamento: [], entregaInfo: [], valores: [] }, extra), admin);
const minuto = (hhmm) => '?agora=' + encodeURIComponent(sp(hhmm).toISOString());

test('servidor: corpo estável entre minutos (304 de verdade), tempos por horário fixo e SC5 com zeros à esquerda', async () => {
  const { call, base, admin, fechar } = await subir();
  try {
    const salvar = salvarCom(call, admin);
    const o = (extra) => Object.assign({ armazem: 'Cambuci', nome: 'CLIENTE', dt: '2026-12-01T03:00:00.000Z', dtLiberacaoHora: '2026-12-01T11:00:00.000Z', status: 'Pendente', qt: 3, itens: 1, transportadora: '10085' }, extra);
    // pedido "0500005" no SC9 e "500005" no SC5 (Retira 02 = código 5); TCS no cru: sem a normalização ele cairia em "sem regra"
    assert.equal((await salvar({ orders: [o({ pedido: '0500005', pickEnd: '2026-12-01T12:00:00.000Z' })], sc5PorPedido: [['500005', '5.0']] })).status, 200);
    const a = await call('/api/risco-hoje' + minuto('14:10'), null, admin);
    assert.deepEqual(a.data.itens.map((x) => [x.pedido, x.transportadora, x.nivel]), [['500005', 'Retira 02', 'atencao']]);
    assert.deepEqual(a.data.semRegra, []);
    const it = a.data.itens[0];
    assert.equal(it.corteEm, sp('16:00').toISOString()); assert.equal(it.desdeEm, '2026-12-01T12:00:00.000Z');
    for (const k of ['minutos', 'paradoHoras', 'texto']) assert.ok(!(k in it), k + ' não vai no corpo comparado');
    assert.ok(!('geradoEm' in a.data) && !('geradoEm' in a.data.saude), 'sem hora de geração no corpo');
    // um minuto depois: corpo idêntico, mesmo ETag, 304
    const b = await call('/api/risco-hoje' + minuto('14:11'), null, admin);
    assert.deepEqual(b.data, a.data); assert.equal(b.headers.get('etag'), a.headers.get('etag'));
    const de = await fetch(base + '/api/risco-hoje' + minuto('14:12'), { headers: { 'X-Sc9-App': '1', Cookie: admin, 'If-None-Match': a.headers.get('etag') } });
    assert.equal(de.status, 304); assert.ok(de.headers.get('date'), 'a hora do servidor segue no cabeçalho Date');
    const sa = await call('/api/saude-cargas' + minuto('14:10'), null, admin), sb = await call('/api/saude-cargas' + minuto('14:11'), null, admin);
    assert.equal(sa.headers.get('etag'), sb.headers.get('etag'), 'saúde das cargas também fica estável');
    // quando o nível muda de verdade (passou do corte), o corpo muda
    const c = await call('/api/risco-hoje' + minuto('16:05'), null, admin);
    assert.notEqual(c.headers.get('etag'), a.headers.get('etag')); assert.equal(c.data.itens[0].nivel, 'perdeu');
  } finally { await fechar(); }
});

test('servidor: registro das cargas corrompido vira .bak, recomeça e registra UM log só', async () => {
  const { dir, call, admin, fechar } = await subir();
  const logs = [], errOriginal = console.error; console.error = (...a) => { logs.push(a.map(String).join(' ')); };
  try {
    const dados = path.join(dir, 'data'); fs.mkdirSync(dados, { recursive: true });
    fs.writeFileSync(path.join(dados, 'cargas-meta.json'), '{"bases": {"sc9": {"em": "2026-12-01T1', 'utf8'); // cortado no meio
    for (let i = 0; i < 3; i++) assert.equal((await call('/api/saude-cargas' + minuto('10:00'), null, admin)).status, 200); // leitura com arquivo ruim: não derruba
    const salvar = salvarCom(call, admin);
    assert.equal((await salvar({ orders: [{ pedido: '600001', armazem: 'Cambuci', status: 'Pendente', dtLiberacaoHora: '2026-12-01T11:00:00.000Z' }] })).status, 200);
    assert.equal((await salvar({ orders: [{ pedido: '600002', armazem: 'Cambuci', status: 'Pendente', dtLiberacaoHora: '2026-12-01T11:00:00.000Z' }] })).status, 200);
    assert.equal(fs.readFileSync(path.join(dados, 'cargas-meta.json.bak'), 'utf8'), '{"bases": {"sc9": {"em": "2026-12-01T1', 'o arquivo ruim fica guardado');
    const novo = JSON.parse(fs.readFileSync(path.join(dados, 'cargas-meta.json'), 'utf8'));
    assert.ok(novo.bases && novo.bases.sc9 && novo.bases.sc9.em, 'registro novo e válido');
  } finally { console.error = errOriginal; await fechar(); }
  assert.equal(logs.filter((l) => /cargas-meta\.json\) corrompido/.test(l)).length, 1, 'um log só: ' + JSON.stringify(logs));
  assert.equal(logs.filter((l) => /Erro ao registrar a carga/.test(l)).length, 0, 'sem erro a cada /api/save');
});

/* ---------- tela: foco, redesenho só com mudança, retry e aviso de lista parcial ---------- */
function montarTela() {
  const estado = { desenhos: 0, foco: null, fetches: [], respostas: [], aba: 'fila' };
  const h = (tag, props, ...f) => ({ tag, props: props || {}, f: f.flat(Infinity) });
  const doc = { hidden: false, get activeElement() { return estado.foco; }, addEventListener() {}, querySelectorAll: () => [] };
  const win = {
    Central: { h, icone: (n) => ({ icone: n }), dataHora: (x) => String(x), horaBR: (x) => String(x), esqueleto: () => ({ esq: 1 }), vazio: (...a) => ({ vazio: a }), selo: (t) => ({ selo: t }) },
    document: doc, setInterval: (fn) => { estado.ciclos = (estado.ciclos || []).concat(fn); return 1; },
    fetch: async (url) => { estado.fetches.push(url); const r = estado.respostas.shift(); if (r instanceof Error) throw r; return { ok: true, headers: { get: () => null }, json: async () => r }; }
  };
  win.window = win; vm.runInNewContext(ler('painel-extras-ui.js'), win);
  const ctx = { pode: () => true, aba: () => estado.aba, redesenhar: () => { estado.desenhos++; }, irPara() {} };
  return { estado, X: win.PainelExtras, ctx };
}
const livre = () => new Promise((r) => setImmediate(r));
const texto = (n) => JSON.stringify(n);

test('tela: só redesenha quando a lista mudou (sem geradoEm/minutos) e nunca com campo de texto em foco', async () => {
  const { estado, X, ctx } = montarTela();
  const corpo = (extra) => Object.assign({ geradoEm: 'x', dia: '2026-12-01', diaUtil: true, emRisco: 1, resumo: { perdeu: 0, urgente: 0, atencao: 1, ok: 0, semRegra: 0, antigos: 0 }, itens: [{ pedido: '500001', nivel: 'atencao', minutos: 90, corteEm: 'c', causa: 'k' }], semRegra: [], saude: { alertas: [] } }, extra || {});
  estado.respostas.push(corpo());
  X.iniciar(ctx); await livre(); await livre();
  assert.equal(estado.desenhos, 1, 'primeira carga desenha');
  const ciclo = estado.ciclos[0], ciclar = async () => { ciclo(); await livre(); await livre(); };
  estado.respostas.push(corpo({ geradoEm: 'y', itens: [{ pedido: '500001', nivel: 'atencao', minutos: 89, corteEm: 'c', causa: 'k' }] })); await ciclar();
  assert.equal(estado.desenhos, 1, 'só geradoEm e minutos mudaram: não redesenha');
  estado.foco = { tagName: 'TEXTAREA' };
  estado.respostas.push(corpo({ emRisco: 2, resumo: { perdeu: 0, urgente: 1, atencao: 1, ok: 0, semRegra: 0, antigos: 0 } })); await ciclar();
  assert.equal(estado.desenhos, 1, 'mudou, mas há campo em foco: adia');
  estado.foco = null;
  estado.respostas.push(corpo({ emRisco: 2, resumo: { perdeu: 0, urgente: 1, atencao: 1, ok: 0, semRegra: 0, antigos: 0 } })); await ciclar();
  assert.equal(estado.desenhos, 2, 'sem foco o desenho pendente acontece no ciclo seguinte');
  estado.respostas.push(corpo({ emRisco: 2, resumo: { perdeu: 0, urgente: 1, atencao: 1, ok: 0, semRegra: 0, antigos: 0 } })); await ciclar();
  assert.equal(estado.desenhos, 2, 'igual de novo: nada');
  assert.equal(X._teste.assinar({ geradoEm: 'a', itens: [{ minutos: 3, texto: 't', paradoHoras: 1, pedido: 'p' }] }), X._teste.assinar({ geradoEm: 'b', itens: [{ minutos: 4, texto: 'u', paradoHoras: 2, pedido: 'p' }] }));
  assert.match(ler('painel-extras-ui.js'), /const CADA_MS = 120 \* 1000/, 'consulta a cada 120 s');
});

test('tela: minutos vêm do horário fixo do corte; Bloqueados avisa lista parcial e tenta de novo (botão, reabrir a aba)', async () => {
  const { estado, X, ctx } = montarTela();
  const t = X._teste, agora = Date.now(), corte = new Date(Math.floor(agora / 60000) * 60000 + 45 * 60000).toISOString();
  assert.equal(t.restante({ corteEm: corte }), 'faltam 45 min');
  assert.equal(t.restante({ corteEm: new Date(Math.floor(agora / 60000) * 60000 - 7 * 60000).toISOString() }), 'passou há 7 min');
  assert.match(t.paradoTxt({ desdeEm: new Date(agora - 3 * 36e5).toISOString() }), /^nesta etapa há 3 h$/);
  assert.equal(t.restante({ minutos: 40 }), 'faltam 40 min', 'servidor antigo ainda funciona');
  estado.aba = 'bloqueados'; X.faixas(ctx);
  estado.respostas.push(new Error('Sem rede.')); // 1ª consulta falha
  X.resumoBloqueios(); await livre(); await livre();
  assert.equal(estado.fetches.filter((u) => /mudancas/.test(u)).length, 1);
  const falhou = X.resumoBloqueios(); // na mesma aba, logo depois: não repete sozinho
  assert.equal(estado.fetches.filter((u) => /mudancas/.test(u)).length, 1);
  assert.match(texto(falhou), /Sem rede\./); assert.match(texto(falhou), /Tentar de novo/);
  // botão
  const botao = JSON.parse(JSON.stringify(falhou), (k, v) => v) && (function achar(n) { if (!n || typeof n !== 'object') return null; if (n.tag === 'button' && /Tentar/.test(texto(n.f))) return n; for (const f of (n.f || [])) { const r = achar(f); if (r) return r; } return null; })(falhou);
  assert.ok(botao && typeof botao.props.onclick === 'function', 'botão Tentar de novo');
  estado.respostas.push(new Error('Ainda sem rede.')); botao.props.onclick(); await livre(); await livre();
  assert.equal(estado.fetches.filter((u) => /mudancas/.test(u)).length, 2, 'o botão tenta de novo');
  // sair da aba e reabrir: tenta de novo
  estado.aba = 'fila'; X.faixas(ctx); estado.aba = 'bloqueados'; X.faixas(ctx);
  estado.respostas.push({ semBase: false, semComparacao: false, atualizadoEm: 'a', anteriorEm: 'b', total: 3500, novos: 1, liberados: 0, incompleto: true, novosLista: [], liberadosLista: [], maisAntigos: [] });
  X.resumoBloqueios(); await livre(); await livre();
  assert.equal(estado.fetches.filter((u) => /mudancas/.test(u)).length, 3, 'reabrir a aba depois da falha tenta de novo');
  const ok = X.resumoBloqueios();
  assert.match(texto(ok), /Lista muito grande: comparação parcial/); assert.ok(!/Sem rede/.test(texto(ok)));
  // sem o aviso quando completo
  const { estado: e2, X: X2, ctx: c2 } = montarTela(); e2.aba = 'bloqueados'; X2.faixas(c2);
  e2.respostas.push({ semBase: false, semComparacao: true, motivoSem: 'm', atualizadoEm: 'a', total: 2, incompleto: false, maisAntigos: [] });
  X2.resumoBloqueios(); await livre(); await livre();
  assert.ok(!/comparação parcial/.test(texto(X2.resumoBloqueios())));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(ler('painel-extras-ui.js')));
});
