// Menos tráfego de dados: leitura do armazenamento uma vez por VERSÃO, 304/ETag, compressão, cabeçalhos enxutos e polls que pausam.
// Usa um Supabase falso em memória (scripts/medir-consumo) e o servidor real num processo à parte.
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), zlib = require("node:zlib");
const { subir, semear } = require("../scripts/medir-consumo/ambiente.cjs");
const raiz = path.join(__dirname, "..");
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));
const ler = (f) => fs.readFileSync(path.join(raiz, f), "utf8");
const gets = (amb, nome) => ((amb.fake.foto()[nome] || {}).get || 0) + ((amb.fake.foto()[nome] || {}).get404 || 0);
const get304 = (amb, nome) => (amb.fake.foto()[nome] || {}).get304 || 0;
const posts = (amb, nome) => (amb.fake.foto()[nome] || {}).post || 0;
async function comLink(amb) { const r = await amb.api("/api/vendedoras-link", { corpo: { acao: "gerar" }, cookie: amb.cookie }); assert.equal(r.status, 200); return r.dados.token; }
const snapPequeno = { pedidos: 80, lotes: 200, produtos: 40 };

test("10 leituras simultâneas (e mais 30 em seguida) do mesmo dado = 1 ida ao armazenamento", async () => {
  const amb = await subir(raiz);
  try {
    const k = await comLink(amb); // a gravação do link já deixa a cópia na memória (write-through)
    amb.fake.zerar();
    const todas = await Promise.all(Array.from({ length: 10 }, () => amb.api("/api/vendedoras/avisos?k=" + k)));
    assert.ok(todas.every((r) => r.status === 200));
    for (let i = 0; i < 30; i++) assert.equal((await amb.api("/api/vendedoras/avisos?k=" + k)).status, 200);
    assert.ok(gets(amb, "vendedoras-link.json") === 0, "o link foi gravado por este processo: lido da memória, 0 downloads");
    assert.ok(gets(amb, "avisos-vendedoras.json") <= 1, "avisos: no máximo 1 leitura para as 40 consultas, foram " + gets(amb, "avisos-vendedoras.json"));
    const c = await amb.api("/api/consumo", { cookie: amb.cookie });
    assert.equal(c.status, 200); assert.ok(c.dados.total.acertosDaMemoria >= 40);
  } finally { await amb.parar(); }
});

test("gravar atualiza a cópia na hora (quem lê depois vê o novo, sem baixar de novo) e falha de gravação descarta a cópia", async () => {
  const amb = await subir(raiz);
  try {
    const k = await comLink(amb);
    amb.fake.zerar();
    const novo = await amb.api("/api/vendedoras-link", { corpo: { acao: "gerar" }, cookie: amb.cookie });
    assert.notEqual(novo.dados.token, k);
    assert.equal((await amb.api("/api/vendedoras/avisos?k=" + k)).status, 401, "o link antigo para de valer na hora");
    assert.equal((await amb.api("/api/vendedoras/avisos?k=" + novo.dados.token)).status, 200);
    assert.equal(gets(amb, "vendedoras-link.json"), 0, "nenhuma releitura depois de gravar");
    // gravação que falha: a cópia não pode ficar com o que NÃO foi gravado
    amb.fake.falharProximoPost("vendedoras-link.json");
    const falha = await amb.api("/api/vendedoras-link", { corpo: { acao: "gerar" }, cookie: amb.cookie });
    assert.equal(falha.status, 500);
    const antes = gets(amb, "vendedoras-link.json");
    assert.equal((await amb.api("/api/vendedoras/avisos?k=" + novo.dados.token)).status, 200, "o link que ficou gravado continua valendo");
    assert.ok(gets(amb, "vendedoras-link.json") > antes, "depois da falha a próxima leitura confere no armazenamento");
  } finally { await amb.parar(); }
});

test("a cópia é conferida de tempos em tempos: mudança feita POR FORA aparece, e sem mudança vem 304 (nada baixado)", async () => {
  const amb = await subir(raiz, { env: { OBJ_CACHE_TTL_MS: "400" } });
  try {
    const k = await comLink(amb);
    await dormir(500); // a cópia gravada ainda não tem ETag: a 1ª conferência baixa uma vez e guarda o ETag
    assert.equal((await amb.api("/api/vendedoras/avisos?k=" + k)).status, 200);
    amb.fake.zerar();
    await dormir(500);
    assert.equal((await amb.api("/api/vendedoras/avisos?k=" + k)).status, 200);
    assert.ok(get304(amb, "vendedoras-link.json") >= 1, "conferência condicional respondida com 304");
    assert.equal(((amb.fake.foto()["vendedoras-link.json"] || {}).getBytes || 0), 0, "304 não baixa corpo");
    // alguém troca o link direto no bucket
    amb.fake.guardar("vendedoras-link.json", Buffer.from(JSON.stringify({ token: "trocado-por-fora-" + "x".repeat(20), criadoEm: new Date().toISOString() })));
    await dormir(500);
    assert.equal((await amb.api("/api/vendedoras/avisos?k=" + k)).status, 401, "depois do prazo a mudança de fora vale");
  } finally { await amb.parar(); }
});

test("OBJ_CACHE=0 volta ao comportamento antigo (cada consulta lê do armazenamento)", async () => {
  const amb = await subir(raiz, { env: { OBJ_CACHE: "0" } });
  try {
    const k = await comLink(amb);
    amb.fake.zerar();
    for (let i = 0; i < 5; i++) await amb.api("/api/vendedoras/avisos?k=" + k);
    assert.ok(gets(amb, "vendedoras-link.json") >= 5);
  } finally { await amb.parar(); }
});

test("snapshot do SC9: depois do /api/save fica na memória; consultas das vendedoras não baixam o SC9 de novo", async () => {
  const amb = await subir(raiz);
  try {
    const { snap } = await semear(amb, snapPequeno);
    const k = await comLink(amb);
    amb.fake.zerar();
    const ped = snap.orders[0].pedido;
    for (let i = 0; i < 10; i++) { assert.equal((await amb.api("/api/vendedoras/pedido?k=" + k + "&pedido=" + ped)).status, 200); await amb.api("/api/vendedoras/bloqueados?k=" + k); }
    assert.equal(gets(amb, "latest.json"), 0, "20 consultas, 0 downloads do SC9");
    assert.equal(gets(amb, "pedidos-indice.json"), 0);
    const r = await amb.api("/api/vendedoras/pedido?k=" + k + "&pedido=" + ped);
    assert.equal(r.dados.achado, true, "o resultado é o mesmo");
  } finally { await amb.parar(); }
});

test("histórico do painel: consultas seguidas ao dashboard não regravam o arquivo a cada vez", async () => {
  const amb = await subir(raiz);
  try {
    await semear(amb, snapPequeno);
    amb.fake.zerar();
    for (let i = 0; i < 12; i++) { const r = await amb.api("/api/dashboard", { cookie: amb.cookie }); assert.equal(r.status, 200); await dormir(120); }
    assert.ok(posts(amb, "dashboard-historico.json") <= 1, "no máximo 1 gravação do histórico, foram " + posts(amb, "dashboard-historico.json"));
    const r = await amb.api("/api/dashboard", { cookie: amb.cookie });
    assert.ok(Array.isArray(r.dados.tendenciaDiaria) && r.dados.tendenciaDiaria.length >= 1, "a tendência do dia continua no painel");
  } finally { await amb.parar(); }
});

test("/api/load: ETag e 304 vazio quando o SC9 não mudou; gzip na resposta; JSON sem CSP, páginas com CSP", async () => {
  const amb = await subir(raiz);
  try {
    await semear(amb, snapPequeno);
    const h = { Cookie: amb.cookie, "Accept-Encoding": "gzip" };
    const a = await fetch(amb.base + "/api/load", { headers: h });
    assert.equal(a.status, 200); assert.equal(a.headers.get("content-encoding"), "gzip");
    const et = a.headers.get("etag"); assert.ok(et);
    await a.arrayBuffer();
    const b = await fetch(amb.base + "/api/load", { headers: { ...h, "If-None-Match": et } });
    assert.equal(b.status, 304); assert.equal((await b.arrayBuffer()).byteLength, 0);
    assert.equal(a.headers.get("content-security-policy"), null, "resposta JSON sem CSP (só vale em página)");
    const pagina = await fetch(amb.base + "/", { headers: { "Accept-Encoding": "identity" } });
    assert.ok(pagina.headers.get("content-security-policy"), "a página continua com CSP");
  } finally { await amb.parar(); }
});

function crua(base, rota, cab = {}) { // sem descompressão automática: mede o que viaja pela rede
  return new Promise((ok, falha) => {
    const u = new URL(base + rota);
    require("node:http").get({ host: u.hostname, port: u.port, path: u.pathname, headers: cab }, (res) => {
      const p = []; res.on("data", (c) => p.push(c)); res.on("end", () => ok({ status: res.statusCode, headers: res.headers, corpo: Buffer.concat(p) }));
    }).on("error", falha);
  });
}
test("bundle.js e demais arquivos do app: brotli/gzip com ETag; 304 sem corpo; pequeno perto do original", async () => {
  const amb = await subir(raiz);
  try {
    const original = fs.statSync(path.join(raiz, "bundle.js")).size;
    const r = await crua(amb.base, "/bundle.js", { "Accept-Encoding": "br, gzip" });
    assert.equal(r.headers["content-encoding"], "br");
    assert.ok(r.corpo.length < original / 3, "br " + r.corpo.length + " < " + original / 3);
    const r2 = await crua(amb.base, "/bundle.js", { "Accept-Encoding": "br, gzip", "If-None-Match": r.headers.etag });
    assert.equal(r2.status, 304); assert.equal(r2.corpo.length, 0);
    const g = await crua(amb.base, "/vendor-jszip.js", { "Accept-Encoding": "gzip" });
    assert.equal(g.headers["content-encoding"], "gzip");
  } finally { await amb.parar(); }
});

test("/api/consumo: só administrador", async () => {
  const amb = await subir(raiz);
  try {
    const sem = await amb.api("/api/consumo");
    assert.ok([401, 403].includes(sem.status));
    const adm = await amb.api("/api/consumo", { cookie: amb.cookie });
    assert.equal(adm.status, 200); assert.ok(adm.dados.cache && adm.dados.total);
  } finally { await amb.parar(); }
});

test("polls pausam com a aba oculta (telas que atualizam sozinhas)", () => {
  const casos = [
    ["pedidos-fixados.js", /setInterval\(\(\) => \{ if \(!document\.hidden\) carregar\(\); \}, 60000\)/],
    ["ocorrencias-ui.js", /setInterval\(\(\) => \{ if \(!root\.document\.hidden\) carregar\(\); \}, 60000\)/],
    ["receiving-ui.js", /if\(!document\.hidden\)reload\(\)/],
    ["indicador-i09-ui.js", /if \(document\.hidden\) \{ if \(vivo\) t = setTimeout\(checar, 20000\); return; \}/],
    ["entradas-tdc-ui.js", /if\(document\.hidden\)\{if\(vivo\)t=setTimeout\(checar,20000\);return;\}/],
    ["vendedoras.js", /if \(root\.document\.hidden \|\| !chaveLink/],
    ["solicitacoes-ui.js", /!root\.document\.hidden && u\.ctx/],
    ["prioridades.js", /if \(!root\.document\.hidden\) carregar\(true\)/],
    ["fechamento-dia-ui.js", /!root\.document\.hidden && estado\.dia/],
    ["expedicao-ui.js", /if \(doc\.hidden \|\| !ui\.montada/],
    ["atraso-painel-ui.js", /if \(!document\.hidden\) ir\(1\)/],
    ["historico-atraso.js", /if \(!estado\.p \|\| document\.hidden\) return/],
  ];
  for (const [f, re] of casos) assert.match(ler(f), re, f + " precisa pausar com a aba oculta");
  // ao voltar à aba (visível), atualiza na hora
  assert.match(ler("pedidos-fixados.js"), /addEventListener\('visibilitychange', \(\) => \{ if \(!document\.hidden\) carregar\(\); \}\)/);
  assert.match(ler("ocorrencias-ui.js"), /const volta = \(\) => \{ if \(!root\.document\.hidden\) carregar\(\); \};[\s\S]*addEventListener\('visibilitychange', volta\)[\s\S]*removeEventListener\('visibilitychange', volta\)/);
  assert.match(ler("receiving-ui.js"), /volta=\(\)=>\{if\(!document\.hidden\)reload\(\);\};document\.addEventListener\('visibilitychange',volta\)[\s\S]*removeEventListener\('visibilitychange',volta\)/);
});

test("Saída e Recebimento do painel: recuam (até 15 s) depois de ~10 min sem mudança e voltam ao normal quando muda", () => {
  const b = ler("bundle.js");
  assert.match(b, /Math\.min\(15e3,4e3\*\(1\+Math\.floor\(\(window\.__sc9OcS\|\|0\)\/25\)\)\)/);
  assert.match(b, /Math\.min\(15e3,5e3\*\(1\+Math\.floor\(\(window\.__sc9OcR\|\|0\)\/40\)\)\)/);
  assert.match(b, /window\.__sc9OcS=0,B\.current=Ee\.versao/); assert.match(b, /window\.__sc9OcR=0,Nt\.current=fe\.versao/);
  // tempo PARADO até chegar a 15 s, somando cada degrau (simula o mesmo cálculo do bundle): ~10 min nos dois
  const ate15 = (base, n) => { let t = 0, c = 0; for (;;) { const iv = Math.min(15e3, base * (1 + Math.floor(c / n))); if (iv >= 15e3) return t; t += iv; c++; } };
  assert.ok(Math.abs(ate15(4e3, 25) - 600e3) <= 15e3, "Saída chega a 15 s em ~10 min: " + ate15(4e3, 25) / 1e3 + " s");
  assert.ok(Math.abs(ate15(5e3, 40) - 600e3) <= 15e3, "Recebimento chega a 15 s em ~10 min: " + ate15(5e3, 40) / 1e3 + " s");
});

// ---- correções da revisão independente ----
test("corrida: leitura lenta de conferência do índice não sobrescreve o /api/save novo (pedido novo não vira 'não existe')", async () => {
  const amb = await subir(raiz, { env: { SNAPSHOT_TTL_MS: "300", ENABLE_DEBUG: "1" } });
  try {
    await semear(amb, snapPequeno);
    const novo = require("../scripts/medir-consumo/gerar-dados.cjs").snapshot({ ...snapPequeno, pedidos: 81 });
    const ped = novo.orders[80].pedido;
    const noIndice = async () => (await amb.api("/api/debug-pedido?pedido=" + ped, { cookie: amb.cookie })).dados.noIndice;
    assert.ok(!(await noIndice()), "antes do SC9 novo o pedido não existe");
    await dormir(400); // passa o prazo curto: a próxima consulta confere no armazenamento
    amb.fake.atrasarProximoGet("pedidos-indice.json", 900); // e essa conferência volta devagar, com o índice ANTIGO
    const lenta = noIndice();
    await dormir(150);
    const r = await amb.api("/api/save", { corpo: novo, cookie: amb.cookie, gzip: true });
    assert.equal(r.status, 200);
    await lenta; await dormir(50);
    assert.ok(await noIndice(), "o pedido do SC9 novo continua existindo (a leitura lenta não restaurou o índice antigo)");
  } finally { await amb.parar(); }
});

test("gravar confere com o armazenamento antes: o que foi escrito FORA do app não é sobrescrito (304 quando nada mudou)", async () => {
  const amb = await subir(raiz);
  try {
    const fixar = (pedido) => amb.api("/api/pedidos-fixados", { corpo: { acao: "fixar", pedido }, cookie: amb.cookie });
    assert.equal((await fixar("111111")).status, 200);
    assert.equal((await fixar("222222")).status, 200); // 2ª gravação: a 1ª conferência baixa e guarda o ETag
    amb.fake.zerar();
    assert.equal((await fixar("333333")).status, 200);
    // alguém escreve direto no bucket (outro item) e depois o app grava
    const atual = JSON.parse(amb.fake.objetos.get("pedidos-fixados.json").toString("utf8").startsWith("{") ? amb.fake.objetos.get("pedidos-fixados.json").toString("utf8") : zlib.gunzipSync(amb.fake.objetos.get("pedidos-fixados.json")).toString("utf8"));
    atual.itens.push({ pedido: "999999", nota: "escrito por fora", por: "outra pessoa", em: new Date().toISOString() });
    amb.fake.guardar("pedidos-fixados.json", Buffer.from(JSON.stringify(atual)));
    const r = await fixar("444444");
    assert.equal(r.status, 200);
    const peds = r.dados.itens.map((i) => i.pedido).sort();
    assert.deepEqual(peds, ["111111", "222222", "333333", "444444", "999999"], "os itens de fora e os do app ficam juntos");
    // sem mudança por fora: a conferência é 304 (nada baixado). Depois de uma gravação do app o ETag ainda não é conhecido (1ª conferência baixa);
    // "nota" de pedido não fixado não grava nada, então as conferências seguintes são condicionais.
    const semGravar = () => amb.api("/api/pedidos-fixados", { corpo: { acao: "nota", pedido: "777777", nota: "x" }, cookie: amb.cookie });
    assert.equal((await semGravar()).status, 400);
    amb.fake.zerar();
    assert.equal((await semGravar()).status, 400);
    assert.equal((await semGravar()).status, 400);
    assert.ok(get304(amb, "pedidos-fixados.json") >= 2, "conferência condicional respondida com 304");
    assert.equal(((amb.fake.foto()["pedidos-fixados.json"] || {}).getBytes || 0), 0, "304 não baixa corpo");
  } finally { await amb.parar(); }
});

test("OBJ_CACHE=0 desliga também a cópia do SC9 e a do índice (cada consulta lê do armazenamento)", async () => {
  const amb = await subir(raiz, { env: { OBJ_CACHE: "0" } });
  try {
    const { snap } = await semear(amb, snapPequeno);
    const k = await comLink(amb);
    amb.fake.zerar();
    const ped = snap.orders[0].pedido;
    for (let i = 0; i < 4; i++) assert.equal((await amb.api("/api/vendedoras/pedido?k=" + k + "&pedido=" + ped)).dados.achado, true);
    assert.ok(gets(amb, "latest.json") + get304(amb, "latest.json") >= 4 || gets(amb, "pedidos-indice.json") >= 4, "SC9/índice lidos do armazenamento a cada consulta: latest " + gets(amb, "latest.json") + ", índice " + gets(amb, "pedidos-indice.json"));
  } finally { await amb.parar(); }
});

// carrega só o trecho de leitura/gravação do armazenamento do server.js (sem subir o servidor) para testar corridas com atrasos controlados
async function comObj(fn) {
  const fake = await require("../scripts/medir-consumo/fake-supabase.cjs").iniciar();
  const src = fs.readFileSync(path.join(raiz, "server.js"), "utf8").replace(/\r\n/g, "\n");
  const trecho = src.slice(src.indexOf("const objUrl ="), src.indexOf("const loadControle")) + "\n" + src.slice(src.indexOf("async function objDelete"), src.indexOf("// Índice dos dias que têm bipe guardado"));
  const antigo = process.env.OBJ_CACHE; delete process.env.OBJ_CACHE;
  const mod = new Function("SB_URL", "SB_KEY", "SB_BUCKET", "LOCAL_DIR", "crypto", "zlib", "util", "fs", "path", "fetch", trecho + "\nreturn { objLoad, objSave, objDelete, objLoadParaGravar };")(fake.url, "k", "b", "/tmp/nao-usado", require("node:crypto"), zlib, require("node:util"), fs, path, globalThis.fetch);
  if (antigo !== undefined) process.env.OBJ_CACHE = antigo;
  try { await fn(mod, fake); } finally { await fake.fechar(); }
}
test("apagar: leitura que cruzou o DELETE não guarda o conteúdo apagado", async () => {
  await comObj(async (o, fake) => {
    // (a) leitura começa antes do DELETE e volta depois dele
    fake.guardar("x.json", Buffer.from('{"a":1}'));
    fake.atrasarProximoGet("x.json", 300);
    const lenta = o.objLoad("x.json");
    await dormir(40);
    await o.objDelete("x.json");
    assert.deepEqual(await lenta, { a: 1 }); // quem já estava lendo recebe o que leu...
    assert.equal(await o.objLoad("x.json"), null, "...mas a cópia não guardou o apagado");
    // (b) leitura começa DURANTE o DELETE, devolve o conteúdo antigo e termina antes dele
    fake.guardar("y.json", Buffer.from('{"b":2}'));
    fake.atrasarProximoDelete("y.json", 300);
    const apagando = o.objDelete("y.json");
    await dormir(40);
    assert.deepEqual(await o.objLoad("y.json"), { b: 2 });
    await apagando;
    assert.equal(await o.objLoad("y.json"), null, "depois do DELETE a cópia feita durante ele foi descartada");
  });
});

test("consulta comum da saída dos pedidos (fixados/rastreio) não confere o armazenamento a cada vez: só quem vai gravar confere", async () => {
  const amb = await subir(raiz);
  try {
    assert.equal((await amb.api("/api/pedidos-fixados", { corpo: { acao: "fixar", pedido: "123456" }, cookie: amb.cookie })).status, 200);
    amb.fake.zerar();
    for (let i = 0; i < 5; i++) assert.equal((await amb.api("/api/pedidos-fixados", { cookie: amb.cookie })).status, 200);
    assert.equal(gets(amb, "atraso-saidas.json") + get304(amb, "atraso-saidas.json"), 0, "5 consultas, 0 idas ao armazenamento para atraso-saidas.json");
  } finally { await amb.parar(); }
});
