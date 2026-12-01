// Simula o uso típico (painel da logística, 5 vendedoras, expedição/bipar, fechamento do dia, histórico) contra um servidor +
// Supabase falso e mede, por rota: bytes que SAEM do servidor (corpo + cabeçalhos na rede, com gzip/br como o navegador pede),
// leituras/gravações de objetos do armazenamento e bytes delas. Uso: node simular.cjs <pasta-do-código> <segundos> [saida.json]
// Fase 1 = abrir as páginas (conta 1 vez); fase 2 = polls com os intervalos reais por <segundos>, multiplicada para 1 HORA.
const http = require("http");
const zlib = require("zlib");
const path = require("path");
const { subir, semear } = require("./ambiente.cjs");

const [, , codigo, segs = "300", saida] = process.argv;
const JANELA = Number(segs) * 1000, FATOR = 3600000 / JANELA;
const agente = new http.Agent({ keepAlive: true });
const porRota = [new Map(), new Map()]; // [fase1, fase2]
let fase = 0;
const chave = (m, url) => m + " " + url.split("?")[0].replace(/\/(\d{4}-\d{2}-\d{2}).*$/, "");

function req(amb, metodo, url, { corpo, cabecalhos = {}, cookie } = {}) {
  return new Promise((ok) => {
    const u = new URL(amb.base + url);
    const h = { "Accept-Encoding": "gzip, br", ...cabecalhos };
    if (cookie) h.Cookie = cookie;
    let body;
    if (corpo !== undefined) { body = JSON.stringify(corpo); h["Content-Type"] = "application/json"; h["X-Sc9-App"] = "1"; h["Content-Length"] = Buffer.byteLength(body); }
    const minhaFase = fase;
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: metodo, headers: h, agent: agente }, (res) => {
      let bytes = 0; const partes = [];
      res.on("data", (c) => { bytes += c.length; partes.push(c); });
      res.on("end", () => {
        const k = chave(metodo, url), m = porRota[minhaFase], e = m.get(k) || { n: 0, n304: 0, bytes: 0 };
        e.n++; e.bytes += bytes + res.rawHeaders.join("").length + 40; if (res.statusCode === 304) e.n304++;
        m.set(k, e);
        let dados = null;
        try { const b = Buffer.concat(partes), enc = res.headers["content-encoding"]; dados = JSON.parse((enc === "gzip" ? zlib.gunzipSync(b) : enc === "br" ? zlib.brotliDecompressSync(b) : b).toString("utf8")); } catch { /* vazio ou não-JSON */ }
        ok({ status: res.statusCode, dados, headers: res.headers });
      });
    });
    r.on("error", () => ok({ status: 0, dados: null, headers: {} }));
    if (body) r.write(body); r.end();
  });
}
// um "aparelho": repete o If-None-Match da resposta anterior quando houver ETag (o navegador faz isso com cache: no-cache)
function aparelho(amb, extra = {}) {
  const etags = new Map();
  return async (metodo, url, opc = {}) => {
    const cab = { ...(opc.cabecalhos || {}), ...extra };
    const et = metodo === "GET" && etags.get(url);
    if (et && opc.condicional !== false) cab["If-None-Match"] = et;
    const r = await req(amb, metodo, url, { ...opc, cabecalhos: cab });
    if (metodo === "GET" && r.headers.etag) etags.set(url, r.headers.etag);
    return r;
  };
}
const dormir = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
async function laco(fim, periodoMs, fn, deslocamento = 0) {
  await dormir(Math.min(deslocamento, fim - Date.now()));
  while (Date.now() < fim) { const t = Date.now(); await fn().catch(() => {}); await dormir(Math.min(periodoMs - (Date.now() - t), fim - Date.now())); }
}
function pedirStats(amb) {
  return new Promise((ok) => {
    let buf = ""; const f = (d) => { buf += d; const m = buf.match(/STATS (\[.*\])\n/); if (m) { amb.filho.stdout.off("data", f); ok(new Map(JSON.parse(m[1]))); } };
    amb.filho.stdout.on("data", f); amb.filho.kill("SIGUSR2");
  });
}

(async () => {
  const amb = await subir(path.resolve(codigo));
  try {
    const { snap } = await semear(amb, {});
    const lk = await amb.api("/api/vendedoras-link", { corpo: { acao: "gerar" }, cookie: amb.cookie });
    const k = lk.dados.token;
    const pedidosHoje = snap.orders.slice(-30).map((o) => o.pedido);
    for (let i = 0; i < 5; i++) await amb.api("/api/vendedoras/prioridade?k=" + k, { corpo: { pedido: pedidosHoje[i], motivo: "teste de consumo", nome: "Vend " + i } }).catch(() => {});
    amb.filho.kill("SIGUSR1"); await dormir(300);
    amb.fake.zerar();

    const adm = aparelho(amb, { Cookie: amb.cookie });
    const vend = [0, 1, 2, 3, 4].map(() => aparelho(amb));
    const q = (r, extra = "") => r + "?k=" + k + extra;
    const idsDe = (v) => pedidosHoje.slice(v, v + 3).join(",");
    // ---- fase 1: abrir as páginas ----
    fase = 0;
    await adm("GET", "/api/session"); await adm("GET", "/api/load"); await adm("GET", "/api/usuarios"); await adm("GET", "/api/controle");
    await Promise.all(vend.map((a, v) => Promise.all([a("GET", q("/api/vendedoras/prioridades")), a("GET", q("/api/vendedoras/avisos")), a("GET", q("/api/vendedoras/solicitacoes")), a("GET", q("/api/vendedoras/pedidos", "&pedidos=" + idsDe(v))), a("GET", q("/api/vendedoras/bloqueados")), a("GET", q("/api/vendedoras/armazens"))])));
    await req(amb, "POST", "/api/save", { corpo: snap, cookie: amb.cookie }); // 1 SC9 novo por hora (conta 1 vez)
    const st1 = await pedirStats(amb), obj1 = amb.fake.foto();
    amb.filho.kill("SIGUSR1"); await dormir(300); amb.fake.zerar();

    // ---- fase 2: polls ----
    fase = 1;
    const fim = Date.now() + JANELA, tarefas = [];
    let vs = -1, vr = -1, i = 0; const lista = snap.orders.slice(0, 400).map((o) => o.pedido);
    tarefas.push(
      laco(fim, 6000, () => adm("GET", "/api/dashboard")),
      laco(fim, 4000, async () => { const r = await adm("GET", "/api/saida?v=" + vs, { condicional: false }); if (r.dados && r.dados.versao !== undefined) vs = r.dados.versao; }),
      laco(fim, 5000, async () => { const r = await adm("GET", "/api/recebimento?v=" + vr, { condicional: false }); if (r.dados && r.dados.versao !== undefined) vr = r.dados.versao; }),
      laco(fim, 60000, () => adm("GET", "/api/pedidos-fixados")),
      laco(fim, 20000, () => adm("GET", "/api/atraso-geral?meses=1")),
      laco(fim, 60000, () => adm("GET", "/api/ocorrencias")),
      laco(fim, 20000, () => adm("GET", "/api/solicitacoes")),
      laco(fim, 20000, () => adm("GET", "/api/prioridades")),
      laco(fim, 60000, () => adm("GET", "/api/gestao/resumo")), // central de gestão: o painel pergunta a cada 60 s (só com a aba visível)
      laco(fim, 60000, () => adm("GET", "/api/gestao/setor")),
      laco(fim, 20000, () => req(amb, "POST", "/api/saida/bipar", { corpo: { pedido: lista[i++ % lista.length] }, cookie: amb.cookie })), // 1 bipe a cada 20 s (180/h)
      laco(fim, 60000, () => adm("GET", "/api/expedicao/painel")),
      laco(fim, 60000, () => adm("GET", "/api/recebimento/fechamento")),
      laco(fim, 900000, () => adm("GET", "/api/atraso-historico?mes=" + new Date().toISOString().slice(0, 7)), 5000),
    );
    vend.forEach((a, v) => {
      tarefas.push(
        laco(fim, 60000, () => Promise.all([a("GET", q("/api/vendedoras/prioridades")), a("GET", q("/api/vendedoras/avisos")), a("GET", q("/api/vendedoras/solicitacoes")), a("GET", q("/api/vendedoras/pedidos", "&pedidos=" + idsDe(v)))]), 1000 + v * 3000),
        laco(fim, 300000, async () => { await a("GET", q("/api/vendedoras/pedido", "&pedido=" + pedidosHoje[v])); await a("GET", q("/api/vendedoras/produtos", "&q=produto")); }, 20000 + v * 7000),
      );
    });
    await Promise.all(tarefas);
    const st2 = await pedirStats(amb), obj2 = amb.fake.foto();

    // ---- relatório (fase 2 × FATOR + fase 1 × 1) ----
    const mesc = (a, b, fa, fb) => { const o = {}; for (const [kk, v] of [...(a || new Map()).entries()].map(([x, y]) => [x, [y, 0]]).concat([...(b || new Map()).entries()].map(([x, y]) => [x, [0, y]]))) { o[kk] = o[kk] || { n: 0, n304: 0, bytes: 0, leituras: 0, bytesLidos: 0, validacoes: 0, gravacoes: 0, bytesGravados: 0 }; } return o; };
    const rotas = {};
    const somar = (rota, campo, v) => { rotas[rota] = rotas[rota] || { n: 0, n304: 0, bytes: 0, leituras: 0, bytesLidos: 0, validacoes: 0, gravacoes: 0, bytesGravados: 0 }; rotas[rota][campo] += v; };
    [[porRota[0], 1], [porRota[1], FATOR]].forEach(([m, f]) => { for (const [r, e] of m) { somar(r, "n", e.n * f); somar(r, "n304", e.n304 * f); somar(r, "bytes", e.bytes * f); } });
    [[st1, 1], [st2, FATOR]].forEach(([m, f]) => { for (const [r, e] of m) for (const c of ["leituras", "bytesLidos", "validacoes", "gravacoes", "bytesGravados"]) somar(r, c, e[c] * f); });
    const kb = (x) => Math.round(x / 1024);
    const linhas = Object.entries(rotas).map(([rota, e]) => ({ rota, reqHora: Math.round(e.n), n304: Math.round(e.n304), kbSaidaHora: kb(e.bytes), leiturasHora: Math.round(e.leituras), validacoesHora: Math.round(e.validacoes), kbLidosHora: kb(e.bytesLidos), gravacoesHora: Math.round(e.gravacoes), kbGravadosHora: kb(e.bytesGravados) }));
    const soma = (c) => linhas.reduce((t, l) => t + l[c], 0);
    const totais = { reqHora: soma("reqHora"), kbSaidaServidorHora: soma("kbSaidaHora"), leiturasStorageHora: soma("leiturasHora"), kbLidosStorageHora: soma("kbLidosHora"), gravacoesStorageHora: soma("gravacoesHora"), kbGravadosStorageHora: soma("kbGravadosHora") };
    totais.kbSaidaRenderTotalHora = totais.kbSaidaServidorHora + totais.kbGravadosStorageHora; // Render cobra o que SAI: respostas aos navegadores + uploads ao Supabase
    const porObjeto = {};
    [[obj1, 1], [obj2, FATOR]].forEach(([o, f]) => { for (const [n, v] of Object.entries(o)) { const e = porObjeto[n] = porObjeto[n] || { leit: 0, kbLeit: 0, grav: 0, kbGrav: 0 }; e.leit += v.get * f; e.kbLeit += v.getBytes * f / 1024; e.grav += v.post * f; e.kbGrav += v.postBytes * f / 1024; } });
    const objs = Object.entries(porObjeto).map(([objeto, e]) => ({ objeto, leitHora: Math.round(e.leit), kbLeitHora: Math.round(e.kbLeit), gravHora: Math.round(e.grav), kbGravHora: Math.round(e.kbGrav) })).sort((a, b) => b.kbLeitHora + b.kbGravHora - a.kbLeitHora - a.kbGravHora);
    const resultado = { codigo, janelaSeg: Number(segs), totais, linhas: linhas.sort((a, b) => b.kbSaidaHora + b.kbLidosHora - a.kbSaidaHora - a.kbLidosHora), objs };
    if (saida) require("fs").writeFileSync(saida, JSON.stringify(resultado, null, 1));
    console.log("TOTAIS", JSON.stringify(totais));
    console.log("--- por rota: req/h | KB que saem do servidor/h | leituras do storage/h (KB) | gravações/h (KB) ---");
    for (const l of resultado.linhas.slice(0, 15)) console.log(l.rota.padEnd(38), String(l.reqHora).padStart(6), String(l.n304).padStart(5) + "x304", String(l.kbSaidaHora).padStart(8), "| leit", String(l.leiturasHora).padStart(5), String(l.kbLidosHora).padStart(8), "| grav", String(l.gravacoesHora).padStart(4), String(l.kbGravadosHora).padStart(7));
    console.log("--- por objeto (storage): leituras/h KB | gravações/h KB ---");
    for (const o of objs.slice(0, 10)) console.log(o.objeto.padEnd(38), String(o.leitHora).padStart(6), String(o.kbLeitHora).padStart(8), "|", String(o.gravHora).padStart(5), String(o.kbGravHora).padStart(7));
  } finally { await amb.parar(); process.exit(0); }
})();
