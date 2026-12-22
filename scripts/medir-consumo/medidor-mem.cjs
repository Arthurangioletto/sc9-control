// Pré-carregado no servidor (NODE_OPTIONS="--expose-gc --require=.../medidor-mem.cjs"): acompanha o PICO de RSS/heap e,
// no sinal SIGWINCH, imprime "MEM {...}" com o pico desde o último sinal e o que ficou RETIDO depois de um gc() completo.
let picoRss = 0, picoHeap = 0;
const amostrar = () => { const m = process.memoryUsage(); if (m.rss > picoRss) picoRss = m.rss; if (m.heapUsed > picoHeap) picoHeap = m.heapUsed; };
setInterval(amostrar, 20).unref();
const mb = (x) => Math.round(x / 1048576 * 10) / 10;
process.on("SIGWINCH", () => {
  amostrar();
  const pico = { picoRssMB: mb(picoRss), picoHeapMB: mb(picoHeap) };
  if (global.gc) { global.gc(); global.gc(); }
  const m = process.memoryUsage();
  console.log("MEM " + JSON.stringify({ ...pico, retidoHeapMB: mb(m.heapUsed), rssAposGcMB: mb(m.rss), externoMB: mb(m.external + m.arrayBuffers), heapTotalMB: mb(m.heapTotal), codigoMB: mb(process.memoryUsage().rss - m.heapTotal - m.external) }));
  picoRss = m.rss; picoHeap = m.heapUsed;
});
