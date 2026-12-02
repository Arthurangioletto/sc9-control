// Central intuitiva: linha do tempo de 8 passos (derivada do rastreio), mensagem amiga, tela do pedido com 4 ações, janela de prioridade e primeira tela com uma ação.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('fs'), path = require('path');
const R = require('../rastreio.js'), SS = require('../solicitacoes-store.js');
const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const AGORA = new Date('2026-12-01T15:00:00Z');
const base = (orders, extra) => Object.assign({ savedAt: '2026-12-01T14:50:00Z', orders, entregaInfo: [], faturamento: [], sc5PorPedido: [] }, extra || {});
const linha = (o) => Object.assign({ pedido: '00123456', armazem: 'Cambuci', nome: 'CLIENTE X', qt: 5, itens: 2, dt: '2026-12-01T10:00:00Z', status: 'Pendente' }, o);
const rastrear = (o, extra) => R.montarRastreio(base([linha(o)], extra), '123456', { agora: AGORA });
const resumo = (r) => r.linhaDoTempo.map((e) => e.cod + ':' + e.estado).join(' ');
const COD = ['recebido', 'aguard_sep', 'em_sep', 'aguard_conf', 'em_conf', 'aguard_fat', 'faturado', 'na_exp', 'despachado'];
const TITULOS = ['Recebido', 'Aguardando separação', 'Em separação', 'Aguardando conferência', 'Em conferência', 'Aguardando faturamento', 'Nota fiscal emitida', 'Na expedição', 'Despachado'];

test('linha do tempo: passos na ordem do processo (9 em Cambuci), com os nomes simples', () => {
  const r = rastrear({});
  assert.deepEqual(r.linhaDoTempo.map((e) => e.cod), COD);
  assert.deepEqual(r.linhaDoTempo.map((e) => e.titulo), TITULOS);
  assert.equal(r.etapas.length, 6, 'as 6 etapas de antes continuam (cod, mensagem ao cliente, risco-hoje, etapaDoRastreio)');
});

test('linha do tempo: cada fase do pedido marca o passo certo e a mensagem amiga', () => {
  const t = (o, extra, atual, msg) => { const r = rastrear(o, extra), a = r.linhaDoTempo.find((e) => e.estado === 'atual'); assert.equal(a && a.cod, atual, JSON.stringify(o)); assert.equal(r.situacaoAmiga.texto, msg); return r; };
  t({}, null, 'aguard_sep', 'O pedido foi liberado e está aguardando a equipe começar a separar.');
  t({ pickStart: '2026-12-01T11:00:00Z' }, null, 'em_sep', 'A equipe está separando os produtos no estoque.');
  t({ pickStart: '2026-12-01T11:00:00Z', pickEnd: '2026-12-01T12:00:00Z' }, null, 'aguard_conf', 'Separação registrada, mas o pedido ainda não desceu para a expedição. Aguardando a conferência.');
  t({ pickStart: '2026-12-01T11:00:00Z', pickEnd: '2026-12-01T12:00:00Z', confStart: '2026-12-01T12:10:00Z' }, null, 'em_conf', 'O pedido está sendo conferido e ainda não desceu para a expedição.');
  t({ pickStart: '2026-12-01T11:00:00Z', pickEnd: '2026-12-01T12:00:00Z', confStart: '2026-12-01T12:10:00Z', confEnd: '2026-12-01T12:30:00Z' }, null, 'aguard_fat', 'Separação e conferência registradas, mas o pedido ainda não desceu para a expedição. Falta emitir a nota fiscal.');
  const fat = t({ pickEnd: '2026-12-01T12:00:00Z', confEnd: '2026-12-01T12:30:00Z', nf: '555' }, { faturamento: [['555', '2026-12-01T13:00:00Z']] }, 'na_exp', 'A nota fiscal já foi emitida. Separação e conferência registradas, mas o pedido ainda não desceu para a expedição.');
  assert.equal(fat.linhaDoTempo.find((e) => e.cod === 'faturado').quando, '2026-12-01T13:00:00.000Z');
  const fim = rastrear({ pickEnd: '2026-12-01T12:00:00Z', confEnd: '2026-12-01T12:30:00Z', nf: '555', status: 'Enviado' }, { faturamento: [['555', '2026-12-01T13:00:00Z']], entregaInfo: [['00123456', { data: '2026-12-01T14:00:00Z' }]] });
  assert.equal(fim.linhaDoTempo.every((e) => e.estado === 'feita'), true); assert.equal(fim.situacaoAmiga.texto, 'Pedido despachado!');
  assert.equal(fim.linhaDoTempo[8].soData, true);
});

test('linha do tempo: o que só dá para deduzir fica "inferida" (sem horário inventado); o que tem horário traz o horário real', () => {
  const r = rastrear({ pickEnd: '2026-12-01T12:00:00Z', confEnd: '2026-12-01T12:30:00Z' });
  const por = Object.fromEntries(r.linhaDoTempo.map((e) => [e.cod, e]));
  assert.equal(por.recebido.quando, '2026-12-01T10:00:00.000Z'); assert.equal(por.recebido.inferida, false);
  assert.equal(por.aguard_sep.estado, 'feita'); assert.equal(por.aguard_sep.inferida, true); assert.equal(por.aguard_sep.quando, '');
  assert.equal(por.em_sep.quando, '2026-12-01T12:00:00.000Z'); assert.equal(por.em_sep.inferida, false);
  assert.equal(por.aguard_conf.inferida, true);
  assert.equal(r.linhaDoTempo.filter((e) => e.estado === 'pendente').length, r.linhaDoTempo.filter((e) => ['faturado', 'na_exp', 'despachado'].includes(e.cod)).length);
});

test('linha do tempo: nada muda no que já existia (resumo, etapa atual de 6 passos, mensagem ao cliente, etapaDoRastreio)', () => {
  const r = rastrear({ pickStart: '2026-12-01T11:00:00Z' });
  assert.equal(r.resumo.texto, 'A equipe está separando os produtos no estoque.');
  assert.equal(r.etapas.find((e) => e.estado === 'atual').cod, 'sep');
  assert.match(r.mensagemCliente, /está sendo separado no estoque agora/);
  assert.equal(SS.etapaDoRastreio(r), 'em_separacao');
  assert.ok(!/SC9|Protheus|código/i.test(r.situacaoAmiga.texto + r.linhaDoTempo.map((e) => e.titulo + e.nota).join(' ')), 'sem jargão técnico nos textos da linha do tempo');
});

test('tela do pedido: número grande, mensagem amiga, 4 ações visíveis, "Mais opções" e "Última atualização"', () => {
  const v = ler('vendedoras.js'), css = ler('central.css');
  for (const t of ['Solicitar prioridade', 'Atualizar acompanhamento', 'Ver histórico', 'Consultar outro pedido', 'Mais opções']) assert.ok(v.includes("'" + t + "'"), t);
  assert.match(v, /'Última atualização: ' \+ \(r\.atualizadoEm \? C\.dataHora\(r\.atualizadoEm\)/);
  assert.match(v, /h\('h2', \{ class: 'ped-numero num', text: r\.pedido \}\)/);
  assert.match(v, /ped-prio/); assert.match(css, /h2\.ped-numero \{ font-size: clamp\(40px/);
  assert.match(css, /@media \(min-width: 760px\) \{\s*ol\.ped-tempo \{ display: grid; grid-template-columns: repeat\(var\(--n, 8\), 1fr\)/, 'horizontal quando cabe');
  // o que saiu da frente vai para "Mais opções" (sem remover função)
  const mais = v.slice(v.indexOf("h('details', { class: 'ped-mais'"));
  for (const t of ['Avisar a expedição', 'Acompanhar este pedido', 'Copiar status', 'Copiar link do pedido', 'Copiar mensagem para a cliente']) assert.ok(mais.includes(t), t + ' em Mais opções');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(v));
});

test('janela de prioridade: pedido preenchido, motivo, nível Normal/Alta/Urgente, "Enviar solicitação", confirmação com link para acompanhar; usa a API que já existe', () => {
  const v = ler('vendedoras.js');
  assert.match(v, /function abrirPrioridade\(r\)/); assert.match(v, /api\('\/api\/vendedoras\/prioridade', \{ method: 'POST'/);
  assert.match(v, /\['normal', 'alta', 'urgente'\]\.map/); assert.match(v, /'Enviar solicitação'/); assert.match(v, /'Acompanhar o andamento do pedido'/);
  assert.match(v, /Pedir prioridade não muda a fila sozinho/);
  assert.match(v, /ev\.key === 'Escape'/, 'Esc fecha a janela');
  assert.match(v, /\.\.\.\(estado\.modal \? \[modalPrioridade\(\)\] : \[\]\)/, 'sem "null" na página quando não há janela');
});

test('primeira tela: uma ação óbvia; ?pedido= abre direto; a chave do link não vai para lugar novo; Central e cadastro agrupados e fáceis de achar', () => {
  const v = ler('vendedoras.js');
  assert.match(v, /'Digite o número do pedido para acompanhar\.'/); assert.match(v, /'Consultar pedido'/);
  assert.match(v, /outrosAssuntos\(\)/); for (const t of ['Pedir ajuda', 'Transferência de peças', 'Pedidos bloqueados', 'Minhas solicitações', 'Criar acesso ou entrar (opcional)']) assert.ok(v.includes(t), t);
  assert.match(v, /u\.searchParams\.set\('pedido', p\); root\.history\.replaceState/, 'atualiza a própria URL (mantém ?k=)');
  assert.ok(!/fetch\([^)]*[?&]k=/.test(v.replace(/'\?k=' \+ encodeURIComponent\(chaveLink\)/g, '')), 'a chave só vai pela função api()');
});

test('sem jargão nas telas de entrada: nada de "SC9" nem "protocolo" nos textos novos da vendedora', () => {
  const v = ler('vendedoras.js') + ler('vendedoras-inicio.js');
  const literais = [...v.matchAll(/text: '([^']*)'/g)].map((m) => m[1]);
  assert.deepEqual(literais.filter((t) => /SC9|protocolo|formulário antigo/i.test(t)), [], 'textos de tela sem SC9/protocolo');
  assert.ok(v.includes('Guarde este número para acompanhar:'));
});
