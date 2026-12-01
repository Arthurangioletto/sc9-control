// Pendências seguras: reserva de cotas para quem tem login (mensagens e anexos) e prazo de envio de anexo proporcional ao tamanho.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const S = require('../solicitacoes-store.js');
const A = require('../solicitacoes-anexos.js');

const RAIZ = path.join(__dirname, '..');
const t0 = Date.parse('2026-11-24T12:00:00.000Z');
const nova = (linhas, extra) => { const r = S.aplicar(linhas || [], Object.assign({ acao: 'criar', tipo: 'outro', texto: 'preciso de ajuda aqui', pedidoPor: 'Gi QA' }, extra), '', t0); assert.ok(!r.erro, r.erro); return r; };
const agir = (linhas, corpo, quem) => S.aplicar(linhas, corpo, quem || '', t0 + 1000);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF').toString('base64');
const mensagens = (n, nome) => Array.from({ length: n }, (_, i) => ({ id: 'm' + nome + i, em: new Date(t0).toISOString(), de: 'vendedora', autor: nome, texto: 'x' }));

test('mensagens: quem só tem o link não esgota o teto geral do dia; quem tem login ainda consegue falar', () => {
  assert.equal(S.LIMITE_MENSAGENS_DIA_SEM_LOGIN < S.LIMITE_MENSAGENS_DIA_TODAS, true);
  let r = nova([], { pedidoPor: 'Sem Login' }); const idSem = r.resultado.id;
  r = nova(r.linhas, { pedidoPor: 'Com Login', conta: 'com.login' }); const idCom = r.resultado.id;
  let linhas = r.linhas;
  for (let n = 0; n < S.LIMITE_MENSAGENS_DIA_SEM_LOGIN / 40; n++) { // 10 nomes diferentes, 40 mensagens cada, todos sem login
    const x = nova(linhas, { pedidoPor: 'Outra ' + n }); linhas = x.linhas;
    linhas.find((l) => l.id === x.resultado.id).mensagens = mensagens(40, 'Outra ' + n);
  }
  const semLogin = agir(linhas, { acao: 'mensagem_vendedora', id: idSem, texto: 'oi' });
  assert.match(semLogin.erro, /sem login/); assert.match(semLogin.erro, /Crie seu acesso/);
  assert.ok(!agir(linhas, { acao: 'mensagem_vendedora', id: idCom, texto: 'oi' }).erro, 'com login, a parte reservada ainda está livre');
  // a logística esperando a resposta continua podendo ser respondida
  const esperando = agir(linhas, { acao: 'mensagem', id: idSem, texto: 'Qual a nota?', pedirResposta: true }, 'maria');
  assert.ok(!agir(esperando.linhas, { acao: 'mensagem_vendedora', id: idSem, texto: 'é a 123' }).erro);
  // o teto geral continua valendo para todo mundo, com login também
  for (let n = 0; n < 5; n++) { const x = nova(linhas, { pedidoPor: 'Logada ' + n, conta: 'l' + n }); linhas = x.linhas; linhas.find((l) => l.id === x.resultado.id).mensagens = mensagens(40, 'Logada ' + n); }
  for (let n = 5; n < 10; n++) { const x = nova(linhas, { pedidoPor: 'Logada ' + n, conta: 'l' + n }); linhas = x.linhas; linhas.find((l) => l.id === x.resultado.id).mensagens = mensagens(40, 'Logada ' + n); }
  assert.match(agir(linhas, { acao: 'mensagem_vendedora', id: idCom, texto: 'oi' }).erro, /mensagens demais hoje/);
});

test('anexos: bytes e espaço guardado também têm parte reservada a quem tem login', () => {
  const em = new Date(t0).toISOString(), MB = 1024 * 1024;
  assert.ok(A.MAX_BYTES_SEM_LOGIN_DIA < A.MAX_BYTES_DIA && A.MAX_TOTAL_SEM_LOGIN < A.MAX_TOTAL_GUARDADO && A.MAX_ENVIOS_SEM_LOGIN_HORA < 60);
  const gastoSem = [{ conta: '', anexos: [{ em, tamanho: A.MAX_BYTES_SEM_LOGIN_DIA - MB }] }];
  assert.match(A.erroDeCotaGeral(gastoSem, { conta: '' }, 2 * MB, t0), /sem login/);
  assert.equal(A.erroDeCotaGeral(gastoSem, { conta: '' }, MB, t0), '', 'cabe no que sobra');
  assert.equal(A.erroDeCotaGeral(gastoSem, { conta: 'gi' }, 5 * MB, t0), '', 'com login usa a parte reservada');
  assert.match(A.erroDeCotaGeral(gastoSem.concat([{ conta: 'x', anexos: [{ em, tamanho: 19 * MB + 1 }] }]), { conta: 'gi' }, 2 * MB, t0), /hoje/, 'o teto geral vale para todos');
  // anexo de ontem não conta no dia
  assert.equal(A.erroDeCotaGeral([{ conta: '', anexos: [{ em: new Date(t0 - 2 * 864e5).toISOString(), tamanho: A.MAX_BYTES_SEM_LOGIN_DIA }] }], { conta: '' }, MB, t0), '');
  const cheioSem = [{ conta: '', anexos: [{ em, tamanho: A.MAX_TOTAL_SEM_LOGIN - MB }] }];
  assert.match(A.erroDeEspaco(cheioSem, { conta: '' }, 2 * MB), /sem login/);
  assert.equal(A.erroDeEspaco(cheioSem, { conta: 'gi' }, 2 * MB), '');
  assert.equal(A.erroDeEspaco(cheioSem, { conta: '' }, MB), '');
  assert.match(A.erroDeEspaco([{ conta: 'x', anexos: [{ em, tamanho: A.MAX_TOTAL_GUARDADO - MB }] }], { conta: 'gi' }, 2 * MB), /cheio/);
  assert.equal(A.erroDeEspaco([{ conta: '', anexos: [{ em, removidoEm: em, tamanho: A.MAX_TOTAL_GUARDADO }] }], { conta: '' }, MB), '', 'anexo apagado libera espaço');
});

test('prazo do envio de anexo: piso de 90 s, cresce com o tamanho a ~0,3 Mbps e tem teto de 5 min', () => {
  assert.equal(A.PRAZO_ENVIO_PISO_MS, 90000); assert.equal(A.PRAZO_ENVIO_TETO_MS, 300000);
  assert.equal(A.prazoDoEnvioMs(undefined), 90000); assert.equal(A.prazoDoEnvioMs('abc'), 90000); assert.equal(A.prazoDoEnvioMs(0), 90000); assert.equal(A.prazoDoEnvioMs(-5), 90000);
  assert.equal(A.prazoDoEnvioMs(37500), 91000, 'cada 37,5 KB a mais = 1 s (0,3 Mbps)');
  const foto = A.prazoDoEnvioMs(400 * 1024), pdf5 = A.prazoDoEnvioMs(A.MAX_BASE64 + 300);
  assert.ok(foto > 90000 && foto < 110000, 'foto pequena: pouco além do piso: ' + foto);
  assert.ok(pdf5 > 250000 && pdf5 <= 300000, 'PDF de 5 MB a 0,3 Mbps cabe: ' + pdf5);
  assert.equal(A.prazoDoEnvioMs(50 * 1024 * 1024), 300000, 'nunca passa do teto');
  assert.ok(A.PARADO_MAX_MS <= 60000, 'quem fica parado é cortado cedo');
});

async function subir(trocas) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-pend-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  for (const [arquivo, de, para] of trocas || []) { const c = path.join(dir, arquivo), fonte = fs.readFileSync(c, 'utf8'); assert.ok(fonte.includes(de), 'trecho existe: ' + de); fs.writeFileSync(c, fonte.replace(de, para)); }
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY; delete process.env.RENDER;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, { cookie, headers } = {}) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => ({})) };
  };
  const lr = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
  const admin = (lr.headers.get('set-cookie') || '').split(';')[0];
  const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, { cookie: admin })).data.token;
  return { call, base, U: (rota) => '/api/vendedoras/' + rota + '?k=' + encodeURIComponent(k), fechar: () => new Promise((r) => { server.close(r); if (server.closeAllConnections) server.closeAllConnections(); }) };
}

// envia o corpo aos pedaços (cada pedaço depois de `cada` ms) e conta se o servidor respondeu ou cortou a conexão
function enviarDevagar(base, caminho, id, pedacos, cada, tamanho) {
  return new Promise((resolve) => {
    const corpo = JSON.stringify({ id, ids: [id], nome: 'a.pdf', base64: PDF, pad: '' });
    const pad = 'x'.repeat(Math.max(0, tamanho - Buffer.byteLength(corpo)));
    const txt = corpo.replace('"pad":""', '"pad":"' + pad + '"');
    const r = http.request(new URL(base + caminho), { method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', 'X-Sc9-Solic': id, 'Content-Length': Buffer.byteLength(txt) } }, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode })); });
    r.on('error', () => resolve({ cortado: true }));
    const buf = Buffer.from(txt), parte = Math.ceil(buf.length / pedacos);
    let i = 0;
    const passo = () => { if (i >= buf.length) return r.end(); if (r.destroyed) return; r.write(buf.subarray(i, i + parte)); i += parte; setTimeout(passo, cada); };
    passo();
  });
}

test('servidor: prazo proporcional ao tamanho e corte de envio parado, sem prender a vaga', async () => {
  // constantes encurtadas só na cópia do teste: piso 1,2 s; 1.000 bytes/s estimados; parado por mais de 0,7 s é cortado
  const { call, base, U, fechar } = await subir([
    ['solicitacoes-anexos.js', 'PRAZO_ENVIO_PISO_MS = 90 * 1000, PRAZO_ENVIO_TETO_MS = 300 * 1000, VELOCIDADE_ESTIMADA_BYTES_S = 300000 / 8, PARADO_MAX_MS = 45 * 1000', 'PRAZO_ENVIO_PISO_MS = 1200, PRAZO_ENVIO_TETO_MS = 6000, VELOCIDADE_ESTIMADA_BYTES_S = 1000, PARADO_MAX_MS = 700']
  ]);
  try {
    const id = (await call(U('solicitacao'), { tipo: 'outro', texto: 'preciso de ajuda aqui', pedidoPor: 'Gi QA' })).data.linha.id;
    const rota = U('solicitacao/anexo');
    // 3.000 bytes declarados = 1,2 s + 3 s = 4,2 s de prazo: 3 s de envio constante passa (com o piso sozinho seria cortado em 1,2 s)
    const lento = await enviarDevagar(base, rota, id, 12, 250, 3000);
    assert.equal(lento.status, 200, JSON.stringify(lento));
    // mesmo tamanho, mas passa do prazo (gotejando: 20 pedaços a cada 400 ms = 8 s): cortado, não fica pendurado
    const longo = await enviarDevagar(base, rota, id, 20, 400, 3000);
    assert.ok(longo.cortado || longo.status === undefined, 'passou do prazo: ' + JSON.stringify(longo));
    // parado: manda um pedaço e some por mais que o limite: cortado cedo
    const t = Date.now(), parado = await new Promise((resolve) => {
      const r = http.request(new URL(base + rota), { method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', 'X-Sc9-Solic': id, 'Content-Length': 5000 } }, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode })); });
      r.on('error', () => resolve({ cortado: true })); r.write('{"id":"');
    });
    assert.ok(parado.cortado, 'parado é cortado'); assert.ok(Date.now() - t < 3500, 'bem antes do prazo total: ' + (Date.now() - t));
    // a vaga foi solta: um envio normal da mesma solicitação passa
    const ok = await call(rota, { id, ids: [id], nome: 'b.pdf', base64: PDF }, { headers: { 'X-Sc9-Solic': id } });
    assert.equal(ok.status, 200, JSON.stringify(ok.data));
  } finally { await fechar(); }
});

test('telas: abas do painel rolam de lado no celular (aria-current, foco e sombra) e avisos saem do caminho dos botões', () => {
  const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
  const js = ler('prioridades.js'), css = ler('central.css'), ui = ler('central-ui.js');
  assert.match(js, /'aria-current': estado\.aba === id \? 'page' : null/); assert.ok(!/aria-pressed/.test(js.slice(js.indexOf('function abas()'), js.indexOf('// Título e frase das abas'))));
  assert.match(js, /id: 'cx-aba-' \+ id/, 'cada aba tem id (o foco volta a ela depois de redesenhar)');
  for (const t of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) assert.ok(js.includes("'" + t + "'"), t);
  assert.match(js, /ajustarAbas\(\);/);
  assert.match(css, /@media \(max-width: 900px\) \{\s*\.cx-abas \{ flex-wrap: nowrap; overflow-x: auto;/);
  assert.match(css, /\.rola-esq > \.cx-abas-sombra\.esq, \.rola-dir > \.cx-abas-sombra\.dir \{ opacity: 1; \}/);
  assert.match(css, /\.toasts, \.vend \.toasts, \.embed \.toasts \{ top: calc\(8px \+ env\(safe-area-inset-top\)\); bottom: auto;/);
  assert.ok(!/\.vend \.toasts \{ bottom: calc\(92px/.test(css), 'não fica mais por cima dos botões de baixo');
  assert.match(ui, /onclick: \(\) => t\.remove\(\)/, 'toque dispensa o aviso');
});
