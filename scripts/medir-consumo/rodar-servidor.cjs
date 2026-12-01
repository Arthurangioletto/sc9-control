// Sobe o server.js de um diretório (argumento 1) e imprime "PORTA n". Usado pelo harness de medição.
// Também mede, SEM mexer no servidor: quais rotas fizeram leituras/gravações no armazenamento (Supabase) e quantos bytes.
// SIGUSR2 imprime "STATS {...}" (acumulado) e SIGUSR1 zera os contadores.
const path = require("path");
const { AsyncLocalStorage } = require("async_hooks");
const http = require("http");
const als = new AsyncLocalStorage();
let stats = new Map();
const ent = (rota) => { let e = stats.get(rota); if (!e) { e = { leituras: 0, bytesLidos: 0, validacoes: 0, gravacoes: 0, bytesGravados: 0 }; stats.set(rota, e); } return e; };
const criar = http.createServer;
http.createServer = function (opcoes, ouvinte) {
  const f = typeof opcoes === "function" ? opcoes : ouvinte;
  const envolvido = (req, res) => als.run(req.method + " " + req.url.split("?")[0].replace(/\/(\d{4}-\d{2}-\d{2}).*$/, ""), () => f(req, res));
  return typeof opcoes === "function" ? criar.call(this, envolvido) : criar.call(this, opcoes, envolvido);
};
const fetchOriginal = globalThis.fetch;
globalThis.fetch = async (url, op = {}) => {
  const u = String(url);
  if (!u.includes("/storage/v1/object/")) return fetchOriginal(url, op);
  const rota = als.getStore() || "(segundo plano)", e = ent(rota), metodo = (op.method || "GET").toUpperCase();
  const r = await fetchOriginal(url, op);
  if (metodo === "POST") e.bytesGravados += op.body ? (op.body.length || 0) : 0, e.gravacoes++;
  else if (metodo === "GET") {
    if (r.status === 304) e.validacoes++;
    else if (r.ok) { e.leituras++; const ab = r.arrayBuffer.bind(r); r.arrayBuffer = async () => { const b = await ab(); e.bytesLidos += b.byteLength; return b; }; }
    else e.leituras++;
  }
  return r;
};
process.on("SIGUSR1", () => { stats = new Map(); });
process.on("SIGUSR2", () => console.log("STATS " + JSON.stringify([...stats])));
const s = require(path.join(path.resolve(process.argv[2]), "server.js"));
const avisar = () => console.log("PORTA " + s.address().port);
if (s.listening) avisar(); else s.once("listening", avisar);
