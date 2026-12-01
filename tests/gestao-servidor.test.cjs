const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

// Central de gestão de prioridades no servidor de verdade: perfis, setores isolados, ETag/304, configuração, retorno da vendedora.
const iso = (h) => new Date(Date.now() - h * 3600000).toISOString();
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: '2026-11-18', dtLiberacaoHora: '2026-11-18T12:10:00.000Z', qt: 5, itens: 2, status: 'Liberado', separador: '', conferente: '' }, extra || {});
const PEDIDOS = [ordem('400001'), ordem('400003', { pickStart: iso(3), pickEnd: iso(2) })];

async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-gest-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  const data = path.join(dir, 'data'); fs.mkdirSync(data);
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, { cookie, token, headers } = {}) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}), ...(token ? { 'X-Vend-Token': token } : {}), ...(headers || {}) }, body: body ? JSON.stringify(body) : undefined });
    const texto = await r.text(); let json = {}; try { json = JSON.parse(texto); } catch (e) { /* vazio (304) */ }
    return { status: r.status, data: json, texto, headers: r.headers };
  };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  const admin = await login({ password: process.env.APP_PASSWORD });
  assert.equal((await call('/api/save', { orders: PEDIDOS, items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: '2026-11-24', faturamento: [], entregaInfo: [], valores: [] }, { cookie: admin })).status, 200);
  const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, { cookie: admin })).data.token;
  const U = (rota) => '/api/vendedoras/' + rota + (rota.includes('?') ? '&' : '?') + 'k=' + encodeURIComponent(k);
  const novaConta = async (nome, lg) => (await call(U('conta'), { acao: 'criar', nome, login: lg, email: lg + '@implacil.com.br', codigo: 'codigo-' + lg + '-9' })).data.token;
  const equipe = async (usuario, perfis) => { const r = await call('/api/usuarios', { acao: 'criar', usuario, nome: 'Pessoa ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, { cookie: admin }); assert.equal(r.status, 200, 'criar ' + usuario); return login({ usuario, password: 'senha-' + usuario + '-xyz' }); };
  return { server, call, admin, k, U, dir, data, novaConta, equipe, fechar: () => new Promise((r) => server.close(r)) };
}
const CORPO = (extra) => Object.assign({ pedido: '400001', nivel: 'alta', motivo: 'cliente_aguardando', observacao: 'cliente espera na porta', pedidoPor: 'Ana Souza' }, extra);

test('fluxo completo pelo servidor: vendedora pede, líder aprova e encaminha, setor atende, vendedora recebe o retorno sem dado interno', async () => {
  const { call, U, admin, novaConta, equipe, fechar } = await subir();
  try {
    const tokV = await novaConta('Vera Lima', 'vera');
    const criada = await call(U('prioridade'), CORPO(), { token: tokV });
    assert.equal(criada.status, 200);
    // equipe: líder (ocorrencias) e dois setores
    const lider = await equipe('lider1', ['ocorrencias']);
    const sepA = await equipe('sep.ana', ['controle0201']), conf = await equipe('conf.bia', ['controle0201']), sem = await equipe('ninguem', ['controle0201']);
    // sem configuração: ninguém é setor; configuração só do administrador
    assert.equal((await call('/api/gestao/eu', null, { cookie: sepA })).data.papel, 'nenhum');
    assert.equal((await call('/api/gestao/config', { prazos: {}, responsaveis: { separacao: ['sep.ana'] } }, { cookie: lider })).status, 403, 'líder comum não grava configuração');
    assert.equal((await call('/api/gestao/config', { prazos: {}, responsaveis: { separacao: ['fantasma'] } }, { cookie: admin })).status, 400, 'usuário inexistente');
    const cfg = await call('/api/gestao/config', { prazos: {}, responsaveis: { separacao: ['sep.ana'], conferencia: ['conf.bia'] } }, { cookie: admin });
    assert.equal(cfg.status, 200); assert.deepEqual(cfg.data.responsaveis.separacao, ['sep.ana']); assert.equal(cfg.data.prazosConfigurados, false);
    assert.equal((await call('/api/gestao/eu', null, { cookie: sepA })).data.papel, 'setor');
    assert.equal((await call('/api/gestao/eu', null, { cookie: lider })).data.papel, 'lider');
    assert.equal((await call('/api/gestao/eu', null, { cookie: sem })).data.papel, 'nenhum');
    // líder vê a lista com sugestão de setor (pedido ainda não separado → Separação) e marcos
    const lista = await call('/api/prioridades', null, { cookie: lider });
    const l = lista.data.ativos[0]; assert.equal(l.status, 'recebida'); assert.equal(l.sugestao.setor, 'separacao'); assert.equal(l.calc.atrasada, false); assert.equal(l.calc.comPrazo, false);
    assert.ok(lista.headers.get('etag')); assert.equal((await call('/api/prioridades', null, { cookie: lider, headers: { 'If-None-Match': lista.headers.get('etag') } })).status, 304, 'nada mudou: 304');
    assert.match(l.etapaInicial, /separa/i);
    const r0 = await call('/api/gestao/resumo', null, { cookie: lider });
    assert.equal(r0.data.contagens.novas, 1); assert.equal(r0.data.prazosConfigurados, false); assert.equal(r0.data.notificacoes[0].tipo, 'nova');
    assert.equal((await call('/api/gestao/resumo', null, { cookie: lider, headers: { 'If-None-Match': r0.headers.get('etag') } })).status, 304);
    // não encaminha sem aprovar
    assert.equal((await call('/api/prioridades', { acao: 'encaminhar', id: l.id, setor: 'separacao' }, { cookie: lider })).status, 400);
    const enc = await call('/api/prioridades', { acao: 'encaminhar', id: l.id, setor: 'separacao', aprovar: true, texto: 'Aprovada, é para hoje' }, { cookie: lider });
    assert.equal(enc.status, 200); assert.equal(enc.data.ativos[0].status, 'encaminhada'); assert.equal(enc.data.ativos[0].gestao.setorSugerido, 'separacao', 'grava o que o sistema sugeriu');
    assert.equal(enc.data.ativos[0].gestao.encaminhadoPor, 'lider1');
    // líder comentário interno que o setor nunca vê
    await call('/api/prioridades', { acao: 'interno', id: l.id, texto: 'SEGREDO DO LIDER' }, { cookie: lider });
    // setor B não vê; setor A vê e age
    const fB = await call('/api/gestao/setor', null, { cookie: conf }); assert.equal(fB.status, 200); assert.equal(fB.data.itens.length, 0);
    assert.equal((await call('/api/gestao/acao', { acao: 'aceitar', id: l.id }, { cookie: conf })).status, 404, 'setor B não mexe na solicitação do setor A');
    assert.equal((await call('/api/gestao/setor?setor=separacao', null, { cookie: conf })).data.itens.length, 0, 'pedir outro setor pela URL não adianta');
    const fA = await call('/api/gestao/setor', null, { cookie: sepA });
    assert.equal(fA.data.itens.length, 1); const it = fA.data.itens[0];
    assert.equal(it.justificativa, 'cliente espera na porta'); assert.equal(it.pedidoPor, 'Vera Lima'); assert.equal(it.pedido, '400001');
    assert.ok(!fA.texto.includes('SEGREDO DO LIDER'), 'comentário interno do líder não chega ao setor');
    const rA = await call('/api/gestao/resumo', null, { cookie: sepA }); assert.equal(rA.data.setores.separacao.fila, 1); assert.equal(rA.data.notificacoes[0].tipo, 'encaminhada'); assert.equal(rA.data.contagens, undefined, 'setor não recebe os números do líder');
    assert.equal((await call('/api/gestao/resumo', null, { cookie: conf })).data.notificacoes.length, 0);
    assert.equal((await call('/api/gestao/acao', { acao: 'encaminhar', id: l.id, setor: 'expedicao' }, { cookie: sepA })).status, 400, 'setor não usa ação do líder');
    assert.equal((await call('/api/gestao/acao', { acao: 'aceitar', id: l.id }, { cookie: sepA })).status, 200);
    assert.equal((await call('/api/gestao/acao', { acao: 'pendencia', id: l.id, texto: 'SEGREDO PENDENCIA falta item' }, { cookie: sepA })).status, 200);
    assert.equal((await call('/api/gestao/acao', { acao: 'finalizar', id: l.id, motivo: 'feito' }, { cookie: sepA })).status, 400, 'sem confirmação');
    // vendedora: retorno sem dado interno
    const meus = await call(U('prioridades?ids=' + criada.data.linha.id), null, { token: tokV });
    const v = meus.data.meus[0]; assert.equal(v.retorno.setor, 'Separação'); assert.equal(v.retorno.decisao, 'aprovada'); assert.equal(v.status, 'em_atendimento');
    for (const proibido of ['SEGREDO', 'sep.ana', 'lider1', 'Pessoa']) assert.ok(!JSON.stringify(meus.data).includes(proibido), proibido + ' vazou para a vendedora');
    // líder pede retorno; vendedora responde pelo link; outra pessoa não consegue responder
    assert.equal((await call('/api/prioridades', { acao: 'pedir_retorno', id: l.id, texto: 'Retira na Cambuci ou entrega?' }, { cookie: lider })).status, 200);
    const antes = await call(U('prioridades?ids=' + criada.data.linha.id), null, { token: tokV });
    assert.equal(antes.data.meus[0].retorno.aguardaVoce, true); assert.equal(antes.data.meus[0].retorno.pergunta, 'Retira na Cambuci ou entrega?');
    const outraTok = await novaConta('Outra Pessoa', 'outra');
    assert.equal((await call(U('prioridade/resposta'), { id: criada.data.linha.id, texto: 'oi' }, { token: outraTok })).status, 404, 'só a dona responde');
    assert.equal((await call(U('prioridade/resposta'), { id: criada.data.linha.id, texto: 'Retira na Cambuci' }, { token: tokV })).status, 200);
    assert.equal((await call('/api/prioridades', null, { cookie: lider })).data.ativos[0].status, 'com_pendencia', 'volta ao estágio anterior');
    assert.ok((await call('/api/gestao/resumo', null, { cookie: lider })).data.notificacoes.some((n) => n.tipo === 'resposta'));
    // andamento, finalizar com confirmação; histórico completo
    await call('/api/gestao/acao', { acao: 'andamento', id: l.id }, { cookie: sepA });
    const fim = await call('/api/gestao/acao', { acao: 'finalizar', id: l.id, motivo: 'Separado e despachado hoje', confirmar: true }, { cookie: sepA });
    assert.equal(fim.status, 200);
    const fin = (await call('/api/prioridades', null, { cookie: lider })).data.demais[0];
    assert.equal(fin.status, 'concluida'); assert.equal(fin.gestao.concluidaPor, 'sep.ana');
    assert.deepEqual(fin.historico.map((h) => h.acao).filter((a, i, v) => v.indexOf(a) === i), ['criado', 'status', 'encaminhar', 'interno', 'aceitar', 'pendencia', 'retorno_pedido', 'resposta_vendedora', 'andamento', 'finalizar']);
    assert.ok(fin.historico.every((h) => h.em && h.por), 'todo movimento tem data e autor');
    const fim2 = await call(U('prioridades?ids=' + criada.data.linha.id), null, { token: tokV });
    assert.equal(fim2.data.meus[0].retorno.conclusao.texto, 'Separado e despachado hoje');
    // indicadores do líder e tempos reais
    const r1 = await call('/api/gestao/resumo', null, { cookie: lider }); assert.equal(r1.data.contagens.concluidas, 1); assert.equal(r1.data.contagens.analise, 0);
    const tempos = await call('/api/gestao/tempos', null, { cookie: lider }); assert.equal(tempos.data.geral.total.n, 1); assert.equal(tempos.data.geral.atendimento.n, 1);
    // nenhum caminho apaga histórico
    for (const acao of ['apagar', 'excluir', 'limpar']) assert.equal((await call('/api/prioridades', { acao, id: l.id }, { cookie: admin })).status, 400);
  } finally { await fechar(); }
});

test('perfis e segurança: vendedora só com link não entra em /api/gestao; operador sem papel recebe 403; nada sem login', async () => {
  const { call, U, admin, equipe, fechar } = await subir();
  try {
    for (const rota of ['eu', 'resumo', 'setor', 'config', 'tempos']) assert.equal((await call('/api/gestao/' + rota)).status, 401, rota);
    assert.equal((await call(U('prioridade'), CORPO())).status, 200);
    const nada = await equipe('nada', ['controle0201']);
    for (const rota of ['resumo', 'setor', 'config', 'tempos']) assert.equal((await call('/api/gestao/' + rota, null, { cookie: nada })).status, 403, rota);
    assert.equal((await call('/api/gestao/acao', { acao: 'aceitar', id: 'x' }, { cookie: nada })).status, 403);
    assert.equal((await call('/api/prioridades', null, { cookie: nada })).status, 403, 'a lista completa continua só para quem tem Ocorrências');
    assert.equal((await call('/api/gestao/eu', null, { cookie: admin })).data.papel, 'lider');
    // vendedora nunca vê campos internos nem o objeto gestao
    const meus = (await call(U('prioridades?ids=' + (await call('/api/prioridades', null, { cookie: admin })).data.ativos[0].id))).texto;
    for (const campo of ['"gestao"', 'calc', 'sugestao', 'responsavelSetor', 'setorSugerido', 'interno']) assert.ok(!meus.includes(campo), campo);
  } finally { await fechar(); }
});

test('prazos: sem configuração nada é atrasado (a tela diz isso); com prazo configurado e solicitação antiga, atrasa e notifica', async () => {
  const { call, U, data, admin, equipe, fechar } = await subir();
  try {
    await call(U('prioridade'), CORPO());
    const lider = await equipe('lider2', ['ocorrencias']);
    const arq = path.join(data, 'prioridades-vendedoras.json');
    const bruto = JSON.parse(fs.readFileSync(arq, 'utf8'));
    bruto.linhas[0].criadoEm = new Date(Date.now() - 5 * 3600000).toISOString(); bruto.linhas[0].historico[0].em = bruto.linhas[0].criadoEm;
    fs.writeFileSync(arq, JSON.stringify(bruto));
    const sem = await call('/api/gestao/resumo', null, { cookie: lider });
    assert.equal(sem.data.contagens.atrasadas, 0); assert.equal(sem.data.prazosConfigurados, false);
    assert.equal((await call('/api/gestao/config', { prazos: { analise: { alta: 9999, urgente: 'x' } }, responsaveis: {} }, { cookie: admin })).data.prazosConfigurados, false, 'valor inválido não vira prazo');
    const c = await call('/api/gestao/config', { prazos: { analise: { alta: 2 } }, responsaveis: {} }, { cookie: admin });
    assert.equal(c.data.prazosConfigurados, true); assert.equal(c.data.prazos.analise.alta, 2); assert.ok(c.data.alteracoes[0].texto.includes('prazos'));
    const com = await call('/api/gestao/resumo', null, { cookie: lider });
    assert.equal(com.data.contagens.atrasadas, 1); assert.equal(com.data.contagens.novas, 1); assert.ok(com.data.notificacoes.some((n) => n.tipo === 'atrasada'));
    assert.equal((await call('/api/prioridades', null, { cookie: lider })).data.ativos[0].calc.atrasada, true);
    // prioridade sem prazo (normal) continua sem atraso
    const lista = (await call('/api/gestao/config', null, { cookie: lider })).data; assert.equal(lista.podeEditar, false); assert.equal(lista.unidade, 'horas corridas');
  } finally { await fechar(); }
});

test('retrocompatibilidade no servidor: linha gravada pelo formato antigo continua legível e atendível', async () => {
  const { call, data, admin, fechar } = await subir();
  try {
    const antiga = { id: 'p-antigo', pedido: '400001', protocolo: 'PRI-20260101-001', nivel: 'urgente', motivo: 'retirada', status: 'em_atendimento', pedidoPor: 'Ana', resposta: 'ok', criadoEm: '2026-11-20T10:00:00.000Z', atualizadoEm: '2026-11-20T11:00:00.000Z', historico: [{ em: '2026-11-20T10:00:00.000Z', acao: 'criado', por: 'Ana', texto: '', status: 'recebida' }, { em: '2026-11-20T10:20:00.000Z', acao: 'status', por: 'joao', texto: '', status: 'em_atendimento' }] };
    fs.writeFileSync(path.join(data, 'prioridades-vendedoras.json'), JSON.stringify({ linhas: [antiga] }));
    const l = (await call('/api/prioridades', null, { cookie: admin })).data.ativos[0];
    assert.equal(l.id, 'p-antigo'); assert.equal(l.status, 'em_atendimento');
    const r = await call('/api/gestao/resumo', null, { cookie: admin }); assert.equal(r.data.contagens.atendimento, 1);
    const enc = await call('/api/prioridades', { acao: 'redistribuir', id: 'p-antigo', setor: 'expedicao', texto: 'x' }, { cookie: admin });
    assert.equal(enc.status, 400, 'sem setor não se redistribui');
    assert.equal((await call('/api/prioridades', { acao: 'status', id: 'p-antigo', status: 'concluida' }, { cookie: admin })).status, 400, 'concluir pela API exige confirmação e texto, com ou sem setor');
    assert.equal((await call('/api/prioridades', { acao: 'status', id: 'p-antigo', status: 'concluida', confirmar: true, motivo: 'feito e conferido' }, { cookie: admin })).status, 200, 'o líder conclui sem setor, confirmando');
  } finally { await fechar(); }
});
