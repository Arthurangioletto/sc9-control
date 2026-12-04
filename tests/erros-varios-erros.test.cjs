const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

// Vários erros por linha, por lote e por pedido (servidor de verdade). Base: erros-servidor.test.cjs.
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
  it('345006', 'P8', 1, 'L800', 'Bia Lima'), it('345007', 'P9', 1, 'L900', 'Bia Lima'),
  // item com 2 lotes (P1 em L100 e L101) e outro produto, para vários erros no mesmo pedido
  it('345010', 'P1', 6, 'L100', 'Bia Lima'), it('345010', 'P1', 4, 'L101', 'Sergio Carlos'), it('345010', 'P2', 2, 'L200', 'Bia Lima')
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

const E = (tipo, qt, obs) => ({ tipo, qt, obs: obs || '' });

test('servidor: 2 lotes do mesmo produto no mesmo pedido, cada um com o seu erro, e vários erros por linha, gravados juntos', async () => {
  const { call, equipe, fechar, data } = await subir();
  try {
    const conf = await equipe('conf.carla', ['conferencia_erros']);
    const v = (await call('/api/erros/pedido?pedido=345010', null, { cookie: conf })).data;
    assert.deepEqual(v.pedido.linhas.map((l) => [l.n, l.produto, l.lote]), [[1, 'P1', 'L100'], [2, 'P1', 'L101'], [3, 'P2', 'L200']]);
    const corpo = { pedido: '345010', resultado: 'com_erros', assinatura: v.assinatura, marcacoes: [
      { linha: 1, erros: [E('lote_errado', 6, 'veio L099'), E('qtd_menos', 1)] },       // 2 tipos diferentes na mesma linha
      { linha: 2, erros: [E('qtd_menos', 2), E('qtd_menos', 1, 'segunda vez')] },        // 2 do mesmo tipo na mesma linha
      { linha: 3, erros: [E('avaria', 1)] }] };
    const r = await call('/api/erros/registrar', corpo, { cookie: conf });
    assert.equal(r.status, 200, r.texto);
    const gravado = JSON.parse(fs.readFileSync(path.join(data, 'erros-separacao-' + hojeSP() + '.json'), 'utf8')).registros;
    assert.equal(gravado.length, 1, 'uma conclusão grava um registro com todos os erros');
    assert.deepEqual(gravado[0].linhas.map((l) => l.erros.length), [2, 2, 1]);
    assert.deepEqual(gravado[0].linhas.map((l) => l.l), ['L100', 'L101', 'L200'], 'cada erro fica no lote da sua linha');
    // o mesmo separador (Bia Lima) erra mais de uma vez no mesmo pedido: nada é recusado por duplicidade
    assert.equal(gravado[0].linhas[0].s, 'Bia Lima'); assert.equal(gravado[0].linhas[2].s, 'Bia Lima');
  } finally { await fechar(); }
});

test('servidor: limite de 10 erros por linha com mensagem clara (o de 50 por pedido está no teste do core)', async () => {
  const { call, equipe, fechar } = await subir();
  try {
    const conf = await equipe('conf.carla', ['conferencia_erros']);
    const reg = (marcacoes) => call('/api/erros/registrar', { pedido: '345010', resultado: 'com_erros', marcacoes }, { cookie: conf });
    const muitos = (n) => Array.from({ length: n }, () => E('avaria', 1));
    const linha = await reg([{ linha: 1, erros: muitos(11) }]); assert.equal(linha.status, 400); assert.match(linha.data.error, /linha 1 tem 11 erros; o máximo é 10 por linha/);
    const ok = await reg([{ linha: 1, erros: muitos(10) }, { linha: 2, erros: muitos(10) }, { linha: 3, erros: muitos(10) }]); assert.equal(ok.status, 200, ok.texto);
    const mais = await call('/api/erros/ajuste', { pedido: '345010', acrescimo: true, linhas: [{ linha: 1, erros: muitos(11) }] }, { cookie: conf });
    assert.equal(mais.status, 400); assert.match(mais.data.error, /máximo é 10 por linha/);
  } finally { await fechar(); }
});

test('servidor: acréscimo depois da conclusão grava NOVO registro, não altera o original e não aceita mudar o que já foi registrado', async () => {
  const { call, equipe, fechar, data } = await subir();
  try {
    const conf = await equipe('conf.carla', ['conferencia_erros']);
    const r1 = await call('/api/erros/registrar', { pedido: '345010', resultado: 'com_erros', marcacoes: [{ linha: 1, erros: [E('qtd_menos', 2)] }] }, { cookie: conf }); assert.equal(r1.status, 200, r1.texto);
    const arq = path.join(data, 'erros-separacao-' + hojeSP() + '.json');
    const original = JSON.stringify(JSON.parse(fs.readFileSync(arq, 'utf8')).registros);
    // 2º lote e mais um erro no 1º, sem justificativa (acréscimo)
    const a = await call('/api/erros/ajuste', { pedido: '345010', acrescimo: true, linhas: [{ linha: 1, erros: [E('qtd_menos', 2), E('lote_errado', 6)] }, { linha: 2, erros: [E('qtd_menos', 3)] }] }, { cookie: conf });
    assert.equal(a.status, 200, a.texto);
    const doc = JSON.parse(fs.readFileSync(arq, 'utf8'));
    assert.equal(JSON.stringify(doc.registros), original, 'o registro original continua idêntico (imutável)');
    assert.equal(doc.ajustes.length, 1); assert.equal(doc.ajustes[0].tipo, 'complemento'); assert.equal(doc.ajustes[0].acrescimo, true);
    assert.deepEqual(a.data.registro.linhas.map((l) => l.erros.length), [2, 1, 0]);
    // trocar ou tirar um erro já registrado, no modo acréscimo, é recusado com mensagem clara
    const troca = await call('/api/erros/ajuste', { pedido: '345010', acrescimo: true, linhas: [{ linha: 1, erros: [E('avaria', 9)] }] }, { cookie: conf });
    assert.equal(troca.status, 400); assert.match(troca.data.error, /já registrados não podem mudar nem sair/);
    // correção (não é acréscimo) continua exigindo justificativa
    const sem = await call('/api/erros/ajuste', { pedido: '345010', linhas: [{ linha: 1, erros: [E('avaria', 9)] }] }, { cookie: conf });
    assert.equal(sem.status, 400); assert.match(sem.data.error, /motivo do ajuste/);
    const com = await call('/api/erros/ajuste', { pedido: '345010', justificativa: 'conferente digitou o tipo errado', linhas: [{ linha: 1, erros: [E('avaria', 9)] }] }, { cookie: conf });
    assert.equal(com.status, 200, com.texto); assert.equal(JSON.parse(fs.readFileSync(arq, 'utf8')).ajustes[1].tipo, 'retificacao');
    // pedido já conferido: mensagem diz o que fazer
    const dup = await call('/api/erros/registrar', { pedido: '345010', resultado: 'com_erros', marcacoes: [{ linha: 3, erros: [E('avaria', 1)] }] }, { cookie: conf });
    assert.equal(dup.status, 409); assert.match(dup.data.error, /Acrescentar mais erros/);
  } finally { await fechar(); }
});

/* ---------- core: limite por pedido, contagem (ocorrências x linhas x pedidos) e média diária ---------- */
const C = require('../erros-core.js');
const CFG = { metaPedidos: 3, metaLinhas: 0.5, metaPecasPorMil: 1, faixaAmarela: 2, pesos: { pedidos: 40, linhas: 40, pecas: 20 }, amostraMinima: 30 };

test('core: limite de 50 erros por pedido (marcação e acréscimo), 50 passa, mensagem clara', () => {
  const base = Array.from({ length: 6 }, (_, i) => ({ n: i + 1 }));
  const erros = (k) => Array.from({ length: k }, () => ({ tipo: 'avaria', qt: 1 }));
  const ok = C.validarMarcacoes(base, [1, 2, 3, 4, 5].map((n) => ({ linha: n, erros: erros(10) }))); assert.ok(ok.marcadas, 'exatamente 50 passa');
  const passou = C.validarMarcacoes(base, [1, 2, 3, 4, 5, 6].map((n) => ({ linha: n, erros: erros(9) })));
  assert.match(passou.erro, /54 erros marcados; o máximo é 50 por pedido/);
  const registro = { id: 'x', linhas: base.map((l) => Object.assign({}, l, { erros: l.n <= 5 ? erros(10) : [] })) };
  const aj = C.validarAjuste(registro, { acrescimo: true, linhas: [{ linha: 6, erros: erros(1) }] });
  assert.match(aj.erro, /ficaria com 51 erros; o máximo é 50 por pedido/);
});

test('core: contagem — 2 ocorrências na mesma linha = 1 linha e 1 pedido; 2 lotes = 2 linhas; peças somam todas as ocorrências', () => {
  const regs = [{ id: 'a', pedido: '700001', dia: '2026-12-01', linhas: [
    { n: 1, a: 'Cambuci', p: 'P1', l: 'L100', q: 6, sk: 'bia lima', s: 'Bia Lima', erros: [{ tipo: 'lote_errado', qt: 6 }, { tipo: 'qtd_menos', qt: 2 }] },
    { n: 2, a: 'Cambuci', p: 'P1', l: 'L101', q: 4, sk: 'bia lima', s: 'Bia Lima', erros: [{ tipo: 'qtd_menos', qt: 1 }, { tipo: 'qtd_menos', qt: 1 }] },
    { n: 3, a: 'Cambuci', p: 'P2', l: 'L200', q: 2, sk: 'bia lima', s: 'Bia Lima', erros: [] }] }];
  const g = C.indicadores(C.agrupar(regs, () => 'g').get('g'), CFG);
  assert.equal(g.pedidosComErro, 1); assert.equal(g.linhasComErro, 2); assert.equal(g.erros, 4); assert.equal(g.ocorrencias, 4);
  assert.equal(g.linhas, 3); assert.equal(g.pecasDivergentesBrutas, 6 + 2 + 1 + 1);
  assert.equal(g.pecasDivergentes, 6 + 2, 'na taxa, cada linha limita às suas peças: min(8, 6) + min(2, 4)');
  assert.equal(g.ocorrenciasPorLinhaComErro, 2);
  const por = C.pareto(regs, 'tipo', 10); assert.equal(por.total, 4); assert.equal(por.itens.find((x) => x.chave === 'qtd_menos').erros, 3, 'Pareto conta ocorrências');
});

// ---------- média diária (regra do dia da separação) ----------
const itSC9 = (ped, sep, extra) => Object.assign({ armazem: 'Cambuci', pedido: String(ped), produto: 'P1', qt: 10, lote: 'L1', separador: sep, conferente: 'carla.avelino', pickEnd: '2026-12-01T15:00:00Z', confEnd: '2026-12-01T17:00:00Z' }, extra || {});
const regErro = (ped, dia, linhas) => ({ id: 'r' + ped, pedido: String(ped), dia, em: dia + 'T18:00:00Z', conferente: { usuario: 'carla', nome: 'Carla' }, linhas: linhas || [{ n: 1, a: 'Cambuci', p: 'P1', q: 10, l: 'L1', s: 'Ana Souza', sk: 'ana souza', erros: [{ tipo: 'qtd_menos', qt: 1, obs: '' }] }] });
const painel = (items, regs, f) => C.montarPainelConferidos({ registros: regs, cfg: CFG, filtros: Object.assign({ de: '2026-12-01', ate: '2026-12-03' }, f || {}), sc9: C.baseConferidos({ savedAt: '2026-12-04T12:00:00Z', items }), saidas: new Map() });
const sep = (p, nome) => p.comparativo.separadores.find((x) => x.nome === nome);

test('média diária: A separou 50 no dia 1 (1 erro) e 10 no dia 2 (0 erros) → média (2% + 0%) / 2 = 1,0%; o total 1/60 = 1,67% fica como secundário', () => {
  const items = [];
  for (let i = 0; i < 50; i++) items.push(itSC9(800000 + i, 'Ana Souza'));
  for (let i = 0; i < 10; i++) items.push(itSC9(810000 + i, 'Ana Souza', { pickEnd: '2026-12-02T15:00:00Z', confEnd: '2026-12-02T17:00:00Z' }));
  const p = painel(items, [regErro(800000, '2026-12-01')]);
  const ana = sep(p, 'Ana Souza');
  assert.equal(ana.taxaPedidos, 0.01, 'média diária');
  assert.ok(Math.abs(ana.total.taxaPedidos - 1 / 60) < 1e-6, 'total agregado 1/60'); assert.equal(ana.total.pedidos, 60); assert.equal(ana.total.pedidosComErro, 1);
  assert.deepEqual(ana.porDia.map((d) => [d.dia, d.pedidos, d.pedidosComErro, d.taxaPedidos]), [['2026-12-01', 50, 1, 0.02], ['2026-12-02', 10, 0, 0]]);
  assert.equal(ana.diaInfo.dias, 2); assert.equal(ana.diaInfo.medianaTaxaPedidos, 0.01); assert.equal(ana.diaInfo.piorDia.dia, '2026-12-01'); assert.equal(ana.diaInfo.diasBaixaAmostra, 0, '10 pedidos não é baixa amostra');
  assert.equal(p.geral.taxaPedidos, 0.01, 'o resumo do topo também é a média dos dias'); assert.ok(Math.abs(p.geral.total.taxaPedidos - 1 / 60) < 1e-6);
  assert.equal(p.geral.semaforos.pedidos, 'verde', 'a meta avalia a média diária (1% ≤ 3%)');
  assert.equal(ana.leitura, 'Em 2 dias separou 60 pedidos (60 linhas, 600 peças); errou em 1 pedido (1 linha, 1 peça; 1 ocorrência). Média diária: 1,0% de pedidos com erro (total do período: 1 de 60, 1,7%) — dentro da meta de pedidos (3,0%).');
});

test('média diária: dia de baixa amostra (menos de 10 pedidos) entra com aviso e pode ser ignorado; dia sem produção não entra', () => {
  const items = [];
  for (let i = 0; i < 40; i++) items.push(itSC9(820000 + i, 'Ana Souza'));
  for (let i = 0; i < 2; i++) items.push(itSC9(830000 + i, 'Ana Souza', { pickEnd: '2026-12-03T15:00:00Z', confEnd: '2026-12-03T17:00:00Z' })); // dia 2 sem produção; dia 3 com 2 pedidos
  const regs = [regErro(830000, '2026-12-03')]; // 1 de 2 no dia 3 = 50%
  const com = sep(painel(items, regs), 'Ana Souza');
  assert.deepEqual(com.porDia.map((d) => d.dia), ['2026-12-01', '2026-12-03'], 'o dia 2 não tem produção e não aparece');
  assert.equal(com.diaInfo.diasBaixaAmostra, 1); assert.equal(com.porDia[1].baixaAmostra, true); assert.equal(com.porDia[1].semaforo, 'insuficiente');
  assert.equal(com.taxaPedidos, 0.25, '(0% + 50%) / 2: o dia pequeno pesa igual, com aviso');
  const sem = sep(painel(items, regs, { ignorarBaixa: true }), 'Ana Souza');
  assert.equal(sem.taxaPedidos, 0); assert.equal(sem.diaInfo.dias, 1); assert.equal(sem.diaInfo.diasIgnorados, 1);
  assert.equal(sem.total.pedidosComErro, 1, 'o total do período continua mostrando tudo');
});

test('média diária: o erro é do DIA DA SEPARAÇÃO, mesmo conferido no dia seguinte; sem fim do pick cai no dia da conferência e é sinalizado', () => {
  const items = [];
  for (let i = 0; i < 12; i++) items.push(itSC9(840000 + i, 'Ana Souza')); // separados em 01/12
  for (let i = 0; i < 12; i++) items.push(itSC9(850000 + i, 'Ana Souza', { pickEnd: '2026-12-02T15:00:00Z', confEnd: '2026-12-02T17:00:00Z' }));
  items.push(itSC9(860000, 'Ana Souza', { pickEnd: null, confEnd: '2026-12-02T10:00:00Z' })); // sem fim do pick: vale o dia da conferência
  items[0] = itSC9(840000, 'Ana Souza', { confEnd: '2026-12-02T09:00:00Z' }); // separado em 01/12 e conferido em 02/12
  const p = painel(items, [regErro(840000, '2026-12-02')]);
  const ana = sep(p, 'Ana Souza');
  assert.equal(ana.porDia.find((d) => d.dia === '2026-12-01').pedidosComErro, 1, 'erro no dia em que separou');
  assert.equal(ana.porDia.find((d) => d.dia === '2026-12-02').pedidosComErro, 0);
  assert.equal(p.geral.qualidadeDado.linhasSemDataSeparacao, 1); assert.equal(p.geral.qualidadeDado.alerta, true);
});

test('média diária: equipe = todos os separadores no dia; média das médias = média das médias de cada separador', () => {
  const items = [];
  for (let i = 0; i < 10; i++) items.push(itSC9(870000 + i, 'Ana Souza'));
  for (let i = 0; i < 30; i++) items.push(itSC9(880000 + i, 'Bia Lima'));
  const bia = (ped) => regErro(ped, '2026-12-01', [{ n: 1, a: 'Cambuci', p: 'P1', q: 10, l: 'L1', s: 'Bia Lima', sk: 'bia lima', erros: [{ tipo: 'avaria', qt: 1, obs: '' }] }]);
  const p = painel(items, [regErro(870000, '2026-12-01'), bia(880000), bia(880001), bia(880002)]);
  assert.equal(p.geral.porDia.length, 1); assert.equal(p.geral.porDia[0].pedidos, 40); assert.equal(p.geral.porDia[0].pedidosComErro, 4); assert.equal(p.geral.taxaPedidos, 0.1);
  assert.equal(sep(p, 'Ana Souza').taxaPedidos, 0.1); assert.equal(sep(p, 'Bia Lima').taxaPedidos, 0.1);
  assert.equal(p.geral.mediaDosSeparadores.separadores, 2); assert.equal(p.geral.mediaDosSeparadores.taxaPedidos, 0.1);
});

test('medição com vários erros: 2 erros na mesma linha = 1 linha, 2 ocorrências, 1 pedido; vs 1 erro', () => {
  const items = Array.from({ length: 40 }, (_, i) => itSC9(890000 + i, 'Ana Souza'));
  const dois = regErro(890000, '2026-12-01', [{ n: 1, a: 'Cambuci', p: 'P1', q: 10, l: 'L1', s: 'Ana Souza', sk: 'ana souza', erros: [{ tipo: 'lote_errado', qt: 3, obs: '' }, { tipo: 'qtd_menos', qt: 2, obs: '' }] }]);
  const um = regErro(890001, '2026-12-01');
  const p = painel(items, [dois, um]);
  assert.equal(p.geral.pedidosComErro, 2); assert.equal(p.geral.linhasComErro, 2); assert.equal(p.geral.ocorrencias, 3); assert.equal(p.geral.pecasDivergentesBrutas, 6);
  assert.equal(p.geral.errosPor100Pedidos, 7.5);
});

test('compatibilidade: registro antigo (sem acréscimo, 1 erro por linha) continua valendo e o efetivo aplica acréscimos em ordem', () => {
  const antigo = { id: 'old', pedido: '123456', linhas: [{ n: 1, erros: [{ tipo: 'avaria', qt: 1, obs: '' }] }, { n: 2, erros: [] }] };
  const aj = C.validarAjuste(antigo, { acrescimo: true, linhas: [{ linha: 2, erros: [{ tipo: 'qtd_menos', qt: 1 }] }] });
  assert.ok(!aj.erro); assert.equal(aj.tipo, 'complemento'); assert.match(aj.justificativa, /acrescentado/);
  const ef = C.efetivo(antigo, [{ registro: 'old', em: '2026-12-01T10:00:00Z', linhas: aj.linhas }]);
  assert.deepEqual(ef.linhas.map((l) => l.erros.length), [1, 1]); assert.equal(antigo.linhas[1].erros.length, 0, 'o original não muda');
});
