/* Central de Pedidos · Distribuição de pedidos por separador. Entra com o usuário do SC9 (administrador ou quem tem o acesso "Distribuição").
 * O líder bipa (ou cola) os pedidos, escolhe os separadores presentes, confere a PRÉVIA balanceada e confirma o vínculo pedido -> separador.
 * Depois acompanha a fila de cada separador e consulta "com quem está o pedido". JavaScript puro; tudo que vem do servidor entra como textContent. */
(function (root) {
  'use strict';
  const C = root.Central, D = root.SC9Distribuicao, h = C.h, ic = C.icone;
  const $raiz = root.document.getElementById('raiz');
  // Dentro do SC9 (aba Distribuição, moldura da mesma origem: ?embed=1): sem a faixa da marca; a sessão, o nome e o Sair são os do SC9. ?aba= abre direto uma das telas.
  const PARAMS = new root.URLSearchParams(root.location.search);
  if (PARAMS.get('embed') === '1') root.document.body.classList.add('embed');
  const CAB = { 'Content-Type': 'application/json', 'X-SC9-App': '1' };
  const ABAS = [['distribuir', 'Distribuir'], ['andamento', 'Andamento do dia'], ['fila', 'Fila de cada separador'], ['programacao', 'Programação'], ['capacidade', 'Capacidade e histórico'], ['historico', 'Histórico do dia']];
  const REFRESCO_MS = 120000; // a fila do dia só é perguntada de novo a cada 2 min, com a aba visível, e com ETag (304 quando nada mudou)
  const REFRESCO_ANDAMENTO_MS = 90000; // o andamento do dia: a cada 90 s com a aba visível; a base (SC9) e a saída são as mesmas do servidor, então quase sempre volta 304 sem corpo
  const est = {
    sessao: null, login: { usuario: '', senha: '', erro: '', entrando: false }, aba: 'distribuir', bip: '', lista: [], cfg: null, dia: null, selecionados: new Set(), previa: null, aceitoEstouro: false,
    erro: '', carregando: true, enviando: false, busca: '', achado: null, buscando: false, mostrarInativos: false, editando: '', formCap: null, acesso: null, ultimaAtualizacao: '', msgBip: '',
    and: null, andErro: '', andCarregando: false, andEm: 0, andFiltro: '',
    data: '',            // data de trabalho escolhida ('' = hoje). Programar = escolher uma data futura: o vínculo vale para esse dia e não entra no andamento de hoje
    presencaDe: '',      // data de trabalho para a qual os separadores presentes já foram preenchidos (registro ou sugestão do último dia)
    prog: null, progErro: '', progCarregando: false
  };
  const etags = { cfg: '', estado: '', and: '', prog: '' };
  let irTopo = false; // depois de trocar de aba ou confirmar, a página volta ao topo

  /* ---------- data de trabalho ---------- */
  const hojeDia = () => (est.cfg && est.cfg.hoje) || (est.dia && est.dia.hoje) || D.diaDe(new Date());
  const diaTrab = () => est.data || hojeDia();
  const ehHoje = () => diaTrab() === hojeDia();
  const qd = () => (est.data ? '?dia=' + est.data : '');              // consulta de leitura: só leva a data quando não é hoje (a URL de hoje continua a mesma)
  const comData = (corpo) => (est.data ? Object.assign({ dataTrabalho: est.data }, corpo) : corpo);
  const SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  const SEM_LONGA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const dd = (dia) => String(dia || '').slice(8, 10) + '/' + String(dia || '').slice(5, 7);
  const semana = (dia) => SEM[new Date(dia + 'T12:00:00Z').getUTCDay()];
  const rotuloDia = (dia) => semana(dia) + ' ' + dd(dia);
  const proximoUtil = () => D.proximoDiaUtil(hojeDia());
  const quandoTxt = () => (ehHoje() ? 'hoje' : 'em ' + dd(diaTrab()));

  /* ---------- rede ---------- */
  async function api(url, opcoes) {
    const o = opcoes || {}, cab = Object.assign({}, CAB);
    if (o.etag && etags[o.etag] && o.cache) cab['If-None-Match'] = etags[o.etag];
    const r = await root.fetch(url, { method: o.corpo ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin', headers: cab, body: o.corpo ? JSON.stringify(o.corpo) : undefined });
    if (r.status === 304 && o.cache) return { status: 304, dados: o.cache };
    const j = await r.json().catch(() => ({}));
    if (r.status === 401) { est.sessao = Object.assign({}, est.sessao, { authed: false, pode: false }); throw Object.assign(new Error('Entre com usuário e senha.'), { status: 401 }); }
    if (r.status === 403) { est.sessao = Object.assign({}, est.sessao, { pode: false }); throw Object.assign(new Error('Seu usuário não tem o acesso "Distribuição". Peça ao administrador para liberar.'), { status: 403 }); }
    if (!r.ok) throw Object.assign(new Error(j.error || 'Não consegui falar com o servidor.'), { status: r.status, dados: j });
    if (o.etag) etags[o.etag] = r.headers.get('etag') || '';
    return { status: r.status, dados: j };
  }
  async function carregarSessao() {
    try {
      const j = await (await root.fetch('/api/session', { cache: 'no-store', credentials: 'same-origin' })).json();
      est.sessao = { authed: Boolean(j.authed), nome: j.nome || j.usuario || '', admin: j.role === 'admin', pode: Boolean(j.authed && (j.role === 'admin' || (j.perfis || []).includes('distribuicao'))) };
    } catch (e) { est.sessao = { authed: false, pode: false }; }
  }
  async function carregarConfig() {
    const dia = est.data, r = await api('/api/distribuicao/config' + qd(), { etag: 'cfg', cache: est.cfg });
    if (dia !== est.data) return; // a data mudou enquanto a resposta vinha: ela não vale mais
    est.cfg = r.dados; est.erro = '';
    const ids = new Set(est.cfg.separadores.map((s) => s.id));
    for (const id of [...est.selecionados]) if (!ids.has(id)) est.selecionados.delete(id);
  }
  async function carregarEstado() {
    const dia = est.data, r = await api('/api/distribuicao/estado' + qd(), { etag: 'estado', cache: est.dia });
    if (dia !== est.data) return;
    est.dia = r.dados; est.ultimaAtualizacao = new Date().toISOString();
    aplicarPresencaDoDia();
  }
  /* Andamento do dia: GET com ETag. 304 = nada mudou (mesmo vínculo, mesma base do SC9, mesma saída, mesma faixa de 5 min): só marca a hora da consulta. */
  async function carregarAndamento(manual) {
    if (!est.sessao || !est.sessao.pode || est.andCarregando) return;
    est.andCarregando = true; if (manual) desenhar();
    try {
      const dia = est.data, r = await api('/api/distribuicao/andamento' + qd(), { etag: 'and', cache: est.and });
      if (dia === est.data) { est.and = r.dados; est.andErro = ''; est.andEm = Date.now(); }
    } catch (e) { est.andErro = e.message; }
    est.andCarregando = false; desenhar();
  }
  async function carregarTudo(silencioso) {
    if (!est.sessao || !est.sessao.pode) { est.carregando = false; return; }
    try { await Promise.all([carregarConfig(), carregarEstado()]); est.erro = ''; aplicarPresencaDoDia(); } catch (e) { est.erro = e.message; }
    est.carregando = false;
    const ativo = root.document.activeElement;
    if (!silencioso || !ativo || ativo === root.document.body || !/^(TEXTAREA|INPUT|SELECT)$/.test(ativo.tagName)) desenhar();
  }
  async function entrar() {
    const l = est.login; l.entrando = true; l.erro = ''; desenhar();
    try {
      const r = await root.fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: CAB, body: JSON.stringify({ usuario: l.usuario, password: l.senha }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'Não consegui entrar.');
      l.senha = ''; await carregarSessao(); await carregarTudo();
    } catch (e) { l.erro = e.message; }
    l.entrando = false; desenhar();
  }
  async function sair() { try { await root.fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: CAB }); } catch (e) { /* segue */ } est.cfg = null; est.dia = null; etags.cfg = ''; etags.estado = ''; await carregarSessao(); desenhar(); }

  /* ---------- formatação ---------- */
  const n0 = (v) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 0 });
  const n1 = (v) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 1 });
  const hora = (iso) => C.horaBR(iso);
  const nomeGrupo = (g) => D.NOME_GRUPO[g] || g;
  const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);
  const porId = (id) => (est.cfg ? est.cfg.separadores.find((s) => s.id === id) : null);
  const cfgCli = () => (est.cfg ? est.cfg.config : { cortes: {}, ordemGrupos: D.GRUPO_IDS, capacidade: D.CONFIG_PADRAO.capacidade });
  const baseVelha = () => { const b = est.cfg && est.cfg.baseEm; return b && Date.now() - new Date(b).getTime() > 12 * 3600 * 1000; };
  function ordemUrgencia(a, b) {
    const cfg = cfgCli(), ca = D.corteDoGrupo(cfg, a.grupo || a.g), cb = D.corteDoGrupo(cfg, b.grupo || b.g);
    const ra = cfg.ordemGrupos.indexOf(a.grupo || a.g), rb = cfg.ordemGrupos.indexOf(b.grupo || b.g);
    return (ca == null ? 99999 : ca) - (cb == null ? 99999 : cb) || ra - rb;
  }

  /* ---------- bipagem ---------- */
  const marcasDe = () => { const m = {}; for (const it of est.lista) if (it.marcas && (it.marcas.forcar || it.marcas.reatribuir)) m[it.pedido] = { forcar: Boolean(it.marcas.forcar), reatribuir: Boolean(it.marcas.reatribuir) }; return m; };
  async function validar(pedidos, marcas) {
    const r = await api('/api/distribuicao/validar', { corpo: comData({ pedidos, marcas: marcas || marcasDe() }) });
    return r.dados;
  }
  async function adicionar(texto) {
    const r = D.extrairPedidos(texto), jaTem = new Set(est.lista.map((x) => x.pedido));
    const novos = r.pedidos.filter((p) => !jaTem.has(p)), repetidos = r.pedidos.filter((p) => jaTem.has(p)).concat(r.repetidos);
    const msgs = [];
    if (r.invalidos.length) msgs.push('Ignorado (não é número de pedido): ' + r.invalidos.slice(0, 3).join(', ') + (r.invalidos.length > 3 ? '…' : ''));
    if (repetidos.length) msgs.push('Já estava na lista: ' + [...new Set(repetidos)].slice(0, 4).join(', ') + (new Set(repetidos).size > 4 ? '…' : ''));
    const livre = D.MAX_BIPADOS - est.lista.length;
    if (novos.length > livre) msgs.push('A lista aceita até ' + D.MAX_BIPADOS + ' pedidos por distribuição.');
    const aceitos = novos.slice(0, Math.max(0, livre));
    est.msgBip = msgs.join(' · ');
    if (!aceitos.length) { desenhar(); return; }
    for (const p of aceitos) est.lista.push({ pedido: p, carregando: true, marcas: {}, avisos: [], problemas: [] });
    est.previa = null; desenhar();
    try {
      const j = await validar(aceitos, {});
      const mapa = new Map(j.itens.map((i) => [i.pedido, i]));
      est.lista = est.lista.map((x) => (mapa.has(x.pedido) && x.carregando ? Object.assign({ marcas: {} }, mapa.get(x.pedido), { carregando: false }) : x));
      if (j.baseEm && est.cfg) est.cfg.baseEm = j.baseEm;
    } catch (e) {
      est.lista = est.lista.map((x) => (x.carregando ? Object.assign(x, { carregando: false, status: 'erro_rede', distribuivel: false, avisos: [{ nivel: 'erro', texto: e.message }] }) : x));
    }
    desenhar();
  }
  async function marcar(it, campo, valor) {
    it.marcas = Object.assign({}, it.marcas, { [campo]: valor }); est.previa = null;
    try {
      const j = await validar([it.pedido], { [it.pedido]: it.marcas });
      if (j.itens[0]) Object.assign(it, j.itens[0], { marcas: it.marcas, carregando: false });
    } catch (e) { C.toast(e.message, 'erro'); }
    desenhar();
  }
  const remover = (p) => { est.lista = est.lista.filter((x) => x.pedido !== p); est.previa = null; desenhar(); };
  const limparLista = () => { if (est.lista.length && !root.confirm('Limpar a lista de ' + est.lista.length + ' pedidos bipados?')) return; est.lista = []; est.previa = null; est.msgBip = ''; desenhar(); };
  const distribuiveis = () => est.lista.filter((x) => x.distribuivel && !x.carregando);

  /* ---------- prévia e confirmação ---------- */
  async function gerarPrevia() {
    const dist = distribuiveis();
    if (!dist.length) { C.toast('Nenhum pedido válido para distribuir. Confira os avisos da lista.', 'erro'); return; }
    if (!est.selecionados.size) { C.toast('Selecione pelo menos um separador.', 'erro'); return; }
    est.enviando = true; est.erro = ''; desenhar();
    try {
      const r = await api('/api/distribuicao/previa', { corpo: comData({ pedidos: est.lista.map((x) => x.pedido), marcas: marcasDe(), separadores: [...est.selecionados] }) });
      est.previa = r.dados; est.aceitoEstouro = false;
      const mapa = new Map(r.dados.itens.map((i) => [i.pedido, i]));
      est.lista = est.lista.map((x) => (mapa.has(x.pedido) ? Object.assign({}, x, mapa.get(x.pedido), { marcas: x.marcas, carregando: false }) : x));
    } catch (e) { est.erro = e.message; C.toast(e.message, 'erro'); }
    est.enviando = false; desenhar();
    const el = root.document.getElementById('previa'); if (el && el.scrollIntoView) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  function moverNaPrevia(pedido, para) { est.previa.plano = D.mover(est.previa.entrada, est.previa.plano, pedido, para); est.aceitoEstouro = false; desenhar(); }
  async function confirmar() {
    const pv = est.previa; if (!pv) return;
    const at = Object.entries(pv.plano.atribuicao).map(([pedido, separador]) => ({ pedido, separador }));
    if (!at.length) { C.toast('Nenhum pedido está atribuído a um separador.', 'erro'); return; }
    const estoura = pv.plano.separadores.some((s) => s.estouro);
    if (estoura && !est.aceitoEstouro) { C.toast('Há separador acima da capacidade. Mova pedidos ou marque que aceita seguir assim.', 'erro'); return; }
    est.enviando = true; desenhar();
    try {
      const r = await api('/api/distribuicao/confirmar', { corpo: comData({ atribuicoes: at, marcas: marcasDe(), aceitarEstouro: estoura && est.aceitoEstouro, motivo: est.motivoDistribuicao || '', presentes: [...est.selecionados] }) });
      const feitos = new Set(at.map((a) => a.pedido));
      est.lista = est.lista.filter((x) => !feitos.has(x.pedido));
      est.previa = null; est.dia = r.dados.estado; est.presencaDe = diaTrab(); etags.estado = ''; etags.and = ''; etags.prog = ''; est.prog = null; est.aba = 'fila'; est.motivoDistribuicao = ''; irTopo = true;
      C.toast(plural(r.dados.lote ? r.dados.lote.pedidos : 0, 'pedido vinculado', 'pedidos vinculados') + (ehHoje() ? '. A fila de cada separador está abaixo.' : ' para ' + rotuloDia(diaTrab()) + '. Eles aparecem na fila e no andamento desse dia, não no de hoje.'));
      carregarConfig().then(desenhar).catch(() => {});
    } catch (e) {
      const dd = e.dados || {};
      let msg = e.message;
      if (dd.conflitos && dd.conflitos.length) msg += ' Pedidos: ' + dd.conflitos.slice(0, 5).map((c) => c.pedido + ' (com ' + c.separador + ')').join(', ') + '.';
      if (dd.recusados && dd.recusados.length) msg += ' Pedidos: ' + dd.recusados.slice(0, 5).map((c) => c.pedido).join(', ') + '.';
      est.erro = msg; C.toast(msg, 'erro');
    }
    est.enviando = false; desenhar();
  }

  /* ---------- programar para outro dia ---------- */
  /* Separadores presentes da data de trabalho: o registro da própria data ou, sem registro, a sugestão do último dia (editável). Preenche uma vez por data; depois a marcação é do líder. */
  function aplicarPresencaDoDia() {
    const d = est.dia, dia = diaTrab();
    if (!d || d.dia !== dia || est.presencaDe === dia || !est.cfg) return;
    const p = d.presencaDoDia || { ids: [], fonte: 'nenhuma' }, existentes = new Set(est.cfg.separadores.map((x) => x.id));
    // Presença já registrada para a data: vale. Só sugestão (ou nada): se o líder já tinha marcado alguém na tela, a marcação dele é mantida; senão entra a sugestão do último dia.
    const manter = p.fonte !== 'registrada' && est.selecionados.size > 0;
    if (!manter) est.selecionados = new Set((p.ids || []).filter((id) => existentes.has(id)));
    est.presencaDe = dia; est.presencaMantida = manter; est.previa = null;
  }
  async function revalidarLista() {
    if (!est.lista.length) { desenhar(); return; }
    est.lista = est.lista.map((x) => Object.assign({}, x, { carregando: true }));
    desenhar();
    try {
      const j = await validar(est.lista.map((x) => x.pedido)), mapa = new Map(j.itens.map((i) => [i.pedido, i]));
      est.lista = est.lista.map((x) => (mapa.has(x.pedido) ? Object.assign({}, x, mapa.get(x.pedido), { marcas: x.marcas, carregando: false }) : Object.assign({}, x, { carregando: false })));
    } catch (e) { est.lista = est.lista.map((x) => Object.assign({}, x, { carregando: false })); C.toast(e.message, 'erro'); }
    desenhar();
  }
  /* Troca a data de trabalho ('' = hoje). A lista bipada continua (nada de rebipar); a prévia é descartada e tudo é lido de novo para a nova data. */
  async function mudarData(nova, revalidar) {
    nova = nova && nova !== hojeDia() ? nova : '';
    if (nova === est.data && !revalidar) return;
    const mudou = nova !== est.data;
    est.data = nova; est.previa = null; est.dia = null; est.and = null; est.andFiltro = ''; est.achado = null; est.presencaDe = '';
    etags.cfg = ''; etags.estado = ''; etags.and = '';
    desenhar();
    await carregarTudo(false);
    if (est.aba === 'andamento') carregarAndamento(false);
    if (mudou || revalidar) await revalidarLista();
    desenhar();
  }
  // Pedidos já bipados (ou da lista "sem separador designado") vão para a lista da aba Distribuir com a data escolhida, sem bipar de novo.
  async function enviarParaDia(pedidos, dia) {
    const jaTem = new Set(est.lista.map((x) => x.pedido)), novos = pedidos.filter((p) => !jaTem.has(p)).slice(0, Math.max(0, D.MAX_BIPADOS - est.lista.length));
    for (const p of novos) est.lista.push({ pedido: p, carregando: true, marcas: {}, avisos: [], problemas: [] });
    est.aba = 'distribuir'; irTopo = true; est.msgBip = '';
    await mudarData(dia, true);
    C.toast(plural(est.lista.length, 'pedido', 'pedidos') + ' na lista para ' + rotuloDia(diaTrab()) + '. Marque os separadores presentes e distribua.');
  }
  async function salvarPresentes() {
    est.enviando = true; desenhar();
    try { await api('/api/distribuicao/presentes', { corpo: comData({ separadores: [...est.selecionados] }) }); etags.estado = ''; etags.prog = ''; est.prog = null; est.presencaDe = diaTrab(); await carregarEstado(); C.toast('Presentes de ' + rotuloDia(diaTrab()) + ' salvos.'); }
    catch (e) { C.toast(e.message, 'erro'); }
    est.enviando = false; desenhar();
  }
  async function removerProgramado(pedido, sepNome) {
    const just = root.prompt('Justificativa curta para tirar o pedido ' + pedido + ' (' + sepNome + ') da programação de ' + rotuloDia(diaTrab()) + '. O pedido sai da fila deste dia e a remoção fica registrada no histórico.');
    if (just == null) return;
    if (just.trim().length < 3) { C.toast('Escreva a justificativa (poucas palavras).', 'erro'); return; }
    est.enviando = true; desenhar();
    try { const r = await api('/api/distribuicao/remover', { corpo: comData({ pedidos: [pedido], motivo: just.trim() }) }); est.dia = Object.assign({}, r.dados.estado, { presencaDoDia: est.dia && est.dia.presencaDoDia }); etags.estado = ''; etags.prog = ''; est.prog = null; carregarConfig().then(desenhar).catch(() => {}); C.toast('Pedido removido da programação. O histórico guarda a justificativa.'); }
    catch (e) { C.toast(e.message, 'erro'); }
    est.enviando = false; desenhar();
  }
  async function carregarProgramacao(manual) {
    if (!est.sessao || !est.sessao.pode || est.progCarregando) return;
    est.progCarregando = true; if (manual) desenhar();
    try { const r = await api('/api/distribuicao/programacao', { etag: 'prog', cache: est.prog }); est.prog = r.dados; est.progErro = ''; }
    catch (e) { est.progErro = e.message; }
    est.progCarregando = false; desenhar();
  }

  /* ---------- reatribuir / redistribuir ---------- */
  async function reatribuir(pedidos, para, motivo) {
    est.enviando = true; desenhar();
    try {
      const r = await api('/api/distribuicao/reatribuir', { corpo: comData({ pedidos, para, motivo: motivo || '' }) });
      est.dia = r.dados.estado; etags.estado = ''; etags.and = '';
      C.toast('Reatribuído. O histórico guarda quem tinha o pedido antes.');
      carregarConfig().then(desenhar).catch(() => {});
    } catch (e) {
      if (e.status === 409 && e.dados && e.dados.estouros && root.confirm(e.message)) { est.enviando = false; try { const r = await api('/api/distribuicao/reatribuir', { corpo: comData({ pedidos, para, motivo: motivo || '', aceitarEstouro: true }) }); est.dia = r.dados.estado; etags.estado = ''; C.toast('Reatribuído.'); } catch (e2) { C.toast(e2.message, 'erro'); } }
      else C.toast(e.message, 'erro');
    }
    est.enviando = false; desenhar();
  }
  async function redistribuirDe(sep) {
    if (!root.confirm('Redistribuir os ' + sep.pedidos.length + ' pedidos de ' + sep.nome + ' entre os outros separadores? Os pedidos entram na lista da aba Distribuir; escolha quem está presente e gere a prévia. Nada é alterado até você confirmar.')) return;
    est.lista = sep.pedidos.slice(0, D.MAX_BIPADOS).map((p) => ({ pedido: p.p, carregando: true, marcas: { reatribuir: true }, avisos: [], problemas: [] }));
    est.selecionados = new Set(est.cfg.separadores.filter((s) => s.id !== sep.id && s.producao && s.producao.diasDesdeUltimo <= 10).map((s) => s.id)); est.presencaDe = diaTrab();
    est.previa = null; est.aba = 'distribuir'; desenhar();
    try {
      const marcas = {}; for (const p of est.lista) marcas[p.pedido] = { reatribuir: true };
      const j = await validar(est.lista.map((x) => x.pedido), marcas); const mapa = new Map(j.itens.map((i) => [i.pedido, i]));
      est.lista = est.lista.map((x) => Object.assign({}, x, mapa.get(x.pedido) || {}, { marcas: { reatribuir: true }, carregando: false }));
      C.toast('Pedidos de ' + sep.nome + ' carregados. Desmarque quem não está presente e clique em Distribuir.');
    } catch (e) { C.toast(e.message, 'erro'); }
    desenhar();
  }

  /* ---------- busca "com quem está o pedido" ---------- */
  async function buscarPedido() {
    const p = D.normalizarPedido(est.busca);
    if (!p) { C.toast('Digite o número do pedido (de 4 a 10 números).', 'erro'); return; }
    est.buscando = true; desenhar();
    try { est.achado = (await api('/api/distribuicao/pedido?pedido=' + encodeURIComponent(p))).dados; } catch (e) { est.achado = null; C.toast(e.message, 'erro'); }
    est.buscando = false; desenhar();
  }

  /* ---------- configuração ---------- */
  async function salvarConfig(corpo, aviso) {
    est.enviando = true; desenhar();
    try { await api('/api/distribuicao/config', { corpo }); etags.cfg = ''; await carregarConfig(); C.toast(aviso || 'Configuração salva.'); est.editando = ''; est.formCap = null; }
    catch (e) { C.toast(e.message, 'erro'); }
    est.enviando = false; desenhar();
  }
  async function carregarAcesso() { try { est.acesso = (await api('/api/distribuicao/acesso')).dados.usuarios; } catch (e) { est.acesso = null; C.toast(e.message, 'erro'); } desenhar(); }
  async function salvarAcesso(logins) { try { est.acesso = (await api('/api/distribuicao/acesso', { corpo: { logins } })).dados.usuarios; C.toast('Acessos da Distribuição atualizados.'); } catch (e) { C.toast(e.message, 'erro'); } desenhar(); }

  /* ---------- peças de tela ---------- */
  const seloEtapa = (it) => { const t = it.etapaTexto || ''; if (!t) return null; return C.selo(t, it.etapa === 'a_separar' ? 'azul' : it.etapa === 'em_separacao' ? 'laranja' : 'verde', true); };
  const barra = (pct, classe) => h('div', { class: 'dist-barra' + (classe ? ' ' + classe : ''), role: 'img', 'aria-label': pct + '% da capacidade' }, h('i', { style: 'width:' + Math.min(100, pct) + '%' }));
  const faixa = (tipo, texto, icone) => h('div', { class: 'dist-faixa ' + (tipo === 'erro' ? 'erro' : tipo === 'ok' ? 'ok' : 'aviso'), role: tipo === 'erro' ? 'alert' : 'status' }, ic(icone || (tipo === 'ok' ? 'okCirculo' : 'alerta')), h('div', { text: texto }));

  function resumoLista() {
    const ok = distribuiveis(), t = { pedidos: ok.length, linhas: 0, pecas: 0, grupos: {} };
    for (const x of ok) { t.linhas += x.linhas || 0; t.pecas += x.pecas || 0; const g = t.grupos[x.grupo] || (t.grupos[x.grupo] = { pedidos: 0, pecas: 0, linhas: 0 }); g.pedidos++; g.pecas += x.pecas; g.linhas += x.linhas; }
    return t;
  }
  function avisosCelula(it) {
    if (it.carregando) return h('span', { class: 'mudo', text: 'Conferindo no SC9…' });
    const l = (it.avisos || []);
    return h('div', null,
      h('div', { class: 'dist-avisos' }, l.map((a) => h('span', { class: a.nivel === 'erro' ? 'erro-t' : a.nivel === 'aviso' ? 'aviso-t' : 'info-t', text: a.texto }))),
      (it.problemas || []).some((p) => p === 'ja_separado' || p === 'despachado') ? h('label', { class: 'dist-marca' }, h('input', Object.assign({ type: 'checkbox', onchange: (ev) => marcar(it, 'forcar', ev.target.checked) }, it.marcas.forcar ? { checked: true } : {})), 'Incluir mesmo assim') : null,
      (it.problemas || []).includes('ja_vinculado') ? h('label', { class: 'dist-marca' }, h('input', Object.assign({ type: 'checkbox', onchange: (ev) => marcar(it, 'reatribuir', ev.target.checked) }, it.marcas.reatribuir ? { checked: true } : {})), 'Reatribuir a outro separador') : null);
  }
  function tabelaBipados() {
    if (!est.lista.length) return C.vazio('pacote', 'Nenhum pedido bipado ainda', 'Bipe o código de barras ou cole uma lista de pedidos no campo acima. Cada pedido é conferido na base do SC9 e entra aqui com cliente, linhas, peças e prioridade.');
    const duros = ['nao_encontrado', 'outro_armazem', 'bloqueado'];
    const linhas = [];
    est.lista.forEach((it, i) => {
      const fora = !it.carregando && !it.distribuivel;
      const classe = fora ? (it.problemas && it.problemas.some((p) => duros.includes(p)) ? 'fora' : 'aviso-linha') : '';
      const temAviso = it.carregando || fora || (it.avisos || []).length;
      linhas.push(h('tr', { class: classe },
        h('td', { 'data-r': 'Ordem', text: String(i + 1) }),
        h('td', { 'data-r': 'Pedido', class: 'pedido' }, it.pedido, it.etapaTexto ? h('span', { class: 'sub', text: it.etapaTexto }) : null),
        h('td', { 'data-r': 'Cliente', text: it.cliente || '—' }),
        h('td', { 'data-r': 'Prioridade' }, it.grupoNome ? C.selo(it.grupoNome + (it.corte ? ' · até ' + it.corte : ''), 'azul', true) : '—'),
        h('td', { 'data-r': 'Linhas', class: 'n', text: it.carregando ? '…' : n0(it.linhas) }),
        h('td', { 'data-r': 'Peças', class: 'n', text: it.carregando ? '…' : n0(it.pecas) }),
        h('td', { 'data-r': '' }, h('button', { type: 'button', class: 'btn peq', 'aria-label': 'Remover o pedido ' + it.pedido + ' da lista', onclick: () => remover(it.pedido) }, ic('fechar'), h('span', { class: 'sr', text: 'Remover' })))));
      if (temAviso) linhas.push(h('tr', { class: 'linha-avisos ' + classe }, h('td', { colspan: '7' }, avisosCelula(it))));
    });
    return h('div', { class: 'dist-rolagem lista' }, h('table', { class: 'dist-tabela', 'aria-label': 'Pedidos bipados' },
      h('thead', null, h('tr', null, ['#', 'Pedido', 'Cliente', 'Prioridade e corte', 'Linhas', 'Peças', ''].map((t, i) => h('th', { class: [4, 5].includes(i) ? 'n' : '', text: t })))),
      h('tbody', null, linhas)));
  }

  /* ----- coluna dos separadores ----- */
  function cartaoSeparador(s) {
    const marcado = est.selecionados.has(s.id), cap = s.capacidade, c = s.carga, p = s.producao;
    const editando = est.editando === s.id;
    const info = [];
    if (c.pedidos) info.push(h('span', { text: 'Já recebeu ' + (ehHoje() ? 'hoje' : 'para ' + dd(diaTrab())) + ': ' + plural(c.pedidos, 'pedido', 'pedidos') + ', ' + n0(c.pecas) + ' peças, ' + n0(c.linhas) + ' linhas' }));
    if (p) info.push(h('span', { text: 'Média real: ' + n0(p.pecas.media) + ' peças e ' + n0(p.linhas.media) + ' linhas por dia (' + plural(p.diasTrabalhados, 'dia', 'dias') + ')' }));
    else info.push(h('span', { text: 'Sem produção no período analisado' }));
    if (p && p.diasDesdeUltimo > 10) info.push(h('span', { text: 'Sem separar há ' + p.diasDesdeUltimo + ' dias úteis' }));
    const topo = h('div', { class: 'dist-sep-topo' },
      h('input', Object.assign({ type: 'checkbox', id: 'sep-' + s.id, onchange: (ev) => { if (ev.target.checked) est.selecionados.add(s.id); else est.selecionados.delete(s.id); est.previa = null; desenhar(); } }, marcado ? { checked: true } : {})),
      h('label', { for: 'sep-' + s.id, text: s.nome }),
      s.temOverride ? C.selo('capacidade própria', 'azul', true) : null);
    return h('div', { class: 'dist-sep-linha' + (marcado ? ' marcado' : '') }, topo,
      h('div', { class: 'dist-sep-info' }, info),
      c.pedidos ? barra(Math.max(Math.round(c.pecas / cap.pecas * 100), Math.round(c.linhas / cap.linhasMeta * 100)), (c.pecas > cap.pecasTeto || c.linhas > cap.linhasTeto) ? 'estouro' : (c.pecas > cap.pecas || c.linhas > cap.linhasMeta) ? 'meta' : '') : null,
      h('div', { class: 'dist-sep-info' }, h('span', { text: 'Capacidade do dia: ' + n0(cap.pecas) + ' peças (até ' + n0(cap.pecasTeto) + ') · ' + n0(cap.linhasMeta) + ' linhas (até ' + n0(cap.linhasTeto) + ')' }),
        h('button', { type: 'button', class: 'link-botao', 'aria-expanded': String(editando), onclick: () => { est.editando = editando ? '' : s.id; est.formCap = editando ? null : { pecas: cap.pecas, pecasTeto: cap.pecasTeto, linhasMeta: cap.linhasMeta, linhasTeto: cap.linhasTeto }; desenhar(); } }, editando ? 'Fechar' : 'Ajustar')),
      editando ? formCapacidade(s) : null);
  }
  function formCapacidade(s) {
    const f = est.formCap || {}, campo = (k, rot) => h('label', null, rot, h('input', { class: 'entrada', type: 'number', inputmode: 'numeric', min: '1', value: String(f[k] || ''), oninput: (ev) => { f[k] = Number(ev.target.value); } }));
    return h('div', null, h('div', { class: 'dist-form' }, campo('pecas', 'Peças (meta)'), campo('pecasTeto', 'Peças (limite)'), campo('linhasMeta', 'Linhas (meta)'), campo('linhasTeto', 'Linhas (limite)')),
      h('div', { class: 'dist-acoes', style: 'margin-top:8px' },
        h('button', { type: 'button', class: 'btn peq primario', disabled: est.enviando, onclick: () => salvarConfig({ separador: { nome: s.nome, capacidade: { pecas: f.pecas, pecasTeto: f.pecasTeto, linhasMeta: f.linhasMeta, linhasTeto: f.linhasTeto } } }, 'Capacidade de ' + s.nome + ' salva.') }, 'Salvar para ' + s.nome),
        s.producao ? h('button', { type: 'button', class: 'btn peq', onclick: () => { f.pecas = s.producao.pecas.media; f.pecasTeto = Math.ceil(s.producao.pecas.media * 1.1); f.linhasMeta = s.producao.linhas.media; f.linhasTeto = Math.ceil(s.producao.linhas.media * 1.1); desenhar(); } }, 'Usar a média dele(a)') : null,
        s.temOverride ? h('button', { type: 'button', class: 'btn peq', onclick: () => salvarConfig({ separador: { nome: s.nome, capacidade: null } }, 'Voltou ao padrão.') }, 'Voltar ao padrão') : null));
  }
  // Quem está presente nesta data de trabalho: registro ou sugestão do último dia (a marcação abaixo é editável e é gravada junto com a distribuição ou pelo botão).
  function presencaNota() {
    const p = est.dia && est.dia.dia === diaTrab() ? est.dia.presencaDoDia : null;
    if (!p) return null;
    const txt = p.fonte === 'registrada' ? 'Presentes de ' + rotuloDia(diaTrab()) + ' já marcados' + (p.por ? ' por ' + p.por : '') + (p.em ? ' às ' + hora(p.em) : '') + '. Ajuste se mudou.'
      : est.presencaMantida ? 'Mantida a seleção que você já tinha marcado. Confira quem estará em ' + rotuloDia(diaTrab()) + ' e salve.'
      : p.fonte === 'sugerida' ? 'Seleção sugerida a partir de ' + rotuloDia(p.deDia) + ' (' + plural(p.ids.length, 'pessoa', 'pessoas') + '). Confira quem estará em ' + rotuloDia(diaTrab()) + ' e ajuste.'
      : 'Marque quem estará trabalhando em ' + rotuloDia(diaTrab()) + '.';
    return h('div', { class: 'dist-presenca' }, h('p', { class: 'dist-nota', role: 'status', text: txt }),
      h('button', { type: 'button', class: 'btn peq', disabled: est.enviando, onclick: salvarPresentes }, ic('ok'), 'Salvar presentes de ' + dd(diaTrab())));
  }
  function colunaSeparadores() {
    const todos = est.cfg ? est.cfg.separadores : [];
    const ativos = todos.filter((s) => est.mostrarInativos || est.selecionados.has(s.id) || s.carga.pedidos || !s.producao || s.producao.diasDesdeUltimo <= 10);
    const escondidos = todos.length - ativos.length;
    return h('section', { class: 'card', 'aria-label': 'Separadores' },
      h('div', { class: 'card-titulo' }, h('h2', { text: 'Separadores' }), C.selo(est.selecionados.size + ' de ' + todos.length + ' selecionados', est.selecionados.size ? 'azul' : '', true)),
      h('div', { class: 'dist-acoes', style: 'margin-bottom:10px' },
        h('button', { type: 'button', class: 'btn peq', onclick: () => { est.selecionados = new Set(ativos.map((s) => s.id)); est.previa = null; desenhar(); } }, 'Selecionar todos'),
        h('button', { type: 'button', class: 'btn peq', onclick: () => { est.selecionados = new Set(); est.previa = null; desenhar(); } }, 'Limpar seleção')),
      presencaNota(),
      est.cfg && est.cfg.config.capacidade.origem !== 'manual' && est.cfg.config.capacidade.origem !== 'historico' ? h('p', { class: 'dist-nota', style: 'margin-bottom:8px', text: 'Ainda não há histórico suficiente: a capacidade usa o valor inicial (800 peças e 350 linhas por dia).' }) : null,
      todos.length ? h('div', { class: 'dist-sep' }, ativos.map(cartaoSeparador)) : C.vazio('pessoa', 'Nenhum separador encontrado', 'Os separadores aparecem aqui quando a base do SC9 tem produção de separação nos últimos dias úteis. Você também pode cadastrar um nome na aba Capacidade e histórico.'),
      escondidos > 0 || est.mostrarInativos ? h('button', { type: 'button', class: 'link-botao', style: 'margin-top:10px', onclick: () => { est.mostrarInativos = !est.mostrarInativos; desenhar(); } }, est.mostrarInativos ? 'Ocultar quem está sem separar há mais de 10 dias úteis' : 'Mostrar mais ' + escondidos + ' sem separar há mais de 10 dias úteis') : null);
  }

  /* ----- data de trabalho (topo das abas) ----- */
  function menorCorteMin() { const cfg = cfgCli(); const l = D.GRUPO_IDS.map((g) => D.corteDoGrupo(cfg, g)).filter((x) => x != null); return l.length ? Math.min(...l) : 16 * 60; }
  function seletorData() {
    const h0 = hojeDia(), prox = proximoUtil(), amanha = D.somaDias(h0, 1), rel = D.relogio(new Date());
    const ativoOutra = Boolean(est.data) && est.data !== prox;
    const op = (rot, sub, valor, ativo) => h('button', { type: 'button', class: 'dist-data-op' + (ativo ? ' ativo' : ''), 'aria-pressed': String(ativo), onclick: () => mudarData(valor) }, h('b', { text: rot }), h('span', { text: sub }));
    const data = h('input', { id: 'data-trab', class: 'entrada', type: 'date', min: h0, max: D.somaDias(h0, D.MAX_DIAS_A_FRENTE), 'aria-label': 'Escolher outra data de trabalho', value: ativoOutra ? est.data : '',
      onchange: (ev) => { const v = ev.target.value; if (!v) return; if (v < h0) { C.toast('Escolha hoje ou uma data futura.', 'erro'); ev.target.value = ''; return; } mudarData(v); } });
    const depoisDoCorte = !est.data && est.aba === 'distribuir' && rel && (!rel.util || rel.min >= menorCorteMin());
    return h('section', { class: 'card dist-data nao-imprimir', 'aria-label': 'Data de trabalho' },
      h('div', { class: 'dist-data-linha' },
        h('div', { class: 'dist-data-rot' }, h('b', { text: 'Data de trabalho' }), h('span', { class: 'dist-nota', text: 'Dia em que os pedidos serão separados' })),
        h('div', { class: 'dist-data-ops', role: 'group', 'aria-label': 'Data de trabalho' },
          op('Hoje', rotuloDia(h0), '', !est.data),
          op(prox === amanha ? 'Amanhã' : 'Próximo dia útil', rotuloDia(prox), prox, est.data === prox),
          h('label', { class: 'dist-data-outra' + (ativoOutra ? ' ativo' : '') }, h('span', { text: 'Outra data' }), data))),
      est.data ? h('div', { class: 'dist-data-prog', role: 'status' }, ic('relogio'),
        h('p', { text: 'Programando para ' + (SEM_LONGA[new Date(est.data + 'T12:00:00Z').getUTCDay()]) + ', ' + dd(est.data) + '. Os pedidos entram na fila e no andamento desse dia, não no de hoje. Você pode mover, acrescentar ou remover (com justificativa) até o dia chegar.' + (D.ehUtil(est.data) ? '' : ' Atenção: esta data não é dia útil.') }),
        h('button', { type: 'button', class: 'btn peq', onclick: () => mudarData('') }, 'Voltar para hoje')) : null,
      depoisDoCorte ? h('div', { class: 'dist-data-sug', role: 'note' },
        h('span', { text: rel.util ? 'Já passou do corte (' + D.hhmm(menorCorteMin()) + '). Se estes pedidos serão separados depois, programe para ' + rotuloDia(prox) + '.' : 'Hoje não é dia útil. Se estes pedidos serão separados no próximo dia útil, programe para ' + rotuloDia(prox) + '.' }),
        h('button', { type: 'button', class: 'link-botao', onclick: () => mudarData(prox) }, 'Programar para ' + rotuloDia(prox))) : null);
  }

  /* ----- prévia ----- */
  function previaTela() {
    const pv = est.previa, pl = pv.plano, lista = pl.separadores, nomes = new Map(lista.map((s) => [s.id, s.nome]));
    const estoura = lista.some((s) => s.estouro);
    const info = new Map(pv.itens.map((i) => [i.pedido, i]));
    const cartao = (s) => h('div', { class: 'dist-previa-cartao' },
      h('h3', null, h('span', { text: s.nome }), C.selo(plural(s.novas.pedidos, 'pedido novo', 'pedidos novos'), 'azul', true)),
      h('div', { class: 'dist-sep-info' }, h('span', { text: n0(s.novas.pecas) + ' peças · ' + n0(s.novas.linhas) + ' linhas' }), s.previa.pedidos ? h('span', { text: '+ já vinculado ' + (ehHoje() ? 'hoje' : 'para ' + dd(diaTrab())) + ': ' + n0(s.previa.pecas) + ' peças, ' + n0(s.previa.linhas) + ' linhas' }) : null),
      h('div', null, h('div', { class: 'dist-sep-info' }, h('span', { text: 'Peças: ' + n0(s.total.pecas) + ' de ' + n0(s.capacidade.pecas) + ' (' + s.pctPecas + '%)' })), barra(s.pctPecas, s.total.pecas > s.capacidade.pecasTeto ? 'estouro' : s.total.pecas > s.capacidade.pecas ? 'meta' : '')),
      h('div', null, h('div', { class: 'dist-sep-info' }, h('span', { text: 'Linhas: ' + n0(s.total.linhas) + ' de ' + n0(s.capacidade.linhasMeta) + ' (' + s.pctLinhas + '%)' })), barra(s.pctLinhas, s.total.linhas > s.capacidade.linhasTeto ? 'estouro' : s.total.linhas > s.capacidade.linhasMeta ? 'meta' : '')),
      h('div', { class: 'dist-grupos' }, Object.entries(s.porGrupo).sort((a, b) => ordemUrgencia({ g: a[0] }, { g: b[0] })).map(([g, v]) => C.selo(nomeGrupo(g) + ': ' + v.pedidos + ' ped. · ' + n0(v.pecas) + ' pç · ' + n0(v.linhas) + ' lin.', '', true))),
      s.estimativa ? h('p', { class: 'dist-nota', text: 'Término estimado pelo ritmo médio dele(a): ' + s.estimativa.termino + (s.estimativa.pedidosAposCorte ? ' · ' + plural(s.estimativa.pedidosAposCorte, 'pedido passa', 'pedidos passam') + ' do corte' : ' · dentro do corte') }) : h('p', { class: 'dist-nota', text: 'Sem ritmo por hora no histórico: só o percentual da capacidade é mostrado.' }),
      s.estouro ? faixa('erro', 'Acima da capacidade máxima do dia.') : s.acimaDaMeta ? faixa('aviso', 'Acima da meta do dia, dentro do limite.') : null,
      h('ul', null, s.pedidos.map((p) => h('li', null, h('span', { class: 'pedido', text: p.pedido }), h('span', { class: 'grow', text: (info.get(p.pedido) || {}).cliente || '' }), h('span', { class: 'dist-nota', text: nomeGrupo(p.grupo) + ' · ' + p.linhas + ' lin. · ' + n0(p.pecas) + ' pç' }),
        h('select', { 'aria-label': 'Mover o pedido ' + p.pedido + ' para outro separador', onchange: (ev) => moverNaPrevia(p.pedido, ev.target.value) }, h('option', { value: s.id, text: 'Mover…' }), lista.filter((o) => o.id !== s.id).map((o) => h('option', { value: o.id, text: o.nome })), h('option', { value: '', text: 'Sem separador' }))))));
    const nao = pl.naoAlocados;
    return h('section', { class: 'card', id: 'previa', 'aria-label': 'Prévia da distribuição' },
      h('div', { class: 'card-titulo' }, h('h2', { text: ehHoje() ? 'Prévia da distribuição' : 'Prévia da programação · ' + rotuloDia(diaTrab()) }), C.selo(plural(pl.totais.alocados, 'pedido', 'pedidos') + ' · ' + n0(pl.totais.pecas) + ' peças · ' + n0(pl.totais.linhas) + ' linhas', 'azul', true)),
      h('p', { class: 'dist-nota', style: 'margin-bottom:10px', text: 'Nada foi gravado ainda. ' + (ehHoje() ? '' : 'Esta é a programação de ' + rotuloDia(diaTrab()) + ': o término estimado parte do início do expediente desse dia. ') + 'A divisão considera peças, linhas, a capacidade padrão (ou o ajuste manual, quando houver), o que cada pessoa já recebeu ' + (ehHoje() ? 'hoje' : 'para esse dia') + ' e a prioridade (corte às 16:00 para Retira 02, 03 e 04 e às 18:00 para Brasil e São Paulo; os demais grupos entram na ordem normal, sem urgência por horário). Um pedido nunca é dividido. Equilíbrio: diferença de ' + pl.equilibrio.diferenca + ' pontos percentuais entre o mais e o menos carregado.' + (pl.equilibrio.diferenca > 25 ? ' Atenção: a carga ficou desigual; isso acontece quando o que já foi vinculado hoje ou os limites pesam mais para alguém.' : '') }),
      pl.avisos.filter((a) => a.nivel === 'erro' && !a.texto.includes('sem separador')).slice(0, 4).map((a) => faixa('erro', a.texto)),
      h('div', { class: 'dist-previa', style: 'margin-top:10px' }, lista.map(cartao)),
      nao.length ? h('div', { style: 'margin-top:14px' }, h('h3', { text: 'Não alocado (' + nao.length + ')' }),
        faixa('erro', pl.sugestao || 'Pedidos sem separador.'),
        h('ul', { class: 'dist-avisos', style: 'margin:8px 0 0;padding:0;list-style:none' }, nao.map((p) => h('li', null, h('b', { text: p.pedido }), ' · ' + nomeGrupo(p.grupo) + ' · ' + p.linhas + ' linhas · ' + n0(p.pecas) + ' peças · ' + (D.MOTIVO_TEXTO[p.motivo] || p.motivo) + ' ', h('select', { 'aria-label': 'Atribuir o pedido ' + p.pedido + ' a um separador', onchange: (ev) => { if (ev.target.value) moverNaPrevia(p.pedido, ev.target.value); } }, h('option', { value: '', text: 'Atribuir a…' }), lista.map((o) => h('option', { value: o.id, text: o.nome }))))))) : null,
      estoura ? h('label', { class: 'dist-marca', style: 'margin-top:12px' }, h('input', Object.assign({ type: 'checkbox', onchange: (ev) => { est.aceitoEstouro = ev.target.checked; desenhar(); } }, est.aceitoEstouro ? { checked: true } : {})), 'Aceito que o separador marcado em vermelho fique acima da capacidade máxima') : null,
      h('div', { class: 'dist-acoes', style: 'margin-top:14px' },
        h('button', { type: 'button', class: 'btn primario', disabled: est.enviando || !pl.totais.alocados || (estoura && !est.aceitoEstouro), onclick: confirmar }, ic('ok'), est.enviando ? 'Gravando…' : ehHoje() ? 'Confirmar vínculo' : 'Confirmar programação para ' + rotuloDia(diaTrab())),
        h('button', { type: 'button', class: 'btn', onclick: () => { est.previa = null; desenhar(); } }, 'Voltar e ajustar a lista')));
  }

  /* ----- aba Distribuir ----- */
  function abaDistribuir() {
    const r = resumoLista(), fora = est.lista.filter((x) => !x.carregando && !x.distribuivel).length;
    const perto = !ehHoje() ? [] : D.proximosDoCorte(distribuiveis().map((x) => ({ pedido: x.pedido, grupo: x.grupo })), cfgCli(), new Date(), 120);
    const bip = h('div', { class: 'dist-bip' },
      h('input', { id: 'bip', class: 'entrada', type: 'text', inputmode: 'numeric', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Número do pedido: bipe o código de barras ou cole uma lista', placeholder: 'Bipe ou cole os pedidos', value: est.bip,
        oninput: (ev) => { est.bip = ev.target.value; },
        onkeydown: (ev) => {
          if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); gerarPrevia(); return; }
          if (ev.key === 'Enter') { ev.preventDefault(); const t = est.bip; est.bip = ''; ev.target.value = ''; if (!t.trim() && distribuiveis().length && est.selecionados.size && !est.enviando && !est.previa) { gerarPrevia(); return; } adicionar(t); } // Enter num campo vazio, com pedidos na lista e separadores marcados: gera a prévia (distribui)
        },
        onpaste: (ev) => { const t = ev.clipboardData ? ev.clipboardData.getData('text') : ''; if (/[\s,;]/.test(t.trim())) { ev.preventDefault(); adicionar(t); } } }),
      h('button', { type: 'button', class: 'btn', onclick: () => { const t = est.bip; est.bip = ''; adicionar(t); } }, ic('ok'), 'Adicionar'));
    return h('div', null,
      baseVelha() ? faixa('aviso', 'A base do SC9 foi carregada há mais de 12 horas (' + C.dataHora(est.cfg.baseEm) + '). Peça ao administrador para carregar o SC9 de hoje antes de distribuir.') : null,
      h('div', { class: 'dist-grade', style: baseVelha() ? 'margin-top:14px' : '' },
        h('div', { style: 'display:flex;flex-direction:column;gap:18px;min-width:0' },
          h('section', { class: 'card', 'aria-label': 'Pedidos bipados' },
            h('div', { class: 'card-titulo' }, h('h2', { text: 'Pedidos bipados' }), est.lista.length ? C.selo(est.lista.length + ' na lista', 'azul', true) : null),
            bip,
            est.msgBip ? h('p', { class: 'dist-nota', style: 'margin-top:6px', role: 'status', text: est.msgBip }) : h('p', { class: 'dist-nota', style: 'margin-top:6px', text: 'Enter adiciona o pedido à lista; Enter de novo, com o campo vazio, gera a prévia. Para distribuir, use também o botão Distribuir ou Ctrl+Enter.' }),
            h('details', { class: 'dist-ajuda', style: 'margin-top:6px' }, h('summary', { class: 'peq', style: 'cursor:pointer;font-weight:700', text: 'Como o corte funciona' }), h('p', { class: 'dist-nota', style: 'margin-top:4px', text: textoCorte() })),
            est.lista.length ? h('div', null,
              h('div', { class: 'dist-resumo' }, h('div', { class: 'mini' }, h('b', { text: n0(r.pedidos) }), h('span', { text: 'pedidos a distribuir' })), h('div', { class: 'mini' }, h('b', { text: n0(r.linhas) }), h('span', { text: 'linhas' })), h('div', { class: 'mini' }, h('b', { text: n0(r.pecas) }), h('span', { text: 'peças' }))),
              h('div', { class: 'dist-grupos' }, Object.entries(r.grupos).sort((a, b) => ordemUrgencia({ g: a[0] }, { g: b[0] })).map(([g, v]) => C.selo(nomeGrupo(g) + ': ' + v.pedidos + ' ped. · ' + n0(v.pecas) + ' pç · ' + n0(v.linhas) + ' lin.', 'azul', true)), fora ? C.selo(fora + (fora === 1 ? ' pedido com aviso, fora da distribuição' : ' pedidos com aviso, fora da distribuição'), 'laranja', true) : null),
              perto.length ? faixa('aviso', plural(perto.length, 'pedido está', 'pedidos estão') + ' a menos de 2 horas do corte e ainda sem separador: ' + perto.slice(0, 4).map((p) => p.pedido).join(', ') + (perto.length > 4 ? '…' : '') + '.') : null) : null,
            h('div', { style: 'margin-top:12px' }, tabelaBipados()),
            h('div', { class: 'dist-acoes', style: 'margin-top:14px' },
              h('button', { type: 'button', class: 'btn primario', id: 'btn-distribuir', disabled: est.enviando || !r.pedidos || !est.selecionados.size, onclick: gerarPrevia }, ic('painel'), est.enviando && !est.previa ? 'Calculando…' : ehHoje() ? 'Distribuir (Ctrl+Enter)' : 'Programar para ' + rotuloDia(diaTrab()) + ' (Ctrl+Enter)'),
              est.lista.length && ehHoje() ? h('button', { type: 'button', class: 'btn', onclick: () => mudarData(proximoUtil()) }, ic('calendario'), 'Enviar a lista para ' + rotuloDia(proximoUtil())) : null,
              est.lista.length ? h('button', { type: 'button', class: 'btn', onclick: limparLista }, 'Limpar lista') : null,
              !est.selecionados.size && r.pedidos ? h('span', { class: 'dist-nota', text: 'Selecione os separadores presentes ao lado.' }) : null))),
        colunaSeparadores()),
      est.previa ? h('div', { style: 'margin-top:18px' }, previaTela()) : null);
  }

  /* ----- aba Fila de cada separador ----- */
  function textoFila(s) { return s.nome + ' · ' + plural(s.pedidos.length, 'pedido', 'pedidos') + ' · ' + n0(s.pecas) + ' peças · ' + n0(s.linhas) + ' linhas\n' + s.pedidos.slice().sort(ordemUrgencia).map((p, i) => (i + 1) + '. ' + p.p + ' · ' + (p.c || 'sem cliente') + ' · ' + nomeGrupo(p.g) + ' · ' + p.linhas + ' linhas · ' + n0(p.pecas) + ' peças').join('\n'); }
  function exportarCsv() {
    const linhas = []; for (const s of est.dia.separadores) for (const p of s.pedidos.slice().sort(ordemUrgencia)) linhas.push([s.nome, p.p, p.c, nomeGrupo(p.g), cfgCli().cortes[p.g] || '', p.linhas, String(p.pecas).replace('.', ','), C.dataHoraCsv(p.em)]);
    C.baixarCsv(C.nomeArquivo('distribuicao-' + est.dia.dia), ['Separador', 'Pedido', 'Cliente', 'Prioridade', 'Corte', 'Linhas', 'Peças', 'Vinculado em'], linhas);
  }
  function imprimir(card) { root.document.body.classList.add('imprimindo'); card.classList.add('so-este'); const fim = () => { root.document.body.classList.remove('imprimindo'); card.classList.remove('so-este'); root.removeEventListener('afterprint', fim); }; root.addEventListener('afterprint', fim); root.print(); }
  function cartaoFila(s) {
    const cfg = porId(s.id), cap = cfg ? cfg.capacidade : cfgCli().capacidade, feito = (est.dia.feito || {})[s.id];
    const pctP = Math.round(s.pecas / cap.pecas * 100), pctL = Math.round(s.linhas / cap.linhasMeta * 100), acima = s.pecas > cap.pecasTeto || s.linhas > cap.linhasTeto;
    const ordenados = s.pedidos.slice().sort(ordemUrgencia);
    const outros = est.cfg ? est.cfg.separadores.filter((o) => o.id !== s.id) : [];
    const card = h('section', { class: 'card', 'aria-label': 'Fila de ' + s.nome },
      h('div', { class: 'card-titulo' }, h('h3', { text: s.nome }), C.selo(plural(s.pedidos.length, 'pedido', 'pedidos'), 'azul', true)),
      h('div', { class: 'dist-sep-info' }, h('span', { text: n0(s.pecas) + ' peças (' + pctP + '% da capacidade)' }), h('span', { text: n0(s.linhas) + ' linhas (' + pctL + '% da meta)' })),
      barra(Math.max(pctP, pctL), acima ? 'estouro' : (pctP > 100 || pctL > 100) ? 'meta' : ''),
      acima ? faixa('erro', 'Carga acima da capacidade máxima do dia (' + n0(cap.pecasTeto) + ' peças e ' + n0(cap.linhasTeto) + ' linhas).') : null,
      feito && ehHoje() ? h('p', { class: 'dist-nota', text: 'Separado de fato (SC9): ' + feito.feito.pedidos + ' de ' + feito.planejado.pedidos + ' pedidos (' + feito.pctPedidos + '%), ' + n0(feito.feito.pecas) + ' de ' + n0(feito.planejado.pecas) + ' peças' + (feito.feitoPorOutro ? ' · ' + plural(feito.feitoPorOutro, 'pedido foi separado por outra pessoa', 'pedidos foram separados por outras pessoas') : '') + '.' }) : null,
      h('div', { class: 'dist-rolagem' }, h('table', { class: 'dist-tabela', 'aria-label': 'Pedidos de ' + s.nome },
        h('thead', null, h('tr', null, ['Pedido', 'Cliente', 'Prioridade', 'Linhas', 'Peças', ''].map((t, i) => h('th', { class: [3, 4].includes(i) ? 'n' : '', text: t })))),
        h('tbody', null, ordenados.map((p) => h('tr', null,
          h('td', { 'data-r': 'Pedido', class: 'pedido', text: p.p }), h('td', { 'data-r': 'Cliente', text: p.c || '—' }),
          h('td', { 'data-r': 'Prioridade', text: nomeGrupo(p.g) + (cfgCli().cortes[p.g] ? ' · até ' + cfgCli().cortes[p.g] : '') }),
          h('td', { 'data-r': 'Linhas', class: 'n', text: n0(p.linhas) }), h('td', { 'data-r': 'Peças', class: 'n', text: n0(p.pecas) }),
          h('td', { 'data-r': 'Ajustar', class: 'nao-imprimir' }, h('div', { class: 'dist-acoes dist-ajusta' }, !ehHoje() ? h('button', { type: 'button', class: 'btn peq', disabled: est.enviando, 'aria-label': 'Remover o pedido ' + p.p + ' da programação', onclick: () => removerProgramado(p.p, s.nome) }, ic('fechar'), 'Remover') : null, outros.length ? h('select', { 'aria-label': 'Reatribuir o pedido ' + p.p, disabled: est.enviando, onchange: (ev) => { const v = ev.target.value; ev.target.value = ''; if (v && root.confirm('Reatribuir o pedido ' + p.p + ' de ' + s.nome + ' para ' + (porId(v) || {}).nome + '?')) reatribuir([p.p], v, 'Reatribuição manual'); } }, h('option', { value: '', text: 'Reatribuir…' }), outros.map((o) => h('option', { value: o.id, text: o.nome }))) : null))))))),
      h('div', { class: 'dist-acoes nao-imprimir' },
        h('button', { type: 'button', class: 'btn peq', onclick: () => C.copiar(textoFila(s), 'Fila de ' + s.nome + ' copiada.') }, ic('copiar'), 'Copiar'),
        h('button', { type: 'button', class: 'btn peq', onclick: () => imprimir(card) }, ic('nota'), 'Imprimir'),
        h('button', { type: 'button', class: 'btn peq', disabled: est.enviando, onclick: () => redistribuirDe(s) }, ic('atualizar'), 'Redistribuir os pedidos de ' + s.nome.split(' ')[0])));
    return card;
  }
  function abaFila() {
    const d = est.dia;
    if (!d || d.dia !== diaTrab()) return h('section', { class: 'card' }, C.esqueleto(3));
    if (!d.separadores.length) return h('section', { class: 'card' }, C.vazio('pacote', ehHoje() ? 'Nenhum pedido vinculado hoje' : 'Nada programado para ' + rotuloDia(diaTrab()), ehHoje() ? 'Quando você confirmar uma distribuição, a fila de cada separador aparece aqui, ordenada pelo corte. A consulta "Com quem está o pedido?" também passa a funcionar.' : 'Bipe os pedidos na aba Distribuir com esta data de trabalho: eles entram aqui e ficam separados do trabalho de hoje.'));
    return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
      h('section', { class: 'card nao-imprimir' }, h('div', { class: 'card-titulo' }, h('h2', { text: (ehHoje() ? 'Resumo do dia · ' : 'Programado para ') + rotuloDia(d.dia) }), h('div', { class: 'dist-acoes' }, ehHoje() ? null : h('button', { type: 'button', class: 'btn peq', onclick: () => { est.aba = 'distribuir'; irTopo = true; desenhar(); } }, ic('calendario'), 'Acrescentar pedidos'), h('button', { type: 'button', class: 'btn peq', onclick: exportarCsv }, ic('baixar'), 'Exportar CSV'), h('button', { type: 'button', class: 'btn peq', onclick: () => atualizarEstado(true) }, ic('atualizar'), 'Atualizar'))),
        h('div', { class: 'dist-kpis' }, [[d.totais.pedidos, 'pedidos vinculados'], [n0(d.totais.pecas), 'peças'], [n0(d.totais.linhas), 'linhas'], [d.separadores.length, 'separadores com fila']].map(([v, r]) => h('div', { class: 'mini' }, h('b', { text: String(v) }), h('span', { text: r }))))),
      h('div', { class: 'dist-fila' }, d.separadores.map(cartaoFila)));
  }
  async function atualizarEstado(avisar) { try { await Promise.all([carregarEstado(), carregarConfig()]); if (avisar) C.toast('Fila atualizada.'); } catch (e) { C.toast(e.message, 'erro'); } desenhar(); }

  /* ----- aba Andamento do dia ----- */
  const hh = (iso) => (iso ? C.horaBR(iso) : '');
  function textoIdade(min) { return min == null ? '' : min < 1 ? 'agora há pouco' : min < 60 ? 'há ' + min + ' min' : 'há ' + Math.floor(min / 60) + ' h' + (min % 60 ? ' ' + (min % 60) + ' min' : ''); }
  function chipSc9() {
    const p = est.and, id = D.idadeSc9(p && p.baseEm, new Date());
    if (!p || id.semBase) return h('span', { id: 'and-idade', class: 'dist-sc9 velho', role: 'status', text: 'SC9 ainda não carregado' });
    const hoje = D.diaDe(new Date()) === D.diaDe(id.em);
    return h('span', { id: 'and-idade', class: 'dist-sc9' + (id.desatualizado ? ' velho' : ''), role: 'status', title: 'Hora em que o SC9 foi carregado no sistema' },
      ic('relogio'), h('b', { text: 'SC9 de ' + (hoje ? '' : C.dataBR(id.em).slice(0, 5) + ' ') + hh(id.em) }), h('span', { text: ' (' + textoIdade(id.idadeMin) + ')' }));
  }
  function atualizarChipSc9() { const el = root.document.getElementById('and-idade'); if (el && est.and) el.replaceWith(chipSc9()); }
  const kpiAnd = (v, rot, classe, dica) => h('div', { class: 'mini ' + (classe || ''), title: dica || null }, h('b', { text: n0(v) }), h('span', { text: rot }));
  const cel = (rot, conteudo, classe) => h('td', { 'data-r': rot, class: classe || null }, conteudo);
  function tabelaAndamentoSep(p) {
    const lin = p.separadores.map((s) => h('tr', null,
      cel('Separador', h('b', { text: s.nome }), 'sep'), cel('Distribuídos', n0(s.distribuidos), 'n'), cel('Separados', n0(s.separados), 'n'), cel('Conferidos', n0(s.conferidos), 'n'), cel('Saíram', n0(s.saiu), 'n'),
      cel('Prontos', h('b', { text: n0(s.prontos) }), 'n ok-t'), cel('Faltam', h('b', { text: n0(s.faltam) }), 'n' + (s.faltam ? ' falta-t' : '')),
      cel('Atrasados', s.atrasados ? h('b', { class: 'erro-t', text: n0(s.atrasados) }) : '0', 'n'), cel('Peças a fazer', n0(s.pecasPendentes), 'n'), cel('Linhas a fazer', n0(s.linhasPendentes), 'n'),
      cel('Progresso', h('div', { class: 'dist-prog', role: 'img', 'aria-label': s.pctProntos + '% prontos' }, h('i', { style: 'width:' + Math.min(100, s.pctProntos) + '%' }), h('span', { text: s.pctProntos + '%' })))));
    const t = p.totais;
    lin.push(h('tr', { class: 'total' }, cel('Separador', h('b', { text: 'Total' })), cel('Distribuídos', n0(t.distribuidos), 'n'), cel('Separados', n0(t.separados), 'n'), cel('Conferidos', n0(t.conferidos), 'n'), cel('Saíram', n0(t.saiu), 'n'),
      cel('Prontos', h('b', { text: n0(t.prontos) }), 'n ok-t'), cel('Faltam', h('b', { text: n0(t.faltam) }), 'n'), cel('Atrasados', n0(t.atrasados), 'n'), cel('Peças a fazer', n0(t.pecasPendentes), 'n'), cel('Linhas a fazer', n0(t.linhasPendentes), 'n'), cel('Progresso', h('b', { text: p.pctProntos + '%' }))));
    return h('div', { class: 'dist-rolagem' }, h('table', { class: 'dist-tabela dist-and', 'aria-label': 'Andamento por separador' },
      h('thead', null, h('tr', null, ['Separador', 'Distribuídos', 'Separados', 'Conferidos', 'Saíram', 'Prontos', 'Faltam', 'Atrasados', 'Peças a fazer', 'Linhas a fazer', 'Progresso'].map((t, i) => h('th', { class: i > 0 && i < 10 ? 'n' : '', text: t })))),
      h('tbody', null, lin)));
  }
  function situacaoCorte(f) {
    if (!f.corte) return h('span', { class: 'dist-nota', text: 'sem corte' });
    if (f.minutosParaCorte == null) return h('span', { class: 'dist-nota', text: 'corte ' + f.corte });
    if (f.atrasado) return h('span', { class: 'erro-t', text: 'Atrasado: corte ' + f.corte + ' passou há ' + textoIdade(-f.minutosParaCorte).replace('há ', '') });
    return h('span', { class: f.aVencer ? 'aviso-t' : 'dist-nota', text: 'Corte ' + f.corte + ' · faltam ' + textoIdade(f.minutosParaCorte).replace('há ', '') });
  }
  function listaFaltam(p) {
    const filtro = est.andFiltro, todos = p.faltam, vis = filtro ? todos.filter((f) => f.separadorId === filtro) : todos;
    const sel = h('select', { id: 'and-filtro', class: 'entrada', 'aria-label': 'Filtrar os pedidos que faltam por separador', onchange: (ev) => { est.andFiltro = ev.target.value; desenhar(); } },
      h('option', Object.assign({ value: '' }, filtro ? {} : { selected: true }), 'Todos os separadores'), p.separadores.filter((s) => s.faltam).map((s) => h('option', Object.assign({ value: s.id }, filtro === s.id ? { selected: true } : {}), s.nome + ' (' + s.faltam + ')')));
    const csv = () => C.baixarCsv(C.nomeArquivo('andamento-faltam'), ['Pedido', 'Cliente', 'Separador', 'Prioridade', 'Corte', 'Estágio', 'Situação do corte', 'Peças', 'Linhas'], vis.map((f) => [f.pedido + (f.deDia ? ' (de ' + f.deDia.slice(8, 10) + '/' + f.deDia.slice(5, 7) + ')' : f.programadoEm ? ' (programado em ' + dd(f.programadoEm) + ')' : ''), f.cliente, f.separador, f.grupoNome, f.corte, f.estagioTexto, f.atrasado ? 'Atrasado' : f.aVencer ? 'Perto do corte' : '', String(f.pecas).replace('.', ','), f.linhas]));
    return h('section', { class: 'card', 'aria-label': 'Pedidos que faltam' },
      h('div', { class: 'card-titulo' }, h('h2', { text: 'Pedidos que faltam' }), C.selo(plural(p.faltamTotal, 'pedido', 'pedidos'), p.faltamTotal ? 'laranja' : 'verde', true)),
      p.faltamTotal ? h('div', null,
        h('div', { class: 'dist-acoes', style: 'margin-bottom:10px' }, sel, h('button', { type: 'button', class: 'btn peq', onclick: csv }, ic('baixar'), 'Baixar CSV')),
        h('div', { class: 'dist-rolagem lista' }, h('table', { class: 'dist-tabela', 'aria-label': 'Pedidos que faltam' },
          h('thead', null, h('tr', null, ['Pedido', 'Cliente', 'Separador', 'Prioridade e corte', 'Estágio', 'Peças', 'Linhas'].map((t, i) => h('th', { class: i > 4 ? 'n' : '', text: t })))),
          h('tbody', null, vis.map((f) => h('tr', { class: f.atrasado ? 'fora' : f.aVencer ? 'aviso-linha' : '' },
            cel('Pedido', f.deDia || f.programadoEm ? h('div', null, h('span', { text: f.pedido }), h('span', { class: 'sub', text: f.deDia ? 'de ' + f.deDia.slice(8, 10) + '/' + f.deDia.slice(5, 7) : 'programado em ' + dd(f.programadoEm) })) : f.pedido, 'pedido'), cel('Cliente', f.cliente || '—'), cel('Separador', f.separador),
            cel('Prioridade', h('div', null, h('span', { text: f.grupoNome }), h('span', { class: 'sub' }, situacaoCorte(f)))),
            cel('Estágio', f.estagio === 'aguardando_sc9' ? C.selo('Aguardando SC9', 'laranja', true) : f.estagioTexto), cel('Peças', n0(f.pecas), 'n'), cel('Linhas', n0(f.linhas), 'n')))))),
        p.faltamTotal > p.faltam.length ? h('p', { class: 'dist-nota', style: 'margin-top:8px', text: 'Mostrando os ' + p.faltam.length + ' mais urgentes de ' + p.faltamTotal + '.' }) : null)
        : C.vazio('okCirculo', p.totais.distribuidos ? 'Nenhum pedido faltando' : 'Nada distribuído hoje', p.totais.distribuidos ? 'Todos os pedidos distribuídos hoje já estão prontos.' : 'Quando você confirmar uma distribuição, o andamento aparece aqui.'));
  }
  function abaAndamento() {
    const p = est.and;
    if (!p) return h('section', { class: 'card' }, est.andErro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), est.andErro) : C.esqueleto(3));
    const t = p.totais, id = D.idadeSc9(p.baseEm, new Date());
    const cabeca = h('section', { class: 'card', 'aria-label': 'Andamento do dia' },
      h('div', { class: 'card-titulo' }, h('h2', { text: 'Andamento do dia · ' + C.dataBR(p.dia + 'T12:00:00-03:00') }),
        h('div', { class: 'dist-acoes' }, chipSc9(), h('button', { type: 'button', class: 'btn peq primario', disabled: est.andCarregando, onclick: () => carregarAndamento(true) }, ic('atualizar'), est.andCarregando ? 'Atualizando…' : 'Atualizar'))),
      p.semBase ? faixa('erro', 'A base do SC9 ainda não foi carregada. Peça ao administrador para carregar o SC9; até lá, todos os pedidos aparecem como "aguardando SC9".') : null,
      id.desatualizado ? faixa('aviso', 'O SC9 foi carregado ' + textoIdade(id.idadeMin).replace('há ', 'há ') + ' (mais de 2 horas em horário de trabalho). Os números abaixo só refletem o que já foi carregado: alimente o SC9 do dia para atualizar separado e conferido.') : null,
      p.futuro ? faixa('aviso', 'Dia programado (' + rotuloDia(p.dia) + '): ainda não chegou. Aqui aparece o que já está distribuído para ele; separado, conferido e saída só passam a andar quando o dia chegar. O andamento de hoje não conta estes pedidos.', 'relogio') : null,
      est.andErro ? h('div', { class: 'erro', role: 'alert', style: 'margin-top:8px' }, ic('alerta'), est.andErro) : null,
      h('div', { class: 'dist-kpis dist-kpis-and', style: 'margin-top:12px' },
        kpiAnd(t.distribuidos, t.deAnteriores ? 'distribuídos (hoje + dias anteriores pendentes)' : ehHoje() ? 'distribuídos hoje' : 'distribuídos para o dia'), kpiAnd(t.separados, 'separados (fim do pick no SC9)'), kpiAnd(t.conferidos, 'conferidos (SC9)'), kpiAnd(t.saiu, 'saíram para a expedição'),
        kpiAnd(t.prontos, 'PRONTOS (' + p.pctProntos + '%)', 'pronto'), kpiAnd(t.faltam, 'FALTAM', t.faltam ? 'falta' : 'pronto'), kpiAnd(t.atrasados, 'atrasados no corte', t.atrasados ? 'atraso' : ''), kpiAnd(t.aguardandoSc9, 'aguardando SC9', t.aguardandoSc9 ? 'espera' : ''), t.programados ? kpiAnd(t.programados, 'programados em dias anteriores para este dia', 'espera', 'Pedidos bipados antes e programados para este dia de trabalho: já entram no início do dia') : null),
      t.deAnteriores ? h('p', { class: 'dist-nota', style: 'margin-top:10px', text: 'Inclui ' + plural(t.deAnteriores, 'pedido', 'pedidos') + ' distribuído' + (t.deAnteriores === 1 ? '' : 's') + ' em dias anteriores (até ' + (p.diasAnteriores || 7) + ' dias) que ainda não estão finalizados, marcados como "de DD/MM". Ao ficarem prontos, saem da lista.' }) : null,
      h('p', { class: 'dist-nota', style: 'margin-top:10px', text: 'Falta fazer: ' + n0(t.pecasPendentes) + ' peças e ' + n0(t.linhasPendentes) + ' linhas. ' + (est.andEm ? 'Consultado às ' + hh(new Date(est.andEm).toISOString()) + '; a tela confere sozinha a cada 90 segundos enquanto está aberta.' : '')}),
      h('details', { class: 'dist-ajuda', style: 'margin-top:6px' }, h('summary', { class: 'peq', style: 'cursor:pointer;font-weight:700', text: 'Como ler estes números' }),
        h('ul', { class: 'dist-nota', style: 'margin:6px 0 0;padding-left:18px;line-height:1.55' },
          h('li', { text: 'Distribuídos: pedidos vinculados a um separador hoje, na aba Distribuir.' }),
          h('li', { text: 'Separados e conferidos: o que o SC9 já mostra (fim do pick e fim da conferência de todas as linhas de Cambuci). Depende do SC9 carregado: o horário está no alto.' }),
          h('li', { text: 'Saíram: pedidos com registro na Saída p/ Expedição. Só a saída comprova que o pedido foi para a expedição; separado e conferido não é despacho.' }),
          h('li', { text: 'Prontos = separados e conferidos (ou já com saída registrada). Faltam = distribuídos que ainda não estão prontos.' }),
          h('li', { text: 'Atrasados: faltam e já passou o corte do grupo (padrão: Retira 02, 03 e 04 às 16:00; Brasil e São Paulo às 18:00; o administrador pode mudar).' }),
          h('li', { text: 'Aguardando SC9: pedido distribuído que ainda não aparece na base carregada. Conta em "faltam".' }),
          h('li', { text: 'Fora da conta: pedido com bloqueio de crédito ou estoque e pedido de outro armazém não entram em nenhum número.' }))));
    const fora = p.fora.bloqueados + p.fora.outroArmazem;
    return h('div', { style: 'display:flex;flex-direction:column;gap:14px' }, cabeca,
      p.separadores.length ? h('section', { class: 'card', 'aria-label': 'Andamento por separador' }, h('div', { class: 'card-titulo' }, h('h2', { text: 'Por separador' })), tabelaAndamentoSep(p)) : null,
      listaFaltam(p),
      fora ? h('p', { class: 'dist-nota', text: 'Fora da conta: ' + [p.fora.bloqueados ? plural(p.fora.bloqueados, 'pedido bloqueado', 'pedidos bloqueados') + ' (crédito ou estoque)' : '', p.fora.outroArmazem ? plural(p.fora.outroArmazem, 'pedido de outro armazém', 'pedidos de outro armazém') : ''].filter(Boolean).join(' e ') + '.' }) : null,
      p.semSeparador.pedidos ? h('details', { class: 'card', 'aria-label': 'Pedidos sem separador designado' },
        h('summary', { style: 'cursor:pointer;font-weight:700', text: 'Sem separador designado: ' + plural(p.semSeparador.pedidos, 'pedido', 'pedidos') + ' (' + n0(p.semSeparador.pecas) + ' peças, ' + n0(p.semSeparador.linhas) + ' linhas) ainda não distribuídos' }),
        h('p', { class: 'dist-nota', style: 'margin:8px 0', text: 'Pedidos de Cambuci liberados nos últimos ' + p.semSeparador.janelaDias + ' dias, sem fim de pick no SC9, sem bloqueio e que ainda não entraram em nenhuma distribuição de hoje nem estão programados para outro dia.' }),
        h('div', { class: 'dist-acoes', style: 'margin-bottom:8px' }, h('button', { type: 'button', class: 'btn peq primario', onclick: () => enviarParaDia(p.semSeparador.lista.map((f) => f.pedido), proximoUtil()) }, ic('calendario'), 'Enviar estes ' + p.semSeparador.lista.length + ' para ' + rotuloDia(proximoUtil())), h('span', { class: 'dist-nota', text: 'Vão para a lista da aba Distribuir, sem bipar de novo; falta marcar os presentes e confirmar.' })),
        h('div', { class: 'dist-rolagem lista' }, h('table', { class: 'dist-tabela', 'aria-label': 'Pedidos sem separador designado' },
          h('thead', null, h('tr', null, ['Pedido', 'Cliente', 'Prioridade e corte', 'Peças', 'Linhas', ''].map((t, i) => h('th', { class: i > 2 && i < 5 ? 'n' : '', text: t })))),
          h('tbody', null, p.semSeparador.lista.map((f) => h('tr', null, cel('Pedido', f.pedido, 'pedido'), cel('Cliente', f.cliente || '—'), cel('Prioridade', f.grupoNome + (f.corte ? ' · até ' + f.corte : '')), cel('Peças', n0(f.pecas), 'n'), cel('Linhas', n0(f.linhas), 'n'),
            cel('Programar', h('button', { type: 'button', class: 'btn peq', 'aria-label': 'Enviar o pedido ' + f.pedido + ' para ' + rotuloDia(proximoUtil()), onclick: () => enviarParaDia([f.pedido], proximoUtil()) }, ic('calendario'), 'Para ' + dd(proximoUtil())), 'nao-imprimir')))))),
        p.semSeparador.pedidos > p.semSeparador.lista.length ? h('p', { class: 'dist-nota', style: 'margin-top:8px', text: 'Mostrando os ' + p.semSeparador.lista.length + ' mais urgentes.' }) : null) : null);
  }

  /* ----- aba Programação: o que já está distribuído para dias futuros ----- */
  function abaProgramacao() {
    const p = est.prog;
    if (!p) return h('section', { class: 'card' }, est.progErro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), est.progErro) : C.esqueleto(3));
    const abrir = (dia, aba) => { est.aba = aba; irTopo = true; mudarData(dia).then(() => { if (aba === 'fila') atualizarEstado(false); }); };
    const cartao = (x) => h('section', { class: 'card dist-prog-dia', 'aria-label': 'Programação de ' + rotuloDia(x.dia) },
      h('div', { class: 'card-titulo' }, h('h2', { text: rotuloDia(x.dia) }), C.selo(plural(x.pedidos, 'pedido', 'pedidos') + ' · ' + n0(x.pecas) + ' peças · ' + n0(x.linhas) + ' linhas', x.pedidos ? 'azul' : '', true)),
      x.separadores.length ? h('div', { class: 'dist-rolagem' }, h('table', { class: 'dist-tabela', 'aria-label': 'Programação de ' + rotuloDia(x.dia) + ' por separador' },
        h('thead', null, h('tr', null, ['Separador', 'Pedidos', 'Peças', 'Linhas'].map((t, i) => h('th', { class: i ? 'n' : '', text: t })))),
        h('tbody', null, x.separadores.map((s) => h('tr', null, h('td', { 'data-r': 'Separador', class: 'pedido', text: s.nome }), h('td', { 'data-r': 'Pedidos', class: 'n', text: n0(s.pedidos) }), h('td', { 'data-r': 'Peças', class: 'n', text: n0(s.pecas) }), h('td', { 'data-r': 'Linhas', class: 'n', text: n0(s.linhas) }))))))
        : h('p', { class: 'dist-nota', text: 'Nenhum pedido programado ainda para este dia.' }),
      h('p', { class: 'dist-nota', style: 'margin-top:8px', text: x.presentes.length ? 'Presentes marcados (' + x.presentes.length + '): ' + x.presentes.map((s) => s.nome).join(', ') + (x.presencaPor ? ' · por ' + x.presencaPor : '') + '.' : 'Presentes ainda não marcados para este dia.' }),
      h('div', { class: 'dist-acoes', style: 'margin-top:8px' },
        h('button', { type: 'button', class: 'btn peq primario', onclick: () => abrir(x.dia, 'fila') }, ic('lista'), 'Ver a fila deste dia'),
        h('button', { type: 'button', class: 'btn peq', onclick: () => abrir(x.dia, 'distribuir') }, ic('calendario'), 'Acrescentar ou ajustar')));
    return h('div', { style: 'display:flex;flex-direction:column;gap:14px' },
      h('section', { class: 'card', 'aria-label': 'Programação' },
        h('div', { class: 'card-titulo' }, h('h2', { text: 'Programação dos próximos dias' }), h('button', { type: 'button', class: 'btn peq', disabled: est.progCarregando, onclick: () => carregarProgramacao(true) }, ic('atualizar'), est.progCarregando ? 'Atualizando…' : 'Atualizar')),
        h('p', { class: 'dist-nota', text: 'Pedidos já distribuídos para dias que ainda não chegaram, com a contagem por separador para conferir de relance. Eles não entram no andamento de hoje: quando o dia chega, aparecem como programados no início do dia. Para programar, escolha a data no topo da aba Distribuir (próximo dia útil: ' + rotuloDia(p.proximoDiaUtil) + ').' })),
      p.dias.length ? p.dias.map(cartao) : h('section', { class: 'card' }, C.vazio('calendario', 'Nada programado', 'Quando você distribuir pedidos com uma data de trabalho futura, cada dia aparece aqui com os pedidos, peças e linhas de cada separador.')));
  }

  /* ----- aba Capacidade e histórico ----- */
  function abaCapacidade() {
    const c = est.cfg; if (!c) return h('section', { class: 'card' }, C.esqueleto(3));
    const pr = c.produtividade, pd = pr.padrao, cap = c.config.capacidade, f = est.formCap && est.editando === '__padrao' ? est.formCap : null;
    const campo = (k, rot) => h('label', null, rot, h('input', { class: 'entrada', type: 'number', inputmode: 'numeric', min: '1', value: String(f[k] || ''), oninput: (ev) => { f[k] = Number(ev.target.value); } }));
    const origem = cap.origem === 'manual' ? 'definida pelo líder' : cap.origem === 'historico' ? 'calculada pelo histórico' : 'valor inicial (ainda sem histórico suficiente)';
    const cabRank = ['Pos. peças', 'Pos. linhas', 'Separador', 'Dias', 'Peças/dia (média)', 'Linhas/dia (média)', 'Mediana peças', 'Melhor dia (peças)', 'Melhor dia (linhas)', 'Último dia'];
    return h('div', { style: 'display:flex;flex-direction:column;gap:18px' },
      h('section', { class: 'card', 'aria-label': 'Capacidade padrão' },
        h('div', { class: 'card-titulo' }, h('h2', { text: 'Capacidade padrão por separador' }), C.selo(origem, cap.origem === 'inicial' ? 'laranja' : 'verde', true)),
        h('div', { class: 'dist-kpis' }, [[n0(cap.pecas), 'peças por dia (meta)'], [n0(cap.pecasTeto), 'peças por dia (limite)'], [n0(cap.linhasMeta), 'linhas por dia (meta)'], [n0(cap.linhasTeto), 'linhas por dia (limite)']].map(([v, r]) => h('div', { class: 'mini' }, h('b', { text: v }), h('span', { text: r })))),
        pd ? h('div', { style: 'margin-top:12px' },
          h('p', { class: 'dist-nota', text: 'Regra confirmada pela liderança: o mesmo padrão vale para todos os separadores, a média dos 3 que mais separam (peças e linhas). Peças: ' + pd.topPecas.map((x) => x.nome + ' (' + n0(x.media) + ')').join(', ') + '. Linhas: ' + pd.topLinhas.map((x) => x.nome + ' (' + n0(x.media) + ')').join(', ') + '. Resultado: ' + n0(pd.pecas) + ' peças e ' + n0(pd.linhasMeta) + ' linhas por dia; limite = padrão + 10% (' + n0(pd.pecasTeto) + ' peças e ' + n0(pd.linhasTeto) + ' linhas). Melhor dia observado entre eles: ' + n0(pd.melhorDiaPecas) + ' peças e ' + n0(pd.melhorDiaLinhas) + ' linhas.' })) : h('p', { class: 'dist-nota', style: 'margin-top:12px', text: 'Ainda não há histórico suficiente para calcular o padrão (é preciso ter 3 separadores com pelo menos ' + pr.minDiasRanking + ' dias trabalhados na janela).' }),
        h('p', { class: 'dist-nota', style: 'margin-top:6px', text: 'Critério: média diária de cada separador nos dias úteis em que trabalhou (' + C.dataBR(pr.de + 'T12:00:00-03:00') + ' a ' + C.dataBR(pr.ate + 'T12:00:00-03:00') + ', só dias completos, armazém ' + pr.armazem + '). Peças e linhas são duas restrições separadas, porque não andam juntas. A capacidade individual existe apenas como ajuste manual opcional, por pessoa.' }),
        h('div', { class: 'dist-form', style: 'margin-top:12px' },
          h('label', null, 'Janela do histórico (dias úteis)', h('input', { id: 'janela', class: 'entrada', type: 'number', min: '5', max: '120', value: String(c.config.janelaDias) })),
          h('button', { type: 'button', class: 'btn primario', disabled: est.enviando || !pd, onclick: () => { const v = Number(root.document.getElementById('janela').value) || 30; if (root.confirm('Recalcular a capacidade padrão pelo histórico dos últimos ' + v + ' dias úteis? Isso substitui a capacidade padrão atual (os ajustes por pessoa continuam).')) salvarConfig({ janelaDias: v, recalcular: true }, 'Capacidade recalculada pelo histórico.'); } }, ic('atualizar'), 'Recalcular pelo histórico'),
          h('button', { type: 'button', class: 'btn', onclick: () => { est.editando = est.editando === '__padrao' ? '' : '__padrao'; est.formCap = { pecas: cap.pecas, pecasTeto: cap.pecasTeto, linhasMeta: cap.linhasMeta, linhasTeto: cap.linhasTeto }; desenhar(); } }, est.editando === '__padrao' ? 'Fechar ajuste' : 'Ajustar manualmente')),
        f ? h('div', { style: 'margin-top:12px' }, h('div', { class: 'dist-form' }, campo('pecas', 'Peças (meta)'), campo('pecasTeto', 'Peças (limite)'), campo('linhasMeta', 'Linhas (meta)'), campo('linhasTeto', 'Linhas (limite)')),
          h('div', { class: 'dist-acoes', style: 'margin-top:8px' }, h('button', { type: 'button', class: 'btn primario peq', disabled: est.enviando, onclick: () => salvarConfig({ capacidade: { pecas: f.pecas, pecasTeto: f.pecasTeto, linhasMeta: f.linhasMeta, linhasTeto: f.linhasTeto } }, 'Capacidade padrão salva.') }, 'Salvar capacidade padrão'))) : null),
      pr.rankingRestrito ? null : h('section', { class: 'card', 'aria-label': 'Ranking de produção' },
        h('div', { class: 'card-titulo' }, h('h2', { text: 'Ranking de produção dos separadores' }), C.selo(plural(pr.geral.separadores, 'separador', 'separadores') + ' · ' + pr.janelaDias + ' dias úteis', 'azul', true)),
        h('p', { class: 'dist-nota', style: 'margin-bottom:8px', text: 'Média de todos os separadores: ' + n0(pr.geral.mediaPecasPorSeparador) + ' peças e ' + n0(pr.geral.mediaLinhasPorSeparador) + ' linhas por dia. Quem trabalhou menos de ' + pr.minDiasRanking + ' dias aparece sem posição e não entra no top 3.' }),
        pr.ranking.length ? h('div', { class: 'dist-rolagem' }, h('table', { class: 'dist-tabela', 'aria-label': 'Ranking de produção' },
          h('thead', null, h('tr', null, cabRank.map((t, i) => h('th', { class: i !== 2 ? 'n' : '', text: t })))),
          h('tbody', null, pr.ranking.map((s) => h('tr', null,
            h('td', { 'data-r': 'Pos. peças', class: 'n', text: s.posicaoPecas ? s.posicaoPecas + 'º' : '—' }), h('td', { 'data-r': 'Pos. linhas', class: 'n', text: s.posicaoLinhas ? s.posicaoLinhas + 'º' : '—' }),
            h('td', { 'data-r': 'Separador', class: 'pedido', text: s.nome }), h('td', { 'data-r': 'Dias', class: 'n', text: String(s.diasTrabalhados) }),
            h('td', { 'data-r': 'Peças/dia', class: 'n', text: n0(s.pecas.media) }), h('td', { 'data-r': 'Linhas/dia', class: 'n', text: n0(s.linhas.media) }), h('td', { 'data-r': 'Mediana peças', class: 'n', text: n0(s.pecas.mediana) }),
            h('td', { 'data-r': 'Melhor dia (peças)', class: 'n', text: n0(s.pecas.melhorDia) }), h('td', { 'data-r': 'Melhor dia (linhas)', class: 'n', text: n0(s.linhas.melhorDia) }), h('td', { 'data-r': 'Último dia', class: 'n', text: C.dataBR(s.ultimoDia + 'T12:00:00-03:00') })))))) : C.vazio('busca', 'Sem produção no período', 'A base carregada do SC9 não tem separação concluída (pickEnd) nos dias úteis da janela.'),
        pr.armazensComPick && Object.keys(pr.armazensComPick).length > 1 ? h('p', { class: 'dist-nota', style: 'margin-top:8px', text: 'Picks por armazém na janela: ' + Object.entries(pr.armazensComPick).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + ' ' + n0(v)).join(' · ') + '. Só o armazém ' + pr.armazem + ' entra no cálculo.' }) : null),
      secaoCortes(c),
      est.sessao.admin && root.SC9AcessosQualidade ? root.SC9AcessosQualidade.secao() : est.sessao.admin ? secaoAcesso() : null);
  }
  // Resumo em linguagem simples dos cortes vigentes (vem da configuração do administrador)
  function textoCorte() {
    const cfg = cfgCli(), com = cfg.ordemGrupos.filter((g) => cfg.cortes && cfg.cortes[g]), sem = cfg.ordemGrupos.filter((g) => !(cfg.cortes && cfg.cortes[g]));
    return (com.length ? 'Têm corte de saída: ' + com.map((g) => nomeGrupo(g) + ' (até ' + cfg.cortes[g] + ')').join(', ') + '. Esses pedidos são distribuídos primeiro e o sistema avisa quando algum está a menos de 2 horas do corte sem separador. ' : 'Nenhum grupo tem corte de horário configurado. ')
      + (sem.length ? 'Sem corte de horário: ' + sem.map(nomeGrupo).join(', ') + '. Entram depois, na ordem normal de prioridade, sem urgência por horário. ' : '') + 'O administrador altera isso na aba Capacidade e histórico.';
  }
  function secaoCortes(c) {
    const cortes = Object.assign({}, c.config.cortes), ordem = c.config.ordemGrupos.slice(), padrao = D.CONFIG_PADRAO.cortes;
    return h('section', { class: 'card', 'aria-label': 'Cortes e prioridade' },
      h('div', { class: 'card-titulo' }, h('h2', { text: 'Corte e prioridade dos grupos' })),
      h('p', { class: 'dist-nota', style: 'margin-bottom:10px', text: 'O corte é o horário até o qual o pedido do grupo precisa estar pronto (separado e conferido). Padrão definido pela liderança: Retira 02, 03 e 04 às 16:00; Brasil e São Paulo às 18:00. Os demais grupos ficam sem corte: entram depois, na ordem normal de prioridade, sem urgência por horário. A ordem abaixo decide quem é atendido primeiro quando o horário é o mesmo (Retira 04, Retira 02 e Retira 03, depois Brasil e São Paulo). Cada separador recebe uma fatia parecida de cada grupo.' }),
      h('div', { class: 'dist-form dist-cortes' }, ordem.map((g, i) => {
        const entrada = h('input', { class: 'entrada', type: 'time', 'aria-label': 'Corte de ' + nomeGrupo(g), value: cortes[g] || '', onchange: (ev) => { cortes[g] = ev.target.value; semCorte.checked = !ev.target.value; } });
        const semCorte = h('input', Object.assign({ type: 'checkbox', 'aria-label': 'Sem corte de horário para ' + nomeGrupo(g), onchange: (ev) => {
          if (ev.target.checked) { cortes[g] = ''; entrada.value = ''; entrada.disabled = true; } else { entrada.disabled = false; cortes[g] = entrada.value || padrao[g] || '18:00'; entrada.value = cortes[g]; }
        } }, cortes[g] ? {} : { checked: true }));
        if (!cortes[g]) entrada.disabled = true;
        return h('div', { class: 'dist-corte-grupo' }, h('label', null, (i + 1) + 'º · ' + nomeGrupo(g), entrada), h('label', { class: 'dist-marca' }, semCorte, 'Sem corte'));
      })),
      h('div', { class: 'dist-acoes', style: 'margin-top:10px' }, h('button', { type: 'button', class: 'btn peq primario', disabled: est.enviando, onclick: () => salvarConfig({ cortes }, 'Cortes salvos.') }, 'Salvar cortes')),
      c.config.alteracoes && c.config.alteracoes.length ? h('details', { style: 'margin-top:10px' }, h('summary', { class: 'peq', style: 'cursor:pointer;font-weight:700', text: 'Últimas alterações de configuração' }), h('ul', { class: 'dist-avisos', style: 'margin:6px 0 0;padding-left:18px' }, c.config.alteracoes.map((a) => h('li', { text: C.dataHora(a.em) + ' · ' + a.por + ' · ' + a.texto })))) : null);
  }
  function secaoAcesso() {
    return h('section', { class: 'card', 'aria-label': 'Quem pode usar a Distribuição' },
      h('div', { class: 'card-titulo' }, h('h2', { text: 'Quem pode usar a Distribuição' })),
      h('p', { class: 'dist-nota', style: 'margin-bottom:10px', text: 'O administrador sempre tem acesso. Marque os usuários do SC9 (líderes) que também podem distribuir pedidos. Vendedoras nunca têm acesso.' }),
      !est.acesso ? h('button', { type: 'button', class: 'btn peq', onclick: carregarAcesso }, 'Mostrar usuários') : (() => {
        const marcados = new Set(est.acesso.filter((u) => u.tem).map((u) => u.usuario));
        return h('div', null, h('div', { class: 'dist-sep' }, est.acesso.filter((u) => u.ativo).map((u) => h('label', { class: 'dist-marca' }, h('input', Object.assign({ type: 'checkbox', onchange: (ev) => { if (ev.target.checked) marcados.add(u.usuario); else marcados.delete(u.usuario); } }, u.tem ? { checked: true } : {})), u.nome + ' (' + u.usuario + ')'))),
          h('div', { class: 'dist-acoes', style: 'margin-top:10px' }, h('button', { type: 'button', class: 'btn peq primario', onclick: () => salvarAcesso([...marcados]) }, 'Salvar acessos')));
      })());
  }

  /* ----- aba Histórico do dia ----- */
  function abaHistorico() {
    const d = est.dia;
    if (!d || (!d.lotes.length && !d.historico.length)) return h('section', { class: 'card' }, C.vazio('lista', ehHoje() ? 'Nada registrado hoje' : 'Nada registrado para ' + rotuloDia(diaTrab()), 'Cada distribuição confirmada e cada reatribuição ficam aqui, com quem fez e a que horas. O histórico nunca é apagado.'));
    return h('div', { style: 'display:flex;flex-direction:column;gap:18px' },
      h('section', { class: 'card' }, h('div', { class: 'card-titulo' }, h('h2', { text: ehHoje() ? 'Distribuições do dia' : 'Distribuições para ' + rotuloDia(diaTrab()) })),
        h('ul', { class: 'dist-avisos', style: 'list-style:none;margin:0;padding:0;gap:10px' }, d.lotes.map((l) => h('li', null, h('b', { text: hora(l.em) + ' · ' + l.porNome }), ' ' + (l.origem === 'reatribuicao' ? 'reatribuiu ' : l.origem === 'remocao' ? 'removeu da programação ' : l.programado ? 'programou ' : 'distribuiu ') + plural(l.pedidos, 'pedido', 'pedidos') + ' (' + n0(l.pecas) + ' peças, ' + n0(l.linhas) + ' linhas) · ' + l.separadores.map((s) => s.nome + ' ' + s.pedidos).join(', ') + (l.motivo ? ' · ' + l.motivo : '') + ' · lote ' + l.id)))),
      h('section', { class: 'card' }, h('div', { class: 'card-titulo' }, h('h2', { text: 'Vínculos e reatribuições' }), C.selo(d.historicoTotal + ' registros', 'azul', true)),
        h('div', { class: 'dist-rolagem' }, h('table', { class: 'dist-tabela', 'aria-label': 'Histórico de vínculos' },
          h('thead', null, h('tr', null, ['Hora', 'Pedido', 'Tipo', 'De', 'Para', 'Quem', 'Justificativa'].map((t) => h('th', { text: t })))),
          h('tbody', null, d.historico.map((x) => h('tr', null, h('td', { 'data-r': 'Hora', text: hora(x.em) }), h('td', { 'data-r': 'Pedido', class: 'pedido', text: x.pedido }), h('td', { 'data-r': 'Tipo', text: x.tipo === 'reatribuicao' ? 'Reatribuição' : x.tipo === 'remocao' ? 'Remoção da programação' : x.programado ? 'Vínculo programado' : 'Vínculo' }), h('td', { 'data-r': 'De', text: x.de ? x.de.nome : '—' }), h('td', { 'data-r': 'Para', text: x.para ? x.para.nome : '—' }), h('td', { 'data-r': 'Quem', text: x.por }), h('td', { 'data-r': 'Justificativa', text: x.motivo || '' })))))),
        d.historicoTotal > d.historico.length ? h('p', { class: 'dist-nota', style: 'margin-top:8px', text: 'Mostrando os ' + d.historico.length + ' mais recentes de ' + d.historicoTotal + '.' }) : null));
  }

  /* ----- resultado da busca "com quem está" ----- */
  function resultadoBusca() {
    const a = est.achado; if (!a) return null;
    const v = a.vinculo, hs = a.historico || {};
    return h('section', { class: 'card dist-resultado', 'aria-label': 'Resultado da busca do pedido ' + a.pedido },
      h('div', { class: 'card-titulo' }, h('h2', { text: 'Pedido ' + a.pedido }), h('button', { type: 'button', class: 'btn peq', onclick: () => { est.achado = null; desenhar(); } }, ic('fechar'), 'Fechar')),
      v ? faixa('ok', 'Está com ' + v.separador + '. Vinculado em ' + C.dataBR(a.dia + 'T12:00:00-03:00') + ' às ' + hora(v.em) + ' por ' + v.por + ' (lote ' + v.lote + ').' + (v.programado ? ' Foi programado antes, em ' + C.dataBR(v.em) + ', para este dia.' : ''), 'pessoa') : (a.programacao || []).some((x) => !x.removido) ? null : faixa('aviso', 'Este pedido não está vinculado a nenhum separador' + (a.separadorSc9 ? ', mas o SC9 mostra a separação por ' + a.separadorSc9 : '') + '.'),
      (a.programacao || []).map((x) => (x.removido
        ? faixa('aviso', 'A programação para ' + rotuloDia(x.dia) + (x.de ? ' (com ' + x.de + ')' : '') + ' foi removida em ' + C.dataBR(x.em) + ' às ' + hora(x.em) + ' por ' + x.por + (x.motivo ? ': ' + x.motivo : '') + '.', 'calendario')
        : faixa('ok', 'Programado para ' + rotuloDia(x.dia) + ' com ' + x.separador + '. Programado em ' + C.dataBR(x.em) + ' às ' + hora(x.em) + ' por ' + x.por + '.', 'calendario'))),
      a.estagio ? h('div', { class: 'dist-grupos', style: 'margin-top:8px', role: 'group', 'aria-label': 'Estágio do pedido' },
        C.selo('Estágio: ' + a.estagio.texto, a.estagio.pronto ? 'verde' : a.estagio.bloqueado || a.estagio.estagio === 'aguardando_sc9' ? 'laranja' : 'azul'),
        C.selo(a.estagio.separado ? 'Separado' : 'Não separado', a.estagio.separado ? 'verde' : ''), C.selo(a.estagio.conferido ? 'Conferido' : 'Não conferido', a.estagio.conferido ? 'verde' : ''),
        C.selo(a.estagio.saiu ? 'Saiu para a expedição' + (a.estagio.saidaEm ? ' às ' + hora(a.estagio.saidaEm) : '') : 'Ainda não saiu', a.estagio.saiu ? 'verde' : '')) : null,
      a.vinculo && a.separadorSc9 && D.semAcento(a.separadorSc9) !== D.semAcento(v.separador) ? h('p', { class: 'dist-nota', style: 'margin-top:8px', text: 'No SC9 a separação consta com ' + a.separadorSc9 + '.' }) : null,
      a.reatribuicoes && a.reatribuicoes.length ? h('div', { style: 'margin-top:10px' }, h('h3', { text: 'Histórico do vínculo' }), h('ul', { class: 'dist-avisos', style: 'margin:6px 0 0;padding-left:18px' }, a.reatribuicoes.map((x) => h('li', { text: C.dataBR(a.dia + 'T12:00:00-03:00') + ' ' + hora(x.em) + ' · ' + (x.tipo === 'reatribuicao' ? 'reatribuído de ' + (x.de ? x.de.nome : '—') + ' para ' + x.para.nome : x.tipo === 'remocao' ? 'removido da programação (era de ' + (x.de ? x.de.nome : '—') + ')' : 'vinculado a ' + x.para.nome) + ' · por ' + x.por + (x.motivo ? ' · ' + x.motivo : '') })))) : null,
      hs.achado ? h('div', { style: 'margin-top:12px' }, h('h3', { text: 'Histórico do pedido' }), h('p', { class: 'peq', style: 'margin:4px 0', text: hs.resumo || '' }),
        hs.bloqueio ? faixa('erro', hs.bloqueio.texto) : null,
        h('p', { class: 'dist-nota', text: [hs.detalhes.cliente, hs.detalhes.transportadora, hs.detalhes.linhas + ' linhas', n0(hs.detalhes.pecas) + ' peças'].filter(Boolean).join(' · ') }),
        h('ul', { class: 'dist-linha-tempo' }, hs.etapas.map((e) => h('li', { class: e.estado }, (e.estado === 'feita' ? '✓ ' : e.estado === 'atual' ? '→ ' : '· ') + e.titulo + (e.quando ? ' · ' + C.dataHora(e.quando) : '') + (e.nota ? ' · ' + e.nota : ''))))) : (hs.bloqueio ? faixa('erro', hs.bloqueio.texto) : h('p', { class: 'dist-nota', style: 'margin-top:8px', text: 'Pedido não encontrado na base do SC9 carregada.' })));
  }

  /* ---------- página ---------- */
  function telaLogin() {
    const l = est.login;
    return h('main', { class: 'pagina estreita' }, h('section', { class: 'card login-caixa' }, h('h2', { text: 'Entrar' }),
      h('p', { class: 'mudo peq', style: 'margin:4px 0 14px', text: est.sessao && est.sessao.authed ? 'Seu usuário não tem o acesso "Distribuição". Peça ao administrador para liberar, ou entre com outro usuário.' : 'Use o usuário e a senha do SC9.' }),
      h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); entrar(); } },
        h('div', null, h('label', { class: 'rotulo', for: 'u', text: 'Usuário' }), h('input', { id: 'u', class: 'entrada', value: l.usuario, autocomplete: 'username', oninput: (ev) => { l.usuario = ev.target.value; } })),
        h('div', null, h('label', { class: 'rotulo', for: 's', text: 'Senha' }), h('input', { id: 's', class: 'entrada', type: 'password', value: l.senha, autocomplete: 'current-password', oninput: (ev) => { l.senha = ev.target.value; } })),
        h('button', { class: 'btn primario', type: 'submit', disabled: l.entrando, text: l.entrando ? 'Entrando…' : 'Entrar' }),
        l.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), l.erro) : null)));
  }
  function desenhar() {
    const ativo = root.document.activeElement, foco = ativo && ativo.id ? ativo.id : '', ini = ativo && ativo.selectionStart; let y = root.scrollY;
    if (irTopo) { y = 0; irTopo = false; }
    const logado = est.sessao && est.sessao.pode;
    const topo = h('header', { class: 'topo nao-imprimir' }, h('div', { class: 'topo-in' }, C.marca('Distribuição de pedidos'), h('div', { class: 'topo-lado' },
      h('a', { class: 'btn peq', href: '/expedicao.html' }, ic('caminhao'), h('span', { class: 'so-largo', text: 'Painel da Expedição' })),
      h('a', { class: 'btn peq', href: '/prioridades.html' }, ic('painel'), h('span', { class: 'so-largo', text: 'Painel da logística' })),
      est.sessao && est.sessao.authed ? h('span', { class: 'mudo peq', text: est.sessao.nome }) : null,
      est.sessao && est.sessao.authed ? h('button', { type: 'button', class: 'btn peq', onclick: sair }, ic('sair'), h('span', { class: 'so-largo', text: 'Sair' })) : null)));
    let corpo;
    if (!est.sessao) corpo = h('main', { class: 'pagina' }, C.esqueleto(3));
    else if (!logado) corpo = telaLogin();
    else if (est.carregando) corpo = h('main', { class: 'pagina' }, C.esqueleto(3));
    else {
      const pagina = est.aba === 'andamento' ? abaAndamento() : est.aba === 'fila' ? abaFila() : est.aba === 'programacao' ? abaProgramacao() : est.aba === 'capacidade' ? abaCapacidade() : est.aba === 'historico' ? abaHistorico() : abaDistribuir();
      corpo = h('main', { class: 'pagina anima' },
        h('div', { class: 'dist-abas nao-imprimir' }, h('div', { class: 'cx-abas', role: 'tablist', 'aria-label': 'Telas da Distribuição' }, ABAS.map(([id, rot]) => h('button', { type: 'button', role: 'tab', 'aria-pressed': String(est.aba === id), onclick: () => { est.aba = id; irTopo = true; desenhar(); if (id === 'fila' || id === 'historico') atualizarEstado(false); if (id === 'andamento') carregarAndamento(false); if (id === 'programacao') carregarProgramacao(false); } }, rot))),
          h('form', { class: 'dist-busca', role: 'search', onsubmit: (ev) => { ev.preventDefault(); buscarPedido(); } },
            h('input', { id: 'busca-ped', class: 'entrada', type: 'search', inputmode: 'numeric', 'aria-label': 'Com quem está o pedido?', placeholder: 'Com quem está o pedido? Digite o número', value: est.busca, oninput: (ev) => { est.busca = ev.target.value; } }),
            h('button', { type: 'submit', class: 'btn peq', disabled: est.buscando }, ic('busca'), est.buscando ? 'Buscando…' : 'Buscar'))),
        est.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), est.erro) : null,
        resultadoBusca(), ['distribuir', 'andamento', 'fila', 'historico'].includes(est.aba) ? seletorData() : null, pagina);
    }
    $raiz.replaceChildren(topo, corpo);
    if (foco) { const el = root.document.getElementById(foco); if (el) { el.focus({ preventScroll: true }); if (ini != null && el.setSelectionRange && /^(text|search)$/.test(el.type || '')) { try { el.setSelectionRange(ini, ini); } catch (e) { /* tipo sem seleção */ } } } }
    else if (logado && !est.carregando && est.aba === 'distribuir' && !est.previa && !est.enviando) { const b = root.document.getElementById('bip'); if (b && !root.matchMedia('(pointer: coarse)').matches) b.focus({ preventScroll: true }); }
    root.scrollTo(0, y);
  }

  root.document.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey) && est.aba === 'distribuir' && est.sessao && est.sessao.pode && !est.enviando) { ev.preventDefault(); gerarPrevia(); } });
  root.setInterval(() => { if (root.document.visibilityState === 'visible' && est.sessao && est.sessao.pode && (est.aba === 'fila' || est.aba === 'historico')) atualizarEstado(false); if (root.document.visibilityState === 'visible' && est.sessao && est.sessao.pode && est.aba === 'programacao') carregarProgramacao(false); }, REFRESCO_MS);
  // Andamento: confere a cada 90 s só com a aba visível (e a tela da Distribuição na aba "Andamento do dia"); quase sempre volta 304. Ao voltar para a aba, confere uma vez se passou mais de 30 s.
  root.setInterval(() => { if (root.document.visibilityState === 'visible' && est.sessao && est.sessao.pode && est.aba === 'andamento') carregarAndamento(false); }, REFRESCO_ANDAMENTO_MS);
  root.setInterval(() => { if (root.document.visibilityState === 'visible' && est.aba === 'andamento') atualizarChipSc9(); }, 60000);
  root.document.addEventListener('visibilitychange', () => { if (root.document.visibilityState === 'visible' && est.sessao && est.sessao.pode && est.aba === 'andamento' && Date.now() - est.andEm > 30000) carregarAndamento(false); });
  function irPara(id) { if (!ABAS.some(([k]) => k === id)) return false; est.aba = id; irTopo = true; desenhar(); if (id === 'fila' || id === 'historico') atualizarEstado(false); if (id === 'andamento') carregarAndamento(false); if (id === 'programacao') carregarProgramacao(false); return true; }
  if (ABAS.some(([k]) => k === PARAMS.get('aba'))) est.aba = PARAMS.get('aba');
  root.DistribuicaoUI = { irPara, focar: () => { const b = root.document.getElementById('bip'); if (b && est.aba === 'distribuir') b.focus({ preventScroll: true }); } }; // usado pela moldura do SC9
  (async () => { await carregarSessao(); await carregarTudo(); if (est.aba === 'andamento') carregarAndamento(false); if (est.aba === 'programacao') carregarProgramacao(false); desenhar(); })();
})(window);
