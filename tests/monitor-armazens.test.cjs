// Monitor ao vivo: Cambuci e Tamboré são calculados separados, cada um só com os seus pedidos.
const test = require("node:test"), assert = require("node:assert/strict");
const path = require("node:path");
const { subir } = require("../scripts/medir-consumo/ambiente.cjs");
const raiz = path.join(__dirname, "..");

test("/api/dashboard separa Cambuci e Tamboré (só os pedidos de cada um)", async () => {
  const amb = await subir(raiz);
  try {
    const agora = Date.now(), h = (n) => new Date(agora - n * 3600000).toISOString();
    const base = (pedido, armazem, extra) => ({ pedido, armazem, nome: "CLIENTE " + pedido, cliente: "1", qt: 10, itens: 1, status: "Pendente", dt: h(1), dtLiberacaoHora: h(1), ...extra });
    const snap = {
      orders: [
        base("00000101", "Cambuci"), base("00000102", "Cambuci"),
        base("00001234", "Tambore"), base("00001235", "Tamboré", { qt: 5 }), base("00001236", "Tambore", { nome: "IMPLACIL FILIAL" }),
      ],
      items: [], itemNames: [], warehousesPresent: ["Cambuci", "Tambore"], cutoff: new Date().toISOString().slice(0, 10),
      entregaPresent: false, entregaCounts: [], entregaInfo: [], saldoPorLote: [], sc5PorPedido: [], valores: [], faturamento: [], savedAt: agora,
    };
    const r = await amb.api("/api/save", { corpo: snap, cookie: amb.cookie, gzip: true });
    assert.equal(r.status, 200, JSON.stringify(r.dados).slice(0, 300));
    const c = await amb.api("/api/dashboard", { cookie: amb.cookie });
    const t = await amb.api("/api/dashboard?armazem=Tambore", { cookie: amb.cookie });
    assert.equal(c.status, 200); assert.equal(t.status, 200);
    assert.equal(c.dados.armazem, "Cambuci"); assert.equal(t.dados.armazem, "Tambore");
    assert.equal(c.dados.totalPedidos, 2, "Cambuci: só os 2 dele");
    assert.equal(t.dados.totalPedidos, 2, "Tamboré: os 2 dele, sem a transferência interna (IMPLACIL)");
    assert.equal(c.dados.emProcesso, 2); assert.equal(t.dados.emProcesso, 2);
    // histórico de cada um é guardado à parte
    assert.ok(t.dados.historico && Object.keys(t.dados.historico).length >= 1);
    const lixo = await amb.api("/api/dashboard?armazem=BH", { cookie: amb.cookie });
    assert.equal(lixo.dados.armazem, "Cambuci", "armazém desconhecido cai no Cambuci");
  } finally { await amb.parar(); }
});
