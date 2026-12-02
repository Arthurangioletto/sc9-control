const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

// Distribuição de pedidos no servidor de verdade: perfis, vendedora sem acesso, ETag/304, validação, prévia, vínculo, reatribuição, concorrência e retrocompatibilidade.
const agora = Date.now();
const diaSP = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const hojeSP = diaSP(agora);
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: new Date(agora - 3600e3).toISOString(), dtLiberacaoHora: new Date(agora - 3600e3).toISOString(), qt: 10, itens: 3, status: 'Liberado', separador: '', conferente: '' }, extra);
const CODIGOS = ['7', '5', '6', '2', '10023'];
function sintetico() {
  const orders = [], sc5 = [];
  for (let i = 0; i < 130; i++) { const p = String(810000 + i); orders.push(ordem(p, { qt: 5 + (i % 17) * 3, itens: 1 + (i % 7) })); sc5.push([p, CODIGOS[i % 5]]); }
  orders.push(ordem('820001', { pickStart: new Date(agora - 7200e3).toISOString(), pickEnd: new Date(agora - 3600e3).toISOString(), separador: 'Carla SC9' }));
  orders.push(ordem('820002', { status: 'Enviado', pickEnd: new Date(agora - 7200e3).toISOString() }));
  orders.push(ordem('820003', { armazem: 'RJ' }));
  orders.push(ordem('820004', { qt: 6000, itens: 30 }));
  sc5.push(['820004', '7']);
  const items = []; const nomes = ['Ana Souza', 'Bruno Lima', 'Caio Dias', 'Dani Alves', 'Eva Rocha'];
  const medias = [900, 700, 500, 300, 120], linhas = [200, 260, 150, 90, 40];
  let n = 0;
  for (let d = 1; d <= 25; d++) {
    const ms = agora - d * 86400e3, dia = diaSP(ms), w = new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' });
    if (w === 'Sat' || w === 'Sun') continue;
    nomes.forEach((nome, k) => { for (let l = 0; l < 10; l++) items.push({ pedido: String(300000 + n++), qt: medias[k] / 10, armazem: 'Cambuci', separador: nome, pickEnd: dia + 'T' + String(8 + l).padStart(2, '0') + ':30:00-03:00' }); });
  }
  return { orders, items, itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci', 'RJ'], cutoff: hojeSP, faturamento: [], entregaInfo: [], valores: [], sc5PorPedido: sc5, bloqueioPorPedido: [['830001', { c: ['01'], e: [], n: 2 }], ['810003', { c: [], e: ['03'], n: 1 }]] };
}
async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-dist-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, { cookie, token, headers } = {}) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}), ...(token ? { 'X-Vend-Token': token } : {}), ...(headers || {}) }, body: body ? JSON.stringify(body) : undefined });
    const texto = await r.text(); let json = {}; try { json = JSON.parse(texto); } catch (e) { /* 304 */ }
    return { status: r.status, data: json, texto, headers: r.headers };
  };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  const admin = await login({ password: process.env.APP_PASSWORD });
  assert.equal((await call('/api/save', sintetico(), { cookie: admin })).status, 200);
  const equipe = async (usuario, perfis) => { const r = await call('/api/usuarios', { acao: 'criar', usuario, nome: 'Pessoa ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, { cookie: admin }); assert.equal(r.status, 200, JSON.stringify(r.data)); return login({ usuario, password: 'senha-' + usuario + '-xyz' }); };
  return { server, call, admin, equipe, login, base, dir, fechar: () => new Promise((r) => server.close(r)) };
}
const R = '/api/distribuicao/';
const ids = (c) => c.data.separadores.map((s) => s.id);

test('acesso: sem login 401, sem o perfil 403, vendedora nunca; o administrador concede o perfil e a tela de Acessos não o tira', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    for (const rota of ['config', 'estado', 'pedido?pedido=810001']) assert.equal((await call(R + rota)).status, 401, rota);
    for (const rota of ['validar', 'previa', 'confirmar', 'reatribuir', 'config']) assert.equal((await call(R + rota, { pedidos: ['810001'] })).status, 401, rota);
    const semPerfil = await equipe('conf.a', ['controle0201']);
    for (const rota of ['config', 'estado']) assert.equal((await call(R + rota, null, { cookie: semPerfil })).status, 403, rota);
    assert.equal((await call(R + 'validar', { pedidos: ['810001'] }, { cookie: semPerfil })).status, 403);
    assert.equal((await call(R + 'acesso', null, { cookie: semPerfil })).status, 403);
    // vendedora (link + conta) não entra em rota nenhuma da distribuição e não vê separador no rastreio dela
    const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, { cookie: admin })).data.token;
    const tokV = (await call('/api/vendedoras/conta?k=' + k, { acao: 'criar', nome: 'Vera Lima', login: 'vera', email: 'vera@implacil.com.br', codigo: 'codigo-vera-9' })).data.token;
    assert.ok(tokV);
    assert.equal((await call(R + 'config', null, { token: tokV })).status, 401);
    assert.equal((await call(R + 'pedido?pedido=820001', null, { token: tokV })).status, 401);
    const lider = await equipe('lider.d', ['controle0201']);
    assert.equal((await call(R + 'acesso', { logins: ['lider.d'] }, { cookie: lider })).status, 403, 'só o administrador concede');
    assert.equal((await call(R + 'acesso', { logins: ['fantasma'] }, { cookie: admin })).status, 400);
    const ok = await call(R + 'acesso', { logins: ['lider.d'] }, { cookie: admin });
    assert.equal(ok.status, 200); assert.equal(ok.data.usuarios.find((u) => u.usuario === 'lider.d').tem, true);
    assert.equal((await call(R + 'config', null, { cookie: lider })).status, 200);
    const cl = (await call(R + 'config', null, { cookie: lider })).data; assert.equal(cl.produtividade.rankingRestrito, true); assert.deepEqual(cl.produtividade.ranking, [], 'ranking nominal de produção: só o administrador');
    const sess = (await call('/api/session', null, { cookie: lider })).data; assert.ok(sess.perfis.includes('distribuicao'));
    // a tela de Acessos (que não conhece o perfil) edita as outras telas sem tirar a Distribuição
    const ed = await call('/api/usuarios', { acao: 'perfis', usuario: 'lider.d', perfis: ['controle0201', 'saida'] }, { cookie: admin });
    assert.equal(ed.status, 200); assert.ok(ed.data.usuarios.find((u) => u.usuario === 'lider.d').perfis.includes('distribuicao'));
    // e o administrador tira o perfil pela rota própria
    await call(R + 'acesso', { logins: [] }, { cookie: admin });
    assert.equal((await call(R + 'config', null, { cookie: lider })).status, 403);
  } finally { await fechar(); }
});

test('config e separadores: padrão da capacidade vem do histórico (média do top 3), ETag/304 e ajuste manual', async () => {
  const { call, admin, fechar } = await subir();
  try {
    const c = await call(R + 'config', null, { cookie: admin });
    assert.equal(c.status, 200); assert.ok(c.headers.get('etag'));
    assert.deepEqual(c.data.separadores.map((s) => s.nome), ['Ana Souza', 'Bruno Lima', 'Caio Dias', 'Dani Alves', 'Eva Rocha']);
    const pd = c.data.produtividade.padrao;
    assert.equal(pd.pecas, Math.round((900 + 700 + 500) / 3)); assert.equal(pd.linhasMeta, 10, 'cada separador tem 10 linhas por dia');
    assert.equal(c.data.config.capacidade.origem, 'historico'); assert.equal(c.data.config.capacidade.pecas, pd.pecas);
    assert.equal(c.data.produtividade.ranking.length, 5); assert.equal(c.data.produtividade.armazem, 'Cambuci');
    assert.equal((await call(R + 'config', null, { cookie: admin, headers: { 'If-None-Match': c.headers.get('etag') } })).status, 304, 'nada mudou: 304 sem corpo');
    const aj = await call(R + 'config', { capacidade: { pecas: 600, linhasMeta: 80 } }, { cookie: admin });
    assert.equal(aj.status, 200); assert.equal(aj.data.config.capacidade.origem, 'manual'); assert.equal(aj.data.config.capacidade.pecasTeto, 660);
    const c2 = await call(R + 'config', null, { cookie: admin }); assert.notEqual(c2.headers.get('etag'), c.headers.get('etag'));
    assert.equal(c2.data.separadores[0].capacidade.pecas, 600);
    const por = await call(R + 'config', { separador: { nome: 'Eva Rocha', capacidade: { pecas: 150, linhasMeta: 30 } } }, { cookie: admin });
    assert.equal(por.status, 200);
    const c3 = await call(R + 'config', null, { cookie: admin }); const eva = c3.data.separadores.find((s) => s.nome === 'Eva Rocha'); assert.equal(eva.temOverride, true); assert.equal(eva.capacidade.pecas, 150);
    const rec = await call(R + 'config', { recalcular: true, janelaDias: 20 }, { cookie: admin });
    assert.equal(rec.status, 200); assert.equal(rec.data.config.capacidade.origem, 'historico'); assert.equal(rec.data.config.capacidade.pecas, pd.pecas); assert.equal(rec.data.config.janelaDias, 20);
    assert.equal((await call(R + 'config', { cortes: { retira04: '99:00' } }, { cookie: admin })).data.config.cortes.retira04, '16:00', 'hora inválida volta ao padrão do grupo (Retira: 16:00)');
    assert.ok(c3.data.config.alteracoes.length >= 1);
  } finally { await fechar(); }
});

test('validar: bloqueado, já separado, despachado, outro armazém, não encontrado, zeros à esquerda e colar vários', async () => {
  const { call, admin, fechar } = await subir();
  try {
    const v = await call(R + 'validar', { texto: '0000810001 810003 820001\n820002;820003 999999 810001 xyz 830001' }, { cookie: admin });
    assert.equal(v.status, 200, JSON.stringify(v.data));
    const por = Object.fromEntries(v.data.itens.map((i) => [i.pedido, i]));
    assert.equal(por['810001'].distribuivel, true); assert.equal(por['810001'].grupo, 'retira02'); assert.equal(por['810001'].corte, '16:00'); assert.equal(por['810001'].linhas, 2);
    assert.equal(por['810003'].status, 'bloqueado'); assert.equal(por['810003'].distribuivel, false);
    assert.equal(por['830001'].status, 'bloqueado');
    assert.equal(por['820001'].status, 'ja_separado'); assert.equal(por['820002'].status, 'despachado'); assert.equal(por['820003'].status, 'outro_armazem'); assert.equal(por['999999'].status, 'nao_encontrado');
    assert.deepEqual(v.data.repetidos, ['810001']); assert.deepEqual(v.data.invalidos, ['xyz']);
    const f = await call(R + 'validar', { pedidos: ['820001', '820002'], marcas: { 820001: { forcar: true } } }, { cookie: admin });
    assert.equal(f.data.itens[0].distribuivel, true); assert.equal(f.data.itens[1].distribuivel, false);
  } finally { await fechar(); }
});

test('prévia determinística, vínculo gravado, fila do dia com ETag, "com quem está" e reatribuição que preserva o histórico', async () => {
  const { call, admin, equipe, fechar, dir } = await subir();
  try {
    const lider = await equipe('lider.e', ['controle0201']); await call(R + 'acesso', { logins: ['lider.e'] }, { cookie: admin });
    const cfg = await call(R + 'config', null, { cookie: lider }); const sepIds = ids(cfg);
    await call(R + 'config', { capacidade: { pecas: 1000, linhasMeta: 400 } }, { cookie: admin });
    const pedidos = Array.from({ length: 120 }, (_, i) => String(810000 + i)).filter((p) => p !== '810003');
    const corpo = { pedidos, separadores: sepIds };
    const a = await call(R + 'previa', corpo, { cookie: lider }), b = await call(R + 'previa', corpo, { cookie: lider });
    assert.equal(a.status, 200); assert.deepEqual(a.data.plano.atribuicao, b.data.plano.atribuicao, 'mesma entrada, mesma saída');
    assert.equal(a.data.plano.naoAlocados.length, 0); assert.equal(Object.keys(a.data.plano.atribuicao).length, 119);
    assert.ok(a.data.plano.equilibrio.diferenca <= 15, 'equilíbrio ' + a.data.plano.equilibrio.diferenca);
    assert.equal((await call(R + 'previa', { pedidos, separadores: ['inexistente'] }, { cookie: lider })).status, 400);
    assert.equal(fs.existsSync(path.join(dir, 'data', 'distribuicao-' + hojeSP + '.json')), false, 'a prévia não grava nada');
    // confirmar
    const at = Object.entries(a.data.plano.atribuicao).map(([pedido, separador]) => ({ pedido, separador }));
    const c = await call(R + 'confirmar', { atribuicoes: at }, { cookie: lider });
    assert.equal(c.status, 200, JSON.stringify(c.data)); assert.equal(c.data.lote.pedidos, 119); assert.equal(c.data.lote.por, 'lider.e');
    assert.equal(c.data.estado.totais.pedidos, 119);
    const arquivo = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'distribuicao-' + hojeSP + '.json'), 'utf8').toString());
    assert.equal(Object.keys(arquivo.vinculos).length, 119); assert.equal(arquivo.vinculos['810001'].lote, c.data.lote.id); assert.equal(arquivo.versao, 1);
    // estado do dia: ETag/304
    const e = await call(R + 'estado', null, { cookie: lider });
    assert.equal(e.status, 200); assert.equal(e.data.totais.pedidos, 119); assert.ok(e.headers.get('etag'));
    assert.equal((await call(R + 'estado', null, { cookie: lider, headers: { 'If-None-Match': e.headers.get('etag') } })).status, 304);
    // com quem está
    const quem = at.find((x) => x.pedido === '810001').separador;
    const p = await call(R + 'pedido?pedido=0810001', null, { cookie: lider });
    assert.equal(p.status, 200); assert.equal(p.data.vinculo.id, quem); assert.equal(p.data.vinculo.por, 'Pessoa lider.e'); assert.ok(p.data.historico.achado); assert.ok(p.data.historico.etapas.length >= 4);
    assert.equal((await call(R + 'pedido?pedido=abc', null, { cookie: lider })).status, 400);
    assert.equal((await call(R + 'pedido?pedido=999999', null, { cookie: lider })).data.vinculo, null);
    // pedido já vinculado: validar avisa; confirmar para outro separador exige a marca de reatribuir
    const v = await call(R + 'validar', { pedidos: ['810001'] }, { cookie: lider });
    assert.equal(v.data.itens[0].status, 'ja_vinculado'); assert.equal(v.data.itens[0].vinculo.id, quem); assert.equal(v.data.itens[0].distribuivel, false);
    const outro = sepIds.find((i) => i !== quem);
    const conf = await call(R + 'confirmar', { atribuicoes: [{ pedido: '810001', separador: outro }] }, { cookie: lider });
    assert.equal(conf.status, 422, 'não distribuível sem a marca'); 
    const re = await call(R + 'confirmar', { atribuicoes: [{ pedido: '810001', separador: outro }], marcas: { 810001: { reatribuir: true } } }, { cookie: lider });
    assert.equal(re.status, 200); assert.equal(re.data.reatribuidos, 1);
    const p2 = await call(R + 'pedido?pedido=810001', null, { cookie: lider });
    assert.equal(p2.data.vinculo.id, outro); assert.deepEqual(p2.data.reatribuicoes.map((x) => x.tipo), ['vinculo', 'reatribuicao']); assert.equal(p2.data.reatribuicoes[1].de.id, quem);
    // reatribuir pela rota própria
    const rr = await call(R + 'reatribuir', { pedidos: ['810002'], para: quem, motivo: 'Faltou' }, { cookie: lider });
    assert.equal(rr.status, 200); assert.equal(rr.data.lote.origem, 'reatribuicao');
    assert.equal((await call(R + 'reatribuir', { pedidos: ['999998'], para: quem }, { cookie: lider })).status, 422);
    assert.equal((await call(R + 'reatribuir', { pedidos: ['810002'], para: 'nao-existe' }, { cookie: lider })).status, 400);
    const arq2 = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'distribuicao-' + hojeSP + '.json'), 'utf8'));
    assert.equal(arq2.historico.length, 119 + 2, 'nada foi apagado: 119 vínculos + 2 reatribuições'); assert.equal(arq2.lotes.length, 3);
    // pedido-info (consulta interna) mostra o separador designado só para a equipe
    const info = await call('/api/pedido-info?pedido=810001', null, { cookie: admin });
    assert.equal(info.status, 200); assert.equal(info.data.separadorDesignado.separador.length > 0, true);
    // estado do dia lista o planejado × feito
    assert.ok(e.data.feito && Object.keys(e.data.feito).length > 0);
  } finally { await fechar(); }
});

test('capacidade: pedido gigante fica não alocado; estouro no servidor exige aceite explícito', async () => {
  const { call, admin, fechar } = await subir();
  try {
    const sepIds = ids(await call(R + 'config', null, { cookie: admin })).slice(0, 2);
    const pv = await call(R + 'previa', { pedidos: ['820004', '810001'], separadores: sepIds }, { cookie: admin });
    assert.equal(pv.status, 200); assert.deepEqual(pv.data.plano.naoAlocados.map((p) => [p.pedido, p.motivo]), [['820004', 'maior_que_capacidade']]);
    assert.match(pv.data.plano.sugestao, /Faltam cerca de/);
    // forçar o gigante a um separador: o servidor recusa sem aceite e grava com aceite
    const sem = await call(R + 'confirmar', { atribuicoes: [{ pedido: '820004', separador: sepIds[0] }] }, { cookie: admin });
    assert.equal(sem.status, 409); assert.ok(sem.data.estouros.length === 1);
    const com = await call(R + 'confirmar', { atribuicoes: [{ pedido: '820004', separador: sepIds[0] }], aceitarEstouro: true }, { cookie: admin });
    assert.equal(com.status, 200);
    // bloqueado e outro armazém nunca entram, mesmo mandando direto para confirmar
    const bl = await call(R + 'confirmar', { atribuicoes: [{ pedido: '810003', separador: sepIds[1] }] }, { cookie: admin });
    assert.equal(bl.status, 422); assert.equal(bl.data.recusados[0].pedido, '810003');
    assert.equal((await call(R + 'confirmar', { atribuicoes: [{ pedido: '820003', separador: sepIds[1] }], marcas: { 820003: { forcar: true } } }, { cookie: admin })).status, 422);
    assert.equal((await call(R + 'confirmar', { atribuicoes: [] }, { cookie: admin })).status, 400);
  } finally { await fechar(); }
});

test('concorrência: duas distribuições ao mesmo tempo para os mesmos pedidos — uma grava e a outra recebe o conflito', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    const l1 = await equipe('lider.f', ['controle0201']), l2 = await equipe('lider.g', ['controle0201']); await call(R + 'acesso', { logins: ['lider.f', 'lider.g'] }, { cookie: admin });
    await call(R + 'config', { capacidade: { pecas: 2000, linhasMeta: 500 } }, { cookie: admin });
    const sepIds = ids(await call(R + 'config', null, { cookie: admin }));
    const pedidos = ['810010', '810011', '810012'];
    const [x, y] = await Promise.all([
      call(R + 'confirmar', { atribuicoes: pedidos.map((pedido) => ({ pedido, separador: sepIds[0] })) }, { cookie: l1 }),
      call(R + 'confirmar', { atribuicoes: pedidos.map((pedido) => ({ pedido, separador: sepIds[1] })) }, { cookie: l2 })
    ]);
    const status = [x.status, y.status].sort();
    assert.deepEqual(status, [200, 422], JSON.stringify([x.data, y.data]) + ' a segunda vê que os pedidos já estão vinculados (precisa marcar reatribuir de propósito)');
    const e = await call(R + 'estado', null, { cookie: admin }); assert.equal(e.data.totais.pedidos, 3);
    const quemGanhou = e.data.separadores.length; assert.equal(quemGanhou, 1, 'os três pedidos ficaram com a mesma pessoa, nenhum dividido');
    // mesma coisa com as duas marcando reatribuir: ambas passam em fila e o histórico guarda as duas trocas
    const marcas = Object.fromEntries(pedidos.map((p) => [p, { reatribuir: true }]));
    const [z, w] = await Promise.all([
      call(R + 'confirmar', { atribuicoes: pedidos.map((pedido) => ({ pedido, separador: sepIds[2] })), marcas }, { cookie: l1 }),
      call(R + 'confirmar', { atribuicoes: pedidos.map((pedido) => ({ pedido, separador: sepIds[3] })), marcas }, { cookie: l2 })
    ]);
    assert.equal(z.status, 200); assert.equal(w.status, 200);
    const h = await call(R + 'pedido?pedido=810010', null, { cookie: admin }); assert.equal(h.data.reatribuicoes.length, 3);
  } finally { await fechar(); }
});

test('vendedora nunca vê separador: o rastreio público não traz o nome nem o vínculo', async () => {
  const { call, admin, fechar } = await subir();
  try {
    const sepIds = ids(await call(R + 'config', null, { cookie: admin }));
    await call(R + 'confirmar', { atribuicoes: [{ pedido: '810001', separador: sepIds[0] }] }, { cookie: admin });
    const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, { cookie: admin })).data.token;
    const r = await call('/api/vendedoras/pedido?pedido=810001&k=' + encodeURIComponent(k));
    assert.equal(r.status, 200);
    for (const proibido of ['Ana Souza', 'distribuicao', 'separadorDesignado', 'Carla SC9', 'lote']) assert.ok(!r.texto.includes(proibido), 'vazou: ' + proibido);
    assert.equal((await call(R + 'config', null, { token: 'qualquer' })).status, 401);
  } finally { await fechar(); }
});

test('páginas e arquivos estáticos da Distribuição são servidos com cabeçalhos de página interna', async () => {
  const { base, fechar } = await subir();
  try {
    const html = await fetch(base + '/distribuicao.html'); assert.equal(html.status, 200);
    assert.match(html.headers.get('content-security-policy') || '', /script-src 'self'/); assert.match(html.headers.get('x-robots-tag') || '', /noindex/);
    for (const f of ['distribuicao-ui.js', 'distribuicao-core.js', 'distribuicao.css']) assert.equal((await fetch(base + '/' + f)).status, 200, f);
    const e1 = (await fetch(base + '/distribuicao-core.js')).headers.get('etag');
    assert.equal((await fetch(base + '/distribuicao-core.js', { headers: { 'If-None-Match': e1 } })).status, 304);
  } finally { await fechar(); }
});

test('retrocompatível: o arquivo do dia sem os campos novos é lido e continua aceitando vínculos', async () => {
  const { call, admin, fechar, dir } = await subir();
  try {
    const sepIds = ids(await call(R + 'config', null, { cookie: admin }));
    fs.writeFileSync(path.join(dir, 'data', 'distribuicao-' + hojeSP + '.json'), JSON.stringify({ dia: hojeSP, vinculos: { 810050: { sep: { id: sepIds[0], nome: 'Ana Souza' }, em: new Date().toISOString(), por: 'antigo', pecas: 5, linhas: 1, grupo: 'brasil' } } }));
    // o servidor guarda o objeto em memória (cache): reinicia a leitura gravando por uma rota
    const e = await call(R + 'estado', null, { cookie: admin }); assert.equal(e.status, 200);
    const r = await call(R + 'confirmar', { atribuicoes: [{ pedido: '810051', separador: sepIds[1] }] }, { cookie: admin }); assert.equal(r.status, 200);
    const arq = JSON.parse(fs.readFileSync(path.join(dir, 'data', 'distribuicao-' + hojeSP + '.json'), 'utf8'));
    assert.ok(arq.vinculos['810050'] && arq.vinculos['810051'], 'o vínculo antigo continua lá'); assert.equal(arq.v, 1);
  } finally { await fechar(); }
});

// ---------------- Andamento do dia ----------------
test('andamento do dia: acesso (admin e distribuição), ETag/304 que muda com a saída, saída conta como "saiu", estágio na consulta "com quem está"', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    const A = R + 'andamento';
    assert.equal((await call(A)).status, 401, 'sem sessão');
    const sem = await equipe('sem.a', ['controle0201']), conf = await equipe('conf.a', ['conferencia_erros']), geral = await equipe('geral.a', ['geral']), lider = await equipe('lider.f', ['controle0201']);
    for (const c of [sem, conf, geral, lider]) assert.equal((await call(A, null, { cookie: c })).status, 403, 'sem o perfil de distribuição');
    await call(R + 'acesso', { logins: ['lider.f'] }, { cookie: admin });
    const vazio = await call(A, null, { cookie: lider }); assert.equal(vazio.status, 200); assert.equal(vazio.data.totais.distribuidos, 0); assert.equal(vazio.data.faltamTotal, 0);

    const sepIds = ids(await call(R + 'config', null, { cookie: lider }));
    const sep = sepIds[0];
    const marcas = { 820001: { forcar: true } }; // já separado no SC9: entra por decisão do líder
    const at = ['810001', '810002', '810004', '820001', '810003', '820003'].map((pedido) => ({ pedido, separador: sep }));
    const c = await call(R + 'confirmar', { atribuicoes: at.filter((x) => !['810003', '820003'].includes(x.pedido)), marcas, aceitarEstouro: true }, { cookie: lider });
    assert.equal(c.status, 200, JSON.stringify(c.data));

    const a1 = await call(A, null, { cookie: lider }); assert.equal(a1.status, 200);
    assert.equal(a1.data.totais.distribuidos, 4); assert.equal(a1.data.totais.separados, 1, '820001 tem o fim do pick no SC9'); assert.equal(a1.data.totais.conferidos, 0); assert.equal(a1.data.totais.saiu, 0);
    assert.equal(a1.data.totais.prontos, 0, 'separado sem conferência ainda não é pronto'); assert.equal(a1.data.totais.faltam, 4);
    assert.equal(a1.data.faltam.find((f) => f.pedido === '820001').estagio, 'separado');
    assert.ok(a1.data.sc9 && a1.data.sc9.em, 'mostra de que hora é o SC9'); assert.equal(a1.data.semBase, false);
    assert.ok(a1.data.semSeparador.pedidos > 100, 'pedidos do SC9 ainda não distribuídos');
    // ETag/304: nada mudou
    const et = a1.headers.get('etag'); assert.ok(et);
    const r304 = await call(A, null, { cookie: lider, headers: { 'If-None-Match': et } }); assert.equal(r304.status, 304); assert.equal(r304.texto, '', '304 sem corpo: custo mínimo de rede');
    // Saída p/ Expedição registrada -> a próxima consulta muda (ETag novo) e o pedido passa a "saiu" e a "pronto"
    assert.equal((await call('/api/saida/bipar', { pedido: '810001' }, { cookie: admin })).status, 200);
    const a2 = await call(A, null, { cookie: lider, headers: { 'If-None-Match': et } });
    assert.equal(a2.status, 200, 'a saída muda a assinatura: não devolve 304'); assert.notEqual(a2.headers.get('etag'), et);
    assert.equal(a2.data.totais.saiu, 1); assert.equal(a2.data.totais.prontos, 1); assert.equal(a2.data.totais.faltam, 3);
    assert.ok(!a2.data.faltam.some((f) => f.pedido === '810001'));
    // consulta "com quem está": mostra o estágio
    const q1 = await call(R + 'pedido?pedido=810001', null, { cookie: lider });
    assert.equal(q1.data.estagio.saiu, true); assert.equal(q1.data.estagio.pronto, true); assert.match(q1.data.estagio.texto, /Saiu/);
    const q2 = await call(R + 'pedido?pedido=820001', null, { cookie: lider });
    assert.equal(q2.data.estagio.separado, true); assert.equal(q2.data.estagio.conferido, false); assert.equal(q2.data.estagio.saiu, false); assert.equal(q2.data.estagio.pronto, false);
    const q3 = await call(R + 'pedido?pedido=830001', null, { cookie: lider }); assert.equal(q3.data.estagio.bloqueado, true); assert.match(q3.data.estagio.texto, /Bloqueado/);
    const q4 = await call(R + 'pedido?pedido=999999', null, { cookie: lider }); assert.equal(q4.data.estagio.estagio, 'aguardando_sc9');
    // administrador também vê
    assert.equal((await call(A, null, { cookie: admin })).status, 200);
  } finally { await fechar(); }
});
