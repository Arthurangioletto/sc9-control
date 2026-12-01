/* Anexos das solicitações da Central (PDF, JPG ou PNG). O conteúdo fica FORA do JSON das solicitações: um objeto por arquivo no mesmo armazenamento do
 * resto do app (Supabase; arquivo local só em teste/desenvolvimento). Aqui só há regras puras; quem lê e grava é o server.js.
 * - o tipo é decidido pelos primeiros bytes (nunca pela extensão nem pelo que o aparelho disse);
 * - o id é aleatório; o nome original é só texto para mostrar, nunca vira nome de arquivo nem cabeçalho;
 * - o download é sempre anexo (attachment) com nosniff; depois de 90 dias o conteúdo é apagado. */
'use strict';
const crypto = require('node:crypto');

const PREFIXO = 'solic-anexo-';
const DIAS_RETENCAO = 90;
const MAX_PDF = 5 * 1024 * 1024;
const MAX_IMAGEM = 2 * 1024 * 1024; // a foto já chega reduzida pelo aparelho
const MAX_TOTAL_GUARDADO = 300 * 1024 * 1024; // soma de tudo o que ainda está guardado: protege o armazenamento
const MAX_BYTES_DIA = 60 * 1024 * 1024; // tudo o que entra em 24 h, de todas juntas
const MAX_SEM_LOGIN_DIA = 20; // sem login a cota por nome é fácil de contornar: há um teto somando todos os nomes
// Parte dos tetos gerais fica RESERVADA a quem tem login: quem só tem o link não esgota tudo (a cota por nome se contorna trocando de nome).
const MAX_BYTES_SEM_LOGIN_DIA = 40 * 1024 * 1024; // dos 60 MB do dia, no máximo 40 MB entram sem login; 20 MB só para quem tem login
const MAX_TOTAL_SEM_LOGIN = 240 * 1024 * 1024; // dos 300 MB guardados, no máximo 240 MB ocupados por anexos de quem não tem login
const MAX_ENVIOS_SEM_LOGIN_HORA = 40; // dos 60 envios por hora (de todas juntas), no máximo 40 sem login; ver server.js
const MAX_BASE64 = Math.ceil(MAX_PDF / 3) * 4;
const TIPOS = {
  pdf: { mime: 'application/pdf', ext: 'pdf', max: MAX_PDF },
  jpg: { mime: 'image/jpeg', ext: 'jpg', max: MAX_IMAGEM },
  png: { mime: 'image/png', ext: 'png', max: MAX_IMAGEM }
};
// Prazo para receber o arquivo: piso de 90 s + o tempo estimado a ~0,3 Mbps pelo tamanho que o aparelho declarou (Content-Length), com teto de 5 min.
// Além do prazo total, o envio que fica parado (sem receber nada) por 45 s é cortado: a vaga não fica presa a uma conexão pendurada.
const PRAZO_ENVIO_PISO_MS = 90 * 1000, PRAZO_ENVIO_TETO_MS = 300 * 1000, VELOCIDADE_ESTIMADA_BYTES_S = 300000 / 8, PARADO_MAX_MS = 45 * 1000;
// Vazão mínima: depois de 20 s de tolerância o envio precisa ter recebido, no mínimo, (tempo - 20 s) x 4 KB/s. Quem goteja 1 byte de vez em quando
// não fica com a vaga (o corte por silêncio sozinho não pega esse caso). Um PDF de 5 MB a ~0,6 Mbps (~75 KB/s) e fotos pequenas passam folgados.
const GRACA_VAZAO_MS = 20 * 1000, VAZAO_MINIMA_BYTES_S = 4 * 1024;
const vazaoInsuficiente = (recebido, decorridoMs) => decorridoMs > GRACA_VAZAO_MS && recebido < ((decorridoMs - GRACA_VAZAO_MS) / 1000) * VAZAO_MINIMA_BYTES_S;
const MAX_ENVIOS_POR_IP = 2; // envios de anexo ao mesmo tempo vindos do mesmo IP (além de 1 por solicitação e do teto geral do servidor)
function prazoDoEnvioMs(contentLength) {
  const n = Number(contentLength);
  if (!Number.isFinite(n) || n <= 0) return PRAZO_ENVIO_PISO_MS; // sem tamanho declarado (ou inválido): só o piso
  return Math.min(PRAZO_ENVIO_TETO_MS, Math.round(PRAZO_ENVIO_PISO_MS + (n / VELOCIDADE_ESTIMADA_BYTES_S) * 1000));
}
const ID = /^[a-f0-9]{32}$/;
const novoId = () => crypto.randomBytes(16).toString('hex');
const nomeDoObjeto = (id) => { if (!ID.test(String(id))) throw new Error('id de anexo inválido'); return PREFIXO + id + '.json'; };
function tipoPelosBytes(b) {
  if (b.length >= 5 && b.toString('latin1', 0, 5) === '%PDF-') return 'pdf';
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length >= 8 && b.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'png';
  return '';
}
const nomeLimpo = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : '') || 'arquivo';
// base64 puro (sem "data:...;base64,"). Devolve { bytes, tipo } ou { erro }.
function validar(base64) {
  if (typeof base64 !== 'string' || !base64) return { erro: 'Escolha um arquivo.' };
  if (base64.length > MAX_BASE64) return { erro: 'Arquivo grande demais (PDF até 5 MB).' };
  if (base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) return { erro: 'Não consegui ler o arquivo. Tente de novo.' };
  const bytes = Buffer.from(base64, 'base64'), tipo = tipoPelosBytes(bytes);
  if (!tipo) return { erro: 'Só aceitamos PDF, JPG ou PNG.' };
  if (bytes.length > TIPOS[tipo].max) return { erro: tipo === 'pdf' ? 'PDF grande demais (até 5 MB).' : 'Foto grande demais (até 2 MB depois de reduzida).' };
  return { bytes, tipo };
}
const totalGuardado = (linhas) => linhas.reduce((s, l) => s + (l.anexos || []).reduce((t, a) => t + (a.removidoEm ? 0 : a.tamanho), 0), 0);
// "Com login": tem conta e, se a lista de logins ativos foi informada (Set), a conta ainda existe e está ativa. Conta desativada ou apagada não conta como login.
const comLogin = (l, ativos) => Boolean(l && l.conta) && (!(ativos instanceof Set) || ativos.has(l.conta));
const totalGuardadoSemLogin = (linhas, ativos) => totalGuardado(linhas.filter((l) => !comLogin(l, ativos)));
// Espaço total guardado: '' se cabe. O espaço reservado a quem tem login não é gasto por quem só tem o link.
function erroDeEspaco(linhas, linha, tamanho, ativos) {
  if (totalGuardado(linhas) + tamanho > MAX_TOTAL_GUARDADO) return 'O espaço de anexos está cheio. Mande o arquivo direto para a logística.';
  if (!comLogin(linha, ativos) && totalGuardadoSemLogin(linhas, ativos) + tamanho > MAX_TOTAL_SEM_LOGIN) return 'O espaço de anexos sem login acabou. Crie seu acesso para anexar, ou mande o arquivo direto para a logística.';
  return '';
}
function erroDeCotaGeral(linhas, linha, tamanho, agora, ativos) {
  const desde = (agora || Date.now()) - 864e5;
  let bytes = 0, bytesSemLogin = 0, semLogin = 0;
  for (const l of linhas) for (const a of l.anexos || []) if (Date.parse(a.em) >= desde) { bytes += a.tamanho; if (!comLogin(l, ativos)) { semLogin++; bytesSemLogin += a.tamanho; } }
  if (bytes + tamanho > MAX_BYTES_DIA) return 'O limite de anexos de hoje foi atingido. Tente amanhã ou mande o arquivo direto para a logística.';
  if (!comLogin(linha, ativos) && bytesSemLogin + tamanho > MAX_BYTES_SEM_LOGIN_DIA) return 'O limite de anexos sem login de hoje foi atingido. Crie seu acesso para anexar, ou mande o arquivo direto para a logística.';
  if (!comLogin(linha, ativos) && semLogin >= MAX_SEM_LOGIN_DIA) return 'O limite de anexos sem login de hoje foi atingido. Crie seu acesso para anexar, ou mande o arquivo direto para a logística.';
  return '';
}
// Ids com mais de 90 dias que ainda têm conteúdo guardado.
function vencidos(linhas, agora) {
  const corte = (agora || Date.now()) - DIAS_RETENCAO * 864e5, saida = [];
  for (const l of linhas) for (const a of l.anexos || []) if (!a.removidoEm && !(Date.parse(a.em) >= corte)) saida.push(a.id);
  return saida;
}
function marcarRemovidos(linhas, ids, agora) {
  const quais = new Set(ids), quando = new Date(agora || Date.now()).toISOString();
  for (const l of linhas) for (const a of l.anexos || []) if (quais.has(a.id)) a.removidoEm = quando;
  return linhas;
}
// Nome do download montado pelo servidor (protocolo e posição), sem nada do que a pessoa digitou.
const nomeDoDownload = (linha, anexo) => 'anexo-' + String(linha.protocolo || 'solicitacao').replace(/[^A-Za-z0-9-]/g, '') + '-' + (linha.anexos.findIndex((a) => a.id === anexo.id) + 1) + '.' + TIPOS[anexo.tipo].ext;
const cabecalhos = (linha, anexo, tamanho) => ({
  'Content-Type': TIPOS[anexo.tipo].mime, 'Content-Length': tamanho, 'Content-Disposition': 'attachment; filename="' + nomeDoDownload(linha, anexo) + '"',
  'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; sandbox"
});

module.exports = { MAX_BYTES_DIA, MAX_SEM_LOGIN_DIA, MAX_BYTES_SEM_LOGIN_DIA, MAX_TOTAL_SEM_LOGIN, MAX_ENVIOS_SEM_LOGIN_HORA, erroDeCotaGeral, erroDeEspaco, comLogin, vazaoInsuficiente, GRACA_VAZAO_MS, VAZAO_MINIMA_BYTES_S, MAX_ENVIOS_POR_IP, prazoDoEnvioMs, PRAZO_ENVIO_PISO_MS, PRAZO_ENVIO_TETO_MS, PARADO_MAX_MS, totalGuardadoSemLogin, PREFIXO, DIAS_RETENCAO, MAX_PDF, MAX_IMAGEM, MAX_TOTAL_GUARDADO, MAX_BASE64, TIPOS, ID, novoId, nomeDoObjeto, tipoPelosBytes, nomeLimpo, validar, totalGuardado, vencidos, marcarRemovidos, nomeDoDownload, cabecalhos };
