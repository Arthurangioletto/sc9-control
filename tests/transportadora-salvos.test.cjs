// Transportadora SEMPRE pelo NOME em tudo que mostra, imprime ou exporta, mesmo quando o dado SALVO está em formato antigo
// ("5", "005", "10085", "5.0", "5 - RETIRA 02", "Retira 2", "Código 000007"...). Normaliza na leitura: o arquivo guardado não é regravado.
// E: nota fiscal que faltava entra sozinha quando um SC9 novo é salvo (sem trocar a que já existe).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const RAIZ = path.join(__dirname, '..');
const T = require('../transportadoras.js');
const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const hojeSP = () => fmt.format(new Date());

// formato antigo -> nome esperado
const LEGADO = [
  ['5', 'Retira 02'], ['005', 'Retira 02'], ['10085', 'TCS'], ['5.0', 'Retira 02'], ['5 - RETIRA 02', 'Retira 02'], ['Retira 2', 'Retira 02'],
  ['Código 000007', 'Retira 04'], ['Código 000002', 'Brasil'], ['Código 000005', 'Retira 02'], ['Código 010085', 'TCS'],
  ['Cod. 7', 'Retira 04'], ['Codigo: 07', 'Retira 04'], ['Cód 000007', 'Retira 04'], ['010023', 'São Paulo'], ['Código 000099', 'Transportadora 99']
];
const NOMES = new Set(LEGADO.map((x) => x[1]));
// o que NUNCA pode aparecer como nome de transportadora: número solto, "5 - ...", "Código ..."
const PARECE_CODIGO = /^(\d+(\.0+)?|\d+\s*[-–—:/].*|c[oó]d(igo)?\.?[\s:#-]*\d+.*)$/i;

test('nome(): todos os formatos antigos viram o nome padrão; "Código 000007" nunca fica como está', () => {
  for (const [antigo, nome] of LEGADO) assert.equal(T.nome(antigo), nome, antigo);
  assert.equal(T.nome('Código 000000'), '');
  assert.equal(T.nome('Código 123456'), 'Transportadora 123456');
  assert.equal(T.nome('Jadlog'), 'Jadlog', 'nome de outra transportadora fica como veio');
  // o mesmo nome = o MESMO grupo na chave de comparação do Recebimento
  const V = require('../expedicao-vinculo.js');
  assert.equal(V.chaveTransp('Código 000007'), V.chaveTransp('Retira 04')); assert.equal(V.chaveTransp('Código 000002'), V.chaveTransp('BRASIL'));
  const original = { info: { transportadora: '5' }, impressoes: [{ transportadora: '005' }], trocas: [{ de: '5', para: 'Retira 2' }], saiuEntrega: { transportadora: '10085' } };
  const copia = JSON.stringify(original), v = T.entradaComNome(original);
  assert.equal(JSON.stringify(original), copia, 'não mexe no original');
  assert.equal(v.info.transportadora, 'Retira 02'); assert.equal(v.impressoes[0].transportadora, 'Retira 02'); assert.deepEqual(v.trocas[0], { de: 'Retira 02', para: 'Retira 02' }); assert.equal(v.saiuEntrega.transportadora, 'TCS');
});

test('Consolidado: "Código 000007" também vira o nome; código desconhecido continua "Código N" (planilhas documentadas) e as chaves de agrupamento não mudam', () => {
  const C = require('../consolidado.js');
  assert.equal(C.nomeTransportadora('Código 000007'), 'Retira 04'); assert.equal(C.nomeTransportadora('000007'), 'Retira 04'); assert.equal(C.nomeTransportadora('7'), 'Retira 04');
  assert.equal(C.nomeTransportadora('999'), 'Código 999'); assert.equal(C.nomeTransportadora('Código 000999'), 'Código 999');
  assert.equal(C.nomeTransportadora('Retira 02'), 'Retira 02', 'nome já escrito não ganha "Código" na frente');
});

// ---------- impressão com lista "salva" em formato antigo ----------
function documentoFalso() {
  const texto = (t) => ({ tag: '#text', textContent: String(t), children: [] });
  const el = (tag) => ({ tag, className: '', attrs: {}, children: [], _t: '', set textContent(v) { this._t = String(v); }, get textContent() { return this._t + this.children.map((c) => c.textContent).join(''); }, append(...n) { for (const x of n) this.children.push(typeof x === 'string' ? texto(x) : x); }, setAttribute(k, v) { this.attrs[k] = v; } });
  return { createElement: el, getElementById: () => null, body: { classList: { add() {}, remove() {} }, appendChild() {} }, title: '' };
}
test('lista impressa a partir de dados com código (formatos antigos): folhas, resumo, filtro e nome do PDF saem com o NOME', () => {
  global.document = documentoFalso();
  delete require.cache[require.resolve(path.join(RAIZ, 'expedicao-lista.js'))];
  const L = require(path.join(RAIZ, 'expedicao-lista.js'));
  const lin = (p) => ({ pedido: p, nf: '9' + p, cliente: 'C ' + p, volumes: 1, observacao: '' });
  const dados = { listaId: 'L-9', geradoEm: '2026-12-03T12:00:00Z', geradoPor: 'Equipe', dia: '2026-12-03', escopo: { tipo: 'transportadoras', nomes: ['Código 000007', '5', '10085'] },
    grupos: [{ transportadora: '5 - RETIRA 02', totalPedidos: 1, totalVolumes: 1, linhas: [lin('1001')] }, { transportadora: 'Código 000007', totalPedidos: 1, totalVolumes: 1, linhas: [lin('1002')] }, { transportadora: '10085', totalPedidos: 1, totalVolumes: 1, linhas: [lin('1003')] }, { transportadora: 'Código 000002', totalPedidos: 1, totalVolumes: 1, linhas: [lin('1004')] }] };
  const copia = JSON.stringify(dados);
  const raiz = L.montar(dados);
  assert.equal(JSON.stringify(dados), copia, 'os dados guardados não são alterados');
  const txt = raiz.textContent;
  for (const bom of ['Retira 02', 'Retira 04', 'TCS', 'Brasil']) assert.match(txt, new RegExp(bom));
  assert.doesNotMatch(txt, /C[oó]digo 0000|\b5 - RETIRA/);
  assert.ok(txt.indexOf('Retira 02') < txt.indexOf('Retira 04') && txt.indexOf('Retira 04') < txt.indexOf('TCS') && txt.indexOf('TCS') < txt.indexOf('Brasil'), 'na ordem dos grupos recebidos');
  assert.equal(L.nomeDocumento(dados, dados.grupos[1]), 'Lista de saida - retira-04 - 2026-12-03');
  delete global.document;
});

test('exportações (Excel/CSV) saem com o nome e juntam "Código 000007" e "Retira 04" no mesmo grupo', () => {
  const X = require('../expedicao-xlsx.js');
  const linhas = [{ dia: '2026-12-03', pedido: '1', transportadora: 'Código 000007' }, { dia: '2026-12-03', pedido: '2', transportadora: 'Retira 04' }, { dia: '2026-12-03', pedido: '3', transportadora: '5', trocada: true, transportadoraOriginal: '7' }];
  assert.deepEqual(X.porTransportadora(linhas).map(([n, l]) => [n, l.length]), [['Retira 02', 1], ['Retira 04', 2]]);
  assert.ok(X.linhasCsv(linhas).every((r) => NOMES.has(r[4])), 'coluna Transportadora do CSV');
  const plan = X.linhasPlanilha(linhas);
  assert.equal(plan[2][4], 'Retira 02'); assert.match(plan[2][11], /Era Retira 04, saiu como Retira 02/);
});

// ---------- servidor de verdade, com dados SALVOS em formato antigo ----------
async function subir(semear) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-salvos-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
  if (semear) semear(path.join(dir, 'data'));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const hdr = { 'Content-Type': 'application/json', 'X-Sc9-App': '1' };
  const login = await fetch(base + '/api/login', { method: 'POST', headers: hdr, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
  const ck = login.headers.get('set-cookie').split(';')[0];
  const adm = async (rota, corpo) => { const r = await fetch(base + rota, { method: corpo ? 'POST' : 'GET', headers: { ...hdr, Cookie: ck }, body: corpo ? JSON.stringify(corpo) : undefined }); return { status: r.status, json: await r.json().catch(() => ({})) }; };
  return { server, adm, dir, ler: (nome) => fs.readFileSync(path.join(dir, 'data', nome), 'utf8') };
}
const fechar = (s) => new Promise((r) => s.close(r));

// percorre a resposta inteira: nenhum campo de transportadora pode parecer código
function achaCodigos(no, caminho = '', pai = '', ruins = []) {
  if (Array.isArray(no)) { no.forEach((x, i) => achaCodigos(x, caminho + '[' + i + ']', pai, ruins)); return ruins; }
  if (no && typeof no === 'object') { for (const [k, v] of Object.entries(no)) achaCodigos(v, caminho + '.' + k, k, ruins); return ruins; }
  if (typeof no === 'string' && no) {
    const eh = /^transportadora(Original|Entrega)?$/.test(pai) || /^(tr)$/.test(pai) || (pai === 'nome' && /transportadoras?\]?$|porTransportadora/.test(caminho)) || /transportadoras\[\d+\]$/.test(caminho) || (/^(de|para)$/.test(pai) && /trocas?/.test(caminho));
    if (eh && PARECE_CODIGO.test(no.trim())) ruins.push(caminho + ' = ' + no);
  }
  return ruins;
}

test('dados SALVOS com código (Recebimento, Saída e índice antigo): todas as telas, listas, exportações e impressão devolvem o NOME e o arquivo guardado não é regravado', async () => {
  const hoje = hojeSP(), agora = new Date().toISOString();
  const peds = LEGADO.map(([antigo, nome], i) => ({ ped: String(830001 + i), antigo, nome }));
  const semear = (data) => {
    const indice = { savedAt: agora, nomes: {}, pedidos: {} };
    for (const p of peds) indice.pedidos[p.ped] = { a: 'Cambuci', c: 'CLIENTE ' + p.ped, cc: '001', dt: agora, l: 1, q: 3, cf: '', sp: '', fc: null, nf: '5' + p.ped.slice(-3), tr: p.antigo, it: [] };
    indice.pedidos['830500'] = { a: 'Cambuci', c: 'SO SC9', cc: '001', dt: agora, l: 1, q: 3, cf: '', sp: '', fc: null, nf: '', tr: 'Código 000007', it: [] }; // só no SC9
    fs.writeFileSync(path.join(data, 'pedidos-indice.json'), JSON.stringify(indice));
    const entries = peds.map((p, i) => ({ id: 'rx_' + p.ped, pedido: p.ped, recebidoPorUsuario: 'u', recebidoPorNome: 'U', recebidoEm: agora, semDadoSC9: false, volumes: 2, naoSaiHoje: null,
      info: { armazem: 'Cambuci', cliente: 'CLIENTE ' + p.ped, transportadora: p.antigo, nf: '5' + p.ped.slice(-3) },
      saiuEntrega: i % 2 ? { em: agora, dataEntrega: hoje, transportadora: p.antigo, nome: 'x' } : null,
      impressoes: i % 3 === 0 ? [{ listaId: 'L-antiga', em: agora, por: 'u', nome: 'U', transportadora: p.antigo }] : undefined,
      transportadoraSaiu: i === 0 ? { de: '7', para: '5', motivo: 'rota cheia', por: 'u', nome: 'U', em: agora } : undefined, trocas: i === 0 ? [{ de: '7', para: '5', motivo: 'rota cheia', por: 'u', nome: 'U', em: agora }] : undefined }));
    fs.writeFileSync(path.join(data, 'recebimento-exp-' + hoje + '.json'), JSON.stringify({ dia: hoje, versao: 1, entries, removidos: [] }));
    const saidas = peds.slice(0, 5).map((p) => ({ id: 'sp_' + p.ped, pedido: p.ped, registradoPorUsuario: 'u', registradoPorNome: 'U', registradoEm: agora, semDadoSC9: false, info: { armazem: 'Cambuci', cliente: 'CLIENTE ' + p.ped, transportadora: p.antigo, nf: '' } }));
    saidas.push({ id: 'sp_830600', pedido: '830600', registradoPorUsuario: 'u', registradoPorNome: 'U', registradoEm: agora, info: { transportadora: 'Código 000002' } }); // desceu e não foi recebido
    fs.writeFileSync(path.join(data, 'saida-pv-' + hoje + '.json'), JSON.stringify({ dia: hoje, versao: 1, entries: saidas, removidos: [] }));
    fs.writeFileSync(path.join(data, 'saida-dias.json'), JSON.stringify({ dias: [hoje], exportados: {}, pendentes: {} }));
  };
  const { server, adm, ler } = await subir(semear);
  const antes = { receb: ler('recebimento-exp-' + hoje + '.json'), saida: ler('saida-pv-' + hoje + '.json') };
  try {
    const rotas = ['/api/recebimento?dia=' + hoje, '/api/recebimento/fechamento?dia=' + hoje, '/api/recebimento/pesquisar?q=8300&de=' + hoje + '&ate=' + hoje, '/api/recebimento/pesquisar?q=830500&de=' + hoje + '&ate=' + hoje,
      '/api/saida?dia=' + hoje, '/api/saida/buscar?pedido=830001', '/api/saida/periodo?de=' + hoje + '&ate=' + hoje, '/api/pedido-info?pedido=830005', '/api/pedido-info?pedido=830500',
      '/api/expedicao/planilha?dia=' + hoje, '/api/expedicao/pedidos?de=' + hoje + '&ate=' + hoje, '/api/expedicao/painel?de=' + hoje + '&ate=' + hoje, '/api/expedicao/exportar?de=' + hoje + '&ate=' + hoje,
      '/api/expedicao/entregas?de=' + hoje + '&ate=' + hoje];
    for (const rota of rotas) {
      const r = await adm(rota); assert.equal(r.status, 200, rota);
      assert.deepEqual(achaCodigos(r.json), [], rota + ' mostrou código no lugar do nome');
    }
    // Recebimento (inclusive a "Tela antiga", que lê /api/recebimento): nome em cada pedido
    const rec = (await adm('/api/recebimento?dia=' + hoje)).json;
    for (const p of peds) assert.equal(rec.entries.find((e) => e.pedido === p.ped).info.transportadora, p.nome, p.antigo);
    const pesq = (await adm('/api/recebimento/pesquisar?q=830600&de=' + hoje + '&ate=' + hoje)).json;
    assert.equal(pesq.naoRecebidos.find((x) => x.pedido === '830600').info.transportadora, 'Brasil', 'desceu e não foi recebido: veio da Saída guardada com "Código 000002"');
    const so = (await adm('/api/recebimento/pesquisar?q=830500&de=' + hoje + '&ate=' + hoje)).json;
    assert.equal(so.naoRecebidos.find((x) => x.pedido === '830500').info.transportadora, 'Retira 04', 'só no SC9: índice antigo com "Código 000007"');
    const filtro = (await adm('/api/recebimento/pesquisar?transp=retira%2004&de=' + hoje + '&ate=' + hoje)).json;
    assert.ok(filtro.resultados.some((x) => x.entry.pedido === '830007'), 'filtrar por "Retira 04" acha o que foi guardado como "Código 000007"');
    // Fechamento do dia: um grupo por nome
    const fech = (await adm('/api/recebimento/fechamento?dia=' + hoje)).json;
    assert.deepEqual(fech.transportadoras.map((g) => g.nome).sort(), [...NOMES].sort());
    assert.equal(fech.transportadoras.find((g) => g.nome === 'Retira 02').recebidos, 6, "'5', '005', '5.0', '5 - RETIRA 02', 'Retira 2' e 'Código 000005' caem no MESMO grupo");
    // Saída (tela de Saída e exportação)
    const saida = (await adm('/api/saida?dia=' + hoje)).json;
    assert.deepEqual(saida.entries.filter((e) => e.pedido !== '830600').map((e) => e.info.transportadora), peds.slice(0, 5).map((p) => p.nome));
    const per = (await adm('/api/saida/periodo?de=' + hoje + '&ate=' + hoje)).json;
    assert.ok(per.dias[0].entries.every((e) => NOMES.has(e.info.transportadora)));
    // Planilha de entrega, chips, Entregas (POD) e manifesto
    const pl = (await adm('/api/expedicao/planilha?dia=' + hoje)).json;
    assert.ok(pl.linhas.every((l) => NOMES.has(l.transportadora)) && pl.transportadoras.every((g) => NOMES.has(g.nome)));
    assert.equal(new Set(pl.transportadoras.map((g) => g.nome)).size, pl.transportadoras.length, 'cada transportadora aparece UMA vez nos chips');
    assert.ok(pl.linhas.find((l) => l.pedido === '830001').trocas.every((t) => t.de === 'Retira 04' && t.para === 'Retira 02'));
    const pod = (await adm('/api/expedicao/entregas?de=' + hoje + '&ate=' + hoje)).json;
    assert.ok(pod.linhas.length > 0 && pod.linhas.every((l) => NOMES.has(l.transportadora)));
    // lista de saída (a que vai para a impressão): grupos e escopo com o nome; gravação só acrescenta a impressão
    const lista = await adm('/api/expedicao/lista', { dia: hoje, transportadoras: ['Retira 04', 'Retira 02', 'Brasil', 'TCS'] });
    assert.equal(lista.status, 200);
    assert.deepEqual(lista.json.grupos.map((g) => g.transportadora), ['Retira 04', 'Retira 02', 'Brasil', 'TCS'], 'na ordem escolhida');
    assert.deepEqual(achaCodigos(lista.json), []);
    const gravado = JSON.parse(ler('recebimento-exp-' + hoje + '.json'));
    const orig = JSON.parse(antes.receb);
    for (const e of gravado.entries) { const o = orig.entries.find((x) => x.id === e.id); assert.equal(e.info.transportadora, o.info.transportadora, 'o dado antigo guardado continua como estava (normaliza só na leitura)'); }
    assert.equal(ler('saida-pv-' + hoje + '.json'), antes.saida, 'Saída guardada intacta');
    // a impressão da lista que acabou de ser salva
    global.document = documentoFalso();
    delete require.cache[require.resolve(path.join(RAIZ, 'expedicao-lista.js'))];
    const texto = require(path.join(RAIZ, 'expedicao-lista.js')).montar(lista.json).textContent;
    assert.doesNotMatch(texto, /C[oó]digo \d|\b10085\b/); assert.match(texto, /Retira 04/);
    delete global.document;
  } finally { await fechar(server); }
});

// ---------- nota fiscal: aparece sozinha quando o SC9 novo é salvo ----------
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: '2026-12-01', dtLiberacaoHora: '2026-12-01T12:10:00.000Z', qt: 5, itens: 2, status: 'Pendente', transportadora: '5' }, extra || {});
const snapshot = (orders, extra) => Object.assign({ orders, items: [], itemNames: [], warehousesPresent: ['Cambuci'], cutoff: hojeSP(), entregaInfo: [], faturamento: [], valores: [] }, extra || {});

test('nota fiscal: pedido bipado sem nota entra "aguardando"; o SC9 novo traz a nota sozinho, sem sobrescrever a que já existe, e diz de onde veio', async () => {
  const hoje = hojeSP(), ontem = fmt.format(new Date(Date.now() - 86400000));
  const { server, adm, ler } = await subir((data) => {
    const e = (id, pedido, nf) => ({ id, pedido, recebidoPorUsuario: 'u', recebidoPorNome: 'U', recebidoEm: new Date().toISOString(), semDadoSC9: false, volumes: 1, info: { armazem: 'Cambuci', cliente: 'CLIENTE ' + pedido, transportadora: '5', nf } });
    fs.writeFileSync(path.join(data, 'recebimento-exp-' + ontem + '.json'), JSON.stringify({ dia: ontem, versao: 1, entries: [e('rx_ontem', '840009', '')], removidos: [] })); // dia anterior também é procurado
    fs.writeFileSync(path.join(data, 'recebimento-exp-' + hoje + '.json'), JSON.stringify({ dia: hoje, versao: 1, entries: [e('rx_manual', '840005', '7777')], removidos: [] })); // nota já preenchida (manual)
  });
  try {
    // SC9 inicial: nenhum dos pedidos tem nota; 840006 está bloqueado (fora de "orders")
    const s1 = await adm('/api/save', snapshot([ordem('840001'), ordem('840002'), ordem('840003'), ordem('840004'), ordem('840005', { nf: '1111' }), ordem('840009')], { bloqueioPorPedido: [['840006', { c: ['01'], e: [], n: 1, qt: 2, nome: 'BLOQ', arm: 'Cambuci', fil: ['Cambuci'], dt: new Date().toISOString() }]] }));
    assert.equal(s1.status, 200);
    for (const p of ['840001', '840002', '840003', '840004']) assert.equal((await adm('/api/recebimento/bipar', { pedido: p })).status, 200);
    const pl1 = (await adm('/api/expedicao/planilha?dia=' + hoje)).json;
    const nf = (pl, p) => (pl.linhas.find((l) => l.pedido === p) || {}).nf;
    assert.equal(nf(pl1, '840001'), '', 'entra normal, sem nota'); assert.equal(pl1.linhas.find((l) => l.pedido === '840001').aguardandoNota, true);
    // 840005 já tinha a nota manual 7777 (o índice do SC9 diz 1111): fica a que já existia
    assert.equal(nf(pl1, '840005'), '7777');
    const aguardando1 = pl1.totais.aguardandoNota;
    assert.equal(aguardando1, 4, 'os 4 bipados sem nota');
    // SC9 novo: 840001, 840002 e o de ontem ganham nota; 840003 segue sem; 840004 sem nota no SC9; 840005 muda a nota no SC9
    const s2 = await adm('/api/save', snapshot([ordem('840001', { nf: '9001' }), ordem('840002', { nf: '9002' }), ordem('840003'), ordem('840004', { nf: '0' }), ordem('840005', { nf: '5555' }), ordem('840009', { nf: '9009' })], { bloqueioPorPedido: [['840006', { c: ['01'], e: [], n: 1, qt: 2, nome: 'BLOQ', arm: 'Cambuci', fil: ['Cambuci'], dt: new Date().toISOString() }]] }));
    assert.equal(s2.status, 200);
    const pl2 = (await adm('/api/expedicao/planilha?dia=' + hoje)).json;
    assert.equal(nf(pl2, '840001'), '9001'); assert.equal(nf(pl2, '840002'), '9002');
    assert.equal(nf(pl2, '840003'), '', 'sem nota no SC9: continua aguardando'); assert.equal(nf(pl2, '840004'), '', 'nota "0" não vale'); assert.equal(nf(pl2, '840005'), '7777', 'nota já preenchida nunca é trocada');
    assert.equal(pl2.totais.aguardandoNota, aguardando1 - 2, 'o contador "aguardando nota" diminui');
    const l1 = pl2.linhas.find((l) => l.pedido === '840001');
    assert.equal(l1.aguardandoNota, false); assert.ok(l1.notaDoSC9 && l1.notaDoSC9.em && l1.notaDoSC9.base, 'registra de onde veio a nota (SC9 e quando)');
    assert.equal(pl2.linhas.find((l) => l.pedido === '840005').notaDoSC9, null);
    // gravado no arquivo (para não depender do SC9 depois) e o dia anterior também foi procurado
    const gravado = JSON.parse(ler('recebimento-exp-' + hoje + '.json')).entries;
    assert.equal(gravado.find((e) => e.pedido === '840001').info.nf, '9001'); assert.equal(gravado.find((e) => e.pedido === '840005').info.nf, '7777');
    assert.equal(JSON.parse(ler('recebimento-exp-' + ontem + '.json')).entries[0].info.nf, '9009');
    const rec = (await adm('/api/recebimento?dia=' + ontem)).json; assert.equal(rec.entries[0].info.nf, '9009');
    // Fechamento e Entregas enxergam a mesma entrada; salvar o MESMO SC9 de novo não regrava nada
    const v = JSON.parse(ler('recebimento-exp-' + hoje + '.json')).versao;
    await adm('/api/save', snapshot([ordem('840001', { nf: '9001' }), ordem('840002', { nf: '9002' }), ordem('840003'), ordem('840004', { nf: '0' }), ordem('840005', { nf: '5555' }), ordem('840009', { nf: '9009' })], { bloqueioPorPedido: [] }));
    assert.equal(JSON.parse(ler('recebimento-exp-' + hoje + '.json')).versao, v, 'sem mudança, sem regravar');
    // 840003 ganha nota num SC9 ainda mais novo
    await adm('/api/save', snapshot([ordem('840003', { nf: '9003' })]));
    assert.equal(nf((await adm('/api/expedicao/planilha?dia=' + hoje)).json, '840003'), '9003');
    // pedido bloqueado (crédito/estoque) nunca ganha nota: bipar entra "sem dado" e continua aguardando
    await adm('/api/recebimento/bipar', { pedido: '840006' });
    const bloq = (await adm('/api/expedicao/planilha?dia=' + hoje)).json.linhas.find((l) => l.pedido === '840006');
    assert.ok(bloq && bloq.aguardandoNota === true && bloq.nf === '');
  } finally { await fechar(server); }
});
