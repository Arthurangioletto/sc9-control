const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const Sep = require('../separacao-pedido.js');
const Barras = require('../pedido-barcode.js');

const agora = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const diaSP = (ms) => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: iso(agora - 3600e3), dtLiberacaoHora: iso(agora - 3600e3), qt: 10, itens: 3, status: 'Liberado', separador: '', conferente: '', transportadora: '4' }, extra);
const item = (pedido, produto, qt, lote, armazem) => ({ armazem: armazem || 'Cambuci', pedido, produto, qt, lote: lote || '', dt: iso(agora - 3600e3), dtLiberacaoHora: iso(agora - 3600e3), nome: 'CLIENTE ' + pedido, transportadora: '4' });
function base() {
  return {
    orders: [ordem('400001', { itens: 2, qt: 5 }), ordem('001234', { armazem: 'Tambore', nome: 'DRA ANA SOUZA', itens: 2, qt: 7, transportadora: '4' }), ordem('400009', { itens: 1, qt: 1, separador: 'JOSE SEPARADOR', conferente: 'PEDRO' })],
    items: [item('400001', 'OSS100', 2, 'L1'), item('400001', 'OSS200', 3, 'L2'), item('001234', 'OSS100', 3, 'T1', 'Tambore'), item('001234', 'OSS300', 4, '', 'Tambore'), item('400009', 'OSS100', 1, 'L1')],
    itemNames: [['OSS100', 'IMPLANTE CONICO 4.0 X 10'], ['OSS200', 'PILAR RETO 5MM'], ['OSS300', 'ANALOGO DE IMPLANTE']],
    saldoPorLote: [], warehousesPresent: ['Cambuci', 'Tambore'], cutoff: diaSP(agora), faturamento: [], entregaInfo: [], valores: [], sc5PorPedido: [], bloqueioPorPedido: [],
  };
}
let S;
async function subir(dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-sep-'))) {
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const arquivoServidor = path.join(dir, 'server.js');
  delete require.cache[require.resolve(arquivoServidor)];
  const server = require(arquivoServidor);
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const url = 'http://127.0.0.1:' + server.address().port;
  const call = async (u, corpo, { cookie, headers, ip } = {}) => {
    const r = await fetch(url + u, { method: corpo !== undefined ? 'POST' : 'GET', headers: Object.assign({ 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, cookie ? { Cookie: cookie } : {}, ip ? { 'X-Forwarded-For': ip } : {}, headers || {}), body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
    const texto = await r.text(); let data = {}; try { data = JSON.parse(texto); } catch { /* texto puro */ }
    return { status: r.status, data, texto, headers: r.headers };
  };
  const rl = await fetch(url + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify({ password: process.env.APP_PASSWORD }) });
  const admin = rl.headers.getSetCookie().map((c) => c.split(';')[0]).find((c) => c.startsWith('sc9_sess='));
  assert.equal((await call('/api/save', base(), { cookie: admin })).status, 200);
  return { server, call, admin, url, dir };
}
const entrar = async (nome, ip) => { const r = await S.call('/api/separacao/entrar', { nome }, { ip }); const c = (r.headers.getSetCookie() || []).map((x) => x.split(';')[0]).find((x) => x.startsWith('sc9_sep=')); return { r, cookie: c }; };
before(async () => { S = await subir(); });
after(async () => { await new Promise((r) => S.server.close(r)); });

test('código de barras Code 128: dígitos em pares, completa com zeros (Tamboré 001234) e confere o dígito verificador', () => {
  assert.equal(Barras.textoDoCodigo('1234'), '001234'); assert.equal(Barras.textoDoCodigo('371424'), '371424'); assert.equal(Barras.textoDoCodigo('4000010'), '04000010');
  const c = Barras.codificar('1234'); assert.deepEqual(c.valores, [105, 0, 12, 34, (105 + 0 + 2 * 12 + 3 * 34) % 103, 106]); assert.equal(c.modulos, 68);
  assert.equal(c.larguras.length % 2, 1, 'começa e termina em barra (parada tem 7 elementos)');
  assert.match(Barras.svg('001234'), /<svg[^>]+aria-label="Código de barras do pedido 001234"/); assert.throws(() => Barras.codificar('abc'));
});
test('endereços: vale pelo código do produto, respeita o armazém e planilha sem linha ruim', () => {
  const m = Sep.montarMapaEnderecos([{ produto: 'oss100', endereco: 'A-01-02', local: '03' }, { produto: 'OSS100', endereco: 'B-09', local: 'Cambuci' }, { produto: 'OSS300', endereco: 'C-1' }, { produto: '', endereco: 'X' }, { produto: 'OSS9', endereco: '' }, { produto: '000123', endereco: 'Z-1' }]);
  assert.equal(m.aceitas, 4); assert.equal(m.ignoradas, 2); assert.ok(m.mapa['123'], 'código só com dígitos perde os zeros');
  assert.equal(Sep.enderecoDoProduto(m.mapa.OSS100, 'Tambore'), 'A-01-02'); assert.equal(Sep.enderecoDoProduto(m.mapa.OSS100, 'Cambuci'), 'B-09'); assert.equal(Sep.enderecoDoProduto(m.mapa.OSS300, 'Tambore'), 'C-1'); assert.equal(Sep.enderecoDoProduto(undefined, 'Cambuci'), '');
});
test('sem login não entra; nome inválido é recusado; entrar só com o nome dá um cookie que NÃO é sessão de operador/admin', async () => {
  assert.equal((await S.call('/api/separacao/pedido?numero=400001')).status, 401);
  assert.equal((await S.call('/api/separacao/sessao')).data.autenticado, false);
  for (const ruim of ['', 'a', '12345', '<script>', 'x'.repeat(60)]) assert.equal((await entrar(ruim, '10.0.0.' + (1 + Math.floor(Math.random() * 200)))).r.status, 400, ruim);
  const { r, cookie } = await entrar('Maria Silva', '10.1.1.1'); assert.equal(r.status, 200); assert.ok(cookie);
  assert.match(r.headers.getSetCookie().join(';'), /HttpOnly/);
  assert.equal((await S.call('/api/separacao/sessao', undefined, { cookie })).data.nome, 'Maria Silva');
  for (const rota of ['/api/usuarios', '/api/pedido-info?pedido=400001', '/api/solicitacoes', '/api/pedidos-fixados']) assert.equal((await S.call(rota, undefined, { cookie })).status, 401, rota + ' não aceita o cookie do separador');
  assert.equal((await S.call('/api/separacao/admin', undefined, { cookie })).status, 403); assert.equal((await S.call('/api/separacao/enderecos', { linhas: [{ produto: 'A', endereco: 'B' }] }, { cookie })).status, 403);
});
test('romaneio: 001234, 1234 e "PV 001234" são o mesmo pedido do Tamboré, com produto, descrição, quantidade, lote e código de barras', async () => {
  const { cookie } = await entrar('Maria Silva', '10.1.1.1');
  const a = await S.call('/api/separacao/pedido?numero=001234', undefined, { cookie }), b = await S.call('/api/separacao/pedido?numero=1234', undefined, { cookie }), c = await S.call('/api/separacao/pedido?numero=' + encodeURIComponent('PV 001234'), undefined, { cookie });
  for (const x of [a, b, c]) assert.equal(x.status, 200, x.texto);
  const r = a.data.romaneio; assert.equal(r.pedido, '1234'); assert.equal(r.codigoBarras, '001234'); assert.equal(r.cliente, 'DRA ANA SOUZA'); assert.equal(r.codCliente, '001', 'código do cliente vem do SC9'); assert.equal(r.armazem, 'Tambore');
  assert.deepEqual(r.itens.map((i) => [i.produto, i.descricao, i.qt, i.lote]).sort(), [['OSS100', 'IMPLANTE CONICO 4.0 X 10', 3, 'T1'], ['OSS300', 'ANALOGO DE IMPLANTE', 4, '']].sort());
  assert.deepEqual(b.data.romaneio.itens, r.itens); assert.equal(r.execucao, null); assert.equal(typeof r.transportadora, 'string'); assert.ok(!JSON.stringify(r).includes('JOSE'), 'não leva nome de separador do SC9 sem pedido');
  const sc9 = (await S.call('/api/separacao/pedido?numero=400009', undefined, { cookie })).data.romaneio; assert.equal(sc9.separadorSC9, 'JOSE SEPARADOR');
});
test('administrador envia endereços; o romaneio NÃO usa o endereço do produto (só o do lote; sem lote na planilha fica em branco)', async () => {
  const { cookie } = await entrar('Maria Silva', '10.1.1.1');
  const linhas = [{ produto: 'OSS100', endereco: 'TB-01-02', local: '03' }, { produto: 'OSS100', endereco: 'CB-09-01', local: '01' }, { produto: 'OSS300', endereco: 'TB-05-07' }, { produto: 'OSS200', endereco: 'CB-02-02' }];
  const up = await S.call('/api/separacao/enderecos', { linhas, modo: 'substituir' }, { cookie: S.admin }); assert.equal(up.status, 200, up.texto); assert.equal(up.data.produtos, 3);
  const tb = (await S.call('/api/separacao/pedido?numero=001234', undefined, { cookie })).data.romaneio, cb = (await S.call('/api/separacao/pedido?numero=400001', undefined, { cookie })).data.romaneio;
  assert.deepEqual(tb.itens.map((i) => i.endereco), ['', ''], 'planilha só com produto: nenhum endereço no romaneio'); assert.deepEqual(cb.itens.map((i) => i.endereco), ['', ''], 'Cambuci idem');
  assert.equal((await S.call('/api/separacao/enderecos', { linhas: [] }, { cookie: S.admin })).status, 400);
});
test('endereço vem SÓ do lote (em ordem natural); planilha de lote ignora o código de produto dela; trocar só um armazém preserva o outro', async () => {
  const maria = (await entrar('Maria Silva', '10.1.1.1')).cookie;
  assert.equal(Sep.codigoLote('0168702'), '168702'); assert.equal(Sep.codigoLote(' 168702.0 '), '168702'); assert.equal(Sep.codigoLote('AB-12'), 'AB-12');
  const m = Sep.montarMapaEnderecos([{ lote: '168702', produto: '22288', endereco: '9A', local: '03' }, { lote: '', produto: 'OSS300', endereco: 'P-1' }, { lote: '1', endereco: '' }]);
  assert.ok(m.mapa['L:168702'], 'a linha com lote grava o endereço do lote'); assert.equal(m.aceitas, 2); assert.equal(m.ignoradas, 1);
  const q = Sep.montarMapaEnderecos([{ lote: '1', produto: '77', endereco: 'A1', qt: '5' }, { lote: '2', produto: '77', endereco: 'B2', qt: 40 }, { lote: '3', produto: '77', endereco: 'A1', qt: 10 }]);
  assert.equal(Sep.enderecoDoProduto(q.mapa['77'], ''), 'B2 · A1', 'produto: o endereço com mais saldo primeiro (B2 = 40, A1 = 5 + 10)');
  // pedido 001234 (Tambore): OSS100 lote T1, OSS300 sem lote. Endereço por produto já enviado nos testes anteriores (OSS100=TB-01-02, OSS300=TB-05-07)
  let up = await S.call('/api/separacao/enderecos', { modo: 'somar', linhas: [{ lote: 'T1', produto: 'LIXO', endereco: '9A-LOTE', local: '03' }, { lote: 'T1', endereco: '6D-LOTE', local: '03' }, { lote: 'L1', endereco: 'CAMBUCI-LOTE', local: '01' }] }, { cookie: S.admin });
  assert.equal(up.status, 200, up.texto); assert.equal(up.data.lotes, 2);
  let tb = (await S.call('/api/separacao/pedido?numero=001234', undefined, { cookie: maria })).data.romaneio;
  const oss100 = tb.itens.find((i) => i.produto === 'OSS100'), oss300 = tb.itens.find((i) => i.produto === 'OSS300');
  assert.equal(oss100.endereco, '6D-LOTE · 9A-LOTE', 'lote com dois endereços mostra os dois, em ordem'); assert.equal(oss100.enderecoPor, 'lote');
  assert.equal(oss300.endereco, '', 'sem lote na planilha fica em branco (não puxa o do produto)'); assert.equal(oss300.enderecoPor, '');
  const cb = (await S.call('/api/separacao/pedido?numero=400001', undefined, { cookie: maria })).data.romaneio;
  assert.equal(cb.itens.find((i) => i.lote === 'L1').endereco, 'CAMBUCI-LOTE', 'o lote do armazém 01 vale para o Cambuci');
  assert.ok(!tb.itens.some((i) => /CAMBUCI-LOTE/.test(i.endereco)), 'e não aparece no Tamboré');
  // trocar só o armazém 03: some o endereço do lote do Tamboré, o do Cambuci continua
  up = await S.call('/api/separacao/enderecos', { modo: 'trocar_armazem', local: '03', linhas: [{ lote: 'T1', endereco: 'NOVO-9Z', local: '03' }] }, { cookie: S.admin }); assert.equal(up.status, 200);
  tb = (await S.call('/api/separacao/pedido?numero=001234', undefined, { cookie: maria })).data.romaneio; assert.equal(tb.itens.find((i) => i.produto === 'OSS100').endereco, 'NOVO-9Z');
  assert.equal((await S.call('/api/separacao/pedido?numero=400001', undefined, { cookie: maria })).data.romaneio.itens.find((i) => i.lote === 'L1').endereco, 'CAMBUCI-LOTE');
});
test('separação: tique só depois de iniciar, assinatura com o nome, conflito entre separadores, concluir só com tudo marcado e reabrir', async () => {
  const maria = (await entrar('Maria Silva', '10.1.1.1')).cookie, joao = (await entrar('Joao Souza', '10.1.1.2')).cookie;
  const rom = (await S.call('/api/separacao/pedido?numero=400001', undefined, { cookie: maria })).data.romaneio, [i1, i2] = rom.itens;
  assert.equal((await S.call('/api/separacao/marcar', { pedido: '400001', chave: i1.chave, marcado: true }, { cookie: maria })).status, 409, 'antes de iniciar');
  assert.equal((await S.call('/api/separacao/iniciar', { pedido: '400001', nome: '1' }, { cookie: maria })).status, 400);
  const ini = await S.call('/api/separacao/iniciar', { pedido: '400001', nome: 'Maria Silva' }, { cookie: maria }); assert.equal(ini.status, 200); assert.equal(ini.data.execucao.separador, 'Maria Silva'); assert.ok(ini.data.execucao.iniciadoEm);
  const conf = await S.call('/api/separacao/iniciar', { pedido: '400001', nome: 'Joao Souza' }, { cookie: joao }); assert.equal(conf.status, 409); assert.equal(conf.data.separador, 'Maria Silva');
  assert.equal((await S.call('/api/separacao/marcar', { pedido: '400001', chave: 'INEXISTENTE|', marcado: true }, { cookie: maria })).status, 400);
  assert.equal((await S.call('/api/separacao/marcar', { pedido: '400001', chave: i1.chave, marcado: true }, { cookie: maria })).status, 200);
  const falta = await S.call('/api/separacao/concluir', { pedido: '400001' }, { cookie: maria }); assert.equal(falta.status, 409); assert.equal(falta.data.faltam, 1);
  await S.call('/api/separacao/marcar', { pedido: '400001', chave: i2.chave, marcado: true }, { cookie: joao }); // outro separador marca na mesma separação
  const fim = await S.call('/api/separacao/concluir', { pedido: '400001' }, { cookie: maria }); assert.equal(fim.status, 200); assert.ok(fim.data.execucao.concluidoEm); assert.equal(fim.data.execucao.concluidoPor, 'Maria Silva');
  assert.equal((await S.call('/api/separacao/marcar', { pedido: '400001', chave: i1.chave, marcado: false }, { cookie: maria })).status, 409, 'concluído não muda sem reabrir');
  const de = (await S.call('/api/separacao/pedido?numero=400001', undefined, { cookie: joao })).data.romaneio.execucao; assert.equal(de.separador, 'Maria Silva'); assert.equal(Object.keys(de.marcados).length, 2);
  assert.equal((await S.call('/api/separacao/reabrir', { pedido: '400001' }, { cookie: maria })).data.execucao.concluidoEm, null);
  const ass = await S.call('/api/separacao/iniciar', { pedido: '400001', nome: 'Joao Souza', assumir: true }, { cookie: joao }); assert.equal(ass.status, 200); assert.equal(ass.data.execucao.separador, 'Joao Souza');
});
test('administração: bloquear um nome derruba o acesso dele, desligar impede entrar, e quem erra muitos números é barrado', async () => {
  const ana = await entrar('Ana Lima', '10.2.2.2'); assert.equal((await S.call('/api/separacao/pedido?numero=400001', undefined, { cookie: ana.cookie })).status, 200);
  const adm = (await S.call('/api/separacao/admin', undefined, { cookie: S.admin })).data; assert.equal(adm.ligado, true); const lg = adm.logins.find((l) => l.nome === 'Ana Lima'); assert.ok(lg);
  await S.call('/api/separacao/admin', { acao: 'revogar', id: lg.id }, { cookie: S.admin });
  assert.equal((await S.call('/api/separacao/pedido?numero=400001', undefined, { cookie: ana.cookie })).status, 401, 'nome bloqueado perde o acesso na hora'); assert.equal((await entrar('Ana Lima', '10.2.2.2')).r.status, 403);
  await S.call('/api/separacao/admin', { acao: 'liberar', id: lg.id }, { cookie: S.admin }); assert.equal((await entrar('Ana Lima', '10.2.2.2')).r.status, 200);
  const rua = (await entrar('Rua Teste', '10.3.3.3')).cookie; let barrado = 0;
  for (let i = 0; i < 16; i++) { const r = await S.call('/api/separacao/pedido?numero=' + (900000 + i), undefined, { cookie: rua, ip: '10.3.3.3' }); if (r.status === 429) barrado++; else assert.equal(r.status, 404); }
  assert.ok(barrado >= 3, 'tentativas de adivinhar números são barradas: ' + barrado);
  await S.call('/api/separacao/admin', { acao: 'ligado', valor: false }, { cookie: S.admin }); assert.equal((await entrar('Novo Nome', '10.4.4.4')).r.status, 403); assert.equal((await S.call('/api/separacao/pedido?numero=400001', undefined, { cookie: ana.cookie })).status, 401);
  assert.equal((await S.call('/api/separacao/pedido?numero=400001', undefined, { cookie: S.admin })).status, 200, 'o administrador continua vendo');
  await S.call('/api/separacao/admin', { acao: 'ligado', valor: true }, { cookie: S.admin });
});
test('impressão em lote: só administrador/Saída; lista só pedidos sem separador, conferência e NF; devolve os romaneios com endereços', async () => {
  const sep = (await entrar('Maria Silva', '10.5.5.5')).cookie;
  assert.equal((await S.call('/api/separacao/pendentes', undefined, { cookie: sep })).status, 403, 'separador de nome não lista pedidos');
  assert.equal((await S.call('/api/separacao/lote', { pedidos: ['400001'] }, { cookie: sep })).status, 403);
  assert.equal((await S.call('/api/separacao/pendentes')).status, 401);
  const p = await S.call('/api/separacao/pendentes?dias=3', undefined, { cookie: S.admin }); assert.equal(p.status, 200, p.texto);
  const nums = p.data.pedidos.map((x) => x.pedido).sort(); assert.deepEqual(nums, ['1234', '400001'], '400009 já tem separador no SC9 e fica de fora');
  const tb = p.data.pedidos.find((x) => x.pedido === '1234'); assert.equal(tb.codigoBarras, '001234'); assert.equal(tb.armazem, 'Tambore'); assert.ok(p.data.armazens.includes('Cambuci') && p.data.armazens.includes('Tambore'));
  const l = await S.call('/api/separacao/lote', { pedidos: ['001234', '400001', '400001', '999999'] }, { cookie: S.admin }); assert.equal(l.status, 200, l.texto);
  assert.deepEqual(l.data.romaneios.map((r) => r.pedido).sort(), ['1234', '400001']); assert.equal(l.data.naoAchados, 1);
  assert.ok(l.data.romaneios.find((r) => r.pedido === '1234').itens.every((i) => 'endereco' in i));
  assert.equal((await S.call('/api/separacao/lote', { pedidos: [] }, { cookie: S.admin })).status, 400);
  assert.equal((await S.call('/api/separacao/lote', { pedidos: Array.from({ length: 151 }, (_, i) => String(500000 + i)) }, { cookie: S.admin })).status, 400);
  assert.equal((await S.call('/api/separacao/pendentes?dias=3', undefined, { cookie: sep })).status, 403);
});
test('cobertura: cruza os itens do SC9 carregado com a base de endereços (com endereço do lote x sem)', async () => {
  const sep = (await entrar('Maria Silva', '10.6.6.6')).cookie;
  assert.equal((await S.call('/api/separacao/cobertura', undefined, { cookie: sep })).status, 403);
  // base: só o lote T1 do Tambore tem endereço (mais o produto OSS300 do teste anterior)
  await S.call('/api/separacao/enderecos', { modo: 'substituir', linhas: [{ lote: 'T1', endereco: 'X-1', local: '03' }, { produto: 'OSS300', endereco: 'P-9', local: '03' }] }, { cookie: S.admin });
  const c = await S.call('/api/separacao/cobertura?dias=30', undefined, { cookie: S.admin }); assert.equal(c.status, 200, c.texto);
  assert.equal(c.data.baseSubida, true); assert.equal(c.data.lotesNaBase, 1);
  assert.equal(c.data.total.itens, 5); assert.equal(c.data.total.porLote, 1, 'OSS100 lote T1'); assert.equal(c.data.total.semEndereco, 4);
  assert.equal(c.data.porArmazem.Tambore.itens, 2); assert.equal(c.data.porArmazem.Cambuci.semEndereco, 3); assert.equal(c.data.porArmazem.Tambore.semEndereco, 1);
  assert.ok(c.data.faltam.some((f) => f.lote === 'L1' && f.produto === 'OSS100' && f.pedidos === 2), 'o mesmo lote/produto em 2 pedidos conta 2'); assert.ok(!('soProduto' in c.data));
  const p = await S.call('/api/separacao/cobertura?dias=30&pendentes=1', undefined, { cookie: S.admin }); assert.equal(p.data.total.pedidos, 2, 'sem o pedido que já tem separador no SC9');
  await S.call('/api/separacao/enderecos', { modo: 'substituir', linhas: [{ lote: 'L1', endereco: 'A-1', local: '01' }] }, { cookie: S.admin }); // deixa a base como estava para os próximos testes
});
test('relatório: pedidos e peças liberados por dia, por armazém', async () => {
  const sep = (await entrar('Maria Silva', '10.7.7.7')).cookie;
  assert.equal((await S.call('/api/separacao/relatorio-dias', undefined, { cookie: sep })).status, 403);
  const r = await S.call('/api/separacao/relatorio-dias?armazem=Tambore&de=' + diaSP(agora - 2 * 864e5) + '&ate=' + diaSP(agora), undefined, { cookie: S.admin }); assert.equal(r.status, 200, r.texto);
  assert.equal(r.data.dias.length, 3); assert.equal(r.data.total.pedidos, 1, 'só o pedido 001234 do Tambore'); assert.equal(r.data.total.pecas, 7);
  assert.equal(r.data.dias.find((x) => x.dia === diaSP(agora - 3600e3)).pedidos, 1);
  const t = await S.call('/api/separacao/relatorio-dias?armazem=&de=' + diaSP(agora) + '&ate=' + diaSP(agora), undefined, { cookie: S.admin }); assert.equal(t.data.total.pedidos, 3);
  assert.equal((await S.call('/api/separacao/relatorio-dias?de=2026-12-10&ate=2026-12-01', undefined, { cookie: S.admin })).status, 400);
});
test('a página do romaneio sai com CSP restrito e pode ser embutida no Control (mesma origem)', async () => {
  const r = await fetch(S.url + '/pedido.html'); assert.equal(r.status, 200); const csp = r.headers.get('content-security-policy');
  assert.match(csp, /script-src 'self'/); assert.match(csp, /frame-ancestors 'self'/); assert.doesNotMatch(csp, /unsafe-eval/);
  for (const a of ['/pedido-ui.js', '/pedido-barcode.js', '/pedido.css']) assert.equal((await fetch(S.url + a)).status, 200, a);
});

test('endereços em ordem natural (A1, A2, A10) dentro do lote e entre os itens do romaneio', () => {
  const m = Sep.montarMapaEnderecos([{ lote: '5', endereco: 'A10', local: '03' }, { lote: '5', endereco: 'A2', local: '03' }, { lote: '5', endereco: 'A1', local: '03' }]);
  assert.equal(Sep.enderecoDoProduto(m.mapa['L:5'], 'Tambore', 8, true), 'A1 · A2 · A10');
});

test('local fixo do lote (retorno Sterigenics = SALA M): só vale quando o lote não tem endereço próprio', () => {
  const base = Sep.montarMapaEnderecos([{ lote: '5', endereco: 'A1', local: '03' }]).mapa;
  const m = Sep.montarMapaEnderecos([{ lote: '5', endereco: 'SALA M', local: '03', padrao: true }, { lote: '6', endereco: 'SALA M', local: '03', padrao: true }, { produto: 'X', endereco: 'SALA M', padrao: true }], base);
  assert.equal(m.aceitas, 2); assert.equal(m.ignoradas, 1);
  assert.equal(Sep.enderecoDoItem(m.mapa, 'Tambore', { lote: '5' }).endereco, 'A1', 'o endereço da planilha vence');
  assert.equal(Sep.enderecoDoItem(m.mapa, 'Tambore', { lote: '6' }).endereco, 'SALA M');
  assert.equal(Sep.enderecoDoItem(m.mapa, 'Tambore', { lote: '7' }).endereco, '');
});

test('local fixo reenviado troca o anterior do mesmo lote e guarda as duas caixas quando o lote está em duas', () => {
  let m = Sep.montarMapaEnderecos([{ lote: '9', endereco: 'SALA M - CX 01', local: '03', padrao: true }]);
  m = Sep.montarMapaEnderecos([{ lote: '9', endereco: 'SALA M - CX 02', local: '03', padrao: true }, { lote: '9', endereco: 'SALA M - CX 03', local: '03', padrao: true }], m.mapa);
  assert.equal(Sep.enderecoDoItem(m.mapa, 'Tambore', { lote: '9' }).endereco, 'SALA M - CX 02 · SALA M - CX 03');
});

test('impressão em lote registra o que já foi impresso; lista mostra quem/quando; dá para desmarcar', async () => {
  const sep = (await entrar('Maria Silva', '10.9.9.9')).cookie;
  await S.call('/api/separacao/impressos', { pedidos: ['400001', '1234'] }, { cookie: S.admin }); // o teste de impressão em lote acima já marcou estes
  let p = await S.call('/api/separacao/pendentes?dias=3', undefined, { cookie: S.admin }); assert.ok(p.data.pedidos.every((x) => x.impresso === null), 'nada impresso ainda');
  assert.equal((await S.call('/api/separacao/lote', { pedidos: ['400001'] }, { cookie: S.admin })).status, 200);
  p = await S.call('/api/separacao/pendentes?dias=3', undefined, { cookie: S.admin });
  const a = p.data.pedidos.find((x) => x.pedido === '400001'), b = p.data.pedidos.find((x) => x.pedido === '1234');
  assert.ok(a.impresso && a.impresso.em && a.impresso.por === 'Administrador'); assert.equal(b.impresso, null);
  assert.equal((await S.call('/api/separacao/impressos', { pedidos: ['400001'] }, { cookie: sep })).status, 403);
  assert.equal((await S.call('/api/separacao/impressos', { pedidos: [] }, { cookie: S.admin })).status, 400);
  assert.equal((await S.call('/api/separacao/impressos', { pedidos: ['400001'] }, { cookie: S.admin })).status, 200);
  p = await S.call('/api/separacao/pendentes?dias=3', undefined, { cookie: S.admin }); assert.equal(p.data.pedidos.find((x) => x.pedido === '400001').impresso, null);
  await S.call('/api/separacao/lote', { pedidos: ['400001'], marcar: false }, { cookie: S.admin });
  p = await S.call('/api/separacao/pendentes?dias=3', undefined, { cookie: S.admin }); assert.equal(p.data.pedidos.find((x) => x.pedido === '400001').impresso, null, 'marcar:false não registra');
});

test('bloqueios de impressão protegem a consulta e o lote e persistem em outra base e após reinício', async () => {
  const bloqueios = '/api/separacao/bloqueios';
  const pedido = (numero) => '/api/separacao/pedido?numero=' + encodeURIComponent(numero);
  const gestor = () => ({ cookie: S.admin });
  const separador = (await entrar('Maria Silva', '10.8.8.8')).cookie;
  assert.ok(separador);
  assert.equal((await S.call(bloqueios)).status, 401);
  assert.equal((await S.call(bloqueios, undefined, { cookie: separador })).status, 403);
  const inicial = await S.call(bloqueios, undefined, gestor());
  assert.equal(inicial.status, 200, inicial.texto);
  assert.equal(inicial.data.bloqueios.length, 51);
  assert.equal(new Set(inicial.data.bloqueios.map((registro) => registro.pedido)).size, 51);
  assert.ok(inicial.data.bloqueios.some((registro) => registro.pedido === '2401'));
  assert.ok(!inicial.data.bloqueios.some((registro) => registro.pedido === '2399'), 'pedido exclusivo de revisão parcial');
  const inserir = { numero: '0001234', bloqueado: true, motivo: 'Alteração em andamento' };
  assert.equal((await S.call(bloqueios, inserir, { cookie: separador })).status, 403);
  const liberadoAntes = await S.call(pedido('PV 001234'), undefined, { cookie: separador });
  assert.equal(liberadoAntes.status, 200, liberadoAntes.texto);
  const preparar = await S.call('/api/separacao/lote', { pedidos: ['1234'], marcar: false }, gestor());
  assert.equal(preparar.data.romaneios[0].pedido, '1234');
  assert.equal((await S.call(bloqueios, inserir, gestor())).status, 200);
  const confirmar = await S.call('/api/separacao/lote/confirmar-impressao', { pedidos: ['1234'] }, gestor());
  assert.equal(confirmar.status, 200, confirmar.texto);
  assert.deepEqual(confirmar.data.bloqueados, ['1234']);
  assert.deepEqual(confirmar.data.autorizados, []);

  const fechado = await S.call(pedido('PV 001234'), undefined, { cookie: separador });
  assert.equal(fechado.status, 423, fechado.texto);
  assert.equal(fechado.data.bloqueado, true);
  assert.equal(fechado.data.romaneio, undefined);
  const lote = await S.call('/api/separacao/lote', { pedidos: ['001234', '400001', '999999'] }, gestor());
  assert.equal(lote.status, 200, lote.texto);
  assert.deepEqual(lote.data.romaneios.map((r) => r.pedido), ['400001']);
  assert.deepEqual(lote.data.bloqueados, ['1234']);
  assert.equal(lote.data.naoAchados, 1);
  const pendentes = await S.call('/api/separacao/pendentes?dias=3', undefined, gestor());
  assert.equal(pendentes.status, 200, pendentes.texto);
  assert.ok(!pendentes.data.pedidos.some((r) => r.pedido === '1234' && !r.bloqueado), 'pedido bloqueado não pode entrar em seleção de impressão');

  const registrarLiberacao = { numero: '002401', bloqueado: false };
  assert.equal((await S.call(bloqueios, registrarLiberacao, gestor())).status, 200);
  const novaBase = base();
  novaBase.orders = novaBase.orders.filter((r) => r.pedido !== '001234');
  novaBase.items = novaBase.items.filter((r) => r.pedido !== '001234');
  assert.equal((await S.call('/api/save', novaBase, gestor())).status, 200);
  const depoisDaBase = await S.call(bloqueios, undefined, gestor());
  assert.ok(depoisDaBase.data.bloqueios.some((registro) => registro.pedido === '1234'));
  assert.ok(!depoisDaBase.data.bloqueios.some((registro) => registro.pedido === '2401'));

  const { dir, server } = S;
  await new Promise((resolve) => server.close(resolve));
  S = await subir(dir);
  const depoisDoReinicio = await S.call(bloqueios, undefined, gestor());
  assert.ok(depoisDoReinicio.data.bloqueios.some((registro) => registro.pedido === '1234'));
  assert.ok(!depoisDoReinicio.data.bloqueios.some((registro) => registro.pedido === '2401'));
  assert.equal((await S.call(pedido('001234'), undefined, gestor())).status, 423);
  assert.equal((await S.call(bloqueios, { numero: '001234', bloqueado: false }, gestor())).status, 200);
  assert.equal((await S.call(pedido('001234'), undefined, gestor())).status, 200);
  const lancado = await S.call('/api/separacao/lote/confirmar-impressao', { pedidos: ['1234'] }, gestor());
  assert.deepEqual(lancado.data.autorizados, ['1234']);
  const lista = await S.call('/api/separacao/pendentes?dias=3', undefined, gestor());
  assert.equal(lista.data.pedidos.find((r) => r.pedido === '1234').impresso.por, 'Administrador');
});

test('falha na leitura dos bloqueios impede a emissão de romaneios', async () => {
  const sessao = { cookie: S.admin };
  const registro = await S.call('/api/separacao/bloqueios', { numero: '400001', bloqueado: true, motivo: 'Aguardando alteração' }, sessao);
  assert.equal(registro.status, 200, registro.texto);
  const arquivo = path.join(S.dir, 'data', 'separacao-bloqueios-impressao.json');
  const backup = fs.readFileSync(arquivo);
  try {
    fs.writeFileSync(arquivo, '{');
    for (const consulta of [
      S.call('/api/separacao/pedido?numero=400001', undefined, sessao),
      S.call('/api/separacao/lote', { pedidos: ['400001'] }, sessao),
    ]) {
      const resposta = await consulta;
      assert.ok(resposta.status >= 500, resposta.texto);
      assert.equal(resposta.data.romaneio, undefined);
      assert.equal(resposta.data.romaneios, undefined);
    }
  } finally {
    fs.writeFileSync(arquivo, backup);
  }
});

test('consulta por lista: junta repetidos (uma linha por item), acha no SC9 mesmo já separado, aponta os não achados', async () => {
  const sep = (await entrar('Joao Lista', '10.9.9.8')).cookie;
  assert.equal((await S.call('/api/separacao/consulta', { pedidos: ['400001'] }, { cookie: sep })).status, 403, 'separador não consulta');
  assert.equal((await S.call('/api/separacao/consulta', { pedidos: [] }, { cookie: S.admin })).status, 400);
  const r = await S.call('/api/separacao/consulta', { pedidos: ['400001', '400001', '001234', '400001', '1234', '400009', '999999', 'abc'] }, { cookie: S.admin });
  assert.equal(r.status, 200); const D = r.data;
  assert.equal(D.linhas, 8); assert.equal(D.distintos, 4, '400001, 1234, 400009 e 999999'); assert.equal(D.repetidos, 3);
  assert.deepEqual(D.pedidos.map((x) => x.pedido), ['400001', '1234', '400009'], 'na ordem em que apareceram, sem duplicar');
  assert.deepEqual(D.naoAchados, ['999999']); assert.equal(D.invalidos.length, 1);
  assert.ok(['separado', 'conferido', 'faturado'].includes(D.pedidos.find((x) => x.pedido === '400009').sc9), 'pedido já separado no SC9 também aparece');
  assert.equal(D.pedidos.find((x) => x.pedido === '1234').codigoBarras, '001234');
});

test('lote com mais de 15 dígitos não perde precisão; zeros à esquerda e .0 continuam saindo', () => {
  const m = Sep.montarMapaEnderecos([{ lote: '12345678901234567890', endereco: 'A1', local: '03' }, { lote: '12345678901234567891', endereco: 'B2', local: '03' }, { lote: '0168702.0', endereco: 'C3', local: '03' }]).mapa;
  assert.equal(Sep.enderecoDoItem(m, 'Tambore', { lote: '12345678901234567890' }).endereco, 'A1');
  assert.equal(Sep.enderecoDoItem(m, 'Tambore', { lote: '12345678901234567891' }).endereco, 'B2');
  assert.equal(Sep.enderecoDoItem(m, 'Tambore', { lote: '168702' }).endereco, 'C3');
});
test('relatório por dia recusa data impossível com 400 (não 500)', async () => {
  assert.equal((await S.call('/api/separacao/relatorio-dias?de=2026-13-45', undefined, { cookie: S.admin })).status, 400);
  assert.equal((await S.call('/api/separacao/relatorio-dias?de=2026-02-31', undefined, { cookie: S.admin })).status, 400);
});
