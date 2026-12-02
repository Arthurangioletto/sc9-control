// REGRA: só a Saída p/ Expedição (o pedido "desceu para a expedição") prova que o pedido está separado, conferido e pronto para despachar; ou já estar despachado/Enviado.
// A nota fiscal NÃO prova nada disso (o fechamento do mês fatura tudo antes) e os campos de separação/conferência do SC9 só valem como o horário do passo na linha do tempo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const R = require('../rastreio.js');
const RH = require('../risco-hoje.js');
const SS = require('../solicitacoes-store.js');
const G = require('../gestao-core.js');
const PF = require('../pedidos-fixados.js');
const X = require('../rastreio-extras.js');
const { nomeTransportadora } = require('../consolidado.js');

const AGORA = new Date('2026-12-01T13:30:00.000Z'); // 01/12 10:30 em São Paulo (terça)
const linha = (o) => Object.assign({ pedido: '0369026', armazem: 'Cambuci', nome: 'CLIENTE', qt: 5, itens: 2, dtLiberacaoHora: '2026-12-01T11:00:00.000Z', status: 'Pendente', transportadora: '4' }, o);
const NOTA = { faturamento: [['8001', '2026-12-01T12:50:00.000Z']] };
const SEP = { pickStart: '2026-12-01T11:10:00.000Z', pickEnd: '2026-12-01T11:50:00.000Z' };
const CONF = { confStart: '2026-12-01T12:00:00.000Z', confEnd: '2026-12-01T12:30:00.000Z' };
const SAIDA = { saidaIso: '2026-12-01T13:00:00.000Z' };
const rastrear = (l, extra, op) => R.montarRastreio(Object.assign({ savedAt: '2026-12-01T13:00:00.000Z', orders: [].concat(l), entregaInfo: [], faturamento: [], sc5PorPedido: [] }, extra || {}), '369026', Object.assign({ agora: AGORA, nomeTransportadora }, op || {}));
const passo = (r, cod) => r.linhaDoTempo.find((e) => e.cod === cod);
// frases que só a saída registrada (ou o despacho) autoriza
const AFIRMA = /pronto|já está separado|já foi separado|separado e conferido|separado, conferido|já foi conferido|já está conferido|na expedição|só falta despachar|falta despachar|ainda precisa ser despachado|aguardando despacho/i;
const tudo = (r) => [r.resumo.texto, r.situacaoAmiga.texto, r.mensagemCliente, ...r.linhaDoTempo.map((e) => e.nota), ...r.etapas.map((e) => e.nota)].join(' | ');

test('(a) faturado SEM saída e SEM campos (só a nota): ainda precisa ser separado, conferido e levado para a expedição; nunca "pronto" nem "falta despachar"', () => {
  const r = rastrear(linha({ nf: '8001' }), NOTA);
  assert.equal(r.resumo.nivel, 'andamento');
  assert.equal(r.situacaoAmiga.texto, 'A nota fiscal já foi emitida, mas o pedido ainda precisa ser separado, conferido e levado para a expedição.');
  assert.equal(r.resumo.texto, r.situacaoAmiga.texto);
  assert.equal(r.mensagemCliente, 'Olá! O pedido 369026 está na fila de separação no estoque, e a nota fiscal já foi emitida. Assim que ele sair do estoque, aviso você.');
  assert.ok(!AFIRMA.test(tudo(r).replace(/ainda precisa ser separado, conferido e levado para a expedição|ainda não foi levado para a expedição|a expedição/gi, '')), tudo(r));
  assert.ok(!/^pronto/.test(r.resumo.nivel)); assert.equal(passo(r, 'na_exp').estado, 'pendente');
  assert.equal(passo(r, 'despachado').estado, 'pendente');
  assert.notEqual(r.etapas.find((e) => e.cod === 'desp').titulo, 'Pronto para despacho');
});

test('(a2) mesmo atrasado: o texto do atraso não afirma separado/conferido', () => {
  const r = rastrear(linha({ nf: '8001', dtLiberacaoHora: '2026-11-18T11:00:00.000Z' }), NOTA);
  assert.equal(r.resumo.nivel, 'atraso');
  assert.match(r.resumo.texto, /^Atrasado há \d+ dias\. A nota fiscal já foi emitida, mas o pedido ainda precisa ser separado, conferido e levado para a expedição\.$/);
  assert.doesNotMatch(r.mensagemCliente, /já foi separado|já está separado|pronto|conferido e/i);
});

test('(b) faturado SEM saída COM separação/conferência nos campos: a linha do tempo mostra os horários, o resumo diz que não desceu para a expedição', () => {
  const r = rastrear(linha(Object.assign({ nf: '8001' }, SEP, CONF)), NOTA);
  assert.equal(passo(r, 'em_sep').estado, 'feita'); assert.equal(passo(r, 'em_sep').quando, SEP.pickEnd, 'horário da separação continua na linha do tempo');
  assert.equal(passo(r, 'em_conf').estado, 'feita'); assert.equal(passo(r, 'em_conf').quando, CONF.confEnd);
  assert.equal(r.resumo.nivel, 'andamento');
  assert.equal(r.resumo.texto, 'A nota fiscal já foi emitida. Separação e conferência registradas, mas o pedido ainda não desceu para a expedição.');
  assert.equal(passo(r, 'na_exp').estado, 'atual'); assert.equal(passo(r, 'na_exp').titulo, 'Aguardando descer para a expedição');
  assert.doesNotMatch(r.resumo.texto + r.mensagemCliente, /pronto|falta despachar|já está separado|já foi separado|separado e conferido/i);
  assert.equal(r.mensagemCliente, 'Olá! O pedido 369026 está em preparação no estoque e ainda não foi levado para a expedição, e a nota fiscal já foi emitida. Assim que ele sair do estoque, aviso você.');
  // só a separação registrada
  const s = rastrear(linha(Object.assign({ nf: '8001' }, SEP)), NOTA);
  assert.match(s.resumo.texto, /Separação registrada, mas o pedido ainda não desceu para a expedição\.$/);
  // sem nota e com os dois campos: também não diz "separado e conferido"
  const sn = rastrear(linha(Object.assign({}, SEP, CONF)));
  assert.equal(sn.resumo.texto, 'Separação e conferência registradas, mas o pedido ainda não desceu para a expedição. Falta emitir a nota fiscal.');
  const so = rastrear(linha(Object.assign({}, SEP)));
  assert.equal(so.resumo.texto, 'Separação registrada, mas o pedido ainda não desceu para a expedição. Aguardando a conferência.');
});

test('(c) faturado COM saída: continua "Pronto para despacho"', () => {
  const r = rastrear(linha(Object.assign({ nf: '8001' }, SEP, CONF)), NOTA, SAIDA);
  assert.equal(r.resumo.nivel, 'pronto');
  assert.match(r.resumo.texto, /^Pedido separado, conferido e na expedição, com nota fiscal emitida\. /);
  assert.equal(r.etapas.find((e) => e.cod === 'desp').titulo, 'Pronto para despacho');
  assert.match(r.mensagemCliente, /já está separado, conferido e com a nota emitida, aguardando a coleta/);
  // a saída prova mesmo sem nenhum campo de separação/conferência
  const s = rastrear(linha({ nf: '8001' }), NOTA, SAIDA);
  assert.equal(s.resumo.nivel, 'pronto'); assert.equal(passo(s, 'em_conf').estado, 'feita');
});

test('(c2) com saída e SEM nota: está na expedição, falta a nota (não "pronto")', () => {
  const r = rastrear(linha(Object.assign({}, SEP, CONF)), null, SAIDA);
  assert.notEqual(r.resumo.nivel, 'pronto');
  assert.equal(r.situacaoAmiga.texto, 'O pedido já está na expedição, mas ainda falta emitir a nota fiscal para poder despachar.');
});

test('(d) despachado/Enviado: concluído', () => {
  const r = rastrear(linha({ nf: '8001', status: 'Enviado' }), Object.assign({ entregaInfo: [['0369026', { data: '2026-12-01T20:00:00.000Z' }]] }, NOTA));
  assert.equal(r.resumo.nivel, 'concluido'); assert.equal(r.situacaoAmiga.texto, 'Pedido despachado!');
  assert.match(r.mensagemCliente, /foi despachado em 01\/12/);
  assert.ok(r.linhaDoTempo.every((e) => e.estado === 'feita'));
  assert.equal(SS.etapaDoRastreio(r), 'despachado');
});

test('filial (não Cambuci): "Enviado" = só nota; nada de separado/conferido/pronto', () => {
  const r = rastrear(linha({ armazem: 'BH', nf: '8001', status: 'Enviado' }), NOTA);
  assert.equal(r.resumo.nivel, 'andamento');
  assert.equal(r.resumo.texto, 'A nota fiscal já foi emitida. A separação, a conferência e o despacho desta filial não são registrados aqui: confirme com a expedição.');
  assert.equal(r.mensagemCliente, 'Olá! A nota fiscal do pedido 369026 já foi emitida. Vou confirmar com a expedição quando ele sai e aviso você.');
  for (const c of ['em_sep', 'em_conf']) assert.notEqual(passo(r, c).estado, 'feita', c + ' não é deduzida da nota na filial');
  assert.doesNotMatch(tudo(r), /pronto|separado e conferido|já foi separado|já foi conferido/i);
});

test('(e) risco-hoje: sem saída o motivo é "ainda não desceu para a expedição"; com saída o pedido não entra', () => {
  const a = RH.avaliarEtapa({ etapa: 'aguardando_expedicao', desde: '2026-12-01T12:30:00.000Z', transportadora: 'Retira 02', agora: new Date('2026-12-01T18:30:00.000Z') }); // 15:30
  assert.match(a.aviso, /^Pode não sair hoje: ainda não desceu para a expedição\. Corte das 16h/);
  assert.equal(a.causa, 'Ainda não desceu para a expedição (conferência registrada)');
  const ord = { pedido: '500001', status: 'Pendente', pickEnd: '2026-12-01T12:00:00.000Z', confEnd: '2026-12-01T12:30:00.000Z', dtLiberacaoHora: '2026-12-01T11:00:00.000Z' };
  assert.equal(RH.etapaDaOrdem(ord, ''), 'aguardando_expedicao');
  assert.equal(RH.etapaDaOrdem(ord, '2026-12-01T13:00:00.000Z'), null, 'com saída registrada já cumpriu o corte');
  for (const t of Object.values(RH.CAUSA)) assert.doesNotMatch(t, /^(Conferido|Separado)\b/);
});

test('(e2) rastreio-extras: retirada só com saída; só nota não vira "Pronto para retirar"', () => {
  const l = linha({ nf: '8001', transportadora: '6' }); // Retira 02
  const sem = rastrear(l, NOTA);
  assert.equal(sem.retirada, undefined); assert.notEqual(sem.resumo.nivel, 'pronto');
  assert.doesNotMatch(sem.mensagemCliente, /pronto para retirada/);
  const com = rastrear(l, NOTA, SAIDA);
  assert.equal(com.retirada.estado, 'pronto');
  const semNota = rastrear(linha({ transportadora: '6' }), null, SAIDA);
  assert.equal(semNota.retirada.estado, 'aguardando_nota');
  assert.match(X.mensagemRetirada(semNota), /já está na expedição, só aguardando a emissão da nota fiscal/);
  assert.doesNotMatch(X.mensagemRetirada(semNota), /separado e conferido/);
});

test('(f) mensagem para a cliente: sem saída nunca diz separado/conferido/pronto/na expedição', () => {
  for (const campos of [{}, SEP, Object.assign({}, SEP, CONF)]) for (const nf of ['', '8001']) {
    const r = rastrear(linha(Object.assign({ nf }, campos)), nf ? NOTA : null);
    assert.doesNotMatch(r.mensagemCliente, /já foi separado|já está separado|separado e conferido|já foi conferido|pronto|na expedição,? aguardando|aguarda a emiss/i, r.mensagemCliente);
    assert.ok(r.mensagemCliente.startsWith('Olá!'));
  }
});

test('solicitações: etapa vem da saída; separado/conferido = só campos, texto sem afirmar; sugestão de setor não vai para Expedição só por ter nota', () => {
  const nota = rastrear(linha({ nf: '8001' }), NOTA), campos = rastrear(linha(Object.assign({ nf: '8001' }, SEP, CONF)), NOTA), saiu = rastrear(linha(Object.assign({}, SEP, CONF)), null, SAIDA);
  assert.equal(SS.etapaDoRastreio(saiu), 'na_expedicao'); assert.ok(SS.ETAPAS.includes('na_expedicao'));
  assert.equal(SS.desceuParaExpedicao(saiu), true); assert.equal(SS.desceuParaExpedicao(campos), false);
  assert.equal(SS.etapaDoRastreio(rastrear(linha(Object.assign({}, SEP, CONF)))), 'conferido');
  for (const e of ['separado', 'conferido']) assert.doesNotMatch(SS.avisoDaEtapa(e), /^O pedido já foi (separado|conferido)/);
  assert.match(SS.avisoDaEtapa('na_expedicao'), /desceu para a expedição/);
  // pedido com nota e sem saída: a sugestão segue o ponto físico
  const s1 = G.sugerirSetor('faturado', { semSaida: true, fisica: SS.etapaFisicaDoRastreio(nota) });
  assert.equal(s1.setor, 'separacao'); assert.match(s1.motivo, /^Já tem nota fiscal, mas ainda não desceu para a expedição/);
  const s2 = G.sugerirSetor('faturado', { semSaida: true, fisica: SS.etapaFisicaDoRastreio(rastrear(linha(Object.assign({ nf: '8001' }, SEP)), NOTA)) });
  assert.equal(s2.setor, 'conferencia');
  assert.equal(G.sugerirSetor('na_expedicao').setor, 'expedicao');
  assert.doesNotMatch(G.sugerirSetor('faturado').motivo, /aguardando despacho/);
  assert.equal(G.sugerirSetor('faturado').setor, 'expedicao', 'compatível: sem as opções segue como antes');
});

test('pedidos fixados: nota sozinha não enche as barras nem diz que falta só sair', () => {
  const ag = new Date('2026-12-01T13:00:00.000Z');
  const so = PF.avaliar({ pedido: '1' }, { pedido: '1', status: 'Pendente', nf: '8001' }, '', ag);
  assert.equal(so.passo, 0); assert.match(so.texto, /Com nota fiscal, mas ainda precisa ser separado, conferido e levado para a expedição/);
  const cp = PF.avaliar({ pedido: '1' }, { pedido: '1', status: 'Pendente', nf: '8001', pickEnd: new Date(), confEnd: new Date() }, '', ag);
  assert.equal(cp.passo, 3); assert.doesNotMatch(cp.texto, /falta sair/);
  assert.equal(PF.avaliar({ pedido: '1' }, { pedido: '1', status: 'Pendente', nf: '8001' }, '2026-12-01T12:00:00.000Z', ag).etapa, 'saida');
});
