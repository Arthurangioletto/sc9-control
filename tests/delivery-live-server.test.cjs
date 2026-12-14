const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');

test('entrega online exige o perfil do Resumo; somente admin conecta, atualiza e recebe o retorno Microsoft', async () => {
  const root = path.resolve(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-delivery-test-'));
  fs.cpSync(root, dir, { recursive: true, filter: file => !['.git', 'data', 'node_modules'].some(part => path.relative(root, file).split(path.sep).includes(part)) });
  const config = { ...require('../sharepoint-delivery.config.example.json'), fileId: 'TEST_FILE' };
  const context = crypto.createHash('sha256').update(JSON.stringify([config.tenantId, config.clientId, config.host, config.fileId, config.sheet])).digest('hex');
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data/sharepoint-delivery-config.json'), JSON.stringify(config));
  fs.writeFileSync(path.join(dir, 'data/entrega-online-posicao.json'), JSON.stringify({ context, version: 'TEST_VERSION', pedidos: ['1', '2'], lastSuccess: '2026-12-14T12:00:00Z' }));
  process.env.PORT = '0'; process.env.APP_PASSWORD = 'senha-ficticia-do-teste';
  process.env.SHAREPOINT_DELIVERY_KEY = 'chave-ficticia-de-teste-com-mais-de-32-caracteres';
  process.env.SHAREPOINT_DELIVERY_CONFIG = path.join(dir, 'data/sharepoint-delivery-config.json');
  process.env.SHAREPOINT_DELIVERY_CONFIG_JSON = JSON.stringify(config);
  process.env.SUPABASE_URL = ''; process.env.SUPABASE_SERVICE_KEY = '';
  process.env.NODE_PATH = path.join(root, 'node_modules'); require('node:module').Module._initPaths();
  const server = require(path.join(dir, 'server.js'));
  try {
    if (!server.listening) await new Promise(resolve => server.once('listening', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    async function request(route, cookie, body, csrf = true) {
      const response = await fetch(base + route, { redirect: 'manual', method: body ? 'POST' : 'GET', headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body ? { 'Content-Type': 'application/json', ...(csrf ? { 'X-Sc9-App': '1' } : {}) } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: response.status, data: await response.json().catch(() => null), cookie: response.headers.get('set-cookie')?.split(';')[0] };
    }
    assert.equal((await request('/api/entrega-online')).status, 401);
    const admin = (await request('/api/login', null, { password: 'senha-ficticia-do-teste' })).cookie;
    assert(admin);
    for (const [usuario, perfil] of [['geral-teste', 'geral'], ['controle-teste', 'controle0201']]) assert.equal((await request('/api/usuarios', admin, { acao: 'criar', usuario, nome: usuario, senha: 'senha-ficticia-do-teste', perfis: [perfil] })).status, 200);
    const login = async usuario => (await request('/api/login', null, { usuario, password: 'senha-ficticia-do-teste' })).cookie;
    const geral = await login('geral-teste'), controle = await login('controle-teste');
    assert.equal((await request('/api/entrega-online', controle)).status, 403);
    const view = await request('/api/entrega-online', geral);
    assert.equal(view.status, 200); assert.deepEqual(view.data.pedidos, ['1', '2']); assert.equal(view.data.canManage, false);
    assert.equal((await request('/api/entrega-online?since=TEST_VERSION', geral)).data.pedidos, undefined);
    for (const action of ['conectar', 'atualizar']) {
      assert.equal((await request('/api/entrega-online/' + action, geral, {})).status, 403);
      assert.equal((await request('/api/entrega-online/' + action, admin, {}, false)).status, 403);
    }
    assert.equal((await request('/api/entrega-online/atualizar', admin, {})).status, 200);
    assert.equal((await request('/auth/callback?code=fake&state=fake')).status, 401);
    assert.equal((await request('/auth/callback?code=fake&state=fake', geral)).status, 403);
    assert.equal((await request('/auth/callback?code=fake&state=fake', admin)).status, 400);
    for (const privatePath of ['/sharepoint-delivery.js', '/data/entrega-online-posicao.json', '/data/sharepoint-delivery-key.txt']) {
      const response = await fetch(base + privatePath), body = await response.text();
      // Unknown SPA URLs may return the app shell; they must never serve the private file.
      assert(response.status === 404 || /<!doctype html>/i.test(body));
      assert(!body.includes('TEST_VERSION')); assert(!body.includes('function createService'));
    }
    assert.equal((await fetch(base + '/delivery-live.js')).status, 200);
    assert(!JSON.stringify(view.data).includes('CREDENCIAL'));
  } finally {
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    // The temporary test directory is retained for diagnostics; no real SC9 data is used.
  }
});
