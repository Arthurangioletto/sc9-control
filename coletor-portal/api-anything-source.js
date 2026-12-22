// Adaptador da biblioteca original api-anything; somente a leitura observada no portal.
const path = require('node:path');
const { normalize } = require('../portal-integration');
const URL_PAINEL = 'https://equipe.implacilosstem.com.br/api/estoque/painel';
const SPEC = {
  name: 'implacil-estoque', displayName: 'Painel do estoque Implacil',
  baseUrl: 'https://equipe.implacilosstem.com.br', loginCookies: ['__Host-portal_sid'],
  pace: { minIntervalMs: 100000, perHour: 36 },
  operations: [{
    name: 'painel', description: 'Leitura operacional do painel com a sessão autorizada do coletor.',
    request: { method: 'GET', url: URL_PAINEL, headers: { accept: 'application/json' } },
    trigger: { url: 'https://equipe.implacilosstem.com.br/estoque/tv' },
    match: { method: 'GET', host: 'equipe.implacilosstem.com.br', path: '/api/estoque/painel' },
    response: { format: 'json', contentType: 'application/json', shape: { lidoEm: 'string', pedidos: 'array', transportadoras: 'array' } },
    readOnly: true, learnedLoggedIn: true, minTier: 1, slots: [], params: [], volatile: [],
  }],
};
async function createSource({ request, api }) {
  // callOnly impede catálogo, compartilhamento, aprendizado e reparos automáticos.
  // O estado local também fica isolado do MCP ou de outras instalações.
  if (!api) {
    process.env.API_ANYTHING_HOME = path.join(__dirname, '.api-anything');
    try { api = await import('api-anything'); }
    catch (e) { throw Error('API Anything não instalado. Execute configurar-coletor.ps1 com acesso ao npm.'); }
  }
  api.saveSite(api.parseSite(structuredClone(SPEC)));
  let httpStatus, completeData;
  const authenticatedFetch = async (input, init = {}) => {
    if (String(input) !== URL_PAINEL || String(init.method || 'GET').toUpperCase() !== 'GET') throw Error('Operação fora do escopo do painel');
    if (init.signal?.aborted) throw init.signal.reason;
    let response;
    try {
      // O próprio contexto usa sua sessão. Não ler nem encaminhar cookies manualmente.
      response = await request.fetch(URL_PAINEL, { method: 'GET', headers: { accept: 'application/json' }, maxRedirects: 0, timeout: 20000 });
      httpStatus = response.status();
      if (httpStatus >= 300 && httpStatus < 400) return new Response('{"message":"Sessão expirada"}', { status: 401, headers: { 'content-type': 'application/json' } });
      const body = await response.body();
      if (body.length > 4 * 1024 * 1024) throw Error('Resposta do painel excede 4 MiB');
      if (httpStatus >= 200 && httpStatus < 300) {
        try { completeData = JSON.parse(body.toString('utf8')); } catch { completeData = undefined; }
      }
      const headers = new Headers(response.headers());
      for (const name of ['content-length', 'content-encoding', 'set-cookie']) headers.delete(name);
      return new Response([204, 205, 304].includes(httpStatus) ? null : body, { status: httpStatus, headers });
    } finally { if (response) await response.dispose(); }
  };
  return {
    async read() {
      httpStatus = undefined;
      completeData = undefined;
      const result = await api.call(SPEC.name, 'painel', {}, { callOnly: true, allowWrites: false, maxTier: 1, view: { maxChars: 200000 }, timeoutMs: 25000, fetchImpl: authenticatedFetch });
      if (httpStatus === 403) return { ok: false, class: 'access_denied' };
      if (result.ok) {
        // O motor limita a projeção de saída. O SC9 precisa do JSON integral,
        // conservado em memória pelo transporte após classificação bem-sucedida.
        const data = completeData ?? (result.truncated || result.truncation ? undefined : result.data);
        try { normalize(data); }
        catch { return { ok: false, class: 'invalid_payload' }; }
        return { ok: true, class: 'ok', data, tier: result.tier };
      }
      return result;
    },
    async close() { await api.shutdown?.(); },
  };
}
function resultPayload(result) {
  if (result?.ok === true) return { type: 'snapshot', data: result.data };
  const classes = { auth: 'session_expired', access_denied: 'access_denied', drift: 'invalid_payload', input: 'invalid_payload', invalid_payload: 'invalid_payload', rate: 'source_rate_limited', blocked: 'source_blocked' };
  return { type: 'error', code: classes[result?.class] || 'source_unavailable' };
}
module.exports = { createSource, resultPayload, SPEC, URL_PAINEL };
