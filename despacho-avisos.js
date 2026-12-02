/* Aviso do Despacho: "Pedidos distribuídos finalizados" no topo da área de Despacho (aba Recebimento Expedição) do SC9, sem alterar o bundle.js.
 * Quando um pedido distribuído na aba Distribuição fica pronto (separado e conferido segundo o SC9 carregado), aparece um quadro com o pedido, a hora em que ficou pronto
 * (e quando saiu para a expedição, se já saiu) e o botão "Marcar como visto". O visto é gravado no servidor (só acrescenta) e o pedido não volta.
 *   - Quem vê: administrador e quem tem o perfil "despacho". Só o administrador vê o nome do separador (o servidor nem envia o nome aos demais).
 *   - Sem polling pesado: uma consulta a cada 2 minutos com a aba do navegador visível, com ETag (304 quando nada mudou: novo SC9, nova saída ou novo visto mudam a resposta).
 *   - Selo com a quantidade no item "Recebimento Expedição" (menu lateral e barra de abas).
 * Tudo que vem do servidor entra como texto (textContent). Depende de abas-extras.js (sessão e ponto de sincronização com a tela). */
(function (root) {
  'use strict';
  const doc = root.document, X = root.SC9AbasExtras;
  if (!doc || !X || root.SC9DespachoAvisos) return;

  const INTERVALO_MS = 120000;
  const MAX_LINHAS = 50;
  const est = { dados: null, etag: '', erro: '', carregando: false, timer: 0, quadro: null, marcando: false, aberto: true };
  const fuso = { timeZone: 'America/Sao_Paulo' };
  const dia = (iso) => new Intl.DateTimeFormat('sv-SE', fuso).format(new Date(iso));
  const hora = (iso) => {
    if (!iso) return '—';
    const d = new Date(iso); if (Number.isNaN(d.getTime())) return '—';
    const h = new Intl.DateTimeFormat('pt-BR', Object.assign({ hour: '2-digit', minute: '2-digit' }, fuso)).format(d);
    if (dia(iso) === dia(new Date().toISOString())) return h;
    return new Intl.DateTimeFormat('pt-BR', Object.assign({ day: '2-digit', month: '2-digit' }, fuso)).format(d) + ' ' + h;
  };
  const diaMes = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso || '') ? iso.slice(8, 10) + '/' + iso.slice(5, 7) : '—');
  const pode = () => { const s = X.sessao(); return Boolean(s && (s.admin || s.perfis.includes('despacho'))); };
  const contagem = () => (pode() && est.dados ? Number(est.dados.total) || 0 : 0);
  function el(tag, props, ...filhos) {
    const e = doc.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) { if (v == null) continue; if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v); }
    for (const f of filhos.flat()) if (f != null) e.append(f.nodeType ? f : doc.createTextNode(String(f)));
    return e;
  }

  /* ---------- rede ---------- */
  async function consultar(forcar) {
    if (est.carregando || !pode() || typeof root.fetch !== 'function') return;
    est.carregando = true;
    try {
      const cab = { 'X-SC9-App': '1' }; if (est.etag && !forcar) cab['If-None-Match'] = est.etag;
      const r = await root.fetch('/api/despacho/finalizados', { cache: 'no-store', credentials: 'same-origin', headers: cab });
      if (r.status === 304) { est.erro = ''; }
      else if (r.ok) { est.dados = await r.json(); est.etag = r.headers.get('etag') || ''; est.erro = ''; X.notificar(); }
      else if (r.status === 401 || r.status === 403) { est.dados = null; est.etag = ''; }
      else est.erro = 'Não consegui consultar os pedidos finalizados agora.';
    } catch (e) { est.erro = 'Não consegui consultar os pedidos finalizados agora.'; }
    est.carregando = false;
    desenhar();
  }
  async function marcar(corpo) {
    if (est.marcando) return;
    est.marcando = true; desenhar();
    try {
      const r = await root.fetch('/api/despacho/finalizados/visto', { method: 'POST', cache: 'no-store', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-SC9-App': '1' }, body: JSON.stringify(corpo) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { est.dados = j; est.etag = ''; est.erro = ''; X.notificar(); } else est.erro = j.error || 'Não consegui marcar como visto. Tente de novo.';
    } catch (e) { est.erro = 'Não consegui marcar como visto. Tente de novo.'; }
    est.marcando = false; desenhar();
    const t = est.quadro && est.quadro.querySelector('.sc9-aviso-titulo'); if (t) t.focus({ preventScroll: true });
  }

  /* ---------- quadro ---------- */
  function montar() {
    const d = est.dados, itens = d && Array.isArray(d.itens) ? d.itens : [], admin = Boolean(d && d.admin);
    const caixa = el('section', { class: 'sc9-aviso-despacho', 'aria-label': 'Pedidos distribuídos finalizados' });
    const cab = el('div', { class: 'sc9-aviso-cab' },
      el('div', null,
        el('h2', { class: 'sc9-aviso-titulo', tabindex: '-1', text: 'Pedidos distribuídos finalizados (' + (d.total || itens.length) + ')' }),
        el('p', { text: 'Ficaram prontos (separados e conferidos) segundo o SC9 carregado' + (d.baseEm ? ' em ' + hora(d.baseEm) : '') + '. Confira e marque como visto; o que for marcado não aparece de novo.' })),
      el('div', { class: 'sc9-aviso-acoes' },
        el('button', { type: 'button', class: 'sc9-aba-btn is-ativa', disabled: est.marcando ? 'disabled' : null, onclick: () => marcar({ todos: true }), text: 'Marcar todos como vistos' }),
        el('button', { type: 'button', class: 'sc9-aba-btn', 'aria-expanded': String(est.aberto), onclick: () => { est.aberto = !est.aberto; desenhar(); }, text: est.aberto ? 'Recolher' : 'Mostrar lista' })));
    caixa.append(cab);
    if (est.erro) caixa.append(el('p', { class: 'sc9-aviso-erro', role: 'alert', text: est.erro }));
    if (est.aberto) {
      const cols = ['Pedido', 'Ficou pronto', 'Saiu para a expedição', 'Distribuído em'].concat(admin ? ['Separador'] : [], ['']);
      const linhas = itens.slice(0, MAX_LINHAS).map((f) => el('tr', null,
        el('td', { 'data-r': 'Pedido', class: 'sc9-aviso-pedido', text: f.pedido }), el('td', { 'data-r': 'Ficou pronto', text: hora(f.prontoEm) }),
        el('td', { 'data-r': 'Saiu para a expedição', text: f.saiuEm ? hora(f.saiuEm) : 'ainda não' }), el('td', { 'data-r': 'Distribuído em', text: diaMes(f.distribuidoDia) }),
        admin ? el('td', { 'data-r': 'Separador', text: f.separador || '—' }) : null,
        el('td', { class: 'sc9-aviso-fim' }, el('button', { type: 'button', class: 'sc9-aba-btn', 'aria-label': 'Marcar o pedido ' + f.pedido + ' como visto', disabled: est.marcando ? 'disabled' : null, onclick: () => marcar({ pedidos: [f.pedido] }), text: 'Marcar como visto' }))));
      caixa.append(el('div', { class: 'sc9-aviso-rolagem' }, el('table', { 'aria-label': 'Pedidos distribuídos finalizados' },
        el('thead', null, el('tr', null, cols.map((c) => el('th', { scope: 'col', text: c })))), el('tbody', null, linhas))));
      if ((d.total || 0) > MAX_LINHAS) caixa.append(el('p', { class: 'sc9-aviso-nota', text: 'Mostrando ' + Math.min(MAX_LINHAS, itens.length) + ' de ' + d.total + '. Marque os vistos para ver os demais.' }));
    }
    return caixa;
  }
  function desenhar() {
    const m = doc.querySelector('#root main'), area = m && m.querySelector(':scope > .sc9-receb-frame');
    const quer = pode() && area && est.dados && Number(est.dados.total) > 0;
    if (!quer) { if (est.quadro && est.quadro.parentNode) est.quadro.remove(); est.quadro = null; selos(m); return; }
    const antigo = est.quadro, novo = montar();
    const tinhaFoco = antigo && antigo.contains(doc.activeElement) ? (doc.activeElement.getAttribute('aria-label') || doc.activeElement.textContent) : '';
    if (antigo && antigo.parentNode) antigo.replaceWith(novo); else area.parentNode.insertBefore(novo, area);
    est.quadro = novo;
    if (tinhaFoco) { const b = [...novo.querySelectorAll('button')].find((x) => (x.getAttribute('aria-label') || x.textContent) === tinhaFoco); if (b) b.focus({ preventScroll: true }); }
    selos(m);
  }
  // selo com a quantidade no botão "Recebimento Expedição" da barra de abas do operador (no menu lateral quem desenha é o navigation.js)
  function selos(m) {
    if (!m) return;
    const n = contagem();
    for (const b of m.querySelectorAll('.sc9-abas-barra > button')) {
      if (!/^Recebimento Expedição/.test(String(b.firstChild && b.firstChild.nodeType === 3 ? b.firstChild.textContent : '').trim()) && !/^Recebimento Expedição/.test(String(b.textContent).trim())) continue;
      let s = b.querySelector(':scope > .sc9-aba-selo');
      if (!n) { if (s) s.remove(); b.removeAttribute('data-sc9-selo'); continue; }
      if (!s) { s = doc.createElement('span'); s.className = 'sc9-aba-selo'; b.appendChild(s); }
      if (s.textContent !== String(n)) { s.textContent = String(n); s.setAttribute('aria-label', n + (n === 1 ? ' pedido finalizado' : ' pedidos finalizados')); }
    }
  }

  /* ---------- liga ---------- */
  function ciclo() {
    if (!pode()) { if (est.timer) { root.clearInterval(est.timer); est.timer = 0; } est.dados = null; est.etag = ''; return; }
    if (!est.timer) {
      est.timer = root.setInterval(() => { if (doc.visibilityState === 'visible') consultar(false); }, INTERVALO_MS);
      consultar(false);
    }
  }
  X.aoSincronizar((m) => {
    ciclo();
    if (!pode()) { if (est.quadro) { est.quadro.remove(); est.quadro = null; } return; }
    const area = m && m.querySelector(':scope > .sc9-receb-frame');
    // só redesenha se o quadro sumiu ou saiu do lugar (a tela do SC9 refez a área); mudança de dados redesenha por conta própria
    if (!area) { if (est.quadro) desenhar(); } else if (est.dados && Number(est.dados.total) > 0 && (!est.quadro || est.quadro.nextElementSibling !== area)) desenhar();
    selos(m);
  });
  doc.addEventListener('visibilitychange', () => { if (doc.visibilityState === 'visible' && pode()) consultar(false); });
  root.SC9DespachoAvisos = { contagem, consultar };
})(window);
