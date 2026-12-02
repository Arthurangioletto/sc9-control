const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const C = require('../consolidado.js');

const d = s => new Date(s + 'T00:00:00Z');
const item = (o) => ({ armazem: 'Cambuci', pedido: 'P1', produto: 'A', qt: 1, dt: d('2026-11-09'), nf: null, nome: 'Cliente', cliente: 'C1', separador: '', conferente: '', ...o });

test('semanas (segunda a domingo) e meses saem das linhas liberadas, a mais recente primeiro', () => {
  const p = C.periodos([item({ dt: d('2026-11-02') }), item({ dt: d('2026-11-06') }), item({ dt: d('2026-11-09') }), item({ dt: d('2026-11-13') }), item({ dt: d('2026-10-30') })]);
  assert.deepEqual(p.semanas.map(s => s.label), ['09/11 a 13/11/2026', '02/11 a 06/11/2026', '30/10 a 30/10/2026']);
  assert.deepEqual(p.meses.map(m => m.label), ['Novembro/2026 (parcial)', 'Outubro/2026']);
  assert.equal(p.ultimoDia, '2026-11-13');
});

test('semana que termina na sexta não é parcial; termina na quarta é', () => {
  assert.equal(C.periodos([item({ dt: d('2026-11-13') }), item({ dt: d('2026-11-09') })]).semanas[0].parcial, false);
  assert.equal(C.periodos([item({ dt: d('2026-11-11') }), item({ dt: d('2026-11-09') })]).semanas[0].parcial, true);
});

test('Cambuci, BH, CE, DF, RJ e Tamboré entram; só Implacil fica de fora', () => {
  const p = C.periodos([item({ armazem: 'Tambore', dt: d('2026-11-03') }), item({ nome: 'IMPLACIL OSSTEM', dt: d('2026-11-04') }), item({ dt: d('2026-11-09') })]);
  assert.equal(p.semanas.length, 2);
  assert.deepEqual(p.semanas.map(s => s.id), ['2026-11-09', '2026-11-02']);
  assert.equal(C.periodos([item({ armazem: 'T4', dt: d('2026-11-03') })]).semanas.length, 0, 'armazéns fora da lista (ex.: T4) continuam de fora');
});

test('Tamboré é o último armazém da lista, com nome acentuado nas telas e planilhas', () => {
  assert.deepEqual(C.ARMAZENS, ['Cambuci', 'BH', 'CE', 'DF', 'RJ', 'Tambore']);
  assert.equal(C.rotulo('Tambore'), 'Tamboré'); assert.equal(C.rotulo('BH'), 'BH');
  assert.equal(C.armazensTexto(), 'Cambuci, BH, CE, DF, RJ e Tamboré');
});

test('Tamboré usa a regra do Cambuci: Enviado = na Entrega; sem Entrega mas separado+conferido = Pendente; senão Atrasado (NF sozinha não basta)', () => {
  const sep = { pickEnd: d('2026-11-10'), confEnd: d('2026-11-10') };
  const t = (o) => item({ armazem: 'Tambore', dt: d('2026-11-09'), ...o });
  const itens = [t({ pedido: 'T1', separador: 'ANA', conferente: 'LUIZ', transportadora: '6' }), t({ pedido: 'T2', ...sep }), t({ pedido: 'T3' }), t({ pedido: 'T4', nf: '11' }), t({ pedido: 'T5', qt: 5, ...sep }), t({ pedido: 'T5', qt: 2, produto: 'B' }), t({ pedido: 'T6', dt: d('2026-11-13') })];
  const r = C.construir({ items: itens, entregaCounts: new Map([['T1', 1]]) }, '2026-11-09', '2026-11-13');
  const base = r.abas[1].linhas.slice(1), st = Object.fromEntries(base.map(l => [l[4], l[8]]));
  assert.deepEqual(st, { T1: 'Enviado', T2: 'Pendente', T3: 'Atrasado', T4: 'Atrasado', T5: 'Pendente', T6: 'Atrasado' }, 'T6: sem Entrega e sem separar, como o Cambuci (não vira Pendente pelo corte)');
  assert.ok(base.every(l => l[0] === 'Tamboré'));
  const t1 = base.find(l => l[4] === 'T1');
  assert.deepEqual([t1[10], t1[11], t1[12]], ['ANA', 'LUIZ', 'Retira 03']);
  const t5 = base.find(l => l[4] === 'T5'); assert.deepEqual([t5[5], t5[9]], [2, 7], 'pedido em duas linhas: 2 itens, 7 peças');
  assert.deepEqual(r.resumo, { pedidos: 6, pecas: 12, enviados: 1, atrasados: 3, pendentes: 2 });
  assert.deepEqual(r.tambore, { pedidos: 6, entregaCarregada: true, naEntrega: 1, semEntrega: 5, semEntregaPendentes: 2, semEntregaAtrasados: 3, semEntregaEnviados: 0 });
  assert.match(r.dados.notaTambore, /6 pedidos, 1 na Entrega e 5 sem Entrega \(2 separados e conferidos = Pendente; 3 sem separar\/conferir = Atrasado\)/);
  // exatamente a mesma conta do Cambuci com os mesmos dados
  const igual = C.construir({ items: itens.map(x => ({ ...x, armazem: 'Cambuci' })), entregaCounts: new Map([['T1', 1]]) }, '2026-11-09', '2026-11-13');
  assert.deepEqual(igual.abas[1].linhas.slice(1).map(l => l[8]), base.map(l => l[8]));
});

test('Tamboré sem a aba Entrega carregada: contingência igual à do Cambuci (NF = Enviado; sem NF antes do corte = Atrasado)', () => {
  const t = (o) => item({ armazem: 'Tambore', ...o });
  const r = C.construir({ items: [t({ pedido: 'T1', nf: '1' }), t({ pedido: 'T2', dt: d('2026-11-10') }), t({ pedido: 'T3', dt: d('2026-11-13') })] }, '2026-11-09', '2026-11-13');
  assert.deepEqual(r.abas[1].linhas.slice(1).map(l => l[8]), ['Enviado', 'Atrasado', 'Pendente']);
  assert.equal(r.tambore.entregaCarregada, false);
});

test('Implacil e bloqueio (linha fora do parser) ficam fora também para Tamboré', () => {
  const itens = [item({ armazem: 'Tambore', pedido: 'T1', nf: '1' }), item({ armazem: 'Tambore', pedido: 'T2', nome: 'IMPLACIL OSSTEM', nf: '2' }), item({ armazem: 'Tambore', pedido: 'T3', dt: null }), item({ armazem: 'T4', pedido: 'T5', nf: '3' })];
  const r = C.construir({ items: itens, entregaCounts: new Map() }, '2026-11-09', '2026-11-13');
  assert.deepEqual(r.abas[1].linhas.slice(1).map(l => l[4]), ['T1']);
});

test('total geral soma os seis armazéns e a ordem é a da lista; os demais armazéns não mudam com Tamboré na base', () => {
  const sem = [item({ pedido: 'C1' }), item({ pedido: 'B1', armazem: 'BH', nf: '1', qt: 3 }), item({ pedido: 'R1', armazem: 'RJ', qt: 2 })];
  const tb = [item({ pedido: 'T1', armazem: 'Tambore', nf: '9', qt: 5 }), item({ pedido: 'T2', armazem: 'Tambore', qt: 4 })];
  const entrega = new Map([['T1', 1]]);
  const a = C.construir({ items: sem, entregaCounts: entrega }, '2026-11-09', '2026-11-13');
  const b = C.construir({ items: sem.concat(tb), entregaCounts: entrega }, '2026-11-09', '2026-11-13');
  const porNome = (r) => Object.fromEntries(r.dados.armazens.map(x => [x.nome, x]));
  for (const n of ['Cambuci', 'BH', 'CE', 'DF', 'RJ']) assert.deepEqual(porNome(b)[n], porNome(a)[n], n + ' não muda');
  assert.deepEqual(r2(b), ['Cambuci', 'BH', 'CE', 'DF', 'RJ', 'Tamboré']);
  assert.equal(porNome(a)['Tamboré'].total, 0);
  assert.deepEqual([porNome(b)['Tamboré'].total, porNome(b)['Tamboré'].enviados, porNome(b)['Tamboré'].pecas], [2, 1, 9]);
  assert.equal(b.dados.totalGeral.total, a.dados.totalGeral.total + 2);
  assert.equal(b.dados.totalGeral.pecas, a.dados.totalGeral.pecas + 9);
  assert.equal(b.dados.armazens.reduce((s, x) => s + x.total, 0), b.pedidos);
  assert.deepEqual(b.abas[1].linhas.slice(1).map(l => l[0]), ['Cambuci', 'BH', 'RJ', 'Tamboré', 'Tamboré']);
  const dash = b.abas[0].linhas;
  assert.ok(dash.some(l => l[0] === 'Tamboré' && l[1] === 2), 'Dashboard simples traz a linha de Tamboré');
  assert.match(dash[1][0], /Armazéns: Cambuci, BH, CE, DF, RJ e Tamboré/);
  assert.match(dash[0][0], /CAMBUCI \+ FILIAIS \+ TAMBORÉ/);
  assert.doesNotMatch(b.dados.baseFonte, /Tamboré fora/); assert.match(b.dados.baseFonte, /Tamboré incluído/);
  const rk = b.abas[2].linhas; assert.ok(rk.some(l => l[0] === 'Tamboré' && l[1] === 1));
});
const r2 = r => r.dados.armazens.map(x => x.nome);

test('aviso de Tamboré: sem base, base de outro mês, base defasada e sem aviso quando está em dia', () => {
  const t = (dia, o) => item({ armazem: 'Tambore', dt: d(dia), nf: '1', ...o });
  const dez = item({ dt: d('2026-12-02') });
  assert.equal(C.avisoTambore([dez], '2026-12-01', '2026-12-04').nivel, 'sem-base');
  const fora = C.avisoTambore([t('2026-11-03'), t('2026-11-27'), dez], '2026-12-01', '2026-12-04', '2026-12-02T15:00:00Z');
  assert.equal(fora.nivel, 'fora-do-periodo');
  assert.match(fora.texto, /carga de 02\/12: base com liberações de 03\/11 a 27\/11\/2026 \(novembro\/2026\), nenhuma em 01\/12 a 04\/12\/2026 \(dezembro\/2026\)\. Carregue o SC9 de Tamboré de dezembro\./);
  assert.equal(C.avisoTambore([t('2026-12-01'), item({ dt: d('2026-12-14') }), dez], '2026-12-01', '2026-12-18').nivel, 'defasada');
  assert.equal(C.avisoTambore([t('2026-12-02'), dez], '2026-12-01', '2026-12-04'), null);
  const r = C.construir({ items: [t('2026-11-03'), dez] }, '2026-12-01', '2026-12-04');
  assert.equal(r.avisoTambore.nivel, 'fora-do-periodo'); assert.equal(r.avisos.length, 1, 'avisos antigos (Entrega) seguem separados');
});
test('status: Cambuci pela Entrega e por separado+conferido; filiais pela NF e pelo corte', () => {
  const sep = { pickEnd: d('2026-11-10'), confEnd: d('2026-11-10') };
  const itens = [
    item({ pedido: 'E', nf: '1' }),                                   // na Entrega
    item({ pedido: 'F', ...sep }),                                     // sem Entrega, separado+conferido
    item({ pedido: 'G' }),                                             // sem Entrega, nada feito
    item({ pedido: 'H', nf: '2' }),                                    // com NF mas fora da Entrega e sem separar: Atrasado
    item({ pedido: 'B1', armazem: 'BH', nf: '3' }),
    item({ pedido: 'B2', armazem: 'BH', dt: d('2026-11-12') }),        // sem NF antes do corte
    item({ pedido: 'B3', armazem: 'BH', dt: d('2026-11-13') })         // sem NF no dia do corte
  ];
  const r = C.construir({ items: itens, entregaCounts: new Map([['E', 1]]) }, '2026-11-09', '2026-11-13');
  const st = Object.fromEntries(r.abas[1].linhas.slice(1).map(l => [l[4], l[8]]));
  assert.deepEqual(st, { E: 'Enviado', F: 'Pendente', G: 'Atrasado', H: 'Atrasado', B1: 'Enviado', B2: 'Atrasado', B3: 'Pendente' });
  assert.deepEqual(r.resumo, { pedidos: 7, pecas: 7, enviados: 2, atrasados: 3, pendentes: 2 });
});

test('pedido liberado em partes conta em cada período só com as linhas daquele período', () => {
  const itens = [item({ qt: 3, dt: d('2026-11-06'), nf: '9' }), item({ qt: 5, dt: d('2026-11-09'), nf: '9' }), item({ pedido: 'P2', qt: 1, dt: d('2026-11-10') })];
  const e = new Map([['P1', 1], ['P2', 1]]);
  const a = C.construir({ items: itens, entregaCounts: e }, '2026-11-02', '2026-11-06');
  const b = C.construir({ items: itens, entregaCounts: e }, '2026-11-09', '2026-11-13');
  assert.deepEqual([a.resumo.pedidos, a.resumo.pecas], [1, 3]);
  assert.deepEqual([b.resumo.pedidos, b.resumo.pecas], [2, 6]);
});

test('transportadora vem do SC5 sem zeros à esquerda; código sem nome aparece como Código N; sem informação, não definida', () => {
  assert.equal(C.nomeTransportadora('000006'), 'Retira 03');
  assert.equal(C.nomeTransportadora('010023'), 'São Paulo');
  assert.equal(C.nomeTransportadora('10099'), 'Código 10099');
  const r = C.construir({
    items: [item({ pedido: 'A' }), item({ pedido: 'B' }), item({ pedido: 'C', transportadora: '4' })],
    sc5PorPedido: new Map([['A', '000002']])
  }, '2026-11-09', '2026-11-09');
  const nomes = r.abas[1].linhas.slice(1).map(l => l[12]);
  assert.deepEqual(nomes, ['Brasil', '(não definida)', 'Retira 01']);
});

test('ranking traz os 10 itens com mais peças por armazém, com o nome da planilha de descrição', () => {
  const itens = [];
  for (let i = 0; i < 12; i++) itens.push(item({ pedido: 'P' + i, produto: 'X' + i, qt: i + 1 }));
  const r = C.construir({ items: itens, itemNames: new Map([['X11', 'Item onze']]) }, '2026-11-09', '2026-11-09');
  const rk = r.abas[2].linhas;
  assert.equal(rk.length, 11);
  assert.deepEqual(rk[1], ['Cambuci', 1, 'X11', 'Item onze', 12]);
  assert.equal(rk[2][3], '(sem descrição)');
});

test('as quatro abas, tendência diária, semanas dentro do mês e nome do arquivo', () => {
  const itens = [3, 4, 5, 6, 9, 10, 11, 12, 17].map(n => item({ pedido: 'P' + n, dt: d('2026-11-' + String(n).padStart(2, '0')) }));
  const r = C.construir({ items: itens, entregaCounts: new Map() }, '2026-11-01', '2026-11-30');
  assert.deepEqual(r.abas.map(a => a.nome), ['Dashboard', 'Base de Dados', 'Ranking Itens por Armazém', 'Por Transportadora']);
  assert.ok(r.abas[0].linhas.some(l => l[0] === 'POR SEMANA'));
  assert.equal(C.nomeArquivo('2026-11-09', '2026-11-13', 'semana'), 'Consolidado_Cambuci_09a13Nov2026.xlsx');
  assert.equal(C.nomeArquivo('2026-11-03', '2026-11-17', 'mes'), 'Consolidado_Cambuci_Novembro2026.xlsx');
  assert.throws(() => C.construir({ items: itens }, '2026-12-01', '2026-12-31'), /Não há pedidos/);
  assert.throws(() => C.construir({}, '2026-11-01', '2026-11-30'), /Carregue a base SC9/);
});

test('sem a aba Entrega o Cambuci é classificado só pela nota e o aviso aparece', () => {
  const r = C.construir({ items: [item({ nf: '5' }), item({ pedido: 'P2' })] }, '2026-11-09', '2026-11-13');
  assert.equal(r.resumo.enviados, 1);
  assert.equal(r.avisos.length, 1);
});

test('monta o livro com as quatro abas, larguras e filtro na Base de Dados', () => {
  const abas = [];
  const X = { utils: { book_new: () => ({ abas }), aoa_to_sheet: linhas => ({ linhas, '!ref': 'A1:M2' }), book_append_sheet: (livro, ws, nome) => abas.push({ nome, ws }) } };
  const r = C.construir({ items: [item({ nf: '5' })], entregaCounts: new Map([['P1', 1]]) }, '2026-11-09', '2026-11-09');
  C.paraPlanilha(r, X);
  assert.deepEqual(abas.map(a => a.nome), ['Dashboard', 'Base de Dados', 'Ranking Itens por Armazém', 'Por Transportadora']);
  assert.ok(abas[1].ws['!autofilter'] && abas[1].ws['!cols'].length === 13);
  assert.equal(abas[1].ws.linhas[1][1].z, 'dd/mm/yyyy');
});

test('o painel mostra o botão Consolidado antes do Relatório Geral e as datas numéricas do Protheus são lidas', () => {
  const bundle = fs.readFileSync(path.join(__dirname, '..', 'bundle.js'), 'utf8');
  assert.ok(bundle.includes('window.SC9Consolidado.button({data:p}),React.createElement("button",{onClick:()=>Mc({scopeLabel:ye,'));
  assert.ok(bundle.includes('function Co(t,a){typeof t=="number"&&t>2e4&&t<8e4&&(t=new Date(Math.round((t-25569)*864e5))),t instanceof Date&&(t=no(t))'));
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.indexOf('/consolidado.js') > 0 && html.indexOf('/consolidado-ui.js') > html.indexOf('/consolidado.js') && html.indexOf('/consolidado-ui.js') < html.indexOf('/bundle.js'));
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8'), /SERVABLE\.add\("consolidado\.js"\);\r?\nSERVABLE\.add\("consolidado-ui\.js"\);/);
});
