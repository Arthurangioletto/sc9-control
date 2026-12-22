const crypto = require('node:crypto');
const { parseDelivery } = require('./experiments/sharepoint-local/delivery.cjs');
const { lerPedidosDaEntrega } = require('./entrega-leve.js');
const VAULT = 'entrega-online-conexao.json', SNAPSHOT = 'entrega-online-posicao.json';
const scopes = ['https://graph.microsoft.com/Files.Read'];
const fail = message => Object.assign(new Error(message), { publicMessage: message });

async function loadDeliveryWorkbook(data) {
  // Excel tables may contain stale filter metadata while their cells remain valid.
  // This read-only copy drops table definitions; it never changes the SharePoint file.
  const zip = await require('./vendor-jszip.js').loadAsync(data);
  for (const name of Object.keys(zip.files)) if (/^xl\/tables\//i.test(name)) zip.remove(name);
  const cellsOnly = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 1 } });
  const workbook = new (require('./vendor-exceljs.js').Workbook)();
  await workbook.xlsx.load(cellsOnly, { ignoreNodes: ['tableParts'] });
  return workbook;
}

function seal(text, key, context) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', crypto.createHash('sha256').update(key).digest(), iv);
  cipher.setAAD(Buffer.from(context));
  return { iv: iv.toString('base64'), tag: null,
    ...(() => { const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]); return { body: body.toString('base64'), tag: cipher.getAuthTag().toString('base64') }; })() };
}
function open(value, key, context) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', crypto.createHash('sha256').update(key).digest(), Buffer.from(value.iv, 'base64'));
  decipher.setAAD(Buffer.from(context)); decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(value.body, 'base64')), decipher.final()]).toString('utf8');
}
function validate(config) {
  if (!config) return null;
  if (!/^[a-f0-9-]{36}$/i.test(config.clientId || '') || !/^[a-f0-9-]{36}$/i.test(config.tenantId || '')
    || !/^[a-z0-9-]+(?:-my)?\.sharepoint\.com$/i.test(config.host || '') || !config.fileId || !config.fileName || !config.sheet
    || config.warehouse !== 'Cambuci') throw fail('Confira a configuração da planilha de entrega de Cambuci.');
  const redirect = new URL(config.redirectUri);
  if (redirect.pathname !== '/auth/callback' || redirect.search || redirect.hash || redirect.username || redirect.password
    || redirect.protocol !== 'https:' && !(redirect.protocol === 'http:' && redirect.hostname === 'localhost')) {
    throw fail('Configure um endereço de retorno válido para a conexão da entrega.');
  }
  return { ...config, intervalSeconds: Math.max(60, Number(config.intervalSeconds) || 60) };
}
function createService({ config, key, load, save, fetch: request = global.fetch, now = Date.now, createIdentity, parseWorkbook } = {}) {
  let configurationError = '', settings;
  try { settings = validate(config); if (settings && (!key || key.length < 32)) throw fail('Configure a chave de proteção da conexão com a entrega.'); }
  catch (error) { configurationError = error.publicMessage || 'Confira a configuração da entrega online.'; }
  const configured = Boolean(settings && !configurationError);
  const context = configured ? crypto.createHash('sha256').update(JSON.stringify([settings.tenantId, settings.clientId, settings.host, settings.fileId, settings.sheet])).digest('hex') : '';
  let identity, cached = null, account = null, initializing, inflight, nextAttempt = 0, lastCheck = null, lastSuccess = null, lastError = configurationError;
  const flows = new Map();
  async function init() {
    if (!configured) return;
    if (!initializing) initializing = (async () => {
      const stored = await load(SNAPSHOT);
      if (stored?.context === context && Array.isArray(stored.pedidos) && stored.pedidos.length && stored.pedidos.every(value => /^\d{1,12}$/.test(value))) {
        cached = stored; lastSuccess = stored.lastSuccess;
      }
      const encrypted = await load(VAULT);
      const plugin = {
        beforeCacheAccess: async () => {},
        afterCacheAccess: async event => { if (event.cacheHasChanged) await save(VAULT, { context, ...seal(event.tokenCache.serialize(), key, context) }); }
      };
      identity = createIdentity ? createIdentity(plugin) : new (require('@azure/msal-node').PublicClientApplication)({
        auth: { clientId: settings.clientId, authority: 'https://login.microsoftonline.com/' + settings.tenantId },
        cache: { cachePlugin: plugin }
      });
      if (encrypted?.context === context) {
        try { identity.getTokenCache().deserialize(open(encrypted, key, context)); }
        catch { lastError = 'A conexão Microsoft precisa ser autorizada novamente.'; }
      }
      const accounts = await identity.getTokenCache().getAllAccounts();
      account = accounts.find(value => value.tenantId === settings.tenantId) || null;
      if (!account && cached) lastError = 'Reconecte a conta Microsoft para atualizar a entrega.';
    })().catch(error => { initializing = null; throw fail(error.publicMessage || 'Não foi possível recuperar a conexão da entrega.'); });
    return initializing;
  }
  async function state({ canManage = false, since = '' } = {}) {
    try { await init(); } catch (error) { lastError = error.publicMessage; }
    return { configured: Boolean(config), connected: Boolean(account), ready: Boolean(cached), warehouse: 'Cambuci',
      version: cached?.version || '', lastCheck, lastSuccess, lastError, canManage,
      ...(cached && since !== cached.version ? { pedidos: cached.pedidos } : {}) };
  }
  async function graph(resource, token) {
    const response = await request('https://graph.microsoft.com/v1.0' + resource, { headers: { Authorization: 'Bearer ' + token }, redirect: 'manual', signal: AbortSignal.timeout(45000) });
    if (response.ok || response.status === 302) return response;
    if ([429, 503].includes(response.status)) {
      const retry = response.headers.get('retry-after'), seconds = Number(retry);
      const until = retry && !Number.isFinite(seconds) ? Date.parse(retry) : now() + (seconds > 0 ? seconds : 60) * 1000;
      nextAttempt = Math.max(nextAttempt, Number.isFinite(until) ? until : now() + 60000);
      throw fail('A Microsoft pediu uma pausa. A atualização será tentada novamente.');
    }
    if ([401, 403].includes(response.status)) throw Object.assign(fail('Reconecte a conta Microsoft e confira a permissão de leitura da planilha.'), { errorCode: 'interaction_required' });
    throw fail('Não foi possível consultar a planilha de entrega na Microsoft.');
  }
  async function bytes(response) {
    const limit = 60 * 1024 * 1024, chunks = []; let size = 0;
    if (Number(response.headers.get('content-length')) > limit) { await response.body?.cancel(); throw fail('A planilha de entrega ultrapassa 60 MB.'); }
    for await (const chunk of response.body) { size += chunk.length; if (size > limit) throw fail('A planilha de entrega ultrapassa 60 MB.'); chunks.push(Buffer.from(chunk)); }
    return Buffer.concat(chunks);
  }
  async function synchronize({ manual = false, authResult = null } = {}) {
    if (!configured) return;
    await init();
    if (!account || now() < nextAttempt) return;
    if (inflight) return inflight;
    if (!manual && lastCheck && now() - Date.parse(lastCheck) < settings.intervalSeconds * 1000) return;
    lastCheck = new Date(now()).toISOString();
    inflight = (async () => {
      let stage = 'token';
      try {
        const auth = authResult || await identity.acquireTokenSilent({ account, scopes });
        const resource = '/me/drive/items/' + encodeURIComponent(settings.fileId);
        stage = 'metadata';
        const metadata = await (await graph(resource + '?$select=id,name,eTag,lastModifiedDateTime,webUrl', auth.accessToken)).json();
        if (new URL(metadata.webUrl).hostname !== settings.host || metadata.name !== settings.fileName || !metadata.eTag) throw fail('A Microsoft retornou um arquivo diferente da entrega configurada.');
        if (cached?.etag === metadata.eTag) { lastSuccess = new Date(now()).toISOString(); lastError = ''; return; }
        stage = 'download';
        let content = await graph(resource + '/content', auth.accessToken);
        if (content.status === 302) {
          const download = new URL(content.headers.get('location'));
          if (download.protocol !== 'https:' || download.hostname !== settings.host || download.username || download.password) throw fail('O endereço de download da entrega é diferente do SharePoint configurado.');
          content = await request(download, { redirect: 'error', signal: AbortSignal.timeout(60000) });
          if (!content.ok) throw fail('Não foi possível baixar a planilha de entrega.');
        }
        const data = await bytes(content);
        stage = 'parse';
        // leitura leve (só a coluna de pedidos, em fluxo): o ExcelJS carregava todas as abas célula a célula (+176 MB por leitura num xlsx de 2,6 MB).
        // parseWorkbook (injeção de teste) continua usando o caminho completo.
        const parsed = parseWorkbook ? parseDelivery(await parseWorkbook(data), settings.sheet) : await lerPedidosDaEntrega(data, settings.sheet);
        const success = new Date(now()).toISOString();
        const next = { context, warehouse: 'Cambuci', etag: metadata.eTag,
          version: crypto.createHash('sha256').update(context + metadata.eTag).digest('hex'),
          pedidos: parsed.pedidos || [...parsed.orders.keys()], lastSuccess: success, modifiedAt: metadata.lastModifiedDateTime };
        stage = 'save';
        await save(SNAPSHOT, next);
        cached = next; lastSuccess = success; lastError = '';
      } catch (error) {
        console.error('[entrega-online] consulta:', stage, error.errorCode || error.cause?.code || error.name || 'falha', String(error.stack || '').match(/sharepoint-delivery\.js:\d+:\d+/)?.[0] || '');
        lastError = error.publicMessage || 'A consulta à entrega falhou. Confira a conexão Microsoft e tente novamente.';
        if (['interaction_required', 'login_required', 'consent_required', 'no_tokens_found', 'no_account_error', 'invalid_grant'].includes(error.errorCode)) {
          account = null; lastError = 'A sessão Microsoft precisa ser renovada. Reconecte a planilha.';
        }
        throw fail(lastError);
      }
    })().finally(() => { inflight = null; });
    return inflight;
  }
  async function connect(binding) {
    if (!configured) throw fail(configurationError || 'A entrega online ainda não foi configurada.');
    await init();
    const verifier = crypto.randomBytes(48).toString('base64url'), state = crypto.randomBytes(32).toString('hex');
    for (const [id, flow] of flows) if (flow.until < now()) flows.delete(id);
    flows.set(state, { binding, verifier, until: now() + 600000 });
    return identity.getAuthCodeUrl({ scopes, redirectUri: settings.redirectUri, responseMode: 'query', state,
      codeChallenge: crypto.createHash('sha256').update(verifier).digest('base64url'), codeChallengeMethod: 'S256', loginHint: settings.loginHint || undefined });
  }
  async function callback(query, binding) {
    await init();
    const flow = flows.get(query.get('state')); flows.delete(query.get('state'));
    if (!flow || flow.binding !== binding || flow.until < now() || !query.get('code') || query.has('error')) throw fail('A autorização Microsoft expirou ou foi recusada. Conecte a planilha novamente.');
    const auth = await identity.acquireTokenByCode({ code: query.get('code'), codeVerifier: flow.verifier, scopes, redirectUri: settings.redirectUri });
    if (auth.account?.tenantId !== settings.tenantId) throw fail('Use uma conta da empresa configurada para a entrega.');
    account = auth.account; lastError = ''; nextAttempt = 0;
    // A valid sign-in returns to the dashboard even if the workbook is temporarily unavailable.
    await synchronize({ manual: true, authResult: auth }).catch(() => {});
  }
  return { state, synchronize, connect, callback };
}
module.exports = { createService, seal, open, validate, loadDeliveryWorkbook };
