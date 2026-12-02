const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../distribuicao-core.js');
const S = require('../distribuicao-store.js');

const AGORA = new Date('2026-12-02T09:00:00-03:00'); // quarta-feira
const nomeTransp = (c) => ({ 2: 'Brasil', 5: 'Retira 02', 6: 'Retira 03', 7: 'Retira 04', 10023: 'São Paulo', 4: 'Retira 01' }[Number(c)] || 'Código ' + c);
const GR = [['7', 'retira04'], ['5', 'retira02'], ['6', 'retira03'], ['2', 'brasil'], ['10023', 'sao_paulo']];
function ordem(pedido, extra) { return Object.assign({ pedido, armazem: 'Cambuci', nome: 'CLIENTE ' + pedido, qt: 10, itens: 3, status: 'Liberado', dtLiberacaoHora: '2026-12-02T10:00:00.000Z', dt: '2026-12-02T10:00:00.000Z' }, extra); }
function base(orders, extra) { return Object.assign({ orders, items: [], savedAt: '2026-12-02T11:00:00.000Z', sc5PorPedido: [], bloqueioPorPedido: [] }, extra); }
const cfg = C.normalizarConfig({});
const sepsDe = (nomes, cap) => nomes.map((n) => ({ id: C.idDoSeparador(n), nome: n, capacidade: C.capacidadeValida(cap || { pecas: 800, linhasMeta: 350, linhasTeto: 400 }), carga: { pecas: 0, linhas: 0, pedidos: 0, porGrupo: {} }, ritmo: null }));
function gerar(n, semente) { // pedidos sintéticos determinísticos
  let s = semente || 7; const r = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  return Array.from({ length: n }, (_, i) => ({ pedido: String(500000 + i), pecas: 1 + Math.floor(r() * 60), linhas: 1 + Math.floor(r() * 12), grupo: C.GRUPO_IDS[Math.floor(r() * 5)], cliente: 'C' + i, ordem: i }));
}

test('normaliza o pedido como o rastreio e aceita colar vários, ignorando repetidos e lixo', () => {
  assert.equal(C.normalizarPedido('0000345058'), '345058');
  assert.equal(C.normalizarPedido(' 345058.0 '), '345058');
  assert.equal(C.normalizarPedido('12'), '');
  const r = C.extrairPedidos('0345058\n345058;  345059, abc  00345060\r\n');
  assert.deepEqual(r.pedidos, ['345058', '345059', '345060']);
  assert.deepEqual(r.repetidos, ['345058']); assert.deepEqual(r.invalidos, ['abc']);
  assert.equal(C.extrairPedidos('1234567 '.repeat(1), 5).pedidos.length, 1);
  assert.equal(C.extrairPedidos(Array.from({ length: 900 }, (_, i) => 100000 + i).join(' ')).pedidos.length, C.MAX_BIPADOS);
});

test('grupos de prioridade pelo nome da transportadora', () => {
  assert.equal(C.grupoDe('Retira 04'), 'retira04'); assert.equal(C.grupoDe('RETIRA 2'), 'retira02'); assert.equal(C.grupoDe('Retira 03'), 'retira03');
  assert.equal(C.grupoDe('Brasil'), 'brasil'); assert.equal(C.grupoDe('São Paulo'), 'sao_paulo'); assert.equal(C.grupoDe('Sao Paulo'), 'sao_paulo');
  assert.equal(C.grupoDe('Retira 01'), 'outros'); assert.equal(C.grupoDe('TCS'), 'outros'); assert.equal(C.grupoDe(''), 'outros');
});

test('valida o pedido contra o SC9: não encontrado, bloqueado, já separado, despachado, outro armazém e já vinculado', () => {
  const snap = base([
    ordem('100001', { qt: 30, itens: 4 }), ordem('100002', { pickStart: '2026-12-02T11:00:00Z', pickEnd: '2026-12-02T12:00:00Z', separador: 'Ana' }), ordem('100003', { status: 'Enviado', pickEnd: '2026-12-02T12:00:00Z' }),
    ordem('100004', { armazem: 'RJ' }), ordem('100005', { pickStart: '2026-12-02T11:00:00Z', separador: 'Bia' }), ordem('100006'), ordem('100006', { armazem: 'BH', qt: 99 })
  ], { bloqueioPorPedido: [['100007', { c: ['01'], e: [], n: 2 }], ['100001', { c: [], e: ['03'], n: 1 }]], sc5PorPedido: [['100001', '7']] });
  const idx = C.indexar(snap), ctx = { nomeTransportadora: nomeTransp };
  const av = (p, v, m) => C.avaliar(C.descrever(idx, p, ctx), v, m);
  assert.equal(av('999999').status, 'nao_encontrado'); assert.equal(av('999999').distribuivel, false);
  assert.equal(av('100007').status, 'bloqueado'); assert.match(av('100007').avisos[0].texto, /crédito/);
  const bloqParcial = av('100001'); assert.equal(bloqParcial.status, 'bloqueado'); assert.equal(bloqParcial.distribuivel, false, 'bloqueado nunca distribui, nem com a marca de incluir'); assert.equal(av('100001', null, { forcar: true }).distribuivel, false);
  assert.equal(av('100002').status, 'ja_separado'); assert.equal(av('100002').distribuivel, false); assert.equal(av('100002', null, { forcar: true }).distribuivel, true);
  assert.equal(av('100003').status, 'despachado'); assert.equal(av('100003', null, { forcar: true }).distribuivel, true);
  assert.equal(av('100004').status, 'outro_armazem'); assert.equal(av('100004', null, { forcar: true }).distribuivel, false);
  const iniciado = av('100005'); assert.equal(iniciado.status, 'ok'); assert.ok(iniciado.avisos.some((a) => /iniciada/.test(a.texto) && /Bia/.test(a.texto)));
  const d6 = C.descrever(idx, '100006', ctx); assert.equal(d6.pecas, 10, 'só as peças de Cambuci entram na conta'); assert.equal(d6.soCambuci, false);
  const v = { sep: { id: 'ana', nome: 'Ana' }, em: '2026-12-02T12:00:00Z' };
  const vinc = av('100006', v); assert.equal(vinc.status, 'ja_vinculado'); assert.equal(vinc.distribuivel, false); assert.match(vinc.avisos.map((a) => a.texto).join(' '), /Ana/);
  assert.equal(av('100006', v, { reatribuir: true }).distribuivel, true);
  assert.equal(av('100006').distribuivel, true);
});

test('descreve o pedido: peças, linhas, grupo pela transportadora do SC5, etapa e cliente', () => {
  const snap = base([ordem('200001', { qt: 25, itens: 5, nome: 'FARMACIA BOA' }), ordem('200001', { qt: 5, itens: 2 })], { sc5PorPedido: [['0200001', '5.0']] });
  const d = C.descrever(C.indexar(snap), '200001', { nomeTransportadora: nomeTransp });
  assert.equal(d.pecas, 30); assert.equal(d.linhas, 7); assert.equal(d.transportadora, 'Retira 02'); assert.equal(d.grupo, 'retira02'); assert.equal(d.cliente, 'FARMACIA BOA'); assert.equal(d.etapa, 'a_separar');
  const t = C.descrever(C.indexar(base([ordem('200002', { transportadora: 'BRASIL' })])), '200002', { nomeTransportadora: nomeTransp });
  assert.equal(t.grupo, 'brasil', 'texto do SC9 sem código vale como está');
});

test('distribuição é determinística: mesma entrada, mesma saída, mesmo com os separadores em outra ordem', () => {
  const pedidos = gerar(80, 3), seps = sepsDe(['Ana', 'Bia', 'Caio', 'Dani']);
  const a = C.distribuir({ pedidos, separadores: seps, cfg, agoraIso: AGORA.toISOString() });
  const b = C.distribuir({ pedidos, separadores: seps, cfg, agoraIso: AGORA.toISOString() });
  const c = C.distribuir({ pedidos, separadores: seps.slice().reverse(), cfg, agoraIso: AGORA.toISOString() });
  assert.deepEqual(a.plano.atribuicao, b.plano.atribuicao); assert.deepEqual(a.plano.atribuicao, c.plano.atribuicao);
});

test('120 pedidos e 5 separadores: balanceado, ninguém acima da capacidade e nenhum pedido dividido', () => {
  const pedidos = gerar(120, 11), seps = sepsDe(['A', 'B', 'C', 'D', 'E'], { pecas: 1000, linhasMeta: 400, linhasTeto: 450 });
  const { plano } = C.distribuir({ pedidos, separadores: seps, cfg, agoraIso: AGORA.toISOString() });
  assert.equal(plano.naoAlocados.length, 0);
  const todos = plano.separadores.flatMap((s) => s.pedidos.map((p) => p.pedido));
  assert.equal(todos.length, 120); assert.equal(new Set(todos).size, 120, 'cada pedido está com um único separador');
  assert.ok(plano.equilibrio.diferenca <= 10, 'diferença de carga ' + plano.equilibrio.diferenca);
  for (const s of plano.separadores) assert.equal(s.estouro, false);
  const totalP = plano.separadores.reduce((t, s) => t + s.novas.pecas, 0), esperado = pedidos.reduce((t, p) => t + p.pecas, 0);
  assert.equal(Math.round(totalP), esperado);
});

test('cada separador recebe fatia parecida de cada grupo de prioridade, mesmo com grupos desiguais', () => {
  const pedidos = [];
  for (let i = 0; i < 40; i++) pedidos.push({ pedido: String(600000 + i), pecas: 10 + (i % 5) * 3, linhas: 3 + (i % 3), grupo: 'retira04', ordem: i });
  for (let i = 0; i < 12; i++) pedidos.push({ pedido: String(600100 + i), pecas: 20, linhas: 4, grupo: 'retira02', ordem: 100 + i });
  for (let i = 0; i < 6; i++) pedidos.push({ pedido: String(600200 + i), pecas: 40, linhas: 5, grupo: 'sao_paulo', ordem: 200 + i });
  const { plano } = C.distribuir({ pedidos, separadores: sepsDe(['A', 'B', 'C']), cfg, agoraIso: AGORA.toISOString() });
  for (const g of ['retira04', 'retira02', 'sao_paulo']) {
    const q = plano.separadores.map((s) => (s.porGrupo[g] ? s.porGrupo[g].pedidos : 0));
    assert.ok(Math.max(...q) - Math.min(...q) <= 2, g + ' ' + q.join('/'));
  }
});

test('capacidade própria e carga já vinculada hoje: quem já recebeu muito recebe menos', () => {
  const pedidos = gerar(30, 5).map((p) => Object.assign(p, { pecas: 20, linhas: 5, grupo: 'brasil' }));
  const seps = sepsDe(['Ana', 'Bia']); seps[0].carga = { pecas: 500, linhas: 150, pedidos: 30, porGrupo: { brasil: { pecas: 500, linhas: 150 } } };
  const { plano } = C.distribuir({ pedidos, separadores: seps, cfg, agoraIso: AGORA.toISOString() });
  const ana = plano.separadores.find((s) => s.id === 'ana'), bia = plano.separadores.find((s) => s.id === 'bia');
  assert.ok(bia.novas.pedidos > ana.novas.pedidos, 'Bia ' + bia.novas.pedidos + ' x Ana ' + ana.novas.pedidos);
  assert.equal(ana.total.pecas, 500 + ana.novas.pecas);
  // capacidade menor para uma pessoa = menos pedidos
  const s2 = sepsDe(['Ana', 'Bia']); s2[0].capacidade = C.capacidadeValida({ pecas: 200, linhasMeta: 60, linhasTeto: 70 });
  const r2 = C.distribuir({ pedidos, separadores: s2, cfg, agoraIso: AGORA.toISOString() }).plano;
  assert.ok(r2.separadores[0].novas.pedidos < r2.separadores[1].novas.pedidos);
  assert.equal(r2.separadores[0].estouro, false);
});

test('excedente vai para "não alocado" com sugestão objetiva, nunca sobrecarrega em silêncio', () => {
  const pedidos = gerar(60, 9).map((p) => Object.assign(p, { pecas: 80, linhas: 20 })); // 4800 peças e 1200 linhas para 2 pessoas de 800/400
  const { plano } = C.distribuir({ pedidos, separadores: sepsDe(['Ana', 'Bia']), cfg, agoraIso: AGORA.toISOString() });
  assert.ok(plano.naoAlocados.length > 0); assert.equal(plano.separadores.some((s) => s.estouro), false);
  assert.match(plano.sugestao, /Faltam cerca de \d+ separador/); assert.match(plano.sugestao, /próximo dia útil/);
  assert.equal(plano.totais.alocados + plano.totais.naoAlocados, 60);
  assert.ok(plano.avisos[0].texto.includes('sem separador'));
});

test('pedido gigante, maior que a capacidade de qualquer separador, não é dividido: fica não alocado com o motivo', () => {
  const pedidos = [{ pedido: '700001', pecas: 5000, linhas: 40, grupo: 'retira04', ordem: 0 }, { pedido: '700002', pecas: 10, linhas: 2, grupo: 'retira04', ordem: 1 }];
  const { plano } = C.distribuir({ pedidos, separadores: sepsDe(['Ana', 'Bia']), cfg, agoraIso: AGORA.toISOString() });
  assert.deepEqual(plano.naoAlocados.map((p) => [p.pedido, p.motivo]), [['700001', 'maior_que_capacidade']]);
  assert.match(plano.sugestao, /maior que a capacidade/);
  assert.equal(plano.separadores.flatMap((s) => s.pedidos).length, 1);
});

test('mover um pedido à mão recalcula a prévia e avisa quando estoura', () => {
  const pedidos = gerar(20, 2).map((p) => Object.assign(p, { pecas: 40, linhas: 10 }));
  const r = C.distribuir({ pedidos, separadores: sepsDe(['Ana', 'Bia']), cfg, agoraIso: AGORA.toISOString() });
  let pl = r.plano; const ana = pl.separadores[0];
  const mover = pl.separadores[1].pedidos.map((p) => p.pedido);
  for (const p of mover) pl = C.mover(r.entrada, pl, p, 'ana');
  assert.equal(pl.separadores[1].pedidos.length, 0); assert.equal(pl.separadores[0].pedidos.length, 20);
  assert.equal(pl.separadores[0].total.pecas, 800); assert.equal(pl.separadores[0].estouro, false);
  pl = C.mover(r.entrada, pl, '500000', null);
  assert.equal(pl.naoAlocados.length, 1); assert.equal(pl.naoAlocados[0].motivo, 'sem_separador');
  const grandes = gerar(30, 4).map((p) => Object.assign(p, { pecas: 40, linhas: 10 }));
  const g = C.distribuir({ pedidos: grandes, separadores: sepsDe(['Ana', 'Bia']), cfg, agoraIso: AGORA.toISOString() });
  let q = g.plano; for (const p of q.separadores[1].pedidos.map((x) => x.pedido)) q = C.mover(g.entrada, q, p, 'ana');
  assert.equal(q.separadores[0].estouro, true); assert.ok(q.avisos.some((a) => a.nivel === 'erro' && /acima da capacidade/.test(a.texto)));
});

test('sem separador selecionado, tudo fica sem separador; ordem de urgência: corte e depois prioridade', () => {
  const r = C.distribuir({ pedidos: gerar(5, 1), separadores: [], cfg, agoraIso: AGORA.toISOString() });
  assert.equal(r.plano.naoAlocados.length, 5);
  const c2 = C.normalizarConfig({ cortes: { brasil: '14:00' } });
  const pedidos = [{ pedido: '800001', pecas: 30, linhas: 3, grupo: 'retira02', ordem: 0 }, { pedido: '800002', pecas: 30, linhas: 3, grupo: 'brasil', ordem: 1 }, { pedido: '800003', pecas: 30, linhas: 3, grupo: 'retira04', ordem: 2 }];
  const pl = C.distribuir({ pedidos, separadores: sepsDe(['Ana']), cfg: c2, agoraIso: AGORA.toISOString() }).plano;
  assert.deepEqual(pl.separadores[0].pedidos.map((p) => p.pedido), ['800002', '800003', '800001'], 'Brasil (14h) primeiro; depois Retira 04 antes de Retira 02 pela ordem padrão');
});

test('horário estimado só aparece com ritmo real e compara com o corte', () => {
  const pedidos = Array.from({ length: 20 }, (_, i) => ({ pedido: String(810000 + i), pecas: 50, linhas: 10, grupo: 'retira04', ordem: i }));
  const seps = sepsDe(['Ana', 'Bia']); seps[0].ritmo = { pecasHora: 40, linhasHora: 0 };
  const pl = C.distribuir({ pedidos, separadores: seps, cfg, agoraIso: AGORA.toISOString() }).plano;
  const ana = pl.separadores.find((s) => s.id === 'ana'), bia = pl.separadores.find((s) => s.id === 'bia');
  assert.equal(bia.estimativa, null, 'sem ritmo no histórico, sem horário inventado');
  assert.ok(ana.estimativa && /^\d\d:\d\d$/.test(ana.estimativa.termino));
  assert.ok(ana.estimativa.pedidosAposCorte > 0, '500 peças a 40 por hora, começando às 09h, passam do corte das 16h');
});

test('capacidade: meta e limite separados para peças e linhas; limite padrão = meta + 10%', () => {
  const c = C.capacidadeValida({ pecas: 1115, linhasMeta: 263 });
  assert.equal(c.pecasTeto, Math.ceil(1115 * 1.1)); assert.equal(c.linhasTeto, Math.ceil(263 * 1.1)); assert.ok(c.linhasTeto >= c.linhasMeta);
  const n = C.normalizarConfig({ capacidade: { pecas: -5, linhasMeta: 'x' }, cortes: { retira02: '25:99', brasil: '' }, ordemGrupos: ['brasil', 'xx'], porSeparador: { Ana: { pecas: 300 } } });
  assert.equal(n.capacidade.pecas, 1); assert.equal(n.cortes.retira02, '18:00', 'hora inválida volta ao padrão (18:00)'); assert.equal(n.cortes.brasil, '');
  assert.equal(n.ordemGrupos[0], 'brasil'); assert.equal(n.ordemGrupos.length, C.GRUPO_IDS.length); assert.equal(n.porSeparador.Ana.pecas, 300);
});

// ---------------- produtividade ----------------
function item(sep, dia, hora, qt, pedido, extra) { return Object.assign({ armazem: 'Cambuci', pedido, qt, separador: sep, pickEnd: dia + 'T' + hora + ':00-03:00' }, extra); }
function historico() {
  const items = []; let n = 0;
  const util = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-30'];
  const por = { Ana: [100, 10], Bia: [60, 8], Caio: [40, 6], Dani: [20, 3], Edu: [5, 1] };
  for (const [nome, [pecas, linhas]] of Object.entries(por)) for (const dia of util) for (let l = 0; l < linhas; l++) items.push(item(nome, dia, String(8 + l % 9).padStart(2, '0') + ':00', pecas / linhas, String(300000 + n++)));
  items.push(item('Ana', '2026-11-28', '10:00', 999, '1', {}), item('Ana', '2026-11-29', '10:00', 999, '2', {})); // sábado e domingo não contam
  items.push(item('Ana', '2026-12-02', '10:00', 999, '3', {}));                                                       // hoje é parcial: não conta
  items.push(item('Ana', '2026-11-25', '10:00', 5000, '4', { armazem: 'RJ' }), item('', '2026-11-25', '10:00', 7, '5'), item('0', '2026-11-25', '10:00', 7, '6')); // outro armazém, sem nome
  items.push(item('Zé', '2026-11-25', '10:00', 50, '7'), item('Zé', '2026-11-26', '10:00', 50, '8')); // só 2 dias: sem posição
  return items;
}
test('produtividade: média diária por separador, só dias úteis completos do Cambuci, ranking e padrão = média do top 3', () => {
  const r = C.produtividade({ items: historico() }, { agora: AGORA, dias: 30 });
  const ana = r.separadores.find((s) => s.nome === 'Ana');
  assert.equal(ana.diasTrabalhados, 6); assert.equal(ana.pecas.media, 100); assert.equal(ana.linhas.media, 10); assert.equal(ana.pecas.melhorDia, 100);
  assert.deepEqual(r.separadores.filter((s) => s.posicaoPecas).map((s) => s.nome), ['Ana', 'Bia', 'Caio', 'Dani', 'Edu']);
  assert.equal(r.separadores.find((s) => s.nome === 'Zé').posicaoPecas, null);
  assert.equal(r.padrao.pecas, Math.round((100 + 60 + 40) / 3)); assert.equal(r.padrao.linhasMeta, Math.round((10 + 8 + 6) / 3));
  assert.equal(r.padrao.pecasTeto, Math.ceil(r.padrao.pecas * 1.1)); assert.equal(r.padrao.linhasTeto, Math.ceil(r.padrao.linhasMeta * 1.1));
  assert.deepEqual(r.padrao.topPecas.map((x) => x.nome), ['Ana', 'Bia', 'Caio']);
  assert.equal(r.armazensComPick.RJ, 1); assert.equal(r.armazem, 'Cambuci');
  assert.equal(r.separadores.some((s) => s.nome === '0' || s.nome === ''), false);
});
test('produtividade: peças e linhas têm top 3 próprios e a janela de dias úteis recorta o histórico', () => {
  const items = historico();
  for (const dia of ['2026-11-23', '2026-11-24', '2026-11-25']) for (let l = 0; l < 30; l++) items.push(item('Edu', dia, '09:00', 0, String(900000 + l + Number(dia.slice(-2)) * 100)));
  const r = C.produtividade({ items }, { agora: AGORA, dias: 30 });
  assert.notDeepEqual(r.padrao.topPecas.map((x) => x.nome), r.padrao.topLinhas.map((x) => x.nome));
  assert.equal(r.padrao.topLinhas[0].nome, 'Edu');
  const curta = C.produtividade({ items }, { agora: AGORA, dias: 5 });
  assert.equal(curta.separadores.find((s) => s.nome === 'Ana').diasTrabalhados, 4, 'janela de 5 dias úteis antes de hoje (25, 26, 27 e 30/11 têm produção; 01/12 não tem)');
  assert.equal(C.produtividade({ items: [] }, { agora: AGORA }).padrao, null);
});
test('ritmo por hora só existe com dias de pelo menos 2 horas de pick', () => {
  const r = C.produtividade({ items: historico() }, { agora: AGORA, dias: 30 });
  assert.ok(r.separadores.find((s) => s.nome === 'Ana').ritmo.pecasHora > 0);
  assert.equal(r.separadores.find((s) => s.nome === 'Dani').ritmo === null || r.separadores.find((s) => s.nome === 'Dani').ritmo.pecasHora > 0, true);
});
test('planejado × separado de fato, por separador', () => {
  const snap = base([ordem('910001', { pickEnd: '2026-12-02T13:00:00Z', separador: 'Ana' }), ordem('910002'), ordem('910003', { pickEnd: '2026-12-02T14:00:00Z', separador: 'Bia' })]);
  const v = { 910001: { sep: { id: 'ana', nome: 'Ana' }, pecas: 10, linhas: 3 }, 910002: { sep: { id: 'ana', nome: 'Ana' }, pecas: 10, linhas: 3 }, 910003: { sep: { id: 'ana', nome: 'Ana' }, pecas: 10, linhas: 3 } };
  const r = C.planejadoXFeito(v, snap, '2026-12-02');
  assert.equal(r.ana.planejado.pedidos, 3); assert.equal(r.ana.feito.pedidos, 2); assert.equal(r.ana.feitoPorOutro, 1); assert.equal(r.ana.pctPedidos, 67);
});
test('pedidos perto do corte sem separador', () => {
  const lista = C.proximosDoCorte([{ pedido: '1', grupo: 'retira04' }, { pedido: '2', grupo: 'outros' }], cfg, new Date('2026-12-02T16:30:00-03:00'), 120);
  assert.deepEqual(lista.map((p) => p.pedido), ['1'], 'grupo sem corte (outros) nunca aparece como perto do corte'); assert.equal(lista[0].minutosParaCorte, 90);
  assert.deepEqual(C.proximosDoCorte([{ pedido: '1', grupo: 'retira04' }], cfg, new Date('2026-12-02T14:30:00-03:00'), 120), [], 'às 14:30 ainda faltam 3h30 para as 18:00');
  assert.deepEqual(C.proximosDoCorte([{ pedido: '1', grupo: 'retira04' }], cfg, new Date('2026-12-05T16:30:00-03:00')), [], 'fim de semana: sem corte');
});

// ---------------- estado do dia (vínculos e histórico) ----------------
const at = (pedido, id, nome) => ({ pedido, sep: { id, nome }, pecas: 10, linhas: 2, grupo: 'brasil', cliente: 'X' });
test('vincular grava data, quem distribuiu, lote e versão; repetir o mesmo vínculo não duplica', () => {
  const e0 = S.novoDia('2026-12-02');
  const r = S.aplicarLote(e0, { atribuicoes: [at('1001', 'ana', 'Ana'), at('1002', 'bia', 'Bia')], por: 'lider', porNome: 'Líder', em: '2026-12-02T12:00:00Z', motivo: 'Distribuição da manhã' });
  assert.equal(r.estado.versao, 1); assert.equal(r.lote.pedidos, 2); assert.match(r.lote.id, /^L20261202-120000-/);
  assert.equal(r.estado.vinculos['1001'].lote, r.lote.id); assert.equal(r.estado.vinculos['1001'].por, 'lider'); assert.equal(r.estado.historico.length, 2);
  assert.equal(e0.versao, 0, 'não altera o objeto de entrada');
  const r2 = S.aplicarLote(r.estado, { atribuicoes: [at('1001', 'ana', 'Ana')], por: 'lider', em: '2026-12-02T12:05:00Z' });
  assert.equal(r2.lote, null); assert.equal(r2.mantidos, 1); assert.equal(r2.estado.historico.length, 2);
});
test('reatribuir preserva o histórico (append-only) e mostra de quem para quem', () => {
  let e = S.aplicarLote(S.novoDia('2026-12-02'), { atribuicoes: [at('1001', 'ana', 'Ana')], por: 'lider', em: '2026-12-02T12:00:00Z' }).estado;
  const r = S.aplicarLote(e, { atribuicoes: [at('1001', 'bia', 'Bia')], por: 'outro', porNome: 'Outro', em: '2026-12-02T15:00:00Z', motivo: 'Ana faltou', origem: 'reatribuicao' });
  assert.equal(r.reatribuidos, 1); assert.equal(r.estado.vinculos['1001'].sep.nome, 'Bia');
  const c = S.consulta(r.estado, '1001');
  assert.deepEqual(c.historico.map((h) => [h.tipo, h.de && h.de.nome, h.para.nome]), [['vinculo', null, 'Ana'], ['reatribuicao', 'Ana', 'Bia']]);
  assert.equal(c.historico[1].motivo, 'Ana faltou'); assert.equal(r.lote.origem, 'reatribuicao');
});
test('conflitos: pedido já vinculado a outro só troca com a marca de reatribuir', () => {
  const e = S.aplicarLote(S.novoDia('2026-12-02'), { atribuicoes: [at('1001', 'ana', 'Ana')], por: 'lider', em: '2026-12-02T12:00:00Z' }).estado;
  assert.equal(S.conflitos(e, [at('1001', 'bia', 'Bia')], new Set()).length, 1);
  assert.equal(S.conflitos(e, [at('1001', 'bia', 'Bia')], new Set(['1001'])).length, 0);
  assert.equal(S.conflitos(e, [at('1001', 'ana', 'Ana')], new Set()).length, 0);
});
test('limites de tamanho do dia', () => {
  assert.throws(() => S.aplicarLote(S.novoDia('2026-12-02'), { atribuicoes: Array.from({ length: 501 }, (_, i) => at(String(1000 + i), 'a', 'A')), por: 'x' }), /No máximo 500/);
  const cheio = S.novoDia('2026-12-02'); for (let i = 0; i < S.MAX_VINCULOS_DIA; i++) cheio.vinculos['p' + i] = { sep: { id: 'a', nome: 'A' } };
  assert.throws(() => S.aplicarLote(cheio, { atribuicoes: [at('999999', 'a', 'A')], por: 'x' }), /Limite/);
  assert.throws(() => S.aplicarLote(S.novoDia('2026-12-02'), { atribuicoes: [], por: 'x' }), /Nenhum pedido/);
});
test('retrocompatível: arquivo do dia antigo, incompleto ou nulo é normalizado sem perder o que tinha', () => {
  assert.deepEqual(S.normalizarDia(null, '2026-12-02').vinculos, {});
  const velho = S.normalizarDia({ dia: '2026-12-02', vinculos: { 5555: { sep: { id: 'a', nome: 'A' } } }, extraDeOutraVersao: 1 }, '2026-12-02');
  assert.ok(velho.vinculos['5555']); assert.equal(velho.extraDeOutraVersao, 1); assert.deepEqual(velho.historico, []);
  const v = S.visao(velho); assert.equal(v.totais.pedidos, 1);
});

// ---------------- corte às 18:00 só para Retira, Brasil e São Paulo (decisão do Arthur) ----------------
test('corte padrão: Retira 02/03/04, Brasil e São Paulo às 18:00; os demais grupos sem corte de horário', () => {
  const n = C.normalizarConfig({});
  for (const g of ['retira04', 'retira02', 'retira03', 'brasil', 'sao_paulo']) assert.equal(n.cortes[g], '18:00', g);
  assert.equal(n.cortes.outros, '', 'demais grupos: sem corte'); assert.equal(C.corteDoGrupo(n, 'outros'), null); assert.equal(C.corteDoGrupo(n, 'brasil'), 18 * 60);
  assert.deepEqual(C.CONFIG_PADRAO.cortes, { retira04: '18:00', retira02: '18:00', retira03: '18:00', brasil: '18:00', sao_paulo: '18:00', outros: '' });
});
test('corte configurável por grupo: hora própria ou "sem corte"; hora inválida volta ao padrão', () => {
  const n = C.normalizarConfig({ cortesVersao: 2, cortes: { brasil: '', outros: '17:30', sao_paulo: '24:00' } });
  assert.equal(n.cortes.brasil, ''); assert.equal(n.cortes.outros, '17:30'); assert.equal(n.cortes.sao_paulo, '18:00'); assert.equal(C.corteDoGrupo(n, 'brasil'), null);
});
test('config gravada com os cortes antigos (16:00 para todos, nunca editados) passa ao padrão novo; escolha do administrador é mantida', () => {
  const antiga = { retira04: '16:00', retira02: '16:00', retira03: '16:00', brasil: '16:00', sao_paulo: '16:00', outros: '' };
  assert.equal(C.normalizarConfig({ cortes: antiga }).cortes.brasil, '18:00');
  assert.equal(C.normalizarConfig({ cortes: Object.assign({}, antiga, { brasil: '17:00' }) }).cortes.brasil, '17:00', 'valor diferente do padrão antigo = escolha do administrador');
  assert.equal(C.normalizarConfig({ cortes: antiga, cortesVersao: 2 }).cortes.brasil, '16:00', 'já na versão nova: 16:00 é escolha deliberada');
  assert.equal(C.normalizarConfig({ cortes: antiga }).cortesVersao, 2);
});
test('grupo sem corte entra depois dos que têm corte, na ordem normal de prioridade, sem urgência por horário', () => {
  const sep = (id, nome) => ({ id, nome, capacidade: C.capacidadeValida({ pecas: 1000, linhasMeta: 500 }), carga: { pecas: 0, linhas: 0, pedidos: 0, porGrupo: {} } });
  const pedidos = [{ pedido: 'o1', grupo: 'outros', pecas: 400, linhas: 40, ordem: 0 }, { pedido: 'b1', grupo: 'brasil', pecas: 10, linhas: 1, ordem: 1 }, { pedido: 'r4', grupo: 'retira04', pecas: 10, linhas: 1, ordem: 2 }];
  const r = C.distribuir({ pedidos, separadores: [sep('a', 'Ana')], cfg: C.normalizarConfig({}), agoraIso: '2026-12-02T12:00:00-03:00' });
  assert.deepEqual(r.plano.separadores[0].pedidos.map((p) => p.pedido), ['r4', 'b1', 'o1'], 'Retira 04, Brasil e só então os sem corte, mesmo sendo o maior pedido');
  assert.equal(r.plano.naoAlocados.length, 0);
});
