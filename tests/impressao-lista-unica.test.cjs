// Lista de saída: transportadoras na ORDEM DA SELEÇÃO, impressão em UMA folha e contagem total do dia (tela e papel com os mesmos números).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

const RAIZ = path.join(__dirname, '..');
const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });
const hojeSP = () => fmt.format(new Date());

const ENTRADAS = [['900001', '5', '1'], ['900002', '7', ''], ['900003', '2', '3'], ['900004', '10085', ''], ['900005', '2', '4'], ['900006', '5', '2'], ['900007', '7', '1']]; // [pedido, código, nf]

async function subir() {
  const hoje = hojeSP(), agora = new Date().toISOString();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-lista-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
  const entries = ENTRADAS.map(([ped, cod, nf], i) => ({ id: 'rx_' + ped, pedido: ped, recebidoPorUsuario: 'u', recebidoPorNome: 'U', recebidoEm: new Date(Date.now() - (10 - i) * 60000).toISOString(), semDadoSC9: false, volumes: i + 1, info: { armazem: 'Cambuci', cliente: 'CLIENTE ' + ped, transportadora: cod, nf: nf ? '70' + nf + ped.slice(-2) : '' } }));
  fs.writeFileSync(path.join(dir, 'data', 'recebimento-exp-' + hoje + '.json'), JSON.stringify({ dia: hoje, versao: 1, entries, removidos: [] }));
  fs.writeFileSync(path.join(dir, 'data', 'pedidos-indice.json'), JSON.stringify({ savedAt: agora, nomes: {}, pedidos: {} }));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port, hdr = { 'Content-Type': 'application/json', 'X-Sc9-App': '1' };
  const login = await fetch(base + '/api/login', { method: 'POST', headers: hdr, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
  const ck = login.headers.get('set-cookie').split(';')[0];
  const api = async (rota, corpo) => { const r = await fetch(base + rota, { method: corpo ? 'POST' : 'GET', headers: { ...hdr, Cookie: ck }, body: corpo ? JSON.stringify(corpo) : undefined }); return { status: r.status, json: await r.json() }; };
  return { server, api, hoje };
}

test('ordem de seleção: [Brasil, Retira 04, TCS] sai nessa ordem; "todas" e quem não escolheu ordem usam a ordem fixa; dentro de cada grupo vale a hora do bipe', async () => {
  const { server, api, hoje } = await subir();
  try {
    const r = await api('/api/expedicao/lista', { dia: hoje, transportadoras: ['Brasil', 'Retira 04', 'TCS'] });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.grupos.map((g) => g.transportadora), ['Brasil', 'Retira 04', 'TCS']);
    assert.deepEqual(r.json.escopo.nomes, ['Brasil', 'Retira 04', 'TCS']); assert.equal(r.json.ordem, 'selecao');
    assert.deepEqual(r.json.grupos[0].linhas.map((l) => l.pedido), ['900003', '900005'], 'dentro da transportadora: ordem da planilha (hora do bipe)');
    const inv = await api('/api/expedicao/lista', { dia: hoje, transportadoras: ['TCS', 'Retira 04', 'Brasil'] });
    assert.deepEqual(inv.json.grupos.map((g) => g.transportadora), ['TCS', 'Retira 04', 'Brasil'], 'o servidor não reordena pela ordem fixa');
    const todas = await api('/api/expedicao/lista', { dia: hoje, transportadoras: ['Retira 02', 'Retira 04', 'Brasil', 'TCS'] });
    assert.deepEqual(todas.json.grupos.map((g) => g.transportadora), ['Retira 02', 'Retira 04', 'Brasil', 'TCS']); assert.equal(todas.json.ordem, 'padrao');
    // pedidos marcados: `ordem` = ordem em que cada transportadora foi marcada primeiro; sem `ordem`, ordem fixa
    const ids = ['rx_900004', 'rx_900001', 'rx_900002'];
    const m1 = await api('/api/expedicao/lista', { dia: hoje, ids, ordem: ['TCS', 'Retira 04', 'Retira 02'] });
    assert.deepEqual(m1.json.grupos.map((g) => g.transportadora), ['TCS', 'Retira 04', 'Retira 02']);
    const m2 = await api('/api/expedicao/lista', { dia: hoje, ids });
    assert.deepEqual(m2.json.grupos.map((g) => g.transportadora), ['Retira 02', 'Retira 04', 'TCS']); assert.equal(m2.json.ordem, 'padrao');
    assert.equal((await api('/api/expedicao/lista', { dia: hoje, ids, ordem: [1] })).status, 400);
  } finally { await new Promise((r) => server.close(r)); }
});

test('contagem total do dia: totalDia (pedidos, volumes, aguardando nota, impressos, por transportadora na ordem fixa) vem da planilha SEM filtro e é o mesmo da lista impressa', async () => {
  const { server, api, hoje } = await subir();
  try {
    const sem = (await api('/api/expedicao/planilha?dia=' + hoje)).json;
    const td = sem.totalDia;
    assert.deepEqual([td.dia, td.pedidos, td.volumes, td.aguardandoNota, td.impressos, td.naoImpressos], [hoje, 7, 28, 2, 0, 7]);
    assert.deepEqual(td.porTransportadora.map((g) => [g.nome, g.pedidos, g.volumes, g.impressos]), [['Retira 02', 2, 7, 0], ['Retira 04', 2, 9, 0], ['Brasil', 2, 8, 0], ['TCS', 1, 4, 0]], 'ordem fixa');
    // filtro de busca/situação não muda o total do dia
    const filtrado = (await api('/api/expedicao/planilha?dia=' + hoje + '&q=900003')).json;
    assert.equal(filtrado.linhas.length, 1); assert.deepEqual(filtrado.totalDia, td); assert.equal(filtrado.totais.pedidos, 1);
    const f2 = (await api('/api/expedicao/planilha?dia=' + hoje + '&transportadoras=TCS')).json;
    assert.deepEqual(f2.totalDia, td);
    // a lista impressa carrega o mesmo totalDia; depois de imprimir, "já impressos" sobe e o resto desce
    const lista = (await api('/api/expedicao/lista', { dia: hoje, transportadoras: ['Brasil', 'TCS'] })).json;
    assert.deepEqual(lista.totalDia, td, 'tela e papel mostram os mesmos números (calculados antes de registrar a impressão)');
    const depois = (await api('/api/expedicao/planilha?dia=' + hoje)).json.totalDia;
    assert.deepEqual([depois.pedidos, depois.impressos, depois.naoImpressos], [7, 3, 4]);
    assert.deepEqual(depois.porTransportadora.map((g) => [g.nome, g.impressos]), [['Retira 02', 0], ['Retira 04', 0], ['Brasil', 2], ['TCS', 1]]);
  } finally { await new Promise((r) => server.close(r)); }
});

test('tela e CSS: quadro "Total do dia" separado do filtro, ordem de seleção enviada ao servidor e impressão contínua', () => {
  const UI = fs.readFileSync(path.join(RAIZ, 'expedicao-ui.js'), 'utf8'), CSS = fs.readFileSync(path.join(RAIZ, 'expedicao.css'), 'utf8');
  assert.match(UI, /function quadroTotalDia/); assert.match(UI, /'Total do dia ' \+ dataCurtaCompleta\(pl\.dia\)/); assert.match(UI, /ainda não impressos/); assert.match(UI, /'Filtrado: '/); assert.match(UI, /' · Selecionados: '/);
  assert.match(UI, /ordemMarca/); assert.match(UI, /ordem: lista\.map\(\(g\) => g\.nome\)/); assert.match(UI, /na ordem em que você escolheu/);
  assert.match(CSS, /\.total-dia \{/); assert.match(CSS, /@media \(max-width: 640px\) \{ \.total-dia/);
  assert.match(CSS, /\.lista-tab tr\.lista-grupo \{ break-after: avoid/); assert.match(CSS, /\.lista-grupo-ass/);
});
