/* Abas extras da Operação do SC9: "Conferência de erros" (logo ao lado de "Saída p/ Expedição", aberta DENTRO do app) e o atalho "Distribuição" (no fim da Operação, abre a página própria /distribuicao.html).
 * A Conferência já existia como página própria (/conferencia-erros.html, mesma origem); aqui ela abre na área de conteúdo, sem mexer no bundle.js: este script só observa a tela e acrescenta os itens.
 *   - Quem vê: Conferência de erros = administrador, quem tem a Saída p/ Expedição ("saida") e o perfil "conferencia_erros" (compatibilidade);
 *              Distribuição = administrador e o perfil "distribuicao". Quem não tem o perfil não recebe a aba (a página e as rotas continuam recusando com 401/403).
 *   - Menu lateral (administrador): quem desenha os itens é o navigation.js, que consulta este registro (window.SC9AbasExtras).
 *   - Demais perfis (barra de abas do operador): os botões são acrescentados à barra existente, ou uma barra própria é criada quando só há uma tela.
 *   - Cada tela é um iframe da mesma origem criado na primeira abertura e mantido (escondido) ao trocar de aba: bipagem e rascunho não se perdem.
 * O servidor só permite embutir essas páginas na própria origem (frame-ancestors 'self'). Nada de terceiros. */
(function (root) {
  'use strict';
  const doc = root.document;
  if (!doc || root.SC9AbasExtras) return;

  const TEM = (s, p) => (s.perfis || []).includes(p);
  const ITENS = [
    { id: 'conferencia-erros', label: 'Conferência de erros', icone: 'check', url: '/conferencia-erros.html', depois: 'Saída p/ Expedição', apos: 'saida',
      descricao: 'Lance a conferência dos pedidos (bipar, itens e lotes, marcar o erro e concluir). Fica ao lado da Saída p/ Expedição.', palavras: 'conferencia erros medicao separacao qualidade lancar',
      quem: (s) => s.admin || TEM(s, 'saida') || TEM(s, 'conferencia_erros') },
    { id: 'pedido-romaneio', label: 'Pedido', icone: 'box', url: '/pedido.html', depois: 'Saída p/ Expedição', apos: 'saida',
      descricao: 'Digite ou bipe o número do pedido (com ou sem zeros à esquerda) e veja o romaneio de separação: produto, descrição, quantidade, endereço, tique e código de barras. Também imprime.', palavras: 'pedido romaneio separacao separar tambore codigo barras imprimir tique',
      quem: (s) => s.admin || TEM(s, 'saida') || TEM(s, 'distribuicao') },
    { id: 'distribuicao', label: 'Distribuição', icone: 'users', link: '/distribuicao.html', depois: '', apos: '', // atalho: a Distribuição continua na página própria (/distribuicao.html), não é embutida
      descricao: 'Distribua os pedidos entre os separadores e acompanhe a fila e o andamento do dia.', palavras: 'distribuicao distribuir pedidos separadores fila andamento',
      quem: (s) => s.admin || TEM(s, 'distribuicao') }
  ];
  const NATIVAS = [['geral', 'Dashboard ao Vivo'], ['saida', 'Saída p/ Expedição'], ['controle0201', 'Controle 02→01'], ['transferencia', 'Transferência'], ['gaveta', 'Análise de gaveta'], ['ocorrencias', 'Ocorrências da expedição'], ['alteracoes', 'Alterações (revisão)'], ['cadastro', 'Cadastro de Lotes (SB8)']];

  const ganchos = new Set(); // quem quer ser avisado a cada sincronização da tela (ex.: o quadro do Despacho)
  const est = { vistoLogado: false, sessao: null, buscando: false, ultimaBusca: 0, ativo: null, autoAberto: false, ouvintes: new Set(), frames: new Map(), botoes: new Map(), painel: null, barraPropria: null, botaoNativo: null };

  /* ---------- registro consultado pelo navigation.js ---------- */
  const visiveis = () => (est.sessao && est.sessao.authed ? ITENS.filter((i) => i.quem(est.sessao)) : []);
  const publico = (i) => ({ id: i.id, link: i.link || '', label: i.label, icone: i.icone, descricao: i.descricao, palavras: i.palavras, apos: i.apos });
  function avisar() { for (const f of [...est.ouvintes]) { try { f(); } catch (e) { /* um ouvinte com erro não derruba os outros */ } } }
  function abrir(id, opcoes) {
    const item = visiveis().find((i) => i.id === id);
    if (!item) return false;
    if (item.link) { root.location.assign(item.link); return true; } // atalho para a página própria
    const novo = est.ativo !== id;
    est.ativo = id;
    const f = garantirFrame(item, opcoes);
    if (!novo && opcoes && opcoes.aba) irParaAba(f, opcoes.aba);
    avisar(); sincronizar();
    root.setTimeout(() => focarFrame(id), 60);
    return true;
  }
  function fechar() { if (est.ativo === null) return; est.ativo = null; avisar(); sincronizar(); }
  const api = {
    itens: () => visiveis().map(publico),
    ativo: () => (est.ativo && visiveis().some((i) => i.id === est.ativo) ? est.ativo : null),
    abrir, fechar,
    assinar: (f) => { est.ouvintes.add(f); return () => est.ouvintes.delete(f); },
    sessao: () => (est.sessao && est.sessao.authed ? { admin: est.sessao.admin, perfis: est.sessao.perfis.slice(), nome: est.sessao.nome } : null),
    aoSincronizar: (f) => { ganchos.add(f); }, notificar: avisar
  };
  root.SC9AbasExtras = api;

  /* ---------- sessão ---------- */
  async function buscarSessao() {
    if (est.buscando || typeof root.fetch !== 'function') return;
    est.buscando = true; est.ultimaBusca = Date.now();
    try {
      const r = await root.fetch('/api/session', { cache: 'no-store', credentials: 'same-origin' });
      const j = r.ok ? await r.json() : null;
      est.sessao = j && j.authed ? { authed: true, admin: j.role === 'admin', perfis: Array.isArray(j.perfis) ? j.perfis.map(String) : [], nome: String(j.nome || j.usuario || '') } : { authed: false };
    } catch (e) { est.sessao = { authed: false }; }
    est.buscando = false;
    avisar(); sincronizar();
  }

  /* ---------- molduras (iframes) ---------- */
  function urlDe(item, opcoes) {
    const aba = opcoes && opcoes.aba ? '&aba=' + encodeURIComponent(opcoes.aba) : '';
    return item.url + '?embed=1' + aba;
  }
  function garantirFrame(item, opcoes) {
    if (item.link) return null;
    let f = est.frames.get(item.id);
    if (f) return f;
    const wrap = doc.createElement('div'); wrap.className = 'sc9-aba-frame'; wrap.dataset.sc9Aba = item.id; wrap.hidden = true;
    const ifr = doc.createElement('iframe');
    ifr.title = item.label; ifr.src = urlDe(item, opcoes); ifr.setAttribute('allow', 'clipboard-write'); ifr.className = 'sc9-aba-iframe';
    ifr.addEventListener('load', () => { if (est.ativo === item.id) focarFrame(item.id); });
    wrap.appendChild(ifr);
    f = { wrap, ifr, item }; est.frames.set(item.id, f);
    return f;
  }
  function irParaAba(f, aba) { try { const w = f.ifr.contentWindow, a = w && (w.DistribuicaoUI || w.ErrosUI); if (a && a.irPara) a.irPara(aba); } catch (e) { /* ainda carregando */ } }
  function focarFrame(id) {
    const f = est.frames.get(id); if (!f || est.ativo !== id) return;
    try { const w = f.ifr.contentWindow; if (!w) return; w.focus(); const a = w.ErrosUI || w.DistribuicaoUI || w.PedidoUI; if (a && a.focar) a.focar(); } catch (e) { /* ainda carregando */ }
  }
  function ajustarAltura() {
    for (const f of est.frames.values()) {
      if (f.wrap.hidden) continue;
      const topo = f.ifr.getBoundingClientRect().top + (root.scrollY || 0);
      f.ifr.style.height = Math.max(520, Math.round(root.innerHeight - topo - 12)) + 'px';
    }
  }

  /* ---------- barra de abas do operador ---------- */
  const rotuloNativo = (s) => { const n = []; for (const [p, r] of NATIVAS) if (TEM(s, p)) n.push(r); if (['recebimento', 'despacho', 'exp_bipar', 'exp_planilha', 'exp_pod'].some((p) => TEM(s, p))) n.push('Recebimento Expedição'); return n.length === 1 ? n[0] : 'Tela principal'; };
  const txt = (el) => String(el.textContent || '').replace(/\s+/g, ' ').trim();
  function criarBotao(item) {
    let b = est.botoes.get(item.id);
    if (b) return b;
    if (item.link) { b = doc.createElement('a'); b.href = item.link; b.className = 'sc9-aba-btn sc9-aba-link'; } // atalho: link comum (teclado e "abrir em nova aba" funcionam)
    else { b = doc.createElement('button'); b.type = 'button'; b.className = 'sc9-aba-btn'; b.addEventListener('click', () => abrir(item.id)); }
    b.dataset.sc9Extra = item.id; b.textContent = item.label; b.title = item.descricao;
    est.botoes.set(item.id, b);
    return b;
  }
  function colocar(barra, no, anterior) {
    const alvo = anterior ? anterior.nextSibling : barra.firstChild;
    if (no.parentNode === barra && (anterior ? no.previousSibling === anterior : barra.firstChild === no)) return;
    barra.insertBefore(no, alvo);
  }
  function sincronizarBarra(m, itens) {
    const nativa = [...m.children].find((el) => el.tagName === 'DIV' && el.classList.contains('rounded-xl') && el.classList.contains('gap-1') && el.querySelector(':scope > button:not([data-sc9-extra])'));
    const vazio = [...m.children].find((el) => !el.classList.contains('sc9-aba-extra') && !el.classList.contains('sc9-abas-barra') && /nenhuma tela liberada/i.test(txt(el)));
    for (const el of m.children) el.classList.toggle('sc9-aba-vazio', el === vazio && itens.length > 0);
    const temNativa = Boolean(nativa) || (!vazio && [...m.children].some((el) => !el.classList.contains('sc9-aba-extra') && !el.classList.contains('sc9-abas-barra')));
    let barra = nativa;
    const soAtalhos = !temNativa && itens.every((i) => i.link);
    if (!barra && ((itens.length + (temNativa ? 1 : 0)) > 1 || soAtalhos)) {
      if (!est.barraPropria) { est.barraPropria = doc.createElement('div'); est.barraPropria.className = 'sc9-abas-barra sc9-abas-propria'; est.barraPropria.setAttribute('role', 'group'); est.barraPropria.setAttribute('aria-label', 'Telas'); }
      barra = est.barraPropria;
      if (barra.parentNode !== m || m.firstElementChild !== barra) m.insertBefore(barra, m.firstChild);
      if (temNativa) {
        if (!est.botaoNativo) { est.botaoNativo = doc.createElement('button'); est.botaoNativo.type = 'button'; est.botaoNativo.className = 'sc9-aba-btn sc9-aba-nativa'; est.botaoNativo.addEventListener('click', () => fechar()); }
        est.botaoNativo.textContent = rotuloNativo(est.sessao);
        colocar(barra, est.botaoNativo, null);
      } else if (est.botaoNativo && est.botaoNativo.parentNode) est.botaoNativo.remove();
    } else if (!nativa && est.barraPropria && est.barraPropria.parentNode) est.barraPropria.remove();
    if (nativa && est.barraPropria && est.barraPropria.parentNode) est.barraPropria.remove();
    if (!barra) { for (const b of est.botoes.values()) if (b.parentNode) b.remove(); return { vazio: Boolean(vazio), soAtalhos }; }
    barra.classList.add('sc9-abas-barra');
    // ordem: cada item entra logo depois do botão que ele acompanha (Conferência depois da Saída p/ Expedição); os demais, no fim. Só os botões deste script se movem.
    const nativos = [...barra.children].filter((c) => !c.dataset.sc9Extra), aposDe = new Map(), fim = [], ordem = [];
    for (const item of itens) {
      const bt = criarBotao(item), nv = item.depois && nativos.find((c) => txt(c) === item.depois);
      if (nv) { if (!aposDe.has(nv)) aposDe.set(nv, []); aposDe.get(nv).push(bt); } else fim.push(bt);
    }
    for (const n of nativos) ordem.push(n, ...(aposDe.get(n) || []));
    ordem.push(...fim);
    let anterior = null;
    for (const n of ordem) { if (n.dataset.sc9Extra) colocar(barra, n, anterior); anterior = n; }
    for (const b of est.botoes.values()) if (!itens.some((i) => i.id === b.dataset.sc9Extra) && b.parentNode) b.remove();
    for (const [id, b] of est.botoes) { if (b.tagName === 'A') continue; const on = est.ativo === id; b.classList.toggle('is-ativa', on); b.setAttribute('aria-pressed', String(on)); }
    if (est.botaoNativo) { est.botaoNativo.classList.toggle('is-ativa', est.ativo === null); est.botaoNativo.setAttribute('aria-pressed', String(est.ativo === null)); }
    return { vazio: Boolean(vazio), soAtalhos };
  }

  // quem só tem o atalho da Distribuição (nenhuma tela do SC9): a mensagem "nenhuma tela liberada" some e fica um aviso curto apontando o botão
  function nota_so_atalhos(m, info) {
    let n = doc.getElementById('sc9-aba-so-atalho');
    if (!(info && info.vazio && info.soAtalhos)) { if (n) n.remove(); return; }
    if (!n) { n = doc.createElement('p'); n.id = 'sc9-aba-so-atalho'; n.className = 'sc9-aba-nota'; n.textContent = 'Use o botão acima para abrir a tela liberada para o seu acesso.'; }
    if (n.parentNode !== m) m.appendChild(n);
  }

  /* ---------- sincronização com a tela ---------- */
  function sincronizar() {
    try { sincronizarAbas(); } finally { const m = doc.querySelector('#root main'); for (const g of [...ganchos]) { try { g(m); } catch (e) { /* um gancho com erro não derruba a tela */ } } }
  }
  function sincronizarAbas() {
    const m = doc.querySelector('#root main');
    const itens = visiveis();
    if (!m || !itens.length) {
      if (est.painel && est.painel.parentNode) est.painel.remove();
      if (m) m.classList.remove('sc9-extra-on');
      return;
    }
    const lateral = Boolean(m.querySelector(':scope > .sc9-sidebar'));
    let info = null;
    if (!lateral) info = sincronizarBarra(m, itens);
    else for (const b of est.botoes.values()) if (b.parentNode) b.remove();
    // quem só tem estas telas (nenhuma tela do SC9) já entra na primeira
    const embutivel = itens.find((i) => !i.link);
    if (info && info.vazio && embutivel && est.ativo === null && !est.autoAberto) { est.autoAberto = true; est.ativo = embutivel.id; garantirFrame(embutivel); avisar(); root.setTimeout(() => focarFrame(embutivel.id), 60); }
    nota_so_atalhos(m, info);
    if (!est.painel) { est.painel = doc.createElement('section'); est.painel.className = 'sc9-aba-extra'; est.painel.setAttribute('aria-label', 'Telas da Operação'); }
    for (const f of est.frames.values()) if (f.wrap.parentNode !== est.painel) est.painel.appendChild(f.wrap);
    if (est.painel.parentNode !== m || m.lastElementChild !== est.painel) m.appendChild(est.painel);
    if (est.ativo && !itens.some((i) => i.id === est.ativo)) est.ativo = null;
    const ativo = est.ativo;
    for (const f of est.frames.values()) f.wrap.hidden = f.item.id !== ativo;
    m.classList.toggle('sc9-extra-on', Boolean(ativo));
    if (ativo) ajustarAltura();
    if (info) { for (const [id, b] of est.botoes) { if (b.tagName === 'A') continue; const on = ativo === id; b.classList.toggle('is-ativa', on); b.setAttribute('aria-pressed', String(on)); } if (est.botaoNativo) { est.botaoNativo.classList.toggle('is-ativa', ativo === null); est.botaoNativo.setAttribute('aria-pressed', String(ativo === null)); } }
    sincronizarAcessos(m);
  }

  /* Na tela "Acessos" (administrador): lembrete de onde se concede a Distribuição e de que a Conferência de erros segue a Saída p/ Expedição. */
  function sincronizarAcessos(m) {
    const alvo = est.sessao && est.sessao.admin && !est.ativo ? [...m.querySelectorAll('h2,h3')].find((h) => /^Acessos e atividade$/i.test(txt(h))) : null;
    const antigo = doc.getElementById('sc9-aba-acessos-nota');
    if (!alvo) { if (antigo) antigo.remove(); return; }
    const caixa = alvo && alvo.closest('.sc9-panel');
    const pai = caixa && caixa.parentElement;
    if (!pai) return;
    if (antigo && antigo.parentNode === pai && antigo.previousElementSibling === caixa) return;
    if (antigo) antigo.remove();
    const nota = doc.createElement('section'); nota.id = 'sc9-aba-acessos-nota'; nota.className = 'sc9-aba-nota'; nota.setAttribute('aria-label', 'Acesso à Distribuição e à Conferência de erros');
    const t = doc.createElement('strong'); t.textContent = 'Distribuição e Conferência de erros';
    const p = doc.createElement('p'); p.textContent = 'Conferência de erros: quem tem o acesso "Saída p/ expedição (bipar)" (caixas acima) já vê a aba ao lado dela, só para lançar. Distribuição: continua na página própria (atalho no fim da Operação); o acesso é concedido por pessoa no painel de acessos dela (Capacidade e histórico). Análises e medição de erros são somente do administrador.';
    const bt = doc.createElement('a'); bt.href = '/distribuicao.html?aba=capacidade'; bt.className = 'sc9-aba-btn is-ativa'; bt.style.display = 'inline-block'; bt.style.textDecoration = 'none'; bt.textContent = 'Abrir o painel de acessos da Distribuição';
    nota.append(t, p, bt);
    pai.insertBefore(nota, caixa.nextSibling);
  }

  /* ---------- liga tudo ---------- */
  let agendado = 0;
  function agendar() {
    if (agendado) return;
    agendado = root.setTimeout(() => {
      agendado = 0;
      const logado = Boolean(doc.querySelector('#root main')) && [...doc.querySelectorAll('#root header button')].some((b) => /^Sair$/i.test(txt(b))); // a tela de login também tem main: o botão Sair do cabeçalho é o sinal de sessão aberta
      // saiu (a tela de login voltou): esquece a sessão para a próxima pessoa que entrar sem recarregar a página
      if (logado) est.vistoLogado = true; else if (est.vistoLogado) { est.vistoLogado = false; est.sessao = null; est.ativo = null; est.autoAberto = false; avisar(); }
      if (logado && (!est.sessao || !est.sessao.authed) && !est.buscando) {
        const espera = 2500 - (Date.now() - est.ultimaBusca); // no máximo uma consulta a cada 2,5 s; se for cedo demais, tenta de novo logo depois
        if (espera <= 0) buscarSessao(); else root.setTimeout(agendar, espera + 50);
      }
      sincronizar();
      if (observador) observador.takeRecords();
    }, 40);
  }
  let observador = null;
  function iniciar() {
    const raiz = doc.getElementById('root');
    if (!raiz) return;
    observador = new root.MutationObserver(agendar);
    observador.observe(raiz, { childList: true, subtree: true });
    doc.addEventListener('click', (ev) => {
      // um clique em qualquer botão da barra que NÃO seja uma aba extra volta para a tela do SC9 (a própria tela do SC9 faz a troca)
      const b = ev.target && ev.target.closest && ev.target.closest('.sc9-abas-barra > button');
      if (b && !b.dataset.sc9Extra && est.ativo) fechar();
    }, true);
    root.addEventListener('resize', () => { if (est.ativo) ajustarAltura(); });
    buscarSessao();
  }
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})(window);
