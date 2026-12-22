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
    // Só o que o Monitor usa (montarDashboardLive). Ficaram de fora, por não serem lidos por ninguém: volumes, parcial, conferenciaAproximada, etapa original, minutos úteis e filial (constante do local).
    return { pedido, nome: text(p.cliente), cliente: text(p.codCliente), transportadora: text(p.transportadora), armazem: local, itens: p.itens, qt: p.unidades,
      dt, dtLiberacaoHora: dt, pickStart: iso(m.iniSep), pickEnd: iso(m.fimSep), confEnd, portalNfEm: nfEm, portalExpedidoEm: expedido,
      portalEtapa: etapa, portal: true, status: expedido ? 'Enviado' : 'Em aberto', nf: '' };
  });
  // transportadoras (resumo), tempos e historico do coletor não são guardados: o Monitor/front não os lê, e eram repassados sem limite de tamanho
  return { lidoEm: new Date(read).toISOString(), recebidoEm: new Date(now).toISOString(), desatualizado: data.desatualizado === true, filial: alvo.filial, armazem: alvo.armazem, fonte: text(data.fonte), orders };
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
  const ultimaLeitura = {}; // local -> lidoEm da última leitura aceita (evita reler e parsear o envelope inteiro só para comparar a data)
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
      const prevLido = ultimaLeitura[local] || (await load(obj))?.snapshot?.lidoEm;
      if (prevLido && Date.parse(next.lidoEm) < Date.parse(prevLido)) throw Error('Leitura anterior à última recebida');
      await save(obj, { snapshot: next, status: { code: null, tentativaEm: next.recebidoEm } });
      ultimaLeitura[local] = next.lidoEm;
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
  // O Monitor refaz o merge a cada cálculo (15 s por armazém): reaproveita o resultado enquanto a base importada e a leitura do portal forem os mesmos objetos (ambos são cópias compartilhadas)
  const mergeMemo = new WeakMap();
  const sem0 = x => String(x).replace(/^0+/, '');
  function merge(base, snapshot) {
    if (!snapshot) return base;
    const memo = mergeMemo.get(snapshot);
    if (memo && memo.base === (base || null)) return memo.out;
    const prev = new Map(); for (const o of base?.orders || []) prev.set(sem0(o.pedido), o);
    const orders = new Array(snapshot.orders.length);
    for (let i = 0; i < orders.length; i++) { const o = snapshot.orders[i], b = prev.get(o.pedido); orders[i] = b ? { ...b, ...o, status: o.portalExpedidoEm ? 'Enviado' : b.status === 'Atrasado' ? 'Atrasado' : o.status, nf: o.portalNfEm ? b.nf || '' : '' } : { ...o, status: o.portalExpedidoEm ? 'Enviado' : o.status, nf: '' }; }
    const out = { ...(base || {}), savedAt: snapshot.lidoEm, sc5PorPedido: [], orders };
    mergeMemo.set(snapshot, { base: base || null, out });
    return out;
  }
  return { receive, read, merge, authorized: req => authorized(req, token) };
}
module.exports = { normalize, authorized, createIntegration, LOCAIS, localDe };
