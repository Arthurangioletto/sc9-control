/* Delivery confirmation is a read-only projection for the operation overview. */
(function (root) {
  const code = value => /^\d{1,12}$/.test(String(value ?? '').trim())
    ? String(value).trim().replace(/^0+(?=\d)/, '') : '';
  function apply(orders, snapshot) {
    if (!snapshot?.ready || snapshot.warehouse !== 'Cambuci' || !Array.isArray(snapshot.pedidos)) return orders;
    const sent = new Set(snapshot.pedidos.map(code).filter(value => value && value !== '0'));
    return orders.map(order => order.armazem === 'Cambuci' && sent.has(code(order.pedido))
      ? { ...order, status: 'Enviado', faturadoSemDespacho: false,
        faturadoSemDespachoProntoFisico: false, confirmadoPelaEntrega: true }
      : order);
  }
  function select(orders, filter = {}) {
    return orders.filter(order => !(filter.warehouse && filter.warehouse !== '__ALL__' && order.armazem !== filter.warehouse
      || filter.day && order.dayKey !== filter.day || filter.status && order.status !== filter.status
      || filter.item && !filter.itemKeys?.has(order.key)));
  }
  const forOverview = (orders, snapshot, tab) => tab === 'geral' ? apply(orders, snapshot) : orders;
  const api = { apply, select, forOverview };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SC9DeliveryLive = api;
  if (!root.React) return;
  api.useDelivery = function useDelivery({ enabled = true } = {}) {
    const R = root.React, [state, setState] = R.useState(null), [busy, setBusy] = R.useState(false);
    const version = R.useRef('');
    const refresh = R.useCallback(async (action) => {
      if (action) setBusy(true);
      try {
        const response = await root.fetch('/api/entrega-online' + (action ? '/' + action : '?since=' + encodeURIComponent(version.current)), {
          method: action ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin',
          headers: action ? { 'X-Sc9-App': '1' } : {}
        });
        const next = await response.json();
        if (!response.ok) throw Error(next.error || 'Não foi possível consultar a entrega online.');
        if (action === 'conectar' && next.url) { root.location.assign(next.url); return; }
        version.current = next.version || '';
        setState(previous => ({ ...next, pedidos: next.pedidos || (next.version === previous?.version ? previous.pedidos : []) }));
      } catch (error) {
        setState(previous => ({ ...previous, lastError: error.message }));
      } finally { if (action) setBusy(false); }
    }, []);
    R.useEffect(() => {
      if (!enabled) return;
      let active = true, timer;
      const poll = async () => { if (!active) return; await refresh(); if (active) timer = root.setTimeout(poll, 15000); };
      poll();
      return () => { active = false; root.clearTimeout(timer); };
    }, [refresh, enabled]);
    return { state, busy, refresh };
  };
  api.Status = function Status({ state, busy, refresh }) {
    if (!state?.configured) return null;
    const h = root.React.createElement;
    const text = state.ready ? 'Entrega online · Cambuci' : 'Entrega online · aguardando conexão';
    return h('div', { className: 'sc9-overview-context', role: 'status', 'aria-live': 'polite' },
      h('div', null, h('strong', null, text),
        h('p', null, state.lastSuccess ? 'Última leitura válida: ' + new Date(state.lastSuccess).toLocaleString('pt-BR') : 'A base importada continua sendo utilizada.'),
        state.lastError && h('p', { style: { color: '#b45309' } }, state.lastError, state.ready ? ' Mantida a última leitura válida.' : '')),
      state.canManage && h('div', { className: 'sc9-overview-context-actions' },
        !state.connected && h('button', { type: 'button', className: 'sc9-ui-button', disabled: busy, onClick: () => refresh('conectar') }, 'Conectar planilha'),
        h('button', { type: 'button', className: 'sc9-ui-button', disabled: busy || !state.connected, onClick: () => refresh('atualizar') }, busy ? 'Consultando…' : 'Atualizar entrega')));
  };
})(typeof window === 'object' ? window : globalThis);
