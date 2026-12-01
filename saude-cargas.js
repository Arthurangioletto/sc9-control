/* "Saúde das cargas": quando cada base foi carregada pela última vez e se já está velha demais.
 * Função pura. As bases chegam juntas no mesmo salvamento do SC9 (uma carga só), mas nem toda carga leva todas (ex.: sem a aba SF2);
 * por isso o servidor guarda, em `cargas-meta.json`, a hora da última carga QUE TROUXE cada base. Sem esse registro (primeiro uso), vale a hora da carga
 * atual para as bases que ela contém (marcado como "estimado").
 * A idade é contada em HORAS ÚTEIS (seg a sex, das 7h às 19h, Brasília): noite e fim de semana não envelhecem a base, então não geram alerta falso.
 * Feriados não são considerados (limitação conhecida). OS LIMIARES ABAIXO SÃO PROVISÓRIOS: ajuste conforme as janelas de carga reais da equipe. */
'use strict';

const FUSO = 'America/Sao_Paulo';
const JANELA_UTIL = { inicioH: 7, fimH: 19 };
// atencaoH / atrasadaH: horas úteis sem carga para o aviso amarelo / vermelho.
const BASES = [
  { id: 'sc9', nome: 'SC9 (pedidos liberados)', impacto: 'etapas, atrasos e saída dos pedidos', atencaoH: 4, atrasadaH: 8 },
  { id: 'sc5', nome: 'SC5 (transportadora do pedido)', impacto: 'a transportadora e o corte de cada pedido', atencaoH: 4, atrasadaH: 8 },
  { id: 'sf2', nome: 'SF2 (notas fiscais)', impacto: 'NF e faturamento', atencaoH: 4, atrasadaH: 8 },
  { id: 'entrega', nome: 'Entrega (despachos)', impacto: 'o que já foi despachado', atencaoH: 4, atrasadaH: 8 },
  { id: 'saldo', nome: 'Saldo por lote (SB8)', impacto: 'saldo de estoque e produtos', atencaoH: 24, atrasadaH: 48 }
];
const ESTADO_PESO = { nunca: 3, atrasada: 3, atencao: 2, ok: 1 };

const iso = (v) => { if (!v) return ''; const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); };
const somaDias = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const FMT_DIA = new Intl.DateTimeFormat('sv-SE', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit' });
const diaSP = (ms) => FMT_DIA.format(new Date(ms));
const hh = (n) => String(n).padStart(2, '0');

// Horas úteis entre dois instantes (seg a sex, JANELA_UTIL, Brasília = UTC-3 o ano todo desde 2019).
function horasUteis(deMs, ateMs) {
  if (!Number.isFinite(deMs) || !Number.isFinite(ateMs) || ateMs <= deMs) return 0;
  let total = 0, dia = diaSP(deMs);
  const ultimo = diaSP(ateMs);
  for (let guarda = 0; dia <= ultimo && guarda < 400; guarda++, dia = somaDias(dia, 1)) {
    const w = new Date(dia + 'T12:00:00Z').getUTCDay();
    if (w === 0 || w === 6) continue;
    const ini = Date.parse(dia + 'T' + hh(JANELA_UTIL.inicioH) + ':00:00-03:00'), fim = Date.parse(dia + 'T' + hh(JANELA_UTIL.fimH) + ':00:00-03:00');
    total += Math.max(0, Math.min(ateMs, fim) - Math.max(deMs, ini));
  }
  return total / 36e5;
}
const duracaoTxt = (h) => (h < 1 ? 'menos de 1 h' : h < 48 ? Math.round(h) + ' h' : Math.round(h / 24) + ' dias');
// Texto pelo MESMO relógio do estado (horas úteis); só acrescenta o tempo corrido quando a diferença é grande (noite e fim de semana).
const duracaoUtilTxt = (util) => (util < 1 ? 'menos de 1 h útil' : util < 24 ? Math.round(util) + (Math.round(util) === 1 ? ' h útil' : ' h úteis') : Math.round(util / (JANELA_UTIL.fimH - JANELA_UTIL.inicioH)) + ' dias úteis');
const idadeTxt = (util, corrida) => duracaoUtilTxt(util) + (corrida >= util + 2 ? ' (' + duracaoTxt(corrida) + ' no relógio)' : '');

// O que a base atual (snapshot) contém, por base.
function presenteNoSnapshot(snap) {
  if (!snap || typeof snap !== 'object') return {};
  const tem = (v) => (Array.isArray(v) ? v.length > 0 : v instanceof Map ? v.size > 0 : Boolean(v));
  return { sc9: Array.isArray(snap.orders), sc5: tem(snap.sc5PorPedido), sf2: Boolean(snap.sf2Present), entrega: Boolean(snap.entregaPresent) || tem(snap.entregaInfo), saldo: tem(snap.saldoPorLote) };
}
// Quais bases uma carga que acabou de chegar contém (o servidor grava a hora só dessas).
const basesDaCarga = (payload) => Object.entries(presenteNoSnapshot(payload)).filter(([, v]) => v).map(([k]) => k);

/* meta: { bases: { sc9: { em } ... } } (ou null). Devolve { geradoEm, bases:[...], alertas:[...], pior } */
function avaliar({ meta, snapshot, agora } = {}) {
  const quando = agora instanceof Date ? agora : new Date();
  const registro = (meta && meta.bases && typeof meta.bases === 'object') ? meta.bases : {};
  const presente = presenteNoSnapshot(snapshot), savedAt = snapshot ? iso(snapshot.savedAt) : '';
  const bases = BASES.map((b) => {
    const guardado = iso(registro[b.id] && registro[b.id].em);
    const em = guardado || (presente[b.id] && savedAt ? savedAt : '');
    const estimado = Boolean(em && !guardado);
    if (!em) return { id: b.id, nome: b.nome, em: '', idadeHoras: null, idadeUtilHoras: null, estado: 'nunca', estimado: false, texto: 'Nenhuma carga registrada ainda.' };
    const ms = Date.parse(em), idade = Math.max(0, (quando.getTime() - ms) / 36e5), util = horasUteis(ms, quando.getTime());
    const estado = util >= b.atrasadaH ? 'atrasada' : util >= b.atencaoH ? 'atencao' : 'ok';
    return { id: b.id, nome: b.nome, em, idadeHoras: Math.round(idade * 10) / 10, idadeUtilHoras: Math.round(util * 10) / 10, estado, estimado,
      texto: estado === 'ok' ? 'Em dia.' : b.nome.split(' (')[0] + ' sem carga há ' + idadeTxt(util, idade) + '. Pode afetar: ' + b.impacto + '.' };
  });
  // base que nunca foi carregada (ex.: a equipe não usa SF2 ou saldo) não gera alerta eterno; só a falta do próprio SC9 conta
  const conta = (b) => b.estado !== 'ok' && (b.estado !== 'nunca' || b.id === 'sc9');
  const alertas = bases.filter(conta).sort((a, b) => ESTADO_PESO[b.estado] - ESTADO_PESO[a.estado]).map((b) => ({ id: b.id, estado: b.estado, texto: b.texto }));
  const pior = bases.filter(conta).reduce((p, b) => (ESTADO_PESO[b.estado] > ESTADO_PESO[p] ? b.estado : p), 'ok');
  return { geradoEm: quando.toISOString(), janelaUtil: JANELA_UTIL.inicioH + 'h às ' + JANELA_UTIL.fimH + 'h, seg a sex', bases, alertas, pior };
}

// Registro novo depois de uma carga: só as bases que a carga trouxe ganham a hora nova; as outras mantêm a anterior.
function registrarCarga(metaAnterior, payload, savedAt) {
  const bases = Object.assign({}, metaAnterior && metaAnterior.bases && typeof metaAnterior.bases === 'object' ? metaAnterior.bases : {});
  for (const id of basesDaCarga(payload)) bases[id] = { em: iso(savedAt) || new Date().toISOString() };
  return bases;
}

module.exports = { avaliar, registrarCarga, basesDaCarga, presenteNoSnapshot, horasUteis, BASES, JANELA_UTIL };
