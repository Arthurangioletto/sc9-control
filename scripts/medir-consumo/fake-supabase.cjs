// Supabase Storage de mentira (só em memória) para MEDIR o consumo: guarda os objetos exatamente como o servidor os envia
// (gzip ou JSON puro) e conta, por objeto, quantos downloads/uploads e quantos bytes. No Supabase de verdade:
//   download (GET)  = egress do Supabase Storage;   upload (POST) = banda que SAI do Render.
const http = require("http");
function iniciar({ porta = 0, conditional = process.env.FAKE_SEM_304 !== '1' } = {}) {
  const falhas = new Set();            // nomes cuja PRÓXIMA gravação deve falhar (teste de falha)
  const atrasos = new Map();           // nome -> ms: o PRÓXIMO GET desse objeto responde (com o conteúdo de agora) só depois desse tempo (teste de corrida)
  const versoes = new Map();           // nome -> número da versão (vira o ETag)
  const objetos = new Map();           // nome -> Buffer
  const contagem = new Map();          // nome -> { get, getBytes, post, postBytes, get404 }
  const ent = (n) => { if (!contagem.has(n)) contagem.set(n, { get: 0, getBytes: 0, post: 0, postBytes: 0, get404: 0 }); return contagem.get(n); };
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const m = url.pathname.match(/^\/storage\/v1\/object\/[^/]+\/(.+)$/);
    if (!m) { res.writeHead(404); return res.end("{}"); }
    const nome = decodeURIComponent(m[1]);
    if (req.method === "GET") {
      const buf = objetos.get(nome), e = ent(nome);
      if (!buf) { e.get404++; res.writeHead(400, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ statusCode: "404", error: "not_found", message: "Object not found" })); }
      const etag = '"v' + (versoes.get(nome) || 0) + '"';
      if (conditional && req.headers['if-none-match'] === etag) { e.get304 = (e.get304 || 0) + 1; res.writeHead(304, { ETag: etag }); return res.end(); }
      e.get++; e.getBytes += buf.length;
      const responder = () => { res.writeHead(200, { "Content-Type": "application/json", "Content-Length": buf.length, ETag: etag }); res.end(buf); };
      const atraso = atrasos.get(nome); if (atraso) { atrasos.delete(nome); return setTimeout(responder, atraso); }
      return responder();
    }
    if (req.method === "DELETE") {
      const atraso = atrasos.get("DELETE:" + nome); atrasos.delete("DELETE:" + nome);
      const apagar = () => { const existia = objetos.delete(nome); versoes.set(nome, (versoes.get(nome) || 0) + 1); ent(nome).del = (ent(nome).del || 0) + 1; res.writeHead(existia ? 200 : 400, { "Content-Type": "application/json" }); res.end(existia ? "{}" : '{"statusCode":"404","error":"not_found"}'); };
      return atraso ? setTimeout(apagar, atraso) : apagar();
    }
    if (req.method === "POST") {
      const partes = []; req.on("data", (c) => partes.push(c));
      req.on("end", () => { if (falhas.has(nome)) { falhas.delete(nome); res.writeHead(500, { "Content-Type": "application/json" }); return res.end('{"error":"falha de teste"}'); } const buf = Buffer.concat(partes), e = ent(nome); e.post++; e.postBytes += buf.length; objetos.set(nome, buf); versoes.set(nome, (versoes.get(nome) || 0) + 1); res.writeHead(200, { "Content-Type": "application/json" }); res.end("{}"); });
      return;
    }
    res.writeHead(405); res.end();
  });
  return new Promise((ok) => srv.listen(porta, "127.0.0.1", () => ok({
    url: "http://127.0.0.1:" + srv.address().port, objetos, contagem,
    falharProximoPost(nome) { falhas.add(nome); },
    atrasarProximoGet(nome, ms) { atrasos.set(nome, ms); },
    atrasarProximoDelete(nome, ms) { atrasos.set("DELETE:" + nome, ms); },
    zerar() { contagem.clear(); },
    foto() { const o = {}; for (const [k, v] of contagem) o[k] = { ...v }; return o; },
    guardar(nome, buf) { objetos.set(nome, buf); versoes.set(nome, (versoes.get(nome) || 0) + 1); },
    fechar() { return new Promise((r) => { srv.closeAllConnections && srv.closeAllConnections(); srv.close(r); }); },
  })));
}
module.exports = { iniciar };
