// Captura as telas REAIS da área das vendedoras, num servidor local com dados 100% fictícios. Uso:
//   NODE_PATH=$(npm root -g) node videos/fonte/gravar.cjs /tmp/quadros
// Grava <cena>.png (390x844, 2x) e cenas.json (onde recortar e o que destacar) na pasta indicada. Não usa Supabase nem dados reais.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..', '..');
const SAIDA = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'sc9-quadros'));
const dias = (n, h = 12) => { const d = new Date(Date.now() - n * 864e5); d.setUTCHours(h, 10, 0, 0); return d.toISOString(); };
const pedido = (o) => Object.assign({ armazem: 'Cambuci', nf: '', cliente: '001', dt: dias(1), dtLiberacaoHora: dias(1), qt: 5, itens: 2, status: 'Pendente', transportadora: '4', separador: '', conferente: '' }, o);
const BASE = {
  orders: [
    pedido({ pedido: '900101', nome: 'CLINICA EXEMPLO', pickStart: dias(1, 13), pickEnd: dias(1, 15), separador: 'EQUIPE', confStart: dias(1, 16) }),
    pedido({ pedido: '900102', nome: 'ODONTO MODELO' }),
    pedido({ pedido: '900103', nome: 'CONSULTORIO TESTE', nf: '700001', status: 'Liberado', pickEnd: dias(1, 14), confEnd: dias(1, 16), separador: 'EQUIPE', conferente: 'EQUIPE' })
  ],
  faturamento: [['700001', dias(1, 17)]], entregaInfo: [], valores: [], items: [], warehousesPresent: ['Cambuci'], cutoff: new Date().toISOString().slice(0, 10),
  itemNames: [['999001', 'PRODUTO DE EXEMPLO RESINA A2'], ['999002', 'PRODUTO DE EXEMPLO RESINA A3'], ['999003', 'PRODUTO DE EXEMPLO BROCA 2MM']],
  saldoPorLote: [['LT-TESTE1', { itens: [{ arm: '01', produto: '999001', saldo: 40 }, { arm: 'BH', produto: '999001', saldo: 6 }] }], ['LT-TESTE2', { itens: [{ arm: '01', produto: '999002', saldo: 12 }] }]],
  bloqueioPorPedido: [
    ['900201', { c: ['01'], e: [], n: 2, qt: 6, nome: 'CLINICA FICTICIA', arm: 'Cambuci', dt: dias(6) }],
    ['900202', { c: [], e: ['02'], n: 1, qt: 3, nome: 'ODONTO EXEMPLO', arm: 'BH', dt: dias(3) }]
  ]
};

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-video-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'RENDER']) delete process.env[k];
  Object.assign(process.env, { PORT: '0', APP_PASSWORD: crypto.randomUUID(), SESSION_SECRET: crypto.randomUUID(), NODE_ENV: 'test' });
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const H = { 'Content-Type': 'application/json', 'X-Sc9-App': '1' };
  const login = await fetch(base + '/api/login', { method: 'POST', headers: H, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const admin = async (url, corpo) => { const r = await fetch(base + url, { method: corpo ? 'POST' : 'GET', headers: { ...H, Cookie: cookie }, body: corpo ? JSON.stringify(corpo) : undefined }); const j = await r.json(); if (!r.ok) throw new Error(url + ' ' + JSON.stringify(j)); return j; };
  await admin('/api/save', BASE);
  const k = (await admin('/api/vendedoras-link', { acao: 'gerar' })).token;

  fs.mkdirSync(SAIDA, { recursive: true });
  const browser = await chromium.launch({ args: ['--lang=pt-BR'], env: { ...process.env, LANG: 'pt_BR.UTF-8', LANGUAGE: 'pt_BR' } });
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', reducedMotion: 'reduce' })).newPage();
  const erros = []; page.on('pageerror', (e) => erros.push(e.message));
  const url = (extra = '') => base + '/vendedoras.html?k=' + encodeURIComponent(k) + extra;
  const abrir = async (extra) => { await page.goto(url(extra)); await page.waitForSelector('.pagina'); await page.waitForTimeout(700); };
  // o cartão do próprio vídeo fica fechado durante a gravação
  await page.addInitScript(() => { try { localStorage.setItem('sc9v_video', '"fechado"'); } catch (e) { /* ok */ } });
  const cenas = {};
  const espera = (ms = 450) => page.waitForTimeout(ms);
  // alvo: o que destacar. topo: o que deve ficar no alto do recorte (padrão: o alvo).
  // centro: true põe o alvo no meio da tela (para botões no fim de um resumo)
  async function foto(id, alvo, topo, centro) {
    await espera();
    const el = alvo ? page.locator(alvo).first() : null, t = topo ? page.locator(topo).first() : el;
    if (t) { await t.evaluate((n, meio) => { n.scrollIntoView({ block: meio ? 'center' : 'start' }); if (!meio && !n.closest('.gaveta-corpo')) window.scrollBy(0, -110); }, Boolean(centro)); await espera(250); }
    await page.evaluate(() => document.querySelectorAll('.toast,.toasts').forEach((n) => n.remove()));
    const caixa = el ? await el.boundingBox() : null;
    const tc = t ? await t.boundingBox() : null;
    await page.screenshot({ path: path.join(SAIDA, id + '.png') });
    cenas[id] = { alvo: caixa, topo: tc ? tc.y : 0 };
    console.log('foto', id, JSON.stringify(caixa));
  }
  const botao = (nome) => page.getByRole('button', { name: nome }).first();
  const nav = async (nome) => { await page.locator('nav.nav button', { hasText: nome }).click(); await espera(600); };

  /* 1. Acompanhar */
  await abrir(); await nav('Acompanhar');
  await page.fill('#q-pedido', '900101');
  await foto('a1', 'form.busca', '.hero');
  await botao('Consultar pedido').click(); await page.waitForSelector('.res-card'); await espera(900);
  await foto('a2', '.res-card .trilha-bloco', '.res-card');
  await foto('a3', '.msg-card');

  /* 2. O que você precisa? */
  await abrir();
  const digitar = async (txt) => { await page.fill('#ini-pedidos', txt); await page.locator('#ini-pedidos').dispatchEvent('change'); await espera(900); };
  await digitar('900101, 900102, 900103');
  await foto('b1', '.ini-fichas', '.sol-passo');
  await foto('b2', '.ini-cartoes', '.sol-passo[aria-label="Assuntos"]');
  await digitar('900103');
  await page.locator('.ini-cartao', { hasText: 'Corrigir ou cancelar' }).click(); await espera(900);
  await foto('b3', '[role="radiogroup"][aria-label="Ação"]', 'section[aria-label="O que você precisa"]');
  await digitar('900101, 900102, 900103');
  await botao('Conferir a situação').click(); await espera(900); // refaz a consulta e redesenha as opções
  await page.locator('.sol-op', { hasText: 'Cancelar o pedido' }).click(); await espera(900);
  await foto('b4', '.ini-lote', 'section[aria-label="Pedidos desta solicitação"]');
  await page.fill('#ini-c-motivo', 'O cliente desistiu da compra (exemplo).');
  await page.fill('#ini-nome', 'Vendedora Exemplo');
  await page.locator('.sol-enviar').click(); await page.waitForSelector('.protocolo-ok'); await espera(900);
  await foto('b5', '.protocolo-ok .codigo', '.protocolo-ok');

  /* 3. Transferência */
  await abrir();
  await page.locator('.ini-cartao', { hasText: 'Transferência e estoque' }).click(); await page.waitForSelector('.sol-locais'); await espera(800);
  const selects = page.locator('.sol-locais select');
  await selects.nth(0).selectOption('Cambuci'); await espera(); await page.locator('.sol-locais select').nth(1).selectOption('01'); await espera();
  await page.locator('.sol-locais select').nth(2).selectOption('BH'); await espera(); await page.locator('.sol-locais select').nth(3).selectOption('01'); await espera();
  await foto('t1', '.sol-locais', '.sol-passo');
  const busca = page.locator('input[role="combobox"]').first();
  await busca.click(); await busca.pressSequentially('resina', { delay: 40 }); await page.waitForSelector('li.sol-sug-item'); await espera(600);
  await foto('t2', 'ul.sol-sug', '.sol-item');
  await page.locator('li.sol-sug-item', { hasText: '999001' }).click(); await espera(600);
  await page.locator('input[id^="sv-qt-"]').first().fill('4'); await espera();
  await foto('t3', '.sol-item-campos', '.sol-item');
  await page.fill('#sv-nome', 'Vendedora Exemplo').catch(() => {});
  await botao('Revisar pedido').click(); await page.waitForSelector('text=Confira antes de enviar'); await espera(600);
  await foto('t4', '.sol-enviar', null, true);
  await botao('Confirmar e enviar').click(); await page.waitForSelector('.protocolo-ok'); await espera(900);

  /* 4. Minhas: a primeira visita marca tudo como visto; depois a logística responde */
  await abrir(); await nav('Minhas'); await espera(1200);
  const todas = async () => { const j = await admin('/api/solicitacoes'); return j.ativos.concat(j.demais); };
  const linhas = await todas();
  const transf = linhas.find((l) => l.tipo === 'transferencia_peca'), canc = linhas.find((l) => l.tipo === 'cancelar_pedido');
  await admin('/api/solicitacoes', { acao: 'status', id: canc.id, status: 'concluida', resposta: 'Pedido cancelado antes da separação (resposta de exemplo).' });
  await admin('/api/solicitacoes', { acao: 'mensagem', id: transf.id, texto: 'Pode confirmar para qual cliente de BH vai a peça? (exemplo)', pedirResposta: true });
  await abrir(); await nav('Minhas'); await page.waitForSelector('.minha-nova'); await espera(900);
  await foto('m1', '.minha-nova', '.abas-pequenas');
  await page.locator('.abas-pequenas button', { hasText: 'Concluídas' }).click(); await espera(500);
  await page.locator('.sol-minha', { hasText: /Cancelar/ }).first().click(); await page.waitForSelector('.gaveta-corpo'); await espera(700);
  await foto('m2', '.gaveta .sol-resposta');
  await foto('m3', '.gaveta button:has-text("Pedir de novo")', '.gaveta .sol-resposta');
  await foto('v3', '.gaveta .sol-conversa-form', '.gaveta .sol-bloco-conversa');
  await page.getByRole('button', { name: 'Fechar' }).first().click(); await espera();

  /* 5. Conversa e anexos */
  await page.locator('.abas-pequenas button', { hasText: 'Abertas' }).click(); await espera(500);
  await page.locator('.sol-minha', { hasText: /Transfer/ }).first().click(); await page.waitForSelector('.gaveta-corpo'); await espera(700);
  await foto('v1', '.gaveta .sol-bloco-conversa', '.gaveta .gaveta-corpo > .aviso');
  await foto('v2', '.gaveta section[aria-label="Anexos"]');

  /* 6. Pedidos bloqueados */
  await abrir(); await page.waitForSelector('.ini-bloqueados >> text=(2)').catch(() => {});
  await foto('q1', '.ini-bloqueados', '.sol-passo[aria-label="Assuntos"]');
  await page.locator('.ini-bloqueados').click(); await page.waitForSelector('.blq-lista'); await espera(700);
  await foto('q2', '.blq-filtros');
  await page.locator('.blq-item', { hasText: '900201' }).click(); await page.waitForSelector('.res-card'); await espera(900);
  await foto('q3', '.res-card .status-destaque', '.res-card');

  fs.writeFileSync(path.join(SAIDA, 'cenas.json'), JSON.stringify(cenas, null, 1));
  if (erros.length) console.log('ERROS DA PÁGINA', erros);
  await browser.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(erros.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
