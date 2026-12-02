// Pronto para retirar (Retira 02/03/04) e aviso de corte do dia no rastreio das vendedoras: só acrescenta campos, sem dado interno.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const R = require('../rastreio.js');
const X = require('../rastreio-extras.js');
const { nomeTransportadora } = require('../consolidado.js');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const sp = (hhmm, dia) => new Date((dia || '2026-12-01') + 'T' + hhmm + ':00-03:00'); // terça
const linha = (o) => Object.assign({ pedido: '0500001', armazem: 'Cambuci', nf: '', nome: 'CLIENTE ALFA', cliente: '001', dt: '2026-12-01', dtLiberacaoHora: '2026-12-01T11:00:00.000Z', pickEnd: '2026-12-01T12:00:00.000Z', confEnd: '2026-12-01T13:00:00.000Z', qt: 5, itens: 2, status: 'Pendente', transportadora: '5', separador: 'JOSE', conferente: 'MARIA' }, o || {});
const snap = (orders, extra) => Object.assign({ savedAt: '2026-12-01T12:00:00.000Z', orders, faturamento: [['885234', '2026-12-01T14:00:00.000Z']], entregaInfo: [], valores: [['885234', { mercad: 900, fatura: 1000 }]] }, extra || {});
const rastrear = (orders, opcoes, extra) => R.montarRastreio(snap(orders, extra), '500001', Object.assign({ agora: sp('14:00'), nomeTransportadora, saidaIso: '2026-12-01T16:30:00.000Z' }, opcoes || {}));
const PROIBIDO = ['JOSE', 'MARIA', '1000', '900', 'SC9', 'base', 'carga', 'conferente', 'separador'];

test('Retira 02 com nota e na expedição: pronto para retirar, com mensagem pronta e sem dado interno', () => {
  const r = rastrear([linha({ nf: '885234' })]);
  assert.equal(r.detalhes.transportadora, 'Retira 02');
  assert.equal(r.retirada.estado, 'pronto'); assert.equal(r.resumo.nivel, 'pronto'); assert.match(r.resumo.texto, /^Pronto para o cliente retirar \(na expedição desde 01\/12 às 13:30\)\.$/);
  assert.equal(r.etapas.find((e) => e.cod === 'desp').titulo, 'Pronto para retirada');
  assert.equal(r.mensagemCliente, 'Olá! O seu pedido 500001 já está pronto para retirada. Pode vir buscar; se precisar combinar o horário, me avise.');
  for (const p of PROIBIDO) assert.ok(!r.mensagemCliente.includes(p) && !JSON.stringify(r.retirada).includes(p), p);
  assert.ok(!/coleta|transportadora/i.test(r.mensagemCliente));
});

test('Retira 03 e 04 valem igual; sem nota fica aguardando a nota; sem saída, ou com ocorrência aberta, não muda nada', () => {
  assert.equal(rastrear([linha({ nf: '885234', transportadora: '6' })]).retirada.estado, 'pronto');
  assert.equal(rastrear([linha({ nf: '885234', transportadora: '7' })]).retirada.estado, 'pronto');
  const sem = rastrear([linha()]);
  assert.equal(sem.retirada.estado, 'aguardando_nota'); assert.equal(sem.resumo.nivel, 'andamento');
  assert.match(sem.mensagemCliente, /só aguardando a emissão da nota fiscal para liberar a retirada/);
  const semSaida = rastrear([linha({ nf: '885234' })], { saidaIso: '' });
  assert.equal(semSaida.retirada, undefined); assert.match(semSaida.mensagemCliente, /^Olá! O pedido 500001 /);
  const oc = rastrear([linha({ nf: '885234' })], { ocorrencias: [{ nf: '885234', pedido: '500001', dataOcorrencia: '2026-12-01', tipo: 'endereco', detalhes: 'x', responsavel: 'Daniela', solucao: '', dataSolucao: '' }] });
  assert.equal(oc.retirada, undefined); assert.match(oc.mensagemCliente, /identificamos/);
});

test('o que não é retirada segue exatamente como era: Brasil, Retira 01, despachado e outra filial', () => {
  const antes = (o, op) => { const r = rastrear([linha(o)], op); return r; };
  const brasil = antes({ nf: '885234', transportadora: '2' });
  assert.equal(brasil.retirada, undefined); assert.equal(brasil.resumo.nivel, 'pronto'); assert.match(brasil.mensagemCliente, /aguardando a coleta da transportadora/); assert.equal(brasil.etapas.find((e) => e.cod === 'desp').titulo, 'Pronto para despacho');
  assert.equal(antes({ nf: '885234', transportadora: '4' }).retirada, undefined, 'Retira 01 não é tratada como retirada (a confirmar)');
  const desp = rastrear([linha({ nf: '885234', status: 'Enviado' })], {}, { entregaInfo: [['0500001', { data: '2026-12-01T15:00:00.000Z' }]] });
  assert.equal(desp.retirada, undefined); assert.equal(desp.resumo.nivel, 'concluido'); assert.match(desp.mensagemCliente, /^Olá! O seu pedido 500001 foi despachado em 01\/12 pela transportadora Retira 02\./);
  assert.equal(antes({ nf: '885234', armazem: 'BH' }).retirada, undefined);
  assert.equal(X.decorar(null), null); assert.deepEqual(X.decorar({ achado: false }), { achado: false });
  assert.equal(X.ehRetirada('Retira 02') && X.ehRetirada('retira 04') && !X.ehRetirada('Retira 01') && !X.ehRetirada('Brasil'), true);
});

test('aviso de corte do dia no rastreio: só para quem tem regra, em dia útil, ainda sem sair; texto curto e sem dado interno', () => {
  const a = rastrear([linha({ confEnd: null, conferente: '' })], { agora: sp('15:20'), saidaIso: '' }); // Retira 02, falta conferir, faltam 40 min
  assert.equal(a.riscoHoje.nivel, 'atencao'); assert.equal(a.riscoHoje.limite, 16);
  assert.equal(a.riscoHoje.texto, 'Pode não sair hoje: falta conferir e descer para a expedição. Corte das 16h (faltam 40 min).');
  assert.equal(rastrear([linha({ confEnd: null, conferente: '' })], { agora: sp('15:40'), saidaIso: '' }).riscoHoje.nivel, 'urgente');
  const p = rastrear([linha({ confEnd: null, conferente: '' })], { agora: sp('16:20'), saidaIso: '' });
  assert.equal(p.riscoHoje.nivel, 'perdeu'); assert.match(p.riscoHoje.texto, /^Passou do corte das 16h de hoje e o pedido ainda não saiu para a expedição\. Se for urgente, peça prioridade\.$/);
  for (const proibido of PROIBIDO) assert.ok(!JSON.stringify(a.riscoHoje).includes(proibido), proibido);
  const ok = (o, op) => rastrear([linha(o)], Object.assign({ agora: sp('15:20'), saidaIso: '' }, op));
  assert.equal(ok({ confEnd: null, conferente: '' }, { saidaIso: '2026-12-01T17:00:00.000Z' }).riscoHoje, undefined, 'já saiu p/ Expedição');
  assert.equal(ok({ confEnd: null, conferente: '', transportadora: '10085' }).riscoHoje, undefined, 'TCS: sem regra de corte, sem alarme inventado');
  assert.equal(ok({ confEnd: null, conferente: '' }, { agora: sp('15:20', '2026-11-28') }).riscoHoje, undefined, 'sábado');
  assert.equal(ok({ confEnd: null, conferente: '', dt: '2026-11-20', dtLiberacaoHora: '2026-11-20T11:00:00.000Z' }).riscoHoje, undefined, 'pedido antigo fica na fila de atrasados');
  assert.equal(ok({ confEnd: null, conferente: '', armazem: 'BH' }).riscoHoje, undefined);
  assert.equal(ok({ confEnd: null, conferente: '', status: 'Enviado', nf: '885234' }, {}).riscoHoje, undefined);
  assert.equal(ok({ confEnd: null, conferente: '', transportadora: '2' }, { agora: sp('08:00') }).riscoHoje, undefined, 'cedo e no prazo: sem aviso');
});

test('rastreio sem os campos novos (base antiga) continua igual e as telas das vendedoras usam os campos só como texto', () => {
  const velho = R.montarRastreio({ savedAt: '2026-12-01T12:00:00.000Z', orders: [linha({ transportadora: '' })] }, '500001', { agora: sp('14:00') });
  assert.equal(velho.achado, true); assert.equal(velho.retirada, undefined); assert.equal(velho.riscoHoje, undefined);
  const ui = ler('vendedoras.js');
  assert.ok(ui.includes("'Pronto para retirar'") && ui.includes('r.riscoHoje.texto') && ui.includes("Atenção ao prazo de hoje"));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(ui.replace(/ilustracao[^\n]*/g, '')));
  assert.ok(ler('rastreio.js').includes("require('./rastreio-extras.js')"));
});
