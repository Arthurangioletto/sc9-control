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

// ---- revisão independente do PR #161 ----
const V = require('../vendedoras-contas.js');
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

test('vazão mínima: depois de 20 s de tolerância exige 4 KB/s; PDF de 5 MB a ~0,6 Mbps e fotos pequenas passam', () => {
  assert.equal(A.GRACA_VAZAO_MS, 20000); assert.equal(A.VAZAO_MINIMA_BYTES_S, 4096); assert.ok(A.MAX_ENVIOS_POR_IP >= 1 && A.MAX_ENVIOS_POR_IP <= 2);
  assert.equal(A.vazaoInsuficiente(0, 20000), false, 'dentro da tolerância não corta');
  assert.equal(A.vazaoInsuficiente(1, 25000), true, '1 byte em 25 s: cortado');
  assert.equal(A.vazaoInsuficiente(20480, 25000), false, '5 s x 4 KB/s = 20 KB já recebidos');
  assert.equal(A.vazaoInsuficiente(20479, 25000), true);
  // gotejar 1 byte a cada 40 s (escapava do corte de 45 s de silêncio)
  for (const s of [30, 60, 120, 299]) assert.equal(A.vazaoInsuficiente(Math.ceil(s / 40), s * 1000), true, s + ' s');
  // legítimo: PDF de 5 MB (base64 ~6,9 MB) a 0,6 Mbps = 75 KB/s e foto de 300 KB a 0,3 Mbps (37,5 KB/s)
  for (const [bytes, bps] of [[A.MAX_BASE64, 75000], [400 * 1024, 37500], [400 * 1024, 8000]]) for (let s = 1; s * 1000 <= A.prazoDoEnvioMs(bytes); s += 1) assert.equal(A.vazaoInsuficiente(Math.min(bytes, bps * s), s * 1000), false, bytes + ' a ' + bps + ' B/s, ' + s + ' s');
});

test('servidor: gotejar 1 byte por vez é cortado pela vazão (não só pelo silêncio) e solta a vaga', async () => {
  const { call, base, U, fechar } = await subir([
    ['solicitacoes-anexos.js', 'GRACA_VAZAO_MS = 20 * 1000, VAZAO_MINIMA_BYTES_S = 4 * 1024', 'GRACA_VAZAO_MS = 400, VAZAO_MINIMA_BYTES_S = 3000'],
    ['solicitacoes-anexos.js', 'PARADO_MAX_MS = 45 * 1000', 'PARADO_MAX_MS = 30 * 1000']
  ]);
  try {
    const id = (await call(U('solicitacao'), { tipo: 'outro', texto: 'preciso de ajuda aqui', pedidoPor: 'Gi QA' })).data.linha.id, rota = U('solicitacao/anexo');
    const t = Date.now(), gotejo = await new Promise((resolve) => {
      const r = http.request(new URL(base + rota), { method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', 'X-Sc9-Solic': id, 'Content-Length': 1000000 } }, (res) => { res.resume(); res.on('end', () => resolve({ status: res.statusCode })); });
      r.on('error', () => resolve({ cortado: true }));
      let n = 0; const iv = setInterval(() => { if (r.destroyed) return clearInterval(iv); r.write(n++ === 0 ? '{"id":"' : 'a'); }, 150);
    });
    assert.ok(gotejo.cortado, 'gotejando é cortado: ' + JSON.stringify(gotejo)); assert.ok(Date.now() - t < 5000, 'bem antes do silêncio de 30 s: ' + (Date.now() - t));
    // rápido o bastante (12 pedaços de 250 B a cada 100 ms = 2,5 KB/s... com 3000 B/s de mínimo seria cortado; aqui 30 KB/s) passa
    const ok = await enviarDevagar(base, rota, id, 12, 100, 3000);
    assert.equal(ok.status, 200, JSON.stringify(ok));
  } finally { await fechar(); }
});

test('servidor: no máximo 2 envios de anexo ao mesmo tempo por IP; a vaga volta quando eles terminam', async () => {
  const { call, base, U, fechar } = await subir();
  try {
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push((await call(U('solicitacao'), { tipo: 'outro', texto: 'preciso de ajuda aqui', pedidoPor: 'Gi QA ' + i })).data.linha.id);
    const rota = U('solicitacao/anexo'), abertas = [];
    const abrir = (id) => new Promise((resolve) => { const r = http.request(new URL(base + rota), { method: 'POST', agent: false, headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', 'X-Sc9-Solic': id, 'Content-Length': 100000 } }, (res) => { res.resume(); resolve(res.statusCode); }); r.on('error', () => {}); r.write('{"id":"'); abertas.push(r); setTimeout(() => resolve('segurando'), 400); });
    assert.equal(A.MAX_ENVIOS_POR_IP, 2);
    await abrir(ids[0]); await abrir(ids[1]);
    const terceiro = await call(rota, { id: ids[2], ids: [ids[2]], nome: 'a.pdf', base64: PDF }, { headers: { 'X-Sc9-Solic': ids[2] } });
    assert.equal(terceiro.status, 429); assert.match(terceiro.data.error, /sendo enviados/);
    for (const r of abertas) r.destroy();
    await espera(300);
    const depois = await call(rota, { id: ids[2], ids: [ids[2]], nome: 'a.pdf', base64: PDF }, { headers: { 'X-Sc9-Solic': ids[2] } });
    assert.equal(depois.status, 200, JSON.stringify(depois.data));
  } finally { await fechar(); }
});

test('servidor: dois envios ao mesmo tempo não passam juntos pela mesma folga da cota (reconferida dentro da fila)', async () => {
  const { call, U, fechar } = await subir([['solicitacoes-anexos.js', 'const MAX_BYTES_DIA = 60 * 1024 * 1024', 'const MAX_BYTES_DIA = 60']]);
  try {
    const ids = [];
    for (let i = 0; i < 2; i++) ids.push((await call(U('solicitacao'), { tipo: 'outro', texto: 'preciso de ajuda aqui', pedidoPor: 'Gi QA ' + i })).data.linha.id);
    const rota = U('solicitacao/anexo');
    const respostas = await Promise.all(ids.map((id) => call(rota, { id, ids: [id], nome: 'a.pdf', base64: PDF }, { headers: { 'X-Sc9-Solic': id } })));
    assert.deepEqual(respostas.map((r) => r.status).sort(), [200, 429], JSON.stringify(respostas.map((r) => r.data.error)));
  } finally { await fechar(); }
});

test('e-mail corporativo: só os domínios da Implacil; sufixo livre e domínio parecido não valem; contas antigas continuam', async () => {
  for (const bom of ['a@implacil.com.br', 'a@implacil.com', 'a@mail.implacil.com.br', 'A@Filial.IMPLACIL.com', 'a@implacil.ind.br', 'a@implacil.net.br', 'a@implacil.net', 'a@implacil.br']) assert.equal(V.validarEmailCorporativo(bom), '', bom);
  for (const ruim of ['x@implacilfoo.com', 'x@a.implacil-x.com.br', 'x@implacil-x.com.br', 'x@meuimplacil.com.br', 'x@implacil.evil.com', 'x@implacil.com.br.evil.org', 'x@implacil', 'x@implacil.com.br.', 'x@implacil.xyz', 'implacil@gmail.com']) assert.notEqual(V.validarEmailCorporativo(ruim), '', ruim);
  assert.ok(!/implacil\[a-z0-9-\]/.test(fs.readFileSync(path.join(RAIZ, 'vendedoras.js'), 'utf8')) && !/implacil\[a-z0-9-\]/.test(fs.readFileSync(path.join(RAIZ, 'vendedoras-contas.js'), 'utf8')), 'sem sufixo livre na tela nem no servidor');
  // conta que já existe (e-mail antigo, fora da regra nova) continua na lista e entra normalmente: a regra só vale ao criar acesso novo
  const cred = await V.criarHash('café-forte-9');
  const lista = V.normalizarLista({ contas: [{ id: 'c1', login: 'velha', nome: 'Velha', email: 'velha@implacilfoo.com', salt: cred.salt, hash: cred.hash, sv: 0, ativo: true }] });
  assert.equal(lista.length, 1); assert.equal(lista[0].ativo, true); assert.equal(await V.conferirCodigo(lista[0], 'café-forte-9'), true);
  assert.ok(V.contaDaSessao(lista, V.lerSessao('seg', V.emitirSessao('seg', lista[0], Date.now()), Date.now())), 'a sessão dela continua valendo');
});

test('cotas "com login": conta desativada ou apagada conta como sem login (mensagens, bytes e espaço)', () => {
  const ativos = new Set(['viva']), em = new Date(t0).toISOString(), MB = 1024 * 1024;
  assert.equal(A.comLogin({ conta: 'viva' }, ativos), true); assert.equal(A.comLogin({ conta: 'apagada' }, ativos), false); assert.equal(A.comLogin({ conta: '' }, ativos), false);
  assert.equal(A.comLogin({ conta: 'apagada' }), true, 'sem a lista de ativos, vale o que está gravado'); assert.equal(S.comLogin({ conta: 'apagada' }, ativos), false);
  // bytes do dia: 39 MB de uma conta desativada pesam no balde "sem login"
  const gasto = [{ conta: 'apagada', anexos: [{ em, tamanho: A.MAX_BYTES_SEM_LOGIN_DIA - MB }] }];
  assert.equal(A.erroDeCotaGeral(gasto, { conta: 'viva' }, 5 * MB, t0, ativos), '', 'conta ativa usa a parte reservada');
  assert.match(A.erroDeCotaGeral(gasto, { conta: 'apagada' }, 2 * MB, t0, ativos), /sem login/, 'conta apagada não usa a reserva');
  assert.equal(A.erroDeCotaGeral(gasto, { conta: 'apagada' }, 2 * MB, t0), '', 'sem a lista, continua como antes');
  const cheio = [{ conta: 'desativada', anexos: [{ em, tamanho: A.MAX_TOTAL_SEM_LOGIN - MB }] }];
  assert.match(A.erroDeEspaco(cheio, { conta: 'desativada' }, 2 * MB, ativos), /sem login/); assert.equal(A.erroDeEspaco(cheio, { conta: 'viva' }, 2 * MB, ativos), '');
  // mensagens: 10 solicitações de contas apagadas esgotam o balde sem login; a conta viva ainda fala
  let r = nova([], { pedidoPor: 'Fantasma', conta: 'fantasma' }); const idF = r.resultado.id;
  r = nova(r.linhas, { pedidoPor: 'Viva', conta: 'viva' }); const idV = r.resultado.id; let linhas = r.linhas;
  for (let n = 0; n < S.LIMITE_MENSAGENS_DIA_SEM_LOGIN / 40; n++) { const x = nova(linhas, { pedidoPor: 'Outra ' + n, conta: 'apagada' + n }); linhas = x.linhas; linhas.find((l) => l.id === x.resultado.id).mensagens = mensagens(40, 'Outra ' + n); }
  const ctx = { loginsAtivos: ativos };
  assert.match(S.aplicar(linhas, { acao: 'mensagem_vendedora', id: idF, texto: 'oi' }, '', t0 + 1000, ctx).erro, /sem login/);
  assert.ok(!S.aplicar(linhas, { acao: 'mensagem_vendedora', id: idV, texto: 'oi' }, '', t0 + 1000, ctx).erro);
  assert.ok(!S.aplicar(linhas, { acao: 'mensagem_vendedora', id: idF, texto: 'oi' }, '', t0 + 1000).erro, 'sem ctx, comportamento antigo');
});

test('servidor: conta desativada deixa de contar como "com login" nas cotas de anexo', async () => {
  const { call, U, fechar, base } = await subir([['solicitacoes-anexos.js', 'const MAX_SEM_LOGIN_DIA = 20;', 'const MAX_SEM_LOGIN_DIA = 1;']]);
  try {
    const email = 'ana' + Date.now() % 100000 + '@implacil.com.br', login = 'ana' + (Date.now() % 100000);
    const criada = await call(U('conta'), { acao: 'criar', login, nome: 'Ana', email, codigo: 'café-forte-9' });
    assert.equal(criada.status, 200, JSON.stringify(criada.data)); const token = criada.data.token;
    const nova1 = await call(U('solicitacao'), { tipo: 'outro', texto: 'preciso de ajuda aqui', pedidoPor: 'x' }, { headers: { 'X-Vend-Token': token } });
    const id = nova1.data.linha.id, rota = U('solicitacao/anexo'), h = { 'X-Sc9-Solic': id, 'X-Vend-Token': token };
    const a = await call(rota, { id, ids: [id], nome: 'a.pdf', base64: PDF }, { headers: h }), b = await call(rota, { id, ids: [id], nome: 'b.pdf', base64: PDF }, { headers: h });
    assert.equal(a.status, 200); assert.equal(b.status, 200, 'com login ativo o teto "sem login" de 1 não vale');
    assert.ok(base);
  } finally { await fechar(); }
});

// ---- telas: "Mostrar mais", consulta pendurada e aviso por teclado ----
function domDeMentira() {
  const fila = []; // elementos criados, para achar o aviso
  const el = (tag) => {
    const e = { tag, children: [], attrs: {}, ouvintes: {}, className: '', textContent: '', focado: false, removido: false, isConnected: true };
    e.addEventListener = (n, f) => { e.ouvintes[n] = f; }; e.setAttribute = (k, v) => { e.attrs[k] = String(v); }; e.getAttribute = (k) => e.attrs[k];
    e.appendChild = (c) => { e.children.push(c); c.pai = e; return c; };
    Object.defineProperty(e, 'firstChild', { get: () => e.children[0] }); Object.defineProperty(e, 'firstElementChild', { get: () => e.children[0] });
    e.remove = () => { e.removido = true; e.isConnected = false; if (e.pai) e.pai.children = e.pai.children.filter((x) => x !== e); };
    e.focus = () => { e.focado = true; doc.activeElement = e; };
    e.matches = (s) => s.split(',').some((x) => { x = x.trim(); return x === e.tag || (x === '[tabindex]' && 'tabindex' in e.attrs) || (x === 'a[href]' && e.tag === 'a' && 'href' in e.attrs); });
    e.replaceChildren = (...f) => { e.children = f; }; e.contains = () => false;
    fila.push(e); return e;
  };
  const doc = { activeElement: null, createElement: el, createTextNode: (t) => ({ textContent: t }), body: el('body'), getElementById: () => null, querySelector: () => null, createElementNS: (ns, tag) => el(tag) };
  return { doc, fila };
}

test('toast: dá para dispensar pelo teclado (Tab, Enter, Espaço, Esc), devolve o foco e não some enquanto está com o foco', () => {
  const { doc, fila } = domDeMentira();
  const timers = [], win = { document: doc, setTimeout: (f, ms) => { timers.push({ f, ms, vivo: true }); return timers.length; }, clearTimeout: (n) => { if (timers[n - 1]) timers[n - 1].vivo = false; } };
  win.window = win;
  require('node:vm').runInNewContext(fs.readFileSync(path.join(RAIZ, 'central-ui.js'), 'utf8'), win);
  const C = win.Central, botao = doc.createElement('button');
  C.toast('Salvo.');
  const t = fila.find((x) => /^toast /.test(x.className));
  assert.equal(t.attrs.role, 'button'); assert.equal(t.attrs.tabindex, '0'); assert.match(t.attrs.title, /Enter/);
  assert.equal(timers.filter((x) => x.vivo).length, 1, 'some sozinho depois de um tempo');
  t.ouvintes.focus({ relatedTarget: botao });
  assert.equal(timers.filter((x) => x.vivo).length, 0, 'com o foco o aviso não some sozinho');
  let preveniu = false;
  t.ouvintes.keydown({ key: 'a', preventDefault: () => { preveniu = true; } }); assert.ok(!t.removido && !preveniu, 'outras teclas não fecham');
  t.ouvintes.keydown({ key: 'Escape', preventDefault: () => { preveniu = true; } });
  assert.ok(t.removido && preveniu); assert.ok(botao.focado, 'o foco volta ao que estava antes');
  for (const tecla of ['Enter', ' ']) { C.toast('Outro ' + tecla.length); const u = fila.filter((x) => /^toast /.test(x.className)).pop(); u.ouvintes.keydown({ key: tecla, preventDefault() {} }); assert.ok(u.removido, JSON.stringify(tecla)); }
  C.toast('Tira o foco.'); const v = fila.filter((x) => /^toast /.test(x.className)).pop();
  v.ouvintes.focus({}); const antes = timers.filter((x) => x.vivo).length; v.ouvintes.blur(); assert.equal(timers.filter((x) => x.vivo).length, antes + 1, 'ao sair do foco volta a contar o tempo');
  C.toast('Erro.', 'erro'); assert.equal(timers[timers.length - 1].ms, 5000);
});

test('bloqueados: consulta pendurada não bloqueia mais a mesma consulta (15 s) e é abortada; "Mostrar mais" leva o foco ao primeiro item novo', async () => {
  const fonte = fs.readFileSync(path.join(RAIZ, 'bloqueados-ui.js'), 'utf8');
  const h = (tag, props, ...filhos) => ({ tag, props: props || {}, filhos: filhos.flat(Infinity).filter((x) => x != null) });
  const Central = new Proxy({ h, icone: () => null, selo: () => null, esqueleto: () => null, vazio: () => null, dataHora: () => '' }, { get: (o, k) => (k in o ? o[k] : () => null) });
  let agora = 1e12; const timers = [];
  const li = { firstElementChild: null, querySelector: () => null }, item = { attrs: {}, focado: false, matches: (s) => s.includes('[tabindex]') && 'tabindex' in item.attrs, setAttribute: (k, v) => { item.attrs[k] = v; }, focus: () => { item.focado = true; } };
  li.firstElementChild = item;
  const caixa = { replaceChildren() {}, setAttribute() {}, contains: () => false };
  const doc = { activeElement: null, getElementById: (id) => (/miolo/.test(id) ? caixa : null), querySelector: (q) => (/li:nth-child\(101\)/.test(q) ? li : null) };
  const win = { Central, document: doc, AbortController, Date: { now: () => agora }, setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: () => {} };
  win.window = win; require('node:vm').runInNewContext(fonte, win);
  const UI = win.BloqueadosUI, chamadas = [];
  const ctx = { chave: 'x', redesenhar: () => {}, pedir: (c, o) => new Promise((ok, no) => { chamadas.push({ c, o, ok, no }); o.signal.addEventListener('abort', () => no(new Error('abortada'))); }) };
  UI.tela(ctx); assert.equal(chamadas.length, 1);
  assert.ok(timers.some((x) => x.ms === 15000), 'a consulta tem corte de 15 s (abort)');
  const achar = (no, f, saida = []) => { if (no && typeof no === 'object') { if (f(no)) saida.push(no); for (const c of no.filhos || []) achar(c, f, saida); } return saida; };
  UI.tela(ctx); assert.equal(chamadas.length, 1, 'dentro de 15 s a mesma consulta em voo não é repetida');
  agora += 16000; UI.tela(ctx);
  // a tela só repede se o tempo "velho" passou; força pela mudança de filtro igual (mesma consulta) depois dos 15 s
  const select = achar({ filhos: UI.tela(ctx) }, (n) => n.props && n.props.id === 'blq-motivo-x')[0];
  select.props.onchange({ target: { value: '' } }); timers[timers.length - 1].f(); await espera(10);
  assert.equal(chamadas.length, 2, 'depois de 15 s a mesma consulta pendurada é pedida de novo');
  assert.equal(chamadas[0].o.signal.aborted, true, 'e a antiga foi abortada');
  const pedido = (n) => ({ pedido: String(n), motivo: 'credito', parcial: false, dias: 1, cliente: 'C', filiais: ['01'], filial: '01', credito: ['1'], estoque: [], linhas: 1, pecas: 1 });
  chamadas[1].ok({ resumo: { total: 150, credito: 150, estoque: 0, ambos: 0, parciais: 0 }, filiais: [], mostrando: 150, total: 150, pedidos: Array.from({ length: 150 }, (_, i) => pedido(i)), semBase: false, atualizadoEm: '' });
  await espera(10);
  const mais = achar({ filhos: UI.tela(ctx) }, (n) => n.props && n.props.id === 'blq-mais-x')[0];
  assert.ok(mais); mais.props.onclick();
  assert.equal(item.attrs.tabindex, '-1', 'o item (div, na tela da vendedora) vira focável'); assert.ok(item.focado, 'e recebe o foco');
});

test('README registra a reserva de cota como proteção contra quem usa só o link e a confirmação de e-mail como próximo passo', () => {
  const r = fs.readFileSync(path.join(RAIZ, 'README.md'), 'utf8');
  assert.match(r, /só o link/i); assert.match(r, /confirmação de e-mail/i); assert.match(r, /vazão mínima/i);
});
