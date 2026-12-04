const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

// Medição de erros de separação no servidor de verdade: permissões, bipagem do pedido, registro imutável, ajuste, painel (ETag), configuração e concorrência.
const FUSO = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const hojeSP = () => FUSO.format(new Date());
const add = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const AGORA = new Date(Date.now() - 3600e3).toISOString(), ANTES = new Date(Date.now() - 2 * 3600e3).toISOString();
const it = (pedido, produto, qt, lote, sep, extra) => Object.assign({ armazem: 'Cambuci', pedido, produto, qt, lote, dt: AGORA, dtLiberacaoHora: ANTES, pickStart: ANTES, pickEnd: AGORA, confStart: AGORA, confEnd: AGORA, romaneioImp: true, cliente: '001', nome: 'CLINICA ' + pedido, nf: '', separador: sep, conferente: 'carla.avelino', transportadora: 'Brasil' }, extra || {});
const ITENS = [
  it('345001', 'P1', 10, 'L100', 'SERGIO.CARLOS'), it('345001', 'P2', 4, 'L200', 'Bia Lima'), it('345001', 'P3', 1, 'L300', '0'),
  it('345002', 'P1', 2, 'L100', 'SERGIO.CARLOS'), it('345002', 'P4', 3, 'L400', 'SERGIO.CARLOS', { pickEnd: null }),
  it('345003', 'P5', 7, 'L500', 'Bia Lima'), it('345004', 'P6', 1, 'L600', 'Bia Lima'), it('345005', 'P7', 1, 'L700', 'Bia Lima'),
  it('345006', 'P8', 1, 'L800', 'Bia Lima'), it('345007', 'P9', 1, 'L900', 'Bia Lima')
];
const ORDERS = [...new Set(ITENS.map((i) => i.pedido))].map((p) => { const ls = ITENS.filter((i) => i.pedido === p); return { armazem: 'Cambuci', pedido: p, dt: AGORA, dtLiberacaoHora: ANTES, qt: ls.reduce((s, l) => s + l.qt, 0), itens: ls.length, nf: '', cliente: '001', nome: 'CLINICA ' + p, separador: ls[0].separador, conferente: 'carla.avelino', transportadora: 'Brasil', status: 'Pendente', pickStart: ANTES, pickEnd: ls.every((l) => l.pickEnd) ? AGORA : null }; });
const SNAP = (extra) => Object.assign({ orders: ORDERS, items: ITENS, itemNames: [['P1', 'Implante cônico 3,5'], ['P2', 'Pilar reto']], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: hojeSP(), faturamento: [], entregaInfo: [], valores: [], bloqueioPorPedido: [['345099', { c: ['01'], e: [], n: 1 }]] }, extra || {});

async function subir(preparar) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-err-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  const data = path.join(dir, 'data'); fs.mkdirSync(data);
  if (preparar) preparar(data);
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
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(',').map((c) => c.split(';')[0]).filter((c) => /=/.test(c)).join('; '); };
  const admin = await login({ password: process.env.APP_PASSWORD });
  assert.equal((await call('/api/save', SNAP(), { cookie: admin })).status, 200);
  const equipe = async (usuario, perfis) => { const r = await call('/api/usuarios', { acao: 'criar', usuario, nome: 'Pessoa ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, { cookie: admin }); assert.equal(r.status, 200, 'criar ' + usuario + ': ' + r.texto); return login({ usuario, password: 'senha-' + usuario + '-xyz' }); };
  return { server, base, call, admin, equipe, data, dir, fechar: () => new Promise((r) => server.close(r)) };
}
const M = (linha, tipo, qt, obs) => ({ linha, erros: [{ tipo, qt, obs: obs || '' }] });

test('permissões: sem sessão 401 (inclui vendedora); conferente só lança; leitura de resultado, histórico e configuração só administrador (403 para os demais perfis)', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    const conf = await equipe('conf.carla', ['conferencia_erros']), lider = await equipe('lider.x', ['ocorrencias']), outro = await equipe('outro.y', ['controle0201']), saidaP = await equipe('saida.z', ['saida']);
    const geral = await equipe('geral.g', ['geral']), dist = await equipe('dist.d', ['distribuicao']);
    const rotas = ['/api/erros/eu', '/api/erros/pedido?pedido=345001', '/api/erros/historico?pedido=345001', '/api/erros/painel', '/api/erros/lista', '/api/erros/config', '/api/erros/acessos'];
    for (const r of rotas) {
      assert.equal((await call(r)).status, 401, r + ' sem sessão');
      assert.equal((await call(r, null, { headers: { 'X-Vend-Token': 'qualquer-coisa-de-vendedora' } })).status, 401, r + ' vendedora (token de vendedora não é sessão)');
      assert.equal((await call(r, null, { cookie: outro })).status, 403, r + ' sem perfil');
    }
    for (const r of ['/api/erros/registrar', '/api/erros/ajuste', '/api/erros/config', '/api/erros/acessos']) { assert.equal((await call(r, { pedido: '345001' })).status, 401, 'POST ' + r); assert.equal((await call(r, { pedido: '345001' }, { cookie: outro })).status, 403, 'POST ' + r + ' sem perfil'); }
    // SÓ ADMINISTRADOR: nenhuma rota de leitura de resultado, histórico ou configuração abre para qualquer outro perfil (inclusive "Ocorrências", "geral", "distribuicao", Saída e conferência)
    const soAdmin = ['/api/erros/painel', '/api/erros/lista', '/api/erros/config', '/api/erros/acessos', '/api/erros/historico?pedido=345001'];
    for (const [nome, cookie] of [['conferente', conf], ['ocorrências', lider], ['geral', geral], ['distribuição', dist], ['saída', saidaP]]) {
      for (const r of soAdmin) assert.equal((await call(r, null, { cookie })).status, 403, r + ' ' + nome);
      for (const r of ['/api/erros/config', '/api/erros/acessos']) assert.equal((await call(r, { metaPedidos: 1, usuario: 'conf.carla', conferente: false }, { cookie })).status, 403, 'POST ' + r + ' ' + nome);
    }
    for (const r of soAdmin) assert.equal((await call(r, null, { cookie: admin })).status, 200, r + ' administrador');
    // LANÇAR: o conferente, quem tem a aba Saída p/ Expedição (a Conferência de erros aparece ao lado dela, sem concessão separada) e o administrador; ninguém mais, nem quem tem Ocorrências, geral ou distribuição
    assert.equal((await call('/api/erros/pedido?pedido=345001', null, { cookie: conf })).status, 200);
    assert.equal((await call('/api/erros/pedido?pedido=345001', null, { cookie: saidaP })).status, 200, 'quem tem a Saída p/ Expedição lança');
    const euSaida = await call('/api/erros/eu', null, { cookie: saidaP }); assert.equal(euSaida.status, 200);
    assert.deepEqual(euSaida.data.papeis, { registrar: true, descer: true, painel: false, config: false, verSeparador: false, historico: false }, 'só lança: nada de painel, metas, separador nem histórico');
    assert.equal(euSaida.data.config, null, 'sem metas'); assert.deepEqual(euSaida.data.hoje, { conferidos: 0 });
    assert.ok(![403, 401].includes((await call('/api/erros/registrar', { pedido: '345001', resultado: 'sem_erros', marcacoes: [] }, { cookie: saidaP })).status), 'registrar liberado para Saída p/ Expedição');
    const vSaida = (await call('/api/erros/pedido?pedido=345001', null, { cookie: saidaP })).data;
    assert.deepEqual(vSaida.pedido.separadores, [], 'quem tem só a Saída não recebe o nome do separador'); assert.equal(vSaida.separadorOculto, true);
    for (const [nome, cookie] of [['ocorrências', lider], ['geral', geral], ['distribuição', dist]]) {
      assert.equal((await call('/api/erros/pedido?pedido=345001', null, { cookie })).status, 403, 'pedido ' + nome);
      assert.equal((await call('/api/erros/eu', null, { cookie })).status, 403, 'eu ' + nome);
      assert.equal((await call('/api/erros/registrar', { pedido: '345001', resultado: 'sem_erros', marcacoes: [] }, { cookie })).status, 403, 'registrar ' + nome);
      assert.equal((await call('/api/erros/ajuste', { pedido: '345001', justificativa: 'x'.repeat(30), linhas: [] }, { cookie })).status, 403, 'ajuste ' + nome);
    }
    // o que o conferente recebe: só o necessário para lançar, sem metas, taxas nem resultado agregado
    const eu = await call('/api/erros/eu', null, { cookie: conf });
    assert.deepEqual(eu.data.papeis, { registrar: true, descer: false, painel: false, config: false, verSeparador: false, historico: false });
    assert.deepEqual(eu.data.hoje, { conferidos: 0 }); assert.equal(eu.data.config, null, 'sem metas');
    assert.ok(!/taxa|meta|ranking|indice/i.test(JSON.stringify(Object.assign({}, eu.data, { tipos: undefined, limites: undefined, usuario: undefined, nome: undefined }))), 'nada de taxa, meta ou ranking para quem lança');
    const euAdmin = (await call('/api/erros/eu', null, { cookie: admin })).data;
    assert.equal(euAdmin.papeis.config, true); assert.equal(euAdmin.papeis.painel, true); assert.equal(euAdmin.papeis.verSeparador, true); assert.equal(euAdmin.papeis.historico, true); assert.equal(euAdmin.config.metaPedidos, 3);
  } finally { await fechar(); }
});

test('bipar: itens, lotes e separador de cada linha; avisos de pedido inexistente, bloqueado, sem fim de pick e sem descida; ETag/304', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    const conf = await equipe('conf.carla', ['conferencia_erros']);
    const g = (p) => call('/api/erros/pedido?pedido=' + p, null, { cookie: conf });
    assert.equal((await g('abc')).status, 400);
    const r1 = await g('0345001'); assert.equal(r1.status, 200);
    const v = r1.data; assert.equal(v.estado, 'novo'); assert.equal(v.pedido.pedido, '345001'); assert.equal(v.pedido.totalLinhas, 3); assert.equal(v.pedido.totalPecas, 15);
    assert.deepEqual(v.pedido.linhas.map((l) => [l.n, l.produto, l.lote, l.separador]), [[1, 'P1', 'L100', ''], [2, 'P2', 'L200', ''], [3, 'P3', 'L300', '']], 'quem só confere não recebe o nome do separador');
    assert.deepEqual(v.pedido.separadores, []); assert.equal(v.designado, null); assert.equal(v.separadorOculto, true); assert.ok(!/Sergio|Bia Lima/.test(r1.texto), 'o nome não aparece em lugar nenhum da resposta');
    const vl = (await call('/api/erros/pedido?pedido=0345001', null, { cookie: admin })).data;
    assert.deepEqual(vl.pedido.linhas.map((l) => l.separador), ['Sergio Carlos', 'Bia Lima', '']); assert.equal(vl.pedido.separadores.length, 3, 'só o administrador vê o separador');
    assert.equal(v.pedido.linhas[0].descricao, 'Implante cônico 3,5'); assert.deepEqual(v.pedido.conferentesSC9, ['Carla Avelino']); assert.equal(v.pedido.separado, true);
    assert.ok(v.avisos.some((a) => /ainda não consta como descido/.test(a.texto)), 'aviso de que ainda não desceu'); assert.equal(v.desceu, null); assert.equal(v.permissoes.registrar, true); assert.equal(v.permissoes.descer, false);
    const et = r1.headers.get('etag'); assert.ok(et);
    assert.equal((await call('/api/erros/pedido?pedido=345001', null, { cookie: conf, headers: { 'If-None-Match': et } })).status, 304);
    // desceu para a expedição (fluxo já existente da Saída): o aviso some e o ETag muda
    assert.equal((await call('/api/saida/bipar', { pedido: '345001' }, { cookie: admin })).status, 200);
    const r2 = await g('345001'); assert.ok(r2.data.desceu && r2.data.desceu.em); assert.ok(!r2.data.avisos.some((a) => /ainda não consta como descido/.test(a.texto))); assert.notEqual(r2.headers.get('etag'), et);
    assert.ok((await g('345002')).data.avisos.some((a) => /fim do pick/.test(a.texto)), 'ainda não separado');
    const nf = await g('555555'); assert.equal(nf.data.estado, 'nao_achado'); assert.match(nf.data.avisos[0].texto, /não encontrado/); assert.equal(nf.data.permissoes.registrar, false);
    const bq = await g('345099'); assert.equal(bq.data.estado, 'bloqueado'); assert.match(bq.data.avisos[0].texto, /bloqueado/i); assert.equal(bq.data.pedido.linhas, undefined, 'linhas bloqueadas ficam fora');
    assert.equal((await call('/api/erros/registrar', { pedido: '345099', resultado: 'sem_erros', marcacoes: [] }, { cookie: conf })).status, 404, 'não registra pedido bloqueado');
    // histórico do pedido (separador, conferente e horários): só o administrador; o conferente recebe 403
    assert.equal((await call('/api/erros/historico?pedido=345001', null, { cookie: conf })).status, 403);
    const ha = (await call('/api/erros/historico?pedido=345001', null, { cookie: admin })).data; assert.deepEqual(ha.linhas.map((l) => l.separador), ['Sergio Carlos', 'Bia Lima', '']);
    // administrador (que tem a Saída) pode registrar a descida pelo fluxo existente: o servidor informa
    assert.equal((await call('/api/erros/pedido?pedido=345003', null, { cookie: admin })).data.permissoes.descer, true);
  } finally { await fechar(); }
});

test('registro: sem erros, com erros, imutável (409) e ajuste append-only com justificativa; dados da linha vêm do servidor', async () => {
  const { call, equipe, fechar, data } = await subir();
  try {
    const conf = await equipe('conf.carla', ['conferencia_erros']), conf2 = await equipe('conf.dani', ['conferencia_erros']);
    const reg = (corpo, c) => call('/api/erros/registrar', corpo, { cookie: c || conf });
    const ass = (await call('/api/erros/pedido?pedido=345001', null, { cookie: conf })).data.assinatura;
    assert.equal((await reg({ pedido: '345001', resultado: 'sem_erros', marcacoes: [M(1, 'qtd_menos', 1)] })).status, 400, 'sem erros com marcação');
    assert.equal((await reg({ pedido: '345001', resultado: 'com_erros', marcacoes: [] })).status, 400, 'com erros sem marcação');
    assert.equal((await reg({ pedido: '345001', resultado: 'talvez', marcacoes: [] })).status, 400);
    assert.equal((await reg({ pedido: '345001', resultado: 'com_erros', marcacoes: [M(9, 'qtd_menos', 1)] })).status, 400, 'linha inexistente');
    assert.equal((await reg({ pedido: '345001', resultado: 'com_erros', marcacoes: [M(1, 'outro', 1, '')] })).status, 400, 'outro sem descrição');
    const base = await reg({ pedido: '345001', resultado: 'com_erros', assinatura: 'zzzzzzzzzzzz', marcacoes: [M(1, 'qtd_menos', 1)] }); assert.equal(base.status, 409); assert.equal(base.data.codigo, 'base_mudou');
    // o lote, o produto e o separador da linha vêm do SC9 (o que o cliente mandar a mais é ignorado)
    const ok = await reg({ pedido: ' 0345001', resultado: 'com_erros', assinatura: ass, lote: 'FALSO', marcacoes: [M(1, 'qtd_menos', 2, 'faltaram 2'), M(2, 'lote_errado', 1)] });
    assert.equal(ok.status, 200, ok.texto); const r = ok.data.registro;
    assert.equal(r.resultado, 'com_erros'); assert.equal(r.conferente.usuario, 'conf.carla'); assert.equal(r.linhas[0].l, 'L100'); assert.equal(r.linhas[0].s, '', 'a resposta ao conferente não traz o separador'); assert.ok(!/Sergio|Bia Lima/.test(ok.texto));
    const gravado = JSON.parse(fs.readFileSync(path.join(data, 'erros-separacao-' + hojeSP() + '.json'), 'utf8')).registros[0]; assert.deepEqual(gravado.linhas.map((l) => l.s), ['Sergio Carlos', 'Bia Lima', ''], 'o registro gravado guarda o separador da linha (o erro é atribuído a ele)');
    assert.equal(r.linhas[0].erros[0].qt, 2); assert.equal(r.dia, hojeSP()); assert.deepEqual(ok.data.hoje, { conferidos: 1 });
    // imutável: segunda tentativa (do mesmo conferente ou de outro) devolve o registro existente
    const dup = await reg({ pedido: '345001', resultado: 'sem_erros', marcacoes: [] }, conf2); assert.equal(dup.status, 409); assert.equal(dup.data.codigo, 'ja_conferido'); assert.equal(dup.data.registro.conferente.usuario, 'conf.carla');
    const v = (await call('/api/erros/pedido?pedido=345001', null, { cookie: conf2 })).data; assert.equal(v.estado, 'ja_conferido'); assert.equal(v.permissoes.registrar, false); assert.equal(v.permissoes.ajustar, true);
    // sem erros em outro pedido; pedido sem fim de pick só com confirmação
    assert.equal((await reg({ pedido: '345003', resultado: 'sem_erros', marcacoes: [] })).status, 200);
    const sp = await reg({ pedido: '345002', resultado: 'sem_erros', marcacoes: [] }); assert.equal(sp.status, 409); assert.equal(sp.data.codigo, 'sem_pick');
    const sp2 = await reg({ pedido: '345002', resultado: 'sem_erros', aceitaSemPick: true, marcacoes: [] }); assert.equal(sp2.status, 200); assert.equal(sp2.data.registro.semFimPick, true);
    // arquivo do dia gravado: erros-separacao-AAAA-MM-DD.json
    const arq = JSON.parse(fs.readFileSync(path.join(data, 'erros-separacao-' + hojeSP() + '.json'), 'utf8')); assert.equal(arq.registros.length, 3); assert.equal(arq.versao, 3); assert.equal(arq.ajustes.length, 0);
    assert.ok(JSON.parse(fs.readFileSync(path.join(data, 'erros-separacao-dias.json'), 'utf8')).dias.includes(hojeSP()));
    const original = JSON.stringify(arq.registros[0]);
    // ajuste: precisa de justificativa; acrescenta, nunca altera o original
    assert.equal((await call('/api/erros/ajuste', { pedido: '345001', justificativa: 'curta', linhas: [{ linha: 3, erros: [{ tipo: 'avaria', qt: 1 }] }] }, { cookie: conf2 })).status, 400);
    assert.equal((await call('/api/erros/ajuste', { pedido: '345001', justificativa: 'Embalagem amassada vista na expedição', linhas: [{ linha: 3, erros: [{ tipo: 'avaria', qt: 1 }] }] }, { cookie: conf2 })).status, 200);
    const aj = await call('/api/erros/ajuste', { pedido: '345001', justificativa: 'Linha 2 estava correta, marcada por engano', linhas: [{ linha: 2, erros: [] }] }, { cookie: conf2 });
    assert.equal(aj.status, 200); assert.equal(aj.data.registro.ajustes, 2); assert.equal(aj.data.registro.linhas[1].erros.length, 0); assert.equal(aj.data.registro.linhas[2].erros[0].tipo, 'avaria'); assert.equal(aj.data.registro.historicoAjustes[0].por, 'Pessoa conf.dani');
    const arq2 = JSON.parse(fs.readFileSync(path.join(data, 'erros-separacao-' + hojeSP() + '.json'), 'utf8')); assert.equal(JSON.stringify(arq2.registros[0]), original, 'o registro original continua igual'); assert.equal(arq2.ajustes.length, 2);
    assert.equal((await call('/api/erros/ajuste', { pedido: '345004', justificativa: 'pedido que nunca foi conferido', linhas: [{ linha: 1, erros: [] }] }, { cookie: conf })).status, 404);
  } finally { await fechar(); }
});

test('concorrência: dois conferentes registram o MESMO pedido ao mesmo tempo, só um entra (o outro recebe o registro existente)', async () => {
  const { call, equipe, fechar, data } = await subir();
  try {
    const a = await equipe('conf.ana', ['conferencia_erros']), b = await equipe('conf.bia', ['conferencia_erros']);
    const corpo = { pedido: '345004', resultado: 'sem_erros', marcacoes: [] };
    const rs = await Promise.all([call('/api/erros/registrar', corpo, { cookie: a }), call('/api/erros/registrar', corpo, { cookie: b }), call('/api/erros/registrar', Object.assign({}, corpo, { pedido: '345005' }), { cookie: a }), call('/api/erros/registrar', Object.assign({}, corpo, { pedido: '345006' }), { cookie: b })]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 200, 200, 409]);
    const arq = JSON.parse(fs.readFileSync(path.join(data, 'erros-separacao-' + hojeSP() + '.json'), 'utf8'));
    assert.equal(arq.registros.length, 3, 'nenhum registro perdido nem duplicado'); assert.equal(new Set(arq.registros.map((r) => r.pedido)).size, 3);
  } finally { await fechar(); }
});

test('painel (denominador = pedidos conferidos no SC9): erro lançado é o numerador, pedido sem lançamento conta como sem erro, erro sem SC9 vira pendência, registros antigos preservados, ETag/304, filtros e histórico', async () => {
  const dia = add(hojeSP(), -3);
  const L = (n, sep, erros) => ({ n, a: 'Cambuci', p: 'P' + n, q: 2, l: 'L' + n, s: sep, sk: sep.toLowerCase(), erros: erros || [] });
  const antigos = Array.from({ length: 35 }, (_, i) => ({ id: 'old' + i, pedido: String(200000 + i), dia, em: dia + 'T15:00:00.000Z', conferente: { usuario: 'conf.velho', nome: 'Velho' }, armazens: ['Cambuci'], linhas: [L(1, 'Ana Souza', i === 0 ? [{ tipo: 'avaria', qt: 1, obs: '' }] : []), L(2, 'Ana Souza')], resultado: i === 0 ? 'com_erros' : 'sem_erros' }));
  const { call, admin, equipe, fechar, data } = await subir((data) => { fs.writeFileSync(path.join(data, 'erros-separacao-' + dia + '.json'), JSON.stringify({ registros: antigos })); fs.writeFileSync(path.join(data, 'erros-separacao-dias.json'), JSON.stringify({ dias: [dia] })); });
  try {
    const conf = await equipe('conf.carla', ['conferencia_erros']);
    const antesArquivo = fs.readFileSync(path.join(data, 'erros-separacao-' + dia + '.json'), 'utf8');
    const reg = (p, r, m) => call('/api/erros/registrar', { pedido: p, resultado: r, marcacoes: m || [], aceitaSemPick: true }, { cookie: conf });
    assert.equal((await reg('345001', 'com_erros', [M(1, 'qtd_menos', 3), M(2, 'produto_trocado', 4)])).status, 200);
    assert.equal((await reg('345003', 'sem_erros')).status, 200, 'o registro "sem erros" antigo continua aceito');
    const p = await call('/api/erros/painel?de=' + dia + '&ate=' + hojeSP(), null, { cookie: admin }); assert.equal(p.status, 200);
    const d = p.data; assert.equal(d.definicao, 'universo_sc9');
    // denominador: os 7 pedidos do SC9 com conferência concluída (345099 bloqueado fica fora); numerador: só 345001 tem erro lançado
    assert.equal(d.geral.pedidos, 7); assert.equal(d.geral.pedidosComErro, 1); assert.equal(d.geral.erros, 2);
    const sg = d.separadores.find((s) => s.chave === 'sergio carlos'), bia = d.separadores.find((s) => s.chave === 'bia lima');
    assert.equal(sg.pedidos, 2); assert.equal(sg.pedidosComErro, 1); assert.equal(sg.posicao, null, 'amostra insuficiente: fora da posição');
    assert.equal(bia.pedidos, 6); assert.equal(bia.pedidosComErro, 1); assert.equal(bia.linhas, 6 + 0);
    assert.ok(d.separadores.some((s) => s.nome === 'Sem separador'));
    assert.equal(d.conferentes.length, 1); assert.equal(d.conferentes[0].pedidos, 7);
    // comparativo lado a lado e leitura em linguagem simples
    const cs = d.comparativo.separadores.find((s) => s.chave === 'sergio carlos'); assert.ok(/Separou 2 pedidos \(\d+ linhas?, [\d.,]+ peças?\) e errou em 1 pedido \(\d+ linhas?, [\d.,]+ peças?; \d+ ocorrências?\)/.test(cs.leitura), cs.leitura); assert.ok(/Amostra pequena \(menos de 30 pedidos\): não concluir/.test(cs.leitura)); assert.ok(/^entre /.test(cs.intervalo)); assert.equal(typeof cs.difEquipePP, 'number');
    assert.equal(d.comparativo.equipe.pedidos, 7); assert.equal(d.comparativo.dia.length >= 1, true);
    // qualidade do dado: o erro dos pedidos antigos não está no SC9 carregado, então não entra na taxa e aparece como pendência
    const q = d.geral.qualidadeDado; assert.equal(q.errosForaDoSC9, 1); assert.equal(q.pendencias[0].pedido, '200000'); assert.equal(q.pendencias[0].motivo, 'nao_na_base');
    assert.equal(q.conferidosSemSeparador, 1); assert.equal(q.registrosSemErroAntigos, 35, '34 antigos + 1 registro "sem erros" de hoje: só informação');
    assert.ok(d.sc9.cargaEm); assert.ok(d.sc9.primeiroDia);
    assert.ok(d.tipos.itens.some((t) => t.chave === 'qtd_menos')); assert.equal(d.config.metaPedidos, 3);
    // os registros gravados antes NUNCA são reescritos
    assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'erros-separacao-' + dia + '.json'), 'utf8')).registros.length, 35); assert.equal(fs.readFileSync(path.join(data, 'erros-separacao-' + dia + '.json'), 'utf8'), antesArquivo);
    // período padrão = todos os dias de conferência do SC9 carregado
    const pad = (await call('/api/erros/painel', null, { cookie: admin })).data; assert.equal(pad.periodo.de, pad.sc9.primeiroDia); assert.equal(pad.geral.pedidos, 7);
    // ETag: mesma consulta sem mudança = 304; um novo lançamento muda o corpo
    const url = '/api/erros/painel?de=' + dia + '&ate=' + hojeSP();
    const et = p.headers.get('etag'); assert.equal((await call(url, null, { cookie: admin, headers: { 'If-None-Match': et } })).status, 304);
    assert.equal((await reg('345004', 'sem_erros')).status, 200);
    assert.equal((await call(url, null, { cookie: admin, headers: { 'If-None-Match': et } })).status, 200, 'dado novo: corpo novo');
    // filtros: separador, conferente (do SC9) e armazém
    const f = (await call('/api/erros/painel?separador=' + encodeURIComponent('bia lima'), null, { cookie: admin })).data; assert.equal(f.geral.pedidos, 6); assert.ok(f.separadores.every((s) => s.chave === 'bia lima'));
    assert.equal((await call('/api/erros/painel?conferente=' + encodeURIComponent('carla avelino'), null, { cookie: admin })).data.geral.pedidos, 7);
    assert.equal((await call('/api/erros/painel?armazem=Tambore', null, { cookie: admin })).data.geral.pedidos, 0);
    // pedidos com erro: itens, lotes, tipo e quem conferiu
    const lista = (await call('/api/erros/lista?de=' + hojeSP() + '&ate=' + hojeSP(), null, { cookie: admin })).data; assert.equal(lista.total, 1); const x = lista.itens.find((i) => i.pedido === '345001');
    assert.equal(x.conferente, 'Pessoa conf.carla'); assert.deepEqual(x.erros.map((e) => [e.lote, e.tipo, e.qt, e.separador]), [['L100', 'qtd_menos', 3, 'Sergio Carlos'], ['L200', 'produto_trocado', 4, 'Bia Lima']]);
    assert.equal((await call('/api/erros/lista?de=' + dia + '&ate=' + hojeSP(), null, { cookie: admin })).data.total, 2, 'o lançamento antigo continua na lista de erros');
    // histórico do pedido: separador, conferente e horários por linha, mais o registro de erros
    const h = (await call('/api/erros/historico?pedido=345001', null, { cookie: admin })).data; assert.equal(h.achado, true); assert.equal(h.linhas.length, 3); assert.equal(h.linhas[0].separador, 'Sergio Carlos'); assert.equal(h.linhas[0].conferente, 'Carla Avelino'); assert.ok(h.linhas[0].fimPick); assert.ok(h.etapas.length >= 4); assert.equal(h.conferenciaErros.resultado, 'com_erros');
    assert.equal((await call('/api/erros/historico?pedido=555555', null, { cookie: admin })).data.achado, false);
    // limite de taxa: o painel não aceita rajadas (passou de 60 por minuto = 429)
    const rs = []; for (let i = 0; i < 65; i++) rs.push((await call(url, null, { cookie: admin, headers: { 'If-None-Match': et } })).status);
    assert.ok(rs.includes(429), 'passou de 60 por minuto: 429');
  } finally { await fechar(); }
});

test('Saída p/ Expedição vale como prova de conferência quando o SC9 ainda não reflete; erro lançado sem conferência no SC9 é pendência até lá', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    const ext = ['345010', '345011'].map((pedido) => it(pedido, 'P1', 5, 'L100', 'Bia Lima', { confEnd: null, confStart: null, conferente: '0' }));
    const sn = SNAP(); sn.items = ITENS.concat(ext); sn.orders = ORDERS.concat(ext.map((e) => Object.assign({}, ORDERS[0], { pedido: e.pedido })));
    assert.equal((await call('/api/save', sn, { cookie: admin })).status, 200);
    const conf = await equipe('conf.dina', ['conferencia_erros']);
    const hoje = hojeSP(), url = '/api/erros/painel?de=' + hoje + '&ate=' + hoje;
    const d0 = (await call(url, null, { cookie: admin })).data;
    assert.equal(d0.geral.pedidos, 7, 'os dois pedidos sem conferência no SC9 e sem saída não entram');
    // erro lançado em pedido ainda sem conferência no SC9: não entra na taxa, vira pendência
    assert.equal((await call('/api/erros/registrar', { pedido: '345010', resultado: 'com_erros', marcacoes: [M(1, 'qtd_mais', 1)], aceitaSemPick: true }, { cookie: conf })).status, 200);
    const d1 = (await call(url, null, { cookie: admin })).data;
    assert.equal(d1.geral.pedidos, 7); assert.equal(d1.geral.pedidosComErro, 0); assert.equal(d1.geral.qualidadeDado.errosForaDoSC9, 1); assert.equal(d1.geral.qualidadeDado.pendencias[0].motivo, 'aguardando');
    // desce para a expedição: passa a ser conferido (prova pela Saída) e o erro entra na taxa
    assert.equal((await call('/api/saida/bipar', { pedido: '345010' }, { cookie: admin })).status, 200);
    const d2 = (await call(url + '&x=1', null, { cookie: admin })).data;
    assert.equal(d2.geral.pedidos, 8); assert.equal(d2.geral.pedidosComErro, 1); assert.equal(d2.geral.qualidadeDado.errosForaDoSC9, 0); assert.equal(d2.geral.qualidadeDado.pedidosViaSaida, 1);
  } finally { await fechar(); }
});

test('configuração (versionada, só administrador), acessos de conferência e perfil preservado ao editar Acessos', async () => {
  const { call, admin, equipe, fechar, data } = await subir();
  try {
    await equipe('lider.x', ['ocorrencias']); await equipe('pessoa.nova', ['saida']);
    const c0 = (await call('/api/erros/config', null, { cookie: admin })).data; assert.equal(c0.config.metaPedidos, 3); assert.equal(c0.config.metaLinhas, 0.5); assert.equal(c0.config.metaPecasPorMil, 1); assert.deepEqual(c0.config.pesos, { pedidos: 40, linhas: 40, pecas: 20 }); assert.equal(c0.config.amostraMinima, 30); assert.equal(c0.config.versao, 0); assert.equal(c0.podeEditar, true);
    assert.equal((await call('/api/erros/config', { metaPedidos: 0, faixaAmarela: 2, amostraMinima: 30, pesos: { pedidos: 40, linhas: 40, pecas: 20 } }, { cookie: admin })).status, 400);
    const novo = { metaPedidos: 1.5, faixaAmarela: 2, amostraMinima: 20, pesos: { pedidos: 50, linhas: 30, pecas: 20 }, versao: 0 };
    const s = await call('/api/erros/config', novo, { cookie: admin }); assert.equal(s.status, 200); assert.equal(s.data.config.versao, 1);
    assert.equal((await call('/api/erros/config', novo, { cookie: admin })).status, 409, 'versão velha: recusa e pede para recarregar');
    const c1 = (await call('/api/erros/config', null, { cookie: admin })).data; assert.equal(c1.config.metaPedidos, 1.5); assert.equal(c1.config.amostraMinima, 20); assert.match(c1.alteracoes[0].texto, /meta de pedidos com erro 3% → 1,5%/); assert.equal(c1.alteracoes[0].por, 'Administrador');
    assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'erros-separacao-config.json'), 'utf8')).versao, 1);
    // acessos: o administrador concede o perfil de conferência; editar as telas em "Acessos" não o remove
    const ac = (await call('/api/erros/acessos', null, { cookie: admin })).data.usuarios; assert.equal(ac.find((u) => u.usuario === 'pessoa.nova').conferente, false);
    assert.equal((await call('/api/erros/acessos', { usuario: 'pessoa.nova', conferente: true }, { cookie: admin })).status, 200);
    assert.deepEqual((await call('/api/usuarios', null, { cookie: admin })).data.usuarios.find((u) => u.usuario === 'pessoa.nova').perfis.sort(), ['conferencia_erros', 'saida']);
    assert.equal((await call('/api/usuarios', { acao: 'perfis', usuario: 'pessoa.nova', perfis: ['gaveta'] }, { cookie: admin })).status, 200);
    assert.ok((await call('/api/usuarios', null, { cookie: admin })).data.usuarios.find((u) => u.usuario === 'pessoa.nova').perfis.includes('conferencia_erros'), 'editar as outras telas não tira a conferência');
    assert.equal((await call('/api/erros/acessos', { usuario: 'pessoa.nova', conferente: false }, { cookie: admin })).status, 200);
    assert.deepEqual((await call('/api/usuarios', null, { cookie: admin })).data.usuarios.find((u) => u.usuario === 'pessoa.nova').perfis, ['gaveta']);
    await equipe('so.confere', ['conferencia_erros']);
    assert.equal((await call('/api/erros/acessos', { usuario: 'so.confere', conferente: false }, { cookie: admin })).status, 400, 'não deixa a pessoa sem nenhuma tela');
    assert.equal((await call('/api/erros/acessos', { usuario: 'fantasma', conferente: true }, { cookie: admin })).status, 404);
  } finally { await fechar(); }
});

test('a aba é servida com CSP própria; o código do servidor não é servido', async () => {
  const { base, fechar } = await subir();
  try {
    const r = await fetch(base + '/conferencia-erros.html'); assert.equal(r.status, 200); assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'/); assert.match(await r.text(), /erros-ui\.js/);
    for (const f of ['erros-core.js', 'erros-ui.js', 'erros.css']) assert.equal((await fetch(base + '/' + f)).status, 200, f);
    assert.match((await fetch(base + '/erros-servidor.js')).headers.get('content-type'), /text\/html/, 'cai no index.html como qualquer arquivo fora da lista');
  } finally { await fechar(); }
});
