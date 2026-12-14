/* Conector do bot de WhatsApp do SC9 (programa SEPARADO do servidor do SC9; o servidor continua sem nenhuma dependência).
 * Entra no WhatsApp Business do número como "aparelho vinculado" (QR ou código de pareamento), entrega cada mensagem recebida ao SC9
 * (POST /api/whatsapp/ingest) e, se o modo for "responde", envia de volta a resposta que o motor do SC9 montou.
 * AVISO: bibliotecas não oficiais violam os Termos do WhatsApp e podem levar ao bloqueio do número. Por isso o padrão é o MODO SOMBRA
 * (lê e registra na Central, não envia nada). Veja a seção "Conector de WhatsApp" do README antes de ligar o modo "responde".
 * Variáveis de ambiente: SC9_URL, WHATSAPP_INGEST_TOKEN (obrigatórias); SESSAO_DIR, MODO, PAREAMENTO_TELEFONE, ENCAMINHAR_PERMITIDOS, AUSENCIA_ATIVA, AUSENCIA_TEXTO,
 * AUSENCIA_PARA_TODOS, RESPONDER_DESCONHECIDOS, HORARIO_INICIO, HORARIO_FIM, HORARIO_DIAS, FERIADOS, LIMITE_ENVIOS_DIA, LIMITE_ENVIOS_CONTATO_DIA, IDADE_MAXIMA_HORAS. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const L = require('./logica.js');
const { criarOrquestrador } = require('./orquestrador.js');

const env = process.env;
const agoraTxt = () => new Date().toLocaleString('pt-BR', { timeZone: L.FUSO });
const log = (nivel, texto) => { (nivel === 'erro' ? console.error : console.log)('[' + agoraTxt() + '] [conector] ' + texto); };

/* ---------- configuração ---------- */
let SC9_URL = String(env.SC9_URL || '').replace(/\/+$/, '');
if (/^http:\/\//i.test(SC9_URL) && !/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(SC9_URL)) { SC9_URL = SC9_URL.replace(/^http:/i, 'https:'); console.warn('[conector] SC9_URL em http:// fora da máquina local: usando https:// (o token nunca vai sem criptografia).'); }
const TOKEN = String(env.WHATSAPP_INGEST_TOKEN || '');
const DIR = path.resolve(env.SESSAO_DIR || path.join(__dirname, 'sessao'));
const modo = String(env.MODO || 'sombra').toLowerCase() === 'responde' ? 'responde' : 'sombra';
const cfg = {
  modo, horario: L.lerHorario(env), limites: L.lerLimites(env),
  encaminharPermitidos: String(env.ENCAMINHAR_PERMITIDOS || '').split(',').map((x) => x.replace(/\D/g, '')).filter(Boolean),
  ausenciaAtiva: env.AUSENCIA_ATIVA !== '0', ausenciaTexto: String(env.AUSENCIA_TEXTO || L.TEXTO_AUSENCIA_PADRAO).slice(0, 600),
  ausenciaParaTodos: env.AUSENCIA_PARA_TODOS === '1', responderDesconhecidos: env.RESPONDER_DESCONHECIDOS === '1',
};
const telefonePareamento = String(env.PAREAMENTO_TELEFONE || '').replace(/\D/g, '');
if (!/^https?:\/\//.test(SC9_URL) || !TOKEN) { log('erro', 'Defina SC9_URL (ex.: https://seu-sc9.onrender.com) e WHATSAPP_INGEST_TOKEN (o mesmo do servidor do SC9).'); process.exit(1); }
fs.mkdirSync(DIR, { recursive: true });

/* ---------- uma instância só (duas conexões ao mesmo tempo derrubam a sessão e chamam atenção) ---------- */
const TRAVA = path.join(DIR, 'conector.lock');
function pegarTrava() {
  try { fs.writeFileSync(TRAVA, String(process.pid), { flag: 'wx' }); return; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const outro = Number(fs.readFileSync(TRAVA, 'utf8'));
  let vivo = false; try { process.kill(outro, 0); vivo = outro !== process.pid; } catch { vivo = false; }
  if (vivo) { try { vivo = /conector/.test(fs.readFileSync('/proc/' + outro + '/cmdline', 'utf8')); } catch { /* sem /proc: mantém o palpite */ } } // em outro contêiner o mesmo número de processo pode ser de outro programa
  if (vivo) { log('erro', 'Já existe outro conector rodando (pid ' + outro + '). Saindo.'); process.exit(1); }
  fs.writeFileSync(TRAVA, String(process.pid));
}
try { fs.chmodSync(DIR, 0o700); } catch { /* disco sem permissão de chmod: segue */ }
pegarTrava();
const soltarTrava = () => { try { if (fs.readFileSync(TRAVA, 'utf8') === String(process.pid)) fs.unlinkSync(TRAVA); } catch { /* já removida */ } };
process.on('exit', soltarTrava);
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { log('info', 'Encerrando (' + s + ').'); process.exit(0); });

/* ---------- armazenamento em arquivo (gravação atômica) ---------- */
const armazem = {
  async ler(nome) { try { return JSON.parse(await fs.promises.readFile(path.join(DIR, nome), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return null; throw e; } },
  async gravar(nome, obj) { const alvo = path.join(DIR, nome), tmp = alvo + '.tmp'; await fs.promises.writeFile(tmp, JSON.stringify(obj), { mode: 0o600 }); await fs.promises.rename(tmp, alvo); },
};

/* ---------- cliente do SC9 ---------- */
async function chamarSc9(corpo) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 70000);
  try {
    const r = await fetch(SC9_URL + '/api/whatsapp/ingest', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ingest-Token': TOKEN }, body: JSON.stringify(corpo), signal: ctl.signal, redirect: 'manual' }); // nunca segue redirecionamento: o token não pode ir para outro endereço
    if (r.status >= 300 && r.status < 400) return { ok: false, status: 503, dados: null }; // tratado como indisponível: a mensagem fica na fila
    let dados = null; try { dados = await r.json(); } catch { dados = null; }
    return { ok: r.ok, status: r.status, dados };
  } finally { clearTimeout(t); }
}
const sc9 = { ingest: chamarSc9, respondida: chamarSc9 };

/* ---------- WhatsApp (Baileys) ---------- */
let sock = null, parado = false, tentativas = 0, motivoParada = '', reiniciando = false, timerEstavel = null;
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
const idsDoBot = new Set(), enviandoPara = new Map(), telDoJid = new Map(); // telDoJid: jid -> telefone visto em mensagens de clientes (para reconhecer o humano quando o contato é LID sem mapeamento)
const imagens = new Map(); // id da mensagem -> { mime, b64 }: só em memória (nunca vai para o disco) e só para quem pediu leitura de imagem (LER_IMAGENS=1)
const LER_IMAGENS = env.LER_IMAGENS === '1', MAX_IMAGEM = 1.5 * 1024 * 1024;
const orq = criarOrquestrador({
  cfg, sc9, armazem, log, agora: Date.now, rnd: Math.random, esperar,
  imagemDe: (id) => imagens.get(id) || null, // fica na memória até sair da fila de 10 (a nova tentativa depois de um adiamento ainda a encontra)
  enviar: async (jid, texto) => {
    if (!sock) throw new Error('sem conexão com o WhatsApp');
    enviandoPara.set(jid, Date.now()); // o eco da nossa própria mensagem (fromMe) não pode ser tomado por um humano
    const r = await sock.sendMessage(jid, { text: texto });
    enviandoPara.set(jid, Date.now());
    if (r && r.key && r.key.id) { idsDoBot.add(r.key.id); if (idsDoBot.size > 500) idsDoBot.delete(idsDoBot.values().next().value); }
  },
  presenca: {
    digitando: async (jid) => { try { if (sock) await sock.sendPresenceUpdate('composing', jid); } catch { /* presença é só aparência */ } },
    parou: async (jid) => { try { if (sock) await sock.sendPresenceUpdate('paused', jid); } catch { /* idem */ } },
  },
});

async function telefoneDaMensagem(msg) {
  const direto = L.telefoneDaChave(msg.key), jid = msg.key && msg.key.remoteJid;
  if (direto) { if (jid) { telDoJid.set(jid, direto); if (telDoJid.size > 2000) telDoJid.delete(telDoJid.keys().next().value); } return direto; }
  if (jid && telDoJid.has(jid)) return telDoJid.get(jid);
  if (jid && /@lid$/.test(jid) && sock && sock.signalRepository && sock.signalRepository.lidMapping) { // contato "LID": tenta descobrir o telefone no mapa do Baileys
    try { return L.telefoneDoJid(await sock.signalRepository.lidMapping.getPNForLID(jid)); } catch { return ''; }
  }
  return '';
}
async function aoReceber(lote) {
  if (!lote || (lote.type !== 'notify' && lote.type !== 'append')) return; // 'append' traz o que chegou enquanto o conector estava fora (deploy/reinício): só vale se for recente; o orquestrador ainda tira repetidas e antigas
  for (const msg of lote.messages || []) {
    try {
      const k = msg && msg.key;
      if (lote.type === 'append' && !(L.segundosDaMensagem(msg && msg.messageTimestamp) * 1000 > Date.now() - 72 * 3600e3)) continue; // histórico antigo sincronizado: nunca responde
      if (k && k.fromMe && k.id && L.ehConversaIndividual(k.remoteJid)) { // fala do próprio número: se não foi o bot, é um humano da equipe na conversa
        const seg0 = L.segundosDaMensagem(msg.messageTimestamp), ms0 = seg0 ? seg0 * 1000 : Date.now();
        if (!idsDoBot.has(k.id) && Date.now() - (enviandoPara.get(k.remoteJid) || 0) > 4000 && L.lerMensagem(msg.message) && Date.now() - ms0 < 72 * 3600e3) {
          const tel0 = await telefoneDaMensagem(msg);
          if (tel0) await orq.humanoEntrou({ telefone: tel0, hora: ms0 });
        }
        continue;
      }
      if (!k || k.fromMe || !k.id || !L.ehConversaIndividual(k.remoteJid)) continue; // ignora grupos, status, listas e canais
      const lida = L.lerMensagem(msg.message);
      if (!lida) continue;
      const telefone = await telefoneDaMensagem(msg);
      if (!telefone) { log('aviso', 'Mensagem sem telefone identificável (contato LID sem mapeamento): ignorada.'); continue; }
      const seg = L.segundosDaMensagem(msg.messageTimestamp);
      if (LER_IMAGENS && lida.tipo === 'image' && !lida.texto && orq.ehConhecido(telefone)) await baixarImagem(msg, k.id); // print sem legenda: baixa para o SC9 ler (falhou? segue com o aviso de sempre)
      await orq.receber({ id: k.id, jid: k.remoteJid, telefone, nome: String(msg.pushName || '').slice(0, 60), tipo: lida.tipo, texto: lida.texto, hora: seg ? seg * 1000 : Date.now() });
    } catch (e) { log('erro', 'Erro ao tratar uma mensagem: ' + (e && e.message)); }
  }
}

async function baixarImagem(msg, id) {
  try {
    const x = L.desembrulhar(msg.message), im = x && x.imageMessage;
    if (!im || !L.MIMES_IMAGEM.has(im.mimetype) || Number(im.fileLength) > MAX_IMAGEM) return;
    const { downloadMediaMessage } = await import('@whiskeysockets/baileys');
    const buf = await Promise.race([downloadMediaMessage(msg, 'buffer', {}, { logger: require('pino')({ level: 'silent' }), reuploadRequest: sock && sock.updateMediaMessage }), esperar(15000).then(() => null)]);
    if (!buf || !buf.length || buf.length > MAX_IMAGEM) return;
    if (imagens.size >= 10) imagens.delete(imagens.keys().next().value);
    imagens.set(id, { mime: im.mimetype, b64: buf.toString('base64') });
  } catch (e) { log('aviso', 'Não consegui baixar a imagem: ' + (e && e.message)); }
}

/* Alerta no celular do dono quando o conector cai (opcional: só com NTFY_TOPIC, um nome longo e secreto de tópico no ntfy.sh). Leva só o texto abaixo: nunca mensagem, nome ou telefone. No máximo um aviso a cada 30 min. */
let ultimoAvisoDono = 0, caiuEm = 0;
async function avisarDono(texto) {
  const topico = String(process.env.NTFY_TOPIC || '').trim();
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(topico) || Date.now() - ultimoAvisoDono < 30 * 60e3) return;
  ultimoAvisoDono = Date.now();
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10000);
  try { await fetch('https://ntfy.sh/' + topico, { method: 'POST', body: String(texto).slice(0, 200), headers: { Title: 'Conector do WhatsApp', Priority: 'high' }, signal: ctl.signal }); } catch { /* sem aviso: o log continua */ } finally { clearTimeout(t); }
}
function parar(motivo) {
  parado = true; motivoParada = motivo; avisarDono('Parado: ' + String(motivo).slice(0, 120));
  log('erro', 'PARADO: ' + motivo);
  try { if (sock) sock.end(undefined); } catch { /* já fechado */ }
  sock = null;
}
function limparSessoesAntigas() { // sessões encerradas guardam chaves: não ficam mais de 7 dias no disco
  try { for (const n of fs.readdirSync(DIR)) { const m = /^auth-encerrada-(\d+)$/.exec(n); if (m && Date.now() - Number(m[1]) > 7 * 24 * 3600e3) fs.rmSync(path.join(DIR, n), { recursive: true, force: true }); } } catch (e) { log('aviso', 'Não consegui limpar sessões antigas: ' + (e && e.message)); }
}
function guardarSessaoInvalida() { // sessão encerrada pelo WhatsApp: guarda a pasta para a próxima partida pedir um QR novo
  const auth = path.join(DIR, 'auth');
  try { if (fs.existsSync(auth)) fs.renameSync(auth, path.join(DIR, 'auth-encerrada-' + Date.now())); } catch (e) { log('erro', 'Não consegui separar a sessão antiga: ' + e.message); }
}

async function conectar() {
  if (parado || reiniciando) return;
  reiniciando = true;
  try {
    const baileys = await import('@whiskeysockets/baileys');
    const makeWASocket = baileys.default || baileys.makeWASocket;
    const { useMultiFileAuthState, makeCacheableSignalKeyStore, fetchLatestBaileysVersion, Browsers, DisconnectReason } = baileys;
    const pino = require('pino')({ level: 'warn' });
    const { state, saveCreds } = await useMultiFileAuthState(path.join(DIR, 'auth'));
    const { version } = await fetchLatestBaileysVersion();
    sock = makeWASocket({
      version, logger: pino, browser: telefonePareamento ? Browsers.macOS('Chrome') : Browsers.macOS('Desktop'), // o código de pareamento só funciona se o aparelho se identificar como um navegador conhecido
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, pino) },
      markOnlineOnConnect: false, syncFullHistory: false, // (não desligar a sincronização inicial: o Baileys precisa dela para mapear contatos LID; o histórico chega por outro evento e nunca é respondido)
      generateHighQualityLinkPreview: false, getMessage: async () => undefined,
    });
    sock.ev.on('creds.update', saveCreds);
    sock.ev.on('messages.upsert', aoReceber);
    let pediuCodigo = false;
    sock.ev.on('connection.update', (u) => {
      if (u.qr && telefonePareamento && !state.creds.registered && !pediuCodigo) {
        pediuCodigo = true;
        sock.requestPairingCode(telefonePareamento).then((codigo) => log('info', 'CÓDIGO DE PAREAMENTO: ' + codigo + '  (no celular: WhatsApp Business > Configurações > Aparelhos conectados > Conectar um aparelho > Conectar com número de telefone)')).catch((e) => log('erro', 'Não consegui gerar o código de pareamento: ' + e.message));
      }
      if (u.qr && !telefonePareamento) { log('info', 'Escaneie este QR no celular (WhatsApp Business > Configurações > Aparelhos conectados > Conectar um aparelho):'); require('qrcode-terminal').generate(u.qr, { small: true }); }
      if (u.connection === 'open') { orq.reconectou(); clearTimeout(timerEstavel); timerEstavel = setTimeout(() => { tentativas = 0; }, L.ESTAVEL_MS); caiuEm = 0; log('info', 'Conectado ao WhatsApp. Modo: ' + modo.toUpperCase() + (modo === 'sombra' ? ' (não envia nada).' : ' (responde).')); }
      if (u.connection === 'close') {
        const codigo = u.lastDisconnect && u.lastDisconnect.error && u.lastDisconnect.error.output ? u.lastDisconnect.error.output.statusCode : 0;
        sock = null; clearTimeout(timerEstavel); if (!caiuEm) caiuEm = Date.now();
        const dec = L.decidirReconexao(codigo, tentativas, Math.random);
        if (dec.acao === 'parar') { if (codigo === DisconnectReason.loggedOut) guardarSessaoInvalida(); parar(dec.motivo); return; }
        tentativas += 1; log('aviso', 'Reconectando em ' + Math.round(dec.esperaMs / 1000) + ' s — ' + dec.motivo);
        setTimeout(conectar, dec.esperaMs);
      }
    });
  } catch (e) {
    log('erro', 'Falha ao iniciar a conexão: ' + (e && e.message));
    const dec = L.decidirReconexao(0, tentativas, Math.random); tentativas += 1;
    if (dec.acao === 'parar') parar(dec.motivo); else setTimeout(conectar, dec.esperaMs);
  } finally { reiniciando = false; }
}

/* ---------- partida ---------- */
log('info', 'Iniciando. Modo ' + modo.toUpperCase() + ' · horário ' + String(Math.floor(cfg.horario.ini / 60)).padStart(2, '0') + ':' + String(cfg.horario.ini % 60).padStart(2, '0') + '–' + String(Math.floor(cfg.horario.fim / 60)).padStart(2, '0') + ':' + String(cfg.horario.fim % 60).padStart(2, '0') + ' (Brasília) · tetos ' + cfg.limites.porDia + '/dia, ' + cfg.limites.porContatoDia + '/contato.');
limparSessoesAntigas();
orq.carregar().then(() => conectar());
setInterval(() => { orq.tick().catch((e) => log('erro', 'tick: ' + (e && e.message))); }, 60000).unref();
setInterval(() => { if (caiuEm && Date.now() - caiuEm > 10 * 60e3) avisarDono('Sem conexão com o WhatsApp há mais de 10 minutos.'); }, 60000).unref();
(function proativos() { // a cada 4 a 7 min (aleatório): ritmo regular demais parece robô
  setTimeout(() => { if (modo === 'responde') { orq.acompanhar().catch((e) => log('erro', 'acompanhar: ' + (e && e.message))); orq.respostasEquipe().catch((e) => log('erro', 'respostas da equipe: ' + (e && e.message))); } proativos(); }, Math.round(4 * 60e3 + Math.random() * 3 * 60e3)).unref();
})();
setInterval(() => { if (modo !== 'responde') return; orq.reverificar().catch((e) => log('erro', 'reverificar: ' + (e && e.message))); }, 15 * 60000).unref();
setInterval(() => { const e = orq.estado(); log('info', (parado ? 'PARADO (' + motivoParada.slice(0, 60) + ')' : 'ativo') + ' · ' + (e.aberto ? 'aberto' : 'fechado') + ' · fila ' + e.fila + ' · envios hoje ' + e.enviosHoje); }, 30 * 60000).unref();
setInterval(() => {}, 1 << 30); // mantém o processo vivo mesmo parado (um serviço que sai é reiniciado sozinho pela hospedagem e voltaria a tentar conectar)
