const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const C = require('../distribuicao-core.js');
const S = require('../distribuicao-store.js');

// Distribuição: PROGRAMAR PARA OUTRO DIA. A data de trabalho escolhida vale para o vínculo (arquivo do dia de trabalho, hora do bipe e dataTrabalho gravadas),
// separadores presentes por data, prévia na data certa, mover/acrescentar/remover (com justificativa) até o dia chegar, Andamento de hoje sem os programados,
// visão Programação, "com quem está o pedido" com data futura, aviso do Despacho só na finalização e retrocompatibilidade com vínculos antigos.
const agora = Date.now();
const diaSP = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const HOJE = diaSP(agora), ONTEM = diaSP(agora - 86400e3), AMANHA = C.somaDias(HOJE, 1), DEPOIS = C.somaDias(HOJE, 2);
const iso = (ms) => new Date(ms).toISOString();
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: iso(agora - 3 * 3600e3), dtLiberacaoHora: iso(agora - 3 * 3600e3), qt: 10, itens: 3, status: 'Liberado', transportadora: '', separador: '', conferente: '' }, extra || {});
const PRONTO = { pickStart: iso(agora - 3 * 3600e3), pickEnd: iso(agora - 2 * 3600e3), confEnd: iso(agora - 3600e3) };
const SNAP = () => ({
  orders: [
    ...['930001', '930002', '930003', '930004', '930005', '930006'].map((p, i) => ordem(p, { qt: 10 + i, itens: 2 + (i % 3) })),
    ordem('930007', PRONTO),                           // pronto no SC9
    ordem('930008'),                                   // pendente, distribuído em dia anterior (carry-over)
    ordem('930009')                                    // pendente, nunca distribuído (lista "sem separador")
  ],
  items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: HOJE, faturamento: [], entregaInfo: [], valores: [], sc5PorPedido: [], bloqueioPorPedido: []
});
const vinc = (sep, extra) => Object.assign({ sep: { id: sep.toLowerCase(), nome: sep }, em: iso(agora - 5 * 3600e3), por: 'lider', porNome: 'Lider', lote: 'L1', pecas: 10, linhas: 3, grupo: 'outros', cliente: 'CLIENTE', versao: 1 }, extra || {});
const diaArq = (dia, vinculos) => ({ v: 1, dia, versao: 1, vinculos, lotes: [], historico: [] });

/* ---------- núcleo e armazenamento ---------- */
test('próximo dia útil: quinta vai para sexta; sexta, sábado e domingo vão para a segunda; qualquer data válida é aceita', () => {
  assert.equal(C.proximoDiaUtil('2026-12-03'), '2026-12-04', 'quinta -> sexta');
  for (const d of ['2026-12-04', '2026-12-05', '2026-12-06']) assert.equal(C.proximoDiaUtil(d), '2026-12-07', d + ' -> segunda');
  assert.equal(C.proximoDiaUtil('2026-12-07'), '2026-12-08');
  assert.equal(C.diaValido('2026-12-31'), true); assert.equal(C.diaValido('2026-02-30'), false); assert.equal(C.diaValido('amanhã'), false);
  assert.equal(C.inicioDoDia('2026-12-04'), '2026-12-04T11:00:00.000Z', 'início do expediente (08:00 de Brasília) do dia programado');
});

test('vínculo antigo, sem dataTrabalho, vale para o dia do arquivo (= dia do bipe); programado só quando bipado antes da data de trabalho', () => {
  const antigo = vinc('Ana', { em: '2026-12-02T15:00:00.000Z' });
  assert.equal(C.dataTrabalhoDe(antigo, '2026-12-02'), '2026-12-02'); assert.equal(C.foiProgramado(antigo, '2026-12-02'), false);
  const prog = vinc('Ana', { em: '2026-12-03T15:00:00.000Z', dataTrabalho: '2026-12-04', programado: true });
  assert.equal(C.dataTrabalhoDe(prog, '2026-12-04'), '2026-12-04'); assert.equal(C.foiProgramado(prog, '2026-12-04'), true);
  assert.equal(C.foiProgramado(vinc('Ana', { em: '2026-12-03T15:00:00.000Z', dataTrabalho: '2026-12-03' }), '2026-12-03'), false);
});

test('armazenamento: lote programado grava dataTrabalho, hora do bipe e marca "programado"; remover guarda tudo, exige justificativa e só acrescenta ao histórico', () => {
  const em = '2026-12-03T17:00:00.000Z';
  const base = S.normalizarDia(null, '2026-12-04');
  const a = S.aplicarLote(base, { atribuicoes: [{ pedido: '930001', sep: { id: 'ana', nome: 'Ana' }, pecas: 10, linhas: 3, grupo: 'brasil', cliente: 'X' }, { pedido: '930002', sep: { id: 'bia', nome: 'Bia' }, pecas: 5, linhas: 1, grupo: 'outros', cliente: 'Y' }], por: 'lider', porNome: 'Lider', em });
  const v = a.estado.vinculos['930001'];
  assert.equal(v.dataTrabalho, '2026-12-04'); assert.equal(v.programado, true); assert.equal(v.em, em, 'a hora do bipe continua gravada');
  assert.equal(a.lote.dataTrabalho, '2026-12-04'); assert.equal(a.lote.programado, true); assert.equal(a.estado.historico[0].dataTrabalho, '2026-12-04');
  // no próprio dia não é "programado"
  const hoje = S.aplicarLote(S.normalizarDia(null, '2026-12-03'), { atribuicoes: [{ pedido: '930003', sep: { id: 'ana', nome: 'Ana' }, pecas: 1, linhas: 1 }], por: 'l', em });
  assert.equal(hoje.estado.vinculos['930003'].dataTrabalho, '2026-12-03'); assert.equal(hoje.estado.vinculos['930003'].programado, false);
  // mover: reatribuição acrescenta; o evento anterior fica
  const m = S.aplicarLote(a.estado, { atribuicoes: [{ pedido: '930001', sep: { id: 'bia', nome: 'Bia' }, pecas: 10, linhas: 3, grupo: 'brasil' }], por: 'lider', em: '2026-12-03T18:00:00.000Z', origem: 'reatribuicao', motivo: 'Ana faltará' });
  assert.equal(m.estado.vinculos['930001'].programadoEm, '2026-12-03', 'a troca de separador não perde a marca de programado'); assert.deepEqual(m.estado.historico.map((x) => x.tipo), ['vinculo', 'vinculo', 'reatribuicao']); assert.equal(m.estado.historico[2].de.nome, 'Ana'); assert.equal(m.estado.historico[2].para.nome, 'Bia');
  // remover
  assert.throws(() => S.removerVinculos(m.estado, { pedidos: ['930001'], por: 'lider', motivo: '' }), /justificativa/i);
  assert.throws(() => S.removerVinculos(m.estado, { pedidos: ['999999'], por: 'lider', motivo: 'cliente cancelou' }), (e) => e.status === 422);
  const r = S.removerVinculos(m.estado, { pedidos: ['930001'], por: 'lider', porNome: 'Lider', em: '2026-12-03T19:00:00.000Z', motivo: 'Cliente cancelou' });
  assert.equal(r.estado.vinculos['930001'], undefined); assert.ok(r.estado.vinculos['930002'], 'os outros ficam');
  assert.equal(r.estado.historico.length, m.estado.historico.length + 1, 'o histórico só cresce');
  assert.deepEqual(r.estado.historico.slice(0, 3), m.estado.historico, 'eventos anteriores intactos');
  const ev = r.estado.historico[3]; assert.equal(ev.tipo, 'remocao'); assert.equal(ev.de.nome, 'Bia'); assert.equal(ev.para, null); assert.equal(ev.motivo, 'Cliente cancelou');
  assert.equal(r.estado.removidos.length, 1); assert.equal(r.estado.removidos[0].pedido, '930001'); assert.equal(r.estado.removidos[0].sep.nome, 'Bia'); assert.equal(r.estado.removidos[0].pecas, 10, 'o vínculo removido fica guardado inteiro');
  assert.equal(r.lote.origem, 'remocao'); assert.equal(r.estado.versao, m.estado.versao + 1);
  // presença: só acrescenta, igual à última não grava
  const p1 = S.registrarPresenca(r.estado, { separadores: [{ id: 'ana', nome: 'Ana' }, { id: 'bia', nome: 'Bia' }], por: 'lider', em }); assert.equal(p1.mudou, true);
  const p2 = S.registrarPresenca(p1.estado, { separadores: [{ id: 'bia', nome: 'Bia' }, { id: 'ana', nome: 'Ana' }], por: 'lider', em }); assert.equal(p2.mudou, false, 'mesma seleção: nada novo');
  const p3 = S.registrarPresenca(p2.estado, { separadores: [{ id: 'bia', nome: 'Bia' }], por: 'lider', em }); assert.equal(p3.estado.presencas.length, 2); assert.deepEqual(p3.estado.presencas[0], p1.estado.presencas[0], 'registro anterior intacto');
  assert.deepEqual(S.presencaAtual(p3.estado).separadores.map((x) => x.id), ['bia']);
  // arquivo antigo (sem presencas/removidos) continua válido
  const velho = S.normalizarDia({ v: 1, dia: '2026-12-01', versao: 3, vinculos: { 930001: vinc('Ana') }, lotes: [], historico: [] }, '2026-12-01');
  assert.deepEqual([velho.presencas, velho.removidos], [[], []]); assert.equal(S.resumoDia(velho).pedidos, 1);
});

test('Andamento: dia futuro não tem corte vencido; vínculo programado antes aparece como "programados" no dia', () => {
  const snap = Object.assign(SNAP(), { savedAt: iso(agora) });
  const cfg = Object.assign({}, C.CONFIG_PADRAO, { cortes: { retira04: '00:01', retira02: '00:01', retira03: '00:01', brasil: '00:01', sao_paulo: '00:01', outros: '00:01' } }); // todos os cortes já passaram hoje
  const v = { 930001: vinc('Ana', { em: iso(agora - 86400e3), dataTrabalho: AMANHA, programado: true }) };
  const fut = C.andamento(v, snap, { agora: new Date(agora), cfg, dia: AMANHA });
  assert.equal(fut.dia, AMANHA); assert.equal(fut.futuro, true); assert.equal(fut.totais.atrasados, 0, 'o relógio de hoje não vale para um dia futuro'); assert.equal(fut.faltam[0].atrasado, false); assert.equal(fut.semSeparador.pedidos, 0, 'lista "sem separador" só existe para hoje');
  const hoje = C.andamento(v, snap, { agora: new Date(agora), cfg });
  assert.equal(hoje.futuro, false); assert.equal(hoje.dia, HOJE);
  const chegou = C.andamento({ 930001: vinc('Ana', { em: iso(agora - 86400e3), dataTrabalho: HOJE, programado: true }), 930002: vinc('Bia', { dataTrabalho: HOJE }) }, snap, { agora: new Date(agora), cfg });
  assert.equal(chegou.totais.programados, 1); assert.equal(chegou.totais.distribuidos, 2); assert.equal(chegou.faltam.find((f) => f.pedido === '930001').programadoEm, diaSP(agora - 86400e3)); assert.equal(chegou.faltam.find((f) => f.pedido === '930002').programadoEm, '');
  const sem = C.andamento({}, snap, { agora: new Date(agora), cfg, programadosFuturos: new Set(['930009']) });
  assert.ok(!sem.semSeparador.lista.some((f) => f.pedido === '930009'), 'já programado para outro dia: tem separador, sai da lista de "sem separador"');
  assert.ok(C.andamento({}, snap, { agora: new Date(agora), cfg }).semSeparador.lista.some((f) => f.pedido === '930009'));
});

/* ---------- servidor ---------- */
async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-prog-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  const data = path.join(dir, 'data'); fs.mkdirSync(data);
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const hdr = { 'Content-Type': 'application/json', 'X-Sc9-App': '1' };
  const login = async (c) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: hdr, body: JSON.stringify(c) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  const como = (cookie) => async (rota, corpo, extra) => { const r = await fetch(base + rota, { method: corpo ? 'POST' : 'GET', headers: Object.assign({}, hdr, cookie ? { Cookie: cookie } : {}, extra || {}), body: corpo ? JSON.stringify(corpo) : undefined }); const texto = await r.text(); let j = {}; try { j = JSON.parse(texto); } catch (e) { /* 304 */ } return { status: r.status, j, headers: r.headers }; };
  const adm = como(await login({ password: process.env.APP_PASSWORD }));
  const criar = async (usuario, perfis) => { const r = await adm('/api/usuarios', { acao: 'criar', usuario, nome: 'Pessoa ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }); assert.equal(r.status, 200); return como(await login({ usuario, password: 'senha-' + usuario + '-xyz' })); };
  assert.equal((await adm('/api/save', SNAP())).status, 200);
  assert.equal((await adm('/api/distribuicao/config', { extras: ['Ana', 'Bia', 'Caio'] })).status, 200);
  const arq = (dia) => path.join(data, 'distribuicao-' + dia + '.json'), ler = (dia) => JSON.parse(fs.readFileSync(arq(dia), 'utf8'));
  return { adm, criar, sem: como(null), data, arq, ler, fechar: () => new Promise((r) => server.close(r)) };
}
const R = '/api/distribuicao/';
const at = (...pares) => pares.map(([pedido, separador]) => ({ pedido, separador }));

test('programar hoje para amanhã: vira arquivo do dia de trabalho, com data de trabalho e hora do bipe; hoje não muda; Programação lista por separador', async () => {
  const { adm, arq, ler, fechar } = await subir();
  try {
    const c = await adm(R + 'confirmar', { dataTrabalho: AMANHA, atribuicoes: at(['930001', 'ana'], ['930002', 'ana'], ['930003', 'bia']), presentes: ['ana', 'bia'], motivo: 'Programação do dia seguinte' });
    assert.equal(c.status, 200, JSON.stringify(c.j)); assert.equal(c.j.lote.pedidos, 3); assert.equal(c.j.estado.dia, AMANHA); assert.equal(c.j.lote.dataTrabalho, AMANHA);
    assert.equal(fs.existsSync(arq(HOJE)), false, 'nada foi gravado no dia de hoje');
    const f = ler(AMANHA), v = f.vinculos['930001'];
    assert.equal(v.dataTrabalho, AMANHA); assert.equal(v.programado, true); assert.equal(v.programadoEm, HOJE); assert.equal(diaSP(new Date(v.em).getTime()), HOJE, 'a data/hora do bipe fica gravada'); assert.equal(v.sep.nome, 'Ana');
    assert.deepEqual(f.presencas.map((p) => p.separadores.map((s) => s.id)), [['ana', 'bia']]);
    // índice só acrescenta
    const idx = JSON.parse(fs.readFileSync(path.join(path.dirname(arq(HOJE)), 'distribuicao-programacao.json'), 'utf8')); assert.deepEqual(idx.dias, [AMANHA]);
    // a visão Programação: contagem por separador, ETag/304
    const p = await adm(R + 'programacao'); assert.equal(p.status, 200);
    assert.equal(p.j.dias.length, 1); const dia = p.j.dias[0]; assert.equal(dia.dia, AMANHA); assert.equal(dia.pedidos, 3);
    assert.deepEqual(dia.separadores.map((s) => [s.nome, s.pedidos, s.pecas, s.linhas]), [['Ana', 2, 21, 5], ['Bia', 1, 12, 4]], 'pedidos, peças e linhas por separador: 930001 (10 peças, 2 linhas) + 930002 (11, 3) com Ana; 930003 (12, 4) com Bia'); assert.deepEqual(dia.presentes.map((s) => s.nome), ['Ana', 'Bia']);
    assert.equal(p.j.proximoDiaUtil, C.proximoDiaUtil(HOJE)); assert.equal(typeof dia.semana, 'string');
    assert.equal((await adm(R + 'programacao', null, { 'If-None-Match': p.headers.get('etag') })).status, 304);
    // segunda programação em outra data: lista ordenada por data
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: DEPOIS, atribuicoes: at(['930004', 'caio']) })).status, 200);
    const p2 = await adm(R + 'programacao'); assert.deepEqual(p2.j.dias.map((x) => x.dia), [AMANHA, DEPOIS]); assert.notEqual(p2.headers.get('etag'), p.headers.get('etag'));
    // datas inválidas
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: ONTEM, atribuicoes: at(['930005', 'ana']) })).status, 400, 'passado não programa');
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: '2026-02-30', atribuicoes: at(['930005', 'ana']) })).status, 400);
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: C.somaDias(HOJE, 61), atribuicoes: at(['930005', 'ana']) })).status, 400);
    assert.equal(fs.existsSync(arq(ONTEM)), false);
  } finally { await fechar(); }
});

test('Andamento de hoje não conta programados; do dia programado aparecem lá; ao chegar o dia entram como "programados"; carry-over não duplica', async () => {
  const { adm, arq, ler, data, fechar } = await subir();
  try {
    // 930008 pendente de ontem (carry-over); 930009 sem separador
    fs.writeFileSync(arq(ONTEM), JSON.stringify(diaArq(ONTEM, { 930008: vinc('Ana', { em: iso(agora - 30 * 3600e3) }) })));
    const a0 = (await adm(R + 'andamento')).j; assert.equal(a0.totais.distribuidos, 1); assert.ok(a0.semSeparador.lista.some((f) => f.pedido === '930009'));
    // programa 930001 e 930009 para amanhã e reprograma o 930008 (que estava pendente de ontem) também para amanhã
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: AMANHA, atribuicoes: at(['930001', 'ana'], ['930009', 'bia'], ['930008', 'caio']), marcas: { 930008: { reatribuir: true } } })).status, 200);
    const a1 = (await adm(R + 'andamento')).j;
    assert.equal(a1.totais.distribuidos, 0, 'os programados para amanhã não entram no Andamento de hoje, nem o pendente de ontem que foi reprogramado');
    assert.equal(a1.totais.programados, 0); assert.ok(!a1.semSeparador.lista.some((f) => f.pedido === '930009'), 'programado: já tem separador, sai da lista "sem separador"');
    assert.equal(a1.dia, HOJE); assert.equal(a1.futuro, false);
    const af = (await adm(R + 'andamento?dia=' + AMANHA)).j;
    assert.equal(af.dia, AMANHA); assert.equal(af.futuro, true); assert.equal(af.totais.distribuidos, 3); assert.equal(af.totais.atrasados, 0); assert.deepEqual(af.faltam.map((f) => f.pedido).sort(), ['930001', '930008', '930009']);
    // o dia chega: simula o arquivo de hoje com o que foi programado ontem (marcado com a data de trabalho de hoje)
    fs.writeFileSync(arq(HOJE), JSON.stringify(Object.assign(diaArq(HOJE, { 930001: vinc('Ana', { em: iso(agora - 20 * 3600e3), dataTrabalho: HOJE, programado: true }), 930002: vinc('Bia', { dataTrabalho: HOJE }) }), { versao: 5 })));
    fs.unlinkSync(arq(AMANHA)); // (só o teste: o dia de amanhã deixa de existir para não competir)
    const a2 = (await adm(R + 'andamento')).j;
    assert.equal(a2.totais.distribuidos, 3, '930001 e 930002 de hoje + 930008 pendente de ontem (o arquivo de amanhã sumiu)'); assert.equal(a2.totais.programados, 1, 'um deles estava programado desde ontem');
    const f1 = a2.faltam.find((f) => f.pedido === '930001'); assert.equal(f1.programadoEm, diaSP(agora - 20 * 3600e3)); assert.equal(f1.separador, 'Ana');
    // carry-over não duplica: 930008 vive em ontem e também em hoje -> uma vez, com o separador de hoje
    fs.writeFileSync(arq(HOJE), JSON.stringify(Object.assign(diaArq(HOJE, { 930008: vinc('Caio', { em: iso(agora - 20 * 3600e3), dataTrabalho: HOJE, programado: true }) }), { versao: 6 })));
    const a3 = (await adm(R + 'andamento')).j, so = a3.faltam.filter((f) => f.pedido === '930008'); assert.equal(so.length, 1); assert.equal(so[0].separador, 'Caio'); assert.equal(so[0].deDia, '');
  } finally { await fechar(); }
});

test('presentes por data de trabalho: marcar hoje quem estará amanhã; sugestão do último dia; cada marcação só acrescenta', async () => {
  const { adm, arq, ler, fechar } = await subir();
  try {
    assert.equal((await adm(R + 'estado?dia=' + AMANHA)).j.presencaDoDia.fonte, 'nenhuma');
    const p1 = await adm(R + 'presentes', { dataTrabalho: AMANHA, separadores: ['ana', 'caio'] }); assert.equal(p1.status, 200); assert.equal(p1.j.mudou, true);
    const e = (await adm(R + 'estado?dia=' + AMANHA)).j; assert.equal(e.presencaDoDia.fonte, 'registrada'); assert.deepEqual(e.presencaDoDia.ids, ['ana', 'caio']); assert.deepEqual(e.presentes.map((s) => s.nome), ['Ana', 'Caio']);
    // o dia seguinte sugere a seleção do último dia com registro
    const s = (await adm(R + 'estado?dia=' + DEPOIS)).j.presencaDoDia; assert.equal(s.fonte, 'sugerida'); assert.equal(s.deDia, AMANHA); assert.deepEqual(s.ids, ['ana', 'caio']);
    // hoje: sem registro, a sugestão sai de quem recebeu pedidos no último dia com vínculo
    fs.writeFileSync(arq(ONTEM), JSON.stringify(diaArq(ONTEM, { 930008: vinc('Bia') })));
    const h = (await adm(R + 'estado')).j.presencaDoDia; assert.equal(h.fonte, 'sugerida'); assert.equal(h.deDia, ONTEM); assert.deepEqual(h.ids, ['bia']);
    // igual à última: não grava; diferente: acrescenta sem mexer no registro anterior
    assert.equal((await adm(R + 'presentes', { dataTrabalho: AMANHA, separadores: ['caio', 'ana'] })).j.mudou, false);
    const antes = ler(AMANHA).presencas[0];
    assert.equal((await adm(R + 'presentes', { dataTrabalho: AMANHA, separadores: ['bia'] })).j.mudou, true);
    const f = ler(AMANHA); assert.equal(f.presencas.length, 2); assert.deepEqual(f.presencas[0], antes); assert.deepEqual(f.presencas[1].separadores.map((x) => x.id), ['bia']);
    assert.equal((await adm(R + 'presentes', { dataTrabalho: AMANHA, separadores: ['fantasma'] })).status, 400);
    assert.equal((await adm(R + 'presentes', { dataTrabalho: ONTEM, separadores: ['ana'] })).status, 400);
    // a Programação mostra quem estará presente na data
    const p = await adm(R + 'programacao'); assert.deepEqual(p.j.dias.map((x) => [x.dia, x.presentes.map((y) => y.nome)]), [[AMANHA, ['Bia']]]);
    // marcar presença ao distribuir hoje
    assert.equal((await adm(R + 'confirmar', { atribuicoes: at(['930001', 'ana']), presentes: ['ana', 'bia'] })).status, 200);
    assert.deepEqual((await adm(R + 'estado')).j.presencaDoDia.ids, ['ana', 'bia']); assert.equal((await adm(R + 'estado')).j.presencaDoDia.fonte, 'registrada');
  } finally { await fechar(); }
});

test('prévia usa a data de trabalho: carga do dia programado, início do expediente do dia e avisos de que o pedido já tem separador em outra data', async () => {
  const { adm, fechar } = await subir();
  try {
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: AMANHA, atribuicoes: at(['930001', 'ana'], ['930002', 'ana']) })).status, 200);
    assert.equal((await adm(R + 'confirmar', { atribuicoes: at(['930003', 'ana']) })).status, 200, 'hoje: carga de Ana só com o 930003');
    // prévia de amanhã: a carga já recebida é a de amanhã (2 pedidos de Ana), não a de hoje
    const pv = await adm(R + 'previa', { dataTrabalho: AMANHA, pedidos: ['930004'], separadores: ['ana', 'bia'] });
    assert.equal(pv.status, 200, JSON.stringify(pv.j)); assert.equal(pv.j.dataTrabalho, AMANHA); assert.equal(pv.j.entrada.dataTrabalho, AMANHA);
    assert.equal(pv.j.entrada.agoraIso, C.inicioDoDia(AMANHA), 'dia futuro: o término estimado parte do início do expediente do dia');
    const ana = pv.j.plano.separadores.find((s) => s.id === 'ana'); assert.equal(ana.previa.pedidos, 2); assert.equal(pv.j.plano.atribuicao['930004'], 'bia', 'Ana já tem 2 pedidos nesse dia: o novo vai para quem tem menos');
    const ph = await adm(R + 'previa', { pedidos: ['930004'], separadores: ['ana', 'bia'] });
    assert.equal(ph.j.plano.separadores.find((s) => s.id === 'ana').previa.pedidos, 1, 'hoje: só o 930003'); assert.equal(ph.j.dataTrabalho, HOJE);
    // config e estado também respondem pela data
    assert.equal((await adm(R + 'config?dia=' + AMANHA)).j.separadores.find((s) => s.id === 'ana').carga.pedidos, 2); assert.equal((await adm(R + 'config')).j.separadores.find((s) => s.id === 'ana').carga.pedidos, 1);
    assert.equal((await adm(R + 'config?dia=' + AMANHA)).j.dia, AMANHA);
    // validar: o pedido programado para amanhã, bipado para hoje, avisa (sem bloquear); bipado para amanhã, já está vinculado
    const vh = (await adm(R + 'validar', { pedidos: ['930001'] })).j.itens[0]; assert.equal(vh.distribuivel, true); assert.ok(vh.avisos.some((a) => a.nivel === 'info' && /programado para/i.test(a.texto) && a.texto.includes('Ana')), JSON.stringify(vh.avisos));
    const va = (await adm(R + 'validar', { dataTrabalho: AMANHA, pedidos: ['930001'] })).j.itens[0]; assert.equal(va.status, 'ja_vinculado'); assert.equal(va.distribuivel, false); assert.ok(va.avisos.some((a) => /para \d\d\/\d\d/.test(a.texto)));
    const vt = (await adm(R + 'validar', { dataTrabalho: AMANHA, pedidos: ['930003'] })).j.itens[0]; assert.ok(vt.avisos.some((a) => /hoje/i.test(a.texto) && a.texto.includes('Ana')), 'o pedido de hoje também avisa quando é programado para outro dia');
    // ETag da config acompanha a data
    const e1 = (await adm(R + 'config?dia=' + AMANHA)).headers.get('etag'), e0 = (await adm(R + 'config')).headers.get('etag'); assert.notEqual(e1, e0);
  } finally { await fechar(); }
});

test('ajustar o dia programado: mover entre separadores, acrescentar pedidos e remover com justificativa (evento novo, histórico preservado)', async () => {
  const { adm, ler, fechar } = await subir();
  try {
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: AMANHA, atribuicoes: at(['930001', 'ana'], ['930002', 'ana']) })).status, 200);
    // mover
    const m = await adm(R + 'reatribuir', { dataTrabalho: AMANHA, pedidos: ['930001'], para: 'bia', motivo: 'Ana não virá' }); assert.equal(m.status, 200, JSON.stringify(m.j));
    assert.equal(m.j.estado.dia, AMANHA); assert.deepEqual(m.j.estado.separadores.map((s) => [s.nome, s.pedidos.length]), [['Ana', 1], ['Bia', 1]]);
    // acrescentar mais pedidos ao dia programado (o que já estava fica)
    const mais = await adm(R + 'confirmar', { dataTrabalho: AMANHA, atribuicoes: at(['930004', 'caio'], ['930005', 'caio']) }); assert.equal(mais.status, 200);
    assert.equal(mais.j.estado.totais.pedidos, 4);
    // reatribuir um pedido sem vínculo nesse dia é recusado
    assert.equal((await adm(R + 'reatribuir', { dataTrabalho: AMANHA, pedidos: ['930006'], para: 'bia' })).status, 422);
    // remover: exige justificativa e dia futuro
    assert.equal((await adm(R + 'remover', { dataTrabalho: AMANHA, pedidos: ['930005'] })).status, 400, 'sem justificativa');
    assert.equal((await adm(R + 'remover', { dataTrabalho: AMANHA, pedidos: ['930005'], motivo: 'ok' })).status, 400, 'justificativa curta demais');
    assert.equal((await adm(R + 'remover', { pedidos: ['930005'], motivo: 'Cliente cancelou' })).status, 400, 'hoje: não remove, reatribui');
    assert.equal((await adm(R + 'remover', { dataTrabalho: AMANHA, pedidos: ['930006'], motivo: 'Cliente cancelou' })).status, 422, 'sem vínculo neste dia');
    const antes = ler(AMANHA);
    const rm = await adm(R + 'remover', { dataTrabalho: AMANHA, pedidos: ['930005'], motivo: 'Cliente cancelou o pedido' }); assert.equal(rm.status, 200, JSON.stringify(rm.j)); assert.equal(rm.j.removidos, 1);
    const f = ler(AMANHA);
    assert.equal(f.vinculos['930005'], undefined); assert.equal(Object.keys(f.vinculos).length, 3);
    assert.equal(f.historico.length, antes.historico.length + 1, 'evento novo'); assert.deepEqual(f.historico.slice(0, antes.historico.length), antes.historico, 'o histórico anterior não é tocado');
    const ev = f.historico[f.historico.length - 1]; assert.deepEqual([ev.tipo, ev.pedido, ev.de.nome, ev.para, ev.motivo], ['remocao', '930005', 'Caio', null, 'Cliente cancelou o pedido']);
    assert.equal(f.removidos.length, 1); assert.equal(f.removidos[0].motivo, 'Cliente cancelou o pedido'); assert.equal(f.removidos[0].sep.nome, 'Caio'); assert.equal(f.removidos[0].programado, true); assert.equal(f.lotes[f.lotes.length - 1].origem, 'remocao');
    // o pedido removido pode voltar a ser programado
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: AMANHA, atribuicoes: at(['930005', 'ana']) })).status, 200);
    assert.equal(ler(AMANHA).removidos.length, 1, 'o registro da remoção continua');
  } finally { await fechar(); }
});

test('"Com quem está o pedido?": programado para DD/MM com o separador; remoção aparece com a justificativa; vínculo antigo sem dataTrabalho vale para o dia do bipe', async () => {
  const { adm, arq, fechar } = await subir();
  try {
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: AMANHA, atribuicoes: at(['930001', 'bia'], ['930002', 'caio']) })).status, 200);
    const j = (await adm(R + 'pedido?pedido=930001')).j;
    assert.equal(j.vinculo, null, 'ainda não está com ninguém hoje'); assert.equal(j.programacao.length, 1); assert.deepEqual([j.programacao[0].dia, j.programacao[0].separador], [AMANHA, 'Bia']); assert.ok(j.programacao[0].por);
    assert.equal((await adm(R + 'remover', { dataTrabalho: AMANHA, pedidos: ['930002'], motivo: 'Pedido cancelado pelo cliente' })).status, 200);
    const r = (await adm(R + 'pedido?pedido=930002')).j; assert.equal(r.programacao.length, 1); assert.equal(r.programacao[0].removido, true); assert.equal(r.programacao[0].motivo, 'Pedido cancelado pelo cliente'); assert.equal(r.programacao[0].de, 'Caio');
    assert.deepEqual((await adm(R + 'pedido?pedido=930003')).j.programacao, [], 'sem programação nenhuma');
    // retrocompatibilidade: vínculo gravado antes desta função (sem dataTrabalho) = dia do arquivo
    fs.writeFileSync(arq(HOJE), JSON.stringify(diaArq(HOJE, { 930006: vinc('Ana') })));
    const old = (await adm(R + 'pedido?pedido=930006')).j; assert.equal(old.vinculo.separador, 'Ana'); assert.equal(old.vinculo.dataTrabalho, HOJE); assert.equal(old.vinculo.programado, false); assert.equal(old.dia, HOJE);
    const andamento = (await adm(R + 'andamento')).j; assert.equal(andamento.totais.distribuidos, 1); assert.equal(andamento.totais.programados, 0);
    const est = (await adm(R + 'estado')).j; assert.equal(est.totais.pedidos, 1); assert.deepEqual(est.presentes, []);
    // e dá para reatribuir o vínculo antigo (acrescenta o campo novo, nada se perde)
    assert.equal((await adm(R + 'reatribuir', { pedidos: ['930006'], para: 'bia', motivo: 'ajuste' })).status, 200);
    const g = JSON.parse(fs.readFileSync(arq(HOJE), 'utf8')); assert.equal(g.vinculos['930006'].sep.nome, 'Bia'); assert.equal(g.historico[g.historico.length - 1].de.nome, 'Ana'); assert.equal(g.vinculos['930006'].dataTrabalho, HOJE);
  } finally { await fechar(); }
});

test('aviso do Despacho só dispara quando o pedido FINALIZA, não por estar programado; programado para amanhã não avisa nem terminado', async () => {
  const { adm, criar, arq, fechar } = await subir();
  try {
    const desp = await criar('so.despacho', ['despacho']);
    assert.equal((await adm(R + 'confirmar', { dataTrabalho: AMANHA, atribuicoes: at(['930007', 'ana'], ['930001', 'ana']), marcas: { 930007: { forcar: true } } })).status, 200, 'o 930007 já está pronto no SC9, mas o dia é amanhã');
    assert.deepEqual((await (await desp('/api/despacho/finalizados')).j).itens, [], 'programado para amanhã: sem aviso');
    // o dia chegou: um programado pendente (930001) não avisa; o que finalizou (930007) avisa
    fs.writeFileSync(arq(HOJE), JSON.stringify(Object.assign(diaArq(HOJE, { 930001: vinc('Ana', { dataTrabalho: HOJE, programado: true }), 930007: vinc('Bia', { dataTrabalho: HOJE, programado: true, em: iso(agora - 20 * 3600e3) }) }), { versao: 3 })));
    const j = (await desp('/api/despacho/finalizados')).j; assert.deepEqual(j.itens.map((x) => x.pedido), ['930007']); assert.equal(j.itens[0].distribuidoDia, HOJE, 'dia de trabalho'); assert.equal(j.itens[0].separador, undefined, 'o Despacho não vê o separador');
  } finally { await fechar(); }
});

test('acesso igual ao atual: sem login 401, sem perfil 403, administrador e perfil distribuicao usam as rotas novas', async () => {
  const { adm, criar, sem, fechar } = await subir();
  try {
    const dist = await criar('so.dist', ['distribuicao']), outro = await criar('so.outro', ['saida']);
    for (const rota of ['programacao', 'estado?dia=' + AMANHA, 'config?dia=' + AMANHA, 'andamento?dia=' + AMANHA]) { assert.equal((await sem(R + rota)).status, 401, rota); assert.equal((await outro(R + rota)).status, 403, rota); assert.equal((await dist(R + rota)).status, 200, rota); }
    for (const rota of ['presentes', 'remover']) { assert.equal((await sem(R + rota, { dataTrabalho: AMANHA })).status, 401, rota); assert.equal((await outro(R + rota, { dataTrabalho: AMANHA })).status, 403, rota); }
    assert.equal((await dist(R + 'presentes', { dataTrabalho: AMANHA, separadores: ['ana'] })).status, 200);
    assert.equal((await dist(R + 'confirmar', { dataTrabalho: AMANHA, atribuicoes: at(['930001', 'ana']) })).status, 200);
    assert.equal((await dist(R + 'remover', { dataTrabalho: AMANHA, pedidos: ['930001'], motivo: 'Sem estoque' })).status, 200);
    assert.equal((await adm(R + 'programacao')).status, 200);
  } finally { await fechar(); }
});

test('a página tem seletor de data de trabalho, aba Programação e o envio da lista para o próximo dia útil (sem rebipar)', () => {
  const ui = fs.readFileSync(path.join(__dirname, '..', 'distribuicao-ui.js'), 'utf8'), css = fs.readFileSync(path.join(__dirname, '..', 'distribuicao.css'), 'utf8');
  for (const t of ["['programacao', 'Programação']", 'seletorData', 'enviarParaDia', 'removerProgramado', 'salvarPresentes', 'Programar para ', 'Outra data']) assert.ok(ui.includes(t), t);
  assert.ok(css.includes('.dist-data-op'));
});
