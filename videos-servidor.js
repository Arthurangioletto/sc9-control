/* Serve o vídeo "Veja como usar o aplicativo" (pasta videos/). NÃO abre a pasta: só entrega o capitulos.json e os arquivos que ele lista
 * (MP4 dos capítulos e a capa JPG). Capítulo novo = arquivo novo + entrada no capitulos.json, sem mexer no servidor.
 * Aceita Range (o celular, principalmente o iPhone, só toca vídeo com 206). */
'use strict';
const fs = require('fs'), path = require('path'), stream = require('stream');
const TIPOS = { '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.json': 'application/json; charset=utf-8' };
const NOME = /^[a-z0-9][a-z0-9-]{0,80}\.(mp4|jpg)$/;
const MANIFESTO = 'capitulos.json';
// Nome com versão (...-v2.mp4, capa-v2.jpg): o arquivo nunca é regravado por cima, então o aparelho e o CDN guardam por um ano e o Render não paga a saída de novo.
const VERSIONADO = /-v\d+\.(mp4|jpg)$/;

let cache = null; // { chave, permitidos }
function permitidos(pasta) {
  const arq = path.join(pasta, MANIFESTO), st = fs.statSync(arq), chave = arq + '|' + st.mtimeMs + '|' + st.size;
  if (cache && cache.chave === chave) return cache.permitidos;
  const m = JSON.parse(fs.readFileSync(arq, 'utf8'));
  const lista = [m.poster].concat((m.capitulos || []).map((c) => c && c.arquivo)).filter((n) => typeof n === 'string' && NOME.test(n));
  cache = { chave, permitidos: new Set(lista.concat(MANIFESTO)) };
  return cache.permitidos;
}

// Um intervalo só ("bytes=a-b", "bytes=a-" ou "bytes=-n"). null = ignora e manda o arquivo inteiro; false = fora do arquivo (416).
function intervalo(cabecalho, tamanho) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(cabecalho || '').trim());
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) { const n = Number(m[2]); return n > 0 && tamanho > 0 ? { de: Math.max(0, tamanho - n), ate: tamanho - 1 } : false; }
  const de = Number(m[1]), ate = m[2] ? Number(m[2]) : tamanho - 1;
  if (m[2] && ate < de) return null;
  return de < tamanho ? { de, ate: Math.min(ate, tamanho - 1) } : false;
}

function servirVideo(req, res, urlPath, raiz) {
  const nao = (status, extra) => { res.writeHead(status, Object.assign({ 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, extra)); res.end(status === 404 ? 'não encontrado' : ''); };
  if (req.method !== 'GET' && req.method !== 'HEAD') return nao(405, { Allow: 'GET, HEAD' });
  const pasta = path.join(raiz, 'videos'), nome = urlPath.slice('/videos/'.length);
  let st;
  try {
    if (!permitidos(pasta).has(nome)) return nao(404);
    st = fs.statSync(path.join(pasta, nome));
    if (!st.isFile()) return nao(404);
  } catch { return nao(404); }
  const etag = '"v-' + st.size.toString(16) + '-' + Math.floor(st.mtimeMs).toString(16) + '"';
  const cab = {
    'Content-Type': TIPOS[path.extname(nome)], 'Accept-Ranges': 'bytes', ETag: etag,
    // os nomes dos vídeos têm versão (nunca são regravados por cima): cache longo e imutável; a lista é sempre conferida; nome sem versão guarda só 1 dia
    'Cache-Control': nome === MANIFESTO ? 'no-cache' : VERSIONADO.test(nome) ? 'public, max-age=31536000, immutable' : 'public, max-age=86400',
    'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow', 'Cross-Origin-Resource-Policy': 'same-origin'
  };
  if (String(req.headers['if-none-match'] || '').split(',').map((x) => x.trim()).includes(etag)) { const { 'Content-Type': _t, ...c304 } = cab; res.writeHead(304, c304); return res.end(); }
  const seRange = req.headers['if-range'];
  const faixa = req.method === 'GET' && (!seRange || seRange === etag) ? intervalo(req.headers.range, st.size) : null;
  if (faixa === false) return nao(416, { 'Content-Range': 'bytes */' + st.size, 'Accept-Ranges': 'bytes' });
  if (faixa) { cab['Content-Range'] = 'bytes ' + faixa.de + '-' + faixa.ate + '/' + st.size; cab['Content-Length'] = faixa.ate - faixa.de + 1; }
  else cab['Content-Length'] = st.size;
  res.writeHead(faixa ? 206 : 200, cab);
  if (req.method === 'HEAD' || !st.size) return res.end();
  // pipeline fecha o arquivo também quando o aparelho desiste no meio (comum em vídeo)
  stream.pipeline(fs.createReadStream(path.join(pasta, nome), faixa ? { start: faixa.de, end: faixa.ate } : {}), res, () => {});
}

module.exports = { servirVideo, intervalo };
