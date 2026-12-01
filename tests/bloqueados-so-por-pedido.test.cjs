// A lista de pedidos bloqueados NÃO é para as vendedoras: o bloqueio só aparece quando elas digitam o número do pedido que querem consultar.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');

test('tela das vendedoras: sem cartão, atalho nem aba da lista de bloqueados; o bloqueio segue na consulta do pedido', () => {
  const v = ler('vendedoras.js');
  assert.match(v, /const LISTA_BLOQUEADOS = false;/);
  assert.match(v, /\.concat\(LISTA_BLOQUEADOS \? \['bloqueados'\] : \[\]\)/);
  assert.match(v, /bloqueados: LISTA_BLOQUEADOS \? \(\) =>/); // o cartão do Início só nasce com esta função
  assert.match(v, /LISTA_BLOQUEADOS && root\.BloqueadosUI \? item\('cadeado'/);
  assert.match(v, /LISTA_BLOQUEADOS \? h\('button'[^\n]*Ver todos os bloqueados/);
  // a consulta de UM pedido continua mostrando o bloqueio daquele pedido
  assert.ok(v.includes('r.bloqueio') || v.includes('bloqueio'), 'a consulta do pedido segue mostrando o bloqueio');
  // a lista continua existindo para a equipe (painel)
  assert.ok(ler('prioridades.js').includes("['bloqueados'"));
});

test('servidor: a rota da lista para as vendedoras vem desligada (404), mas a consulta de um pedido bloqueado segue valendo', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-blq-so-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY; delete process.env.VENDEDORAS_LISTA_BLOQUEADOS;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const call = async (url, body, cookie) => {
      const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
      return { status: r.status, data: await r.json().catch(() => ({})) };
    };
    const rl = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
    const cookie = (rl.headers.get('set-cookie') || '').split(';')[0];
    const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, cookie)).data.token;
    assert.ok(k, 'link gerado');
    assert.equal((await call('/api/vendedoras/bloqueados?k=' + encodeURIComponent(k))).status, 404, 'lista desligada');
    assert.equal((await call('/api/vendedoras/bloqueados?contar=1&k=' + encodeURIComponent(k))).status, 404);
    // a consulta de um pedido (digitado) continua funcionando pelo mesmo link
    const p = await call('/api/vendedoras/pedido?pedido=123456&k=' + encodeURIComponent(k));
    assert.notEqual(p.status, 404);
  } finally { await new Promise((r) => server.close(r)); }
});
