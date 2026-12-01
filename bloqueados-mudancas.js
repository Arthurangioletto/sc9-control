/* Bloqueios: "o que mudou desde a última carga" (novos, liberados e os mais antigos). Função pura.
 * Usa a MESMA lista de `bloqueados.js` (mesmas regras: IMPLACIL fora, códigos de crédito/estoque), então o total daqui é o do cartão e o da aba.
 * Para comparar guarda-se SÓ o conjunto de números de pedido bloqueados da carga anterior (poucos bytes, em `cargas-meta.json`), nunca a lista inteira
 * nem nada dentro do snapshot. As linhas bloqueadas continuam FORA de todas as contas e análises do SC9. */
(function (root) {
  'use strict';
  const B = typeof require === 'function' ? require('./bloqueados.js') : root.SC9Bloqueados;
  const MAX_GUARDADOS = 20000; // teto do conjunto guardado (cada pedido ocupa ~10 bytes)
  const TOP = 10;
  const iso = (v) => { if (!v) return ''; const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); };

  // Lista atual (a canônica de bloqueados.js). `completo` falso quando a lista do módulo foi cortada em MAX_LINHAS.
  function atuais(snapshot, agora) {
    const l = B.listar(snapshot, { agora: agora instanceof Date ? agora : new Date() });
    return { semBase: l.semBase, pedidos: l.pedidos, total: l.total, completo: l.pedidos.length === l.total };
  }
  // Conjunto a guardar depois de uma carga: só os números.
  function conjuntoParaGuardar(snapshot) {
    const a = atuais(snapshot);
    if (a.semBase) return null;
    return a.pedidos.map((x) => x.pedido).slice(0, MAX_GUARDADOS);
  }
  const registro = (snapshot) => { const p = conjuntoParaGuardar(snapshot); return p ? { em: iso(snapshot && snapshot.savedAt), pedidos: p } : null; };

  /* meta: { bloqueios: { atual: { em, pedidos }, anterior: { em, pedidos } } } (ou null).
   * Com o registro em dia (atual = carga que está salva), a base de comparação é `anterior`; se o registro está atrás da carga salva, é o próprio `atual`. */
  function comparar({ snapshot, meta, agora, soContagem } = {}) {
    const a = atuais(snapshot, agora);
    const base = { atualizadoEm: iso(snapshot && snapshot.savedAt), anteriorEm: '', semBase: a.semBase, semComparacao: false, motivoSem: '', total: a.total, novos: 0, liberados: 0, incompleto: !a.completo };
    if (a.semBase) return Object.assign(base, { semComparacao: true, motivoSem: 'A base salva do SC9 é de antes desta função. Carregue o SC9 de novo.' });
    const b = meta && meta.bloqueios && typeof meta.bloqueios === 'object' ? meta.bloqueios : {};
    const emDia = b.atual && b.atual.em && b.atual.em === base.atualizadoEm;
    const anterior = emDia ? b.anterior : b.atual;
    if (!anterior || !Array.isArray(anterior.pedidos)) return Object.assign(base, { semComparacao: true, motivoSem: 'Ainda não há uma carga anterior para comparar. A comparação aparece depois da próxima carga do SC9.', maisAntigos: soContagem ? undefined : a.pedidos.slice(0, TOP).map(resumoDe) });
    const antes = new Set(anterior.pedidos), agoraSet = new Set(a.pedidos.map((x) => x.pedido));
    const novos = a.pedidos.filter((x) => !antes.has(x.pedido)), liberados = anterior.pedidos.filter((p) => !agoraSet.has(p));
    const r = Object.assign(base, { anteriorEm: iso(anterior.em), novos: novos.length, liberados: liberados.length });
    if (soContagem) return r;
    return Object.assign(r, { novosLista: novos.slice(0, TOP).map(resumoDe), liberadosLista: liberados.slice(0, TOP), maisAntigos: a.pedidos.slice(0, TOP).map(resumoDe) });
  }
  const resumoDe = (x) => ({ pedido: x.pedido, cliente: x.cliente, filial: x.filial, motivo: x.motivo, dias: x.dias });

  // Registro novo depois de uma carga: atual vira anterior; o conjunto da carga nova entra como atual. Mesma carga salva duas vezes não desloca.
  function registrarCarga(metaAnterior, snapshotNovo, snapshotAntes) {
    const velho = metaAnterior && metaAnterior.bloqueios && typeof metaAnterior.bloqueios === 'object' ? metaAnterior.bloqueios : {};
    const novo = registro(snapshotNovo);
    if (!novo) return velho;
    // sem registro ainda: o que estava salvo antes desta carga serve de ponto de partida (a comparação já vale na primeira carga depois da atualização)
    const anterior = velho.atual && velho.atual.em !== novo.em ? velho.atual : velho.atual ? velho.anterior : registro(snapshotAntes);
    return anterior ? { atual: novo, anterior } : { atual: novo };
  }

  const api = { comparar, registrarCarga, conjuntoParaGuardar, MAX_GUARDADOS, TOP };
  root.SC9BloqueiosMudancas = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
