// Processo local. O login é feito pelo usuário na janela própria do Chrome.
const path = require('node:path');
const fs = require('node:fs');
const PORTAL = 'https://equipe.implacilosstem.com.br';
const { normalize } = require('../portal-integration');
function destination(value) {
  const u = new URL(value);
  if (u.username || u.password || u.search || u.hash || (u.protocol !== 'https:' && !(u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)))) throw Error('SC9_URL precisa usar HTTPS ou localhost');
  return new URL('/api/portal/ingest', u).href;
}
async function deliver(url, token, body, send = fetch) {
  const r = await send(url, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000), headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json', 'X-SC9-App': '1' }, body: JSON.stringify(body) });
  if (!r.ok) throw Error('SC9 recusou o envio (HTTP ' + r.status + ')');
  return r.json();
}
async function cycle({ source, request, url, token, send = fetch }) {
  let response, payload;
  let minWaitMs = 100000;
  if (source) {
    try {
      const result = await source.read();
      payload = require('./api-anything-source').resultPayload(result);
      if (Number.isFinite(result?.retryAfterMs) && result.retryAfterMs > 0) minWaitMs = Math.max(minWaitMs, result.retryAfterMs);
    } catch { payload = { type: 'error', code: 'source_unavailable' }; }
  } else try {
    response = await request.get(PORTAL + '/api/estoque/painel', { maxRedirects: 0, timeout: 20000 });
    const status = response.status();
    if (status === 401 || (status >= 300 && status < 400)) payload = { type: 'error', code: 'session_expired' };
    else if (status === 403) payload = { type: 'error', code: 'access_denied' };
    else if (!response.ok()) payload = { type: 'error', code: 'source_unavailable' };
    else {
      try { const data = await response.json(); normalize(data); payload = { type: 'snapshot', data }; }
      catch { payload = { type: 'error', code: 'invalid_payload' }; }
    }
  } catch { payload = { type: 'error', code: 'source_unavailable' }; }
  finally { if (response?.dispose) await response.dispose().catch(() => {}); }
  // Falha no destino não deve ser confundida com falha de autenticação da fonte.
  await deliver(url, token, payload, send);
  return payload.type === 'snapshot' ? { state: 'sent', pedidos: payload.data.pedidos.length, lidoEm: payload.data.lidoEm, minWaitMs } : { state: payload.code, minWaitMs };
}
function pause(context, milliseconds) {
  return new Promise(resolve => {
    const finish = () => { clearTimeout(timer); context.off('close', finish); resolve(); };
    const timer = setTimeout(finish, milliseconds);
    context.once('close', finish);
  });
}
async function recoverSession(page, state, recovery, now = Date.now()) {
  if (state !== 'session_expired' || now - recovery.lastAttempt < 600000) return false;
  const current = new URL(page.url());
  // Não interromper formulários de senha/MFA no provedor de identidade.
  if (current.origin !== PORTAL) return false;
  recovery.lastAttempt = now;
  try { await page.goto(PORTAL + '/api/auth/login', { waitUntil: 'domcontentloaded', timeout: 20000 }); }
  catch { /* Retomar no próximo ciclo, sem encerrar por timeout. */ }
  return true;
}
async function run(context, page, url, token, seconds, source) {
  let stopped = false;
  context.on('close', () => { stopped = true; });
  process.once('SIGINT', async () => { stopped = true; await context.close(); });
  const recovery = { lastAttempt: -Infinity };
  while (!stopped) {
    let waitMs = seconds * 1000;
    try {
      if (page.url() === 'about:blank') await page.goto(PORTAL + '/estoque/tv', { timeout: 20000 });
      const result = await cycle({ source, request: context.request, url, token });
      waitMs = Math.max(waitMs, result.minWaitMs);
      await recoverSession(page, result.state, recovery);
      const messages = { session_expired: 'Sessão expirada: aguardando login ou retorno do SSO.', access_denied: 'Acesso negado pelo portal.', source_unavailable: 'Portal indisponível; nova tentativa automática.', source_rate_limited: 'Limite de consultas: aguardando o prazo do portal.', source_blocked: 'Portal bloqueou a consulta. Verifique a janela do coletor.', invalid_payload: 'Resposta incompatível ou local diferente de 01/01.' };
      console.log(new Date().toLocaleString('pt-BR'), result.state === 'sent' ? result.pedidos + ' pedidos enviados' : messages[result.state]);
    } catch { console.error('Coleta ou envio indisponível; nova tentativa no próximo ciclo.'); }
    if (!stopped) await pause(context, waitMs);
  }
}
async function main() {
  const url = destination(process.env.SC9_URL || 'http://127.0.0.1:3000');
  const token = process.env.PORTAL_INGEST_TOKEN || '';
  if (token.length < 32) throw Error('Configure PORTAL_INGEST_TOKEN com pelo menos 32 caracteres');
  const seconds = Number(process.env.PORTAL_INTERVAL_SECONDS || 100);
  if (!Number.isFinite(seconds) || seconds < 100) throw Error('Intervalo mínimo: 100 segundos');
  const profile = path.resolve(process.env.PORTAL_PROFILE_DIR || path.join(__dirname, '.portal-profile'));
  fs.mkdirSync(profile, { recursive: true });
  const { chromium } = require('playwright-core');
  const context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: false });
  const page = context.pages()[0] || await context.newPage();
  let source;
  try { source = await require('./api-anything-source').createSource({ request: context.request }); }
  catch (e) { await context.close(); throw e; }
  console.log('Faça login na janela do coletor. Ela precisa permanecer aberta. Ctrl+C encerra.');
  try { await run(context, page, url, token, seconds, source); }
  finally { await source.close(); await context.close().catch(() => {}); }
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { destination, deliver, cycle, pause, recoverSession };
