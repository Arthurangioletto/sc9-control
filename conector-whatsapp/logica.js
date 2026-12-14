/* Conector do bot de WhatsApp: regras PURAS (sem rede, sem disco, sem Baileys), por isso testáveis sem WhatsApp.
 * Aqui ficam: horário comercial (America/Sao_Paulo), feriados, leitura das mensagens do Baileys, telefone a partir do JID (inclui o endereço "LID"),
 * limites diários, atrasos "humanos", política de reconexão e a fila de mensagens recebidas fora do horário.
 * Tudo o que reduz o risco de bloqueio do número está nas constantes e funções abaixo: só RESPONDE a quem escreveu, nunca puxa conversa,
 * ritmo lento e variável, tetos por dia, e PARA (em vez de insistir) quando o WhatsApp desconecta o aparelho. */
'use strict';

const FUSO = 'America/Sao_Paulo';
const MAX_TEXTO = 4000;

/* ---------- tempo (horário de Brasília, sem depender do fuso do servidor) ---------- */
const formatador = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
const DIAS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function partesSP(ms) {
  const o = {};
  for (const p of formatador.formatToParts(new Date(ms))) o[p.type] = p.value;
  return { dia: o.year + '-' + o.month + '-' + o.day, hh: Number(o.hour), mm: Number(o.minute), dow: DIAS[o.weekday] };
}
const numerosDoDia = (dia) => dia.split('-').map(Number);
function somaDias(dia, n) {
  const [y, m, d] = numerosDoDia(dia), t = new Date(Date.UTC(y, m - 1, d + n));
  return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0') + '-' + String(t.getUTCDate()).padStart(2, '0');
}
/* Horário de parede de São Paulo -> instante (ms). Corrige em até 3 passos, então funciona com ou sem horário de verão. */
function msDeSP(dia, hh, mm) {
  const [y, m, d] = numerosDoDia(dia), alvo = Date.UTC(y, m - 1, d, hh, mm);
  let ms = alvo;
  for (let i = 0; i < 3; i++) {
    const p = partesSP(ms), [py, pm, pd] = numerosDoDia(p.dia), visto = Date.UTC(py, pm - 1, pd, p.hh, p.mm);
    if (visto === alvo) break;
    ms += alvo - visto;
  }
  return ms;
}

/* ---------- horário comercial ---------- */
function lerHoraMinuto(txt, padrao) {
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(txt == null ? '' : txt));
  if (!m) return padrao;
  const h = Number(m[1]), mi = Number(m[2]);
  return h >= 0 && h <= 23 && mi >= 0 && mi <= 59 ? h * 60 + mi : padrao;
}
/* Padrão pedido pelo usuário: segunda a sexta, 08:00 às 17:30. Variáveis: HORARIO_INICIO, HORARIO_FIM, HORARIO_DIAS (1=segunda ... 7=domingo, ex.: 1,2,3,4,5), FERIADOS (AAAA-MM-DD separados por vírgula). */
function lerHorario(env) {
  const e = env || {};
  const dias = String(e.HORARIO_DIAS || '1,2,3,4,5').split(',').map((x) => Number(x.trim())).filter((n) => n >= 1 && n <= 7).map((n) => n % 7); // 7 (domingo) -> 0
  const feriados = new Set(String(e.FERIADOS || '').split(',').map((x) => x.trim()).filter((x) => /^\d{4}-\d{2}-\d{2}$/.test(x)));
  let ini = lerHoraMinuto(e.HORARIO_INICIO, 8 * 60), fim = lerHoraMinuto(e.HORARIO_FIM, 17 * 60 + 30);
  if (fim <= ini) { ini = 8 * 60; fim = 17 * 60 + 30; }
  return { dias: dias.length ? dias : [1, 2, 3, 4, 5], feriados, ini, fim };
}
const diaUtil = (dia, dow, h) => h.dias.includes(dow) && !h.feriados.has(dia);
function aberto(ms, h) {
  const p = partesSP(ms), min = p.hh * 60 + p.mm;
  return diaUtil(p.dia, p.dow, h) && min >= h.ini && min < h.fim;
}
/* Próximo instante de abertura (se já está aberto, devolve o próprio ms). */
function proximaAbertura(ms, h) {
  if (aberto(ms, h)) return ms;
  const p = partesSP(ms);
  for (let i = 0; i <= 21; i++) {
    const dia = somaDias(p.dia, i), dow = partesSP(msDeSP(dia, 12, 0)).dow;
    if (!diaUtil(dia, dow, h)) continue;
    const abre = msDeSP(dia, Math.floor(h.ini / 60), h.ini % 60);
    if (abre > ms) return abre;
  }
  return ms + 24 * 3600e3; // calendário sem nenhum dia útil: tenta de novo amanhã
}

/* ---------- JID e telefone ---------- */
const ehConversaIndividual = (jid) => typeof jid === 'string' && (/@s\.whatsapp\.net$/.test(jid) || /@lid$/.test(jid));
function telefoneDoJid(jid) {
  const m = /^(\d{8,15})(?::\d+)?@s\.whatsapp\.net$/.exec(String(jid || ''));
  return m ? m[1] : '';
}
/* O WhatsApp passou a entregar alguns contatos como "LID" (identificador sem telefone); nesse caso o telefone vem em remoteJidAlt. */
function telefoneDaChave(key) {
  const k = key || {};
  return telefoneDoJid(k.remoteJidAlt) || telefoneDoJid(k.remoteJid);
}

/* ---------- leitura da mensagem do Baileys ---------- */
function desembrulhar(m) {
  let x = m || {};
  for (let i = 0; i < 5; i++) {
    const w = x.ephemeralMessage || x.viewOnceMessage || x.viewOnceMessageV2 || x.viewOnceMessageV2Extension || x.documentWithCaptionMessage || x.editedMessage;
    if (w && w.message) { x = w.message; continue; }
    break;
  }
  return x;
}
const str = (v) => (typeof v === 'string' ? v : '');
/* Devolve { tipo, texto } ou null para o que deve ser ignorado (protocolo, chaves, reações, etc.). Imagem/documento/vídeo entram pela legenda e pelo nome do arquivo ("PV_370142.pdf"). */
function lerMensagem(m) {
  const x = desembrulhar(m);
  if (!x || typeof x !== 'object') return null;
  if (x.conversation) return { tipo: 'text', texto: str(x.conversation).slice(0, MAX_TEXTO) };
  if (x.extendedTextMessage) return { tipo: 'text', texto: str(x.extendedTextMessage.text).slice(0, MAX_TEXTO) };
  const comLegenda = (campo, tipo) => (x[campo] ? { tipo, texto: [str(x[campo].caption), str(x[campo].fileName)].filter(Boolean).join(' ').slice(0, MAX_TEXTO) } : null);
  return comLegenda('imageMessage', 'image') || comLegenda('videoMessage', 'video') || comLegenda('documentMessage', 'document')
    || (x.audioMessage ? { tipo: 'audio', texto: '' } : null) || (x.stickerMessage ? { tipo: 'sticker', texto: '' } : null)
    || (x.locationMessage ? { tipo: 'location', texto: '' } : null) || (x.contactMessage || x.contactsArrayMessage ? { tipo: 'contacts', texto: '' } : null)
    || null; // reactionMessage, protocolMessage, senderKeyDistributionMessage etc.: não são perguntas
}
const MIMES_IMAGEM = new Set(['image/jpeg', 'image/png', 'image/webp']);
function segundosDaMensagem(ts) {
  if (ts && typeof ts === 'object' && typeof ts.toNumber === 'function') return ts.toNumber(); // Long do protobuf
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/* ---------- ritmo "humano" (rnd = função que devolve 0..1; injetável nos testes) ---------- */
const limitar = (v, a, b) => Math.min(b, Math.max(a, v));
const atrasoAntesDeResponder = (rnd) => Math.round(2500 + rnd() * 5000);            // 2,5 a 7,5 s antes de começar a "digitar"
const atrasoDigitando = (texto, rnd) => Math.round(limitar(String(texto || '').length * 45 + 800 + rnd() * 1500, 1800, 10000)); // proporcional ao tamanho
const intervaloEntreEnvios = (rnd) => Math.round(6000 + rnd() * 6000);              // nunca duas mensagens com menos de 6 s de intervalo no número todo

/* ---------- tetos diários (disjuntor: se estourar, para de responder até o dia seguinte) ---------- */
const LIMITES_PADRAO = { porDia: 250, porContatoDia: 15, idadeMaximaH: 72, proativoContatoDia: 6, janelaProativoH: 24 }; // proativo = aviso de etapa / resposta da equipe: no máximo 6 por contato por dia e só a quem falou com o bot nas últimas 24 h
function lerLimites(env) {
  const e = env || {}, n = (v, p) => { const x = Number(v); return Number.isFinite(x) && x > 0 ? Math.floor(x) : p; };
  return { porDia: n(e.LIMITE_ENVIOS_DIA, LIMITES_PADRAO.porDia), porContatoDia: n(e.LIMITE_ENVIOS_CONTATO_DIA, LIMITES_PADRAO.porContatoDia), idadeMaximaH: n(e.IDADE_MAXIMA_HORAS, LIMITES_PADRAO.idadeMaximaH), proativoContatoDia: n(e.LIMITE_PROATIVO_CONTATO_DIA, LIMITES_PADRAO.proativoContatoDia), janelaProativoH: n(e.JANELA_PROATIVO_HORAS, LIMITES_PADRAO.janelaProativoH) };
}
const estadoNovo = (dia) => ({ dia, total: 0, porContato: {} });
function estadoDoDia(estado, dia) { return estado && estado.dia === dia ? estado : estadoNovo(dia); }
function podeEnviar(estado, contato, dia, lim, proativo) {
  const e = estadoDoDia(estado, dia);
  if (e.total >= lim.porDia) return { ok: false, motivo: 'teto diário de envios atingido' };
  if ((e.porContato[contato] || 0) >= lim.porContatoDia) return { ok: false, motivo: 'teto diário deste contato atingido' };
  if (proativo && ((e.proativos || {})[contato] || 0) >= (lim.proativoContatoDia || LIMITES_PADRAO.proativoContatoDia)) return { ok: false, motivo: 'teto diário de avisos proativos deste contato atingido' };
  return { ok: true };
}
function contarEnvio(estado, contato, dia, proativo) {
  const e = estadoDoDia(estado, dia), porContato = Object.assign({}, e.porContato), proativos = Object.assign({}, e.proativos);
  porContato[contato] = (porContato[contato] || 0) + 1;
  if (proativo) proativos[contato] = (proativos[contato] || 0) + 1;
  return { dia, total: e.total + 1, porContato, proativos };
}
/* Aviso que o bot começa sozinho (etapa do pedido, resposta da equipe) só vai a quem falou com ele nas últimas 24 h (janela de atendimento do WhatsApp). */
const dentroDaJanela = (ultimaEntrada, agora, lim) => Number(ultimaEntrada) > 0 && agora - Number(ultimaEntrada) <= (lim.janelaProativoH || 24) * 3600e3;
/* Espera aleatória antes de esvaziar a fila quando o atendimento abre (3 a 12 min): evita uma rajada exatamente às 08:00. */
const esperaAbertura = (rnd) => Math.round(3 * 60e3 + rnd() * 9 * 60e3);

/* ---------- reconexão: PARAR em vez de insistir quando o WhatsApp derruba o aparelho ---------- */
const MOTIVOS_PARADA = {
  401: 'O aparelho foi desconectado (saiu de "Aparelhos conectados" ou a sessão foi encerrada). Escaneie o QR de novo; não vou reconectar sozinho.',
  500: 'A sessão do WhatsApp ficou inválida (sessão corrompida). Escaneie o QR de novo; não vou insistir.',
  403: 'O WhatsApp recusou a conexão (possível restrição do número). Parei de propósito: não tente de novo antes de verificar o número no celular.',
  411: 'Versão incompatível com o app do celular. Atualize o WhatsApp Business e o conector.',
  440: 'Outra instância assumiu a sessão (conexão substituída). Parei para não brigar pela conexão.',
};
/* tentativas = falhas seguidas SEM uma conexão estável (a conexão só conta como boa depois de ESTAVEL_MS aberta). rnd = função 0..1 (jitter). */
const ESTAVEL_MS = 2 * 60e3, MAX_REINICIOS_515 = 3;
function decidirReconexao(codigo, tentativas, rnd) {
  const c = Number(codigo), r = typeof rnd === 'function' ? rnd : Math.random, jitter = (ms) => Math.round(ms * (0.8 + r() * 0.4));
  if (MOTIVOS_PARADA[c]) return { acao: 'parar', motivo: MOTIVOS_PARADA[c] };
  const n = Math.max(0, Number(tentativas) || 0);
  if (c === 515) { // reinício normal logo depois do pareamento; se repetir sem a conexão ficar estável, é laço: para
    if (n >= MAX_REINICIOS_515) return { acao: 'parar', motivo: 'O WhatsApp pediu reinício várias vezes seguidas (' + n + '). Parei para não ficar em laço de conexão.' };
    return { acao: 'reconectar', esperaMs: jitter(3000 * Math.pow(2, n)), motivo: 'reinício pedido pelo WhatsApp (normal após o pareamento)' };
  }
  if (n >= 12) return { acao: 'parar', motivo: 'Muitas falhas seguidas de conexão (' + n + '). Parei; verifique a rede e o celular.' };
  return { acao: 'reconectar', esperaMs: jitter(Math.min(300000, 5000 * Math.pow(2, n))), motivo: 'conexão perdida (código ' + (c || '?') + ')' };
}

/* ---------- fila das mensagens recebidas fora do horário (processadas na próxima abertura) ---------- */
const MAX_FILA = 500;
function enfileirar(fila, msg) {
  const f = Array.isArray(fila) ? fila : [];
  if (!msg || !msg.id || f.some((x) => x.id === msg.id)) return f;
  const nova = f.concat([msg]);
  return nova.length > MAX_FILA ? nova.slice(nova.length - MAX_FILA) : nova;
}
/* Quem o SC9 ainda não reconheceu como cadastrado pode ter no máximo 3 mensagens na fila (um estranho não enche a fila de 500 e empurra as das vendedoras). */
const MAX_FILA_DESCONHECIDO = 3;
const filaCheia = (fila, telefone, conhecido) => !conhecido && (Array.isArray(fila) ? fila : []).filter((x) => x.telefone === telefone).length >= MAX_FILA_DESCONHECIDO;
const retirar = (fila, id) => (Array.isArray(fila) ? fila.filter((x) => x.id !== id) : []);

/* ---------- mensagem de ausência (uma por contato por janela fechada) ---------- */
const TEXTO_AUSENCIA_PADRAO = 'Oi! Recebi sua mensagem. Nosso atendimento é de segunda a sexta, das 8h às 17h30. Assim que abrirmos eu verifico e te respondo por aqui.';
const chaveJanelaFechada = (ms, h) => String(proximaAbertura(ms, h));

module.exports = {
  FUSO, MAX_TEXTO, MAX_FILA, LIMITES_PADRAO, TEXTO_AUSENCIA_PADRAO,
  partesSP, somaDias, msDeSP, lerHorario, aberto, proximaAbertura, chaveJanelaFechada,
  ehConversaIndividual, telefoneDoJid, telefoneDaChave, desembrulhar, lerMensagem, segundosDaMensagem, MIMES_IMAGEM,
  atrasoAntesDeResponder, atrasoDigitando, intervaloEntreEnvios,
  lerLimites, estadoNovo, estadoDoDia, podeEnviar, contarEnvio, decidirReconexao, dentroDaJanela, esperaAbertura, ESTAVEL_MS,
  enfileirar, retirar, filaCheia,
};
