const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../erros-core.js');
const P = require('../desempenho-core.js');

// Números absolutos: a leitura traz a produção (pedidos, linhas, peças) e os erros (pedidos, linhas, peças, ocorrências); tabelas e CSV com colunas absolutas lado a lado;
// o aviso de linhas sem separador traz a contagem e mora em "Qualidade do dado".
const CFG = { metaPedidos: 3, metaLinhas: 0.5, metaPecasPorMil: 1, faixaAmarela: 2, pesos: { pedidos: 40, linhas: 40, pecas: 20 }, amostraMinima: 30 };
const ler = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const item = (ped, n, sep, qt, dia) => ({ armazem: 'Cambuci', pedido: String(ped), produto: 'P' + n, qt, lote: 'L1', separador: sep, conferente: 'carla.avelino', pickEnd: (dia || '2026-12-01') + 'T15:00:00Z', confEnd: (dia || '2026-12-01') + 'T17:00:00Z' });
const painel = (items, regs, f) => C.montarPainelConferidos({ registros: regs, cfg: CFG, filtros: Object.assign({ de: '2026-12-01', ate: '2026-12-03' }, f || {}), sc9: C.baseConferidos({ savedAt: '2026-12-04T12:00:00Z', items }), saidas: new Map() });

// Ana separa 30 pedidos em um dia: 412 linhas e 2.318 peças. Erro em 1 pedido: 2 linhas, 5 peças, 2 ocorrências.
function cenarioAna() {
  const items = []; let pecas = 0;
  for (let p = 0; p < 30; p++) {
    const linhas = p === 0 ? 6 : 14; // 6 + 29 × 14 = 412
    for (let n = 1; n <= linhas; n++) { const qt = p === 29 && n === linhas ? 263 : 5; pecas += qt; items.push(item(900000 + p, n, 'Ana Souza', qt)); }
  }
  assert.equal(items.length, 412); assert.equal(pecas, 2318);
  const reg = { id: 'r900000', pedido: '900000', dia: '2026-12-01', em: '2026-12-01T18:00:00Z', conferente: { usuario: 'carla', nome: 'Carla' }, linhas: [
    { n: 1, a: 'Cambuci', p: 'P1', q: 5, l: 'L1', s: 'Ana Souza', sk: 'ana souza', erros: [{ tipo: 'qtd_menos', qt: 3, obs: '' }] },
    { n: 2, a: 'Cambuci', p: 'P2', q: 5, l: 'L1', s: 'Ana Souza', sk: 'ana souza', erros: [{ tipo: 'lote_errado', qt: 2, obs: '' }] }] };
  return { items, regs: [reg] };
}

test('leitura do separador: 30 pedidos (412 linhas, 2.318 peças) e erro em 1 pedido (2 linhas, 5 peças; 2 ocorrências)', () => {
  const { items, regs } = cenarioAna(), p = painel(items, regs), ana = p.comparativo.separadores.find((x) => x.nome === 'Ana Souza');
  assert.deepEqual([ana.pedidos, ana.linhas, ana.pecas, ana.pedidosComErro, ana.linhasComErro, ana.pecasDivergentes, ana.ocorrencias], [30, 412, 2318, 1, 2, 5, 2]);
  assert.equal(ana.leitura, 'Separou 30 pedidos (412 linhas, 2.318 peças) e errou em 1 pedido (2 linhas, 5 peças; 2 ocorrências): 3,3% dos pedidos, 0,5% das linhas, 2,2 por 1.000 peças — acima da meta de pedidos (3,0%), mas a margem de erro ainda inclui a meta.');
  // o mesmo número no resumo geral (período) e no comparativo por dia
  assert.equal(p.geral.leitura, '30 pedidos conferidos (412 linhas, 2.318 peças), com erro em 1 pedido (2 linhas, 5 peças; 2 ocorrências): 3,3% dos pedidos, 0,5% das linhas, 2,2 por 1.000 peças — acima da meta de pedidos (3,0%), mas a margem de erro ainda inclui a meta.');
  assert.match(p.comparativo.dia[0].leitura, /^30 pedidos conferidos \(412 linhas, 2\.318 peças\), com erro em 1 pedido/);
  const conf = p.comparativo.conferentes[0]; assert.match(conf.leitura, /^Conferiu 30 pedidos \(412 linhas, 2\.318 peças\) e registrou erro em 1 pedido \(2 linhas, 5 peças; 2 ocorrências\)/);
});

test('leitura de período: dias, produção e erros absolutos, média diária e total do período', () => {
  const items = [], regs = [];
  for (let i = 0; i < 50; i++) items.push(item(800000 + i, 1, 'Ana Souza', 10));
  for (let i = 0; i < 10; i++) items.push(item(810000 + i, 1, 'Ana Souza', 10, '2026-12-02'));
  regs.push({ id: 'r1', pedido: '800000', dia: '2026-12-01', em: '2026-12-01T18:00:00Z', conferente: { usuario: 'c', nome: 'C' }, linhas: [{ n: 1, a: 'Cambuci', p: 'P1', q: 10, l: 'L1', s: 'Ana Souza', sk: 'ana souza', erros: [{ tipo: 'qtd_menos', qt: 1, obs: '' }] }] });
  const ana = painel(items, regs).comparativo.separadores[0];
  assert.equal(ana.leitura, 'Em 2 dias separou 60 pedidos (60 linhas, 600 peças); errou em 1 pedido (1 linha, 1 peça; 1 ocorrência). Média diária: 1,0% de pedidos com erro (total do período: 1 de 60, 1,7%) — dentro da meta de pedidos (3,0%).');
});

test('singular e plural, zero erros, taxa minúscula e amostra pequena', () => {
  const b = { pedidos: 1, pedidosComErro: 0, linhas: 1, linhasComErro: 0, pecas: 1, pecasDivergentes: 0, ocorrencias: 0, taxaPedidos: 0, taxaLinhas: 0, pecasPorMil: 0, amostraPequena: true, amostraMinima: 30, semaforo: 'insuficiente', metaPedidos: 3 };
  assert.equal(C.leituraDe(b, 'separador'), 'Separou 1 pedido (1 linha, 1 peça) e não errou em nenhum pedido: 0,0% dos pedidos, 0,0% das linhas, 0,0 por 1.000 peças. Amostra pequena (menos de 30 pedidos): não concluir.');
  const um = Object.assign({}, b, { pedidos: 2, pedidosComErro: 1, linhas: 3, linhasComErro: 1, pecas: 4, pecasDivergentes: 1, ocorrencias: 1, taxaPedidos: 0.5, taxaLinhas: 1 / 3, pecasPorMil: 250 });
  assert.match(C.leituraDe(um, 'separador'), /^Separou 2 pedidos \(3 linhas, 4 peças\) e errou em 1 pedido \(1 linha, 1 peça; 1 ocorrência\): 50,0% dos pedidos, 33,3% das linhas, 250,0 por 1\.000 peças\./);
  const varios = Object.assign({}, um, { pedidosComErro: 2, linhasComErro: 2, pecasDivergentes: 3, ocorrencias: 4 });
  assert.match(C.leituraDe(varios, 'separador'), /errou em 2 pedidos \(2 linhas, 3 peças; 4 ocorrências\)/);
  assert.match(C.leituraDe(Object.assign({}, b, { pedidos: 5000, pedidosComErro: 1, linhas: 40000, linhasComErro: 1, pecas: 1234567, pecasDivergentes: 1, ocorrencias: 1, taxaPedidos: 0.0002, taxaLinhas: 0.000025, pecasPorMil: 0.0008, amostraPequena: false, semaforo: 'verde', semaforos: { pedidos: 'verde' } }), 'separador'), /^Separou 5\.000 pedidos \(40\.000 linhas, 1\.234\.567 peças\) e errou em 1 pedido \(1 linha, 1 peça; 1 ocorrência\): 0,02% dos pedidos, 0,00% das linhas/);
  assert.equal(C.leituraDe({ pedidos: 0 }, 'separador'), 'Sem pedidos conferidos no período.');
});

test('formatação pt-BR: milhar com ponto, vírgula decimal, sem depender do ICU', () => {
  assert.equal(C.numeroBr(2318), '2.318'); assert.equal(C.numeroBr(1234567.5, 2), '1.234.567,5'); assert.equal(C.numeroBr(12.345, 2), '12,35'); assert.equal(C.numeroBr(0), '0');
  assert.equal(C.numeroBr(2.16, 1, true), '2,2'); assert.equal(C.numeroBr(0, 1, true), '0,0'); assert.equal(C.numeroBr(null), '—');
});

test('tabela e CSV: colunas absolutas lado a lado (pedidos, linhas, peças, pedidos com erro, linhas com erro, peças divergentes, ocorrências) antes das taxas', () => {
  assert.deepEqual(C.COLUNAS_ABS.map((c) => c[1]), ['Pedidos separados', 'Linhas', 'Peças', 'Pedidos com erro', 'Linhas com erro', 'Peças divergentes', 'Ocorrências de erro']);
  const cab = C.cabecalhoCsvComparativo('Separador');
  assert.deepEqual(cab.slice(0, 8), ['Separador', 'Pedidos separados', 'Linhas', 'Peças', 'Pedidos com erro', 'Linhas com erro', 'Peças divergentes', 'Ocorrências de erro']);
  assert.match(cab[8], /^Taxa de pedidos com erro/);
  const { items, regs } = cenarioAna(), ana = painel(items, regs).comparativo.separadores[0];
  const lin = C.linhaCsvComparativo(ana, 'Ana Souza');
  assert.equal(lin.length, cab.length, 'cada linha tem uma célula por coluna');
  assert.deepEqual(lin.slice(0, 8), ['Ana Souza', '30', '412', '2318', '1', '2', '5', '2']);
  assert.equal(lin[8], '3,33'); assert.equal(lin[cab.indexOf('Leitura')], ana.leitura);
  // dia a dia
  const dd = C.cabecalhoCsvDiaADia(); assert.deepEqual(dd.slice(0, 9), ['Separador', 'Dia da separação', 'Separou (pedidos)', 'Linhas', 'Peças', 'Pedidos com erro', 'Linhas com erro', 'Peças divergentes', 'Ocorrências de erro']);
  const r = C.linhasCsvDiaADia([{ nome: 'Ana Souza', x: Object.assign({}, ana) }]);
  assert.deepEqual(r.linhas[0].slice(0, 9), ['Ana Souza', '01/12/2026', '30', '412', '2318', '1', '2', '5', '2']); assert.equal(r.linhas[0].length, dd.length);
  assert.deepEqual(r.resumo[0].slice(0, 9), ['Ana Souza', 'RESUMO', '30', '412', '2318', '1', '2', '5', '2']); assert.equal(r.resumo[0].length, dd.length);
  // a tela usa as mesmas colunas
  const ui = ler('erros-ui.js'); assert.ok(ui.includes('K.COLUNAS_ABS') && ui.includes('K.linhaCsvComparativo') && ui.includes('K.linhasCsvDiaADia') && ui.includes('Produção (números absolutos)') && ui.includes('Erros (números absolutos)'));
  for (const rot of ['Pedidos conferidos', 'Linhas conferidas', 'Peças conferidas', 'Pedidos com erro', 'Linhas com erro', 'Peças divergentes', 'Ocorrências de erro']) assert.ok(ui.includes("kpi('" + rot + "'"), 'cartão do topo: ' + rot);
});

test('aviso de linhas sem separador: diz quantos pedidos, linhas e peças e fica em Qualidade do dado', () => {
  const items = [];
  for (let i = 0; i < 40; i++) items.push(item(500000 + i, 1, 'Ana Souza', 10));
  for (let i = 0; i < 3; i++) for (let n = 1; n <= 4; n++) items.push(item(600000 + i, n, i === 0 && n === 1 ? '0' : '', 25)); // 3 pedidos × 4 linhas, 25 peças cada, sem separador ("0" ou vazio)
  const reg = { id: 'r600000', pedido: '600000', dia: '2026-12-01', em: '2026-12-01T18:00:00Z', conferente: { usuario: 'c', nome: 'C' }, linhas: [{ n: 2, a: 'Cambuci', p: 'P2', q: 25, l: 'L1', s: '', sk: '', erros: [{ tipo: 'qtd_menos', qt: 4, obs: '' }] }] };
  const p = painel(items, [reg]), q = p.geral.qualidadeDado;
  assert.deepEqual(q.semSeparador, { pedidos: 3, linhas: 12, pecas: 300, pedidosComErro: 1, linhasComErro: 1, pecasDivergentes: 4, ocorrencias: 1 });
  assert.equal(q.avisoSemSeparador, '3 pedidos conferidos têm linhas sem separador identificado no SC9: 12 linhas e 300 peças. Elas ficam em "Sem separador" e não entram no ranking. Delas, 1 pedido tem erro lançado (1 linha, 1 ocorrência).');
  const sem = p.comparativo.separadores.find((x) => x.chave === ''); assert.equal(sem.posicao, null);
  assert.equal(sem.motivoSemRank, 'Linhas sem separador identificado no SC9 (3 pedidos, 12 linhas, 300 peças): não entram no ranking.');
  assert.match(sem.leitura, /^Sem separador identificado no SC9: 3 pedidos \(12 linhas, 300 peças\), com erro em 1 pedido \(1 linha, 4 peças; 1 ocorrência\)/);
  assert.equal(C.avisoSemSeparador({ linhas: 0 }), '', 'sem linhas sem separador não há aviso');
  assert.equal(C.avisoSemSeparador({ pedidos: 1, linhas: 1, pecas: 1, pedidosComErro: 0, linhasComErro: 0, ocorrencias: 0 }), '1 pedido conferido tem linhas sem separador identificado no SC9: 1 linha e 1 peça. Elas ficam em "Sem separador" e não entram no ranking.');
  const ui = ler('erros-ui.js'); assert.ok(ui.includes('q.avisoSemSeparador') && ui.includes("data-aviso': 'sem-separador'"));
  assert.ok(!/Linhas sem separador identificado no SC9: não entram no ranking\./.test(ui + ler('erros-core.js')), 'a frase solta sem contagem não existe mais');
});

test('desempenho por separador: produção e erros absolutos chegam à tela e ao CSV', () => {
  const snap = { orders: [], items: [], savedAt: '2026-12-02T14:00:00Z', bloqueioPorPedido: [] };
  for (const d of ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']) for (let p = 0; p < 4; p++) for (let l = 0; l < 3; l++) snap.items.push({ pedido: String(700000 + p), produto: 'P' + l, qt: 10, armazem: 'Cambuci', separador: 'Ana Souza', pickStart: d + 'T13:00:00Z', pickEnd: d + 'T14:00:00Z', dt: d + 'T12:00:00Z', dtLiberacaoHora: d + 'T12:00:00Z' });
  const leitura = 'Separou 120 pedidos (360 linhas, 3.600 peças) e errou em 2 pedidos (2 linhas, 7 peças; 3 ocorrências): 1,7% dos pedidos.';
  const q = { amostraMinima: 30, separadores: [{ nome: 'Ana Souza', pedidos: 120, pedidosComErro: 2, linhas: 360, linhasComErro: 2, pecas: 3600, pecasDivergentes: 7, ocorrencias: 3, leitura, taxaPedidos: 0.017, indiceQualidade: 99, semaforo: 'verde', porDia: [{ dia: '2026-11-23', pedidos: 24, pedidosComErro: 1, linhas: 72, linhasComErro: 1, pecas: 720, pecasDivergentes: 4, erros: 2, taxaPedidos: 0.04 }] }] };
  const ana = P.calcular(snap, { agora: new Date('2026-12-02T12:00:00-03:00'), qualidade: q }).pessoas.find((x) => x.nome === 'Ana Souza');
  assert.deepEqual([ana.qualidade.linhasConferidas, ana.qualidade.linhasComErro, ana.qualidade.pecasConferidas, ana.qualidade.pecasDivergentes, ana.qualidade.ocorrencias], [360, 2, 3600, 7, 3]);
  assert.equal(ana.qualidade.leitura, leitura); assert.equal(ana.qualidade.porDia[0].pecasDivergentes, 4);
  const ui = ler('desempenho-ui.js'); for (const t of ["'Linhas conferidas (erros)'", "'Peças conferidas (erros)'", "'Linhas com erro'", "'Peças divergentes'", "'Ocorrências de erro'", 'p.qualidade.leitura']) assert.ok(ui.includes(t), t);
  const srv = ler('erros-servidor.js'); assert.ok(srv.includes("leitura: C.leituraDe(s, 'separador')") && srv.includes('pecasDivergentes: s.pecasDivergentes') && srv.includes('linhasComErro: x.linhasComErro'));
});
