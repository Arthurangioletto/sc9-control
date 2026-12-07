'use strict';

// Guarda a base analítica por mês de liberação, independentemente de latest.json.
// Uma carga parcial não exclui pedidos ausentes; cada pedido/dia é atualizado
// como um grupo de linhas, sem duplicar itens iguais de um mesmo pedido.
const G = require('./atraso-geral.js');
const nomeDoMes = mes => 'atraso-geral-' + mes + '.json';
const pares = value => value instanceof Map ? [...value] : Array.isArray(value) ? value : [];
const chave = it => JSON.stringify([it.armazem, String(it.pedido), G.intervaloDaBase({items:[it]}).de]);
function grupos(items) {
  const out = new Map();
  for (const it of items || []) {
    if (!it || !G.intervaloDaBase({items:[it]}).de) continue;
    const k = chave(it);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(it);
  }
  return out;
}
function juntar(atual, novo) {
  const a = atual || {}, b = novo || {}, gs = grupos(a.items);
  for (const [k, lista] of grupos(b.items)) {
    const antes = gs.get(k);
    if (!antes || lista.length >= antes.length) gs.set(k, lista);
  }
  const merge = key => [...new Map(pares(a[key]).concat(pares(b[key])))];
  return { items: [...gs.values()].flat(), entregaCounts: merge('entregaCounts'), sc5PorPedido: merge('sc5PorPedido'), itemNames: merge('itemNames'), savedAt: b.savedAt || a.savedAt || null };
}
function separar(snap) {
  const saida = {};
  for (const it of (snap && snap.items) || []) {
    const dia = G.intervaloDaBase({items:[it]}).de;
    if (!dia) continue;
    const mes = dia.slice(0, 7);
    if (!saida[mes]) saida[mes] = { items: [], savedAt: snap.savedAt };
    saida[mes].items.push(it);
  }
  for (const s of Object.values(saida)) {
    const pedidos = new Set(s.items.map(it => String(it.pedido)));
    for (const key of ['entregaCounts','sc5PorPedido']) s[key] = pares(snap[key]).filter(([p]) => pedidos.has(String(p)));
    s.itemNames = [];
  }
  return saida;
}
function criar(ctx) {
  async function guardar(snap) {
    for (const [mes, base] of Object.entries(separar(snap))) {
      await ctx.comFila('atraso-geral-' + mes, async () => {
        const atual = await ctx.objLoadParaGravar(nomeDoMes(mes));
        const feito = juntar(atual, base);
        // Preserva a versão anterior para recuperação antes de substituir o mês.
        if (atual) await ctx.objSave(nomeDoMes(mes).replace('.json', '-anterior.json'), atual);
        await ctx.objSave(nomeDoMes(mes), feito);
      });
    }
  }
  async function carregar(snap, de, ate) {
    const meses = new Set(Object.keys(separar(snap)));
    if (/^\d{4}-\d{2}-\d{2}$/.test(de || '') && /^\d{4}-\d{2}-\d{2}$/.test(ate || '')) {
      let d = new Date(de.slice(0,7) + '-01T00:00:00Z');
      for (let i=0; i<24 && d.toISOString().slice(0,7)<=ate.slice(0,7); i++) {
        meses.add(d.toISOString().slice(0,7)); d.setUTCMonth(d.getUTCMonth()+1);
      }
    }
    let base = {};
    for (const mes of [...meses].sort()) base = juntar(base, await ctx.objLoad(nomeDoMes(mes), {fresh:true}));
    return juntar(base, snap);
  }
  return {guardar, carregar};
}
module.exports = {nomeDoMes, juntar, separar, criar};
