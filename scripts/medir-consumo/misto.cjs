// Cenário MISTO de produção (Render free, 512 MB): N clientes ao mesmo tempo nas rotas que apareceram no log "[mem]" do pico
// (whatsapp/ingest, portal/ingest, pedidos-fixados, usuarios, controle, load, entrega-online, despacho/finalizados, erros/eu, dashboard, saida,
// recebimento) contra Supabase falso + servidor real. Mede RSS (amostrado de fora, /proc), heap (pico e retido após gc), atraso do event loop
// e latência por rota. Uso: node misto.cjs <pasta-do-código> [segundos=60] [clientes=20] [saida.json]
// Intervalos reais ÷ ACEL (padrão 4): o coletor do portal manda a cada ~100 s por local (aqui ~25 s) etc. Mesma semente nos dois códigos.
const fs = require("fs");
const http = require("http");
const zlib = require("zlib");
const path = require("path");
const { subir } = require("./ambiente.cjs");
const { snapshot } = require("./gerar-dados.cjs");

const [, , codigo, segArg = "60", cliArg = "20", saida] = process.argv;
const SEG = Number(segArg), CLIENTES = Number(cliArg), ACEL = Number(process.env.ACEL) || 4;
const PEDIDOS = Number(process.env.PEDIDOS) || 6000, PORTAL = Number(process.env.PORTAL_PEDIDOS) || 4000, DIAS_SAIDA = Number(process.env.DIAS_SAIDA) || 45;
const codigoAbs = path.resolve(codigo);
const T0 = Date.now();
const dormir = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const FMT = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });
const diaSP = (d) => FMT.format(d);
const dia = (n) => diaSP(new Date(T0 - n * 86400000));
const INGEST = "i".repeat(40), PORTAL_TOKEN = "p".repeat(48);
const fone = "+5511988887777";

function semear(fake) {
  const guardar = (nome, obj) => fake.guardar(nome, Buffer.from(JSON.stringify(obj)));
  // Saída p/ Expedição: DIAS_SAIDA dias guardados (o servidor carrega todos na subida)
  const dias = [];
  for (let d = 0; d < DIAS_SAIDA; d++) {
    const dd = dia(d); dias.push(dd); const entries = [];
    for (let i = 0; i < 700; i++) {
      const ped = String(100000 + ((d * 700 + i) % PEDIDOS));
      entries.push({ id: `sp_${ped}_${i}_abcdef`, pedido: ped, registradoPorUsuario: "expedicao" + (i % 5), registradoPorNome: "Expedição " + (i % 5), registradoEm: new Date(T0 - d * 86400000 - i * 60000).toISOString(), semDadoSC9: false, baseSavedAt: new Date().toISOString(), reenvio: false, reenvioDe: null, info: { armazem: "Cambuci", cliente: "CLIENTE " + (i % 400), codCliente: "C" + (i % 400), transportadora: "TCS", linhas: 4, pecas: 40, conferente: "CONF1", separador: "SEP1", nf: "5" + ped, liberadoEm: new Date().toISOString(), fimConferencia: new Date().toISOString() } });
    }
    guardar(`saida-pv-${dd}.json`, { dia: dd, versao: 1, entries, removidos: [] });
  }
  const pend = {}; for (const dd of dias) pend[dd] = false;
  guardar("saida-dias.json", { dias: dias.slice().sort(), exportados: {}, pendentes: pend });
  // Recebimento (a subida aquece o mês corrente + 10 dias)
  for (let d = 0; d < 40; d++) {
    const dd = dia(d), entries = [];
    for (let i = 0; i < 500; i++) { const ped = String(100000 + ((d * 500 + i) % PEDIDOS)); entries.push({ id: `rc_${ped}_${i}`, pedido: ped, recebidoEm: new Date(T0 - d * 86400000 - i * 90000).toISOString(), recebidoPorUsuario: "recebe" + (i % 4), recebidoPorNome: "Recebe " + (i % 4), desceuEm: new Date(T0 - d * 86400000 - i * 90000 - 600000).toISOString(), semDadoSC9: false, info: { armazem: "Cambuci", cliente: "CLIENTE " + (i % 400), transportadora: "TCS", linhas: 4, pecas: 40, nf: "5" + ped } }); }
    guardar(`recebimento-exp-${dd}.json`, { dia: dd, versao: 1, entries, removidos: [] });
  }
  // Distribuição de pedidos (hoje + 7 dias): vínculos para pedidos do SC9 de teste, a maioria já pronta
  for (let d = 0; d < 8; d++) {
    const dd = dia(d), vinculos = {}, historico = [];
    for (let i = 0; i < (d === 0 ? 900 : 300); i++) {
      const ped = String(100000 + ((PEDIDOS - 1 - (d * 400 + i)) % PEDIDOS)).padStart(8, "0"), sep = { id: "sep" + (i % 12), nome: "SEP" + (i % 12) };
      vinculos[ped] = { sep, em: new Date(T0 - d * 86400000 - i * 30000).toISOString(), por: "lider", porNome: "Líder", lote: "L" + d, pecas: 40, linhas: 4, grupo: "outros", cliente: "CLIENTE", versao: 1, dataTrabalho: dd };
      historico.push({ em: vinculos[ped].em, por: "lider", tipo: "vinculo", pedido: ped, de: null, para: sep, lote: "L" + d, motivo: "", dataTrabalho: dd });
    }
    guardar(`distribuicao-${dd}.json`, { v: 1, dia: dd, versao: 3, vinculos, lotes: [], historico, presencas: [], removidos: [] });
  }
  // Conferência de erros: 31 dias
  const idx = []; for (let d = 0; d < 31; d++) {
    const dd = dia(d); idx.push(dd); const registros = [];
    for (let i = 0; i < 150; i++) registros.push({ id: `er_${d}_${i}`, pedido: String(100000 + ((d * 150 + i) % PEDIDOS)), conferente: { usuario: "op" + (i % CLIENTES), nome: "Op " + (i % CLIENTES) }, resultado: i % 3 ? "sem_erros" : "com_erros", em: new Date(T0 - d * 86400000 - i * 60000).toISOString(), linhas: [{ n: 1, produto: "P1", lote: "L1", qt: 3, erros: [] }, { n: 2, produto: "P2", lote: "L2", qt: 5, erros: [] }] });
    guardar(`erros-separacao-${dd}.json`, { v: 1, dia: dd, versao: 2, registros, ajustes: [] });
  }
  guardar("erros-separacao-dias.json", { v: 1, dias: idx.sort() });
  // controle 02->01 (acumulado), fixados, atraso-saidas, WhatsApp
  const ent = []; for (let i = 0; i < 4000; i++) ent.push({ id: "c" + i, sku: "P" + (i % 3000), lote: "L" + (i % 900), descricao: "PRODUTO FARMACEUTICO " + i + " CAIXA", qtd: i % 40, qtdRecebida: i % 3 ? i % 40 : null, status: i % 3 ? "ok" : "aguardando", criadoPorUsuario: "op1", criadoPorNome: "Operador 1", criadoEm: new Date(T0 - i * 60000).toISOString(), obs: "teste de consumo" });
  guardar("controle-0201.json", { entries: ent, savedAt: new Date().toISOString() });
  const fix = []; for (let i = 0; i < 60; i++) fix.push({ pedido: String(100000 + i * 7), fixadoPor: "adm", fixadoEm: new Date().toISOString(), obs: "teste" });
  guardar("pedidos-fixados.json", { itens: fix });
  const atr = {}; for (let i = 0; i < 30000; i++) atr[String(100000 + i)] = new Date(T0 - (i % 100) * 86400000).toISOString();
  guardar("atraso-saidas.json", { pedidos: atr });
  const perfisOp = ["geral", "saida", "despacho", "conferencia_erros", "controle0201", "recebimento", "ocorrencias"];
  guardar("usuarios-controle.json", { users: Array.from({ length: CLIENTES }, (_, i) => ({ usuario: "op" + i, nome: "Operador " + i, perfis: perfisOp, ativo: true, sv: 0, salt: "00".repeat(16), hash: "00".repeat(32), criadoEm: new Date().toISOString() })), savedAt: new Date().toISOString() });
  guardar("whatsapp-bot-config.json", { v: 1, versao: 1, autoCadastro: false, vendedoras: [{ id: "v1", nome: "Vendedora Teste", telefone: fone, ativo: true, criadoEm: new Date().toISOString() }], alteracoes: [] });
}

const status = new Map(); const lat = new Map(); // "METODO rota" -> [ms]
function req(amb, metodo, url, { corpo, cookie, cab = {}, etag } = {}) {
  return new Promise((ok) => {
    const u = new URL(amb.base + url), t0 = Date.now();
    const h = { "Accept-Encoding": "gzip", ...cab }; if (cookie) h.Cookie = cookie; if (etag) h["If-None-Match"] = etag;
    let body; if (corpo !== undefined) { body = JSON.stringify(corpo); h["Content-Type"] = "application/json"; h["X-Sc9-App"] = "1"; h["Content-Length"] = Buffer.byteLength(body); }
    const r = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: metodo, headers: h }, (res) => {
      const ps = []; res.on("data", (c) => ps.push(c));
      res.on("end", () => { const ms = Date.now() - t0, k = metodo + " " + u.pathname; status.set(res.statusCode, (status.get(res.statusCode) || 0) + 1); if (!lat.has(k)) lat.set(k, []); lat.get(k).push(ms); let dados = null; try { const b = Buffer.concat(ps); dados = JSON.parse((res.headers["content-encoding"] === "gzip" ? zlib.gunzipSync(b) : b).toString("utf8")); } catch {} ok({ status: res.statusCode, dados, etag: res.headers.etag, ms }); });
    });
    r.setTimeout(60000, () => { r.destroy(); ok({ status: 0, dados: null }); }); r.on("error", () => ok({ status: 0, dados: null }));
    if (body) r.write(body); r.end();
  });
}
function lerRss(pid) { try { const p = fs.readFileSync(`/proc/${pid}/statm`, "utf8").split(" "); return Number(p[1]) * 4096; } catch { return 0; } }
function medir(amb) { return new Promise((ok) => { let buf = ""; const f = (d) => { buf += d; const m = buf.match(/MEM (\{.*\})\n/); if (m) { amb.filho.stdout.off("data", f); ok(JSON.parse(m[1])); } }; amb.filho.stdout.on("data", f); amb.filho.kill("SIGWINCH"); }); }
const pct = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };

(async () => {
  const TTL = String(Number(process.env.TTL_MS) || 20000); // no servidor real é 5 min; encurtado para a conferência periódica aparecer nos poucos segundos medidos
  const env = { NODE_OPTIONS: "--expose-gc --require=" + path.join(__dirname, "medidor-mem.cjs"), BOT_WHATSAPP_ATIVO: "1", WHATSAPP_INGEST_TOKEN: INGEST, PORTAL_INGEST_TOKEN: PORTAL_TOKEN, SNAPSHOT_TTL_MS: TTL, OBJ_CACHE_TTL_MS: TTL, ...(process.env.SERVER_ENV ? JSON.parse(process.env.SERVER_ENV) : {}) };
  const payloadPortal = (local, filial, n, agora) => ({ type: "snapshot", data: { lidoEm: new Date(agora - 5000).toISOString(), filial, armazem: "01", dataReferencia: null, filtroTransportadora: null, desatualizado: false, fonte: "medicao", transportadoras: [{ cod: "2", nome: "T", abertos: 4, prontos: 1, expedidosHoje: 1 }, { cod: "4", nome: "T2", abertos: 3, prontos: 2, expedidosHoje: 0 }], pedidos: Array.from({ length: n }, (_, i) => { const t = agora - (i < 600 ? i * 20000 : 86400000 + i * 120000); return { pedido: String(100000 + i * 3 + (local === "Cambuci" ? 0 : 1)), cliente: "CLIENTE PORTAL " + (i % 400) + " LTDA", codCliente: "C" + (i % 400) + "/01", transportadora: "TRANSPORTADORA " + (i % 6), itens: 1 + (i % 9), unidades: 5 + (i % 90), etapa: i % 6, marcos: { liberado: t, iniSep: t + 600000, fimSep: i % 3 ? t + 3600000 : null, iniConf: i % 3 ? t + 3700000 : null, fimConf: i % 4 === 0 ? t + 5000000 : null, nf: i % 5 === 0 ? t + 5600000 : null, expedido: i % 7 === 0 ? t + 6000000 : null } }; }) } });
  // ---- 1) semeia: sobe um servidor, carrega o SC9 (/api/save) e as duas leituras do portal e guarda o que ficou no "Supabase" ----
  const guardados = new Map();
  { const a = await subir(codigoAbs, { env: { ...env, NODE_OPTIONS: "" }, antes: semear });
    const snap = snapshot({ pedidos: PEDIDOS, lotes: 20000, produtos: 3000, agora: T0 });
    const r = await a.api("/api/save", { corpo: snap, cookie: a.cookie, gzip: true }); if (r.status !== 200) throw new Error("save " + r.status);
    for (const [l, f] of [["Cambuci", "01"], ["Tambore", "03"]]) { const r2 = await req(a, "POST", "/api/portal/ingest", { corpo: payloadPortal(l, f, PORTAL, Date.now()), cab: { Authorization: "Bearer " + PORTAL_TOKEN } }); if (r2.status !== 200) console.log("portal ingest", r2.status, JSON.stringify(r2.dados)); }
    await dormir(500); for (const [k, v] of a.fake.objetos) guardados.set(k, v); await a.parar(); }
  // ---- 2) PARTIDA A FRIO (como depois de um reinício do Render): servidor novo, dados já no armazenamento, todos os clientes chegando juntos ----
  const amb = await subir(codigoAbs, { env, antes: (fake) => { for (const [k, v] of guardados) fake.guardar(k, v); } });
  if (process.env.CPU_QUOTA) { // limita a CPU do servidor como no Render free (~0,1-0,15 vCPU): cgroup v1, cfs_quota_us/cfs_period_us=100000 (ex.: CPU_QUOTA=15000 = 0,15 vCPU)
    try { fs.mkdirSync("/sys/fs/cgroup/cpu/sc9lim", { recursive: true }); fs.writeFileSync("/sys/fs/cgroup/cpu/sc9lim/cpu.cfs_period_us", "100000"); fs.writeFileSync("/sys/fs/cgroup/cpu/sc9lim/cpu.cfs_quota_us", process.env.CPU_QUOTA); fs.writeFileSync("/sys/fs/cgroup/cpu/sc9lim/cgroup.procs", String(amb.filho.pid)); console.log("CPU do servidor limitada a", Number(process.env.CPU_QUOTA) / 100000, "vCPU"); } catch (e) { console.log("sem cgroup:", e.message); }
  }
  const res = { codigo: codigoAbs, segundos: SEG, clientes: CLIENTES, acel: ACEL, ttlMs: Number(TTL), fases: {} };
  const fase = async (nome, extra) => { const m = await medir(amb); res.fases[nome] = { ...m, rssAtualMB: Math.round(lerRss(amb.filho.pid) / 1048576), ...(extra || {}) }; console.log(nome.padEnd(30), JSON.stringify(res.fases[nome])); };
  try {
    const crypto = require("crypto"), SEG_SECRET = "x".repeat(40); // mesma SESSION_SECRET do ambiente.cjs: cookies assinados sem passar pelo scrypt (que deixa dezenas de MB nativos e distorce o RSS)
    const ops = Array.from({ length: CLIENTES }, (_, i) => { const b = Buffer.from(JSON.stringify({ u: "op" + i, r: "operador", sv: 0, jti: crypto.randomBytes(12).toString("hex"), exp: Math.floor(Date.now() / 1000) + 36000 })).toString("base64url"); return "sc9_sess=" + b + "." + crypto.createHmac("sha256", SEG_SECRET).update(b).digest("base64url"); });
    await fase("0 partida a frio (ocioso)");
    const portal = async () => { for (const [l, f] of [["Cambuci", "01"], ["Tambore", "03"]]) await req(amb, "POST", "/api/portal/ingest", { corpo: payloadPortal(l, f, PORTAL, Date.now()), cab: { Authorization: "Bearer " + PORTAL_TOKEN } }); };
    lat.clear();
    const fim = Date.now() + SEG * 1000, per = (s) => (s * 1000) / ACEL;
    const loop = async (periodoMs, fn, desloc = 0) => { await dormir(desloc); while (Date.now() < fim) { const t = Date.now(); await fn().catch(() => {}); await dormir(Math.min(periodoMs - (Date.now() - t), fim - Date.now())); } };
    const rssAmostras = []; const amostrador = setInterval(() => rssAmostras.push(lerRss(amb.filho.pid)), 100); const linhaTempo = []; const lt = setInterval(() => linhaTempo.push(Math.round(lerRss(amb.filho.pid) / 1048576)), 5000);
    const ing = { n: 0 }, tarefas = [];
    // 2 telas de administrador + operadores (20 clientes no total)
        const tarefa = (i) => { const ck = i < 3 ? amb.cookie : ops[i], et = {}; const g = (u, o = {}) => req(amb, "GET", u, { cookie: ck, etag: et[u], cab: { "X-Forwarded-For": "10.0.0." + (i + 1) }, ...o }).then((r) => { if (r.etag) et[u] = r.etag; return r; });
      let vs = -1, vr = -1;
      return [
        loop(per(6), () => g("/api/dashboard" + (i % 2 ? "?armazem=Tambore" : "")), (i * 311) % 4000),
        loop(per(4), async () => { const r = await g("/api/saida?v=" + vs, { etag: undefined }); if (r.dados && r.dados.versao !== undefined) vs = r.dados.versao; }, (i * 173) % 2000),
        loop(per(5), async () => { const r = await g("/api/recebimento?v=" + vr, { etag: undefined }); if (r.dados && r.dados.versao !== undefined) vr = r.dados.versao; }, (i * 211) % 2500),
        loop(per(60), () => g("/api/pedidos-fixados"), (i * 700) % 8000),
        loop(per(15), () => g("/api/entrega-online"), (i * 400) % 6000),
        loop(per(30), () => g("/api/despacho/finalizados"), (i * 500) % 7000),
        ...(i < 3 ? [loop(per(60), () => g("/api/load"), (i * 900) % 9000)] : []),
        loop(per(120), () => g("/api/erros/eu"), (i * 1000) % 10000),
        loop(per(60), () => g("/api/controle"), (i * 600) % 9000),
        ...(i < 3 ? [loop(per(90), () => g("/api/usuarios"), (i * 800) % 6000)] : []),
      ]; };
    for (let i = 0; i < CLIENTES; i++) tarefas.push(...tarefa(i));
    tarefas.push(loop(per(100), () => portal(), 3000));                                    // coletor do portal (100 s por local)
    let k = 0; tarefas.push(loop(per(20), () => req(amb, "POST", "/api/saida/bipar", { corpo: { pedido: String(100000 + 17 * (k++ % 900)) }, cookie: amb.cookie }), 1500)); // bipes na Saída
    let m = 0; tarefas.push(loop(per(45), () => req(amb, "POST", "/api/whatsapp/ingest", { corpo: { id: "m" + Date.now() + "-" + (m++), telefone: fone, texto: "bom dia, como está o pedido " + String(100000 + (m * 13) % 5000) + "? conseguiu?", tipo: "text" }, cab: { "X-Ingest-Token": INGEST } }), 2000)); // vendedora pelo conector
    await Promise.all(tarefas); clearInterval(amostrador); clearInterval(lt); console.log("RSS a cada 5 s (MB):", linhaTempo.join(" "));
    await fase("1 uso misto " + SEG + " s", { rssPicoMB: Math.round(Math.max(...rssAmostras) / 1048576), rssMedianoMB: Math.round(pct(rssAmostras, 0.5) / 1048576) });
    const rotas = {}; for (const [k2, a] of lat) rotas[k2] = { n: a.length, p50: pct(a, 0.5), p95: pct(a, 0.95), max: Math.max(...a) };
    if (process.env.PERFIL === "1") { await new Promise((ok) => { let buf = ""; const f = (d) => { buf += d; const m = buf.match(/PERFIL (\[.*\])\n/); if (m) { amb.filho.stdout.off("data", f); res.perfil = JSON.parse(m[1]); console.log("PERFIL (vivo após gc):\n  " + res.perfil.join("\n  ")); ok(); } }; amb.filho.stdout.on("data", f); amb.filho.kill("SIGWINCH"); setTimeout(ok, 8000); }); }
    if (process.env.SMAPS === "1") { const tx = fs.readFileSync(`/proc/${amb.filho.pid}/smaps`, "utf8").split("\n"); const por = new Map(); let nome = ""; for (const l of tx) { if (/^[0-9a-f]+-[0-9a-f]+ /.test(l)) { const p = l.trim().split(/\s+/); nome = p[5] || "(anon)"; } else if (l.startsWith("Rss:")) { por.set(nome, (por.get(nome) || 0) + Number(l.split(/\s+/)[1])); } } console.log("SMAPS MB:", [...por.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => k.split("/").pop() + "=" + Math.round(v / 1024)).join(" | ")); }
    res.rotas = rotas; res.status = Object.fromEntries(status); console.log("status HTTP:", JSON.stringify(res.status)); res.erroServidor = amb.log().split("\n").filter((l) => /Erro|Error|rror:/.test(l)).slice(0, 8);
    const ordem = Object.entries(rotas).sort((a, b) => b[1].p95 - a[1].p95).slice(0, 14);
    for (const [k2, v] of ordem) console.log(k2.padEnd(38), "n=" + String(v.n).padStart(4), "p50=" + String(v.p50).padStart(5), "p95=" + String(v.p95).padStart(5), "max=" + String(v.max).padStart(5));
    res.logMem = amb.log().split("\n").filter((l) => /\[mem/.test(l)); for (const l of res.logMem.filter((x) => /mem-perfil/.test(x)).concat(res.logMem.filter((x) => !/mem-perfil/.test(x)).slice(0, 1))) console.log(l.slice(0, 1800)); res.logMem = res.logMem.slice(0, 6);
    if (res.erroServidor.length) console.log("ERROS no log:", res.erroServidor);
  } finally { if (process.env.CPUPROF === "1") { amb.filho.kill("SIGTERM"); await dormir(1500); } await amb.parar(); }
  if (saida) fs.writeFileSync(saida, JSON.stringify(res, null, 1));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
