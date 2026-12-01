/* Cumprimento do "sair hoje": dos pedidos pedidos como "Sair hoje" na Central, quantos foram despachados no MESMO DIA do pedido.
 * Função pura; só agregado (nada de nome de vendedora nem lista de pessoas).
 * DEFINIÇÃO ASSUMIDA (a confirmar com o Arthur): "cumprido" = o pedido tem registro na aba Entrega (despachado) com a data do dia em que a solicitação foi criada.
 * Conta cada pedido uma vez por dia (lote de vários pedidos conta cada um; pedir de novo no mesmo dia não duplica). Entram também as solicitações que a equipe
 * negou (o pedido foi pedido e não saiu/saiu). Reabertura não entra (o dia é o da criação).
 * Ficam FORA do percentual, só contados à parte: pedido ainda em aberto no dia da carga ("aguardando"), pedido que já tinha sido despachado antes de pedirem,
 * pedido de outras filiais (a Entrega só registra o Cambuci) e pedido que não está na base. */
'use strict';
const FUSO = 'America/Sao_Paulo';
const AMOSTRA_MINIMA = 10;
const FMT_DIA = new Intl.DateTimeFormat('sv-SE', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' }); // um formatador só (milhares de pedidos)
const diaSP = (v) => { const t = typeof v === 'number' ? v : Date.parse(v); return Number.isNaN(t) ? '' : FMT_DIA.format(new Date(t)); };
const normalizar = (x) => { const d = String(x == null ? '' : x).replace(/\.0+$/, '').replace(/\D/g, '').replace(/^0+/, ''); return d.length >= 4 && d.length <= 10 ? d : ''; };
const somaDias = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const mapa = (v) => (!v ? [] : v instanceof Map ? [...v] : Array.isArray(v) ? v : []);

function calcular({ solicitacoes, snapshot, agora, dias } = {}) {
  const now = Number.isFinite(agora) ? agora : Date.now();
  const nDias = Math.min(90, Math.max(1, Math.floor(Number(dias)) || 30));
  const ate = diaSP(now), de = somaDias(ate, -(nDias - 1));
  const vazio = { definicao: 'despachado no mesmo dia do pedido', periodo: { de, ate, dias: nDias }, total: 0, cumpridos: 0, naoCumpridos: 0, pct: null, amostraPequena: true, aguardando: 0, jaTinhaSaido: 0, foraDaConta: 0, negadasNaConta: 0, semBaseEntrega: false };
  const unidades = new Map(); // "pedido|dia" -> { pedido, dia, negada }
  for (const l of Array.isArray(solicitacoes) ? solicitacoes : []) {
    if (!l || l.tipo !== 'sair_hoje') continue;
    const dia = diaSP(l.criadoEm);
    if (!dia || dia < de || dia > ate) continue;
    const lista = Array.isArray(l.pedidos) && l.pedidos.length ? l.pedidos.map((p) => p && p.pedido) : [l.pedido];
    for (const p of lista) { const n = normalizar(p); if (!n) continue; const k = n + '|' + dia, u = unidades.get(k) || { pedido: n, dia, negada: false }; u.negada = u.negada || l.status === 'negada'; unidades.set(k, u); }
  }
  if (!unidades.size) return vazio;
  const entrega = new Map();
  for (const [k, v] of mapa(snapshot && snapshot.entregaInfo)) { const n = normalizar(k), d = diaSP(v && v.data); if (n && d && !entrega.has(n)) entrega.set(n, d); }
  const temEntrega = Boolean(snapshot && (snapshot.entregaPresent || Array.isArray(snapshot.entregaInfo)) && Array.isArray(snapshot.entregaInfo));
  const filiais = new Map(); // pedido -> só Cambuci?
  const querido = new Set([...unidades.values()].map((u) => u.pedido));
  for (const o of (snapshot && Array.isArray(snapshot.orders) ? snapshot.orders : [])) {
    const n = normalizar(o && o.pedido); if (!n || !querido.has(n)) continue;
    filiais.set(n, (filiais.has(n) ? filiais.get(n) : true) && o.armazem === 'Cambuci');
  }
  const diaBase = snapshot && snapshot.savedAt ? diaSP(snapshot.savedAt) : '';
  const r = Object.assign({}, vazio, { semBaseEntrega: !temEntrega });
  for (const u of unidades.values()) {
    if (!filiais.has(u.pedido) || filiais.get(u.pedido) === false || !temEntrega) { r.foraDaConta++; continue; }
    const desp = entrega.get(u.pedido);
    if (desp) {
      if (desp < u.dia) { r.jaTinhaSaido++; continue; }
      if (desp === u.dia) { r.cumpridos++; if (u.negada) r.negadasNaConta++; } else { r.naoCumpridos++; if (u.negada) r.negadasNaConta++; }
      continue;
    }
    // sem despacho na Entrega: só vale como "não cumprido" se a carga é de um dia DEPOIS do pedido (o dia já acabou e a base já o enxerga)
    if (diaBase && u.dia < diaBase) { r.naoCumpridos++; if (u.negada) r.negadasNaConta++; } else r.aguardando++;
  }
  r.total = r.cumpridos + r.naoCumpridos;
  r.pct = r.total ? Math.round((r.cumpridos / r.total) * 100) : null;
  r.amostraPequena = r.total < AMOSTRA_MINIMA;
  return r;
}

// Cache por (carga, solicitações, período, dia): a conta roda uma vez e todo mundo recebe o mesmo resultado.
const memo = new Map();
function calcularComCache(args) {
  const a = args || {}, sol = (Array.isArray(a.solicitacoes) ? a.solicitacoes : []).filter((l) => l && l.tipo === 'sair_hoje');
  const assinatura = [a.snapshot && a.snapshot.savedAt, sol.length, sol.reduce((m, l) => (String(l.atualizadoEm || '') > m ? String(l.atualizadoEm || '') : m), ''), a.dias, diaSP(Number.isFinite(a.agora) ? a.agora : Date.now())].join('|');
  const antigo = memo.get(assinatura);
  if (antigo) return antigo;
  const r = calcular(a);
  if (memo.size > 20) memo.delete(memo.keys().next().value);
  memo.set(assinatura, r);
  return r;
}

module.exports = { calcular, calcularComCache, AMOSTRA_MINIMA };
