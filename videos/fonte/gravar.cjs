// Captura as telas REAIS da área das vendedoras, num servidor local com dados 100% fictícios. Uso:
//   NODE_PATH=$(npm root -g) node videos/fonte/gravar.cjs /tmp/quadros
// Grava <cena>.png (390x844, 2x) e cenas.json (onde recortar e o que destacar) na pasta indicada. Não usa Supabase nem dados reais.
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { chromium } = require('playwright');

const RAIZ = path.join(__dirname, '..', '..');
const SAIDA = path.resolve(process.argv[2] || path.join(os.tmpdir(), 'sc9-quadros'));
const horas = (n) => new Date(Date.now() - n * 36e5).toISOString();
const dias = (n, h = 12) => { const d = new Date(Date.now() - n * 864e5); d.setUTCHours(h, 10, 0, 0); return d.toISOString(); };
// nota do faturamento em lote: o dia 28 (ou depois) mais recente, às 18:32 em São Paulo; o pedido chegou 3 horas antes e a nota saiu ANTES da separação
const notaLote = (() => { const d = new Date(Date.now() - 864e5); while (d.getUTCDate() < 28) d.setUTCDate(d.getUTCDate() - 1); d.setUTCHours(21, 32, 0, 0); return d; })();
const pedido = (o) => Object.assign({ armazem: 'Cambuci', nf: '', cliente: '001', dt: dias(1), dtLiberacaoHora: dias(1), qt: 5, itens: 2, status: 'Pendente', transportadora: '4', separador: '', conferente: '' }, o);
const BASE = {
  orders: [
    pedido({ pedido: '900101', nome: 'CLINICA EXEMPLO', pickStart: dias(1, 13), pickEnd: dias(1, 15), separador: 'EQUIPE', confStart: dias(1, 16) }),
    pedido({ pedido: '900102', nome: 'ODONTO MODELO' }),
    pedido({ pedido: '900103', nome: 'CONSULTORIO TESTE', nf: '700001', status: 'Liberado', pickEnd: dias(1, 14), confEnd: dias(1, 16), separador: 'EQUIPE', conferente: 'EQUIPE' }),
    // aviso de corte: Brasil (corte das 17h), liberado há 5 horas e ainda sem separar
    pedido({ pedido: '900104', nome: 'LABORATORIO ORBITA', transportadora: '2', dt: horas(5), dtLiberacaoHora: horas(5) }),
    // retirada (Retira 02): separado, conferido, com nota e já na expedição (a saída é registrada abaixo)
    pedido({ pedido: '900105', nome: 'CLINICA SORRISO EXEMPLO', transportadora: '5', nf: '700002', status: 'Liberado', dt: horas(6), dtLiberacaoHora: horas(6), pickStart: horas(5), pickEnd: horas(4), confStart: horas(3), confEnd: horas(2), separador: 'EQUIPE', conferente: 'EQUIPE' }),
    // Brasil com nota e já na expedição: provável saída hoje, na coleta
    pedido({ pedido: '900106', nome: 'ODONTO CENTRAL EXEMPLO', transportadora: '2', nf: '700003', status: 'Liberado', dt: horas(6), dtLiberacaoHora: horas(6), pickStart: horas(5), pickEnd: horas(4), confStart: horas(3), confEnd: horas(2), separador: 'EQUIPE', conferente: 'EQUIPE' }),
    // faturamento do fechamento do mês: nota emitida ANTES de separar (o pedido ainda está aguardando a separação)
    pedido({ pedido: '900108', nome: 'CLINICA FECHAMENTO EXEMPLO', nf: '700004', status: 'Liberado', dt: new Date(+notaLote - 3 * 36e5).toISOString(), dtLiberacaoHora: new Date(+notaLote - 3 * 36e5).toISOString() }),
    // separação registrada, mas ainda sem conferência nem saída: no aviso de prazo, "falta conferir e descer para a expedição"
    pedido({ pedido: '900110', nome: 'ODONTO PRAZO EXEMPLO', transportadora: '2', dt: horas(5), dtLiberacaoHora: horas(5), pickStart: horas(4), pickEnd: horas(3), separador: 'EQUIPE' }),
    // bloqueio PARCIAL: uma parte anda, a outra está bloqueada por crédito
    pedido({ pedido: '900107', nome: 'CLINICA PARCIAL EXEMPLO', dt: horas(3), dtLiberacaoHora: horas(3) })
  ],
  faturamento: [['700001', dias(1, 17)], ['700002', horas(2)], ['700003', horas(2)], ['700004', notaLote.toISOString()]], entregaInfo: [], valores: [], items: [], warehousesPresent: ['Cambuci'], cutoff: new Date().toISOString().slice(0, 10),
  itemNames: [['999001', 'PRODUTO DE EXEMPLO RESINA A2'], ['999002', 'PRODUTO DE EXEMPLO RESINA A3'], ['999003', 'PRODUTO DE EXEMPLO BROCA 2MM']],
  saldoPorLote: [['LT-TESTE1', { itens: [{ arm: '01', produto: '999001', saldo: 40 }, { arm: 'BH', produto: '999001', saldo: 6 }] }], ['LT-TESTE2', { itens: [{ arm: '01', produto: '999002', saldo: 12 }] }]],
  bloqueioPorPedido: [
    ['900201', { c: ['01'], e: [], n: 2, qt: 6, nome: 'CLINICA FICTICIA', arm: 'Cambuci', dt: dias(6) }],
    ['900202', { c: [], e: ['02'], n: 1, qt: 3, nome: 'ODONTO EXEMPLO', arm: 'BH', dt: dias(3) }],
    ['900107', { c: ['01'], e: [], n: 1, qt: 2, nome: 'CLINICA PARCIAL EXEMPLO', arm: 'Cambuci', dt: horas(3) }]
  ]
};

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-video-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  // só na CÓPIA temporária usada na gravação: sem o limite de consultas por IP (a gravação consulta dezenas de vezes em poucos minutos)
  const srv = path.join(dir, 'server.js');
  fs.writeFileSync(srv, fs.readFileSync(srv, 'utf8').replace('function limiteVendedoras(chave, max, janelaMs) {', 'function limiteVendedoras(chave, max, janelaMs) { if (process.env.SC9_SEM_LIMITE) return false;'));
  process.env.SC9_SEM_LIMITE = '1';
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
  for (const ped of ['900105', '900106']) await admin('/api/saida/bipar', { pedido: ped }); // "Saída para expedição" feita agora
  const k = (await admin('/api/vendedoras-link', { acao: 'gerar' })).token;

  fs.mkdirSync(SAIDA, { recursive: true });
  const browser = await chromium.launch({ args: ['--lang=pt-BR'], env: { ...process.env, LANG: 'pt_BR.UTF-8', LANGUAGE: 'pt_BR' } });
  const novaPagina = async () => { const p = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'pt-BR', timezoneId: 'America/Sao_Paulo', reducedMotion: 'reduce' })).newPage(); p.on('pageerror', (e) => erros.push(e.message));
    // o cartão do próprio vídeo fica fechado durante a gravação
    await p.addInitScript(() => { try { localStorage.setItem('sc9v_video', '"fechado"'); } catch (e) { /* ok */ } }); return p; };
  const erros = [];
  let page = await novaPagina();
  const url = (extra = '') => base + '/vendedoras.html?k=' + encodeURIComponent(k) + extra;
  const abrir = async (extra) => { await page.goto(url(extra)); await page.waitForSelector('.pagina'); await page.waitForTimeout(700); };
  const cenas = {};
  const espera = (ms = 450) => page.waitForTimeout(ms);
  // alvo: o que destacar. topo: o que deve ficar no alto do recorte (padrão: o alvo).
  // centro: true põe o alvo no meio da tela (para botões no fim de um resumo)
  async function foto(id, alvo, topo, centro, ate, manter) {
    await espera();
    const el = alvo ? page.locator(alvo).first() : null, t = topo ? page.locator(topo).first() : el;
    if (t) { await t.evaluate((n, meio) => { n.scrollIntoView({ block: meio ? 'center' : 'start' }); if (!meio && !n.closest('.gaveta-corpo')) window.scrollBy(0, -110); }, Boolean(centro)); await espera(250); }
    if (!manter) await page.evaluate(() => document.querySelectorAll('.toast,.toasts').forEach((n) => n.remove()));
    let caixa = el ? await el.boundingBox() : null;
    if (caixa && ate) { const b2 = await page.locator(ate).first().boundingBox(); if (b2) { const y2 = Math.max(caixa.y + caixa.height, b2.y + b2.height); caixa = { x: Math.min(caixa.x, b2.x), y: Math.min(caixa.y, b2.y), width: Math.max(caixa.width, b2.width), height: y2 - Math.min(caixa.y, b2.y) }; } }
    const tc = t ? await t.boundingBox() : null;
    await page.screenshot({ path: path.join(SAIDA, id + '.png') });
    cenas[id] = { alvo: caixa, topo: tc ? tc.y : 0 };
    console.log('foto', id, JSON.stringify(caixa));
  }
  const botao = (nome) => page.getByRole('button', { name: nome }).first();
  const nav = async (nome) => { await page.locator('nav.nav button', { hasText: nome }).click(); await espera(600); };

  const menu = async (nome) => { await nav(nome); };
  const consultar = async (pedido) => { await abrir(); await page.fill('#q-pedido', pedido); await botao('Consultar pedido').click(); await page.waitForSelector('.ped-card, .res-card'); await espera(900); };
  const maisOpcoes = async () => { const d = page.locator('details.ped-mais'); if (!(await d.getAttribute('open')) && (await d.getAttribute('open')) !== '') await d.locator('summary').click(); await espera(500); };

  /* 1. Acompanhar */
  await abrir();
  await foto('a1', '.landing form', '.landing');
  await consultar('900101');
  await foto('a2', '.ped-topo', '.ped-card', false, '.ped-situacao');
  await foto('a3', '.ped-tempo-tit', '.ped-tempo-tit', false, '.ped-passo:nth-child(2)');
  // cores: a última etapa verde, a azul (atual) e a primeira cinza
  await page.evaluate(() => { const f = [...document.querySelectorAll('.ped-passo.feita')].pop(), c = document.querySelector('.ped-passo.pendente'); f.id = 'v-feita'; c.id = 'v-pendente'; });
  await foto('a4', '#v-feita', '.ped-passo.atual', true, '#v-pendente');
  await foto('a5', '.ped-passo.atual .ped-passo-n', '.ped-passo.atual', true);
  // faturamento do fechamento do mês: a nota sai antes da separação
  await consultar('900108');
  await page.evaluate(() => { const n = [...document.querySelectorAll('.ped-passo')].find((e) => /Nota fiscal emitida/.test(e.textContent)); n.id = 'v-nota'; });
  await foto('a6', '#v-nota', '.ped-passo:nth-child(1)', false, '.ped-passo:nth-child(1)');
  await foto('a7', '.ped-aviso-nota', '.ped-aviso-nota', true);
  // o mesmo pedido, no alto: a situação diz que ainda não está pronto (a nota sozinha não prova nada)
  await page.evaluate(() => window.scrollTo(0, 0)); await espera(300);
  await foto('a6b', '.ped-topo', '.ped-card', false, '.ped-situacao');
  // pedido que já desceu para a expedição (planilha Saída p/ Expedição): só a saída prova que está pronto
  await consultar('900106');
  await foto('a10', '.ped-topo', '.ped-card', false, '.ped-situacao');
  await page.evaluate(() => { const n = [...document.querySelectorAll('.ped-passo')].find((e) => /Na expedição/.test(e.textContent)); n.id = 'v-exp'; });
  await foto('a11', '#v-exp', '#v-exp', true);
  await consultar('900101');
  await foto('a8', '.ped-atualizado', '.ped-atualizado', false, '.ped-acoes');
  await maisOpcoes();
  await foto('a9', '.ped-msg');

  /* 2. Solicitar prioridade e acompanhar a resposta */
  await consultar('900101');
  await foto('pr1', '.ped-prio', '.ped-acoes', true);
  await botao('Solicitar prioridade').click(); await page.waitForSelector('.gaveta select'); await espera(700);
  await page.locator('.gaveta select').selectOption({ index: 1 });
  await page.locator('.gaveta .niveis label', { hasText: 'Alta' }).click().catch(() => {});
  await page.fill('.gaveta input[placeholder*="Ana"]', 'Vendedora Exemplo').catch(() => {});
  await foto('pr2', '.gaveta select', '.gaveta-corpo', false, '.gaveta .niveis');
  await page.locator('.gaveta').getByRole('button', { name: 'Enviar solicitação' }).click(); await page.waitForSelector('text=Número para acompanhar'); await espera(900);
  await foto('pr3', '.gaveta .resumo-lista', '.gaveta-corpo');
  await page.getByRole('button', { name: /Ver em .Minhas solicitações/ }).first().click(); await espera(1200);
  await foto('pr4', '.sol-minha, .cartao-solicitacao, .card', '.pagina');

  /* 3. Pedir ajuda */
  await abrir(); await nav('Pedir ajuda');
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
  await foto('b4b', '.ini-lote li:first-child', 'section[aria-label="Pedidos desta solicitação"]');
  await page.fill('#ini-c-motivo', 'O cliente desistiu da compra (exemplo).');
  await page.fill('#ini-nome', 'Vendedora Exemplo');
  await page.locator('.sol-enviar').click(); await page.waitForSelector('.protocolo-ok'); await espera(900);
  await foto('b5', '.protocolo-ok .codigo', '.protocolo-ok');

  /* 4. Transferência */
  await abrir(); await nav('Pedir ajuda');
  await page.locator('.ini-cartao', { hasText: 'Transferência e estoque' }).click(); await page.waitForSelector('.sol-locais'); await espera(800);
  await page.locator('.sol-locais select').nth(0).selectOption('Cambuci'); await espera(); await page.locator('.sol-locais select').nth(1).selectOption('01'); await espera();
  await page.locator('.sol-locais select').nth(2).selectOption('BH'); await espera(); await page.locator('.sol-locais select').nth(3).selectOption('01'); await espera();
  await foto('t1', '.sol-locais', '.sol-passo');
  const busca = page.locator('input[role="combobox"]').first();
  await busca.click(); await busca.pressSequentially('resina', { delay: 40 }); await page.waitForSelector('li.sol-sug-item'); await espera(600);
  await foto('t2', 'ul.sol-sug', '.sol-item');
  await page.locator('li.sol-sug-item', { hasText: '999001' }).click(); await espera(600);
  await page.locator('input[id^="sv-qt-"]').first().fill('4'); await espera();
  await foto('t3', '.sol-item-campos', '.sol-item');
  await foto('t5', '.sol-pq');
  await page.fill('#sv-nome', 'Vendedora Exemplo').catch(() => {});
  await botao('Revisar pedido').click(); await page.waitForSelector('text=Confira antes de enviar'); await espera(600);
  await foto('t4', '.sol-enviar', null, true);
  await botao('Confirmar e enviar').click(); await page.waitForSelector('.protocolo-ok'); await espera(900);

  /* 5. Minhas: a primeira visita marca tudo como visto; depois a logística responde */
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

  /* 6. Conversa e anexos */
  await page.locator('.abas-pequenas button', { hasText: 'Abertas' }).click(); await espera(500);
  await page.locator('.sol-minha', { hasText: /Transfer/ }).first().click(); await page.waitForSelector('.gaveta-corpo'); await espera(700);
  await foto('v1', '.gaveta .sol-bloco-conversa', '.gaveta .gaveta-corpo > .aviso');
  await foto('v2', '.gaveta section[aria-label="Anexos"]');

  /* 6b. Prioridade: o retorno da central de gestão (decisão, setor responsável, situação, justificativa e conclusão) */
  await page.getByRole('button', { name: 'Fechar' }).first().click(); await espera();
  const listaPrio = async () => { const j = await admin('/api/prioridades'); return j.ativos.concat(j.demais || [], j.finalizadas || []); };
  const prioA = (await listaPrio()).find((l) => l.pedido === '900101');
  await consultar('900102'); // segunda solicitação, feita pela tela (fica no aparelho, como a primeira): esta a logística não aprova
  await botao('Solicitar prioridade').click(); await page.waitForSelector('.gaveta select'); await espera(700);
  await page.locator('.gaveta select').selectOption({ index: 1 });
  await page.locator('.gaveta .niveis label', { hasText: 'Alta' }).click().catch(() => {});
  await page.fill('.gaveta input[placeholder*="Ana"]', 'Vendedora Exemplo').catch(() => {});
  await page.locator('.gaveta').getByRole('button', { name: 'Enviar solicitação' }).click(); await page.waitForSelector('text=Número para acompanhar', { timeout: 8000 }).catch(async (e) => { console.log('DEBUG', (await page.locator('.gaveta').innerText()).replace(/\n+/g, ' | ').slice(0, 800)); throw e; }); await espera(700);
  const prioB = (await listaPrio()).find((l) => l.pedido === '900102');
  await admin('/api/prioridades', { acao: 'encaminhar', id: prioA.id, setor: 'separacao', aprovar: true, texto: 'Aprovada, é para hoje (exemplo).' });
  await admin('/api/prioridades', { acao: 'aceitar', id: prioA.id });
  await admin('/api/prioridades', { acao: 'status', id: prioB.id, status: 'nao_aprovada', resposta: 'O pedido já está na conferência: não há como passar na frente (resposta de exemplo).' });
  const abrirPrio = async (aba, pedido) => {
    await abrir(); await nav('Minhas'); await espera(900);
    await page.locator('.abas-pequenas button', { hasText: aba }).click(); await espera(500);
    await page.locator('.cartao-lista', { hasText: 'Pedido ' + pedido }).first().click({ timeout: 6000 }).catch(async (e) => { console.log('DEBUG', aba, pedido, (await page.locator('main, .pagina').first().innerText()).replace(/\n+/g, ' | ').slice(0, 900)); throw e; }); await page.waitForSelector('.gx-ret'); await espera(800);
  };
  await abrirPrio('Abertas', '900101');
  await foto('pr5', '.gx-ret .resumo-lista', '.gx-ret');
  await page.getByRole('button', { name: 'Fechar' }).first().click(); await espera();
  await abrirPrio('Concluídas', '900102');
  await foto('pr6', '.gx-ret .aviso', '.gx-ret .resumo-lista');
  await page.getByRole('button', { name: 'Fechar' }).first().click(); await espera();
  await admin('/api/prioridades', { acao: 'finalizar', id: prioA.id, motivo: 'A separação foi feita na frente dos outros pedidos (exemplo).', confirmar: true });
  await abrirPrio('Concluídas', '900101');
  await foto('pr7', '.gx-ret .ok', '.gx-ret .resumo-lista');
  await page.getByRole('button', { name: 'Fechar' }).first().click(); await espera();

  /* 7. Pedido bloqueado: só aparece quando a vendedora digita o número (a lista de bloqueados não existe mais para ela) */
  await abrir();
  await page.fill('#q-pedido', '900201');
  await foto('q1', '.landing form', '.landing');
  await consultar('900201');
  await foto('q3', '.ped-topo', '.ped-card', false, '.ped-situacao');
  await foto('q3m', '.ped-situacao', '.ped-card');
  await foto('q3b', '.res-card .fatos, .ped-card .fatos');
  await consultar('900107');
  await foto('q5', '.ocorrencia');

  /* 8. Retirada e prazo de hoje */
  await consultar('900105');
  await foto('p1', '.rx-retirada', '.ped-card');
  await consultar('900104');
  await foto('r1', '.rx-aviso-risco');
  await consultar('900110');
  await foto('r1b', '.rx-aviso-risco');
  await consultar('900106');
  console.log('TEXTO 900106:', (await page.locator('.ped-card').first().innerText()).replace(/\n+/g, ' | ').slice(0, 600));
  await foto('r2', '.ped-situacao');

  /* 9. Cadastro: aparelho NOVO (sem consultas nem acesso guardados); depois dele a página fica "logada" */
  page = await novaPagina();
  await abrir();
  await foto('c1', '.conta-botao', '.pagina');
  await page.locator('.conta-botao').click(); await page.waitForSelector('#c-nome'); await espera(700);
  await page.fill('#c-nome', 'Ana (Vendas)'); await page.fill('#c-email', 'ana.exemplo@implacil.com.br');
  await foto('c2', '#c-nome', '.abas-pequenas', false, '#c-email');
  await page.fill('#c-login', 'ana.vendas'); await page.fill('#c-codigo', 'codigo-exemplo-1'); await page.fill('#c-codigo2', 'codigo-exemplo-1');
  await foto('c3', '#c-login', '#c-login', false, '#c-codigo2');
  await foto('c5', '.form .dica:last-of-type', '.form .dica:last-of-type', true);
  await page.locator('button[type="submit"]', { hasText: 'Criar meu acesso' }).click();
  await page.waitForSelector('.toast', { timeout: 8000 }).catch(async () => { console.log('CADASTRO FALHOU:', (await page.locator('.erro, .aviso, [role=alert]').allInnerTexts()).join(' | ')); });
  await foto('c4', '.toast', '.pagina', false, null, true);

  fs.writeFileSync(path.join(SAIDA, 'cenas.json'), JSON.stringify(cenas, null, 1));
  if (erros.length) console.log('ERROS DA PÁGINA', erros);
  await browser.close(); server.close(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(erros.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
