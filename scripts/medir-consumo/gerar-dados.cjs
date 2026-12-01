// Snapshot de TESTE realista e grande (nada aqui é dado real): milhares de pedidos/itens e um saldoPorLote grande.
// Determinístico (gerador pseudoaleatório com semente), pra "antes" e "depois" medirem exatamente o mesmo dado.
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function snapshot({ pedidos = 6000, lotes = 20000, produtos = 3000, semente = 7, agora = Date.now() } = {}) {
  const r = rng(semente), pick = (a) => a[Math.floor(r() * a.length)];
  const arms = ["Cambuci", "Cambuci", "Cambuci", "Cambuci", "Tamboré", "BH", "RJ", "DF", "CE"];
  const nomesCli = ["FARMACIA SAO JOAO", "DROGARIA CENTRAL", "HOSPITAL SANTA CLARA", "CLINICA VIVA", "DISTRIBUIDORA NORTE", "UPA MUNICIPAL", "LABORATORIO ALFA", "DROGASIL UNIDADE", "PHARMA BRASIL", "MEDCENTER SUL"];
  const transp = ["2", "4", "10023", "10085", "6", ""];
  const itemNames = [];
  for (let p = 0; p < produtos; p++) itemNames.push(["P" + String(p).padStart(5, "0"), "PRODUTO FARMACEUTICO " + p + " " + pick(["COMPRIMIDO 500MG", "SOLUCAO INJETAVEL 10ML", "POMADA 30G", "XAROPE 120ML", "CAPSULA 20MG"]) + " CX " + (1 + Math.floor(r() * 50))]);
  const orders = [], items = [], valores = [], faturamento = [], entregaCounts = [], sc5PorPedido = [];
  const dia = 86400000;
  for (let i = 0; i < pedidos; i++) {
    const ped = String(100000 + i).padStart(8, "0"), arm = pick(arms);
    const idade = i > pedidos - 700 ? r() * 0.9 * dia : r() * 29 * dia; // ~700 pedidos de hoje, o resto dos últimos 30 dias
    const lib = agora - idade, ok = idade > 2 * dia || r() < 0.4;
    const pickStart = new Date(lib + 600000 * r()).toISOString(), pickEnd = ok || r() < 0.6 ? new Date(lib + 3600000 * (1 + r() * 3)).toISOString() : null;
    const confEnd = pickEnd && (ok || r() < 0.5) ? new Date(Date.parse(pickEnd) + 1800000 * r()).toISOString() : null;
    const nf = confEnd && (ok || r() < 0.5) ? String(500000 + i) : "";
    const n = 1 + Math.floor(r() * 9); let qt = 0;
    for (let k = 0; k < n; k++) {
      const q = 1 + Math.floor(r() * 40), prod = itemNames[Math.floor(r() * produtos)][0]; qt += q;
      items.push({ pedido: ped, produto: prod, lote: "L" + Math.floor(r() * lotes), qt: q, armazem: arm, confEnd, pickEnd, pickStart, separador: "SEP" + Math.floor(r() * 12), conferente: "CONF" + Math.floor(r() * 8), status: nf ? "Enviado" : "Pendente" });
    }
    orders.push({ pedido: ped, armazem: arm, nome: pick(nomesCli) + " " + (i % 400), cliente: String(1000 + (i % 400)), qt, itens: n, status: nf ? "Enviado" : confEnd ? "Conferido" : pickEnd ? "Separado" : "Pendente", dt: new Date(lib).toISOString(), dtLiberacaoHora: new Date(lib).toISOString(), pickStart, pickEnd, confEnd, nf, separador: "SEP" + (i % 12), conferente: "CONF" + (i % 8), transportadora: pick(["BRASIL", "TCS", "SAO PAULO", ""]) });
    if (nf) { valores.push([nf, { fatura: Math.round(r() * 2e5) / 100, mercad: Math.round(r() * 2e5) / 100 }]); faturamento.push([nf, new Date(Date.parse(confEnd) + 3600000).toISOString()]); }
    entregaCounts.push([ped, 1]); sc5PorPedido.push([ped, pick(transp)]);
  }
  const saldoPorLote = [];
  for (let l = 0; l < lotes; l++) saldoPorLote.push(["L" + l, { produto: itemNames[l % produtos][0], porArmazem: [["01", Math.floor(r() * 500)], ["02", Math.floor(r() * 50)], ["59", Math.floor(r() * 20)]], itens: [{ validade: "2027-0" + (1 + (l % 9)) + "-15", endereco: "R" + (l % 90) + "-P" + (l % 14) + "-N" + (l % 6) }] }]);
  return { orders, items, itemNames, warehousesPresent: ["Cambuci", "Tamboré", "BH", "RJ", "DF", "CE"], cutoff: new Date(agora).toISOString().slice(0, 10), entregaPresent: true, entregaCounts, entregaInfo: [], sf2Present: true, faturamento, valores, saldoPorLote, sc5PorPedido, trendHistory: [] };
}
module.exports = { snapshot };
if (require.main === module) { const s = snapshot(); const j = JSON.stringify(s); console.log("pedidos", s.orders.length, "itens", s.items.length, "lotes", s.saldoPorLote.length, "JSON", (j.length / 1e6).toFixed(1) + " MB", "gzip", (require("zlib").gzipSync(j).length / 1e6).toFixed(2) + " MB"); }
