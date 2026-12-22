// Mede MEMÓRIA (RSS/heap, pico e retido após gc) do servidor com dados sintéticos GRANDES, rota por rota.
// Uso: node memoria.cjs <pasta-do-código> [pedidos=30000] [saida.json]
// PORTAL=1 liga também a leitura do portal. Cenário: SC9 com <pedidos> pedidos já salvo (/api/save), 30 dias de bipes (1000/dia), leitura do portal (Cambuci e Tamboré, 6000
// pedidos cada), pedidos fixados; depois: Monitor ao vivo (2 armazéns, 1 poll a cada 4,2 s = fora do cache de 4 s), pedidos-fixados, /api/load.
const http = require("http");
const zlib = require("zlib");
const path = require("path");
const { subir, semear } = require("./ambiente.cjs");

const [, , codigo, pedidosArg = "30000", saida] = process.argv;
const PEDIDOS = Number(pedidosArg);
const TTL = Number(process.env.TTL_MS) || 8000; // no servidor real é 5 min; aqui encurtado para a conferência periódica aparecer nos poucos minutos medidos
const codigoAbs = path.resolve(codigo);
const T0 = Number(process.env.T0) || Date.now(); // mesma hora de referência nos dois códigos, para conferir que as respostas são iguais
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const dia = (n) => new Date(T0 - n * 86400000 - 3 * 3600000).toISOString().slice(0, 10);

function semearArmazenamento(fake) {
  const { normalize } = require(path.join(codigoAbs, "portal-integration.js"));
  const dias = [];
  for (let d = 0; d < 30; d++) {
    const dd = dia(d); dias.push(dd);
    const entries = [];
    for (let i = 0; i < 1000; i++) {
      const ped = String(100000 + ((d * 1000 + i) % PEDIDOS));
      entries.push({ id: `sp_${ped}_${i}_abcdef`, pedido: ped, registradoPorUsuario: "expedicao" + (i % 5), registradoPorNome: "Expedição " + (i % 5), registradoEm: new Date(T0 - d * 86400000 - i * 60000).toISOString(), semDadoSC9: false, baseSavedAt: new Date().toISOString(), reenvio: false, reenvioDe: null, info: { armazem: "Cambuci", cliente: "CLIENTE " + (i % 400), transportadora: "TCS", linhas: 4, pecas: 40, conferente: "CONF1", nf: "5" + ped, liberadoEm: new Date().toISOString(), fimConferencia: new Date().toISOString() } });
    }
    fake.guardar(`saida-pv-${dd}.json`, Buffer.from(JSON.stringify({ dia: dd, versao: 1, entries, removidos: [] })));
  }
  const pend = {}; for (const dd of dias) pend[dd] = false;
  fake.guardar("saida-dias.json", Buffer.from(JSON.stringify({ dias: dias.sort(), exportados: {}, pendentes: pend })));
  // leitura do portal (como o coletor grava): 6000 pedidos por local, pedidos em comum com a base importada
  const futuro = T0 + 1800000;
  if (process.env.PORTAL === "1") for (const [local, filial, obj] of [["Cambuci", "01", "portal-estoque.json"], ["Tambore", "03", "portal-estoque-tambore.json"]]) {
    const pedidos = [];
    for (let i = 0; i < 6000; i++) {
      const t = T0 - (i < 600 ? i * 20000 : 86400000 + i * 120000);
      pedidos.push({ pedido: String(100000 + i * 3 + (local === "Cambuci" ? 0 : 1)), cliente: "CLIENTE PORTAL " + (i % 400) + " LTDA", codCliente: "C" + (i % 400) + "/01", transportadora: "TRANSPORTADORA " + (i % 6), itens: 1 + (i % 9), unidades: 5 + (i % 90), etapa: i % 6, marcos: { liberado: t, iniSep: t + 600000, fimSep: i % 3 ? t + 3600000 : null, iniConf: i % 3 ? t + 3700000 : null, fimConf: i % 4 === 0 ? t + 5000000 : null, nf: i % 5 === 0 ? t + 5600000 : null, expedido: i % 7 === 0 ? t + 6000000 : null } });
    }
    const snap = normalize({ lidoEm: new Date(futuro - 60000).toISOString(), filial, armazem: "01", dataReferencia: null, filtroTransportadora: null, desatualizado: false, fonte: "medicao", pedidos, transportadoras: [{ cod: "2", nome: "T", abertos: 1, prontos: 1, expedidosHoje: 1 }] }, futuro, local);
    fake.guardar(obj, Buffer.from(JSON.stringify({ snapshot: snap, status: { code: null, tentativaEm: snap.recebidoEm } })));
  }
  const fix = []; for (let i = 0; i < 40; i++) fix.push({ pedido: String(100000 + i * 7), fixadoPor: "adm", fixadoEm: new Date().toISOString(), obs: "teste" });
  fake.guardar("pedidos-fixados.json", Buffer.from(JSON.stringify({ itens: fix })));
  const atr = {}; for (let i = 0; i < Math.min(PEDIDOS * 4, 120000); i++) atr[String(100000 + i)] = new Date(T0 - (i % 100) * 86400000).toISOString();
  fake.guardar("atraso-saidas.json", Buffer.from(JSON.stringify({ pedidos: atr })));
}

const respostas = {};
function get(amb, url, ms = 120000) { // lê a resposta como o navegador (gzip) e conta os bytes da REDE e os do corpo já descomprimido
  return new Promise((ok) => {
    const u = new URL(amb.base + url), t0 = Date.now();
    const r = http.get({ host: u.hostname, port: u.port, path: u.pathname + u.search, headers: { "Accept-Encoding": "gzip", Cookie: amb.cookie } }, (res) => {
      const partes = []; res.on("data", (c) => partes.push(c));
      res.on("end", () => { const b = Buffer.concat(partes); let cru = b; try { if (res.headers["content-encoding"] === "gzip") cru = zlib.gunzipSync(b); } catch {} if (process.env.DUMP) try { respostas[url] = JSON.parse(cru.toString('utf8')); } catch {} ok({ status: res.statusCode, rede: b.length, texto: cru.length, ms: Date.now() - t0 }); });
    });
    r.setTimeout(ms, () => { r.destroy(); ok({ status: 0, rede: 0, texto: 0, ms }); }); r.on("error", () => ok({ status: 0, rede: 0, texto: 0, ms: Date.now() - t0 }));
  });
}
function medir(amb) {
  return new Promise((ok) => { let buf = ""; const f = (d) => { buf += d; const m = buf.match(/MEM (\{.*\})\n/); if (m) { amb.filho.stdout.off("data", f); ok(JSON.parse(m[1])); } }; amb.filho.stdout.on("data", f); amb.filho.kill("SIGWINCH"); });
}

(async () => {
  const amb = await subir(codigoAbs, { env: { NODE_OPTIONS: "--expose-gc " + (process.env.EXTRA_NODE_OPTIONS || "") + " --require=" + path.join(__dirname, "medidor-mem.cjs"), SNAPSHOT_TTL_MS: String(TTL), OBJ_CACHE_TTL_MS: String(TTL), ...(process.env.PORTAL === "1" ? { PORTAL_INGEST_TOKEN: "t".repeat(48) } : {}) }, antes: semearArmazenamento });
  const res = { codigo: codigoAbs, pedidos: PEDIDOS, fases: {} };
  const fase = async (nome, fn) => { const t0 = Date.now(); const extra = await fn(); const m = await medir(amb); res.fases[nome] = { ...m, segundos: Math.round((Date.now() - t0) / 100) / 10, ...(extra || {}) }; console.log(nome.padEnd(34), JSON.stringify(res.fases[nome])); };
  try {
    await fase("0 servidor parado (subida)", async () => { await dormir(1500); });
    await fase("1 /api/save (SC9 " + PEDIDOS + " pedidos)", async () => { const { snap } = await semear(amb, { pedidos: PEDIDOS, lotes: 20000, produtos: 3000, agora: T0 }); return { jsonMB: Math.round(JSON.stringify(snap).length / 1048576) }; });
    await fase("2 monitor ao vivo x2 armazéns, 10 polls", async () => {
      let rede = 0, texto = 0, ms = 0, n = 0;
      for (let i = 0; i < 10; i++) { const rs = await Promise.all(["Cambuci", "Tambore"].map((a) => get(amb, "/api/dashboard?armazem=" + a))); for (const r of rs) { rede += r.rede; texto += r.texto; ms += r.ms; n++; if (r.status !== 200) console.log("dashboard status", r.status); } await dormir(4200); }
      return { dashRedeKB: Math.round(rede / n / 1024), dashJsonKB: Math.round(texto / n / 1024), dashMsMedio: Math.round(ms / n) };
    });
    await fase("3 /api/pedidos-fixados x20", async () => { let ms = 0, rede = 0; for (let i = 0; i < 20; i++) { const r = await get(amb, "/api/pedidos-fixados"); ms += r.ms; rede += r.rede; } return { msMedio: Math.round(ms / 20), redeKB: Math.round(rede / 20 / 1024) }; });
    await fase("4 /api/load x3", async () => { let ms = 0, rede = 0, texto = 0; for (let i = 0; i < 3; i++) { const r = await get(amb, "/api/load"); ms += r.ms; rede = r.rede; texto = r.texto; } return { msMedio: Math.round(ms / 3), redeMB: Math.round(rede / 1048576 * 10) / 10, jsonMB: Math.round(texto / 1048576) }; });
    await fase("5 uso misto 60 s (TTL " + TTL / 1000 + " s)", async () => {
      const fim = Date.now() + 60000; let n = 0, ms = 0;
      while (Date.now() < fim) {
        const rs = await Promise.all([get(amb, "/api/dashboard"), get(amb, "/api/dashboard?armazem=Tambore"), get(amb, "/api/pedidos-fixados"), get(amb, "/api/atraso-geral?meses=1"), get(amb, "/api/solicitacoes")]);
        for (const r of rs) { ms += r.ms; n++; } await dormir(4500);
      }
      return { reqs: n, msMedio: Math.round(ms / n) };
    });
    res.logServidor = amb.log().split("\n").filter((l) => /\[mem\]/.test(l)).slice(-5);
  } finally { await amb.parar(); }
  if (saida) require("fs").writeFileSync(saida, JSON.stringify(res, null, 1));
  if (process.env.DUMP) require("fs").writeFileSync(process.env.DUMP, JSON.stringify(respostas));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
