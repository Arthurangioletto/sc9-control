/* Conferência de erros. Página /conferencia-erros.html, JavaScript puro.
 * Quem LANÇA (perfil de conferência) só tem a aba "Conferir pedido": bipar, itens e lotes, tique de erro, concluir. Painel "Qualidade da separação", desempenho, metas e acessos são SÓ do administrador
 * (o servidor também recusa essas rotas a qualquer outro perfil).
 * Tudo que vem do servidor entra como textContent (nunca innerHTML). Sem polling: só consulta quando a pessoa pede (ETag/304 no navegador). */
(function (root) {
  'use strict';
  const C = root.Central, K = root.ErrosCore, h = C.h, ic = C.icone;
  const $raiz = root.document.getElementById('raiz');
  // Dentro do SC9 (aba Conferência de erros, moldura da mesma origem: ?embed=1): sem a faixa da marca; a sessão, o nome e o Sair são os do SC9.
  if (new root.URLSearchParams(root.location.search).get('embed') === '1') root.document.body.classList.add('embed');
  const CAB = { 'Content-Type': 'application/json', 'X-SC9-App': '1' };
  const est = {
    sessao: null, eu: null, aba: 'conferir', login: { usuario: '', senha: '', erro: '', entrando: false },
    pedido: '', vista: null, marcas: new Map(), travadas: new Map(), acrescimo: false, buscando: false, erro: '', concluido: null, modoAjuste: false, justificativa: '', enviando: false, aceitaSemPick: false,
    painel: { diaSel: '', f: { de: '', ate: '', armazem: '', separador: '', conferente: '', ignorarBaixa: false }, dados: null, lista: null, erro: '', carregando: false, periodo: 'dia', comp: { dim: 'separador', ordem: 'posicao' } },
    config: null, acessos: null, cfgErro: '', cfgOk: ''
  };
  let inputPedido = null; // o campo de bipagem é criado uma vez e reaproveitado a cada desenho (não perde o foco nem o texto)

  /* ---------- formatação ---------- */
  const pct = (v, casas) => (v == null ? '—' : (v * 100).toLocaleString('pt-BR', { minimumFractionDigits: casas == null ? 1 : casas, maximumFractionDigits: casas == null ? 1 : casas }) + '%');
  const dec = (v, casas) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: casas == null ? 1 : casas, maximumFractionDigits: casas == null ? 1 : casas }));
  const int = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
  const faixa = (ic_) => (ic_ ? '[' + pct(ic_.lo) + '–' + pct(ic_.hi) + ']' : '');
  const dataBr = (d) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '');
  const SEMAFORO = { verde: ['Dentro da meta', 'verde'], amarelo: ['Atenção', 'amarelo'], vermelho: ['Acima da meta', 'vermelho'], insuficiente: ['Amostra insuficiente', 'cinza'] };
  const TEND = { melhorando: ['Melhorando', 'verde'], piorando: ['Piorando', 'vermelho'], estavel: ['Estável', 'cinza'], sem_base: ['Sem base', 'cinza'] };
  const nomeTipo = (t) => K.TIPO_NOME[t] || t;
  // Nome de separador só para o administrador: quem apenas confere não o vê (o servidor também não o envia).
  const veSeparador = () => Boolean(est.eu && est.eu.papeis && est.eu.papeis.verSeparador);

  /* ---------- rede ---------- */
  async function api(url, corpo) {
    const r = await root.fetch(url, { method: corpo ? 'POST' : 'GET', credentials: 'same-origin', headers: CAB, body: corpo ? JSON.stringify(corpo) : undefined });
    if (r.status === 401) { est.sessao = Object.assign({}, est.sessao, { authed: false }); desenhar(); throw new Error('Sua sessão terminou. Entre de novo.'); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Não consegui falar com o servidor.'); e.status = r.status; e.dados = j; throw e; }
    return j;
  }
  async function carregarSessao() {
    try { const j = await (await root.fetch('/api/session', { cache: 'no-store', credentials: 'same-origin' })).json(); est.sessao = { authed: Boolean(j.authed), nome: j.nome || j.usuario || '', admin: j.role === 'admin', perfis: j.perfis || [] }; }
    catch (e) { est.sessao = { authed: false }; }
    est.eu = null;
    if (est.sessao.authed) { try { est.eu = await api('/api/erros/eu'); } catch (e) { est.eu = null; } }
  }
  async function entrar() {
    const l = est.login; l.entrando = true; l.erro = ''; desenhar();
    try {
      const r = await root.fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: CAB, body: JSON.stringify({ usuario: l.usuario, password: l.senha }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) throw new Error(j.error || 'Não consegui entrar.');
      l.senha = ''; await carregarSessao(); abaInicial();
    } catch (e) { l.erro = e.message; }
    l.entrando = false; desenhar();
  }
  async function sair() { try { await root.fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: CAB }); } catch (e) { /* segue */ } est.sessao = { authed: false }; est.eu = null; est.vista = null; desenhar(); }
  function abaInicial() { const p = est.eu && est.eu.papeis; est.aba = p && p.registrar ? 'conferir' : p && p.painel ? 'painel' : 'metas'; if (est.aba === 'painel') carregarPainel(); }

  /* ---------- conferir: buscar o pedido ---------- */
  let seqBusca = 0; // só vale a resposta da última busca (leitor de código bipando em sequência)
  async function buscar(texto) {
    const ped = K.normalizarPedido(texto), minha = ++seqBusca;
    est.concluido = null; est.erro = '';
    if (!ped) { est.erro = 'Código inválido: leia só o número do pedido (4 a 10 dígitos).'; est.vista = null; desenhar(); return; }
    est.buscando = true; est.pedido = ped; desenhar();
    try {
      const r = await api('/api/erros/pedido?pedido=' + ped);
      if (minha !== seqBusca) return;
      est.vista = r; est.marcas = new Map(); est.travadas = new Map(); est.acrescimo = false; est.modoAjuste = false; est.justificativa = ''; est.aceitaSemPick = false;
    } catch (e) { if (minha !== seqBusca) return; est.erro = e.message; est.vista = null; }
    est.buscando = false; desenhar();
  }
  function limparPedido() { est.vista = null; est.concluido = null; est.erro = ''; est.marcas = new Map(); est.travadas = new Map(); est.acrescimo = false; est.modoAjuste = false; est.pedido = ''; if (inputPedido) inputPedido.value = ''; desenhar(); }
  const totalErros = () => [...est.marcas.values()].reduce((s, e) => s + e.length, 0);
  const linhasComMarca = () => [...est.marcas.values()].filter((e) => e.length).length;
  const marcacoes = () => [...est.marcas].filter(([, e]) => e.length).map(([linha, erros]) => ({ linha, erros }));

  function confirmar(titulo, texto, rotuloOk, perigo) {
    return new Promise((resolve) => {
      const d = h('dialog', { class: 'er-quadro', 'aria-labelledby': 'cf-t' },
        h('div', { class: 'corpo' }, h('h3', { id: 'cf-t', text: titulo }), h('p', { text: texto }),
          h('div', { class: 'botoes' }, h('button', { class: 'btn', type: 'button', onclick: () => d.close('nao'), text: 'Voltar' }), h('button', { class: 'btn ' + (perigo ? 'perigo' : 'primario'), type: 'button', onclick: () => d.close('sim'), text: rotuloOk }))));
      d.addEventListener('close', () => { const sim = d.returnValue === 'sim'; d.remove(); resolve(sim); });
      root.document.body.appendChild(d); d.showModal();
    });
  }

  async function concluir(resultado) {
    const v = est.vista, n = totalErros();
    if (n > K.LIMITES.errosPorPedido) { est.erro = 'Este pedido tem ' + n + ' erros marcados; o máximo é ' + K.LIMITES.errosPorPedido + ' por pedido. Remova os que não forem necessários ou agrupe os parecidos (some as peças).'; desenhar(); mostrarErroDaAcao(); return; }
    const texto = resultado === 'sem_erros' ? 'Registrar o pedido ' + v.pedido.pedido + ' como CONFERIDO SEM ERROS?' : 'Registrar o erro do pedido ' + v.pedido.pedido + ': ' + n + (n === 1 ? ' erro' : ' erros') + ' em ' + linhasComMarca() + (linhasComMarca() === 1 ? ' linha' : ' linhas') + '?';
    if (!(await confirmar('Registrar erro', texto + ' Depois de registrado ele não pode ser alterado: só é possível registrar um ajuste, com justificativa.', resultado === 'sem_erros' ? 'Conferido sem erros' : 'Registrar ' + n + (n === 1 ? ' erro' : ' erros'), resultado !== 'sem_erros'))) return;
    est.enviando = true; est.erro = ''; desenhar();
    try {
      const r = await api('/api/erros/registrar', { pedido: v.pedido.pedido, resultado, marcacoes: marcacoes(), assinatura: v.assinatura, aceitaSemPick: est.aceitaSemPick });
      est.eu = Object.assign({}, est.eu, { hoje: r.hoje });
      est.concluido = { pedido: v.pedido.pedido, resultado: r.registro.resultado, erros: r.registro.linhas.reduce((s, l) => s + (l.erros || []).length, 0) };
      est.vista = null; est.marcas = new Map(); est.pedido = ''; if (inputPedido) inputPedido.value = '';
      C.toast('Conferência do pedido ' + est.concluido.pedido + ' registrada.');
    } catch (e) {
      est.erro = e.message;
      if (e.status === 409 && e.dados && e.dados.codigo === 'ja_conferido') { await buscar(v.pedido.pedido); est.erro = e.message; }
      if (e.status === 409 && e.dados && e.dados.codigo === 'sem_pick') est.erro = '';
    }
    est.enviando = false; desenhar(); if (est.erro) mostrarErroDaAcao();
  }
  // o erro de uma ação aparece junto da barra de ações; leva a tela até ele (nada de falha silenciosa)
  function mostrarErroDaAcao() { root.setTimeout(() => { const el = root.document.querySelector('.er-erro-acao'); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }, 30); }
  async function salvarAjuste() {
    const v = est.vista, eraAcrescimo = est.acrescimo; est.enviando = true; est.erro = ''; desenhar();
    try {
      const linhas = v.registro.linhas.filter((l) => JSON.stringify(l.erros || []) !== JSON.stringify(est.marcas.get(l.n) || [])).map((l) => ({ linha: l.n, erros: est.marcas.get(l.n) || [] }));
      if (!linhas.length) throw new Error(est.acrescimo ? 'Nenhum erro novo foi marcado. Toque no quadrado do item e adicione o erro.' : 'Nada mudou em relação ao registro atual.');
      const r = await api('/api/erros/ajuste', { pedido: v.pedido.pedido, justificativa: est.justificativa, linhas, acrescimo: est.acrescimo });
      est.eu = Object.assign({}, est.eu, { hoje: r.hoje });
      await buscar(v.pedido.pedido); est.vista.registro = r.registro; C.toast(eraAcrescimo ? 'Erros acrescentados ao pedido.' : 'Ajuste registrado.');
    } catch (e) { est.erro = e.message; }
    est.enviando = false; desenhar(); if (est.erro) mostrarErroDaAcao();
  }
  async function registrarDescida() {
    est.erro = '';
    try { await api('/api/saida/bipar', { pedido: est.vista.pedido.pedido }); C.toast('Descida para a expedição registrada.'); await buscar(est.vista.pedido.pedido); }
    catch (e) { est.erro = e.message; desenhar(); }
  }

  /* ---------- quadro dos erros de um item (produto): vários erros, vários lotes ---------- */
  // O quadro abre para o ITEM (produto) do pedido: mostra todos os lotes desse produto no pedido, cada erro escolhe o seu lote (a linha do SC9) e leva tipo, peças e observação próprios.
  // Erros já registrados (acréscimo depois da conclusão) aparecem travados: não mudam nem saem; só se acrescenta.
  const errosDoItem = (grupo) => grupo.flatMap((g) => (est.marcas.get(g.n) || []).map((e, i) => Object.assign({ n: g.n, travado: i < (est.travadas.get(g.n) || 0) }, e)));
  const totalForaDoItem = (grupo) => [...est.marcas].filter(([n]) => !grupo.some((g) => g.n === n)).reduce((s, [, e]) => s + e.length, 0);
  function abrirQuadro(linha) {
    const grupo = est.vista.pedido.linhas.filter((x) => x.produto === linha.produto);
    const lista = errosDoItem(grupo).map((x) => Object.assign({}, x));
    const porN = new Map(grupo.map((g) => [g.n, g]));
    const rotLote = (g) => 'Lote ' + (g.lote || 'sem lote') + ' (linha ' + g.n + ' · ' + int(g.qt) + ' pç)';
    const selLote = h('select', { id: 'q-lote', class: 'entrada' }, grupo.map((g) => h('option', { value: String(g.n), selected: g.n === linha.n || null, text: rotLote(g) })));
    const selTipo = h('select', { id: 'q-tipo', class: 'entrada' }, h('option', { value: '', text: 'Escolha o tipo…' }), K.TIPOS.map((t) => h('option', { value: t.id, text: t.nome })));
    const inQt = h('input', { id: 'q-qt', class: 'entrada', type: 'number', min: '1', step: '1', inputmode: 'numeric' });
    const inObs = h('input', { id: 'q-obs', class: 'entrada', type: 'text', maxlength: String(K.LIMITES.obs), autocomplete: 'off' });
    const aviso = h('div', { class: 'erro', role: 'alert', style: 'display:none' });
    const chips = h('div', { class: 'lista', 'aria-live': 'polite' });
    const contagem = h('p', { class: 'dica', style: 'margin:0' });
    const rotuloObs = h('label', { class: 'rotulo', for: 'q-obs', text: 'Observação (opcional)' });
    const lerLinhaEscolhida = () => porN.get(Number(selLote.value)) || linha;
    const sugerirQt = () => { const t = selTipo.value; if (['falta_item', 'produto_trocado'].includes(t)) inQt.value = String(Math.max(1, Math.round(lerLinhaEscolhida().qt))); else if (!inQt.value) inQt.value = '1'; };
    selTipo.addEventListener('change', () => { if (selTipo.value) sugerirQt(); rotuloObs.textContent = selTipo.value === 'outro' ? 'Descreva o erro (obrigatório)' : 'Observação (opcional)'; });
    selLote.addEventListener('change', () => { if (['falta_item', 'produto_trocado'].includes(selTipo.value)) sugerirQt(); });
    const atualizarContagem = () => { const total = totalForaDoItem(grupo) + lista.length; contagem.textContent = lista.length + (lista.length === 1 ? ' erro neste item' : ' erros neste item') + ' · ' + total + ' de ' + K.LIMITES.errosPorPedido + ' no pedido (máximo por pedido).'; };
    const desenharChips = () => {
      chips.replaceChildren(...lista.map((e, i) => h('span', { class: 'er-chip-erro' + (e.travado ? ' travado' : '') },
        h('span', { text: (grupo.length > 1 || !porN.get(e.n).lote ? 'Lote ' + (porN.get(e.n).lote || 'sem lote') + ' · ' : '') + nomeTipo(e.tipo) + ' · ' + int(e.qt) + ' pç' + (e.obs ? ' · ' + e.obs : '') + (e.travado ? ' · já registrado' : '') }),
        e.travado ? null : h('button', { type: 'button', 'aria-label': 'Remover este erro', title: 'Remover este erro (ainda não concluído)', onclick: () => { lista.splice(i, 1); desenharChips(); } }, '×'))));
      atualizarContagem();
    };
    const lerFormulario = () => { // null se vazio; { erro } se inválido; senão o erro com o lote escolhido
      if (!selTipo.value && !inObs.value.trim() && !inQt.value) return null;
      const g = lerLinhaEscolhida();
      const v = K.validarErrosDaLinha([{ tipo: selTipo.value, qt: Number(inQt.value), obs: inObs.value }], g.n);
      return v.erro ? { erro: v.erro } : Object.assign({ n: g.n, travado: false }, v.erros[0]);
    };
    const limpar = () => { selTipo.value = ''; inQt.value = ''; inObs.value = ''; rotuloObs.textContent = 'Observação (opcional)'; };
    const d = h('dialog', { class: 'er-quadro', 'aria-labelledby': 'q-t' });
    const mostrarErro = (t) => { aviso.style.display = t ? 'flex' : 'none'; aviso.textContent = t || ''; if (t) aviso.scrollIntoView({ block: 'nearest' }); };
    const adicionar = () => {
      const x = lerFormulario(); if (x && x.erro) { mostrarErro(x.erro); return false; }
      if (x) {
        if (lista.filter((e) => e.n === x.n).length >= K.LIMITES.errosPorLinha) { mostrarErro('O lote ' + (porN.get(x.n).lote || 'sem lote') + ' já tem ' + K.LIMITES.errosPorLinha + ' erros (máximo por linha). Agrupe os parecidos somando as peças.'); return false; }
        if (totalForaDoItem(grupo) + lista.length >= K.LIMITES.errosPorPedido) { mostrarErro('O pedido já chegou a ' + K.LIMITES.errosPorPedido + ' erros (máximo por pedido). Remova algum ou agrupe os parecidos somando as peças.'); return false; }
        lista.push(x); limpar(); desenharChips();
      }
      mostrarErro(''); return true;
    };
    const gravar = () => { // devolve os erros do quadro às linhas do item, mantendo os já registrados na frente
      for (const g of grupo) { const m = lista.filter((e) => e.n === g.n).map((e) => ({ tipo: e.tipo, qt: e.qt, obs: e.obs })); if (m.length) est.marcas.set(g.n, m); else est.marcas.delete(g.n); }
    };
    d.appendChild(h('form', { method: 'dialog', onsubmit: (ev) => { ev.preventDefault(); } },
      h('h3', { id: 'q-t', text: 'Erros do item ' + linha.produto }),
      h('p', { class: 'sub', text: (linha.descricao ? linha.descricao + ' · ' : '') + (grupo.length > 1 ? 'Este item tem ' + grupo.length + ' lotes no pedido: cada erro vai para o lote certo.' : rotLote(linha)) }),
      chips, contagem,
      grupo.length > 1 ? h('div', null, h('label', { class: 'rotulo', for: 'q-lote', text: 'Lote com erro' }), selLote) : null,
      h('div', null, h('label', { class: 'rotulo', for: 'q-tipo', text: 'Tipo do erro' }), selTipo),
      h('div', { class: 'linha2' }, h('div', null, rotuloObs, inObs), h('div', null, h('label', { class: 'rotulo', for: 'q-qt', text: 'Peças divergentes' }), inQt)),
      aviso,
      h('div', { class: 'botoes' },
        h('button', { class: 'btn', type: 'button', onclick: () => d.close('cancelar'), text: 'Cancelar' }),
        h('button', { class: 'btn perigo', type: 'button', disabled: lista.every((e) => e.travado) || null, onclick: () => { for (let i = lista.length - 1; i >= 0; i--) if (!lista[i].travado) lista.splice(i, 1); gravar(); d.close('salvar'); }, text: 'Remover os erros novos' }),
        h('button', { class: 'btn', type: 'button', onclick: () => { adicionar(); }, text: 'Adicionar outro erro neste item' }),
        h('button', { class: 'btn primario', type: 'button', onclick: () => { if (!adicionar()) return; if (!lista.length) { mostrarErro('Informe o tipo e a quantidade do erro (ou use Cancelar).'); return; } gravar(); d.close('salvar'); }, text: 'Salvar erros do item' }))));
    d.addEventListener('close', () => { d.remove(); desenhar(); });
    desenharChips();
    root.document.body.appendChild(d); d.showModal(); selTipo.focus();
  }

  /* ---------- pedido ---------- */
  const tique = (marcada, desativado, aoClicar, rotulo, qtd) => h('div', null, h('button', { class: 'er-tique', type: 'button', role: 'checkbox', 'aria-checked': marcada ? 'true' : 'false', 'aria-label': rotulo, title: marcada ? 'Editar, acrescentar ou remover os erros deste item' : 'Marcar erro neste item', disabled: desativado || null, onclick: aoClicar }, ic('ok')), h('span', { class: 'er-rotulo-tique', text: qtd > 1 ? qtd + ' erros' : 'Erro' }));
  function tabelaItens(v, editavel, errosDe) {
    const linhas = v.pedido.linhas, rows = [];
    const lotesDoProduto = new Map(); for (const l of linhas) lotesDoProduto.set(l.produto, (lotesDoProduto.get(l.produto) || 0) + 1);
    const removerErro = (n, i) => { const l = (est.marcas.get(n) || []).slice(); l.splice(i, 1); if (l.length) est.marcas.set(n, l); else est.marcas.delete(n); desenhar(); };
    for (const l of linhas) {
      const erros = errosDe(l), marcada = erros.length > 0, nLotes = lotesDoProduto.get(l.produto), travados = est.modoAjuste ? (est.travadas.get(l.n) || 0) : 0;
      rows.push(h('tr', { class: 'er-linha' + (marcada ? ' marcada' : '') + (nLotes > 1 ? ' multilote' : '') },
        h('td', { 'data-rotulo': 'Erro' }, tique(marcada, !editavel, () => abrirQuadro(l), 'Erro no item ' + l.produto + ', lote ' + (l.lote || 'sem lote') + ', linha ' + l.n, erros.length)),
        h('td', { 'data-rotulo': 'Linha', class: 'num', text: String(l.n) }),
        h('td', { 'data-rotulo': 'Produto' }, h('b', { text: l.produto }), nLotes > 1 ? h('span', { class: 'er-multilote', title: 'Este produto aparece em ' + nLotes + ' linhas (lotes) neste pedido; cada lote pode ter o seu erro', text: nLotes + ' lotes' }) : null),
        h('td', { 'data-rotulo': 'Descrição', class: 'er-desc', text: l.descricao || '—' }),
        h('td', { 'data-rotulo': 'Quantidade', class: 'num', text: int(l.qt) }),
        h('td', { 'data-rotulo': 'Lote' }, l.lote ? h('span', { class: 'er-lote', text: l.lote }) : h('span', { class: 'mudo', text: 'sem lote' })),
        veSeparador() ? h('td', { 'data-rotulo': 'Separador', class: 'er-sep', text: l.separador || 'Sem separador' }) : null));
      if (marcada) rows.push(h('tr', { class: 'er-detalhe' }, h('td', { colspan: veSeparador() ? '7' : '6' }, h('ul', null,
        erros.map((e, i) => h('li', null, h('span', { text: 'Lote ' + (l.lote || 'sem lote') + ' · ' + nomeTipo(e.tipo) + ' · ' + int(e.qt) + ' pç' + (e.obs ? ' · ' + e.obs : '') + (i < travados ? ' · já registrado' : '') }),
          editavel && i >= travados ? h('button', { type: 'button', class: 'er-x', 'aria-label': 'Remover este erro do lote ' + (l.lote || 'sem lote'), title: 'Remover este erro (ainda não concluído)', onclick: () => removerErro(l.n, i) }, '×') : null)),
        editavel ? h('li', { class: 'mais' }, h('button', { type: 'button', class: 'btn peq', onclick: () => abrirQuadro(l), text: 'Adicionar outro erro neste item' })) : null))));
    }
    return h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-itens', 'aria-label': 'Itens do pedido ' + v.pedido.pedido }, h('thead', null, h('tr', null, ['Erro', 'Linha', 'Produto', 'Descrição', 'Qtd', 'Lote'].concat(veSeparador() ? ['Separador'] : []).map((t, i) => h('th', { scope: 'col', class: i === 1 || i === 4 ? 'num' : null, text: t })))), h('tbody', null, rows)));
  }
  const fato = (rot, val) => h('div', { class: (val || '').length > 34 ? 'largo' : null }, h('span', { text: rot }), h('b', { text: val || '—' }));
  const horaBr = (iso) => (iso ? C.dataHora(iso) : '');

  function cartaoPedido(v) {
    const p = v.pedido, ja = v.estado === 'ja_conferido';
    return h('section', { class: 'card er-cab', 'aria-label': 'Dados do pedido' },
      h('div', { class: 'er-cab-topo' }, h('h2', { text: 'Pedido ' + p.pedido }), h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' },
        ja ? C.selo(v.registro.resultado === 'com_erros' ? 'Erro registrado' : 'Conferido sem erros (registro antigo)', v.registro.resultado === 'com_erros' ? 'vermelho' : 'verde') : C.selo('Sem erro lançado', 'azul'),
        v.desceu ? C.selo('Desceu para a expedição', 'verde') : C.selo('Ainda não desceu', 'cinza'))),
      h('div', { class: 'er-fatos' },
        fato('Cliente', p.cliente), fato('Armazém', p.armazens.join(', ')), fato('Linhas', String(p.totalLinhas)), fato('Peças', int(p.totalPecas)),
        fato('Conferente no SC9', p.conferentesSC9.join(', ')), fato('Fim do pick', horaBr(p.fimPick) || 'não registrado'),
        veSeparador() ? fato('Separador(es)', p.separadores.map((s) => s.nome + (p.separadores.length > 1 ? ' (' + s.linhas + ' linha' + (s.linhas === 1 ? '' : 's') + ')' : '')).join(' · ')) : null,
        veSeparador() && v.designado ? fato('Separador designado (Distribuição)', v.designado.nome) : null,
        fato('Saída p/ Expedição', v.desceu ? horaBr(v.desceu.em) + (v.desceu.por ? ' · ' + v.desceu.por : '') : 'ainda não registrada')),
      v.permissoes.descer ? h('div', null, h('button', { class: 'btn peq', type: 'button', onclick: registrarDescida }, ic('caixaEntrada'), 'Registrar descida para a expedição')) : null);
  }
  function avisos(v) {
    if (!v.avisos.length) return null;
    return h('div', { class: 'er-avisos' }, v.avisos.map((a) => (a.nivel === 'erro' ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), a.texto) : a.nivel === 'aviso' ? h('div', { class: 'aviso', role: 'status' }, ic('alerta'), a.texto) : h('div', { class: 'info', role: 'status' }, ic('info'), a.texto))));
  }
  function barraAcoes(v) {
    const n = totalErros(), semPick = v.pedido.achado && !v.pedido.separado;
    return h('div', { class: 'er-acoes', role: 'group', 'aria-label': 'Concluir conferência' },
      est.erro ? h('div', { class: 'erro er-erro-acao', role: 'alert', style: 'flex-basis:100%' }, ic('alerta'), est.erro) : null,
      h('div', null, h('div', { class: 'er-resumo' }, n ? h('span', null, h('b', { text: String(n) }), ' ' + (n === 1 ? 'erro marcado' : 'erros marcados') + ' em ' + linhasComMarca() + (linhasComMarca() === 1 ? ' linha' : ' linhas') + ' (máximo ' + K.LIMITES.errosPorPedido + ' por pedido)') : 'Marque o item com erro para registrar. Item com vários lotes: cada lote pode ter o seu erro.'),
        semPick ? h('label', { style: 'display:flex;gap:8px;align-items:center;margin-top:6px;font-size:13px;font-weight:600' }, h('input', { type: 'checkbox', checked: est.aceitaSemPick || null, onchange: (ev) => { est.aceitaSemPick = ev.target.checked; desenhar(); } }), 'Registrar mesmo sem o fim do pick no SC9') : null),
      h('div', { class: 'grupo' },
        h('button', { class: 'btn primario', type: 'button', disabled: n === 0 || est.enviando || (semPick && !est.aceitaSemPick) || null, onclick: () => concluir('com_erros') }, ic('alerta'), n ? 'Registrar ' + n + (n === 1 ? ' erro' : ' erros') : 'Registrar erro')),
      h('p', { class: 'er-nota', style: 'flex-basis:100%;margin:0', text: 'Só lance quando houver erro. Pedidos sem erro seguem normalmente para a Saída p/ Expedição e entram na conta automaticamente.' }));
  }
  function cartaoRegistro(v) {
    const r = v.registro, erros = r.linhas.reduce((s, l) => s + (l.erros || []).length, 0), linhasErro = r.linhas.filter((l) => (l.erros || []).length).length;
    const pode = v.permissoes.ajustar;
    const iniciar = (acrescimo) => {
      est.modoAjuste = true; est.acrescimo = acrescimo; est.erro = ''; est.justificativa = '';
      est.marcas = new Map(r.linhas.filter((l) => (l.erros || []).length).map((l) => [l.n, l.erros.map((e) => Object.assign({}, e))]));
      est.travadas = acrescimo ? new Map(r.linhas.filter((l) => (l.erros || []).length).map((l) => [l.n, l.erros.length])) : new Map();
      desenhar();
    };
    const novos = est.acrescimo ? totalErros() - erros : 0;
    return h('section', { class: 'card er-registro', 'aria-label': 'Registro da conferência' },
      h('h3', { text: 'Registro da conferência' }),
      h('p', { text: 'Conferido por ' + (r.conferente.nome || r.conferente.usuario) + ' em ' + C.dataBR(r.em) + ' às ' + C.horaBR(r.em) + ' · ' + (r.resultado === 'com_erros' ? erros + (erros === 1 ? ' erro' : ' erros') + ' em ' + linhasErro + (linhasErro === 1 ? ' linha' : ' linhas') : 'sem erros (registro antigo)') + (r.ajustes ? ' (com ' + r.ajustes + (r.ajustes === 1 ? ' ajuste' : ' ajustes') + ')' : '') + '. O registro original não pode ser alterado.' }),
      r.historicoAjustes && r.historicoAjustes.length ? h('ul', { class: 'er-ajustes', 'aria-label': 'Ajustes feitos' }, r.historicoAjustes.map((a) => h('li', null, h('b', { text: (a.tipo === 'complemento' ? 'Acréscimo' : 'Retificação') + ' · ' + a.por + ' · ' + C.dataBR(a.em) + ' às ' + C.horaBR(a.em) }), a.justificativa))) : null,
      pode && !est.modoAjuste ? h('div', { class: 'er-acoes-registro' },
        h('p', { class: 'er-nota', style: 'margin:0', text: 'Achou mais algum erro neste pedido (outro lote, outro tipo, outra pessoa)? Acrescente: os erros já registrados continuam como estão.' }),
        h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' },
          h('button', { class: 'btn primario', type: 'button', onclick: () => iniciar(true) }, ic('alerta'), 'Acrescentar mais erros a este pedido'),
          h('button', { class: 'btn', type: 'button', onclick: () => iniciar(false) }, ic('comentario'), 'Corrigir um erro registrado (com justificativa)'))) : null,
      est.modoAjuste ? h('div', { class: 'form' },
        est.erro ? h('div', { class: 'erro er-erro-acao', role: 'alert' }, ic('alerta'), est.erro) : null,
        est.acrescimo ? h('p', { class: 'er-nota', style: 'margin:0', text: 'Acrescentando erros: toque no quadrado do item e use "Adicionar outro erro neste item". Os erros já registrados ficam travados. ' + (novos > 0 ? novos + (novos === 1 ? ' erro novo marcado.' : ' erros novos marcados.') : 'Nenhum erro novo ainda.') + ' Máximo de ' + K.LIMITES.errosPorPedido + ' erros por pedido.' }) : null,
        h('div', null, h('label', { class: 'rotulo', for: 'aj-j', text: est.acrescimo ? 'Observação do acréscimo (opcional)' : 'Justificativa do ajuste (obrigatória)' }), h('textarea', { id: 'aj-j', class: 'entrada', rows: '3', maxlength: String(K.LIMITES.justificativa), oninput: (ev) => { est.justificativa = ev.target.value; }, text: est.justificativa }), h('p', { class: 'dica', text: est.acrescimo ? 'O acréscimo é gravado como um novo registro; o original continua guardado.' : 'Marque ou desmarque os erros na tabela abaixo. O registro original continua guardado; o ajuste é somado a ele.' })),
        h('div', { style: 'display:flex;gap:10px;flex-wrap:wrap' }, h('button', { class: 'btn primario', type: 'button', disabled: est.enviando || null, onclick: salvarAjuste, text: est.acrescimo ? 'Salvar erros acrescentados' : 'Salvar ajuste' }), h('button', { class: 'btn', type: 'button', onclick: () => { est.modoAjuste = false; est.acrescimo = false; est.marcas = new Map(); est.travadas = new Map(); est.erro = ''; desenhar(); }, text: 'Cancelar' }))) : null);
  }

  /* ---------- histórico do pedido (SC9) ---------- */
  function blocoHistorico(ped, aberto) {
    const det = h('details', { class: 'er-det' }, h('summary', { text: veSeparador() ? 'Histórico do pedido no SC9 (separador, conferente e horários)' : 'Histórico do pedido no SC9 (conferente e horários)' }));
    const corpo = h('div', { class: 'er-hist' }, h('p', { class: 'mudo', text: 'Carregando…' }));
    let carregado = false;
    const carregar = async () => {
      if (carregado) return; carregado = true;
      try { const j = await api('/api/erros/historico?pedido=' + ped); corpo.replaceChildren(...histConteudo(j)); }
      catch (e) { corpo.replaceChildren(h('div', { class: 'erro', role: 'alert' }, ic('alerta'), e.message)); carregado = false; }
    };
    det.appendChild(corpo); det.addEventListener('toggle', () => { if (det.open) carregar(); });
    if (aberto) { det.open = true; carregar(); }
    return det;
  }
  function histConteudo(j) {
    if (!j.achado) return [h('p', { class: 'mudo', text: j.bloqueado ? 'Pedido bloqueado no Protheus: sem histórico de separação na base.' : 'Pedido não encontrado na base SC9 carregada.' })];
    const quando = (e) => (e.quando ? (e.soData ? C.dataBR(e.quando) : C.dataHora(e.quando)) : 'sem horário');
    const e = j.etapas.map((x) => h('li', { class: x.estado === 'feita' ? 'feita' : x.estado === 'atual' ? 'atual' : '' }, h('b', { text: x.titulo }), h('span', { text: x.estado === 'feita' ? quando(x) : x.estado === 'atual' ? 'etapa atual' : 'pendente' })));
    if (j.saida) e.push(h('li', { class: 'feita' }, h('b', { text: 'Saída p/ Expedição' }), h('span', { text: C.dataHora(j.saida.em) + (j.saida.por ? ' · ' + j.saida.por : '') })));
    const t = h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes', 'aria-label': 'Linhas do pedido e quem as processou' },
      h('thead', null, h('tr', null, ['Linha', 'Produto', 'Qtd', 'Lote'].concat(veSeparador() ? ['Separador'] : [], ['Início do pick', 'Fim do pick', 'Conferente', 'Fim da conferência']).map((x) => h('th', { text: x })))),
      h('tbody', null, j.linhas.map((l) => h('tr', null, [['Linha', String(l.n)], ['Produto', l.produto + (l.descricao ? ' · ' + l.descricao : '')], ['Qtd', int(l.qt)], ['Lote', l.lote || '—']].concat(veSeparador() ? [['Separador', l.separador || 'Sem separador']] : [], [['Início do pick', horaBr(l.inicioPick) || '—'], ['Fim do pick', horaBr(l.fimPick) || '—'], ['Conferente', l.conferente || '—'], ['Fim da conferência', horaBr(l.fimConf) || '—']]).map(([r, x]) => h('td', { 'data-rotulo': r, text: x })))))));
    const out = [h('p', { class: 'er-nota', text: 'Base SC9 de ' + (j.atualizadoEm ? C.dataHora(j.atualizadoEm) : 'data não informada') + '. Número da linha = ordem em que a linha aparece na base.' }), h('ul', { class: 'er-etapas' }, e), t];
    if (j.conferenciaErros) { const r = j.conferenciaErros; out.push(h('p', { class: 'er-nota', text: 'Erro lançado por ' + (r.conferente.nome || r.conferente.usuario) + ' em ' + C.dataHora(r.em) + ' · ' + (r.resultado === 'com_erros' ? 'com erros' : 'registro antigo sem erros') + '.' })); }
    return out;
  }

  /* ---------- aba: conferir ---------- */
  function telaConferir() {
    if (!inputPedido) {
      inputPedido = h('input', { id: 'er-pedido', class: 'entrada er-pedido', type: 'text', inputmode: 'numeric', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '30', placeholder: 'Bipe ou digite o número do pedido', 'aria-label': 'Número do pedido', autofocus: true });
      inputPedido.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); buscar(inputPedido.value); } });
      inputPedido.addEventListener('paste', () => root.setTimeout(() => { if (K.normalizarPedido(inputPedido.value)) buscar(inputPedido.value); }, 0));
    }
    const hoje = est.eu && est.eu.hoje;
    const v = est.vista, partes = [];
    partes.push(h('section', { class: 'card er-bipar' + (v && v.pedido.achado ? ' compacto' : ''), 'aria-label': 'Bipar pedido' },
      h('form', { onsubmit: (ev) => { ev.preventDefault(); buscar(inputPedido.value); } },
        h('div', { class: 'er-campo' }, h('label', { class: 'rotulo', for: 'er-pedido', text: 'Pedido (leitor de código de barras ou digitação)' }), inputPedido),
        h('button', { class: 'btn primario', type: 'submit', disabled: est.buscando || null }, ic('busca'), est.buscando ? 'Buscando…' : 'Buscar pedido'),
        v || est.concluido ? h('button', { class: 'btn', type: 'button', onclick: limparPedido, text: 'Limpar' }) : null),
      h('div', { class: 'er-hoje' }, 'Erros lançados hoje por você: ', h('b', { text: String(hoje ? hoje.conferidos : 0) }))));
    const erroNaAcao = Boolean(est.vista && est.vista.pedido.achado && (est.vista.estado === 'novo' ? est.vista.permissoes.registrar : est.modoAjuste));
    if (est.erro && !erroNaAcao) partes.push(h('div', { class: 'erro', role: 'alert' }, ic('alerta'), est.erro));
    if (est.concluido) {
      const c = est.concluido;
      partes.push(h('section', { class: 'card', role: 'status' }, h('div', { class: 'ok' }, ic('okCirculo'), 'Pedido ' + c.pedido + ' registrado: ' + (c.resultado === 'sem_erros' ? 'conferido sem erros (registro antigo).' : c.erros + (c.erros === 1 ? ' erro lançado.' : ' erros lançados.'))), h('p', { class: 'mudo peq', style: 'margin-top:10px', text: 'Bipe o próximo pedido com erro no campo acima. Pedido sem erro não precisa ser lançado.' })));
    }
    if (v) {
      partes.push(avisos(v));
      if (v.pedido.achado) {
        partes.push(cartaoPedido(v));
        if (v.estado === 'ja_conferido') partes.push(cartaoRegistro(v));
        const editavel = v.estado === 'novo' ? v.permissoes.registrar : est.modoAjuste;
        const errosDe = v.estado === 'novo' || est.modoAjuste ? (l) => est.marcas.get(l.n) || [] : (l) => ((v.registro.linhas.find((x) => x.n === l.n) || {}).erros || []);
        partes.push(h('section', { class: 'card', 'aria-label': 'Itens do pedido' },
          h('div', { class: 'card-titulo' }, h('h3', { text: 'Itens e lotes' }), h('span', { class: 'mudo peq', text: editavel ? 'Toque no quadrado do item onde está o erro.' : 'Somente leitura.' })),
          tabelaItens(v, editavel, errosDe)));
        if (v.estado === 'novo' && v.permissoes.registrar) partes.push(barraAcoes(v));
        if (est.modoAjuste) partes.push(h('p', { class: 'er-nota', text: est.acrescimo ? 'Acréscimo: marque os erros novos nos itens acima e salve.' : 'Ajuste: marque ou desmarque os itens acima e salve com a justificativa.' }));
        if (est.eu.papeis.historico) partes.push(h('section', { class: 'card' }, blocoHistorico(v.pedido.pedido, false)));
      }
    } else if (!est.concluido && !est.erro && !est.buscando) {
      partes.push(h('section', { class: 'card' }, C.vazio('busca', 'Bipe um pedido para começar', 'Aparecem todos os itens do pedido, com o lote ao lado. Marque o item onde está o erro e conclua a conferência.')));
    }
    return partes;
  }

  /* ---------- aba: painel ---------- */
  function consultaPainel() {
    const f = est.painel.f, q = new URLSearchParams();
    if (f.de) q.set('de', f.de); if (f.ate) q.set('ate', f.ate); if (f.armazem) q.set('armazem', f.armazem); if (f.separador) q.set('separador', f.separador); if (f.conferente) q.set('conferente', f.conferente);
    if (f.ignorarBaixa) q.set('ignorarBaixa', '1');
    return q.toString();
  }
  async function carregarPainel() {
    est.painel.carregando = true; est.painel.erro = ''; desenhar();
    try {
      const q = consultaPainel();
      const [d, l] = await Promise.all([api('/api/erros/painel' + (q ? '?' + q : '')), api('/api/erros/lista' + (q ? '?' + q : ''))]);
      est.painel.dados = d; est.painel.lista = l;
      if (!est.painel.f.de) { est.painel.f.de = d.periodo.de; est.painel.f.ate = d.periodo.ate; }
    } catch (e) { est.painel.erro = e.message; }
    est.painel.carregando = false; desenhar();
  }
  const atalho = (dias) => { const hoje = est.painel.dados ? est.painel.dados.periodo.ate : C.diaSP(new Date().toISOString()); est.painel.f.ate = hoje; est.painel.f.de = K.somaDias(hoje, -(dias - 1)); carregarPainel(); };
  const mesAtual = () => { const hoje = est.painel.dados ? est.painel.dados.periodo.ate : C.diaSP(new Date().toISOString()); est.painel.f.ate = hoje; est.painel.f.de = hoje.slice(0, 8) + '01'; carregarPainel(); };
  const sel = (id, rot, valor, opcoes, aoMudar) => h('div', null, h('label', { class: 'rotulo', for: id, text: rot }), h('select', { id, class: 'entrada', onchange: (ev) => aoMudar(ev.target.value) }, opcoes.map(([v, t]) => h('option', { value: v, selected: v === valor || null, text: t }))));

  function filtrosPainel(d) {
    const f = est.painel.f, o = d ? d.opcoes : { separadores: [], armazens: [], conferentes: [] };
    return h('section', { class: 'card', 'aria-label': 'Filtros do painel' },
      h('div', { class: 'er-filtros' },
        h('div', null, h('label', { class: 'rotulo', for: 'f-de', text: 'De' }), h('input', { id: 'f-de', class: 'entrada', type: 'date', value: f.de, onchange: (ev) => { f.de = ev.target.value; carregarPainel(); } })),
        h('div', null, h('label', { class: 'rotulo', for: 'f-ate', text: 'Até' }), h('input', { id: 'f-ate', class: 'entrada', type: 'date', value: f.ate, onchange: (ev) => { f.ate = ev.target.value; carregarPainel(); } })),
        sel('f-arm', 'Armazém', f.armazem, [['', 'Todos']].concat(o.armazens.map((a) => [a, a])), (v) => { f.armazem = v; carregarPainel(); }),
        sel('f-sep', 'Separador', f.separador, [['', 'Todos'], ['__sem__', 'Sem separador']].concat(o.separadores.filter((s) => s.chave !== '').map((s) => [s.chave, s.nome])), (v) => { f.separador = v; carregarPainel(); }),
        sel('f-conf', 'Conferente', f.conferente, [['', 'Todos']].concat(o.conferentes.map((c) => [c.usuario, c.nome])), (v) => { f.conferente = v; carregarPainel(); })),
      h('label', { class: 'er-opcao', style: 'display:flex;gap:8px;align-items:center;margin-top:12px;font-size:14px;font-weight:600' }, h('input', { type: 'checkbox', checked: f.ignorarBaixa || null, onchange: (ev) => { f.ignorarBaixa = ev.target.checked; carregarPainel(); } }), 'Ignorar dias com menos de ' + (d && d.config && d.config.diaBaixaAmostra ? d.config.diaBaixaAmostra : 10) + ' pedidos do separador na média (desligado por padrão: esses dias entram na média com aviso)'),
      h('div', { class: 'er-atalhos', style: 'margin-top:12px' },
        h('button', { class: 'btn peq', type: 'button', onclick: () => { est.painel.f.de = ''; est.painel.f.ate = ''; carregarPainel(); }, text: 'Todo o SC9 carregado' }), h('button', { class: 'btn peq', type: 'button', onclick: () => atalho(7), text: 'Últimos 7 dias' }), h('button', { class: 'btn peq', type: 'button', onclick: () => atalho(30), text: 'Últimos 30 dias' }), h('button', { class: 'btn peq', type: 'button', onclick: mesAtual, text: 'Mês atual' }),
        h('button', { class: 'btn peq', type: 'button', onclick: carregarPainel }, ic('atualizar'), 'Atualizar'),
        d ? h('button', { class: 'btn peq', type: 'button', onclick: exportarComparativo }, ic('baixar'), 'Exportar comparativo (Excel/CSV)') : null,
        d ? h('button', { class: 'btn peq', type: 'button', onclick: exportarDiaADia }, ic('baixar'), 'Exportar dia a dia (Excel/CSV)') : null,
        d && est.painel.lista && est.painel.lista.total ? h('button', { class: 'btn peq', type: 'button', onclick: exportarLista }, ic('baixar'), 'Exportar pedidos com erro (Excel/CSV)') : null));
  }
  const kpi = (rot, valor, nota, tom) => h('div', { class: 'er-kpi' + (tom ? ' ' + tom : '') }, h('span', { class: 'rot', text: rot }), h('b', { text: valor }), nota ? h('small', { text: nota }) : null);
  function cartaoGeral(d) {
    const g = d.geral, sm = SEMAFORO[g.semaforo];
    const partes = [];
    if (g.amostraPequena) partes.push(h('div', { class: 'aviso', role: 'status' }, ic('alerta'), 'Amostra pequena: ' + g.pedidos + (g.pedidos === 1 ? ' pedido conferido' : ' pedidos conferidos') + ' no período (mínimo de ' + g.amostraMinima + '). Os percentuais abaixo têm margem de erro grande e não entram em ranking nem em semáforo.'));
    if (!g.amostraPequena && g.periodoCurto) partes.push(h('div', { class: 'aviso', role: 'status' }, ic('alerta'), 'Período curto: só ' + g.diasComConferencia + (g.diasComConferencia === 1 ? ' dia' : ' dias') + ' com conferência (menos de ' + g.periodoCurtoDias + '). O semáforo é apenas indicativo; para avaliar pessoas, use pelo menos 4 semanas de conferência.'));
    partes.push(h('div', { class: 'er-kpis' },
      kpi('Pedidos conferidos (SC9)', int(g.pedidos), 'Linhas: ' + int(g.linhas) + ' · peças: ' + int(g.pecas) + (g.diaInfo ? ' · ' + g.diaInfo.dias + (g.diaInfo.dias === 1 ? ' dia' : ' dias') + ' com separação' : '')),
      kpi('Média diária de pedidos com erro', pct(g.taxaPedidos), (g.total ? 'Total do período: ' + g.total.pedidosComErro + ' de ' + g.total.pedidos + ' pedidos (' + pct(g.total.taxaPedidos) + ') ' : '') + faixa(g.icPedidos) + ' · meta ' + dec(g.metaPedidos) + '%', SEMAFORO[g.semaforos.pedidos][1]),
      kpi('Média diária de linhas com erro', pct(g.taxaLinhas, 2), (g.total ? 'Total do período: ' + g.total.linhasComErro + ' de ' + g.total.linhas + ' linhas (' + pct(g.total.taxaLinhas, 2) + ') ' : '') + faixa(g.icLinhas) + ' · meta ' + dec(g.metaLinhas, 2) + '%', SEMAFORO[g.semaforos.linhas][1]),
      kpi('Peças divergentes por 1.000 (média diária)', dec(g.pecasPorMil), int(g.pecasDivergentes) + ' de ' + int(g.pecas) + ' peças no total do período · meta ' + dec(g.metaPecasPorMil) + ' por 1.000', SEMAFORO[g.semaforos.pecas][1]),
      kpi('Acurácia (média diária)', pct(g.acuracia, 2), 'Pedidos perfeitos: ' + pct(g.pedidosPerfeitosPct)),
      kpi('Ocorrências de erro por 100 pedidos', dec(g.errosPor100Pedidos), g.erros + (g.erros === 1 ? ' ocorrência' : ' ocorrências') + ' em ' + g.linhasComErro + (g.linhasComErro === 1 ? ' linha' : ' linhas') + ' de ' + g.pedidosComErro + (g.pedidosComErro === 1 ? ' pedido' : ' pedidos')),
      kpi('Índice de qualidade', g.indiceQualidade == null ? '—' : dec(g.indiceQualidade, 1), g.icIndice ? '[' + dec(g.icIndice.lo, 1) + '–' + dec(g.icIndice.hi, 1) + '] · pesos ' + d.config.pesos.pedidos + '/' + d.config.pesos.linhas + '/' + d.config.pesos.pecas + ' (pedidos/linhas/peças) · meta ' + dec(g.metaIndiceQualidade, 2) : 'Meta ' + dec(g.metaIndiceQualidade, 2), sm[1]),
      h('div', { class: 'er-kpi ' + sm[1] }, h('span', { class: 'rot', text: 'Situação frente à meta (índice composto)' }), h('div', null, C.selo(sm[0], sm[1])), h('small', { text: g.semaforo === 'insuficiente' ? 'Menos de ' + g.amostraMinima + ' pedidos conferidos.' : g.conclusivo ? 'Confirmado: o intervalo inteiro está acima da meta.' : g.semaforo === 'verde' ? 'Índice de qualidade igual ou acima de ' + dec(g.metaIndiceQualidade, 2) + ' (meta composta).' : 'A margem de erro ainda alcança a meta; acompanhe a tendência.' }))));
    return h('section', { class: 'card', style: 'display:grid;gap:14px', 'aria-label': 'Resumo do período' }, h('div', { class: 'card-titulo' }, h('h3', { text: 'Resumo · ' + dataBr(d.periodo.de) + ' a ' + dataBr(d.periodo.ate) }), g.tendencia ? C.selo('Tendência (30 dias): ' + TEND[g.tendencia.direcao][0], TEND[g.tendencia.direcao][1]) : null), partes);
  }
  const td = (rot, conteudo, cls) => h('td', { 'data-rotulo': rot, class: cls || null }, conteudo);
  function tabelaRanking(d) {
    const linhas = d.separadores.map((s) => {
      const sm = SEMAFORO[s.semaforo], t = s.tendencia ? TEND[s.tendencia.direcao] : TEND.sem_base;
      return h('tr', { class: s.posicao ? null : 'fraca' },
        td('Posição', s.posicao ? String(s.posicao) + 'º' : '—', 'num'),
        td('Separador', h('button', { class: 'nome', type: 'button', title: 'Filtrar por este separador', onclick: () => { est.painel.f.separador = s.chave === '' ? '__sem__' : s.chave; carregarPainel(); }, text: s.nome })),
        td('Pedidos conferidos', int(s.pedidos), 'num'),
        td('Pedidos com erro', int(s.pedidosComErro), 'num'),
        td('Taxa de pedidos', h('span', null, pct(s.taxaPedidos), h('span', { class: 'ic', text: faixa(s.icPedidos) })), 'num'),
        td('Taxa de linhas', h('span', null, pct(s.taxaLinhas, 2), h('span', { class: 'ic', text: s.linhasComErro + ' de ' + s.linhas })), 'num'),
        td('Peças por 1.000', dec(s.pecasPorMil), 'num'),
        td('Índice', h('span', null, s.indiceQualidade == null ? '—' : dec(s.indiceQualidade, 1), h('span', { class: 'ic', text: s.icIndice ? '[' + dec(s.icIndice.lo, 1) + '–' + dec(s.icIndice.hi, 1) + ']' : '' })), 'num'),
        td('Situação', h('span', { title: s.motivoSemRank || '' }, C.selo(sm[0], sm[1]))),
        td('Tendência', C.selo(t[0], t[1], true)));
    });
    return h('section', { class: 'card', 'aria-label': 'Ranking de separadores' },
      h('div', { class: 'card-titulo' }, h('h3', { text: 'Ranking de separadores' }), h('span', { class: 'mudo peq', text: 'Ordenado pelo índice de qualidade; só entra quem tem ' + d.config.amostraMinima + ' pedidos conferidos ou mais.' })),
      d.separadores.length ? h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes' }, h('thead', null, h('tr', null, ['Posição', 'Separador', 'Pedidos', 'Com erro', 'Taxa de pedidos [IC 95%]', 'Taxa de linhas', 'Peças / 1.000', 'Índice [IC 95%]', 'Situação', 'Tendência'].map((x, i) => h('th', { class: [0, 2, 3, 4, 5, 6, 7].includes(i) ? 'num' : null, text: x })))), h('tbody', null, linhas)))
        : C.vazio('busca', 'Nenhum pedido conferido no período', 'Ajuste o período ou os filtros.'),
      h('p', { class: 'er-nota', style: 'margin-top:10px', text: 'O erro é atribuído a quem separou a linha no SC9. IC 95% = intervalo de confiança de Wilson: quanto menos pedidos, mais largo. Linhas sem separador no SC9 ficam em "Sem separador" e fora do ranking.' }));
  }
  function tabelaConferentes(d) {
    return h('section', { class: 'card', 'aria-label': 'Conferentes' }, h('h3', { text: 'Conferentes' }), h('p', { class: 'er-nota', text: 'Volume conferido e erros encontrados por quem conferiu (não é uma nota de qualidade da pessoa).' }),
      d.conferentes.length ? h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes' }, h('thead', null, h('tr', null, ['Conferente', 'Pedidos conferidos', 'Com erro', 'Linhas', 'Peças', 'Erros encontrados', 'Pedidos com erro'].map((x, i) => h('th', { class: i ? 'num' : null, text: x })))),
        h('tbody', null, d.conferentes.map((c) => h('tr', null, td('Conferente', c.nome), td('Pedidos conferidos', int(c.pedidos), 'num'), td('Com erro', int(c.pedidosComErro), 'num'), td('Linhas', int(c.linhas), 'num'), td('Peças', int(c.pecas), 'num'), td('Erros encontrados', int(c.errosEncontrados), 'num'), td('Pedidos com erro', pct(c.taxaPedidos), 'num')))))) : h('p', { class: 'mudo', text: 'Nenhum pedido conferido no período.' }));
  }
  function listaBarras(titulo, itens, rotuloColuna, mostrarDesc) {
    const max = Math.max(1, ...itens.map((x) => x.erros));
    return h('section', { class: 'card', 'aria-label': titulo }, h('h3', { text: titulo }),
      itens.length ? h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela' }, h('thead', null, h('tr', null, [rotuloColuna, 'Erros', '', '% acumulado'].map((x, i) => h('th', { class: i === 1 || i === 3 ? 'num' : null, text: x })))),
        h('tbody', null, itens.map((x) => h('tr', null, h('td', null, h('b', { text: x.nome }), mostrarDesc && x.descricao ? h('span', { class: 'ic', text: x.descricao }) : null), h('td', { class: 'num', text: int(x.erros) + ' (' + pct(x.pct, 0) + ')' }), h('td', null, h('div', { class: 'er-barra verm', 'aria-hidden': 'true' }, h('i', { style: 'width:' + Math.round((x.erros / max) * 100) + '%' }))), h('td', { class: 'num', text: pct(x.acumulado, 0) })))))) : h('p', { class: 'mudo', text: 'Sem erros registrados no período.' }));
  }
  function cartaoPeriodos(d) {
    const modo = est.painel.periodo, linhas = (modo === 'dia' ? d.porDia : modo === 'semana' ? d.porSemana : d.porMes);
    const rot = (p) => (modo === 'mes' ? p.slice(5, 7) + '/' + p.slice(0, 4) : modo === 'semana' ? 'Semana de ' + dataBr(p).slice(0, 5) : dataBr(p));
    const max = Math.max(0.0001, ...linhas.map((x) => x.taxaPedidos || 0));
    return h('section', { class: 'card', 'aria-label': 'Evolução' },
      h('div', { class: 'card-titulo' }, h('h3', { text: 'Evolução no período' }), h('div', { class: 'er-atalhos' }, [['dia', 'Por dia'], ['semana', 'Por semana'], ['mes', 'Por mês']].map(([k, t]) => h('button', { class: 'btn peq' + (modo === k ? ' primario' : ''), type: 'button', 'aria-pressed': modo === k ? 'true' : 'false', onclick: () => { est.painel.periodo = k; desenhar(); }, text: t })))),
      linhas.length ? h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes' }, h('thead', null, h('tr', null, ['Período', 'Pedidos', 'Com erro', 'Taxa de pedidos', '', 'Taxa de linhas', 'Peças por 1.000'].map((x, i) => h('th', { class: i && i !== 4 ? 'num' : null, text: x })))),
        h('tbody', null, linhas.map((x) => h('tr', { class: x.amostraPequena ? 'fraca' : null }, td('Período', rot(x.periodo)), td('Pedidos', int(x.pedidos), 'num'), td('Com erro', int(x.pedidosComErro), 'num'), td('Taxa de pedidos', pct(x.taxaPedidos), 'num'), h('td', null, h('div', { class: 'er-barra verm', 'aria-hidden': 'true' }, h('i', { style: 'width:' + Math.round(((x.taxaPedidos || 0) / max) * 100) + '%' }))), td('Taxa de linhas', pct(x.taxaLinhas, 2), 'num'), td('Peças por 1.000', dec(x.pecasPorMil), 'num')))))) : h('p', { class: 'mudo', text: 'Sem conferências no período.' }),
      h('p', { class: 'er-nota', style: 'margin-top:8px', text: 'Períodos com poucos pedidos aparecem em cinza: a taxa oscila muito e não deve ser comparada.' }));
  }
  function listaPedidosComErro() {
    const l = est.painel.lista; if (!l) return null;
    return h('section', { class: 'card', 'aria-label': 'Pedidos com erro' },
      h('div', { class: 'card-titulo' }, h('h3', { text: 'Pedidos com erro' }), h('span', { class: 'mudo peq', text: l.total + (l.total === 1 ? ' pedido' : ' pedidos') + (l.total > l.itens.length ? ' (mostrando os ' + l.itens.length + ' mais recentes)' : '') })),
      l.itens.length ? h('div', { class: 'er-lista-erros' }, l.itens.map((p) => {
        const det = h('details', { class: 'er-pedido-erro' },
          h('summary', null, h('b', { class: 'ped', text: p.pedido }), h('span', { text: dataBr(p.dia) + ' · ' + p.cliente }), C.selo(p.erros.length + (p.erros.length === 1 ? ' ocorrência' : ' ocorrências') + ' em ' + new Set(p.erros.map((e) => e.n)).size + (new Set(p.erros.map((e) => e.n)).size === 1 ? ' linha' : ' linhas'), 'vermelho'), h('span', { class: 'mudo peq', text: 'Separador: ' + p.separadores.join(', ') + ' · Conferido por ' + p.conferente + (p.ajustes ? ' · ' + p.ajustes + ' ajuste(s)' : '') })),
          h('div', { class: 'corpo' },
            h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes' }, h('thead', null, h('tr', null, ['Linha', 'Produto', 'Lote', 'Tipo do erro', 'Peças', 'Separador', 'Observação'].map((x, i) => h('th', { class: i === 4 ? 'num' : null, text: x })))),
              h('tbody', null, p.erros.map((e) => h('tr', null, td('Linha', String(e.n)), td('Produto', e.produto + (e.descricao ? ' · ' + e.descricao : '')), td('Lote', e.lote || '—'), td('Tipo do erro', e.tipoNome), td('Peças', int(e.qt), 'num'), td('Separador', e.separador), td('Observação', e.obs || '—')))))),
            h('p', { class: 'er-nota', text: p.linhas + ' linhas · ' + int(p.pecas) + ' peças no pedido.' }),
            blocoHistorico(p.pedido, false)));
        return det;
      })) : C.vazio('okCirculo', 'Nenhum pedido com erro no período', ''));
  }

  /* ---------- comparativo (admin): tudo lado a lado, sobre TODOS os pedidos conferidos no SC9 ---------- */
  const DIMS = [['separador', 'Por separador'], ['conferente', 'Por conferente'], ['dia', 'Por dia'], ['semana', 'Por semana'], ['mes', 'Por mês']];
  const ORDENS = [['posicao', 'Posição (índice)'], ['erros', 'Mais pedidos com erro'], ['taxa', 'Maior taxa de erro'], ['pedidos', 'Mais pedidos']];
  const dataHoraBr = (iso) => (iso ? C.dataHora(iso) : '');
  const rotPeriodo = (dim, k) => (dim === 'mes' ? k.slice(5, 7) + '/' + k.slice(0, 4) : dim === 'semana' ? 'Semana de ' + dataBr(k).slice(0, 5) : dataBr(k));
  function cabecalhoPeriodo(d) {
    const sc = d.sc9 || {};
    return h('section', { class: 'card er-periodo', 'aria-label': 'Período e base usados' },
      h('div', { class: 'er-fatos' },
        fato('Período analisado', dataBr(d.periodo.de) + ' a ' + dataBr(d.periodo.ate)),
        fato('SC9 carregado em', dataHoraBr(sc.cargaEm) || 'sem base carregada'),
        fato('Conferências no SC9 de', sc.primeiroDia ? dataBr(sc.primeiroDia) + ' a ' + dataBr(sc.ultimoDia) : '—'),
        fato('Pedidos na base', int(sc.pedidos))),
      h('p', { class: 'er-nota', style: 'margin-top:8px', text: 'Pedido conferido = pedido com conferência concluída no SC9 (ou com saída p/ Expedição registrada), sem bloqueio de crédito/estoque. Todos eles entram na conta, tenham ou não erro lançado. Só se lança erro; pedido sem erro segue para a Saída p/ Expedição.' }));
  }
  function cartoesTopo(d) {
    const g = d.geral, sm = SEMAFORO[g.semaforo];
    return h('div', { class: 'er-kpis', 'aria-label': 'Resumo do período' },
      kpi('Pedidos conferidos no período (SC9)', int(g.pedidos), int(g.linhas) + ' linhas · ' + int(g.pecas) + ' peças'),
      kpi('Total do período: pedidos com erro', int(g.pedidosComErro), int(g.erros) + (g.erros === 1 ? ' ocorrência' : ' ocorrências') + ' em ' + int(g.linhasComErro) + (g.linhasComErro === 1 ? ' linha' : ' linhas') + ' · informação secundária' + (g.total ? ' (' + pct(g.total.taxaPedidos) + ' no agregado)' : '')),
      kpi('Média diária de pedidos com erro', pct(g.taxaPedidos), (g.diaInfo ? 'média de ' + g.diaInfo.dias + (g.diaInfo.dias === 1 ? ' dia' : ' dias') + (g.mediaDosSeparadores ? ' · média dos ' + g.mediaDosSeparadores.separadores + ' separadores: ' + pct(g.mediaDosSeparadores.taxaPedidos) : '') + ' · ' : '') + (g.icPedidos ? 'entre ' + pct(g.icPedidos.lo) + ' e ' + pct(g.icPedidos.hi) + ' · ' : '') + 'meta ' + dec(g.metaPedidos) + '%', SEMAFORO[g.semaforos.pedidos][1]),
      kpi('Média por dia', g.mediaPedidosDia == null ? '—' : dec(g.mediaPedidosDia, 1) + ' pedidos', g.diasTrabalhados == null ? '' : (g.mediaErrosDia == null ? '' : dec(g.mediaErrosDia, 2) + ' erros por dia · ') + g.diasTrabalhados + (g.diasTrabalhados === 1 ? ' dia' : ' dias') + ' com conferência'));
  }
  const dimLinhas = (d, dim) => (d.comparativo ? d.comparativo[dim === 'separador' ? 'separadores' : dim === 'conferente' ? 'conferentes' : dim] : []) || [];
  function barraComparativa(x, eq, meta, escala) {
    const w = (v) => Math.min(100, Math.round(((v || 0) / escala) * 1000) / 10);
    return h('div', { class: 'er-comp-barra ' + (x.amostraPequena ? 'cinza' : SEMAFORO[x.semaforo][1]), role: 'img', 'aria-label': 'Taxa ' + pct(x.taxaPedidos) + '; meta ' + dec(meta) + '%; média da equipe ' + pct(eq) },
      h('i', { style: 'width:' + w(x.taxaPedidos) + '%' }),
      h('span', { class: 'marca meta', style: 'left:' + w(meta / 100) + '%', title: 'Meta ' + dec(meta) + '%' }),
      h('span', { class: 'marca media', style: 'left:' + w(eq) + '%', title: 'Média da equipe ' + pct(eq) }));
  }
  function tabelaComparativa(d) {
    const cp = est.painel.comp, eq = d.comparativo.equipe, tipoNome = cp.dim === 'separador' ? 'Separador' : cp.dim === 'conferente' ? 'Conferente' : 'Período';
    const lista = K.ordenarComparativo(dimLinhas(d, cp.dim), cp.ordem, cp.dim), meta = d.config.metaPedidos;
    const escala = Math.max(0.0001, meta / 100 * 2, eq.taxaPedidos || 0, ...lista.filter((x) => !x.amostraPequena).map((x) => x.taxaPedidos || 0));
    const periodo = ['dia', 'semana', 'mes'].includes(cp.dim);
    const cab = [tipoNome, 'Pedidos conferidos (SC9)', 'Pedidos com erro', 'Média diária de pedidos com erro', 'Linhas conferidas', 'Linhas com erro', 'Taxa de linhas', 'Peças conferidas', 'Peças divergentes por 1.000', 'Acurácia', 'Índice', 'Semáforo', 'Diferença p/ média da equipe (p.p.)', 'Posição'];
    const cabCurto = [tipoNome, 'Pedidos conferidos', 'Com erro', 'Média diária de pedidos', 'Linhas', 'Linhas com erro', 'Taxa de linhas', 'Peças', 'Peças div. /1.000', 'Acurácia', 'Índice', 'Semáforo', 'Dif. p/ equipe (p.p.)', 'Posição'];
    const SEMC = { verde: ['Na meta', 'verde'], amarelo: ['Atenção', 'amarelo'], vermelho: ['Acima', 'vermelho'], insuficiente: ['Pequena', 'cinza'] };
    const linhas = lista.map((x) => {
      const sm = x.amostraPequena ? SEMC.insuficiente : SEMC[x.semaforo];
      const nomeCel = periodo ? rotPeriodo(cp.dim, x.chave) : x.nome;
      return [h('tr', { class: x.amostraPequena ? 'fraca' : null },
        td(tipoNome, h('b', { text: nomeCel }), 'nome-comp'),
        td('Pedidos conferidos (SC9)', int(x.pedidos), 'num'), td('Pedidos com erro', int(x.pedidosComErro), 'num'),
        td('Média diária de pedidos com erro', h('span', null, pct(x.taxaPedidos), h('span', { class: 'ic', text: x.intervalo }), x.diaInfo ? h('span', { class: 'ic', text: x.diaInfo.dias + (x.diaInfo.dias === 1 ? ' dia' : ' dias') + (x.diaInfo.diasBaixaAmostra ? ' (' + x.diaInfo.diasBaixaAmostra + ' de baixa amostra)' : '') + (x.diaInfo.piorDia && x.diaInfo.dias > 1 ? ' · pior dia ' + dataBr(x.diaInfo.piorDia.dia).slice(0, 5) + ': ' + pct(x.diaInfo.piorDia.taxaPedidos) : '') }) : null, x.total && x.diaInfo && x.diaInfo.dias > 1 ? h('span', { class: 'ic', text: 'total do período: ' + pct(x.total.taxaPedidos) }) : null), 'num'),
        td('Linhas conferidas', int(x.linhas), 'num'), td('Linhas com erro', int(x.linhasComErro), 'num'), td('Taxa de linhas', pct(x.taxaLinhas, 2), 'num'),
        td('Peças conferidas', int(x.pecas), 'num'), td('Peças divergentes por 1.000', dec(x.pecasPorMil), 'num'), td('Acurácia', pct(x.acuracia, 2), 'num'),
        td('Índice', x.indiceQualidade == null ? '—' : dec(x.indiceQualidade, 1), 'num'),
        td('Semáforo', h('span', { title: x.amostraPequena ? 'Amostra pequena: não concluir' : SEMAFORO[x.semaforo][0] }, C.selo(sm[0], sm[1]))),
        td('Diferença p/ média da equipe (p.p.)', x.difEquipePP == null ? '—' : (x.difEquipePP > 0 ? '+' : '') + dec(x.difEquipePP, 1).replace('-', '−'), 'num'),
        td('Posição', x.posicao ? x.posicao + 'º' : '—', 'num')),
      h('tr', { class: 'er-leitura' + (x.amostraPequena ? ' fraca' : '') },
        h('td', { colspan: '9' }, h('span', { class: 'rot', text: 'Leitura: ' }), x.leitura, x.motivoSemRank && !x.amostraPequena ? ' ' + x.motivoSemRank : ''),
        h('td', { colspan: '5', 'data-rotulo': 'Taxa x meta x média da equipe' }, barraComparativa(x, eq.taxaPedidos, meta, escala)))];
    });
    return h('section', { class: 'card', 'aria-label': 'Comparativo' },
      h('div', { class: 'card-titulo' }, h('h3', { text: 'Comparativo lado a lado' }), h('span', { class: 'mudo peq', text: 'Todos os pedidos conferidos no SC9 entram na conta; erro lançado é o numerador.' })),
      h('div', { class: 'er-atalhos', role: 'group', 'aria-label': 'Agrupar por' }, DIMS.map(([k, t]) => h('button', { class: 'btn peq' + (cp.dim === k ? ' primario' : ''), type: 'button', 'aria-pressed': cp.dim === k ? 'true' : 'false', onclick: () => { cp.dim = k; if (['dia', 'semana', 'mes'].includes(k)) cp.ordem = 'posicao'; desenhar(); }, text: t }))),
      periodo ? null : h('div', { class: 'er-atalhos', style: 'margin-top:8px', role: 'group', 'aria-label': 'Ordenar por' }, h('span', { class: 'mudo peq', text: 'Ordenar: ' }), ORDENS.map(([k, t]) => h('button', { class: 'btn peq' + (cp.ordem === k ? ' primario' : ''), type: 'button', 'aria-pressed': cp.ordem === k ? 'true' : 'false', onclick: () => { cp.ordem = k; desenhar(); }, text: t }))),
      h('div', { class: 'er-comp-eq' }, h('b', { text: 'Média da equipe: ' }), pct(d.geral.taxaPedidos) + ' de pedidos com erro (média das taxas diárias' + (eq.mediaDosSeparadores ? '; média das médias dos separadores: ' + pct(eq.mediaDosSeparadores.taxaPedidos) : '') + '; total do período: ' + int(eq.pedidosComErro) + ' de ' + int(eq.pedidos) + ') · meta ' + dec(meta) + '% · ', h('span', { class: 'leg meta', text: 'traço azul = meta' }), ' ', h('span', { class: 'leg media', text: 'traço preto = média da equipe' })),
      cp.dim === 'conferente' ? h('p', { class: 'er-nota', style: 'margin-top:8px', text: 'Por conferente: o erro é de quem separou. Aqui aparece em quantos pedidos conferidos por essa pessoa houve erro lançado; não é nota de qualidade do conferente.' }) : null,
      lista.length ? h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes er-comp' }, h('thead', null, h('tr', null, cab.map((x, i) => h('th', { class: i && i !== 11 ? 'num' : null, title: x, text: cabCurto[i] })))), h('tbody', null, [].concat(...linhas))))
        : C.vazio('busca', 'Nenhum pedido conferido no período', 'Confira o período e a data de carga do SC9 acima.'),
      h('p', { class: 'er-nota', style: 'margin-top:10px', text: 'Como ler: a taxa de cada dia é pedidos com erro ÷ pedidos que o separador separou naquele dia (e foram conferidos no SC9); a média é a das taxas diárias, e "total do período" é só o agregado, informação secundária. "Entre x% e y%" é a margem de erro (Wilson 95%): quanto menos pedidos, mais larga. Quem tem menos de ' + d.config.amostraMinima + ' pedidos aparece em cinza, depois dos demais, e não entra na posição: não conclua nada sobre ele. Diferença p/ a média da equipe = taxa da pessoa menos a taxa geral, em pontos percentuais (negativo = melhor que a média). O erro é de quem separou a linha no SC9.' }));
  }
  /* ---------- regra de contagem e dia a dia ---------- */
  function cartaoRegra(d) {
    const dl = (a, b) => [h('dt', { text: a }), h('dd', { text: b })];
    return h('section', { class: 'card er-regra', 'aria-label': 'Como contamos' },
      h('details', null, h('summary', null, h('b', { text: 'Como contamos: ocorrências × linhas × pedidos × dias' })),
        h('dl', null,
          ...dl('Ocorrência', 'cada erro lançado. Um item pode ter várias (ex.: lote errado + quantidade a menos) e um pedido pode ter várias, até ' + K.LIMITES.errosPorPedido + '. Pareto e tipos de erro contam ocorrências.'),
          ...dl('Linha com erro', 'linha distinta do pedido com 1 ou mais ocorrências. Duas ocorrências na mesma linha contam 1 linha (e 2 ocorrências). Lotes diferentes do mesmo produto são linhas diferentes.'),
          ...dl('Pedido com erro', 'pedido distinto com 1 ou mais ocorrências. Vários erros no mesmo pedido contam 1 pedido.'),
          ...dl('Peças divergentes', 'somam todas as ocorrências. Na taxa, as peças de uma linha nunca passam das peças da linha (a taxa não passa de 100%); o total sem esse limite aparece no Excel.'),
          ...dl('Dia da conta', 'o erro e a produção contam no dia em que o separador separou (fim do pick no SC9), mesmo que a conferência seja no dia seguinte. Sem o fim do pick, vale o dia da conferência (aparece em "Qualidade do dado").'),
          ...dl('Taxa de cada dia', 'ocorrências, linhas e pedidos com erro do dia ÷ o que o separador separou naquele dia (e foi conferido).'),
          ...dl('Média de erro', 'média das taxas diárias dos dias em que houve produção (cada dia pesa igual; dia sem produção não entra). O total do período aparece só como informação secundária. Dia com menos de ' + (d.config.diaBaixaAmostra || 10) + ' pedidos do separador é "dia de baixa amostra": entra na média com aviso, a não ser que você marque "ignorar".'))));
  }
  const dsem = (x) => (x.baixaAmostra ? ['Baixa amostra', 'cinza'] : SEMAFORO[x.semaforo] || SEMAFORO.insuficiente);
  function cartaoDiaADia(d) {
    const escolhido = est.painel.diaSel, eq = d.comparativo.equipe;
    const seps = d.comparativo.separadores.filter((x) => x.porDia && x.porDia.length);
    const alvo = escolhido ? seps.find((x) => x.chave === escolhido) || null : null;
    const dados = alvo || Object.assign({}, eq, { nome: 'Equipe (todos os separadores no dia)', taxaPedidos: d.geral.taxaPedidos, diaInfo: d.geral.diaInfo, total: d.geral.total, semaforo: d.geral.semaforo, amostraPequena: d.geral.amostraPequena, pedidosComErro: d.geral.pedidosComErro, pedidos: d.geral.pedidos });
    const dias = (dados.porDia || []).slice().reverse(), di = dados.diaInfo, meta = d.config.metaPedidos;
    const max = Math.max(0.0001, meta / 100 * 2, ...dias.map((x) => x.taxaPedidos || 0));
    const sm = dados.amostraPequena ? SEMAFORO.insuficiente : SEMAFORO[dados.semaforo];
    const resumo = di ? h('div', { class: 'er-kpis' },
      kpi('Média diária de pedidos com erro', pct(dados.taxaPedidos), 'média de ' + di.dias + (di.dias === 1 ? ' dia' : ' dias') + ' com produção · meta ' + dec(meta) + '%', sm[1]),
      kpi('Mediana dos dias', pct(di.medianaTaxaPedidos), di.piorDia ? 'Pior dia: ' + dataBr(di.piorDia.dia) + ' · ' + pct(di.piorDia.taxaPedidos) + ' (' + di.piorDia.pedidosComErro + ' de ' + di.piorDia.pedidos + ')' : ''),
      kpi('Dias de baixa amostra', int(di.diasBaixaAmostra), di.ignorouBaixa ? di.diasIgnorados + ' fora da média (você marcou ignorar)' : 'entram na média com aviso (menos de ' + di.baixaAmostraMinima + ' pedidos no dia)', di.diasBaixaAmostra ? 'amarelo' : null),
      kpi('Total do período (secundário)', dados.total ? dados.total.pedidosComErro + ' de ' + dados.total.pedidos : '—', dados.total ? 'agregado de todos os dias: ' + pct(dados.total.taxaPedidos) + ' de pedidos · ' + dados.total.ocorrencias + (dados.total.ocorrencias === 1 ? ' ocorrência' : ' ocorrências') : '')) : null;
    return h('section', { class: 'card er-diario', 'aria-label': 'Dia a dia' },
      h('div', { class: 'card-titulo' }, h('h3', { text: 'Dia a dia · ' + dados.nome }), h('div', null, sel('f-dia', 'Quem', escolhido, [['', 'Equipe (todos no dia)']].concat(seps.filter((x) => x.chave !== '').map((x) => [x.chave, x.nome])), (v) => { est.painel.diaSel = v; desenhar(); }))),
      h('p', { class: 'er-nota', text: 'Cada linha é um dia em que houve separação. A taxa do dia é o que foi lançado naquele dia de separação ÷ o que foi separado e conferido naquele dia. O resumo acima é a média dos dias, não o total do período.' }),
      resumo,
      dias.length ? h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes', 'aria-label': 'Dia a dia de ' + dados.nome },
        h('thead', null, h('tr', null, ['Dia', 'Separou (pedidos)', 'Linhas', 'Peças', 'Ocorrências', 'Pedidos com erro', 'Taxa do dia', '', 'Semáforo'].map((x, i) => h('th', { class: i && i !== 7 && i !== 8 ? 'num' : null, text: x })))),
        h('tbody', null, dias.map((x) => { const m = dsem(x); return h('tr', { class: x.baixaAmostra ? 'baixa' : null },
          td('Dia', h('span', null, dataBr(x.dia), x.baixaAmostra ? h('span', { class: 'rotulo-baixa', text: 'dia de baixa amostra' }) : null)), td('Separou (pedidos)', int(x.pedidos), 'num'), td('Linhas', int(x.linhas), 'num'), td('Peças', int(x.pecas), 'num'), td('Ocorrências', int(x.erros), 'num'),
          td('Pedidos com erro', int(x.pedidosComErro), 'num'), td('Taxa do dia', h('span', null, pct(x.taxaPedidos), x.icPedidos ? h('span', { class: 'ic', text: faixa(x.icPedidos) }) : null), 'num'),
          h('td', null, h('div', { class: 'er-barra verm', 'aria-hidden': 'true' }, h('i', { style: 'width:' + Math.round(((x.taxaPedidos || 0) / max) * 100) + '%' }))), td('Semáforo', C.selo(m[0], m[1], true))); })))) : h('p', { class: 'mudo', text: 'Nenhum dia com produção conferida no período.' }),
      h('p', { class: 'er-nota', style: 'margin-top:8px', text: 'Semáforo do dia pelo índice composto (pesos ' + d.config.pesos.pedidos + '/' + d.config.pesos.linhas + '/' + d.config.pesos.pecas + '). A barra vai até o dobro da meta de pedidos (' + dec(meta) + '%). Dia de baixa amostra fica em cinza: a taxa oscila muito.' }));
  }
  function cartaoQualidadeDado(d) {
    const q = d.geral.qualidadeDado; if (!q) return null;
    const itens = [
      ['Pedidos conferidos sem separador identificado no SC9', q.conferidosSemSeparador, q.linhasSemSeparador + ' linhas sem separador (ficam em "Sem separador", fora da posição)'],
      ['Pedidos conferidos sem conferente identificado no SC9', q.conferidosSemConferente, 'viram "Conferente não identificado"'],
      ['Pedidos que entraram pela Saída p/ Expedição', q.pedidosViaSaida, 'o SC9 ainda não refletia a conferência'],
      ['Erros lançados cujo pedido não está na conta', q.errosForaDoSC9, q.pedidosComErroForaDoSC9 + (q.pedidosComErroForaDoSC9 === 1 ? ' pedido' : ' pedidos') + ' fora da taxa até o SC9 refletir'],
      ['Pedidos com bloqueio de crédito/estoque (fora de toda conta)', q.bloqueadosFora, ''],
      ['Linhas sem data de separação (fim do pick) no SC9', q.linhasSemDataSeparacao || 0, (q.pedidosSemDataSeparacao || 0) + ' pedidos: contam no dia da conferência'],
      ['Registros antigos "sem erros" (só informação)', q.registrosSemErroAntigos, 'não entram em taxa nenhuma']
    ];
    return h('section', { class: 'card', 'aria-label': 'Qualidade do dado' },
      h('div', { class: 'card-titulo' }, h('h3', { text: 'Qualidade do dado' }), q.alerta ? C.selo('Há pendências', 'amarelo') : C.selo('Sem pendências', 'verde')),
      q.semBase ? h('div', { class: 'aviso', role: 'status' }, ic('alerta'), 'Nenhuma base SC9 carregada: sem ela não há pedidos conferidos para a conta.') : null,
      h('div', { class: 'er-kpis' }, itens.map(([r, v, n]) => kpi(r, int(v), n, v && /Erros lançados|sem separador|sem data de separação/.test(r) ? 'amarelo' : null))),
      q.pendenciasTotal ? h('details', { class: 'er-pedido-erro' }, h('summary', null, h('b', { text: 'Erros lançados que ainda não entram na taxa' }), h('span', { class: 'mudo peq', text: q.pendenciasTotal + (q.pendenciasTotal === 1 ? ' pendência' : ' pendências') })),
        h('div', { class: 'corpo' }, h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes' }, h('thead', null, h('tr', null, ['Pedido', 'Dia do lançamento', 'Erros', 'Motivo'].map((x, i) => h('th', { class: i === 2 ? 'num' : null, text: x })))), h('tbody', null, q.pendencias.map((x) => h('tr', null, td('Pedido', x.pedido), td('Dia do lançamento', dataBr(x.dia)), td('Erros', int(x.erros), 'num'), td('Motivo', x.motivoTexto)))))))) : null);
  }

  function telaPainel() {
    const p = est.painel, d = p.dados, partes = [filtrosPainel(d)];
    if (p.erro) partes.push(h('div', { class: 'erro', role: 'alert' }, ic('alerta'), p.erro));
    if (p.carregando && !d) partes.push(C.esqueleto(3));
    if (d) partes.push(cabecalhoPeriodo(d), cartoesTopo(d), cartaoRegra(d), cartaoDiaADia(d), tabelaComparativa(d), cartaoGeral(d), cartaoQualidadeDado(d), h('div', { class: 'er-duas' }, listaBarras('Tipos de erro', d.tipos.itens.map((x) => Object.assign({}, x)), 'Tipo do erro', false), h('div')), h('div', { class: 'er-duas' }, listaBarras('Produtos com mais erros (Pareto)', d.pareto.produtos.itens, 'Produto', true), listaBarras('Lotes com mais erros (Pareto)', d.pareto.lotes.itens, 'Lote', false)), listaPedidosComErro());
    return partes;
  }
  const num2 = (v) => (v == null ? '' : (Math.round(v * 10000) / 100).toFixed(2).replace('.', ','));
  function exportarRanking() {
    const d = est.painel.dados; if (!d) return;
    C.baixarCsv('qualidade-separacao-' + d.periodo.de + '-a-' + d.periodo.ate + '.csv', ['Posição', 'Separador', 'Pedidos conferidos', 'Pedidos com erro', 'Taxa de pedidos com erro (%)', 'IC 95% inferior (%)', 'IC 95% superior (%)', 'Linhas conferidas', 'Linhas com erro', 'Taxa de linhas com erro (%)', 'Peças conferidas', 'Peças divergentes', 'Peças divergentes por 1.000', 'Acurácia (%)', 'Índice de qualidade', 'Situação', 'Tendência (30 dias)'],
      d.separadores.map((s) => [s.posicao || '', s.nome, s.pedidos, s.pedidosComErro, num2(s.taxaPedidos), s.icPedidos ? num2(s.icPedidos.lo) : '', s.icPedidos ? num2(s.icPedidos.hi) : '', s.linhas, s.linhasComErro, num2(s.taxaLinhas), s.pecas, s.pecasDivergentes, s.pecasPorMil == null ? '' : String(s.pecasPorMil).replace('.', ','), num2(s.acuracia), s.indiceQualidade == null ? '' : String(s.indiceQualidade).replace('.', ','), SEMAFORO[s.semaforo][0], s.tendencia ? TEND[s.tendencia.direcao][0] : '']));
  }

  function exportarComparativo() {
    const d = est.painel.dados; if (!d) return;
    const cp = est.painel.comp, nomeDim = (DIMS.find((x) => x[0] === cp.dim) || DIMS[0])[1].replace('Por ', '');
    const lista = K.ordenarComparativo(dimLinhas(d, cp.dim), cp.ordem, cp.dim), periodo = ['dia', 'semana', 'mes'].includes(cp.dim);
    const lin = lista.map((x) => [periodo ? rotPeriodo(cp.dim, x.chave) : x.nome, x.pedidos, x.pedidosComErro, num2(x.taxaPedidos), x.icPedidos ? num2(x.icPedidos.lo) : '', x.icPedidos ? num2(x.icPedidos.hi) : '', x.linhas, x.linhasComErro, num2(x.taxaLinhas), x.pecas, x.pecasDivergentes, x.pecasPorMil == null ? '' : String(x.pecasPorMil).replace('.', ','), num2(x.acuracia), x.indiceQualidade == null ? '' : String(x.indiceQualidade).replace('.', ','), x.amostraPequena ? 'Amostra pequena' : SEMAFORO[x.semaforo][0], x.difEquipePP == null ? '' : String(x.difEquipePP).replace('.', ','), x.posicao || '', x.leitura, x.diaInfo ? x.diaInfo.dias : '', x.total ? num2(x.total.taxaPedidos) : '', x.diaInfo ? num2(x.diaInfo.medianaTaxaPedidos) : '', x.diaInfo && x.diaInfo.piorDia ? dataBr(x.diaInfo.piorDia.dia) + ' (' + num2(x.diaInfo.piorDia.taxaPedidos) + '%)' : '', x.ocorrencias == null ? '' : x.ocorrencias, x.pecasDivergentesBrutas == null ? '' : String(x.pecasDivergentesBrutas).replace('.', ',')]);
    const eq = d.comparativo.equipe, sc = d.sc9 || {}, v = '';
    const como = [
      ['COMO LER', v, v, v, v, v, v, v, v, v, v, v, v, v, v, v, v, v, v, v, v, v, v, v],
      ['Período analisado: ' + dataBr(d.periodo.de) + ' a ' + dataBr(d.periodo.ate) + '. SC9 carregado em ' + dataHoraBr(sc.cargaEm) + '.'],
      ['Média da equipe: ' + pct(eq.taxaPedidos) + ' de pedidos com erro (' + eq.pedidosComErro + ' de ' + eq.pedidos + '). Meta de pedidos: ' + dec(d.config.metaPedidos) + '%. Pesos do índice (pedidos/linhas/peças): ' + d.config.pesos.pedidos + '/' + d.config.pesos.linhas + '/' + d.config.pesos.pecas + '.'],
      ['Pedidos conferidos (SC9) = todos os pedidos com conferência concluída no SC9 (ou com saída p/ Expedição), sem bloqueio de crédito/estoque. É o denominador. Só se lança erro; pedido sem lançamento conta como sem erro.'],
      ['Taxa de erro de pedidos (MÉDIA DIÁRIA) = média das taxas de cada dia; taxa do dia = pedidos com erro do dia ÷ pedidos separados e conferidos no dia (o erro conta no dia da separação). A coluna "Taxa total do período" é o agregado, informação secundária. Ocorrência = cada erro lançado; linha com erro = linha distinta; pedido com erro = pedido distinto.'],
      ['Taxa de linhas = linhas com erro ÷ linhas conferidas (também média diária). Taxa de linhas = linhas com erro ÷ linhas conferidas. Peças divergentes por 1.000 = peças divergentes ÷ peças conferidas × 1.000. Acurácia = 1 − taxa de linhas.'],
      ['IC 95% (Wilson) = margem de erro da taxa de pedidos: entre o inferior e o superior. Com poucos pedidos a faixa é larga.'],
      ['Amostra pequena = menos de ' + d.config.amostraMinima + ' pedidos conferidos: não concluir nada, fica sem posição e depois dos demais.'],
      ['Diferença para a média da equipe, em pontos percentuais: taxa da pessoa menos a taxa geral (negativo = melhor que a média). O erro é atribuído a quem separou a linha no SC9.']
    ];
    C.baixarCsv('comparativo-' + cp.dim + '-' + d.periodo.de + '-a-' + d.periodo.ate + '.csv', [nomeDim, 'Pedidos conferidos (SC9)', 'Pedidos com erro', 'Taxa de erro de pedidos (%)', 'IC 95% inferior (%)', 'IC 95% superior (%)', 'Linhas conferidas', 'Linhas com erro', 'Taxa de linhas (%)', 'Peças conferidas', 'Peças divergentes', 'Peças divergentes por 1.000', 'Acurácia (%)', 'Índice de qualidade', 'Semáforo', 'Diferença p/ média da equipe (p.p.)', 'Posição', 'Leitura', 'Dias com produção', 'Taxa total do período (%) (secundária)', 'Mediana das taxas diárias (%)', 'Pior dia', 'Ocorrências de erro', 'Peças divergentes (soma de todas as ocorrências)'], lin.concat([[]], como));
  }
  // Dia a dia por separador (e da equipe) + resumo de cada um (média diária, mediana, pior dia, total do período como informação secundária)
  function exportarDiaADia() {
    const d = est.painel.dados; if (!d) return;
    const nom = (x) => String(x == null ? '' : x).replace('.', ',');
    const grupos = [{ nome: 'EQUIPE (todos os separadores no dia)', x: Object.assign({}, d.comparativo.equipe, { taxaPedidos: d.geral.taxaPedidos, taxaLinhas: d.geral.taxaLinhas, diaInfo: d.geral.diaInfo, total: d.geral.total, porDia: d.geral.porDia }) }]
      .concat(d.comparativo.separadores.filter((x) => x.porDia).map((x) => ({ nome: x.nome, x })));
    const linhas = [];
    for (const g of grupos) {
      for (const y of (g.x.porDia || [])) linhas.push([g.nome, dataBr(y.dia), y.pedidos, y.linhas, nom(y.pecas), y.erros, y.pedidosComErro, y.linhasComErro, nom(y.pecasDivergentes), num2(y.taxaPedidos), num2(y.taxaLinhas), y.pecasPorMil == null ? '' : nom(y.pecasPorMil), (dsem(y) || [''])[0], y.baixaAmostra ? 'dia de baixa amostra' : '']);
    }
    const resumo = grupos.map((g) => { const di = g.x.diaInfo, t = g.x.total; return [g.nome, 'RESUMO', t ? t.pedidos : '', t ? t.linhas : '', t ? nom(t.pecas) : '', t ? t.ocorrencias : '', t ? t.pedidosComErro : '', t ? t.linhasComErro : '', t ? nom(t.pecasDivergentes) : '', 'média diária ' + num2(g.x.taxaPedidos) + '%', 'média diária ' + num2(g.x.taxaLinhas) + '%', '', di ? di.dias + ' dias; mediana ' + num2(di.medianaTaxaPedidos) + '%; pior dia ' + (di.piorDia ? dataBr(di.piorDia.dia) + ' (' + num2(di.piorDia.taxaPedidos) + '%)' : '—') : '', 'total do período (secundário): ' + (t ? num2(t.taxaPedidos) + '%' : '—')]; });
    C.baixarCsv('dia-a-dia-' + d.periodo.de + '-a-' + d.periodo.ate + '.csv', ['Separador', 'Dia da separação', 'Separou (pedidos)', 'Linhas', 'Peças', 'Ocorrências de erro', 'Pedidos com erro', 'Linhas com erro', 'Peças divergentes', 'Taxa de pedidos com erro do dia (%)', 'Taxa de linhas com erro do dia (%)', 'Peças divergentes por 1.000', 'Semáforo do dia', 'Observação'], linhas.concat([[]], resumo));
  }
  function exportarLista() {
    const l = est.painel.lista; if (!l) return;
    const linhas = []; for (const p of l.itens) for (const e of p.erros) linhas.push([p.pedido, dataBr(p.dia), p.cliente, p.armazens.join(', '), p.conferente, e.n, e.produto, e.descricao, e.lote, e.tipoNome, e.qt, e.separador, e.obs]);
    C.baixarCsv('pedidos-com-erro-' + est.painel.f.de + '-a-' + est.painel.f.ate + '.csv', ['Pedido', 'Dia da conferência', 'Cliente', 'Armazém', 'Conferente', 'Linha', 'Produto', 'Descrição', 'Lote', 'Tipo do erro', 'Peças divergentes', 'Separador', 'Observação'], linhas);
  }

  /* ---------- aba: metas e acessos ---------- */
  async function carregarMetas() {
    est.cfgErro = '';
    try {
      est.config = await api('/api/erros/config');
      if (est.eu.papeis.config) est.acessos = (await api('/api/erros/acessos')).usuarios;
    } catch (e) { est.cfgErro = e.message; }
    desenhar();
  }
  async function salvarConfig(valores) {
    est.cfgErro = ''; est.cfgOk = '';
    try { const r = await api('/api/erros/config', Object.assign({}, valores, { versao: est.config.config.versao })); est.cfgOk = r.semMudanca ? 'Nenhuma mudança a salvar.' : 'Configuração salva (versão ' + r.config.versao + ').'; est.config = await api('/api/erros/config'); est.painel.dados = null; }
    catch (e) { est.cfgErro = e.message; }
    desenhar();
  }
  async function alternarAcesso(usuario, quer) {
    try { await api('/api/erros/acessos', { usuario, conferente: quer }); est.acessos = (await api('/api/erros/acessos')).usuarios; C.toast(quer ? 'Acesso de conferência concedido.' : 'Acesso de conferência retirado.'); }
    catch (e) { C.toast(e.message, 'erro'); est.acessos = (await api('/api/erros/acessos').catch(() => ({ usuarios: est.acessos }))).usuarios; }
    desenhar();
  }
  function telaMetas() {
    if (!est.config && !est.cfgErro) { carregarMetas(); return [C.esqueleto(2)]; }
    const cfg = est.config && est.config.config, editar = est.config && est.config.podeEditar, partes = [];
    if (est.cfgErro) partes.push(h('div', { class: 'erro', role: 'alert' }, ic('alerta'), est.cfgErro));
    if (!cfg) return partes;
    const campo = (id, rot, v, extra, dica) => h('div', null, h('label', { class: 'rotulo', for: id, text: rot }), h('input', Object.assign({ id, class: 'entrada', type: 'number', step: 'any', inputmode: 'decimal', value: String(v), disabled: editar ? null : true }, extra || {})), dica ? h('p', { class: 'dica', text: dica }) : null);
    const form = h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); const g = (id) => root.document.getElementById(id).value; salvarConfig({ metaPedidos: g('c-meta'), metaLinhas: g('c-metal'), metaPecasPorMil: g('c-metac'), faixaAmarela: g('c-faixa'), amostraMinima: g('c-amostra'), pesos: { pedidos: g('c-p1'), linhas: g('c-p2'), pecas: g('c-p3') } }); } },
      h('div', { class: 'er-filtros' }, campo('c-meta', 'Meta: pedidos com erro (%)', cfg.metaPedidos, { min: '0.01', max: '50' }, 'Padrão 3,0%. Até a meta = verde.'), campo('c-metal', 'Meta: linhas com erro (%)', cfg.metaLinhas, { min: '0.01', max: '50' }, 'Padrão 0,5% (99,5% das linhas certas).'), campo('c-metac', 'Meta: peças divergentes (por 1.000)', cfg.metaPecasPorMil, { min: '0.01', max: '500' }, 'Padrão 1,0 por 1.000 (99,9% das peças certas).'), campo('c-faixa', 'Faixa de atenção (× a meta)', cfg.faixaAmarela, { min: '1', max: '10' }, 'Padrão 2×: entre a meta e o dobro dela = amarelo; acima = vermelho. Vale para as três metas e para o índice composto.'), campo('c-amostra', 'Amostra mínima (pedidos)', cfg.amostraMinima, { min: '1', max: '500', step: '1' }, 'Padrão 30. Abaixo disso aparece "amostra insuficiente" e a pessoa fica fora do ranking.')),
      h('div', null, h('p', { class: 'rotulo', text: 'Pesos do índice de qualidade (em %, são normalizados para somar 100)' }), h('div', { class: 'er-pesos' }, campo('c-p1', 'Taxa de pedidos com erro', cfg.pesos.pedidos), campo('c-p2', 'Taxa de linhas com erro', cfg.pesos.linhas), campo('c-p3', 'Peças divergentes', cfg.pesos.pecas))),
      editar ? h('div', null, h('button', { class: 'btn primario', type: 'submit', text: 'Salvar configuração' })) : h('p', { class: 'er-nota', text: 'Somente o administrador altera as metas, os pesos e a amostra mínima. A meta do índice composto é a média ponderada das três metas, com os pesos acima.' }),
      est.cfgOk ? h('div', { class: 'ok', role: 'status' }, ic('okCirculo'), est.cfgOk) : null);
    partes.push(h('section', { class: 'card', 'aria-label': 'Meta e pesos' }, h('div', { class: 'card-titulo' }, h('h3', { text: 'Metas, semáforo, pesos e amostra mínima' }), C.selo('Versão ' + cfg.versao, 'azul')), form));
    if (est.config.alteracoes.length) partes.push(h('section', { class: 'card', 'aria-label': 'Alterações' }, h('h3', { text: 'Histórico de alterações' }), h('ul', { class: 'er-ajustes', style: 'margin-top:10px' }, est.config.alteracoes.map((a) => h('li', null, h('b', { text: 'Versão ' + a.versao + ' · ' + a.por + ' · ' + C.dataBR(a.em) + ' às ' + C.horaBR(a.em) }), a.texto)))));
    if (est.eu.papeis.config) {
      if (root.SC9AcessosQualidade) partes.push(root.SC9AcessosQualidade.secao());
      else {
      partes.push(h('section', { class: 'card er-acessos', 'aria-label': 'Quem registra conferências' }, h('h3', { text: 'Quem registra conferências' }), h('p', { class: 'er-nota', text: 'Marque as pessoas que conferem os pedidos e vão bipar nesta aba. Cada uma entra com o próprio usuário do SC9. Quem tem o acesso "Ocorrências" vê o painel de qualidade.' }),
        est.acessos ? est.acessos.map((u) => h('label', { class: 'linha' }, h('input', { type: 'checkbox', checked: u.conferente || null, onchange: (ev) => alternarAcesso(u.usuario, ev.target.checked) }), h('span', null, h('b', { text: u.nome }), h('span', { class: 'mudo peq', text: ' · ' + u.usuario })))) : h('p', { class: 'mudo', text: 'Carregando…' })));
      }
    }
    return partes;
  }

  /* ---------- estrutura da página ---------- */
  function telaLogin(msg) {
    const l = est.login;
    return h('main', { class: 'pagina estreita' }, h('section', { class: 'card login-caixa' }, h('h2', { text: 'Entrar' }),
      h('p', { class: 'mudo peq', style: 'margin:4px 0 14px', text: msg || 'Entre com o seu usuário do SC9 para conferir pedidos.' }),
      h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); entrar(); } },
        h('div', null, h('label', { class: 'rotulo', for: 'u', text: 'Usuário' }), h('input', { id: 'u', class: 'entrada', value: l.usuario, autocomplete: 'username', oninput: (ev) => { l.usuario = ev.target.value; } })),
        h('div', null, h('label', { class: 'rotulo', for: 's', text: 'Senha' }), h('input', { id: 's', class: 'entrada', type: 'password', value: l.senha, autocomplete: 'current-password', oninput: (ev) => { l.senha = ev.target.value; } })),
        h('button', { class: 'btn primario', type: 'submit', disabled: l.entrando || null, text: l.entrando ? 'Entrando…' : 'Entrar' }),
        l.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), l.erro) : null)));
  }
  function desenhar() {
    const foco = root.document.activeElement, idFoco = foco && foco.id && foco !== inputPedido ? foco.id : '';
    const pos = foco && /^(INPUT|TEXTAREA)$/.test(foco.tagName) && foco.selectionStart != null ? foco.selectionStart : null;
    const y = root.scrollY, s = est.sessao, p = est.eu && est.eu.papeis;
    const abas = [];
    if (p && p.registrar) abas.push(['conferir', 'Conferir pedido']);
    if (p && p.painel) abas.push(['painel', 'Qualidade da separação']);
    if (p && p.painel && root.SC9DesempenhoUI) abas.push(['desempenho', 'Desempenho por separador']);
    if (p && (p.painel || p.config)) abas.push(['metas', 'Metas e acessos']);
    const topo = h('header', { class: 'topo' }, h('div', { class: 'topo-in' }, C.marca('Conferência de erros'),
      h('div', { class: 'topo-lado' }, s && s.authed ? [h('a', { class: 'btn peq', href: '/' }, ic('painel'), h('span', { text: 'SC9 Control' })), h('span', { class: 'mudo peq', text: s.nome || 'Conta' }), h('button', { class: 'btn peq', type: 'button', onclick: sair }, ic('sair'), 'Sair')] : null)));
    let corpo;
    if (!s) corpo = h('main', { class: 'pagina' }, C.esqueleto(3));
    else if (!s.authed) corpo = telaLogin();
    else if (!p) corpo = telaLogin('Seu usuário não tem acesso a esta área. Peça ao administrador para liberar a conferência de erros, ou entre com outro usuário.');
    else {
      if (!abas.some(([k]) => k === est.aba)) est.aba = abas[0] ? abas[0][0] : 'metas';
      const conteudo = est.aba === 'conferir' ? telaConferir() : est.aba === 'painel' ? telaPainel() : est.aba === 'desempenho' ? root.SC9DesempenhoUI.tela({ api, desenhar }) : telaMetas();
      corpo = h('main', { class: 'pagina' }, abas.length > 1 ? h('nav', { class: 'er-abas', 'aria-label': 'Áreas' }, abas.map(([k, t]) => h('button', { type: 'button', 'aria-current': est.aba === k ? 'page' : null, onclick: () => { est.aba = k; if (k === 'painel' && !est.painel.dados) carregarPainel(); if (k === 'metas') { est.config = null; est.cfgOk = ''; } desenhar(); }, text: t }))) : null,
        h('h1', { class: 'sr', text: abas.find(([k]) => k === est.aba)[1] }), conteudo);
    }
    $raiz.replaceChildren(topo, corpo);
    root.scrollTo(0, y);
    if (est.aba === 'conferir' && p && p.registrar && inputPedido && inputPedido.isConnected && !root.document.querySelector('dialog[open]') && (!idFoco || est.concluido || !est.vista)) inputPedido.focus({ preventScroll: true });
    else if (idFoco) { const e = root.document.getElementById(idFoco); if (e && e.focus) { e.focus({ preventScroll: true }); if (pos != null && e.setSelectionRange && e.type !== 'date' && e.type !== 'number') { try { e.setSelectionRange(pos, pos); } catch (x) { /* tipo sem seleção */ } } } }
  }
  root.setTimeout(async () => { await carregarSessao(); if (est.eu) abaInicial(); desenhar(); }, 0);
  root.ErrosUI = { est, buscar, desenhar, focar: () => { if (est.aba === 'conferir' && inputPedido && inputPedido.isConnected) inputPedido.focus({ preventScroll: true }); } }; // usado só nos testes de tela
})(window);
