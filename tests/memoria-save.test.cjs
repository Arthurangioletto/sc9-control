// Menos memória no /api/save e nas leituras repetidas: gravação em lotes (idêntica ao JSON.stringify), snapshot servido comprimido,
// pedidos fixados e Monitor sem refazer o trabalho a cada consulta. Supabase falso em memória + servidor real.
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path"), zlib = require("node:zlib");
const { subir, semear } = require("../scripts/medir-consumo/ambiente.cjs");
const { snapshot } = require("../scripts/medir-consumo/gerar-dados.cjs");
const raiz = path.join(__dirname, "..");
const lerObjeto = (amb, nome) => { const b = amb.fake.objetos.get(nome); return JSON.parse((b[0] === 0x1f && b[1] === 0x8b ? zlib.gunzipSync(b) : b).toString("utf8")); };

test("SC9 grande: o que é gravado (em lotes, direto no gzip) é igual ao enviado; /api/load devolve o mesmo, comprimido e com 304", async () => {
  const amb = await subir(raiz);
  try {
    const enviado = snapshot({ pedidos: 2600, lotes: 300, produtos: 80 });
    const r = await amb.api("/api/save", { corpo: enviado, cookie: amb.cookie, gzip: true });
    assert.equal(r.status, 200, JSON.stringify(r.dados).slice(0, 200));
    const gravado = lerObjeto(amb, "latest.json");
    const { savedAt, ...resto } = gravado;
    assert.ok(savedAt);
    assert.deepEqual(resto, JSON.parse(JSON.stringify(enviado)), "latest.json = o SC9 enviado");
    const indice = lerObjeto(amb, "pedidos-indice.json");
    assert.equal(Object.keys(indice.pedidos).length, 2600);
    const bruto = amb.fake.objetos.get("latest.json");
    assert.equal(bruto[0], 0x1f, "gravado comprimido");
    const l1 = await amb.api("/api/load", { cookie: amb.cookie });
    assert.equal(l1.status, 200);
    assert.deepEqual(l1.dados.orders, JSON.parse(JSON.stringify(enviado)).orders);
    assert.ok(l1.headers.get("etag"));
    const l2 = await fetch(amb.base + "/api/load", { headers: { Cookie: amb.cookie, "If-None-Match": l1.headers.get("etag") } });
    assert.equal(l2.status, 304);
  } finally { await amb.parar(); }
});

test("pedidos fixados: a Saída aparece (1º registro), sem reler o arquivo de saídas a cada consulta", async () => {
  const amb = await subir(raiz);
  try {
    const { snap } = await semear(amb, { pedidos: 60, lotes: 50, produtos: 20 });
    const ped = snap.orders[5].pedido.replace(/^0+/, "");
    assert.equal((await amb.api("/api/pedidos-fixados", { corpo: { acao: "fixar", pedido: ped }, cookie: amb.cookie })).status, 200);
    const b = await amb.api("/api/saida/bipar", { corpo: { pedido: ped }, cookie: amb.cookie });
    assert.equal(b.status, 200, JSON.stringify(b.dados));
    const g1 = await amb.api("/api/pedidos-fixados", { cookie: amb.cookie });
    assert.equal(g1.status, 200);
    assert.equal(g1.dados.itens.length, 1);
    assert.equal(g1.dados.saidas[ped], b.dados.entry.registradoEm, "1º registro da Saída");
    amb.fake.zerar();
    for (let i = 0; i < 15; i++) assert.equal((await amb.api("/api/pedidos-fixados", { cookie: amb.cookie })).status, 200);
    const f = amb.fake.foto();
    assert.ok(((f["atraso-saidas.json"] || {}).get || 0) <= 1, "arquivo de saídas lido no máximo 1 vez em 15 consultas");
    assert.ok(((f["pedidos-fixados.json"] || {}).get || 0) <= 1, "arquivo de fixados lido no máximo 1 vez em 15 consultas");
    // outro bipe depois: a consulta seguinte já enxerga (o mapa de bipes é refeito quando o conteúdo muda)
    const ped2 = snap.orders[6].pedido.replace(/^0+/, "");
    await amb.api("/api/pedidos-fixados", { corpo: { acao: "fixar", pedido: ped2 }, cookie: amb.cookie });
    const b2 = await amb.api("/api/saida/bipar", { corpo: { pedido: ped2 }, cookie: amb.cookie });
    const g2 = await amb.api("/api/pedidos-fixados", { cookie: amb.cookie });
    assert.equal(g2.dados.saidas[ped2], b2.dados.entry.registradoEm);
  } finally { await amb.parar(); }
});
