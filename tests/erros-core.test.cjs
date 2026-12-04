const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../erros-core.js');

// Medição de erros de separação: regras puras. Exemplos numéricos do README.
const L = (n, q, sep, erros, extra) => Object.assign({ n, a: 'Cambuci', p: 'P' + n, q, l: 'L' + n, s: sep ? sep.nome : '', sk: sep ? sep.sk : '', erros: erros || [] }, extra || {});
const ANA = { nome: 'Ana Souza', sk: 'ana souza' }, BIA = { nome: 'Bia Lima', sk: 'bia lima' };
let seq = 0;
const reg = (dia, linhas, conf, extra) => Object.assign({ id: 'r' + (++seq), pedido: String(100000 + seq), dia, em: dia + 'T15:00:00.000Z', conferente: { usuario: conf || 'carla', nome: 'Carla' }, armazens: ['Cambuci'], cliente: 'CLIENTE', linhas, resultado: linhas.some((l) => l.erros.length) ? 'com_erros' : 'sem_erros', ajustes: 0 }, extra || {});
const ERRO = (tipo, qt) => ({ tipo: tipo || 'qtd_menos', qt: qt || 1, obs: '' });
// metas padrão adotadas (docs/erros-separacao-analise.md, "Metas adotadas"): 3% de pedidos, 0,5% de linhas, 1 peça por 1.000; amarelo até 2x; amostra mínima de 30 pedidos
const CFG = { metaPedidos: 3, metaLinhas: 0.5, metaPecasPorMil: 1, faixaAmarela: 2, pesos: { pedidos: 40, linhas: 40, pecas: 20 }, amostraMinima: 30 };

test('normaliza o número do pedido como a Saída p/ Expedição', () => {
  assert.equal(C.normalizarPedido(' 0012345 '), '12345');
  assert.equal(C.normalizarPedido('PV-345058'), '345058');
  assert.equal(C.normalizarPedido('345058.0'), '345058');
  assert.equal(C.normalizarPedido('123'), '', 'curto demais');
  assert.equal(C.normalizarPedido('7898123456789'), '', 'código de barras de produto não é pedido');
  assert.equal(C.normalizarPedido(null), '');
});

test('separador: "0", vazio e variações de grafia', () => {
  assert.equal(C.chavePessoa('0'), ''); assert.equal(C.chavePessoa('  '), ''); assert.equal(C.chavePessoa(null), '');
  assert.equal(C.chavePessoa('SERGIO.CARLOS'), C.chavePessoa('Sérgio Carlos'));
  assert.equal(C.nomePessoa('DANILO FRANCISCO DA CONCEICAO'), 'Danilo Francisco da Conceicao');
  assert.equal(C.nomePessoa('carla.avelino'), 'Carla Avelino');
});

test('Wilson: 1 erro em 50 pedidos = 2,0% [0,4%-10,5%]; 1 em 3 = intervalo largo; zero erros não vira 0% certo', () => {
  const a = C.wilson(1, 50); assert.equal((a.lo * 100).toFixed(1), '0.4'); assert.equal((a.hi * 100).toFixed(1), '10.5');
  const b = C.wilson(1, 3); assert.equal((b.lo * 100).toFixed(1), '6.1'); assert.equal((b.hi * 100).toFixed(1), '79.2');
  const z = C.wilson(0, 50); assert.equal(z.lo, 0); assert.ok(z.hi > 0.07 && z.hi < 0.072, 'mesmo sem erro, o teto é ~7,1%');
  assert.equal(C.wilson(0, 0), null);
});

test('pedido ENORME com 1 peça errada x 50 pedidos pequenos com 1 pedido errado', () => {
  const gigante = reg('2026-12-01', Array.from({ length: 150 }, (_, i) => L(i + 1, 40, ANA, i === 0 ? [ERRO('qtd_menos', 1)] : [])));
  const pequenos = Array.from({ length: 50 }, (_, i) => reg('2026-12-01', [L(1, 5, BIA, i === 0 ? [ERRO('qtd_menos', 1)] : []), L(2, 5, BIA, [])]));
  const m = C.agrupar([gigante].concat(pequenos), (r, l) => l.sk);
  const a = C.indicadores(m.get(ANA.sk), CFG), b = C.indicadores(m.get(BIA.sk), CFG);
  // Ana: 1 pedido, 1 com erro -> taxa de pedidos 100%, mas a amostra é de 1 pedido (pequena) e a taxa de LINHAS e de PEÇAS mostram a dimensão real
  assert.equal(a.pedidos, 1); assert.equal(a.pedidosComErro, 1); assert.equal(a.taxaPedidos, 1);
  assert.equal(a.linhas, 150); assert.equal(a.linhasComErro, 1); assert.equal((a.taxaLinhas * 100).toFixed(2), '0.67');
  assert.equal(a.pecas, 6000); assert.equal(a.pecasDivergentes, 1); assert.equal(a.pecasPorMil, 0.17);
  assert.equal(a.amostraPequena, true); assert.equal(a.semaforo, 'insuficiente');
  // Bia: 50 pedidos, 1 com erro -> 2,0% [0,4%-10,5%]; linhas 1/100 = 1,0%; peças 1/500 = 2,0 por mil
  assert.equal(b.pedidos, 50); assert.equal(b.pedidosComErro, 1); assert.equal(b.taxaPedidos, 0.02);
  assert.equal((b.icPedidos.lo * 100).toFixed(1), '0.4'); assert.equal((b.icPedidos.hi * 100).toFixed(1), '10.5');
  assert.equal(b.linhas, 100); assert.equal(b.taxaLinhas, 0.01); assert.equal(b.pecasPorMil, 2);
  assert.equal(b.acuracia, 0.99); assert.equal(b.errosPor100Pedidos, 2);
  assert.equal(b.amostraPequena, false);
  assert.deepEqual(b.semaforos, { pedidos: 'verde', linhas: 'amarelo', pecas: 'amarelo', indice: 'verde' }, 'pedidos 2% (meta 3%), linhas 1,0% (meta 0,5%: até 2x = amarelo), peças 2 por mil (meta 1: até 2x = amarelo); índice 1,24% de erro, abaixo da meta composta 1,42%');
  assert.equal(b.semaforo, 'verde', 'a situação principal é a do índice composto'); assert.equal(b.metaIndiceQualidade, 98.58);
  assert.equal(b.conclusivo, false);
});

test('índice de qualidade: média ponderada 40/40/20 e seu intervalo; pesos configuráveis', () => {
  const regs = Array.from({ length: 50 }, (_, i) => reg('2026-12-01', [L(1, 5, BIA, i === 0 ? [ERRO('qtd_menos', 1)] : []), L(2, 5, BIA, [])]));
  const a = C.agrupar(regs, () => 'g').get('g');
  const i = C.indicadores(a, CFG);
  // 0,4*2% + 0,4*1% + 0,2*(1/500=0,2%) = 0,8 + 0,4 + 0,04 = 1,24% de erro -> qualidade 98,76
  assert.equal(i.indiceQualidade, 98.76);
  assert.ok(i.icIndice.lo < i.indiceQualidade && i.icIndice.hi > i.indiceQualidade);
  const so = C.indicadores(a, Object.assign({}, CFG, { pesos: { pedidos: 100, linhas: 0, pecas: 0 } }));
  assert.equal(so.indiceQualidade, 98, 'só a taxa de pedidos: 100 - 2');
  assert.equal(C.normalizarConfig({ pesos: { pedidos: 0, linhas: 0, pecas: 0 } }).pesos.pedidos, 40, 'pesos zerados voltam ao padrão');
});

test('3 pedidos com 1 erro: amostra pequena, intervalo larguíssimo, fora do ranking', () => {
  const regs = [reg('2026-12-01', [L(1, 3, ANA, [ERRO()])]), reg('2026-12-01', [L(1, 3, ANA)]), reg('2026-12-01', [L(1, 3, ANA)])];
  const i = C.indicadores(C.agrupar(regs, () => 'g').get('g'), CFG);
  assert.equal(i.pedidos, 3); assert.equal(i.amostraPequena, true); assert.equal(i.semaforo, 'insuficiente');
  assert.ok(i.icPedidos.hi > 0.75, 'o teto passa de 75%');
  const painel = C.montarPainel({ registros: regs, cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, base: null });
  assert.equal(painel.separadores[0].posicao, null); assert.match(painel.separadores[0].motivoSemRank, /Amostra insuficiente/);
});

test('zero erros: taxa 0, acurácia 100%, verde só com amostra mínima', () => {
  const regs = Array.from({ length: 30 }, () => reg('2026-12-01', [L(1, 4, ANA), L(2, 2, ANA)]));
  const i = C.indicadores(C.agrupar(regs, () => 'g').get('g'), CFG);
  assert.equal(i.taxaPedidos, 0); assert.equal(i.acuracia, 1); assert.equal(i.semaforo, 'verde'); assert.equal(i.indiceQualidade, 100); assert.equal(i.pedidosPerfeitos, 30);
  const v = C.indicadores(C.agrupar(regs.slice(0, 29), () => 'g').get('g'), CFG);
  assert.equal(v.semaforo, 'insuficiente', '29 pedidos < 30');
  const cfg5 = Object.assign({}, CFG, { amostraMinima: 5 });
  assert.equal(C.indicadores(C.agrupar(regs.slice(0, 29), () => 'g').get('g'), cfg5).semaforo, 'verde');
});

test('semáforo: verde até a meta, amarelo até 2x, vermelho acima; conclusivo quando o intervalo todo passa da meta', () => {
  const mk = (erros, total) => Array.from({ length: total }, (_, i) => reg('2026-12-01', [L(1, 2, ANA, i < erros ? [ERRO()] : [])]));
  const ind = (erros, total, cfg) => C.indicadores(C.agrupar(mk(erros, total), () => 'g').get('g'), cfg || CFG);
  // semáforo de cada taxa: verde até a meta (pedidos 3%), amarelo até 2x (6%), vermelho acima
  assert.equal(ind(3, 100).semaforos.pedidos, 'verde', '3,0% = meta');
  assert.equal(ind(6, 100).semaforos.pedidos, 'amarelo', '6,0% = 2x a meta');
  assert.equal(ind(7, 100).semaforos.pedidos, 'vermelho');
  // situação principal = índice composto (meta composta = 0,4x3% + 0,4x0,5% + 0,2x0,1% = 1,42% de erro)
  assert.equal(ind(0, 100).semaforo, 'verde'); assert.equal(ind(3, 100).semaforo, 'amarelo', 'pedidos 3% e linhas 3% (cada pedido tem 1 linha) pesam mais que a meta composta');
  assert.equal(ind(10, 100).semaforo, 'vermelho'); assert.equal(ind(10, 100).conclusivo, true, 'o intervalo todo do índice está acima da meta composta');
  assert.equal(ind(3, 100).conclusivo, false, 'no melhor caso do intervalo o índice ainda cabe na meta: não é conclusivo');
  assert.equal(ind(3, 100, Object.assign({}, CFG, { metaPedidos: 2.5 })).semaforos.pedidos, 'amarelo', 'meta configurável');
  assert.equal(ind(2, 29).semaforo, 'insuficiente', 'menos de 30 pedidos: sem semáforo, em nenhuma das taxas'); assert.equal(ind(2, 29).semaforos.linhas, 'insuficiente');
});

test('atribuição: o erro vai para o separador DA LINHA; linhas sem separador vão para "Sem separador"; pedido conta uma vez em cada um', () => {
  const r = reg('2026-12-01', [L(1, 10, ANA, [ERRO('qtd_menos', 2)]), L(2, 5, BIA), L(3, 1, null, [ERRO('produto_trocado', 1)]), L(4, 3, ANA)]);
  const m = C.agrupar([r], (x, l) => l.sk);
  assert.equal(m.get(ANA.sk).linhas, 2); assert.equal(m.get(ANA.sk).linhasErro, 1); assert.equal(m.get(ANA.sk).pedidosErro.size, 1);
  assert.equal(m.get(BIA.sk).linhasErro, 0); assert.equal(m.get(BIA.sk).pedidos.size, 1); assert.equal(m.get(BIA.sk).pedidosErro.size, 0, 'a Bia não paga pelo erro da linha da Ana');
  assert.equal(m.get('').linhasErro, 1);
  const p = C.montarPainel({ registros: [r], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, base: null });
  assert.ok(p.separadores.find((s) => s.chave === '' && s.nome === 'Sem separador'));
  assert.equal(p.geral.pedidos, 1, 'no geral o pedido conta uma vez só');
});

test('peças divergentes: nunca passam das peças da linha (erro "a mais" não estoura a taxa)', () => {
  const r = reg('2026-12-01', [L(1, 4, ANA, [ERRO('qtd_mais', 50)])]);
  const i = C.indicadores(C.agrupar([r], () => 'g').get('g'), CFG);
  assert.equal(i.pecasDivergentes, 4); assert.equal(i.taxaPecas, 1); assert.equal(i.pecasPorMil, 1000);
});

test('ranking: só com amostra mínima; os demais ficam "amostra insuficiente"; ordenado pelo índice', () => {
  const regs = [];
  for (let i = 0; i < 60; i++) regs.push(reg('2026-12-01', [L(1, 5, ANA, i < 1 ? [ERRO()] : []), L(2, 5, ANA)]));
  for (let i = 0; i < 40; i++) regs.push(reg('2026-12-01', [L(1, 5, BIA)]));
  for (let i = 0; i < 10; i++) regs.push(reg('2026-12-01', [L(1, 5, { nome: 'Caio Dias', sk: 'caio dias' })]));
  const p = C.montarPainel({ registros: regs, cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, base: null });
  assert.deepEqual(p.separadores.map((s) => [s.nome, s.posicao]), [['Bia Lima', 1], ['Ana Souza', 2], ['Caio Dias', null]]);
  assert.equal(p.separadores[0].semaforo, 'verde'); assert.equal(p.separadores[1].semaforos.pedidos, 'verde', '1 em 60 = 1,7% de pedidos'); assert.equal(p.separadores[1].semaforos.linhas, 'amarelo', '1 em 120 linhas = 0,83%'); assert.equal(p.separadores[1].semaforo, 'verde', 'índice 1,03% de erro, dentro da meta composta'); assert.equal(p.separadores[2].semaforo, 'insuficiente');
});

test('cobertura: conferidos na aba ÷ separados no SC9 no período (e por separador)', () => {
  const it = (ped, sep, fim) => ({ pedido: ped, armazem: 'Cambuci', produto: 'P', qt: 1, lote: 'L', separador: sep, pickEnd: fim });
  const snap = { savedAt: '2026-12-02T12:00:00.000Z', items: [it('100001', 'Ana Souza', '2026-12-01T15:00:00.000Z'), it('100002', 'Ana Souza', '2026-12-01T16:00:00.000Z'), it('100003', 'Bia Lima', '2026-12-01T16:00:00.000Z'), it('100004', 'Bia Lima', null)] };
  const base = C.baseSeparados(snap);
  const c = C.contarSeparados(base, { de: '2026-12-01', ate: '2026-12-01', armazem: '', sk: null, conferidos: new Set(['100001', '999999']) });
  assert.equal(c.total, 3, 'o pedido sem fim de pick não foi separado'); assert.equal(c.porSep.get('ana souza').separados, 2); assert.equal(c.conferidos, 1, 'pedido conferido que não está entre os separados do SC9 não conta no numerador');
  assert.deepEqual(C.cobertura(1, 3), { conferidos: 1, separados: 3, taxa: 0.333333, baixa: true, semBase: false });
  assert.equal(C.cobertura(5, 3).taxa, 1, 'nunca passa de 100%');
  assert.equal(C.cobertura(1, null).semBase, true);
  const r = reg('2026-12-01', [L(1, 1, ANA)], 'carla', { pedido: '100001' });
  const p = C.montarPainel({ registros: [r], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, base });
  assert.equal(p.geral.cobertura.separados, 3); assert.equal(p.geral.cobertura.conferidos, 1); assert.equal(p.geral.cobertura.baixa, true);
});

test('Pareto por tipo, produto e lote com acumulado', () => {
  const regs = [
    reg('2026-12-01', [L(1, 5, ANA, [ERRO('qtd_menos', 2), ERRO('lote_errado', 5)], { p: 'X', l: 'A1' })]),
    reg('2026-12-01', [L(1, 5, ANA, [ERRO('qtd_menos', 1)], { p: 'X', l: 'A2' }), L(2, 5, ANA, [ERRO('avaria', 1)], { p: 'Y', l: 'A1' })])
  ];
  const t = C.pareto(regs, 'tipo');
  assert.equal(t.total, 4); assert.equal(t.itens[0].chave, 'qtd_menos'); assert.equal(t.itens[0].erros, 2); assert.equal(t.itens[0].pct, 0.5); assert.equal(t.itens[t.itens.length - 1].acumulado, 1);
  assert.equal(C.pareto(regs, 'produto').itens[0].chave, 'X');
  assert.equal(C.pareto(regs, 'lote').itens[0].chave, 'A1');
});

test('tendência 30 x 30 dias: melhorando, piorando, estável, sem base', () => {
  const mk = (dia, n, erros) => Array.from({ length: n }, (_, i) => reg(dia, [L(1, 2, ANA, i < erros ? [ERRO()] : [])]));
  const antes = mk('2026-10-20', 40, 4), depois = mk('2026-11-20', 40, 1);
  const t = C.tendenciaDe(antes.concat(depois), '2026-11-30', () => 'g', CFG).get('g');
  assert.equal(t.direcao, 'melhorando'); assert.equal(t.ult30.pedidos, 40); assert.equal(t.ant30.taxa, 0.1);
  assert.equal(C.tendenciaDe(depois.concat(mk('2026-10-20', 40, 0)), '2026-11-30', () => 'g', CFG).get('g').direcao, 'piorando');
  assert.equal(C.tendenciaDe(mk('2026-10-20', 40, 2).concat(mk('2026-11-20', 40, 2)), '2026-11-30', () => 'g', CFG).get('g').direcao, 'estavel');
  assert.equal(C.tendenciaDe(depois, '2026-11-30', () => 'g', CFG).get('g').direcao, 'sem_base');
});

test('períodos: dia, semana (segunda a domingo) e mês', () => {
  assert.equal(C.semanaDe('2026-12-02'), '2026-11-30'); assert.equal(C.semanaDe('2026-11-29'), '2026-11-23'); assert.equal(C.mesDe('2026-12-02'), '2026-12');
  const regs = [reg('2026-11-30', [L(1, 1, ANA)]), reg('2026-12-02', [L(1, 1, ANA, [ERRO()])]), reg('2026-12-05', [L(1, 1, ANA)])];
  const p = C.montarPainel({ registros: regs, cfg: CFG, filtros: { de: '2026-11-01', ate: '2026-12-05' }, base: null });
  assert.equal(p.porDia.length, 3); assert.deepEqual(p.porSemana.map((x) => [x.periodo, x.pedidos]), [['2026-11-30', 3]]); assert.deepEqual(p.porMes.map((x) => [x.periodo, x.pedidos]), [['2026-11', 1], ['2026-12', 2]]);
});

test('filtros: armazém e separador mantêm só as linhas que passam', () => {
  const r = reg('2026-12-01', [L(1, 5, ANA, [ERRO()], { a: 'Cambuci' }), L(2, 5, BIA, [], { a: 'Tambore' })]);
  const p = C.montarPainel({ registros: [r], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01', armazem: 'Tambore' }, base: null });
  assert.equal(p.geral.linhas, 1); assert.equal(p.geral.pedidosComErro, 0);
  const q = C.montarPainel({ registros: [r], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01', sk: ANA.sk }, base: null });
  assert.equal(q.geral.linhas, 1); assert.equal(q.geral.pedidosComErro, 1);
  const lista = C.listaComErro([r], { de: '2026-12-01', ate: '2026-12-01', sk: BIA.sk });
  assert.equal(lista.total, 0);
});

test('montarPedido: linhas, lotes e separador de cada linha vêm da base SC9; sem bloqueadas; número normalizado', () => {
  const snap = { savedAt: '2026-12-01T10:00:00.000Z', itemNames: [['P1', 'Implante 3,5x10']], items: [
    { pedido: '345058', armazem: 'Cambuci', produto: 'P1', qt: 2, lote: 'L9', nome: 'Clinica X', separador: 'SERGIO.CARLOS', conferente: 'carla.avelino', pickEnd: '2026-12-01T09:00:00.000Z' },
    { pedido: '345058', armazem: 'Cambuci', produto: 'P1', qt: 1, lote: 'L10', nome: 'Clinica X', separador: 'Ana Souza', conferente: 'carla.avelino', pickEnd: '2026-12-01T09:30:00.000Z' },
    { pedido: '345059', armazem: 'Cambuci', produto: 'P2', qt: 1, lote: '', separador: '0', conferente: '', pickEnd: null }
  ] };
  const p = C.montarPedido(snap, ' 0345058 ');
  assert.equal(p.achado, true); assert.equal(p.pedido, '345058'); assert.equal(p.totalLinhas, 2); assert.equal(p.totalPecas, 3);
  assert.deepEqual(p.linhas.map((l) => [l.n, l.lote, l.separador, l.descricao]), [[1, 'L9', 'Sergio Carlos', 'Implante 3,5x10'], [2, 'L10', 'Ana Souza', 'Implante 3,5x10']]);
  assert.equal(p.separadores.length, 2); assert.deepEqual(p.conferentesSC9, ['Carla Avelino']); assert.equal(p.fimPick, '2026-12-01T09:30:00.000Z'); assert.equal(p.separado, true);
  const q = C.montarPedido(snap, '345059'); assert.equal(q.separado, false); assert.equal(q.separadores[0].nome, 'Sem separador'); assert.equal(q.fimPick, '');
  assert.equal(C.montarPedido(snap, '999999').achado, false); assert.equal(C.montarPedido(snap, 'x').invalido, true); assert.equal(C.montarPedido(null, '345058').achado, false);
});

test('marcações: tipo, quantidade e descrição do "outro" são obrigatórios; linha inexistente e repetida são recusadas', () => {
  const linhas = [{ n: 1 }, { n: 2 }];
  assert.match(C.validarMarcacoes(linhas, [{ linha: 3, erros: [] }]).erro, /não existe/);
  assert.match(C.validarMarcacoes(linhas, [{ linha: 1, erros: [] }, { linha: 1, erros: [] }]).erro, /duas vezes/);
  assert.match(C.validarMarcacoes(linhas, [{ linha: 1, erros: [{ tipo: 'xx', qt: 1 }] }]).erro, /tipo/);
  assert.match(C.validarMarcacoes(linhas, [{ linha: 1, erros: [{ tipo: 'qtd_menos', qt: 0 }] }]).erro, /quantidade/);
  assert.match(C.validarMarcacoes(linhas, [{ linha: 1, erros: [{ tipo: 'qtd_menos', qt: 1.5 }] }]).erro, /quantidade/);
  assert.match(C.validarMarcacoes(linhas, [{ linha: 1, erros: [{ tipo: 'outro', qt: 1, obs: '' }] }]).erro, /Descreva/);
  assert.match(C.validarMarcacoes(linhas, [{ linha: 1, erros: Array.from({ length: 11 }, () => ({ tipo: 'avaria', qt: 1 })) }]).erro, /máximo é 10 por linha/);
  const ok = C.validarMarcacoes(linhas, [{ linha: 2, erros: [{ tipo: 'outro', qt: 2, obs: '  caixa  molhada ' }] }]);
  assert.equal(ok.marcadas.get(2)[0].obs, 'caixa molhada');
});

test('registro imutável + ajuste: o original nunca muda, o efetivo aplica os ajustes em ordem', () => {
  const pedido = { pedido: '345058', armazens: ['Cambuci'], cliente: 'X', atualizadoEm: 'b', fimPick: 'f', separado: true, conferentesSC9: [], linhas: [
    { n: 1, armazem: 'Cambuci', produto: 'P1', descricao: 'D1', qt: 2, lote: 'L1', separador: 'Ana Souza', sk: 'ana souza' }, { n: 2, armazem: 'Cambuci', produto: 'P2', descricao: '', qt: 5, lote: 'L2', separador: '', sk: '' }] };
  const r = C.montarRegistro(pedido, new Map(), { id: 'ce1', usuario: 'carla', nome: 'Carla', agora: new Date('2026-12-02T15:00:00Z'), designado: { id: 's1', nome: 'Bia Lima' } });
  assert.equal(r.resultado, 'sem_erros'); assert.equal(r.dia, '2026-12-02'); assert.equal(r.designado.nome, 'Bia Lima'); assert.equal(r.linhas[0].l, 'L1'); assert.equal(r.linhas[0].s, 'Ana Souza');
  const copia = JSON.stringify(r);
  const v1 = C.validarAjuste(C.efetivo(r, []), { justificativa: 'Faltou 1 peça na linha 1, achado na expedição', linhas: [{ linha: 1, erros: [{ tipo: 'qtd_menos', qt: 1 }] }] });
  assert.equal(v1.tipo, 'complemento');
  const aj1 = { id: 'a1', registro: 'ce1', em: '2026-12-02T16:00:00.000Z', justificativa: v1.justificativa, linhas: v1.linhas };
  const e1 = C.efetivo(r, [aj1]);
  assert.equal(e1.resultado, 'com_erros'); assert.equal(e1.ajustes, 1); assert.equal(e1.linhas[0].erros[0].tipo, 'qtd_menos'); assert.equal(r.resultado, 'sem_erros');
  const v2 = C.validarAjuste(e1, { justificativa: 'Marcado por engano, a peça estava no lote', linhas: [{ linha: 1, erros: [] }] });
  assert.equal(v2.tipo, 'retificacao');
  const e2 = C.efetivo(r, [{ id: 'a2', registro: 'ce1', em: '2026-12-02T17:00:00.000Z', justificativa: v2.justificativa, linhas: v2.linhas }, aj1]);
  assert.equal(e2.resultado, 'sem_erros', 'ordem por horário, não por posição'); assert.equal(e2.ajustes, 2);
  assert.equal(JSON.stringify(r), copia, 'o registro original não foi tocado');
  assert.match(C.validarAjuste(e1, { justificativa: 'curta', linhas: [{ linha: 1, erros: [] }] }).erro, /Explique/);
  assert.match(C.validarAjuste(e1, { justificativa: 'sem mudança nenhuma aqui', linhas: [{ linha: 1, erros: e1.linhas[0].erros }] }).erro, /Nada mudou/);
});

test('configuração: limites e mensagens em português', () => {
  assert.equal(C.validarConfig({ metaPedidos: '1,5', faixaAmarela: 2, amostraMinima: 20, pesos: { pedidos: 50, linhas: 30, pecas: 20 } }).cfg.metaPedidos, 1.5);
  assert.match(C.validarConfig({ metaPedidos: 0, faixaAmarela: 2, amostraMinima: 20, pesos: { pedidos: 1, linhas: 1, pecas: 1 } }).erro, /meta/i);
  assert.match(C.validarConfig({ metaPedidos: 1, faixaAmarela: 2, amostraMinima: 0, pesos: { pedidos: 1, linhas: 1, pecas: 1 } }).erro, /amostra/i);
  assert.match(C.validarConfig({ metaPedidos: 1, faixaAmarela: 2, amostraMinima: 30, pesos: { pedidos: 0, linhas: 0, pecas: 0 } }).erro, /peso/i);
  assert.deepEqual(C.normalizarConfig(null).pesos, { pedidos: 40, linhas: 40, pecas: 20 });
  assert.equal(C.normalizarConfig(null).metaPedidos, 3); assert.equal(C.normalizarConfig(null).metaLinhas, 0.5); assert.equal(C.normalizarConfig(null).metaPecasPorMil, 1); assert.equal(C.normalizarConfig(null).amostraMinima, 30);
  // metas novas são opcionais na validação (voltam ao padrão) e têm limites
  assert.equal(C.validarConfig({ metaPedidos: 3, faixaAmarela: 2, amostraMinima: 30, pesos: { pedidos: 1, linhas: 1, pecas: 1 } }).cfg.metaLinhas, 0.5);
  assert.match(C.validarConfig({ metaPedidos: 3, metaLinhas: 0, faixaAmarela: 2, amostraMinima: 30, pesos: { pedidos: 1, linhas: 1, pecas: 1 } }).erro, /linhas/i);
  assert.match(C.validarConfig({ metaPedidos: 3, metaPecasPorMil: 900, faixaAmarela: 2, amostraMinima: 30, pesos: { pedidos: 1, linhas: 1, pecas: 1 } }).erro, /peças/i);
  assert.equal(C.validarConfig({ metaPedidos: 3, metaLinhas: '0,8', metaPecasPorMil: '1,5', faixaAmarela: 2, amostraMinima: 30, pesos: { pedidos: 1, linhas: 1, pecas: 1 } }).cfg.metaLinhas, 0.8);
});

test('metas: padrão novo; config da primeira versão (1% e 2x, sem metas de linhas e peças, nunca editada) passa ao padrão; escolha do administrador é mantida', () => {
  assert.deepEqual([C.CONFIG_PADRAO.metaPedidos, C.CONFIG_PADRAO.metaLinhas, C.CONFIG_PADRAO.metaPecasPorMil, C.CONFIG_PADRAO.faixaAmarela, C.CONFIG_PADRAO.amostraMinima], [3, 0.5, 1, 2, 30]);
  assert.equal(C.normalizarConfig({ metaPedidos: 1, faixaAmarela: 2, amostraMinima: 30, versao: 4 }).metaPedidos, 3, 'valor da primeira versão, sem versão das metas');
  assert.equal(C.normalizarConfig({ metaPedidos: 1, faixaAmarela: 2, metasVersao: 2 }).metaPedidos, 1, 'já na versão nova: 1% é escolha do administrador');
  assert.equal(C.normalizarConfig({ metaPedidos: 1.5, faixaAmarela: 2 }).metaPedidos, 1.5, 'qualquer outro valor gravado é mantido');
  assert.equal(C.normalizarConfig({ metaPedidos: 1, faixaAmarela: 3 }).metaPedidos, 1);
});
test('metas: a meta do índice composto é a média ponderada das três metas, com os mesmos pesos', () => {
  const regs = Array.from({ length: 30 }, () => reg('2026-12-01', [L(1, 10, ANA)]));
  const i = C.indicadores(C.agrupar(regs, () => 'g').get('g'), CFG);
  assert.equal(i.metaIndiceErro, 0.0142); assert.equal(i.metaIndiceQualidade, 98.58); assert.equal(i.limiteIndiceQualidadeAmarelo, 97.16);
  const so = C.indicadores(C.agrupar(regs, () => 'g').get('g'), Object.assign({}, CFG, { pesos: { pedidos: 100, linhas: 0, pecas: 0 } }));
  assert.equal(so.metaIndiceQualidade, 97, 'só pedidos pesando: a meta composta é a de pedidos (3%)');
});
test('período curto: menos de 5 dias com conferência é leitura indicativa, mesmo com a amostra mínima atingida', () => {
  const regs = Array.from({ length: 40 }, () => reg('2026-12-01', [L(1, 10, ANA)]));
  const curto = C.montarPainel({ registros: regs, cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, base: null }).geral;
  assert.equal(curto.amostraPequena, false); assert.equal(curto.periodoCurto, true); assert.equal(curto.diasComConferencia, 1);
  const dias = ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07'];
  const longo = C.montarPainel({ registros: Array.from({ length: 40 }, (_, i) => reg(dias[i % 5], [L(1, 10, ANA)])), cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-07' }, base: null }).geral;
  assert.equal(longo.periodoCurto, false); assert.equal(longo.diasComConferencia, 5);
});

/* ---------- denominador = pedidos conferidos no SC9 (regra do líder: só se lança erro) ---------- */
const itSC9 = (ped, sep, conf, extra) => Object.assign({ armazem: 'Cambuci', pedido: String(ped), produto: 'P1', qt: 10, lote: 'L1', separador: sep, conferente: conf === undefined ? 'carla.avelino' : conf, pickEnd: '2026-12-01T15:00:00Z', confEnd: '2026-12-01T16:00:00Z' }, extra || {});
const regErro = (ped, n, erros, extra) => Object.assign({ id: 'r' + ped, pedido: String(ped), dia: '2026-12-01', em: '2026-12-01T17:00:00Z', conferente: { usuario: 'carla', nome: 'Carla' }, linhas: [{ n, a: 'Cambuci', p: 'P1', q: 10, l: 'L1', s: 'qualquer', sk: 'qualquer', erros: erros || [ERRO('qtd_menos', 1)] }], resultado: 'com_erros' }, extra || {});
const painelSC9 = (items, registros, extra) => C.montarPainelConferidos(Object.assign({ registros, cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, sc9: C.baseConferidos({ savedAt: '2026-12-02T12:00:00Z', items, bloqueioPorPedido: [] }), saidas: new Map() }, extra || {}));

test('separou 50 e 1 pedido com erro x separou 3 e 1 com erro: o denominador é do SC9 e a amostra pequena nunca vira o pior sem aviso', () => {
  const items = [];
  for (let i = 0; i < 50; i++) items.push(itSC9(200000 + i, 'Ana Souza'));
  for (let i = 0; i < 3; i++) items.push(itSC9(300000 + i, 'Bia Lima'));
  for (let i = 0; i < 300; i++) items.push(itSC9(500000 + i, 'Caio Reis'));
  const regs = [regErro(200000, 1), regErro(300000, 1)].concat(Array.from({ length: 5 }, (_, i) => regErro(500000 + i, 1)));
  const p = painelSC9(items, regs);
  const ana = p.comparativo.separadores.find((x) => x.nome === 'Ana Souza'), bia = p.comparativo.separadores.find((x) => x.nome === 'Bia Lima'), caio = p.comparativo.separadores.find((x) => x.nome === 'Caio Reis');
  assert.equal(ana.pedidos, 50); assert.equal(ana.pedidosComErro, 1); assert.equal(ana.taxaPedidos, 0.02); assert.equal(ana.intervalo, 'entre 0,4% e 10,5%');
  assert.match(ana.leitura, /^Separou 50 pedidos \(50 linhas, 500 peças\) e errou em 1 pedido \(1 linha, 1 peça; 1 ocorrência\): 2,0% dos pedidos, 2,0% das linhas, 2,0 por 1\.000 peças — dentro da meta de pedidos/);
  assert.equal(bia.pedidos, 3); assert.equal(bia.taxaPedidos, 1 / 3); assert.equal(bia.intervalo, 'entre 6,1% e 79,2%'); assert.equal(bia.amostraPequena, true); assert.equal(bia.posicao, null);
  assert.match(bia.leitura, /Amostra pequena \(menos de 30 pedidos\): não concluir\.$/);
  assert.equal(caio.pedidos, 300); assert.equal(caio.pedidosComErro, 5); assert.equal(caio.amostraPequena, false);
  // ordenação por maior taxa: 1 em 3 (33%) NÃO fica no topo acima de 5 em 300 (1,7%): amostra pequena vai depois, com o aviso
  const porTaxa = C.ordenarComparativo(p.comparativo.separadores, 'taxa', 'separador').map((x) => x.nome);
  assert.deepEqual(porTaxa, ['Ana Souza', 'Caio Reis', 'Bia Lima']);
  assert.deepEqual(C.ordenarComparativo(p.comparativo.separadores, 'erros', 'separador').map((x) => x.nome), ['Caio Reis', 'Ana Souza', 'Bia Lima']);
  assert.deepEqual(C.ordenarComparativo(p.comparativo.separadores, 'pedidos', 'separador').map((x) => x.nome), ['Caio Reis', 'Ana Souza', 'Bia Lima']);
  // diferença para a média da equipe (pontos percentuais): taxa da pessoa menos a taxa geral
  assert.equal(p.geral.pedidos, 353); assert.equal(p.geral.pedidosComErro, 7);
  assert.equal(ana.difEquipePP, Math.round((0.02 - 7 / 353) * 10000) / 100);
});

test('pedido conferido sem lançamento conta como SEM erro: o denominador não depende do que foi lançado na aba', () => {
  const items = Array.from({ length: 40 }, (_, i) => itSC9(210000 + i, 'Ana Souza'));
  const sem = painelSC9(items, []);
  assert.equal(sem.geral.pedidos, 40); assert.equal(sem.geral.pedidosComErro, 0); assert.equal(sem.geral.taxaPedidos, 0); assert.equal(sem.geral.semaforo, 'verde'); assert.equal(sem.geral.acuracia, 1);
  const um = painelSC9(items, [regErro(210001, 1)]);
  assert.equal(um.geral.pedidos, 40); assert.equal(um.geral.taxaPedidos, 1 / 40);
  assert.equal(um.geral.linhas, 40); assert.equal(um.geral.pecas, 400); assert.equal(um.geral.pecasDivergentes, 1); assert.equal(um.geral.pecasPorMil, 2.5);
});

test('erro sem SC9 (pedido fora da base, ainda sem conferência, bloqueado, linha não localizada) não entra na taxa e vira pendência de dado', () => {
  const items = [itSC9(220001, 'Ana Souza'), itSC9(220002, 'Ana Souza', '0', { confEnd: null }), itSC9(220003, 'Ana Souza')];
  const snap = { savedAt: '2026-12-02T12:00:00Z', items, bloqueioPorPedido: [['220003', { c: ['01'], e: [] }]] };
  const regs = [regErro(220001, 1), regErro(220002, 1), regErro(220003, 1), regErro(999991, 1)];
  const p = C.montarPainelConferidos({ registros: regs, cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, sc9: C.baseConferidos(snap), saidas: new Map() });
  assert.equal(p.geral.pedidos, 1, 'só o 220001 está conferido e sem bloqueio'); assert.equal(p.geral.pedidosComErro, 1);
  const q = p.geral.qualidadeDado;
  assert.equal(q.errosForaDoSC9, 3); assert.deepEqual(q.pendencias.map((x) => [x.pedido, x.motivo]).sort(), [['220002', 'aguardando'], ['220003', 'bloqueado'], ['999991', 'nao_na_base']]);
  assert.equal(q.bloqueadosFora, 1); assert.equal(q.alerta, true);
  // linha do erro que não existe no pedido do SC9
  const r = regErro(220001, 7, [ERRO('qtd_menos', 1)]); r.linhas[0].p = 'PX';
  const p2 = C.montarPainelConferidos({ registros: [r], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, sc9: C.baseConferidos({ savedAt: '2026-12-02T12:00:00Z', items: [itSC9(220001, 'Ana Souza')] }), saidas: new Map() });
  assert.equal(p2.geral.pedidosComErro, 0); assert.equal(p2.geral.qualidadeDado.pendencias[0].motivo, 'linha_nao_localizada');
  // sem base nenhuma: nada conferido, tudo é pendência
  const p3 = C.montarPainelConferidos({ registros: [regErro(220001, 1)], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, sc9: null, saidas: new Map() });
  assert.equal(p3.geral.pedidos, 0); assert.equal(p3.geral.qualidadeDado.semBase, true); assert.equal(p3.geral.qualidadeDado.errosForaDoSC9, 1);
});

test('a Saída p/ Expedição vale como prova de conferência quando o SC9 ainda não reflete; o dia é o da saída', () => {
  const items = [itSC9(230001, 'Ana Souza', '0', { confEnd: null }), itSC9(230002, 'Ana Souza', '0', { confEnd: null })];
  const base = C.baseConferidos({ savedAt: '2026-12-02T12:00:00Z', items });
  const sem = C.montarPainelConferidos({ registros: [], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-02' }, sc9: base, saidas: new Map() });
  assert.equal(sem.geral.pedidos, 0);
  const com = C.montarPainelConferidos({ registros: [regErro(230001, 1)], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-02' }, sc9: base, saidas: new Map([['230001', '2026-12-02T14:00:00Z']]) });
  assert.equal(com.geral.pedidos, 1); assert.equal(com.geral.pedidosComErro, 1); assert.equal(com.comparativo.dia[0].chave, '2026-12-01', 'o dia é o da SEPARAÇÃO (fim do pick), não o da saída'); assert.equal(com.geral.qualidadeDado.pedidosViaSaida, 1);
});

test('linhas e pedidos bloqueados por crédito/estoque ficam fora de toda conta; armazém filtra a conta inteira', () => {
  const items = [itSC9(240001, 'Ana Souza'), itSC9(240002, 'Ana Souza'), itSC9(240003, 'Ana Souza', 'carla.avelino', { armazem: 'Tambore' })];
  const snap = { savedAt: '2026-12-02T12:00:00Z', items, bloqueioPorPedido: [['240002', { c: [], e: ['02'] }]] };
  const todos = C.montarPainelConferidos({ registros: [], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01' }, sc9: C.baseConferidos(snap), saidas: new Map() });
  assert.equal(todos.geral.pedidos, 2); assert.equal(todos.geral.linhas, 2);
  const cambuci = C.montarPainelConferidos({ registros: [], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-01', armazem: 'Cambuci' }, sc9: C.baseConferidos(snap), saidas: new Map() });
  assert.equal(cambuci.geral.pedidos, 1);
});

test('o erro vai para o separador DA LINHA no SC9 (não para o texto do registro) e o numerador é sempre parte do denominador; por conferente e por dia', () => {
  const items = [itSC9(250001, 'Ana Souza', 'carla.avelino'), itSC9(250001, 'Bia Lima', 'carla.avelino', { produto: 'P2', lote: 'L2' }), itSC9(250002, 'Bia Lima', 'dina.souza', { confEnd: '2026-12-02T10:00:00Z' })];
  const r = regErro(250001, 2, [ERRO('lote_errado', 2)]); r.linhas[0].p = 'P2'; r.linhas[0].l = 'L2'; r.linhas[0].s = 'Fulano de Tal'; r.linhas[0].sk = 'fulano de tal';
  const p = C.montarPainelConferidos({ registros: [r], cfg: CFG, filtros: { de: '2026-12-01', ate: '2026-12-02' }, sc9: C.baseConferidos({ savedAt: '2026-12-03T12:00:00Z', items }), saidas: new Map() });
  const por = Object.fromEntries(p.comparativo.separadores.map((x) => [x.chave, x]));
  assert.equal(por['bia lima'].pedidosComErro, 1); assert.equal(por['bia lima'].pedidos, 2); assert.equal(por['ana souza'].pedidosComErro, 0); assert.equal(por['ana souza'].pedidos, 1); assert.ok(!por['fulano de tal']);
  for (const x of p.comparativo.separadores) assert.ok(x.pedidosComErro <= x.pedidos && x.linhasComErro <= x.linhas);
  const conf = Object.fromEntries(p.comparativo.conferentes.map((x) => [x.chave, x]));
  assert.equal(conf['carla avelino'].pedidos, 1); assert.equal(conf['carla avelino'].pedidosComErro, 1); assert.equal(conf['dina souza'].pedidos, 1);
  // o dia é o da SEPARAÇÃO (fim do pick, 01/12) mesmo que a conferência seja no dia seguinte (250002 conferido em 02/12)
  assert.deepEqual(p.comparativo.dia.map((x) => [x.chave, x.pedidos, x.pedidosComErro]), [['2026-12-01', 2, 1]]);
  assert.equal(p.geral.diasTrabalhados, 1); assert.equal(p.geral.mediaPedidosDia, 2); assert.equal(p.geral.mediaErrosDia, 1);
  assert.equal(por['bia lima'].diasTrabalhados, 1);
});

test('registros antigos "sem erros" são só informação: não entram em taxa nenhuma e não são reescritos', () => {
  const items = Array.from({ length: 3 }, (_, i) => itSC9(260001 + i, 'Ana Souza'));
  const antigo = { id: 'old', pedido: '260001', dia: '2026-12-01', em: '2026-12-01T17:00:00Z', conferente: { usuario: 'carla', nome: 'Carla' }, linhas: [{ n: 1, a: 'Cambuci', p: 'P1', q: 10, l: 'L1', s: '', sk: '', erros: [] }], resultado: 'sem_erros' };
  const copia = JSON.stringify(antigo);
  const p = painelSC9(items, [antigo]);
  assert.equal(p.geral.pedidos, 3); assert.equal(p.geral.pedidosComErro, 0); assert.equal(p.geral.qualidadeDado.registrosSemErroAntigos, 1); assert.equal(JSON.stringify(antigo), copia);
});

test('leitura em linguagem simples: conferente, período e semáforo', () => {
  const base = { pedidos: 100, pedidosComErro: 1, linhas: 900, linhasComErro: 2, pecas: 5400, pecasDivergentes: 7, ocorrencias: 3, taxaLinhas: 2 / 900, pecasPorMil: 1.3, taxaPedidos: 0.01, amostraPequena: false, amostraMinima: 30, semaforo: 'verde', semaforos: { pedidos: 'verde' }, metaPedidos: 3, conclusivo: false };
  assert.equal(C.leituraDe(base, 'conferente'), 'Conferiu 100 pedidos (900 linhas, 5.400 peças) e registrou erro em 1 pedido (2 linhas, 7 peças; 3 ocorrências): 1,0% dos pedidos, 0,2% das linhas, 1,3 por 1.000 peças — dentro da meta de pedidos (3,0%).');
  assert.equal(C.leituraDe(Object.assign({}, base, { pedidosComErro: 0, linhasComErro: 0, pecasDivergentes: 0, ocorrencias: 0, taxaPedidos: 0, taxaLinhas: 0, pecasPorMil: 0 }), 'periodo'), '100 pedidos conferidos (900 linhas, 5.400 peças), nenhum com erro: 0,0% dos pedidos, 0,0% das linhas, 0,0 por 1.000 peças — dentro da meta de pedidos (3,0%).');
  assert.equal(C.leituraDe({ pedidos: 0 }, 'separador'), 'Sem pedidos conferidos no período.');
});
