"use strict";
// KPIs do Monitor ao vivo (Separadas / Conferidas / Expedidas de HOJE, comparação com ONTEM até a mesma hora, funil e ritmo por hora).
// Tudo em horário de São Paulo (nunca o fuso do servidor: o Render roda em UTC). Sem Date por pedido, sem Intl por pedido:
// os limites do dia (meia-noite de SP) são calculados UMA vez; cada marco (fim de separação, de conferência, expedição) vira
// um número (Date.parse) e cai num balde por aritmética. Sem cópias dos pedidos: o servidor chama marcar() dentro do laço que já existe.
const TZ = "America/Sao_Paulo";
const FMT_PARTES = new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
const HORA_MS = 3600000;
const SEPARADAS = 0, CONFERIDAS = 1, EXPEDIDAS = 2;
const NOMES = ["separadas", "conferidas", "expedidas"];

// "AAAA-MM-DD" (dia de SP) -> instante (ms) da meia-noite desse dia em SP
function inicioDiaSP(dia) {
  const [y, m, d] = dia.split("-").map(Number);
  const meioDiaUTC = Date.UTC(y, m - 1, d, 12);
  const p = {}; for (const x of FMT_PARTES.formatToParts(new Date(meioDiaUTC))) p[x.type] = x.value;
  const offset = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - meioDiaUTC; // SP - UTC (negativo)
  return Date.UTC(y, m - 1, d) - offset;
}
const somaDias = (dia, n) => new Date(Date.parse(dia + "T12:00:00Z") + n * 86400000).toISOString().slice(0, 10); // só aritmética de calendário
const zeros = () => new Array(24).fill(0);

// hoje = "AAAA-MM-DD" de SP (diaSP()); agora = ms
function criar(hoje, agora) {
  const ontem = somaDias(hoje, -1), amanha = somaDias(hoje, 1);
  const iniHoje = inicioDiaSP(hoje), iniOntem = inicioDiaSP(ontem), fimHoje = inicioDiaSP(amanha);
  const horaAtual = Math.min(23, Math.max(0, Math.floor((agora - iniHoje) / HORA_MS)));
  const novo = () => [0, 1, 2].map(() => ({ pecas: 0, pedidos: 0, hp: zeros(), hd: zeros() }));
  return {
    hoje, ontem, agora, iniHoje, iniOntem, fimHoje, horaAtual,
    corteOntem: iniOntem + (agora - iniHoje), // "ontem até a mesma hora": mesmo tempo decorrido desde a meia-noite
    h: novo(), o: novo(), oAte: [0, 1, 2].map(() => ({ pecas: 0, pedidos: 0 })),
    funil: { aSeparar: 0, emSeparacao: 0, aConferir: 0, aguardandoExpedicao: 0, expedidas: 0 },
    funilPecas: { aSeparar: 0, emSeparacao: 0, aConferir: 0, aguardandoExpedicao: 0, expedidas: 0 },
  };
}
// Registra um marco (ISO string ou ms) de um tipo (SEPARADAS/CONFERIDAS/EXPEDIDAS) com a quantidade de peças do pedido.
function marcar(k, tipo, valor, qt) {
  const ms = typeof valor === "number" ? valor : Date.parse(valor);
  if (!(ms >= k.iniOntem) || ms >= k.fimHoje) return; // NaN, antes de ontem ou depois de hoje: fora
  qt = qt > 0 ? qt : 0;
  if (ms >= k.iniHoje) {
    const b = k.h[tipo], hr = Math.min(23, Math.floor((ms - k.iniHoje) / HORA_MS));
    b.pecas += qt; b.pedidos++; b.hp[hr] += qt; b.hd[hr]++;
  } else {
    const b = k.o[tipo], hr = Math.min(23, Math.floor((ms - k.iniOntem) / HORA_MS));
    b.pecas += qt; b.pedidos++; b.hp[hr] += qt; b.hd[hr]++;
    if (ms <= k.corteOntem) { const a = k.oAte[tipo]; a.pecas += qt; a.pedidos++; }
  }
}
// etapa (classificarEtapa) -> funil. "expedido" só entra se foi expedido HOJE (quem chama decide: passa expedidoHoje).
function funil(k, etapa, qt, expedidoHoje) {
  let c;
  switch (etapa) {
    case "a_separar": c = "aSeparar"; break;
    case "em_separacao": c = "emSeparacao"; break;
    case "a_conferir": c = "aConferir"; break;
    case "aguardando_expedicao": case "aguardando_faturamento": case "aguardando_coleta": c = "aguardandoExpedicao"; break;
    case "expedido": if (!expedidoHoje) return; c = "expedidas"; break;
    default: return;
  }
  k.funil[c]++; k.funilPecas[c] += qt > 0 ? qt : 0;
}

// ---- ontem: pedidos (marcos) x histórico por hora gravado ----
const soma = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
// acumulado do histórico por hora até o instante corrente: horas cheias + fração da hora atual (distribuição uniforme dentro da hora)
function acumuladoHistorico(arr, k) {
  const frac = Math.min(1, Math.max(0, ((k.agora - k.iniHoje) - k.horaAtual * HORA_MS) / HORA_MS));
  let s = 0; for (let i = 0; i < k.horaAtual; i++) s += arr[i] || 0;
  return Math.round(s + (arr[k.horaAtual] || 0) * frac);
}
const arr24 = (a) => Array.isArray(a) && a.length === 24 && a.every(Number.isFinite);
// compacta o que vai para o histórico diário (poucas centenas de bytes): { p: {s,c,e} peças por hora, d: {s,c,e} pedidos por hora }
function paraHistorico(k) {
  return { p: { s: k.h[0].hp, c: k.h[1].hp, e: k.h[2].hp }, d: { s: k.h[0].hd, c: k.h[1].hd, e: k.h[2].hd } };
}
// Resultado final (o que vai no JSON). histOntem = registro de ontem do histórico (pode ter .k, ou só os totais antigos), ou null.
function resultado(k, histOntem) {
  const hk = histOntem && histOntem.k && histOntem.k.p && histOntem.k.d ? histOntem.k : null;
  const letras = ["s", "c", "e"];
  const out = { dia: k.hoje, ontemDia: k.ontem, agora: k.agora, horaAtual: k.horaAtual, ontemFonte: {}, porHora: {}, porHoraPedidos: {}, ontemPorHora: {}, ontemPorHoraPedidos: {} };
  // totais antigos do histórico (anteriores ao acumulado por hora): só o que já existia
  const antigo = histOntem ? [
    null, // separadas: não havia
    { pecas: histOntem.pecasHoje, pedidos: histOntem.pedidosHoje },
    { pecas: histOntem.pecasExpedidasHoje, pedidos: null },
  ] : [null, null, null];
  for (let t = 0; t < 3; t++) {
    const nome = NOMES[t], L = letras[t], h = k.h[t], o = k.o[t];
    const hist = hk && arr24(hk.p[L]) && arr24(hk.d[L]) ? { p: hk.p[L], d: hk.d[L] } : null;
    // duas fontes, ambas limites inferiores do que aconteceu ontem: os marcos dos pedidos de hoje (minuto a minuto) e o acumulado por hora gravado ontem; vale a maior
    let fonte = null, ate = null, total = null, ontemP = o.hp, ontemD = o.hd;
    if (o.pecas > 0 || o.pedidos > 0) { fonte = "pedidos"; ate = k.oAte[t]; total = { pecas: o.pecas, pedidos: o.pedidos }; }
    if (hist && soma(hist.p) > o.pecas) {
      fonte = "historico"; ontemP = hist.p; ontemD = hist.d;
      ate = { pecas: acumuladoHistorico(hist.p, k), pedidos: acumuladoHistorico(hist.d, k) };
      total = { pecas: soma(hist.p), pedidos: soma(hist.d) };
    }
    const a = antigo[t]; // histórico antigo só com totais: melhora o "ontem total", mas não dá para saber "até a mesma hora"
    if (a && Number.isFinite(a.pecas) && a.pecas > (total ? total.pecas : 0)) {
      total = { pecas: a.pecas, pedidos: Number.isFinite(a.pedidos) ? a.pedidos : null }; ate = null; fonte = "historico-total";
    }
    out[nome] = { pecas: h.pecas, pedidos: h.pedidos, ontemAteAgora: ate, ontemTotal: total };
    out.ontemFonte[nome] = fonte;
    out.porHora[nome] = h.hp; out.porHoraPedidos[nome] = h.hd;
    out.ontemPorHora[nome] = ontemP; out.ontemPorHoraPedidos[nome] = ontemD;
  }
  const f = k.funil, fp = k.funilPecas;
  const liberadas = f.aSeparar + f.emSeparacao + f.aConferir + f.aguardandoExpedicao + f.expedidas;
  out.funil = { liberadas, ...f, pecas: { liberadas: fp.aSeparar + fp.emSeparacao + fp.aConferir + fp.aguardandoExpedicao + fp.expedidas, ...fp } };
  return out;
}
module.exports = { criar, marcar, funil, resultado, paraHistorico, inicioDiaSP, somaDias, SEPARADAS, CONFERIDAS, EXPEDIDAS };
