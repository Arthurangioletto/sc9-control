// Recebimento Expedição: nome da transportadora (e não o código), ordem das transportadoras e numeração 01, 02, 03... da lista (tela e impressão).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const RAIZ = path.join(__dirname, '..');
const T = require('../transportadoras.js');
const V = require('../expedicao-vinculo.js');
const F = require('../fechamento-dia.js');
const C = require('../consolidado.js');
const D = require('../distribuicao-core.js');

test('código vira NOME (com zeros à esquerda, ".0" e espaços); código fora da tabela vira "Transportadora N"', () => {
  const casos = { '2': 'Brasil', '02': 'Brasil', '5': 'Retira 02', '5.0': 'Retira 02', ' 6 ': 'Retira 03', '7': 'Retira 04', '4': 'Retira 01', '10023': 'São Paulo', '010085': 'TCS', '10057': 'Emergência', 10085: 'TCS', 5: 'Retira 02' };
  for (const [entrada, nome] of Object.entries(casos)) assert.equal(T.nome(entrada), nome, String(entrada));
  assert.equal(T.nome(10085), 'TCS');
  assert.equal(T.nome('99999'), 'Transportadora 99999');
  assert.equal(T.nome('0099'), 'Transportadora 99');
  for (const vazio of [null, undefined, '', '   ', '0', 0]) assert.equal(T.nome(vazio), '', String(vazio));
});

test('nome escrito de outro jeito vira o nome padrão; outros nomes ficam como vieram', () => {
  const casos = { 'RETIRA 2': 'Retira 02', 'retira 02': 'Retira 02', 'Retira  03': 'Retira 03', 'RETIRA04': 'Retira 04', 'retira 1': 'Retira 01', 'BRASIL': 'Brasil', 'SAO PAULO': 'São Paulo', 'são paulo': 'São Paulo', 'tcs': 'TCS', 'EMERGENCIA': 'Emergência',
    '10085 - TCS': 'TCS', '5 / RETIRA 02': 'Retira 02', 'TCS TRANSPORTES': 'TCS TRANSPORTES', 'Jadlog': 'Jadlog', 'Retira 05': 'Retira 05' };
  for (const [entrada, nome] of Object.entries(casos)) assert.equal(T.nome(entrada), nome, entrada);
});

test('as tabelas de código -> nome não divergem entre transportadoras.js, server.js, consolidado.js e a Distribuição', () => {
  const srv = fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8');
  const lit = /const TRANSP_NOMES = (\{[^}]*\});/.exec(srv);
  assert.ok(lit, 'tabela do servidor');
  assert.deepEqual(JSON.parse(lit[1]), T.TABELA);
  for (const [cod, nome] of Object.entries(T.TABELA)) assert.equal(C.nomeTransportadora(cod), nome, 'consolidado ' + cod);
  assert.equal(C.nomeTransportadora('999'), 'Código 999', 'o Consolidado continua com "Código N" (planilhas já documentadas)');
  // mesmos grupos de prioridade da Distribuição para Retira 02, 03, 04, Brasil e São Paulo
  const ids = { retira02: 'retira02', retira03: 'retira03', retira04: 'retira04', brasil: 'brasil', sao_paulo: 'sao_paulo' };
  for (const n of ['Retira 02', 'Retira 03', 'Retira 04', 'Brasil', 'São Paulo']) { assert.equal(T.grupoDe(n), D.grupoDe(n), n); assert.ok(ids[T.grupoDe(n)], n); }
  assert.equal(T.grupoDe('10085'), 'tcs'); assert.equal(T.grupoDe('Jadlog'), 'outros');
});

test('ordem de exibição: Retira 02, 03, 04, Brasil, São Paulo, TCS, demais por nome e "Sem transportadora" por último', () => {
  const embaralhado = ['Sem transportadora', 'TCS', 'Zeta', 'São Paulo', 'Alfa', 'Retira 04', 'Brasil', 'Emergência', 'Retira 02', 'Retira 01', 'Retira 03', '10085'];
  assert.deepEqual(T.ordenar(embaralhado), ['Retira 02', 'Retira 03', 'Retira 04', 'Brasil', 'São Paulo', 'TCS', '10085', 'Retira 01', 'Emergência', 'Alfa', 'Zeta', 'Sem transportadora']);
  assert.deepEqual(T.ordenar([{ n: 'TCS' }, { n: 'Retira 03' }], (x) => x.n).map((x) => x.n), ['Retira 03', 'TCS']);
});

test('numeração da lista: 01, 02, 03... (três dígitos quando passa de 99)', () => {
  assert.deepEqual([1, 2, 3, 9, 10, 25].map((n) => T.numeroOrdem(n, 30)), ['01', '02', '03', '09', '10', '25']);
  assert.equal(T.numeroOrdem(1), '01'); assert.equal(T.numeroOrdem(7, 100), '007'); assert.equal(T.numeroOrdem(100, 120), '100');
  assert.equal(T.numeroOrdem(0, 5), '01', 'nunca começa em 00');
});

const entrada = (id, pedido, transp, extra) => Object.assign({ id, pedido, recebidoEm: '2026-11-25T13:00:00.000Z', info: { cliente: 'CLIENTE ' + pedido, transportadora: transp, nf: '90' + pedido.slice(-3) } }, extra || {});

test('planilha e lista de saída mostram o NOME mesmo quando o dado guardado é o código ou veio em maiúsculas da Entrega', () => {
  const entries = [
    entrada('a', '100001', '10085'), entrada('b', '100002', '2'), entrada('c', '100003', 'RETIRA 3'), entrada('d', '100004', '005'),
    entrada('e', '100005', '', { saiuEntrega: { em: '2026-11-25T15:00:00.000Z', dataEntrega: '2026-11-25', transportadora: '10023' } }),
    entrada('f', '100006', '7', { transportadoraSaiu: { de: '7', para: 'TCS', motivo: 'rota cheia', por: 'u', nome: 'U', em: '2026-11-25T14:00:00.000Z' } }),
    entrada('g', '100007', '99999')
  ];
  const p = V.planilhaDoDia({ dia: '2026-11-25', hoje: '2026-11-25', entries, resolver: () => null, filtros: {} });
  const porPedido = Object.fromEntries(p.linhas.map((l) => [l.pedido, l]));
  assert.equal(porPedido['100001'].transportadora, 'TCS');
  assert.equal(porPedido['100002'].transportadora, 'Brasil');
  assert.equal(porPedido['100003'].transportadora, 'Retira 03');
  assert.equal(porPedido['100004'].transportadora, 'Retira 02');
  assert.equal(porPedido['100005'].transportadora, 'São Paulo', 'sem transportadora no SC9: vale a da Entrega, já como nome');
  assert.equal(porPedido['100005'].saiuEntrega.transportadora, 'São Paulo');
  assert.equal(porPedido['100006'].transportadora, 'TCS'); assert.equal(porPedido['100006'].transportadoraOriginal, 'Retira 04'); assert.equal(porPedido['100006'].trocada, true);
  assert.equal(porPedido['100007'].transportadora, 'Transportadora 99999');
  assert.deepEqual(p.transportadoras.map((g) => g.nome), ['Retira 02', 'Retira 03', 'Brasil', 'São Paulo', 'TCS', 'Transportadora 99999'], 'chips na ordem de sempre');
  // filtrar pelo nome acha o que estava guardado como código
  const so = V.planilhaDoDia({ dia: '2026-11-25', hoje: '2026-11-25', entries, resolver: () => null, filtros: { transportadoras: ['TCS'] } });
  assert.deepEqual(so.linhas.map((l) => l.pedido).sort(), ['100001', '100006']);

  const m = V.montarLista({ dia: '2026-11-25', linhas: p.linhas, transportadoras: ['TCS', 'Brasil', 'Retira 02'], sufixo: 'ab12', agora: new Date('2026-11-25T18:00:00Z') });
  assert.deepEqual(m.lista.grupos.map((g) => g.transportadora), ['TCS', 'Brasil', 'Retira 02'], 'na ordem em que foram escolhidas (o servidor não reordena)');
  assert.deepEqual(m.lista.escopo, { tipo: 'transportadoras', nomes: ['TCS', 'Brasil', 'Retira 02'] });
  assert.deepEqual(m.lista.grupos.map((g) => g.totalPedidos), [2, 1, 1]);
  const m2 = V.montarLista({ dia: '2026-11-25', linhas: p.linhas, ids: ['a', 'b'], agora: new Date('2026-11-25T18:00:00Z') });
  assert.deepEqual(m2.lista.escopo, { tipo: 'marcados', pedidos: 2 });
});

test('fechamento do dia agrupa pelo nome (código e nome da mesma transportadora caem no mesmo grupo)', () => {
  const f = F.montarFechamento([entrada('a', '100001', '10085'), entrada('b', '100002', 'TCS'), entrada('c', '100003', '5', { saiuEntrega: { transportadora: 'RETIRA 02', dataEntrega: '2026-11-25' } })], { dia: '2026-11-25' });
  assert.deepEqual(f.transportadoras.map((g) => g.nome).sort(), ['Retira 02', 'TCS']);
  assert.equal(f.transportadoras.find((g) => g.nome === 'TCS').recebidos, 2);
  assert.equal(f.totais.divergencias, 0, 'código 5 e RETIRA 02 são a mesma transportadora');
});

// ---------- impressão ----------
function documentoFalso() {
  const texto = (t) => ({ tag: '#text', textContent: String(t), children: [] });
  const el = (tag) => ({ tag, className: '', attrs: {}, children: [], _t: '', set textContent(v) { this._t = String(v); }, get textContent() { return this._t + this.children.map((c) => c.textContent).join(''); }, append(...n) { for (const x of n) this.children.push(typeof x === 'string' ? texto(x) : x); }, setAttribute(k, v) { this.attrs[k] = v; } });
  return { createElement: el, getElementById: () => null, body: { classList: { add() {}, remove() {} }, appendChild() {} } };
}
const todos = (no, f, acc = []) => { if (f(no)) acc.push(no); for (const c of no.children || []) todos(c, f, acc); return acc; };

test('lista impressa: folha única, Nº contínuo 01, 02, 03..., grupos na ordem escolhida, contagem do dia no topo e assinatura compacta por grupo', () => {
  global.document = documentoFalso();
  delete require.cache[require.resolve(path.join(RAIZ, 'expedicao-lista.js'))];
  const L = require(path.join(RAIZ, 'expedicao-lista.js'));
  const linhas = (n, ini) => Array.from({ length: n }, (_, i) => ({ pedido: String(ini + i), nf: String(9000 + i), cliente: 'Cliente ' + i, volumes: 1, observacao: '' }));
  const dados = { listaId: 'L-1', geradoEm: '2026-11-25T12:15:00Z', geradoPor: 'Equipe', dia: '2026-11-25', escopo: { tipo: 'transportadoras', nomes: ['Brasil', 'Retira 04', 'TCS'] },
    totalDia: { dia: '2026-11-25', pedidos: 40, volumes: 77, aguardandoNota: 5 },
    grupos: [{ transportadora: 'Brasil', totalPedidos: 12, totalVolumes: 12, linhas: linhas(12, 500000) }, { transportadora: 'Retira 04', totalPedidos: 3, totalVolumes: 3, linhas: linhas(3, 600000) }, { transportadora: 'TCS', totalPedidos: 2, totalVolumes: 2, linhas: linhas(2, 700000) }] };
  const raiz = L.montar(dados);
  const folhas = todos(raiz, (n) => n.className === 'lista-folha lista-unica');
  assert.equal(folhas.length, 1, 'UMA folha para as três transportadoras'); assert.equal(todos(raiz, (n) => n.tag === 'table').length, 1, 'uma tabela só');
  assert.equal(todos(raiz, (n) => n.className === 'lista-resumo').length, 0, 'a capa de resumo por transportadora deixou de existir');
  const nums = todos(raiz, (n) => n.tag === 'td' && n.className === 'c-n').map((n) => n.textContent);
  assert.deepEqual(nums, Array.from({ length: 17 }, (_, i) => String(i + 1).padStart(2, '0')), 'numeração contínua 01..17 em toda a lista');
  const grupos = todos(raiz, (n) => n.className === 'lista-grupo-nome').map((n) => n.textContent);
  assert.deepEqual(grupos, ['Brasil', 'Retira 04', 'TCS'], 'ordem da seleção, não a ordem fixa');
  assert.deepEqual(todos(raiz, (n) => n.className === 'lista-grupo-cont').map((n) => n.textContent), ['12 pedidos · 12 volumes', '3 pedidos · 3 volumes', '2 pedidos · 2 volumes']);
  assert.equal(todos(raiz, (n) => n.className === 'lista-grupo-ass').length, 3, 'assinatura compacta ao fim de cada grupo');
  assert.equal(todos(raiz, (n) => /(^| )lista-assin( |$)/.test(n.className)).length, 1, 'e um bloco único de "entregue por" no fim');
  assert.match(raiz.textContent, /Entregue por \(expedição\)[\s\S]*Recebido por \(transportadora\)[\s\S]*Data e hora/, 'o bloco final também tem "Recebido por" (assinatura geral)');
  const txt = raiz.textContent;
  assert.match(txt, /Total do dia 25\/11\/2026: 40 pedidos · 77 volumes · 5 aguardando nota/);
  assert.match(txt, /Nesta lista: 17 pedidos · 17 volumes/); assert.match(txt, /Brasil: 12 {2}· {2}Retira 04: 3 {2}· {2}TCS: 2/);
  assert.ok(txt.indexOf('Brasil') < txt.indexOf('Retira 04') && txt.indexOf('Retira 04') < txt.indexOf('TCS'));
  assert.equal(L.textoFiltro({ escopo: { tipo: 'transportadoras', nomes: ['A', 'B', 'C', 'D'] } }, true), '4 transportadoras (lista completa no resumo)');
  // uma transportadora só: mesma estrutura, sem cabeçalho de grupo e com o bloco de assinatura de sempre
  const um = L.montar({ ...dados, escopo: { tipo: 'marcados', pedidos: 3 }, grupos: [dados.grupos[1]] });
  assert.equal(todos(um, (n) => n.className === 'lista-grupo').length, 0); assert.match(um.textContent, /3 pedidos marcados/); assert.match(um.textContent, /Recebido por \(transportadora\)/);
  // sem totalDia (servidor antigo) a linha simplesmente não aparece
  assert.doesNotMatch(L.montar({ ...dados, totalDia: undefined }).textContent, /Total do dia/);
  assert.equal(L.numeroOrdem(5, 120), '005');
  delete global.document;
});

test('tela: coluna Nº (01, 02...) logo depois da caixa de seleção, com a mesma regra; troca de transportadora oferece as de sempre', () => {
  const UI = fs.readFileSync(path.join(RAIZ, 'expedicao-ui.js'), 'utf8'), HTML = fs.readFileSync(path.join(RAIZ, 'expedicao.html'), 'utf8'), CSS = fs.readFileSync(path.join(RAIZ, 'expedicao.css'), 'utf8');
  assert.match(UI, /class: 'c-ord'/); assert.match(UI, /T\.numeroOrdem\(i \+ 1, total\)/);
  assert.match(UI, /\.concat\(T\.ORDEM\)/);
  assert.ok(HTML.indexOf('/transportadoras.js') > 0 && HTML.indexOf('/transportadoras.js') < HTML.indexOf('/expedicao-lista.js') && HTML.indexOf('/transportadoras.js') < HTML.indexOf('/expedicao-ui.js'));
  assert.match(CSS, /\.tab-plan \.c-ord \{/); assert.match(CSS, /@bottom-right \{ content: "Página " counter\(page\) " de " counter\(pages\)/);
  assert.match(fs.readFileSync(path.join(RAIZ, 'server.js'), 'utf8'), /SERVABLE\.add\("transportadoras\.js"\);/);
});

test('o servidor serve transportadoras.js e o índice de pedidos guarda o NOME (SC5 com zeros, código solto do SC9 e nome em maiúsculas)', async () => {
  const os = require('node:os'), crypto = require('node:crypto');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-transp-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const hdr = { 'Content-Type': 'application/json', 'X-Sc9-App': '1' };
  try {
    const r = await fetch(base + '/transportadoras.js');
    assert.equal(r.status, 200); assert.match(r.headers.get('content-type') || '', /javascript/); assert.match(await r.text(), /SC9Transportadoras/);
    const login = await fetch(base + '/api/login', { method: 'POST', headers: hdr, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
    const ck = login.headers.get('set-cookie').split(';')[0];
    const ordem = (pedido, transportadora) => ({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: '2026-11-18', dtLiberacaoHora: '2026-11-18T12:10:00.000Z', qt: 5, itens: 2, status: 'Pendente', transportadora });
    const snap = { orders: [ordem('820001', ''), ordem('820002', '10085'), ordem('820003', 'RETIRA 3'), ordem('820004', ''), ordem('820005', '')], items: [], itemNames: [], warehousesPresent: ['Cambuci'], cutoff: new Date().toISOString().slice(0, 10), entregaInfo: [], faturamento: [], valores: [],
      sc5PorPedido: [['820001', '0005'], ['820004', '7.0'], ['820005', '55555']] };
    const s = await fetch(base + '/api/save', { method: 'POST', headers: { ...hdr, Cookie: ck }, body: JSON.stringify(snap) });
    assert.equal(s.status, 200);
    const bip = async (p) => (await (await fetch(base + '/api/recebimento/bipar', { method: 'POST', headers: { ...hdr, Cookie: ck }, body: JSON.stringify({ pedido: p }) })).json()).entry;
    const nomes = {};
    for (const p of ['820001', '820002', '820003', '820004', '820005']) nomes[p] = (await bip(p)).info.transportadora;
    assert.deepEqual(nomes, { 820001: 'Retira 02', 820002: 'TCS', 820003: 'Retira 03', 820004: 'Retira 04', 820005: 'Transportadora 55555' });
  } finally { await new Promise((r) => server.close(r)); }
});
