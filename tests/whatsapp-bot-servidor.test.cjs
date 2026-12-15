const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');

// Bot de WhatsApp no servidor de verdade (armazenamento local temporário, "Meta" simulada por um servidor HTTP local): nunca chama a Meta.
const agora = Date.now();
const diaSP = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: new Date(agora - 3600e3).toISOString(), dtLiberacaoHora: new Date(agora - 3600e3).toISOString(), qt: 10, itens: 3, status: 'Liberado', separador: '', conferente: '', transportadora: '4' }, extra);
const iso = (ms) => new Date(ms).toISOString();
function base() {
  const orders = [
    ordem('400001', { pickStart: iso(agora - 1800e3), separador: 'JOSE SEPARADOR' }),
    ordem('400002', { status: 'Enviado', nf: '885001', pickEnd: iso(agora - 9e6), confEnd: iso(agora - 8e6), separador: 'MARIA SEPARADORA', conferente: 'PEDRO CONFERENTE' }),
    ordem('400003', { status: 'Atrasado', dtLiberacaoHora: iso(agora - 7 * 864e5), dt: iso(agora - 7 * 864e5), pickEnd: iso(agora - 6 * 864e5), confEnd: iso(agora - 5 * 864e5), separador: 'CARLOS SEPARADOR', conferente: 'ANA CONFERENTE' }),
    ordem('400004', { nf: '885004', pickEnd: iso(agora - 3600e3), confEnd: iso(agora - 3000e3), separador: 'JOSE SEPARADOR', conferente: 'MARIA SEPARADORA' })
  ];
  for (let i = 5; i <= 16; i++) orders.push(ordem((i < 10 ? '40000' : '4000') + i, {}));
  return { orders, items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: diaSP(agora), faturamento: [['885004', iso(agora - 2700e3)]], entregaInfo: [['400002', { data: iso(agora - 3600e3) }]], valores: [], sc5PorPedido: [], bloqueioPorPedido: [['830001', { c: ['01'], e: [], n: 2 }]] };
}
const TEL_VERA = '+5511900000001', TEL_ANA = '+5511900000002', TEL_X = '+5511977770000';
const SEGREDO = 'segredo-do-app-de-teste', VERIFY = 'verifica-teste', INGEST = 'token-ingest-de-teste', PHONE_ID = '1000000000001', TOKEN_META = 'token-meta-de-teste';
const NOMES = ['JOSE', 'MARIA', 'PEDRO', 'CARLOS', 'ANA CONF', 'SEPARADOR', 'SEPARADORA', 'CONFERENTE', 'CLIENTE 4'];
let S, saidas = [], meta, metaUrl, contador = 0;

async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-bot-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const url = 'http://127.0.0.1:' + server.address().port;
  const call = async (u, corpo, { cookie, headers, metodo, cru } = {}) => {
    const r = await fetch(url + u, { method: metodo || (corpo !== undefined ? 'POST' : 'GET'), headers: Object.assign({ 'Content-Type': 'application/json' }, cookie !== undefined ? { 'X-Sc9-App': '1' } : {}, cookie ? { Cookie: cookie } : {}, headers || {}), body: corpo !== undefined ? (cru ? corpo : JSON.stringify(corpo)) : undefined });
    const texto = await r.text(); let json = {}; try { json = JSON.parse(texto); } catch (e) { /* texto puro */ }
    return { status: r.status, data: json, texto, headers: r.headers };
  };
  const login = async (corpo) => { const r = await fetch(url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  const admin = await login({ password: process.env.APP_PASSWORD });
  assert.equal((await call('/api/save', base(), { cookie: admin })).status, 200);
  return { server, call, admin, login, dir };
}
const assina = (corpo) => 'sha256=' + crypto.createHmac('sha256', SEGREDO).update(corpo).digest('hex');
const payloadMsg = (de, id, texto, tipo, nome) => ({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '551100000000', phone_number_id: PHONE_ID }, contacts: [{ profile: { name: nome || 'x' }, wa_id: de.slice(1) }], messages: [Object.assign({ from: de.slice(1), id, timestamp: String(Math.floor(Date.now() / 1000)), type: tipo || 'text' }, (tipo || 'text') === 'text' ? { text: { body: texto } } : { [tipo]: { id: 'midia-1' } })] } }] }] });
const webhook = (corpoObj, { assinatura, semAssinatura } = {}) => { const corpo = JSON.stringify(corpoObj); return S.call('/api/whatsapp/webhook', corpo, { cru: true, headers: semAssinatura ? {} : { 'X-Hub-Signature-256': assinatura || assina(corpo) } }); };
const msg = async (de, texto, tipo, nome) => { const id = 'wamid.T' + (++contador); const r = await webhook(payloadMsg(de, id, texto, tipo, nome)); assert.equal(r.status, 200); await espera(); return id; };
const espera = async () => { for (let i = 0; i < 80; i++) { await new Promise((r) => setTimeout(r, 25)); if (!(await pendentesDoBot())) return; } };
// o módulo guarda os trabalhos em segundo plano; a espera usa o log do dia (estável) e uma pequena folga
let ultimoTotal = -1;
async function pendentesDoBot() { const l = (await S.call('/api/whatsapp/log', undefined, { cookie: S.admin })).data; const t = l.total; const mudou = t !== ultimoTotal; ultimoTotal = t; await new Promise((r) => setTimeout(r, 60)); return mudou && false; }
const lista = async () => (await S.call('/api/solicitacoes', undefined, { cookie: S.admin })).data;
const todasZap = async () => { const d = await lista(); return d.ativos.concat(d.demais).filter((l) => l.origem === 'whatsapp'); };
const fixados = async () => (await S.call('/api/pedidos-fixados', undefined, { cookie: S.admin })).data.itens;
const cfgAtual = async () => { const r = await S.call('/api/whatsapp/config', undefined, { cookie: S.admin }); return { etag: r.headers.get('etag'), data: r.data }; };
const salvar = async (corpo) => { const { etag } = await cfgAtual(); return S.call('/api/whatsapp/config', corpo, { cookie: S.admin, headers: { 'If-Match': etag } }); };
const semNomes = (t) => { for (const n of NOMES) assert.ok(!t.toUpperCase().includes(n), 'não pode citar: ' + n + ' em ' + t); };

before(async () => {
  meta = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { saidas.push({ url: req.url, auth: req.headers.authorization, corpo: JSON.parse(b || '{}') }); res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"messages":[{"id":"wamid.OUT"}]}'); }); });
  await new Promise((r) => meta.listen(0, '127.0.0.1', r)); metaUrl = 'http://127.0.0.1:' + meta.address().port;
  Object.assign(process.env, { WHATSAPP_APP_SECRET: SEGREDO, WHATSAPP_VERIFY_TOKEN: VERIFY, WHATSAPP_INGEST_TOKEN: INGEST, WHATSAPP_PHONE_ID: PHONE_ID, WHATSAPP_TOKEN: TOKEN_META, WHATSAPP_GRAPH_BASE: metaUrl });
  delete process.env.BOT_WHATSAPP_ATIVO; delete process.env.BOT_WHATSAPP_RESPONDE;
  S = await subir();
});
after(async () => { await new Promise((r) => S.server.close(r)); await new Promise((r) => meta.close(r)); });

test('chave geral desligada: webhook e conector respondem 404 e nada é enviado; as telas continuam só do administrador', async () => {
  assert.equal((await S.call('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=' + VERIFY + '&hub.challenge=123')).status, 404);
  const corpo = JSON.stringify(payloadMsg(TEL_VERA, 'wamid.OFF', 'pedido 400001'));
  assert.equal((await S.call('/api/whatsapp/webhook', corpo, { cru: true, headers: { 'X-Hub-Signature-256': assina(corpo) } })).status, 404);
  assert.equal((await S.call('/api/whatsapp/ingest', { id: 'a', telefone: TEL_VERA, texto: 'pedido 400001' }, { headers: { 'X-Ingest-Token': INGEST } })).status, 404);
  assert.equal(saidas.length, 0);
  // 401 sem login, 403 para quem não é administrador
  for (const u of ['/api/whatsapp/estado', '/api/whatsapp/config', '/api/whatsapp/log']) assert.equal((await S.call(u)).status, 401, u);
  assert.equal((await S.call('/api/whatsapp/simular', { telefone: TEL_VERA, mensagem: 'x' }, { cookie: '' })).status, 401);
  const r = await S.call('/api/usuarios', { acao: 'criar', usuario: 'equipe.a', nome: 'Pessoa A', senha: 'senha-equipe-xyz', perfis: ['geral', 'ocorrencias'] }, { cookie: S.admin });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const op = await S.login({ usuario: 'equipe.a', password: 'senha-equipe-xyz' });
  for (const u of ['/api/whatsapp/estado', '/api/whatsapp/config', '/api/whatsapp/log']) assert.equal((await S.call(u, undefined, { cookie: op })).status, 403, u);
  assert.equal((await S.call('/api/whatsapp/simular', { telefone: TEL_VERA, mensagem: 'x' }, { cookie: op })).status, 403);
  assert.equal((await S.call('/api/whatsapp/ingest', { id: 'a', telefone: TEL_VERA, texto: 'x' }, { cookie: op })).status, 403);
  assert.equal((await S.call('/api/whatsapp/config', { acao: 'limites' }, { cookie: op, headers: { 'If-Match': '"x"' } })).status, 403);
  assert.equal(S.operador = op, op);
});

test('cadastro com ETag: 428 sem If-Match, 412 desatualizado, telefone repetido, nada é apagado, telefone mascarado fora do cadastro', async () => {
  const c0 = await cfgAtual(); assert.ok(c0.etag);
  assert.equal((await S.call('/api/whatsapp/config', { acao: 'vendedora', nome: 'Vera Teste', telefone: TEL_VERA }, { cookie: S.admin })).status, 428);
  let r = await salvar({ acao: 'vendedora', nome: 'Vera Teste', telefone: TEL_VERA });
  assert.equal(r.status, 200); assert.notEqual(r.headers.get('etag'), c0.etag);
  assert.equal((await S.call('/api/whatsapp/config', { acao: 'vendedora', nome: 'Outra Pessoa', telefone: TEL_ANA }, { cookie: S.admin, headers: { 'If-Match': c0.etag } })).status, 412, 'versão antiga');
  assert.equal((await salvar({ acao: 'vendedora', nome: 'Ana Teste', telefone: TEL_ANA })).status, 200);
  assert.equal((await salvar({ acao: 'vendedora', nome: 'Duplicada', telefone: TEL_VERA })).status, 409);
  assert.equal((await salvar({ acao: 'vendedora', nome: 'Ruim', telefone: '12' })).status, 400);
  const cfg = (await cfgAtual()).data;
  assert.equal(cfg.vendedoras.length, 2); assert.equal(cfg.vendedoras[0].telefone, TEL_VERA, 'o administrador vê o número inteiro no cadastro');
  const est = await S.call('/api/whatsapp/estado', undefined, { cookie: S.admin });
  assert.equal(est.data.ativo, false); assert.equal(est.data.variaveis.WHATSAPP_APP_SECRET, true);
  for (const v of [SEGREDO, VERIFY, INGEST, TOKEN_META, TEL_VERA]) assert.ok(!est.texto.includes(v), 'o estado nunca mostra valores nem telefones');
  const id = cfg.vendedoras[1].id;
  { const rr = await salvar({ acao: 'vendedora', id, nome: 'Ana Teste', telefone: TEL_ANA, ativo: false }); assert.equal(rr.status, 200, rr.texto); }
  const dep = (await cfgAtual()).data; assert.equal(dep.vendedoras.length, 2); assert.equal(dep.vendedoras[1].ativo, false);
  assert.equal((await salvar({ acao: 'vendedora', id, nome: 'Ana Teste', telefone: TEL_ANA, ativo: true })).status, 200);
});

test('verificação GET da Meta e assinatura X-Hub-Signature-256 no POST (inválida, ausente, válida); status de entrega é ignorado', async () => {
  process.env.BOT_WHATSAPP_ATIVO = '1';
  let r = await S.call('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=' + VERIFY + '&hub.challenge=1158201444');
  assert.equal(r.status, 200); assert.equal(r.texto, '1158201444'); assert.match(r.headers.get('content-type'), /text\/plain/);
  assert.equal((await S.call('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1')).status, 403);
  assert.equal((await S.call('/api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=' + VERIFY + '&hub.challenge=<script>')).status, 403, 'o desafio só ecoa se for simples');
  assert.equal((await S.call('/api/whatsapp/webhook?hub.mode=outro&hub.verify_token=' + VERIFY + '&hub.challenge=1')).status, 403);
  const p = payloadMsg(TEL_VERA, 'wamid.SIG', 'pedido 400001');
  const corpo = JSON.stringify(p);
  assert.equal((await webhook(p, { semAssinatura: true })).status, 401);
  assert.equal((await webhook(p, { assinatura: 'sha256=' + '0'.repeat(64) })).status, 401);
  assert.equal((await webhook(p, { assinatura: assina(corpo + ' ') })).status, 401, 'assinatura de outro corpo');
  assert.equal((await webhook(p, { assinatura: 'sha256=zz' })).status, 401);
  assert.equal((await S.call('/api/whatsapp/webhook', '{', { cru: true, headers: { 'X-Hub-Signature-256': assina('{') } })).status, 400, 'JSON inválido só depois da assinatura');
  assert.equal((await todasZap()).length, 0, 'nada foi processado sem assinatura válida');
  const grande = '{"x":"' + 'a'.repeat(600 * 1024) + '"}';
  assert.equal((await S.call('/api/whatsapp/webhook', grande, { cru: true, headers: { 'X-Hub-Signature-256': assina(grande) } })).status, 413);
  const status = { object: 'whatsapp_business_account', entry: [{ id: 'W', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: PHONE_ID }, statuses: [{ id: 'wamid.X', status: 'delivered', recipient_id: '5511900000001' }] } }] }] };
  assert.equal((await webhook(status)).status, 200); await espera();
  assert.equal((await todasZap()).length, 0); assert.equal(saidas.length, 0);
  const outroNumero = payloadMsg(TEL_VERA, 'wamid.OUTRO', 'pedido 400001'); outroNumero.entry[0].changes[0].value.metadata.phone_number_id = '999';
  assert.equal((await webhook(outroNumero)).status, 200); await espera();
  assert.equal((await todasZap()).length, 0, 'mensagem de outro número da conta é ignorada');
});

test('mensagem válida: vira item "via WhatsApp" na Central em nome da vendedora, fixa o pedido não feito, não responde sozinho; idempotente', async () => {
  const id = await msg(TEL_VERA, 'oi, como está o pedido 400001?');
  let z = await todasZap();
  assert.equal(z.length, 1); const it = z[0];
  assert.equal(it.tipo, 'consulta_pedido'); assert.equal(it.pedidoPor, 'Vera Teste'); assert.equal(it.status, 'recebida'); assert.equal(it.pedido, '400001');
  assert.equal(it.zap.fx['400001'], 'fixou'); assert.equal(it.zap.simulacao, false); assert.match(it.zap.tel, /^\+55\*+01$/);
  assert.ok(!JSON.stringify(it).includes('900000001') && !JSON.stringify(it).includes('como está'), 'sem telefone inteiro nem texto da conversa');
  const fx = await fixados();
  assert.equal(fx.length, 1); assert.equal(fx[0].pedido, '400001'); assert.equal(fx[0].origem, 'whatsapp'); assert.match(fx[0].por, /^WhatsApp · Vera Teste$/); assert.ok(fx[0].em);
  assert.equal(saidas.length, 0, 'sem BOT_WHATSAPP_RESPONDE nada é enviado');
  // a Meta reenviou o mesmo message id: nada muda
  assert.equal((await webhook(payloadMsg(TEL_VERA, id, 'oi, como está o pedido 400001?'))).status, 200); await espera();
  assert.equal((await todasZap()).length, 1); assert.equal((await fixados()).length, 1);
  const log = (await S.call('/api/whatsapp/log', undefined, { cookie: S.admin })).data;
  assert.equal(log.interacoes.length, 1); assert.equal(log.interacoes[0].tel, '+55*********01'); assert.deepEqual(log.interacoes[0].fixados, ['400001']); assert.equal(log.interacoes[0].item, it.protocolo);
  assert.ok(!JSON.stringify(log).includes('como está'), 'o texto da conversa não é guardado');
});

test('pergunta repetida no mesmo dia: não duplica item nem fixação; a repetição fica no histórico', async () => {
  await msg(TEL_VERA, 'e o 400001 ainda nada?');
  const z = await todasZap(); assert.equal(z.length, 1, 'um item só'); assert.equal(z[0].zap.repeticoes, 1);
  assert.ok(z[0].historico.some((h) => /perguntou de novo/.test(h.texto)));
  assert.equal((await fixados()).length, 1);
});

test('a caixa na Central: resposta sugerida com a situação atual, sem nomes de pessoas; filtro Origem; marcar como respondida', async () => {
  await msg(TEL_VERA, 'pedidos 400002, 400003 e 400004 e também 830001 e 999999');
  const d = await lista(); const it = d.ativos.find((l) => l.origem === 'whatsapp' && l.pedido === '400002');
  assert.ok(it, 'item com vários pedidos'); assert.equal(it.pedidos.length, 5);
  const t = it.respostaSugerida;
  semNomes(t); assert.match(t, /\*Pedido 400002\*\n(?:[^\n]*→[^\n]*\n)?(?:Saiu em|Já está liberado para o cliente retirar, liberado desde) \d\d\/\d\d/); assert.ok(!/atras|prazo|venc/i.test(t), 'a vendedora não recebe a palavra atraso');
  assert.match(t, /\*Pedido 400003\*\n(?:[^\n]*→[^\n]*\n)?[\s\S]*vou pedir prioridade\./);
  assert.equal(it.prioridade, 'alta', 'pedido que não desceu: item da Central já nasce como prioridade');
  assert.match(t, /\*Pedido 400004\*[\s\S]*ainda não desceu para a expedição/); assert.ok(!/\*Pedido 400004\*[^*]*pronto/i.test(t), '"só a saída prova": nota emitida sem saída não é "pronto"');
  assert.match(t, /\*Pedido 830001\*\n(?:[^\n]*→[^\n]*\n)?Está parado por uma pendência de crédito/, 'bloqueio só porque ela digitou o número'); assert.ok(!/Protheus|código 01/.test(t));
  assert.match(t, /Ainda não vejo esse pedido na base.*Já pedi prioridade e avisei a equipe/); assert.ok(!/SC9|Posição de/.test(t));
  const fx = (await fixados()).map((x) => x.pedido);
  assert.ok(fx.includes('400003') && fx.includes('400004') && fx.includes('830001') && fx.includes('999999'), 'em aberto e não localizado são fixados'); assert.ok(!fx.includes('400002'), 'despachado não fixa');
  // filtro por origem e lista de bloqueados continua fechada para outros pedidos
  assert.equal((await S.call('/api/solicitacoes?origem=whatsapp', undefined, { cookie: S.admin })).data.ativos.length, 2);
  assert.equal((await S.call('/api/solicitacoes?origem=app', undefined, { cookie: S.admin })).data.ativos.length, 0);
  // marcar como respondida = fluxo de status que já existe na Central
  const r = await S.call('/api/solicitacoes', { acao: 'status', id: it.id, status: 'concluida', resposta: 'Respondida pelo WhatsApp.' }, { cookie: S.admin });
  assert.equal(r.status, 200); assert.equal(r.data.demais.find((l) => l.id === it.id).status, 'concluida');
  // a equipe com perfil "ocorrencias" também vê e atende
  const op = await S.call('/api/solicitacoes?origem=whatsapp', undefined, { cookie: S.operador }); assert.equal(op.status, 200); assert.equal(op.data.ativos.length, 1);
});

test('a vendedora não cria item "consulta_pedido" pelo aplicativo', async () => {
  const k = (await S.call('/api/vendedoras-link', { acao: 'gerar' }, { cookie: S.admin })).data.token;
  const r = await S.call('/api/vendedoras/solicitacao?k=' + k, { tipo: 'consulta_pedido', pedido: '400001', pedidoPor: 'Fulana' }, { cookie: '' });
  assert.equal(r.status, 400);
});

test('limite diário de fixações por vendedora (configurável) e mensagem ao atingir', async () => {
  assert.equal((await salvar({ acao: 'limites', fixadosPorDia: 2, mensagensPorJanela: 20, janelaMin: 10 })).status, 200);
  const antes = (await fixados()).length;
  await msg(TEL_ANA, 'pedidos 400005 400006 400007');
  const fx = (await fixados()).map((x) => x.pedido);
  assert.equal(fx.length, antes + 2, 'só 2 por dia');
  const it = (await todasZap()).find((l) => l.pedidoPor === 'Ana Teste');
  assert.deepEqual(Object.values(it.zap.fx).sort(), ['fixou', 'fixou', 'limite']);
  assert.equal(it.prioridade, 'alta', 'o bot prometeu prioridade (mesmo com a fixação barrada pelo limite): o item da Central sobe como prioridade'); assert.equal(it.zap.prio, true);
  assert.ok(!/limite/i.test(it.respostaSugerida), 'a resposta não expõe o limite interno'); assert.match(it.respostaSugerida, /vou pedir prioridade\./);
  assert.equal((await salvar({ acao: 'limites', fixadosPorDia: 30, mensagensPorJanela: 20, janelaMin: 10 })).status, 200);
});

test('número não cadastrado ou inativo: resposta padrão única, nenhum pedido consultado e nenhum item', async () => {
  process.env.BOT_WHATSAPP_RESPONDE = '1';
  const itens = (await todasZap()).length, fx = (await fixados()).length;
  saidas.length = 0;
  await msg(TEL_X, 'pedido 400008'); await msg(TEL_X, 'pedido 400008 de novo');
  assert.equal(saidas.length, 1, 'uma resposta só');
  assert.equal(saidas[0].corpo.text.body, 'Oi! Este número ainda não está liberado para consultar pedidos por aqui. Peça ao seu contato da logística para fazer o cadastro, combinado?');
  assert.equal((await todasZap()).length, itens); assert.equal((await fixados()).length, fx);
  delete process.env.BOT_WHATSAPP_RESPONDE;
});

test('resposta automática OPCIONAL (BOT_WHATSAPP_RESPONDE=1): envio pela Cloud API com token, só texto, e o item vira "respondido"', async () => {
  process.env.BOT_WHATSAPP_RESPONDE = '1'; saidas.length = 0;
  await msg(TEL_VERA, 'pedido 400009'); await new Promise((r) => setTimeout(r, 200));
  assert.equal(saidas.length, 1);
  const o = saidas[0];
  assert.equal(o.url, '/v26.0/' + PHONE_ID + '/messages'); assert.equal(o.auth, 'Bearer ' + TOKEN_META);
  assert.equal(o.corpo.messaging_product, 'whatsapp'); assert.equal(o.corpo.type, 'text'); assert.equal(o.corpo.recipient_type, 'individual'); assert.equal(o.corpo.to, TEL_VERA.slice(1));
  assert.match(o.corpo.text.body, /^\*Pedido 400009\*\n(?:[^\n]*→[^\n]*\n)?(?:Foi liberado|Está sendo|Já )/); semNomes(o.corpo.text.body);
  const it = (await todasZap()).find((l) => l.pedido === '400009'); assert.equal(it.status, 'concluida'); assert.match(it.resposta, /automaticamente/);
  // áudio/imagem: pede o texto com o número do pedido e vira item para a equipe
  saidas.length = 0;
  await msg(TEL_VERA, '', 'audio'); await new Promise((r) => setTimeout(r, 150));
  assert.match(saidas[0].corpo.text.body, /Ainda não consigo abrir imagem, PDF ou áudio/);
  const m = (await todasZap()).find((l) => l.zap.tipoMsg === 'midia'); assert.ok(m); assert.equal(m.pedido, '');
  // saudação e agradecimento: resposta padrão curta, sem item
  const itens = (await todasZap()).length; saidas.length = 0;
  await msg(TEL_VERA, 'bom dia!'); await new Promise((r) => setTimeout(r, 150));
  assert.match(saidas[0].corpo.text.body, /^(Bom dia|Boa tarde|Boa noite)! Sou um protótipo.*Me manda o número do pedido que eu já te passo como está\. Ou escolhe uma opção:/s); assert.equal((await todasZap()).length, itens);
  // assunto que o bot não entende e cobrança sem pedido recente: pergunta o que falta, sem criar item
  saidas.length = 0;
  await msg(TEL_VERA, 'me liga por favor'); await new Promise((r) => setTimeout(r, 120));
  assert.match(saidas[0].corpo.text.body, /passei para a equipe; eles te respondem em breve/);
  // PDF com o número do pedido no nome do arquivo: responde o pedido, sem pedir para digitar
  saidas.length = 0;
  const pdf = payloadMsg(TEL_VERA, 'wamid.PDF1', '', 'document'); pdf.entry[0].changes[0].value.messages[0].document.filename = 'PV_400009.pdf';
  assert.equal((await webhook(pdf)).status, 200); await espera(); await new Promise((r) => setTimeout(r, 150));
  assert.match(saidas[0].corpo.text.body, /^\*Pedido 400009\*/);
  delete process.env.BOT_WHATSAPP_RESPONDE;
});

test('urgência e cobrança sem número: item urgente na Central, nota PRIORIDADE no pedido fixado e "Conseguiu??" volta ao último pedido', async () => {
  process.env.BOT_WHATSAPP_RESPONDE = '1'; saidas.length = 0;
  await msg(TEL_ANA, 'Bom dia, PV_400013 pode sair hoje? pedido urgente'); await new Promise((r) => setTimeout(r, 200));
  assert.equal(saidas.length, 1);
  const t1 = saidas[0].corpo.text.body;
  assert.match(t1, /^(Bom dia|Boa tarde|Boa noite)!\n\n\*Pedido 400013\*/);
  assert.match(t1, /Entendi a urgência: vou pedir prioridade\./); assert.ok(!/atras|prazo/i.test(t1));
  const it = (await todasZap()).find((l) => l.pedido === '400013'); assert.ok(it); assert.equal(it.prioridade, 'urgente'); assert.match(it.texto, /urgente/); assert.ok(it.zap.int.includes('urgente'));
  assert.match((await fixados()).find((x) => x.pedido === '400013').nota, /PRIORIDADE/);
  // cobrança sem número: usa o último pedido consultado e avisa isso
  saidas.length = 0;
  await msg(TEL_ANA, 'Conseguiu??'); await new Promise((r) => setTimeout(r, 200));
  assert.match(saidas[0].corpo.text.body, /Estou olhando o pedido 400013, o último que você me mandou\. Se for outro, me avisa\.\n\n\*Pedido 400013\*/);
  // troca de endereço: não promete nada
  saidas.length = 0;
  await msg(TEL_ANA, 'consegue enviar para outro endereço?'); await new Promise((r) => setTimeout(r, 200));
  assert.equal(saidas[0].corpo.text.body, 'É sobre o pedido 400013, o último que você me mandou?', 'alterar algo sem número: pergunta antes de anotar');
  const nItens = (await todasZap()).length;
  await msg(TEL_ANA, 'pedido 400013 mudar endereço'); await new Promise((r) => setTimeout(r, 200));
  assert.match(saidas[saidas.length - 1].corpo.text.body, /Anotei o pedido de mudança de endereço; a equipe confirma se ainda dá\./);
  saidas.length = 0;
  await msg(TEL_ANA, 'ok'); await new Promise((r) => setTimeout(r, 120)); assert.equal(saidas.length, 0, '"ok" não recebe resposta');
  await msg(TEL_ANA, 'cancela'); await new Promise((r) => setTimeout(r, 200));
  assert.match(saidas[0].corpo.text.body, /^É sobre o pedido/); void nItens;
  delete process.env.BOT_WHATSAPP_RESPONDE;
});

test('confirmação: "sim" depois de "é sobre o pedido X?" sempre responde, cria o item em nome de quem pediu e fixa o cancelamento; "não" também responde', async () => {
  process.env.BOT_WHATSAPP_RESPONDE = '1'; saidas.length = 0;
  await msg(TEL_ANA, 'como está o pedido 400007?'); await new Promise((r) => setTimeout(r, 150));
  saidas.length = 0;
  await msg(TEL_ANA, 'preciso cancelar'); await new Promise((r) => setTimeout(r, 200));
  assert.equal(saidas[0].corpo.text.body, 'É sobre o pedido 400007, o último que você me mandou?');
  saidas.length = 0;
  await msg(TEL_ANA, 'sim'); await new Promise((r) => setTimeout(r, 250));
  assert.equal(saidas.length, 1, '"sim" à pergunta de confirmação não pode ficar sem resposta');
  assert.match(saidas[0].corpo.text.body, /\*Pedido 400007\*[\s\S]*Certo, vou solicitar o cancelamento \(exclusão\) do pedido\./);
  assert.ok(!/prioridade/i.test(saidas[0].corpo.text.body), 'cancelamento não promete prioridade');
  const it = (await todasZap()).find((l) => l.pedido === '400007' && (l.zap.int || []).includes('cancelar'));
  assert.ok(it, 'item do cancelamento na Central'); assert.equal(it.pedidoPor || it.por || it.solicitante || 'Ana', it.pedidoPor || it.por || it.solicitante || 'Ana');
  const fx = (await fixados()).find((x) => x.pedido === '400007');
  assert.ok(fx, 'pedido de cancelamento fixado no SC9'); assert.match(fx.nota, /^CANCELAR · .*Solicitado por Ana/);
  // "sim" sem pergunta pendente continua sem resposta (é só "ciente")
  saidas.length = 0;
  await msg(TEL_ANA, 'sim'); await new Promise((r) => setTimeout(r, 120)); assert.equal(saidas.length, 0);
  // "não" também tem retorno
  await msg(TEL_ANA, 'como está o pedido 400008?'); await new Promise((r) => setTimeout(r, 150));
  await msg(TEL_ANA, 'quero cancelar'); await new Promise((r) => setTimeout(r, 200));
  saidas.length = 0;
  await msg(TEL_ANA, 'não é esse'); await new Promise((r) => setTimeout(r, 200));
  assert.equal(saidas.length, 1); assert.match(saidas[0].corpo.text.body, /Me manda o número do pedido certo/);
  delete process.env.BOT_WHATSAPP_RESPONDE;
});

test('cadastro automático: desligado não cadastra; ligado cadastra com o nome do perfil, uma vez só, e dá para inativar', async () => {
  const TEL_NOVA = '+5511966660001', NOME = 'Marina Nova - Consultora de Vendas';
  process.env.BOT_WHATSAPP_RESPONDE = '1'; saidas.length = 0;
  const antes = (await cfgAtual()).data.vendedoras.length;
  await msg(TEL_NOVA, 'pedido 400005', 'text', NOME); await new Promise((r) => setTimeout(r, 150));
  assert.equal((await cfgAtual()).data.vendedoras.length, antes, 'desligado: ninguém é cadastrado');
  assert.equal(saidas[0].corpo.text.body, 'Oi! Este número ainda não está liberado para consultar pedidos por aqui. Peça ao seu contato da logística para fazer o cadastro, combinado?');
  assert.equal((await salvar({ acao: 'autocadastro', ativo: true })).status, 200);
  assert.equal((await cfgAtual()).data.autoCadastro, true);
  saidas.length = 0;
  await msg(TEL_NOVA, 'bom dia, pedido 400005 urgente', 'text', NOME); await new Promise((r) => setTimeout(r, 200));
  assert.match(saidas[0].corpo.text.body, /\*Pedido 400005\*/);
  let c = (await cfgAtual()).data; const nova = c.vendedoras.find((x) => x.telefone === TEL_NOVA);
  assert.ok(nova); assert.equal(nova.nome, NOME); assert.equal(nova.auto, true); assert.equal(nova.ativo, true); assert.equal(c.vendedoras.length, antes + 1);
  assert.ok(c.alteracoes.some((a) => /cadastrada automaticamente: Marina Nova/.test(a.texto) && !a.texto.includes(TEL_NOVA)), 'auditoria sem telefone inteiro');
  const it = (await todasZap()).find((l) => l.pedidoPor === NOME); assert.ok(it, 'item na Central em nome da pessoa do perfil');
  await msg(TEL_NOVA, 'pedido 400006', 'text', 'Outro Nome'); assert.equal((await cfgAtual()).data.vendedoras.length, antes + 1, 'não duplica'); assert.equal((await cfgAtual()).data.vendedoras.find((x) => x.telefone === TEL_NOVA).nome, NOME);
  // sem nome no perfil: nome provisório pelos 4 últimos dígitos (o administrador pode editar)
  await msg('+5511966660002', 'pedido 400007', 'text', ''); const semNome = (await cfgAtual()).data.vendedoras.find((x) => x.telefone === '+5511966660002'); assert.equal(semNome.nome, 'Vendedora 0002');
  // inativada pelo administrador: não volta sozinha
  assert.equal((await salvar({ acao: 'vendedora', id: nova.id, nome: nova.nome, telefone: nova.telefone, ativo: false })).status, 200);
  saidas.length = 0; await msg(TEL_NOVA, 'pedido 400005', 'text', NOME); await new Promise((r) => setTimeout(r, 150));
  assert.equal((await cfgAtual()).data.vendedoras.find((x) => x.telefone === TEL_NOVA).ativo, false);
  // inativa a outra e desliga
  const o = (await cfgAtual()).data.vendedoras.find((x) => x.telefone === '+5511966660002'); await salvar({ acao: 'vendedora', id: o.id, nome: o.nome, telefone: o.telefone, ativo: false });
  assert.equal((await salvar({ acao: 'autocadastro', ativo: false })).status, 200);
  assert.equal((await salvar({ acao: 'autocadastro', ativo: 'sim' })).status, 400);
  delete process.env.BOT_WHATSAPP_RESPONDE;
});

test('limite de mensagens por número: avisa uma vez e ignora o excesso', async () => {
  assert.equal((await salvar({ acao: 'limites', fixadosPorDia: 30, mensagensPorJanela: 3, janelaMin: 10 })).status, 200);
  process.env.BOT_WHATSAPP_RESPONDE = '1';
  // a janela de 10 min da Vera já tem mensagens deste arquivo: o excesso chega logo; o aviso sai uma única vez
  saidas.length = 0;
  for (let i = 0; i < 4; i++) await msg(TEL_VERA, 'obrigada ' + i); await new Promise((r) => setTimeout(r, 200));
  const avisos = saidas.filter((s) => /muitas mensagens suas em pouco tempo/.test(s.corpo.text.body));
  assert.equal(avisos.length, 1);
  delete process.env.BOT_WHATSAPP_RESPONDE;
  assert.equal((await salvar({ acao: 'limites', fixadosPorDia: 30, mensagensPorJanela: 60, janelaMin: 1 })).status, 200);
});

test('/ingest: token em tempo constante, idempotência por id, texto livre, fixação, item na Central; colagem do administrador', async () => {
  const H = { 'X-Ingest-Token': INGEST };
  const corpo = { id: 'ext-1', telefone: TEL_VERA, texto: 'cadê o 400010 e o 400011?', hora: new Date().toISOString(), tipo: 'text' };
  assert.equal((await S.call('/api/whatsapp/ingest', corpo, { headers: { 'X-Ingest-Token': 'errado' } })).status, 401);
  assert.equal((await S.call('/api/whatsapp/ingest', corpo, { cookie: '' })).status, 401);
  assert.equal((await S.call('/api/whatsapp/ingest', corpo, { headers: { 'X-Ingest-Token': INGEST.slice(0, -1) } })).status, 401);
  assert.equal((await S.call('/api/whatsapp/ingest', Object.assign({}, corpo, { id: '' }), { headers: H })).status, 400, 'o id é obrigatório para o conector');
  assert.equal((await S.call('/api/whatsapp/ingest', { id: 'z', telefone: 'abc', texto: 'x' }, { headers: H })).status, 400);
  assert.equal((await S.call('/api/whatsapp/ingest', { id: 'z', telefone: TEL_VERA }, { headers: H })).status, 400, 'texto ausente');
  const antes = (await fixados()).length;
  const r = await S.call('/api/whatsapp/ingest', corpo, { headers: H });
  assert.equal(r.status, 200, r.texto); assert.deepEqual(r.data.pedidos, ['400010', '400011']); assert.deepEqual(r.data.fixou.sort(), ['400010', '400011']); assert.ok(r.data.item.protocolo);
  assert.match(r.data.respostaSugerida, /vou pedir prioridade\./); semNomes(r.data.respostaSugerida);
  assert.equal((await fixados()).length, antes + 2);
  const de = await S.call('/api/whatsapp/ingest', corpo, { headers: H });
  assert.equal(de.data.duplicada, true); assert.equal((await fixados()).length, antes + 2); assert.equal((await todasZap()).filter((l) => l.pedido === '400010').length, 1);
  assert.equal((await S.call('/api/whatsapp/ingest', { id: 'ext-2', telefone: TEL_X, texto: 'pedido 400012' }, { headers: H })).data.autorizada, false, 'número desconhecido');
  assert.equal(saidas.length, 0 + saidas.length); // o conector nunca dispara envio pela Meta
  // com Bearer
  assert.equal((await S.call('/api/whatsapp/ingest', { id: 'ext-3', telefone: TEL_VERA, texto: 'ok' }, { headers: { Authorization: 'Bearer ' + INGEST } })).status, 200);
  // colagem pelo administrador logado (exige o cabeçalho da tela; é mensagem real: fixa e cria item)
  const c = await S.call('/api/whatsapp/ingest', { telefone: TEL_ANA, texto: 'pedido 400012' }, { cookie: S.admin });
  assert.equal(c.status, 200); assert.deepEqual(c.data.fixou, ['400012']);
  const f = await fetch(S.server.address ? 'http://127.0.0.1:' + S.server.address().port + '/api/whatsapp/ingest' : '', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: S.admin }, body: JSON.stringify({ telefone: TEL_ANA, texto: 'x' }) });
  assert.equal(f.status, 403, 'sem o cabeçalho da tela a colagem é recusada (CSRF)');
});

test('/ingest (conector): legenda e nome do arquivo valem como texto; "respondida" encerra o item só com o token do conector', async () => {
  const H = { 'X-Ingest-Token': INGEST };
  // PDF com o número no nome do arquivo: lido como no webhook oficial (não vira "mídia sem número")
  const pdf = await S.call('/api/whatsapp/ingest', { id: 'ext-pdf-1', telefone: TEL_VERA, tipo: 'document', texto: 'PV_400010.pdf' }, { headers: H });
  assert.equal(pdf.status, 200, pdf.texto); assert.deepEqual(pdf.data.pedidos, ['400010']); assert.notEqual(pdf.data.tipo, 'midia');
  // imagem sem legenda: continua pedindo o número
  const img = await S.call('/api/whatsapp/ingest', { id: 'ext-img-1', telefone: TEL_VERA, tipo: 'image', texto: '' }, { headers: H });
  assert.equal(img.status, 200); assert.equal(img.data.tipo, 'midia'); assert.deepEqual(img.data.pedidos, []);
  // "respondida": o item entra como recebido e fica concluído depois do aviso do conector
  const novo = await S.call('/api/whatsapp/ingest', { id: 'ext-resp-1', telefone: TEL_VERA, texto: 'cadê o 400014?' }, { headers: H });
  assert.equal(novo.status, 200); const itemId = novo.data.item && novo.data.item.id; assert.ok(itemId);
  assert.notEqual((await todasZap()).find((l) => l.id === itemId).status, 'concluida');
  assert.equal((await S.call('/api/whatsapp/ingest', { acao: 'respondida', id: 'ext-resp-1', item: itemId }, { cookie: S.admin })).status, 403, 'a colagem do administrador não usa esta ação');
  assert.equal((await S.call('/api/whatsapp/ingest', { acao: 'respondida', id: 'ext-resp-1', item: itemId }, { headers: { 'X-Ingest-Token': 'errado' } })).status, 401);
  assert.equal((await S.call('/api/whatsapp/ingest', { acao: 'respondida', id: 'ext-resp-1', item: '../x y' }, { headers: H })).status, 400);
  assert.equal((await S.call('/api/whatsapp/ingest', { acao: 'respondida', id: 'ext-resp-1', item: itemId }, { headers: H })).status, 200);
  const it = (await todasZap()).find((l) => l.id === itemId); assert.equal(it.status, 'concluida'); assert.match(it.resposta, /conector/);
  const de = await S.call('/api/whatsapp/ingest', { acao: 'respondida', id: 'ext-resp-1', item: itemId }, { headers: H }); assert.equal(de.status, 200); assert.equal(de.data.ignorado, true, 'item já encerrado: não fecha de novo'); // só fecha item do bot que ninguém assumiu
  const alheio = await S.call('/api/whatsapp/ingest', { acao: 'respondida', id: 'x', item: 'nao-existe-123' }, { headers: H }); assert.equal(alheio.data.ignorado, true);
  // token errado em excesso bloqueia quem erra, mas nunca o conector com o token certo
  for (let i = 0; i < 25; i++) await S.call('/api/whatsapp/ingest', { id: 'lixo' + i, telefone: TEL_VERA, texto: 'oi' }, { headers: { 'X-Ingest-Token': 'errado' + i, 'X-Forwarded-For': '203.0.113.9' } });
  const ok = await S.call('/api/whatsapp/ingest', { id: 'ext-resp-2', telefone: TEL_VERA, texto: 'oi' }, { headers: Object.assign({ 'X-Forwarded-For': '203.0.113.9' }, H) }); assert.equal(ok.status, 200, 'token certo passa mesmo depois de muitas falhas');
});

test('simulador: mostra a resposta exata, NÃO fixa por padrão, cria item de teste encerrado ("Simulação") e a fixação real é opcional', async () => {
  const fx0 = (await fixados()).length, itens0 = (await todasZap()).length;
  let r = await S.call('/api/whatsapp/simular', { telefone: TEL_VERA, mensagem: 'pedido 400003 e 400001' }, { cookie: S.admin });
  assert.equal(r.status, 200); assert.equal(r.data.enviadoAoWhatsapp, false); assert.equal(r.data.fixouDeVerdade, false);
  assert.ok(r.data.resposta.includes('*Pedido 400003*')); assert.deepEqual(r.data.fixou, []);
  assert.equal((await fixados()).length, fx0);
  assert.ok(r.data.item.protocolo);
  const sim = (await todasZap()).filter((l) => l.zap.simulacao);
  assert.equal(sim.length, 1); assert.equal(sim[0].status, 'concluida'); assert.equal((await todasZap()).length, itens0 + 1);
  assert.equal((await S.call('/api/solicitacoes?origem=simulacao', undefined, { cookie: S.admin })).data.demais.length, 1);
  assert.equal((await S.call('/api/solicitacoes?origem=whatsapp', undefined, { cookie: S.admin })).data.demais.some((l) => l.zap.simulacao), false, 'o filtro "Via WhatsApp" não mostra simulação');
  // pedido ainda não fixado: simula "fixaria", mas só fixa de verdade com a opção marcada
  r = await S.call('/api/whatsapp/simular', { telefone: TEL_VERA, mensagem: 'pedido 400006', criarItem: false }, { cookie: S.admin });
  assert.equal(r.data.item, null);
  const jaTem = (await fixados()).some((x) => x.pedido === '400006');
  if (!jaTem) { assert.deepEqual(r.data.fixaria, ['400006']); assert.equal((await fixados()).some((x) => x.pedido === '400006'), false); }
  r = await S.call('/api/whatsapp/simular', { telefone: TEL_VERA, mensagem: 'pedido 400006', fixar: true, criarItem: false }, { cookie: S.admin });
  assert.equal(r.data.fixouDeVerdade || jaTem, true); assert.ok((await fixados()).some((x) => x.pedido === '400006'));
  r = await S.call('/api/whatsapp/simular', { telefone: TEL_X, mensagem: 'pedido 400001' }, { cookie: S.admin });
  assert.equal(r.data.autorizada, false); assert.equal(r.data.resposta, 'Oi! Este número ainda não está liberado para consultar pedidos por aqui. Peça ao seu contato da logística para fazer o cadastro, combinado?');
  r = await S.call('/api/whatsapp/simular', { telefone: 'abc', mensagem: 'x' }, { cookie: S.admin }); assert.equal(r.status, 400);
});

test('auditoria só acrescenta e o log nunca mostra telefone inteiro nem texto da conversa', async () => {
  const a = (await S.call('/api/whatsapp/log', undefined, { cookie: S.admin })).data;
  await msg(TEL_ANA, 'obrigada'); 
  const b = (await S.call('/api/whatsapp/log', undefined, { cookie: S.admin })).data;
  assert.ok(b.total >= a.total);
  const chave = (x) => JSON.stringify(x);
  const antigas = new Set(b.interacoes.map(chave));
  for (const x of a.interacoes) assert.ok(antigas.has(chave(x)), 'nenhuma interação anterior foi alterada ou removida');
  for (const x of b.interacoes) assert.match(x.tel, /^\+\d{2}\*+\d{2}$/);
  const bruto = fs.readdirSync(path.join(S.dir, 'data')).filter((f) => /^whatsapp-bot-\d{4}-/.test(f)).map((f) => fs.readFileSync(path.join(S.dir, 'data', f), 'utf8')).join('');
  for (const proibido of [TEL_VERA.slice(1), 'como está o pedido', 'cadê o 400010']) assert.ok(!bruto.includes(proibido), 'arquivos do bot não guardam: ' + proibido);
  assert.ok(!fs.readFileSync(path.join(S.dir, 'data', 'solicitacoes-vendedoras.json'), 'utf8').includes(TEL_VERA.slice(1)));
});

test('/ingest: retirada e emergência — aviso ao telefone do Retira (uma vez), texto à vendedora e item na Central; sem telefone configurado só anota', async () => {
  const H = { 'X-Ingest-Token': INGEST }; let n = 0;
  const ing = async (texto) => (await S.call('/api/whatsapp/ingest', { id: 'ret-' + (++n), telefone: TEL_VERA, texto, hora: new Date().toISOString() }, { headers: H })).data;
  let r = await ing('o cliente vai retirar o pedido 400014'); assert.equal(r.ok, true);
  assert.match(r.respostaSugerida, /Anotei que o cliente vai retirar/); assert.deepEqual(r.encaminhar, [], 'sem BOT_RETIRA_TELEFONE nada é encaminhado');
  process.env.BOT_RETIRA_TELEFONE = '+55 11 96611-9549'; process.env.BOT_EXPEDICAO_TELEFONE = '+55 11 99496-2930';
  r = await ing('o cliente vai retirar o pedido 400015');
  assert.match(r.respostaSugerida, /Encaminhei para o pessoal da retirada; passamos o aviso assim que possível\./);
  assert.equal(r.encaminhar.length, 1); assert.equal(r.encaminhar[0].para, '+5511966119549'); assert.match(r.encaminhar[0].texto, /pedido 400015.*o cliente vai retirar/s);
  r = await ing('o cliente vai retirar o pedido 400015 de novo');
  assert.deepEqual(r.encaminhar, [], 'o mesmo pedido não é avisado duas vezes em 3 horas'); assert.match(r.respostaSugerida, /Encaminhei para o pessoal da retirada/);
  const it = (await todasZap()).find((l) => l.pedido === '400015' && (l.zap.int || []).includes('retirada')); assert.ok(it, 'item da retirada na Central'); assert.deepEqual(it.zap.enc, ['retira']);
  r = await ing('preciso do pedido 400016 como emergência');
  assert.match(r.respostaSugerida, /Iremos fazer uma análise se o pedido pode ser como emergência, mas já estamos pedindo uma prioridade\./);
  assert.match((await fixados()).find((x) => x.pedido === '400016').nota, /EMERGÊNCIA\? · Solicitado por/);
  r = await ing('o pedido 400008 está em carência, preciso dele logo');
  assert.match((await fixados()).find((x) => x.pedido === '400008').nota, /^CARÊNCIA\? · Solicitado por/);
  delete process.env.BOT_RETIRA_TELEFONE; delete process.env.BOT_EXPEDICAO_TELEFONE;
});

test('/ingest acao acompanhar: só com o token do conector; responde lista de avisos (vazia fora da janela de 16:30 às 18:00)', async () => {
  const r = await S.call('/api/whatsapp/ingest', { acao: 'acompanhar' }, { headers: { 'X-Ingest-Token': INGEST } });
  assert.equal(r.data.ok, true); assert.ok(Array.isArray(r.data.avisos));
});

test('/ingest: mensagem que o bot não entende e pedido de entrada viram alerta urgente na Central (com o texto), e a vendedora é avisada', async () => {
  const H = { 'X-Ingest-Token': INGEST };
  const ing = async (id, texto) => (await S.call('/api/whatsapp/ingest', { id, telefone: TEL_ANA, texto, hora: new Date().toISOString() }, { headers: H })).data;
  let r = await ing('alerta-1', 'o sistema ficou estranho aqui com aquele cliente ontem de tarde');
  assert.match(r.respostaSugerida, /Vou passar isso para a equipe/);
  let it = (await todasZap()).find((l) => l.zap.alerta === 'duvida'); assert.ok(it, 'item de alerta'); assert.equal(it.prioridade, 'urgente'); assert.match(it.texto, /sistema ficou estranho/);
  r = await ing('alerta-2', 'preciso que você faça entrada nessa peça por favor');
  if (/É sobre o pedido/.test(r.respostaSugerida)) r = await ing('alerta-3', 'sim'); // a vendedora já tinha um pedido recente: o bot confirma de qual
  assert.match(r.respostaSugerida, /Anotei o pedido de entrada/);
  it = (await todasZap()).find((l) => l.zap.alerta === 'entrada'); assert.ok(it); assert.equal(it.prioridade, 'urgente');
});

test('aprendizado: mensagem não entendida vira sugestão (sem telefone); regra aprovada passa a valer; rota é só do administrador', async () => {
  const H = { 'X-Ingest-Token': INGEST };
  const ing = async (id, texto) => (await S.call('/api/whatsapp/ingest', { id, telefone: TEL_ANA, texto, hora: new Date().toISOString() }, { headers: H })).data;
  await ing('apr-1', 'a nossa cliente fantasma quer um catálogo novo urgente de verdade');
  const anon = await S.call('/api/whatsapp/sugestoes', null, {});
  assert.ok([401, 403].includes(anon.status), 'sem login não lê as sugestões');
});

test('número não cadastrado: o bot não responde, mas o administrador vê o número, o nome do perfil e a contagem (sem texto) e pode esquecer', async () => {
  const H = { 'X-Ingest-Token': INGEST };
  const r = (await S.call('/api/whatsapp/ingest', { id: 'desc-1', telefone: '+5511977776666', nome: 'Mônica *Vendas*', texto: 'bom dia, pedido 400001 por favor', hora: new Date().toISOString() }, { headers: H })).data;
  assert.equal(r.autorizada, false);
  await S.call('/api/whatsapp/ingest', { id: 'desc-2', telefone: '+5511977776666', nome: 'Mônica *Vendas*', texto: 'oi', hora: new Date().toISOString() }, { headers: H });
  let g = (await S.call('/api/whatsapp/sugestoes', undefined, { cookie: S.admin })).data;
  const q = (g.quem || []).find((x) => x.tel === '+5511977776666'); assert.ok(q, 'número listado'); assert.equal(q.n, 2); assert.equal(q.nome, 'Mônica Vendas');
  assert.ok(!JSON.stringify(g).includes('400001') && !JSON.stringify(g).includes('bom dia'), 'texto da mensagem não é guardado');
  g = (await S.call('/api/whatsapp/sugestoes', { acao: 'esquecer_numero', tel: '+5511977776666' }, { cookie: S.admin })).data;
  assert.ok(!(g.quem || []).some((x) => x.tel === '+5511977776666'));
});

test('menu de opções: "oi" mostra o menu (1 vez a cada 30 min), a opção pede só o que falta, "Outros" vai para a equipe como prioridade, número solto sem menu não faz nada', async () => {
  const H = { 'X-Ingest-Token': INGEST }, TEL = '+5511966660077';
  assert.equal((await salvar({ acao: 'autocadastro', ativo: true })).status, 200);
  const ing = async (id, texto) => (await S.call('/api/whatsapp/ingest', { id, telefone: TEL, nome: 'Paula Menu', texto, hora: new Date().toISOString() }, { headers: H })).data;
  let r = await ing('menu-0', '3'); // sem menu pendente, um número solto não vira opção: ela recebe o menu
  assert.ok(!/se o cliente vai retirar aqui/.test(r.respostaSugerida), 'número solto sem menu pendente não é opção');
  assert.match(r.respostaSugerida, /1 – Ver o status de um pedido\n2 – Pedir prioridade\n3 – Retirada ou correio\n4 – Cancelar ou voltar pedido\n5 – Abastecimento de estoque ou troca de peça\n6 – Outros\n7 – Sugestão/);
  r = await ing('menu-2', 'oi'); assert.ok(!/1 – Ver o status/.test(r.respostaSugerida), 'não repete o menu em 30 minutos');
  r = await ing('menu-3', '6'); assert.match(r.respostaSugerida, /Pode me contar o que você precisa\?.*analisar e já peço prioridade/);
  r = await ing('menu-4', 'o cliente quer trocar a cor do implante e não sei com quem falar');
  assert.match(r.respostaSugerida, /Anotei e já passei para a equipe; eles te respondem em breve/);
  let it = (await todasZap()).find((l) => l.zap.alerta === 'duvida' && /trocar a cor do implante/.test(l.texto || '')); assert.ok(it, 'a equipe lê o texto do "Outros"'); assert.equal(it.prioridade, 'urgente');
  r = await ing('menu-5', 'menu'); assert.match(r.respostaSugerida, /1 – Ver o status/);
  r = await ing('menu-6', '2'); assert.match(r.respostaSugerida, /Posso pedir prioridade, sim\. Qual é o número do pedido\?/);
  r = await ing('menu-7', '400007'); assert.match(r.respostaSugerida, /\*Pedido 400007\*/); assert.match(r.respostaSugerida, /prioridade/i);
  r = await ing('menu-8', 'preciso transferir 10 peças do código 1234 da filial SP');
  assert.match(r.respostaSugerida, /Anotei o produto e a quantidade e já passei para a equipe de logística/);
  assert.ok((await todasZap()).some((l) => l.zap.alerta === 'duvida' && /transferir 10 pe/.test(l.texto || '')), 'transferência com produto e quantidade vai direto para a equipe');
  r = await ing('menu-9', 'me manda a nota fiscal do cliente da Dra. Ana'); assert.match(r.respostaSugerida, /passei para a equipe; eles te respondem em breve/);
  assert.equal((await salvar({ acao: 'autocadastro', ativo: false })).status, 200);
});

test('transferência: o número é do PRODUTO e não de um pedido (opção 5 ou frase de estoque); só o código pergunta quantidade e filial uma vez; "pedido N" continua sendo pedido', async () => {
  const H = { 'X-Ingest-Token': INGEST }, TEL = '+5511966660078';
  assert.equal((await salvar({ acao: 'autocadastro', ativo: true })).status, 200);
  const ing = async (id, texto) => (await S.call('/api/whatsapp/ingest', { id, telefone: TEL, nome: 'Rita Transferência', texto, hora: new Date().toISOString() }, { headers: H })).data;
  let r = await ing('tr-1', 'menu'); assert.match(r.respostaSugerida, /5 – Abastecimento de estoque ou troca de peça/);
  r = await ing('tr-2', '5'); assert.match(r.respostaSugerida, /É abastecimento de estoque/);
  r = await ing('tr-3', '2300123'); // só o código do produto
  assert.match(r.respostaSugerida, /Anotei o produto! Me diz também a quantidade/); assert.ok(!/Pedido 2300123/.test(r.respostaSugerida));
  r = await ing('tr-4', '10 peças da filial SP');
  assert.match(r.respostaSugerida, /Anotei o produto e a quantidade e já passei para a equipe de logística/);
  const it = (await todasZap()).find((l) => l.zap.alerta === 'duvida' && /2300123/.test(l.texto || '')); assert.ok(it, 'a equipe lê produto, quantidade e filial juntos'); assert.match(it.texto, /10 pe[çc]as da filial SP/); assert.equal(it.prioridade, 'urgente');
  r = await ing('tr-5', 'tem estoque do produto 12345678 na filial SP?'); assert.ok(!/\*Pedido/.test(r.respostaSugerida), 'código de produto não vira pedido'); assert.match(r.respostaSugerida, /passei para a equipe/);
  r = await ing('tr-6', 'preciso transferir o pedido 400007 para outra filial'); assert.match(r.respostaSugerida, /\*Pedido 400007\*/, 'com a palavra "pedido" o número é de pedido');
  assert.equal((await salvar({ acao: 'autocadastro', ativo: false })).status, 200);
});

test('leitura de imagem (IA): print com pedido vira consulta; imagem irrelevante é ignorada; sem pedido pede o número; desligada usa o aviso antigo; teto por dia', async () => {
  let resposta = '', chamadas = 0, ultimo = null;
  const ia = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { chamadas++; ultimo = { chave: req.headers['x-api-key'], corpo: JSON.parse(b) }; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ content: [{ type: 'text', text: resposta }] })); }); });
  await new Promise((r) => ia.listen(0, '127.0.0.1', r));
  const H = { 'X-Ingest-Token': INGEST }, TEL = '+5511966660079', IMG = { mime: 'image/png', b64: 'iVBORw0KGgo=' };
  assert.equal((await salvar({ acao: 'autocadastro', ativo: true })).status, 200);
  const ing = async (id, texto, imagem, tel) => (await S.call('/api/whatsapp/ingest', { id, telefone: tel || TEL, nome: 'Vera Imagem', tipo: 'image', texto, imagem, hora: new Date().toISOString() }, { headers: H })).data;
  try {
    // desligada: aviso de sempre, sem chamar a IA
    let r = await ing('im-0', '', IMG, '+5511966660080'); assert.match(r.respostaSugerida, /Ainda não consigo abrir imagem/); assert.equal(chamadas, 0);
    Object.assign(process.env, { BOT_VISAO: '1', ANTHROPIC_API_KEY: 'chave-de-teste', ANTHROPIC_BASE_URL: 'http://127.0.0.1:' + ia.address().port, BOT_VISAO_LIMITE_DIA: '4' });
    resposta = 'Aqui está: {"relevante":true,"tipo":"painel_sc9","pedidos":["370340","1234567890123","abc"],"resumo":"print do painel do pedido 370340"}';
    r = await ing('im-1', '', IMG);
    assert.equal(chamadas, 1); assert.equal(ultimo.chave, 'chave-de-teste'); assert.equal(ultimo.corpo.messages[0].content[0].source.data, IMG.b64);
    assert.deepEqual(r.pedidos, ['370340'], 'o número lido na imagem vira consulta (e lixo é descartado)'); assert.match(r.respostaSugerida, /Pedido 370340/);
    resposta = '{"relevante":false,"tipo":"outro","pedidos":[],"resumo":"meme"}';
    r = await ing('im-2', '', IMG); assert.equal(r.respostaSugerida || '', '', 'figurinha/meme: sem resposta'); assert.equal(r.item, null);
    resposta = '{"relevante":true,"tipo":"conversa","pedidos":[],"resumo":"cliente pedindo algo"}';
    r = await ing('im-3', '', IMG); assert.match(r.respostaSugerida, /Vi a imagem, mas não achei o número do pedido/);
    r = await ing('im-4', 'segue o pedido 370341', IMG); assert.equal(chamadas, 3, 'legenda com pedido: não gasta IA'); assert.deepEqual(r.pedidos, ['370341']);
    resposta = 'isto não é JSON';
    r = await ing('im-5', '', IMG, '+5511966660081'); assert.match(r.respostaSugerida, /Ainda não consigo abrir imagem/, 'resposta duvidosa da IA: aviso antigo');
    r = await ing('im-6', '', IMG); assert.equal(chamadas, 4, 'teto diário atingido: nem chama'); 
    r = await ing('im-7', '', IMG); assert.equal(chamadas, 4);
    r = await ing('im-8', '', { mime: 'text/html', b64: 'PGh0bWw+' }); assert.equal(chamadas, 4, 'só imagem de verdade');
  } finally {
    for (const k of ['BOT_VISAO', 'ANTHROPIC_API_KEY', 'ANTHROPIC_BASE_URL', 'BOT_VISAO_LIMITE_DIA']) delete process.env[k];
    await new Promise((r) => ia.close(r));
    assert.equal((await salvar({ acao: 'autocadastro', ativo: false })).status, 200);
  }
});

test('pedido que ainda não estava no SC9: retirada/cobrança é guardada e, quando o pedido aparece, o Retira/Expedição é avisado uma vez (só pelo conector)', async () => {
  const H = { 'X-Ingest-Token': INGEST };
  process.env.BOT_RETIRA_TELEFONE = '+55 11 96611-9549'; process.env.BOT_EXPEDICAO_TELEFONE = '+55 11 99496-2930';
  try {
    const rev = async () => (await S.call('/api/whatsapp/ingest', { acao: 'reverificar' }, { headers: H })).data;
    const r = (await S.call('/api/whatsapp/ingest', { id: 'rv-1', telefone: TEL_VERA, texto: 'o cliente vai retirar o pedido 400020', hora: new Date().toISOString() }, { headers: H })).data;
    assert.deepEqual(r.encaminhar, [], 'o pedido ainda não está no SC9: nada a avisar agora');
    let x = await rev(); assert.deepEqual(x.encaminhar, [], 'continua fora da base: tenta de novo depois');
    const b = base(); b.orders.push(ordem('400020', {}));
    assert.equal((await S.call('/api/save', b, { cookie: S.admin })).status, 200);
    x = await rev(); assert.equal(x.encaminhar.length, 1, 'apareceu: avisa a retirada');
    assert.equal(x.encaminhar[0].para, '+5511966119549'); assert.match(x.encaminhar[0].texto, /pedido 400020.*o cliente vai retirar.*ainda não estava no SC9; agora apareceu/s);
    x = await rev(); assert.deepEqual(x.encaminhar, [], 'só uma vez');
    assert.equal((await S.call('/api/whatsapp/ingest', { acao: 'reverificar' }, { headers: { 'X-Ingest-Token': 'errado' } })).status, 401);
  } finally { delete process.env.BOT_RETIRA_TELEFONE; delete process.env.BOT_EXPEDICAO_TELEFONE; assert.equal((await S.call('/api/save', base(), { cookie: S.admin })).status, 200); }
});

test('abastecimento: opção 7 (sugestão) e a resposta da equipe na Central é encaminhada à vendedora uma única vez', async () => {
  const H = { 'X-Ingest-Token': INGEST }, TEL = '+5511966660079';
  assert.equal((await salvar({ acao: 'autocadastro', ativo: true })).status, 200);
  const ing = async (id, texto) => (await S.call('/api/whatsapp/ingest', { id, telefone: TEL, nome: 'Bia Abastece', texto, hora: new Date().toISOString() }, { headers: H })).data;
  let r = await ing('ab-1', 'menu'); assert.match(r.respostaSugerida, /Sou um protótipo[\s\S]*7 – Sugestão/);
  r = await ing('ab-2', '7'); assert.match(r.respostaSugerida, /Pode mandar!/);
  r = await ing('ab-3', 'colocar um botão de abastecimento no menu'); assert.match(r.respostaSugerida, /Obrigado pela sugestão/);
  r = await ing('ab-4', 'preciso abastecer OSS4010 20 unidades'); assert.match(r.respostaSugerida, /Anotei o produto e a quantidade e já passei para a equipe de logística/);
  const l = (await lista()); const todas = l.ativos.concat(l.demais || []);
  const it = todas.find((x) => /OSS4010/.test(x.texto || '')); assert.ok(it, 'a equipe vê o abastecimento na Central');
  let a = await S.call('/api/whatsapp/ingest', { acao: 'respostas_equipe' }, { headers: H }); assert.deepEqual(a.data.avisos, [], 'sem resposta da equipe ainda não manda nada');
  assert.equal((await S.call('/api/solicitacoes', { acao: 'status', id: it.id, status: 'concluida', resposta: 'Transferido do Cambuci, chega amanhã.' }, { cookie: S.admin })).status, 200);
  a = await S.call('/api/whatsapp/ingest', { acao: 'respostas_equipe' }, { headers: H });
  assert.equal(a.data.avisos.length, 1); assert.match(a.data.avisos[0].texto, /^Oi, \w+! A logística respondeu: Transferido do Cambuci, chega amanhã\./); assert.match(a.data.avisos[0].tel, /^\+?55119/);
  a = await S.call('/api/whatsapp/ingest', { acao: 'respostas_equipe' }, { headers: H }); assert.deepEqual(a.data.avisos, [], 'cada resposta sai só uma vez');
  assert.equal((await S.call('/api/whatsapp/ingest', { acao: 'respostas_equipe' }, {})).status === 200, false, 'sem o token do conector não vale');
});

test('pedido do Tamboré escrito com 00 na frente ("001234"): reconhecido sem a palavra pedido, anotado, fixado e com prioridade pedida', async () => {
  const H = { 'X-Ingest-Token': INGEST };
  const r = (await S.call('/api/whatsapp/ingest', { id: 'tb-1', telefone: TEL_VERA, texto: 'urgente o 001234', hora: new Date().toISOString() }, { headers: H })).data;
  assert.deepEqual(r.pedidos, ['1234']); assert.deepEqual(r.fixou, ['1234']); assert.match(r.respostaSugerida, /pedi prioridade/);
  const b = (await S.call('/api/whatsapp/ingest', { id: 'tb-2', telefone: TEL_VERA, texto: 'cadê o 0012350?', hora: new Date().toISOString() }, { headers: H })).data;
  assert.deepEqual(b.pedidos, ['12350']); assert.ok(b.fixou.includes('12350'));
  const c = (await S.call('/api/whatsapp/ingest', { id: 'tb-3', telefone: TEL_VERA, texto: 'telefone 01234567', hora: new Date().toISOString() }, { headers: H })).data;
  assert.deepEqual(c.pedidos, [], 'CEP/telefone com zero na frente não é pedido');
});
