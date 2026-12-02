// Faturamento do fechamento do mês no rastreio: a nota pode sair ANTES de o pedido ser separado/conferido/despachado.
// A linha do tempo segue os horários reais, a nota não prova separação nem conferência, não há horário duplicado e os textos são para quem não conhece o processo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../rastreio.js');
const SS = require('../solicitacoes-store.js');

const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const AGORA = new Date('2026-12-01T13:30:00.000Z'); // 01/12 10:30 em São Paulo
const linha = (o) => Object.assign({ pedido: '0369026', armazem: 'Cambuci', nome: 'CLIENTE', qt: 5, itens: 2, dtLiberacaoHora: '2026-11-27T22:55:00.000Z', status: 'Pendente', transportadora: '4' }, o);
const rastrear = (linhas, extra, op) => R.montarRastreio(Object.assign({ savedAt: '2026-12-01T13:00:00.000Z', orders: [].concat(linhas), entregaInfo: [], faturamento: [], sc5PorPedido: [] }, extra || {}), '369026', Object.assign({ agora: AGORA }, op || {}));
const cods = (r) => r.linhaDoTempo.map((e) => e.cod);
const estados = (r) => r.linhaDoTempo.map((e) => e.cod + ':' + e.estado).join(' ');
const passo = (r, cod) => r.linhaDoTempo.find((e) => e.cod === cod);
const SEP = { pickStart: '2026-12-01T10:57:00.000Z', pickEnd: '2026-12-01T11:42:00.000Z' }; // 07:57 e 08:42 em SP
const NOTA_30 = { faturamento: [['8001', '2026-11-30T21:32:00.000Z']] }; // 30/11 18:32 em SP
const SAIDA = { saidaIso: '2026-12-01T12:30:00.000Z' };

test('pedido normal (nota depois da conferência): ordem de sempre, sem horário repetido e sem aviso de antecipação', () => {
  const r = rastrear(linha({ nf: '8001', pickStart: '2026-11-27T23:00:00.000Z', pickEnd: '2026-11-28T12:00:00.000Z', confStart: '2026-11-28T12:10:00.000Z', confEnd: '2026-11-28T13:00:00.000Z' }), { faturamento: [['8001', '2026-11-28T15:00:00.000Z']] });
  assert.deepEqual(cods(r), ['recebido', 'aguard_sep', 'em_sep', 'aguard_conf', 'em_conf', 'aguard_fat', 'faturado', 'na_exp', 'despachado']);
  assert.equal(r.notaAntecipada, null);
  const espera = passo(r, 'aguard_fat'), nota = passo(r, 'faturado');
  assert.equal(espera.inicio, '2026-11-28T13:00:00.000Z', 'a espera começa quando a conferência termina'); assert.equal(espera.quando, '2026-11-28T15:00:00.000Z', '...e termina na nota');
  assert.equal(nota.quando, '2026-11-28T15:00:00.000Z'); assert.equal(nota.inicio, undefined, 'a nota é um ponto no tempo: o horário aparece uma vez só');
  assert.equal(nota.titulo, 'Nota fiscal emitida'); assert.equal(nota.nota, '');
  assert.equal(r.situacaoAmiga.texto, 'A nota fiscal já foi emitida. Separação e conferência registradas, mas o pedido ainda não desceu para a expedição.');
  // a ordem cronológica vale também para o resto: separação antes da conferência, conferência antes da nota
  const horarios = r.linhaDoTempo.filter((e) => e.estado === 'feita' && e.quando).map((e) => e.quando);
  assert.deepEqual(horarios, horarios.slice().sort());
});

test('o pedido do print (369026): nota de 30/11 antes da separação de 01/12, sem conferência registrada mas já na Saída p/ Expedição', () => {
  const r = rastrear(linha(Object.assign({ nf: '8001' }, SEP)), NOTA_30, SAIDA);
  assert.deepEqual(cods(r), ['recebido', 'faturado', 'aguard_sep', 'em_sep', 'aguard_conf', 'em_conf', 'na_exp', 'despachado'], 'nota logo depois de Recebido; sem "Aguardando faturamento"');
  assert.equal(passo(r, 'faturado').quando, '2026-11-30T21:32:00.000Z', 'data e hora reais da nota');
  assert.equal(passo(r, 'faturado').nota, 'A nota foi emitida antes da separação (faturamento do fechamento do mês). O pedido ainda precisa ser despachado.');
  assert.deepEqual(r.notaAntecipada, { antesDaSeparacao: true, fechamentoDoMes: true, notas: 1, texto: passo(r, 'faturado').nota });
  // o que tem horário mostra o horário (e a faixa de cada etapa), na ordem cronológica
  assert.equal(passo(r, 'aguard_sep').inicio, '2026-11-27T22:55:00.000Z'); assert.equal(passo(r, 'aguard_sep').quando, SEP.pickStart);
  assert.equal(passo(r, 'em_sep').inicio, SEP.pickStart); assert.equal(passo(r, 'em_sep').quando, SEP.pickEnd);
  const horarios = r.linhaDoTempo.filter((e) => e.estado === 'feita' && e.quando && !e.soData).map((e) => e.quando);
  assert.deepEqual(horarios, horarios.slice().sort(), 'tudo em ordem cronológica');
  // conferência: deduzida SÓ porque já desceu para a expedição (prova), sem horário inventado
  for (const c of ['aguard_conf', 'em_conf']) { assert.equal(passo(r, c).estado, 'feita'); assert.equal(passo(r, c).inferida, true); assert.equal(passo(r, c).quando, ''); }
  assert.equal(passo(r, 'na_exp').quando, SAIDA.saidaIso);
  // continua "pronto para despacho": separado, conferido (provado pela saída), na expedição e com nota
  assert.equal(r.resumo.nivel, 'pronto');
  assert.equal(r.resumo.texto, 'Pedido separado, conferido e na expedição, com nota fiscal emitida. Aguardando a coleta da transportadora (após as 18h). Provável saída hoje.');
  assert.ok(!/faturado e pronto/i.test(JSON.stringify(r)), 'a frase antiga "Pedido faturado e pronto para despacho" saiu');
  assert.equal(passo(r, 'despachado').aguardando, 'Aguardando a coleta');
  assert.match(r.espera ? r.espera.texto : '', /^$|nesta etapa|mais demorou/);
  // as 6 etapas de antes seguem com os mesmos códigos e a mesma ordem cronológica
  assert.deepEqual(r.etapas.map((e) => e.cod), ['liberado', 'fat', 'sep', 'conf', 'saida', 'desp']);
  assert.equal(r.etapas.find((e) => e.cod === 'desp').titulo, 'Pronto para despacho');
});

test('nota antes da separação e SEM saída para a expedição: a nota não deduz conferência; a mensagem não diz "faturado" nem "pronto"', () => {
  const r = rastrear(linha(Object.assign({ nf: '8001' }, SEP)), NOTA_30);
  assert.equal(passo(r, 'em_sep').estado, 'feita');
  assert.equal(passo(r, 'aguard_conf').estado, 'atual'); assert.equal(passo(r, 'em_conf').estado, 'pendente'); assert.equal(passo(r, 'na_exp').estado, 'pendente');
  assert.equal(r.resumo.nivel, 'andamento');
  assert.equal(r.situacaoAmiga.texto, 'A nota fiscal já foi emitida (faturamento do fechamento do mês). Separação registrada, mas o pedido ainda não desceu para a expedição.');
  assert.equal(r.resumo.texto, r.situacaoAmiga.texto);
  assert.equal(r.etapas.find((e) => e.cod === 'conf').estado, 'atual'); assert.equal(r.etapas.find((e) => e.cod === 'fat').estado, 'feita');
  assert.match(r.mensagemCliente, /está em preparação no estoque e ainda não foi levado para a expedição, e a nota fiscal já foi emitida\./);
  assert.ok(!/faturad|pronto/i.test(r.mensagemCliente));
  // para o cancelamento vale o ponto físico (não "faturado")
  assert.equal(SS.etapaDoRastreio(r), 'separado');
});

test('nota antes de tudo (nada iniciado): textos para quem não conhece o processo', () => {
  const r = rastrear(linha({ nf: '8001' }), NOTA_30);
  assert.equal(estados(r), 'recebido:feita faturado:feita aguard_sep:atual em_sep:pendente aguard_conf:pendente em_conf:pendente na_exp:pendente despachado:pendente');
  assert.equal(passo(r, 'faturado').nota, 'A nota foi emitida antes da separação (faturamento do fechamento do mês). O pedido ainda precisa ser separado, conferido e levado para a expedição.');
  assert.equal(r.situacaoAmiga.texto, 'A nota fiscal já foi emitida (faturamento do fechamento do mês), mas o pedido ainda precisa ser separado, conferido e levado para a expedição.');
  assert.equal(r.mensagemCliente, 'Olá! O pedido 369026 está na fila de separação no estoque, e a nota fiscal já foi emitida. Assim que ele sair do estoque, aviso você.');
  assert.equal(SS.etapaDoRastreio(r), 'nao_separado');
  const em = rastrear(linha({ nf: '8001', pickStart: SEP.pickStart }), NOTA_30);
  assert.equal(em.situacaoAmiga.texto, 'A nota fiscal já foi emitida (faturamento do fechamento do mês), mas o pedido ainda está sendo separado e ainda precisa ser conferido e levado para a expedição.');
  assert.match(em.mensagemCliente, /^Olá! O pedido 369026 está sendo separado no estoque agora, e a nota fiscal já foi emitida\./);
  // toda etapa tem uma explicação curta de uma linha
  assert.ok(r.linhaDoTempo.every((e) => typeof e.explicacao === 'string' && e.explicacao.length > 10 && e.explicacao.length < 100), 'explicação por etapa');
  assert.equal(passo(r, 'aguard_sep').explicacao, 'O pedido foi liberado e espera a equipe começar a separar os produtos.');
});

test('várias notas: ordena pela primeira emissão e avisa "N notas"; só uma nota continua igual', () => {
  const r = rastrear([linha({ nf: '8001', qt: 2 }), linha({ nf: '8002', qt: 3 })], { faturamento: [['8001', '2026-11-30T21:32:00.000Z'], ['8002', '2026-11-30T20:00:00.000Z']] });
  assert.equal(passo(r, 'faturado').quando, '2026-11-30T20:00:00.000Z', 'primeira emissão (a mais antiga)');
  assert.equal(r.notaAntecipada.notas, 2);
  assert.match(passo(r, 'faturado').nota, /Foram emitidas 2 notas \(o horário é o da primeira\)\./);
  assert.equal(passo(r, 'faturado').explicacao, '2 notas fiscais foram emitidas; o horário é o da primeira.');
  assert.equal(r.detalhes.nf, '8001, 8002');
});

test('nota sem horário: não inventa hora nem diz "antes da separação"; com o pedido já conferido segue a ordem normal', () => {
  const r = rastrear(linha({ nf: '8001' }));
  assert.equal(passo(r, 'faturado').estado, 'feita'); assert.equal(passo(r, 'faturado').quando, ''); assert.equal(passo(r, 'faturado').inferida, true);
  assert.equal(passo(r, 'faturado').nota, 'A nota fiscal já foi emitida (horário não registrado), mas o pedido ainda precisa ser separado, conferido e levado para a expedição.');
  assert.ok(!/antes da separação/.test(JSON.stringify(r.linhaDoTempo)));
  const conf = rastrear(linha({ nf: '8001', pickEnd: SEP.pickEnd, confEnd: '2026-12-01T12:00:00.000Z' }));
  assert.deepEqual(cods(conf).slice(4, 8), ['em_conf', 'aguard_fat', 'faturado', 'na_exp']);
  assert.equal(conf.notaAntecipada, null); assert.equal(passo(conf, 'faturado').inferida, true); assert.equal(passo(conf, 'aguard_fat').inicio, undefined);
});

test('despachado: tudo concluído, nota antecipada não diz mais "falta despachar"; nota com data depois do despacho avisa sem esconder', () => {
  const despachado = { entregaInfo: [['0369026', { data: '2026-12-01T20:00:00.000Z' }]] };
  const r = rastrear(linha(Object.assign({ nf: '8001', status: 'Enviado' }, SEP)), Object.assign({}, NOTA_30, despachado), SAIDA);
  assert.equal(r.resumo.nivel, 'concluido'); assert.ok(r.linhaDoTempo.every((e) => e.estado === 'feita'));
  assert.equal(passo(r, 'faturado').nota, 'A nota foi emitida antes da separação (faturamento do fechamento do mês).');
  assert.equal(r.situacaoAmiga.texto, 'Pedido despachado!'); assert.equal(passo(r, 'despachado').soData, true);
  const tarde = rastrear(linha(Object.assign({ nf: '8001', status: 'Enviado' }, SEP)), { faturamento: [['8001', '2026-12-03T21:32:00.000Z']], entregaInfo: despachado.entregaInfo }, SAIDA);
  assert.equal(cods(tarde)[cods(tarde).length - 1], 'despachado', 'o despacho fica por último');
  assert.match(passo(tarde, 'faturado').nota, /depois do despacho registrado/);
});

test('só a nota emitida, status Enviado, sem nenhum outro dado: não inventa horário; pedido já enviado prova separação e conferência', () => {
  const r = rastrear(linha({ nf: '8001', status: 'Enviado' }));
  for (const c of ['aguard_sep', 'em_sep', 'aguard_conf', 'em_conf']) { assert.equal(passo(r, c).estado, 'feita', c); assert.equal(passo(r, c).quando, '', c); }
  assert.equal(r.notaAntecipada, null);
});

test('nota emitida no meio da separação ou saída antes da nota: a nota entra no ponto certo da ordem', () => {
  const meio = rastrear(linha({ nf: '8001', pickStart: SEP.pickStart }), { faturamento: [['8001', '2026-12-01T11:10:00.000Z']] });
  assert.deepEqual(cods(meio).slice(0, 4), ['recebido', 'aguard_sep', 'faturado', 'em_sep']);
  assert.match(passo(meio, 'faturado').nota, /^A nota foi emitida antes de a separação terminar\./); assert.equal(meio.notaAntecipada.antesDaSeparacao, false);
  const saidaAntes = rastrear(linha({ nf: '8001', pickEnd: SEP.pickEnd, confEnd: '2026-12-01T12:00:00.000Z' }), { faturamento: [['8001', '2026-12-01T13:00:00.000Z']] }, SAIDA);
  assert.deepEqual(cods(saidaAntes).slice(4), ['em_conf', 'na_exp', 'aguard_fat', 'faturado', 'despachado'], 'saída antes da nota');
  assert.equal(saidaAntes.resumo.nivel, 'pronto');
  const semNota = rastrear(linha({ pickEnd: SEP.pickEnd, confEnd: '2026-12-01T12:00:00.000Z' }), null, SAIDA);
  assert.equal(passo(semNota, 'aguard_fat').estado, 'atual'); assert.equal(semNota.situacaoAmiga.texto, 'O pedido já está na expedição, mas ainda falta emitir a nota fiscal para poder despachar.');
});

test('outra filial: sem "Na expedição" (a saída só é registrada em Cambuci) e sem prometer coleta', () => {
  const r = rastrear(linha({ armazem: 'BH', nf: '8001', pickEnd: SEP.pickEnd, confEnd: '2026-12-01T12:00:00.000Z' }), { faturamento: [['8001', '2026-12-01T13:00:00.000Z']] });
  assert.ok(!cods(r).includes('na_exp')); assert.equal(r.etapas.length, 6);
  assert.equal(r.situacaoAmiga.texto, 'A nota fiscal já foi emitida. A separação, a conferência e o despacho desta filial não são registrados aqui: confirme com a expedição.');
  assert.equal(passo(r, 'despachado').aguardando, 'Despacho não registrado aqui');
});

test('a hora da nota não conta como "chegou nesta etapa" nem como a etapa que mais demorou quando veio antes da separação', () => {
  const r = rastrear(linha({ nf: '8001', pickStart: SEP.pickStart, pickEnd: SEP.pickEnd }), NOTA_30);
  assert.equal(r.paradoDesde, SEP.pickEnd);
  assert.ok(!r.espera || !/Nota|Faturado/.test(r.espera.texto));
});

test('tela: horário em faixa, aviso da nota, glossário "O que significa cada etapa", textos novos e grade pelo número de etapas', () => {
  const v = ler('vendedoras.js'), css = ler('central.css');
  assert.match(v, /function linhasDoPasso\(e\)/); assert.match(v, /'Concluído \(horário não registrado\)'/);
  assert.ok(!v.includes('Concluído (sem horário)') && !v.includes("'Aguardando saída'"));
  assert.match(v, /'O que significa cada etapa'/); assert.match(v, /ped-aviso-nota/); assert.match(v, /'--n:' \+ passos\.length/);
  assert.match(v, /O pedido está nesta etapa há cerca de/); assert.ok(!v.includes("'Nesta etapa há cerca de"));
  assert.match(v, /faturado: 'Nota fiscal emitida'/);
  assert.match(css, /repeat\(var\(--n, 8\), 1fr\)/); assert.match(css, /\.ped-glossario \{ display: none/);
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/.test(v));
});
