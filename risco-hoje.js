/* "Em risco hoje": pedidos que, pela etapa e pela hora, podem não cumprir o corte de saída do dia (sair p/ Expedição).
 * Função pura (sem disco nem rede). As REGRAS DE CORTE são as que já existem no código (pedidos-fixados.js, `limiteDaTransportadora`):
 * Retira 02, 03 e 04 até 16h; Brasil e São Paulo até 17h, em dias úteis (hora de Brasília). Transportadora sem regra NÃO recebe corte inventado:
 * entra só na contagem "sem regra de corte". Só Cambuci (é onde a Saída p/ Expedição e a Entrega são registradas).
 * Níveis (mesmos limiares do alarme dos pedidos fixados): perdeu (passou do corte), urgente (até 30 min), atenção (até 2 h, ou etapa parada acima do SLA). */
'use strict';
const PF = require('./pedidos-fixados.js');

const env = (typeof process !== 'undefined' && process.env) || {};
// SLA por etapa (horas): os mesmos do dashboard ao vivo do servidor (variáveis SLA_*_HORAS).
const SLA = { separarH: Number(env.SLA_SEPARAR_HORAS) || 4, conferirH: Number(env.SLA_CONFERIR_HORAS) || 2, expedicaoH: Number(env.SLA_EXPEDICAO_HORAS) || 1 };
const MIN_URGENTE = 30, MIN_ATENCAO = 120; // iguais aos de pedidos-fixados.js
const MAX_ITENS = 60;
const REGRAS = [{ nome: 'Retira 02, 03 e 04', limite: 16 }, { nome: 'Brasil e São Paulo', limite: 17 }]; // só para mostrar na tela; a regra de verdade é PF.limiteDaTransportadora

const CAUSA = {
  a_separar: 'Ainda não começou a separar', em_separacao: 'Em separação', a_conferir: 'Separação registrada, falta conferir e descer para a expedição',
  aguardando_expedicao: 'Ainda não desceu para a expedição (conferência registrada)'
};
const CAUSA_CURTA = { a_separar: 'falta separar', em_separacao: 'está em separação', a_conferir: 'falta conferir e descer para a expedição', aguardando_expedicao: 'ainda não desceu para a expedição' };
const PESO = { perdeu: 0, urgente: 1, atencao: 2, ok: 3 };

const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 60);
const iso = (v) => { if (!v) return ''; const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); };
const horasDesde = (desde, agora) => { const t = Date.parse(iso(desde)); return Number.isNaN(t) ? null : Math.max(0, (agora.getTime() - t) / 36e5); };
const faltam = (m) => (m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') + ' min' : '') : m + ' min');
const somaDias = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const ehUtil = (dia) => { const w = new Date(dia + 'T12:00:00Z').getUTCDay(); return w !== 0 && w !== 6; };
function diaUtilAnterior(dia) { let d = somaDias(dia, -1); while (!ehUtil(d)) d = somaDias(d, -1); return d; }
const FMT_DIA = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }); // um formatador só para todos os pedidos
const diaSP = (v) => { const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? '' : FMT_DIA.format(d); };

// Etapa do pedido para o corte (a mesma ideia de classificarEtapa do servidor). null = já cumpriu (saiu p/ Expedição ou despachado).
function etapaDaOrdem(o, saidaIso) {
  if (!o) return null;
  if (o.status === 'Enviado' || saidaIso) return null;
  if (!iso(o.pickEnd)) return iso(o.pickStart) ? 'em_separacao' : 'a_separar';
  if (!iso(o.confEnd)) return 'a_conferir';
  return 'aguardando_expedicao';
}
// desde quando está parado na etapa
const desdeDaEtapa = (cod, o) => (cod === 'a_separar' ? iso(o.dtLiberacaoHora) || iso(o.dt) : cod === 'em_separacao' ? iso(o.pickStart) : cod === 'a_conferir' ? iso(o.pickEnd) : iso(o.confEnd));

/* Núcleo: { etapa, desde, transportadora, agora, sla } -> { situacao, ... }.
 * situacao: 'sem_regra' | 'fim_de_semana' | 'perdeu' | 'urgente' | 'atencao' | 'ok'. */
function avaliarEtapa({ etapa, desde, transportadora, agora, sla } = {}) {
  const quando = agora instanceof Date ? agora : new Date();
  const limite = PF.limiteDaTransportadora(transportadora);
  if (!limite) return { situacao: 'sem_regra', limite: null };
  const rel = PF.relogio(quando);
  if (!rel || !rel.util) return { situacao: 'fim_de_semana', limite };
  const minutos = limite * 60 - rel.min, s = Object.assign({}, SLA, sla || {});
  const parado = horasDesde(desde, quando);
  const sla_h = etapa === 'a_separar' || etapa === 'em_separacao' ? s.separarH : etapa === 'a_conferir' ? s.conferirH : s.expedicaoH;
  const acimaDoSla = parado != null && parado > sla_h;
  const causa = CAUSA[etapa] || '';
  let situacao = minutos < 0 ? 'perdeu' : minutos <= MIN_URGENTE ? 'urgente' : minutos <= MIN_ATENCAO || acimaDoSla ? 'atencao' : 'ok';
  const base = { situacao, limite, minutos, etapa, causa, paradoHoras: parado == null ? null : Math.round(parado * 10) / 10, acimaDoSla };
  if (situacao === 'perdeu') base.texto = 'Passou do corte das ' + limite + 'h e ainda não saiu p/ Expedição';
  else base.texto = 'Faltam ' + faltam(minutos) + ' para o corte das ' + limite + 'h' + (acimaDoSla && minutos > MIN_ATENCAO ? ' (etapa parada acima do prazo)' : '');
  // aviso curto para a vendedora (só nos três níveis de risco)
  if (situacao === 'perdeu') base.aviso = 'Passou do corte das ' + limite + 'h de hoje e o pedido ainda não saiu para a expedição. Se for urgente, peça prioridade.';
  else if (situacao !== 'ok') base.aviso = 'Pode não sair hoje: ' + (CAUSA_CURTA[etapa] || 'ainda em andamento') + '. Corte das ' + limite + 'h (faltam ' + faltam(minutos) + ').';
  return base;
}

// Escopo: liberado de ontem útil em diante (inclui o fim de semana quando hoje é segunda: pedido de sexta, sábado ou domingo) e até hoje.
const dentroDoEscopo = (liberadoDia, hoje) => Boolean(liberadoDia) && Boolean(hoje) && liberadoDia >= diaUtilAnterior(hoje) && liberadoDia <= hoje;

/* Lista do painel. orders = pedidos do Cambuci (base do dashboard); saidas = Map/objeto pedido -> ISO do 1º registro na Saída p/ Expedição;
 * nomeTransportadora(o) -> nome. Devolve contagens, os de maior risco (até MAX_ITENS) e quantos pedidos não têm regra de corte. */
function calcular({ orders, saidas, nomeTransportadora, agora, sla, max } = {}) {
  const quando = agora instanceof Date ? agora : new Date();
  const rel = PF.relogio(quando), hoje = rel ? rel.dia : '';
  const saida = (p) => (saidas && typeof saidas.get === 'function' ? saidas.get(p) : saidas ? saidas[p] : '') || '';
  const resumo = { total: 0, perdeu: 0, urgente: 0, atencao: 0, ok: 0, semRegra: 0, antigos: 0 };
  const itens = [], semRegra = new Map();
  for (const o of Array.isArray(orders) ? orders : []) {
    if (!o) continue;
    const pedido = PF.numero(o.pedido) || String(o.pedido || '');
    const cod = etapaDaOrdem(o, saida(o.pedido) || saida(pedido));
    if (!cod) continue;
    const liberadoDia = diaSP(o.dtLiberacaoHora || o.dt);
    if (!liberadoDia) continue; // sem data de liberação não dá para dizer se é de hoje
    if (!dentroDoEscopo(liberadoDia, hoje)) { resumo.antigos++; continue; }
    const nome = texto(nomeTransportadora ? nomeTransportadora(o) : o.transportadora, 40) || 'Sem transportadora definida';
    const a = avaliarEtapa({ etapa: cod, desde: desdeDaEtapa(cod, o), transportadora: nome, agora: quando, sla });
    if (a.situacao === 'sem_regra') { resumo.semRegra++; semRegra.set(nome, (semRegra.get(nome) || 0) + 1); continue; }
    if (a.situacao === 'fim_de_semana') continue;
    resumo.total++; resumo[a.situacao]++;
    if (a.situacao !== 'ok') itens.push({ pedido, cliente: texto(o.nome, 60), transportadora: nome, limite: a.limite, minutos: a.minutos, nivel: a.situacao, etapa: a.etapa, causa: a.causa, paradoHoras: a.paradoHoras, texto: a.texto, liberadoEm: iso(o.dtLiberacaoHora || o.dt), desdeEm: desdeDaEtapa(cod, o), corteEm: new Date(Math.floor(quando.getTime() / 60000) * 60000 + a.minutos * 60000).toISOString() });
  }
  itens.sort((x, y) => (PESO[x.nivel] - PESO[y.nivel]) || (x.minutos - y.minutos) || (x.pedido < y.pedido ? -1 : 1));
  const limiteLista = Math.max(1, Math.min(MAX_ITENS, Math.floor(Number(max)) || MAX_ITENS));
  return {
    geradoEm: quando.toISOString(), dia: hoje, diaUtil: Boolean(rel && rel.util), regras: REGRAS,
    resumo, emRisco: resumo.perdeu + resumo.urgente + resumo.atencao, itens: itens.slice(0, limiteLista), maisItens: Math.max(0, itens.length - limiteLista),
    semRegra: [...semRegra].map(([transportadora, total]) => ({ transportadora, total })).sort((a, b) => b.total - a.total || a.transportadora.localeCompare(b.transportadora)).slice(0, 8)
  };
}

module.exports = { avaliarEtapa, calcular, etapaDaOrdem, desdeDaEtapa, dentroDoEscopo, diaUtilAnterior, SLA, REGRAS, CAUSA, MIN_URGENTE, MIN_ATENCAO, MAX_ITENS };
