/* Pedidos com linha BLOQUEADA no SC9 (crédito e/ou estoque): lista para a logística e para as vendedoras.
 * Função pura sobre o snapshot salvo: usa só `bloqueioPorPedido` (guardado à parte pelo parser) e `orders` (para saber se o pedido também tem linhas
 * liberadas). As linhas bloqueadas continuam FORA de todas as contas e análises do SC9; esta lista só mostra o que está parado e por quê.
 * Cada entrada do snapshot: [pedido, { c: [códigos de crédito], e: [códigos de estoque], n: linhas, qt: peças, nome, arm, fil: [todas as filiais com linha bloqueada], dt }].
 * `arm` é a primeira filial (bases antigas só têm ela); `fil` lista todas. */
(function (root) {
  'use strict';
  const FUSO = 'America/Sao_Paulo';
  const MAX_LINHAS = 3000;
  const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 80);
  const normalizarPedido = (x) => { const d = String(x == null ? '' : x).replace(/\.0+$/, '').replace(/\D/g, '').replace(/^0+/, ''); return d.length >= 4 && d.length <= 10 ? d : ''; };
  const dia = (v) => { const d = new Date(v); return v && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('sv-SE', { timeZone: FUSO }) : ''; };
  const diasEntre = (de, ate) => Math.max(0, Math.round((Date.UTC(+ate.slice(0, 4), +ate.slice(5, 7) - 1, +ate.slice(8, 10)) - Date.UTC(+de.slice(0, 4), +de.slice(5, 7) - 1, +de.slice(8, 10))) / 864e5));
  const codigos = (l) => (Array.isArray(l) ? l : []).map((x) => texto(x, 6)).filter(Boolean).slice(0, 5);
  // todas as filiais do pedido (base antiga, sem `fil`, cai na primeira); sem repetir
  const filiaisDe = (v) => { const l = []; for (const x of (Array.isArray(v.fil) ? v.fil : []).concat(v.arm)) { const t = texto(x, 20); if (t && !l.includes(t)) l.push(t); } return l.slice(0, 5); };
  const mapa = (v) => (!v ? [] : v instanceof Map ? [...v] : Array.isArray(v) ? v : []);

  // opcoes: { agora, motivo: 'credito'|'estoque'|'ambos'|'', filial, busca, soContagem } (soContagem: resposta mínima, só o total, para o cartão do Início)
  function listar(snapshot, opcoes) {
    const o = opcoes || {};
    const agora = o.agora instanceof Date ? o.agora : new Date();
    const hoje = dia(agora);
    const comLiberadas = new Set(((snapshot && snapshot.orders) || []).map((x) => normalizarPedido(x && x.pedido)).filter(Boolean));
    const busca = texto(o.busca, 40).toLowerCase();
    const linhas = [];
    for (const [k, v] of mapa(snapshot && snapshot.bloqueioPorPedido)) {
      const pedido = normalizarPedido(k);
      if (!pedido || !v || typeof v !== 'object') continue;
      const credito = codigos(v.c), estoque = codigos(v.e);
      if (!credito.length && !estoque.length) continue;
      const cliente = texto(v.nome, 60);
      if (/IMPLACIL/i.test(cliente)) continue; // transferência interna: fora de todas as contas do SC9, fora daqui também
      const liberadoEm = dia(v.dt), filiais = filiaisDe(v);
      linhas.push({
        pedido, cliente, filial: filiais[0] || '', filiais, credito, estoque, motivo: credito.length && estoque.length ? 'ambos' : credito.length ? 'credito' : 'estoque',
        linhas: Math.max(0, Math.floor(Number(v.n) || 0)), pecas: Math.max(0, Math.round(Number(v.qt) || 0)), liberadoEm,
        dias: liberadoEm && hoje ? diasEntre(liberadoEm, hoje) : null, parcial: comLiberadas.has(pedido)
      });
    }
    const contar = (l, f) => l.filter(f).length;
    const resumo = { total: linhas.length, credito: contar(linhas, (x) => x.credito.length > 0), estoque: contar(linhas, (x) => x.estoque.length > 0), ambos: contar(linhas, (x) => x.motivo === 'ambos'), parciais: contar(linhas, (x) => x.parcial), pecas: linhas.reduce((s, x) => s + x.pecas, 0) };
    if (o.soContagem) return { atualizadoEm: snapshot && snapshot.savedAt ? new Date(snapshot.savedAt).toISOString() : '', resumo: { total: resumo.total }, semBase: !(snapshot && snapshot.bloqueioPorPedido) };
    const filiais = [...new Set(linhas.flatMap((x) => x.filiais))].sort();
    const filtradas = linhas.filter((x) => (!o.motivo || (o.motivo === 'credito' ? x.credito.length > 0 : o.motivo === 'estoque' ? x.estoque.length > 0 : x.motivo === 'ambos')) && (!o.filial || x.filiais.includes(o.filial))
      && (!busca || x.pedido.includes(busca) || x.cliente.toLowerCase().includes(busca)));
    filtradas.sort((a, b) => (b.dias == null ? -1 : b.dias) - (a.dias == null ? -1 : a.dias) || (a.pedido < b.pedido ? -1 : 1));
    return { atualizadoEm: snapshot && snapshot.savedAt ? new Date(snapshot.savedAt).toISOString() : '', resumo, filiais, mostrando: Math.min(filtradas.length, MAX_LINHAS), total: filtradas.length, pedidos: filtradas.slice(0, MAX_LINHAS), semBase: !(snapshot && snapshot.bloqueioPorPedido) };
  }

  const api = { listar, MAX_LINHAS };
  root.SC9Bloqueados = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
