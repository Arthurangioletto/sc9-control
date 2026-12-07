const {test} = require('node:test');
const assert = require('node:assert/strict');
const Store = require('../atraso-geral-store.js');
const G = require('../atraso-geral.js');
const item = (pedido, dia, qt=10, produto='A') => ({pedido,dt:dia+'T00:00:00Z',armazem:'Cambuci',qt,produto,nome:'Cliente'});
function contexto() {
  const objetos = new Map(), writes=[];
  return {objetos,writes,objLoad:async n=>objetos.get(n)||null,objLoadParaGravar:async n=>objetos.get(n)||null,objSave:async(n,v)=>{writes.push(n);objetos.set(n,structuredClone(v));},comFila:async(n,f)=>f()};
}
test('base completa enviada em dezembro fica em novembro por data de liberação', async()=>{
  const ctx=contexto(), store=Store.criar(ctx);
  const completo={savedAt:'2026-12-01T18:00:00Z',items:[item('N1','2026-11-23'),item('N2','2026-11-30',20),item('D1','2026-12-01',30)],entregaCounts:[['N1',1]],sc5PorPedido:[['N1','5']]};
  await store.guardar(completo);
  const dezembro={savedAt:'2026-12-07T12:00:00Z',items:[item('D1','2026-12-01',30),item('D2','2026-12-04',40)],entregaCounts:[['D1',1]]};
  await store.guardar(dezembro);
  assert.equal(ctx.objetos.get(Store.nomeDoMes('2026-11')).items.length,2);
  assert.ok(ctx.objetos.get(Store.nomeDoMes('2026-11')).items.every(i=>i.dt.startsWith('2026-11')));
  const base=await store.carregar(dezembro,'2026-11-01','2026-11-30');
  const novembro=G.montarGeral(base,{de:'2026-11-01',ate:'2026-11-30'});
  assert.equal(novembro.total.pedidos,2); assert.equal(novembro.total.pecas,30); assert.equal(novembro.total.enviados,1);
  assert.equal(G.montarGeral(base,{de:'2026-12-01',ate:'2026-12-07'}).total.pedidos,2);
});
test('carga parcial preserva pedidos, linhas, entrega e cópia anterior',async()=>{
  const ctx=contexto(), store=Store.criar(ctx);
  const full={items:[item('1','2026-11-30',10,'A'),item('1','2026-11-30',20,'B'),item('2','2026-11-30',5)],entregaCounts:[['2',1]]};
  await store.guardar(full);
  await store.guardar({items:[item('1','2026-11-30',10,'A')]});
  const base=await store.carregar({},'2026-11-01','2026-11-30');
  assert.equal(base.items.length,3);assert.equal(G.montarGeral(base,{}).total.pecas,35);
  assert.equal(base.entregaCounts.length,1);
  assert.ok(ctx.objetos.has('atraso-geral-2026-11-anterior.json'));
  await store.guardar(full);assert.equal((await store.carregar({},'2026-11-01','2026-11-30')).items.length,3);
});
test('pico semanal de dezembro não inclui 30/11 nem dias de novembro',()=>{
  const dias=['2026-11-23','2026-11-30','2026-12-01','2026-12-04'].map((dia,i)=>({dia,pedidos:1,pecas:i<2?10000:10,enviados:1,pecasEnviadas:10,atrasados:0,pecasAtrasadas:0,pendentes:0,pecasPendentes:0}));
  const r=G.analisarPicos(dias,'2026-12-01','2026-12-07');
  assert.equal(r.semanas.length,1);assert.equal(r.semanas[0].de,'2026-12-01');assert.equal(r.semanas[0].pecas,20);
});
test('falha no backup não substitui a base mensal existente',async()=>{
  const ctx=contexto(), store=Store.criar(ctx);await store.guardar({items:[item('1','2026-11-30')]});
  const antes=structuredClone(ctx.objetos.get(Store.nomeDoMes('2026-11')));
  ctx.objSave=async()=>{throw Error('armazenamento indisponível');};
  await assert.rejects(Store.criar(ctx).guardar({items:[item('2','2026-11-30')]}));
  assert.deepEqual(ctx.objetos.get(Store.nomeDoMes('2026-11')),antes);
});
