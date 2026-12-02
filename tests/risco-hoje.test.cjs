// Em risco hoje: módulo puro (cortes que já existem no código), rota da equipe (permissões, cache, ETag/304), base sem os campos e tela sem HTML cru.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const RH = require('../risco-hoje.js');
const PF = require('../pedidos-fixados.js');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
// 2026-12-01 é terça-feira; Brasília = UTC-3
const sp = (hhmm, dia) => new Date((dia || '2026-12-01') + 'T' + hhmm + ':00-03:00');
const ord = (o) => Object.assign({ pedido: '500001', armazem: 'Cambuci', nome: 'CLIENTE A', dt: '2026-12-01T03:00:00.000Z', dtLiberacaoHora: '2026-12-01T11:00:00.000Z', status: 'Pendente', transportadora: 'Retira 02', pickEnd: null, confEnd: null, nf: null }, o || {});

test('cortes: são exatamente os que já existem no código (Retira 02/03/04 até 16h; Brasil e São Paulo até 17h); o resto não tem regra', () => {
  const lim = (n) => RH.avaliarEtapa({ etapa: 'a_conferir', desde: sp('08:00'), transportadora: n, agora: sp('08:30') }).limite;
  for (const n of ['Retira 02', 'Retira 03', 'retira 04']) assert.equal(lim(n), 16, n);
  for (const n of ['Brasil', 'São Paulo', 'sao paulo']) assert.equal(lim(n), 17, n);
  for (const n of ['TCS', 'Retira 01', 'Emergência', 'Código 99', '', null]) assert.equal(RH.avaliarEtapa({ etapa: 'a_conferir', transportadora: n, agora: sp('08:30') }).situacao, 'sem_regra', String(n));
  for (const r of RH.REGRAS) assert.ok([16, 17].includes(r.limite));
  assert.equal(PF.limiteDaTransportadora('Retira 02'), 16); // a fonte da regra continua sendo pedidos-fixados.js
});

test('níveis: perdeu, urgente (até 30 min), atenção (até 2 h ou etapa parada acima do SLA) e no prazo; Retira 16h vs Brasil 17h', () => {
  const av = (hora, tr, extra) => RH.avaliarEtapa(Object.assign({ etapa: 'a_conferir', desde: sp('07:55'), transportadora: tr, agora: sp(hora) }, extra || {}));
  assert.equal(av('08:00', 'Retira 02').situacao, 'ok');
  assert.equal(av('14:00', 'Retira 02').situacao, 'atencao');
  assert.equal(av('15:30', 'Retira 02').situacao, 'urgente');
  assert.equal(av('16:05', 'Retira 02').situacao, 'perdeu');
  assert.equal(av('16:05', 'Brasil').situacao, 'atencao', 'Brasil tem até 17h');
  assert.equal(av('17:01', 'Brasil').situacao, 'perdeu');
  const a = av('15:30', 'Retira 02');
  assert.equal(a.minutos, 30); assert.match(a.texto, /^Faltam 30 min para o corte das 16h/); assert.match(a.aviso, /^Pode não sair hoje: falta conferir e descer para a expedição\. Corte das 16h \(faltam 30 min\)\.$/);
  assert.match(av('16:05', 'Retira 02').texto, /^Passou do corte das 16h e ainda não saiu p\/ Expedição$/);
  // etapa parada acima do SLA sobe de "no prazo" para "atenção" mesmo com muito tempo
  const parada = RH.avaliarEtapa({ etapa: 'a_separar', desde: sp('03:00'), transportadora: 'Brasil', agora: sp('08:00') });
  assert.equal(parada.situacao, 'atencao'); assert.equal(parada.acimaDoSla, true); assert.match(parada.texto, /etapa parada acima do prazo/);
  // fim de semana: o corte só vale em dia útil
  assert.equal(RH.avaliarEtapa({ etapa: 'a_conferir', transportadora: 'Retira 02', agora: sp('15:00', '2026-11-28') }).situacao, 'fim_de_semana');
});

test('lista: só Cambuci não despachado e fora da Saída, escopo de hoje e do dia útil anterior, ordem por gravidade, sem regra só contada', () => {
  const orders = [
    ord({ pedido: '500001', pickEnd: '2026-12-01T12:00:00.000Z' }), // a conferir, Retira 02
    ord({ pedido: '500002', transportadora: 'Brasil', pickEnd: '2026-12-01T12:00:00.000Z', confEnd: '2026-12-01T13:00:00.000Z' }), // conferido, falta levar
    ord({ pedido: '500003', transportadora: 'TCS' }), ord({ pedido: '500004', transportadora: 'TCS' }), ord({ pedido: '500005', transportadora: 'Emergência' }),
    ord({ pedido: '500006', status: 'Enviado' }), ord({ pedido: '500007' }), // despachado; saiu p/ Expedição (abaixo)
    ord({ pedido: '500008', dt: '2026-11-20T03:00:00.000Z', dtLiberacaoHora: '2026-11-20T11:00:00.000Z' }), // antigo
    ord({ pedido: '500009', dt: '2026-11-30T03:00:00.000Z', dtLiberacaoHora: '2026-11-30T11:00:00.000Z', pickStart: '2026-11-30T12:00:00.000Z' }), // segunda: dia útil anterior, em separação
    null, { pedido: '500010', armazem: 'Cambuci' }
  ];
  const r = RH.calcular({ orders, saidas: new Map([['500007', '2026-12-01T14:00:00.000Z']]), nomeTransportadora: (o) => o.transportadora, agora: sp('16:10') });
  assert.equal(r.diaUtil, true);
  assert.deepEqual(r.itens.map((x) => [x.pedido, x.nivel]), [['500001', 'perdeu'], ['500009', 'perdeu'], ['500002', 'atencao']]);
  assert.equal(r.itens[0].causa, 'Separação registrada, falta conferir e descer para a expedição'); assert.equal(r.itens[1].causa, 'Em separação'); assert.equal(r.itens[2].causa, 'Ainda não desceu para a expedição (conferência registrada)');
  assert.equal(r.itens[0].minutos, -10); assert.equal(r.emRisco, 3);
  assert.equal(r.resumo.semRegra, 3); assert.equal(r.resumo.antigos, 1);
  assert.deepEqual(r.semRegra, [{ transportadora: 'TCS', total: 2 }, { transportadora: 'Emergência', total: 1 }]);
  assert.ok(!JSON.stringify(r.itens).includes('TCS'), 'transportadora sem regra não vira alarme');
  // fim de semana e lista vazia / lixo nunca dão erro
  assert.deepEqual(RH.calcular({ orders, agora: sp('10:00', '2026-11-28') }).itens, []);
  assert.equal(RH.calcular({ orders: null, agora: sp('10:00') }).emRisco, 0);
  assert.equal(RH.calcular().resumo.total, 0);
});

test('lista: mais de 60 pedidos em risco mostra os 60 mais urgentes e diz quantos ficaram de fora', () => {
  const orders = Array.from({ length: 75 }, (_, i) => ord({ pedido: String(600000 + i) }));
  const r = RH.calcular({ orders, nomeTransportadora: (o) => o.transportadora, agora: sp('16:30') });
  assert.equal(r.itens.length, RH.MAX_ITENS); assert.equal(r.maisItens, 15); assert.equal(r.emRisco, 75);
});

test('tela: sem HTML cru, tempo restante legível e ganchos nas páginas e no servidor', () => {
  const ui = ler('painel-extras-ui.js');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(ui));
  const win = { Central: { h: () => ({}), icone: () => ({}) } }; win.window = win;
  require('node:vm').runInNewContext(ui, win);
  const t = win.PainelExtras._teste;
  assert.equal(t.restante({ minutos: 40 }), 'faltam 40 min'); assert.equal(t.restante({ minutos: 125 }), 'faltam 2 h 05 min'); assert.equal(t.restante({ minutos: -25 }), 'passou há 25 min');
  assert.ok(ler('prioridades.html').includes('/painel-extras-ui.js'));
  const pri = ler('prioridades.js');
  for (const g of ["['risco'", 'PainelExtras.telaRisco()', 'PainelExtras.resumoBloqueios()', 'PainelExtras.faixas(ctxExtras)']) assert.ok(pri.includes(g), g);
  assert.ok(ler('server.js').includes('SERVABLE.add("painel-extras-ui.js")'));
});

async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-risco-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, cookie, cab) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}), ...(cab || {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: await r.json().catch(() => ({})), headers: r.headers };
  };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  return { dir, call, login, base, admin: await login({ password: process.env.APP_PASSWORD }), fechar: () => new Promise((r) => server.close(r)) };
}
const salvarCom = (call, admin) => (extra) => call('/api/save', Object.assign({ orders: [], items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: '2026-12-01', faturamento: [], entregaInfo: [], valores: [] }, extra), admin);

test('rota: permissões, resultado, cache compartilhado, ETag/304 e base sem os campos', async () => {
  const { call, login, admin, fechar, base } = await subir();
  try {
    const salvar = salvarCom(call, admin), AGORA = '?agora=' + encodeURIComponent('2026-12-01T19:10:00.000Z'); // 16h10 em Brasília
    assert.equal((await call('/api/risco-hoje' + AGORA)).status, 401);
    // base ainda vazia: resposta vazia, nunca erro
    const vazia = await call('/api/risco-hoje' + AGORA, null, admin);
    assert.equal(vazia.status, 200); assert.equal(vazia.data.semBase, true); assert.deepEqual(vazia.data.itens, []);
    const o = (extra) => Object.assign({ armazem: 'Cambuci', nome: 'CLIENTE', dt: '2026-12-01T03:00:00.000Z', dtLiberacaoHora: '2026-12-01T11:00:00.000Z', status: 'Pendente', qt: 3, itens: 1, transportadora: '5' }, extra);
    assert.equal((await salvar({ orders: [o({ pedido: '500001', nome: '<img src=x onerror=alert(1)>', pickEnd: '2026-12-01T12:00:00.000Z' }), o({ pedido: '500002', transportadora: '2', pickEnd: '2026-12-01T12:00:00.000Z', confEnd: '2026-12-01T13:00:00.000Z' }), o({ pedido: '500003', transportadora: '10085' }), o({ pedido: '500004', status: 'Enviado', nf: '1' })] })).status, 200);
    const r = await call('/api/risco-hoje' + AGORA, null, admin);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.itens.map((x) => [x.pedido, x.nivel, x.transportadora]), [['500001', 'perdeu', 'Retira 02'], ['500002', 'atencao', 'Brasil']]);
    assert.equal(r.data.itens[0].cliente, '<img src=x onerror=alert(1)>', 'texto hostil chega como texto; a tela usa textContent');
    assert.deepEqual(r.data.semRegra, [{ transportadora: 'TCS', total: 1 }]);
    assert.equal(r.data.saude.bases.find((b) => b.id === 'sf2').estado, 'nunca', 'base sem SF2: não inventa data');
    assert.equal(r.headers.get('cache-control'), 'private, no-cache');
    // cache: mesma resposta (mesmo minuto) e 304 com o ETag
    const etag = r.headers.get('etag'), de = await fetch(base + '/api/risco-hoje' + AGORA, { headers: { 'X-Sc9-App': '1', Cookie: admin, 'If-None-Match': etag } });
    assert.equal(de.status, 304); assert.equal((await de.text()), '');
    assert.equal((await call('/api/risco-hoje' + AGORA, null, admin)).data.geradoEm, r.data.geradoEm);
    // /api/saude-cargas é o mesmo cálculo
    assert.deepEqual((await call('/api/saude-cargas' + AGORA, null, admin)).data.bases.map((b) => b.id), ['sc9', 'sc5', 'sf2', 'entrega', 'saldo']);
    // permissões: geral e ocorrências leem; outros perfis não; a vendedora (link) não tem rota
    for (const [usuario, perfis, esperado] of [['qa_sem', ['transferencia'], 403], ['qa_geral', ['geral'], 200], ['qa_oc', ['ocorrencias'], 200]]) {
      assert.equal((await call('/api/usuarios', { acao: 'criar', usuario, nome: 'QA ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, admin)).status, 200);
      assert.equal((await call('/api/risco-hoje' + AGORA, null, await login({ usuario, password: 'senha-' + usuario + '-xyz' }))).status, esperado, usuario);
    }
    const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, admin)).data.token;
    assert.notEqual((await call('/api/vendedoras/risco-hoje?k=' + encodeURIComponent(k))).status, 200);
    // fim de semana: sem pedido em risco
    const sab = await call('/api/risco-hoje?agora=' + encodeURIComponent('2026-11-28T18:00:00.000Z'), null, admin);
    assert.equal(sab.data.diaUtil, false); assert.deepEqual(sab.data.itens, []);
    assert.match((await fetch(base + '/painel-extras-ui.js')).headers.get('content-type'), /javascript/);
  } finally { await fechar(); }
});
