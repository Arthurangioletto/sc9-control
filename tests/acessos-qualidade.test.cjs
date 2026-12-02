const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

// Acessos de Distribuição e Conferência de erros: painel único do administrador, auditoria, perfis preservados, 401/403 por rota e perfil,
// e o corte (Retira 02/03/04 às 16:00; Brasil e São Paulo às 18:00; configurável por grupo) pelo servidor de verdade.
const agora = Date.now();
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: new Date(agora - 3600e3).toISOString(), dtLiberacaoHora: new Date(agora - 3600e3).toISOString(), qt: 10, itens: 3, status: 'Liberado', separador: '', conferente: '' }, extra);
const CODIGOS = { 910001: '7', 910002: '5', 910003: '6', 910004: '2', 910005: '10023', 910006: '1', 910007: '3' }; // Retira 04/02/03, Brasil, São Paulo; Retira 01 e outra transportadora = demais grupos
const snap = () => ({ orders: Object.keys(CODIGOS).map((p) => ordem(p)), items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: '2026-12-02', faturamento: [], entregaInfo: [], valores: [], sc5PorPedido: Object.entries(CODIGOS), bloqueioPorPedido: [] });
async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-acq-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  const data = path.join(dir, 'data'); fs.mkdirSync(data);
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, { cookie, headers } = {}) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}), ...(headers || {}) }, body: body ? JSON.stringify(body) : undefined });
    const texto = await r.text(); let json = {}; try { json = JSON.parse(texto); } catch (e) { /* 304 */ }
    return { status: r.status, data: json, texto, headers: r.headers };
  };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  const admin = await login({ password: process.env.APP_PASSWORD });
  assert.equal((await call('/api/save', snap(), { cookie: admin })).status, 200);
  const equipe = async (usuario, perfis) => { const r = await call('/api/usuarios', { acao: 'criar', usuario, nome: 'Pessoa ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, { cookie: admin }); assert.equal(r.status, 200, JSON.stringify(r.data)); return login({ usuario, password: 'senha-' + usuario + '-xyz' }); };
  return { call, admin, equipe, data, base, fechar: () => new Promise((r) => server.close(r)) };
}
const A = '/api/acessos-qualidade';
const perfisDe = async (call, admin, u) => (await call('/api/usuarios', null, { cookie: admin })).data.usuarios.find((x) => x.usuario === u).perfis.slice().sort();

test('painel de acessos: 401 sem sessão (inclui vendedora), 403 para quem não é administrador, mesmo com os perfis de distribuição e conferência', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    const dist = await equipe('lider.dist', ['distribuicao']), conf = await equipe('conf.carla', ['conferencia_erros']), oc = await equipe('lider.oc', ['ocorrencias']);
    assert.equal((await call(A)).status, 401); assert.equal((await call(A, { usuario: 'x', perfil: 'distribuicao', conceder: true })).status, 401);
    assert.equal((await call(A, null, { headers: { 'X-Vend-Token': 'token-de-vendedora' } })).status, 401, 'vendedora nunca');
    for (const c of [dist, conf, oc]) { assert.equal((await call(A, null, { cookie: c })).status, 403); assert.equal((await call(A, { usuario: 'lider.dist', perfil: 'conferencia_erros', conceder: true }, { cookie: c })).status, 403, 'quem não é administrador não concede'); }
    assert.equal((await call(A, null, { cookie: admin })).status, 200);
  } finally { await fechar(); }
});

test('painel de acessos: concede e retira por pessoa e perfil, recusa o inválido e registra tudo na auditoria', async () => {
  const { call, admin, equipe, data, fechar } = await subir();
  try {
    await equipe('pessoa.a', ['saida']); await equipe('so.dist', ['distribuicao']);
    const g = (await call(A, null, { cookie: admin })).data;
    assert.deepEqual(g.perfis.map((p) => p.id), ['distribuicao', 'conferencia_erros']);
    const a0 = g.usuarios.find((u) => u.usuario === 'pessoa.a'); assert.deepEqual([a0.distribuicao, a0.conferencia_erros], [false, false]); assert.equal(a0.painel, undefined, 'o painel de acessos não fala mais de quem "vê o painel de qualidade": só o administrador vê');
    assert.equal((await call(A, { usuario: 'pessoa.a', perfil: 'distribuicao' }, { cookie: admin })).status, 400, 'precisa dizer se concede ou retira');
    assert.equal((await call(A, { usuario: 'pessoa.a', perfil: 'admin', conceder: true }, { cookie: admin })).status, 400, 'só estes dois perfis podem ser concedidos aqui');
    assert.equal((await call(A, { usuario: 'pessoa.a', perfil: 'saida', conceder: false }, { cookie: admin })).status, 400, 'nem retirar outras telas');
    assert.equal((await call(A, { usuario: 'fantasma', perfil: 'distribuicao', conceder: true }, { cookie: admin })).status, 404);
    assert.equal((await call(A, { usuario: '../x', perfil: 'distribuicao', conceder: true }, { cookie: admin })).status, 400);
    const c1 = await call(A, { usuario: 'pessoa.a', perfil: 'distribuicao', conceder: true }, { cookie: admin }); assert.equal(c1.status, 200); assert.equal(c1.data.usuarios.find((u) => u.usuario === 'pessoa.a').distribuicao, true);
    await call(A, { usuario: 'pessoa.a', perfil: 'conferencia_erros', conceder: true }, { cookie: admin });
    assert.deepEqual(await perfisDe(call, admin, 'pessoa.a'), ['conferencia_erros', 'distribuicao', 'saida']);
    assert.equal((await call(A, { usuario: 'pessoa.a', perfil: 'distribuicao', conceder: true }, { cookie: admin })).data.mudou, false, 'repetir não duplica nem audita');
    // retirar não deixa ninguém sem tela
    const so = await call(A, { usuario: 'so.dist', perfil: 'distribuicao', conceder: false }, { cookie: admin }); assert.equal(so.status, 400); assert.match(so.data.error, /desative o acesso/);
    assert.deepEqual(await perfisDe(call, admin, 'so.dist'), ['distribuicao'], 'e não ganha outra tela no lugar (nada de perfil de fallback)');
    assert.equal((await call(A, { usuario: 'pessoa.a', perfil: 'distribuicao', conceder: false }, { cookie: admin })).status, 200);
    assert.deepEqual(await perfisDe(call, admin, 'pessoa.a'), ['conferencia_erros', 'saida']);
    // desativada: não recebe acesso novo
    await call('/api/usuarios', { acao: 'desativar', usuario: 'pessoa.a' }, { cookie: admin });
    assert.equal((await call(A, { usuario: 'pessoa.a', perfil: 'distribuicao', conceder: true }, { cookie: admin })).status, 400);
    assert.ok(!(await call(A, null, { cookie: admin })).data.usuarios.some((u) => u.usuario === 'pessoa.a'), 'a lista só mostra acessos ativos');
    // auditoria: quem, quando, o quê (só as mudanças reais)
    const aud = (await call(A, null, { cookie: admin })).data.auditoria;
    assert.deepEqual(aud.map((x) => [x.usuario, x.perfil, x.acao]).reverse(), [['pessoa.a', 'distribuicao', 'concedeu'], ['pessoa.a', 'conferencia_erros', 'concedeu'], ['pessoa.a', 'distribuicao', 'retirou']]);
    assert.equal(aud[0].por, 'Administrador'); assert.match(aud[0].em, /^\d{4}-\d{2}-\d{2}T/);
    const arq = JSON.parse(fs.readFileSync(path.join(data, 'acessos-qualidade-auditoria.json'), 'utf8')); assert.equal(arq.itens.length, 3);
  } finally { await fechar(); }
});

test('perfis preservados ao salvar a tela "Acessos"; rotas antigas de cada aba usam o mesmo caminho (auditoria e sem perfil de fallback)', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    await equipe('lider.p', ['controle0201']);
    await call(A, { usuario: 'lider.p', perfil: 'distribuicao', conceder: true }, { cookie: admin }); await call(A, { usuario: 'lider.p', perfil: 'conferencia_erros', conceder: true }, { cookie: admin });
    assert.equal((await call('/api/usuarios', { acao: 'perfis', usuario: 'lider.p', perfis: ['saida'] }, { cookie: admin })).status, 200);
    assert.deepEqual(await perfisDe(call, admin, 'lider.p'), ['conferencia_erros', 'distribuicao', 'saida'], 'a tela Acessos do bundle não conhece os perfis e não os tira');
    // rota antiga da aba Distribuição
    await equipe('so.dist', ['distribuicao']); await equipe('lider.q', ['controle0201']);
    assert.equal((await call('/api/distribuicao/acesso', { logins: ['lider.q', 'lider.p', 'so.dist'] }, { cookie: admin })).status, 200);
    const r = await call('/api/distribuicao/acesso', { logins: ['lider.q', 'lider.p'] }, { cookie: admin }); assert.equal(r.status, 400, 'tirar de quem só tem este acesso: recusa em vez de trocar por outra tela');
    assert.deepEqual(await perfisDe(call, admin, 'so.dist'), ['distribuicao']);
    // rota antiga da aba Conferência de erros
    assert.equal((await call('/api/erros/acessos', { usuario: 'lider.q', conferente: true }, { cookie: admin })).status, 200);
    assert.equal((await call('/api/erros/acessos', { usuario: 'lider.q', conferente: false }, { cookie: admin })).status, 200);
    const aud = (await call(A, null, { cookie: admin })).data.auditoria.map((x) => x.origem);
    assert.ok(aud.includes('aba Distribuição') && aud.includes('aba Conferência de erros') && aud.includes('painel'), aud.join(','));
  } finally { await fechar(); }
});

test('medição de erros: SÓ o administrador analisa; quem lança só lança; liderança (Ocorrências), geral e distribuição não entram; Distribuição continua fechada a conferente e Ocorrências', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    const conf = await equipe('conf.carla', ['conferencia_erros']), lider = await equipe('lider.oc', ['ocorrencias']), dist = await equipe('lider.dist', ['distribuicao']), outro = await equipe('outro.y', ['controle0201']), geral = await equipe('geral.g', ['geral']);
    const eu = (c) => call('/api/erros/eu', null, { cookie: c });
    const pap = (r) => [r.data.papeis.registrar, r.data.papeis.painel, r.data.papeis.verSeparador, r.data.papeis.historico, r.data.papeis.config];
    assert.deepEqual(pap(await eu(conf)), [true, false, false, false, false]);
    assert.deepEqual(pap(await eu(admin)), [true, true, true, true, true]);
    for (const c of [lider, dist, geral, outro]) assert.equal((await eu(c)).status, 403, 'quem não lança nem é administrador não abre nem a tela de lançar');
    const leitura = ['/api/erros/painel', '/api/erros/lista', '/api/erros/config', '/api/erros/acessos', '/api/erros/historico?pedido=910001', '/api/desempenho/painel'];
    for (const rota of leitura) {
      for (const [nome, c] of [['conferente', conf], ['ocorrências', lider], ['distribuição', dist], ['geral', geral], ['sem perfil', outro]]) assert.equal((await call(rota, null, { cookie: c })).status, 403, rota + ' ' + nome);
      assert.equal((await call(rota)).status, 401, rota + ' sem sessão');
      assert.equal((await call(rota, null, { headers: { 'X-Vend-Token': 'token-de-vendedora' } })).status, 401, rota + ' vendedora');
      assert.equal((await call(rota, null, { cookie: admin })).status, 200, rota + ' administrador');
    }
    assert.equal((await call('/api/erros/registrar', { pedido: '910001', resultado: 'sem_erros', marcacoes: [] }, { cookie: lider })).status, 403, 'quem tem Ocorrências não lança');
    for (const rota of ['/api/distribuicao/config', '/api/distribuicao/estado', '/api/distribuicao/andamento']) { assert.equal((await call(rota, null, { cookie: conf })).status, 403, rota + ' conferente'); assert.equal((await call(rota, null, { cookie: dist })).status, 200); assert.equal((await call(rota, null, { cookie: lider })).status, 403, rota + ' ocorrências'); }
    assert.equal((await call('/api/distribuicao/validar', { pedidos: ['910001'] }, { cookie: conf })).status, 403);
  } finally { await fechar(); }
});

test('corte: Retira 02/03/04 às 16:00, Brasil e São Paulo às 18:00; demais grupos sem corte; administrador edita hora ou "sem corte" por grupo', async () => {
  const { call, admin, fechar } = await subir();
  try {
    const R = '/api/distribuicao/';
    const v = (await call(R + 'validar', { pedidos: Object.keys(CODIGOS) }, { cookie: admin })).data.itens;
    const por = Object.fromEntries(v.map((i) => [i.pedido, [i.grupo, i.corte]]));
    assert.deepEqual(por, { 910001: ['retira04', '16:00'], 910002: ['retira02', '16:00'], 910003: ['retira03', '16:00'], 910004: ['brasil', '18:00'], 910005: ['sao_paulo', '18:00'], 910006: ['outros', ''], 910007: ['outros', ''] });
    const c = (await call(R + 'config', null, { cookie: admin })).data.config; assert.deepEqual(c.cortes, { retira04: '16:00', retira02: '16:00', retira03: '16:00', brasil: '18:00', sao_paulo: '18:00', outros: '' });
    const e = await call(R + 'config', { cortes: { brasil: '17:30', sao_paulo: '', outros: '12:00' } }, { cookie: admin }); assert.equal(e.status, 200);
    assert.deepEqual(e.data.config.cortes, { retira04: '16:00', retira02: '16:00', retira03: '16:00', brasil: '17:30', sao_paulo: '', outros: '12:00' }, 'hora própria, "sem corte" e corte para outro grupo, cada um por conta do administrador');
    const v2 = Object.fromEntries((await call(R + 'validar', { pedidos: ['910004', '910005', '910006'] }, { cookie: admin })).data.itens.map((i) => [i.pedido, i.corte]));
    assert.deepEqual(v2, { 910004: '17:30', 910005: '', 910006: '12:00' });
    assert.match((await call(R + 'config', null, { cookie: admin })).data.config.alteracoes[0].texto, /corte/i, 'a alteração fica no histórico da configuração');
  } finally { await fechar(); }
});

test('config de Distribuição gravada com o padrão antigo (16:00 de todos, ou 18:00 de todos do #179) nunca editada passa ao padrão novo no servidor; valor editado pelo administrador e o histórico são mantidos', async () => {
  const { call, admin, data, fechar } = await subir();
  try {
    const cfg = async () => (await call('/api/distribuicao/config', null, { cookie: admin })).data.config;
    const novo = { retira04: '16:00', retira02: '16:00', retira03: '16:00', brasil: '18:00', sao_paulo: '18:00', outros: '' };
    const v1 = { v: 1, versao: 3, cortes: { retira04: '16:00', retira02: '16:00', retira03: '16:00', brasil: '16:00', sao_paulo: '16:00', outros: '' }, alteracoes: [{ em: '2026-12-01T10:00:00.000Z', por: 'admin', texto: 'Capacidade padrão ajustada' }] };
    fs.writeFileSync(path.join(data, 'distribuicao-config.json'), JSON.stringify(v1));
    let c = await cfg(); assert.deepEqual(c.cortes, novo); assert.equal(c.versao, 3); assert.equal(c.alteracoes.length, 1, 'histórico de alterações preservado');
    const v2 = { v: 1, versao: 5, cortesVersao: 2, cortes: { retira04: '18:00', retira02: '18:00', retira03: '18:00', brasil: '18:00', sao_paulo: '18:00', outros: '' }, alteracoes: [] };
    fs.writeFileSync(path.join(data, 'distribuicao-config.json'), JSON.stringify(v2));
    assert.deepEqual((await cfg()).cortes, novo, 'padrão do #179 (Retira 18:00) nunca editado passa a 16:00');
    // o administrador já tinha editado: escolha mantida (hora diferente do padrão antigo, ou "Horários de corte ajustados" no histórico)
    fs.writeFileSync(path.join(data, 'distribuicao-config.json'), JSON.stringify(Object.assign({}, v2, { cortes: Object.assign({}, v2.cortes, { retira02: '17:00', brasil: '' }) })));
    c = await cfg(); assert.equal(c.cortes.retira02, '17:00'); assert.equal(c.cortes.brasil, ''); assert.equal(c.cortes.retira04, '18:00', 'só migra quando TODOS ainda são o padrão antigo');
    fs.writeFileSync(path.join(data, 'distribuicao-config.json'), JSON.stringify(Object.assign({}, v2, { alteracoes: [{ em: '2026-12-02T10:00:00.000Z', por: 'admin', texto: 'Horários de corte ajustados' }] })));
    assert.equal((await cfg()).cortes.retira04, '18:00', 'ele mexeu nos cortes e deixou 18:00: nunca sobrescreve');
    // gravar qualquer coisa na versão migrada fixa o padrão novo e não volta atrás
    fs.writeFileSync(path.join(data, 'distribuicao-config.json'), JSON.stringify(v2));
    assert.equal((await call('/api/distribuicao/config', { pesoGrupo: 0.5 }, { cookie: admin })).status, 200);
    const gravado = JSON.parse(fs.readFileSync(path.join(data, 'distribuicao-config.json'), 'utf8')); assert.deepEqual(gravado.cortes, novo); assert.equal(gravado.cortesVersao, 3);
  } finally { await fechar(); }
});
