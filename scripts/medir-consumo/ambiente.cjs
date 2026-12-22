// Monta um ambiente completo de teste: Supabase falso + servidor (de qualquer pasta do código) + sessão de administrador.
const { spawn } = require("child_process");
const path = require("path");
const zlib = require("zlib");
const supa = require("./fake-supabase.cjs");
const { snapshot } = require("./gerar-dados.cjs");

async function subir(codigoDir, { env = {}, antes } = {}) {
  const fake = await supa.iniciar();
  if (antes) await antes(fake); // semeia o armazenamento falso ANTES do servidor subir (ele carrega o índice dos dias na subida)
  const senha = "medir-" + Math.random().toString(36).slice(2);
  const filho = spawn(process.execPath, [path.join(__dirname, "rodar-servidor.cjs"), codigoDir], {
    env: { ...process.env, PORT: "0", APP_PASSWORD: senha, SESSION_SECRET: "x".repeat(40), NODE_ENV: "test", SUPABASE_URL: fake.url, SUPABASE_SERVICE_KEY: "chave-falsa", SUPABASE_BUCKET: "sc9-data", ...env },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  filho.stderr.on("data", (d) => { log += d; });
  const porta = await new Promise((ok, falha) => {
    let buf = ""; filho.stdout.on("data", (d) => { buf += d; const m = buf.match(/PORTA (\d+)/); if (m) ok(Number(m[1])); });
    filho.on("exit", (c) => falha(new Error("servidor saiu (" + c + "): " + log)));
    setTimeout(() => falha(new Error("servidor não subiu: " + log)), 20000);
  });
  const base = "http://127.0.0.1:" + porta;
  const amb = { base, fake, senha, filho, log: () => log };
  amb.api = async (rota, { corpo, cookie, headers = {}, gzip = false } = {}) => {
    const h = { ...headers }; let body;
    if (corpo !== undefined) { h["Content-Type"] = "application/json"; h["X-Sc9-App"] = "1"; body = JSON.stringify(corpo); if (gzip) { body = zlib.gzipSync(body); h["Content-Encoding"] = "gzip"; } }
    if (cookie) h.Cookie = cookie;
    const r = await fetch(base + rota, { method: corpo !== undefined ? "POST" : "GET", headers: h, body });
    const txt = await r.text(); let dados; try { dados = JSON.parse(txt); } catch { dados = txt; }
    return { status: r.status, dados, cookie: (r.headers.get("set-cookie") || "").split(";")[0], headers: r.headers };
  };
  const lg = await amb.api("/api/login", { corpo: { password: senha } });
  if (lg.status !== 200) throw new Error("login falhou " + lg.status);
  amb.cookie = lg.cookie; amb.cookieValor = lg.cookie.split("=").slice(1).join("=");
  amb.parar = async () => { filho.kill("SIGKILL"); await fake.fechar(); };
  return amb;
}
// carrega o snapshot de teste no servidor (como o botão "salvar no servidor" do SC9 faz) e devolve o resumo
async function semear(amb, opcoes) {
  const snap = snapshot(opcoes);
  const r = await amb.api("/api/save", { corpo: snap, cookie: amb.cookie, gzip: true });
  if (r.status !== 200) throw new Error("save falhou " + r.status + " " + JSON.stringify(r.dados).slice(0, 300));
  return { snap, resposta: r.dados };
}
module.exports = { subir, semear };
