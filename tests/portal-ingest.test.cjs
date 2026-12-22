// Painel do portal do estoque: recebimento autenticado por chave, status e reflexo no Monitor ao vivo (Cambuci).
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const { subir } = require("../scripts/medir-consumo/ambiente.cjs");
const { normalize, createIntegration } = require("../portal-integration.js");
const raiz = path.join(__dirname, "..");
const TOKEN = "a".repeat(64);
const painel = (agora = Date.now(), filial = "01") => ({
  lidoEm: new Date(agora).toISOString(), filial, armazem: "01", dataReferencia: null, filtroTransportadora: null, desatualizado: false, fonte: "teste",
  pedidos: [
    { pedido: "0123456", cliente: "Cliente A", codCliente: "A/01", transportadora: "Transp", itens: 2, unidades: 9, marcos: { liberado: agora - 3 * 3600000, iniSep: agora - 2 * 3600000 } },
    { pedido: "123457", cliente: "Cliente B", codCliente: "B/01", transportadora: "Transp", itens: 1, unidades: 4, marcos: { liberado: agora - 3 * 3600000, fimSep: agora - 3600000, fimConf: agora - 1800000 } },
  ],
  transportadoras: [{ cod: "2", nome: "Transp", abertos: 2, prontos: 1, expedidosHoje: 0 }],
});

test("normalize: só filial 01/armazém 01, sem duplicados, etapa pelos marcos", () => {
  const n = normalize(painel());
  assert.equal(n.orders.length, 2);
  assert.equal(n.orders.find((o) => o.pedido === "123456").portalEtapa, "em_separacao");
  assert.equal(n.orders.find((o) => o.pedido === "123457").portalEtapa, "aguardando_expedicao");
  assert.throws(() => normalize({ ...painel(), filial: "07" }));
  assert.throws(() => normalize(painel(Date.now(), "03"), Date.now(), "Cambuci"), "03 não vale para o Cambuci");
  assert.equal(normalize(painel(Date.now(), "03"), Date.now(), "Tambore").orders[0].armazem, "Tambore");
  const d = painel(); d.pedidos.push(d.pedidos[0]); assert.throws(() => normalize(d));
});

test("preserva a última leitura em erro, recusa leitura anterior e marca atrasada", async () => {
  const db = new Map(); let agora = Date.now();
  const api = createIntegration({ token: "x".repeat(32), now: () => agora, load: async (k) => db.get(k), save: async (k, v) => db.set(k, v) });
  const dados = painel(agora); await api.receive({ data: dados });
  assert.equal((await api.read()).status.stale, false);
  await api.receive({ type: "error", code: "session_expired" });
  assert.equal((await api.read()).snapshot.orders.length, 2);
  assert.equal((await api.read()).status.stale, true);
  await assert.rejects(api.receive({ data: painel(agora - 1000) }));
});

test("HTTP: sem chave 401; com chave grava; status exige login; Monitor do Cambuci usa o portal e o Tamboré não", async () => {
  const amb = await subir(raiz, { env: { PORTAL_INGEST_TOKEN: TOKEN } });
  try {
    const post = (corpo, token) => fetch(amb.base + "/api/portal/ingest", { method: "POST", headers: { "Content-Type": "application/json", "X-SC9-App": "1", ...(token ? { Authorization: "Bearer " + token } : {}) }, body: JSON.stringify(corpo) });
    assert.equal((await post({ type: "snapshot", data: painel() })).status, 401, "sem chave");
    assert.equal((await post({ type: "snapshot", data: painel() }, "b".repeat(64))).status, 401, "chave errada");
    assert.equal((await post({ type: "snapshot", data: { ...painel(), filial: "07" } }, TOKEN)).status, 400, "filial fora da lista");
    const semSessao = await fetch(amb.base + "/api/portal/status"); assert.ok([401, 403].includes(semSessao.status));
    const st0 = await amb.api("/api/portal/status", { cookie: amb.cookie });
    assert.equal(st0.status, 200); assert.equal(st0.dados.configured, true); assert.equal(st0.dados.connected, false);
    const ok = await post({ type: "snapshot", data: painel() }, TOKEN);
    assert.equal(ok.status, 200, JSON.stringify(await ok.json().catch(() => null)));
    const st = await amb.api("/api/portal/status", { cookie: amb.cookie });
    assert.equal(st.dados.connected, true); assert.equal(st.dados.pedidos, 2); assert.equal(st.dados.stale, false);
    // o Monitor do Cambuci passa a usar a leitura do portal (a base importada está vazia neste teste)
    const c = await amb.api("/api/dashboard", { cookie: amb.cookie });
    assert.equal(c.status, 200); assert.equal(c.dados.totalPedidos, 2); assert.equal(c.dados.portalIntegration.connected, true);
    const t0 = await amb.api("/api/dashboard?armazem=Tambore", { cookie: amb.cookie });
    assert.equal(t0.dados.totalPedidos, 0, "Tamboré só passa a ter dados com a leitura da filial 03");
    const outro = painel(Date.now(), "03"); outro.pedidos = outro.pedidos.slice(0, 1);
    const okTb = await post({ type: "snapshot", data: outro }, TOKEN); assert.equal(okTb.status, 200);
    assert.equal((await okTb.json()).local, "Tambore");
    const t = await amb.api("/api/dashboard?armazem=Tambore", { cookie: amb.cookie });
    assert.equal(t.dados.totalPedidos, 1); assert.equal(t.dados.armazem, "Tambore");
    const c2 = await amb.api("/api/dashboard", { cookie: amb.cookie }); assert.equal(c2.dados.totalPedidos, 2, "Cambuci não mudou");
    const st2 = await amb.api("/api/portal/status", { cookie: amb.cookie });
    assert.equal(st2.dados.pedidos, 2); assert.equal(st2.dados.tambore.pedidos, 1);
    // erro de sessão em um local só não apaga o outro
    assert.equal((await post({ type: "error", code: "session_expired", local: "03/01" }, TOKEN)).status, 200);
    const st3 = await amb.api("/api/portal/status", { cookie: amb.cookie });
    assert.equal(st3.dados.stale, false); assert.equal(st3.dados.tambore.stale, true); assert.equal(st3.dados.tambore.pedidos, 1);
  } finally { await amb.parar(); }
});

test("sem PORTAL_INGEST_TOKEN a integração fica desligada (401 e configured:false)", async () => {
  const amb = await subir(raiz);
  try {
    const r = await fetch(amb.base + "/api/portal/ingest", { method: "POST", headers: { "Content-Type": "application/json", "X-SC9-App": "1", Authorization: "Bearer " + TOKEN }, body: "{}" });
    assert.equal(r.status, 401);
    const st = await amb.api("/api/portal/status", { cookie: amb.cookie });
    assert.equal(st.dados.configured, false);
  } finally { await amb.parar(); }
});

test("coletor: pede cada local ao portal, não envia resposta de outro local e avisa erro com o local", async () => {
  const { cycle, LOCAIS } = require("../coletor-portal/collector.js");
  const enviados = [], pedidas = [];
  const send = async (url, init) => { enviados.push(JSON.parse(init.body)); return { ok: true, json: async () => ({ ok: true }) }; };
  const resposta = (dados, status = 200) => ({ status: () => status, ok: () => status < 400, json: async () => dados, dispose: async () => {} });
  const req = (dados, status) => ({ get: async (u) => { pedidas.push(u); return resposta(dados, status); } });
  const cb = LOCAIS[0], tb = LOCAIS[1];
  assert.equal((await cycle({ request: req(painel()), url: "https://x/api/portal/ingest", token: TOKEN, send, local: cb })).state, "sent");
  assert.equal((await cycle({ request: req(painel(Date.now(), "03")), url: "https://x/api/portal/ingest", token: TOKEN, send, local: tb })).state, "sent");
  assert.ok(pedidas[0].includes("filial=01&armazem=01") && pedidas[1].includes("filial=03&armazem=01"));
  // o portal devolveu o 01/01 quando se pediu o 03/01: vira erro, não vai como se fosse o Tamboré
  assert.equal((await cycle({ request: req(painel()), url: "https://x/api/portal/ingest", token: TOKEN, send, local: tb })).state, "invalid_payload");
  assert.deepEqual([enviados[2].type, enviados[2].local], ["error", "03/01"]);
  assert.equal((await cycle({ request: req({}, 401), url: "https://x/api/portal/ingest", token: TOKEN, send, local: tb })).state, "session_expired");
});
