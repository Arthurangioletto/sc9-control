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
  assert.match(C.validarMarcacoes(linhas, [{ linha: 1, erros: Array.from({ length: 6 }, () => ({ tipo: 'avaria', qt: 1 })) }]).erro, /No máximo/);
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
