// Pré-carregado no servidor (NODE_OPTIONS="--expose-gc --require=.../medidor-mem.cjs"): acompanha o PICO de RSS/heap e,
// no sinal SIGWINCH, imprime "MEM {...}" com o pico desde o último sinal e o que ficou RETIDO depois de um gc() completo.
let picoRss = 0, picoHeap = 0;
const amostrar = () => { const m = process.memoryUsage(); if (m.rss > picoRss) picoRss = m.rss; if (m.heapUsed > picoHeap) picoHeap = m.heapUsed; };
setInterval(amostrar, 20).unref();
const { monitorEventLoopDelay } = require("perf_hooks");
const atrasoLoop = monitorEventLoopDelay({ resolution: 10 }); atrasoLoop.enable();
const mb = (x) => Math.round(x / 1048576 * 10) / 10;
process.on("SIGWINCH", () => {
  amostrar();
  const pico = { picoRssMB: mb(picoRss), picoHeapMB: mb(picoHeap) };
  if (global.gc) { global.gc(); global.gc(); }
  const m = process.memoryUsage();
  const loop = { loopP99ms: Math.round(atrasoLoop.percentile(99) / 1e5) / 10, loopMaxMs: Math.round(atrasoLoop.max / 1e5) / 10 }; atrasoLoop.reset();
  console.log("MEM " + JSON.stringify({ ...pico, ...loop, retidoHeapMB: mb(m.heapUsed), rssAposGcMB: mb(m.rss), externoMB: mb(m.external + m.arrayBuffers), heapTotalMB: mb(m.heapTotal), codigoMB: mb(process.memoryUsage().rss - m.heapTotal - m.external) }));
  picoRss = m.rss; picoHeap = m.heapUsed;
});

// PERFIL=1: perfil de alocações AINDA VIVAS (amostragem) — quem segura a memória no fim. Começa 1 s depois da subida (o server.js liga o dele antes; este o substitui).
if (process.env.PERFIL === "1") {
  const insp = require("node:inspector"), sess = new insp.Session(); sess.connect();
  setTimeout(() => { sess.post("HeapProfiler.enable"); sess.post("HeapProfiler.startSampling", { samplingInterval: 32768 }); }, 1000).unref();
  process.on("SIGWINCH", () => setTimeout(() => sess.post("HeapProfiler.getSamplingProfile", (err, r) => {
    if (err || !r) return console.log("PERFIL erro " + (err && err.message));
    const acc = new Map();
    (function walk(n) { const f = n.callFrame || {}; const k = (f.functionName || "(anon)") + " " + String(f.url || "").split("/").slice(-1)[0] + ":" + f.lineNumber; acc.set(k, (acc.get(k) || 0) + (n.selfSize || 0)); for (const c of n.children || []) walk(c); })(r.profile.head);
    console.log("PERFIL " + JSON.stringify([...acc.entries()].sort((x, y) => y[1] - x[1]).slice(0, 18).map(([k, v]) => Math.round(v / 1048576 * 10) / 10 + "MB " + k)));
  }), 50).unref());
}
// CPUPROF=1: perfil de CPU (tempo próprio por função); SIGTERM grava o resumo e sai. Só para achar onde o tempo vai.
if (process.env.CPUPROF === "1") {
  const insp = require("node:inspector"), sess2 = new insp.Session(); sess2.connect();
  sess2.post("Profiler.enable"); sess2.post("Profiler.setSamplingInterval", { interval: 1000 }); sess2.post("Profiler.start");
  process.on("SIGTERM", () => sess2.post("Profiler.stop", (err, r) => {
    if (r) {
      const nodes = new Map(r.profile.nodes.map((n) => [n.id, n])), tempo = new Map(), dt = r.profile.timeDeltas;
      r.profile.samples.forEach((id, i) => { tempo.set(id, (tempo.get(id) || 0) + (dt[i] || 0)); });
      const acc = new Map();
      for (const [id, t] of tempo) { const f = nodes.get(id).callFrame; const k = (f.functionName || "(anon)") + " " + String(f.url || "").split("/").slice(-1)[0] + ":" + f.lineNumber; acc.set(k, (acc.get(k) || 0) + t); }
      require("fs").writeFileSync(process.env.CPUPROF_SAIDA || "/tmp/cpuprof.json", JSON.stringify([...acc.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([k, v]) => Math.round(v / 1000) + "ms " + k), null, 1));
    }
    process.exit(0);
  }));
}
