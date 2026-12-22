// Dados operacionais do portal ficam separados dos snapshots e das bipagens.
const crypto = require('node:crypto');
// Locais lidos do portal (filial/armazém do painel de estoque). Cambuci = 01/01 (Matriz), Tamboré = 03/01.
const LOCAIS = {
  Cambuci: { filial: '01', armazem: '01', obj: 'portal-estoque.json' },
  Tambore: { filial: '03', armazem: '01', obj: 'portal-estoque-tambore.json' },
};
const localDe = (filial, armazem) => Object.keys(LOCAIS).find(k => LOCAIS[k].filial === String(filial) && LOCAIS[k].armazem === String(armazem)) || null;
const text = (v, n = 160) => typeof v === 'string' ? v.slice(0, n) : '';
const iso = v => {
  if (v == null) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > 8640000000000000) throw Error('Marco de tempo inválido');
  return new Date(v).toISOString();
};
function normalize(data, now = Date.now(), local = 'Cambuci') {
  const alvo = LOCAIS[local];
  if (!alvo) throw Error('Local desconhecido');
  if (!data || !Array.isArray(data.pedidos) || !Array.isArray(data.transportadoras)) throw Error('Formato do painel inválido');
  if (typeof data.desatualizado !== 'boolean') throw Error('Indicador de atualização inválido');
  // Cada leitura vale para um local só (filial/armazém); não misturar locais silenciosamente.
  if (data.filial !== alvo.filial || data.armazem !== alvo.armazem || data.filtroTransportadora != null || data.dataReferencia != null) throw Error('Local, transportadora ou data fora do esperado para ' + local);
  const read = Date.parse(data.lidoEm);
  if (!Number.isFinite(read) || read > now + 60000) throw Error('Data de leitura inválida');
  if (data.pedidos.length > 20000) throw Error('Painel excede o limite de pedidos');
  const seen = new Set();
  const orders = data.pedidos.map(p => {
    const pedido = text(p.pedido, 12).replace(/^0+/, '');
    if (!/^\d{4,10}$/.test(pedido) || seen.has(pedido)) throw Error('Pedido inválido ou duplicado');
    seen.add(pedido);
    if (!Number.isInteger(p.unidades) || p.unidades < 0 || p.unidades > 100000000 || !Number.isInteger(p.itens) || p.itens < 0 || p.itens > 1000000 || !p.marcos || typeof p.marcos !== 'object' || Array.isArray(p.marcos)) throw Error('Quantidades ou marcos inválidos');
    const m = p.marcos;
    const dt = iso(m.liberado);
    if (!dt) throw Error('Liberação ausente');
    const confEnd = iso(m.fimConf);
    const nfEm = iso(m.nf);
    const expedido = iso(m.expedido);
    // Não adivinhar o significado do número da etapa: usar os marcos explícitos.
    const etapa = expedido ? 'expedido' : nfEm ? 'aguardando_coleta' : confEnd ? 'aguardando_expedicao' : iso(m.fimSep) || iso(m.iniConf) ? 'a_conferir' : iso(m.iniSep) ? 'em_separacao' : 'a_separar';
    return { pedido, nome: text(p.cliente), cliente: text(p.codCliente), transportadora: text(p.transportadora), armazem: local, filial: alvo.filial, itens: p.itens, qt: p.unidades, volumes: Number.isFinite(p.volumes) ? p.volumes : null,
      dt, dtLiberacaoHora: dt, pickStart: iso(m.iniSep), pickEnd: iso(m.fimSep), confEnd, portalNfEm: nfEm, portalExpedidoEm: expedido,
      portalEtapa: etapa, portal: true, portalEtapaOriginal: p.etapa, conferenciaAproximada: p.conferenciaAproximada === true, parcial: p.parcial === true,
      status: expedido ? 'Enviado' : 'Em aberto', nf: '', portalMinutosUteis: Number.isFinite(p.minutosUteis) ? p.minutosUteis : null };
  });
  return { lidoEm: new Date(read).toISOString(), recebidoEm: new Date(now).toISOString(), desatualizado: data.desatualizado === true, filial: alvo.filial, armazem: alvo.armazem, fonte: text(data.fonte), orders,
    transportadoras: data.transportadoras.map(t => ({ cod: text(t.cod), nome: text(t.nome), abertos: t.abertos, prontos: t.prontos, expedidosHoje: t.expedidosHoje })),
    tempos: Array.isArray(data.tempos) ? data.tempos : [], historico: Array.isArray(data.historico) ? data.historico : [] };
}
function authorized(req, token) {
  if (!token || token.length < 32) return false;
  const supplied = String(req.headers.authorization || '');
  const expected = 'Bearer ' + token;
  const a = Buffer.from(supplied), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function createIntegration({ load, save, token, staleMs = 300000, now = Date.now }) {
  const queues = {};
  const serial = (local, fn) => { const q = queues[local] || Promise.resolve(); const run = q.then(fn, fn); queues[local] = run.catch(() => {}); return run; };
  async function receive(body) {
    // erro do coletor: "local" = "filial/armazém" (sem ele vale para o Cambuci, como nas versões antigas do coletor)
    const alvoErro = body?.type === 'error' ? (() => { const [f, a] = String(body.local || '01/01').split('/'); return localDe(f, a) || 'Cambuci'; })() : null;
    const local = alvoErro || localDe(body?.data?.filial, body?.data?.armazem);
    if (!local) throw Error('Local fora da lista do painel');
    return serial(local, async () => {
      const obj = LOCAIS[local].obj;
      if (body?.type === 'error') {
        const codes = new Set(['session_expired', 'access_denied', 'source_unavailable', 'source_rate_limited', 'source_blocked', 'invalid_payload']);
        const code = codes.has(body.code) ? body.code : 'source_unavailable';
        const current = await load(obj);
        await save(obj, { snapshot: current?.snapshot || null, status: { code, tentativaEm: new Date(now()).toISOString() } });
        return { ok: true, preserved: true, local };
      }
      const next = normalize(body?.data, now(), local);
      const prev = (await load(obj))?.snapshot;
      if (prev && Date.parse(next.lidoEm) < Date.parse(prev.lidoEm)) throw Error('Leitura anterior à última recebida');
      await save(obj, { snapshot: next, status: { code: null, tentativaEm: next.recebidoEm } });
      return { ok: true, local, pedidos: next.orders.length, lidoEm: next.lidoEm };
    });
  }
  async function read(local = 'Cambuci') {
    await (queues[local] || Promise.resolve());
    const alvo = LOCAIS[local] || LOCAIS.Cambuci;
    const envelope = await load(alvo.obj);
    const snapshot = envelope?.snapshot || null, error = envelope?.status || null;
    const configured = !!token && token.length >= 32;
    const stale = !snapshot || snapshot.desatualizado || now() - Date.parse(snapshot.lidoEm) > staleMs || !!error?.code;
    return { snapshot: configured ? snapshot : null, status: { configured, connected: configured && !!snapshot, stale, code: error?.code || null, lidoEm: snapshot?.lidoEm || null, recebidoEm: snapshot?.recebidoEm || null, filial: alvo.filial, armazem: alvo.armazem, pedidos: snapshot?.orders.length || 0 } };
  }
  function merge(base, snapshot) {
    if (!snapshot) return base;
    const prev = new Map((base?.orders || []).map(o => [String(o.pedido).replace(/^0+/, ''), o]));
    return { ...(base || {}), savedAt: snapshot.lidoEm, sc5PorPedido: [], orders: snapshot.orders.map(o => ({ ...prev.get(o.pedido), ...o, status: o.portalExpedidoEm ? 'Enviado' : prev.get(o.pedido)?.status === 'Atrasado' ? 'Atrasado' : o.status, nf: o.portalNfEm ? prev.get(o.pedido)?.nf || '' : '' })) };
  }
  return { receive, read, merge, authorized: req => authorized(req, token) };
}
module.exports = { normalize, authorized, createIntegration, LOCAIS, localDe };
