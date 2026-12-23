// Monitor ao vivo: faixa de KPIs (Separadas/Conferidas/Expedidas de hoje, ontem até a mesma hora, funil, ritmo por hora).
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), vm = require("node:vm");
const { execFileSync } = require("node:child_process");
const raiz = path.join(__dirname, "..");
const Core = require("../monitor-kpis-core.js");
const Front = require("../monitor-kpis.js");
const { subir } = require("../scripts/medir-consumo/ambiente.cjs");

// ---------- cálculo (puro) ----------
const iso = (s) => s; // legibilidade: datas ISO com Z
const AGORA = Date.parse("2026-12-22T18:30:00Z"); // 15:30 em São Paulo
const novo = () => Core.criar("2026-12-22", AGORA);

test("limites do dia são os de São Paulo (UTC-3), não os do servidor", () => {
  assert.equal(new Date(Core.inicioDiaSP("2026-12-22")).toISOString(), "2026-12-22T03:00:00.000Z");
  assert.equal(new Date(Core.inicioDiaSP("2026-12-21")).toISOString(), "2026-12-21T03:00:00.000Z");
  assert.equal(Core.somaDias("2026-03-01", -1), "2026-02-28");
  const k = novo();
  assert.equal(k.horaAtual, 15);
  assert.equal(new Date(k.corteOntem).toISOString(), "2026-12-21T18:30:00.000Z", "ontem até a mesma hora = 15h30 de ontem em SP");
});

test("virada do dia: 02:59:59Z ainda é 23h de ontem; 03:00:00Z é 0h de hoje", () => {
  const k = novo();
  Core.marcar(k, Core.CONFERIDAS, "2026-12-22T02:59:59Z", 5);
  Core.marcar(k, Core.CONFERIDAS, "2026-12-22T03:00:00Z", 7);
  Core.marcar(k, Core.CONFERIDAS, "2026-12-22T14:30:00Z", 11); // 11h30 em SP
  const r = Core.resultado(k, null);
  assert.equal(r.conferidas.pecas, 18); assert.equal(r.conferidas.pedidos, 2);
  assert.equal(r.porHora.conferidas[0], 7); assert.equal(r.porHora.conferidas[11], 11);
  assert.equal(r.ontemPorHora.conferidas[23], 5, "23:59:59 de ontem em SP cai no balde 23 de ontem");
  assert.equal(r.conferidas.ontemTotal.pecas, 5);
  assert.equal(r.porHora.conferidas.length, 24);
});

test("resultado não depende do fuso do processo (UTC, Tóquio, Los Angeles)", () => {
  const script = `const C=require(${JSON.stringify(path.join(raiz, "monitor-kpis-core.js"))});const k=C.criar("2026-12-22",Date.parse("2026-12-22T18:30:00Z"));
    for(const [t,v] of [[0,"2026-12-22T02:59:59Z"],[0,"2026-12-22T03:00:00Z"],[1,"2026-12-22T14:30:00Z"],[2,"2026-12-21T12:00:00Z"],[1,"2026-12-23T02:59:59Z"],[1,"2026-12-23T03:00:00Z"]])C.marcar(k,t,v,10);
    process.stdout.write(JSON.stringify(C.resultado(k,null)));`;
  const saidas = ["UTC", "Asia/Tokyo", "America/Los_Angeles", "America/Sao_Paulo"].map((TZ) => execFileSync(process.execPath, ["-e", script], { env: { ...process.env, TZ } }).toString());
  assert.equal(new Set(saidas).size, 1);
  const r = JSON.parse(saidas[0]);
  assert.equal(r.separadas.pecas, 10, "só 03:00Z conta hoje; 02:59:59Z é ontem");
  assert.equal(r.conferidas.pecas, 20, "14:30Z e 2026-12-23T02:59:59Z (ainda hoje em SP); 03:00Z de amanhã fica de fora");
  assert.equal(r.expedidas.pecas, 0); assert.equal(r.expedidas.ontemTotal.pecas, 10);
});

test("ontem até a mesma hora: minuto a minuto, só o que aconteceu até 15h30 de ontem", () => {
  const k = novo();
  Core.marcar(k, Core.SEPARADAS, "2026-12-21T13:00:00Z", 4);  // 10h ontem: dentro
  Core.marcar(k, Core.SEPARADAS, "2026-12-21T18:29:59Z", 6);  // 15h29m59 ontem: dentro
  Core.marcar(k, Core.SEPARADAS, "2026-12-21T18:30:01Z", 100); // depois do corte: só no total
  Core.marcar(k, Core.SEPARADAS, "2026-12-20T12:00:00Z", 999); // anteontem: fora
  const r = Core.resultado(k, null);
  assert.deepEqual(r.separadas.ontemAteAgora, { pecas: 10, pedidos: 2 });
  assert.deepEqual(r.separadas.ontemTotal, { pecas: 110, pedidos: 3 });
  assert.equal(r.ontemFonte.separadas, "pedidos");
  assert.equal(r.conferidas.ontemAteAgora, null, "sem nada de ontem e sem histórico: não inventa zero");
  assert.equal(r.ontemFonte.conferidas, null);
});

test("ontem pelo histórico por hora quando os pedidos de ontem já não vêm (portal): horas cheias + fração da hora atual", () => {
  const k = novo();
  const p = new Array(24).fill(0), d = new Array(24).fill(0);
  p[8] = 100; p[14] = 50; p[15] = 60; p[20] = 500; d[8] = 10; d[14] = 5; d[15] = 6; d[20] = 50;
  const hist = { k: { p: { s: p, c: new Array(24).fill(0), e: new Array(24).fill(0) }, d: { s: d, c: new Array(24).fill(0), e: new Array(24).fill(0) } } };
  const r = Core.resultado(k, hist);
  assert.deepEqual(r.separadas.ontemAteAgora, { pecas: 100 + 50 + 30, pedidos: 10 + 5 + 3 }, "15h30: metade da hora 15");
  assert.deepEqual(r.separadas.ontemTotal, { pecas: 710, pedidos: 71 });
  assert.equal(r.ontemFonte.separadas, "historico");
  assert.deepEqual(r.ontemPorHora.separadas, p);
  // se os pedidos trazem MAIS que o histórico, vale o dos pedidos (as duas fontes são limites inferiores)
  Core.marcar(k, Core.SEPARADAS, "2026-12-21T13:00:00Z", 5000);
  const r2 = Core.resultado(k, hist);
  assert.equal(r2.ontemFonte.separadas, "pedidos"); assert.equal(r2.separadas.ontemAteAgora.pecas, 5000);
});

test("histórico antigo (só totais, sem por hora): só 'ontem total', sem 'até a mesma hora'", () => {
  const r = Core.resultado(novo(), { pedidosHoje: 40, pecasHoje: 900, pecasExpedidasHoje: 700 });
  assert.equal(r.conferidas.ontemAteAgora, null); assert.deepEqual(r.conferidas.ontemTotal, { pecas: 900, pedidos: 40 });
  assert.deepEqual(r.expedidas.ontemTotal, { pecas: 700, pedidos: null });
  assert.equal(r.separadas.ontemTotal, null); assert.equal(r.ontemFonte.conferidas, "historico-total");
});

test("funil: etapas viram pendentes; expedido só entra se foi hoje", () => {
  const k = novo();
  const f = (etapa, qt, hoje) => Core.funil(k, etapa, qt, hoje);
  f("a_separar", 3); f("a_separar", 2); f("em_separacao", 4); f("a_conferir", 5);
  f("aguardando_expedicao", 1); f("aguardando_faturamento", 2); f("aguardando_coleta", 3);
  f("expedido", 10, true); f("expedido", 99, false); f("etapa_desconhecida", 7);
  const { funil } = Core.resultado(k, null);
  assert.deepEqual({ ...funil, pecas: undefined }, { liberadas: 8, aSeparar: 2, emSeparacao: 1, aConferir: 1, aguardandoExpedicao: 3, expedidas: 1, pecas: undefined });
  assert.equal(funil.pecas.liberadas, 5 + 4 + 5 + 6 + 10); assert.equal(funil.pecas.aguardandoExpedicao, 6);
  const passos = Front.passosFunil(funil);
  assert.deepEqual(passos.map((p) => p.valor), [8, 5, 4, 1], "separadas = liberadas - a separar - em separação; conferidas = separadas - a conferir");
  assert.deepEqual(passos.map((p) => p.pendentes), [null, 3, 1, 3]);
});

// ---------- servidor (integração, relógio fixo 15h30 de SP, em fusos diferentes do processo) ----------
const FAKE_NOW = "2026-12-22T18:30:00Z";
const hhmm = (dia, hm) => Date.parse(`${dia}T${hm}:00-03:00`);
const HOJE = "2026-12-22", ONTEM = "2026-12-21";
const TOKEN = "t".repeat(48);
const envServidor = (TZ) => ({ TZ, FAKE_NOW, NODE_OPTIONS: "--require=" + path.join(__dirname, "monitor-kpis-relogio.cjs"), PORTAL_INGEST_TOKEN: TOKEN });
function pedidoPortal(n, qt, marcos) { return { pedido: String(n), cliente: "CLIENTE " + n, codCliente: "C1/01", transportadora: "BRASIL", itens: 1, unidades: qt, etapa: 1, marcos: { liberado: hhmm(HOJE, "00:05"), ...marcos } }; }
async function portal(amb, filial, pedidos) {
  const corpo = { type: "snapshot", data: { lidoEm: new Date(Date.parse(FAKE_NOW) - 5000).toISOString(), filial, armazem: "01", dataReferencia: null, filtroTransportadora: null, desatualizado: false, fonte: "teste", transportadoras: [], pedidos } };
  const r = await amb.api("/api/portal/ingest", { corpo, headers: { Authorization: "Bearer " + TOKEN } });
  assert.equal(r.status, 200, JSON.stringify(r.dados));
}
const dash = async (amb, arm = "") => { const r = await amb.api("/api/dashboard" + arm, { cookie: amb.cookie }); assert.equal(r.status, 200); return r.dados; };

const PEDIDOS_PORTAL = () => [
  pedidoPortal(5001, 10, { iniSep: hhmm(HOJE, "08:50"), fimSep: hhmm(HOJE, "09:10"), iniConf: hhmm(HOJE, "09:15"), fimConf: hhmm(HOJE, "10:20"), nf: hhmm(HOJE, "10:40"), expedido: hhmm(HOJE, "11:00") }),
  pedidoPortal(5002, 20, { iniSep: hhmm(HOJE, "09:00"), fimSep: hhmm(HOJE, "09:40"), iniConf: hhmm(HOJE, "09:50") }),
  pedidoPortal(5003, 5, { liberado: hhmm(ONTEM, "07:00"), iniSep: hhmm(ONTEM, "07:30"), fimSep: hhmm(ONTEM, "08:00"), fimConf: hhmm(ONTEM, "09:00"), nf: hhmm(ONTEM, "09:30"), expedido: hhmm(ONTEM, "10:00") }),
  pedidoPortal(5004, 7, { liberado: hhmm(ONTEM, "20:00"), iniSep: hhmm(ONTEM, "21:30"), fimSep: hhmm(ONTEM, "22:00") }), // depois das 15h30 de ontem
  pedidoPortal(5005, 3, {}),
  pedidoPortal(5006, 4, { iniSep: hhmm(HOJE, "13:00") }),
  pedidoPortal(5007, 6, { iniSep: hhmm(HOJE, "11:30"), fimSep: hhmm(HOJE, "12:00"), fimConf: hhmm(HOJE, "12:30"), nf: hhmm(HOJE, "13:00") }),
  pedidoPortal(5008, 9, { liberado: hhmm(ONTEM, "05:00"), fimSep: hhmm(HOJE, "00:30") }), // virou o dia: separado às 00h30 de hoje
];

for (const TZ of ["UTC", "Asia/Tokyo"]) {
  test(`/api/dashboard (portal, Cambuci) calcula kpis em horário de SP com o servidor em ${TZ}`, async () => {
    const amb = await subir(raiz, { env: envServidor(TZ) });
    try {
      await portal(amb, "01", PEDIDOS_PORTAL());
      const d = await dash(amb), k = d.kpis;
      assert.equal(k.dia, HOJE); assert.equal(k.ontemDia, ONTEM); assert.equal(k.horaAtual, 15);
      assert.deepEqual([k.separadas.pecas, k.separadas.pedidos], [45, 4]);
      assert.deepEqual([k.conferidas.pecas, k.conferidas.pedidos], [16, 2]);
      assert.deepEqual([k.expedidas.pecas, k.expedidas.pedidos], [10, 1]);
      assert.equal(k.conferidas.pecas, d.pecasHoje, "mesma conta do 'peças conferidas hoje' que já existia");
      assert.equal(k.conferidas.pedidos, d.pedidosHoje);
      assert.equal(k.expedidas.pecas, d.pecasExpedidasHoje);
      assert.deepEqual(k.separadas.ontemAteAgora, { pecas: 5, pedidos: 1 });
      assert.deepEqual(k.separadas.ontemTotal, { pecas: 12, pedidos: 2 });
      assert.deepEqual(k.conferidas.ontemAteAgora, { pecas: 5, pedidos: 1 });
      assert.deepEqual(k.expedidas.ontemAteAgora, { pecas: 5, pedidos: 1 });
      assert.equal(k.porHora.separadas[0], 9, "00h30 de SP é a hora 0 (e não 3h da manhã de UTC)");
      assert.equal(k.porHora.separadas[9], 30); assert.equal(k.porHora.separadas[12], 6);
      assert.equal(k.porHora.conferidas[10], 10); assert.equal(k.porHora.conferidas[12], 6); assert.equal(k.porHora.expedidas[11], 10);
      assert.equal(k.porHoraPedidos.separadas[9], 2);
      assert.equal(k.ontemPorHora.separadas[8], 5); assert.equal(k.ontemPorHora.separadas[22], 7);
      assert.equal(k.porHora.separadas.reduce((a, b) => a + b, 0), k.separadas.pecas, "o por hora fecha com o total");
      assert.deepEqual({ ...k.funil, pecas: undefined }, { liberadas: 7, aSeparar: 1, emSeparacao: 1, aConferir: 3, aguardandoExpedicao: 1, expedidas: 1, pecas: undefined });
      assert.deepEqual(k.funil.pecas, { liberadas: 59, aSeparar: 3, emSeparacao: 4, aConferir: 36, aguardandoExpedicao: 6, expedidas: 10 });
      assert.equal(d.portalIntegration.connected, true);
    } finally { await amb.parar(); }
  });
}

test("Tamboré (sem portal, base importada) e Cambuci são calculados separados, e a faixa não vaza histórico por hora", async () => {
  const amb = await subir(raiz, { env: envServidor("UTC") });
  try {
    const ord = (pedido, armazem, qt, e) => ({ pedido, armazem, nome: "C " + pedido, cliente: "1", qt, itens: 1, status: "Pendente", dt: new Date(hhmm(HOJE, "06:00")).toISOString(), dtLiberacaoHora: new Date(hhmm(HOJE, "06:00")).toISOString(), transportadora: "2", ...e });
    const t = (dia, hm) => new Date(hhmm(dia, hm)).toISOString();
    const snap = { orders: [
      ord("00007001", "Tambore", 10, { pickStart: t(HOJE, "07:00"), pickEnd: t(HOJE, "08:10"), confEnd: t(HOJE, "09:30") }),
      ord("00007002", "Tambore", 4, { pickStart: t(HOJE, "07:00"), pickEnd: t(HOJE, "14:10") }),
      ord("00007003", "Tambore", 8, { pickStart: t(ONTEM, "07:00"), pickEnd: t(ONTEM, "08:10"), confEnd: t(ONTEM, "13:00") }),
      ord("00007004", "Tambore", 2, {}),
      ord("00008001", "Cambuci", 50, { pickStart: t(HOJE, "07:00"), pickEnd: t(HOJE, "08:10"), confEnd: t(HOJE, "09:30") }),
    ], items: [], itemNames: [], warehousesPresent: ["Cambuci", "Tambore"], cutoff: HOJE, entregaPresent: false, entregaCounts: [], entregaInfo: [], saldoPorLote: [], sc5PorPedido: [], valores: [], faturamento: [], savedAt: Date.parse(FAKE_NOW) };
    const r = await amb.api("/api/save", { corpo: snap, cookie: amb.cookie, gzip: true });
    assert.equal(r.status, 200, JSON.stringify(r.dados).slice(0, 300));
    const tb = await dash(amb, "?armazem=Tambore"), cb = await dash(amb);
    assert.deepEqual([tb.kpis.separadas.pecas, tb.kpis.separadas.pedidos], [14, 2]);
    assert.deepEqual([tb.kpis.conferidas.pecas, tb.kpis.conferidas.pedidos], [10, 1]);
    assert.deepEqual([cb.kpis.separadas.pecas, cb.kpis.conferidas.pecas], [50, 50], "Cambuci só com os pedidos dele");
    assert.deepEqual(tb.kpis.separadas.ontemAteAgora, { pecas: 8, pedidos: 1 });
    assert.deepEqual(tb.kpis.conferidas.ontemAteAgora, { pecas: 8, pedidos: 1 });
    assert.deepEqual([tb.kpis.expedidas.pecas, tb.kpis.expedidas.ontemAteAgora, tb.kpis.ontemFonte.expedidas], [0, null, null], "base importada sem bipe: sem marco de expedição, não inventa");
    assert.deepEqual({ ...tb.kpis.funil, pecas: undefined }, { liberadas: 4, aSeparar: 1, emSeparacao: 0, aConferir: 1, aguardandoExpedicao: 2, expedidas: 0, pecas: undefined }, "conferidos sem NF/bipe (hoje e ontem) aguardam a expedição");
    assert.equal(tb.armazem, "Tambore"); assert.equal(tb.portalIntegration.connected, false, "o Tamboré ainda não tem leitura do portal: usa a base importada");
    // o histórico gravado guarda o por hora só de hoje/ontem e o que vai ao navegador não repete esse por hora
    for (const dados of [tb, cb]) for (const v of Object.values(dados.historico)) assert.equal(v.k, undefined);
    const gravado = JSON.parse(amb.fake.objetos.get("dashboard-historico-tambore.json").toString());
    assert.equal(gravado.dias[HOJE].k.p.s.length, 24); assert.equal(gravado.dias[HOJE].k.p.s[8], 10); assert.equal(gravado.dias[HOJE].k.p.s[14], 4);
    assert.equal(gravado.dias[HOJE].k.p.c[9], 10);
    assert.ok(JSON.stringify(gravado).length < 4000, "poucos bytes no histórico");
  } finally { await amb.parar(); }
});

test("ontem até a mesma hora vem do histórico por hora quando os pedidos de ontem não estão mais na leitura; histórico antigo é podado", async () => {
  const p = new Array(24).fill(0), d = new Array(24).fill(0); p[8] = 100; p[14] = 50; p[15] = 60; p[20] = 500; d[8] = 10; d[14] = 5; d[15] = 6; d[20] = 50;
  const z = new Array(24).fill(0);
  const hist = { dias: {
    "2026-12-19": { pedidosHoje: 1, pecasHoje: 1, pecasExpedidasHoje: 0, atualizacoes: 1, k: { p: { s: p, c: z, e: z }, d: { s: d, c: z, e: z } } },
    [ONTEM]: { pedidosHoje: 3, pecasHoje: 30, pecasExpedidasHoje: 0, atualizacoes: 1, k: { p: { s: p, c: z, e: z }, d: { s: d, c: z, e: z } } },
  } };
  const amb = await subir(raiz, { env: envServidor("UTC"), antes: (fake) => fake.guardar("dashboard-historico.json", Buffer.from(JSON.stringify(hist))) });
  try {
    await portal(amb, "01", [pedidoPortal(5101, 10, { fimSep: hhmm(HOJE, "09:10") })]);
    const k = (await dash(amb)).kpis;
    assert.deepEqual(k.separadas.ontemAteAgora, { pecas: 180, pedidos: 18 });
    assert.deepEqual(k.separadas.ontemTotal, { pecas: 710, pedidos: 71 });
    assert.equal(k.ontemFonte.separadas, "historico");
    assert.equal(k.separadas.pecas, 10);
    const gravado = JSON.parse(amb.fake.objetos.get("dashboard-historico.json").toString());
    assert.equal(gravado.dias["2026-12-19"].k, undefined, "só hoje e ontem guardam o por hora");
    assert.ok(gravado.dias[ONTEM].k && gravado.dias[HOJE].k);
  } finally { await amb.parar(); }
});

test("portal desatualizado: a faixa recebe o aviso e o histórico do dia não é regravado", async () => {
  const amb = await subir(raiz, { env: { ...envServidor("UTC"), PORTAL_STALE_MS: "1" } });
  try {
    const corpo = { type: "snapshot", data: { lidoEm: new Date(Date.parse(FAKE_NOW) - 600000).toISOString(), filial: "01", armazem: "01", dataReferencia: null, filtroTransportadora: null, desatualizado: true, fonte: "teste", transportadoras: [], pedidos: [pedidoPortal(5201, 10, { fimSep: hhmm(HOJE, "09:10") })] } };
    const r = await amb.api("/api/portal/ingest", { corpo, headers: { Authorization: "Bearer " + TOKEN } });
    assert.equal(r.status, 200);
    const d = await dash(amb);
    assert.equal(d.portalIntegration.stale, true); assert.equal(d.kpis.separadas.pecas, 10);
    assert.equal(amb.fake.objetos.has("dashboard-historico.json"), false, "leitura desatualizada não grava histórico");
    assert.match(Front.render({ dados: d, agora: Date.parse(FAKE_NOW) }), /Portal desatualizado há 10 min/);
  } finally { await amb.parar(); }
});

test("sem base nenhuma: kpis nulo e a resposta continua válida", async () => {
  const amb = await subir(raiz, { env: envServidor("UTC") });
  try {
    const d = await dash(amb);
    assert.equal(d.kpis, null); assert.equal(d.savedAt, null);
    assert.match(Front.render({ dados: d }), /Aguardando a primeira base SC9/);
  } finally { await amb.parar(); }
});

// ---------- front ----------
test("delta: seta e % pt-BR, variação pequena sem alarme, ontem zero e sem dado", () => {
  const D = Front.delta;
  assert.deepEqual(D(112, 100), { dir: "up", rotulo: "+12%", seta: "\u25B2" });
  assert.deepEqual(D(95, 100), { dir: "down", rotulo: "\u22125,0%", seta: "\u25BC" });
  assert.equal(D(102, 100).dir, "flat"); assert.equal(D(102, 100).rotulo, "+2,0%");
  assert.equal(D(100.4, 100).rotulo, "igual");
  assert.equal(D(5, 0).rotulo, "novo"); assert.equal(D(0, 0).rotulo, "igual");
  assert.equal(D(5, null).dir, "na"); assert.equal(D(5, undefined).rotulo, "sem dado de ontem");
});
test("janela do mini-gráfico: expediente até 19h no mínimo, e abre antes das 6h se houve movimento", () => {
  const z = () => new Array(24).fill(0);
  assert.deepEqual(Front.janela(z(), z(), 15), { ini: 6, fim: 19 });
  const h = z(); h[3] = 4; h[22] = 1;
  assert.deepEqual(Front.janela(h, z(), 15), { ini: 3, fim: 22 });
  assert.deepEqual(Front.janela(z(), z(), 2), { ini: 2, fim: 19 });
});
const kpisModelo = () => ({ dia: HOJE, ontemDia: ONTEM, agora: Date.parse(FAKE_NOW), horaAtual: 15, ontemFonte: { separadas: "pedidos", conferidas: "pedidos", expedidas: "pedidos" },
  separadas: { pecas: 1100, pedidos: 27, ontemAteAgora: { pecas: 1000, pedidos: 30 }, ontemTotal: { pecas: 1400, pedidos: 36 } },
  conferidas: { pecas: 900, pedidos: 24, ontemAteAgora: null, ontemTotal: { pecas: 1200, pedidos: 30 } },
  expedidas: { pecas: 500, pedidos: 12, ontemAteAgora: { pecas: 600, pedidos: 14 }, ontemTotal: null },
  porHora: { separadas: Array.from({ length: 24 }, (_, i) => (i >= 7 && i <= 15 ? 100 : 0)), conferidas: new Array(24).fill(0), expedidas: new Array(24).fill(0) },
  ontemPorHora: { separadas: new Array(24).fill(0), conferidas: new Array(24).fill(0), expedidas: new Array(24).fill(0) },
  funil: { liberadas: 100, aSeparar: 10, emSeparacao: 10, aConferir: 20, aguardandoExpedicao: 30, expedidas: 30, pecas: { liberadas: 4000, aSeparar: 400, emSeparacao: 400, aConferir: 800, aguardandoExpedicao: 1200, expedidas: 1200 } } });
const dadosModelo = (extra) => ({ armazem: "Cambuci", savedAt: "x", atualizadoEm: FAKE_NOW, kpis: kpisModelo(), sla: { separarEstourado: 5, conferirEstourado: 0, expedicaoEstourado: 2, faturarEstourado: 0 }, atrasados: 0, portalIntegration: { configured: true, connected: true, stale: false, lidoEm: FAKE_NOW }, ...extra });
test("render: números, comparação, funil, alertas secundários e fonte dos dados", () => {
  const h = Front.render({ dados: dadosModelo(), agora: Date.parse(FAKE_NOW) });
  assert.match(h, /Separadas[\s\S]*1\.100/); assert.match(h, /27<\/strong> pedidos/);
  assert.match(h, /ontem até 15h30: <b>1\.000<\/b> peças/);
  assert.match(h, /\u25B2<\/span> \+10%/, "separadas +10% sobre ontem até agora");
  assert.match(h, /sem dado de ontem|Ontem \(dia todo\): <b>1\.200<\/b>/, "conferidas sem 'até agora': mostra o total de ontem");
  assert.match(h, /Funil do dia/); assert.match(h, /<b>20<\/b> pendentes/);
  assert.match(h, /<b>5<\/b> na separação/); assert.ok(!/na conferência/.test(h), "alerta zerado não aparece");
  assert.match(h, /Portal ao vivo/); assert.ok(!/desatualizado/.test(h));
  assert.match(h, /role="img" aria-label="Ritmo por hora, em peças: maior volume às 07h/);
});
test("render: estados carregando, erro, vazio, portal desatualizado, falha com dado antigo, Tamboré sem portal", () => {
  assert.match(Front.render({ dados: null }), /aria-busy="true"/);
  assert.match(Front.render({ dados: null, erro: "Sem conexão com o servidor." }), /role="alert"[\s\S]*Tentar de novo/);
  assert.match(Front.render({ dados: { armazem: "Tambore", savedAt: null, kpis: null } }), /Aguardando a primeira base SC9 deste armazém/);
  const velho = Front.render({ dados: dadosModelo({ portalIntegration: { configured: true, connected: true, stale: true, lidoEm: new Date(Date.parse(FAKE_NOW) - 3 * 3600000 - 5 * 60000).toISOString() } }), agora: Date.parse(FAKE_NOW) });
  assert.match(velho, /Portal desatualizado há 3 h 5 min/); assert.match(velho, /desatualizado/); assert.match(velho, /podem estar atrasados/);
  assert.match(Front.render({ dados: dadosModelo(), erro: "Servidor respondeu 500.", agora: Date.parse(FAKE_NOW) }), /Falha ao atualizar · mantendo a consulta das 15:30/);
  const tb = Front.render({ dados: dadosModelo({ armazem: "Tambore", portalIntegration: { configured: true, connected: false, stale: true }, kpis: { ...kpisModelo(), expedidas: { pecas: 0, pedidos: 0, ontemAteAgora: null, ontemTotal: null }, ontemFonte: { separadas: "pedidos", conferidas: "pedidos", expedidas: null } } }), agora: Date.parse(FAKE_NOW) });
  assert.match(tb, /Tamboré/); assert.match(tb, /Base SC9 importada · portal ainda sem leitura/); assert.match(tb, /só marca expedição pelo bipe/); assert.ok(!/desatualizado/.test(tb));
  assert.match(Front.render({ dados: dadosModelo({ sla: { separarEstourado: 0, conferirEstourado: 0, expedicaoEstourado: 0, faturarEstourado: 0 } }) }), /Nenhum pedido acima do prazo/);
});
test("render escapa texto e a variante de TV usa o mesmo dado", () => {
  assert.ok(!/<script/.test(Front.render({ dados: null, erro: "<script>alert(1)</script>" })));
  const tv = Front.renderTV({ dados: dadosModelo(), agora: Date.parse(FAKE_NOW) }, true);
  assert.match(tv, /sc9k tv escuro/); assert.match(tv, /1\.100/); assert.match(tv, /<b>100<\/b> liberadas/);
});

// ---------- Logística e Análise ----------
const transp = (nome, o) => ({ nome, total: 100, liberadosHoje: 10, aSeparar: 0, emSeparacaoOuConferencia: 0, aguardandoFaturamento: 0, aguardandoColeta: 0, expedidoHoje: 0, atrasados: 0, pecasPendentes: 0, pecasExpedidas: 0, etapas: {}, pendentes: 0, ...o });
const dadosCompletos = () => dadosModelo({
  porTransp: [
    transp("Brasil", { aSeparar: 10, emSeparacaoOuConferencia: 5, aguardandoFaturamento: 20, aguardandoColeta: 8, expedidoHoje: 30, atrasados: 3, pecasPendentes: 900, pendentes: 43 }),
    transp("São Paulo", { aSeparar: 1, aguardandoColeta: 2, expedidoHoje: 4, pecasPendentes: 50, pendentes: 3 }),
    transp("Retira 01", { aguardandoFaturamento: 7, pecasPendentes: 120, pendentes: 7 }),
    transp("Parada", { pendentes: 0, expedidoHoje: 0 }),
  ],
  porTurno: {}, rankingEtapas: [{ etapa: "a_separar", label: "A separar", medioMs: 7 * 3600000, pedidos: 10 }, { etapa: "a_conferir", label: "A conferir", medioMs: 54 * 60000, pedidos: 4 }],
  sla: { separarHoras: 4, conferirHoras: 2, expedicaoHoras: 1, faturarHoras: 3, separarEstourado: 5, conferirEstourado: 0, expedicaoEstourado: 2, faturarEstourado: 0 },
});
test("próximo corte em horário de SP: antes, depois, sexta de São Paulo, fim de semana, sem cadastro", () => {
  const pc = Front.proximoCorte;
  const seg1030 = Date.parse("2026-12-21T13:30:00Z"); // segunda 10h30 em SP
  assert.deepEqual(pc("Brasil", seg1030), { tipo: "hoje", faltamMin: 150, hm: "13:00" });
  assert.deepEqual(pc("Retira 02", Date.parse("2026-12-21T16:00:00Z")), { tipo: "encerrado", hm: "13:00" });
  assert.equal(pc("São Paulo", Date.parse("2026-12-21T18:00:00Z")).hm, "16:00");
  const sex1430 = Date.parse("2026-12-25T17:30:00Z");
  assert.deepEqual(pc("São Paulo", sex1430), { tipo: "hoje", faltamMin: 30, hm: "15:00" }, "na sexta o corte de São Paulo é 15h");
  assert.equal(pc("São Paulo", Date.parse("2026-12-26T15:00:00Z")).texto, "segunda 16:00");
  assert.deepEqual(pc("TCS", seg1030), { tipo: "sem" });
  // 02:30Z de terça ainda é segunda à noite em SP (e não terça): depois do corte
  assert.equal(pc("Brasil", Date.parse("2026-12-22T02:30:00Z")).tipo, "encerrado");
});
test("resultado por turno soma as horas certas (noite = 22h às 6h, atravessa a meia-noite)", () => {
  const k = kpisModelo(); k.porHora.separadas = new Array(24).fill(0); k.porHoraPedidos = { separadas: new Array(24).fill(0), conferidas: new Array(24).fill(0), expedidas: new Array(24).fill(0) };
  k.porHora.separadas[0] = 5; k.porHora.separadas[5] = 7; k.porHora.separadas[6] = 11; k.porHora.separadas[13] = 13; k.porHora.separadas[14] = 17; k.porHora.separadas[23] = 19; k.porHoraPedidos.separadas[0] = 1; k.porHoraPedidos.separadas[14] = 2;
  const t = Front.porTurno({ ...k, horaAtual: 15 });
  assert.deepEqual(t.map((x) => x.separadas.pecas), [11 + 13, 17, 5 + 7 + 19]);
  assert.deepEqual(t.map((x) => x.separadas.pedidos), [0, 2, 1]);
  assert.deepEqual(t.map((x) => x.atual), [false, true, false]);
});
test("render: Logística por transportadora (sem as paradas), totais e corte; Análise com gráficos próprios", () => {
  const agora = Date.parse("2026-12-21T13:30:00Z"); // segunda 10h30 em SP
  const h = Front.render({ dados: dadosCompletos(), agora });
  assert.match(h, /<details class="sc9k-sec" data-sec="logistica" open>/); assert.match(h, /<details class="sc9k-sec" data-sec="analise">/, "Análise começa recolhida");
  assert.match(h, /53 pedidos abertos · 10 prontos para coleta · 34 expedidos hoje/);
  assert.match(h, /<th scope="row">Brasil<\/th>[\s\S]*<b>43<\/b>/); assert.ok(!/<th scope="row">Parada<\/th>/.test(h), "transportadora sem nada aberto nem expedido hoje fica de fora");
  assert.match(h, /<span><b>13:00<\/b> · faltam 2 h 30 min<\/span><small>15 ainda na separação\/conferência<\/small>/);
  assert.match(h, /sem horário cadastrado/); assert.match(h, /<span class="atr">3<\/span>/);
  assert.match(h, /Resultado por turno, hoje/);
  assert.match(h, /<svg viewBox="0 0 320 132"/); assert.equal((h.match(/class="sc9k-svg"/g) || []).length, 3);
  assert.match(h, /Funil de pedidos/); assert.match(h, /Ranking de transportadoras/); assert.match(h, /Tempo de espera por etapa/);
  assert.match(h, /<b>7 h 00 min<\/b><small>limite 4 h<\/small>/); assert.match(h, /class="acima"/, "7 h acima do limite de 4 h; 54 min abaixo de 2 h");
  assert.equal((h.match(/class="acima"/g) || []).length, 1);
  const fechada = Front.render({ dados: dadosCompletos(), agora, abertas: { logistica: false, analise: true } });
  assert.match(fechada, /data-sec="logistica">/); assert.match(fechada, /data-sec="analise" open>/);
  // sem nenhuma transportadora: mensagem, sem tabela
  assert.match(Front.render({ dados: dadosModelo({ porTransp: [] }), agora }), /Nenhum pedido aberto nem expedido hoje por transportadora/);
});

// ---------- navegador (DOM de mentira) ----------
function navegador({ oculto = false } = {}) {
  const timers = [], tl = { querySelector: () => ({ textContent: "Cambuci" }), after(n) { tl.depois = n; n.previousElementSibling = tl; } };
  const el = () => ({ _h: "", set innerHTML(v) { this._h = v; }, get innerHTML() { return this._h; }, addEventListener() {}, remove() { this.removido = true; }, previousElementSibling: null, id: "" });
  const respostas = []; let fetchChamadas = 0;
  const documento = { hidden: oculto, body: {}, head: { appendChild() {} }, createElement: () => el(), addEventListener() {}, querySelector: (s) => (s.includes("tablist") ? tl : null), querySelectorAll: () => [] };
  const janela = { document: documento, localStorage: { getItem: () => null }, AbortSignal: { timeout: () => undefined } };
  janela.fetch = async (url) => { fetchChamadas++; const r = respostas.shift() || { status: 200, ok: true, json: async () => ({}) }; r.clone = () => r; return r; };
  const ctx = vm.createContext({ ...janela, window: janela, setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; }, clearTimeout() {}, requestAnimationFrame: (f) => { f(); return 1; }, MutationObserver: class { observe() {} }, Intl, Date, Promise, matchMedia: () => ({ matches: false }), AbortSignal: { timeout: () => undefined } });
  ctx.window = ctx; ctx.document = documento; ctx.globalThis = ctx;
  vm.runInContext(fs.readFileSync(path.join(raiz, "monitor-kpis.js"), "utf8"), ctx);
  return { ctx, tl, timers, respostas, fetchChamadas: () => fetchChamadas, documento };
}
test("navegador: escuta o fetch do Monitor sem consulta própria e desenha a faixa; aba oculta não agenda nada", async () => {
  const n = navegador();
  const corpo = dadosModelo();
  n.respostas.push({ status: 200, ok: true, json: async () => corpo });
  await n.ctx.fetch("/api/dashboard");
  await new Promise((r) => setImmediate(r));
  assert.equal(n.fetchChamadas(), 1, "só a consulta do próprio Monitor");
  assert.match(n.tl.depois.innerHTML, /1\.100/);
  assert.equal(n.timers.length, 1); assert.equal(n.timers[0].ms, 30000, "um ciclo de 30 s para atualizar o 'há N min' (sem buscar enquanto o Monitor traz dados)");
  const o = navegador({ oculto: true });
  assert.equal(o.timers.length, 0, "aba oculta: nenhum timer");
  const sem = navegador(); sem.respostas.push({ status: 403, ok: false, json: async () => ({}) });
  await sem.ctx.fetch("/api/dashboard"); await new Promise((r) => setImmediate(r));
  assert.equal(sem.tl.depois.removido, true, "sem permissão (403): a faixa some");
});
test("monitor-kpis.js é servido e carregado depois do bundle, sem tocar o bundle", () => {
  const server = fs.readFileSync(path.join(raiz, "server.js"), "utf8"), index = fs.readFileSync(path.join(raiz, "index.html"), "utf8");
  assert.match(server, /const SERVABLE = new Set\(\[[^\]]*"monitor-kpis\.js"/);
  assert.ok(!/SERVABLE[^;]*monitor-kpis-core/.test(server), "o módulo de cálculo é só do servidor");
  assert.match(index, /<script src="\/monitor-kpis\.js" defer><\/script>/);
});
