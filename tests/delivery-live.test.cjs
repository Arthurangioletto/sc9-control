const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), vm = require('node:vm');
const { apply, select } = require('../delivery-live.js');
const { build } = require('../operation-overview.js');
const source = () => [
  { key: 'CB|1', pedido: '000001', armazem: 'Cambuci', status: 'Atrasado', qt: 2.5, dayKey: '2026-12-14' },
  { key: 'CB|2', pedido: '2', armazem: 'Cambuci', status: 'Pendente', qt: 4, faturadoSemDespachoProntoFisico: true, dayKey: '2026-12-14' },
  { key: 'RJ|1', pedido: '1', armazem: 'RJ', status: 'Atrasado', qt: 3, dayKey: '2026-12-14' }
];
const snapshot = { ready: true, warehouse: 'Cambuci', pedidos: ['1', '2', '000001'] };

test('confirma sem NF, mantém outra unidade e preserva a base e suas quantidades', () => {
  const orders = source(); orders.forEach(Object.freeze); Object.freeze(orders);
  const projected = apply(orders, snapshot), model = build(projected, [orders[0]]);
  assert.equal(projected[0].status, 'Enviado'); assert.equal(projected[0].nf, undefined);
  assert.equal(projected[1].faturadoSemDespachoProntoFisico, false);
  assert.strictEqual(projected[2], orders[2]);
  assert.deepEqual([model.total, model.sent, model.open, model.qt], [3, 2, 1, 9.5]);
  assert.equal(model.lists.billing.length, 0); assert.equal(model.lists.dispatch.length, 0);
  assert.equal(orders[0].status, 'Atrasado');
});

test('aplica antes de filtrar situação, dia, unidade e produto', () => {
  const filter = { status: 'Enviado', day: '2026-12-14', warehouse: 'Cambuci', item: 'produto', itemKeys: new Set(['CB|1']) };
  assert.equal(select(source(), filter).length, 0);
  const rows = select(apply(source(), snapshot), filter);
  assert.deepEqual(rows.map(row => row.key), ['CB|1']);
  assert.equal(rows[0].qt, 2.5);
});

test('sem leitura válida ou com escopo incorreto mantém exatamente os pedidos da base', () => {
  const rows = source();
  for (const state of [null, { ...snapshot, ready: false }, { ...snapshot, warehouse: 'RJ' }, { ready: true, warehouse: 'Cambuci' }]) assert.strictEqual(apply(rows, state), rows);
});

test('o caminho real do Resumo recebe pedidos antes dos filtros e entrega a projeção à tabela', () => {
  let open = false, rendered;
  const live = { ...require('../delivery-live.js'), useDelivery: () => ({ state: snapshot }) };
  const h = (tag, props, ...children) => ({ tag, props: { ...props, children } });
  const context = { window: { SC9DeliveryLive: live, React: { createElement: h, useMemo: fn => fn(),
    useState: () => [open ? { kind: 'sent', title: 'Enviados' } : null, () => {}], useRef: () => ({ current: null }), useEffect() {} } }, module: { exports: {} } };
  vm.runInNewContext(fs.readFileSync(require.resolve('../operation-overview.js'), 'utf8'), context);
  const props = { orders: [], billingOrders: [], sourceOrders: source(), sourceFilter: { status: 'Enviado' }, deliveryConnection: { state: snapshot },
    warehouses: ['Cambuci', 'RJ'], labels: {}, filters: [], scope: 'Todos', renderOrders: rows => { rendered = rows; } };
  context.window.SC9OperationOverview(props);
  open = true; context.window.SC9OperationOverview(props);
  assert.deepEqual(Array.from(rendered, row => row.key), ['CB|1', 'CB|2']);
  assert(rendered.every(row => row.status === 'Enviado'));
  const bundle = fs.readFileSync(require.resolve('../bundle.js'), 'utf8');
  assert.match(bundle, /SC9OperationOverview,\{orders:ae,billingOrders:_e,deliveryConnection:sc9Delivery,sourceOrders:N,sourceFilter:/);
});

test('a projeção alimenta os cálculos do Resumo e deixa as demais abas com a classificação original', () => {
  const live = require('../delivery-live.js'), orders = source();
  for (const tab of ['saida', 'controle', 'transferencia', 'retem', 'cadastro', 'separadores']) assert.strictEqual(live.forOverview(orders, snapshot, tab), orders);
  const bundle = fs.readFileSync(require.resolve('../bundle.js'), 'utf8'), start = bundle.indexOf('N=(0,g.useMemo)(()=>{let c=p?as(Ie,Ce,p.entregaCounts)'), end = bundle.indexOf(',T=', start);
  assert(start > 0 && end > start);
  const context = { window: { SC9DeliveryLive: live }, g: { useMemo: fn => fn() }, p: { entregaCounts: null }, Ie: orders,
    Ce: new Date('2026-12-14'), r: '2026-12-14', D: 'geral', sc9Delivery: { state: snapshot }, as: rows => rows };
  const projected = vm.runInNewContext(bundle.slice(start + 2, end), context);
  assert.equal(build(projected).sent, 2);
  context.D = 'itens';
  assert.equal(build(vm.runInNewContext(bundle.slice(start + 2, end), context)).sent, 0);
});
