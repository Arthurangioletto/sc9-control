const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const D = require('../distribuicao-core.js');
const P = require('../desempenho-core.js');

// Desempenho por separador (SÓ administrador): cálculo (média por dia trabalhado, referência top 3, índice, qualidade com amostra) e rotas (401/403 por perfil, ETag/304).
const AGORA = new Date('2026-12-02T12:00:00-03:00'); // quarta-feira
const DIAS = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27']; // segunda a sexta, todos dentro da janela de 30 dias úteis
function linhasDe(sep, dia, pedidos, linhasPorPedido, pecasPorLinha, extra, prefixo) {
  const out = [];
  for (let p = 0; p < pedidos; p++) for (let l = 0; l < linhasPorPedido; l++) out.push(Object.assign({ pedido: String((prefixo || 700000) + p), produto: 'P' + l, qt: pecasPorLinha, armazem: 'Cambuci', separador: sep, pickEnd: dia + 'T10:00:00-03:00' }, extra));
  return out;
}
function snapshot(extras) {
  const items = [];
  let n = 0;
  const pessoa = (nome, dias, pedidos, lin, pec) => { for (const d of dias) { items.push(...linhasDe(nome, d, pedidos, lin, pec, null, 700000 + n)); n += 100; } };
  pessoa('Ana Souza', DIAS, 4, 3, 10);   // 4 pedidos, 12 linhas, 120 peças por dia
  pessoa('Bia Lima', DIAS, 2, 3, 10);    // 2 pedidos, 6 linhas, 60 peças por dia
  pessoa('Caio Dias', DIAS, 3, 2, 20);   // 3 pedidos, 6 linhas, 120 peças por dia
  pessoa('Dani Alves', DIAS, 1, 2, 5);   // 1 pedido, 2 linhas, 10 peças por dia
  pessoa('Eva Rocha', DIAS.slice(0, 2), 5, 4, 10);   // só 2 dias: fora da referência e do ranking
  return Object.assign({ orders: [], items: items.concat(extras || []), savedAt: '2026-12-02T14:00:00Z', bloqueioPorPedido: [] }, {});
}
const porNome = (r, nome) => r.pessoas.find((p) => p.nome === nome);

test('média por dia trabalhado: pedidos, linhas e peças (volume) por pessoa; só dias com produção; detalhe por dia', () => {
  const r = P.calcular(snapshot(), { agora: AGORA });
  const ana = porNome(r, 'Ana Souza');
  assert.equal(ana.diasTrabalhados, 5); assert.deepEqual(ana.mediaDia, { pedidos: 4, linhas: 12, pecas: 120 }); assert.deepEqual(ana.total, { pedidos: 20, linhas: 60, pecas: 600 });
  assert.equal(ana.porDia.length, 5); assert.deepEqual(ana.porDia[0], { dia: '2026-11-27', pedidos: 4, linhas: 12, pecas: 120 }, 'detalhe por dia, do mais recente para o mais antigo');
  const eva = porNome(r, 'Eva Rocha'); assert.equal(eva.diasTrabalhados, 2); assert.deepEqual(eva.mediaDia, { pedidos: 5, linhas: 20, pecas: 200 }, 'a média é por dia trabalhado, não por dia útil da janela');
  assert.equal(r.volume.campo, 'pecas'); assert.match(r.volume.texto, /não informa volumes/);
  assert.equal(r.janelaDias, 30); assert.equal(r.armazem, 'Cambuci'); assert.equal(r.ate, '2026-12-01'); assert.ok(r.de < '2026-11-01');
});

test('fora da conta: outro armazém, pedido bloqueado, linha sem separador, fim de semana, hoje (dia incompleto) e produção antes da janela', () => {
  const sujo = [].concat(
    linhasDe('Ana Souza', '2026-11-24', 5, 5, 100, { armazem: 'Tamboré' }, 800000),                 // outro armazém
    linhasDe('Ana Souza', '2026-11-24', 2, 3, 50, null, 810000),                                    // pedidos bloqueados (abaixo)
    linhasDe('', '2026-11-24', 2, 3, 50, null, 820000), linhasDe('0', '2026-11-24', 2, 3, 50, null, 830000), // sem separador
    linhasDe('Ana Souza', '2026-11-28', 2, 3, 50, null, 840000),                                    // sábado
    linhasDe('Ana Souza', '2026-11-29', 2, 3, 50, null, 850000),                                    // domingo
    linhasDe('Ana Souza', '2026-12-02', 9, 9, 99, null, 860000),                                    // hoje
    linhasDe('Ana Souza', '2026-09-01', 9, 9, 99, null, 870000));                                   // antes da janela
  const limpo = P.calcular(snapshot(), { agora: AGORA });
  const snap = snapshot(sujo); snap.bloqueioPorPedido = [['810000', { c: ['01'], e: [], n: 3 }], ['810001', { c: [], e: ['03'], n: 3 }]];
  const r = P.calcular(snap, { agora: AGORA });
  assert.deepEqual(porNome(r, 'Ana Souza').total, porNome(limpo, 'Ana Souza').total, 'nada disso entra na conta');
  assert.equal(r.pessoas.length, limpo.pessoas.length); assert.equal(r.linhasForaPorBloqueio, 6);
  assert.deepEqual(r.referencia, limpo.referencia);
});

test('referência = média do top 3 (mínimo de 3 dias trabalhados) e é a mesma da capacidade da Distribuição (peças e linhas)', () => {
  const snap = snapshot(), r = P.calcular(snap, { agora: AGORA });
  assert.deepEqual([r.referencia.pedidos, r.referencia.linhas, r.referencia.pecas], [3, 8, 100], 'pedidos: (4+3+2)/3; linhas: (12+6+6)/3; peças: (120+120+60)/3');
  assert.deepEqual(r.referencia.quem.pecas.sort(), ['Ana Souza', 'Bia Lima', 'Caio Dias']); assert.ok(!r.referencia.quem.linhas.includes('Eva Rocha'), 'quem trabalhou pouco não entra na referência');
  const cap = D.produtividade(snap, { agora: AGORA, dias: 30 }).padrao;
  assert.equal(r.referencia.pecas, cap.pecas, 'mesma referência de peças da capacidade'); assert.equal(r.referencia.linhas, cap.linhasMeta, 'mesma referência de linhas da capacidade');
});

test('índice de produtividade = 100 × média dos três componentes (média diária ÷ referência); sem referência não há índice', () => {
  const r = P.calcular(snapshot(), { agora: AGORA }), ana = porNome(r, 'Ana Souza'), bia = porNome(r, 'Bia Lima');
  assert.deepEqual(ana.componentes, { pedidos: 1.33, linhas: 1.5, pecas: 1.2 }); assert.equal(ana.indiceProdutividade, 134.4);
  assert.deepEqual(bia.componentes, { pedidos: 0.67, linhas: 0.75, pecas: 0.6 }); assert.equal(bia.indiceProdutividade, 67.2);
  const poucos = P.calcular({ items: snapshot().items.filter((i) => ['Ana Souza', 'Bia Lima'].includes(i.separador)), orders: [] }, { agora: AGORA });
  assert.equal(poucos.referencia.disponivel, false); assert.ok(poucos.pessoas.every((p) => p.indiceProdutividade == null && p.indiceDesempenho == null && p.posicao == null));
});

test('ranking: quem tem poucos dias aparece, mas fora do ranking e com aviso', () => {
  const r = P.calcular(snapshot(), { agora: AGORA });
  assert.deepEqual(r.pessoas.filter((p) => p.posicao).map((p) => p.nome), ['Ana Souza', 'Caio Dias', 'Bia Lima', 'Dani Alves']);
  const eva = porNome(r, 'Eva Rocha'); assert.equal(eva.posicao, null); assert.ok(eva.avisos.some((a) => /Poucos dias/.test(a)));
  assert.equal(r.pessoas[r.pessoas.length - 1].nome, 'Eva Rocha');
});

test('índice de desempenho combina produtividade e qualidade só com amostra suficiente; aviso de amostra pequena; peso ajustável', () => {
  const q = { amostraMinima: 30, separadores: [
    { nome: 'Ana Souza', pedidos: 140, pedidosComErro: 2, taxaPedidos: 0.014, indiceQualidade: 99, semaforo: 'verde' },
    { nome: 'Bia Lima', pedidos: 50, pedidosComErro: 3, taxaPedidos: 0.06, indiceQualidade: 97, semaforo: 'verde' },
    { nome: 'Caio Dias', pedidos: 12, pedidosComErro: 0, taxaPedidos: 0, indiceQualidade: 100, semaforo: 'insuficiente' }] };
  const r = P.calcular(snapshot(), { agora: AGORA, qualidade: q }), ana = porNome(r, 'Ana Souza'), bia = porNome(r, 'Bia Lima'), caio = porNome(r, 'Caio Dias'), dani = porNome(r, 'Dani Alves');
  assert.equal(r.pesoQualidade, 30);
  assert.equal(ana.qualidade.amostra, 'ok'); assert.equal(ana.base, 'produtividade_e_qualidade'); assert.equal(ana.indiceDesempenho, 123.8, '0,7 × 134,4 + 0,3 × 99');
  assert.equal(bia.qualidade.amostra, 'pequena'); assert.equal(bia.base, 'produtividade_e_qualidade'); assert.equal(bia.indiceDesempenho, 76.1, '0,7 × 67,2 + 0,3 × 97'); assert.ok(bia.avisos.some((a) => /Amostra de erros pequena/.test(a) && /recomendado 100/.test(a)));
  assert.equal(caio.qualidade.amostra, 'insuficiente'); assert.equal(caio.qualidade.indiceQualidade, null, 'sem número solto de qualidade com amostra insuficiente'); assert.equal(caio.base, 'so_produtividade'); assert.equal(caio.indiceDesempenho, caio.indiceProdutividade, 'amostra insuficiente: vale só a produtividade'); assert.ok(caio.avisos.some((a) => /insuficiente/.test(a)));
  assert.equal(dani.qualidade.amostra, 'sem_dados'); assert.equal(dani.base, 'so_produtividade'); assert.equal(dani.qualidade.indiceQualidade, null);
  const zero = P.calcular(snapshot(), { agora: AGORA, qualidade: q, pesoQualidade: 0 }); assert.equal(porNome(zero, 'Ana Souza').indiceDesempenho, 134.4, 'peso 0%: só produtividade');
  const alto = P.calcular(snapshot(), { agora: AGORA, qualidade: q, pesoQualidade: 99 }); assert.equal(alto.pesoQualidade, 50, 'o peso da qualidade vai de 0 a 50%');
  assert.ok(r.formula.some((f) => /Índice de desempenho/.test(f)) && r.formula.some((f) => /top 3|3 pessoas/.test(f)), 'a fórmula acompanha o resultado para ser exibida na tela');
});

test('o mesmo nome com acento ou caixa diferente na medição de erros casa com o do SC9', () => {
  const q = { amostraMinima: 30, separadores: [{ nome: 'ANA SOUZA', pedidos: 200, pedidosComErro: 0, taxaPedidos: 0, indiceQualidade: 100, semaforo: 'verde' }] };
  assert.equal(porNome(P.calcular(snapshot(), { agora: AGORA, qualidade: q }), 'Ana Souza').qualidade.pedidosConferidos, 200);
});

// ---------------- rotas (servidor de verdade) ----------------
const agoraReal = Date.now();
const diaSP = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
function snapServidor() {
  const items = [], nomes = ['Ana Souza', 'Bruno Lima', 'Caio Dias', 'Dani Alves'], medias = [120, 90, 60, 30];
  let n = 0;
  for (let d = 1; d <= 20; d++) {
    const ms = agoraReal - d * 86400e3, dia = diaSP(ms), w = new Date(ms).toLocaleDateString('en-US', { timeZone: 'America/Sao_Paulo', weekday: 'short' });
    if (w === 'Sat' || w === 'Sun') continue;
    nomes.forEach((nome, k) => { for (let l = 0; l < 6; l++) items.push({ pedido: String(300000 + Math.floor(n++ / 2)), qt: medias[k] / 6, armazem: 'Cambuci', separador: nome, pickEnd: dia + 'T' + String(8 + l).padStart(2, '0') + ':30:00-03:00' }); });
  }
  return { orders: [], items, itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: diaSP(agoraReal), faturamento: [], entregaInfo: [], valores: [], bloqueioPorPedido: [] };
}
async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-desemp-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'));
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
  const equipe = async (usuario, perfis) => { const r = await call('/api/usuarios', { acao: 'criar', usuario, nome: 'Pessoa ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, { cookie: admin }); assert.equal(r.status, 200, JSON.stringify(r.data)); return login({ usuario, password: 'senha-' + usuario + '-xyz' }); };
  return { call, admin, equipe, salvar: () => call('/api/save', snapServidor(), { cookie: admin }), dir, fechar: () => new Promise((r) => server.close(r)) };
}

test('rota /api/desempenho/painel: 401 sem sessão e vendedora; 403 para TODO perfil que não é administrador; administrador recebe o cálculo com ETag/304', async () => {
  const { call, admin, equipe, salvar, fechar } = await subir();
  try {
    const perfis = { conferente: ['conferencia_erros'], ocorrencias: ['ocorrencias'], geral: ['geral'], distribuicao: ['distribuicao'], saida: ['saida'], controle: ['controle0201'], expedicao: ['exp_bipar', 'exp_planilha', 'exp_pod'], gestao: ['gestao_setor'] };
    const cookies = {}; for (const [k, v] of Object.entries(perfis)) cookies[k] = await equipe('u.' + k, v);
    assert.equal((await call('/api/desempenho/painel')).status, 401);
    assert.equal((await call('/api/desempenho/painel', null, { headers: { 'X-Vend-Token': 'token-de-vendedora' } })).status, 401, 'vendedora nunca');
    for (const [k, c] of Object.entries(cookies)) assert.equal((await call('/api/desempenho/painel', null, { cookie: c })).status, 403, k);
    assert.equal((await call('/api/desempenho/painel', null, { cookie: admin })).status, 503, 'sem base do SC9 carregada');
    assert.equal((await salvar()).status, 200);
    for (const [k, c] of Object.entries(cookies)) assert.equal((await call('/api/desempenho/painel', null, { cookie: c })).status, 403, k + ' com a base carregada');
    const a = await call('/api/desempenho/painel', null, { cookie: admin }); assert.equal(a.status, 200, JSON.stringify(a.data));
    assert.equal(a.data.pessoas.length, 4); assert.equal(a.data.janelaDias, 30); assert.equal(a.data.referencia.disponivel, true); assert.equal(a.data.qualidadeDisponivel, true);
    assert.ok(a.data.pessoas.every((p) => p.qualidade.amostra === 'sem_dados' && p.base === 'so_produtividade'), 'sem conferências na medição: só produtividade');
    assert.ok(a.data.formula.length >= 4 && a.data.volume.texto);
    const et = a.headers.get('etag'); assert.ok(et);
    const r304 = await call('/api/desempenho/painel', null, { cookie: admin, headers: { 'If-None-Match': et } }); assert.equal(r304.status, 304); assert.equal(r304.texto, '');
    const b = await call('/api/desempenho/painel?dias=10&peso=10', null, { cookie: admin }); assert.equal(b.status, 200); assert.equal(b.data.janelaDias, 10); assert.equal(b.data.pesoQualidade, 10); assert.notEqual(b.headers.get('etag'), et);
    assert.equal((await call('/api/desempenho/painel?dias=9999&peso=-5', null, { cookie: admin })).data.janelaDias, 120);
    assert.equal((await call('/api/desempenho/painel', { x: 1 }, { cookie: admin })).status, 405, 'só leitura');
    // a Distribuição não recebe este cálculo: a configuração/produtividade dela não traz índice de desempenho
    const dist = cookies.distribuicao; const cfg = await call('/api/distribuicao/config', null, { cookie: dist });
    assert.equal(cfg.status, 200); assert.ok(!/indiceDesempenho|indiceProdutividade/.test(cfg.texto), 'nada do cálculo do administrador vai para a Distribuição');
    assert.ok(!/indiceDesempenho|indiceProdutividade/.test((await call('/api/distribuicao/andamento', null, { cookie: dist })).texto));
  } finally { await fechar(); }
});

test('a página de conferência só carrega o painel de desempenho como aba do administrador (nada de desempenho no atalho nem na Distribuição)', () => {
  const ui = fs.readFileSync(path.join(__dirname, '..', 'erros-ui.js'), 'utf8'), dist = fs.readFileSync(path.join(__dirname, '..', 'distribuicao-ui.js'), 'utf8'), html = fs.readFileSync(path.join(__dirname, '..', 'distribuicao.html'), 'utf8');
  assert.match(ui, /p && p\.painel && root\.SC9DesempenhoUI/, 'a aba só existe quando a pessoa é administradora (papel "painel")');
  assert.ok(!/desempenho/i.test(html) && !/api\/desempenho/.test(dist), 'a Distribuição não chama nem carrega o desempenho');
});
