/* Central de Pedidos · área das vendedoras (link com código, sem senha): acompanhar pedido (estilo rastreio de encomendas),
 * solicitar prioridade e acompanhar as próprias solicitações. JavaScript puro; tudo do servidor entra como textContent. */
(function (root) {
  'use strict';
  const C = root.Central, h = C.h, ic = C.icone;
  const chaveLink = new URLSearchParams(root.location.search).get('k') || '';
  const $raiz = root.document.getElementById('raiz');
  const LS = { vistos: 'sc9v_vistos', recentes: 'sc9v_recentes', meus: 'sc9v_meus', nome: 'sc9v_nome', sessao: 'sc9v_sessao', consultas: 'sc9v_consultas', avisos: 'sc9v_avisos', seguindo: 'sc9v_seguindo' };
  const lerLS = (k, padrao) => { try { const v = root.localStorage.getItem(k); return v ? JSON.parse(v) : padrao; } catch (e) { return padrao; } };
  const gravarLS = (k, v) => { try { root.localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sem armazenamento: segue sem lembrar */ } };
  const LIMITE_BASE_VELHA_H = 10; // carga do SC9 mais velha que isso fica em destaque

  // Primeira tela: "Acompanhar" (uma ação óbvia: digitar o pedido). Um link com ?pedido= abre direto o rastreio; ?aba=inicio abre "Pedir ajuda" e ?aba= leva aos caminhos antigos (prioridade, avisar, solicitar...).
  // A LISTA de pedidos bloqueados não aparece para as vendedoras: o bloqueio só é mostrado quando ela digita o número do pedido que quer consultar (mostra o pedido dela, não os dos outros).
  // Para religar a lista no futuro basta trocar para true aqui e definir VENDEDORAS_LISTA_BLOQUEADOS=1 no servidor.
  const LISTA_BLOQUEADOS = false;
  const ABAS_VALIDAS = ['inicio', 'rastrear', 'prioridade', 'avisar', 'solicitar', 'minhas', 'exportar', 'conta'].concat(LISTA_BLOQUEADOS ? ['bloqueados'] : []);
  function telaInicial() { const q = new URLSearchParams(root.location.search), a = q.get('aba'); return ABAS_VALIDAS.includes(a) ? a : 'rastrear'; }
  const estado = {
    tela: telaInicial(), modal: null, historico: false, comoAberto: {}, filtroMinhas: 'abertas', tipoMinhas: '', digitado: '', consulta: null, varios: null, carregando: false, erro: '', atualizadoEm: null, consultadoEm: '', semConexao: false, atualizando: false, etagPedido: { pedido: '', etag: '' },
    f: { pedido: '', nivel: '', pq: { tipo: '', data: '' }, motivo: '', observacao: '', nome: lerLS(LS.nome, ''), etapa: 'form', previa: null, buscando: false, enviando: false, erro: '', enviada: null },
    prio: null, prioErro: '', respPrio: {}, visao: 'minhas', aberta: null,
    a: { pedido: '', tipo: '', texto: '', nome: lerLS(LS.nome, ''), previa: null, buscando: false, enviando: false, erro: '', enviado: null },
    avisos: null, avisosErro: '', sub: 'todas', abertoAviso: null,
    seguindo: lerLS(LS.seguindo, []), seguindoEstado: {}, seguindoCarregando: false, // pedidos que ela acompanha NESTE aparelho: [{ pedido, cliente, visto }]
    conta: lerLS(LS.sessao, null), // { token, nome, login } quando ela entrou com o acesso opcional
    cf: { modo: 'criar', nome: '', email: '', login: '', codigo: '', codigo2: '', erro: '', enviando: false, atual: '', novo: '', erroTroca: '', okTroca: '', trocando: false }
  };

  const api = async (caminho, opcoes) => {
    const url = caminho + (caminho.includes('?') ? '&' : '?') + 'k=' + encodeURIComponent(chaveLink);
    const cab = { 'Content-Type': 'application/json', 'X-SC9-App': '1' };
    if (estado.conta && estado.conta.token) cab['X-Vend-Token'] = estado.conta.token;
    Object.assign(cab, opcoes && opcoes.cabecalhos);
    const { aoResponder, cabecalhos: _cab, ...init } = opcoes || {};
    const r = await root.fetch(url, Object.assign({ cache: 'no-store', credentials: 'omit' }, init, { headers: cab }));
    if (aoResponder) aoResponder(r);
    if (r.status === 304) return { naoMudou: true }; // resposta condicional: nada mudou, nada foi baixado
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || 'Não consegui falar com o servidor. Tente de novo em instantes.'); e.status = r.status; throw e; }
    return j;
  };
  // Anexo: o arquivo vem na resposta (com o login no cabeçalho) e é salvo pelo próprio navegador.
  async function baixarArquivo(caminho, corpo, nome) {
    const cab = { 'Content-Type': 'application/json', 'X-SC9-App': '1' };
    if (estado.conta && estado.conta.token) cab['X-Vend-Token'] = estado.conta.token;
    const r = await root.fetch(caminho + '?k=' + encodeURIComponent(chaveLink), { method: 'POST', cache: 'no-store', credentials: 'omit', headers: cab, body: corpo });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error || 'Não consegui baixar o arquivo.'); }
    const url = root.URL.createObjectURL(await r.blob()), a = h('a', { href: url, download: nome, style: 'display:none' });
    root.document.body.appendChild(a); a.click(); a.remove(); root.setTimeout(() => root.URL.revokeObjectURL(url), 4000);
  }
  const focar = (id) => root.setTimeout(() => { const x = root.document.getElementById(id); if (x && x.focus) x.focus(); }, 30);
  const hojeISO = () => C.diaSP(new Date().toISOString());
  const soNumeros = (t) => String(t || '').replace(/\D/g, '').replace(/^0+/, '');
  const idadeBaseH = () => (estado.atualizadoEm ? (Date.now() - new Date(estado.atualizadoEm).getTime()) / 36e5 : 0);

  // Registro das consultas deste aparelho (para a aba Exportar): só o que ela mesma consultou, no próprio navegador.
  function registrarConsulta(r) {
    if (!r || !r.achado) return;
    const lista = lerLS(LS.consultas, []), d = r.detalhes || {}, agora = Date.now();
    if (lista[0] && lista[0].pedido === r.pedido && agora - Date.parse(lista[0].em) < 10 * 60 * 1000) return;
    gravarLS(LS.consultas, [{ pedido: r.pedido, em: new Date(agora).toISOString(), situacao: r.resumo.texto, nivel: r.resumo.nivel, filial: d.armazem || '', cliente: d.cliente || '' }].concat(lista).slice(0, 200));
  }

  /* ---------- rastreio ---------- */
  // silencioso = atualização do pedido já aberto (automática ou botão "Atualizar"): não limpa a tela se falhar e usa resposta condicional (304).
  // Devolve { ok, status } para a atualização automática saber se deve recuar.
  async function consultar(texto, silencioso) {
    const lista = [...new Set(String(texto || '').split(/[\s,;]+/).map(soNumeros).filter((x) => x.length >= 4))].slice(0, 10);
    estado.digitado = String(texto || '').trim();
    if (!lista.length) { estado.erro = 'Digite o número do pedido (só números, no mínimo 4 dígitos).'; estado.consulta = null; estado.varios = null; desenhar(); return { ok: false, status: 0 }; }
    if (!silencioso) { estado.carregando = true; estado.erro = ''; estado.animouRes = ''; estado.semConexao = false; desenhar(); }
    let resultado = { ok: true, status: 200 };
    try {
      if (lista.length === 1) {
        const p = lista[0], condicional = silencioso && estado.consulta && estado.consulta.pedido === p && estado.etagPedido.pedido === p && estado.etagPedido.etag;
        let etagNovo = '';
        const j = await api('/api/vendedoras/pedido?pedido=' + p + (silencioso ? '&auto=1' : ''), { cabecalhos: condicional ? { 'If-None-Match': estado.etagPedido.etag } : null, aoResponder: (r) => { etagNovo = (r.headers && r.headers.get && r.headers.get('ETag')) || ''; } });
        if (!j.naoMudou) {
          estado.consulta = j; estado.varios = null; estado.atualizadoEm = j.atualizadoEm; estado.etagPedido = { pedido: p, etag: etagNovo };
          if (seguindoPedido(p)) { estado.seguindoEstado[p] = estado.consulta; if (!silencioso) marcarVisto(p); }
          if (estado.consulta.achado) { gravarLS(LS.recentes, [p].concat(lerLS(LS.recentes, []).filter((x) => x !== p)).slice(0, 8)); if (!silencioso) registrarConsulta(estado.consulta); }
          try { const u = new URL(root.location.href); u.searchParams.set('pedido', p); root.history.replaceState(null, '', u.toString()); } catch (e) { /* sem histórico */ }
        }
      } else {
        const rs = [];
        for (const p of lista) { try { const r = await api('/api/vendedoras/pedido?pedido=' + p); rs.push(r); registrarConsulta(r); } catch (e) { rs.push({ achado: false, pedido: p, erro: e.message }); } }
        estado.varios = rs; estado.consulta = null;
      }
      estado.erro = ''; estado.semConexao = false; estado.consultadoEm = new Date().toISOString();
    } catch (e) {
      resultado = { ok: false, status: e.status || 0 };
      if (silencioso && estado.consulta) estado.semConexao = true; // mantém o último resultado na tela e avisa na faixa "Sem conexão"
      else { estado.erro = e.message || 'Não consegui consultar agora. Tente de novo em instantes.'; if (!silencioso) estado.consulta = null; }
    }
    estado.carregando = false; estado.atualizando = false; desenhar();
    if (!silencioso) auto.registrar(resultado.ok, resultado.status); // consulta feita por ela também reinicia o relógio da atualização automática
    return resultado;
  }
  // Atualização automática (vendedoras-auto.js): 90 s só com a aba visível e pedido aberto; recua com falha; consulta na hora ao voltar para a aba.
  const pedidoAberto = () => estado.tela === 'rastrear' && Boolean(estado.consulta && (estado.consulta.achado || estado.consulta.bloqueio)) && !estado.carregando && !estado.varios;
  const auto = root.VendAuto ? root.VendAuto.criar({
    consultar: () => (pedidoAberto() ? consultar(estado.consulta.pedido, true) : { ok: true, status: 0 }),
    visivel: () => !root.document.hidden, temPedido: pedidoAberto, variar: (ms) => ms * (0.92 + Math.random() * 0.16)
  }) : { registrar() {}, aoVisibilidade() {}, garantir() {}, parar() {} };
  root.document.addEventListener('visibilitychange', () => auto.aoVisibilidade());
  async function atualizarAgora() {
    if (estado.atualizando || !estado.consulta) return;
    estado.atualizando = true; desenhar();
    const r = await consultar(estado.consulta.pedido, true);
    auto.registrar(r.ok, r.status);
    if (r.ok) C.toast('Andamento atualizado.');
  }
  /* ---------- acompanhar pedidos (neste aparelho): avisa o que mudou desde a última vez que ela olhou ---------- */
  // "chave" = o que, para ela, é uma mudança: etapa atual, situação geral e ocorrência (abriu, mudou de tipo, resolveu)
  const chaveDe = (r) => {
    if (!r || !r.achado) return 'fora';
    const atual = (r.etapas || []).find((e) => e.estado === 'atual');
    return [atual ? atual.cod : 'fim', r.resumo.nivel, r.ocorrencia ? (r.ocorrencia.resolvida ? 'oc-res' : 'oc-' + (r.ocorrencia.tipo || 'x')) : ''].concat(r.riscoHoje ? ['risco-' + r.riscoHoje.nivel + (r.riscoHoje.nivel !== 'perdeu' && typeof r.riscoHoje.minutos === 'number' ? '-' + Math.floor(r.riscoHoje.minutos / 5) * 5 : '')] : [], r.retirada ? ['ret-' + r.retirada.estado] : []).join('|'); // aviso de corte (com os minutos em blocos de 5, para o "faltam X min" não ficar velho) e retirada pronta também contam como "mudou"
  };
  const seguindoPedido = (p) => estado.seguindo.find((x) => x.pedido === p);
  function salvarSeguindo() { gravarLS(LS.seguindo, estado.seguindo); }
  function seguir(r) {
    if (!r || !r.achado || seguindoPedido(r.pedido)) return;
    estado.seguindo = [{ pedido: r.pedido, cliente: (r.detalhes && r.detalhes.cliente) || '', visto: chaveDe(r) }].concat(estado.seguindo).slice(0, 30);
    estado.seguindoEstado[r.pedido] = r; salvarSeguindo();
  }
  function pararDeSeguir(p) { estado.seguindo = estado.seguindo.filter((x) => x.pedido !== p); delete estado.seguindoEstado[p]; salvarSeguindo(); }
  function marcarVisto(p) { const s = seguindoPedido(p), r = estado.seguindoEstado[p]; if (s && r) { s.visto = chaveDe(r); salvarSeguindo(); } }
  const mudou = (p) => { const s = seguindoPedido(p), r = estado.seguindoEstado[p]; return Boolean(s && r && s.visto !== chaveDe(r)); };
  async function carregarSeguindo(silencioso) {
    if (!estado.seguindo.length || estado.seguindoCarregando) return;
    estado.seguindoCarregando = true;
    try {
      const j = await api('/api/vendedoras/pedidos?pedidos=' + estado.seguindo.slice(0, 30).map((s) => s.pedido).join(','));
      (j.pedidos || []).forEach((r) => { if (r && r.pedido) { estado.seguindoEstado[r.pedido] = r; if (r.atualizadoEm) estado.atualizadoEm = r.atualizadoEm; } });
    } catch (e) { /* mantém o último que tinha */ }
    estado.seguindoCarregando = false;
    if (!silencioso || ['rastrear', 'minhas'].includes(estado.tela)) desenhar();
  }
  // mini barra de progresso (uma fatia por etapa) e cor da situação: usadas nos cartões compactos
  const tomDe = (r) => 'nv-' + (r && r.achado ? r.resumo.nivel : 'andamento');
  function miniProgresso(r) {
    const et = (r && r.etapas) || [], f = et.filter((e) => e.estado === 'feita').length;
    if (!et.length) return null;
    return h('div', { class: 'mini-bloco' }, h('div', { class: 'mini', role: 'img', 'aria-label': f + ' de ' + et.length + ' etapas concluídas' }, et.map((e) => h('i', { class: e.estado + (e.inferida ? ' inferida' : '') }))), h('p', { class: 'mini-leg', text: f + ' de ' + et.length + ' etapas concluídas' }));
  }
  function cartaoSeguindo() {
    if (!estado.seguindo.length) return null;
    const mudaram = estado.seguindo.filter((s) => mudou(s.pedido)).length;
    return h('section', { class: 'card', 'aria-label': 'Pedidos que você acompanha' },
      h('div', { class: 'card-titulo' }, h('h2', { text: 'Pedidos que você acompanha' }), h('span', { class: 'mudo peq', text: mudaram ? mudaram + (mudaram === 1 ? ' mudou' : ' mudaram') + ' desde a última vez' : 'nada mudou desde a última vez' })),
      h('div', { class: 'seg-lista' }, estado.seguindo.map((s) => { const r = estado.seguindoEstado[s.pedido], mdd = mudou(s.pedido);
        return h('div', { class: 'seg-card tilt ' + tomDe(r) + (mdd ? ' mudou' : '') },
          h('div', { class: 'l1' }, h('b', { class: 'num', text: 'Pedido ' + s.pedido }), r ? (r.achado ? C.selo(rotuloResumo(r), r.resumo.nivel) : r.bloqueio ? C.selo('Bloqueado', 'alta') : C.selo('Fora do sistema', 'alta')) : C.selo('Carregando…', 'normal'), mdd ? C.selo('Mudou', 'laranja mudou') : null),
          h('p', { class: 'quem', text: (s.cliente ? s.cliente + ' · ' : '') + (r ? (r.achado ? r.resumo.texto : r.bloqueio ? r.bloqueio.texto : 'Ainda não está no sistema.') : 'Buscando a situação…') }),
          r && r.achado && r.riscoHoje ? h('p', { class: 'quem', style: 'color:var(--vermelho);font-weight:700', text: 'Atenção: ' + r.riscoHoje.texto }) : null,
          r && r.achado ? miniProgresso(r) : null,
          h('div', { class: 'acoes' },
            h('button', { class: 'btn peq' + (mdd ? '' : ' primario'), type: 'button', onclick: () => { marcarVisto(s.pedido); estado.tela = 'rastrear'; estado.digitado = s.pedido; consultar(s.pedido); root.scrollTo(0, 0); } }, ic('busca'), 'Ver o andamento'),
            mdd ? h('button', { class: 'btn peq', type: 'button', onclick: () => { marcarVisto(s.pedido); desenhar(); } }, ic('ok'), 'Já vi') : null,
            h('button', { class: 'btn peq', type: 'button', onclick: () => { pararDeSeguir(s.pedido); C.toast('Você parou de acompanhar o pedido ' + s.pedido + '.'); desenhar(); } }, ic('fechar'), 'Parar de acompanhar')));
      })),
      h('p', { class: 'dica', style: 'margin-top:12px', text: 'A lista fica neste aparelho. A situação atualiza a cada minuto com a tela aberta, e o que mudou desde a última vez que você olhou aparece com o selo "Mudou".' }));
  }
  function textoParaCopiar(r) {
    const d = r.detalhes || {};
    const atual = (r.etapas || []).find((e) => e.estado === 'atual');
    const partes = ['Pedido ' + r.pedido + (d.cliente ? ' (' + d.cliente + ')' : '') + ': ' + r.resumo.texto];
    if (atual && atual.quando) partes.push((atual.nota ? atual.nota + ' em ' : 'Desde ') + C.dataHora(atual.quando) + '.');
    if (d.transportadora) partes.push('Transportadora: ' + d.transportadora + '.');
    if (d.nf) partes.push('Nota fiscal: ' + d.nf + '.');
    partes.push('Consulta em ' + C.dataHora(new Date().toISOString()) + '.');
    return partes.join(' ');
  }
  const rotuloResumo = (r) => (r.retirada && r.retirada.estado === 'pronto' ? 'Pronto para retirar' : r.resumo.nivel === 'atraso' ? 'Atrasado' : r.resumo.nivel === 'concluido' ? 'Despachado' : r.resumo.nivel === 'pronto' ? 'Pronto para despacho' : 'Em andamento');
  const iconeResumo = (r) => (r.resumo.nivel === 'atraso' ? 'alerta' : r.resumo.nivel === 'concluido' || r.resumo.nivel === 'pronto' ? 'caminhao' : 'relogio');

  function formBusca(compacto) {
    const recentes = lerLS(LS.recentes, []);
    const form = h('form', { class: 'busca', style: compacto ? 'max-width:none;margin-top:0' : null, role: 'search', onsubmit: (ev) => { ev.preventDefault(); consultar(estado.digitado); } },
      h('label', { class: 'campo-ic', for: 'q-pedido' }, ic('busca'), h('span', { class: 'sr', text: 'Número do pedido' }), h('input', { id: 'q-pedido', type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Número do pedido', value: estado.digitado, oninput: (ev) => { estado.digitado = ev.target.value; } })),
      h('button', { class: 'btn primario' + (estado.carregando ? ' girando' : ''), type: 'submit', disabled: estado.carregando, text: estado.carregando ? 'Consultando…' : 'Consultar pedido' }));
    const chips = recentes.length ? h('div', { class: 'chips', 'aria-label': 'Consultados por último' }, h('span', { class: 'mudo peq', text: 'Recentes' }), recentes.map((p) => h('button', { class: 'chip', type: 'button', onclick: () => { estado.digitado = p; consultar(p); }, text: p }))) : null;
    if (compacto) return h('div', { class: 'busca-compacta' }, form, chips);
    // primeira tela: UMA ação óbvia (digitar o número e consultar); o resto fica abaixo, agrupado
    return h('section', { class: 'card landing', 'aria-label': 'Acompanhar pedido' }, h('div', { class: 'landing-selo', 'aria-hidden': 'true' }, ic('pacote')), h('h1', { text: 'Acompanhe seu pedido' }),
      h('p', { class: 'landing-sub', text: 'Digite o número do pedido para acompanhar.' }), form,
      h('p', { class: 'dica', text: 'Só o número, sem pontos. Para ver vários de uma vez, separe por vírgula.' }), chips);
  }
  // Outros assuntos, sem poluir a primeira tela: poucos atalhos em lista, com nomes simples.
  function outrosAssuntos() {
    const nBloq = LISTA_BLOQUEADOS && root.BloqueadosUI ? root.BloqueadosUI.total(ctxBloqueados) : null;
    const item = (icone, titulo, sub, ir) => h('button', { class: 'lista-atalho', type: 'button', onclick: ir }, h('span', { class: 'bola' }, ic(icone)), h('span', { class: 'txt' }, h('b', { text: titulo }), h('small', { text: sub })), ic('seta'));
    return h('section', { class: 'card', 'aria-label': 'Precisa de outra coisa?' }, h('div', { class: 'card-titulo' }, h('h2', { text: 'Precisa de outra coisa?' })),
      h('div', { class: 'lista-atalhos' },
        item('enviar', 'Pedir ajuda', 'Sair hoje, retirada, cancelar, corrigir, nota fiscal', () => cfgSolic.irPara('inicio')),
        item('troca', 'Transferência de peças', 'Mover peças entre filiais ou consultar estoque', () => cfgSolic.irPara('solicitar', 'transf')),
        LISTA_BLOQUEADOS && root.BloqueadosUI ? item('cadeado', 'Pedidos bloqueados' + (nBloq == null ? '' : ' (' + nBloq + ')'), 'Veja o que está parado por crédito ou estoque', () => cfgSolic.irPara('bloqueados')) : null,
        item('lista', 'Minhas solicitações', 'Veja as respostas aos seus pedidos de ajuda', () => cfgSolic.irPara('minhas'))),
      !estado.conta ? h('p', { class: 'dica', style: 'margin-top:12px' }, 'Quer ver suas solicitações em qualquer aparelho? ', h('button', { class: 'link-botao', type: 'button', onclick: () => { estado.tela = 'conta'; desenhar(); root.scrollTo(0, 0); } }, 'Criar acesso ou entrar (opcional)')) : null);
  }

  // "Atualizado às HH:MM" (hora da última consulta que deu certo) + botão manual; e a faixa de falha (mantém o último resultado na tela).
  function barraAtualizacao() {
    return h('div', { class: 'atualiza-linha', role: 'status' },
      h('span', { class: 'atualiza-hora' }, ic('atualizar'), 'Atualizado às ', h('b', { text: estado.consultadoEm ? C.horaBR(estado.consultadoEm) : '—' })),
      h('span', { class: 'mudo peq atualiza-auto', text: 'Atualiza sozinho com a tela aberta.' }),
      h('button', { class: 'btn peq', type: 'button', disabled: estado.atualizando, onclick: atualizarAgora, text: estado.atualizando ? 'Atualizando…' : 'Atualizar' }));
  }
  const faixaSemConexao = () => (estado.semConexao ? h('div', { class: 'aviso sem-conexao', role: 'alert' }, ic('alerta'), 'Sem conexão. Mostrando o que foi visto às ' + (estado.consultadoEm ? C.horaBR(estado.consultadoEm) : '—') + '.') : null);

  /* ---------- tela do pedido: como acompanhar uma encomenda (8 passos, mensagem amiga, poucas ações) ---------- */
  const ICONE_PASSO = { recebido: 'caixaEntrada', aguard_sep: 'relogio', em_sep: 'pacote', aguard_conf: 'relogio', em_conf: 'conferencia', aguard_fat: 'nota', faturado: 'nota', na_exp: 'caixaEntrada', despachado: 'caminhao' };
  // Horário de cada passo, em linhas curtas: faixa "de X até Y" quando se sabe o começo e o fim, só o horário quando é um ponto (nota, saída), nunca repete o mesmo horário em dois passos.
  const mesmoDia = (a, b) => C.diaSP(a) === C.diaSP(b);
  function linhasDoPasso(e) {
    if (e.estado === 'feita') {
      if (e.inferida) return ['Concluído (horário não registrado)'];
      if (!e.quando) return ['Concluído'];
      if (e.soData) return [C.dataBR(e.quando)];
      if (e.inicio && e.inicio !== e.quando) return mesmoDia(e.inicio, e.quando) ? [C.curta(e.quando), C.horaBR(e.inicio) + ' às ' + C.horaBR(e.quando)] : ['De ' + C.dataHora(e.inicio).replace(' às ', ' '), 'até ' + C.dataHora(e.quando).replace(' às ', ' ')];
      return [C.dataHora(e.quando)];
    }
    if (e.estado === 'atual') return [e.quando ? 'Desde ' + C.dataHora(e.quando) : e.aguardando || 'Agora'];
    return ['Ainda não'];
  }
  const horaDoPasso = (e) => linhasDoPasso(e).join(' ');
  const notaDoPasso = (r) => { const a = (r.linhaDoTempo || []).find((e) => e.estado === 'atual'); return a && a.nota && !(r.situacaoAmiga && r.situacaoAmiga.texto.includes(a.nota)) ? a.nota : ''; };
  // explicação da nota fiscal emitida fora de hora (fechamento do mês): um aviso curto abaixo da linha do tempo
  const notaDaNota = (r) => { const n = (r.linhaDoTempo || []).find((e) => e.cod === 'faturado' && e.estado === 'feita' && e.nota); return n ? n.nota : ''; };
  const textoSituacao = (r) => (r.situacaoAmiga && r.situacaoAmiga.texto) || r.resumo.texto;
  function linhaTempo(r) {
    const passos = r.linhaDoTempo || r.etapas || [], atraso = r.resumo.nivel === 'atraso', feitas = passos.filter((e) => e.estado === 'feita').length, aviso = notaDaNota(r);
    return h('section', { class: 'ped-tempo-bloco', 'aria-label': 'Andamento do pedido ' + r.pedido },
      h('div', { class: 'ped-tempo-tit' }, h('h3', { text: 'Andamento do pedido' }), h('span', { class: 'mudo peq', text: feitas + ' de ' + passos.length + ' etapas concluídas' })),
      h('ol', { class: 'ped-tempo' + (atraso ? ' atraso' : ''), style: '--n:' + passos.length }, passos.map((e) => h('li', { class: 'ped-passo ' + e.estado + (e.inferida ? ' inferida' : ''), 'aria-current': e.estado === 'atual' ? 'step' : null },
        h('span', { class: 'ped-orbe', 'aria-hidden': 'true' }, ic(ICONE_PASSO[e.cod] || C.ICONE_ETAPA[e.cod] || 'pacote')),
        h('div', { class: 'ped-passo-corpo' }, h('span', { class: 'sr', text: e.estado === 'feita' ? 'Concluída: ' : e.estado === 'atual' ? 'Etapa atual: ' : 'Ainda não: ' }), h('b', { class: 'ped-passo-t', text: e.titulo }),
          h('span', { class: 'ped-passo-q' }, linhasDoPasso(e).map((l) => h('span', { text: l }))),
          e.explicacao ? h('span', { class: 'ped-passo-n', text: e.explicacao }) : null)))),
      aviso ? h('p', { class: 'ped-aviso-nota', role: 'note' }, ic('nota'), h('span', { text: aviso })) : null,
      passos.some((e) => e.explicacao) ? h('details', { class: 'ped-glossario', open: Boolean(estado.comoAberto.glossarioPedido), ontoggle: (ev) => { estado.comoAberto.glossarioPedido = ev.target.open; } },
        h('summary', null, 'O que significa cada etapa'),
        h('ul', null, passos.filter((e) => e.explicacao).map((e) => h('li', null, h('b', { text: e.titulo + ': ' }), h('span', { text: e.explicacao }))), h('li', { class: 'mudo' }, 'Etapa com borda tracejada: já foi concluída, mas o horário não ficou registrado.'))) : null);
  }
  function consultarOutro() { estado.consulta = null; estado.varios = null; estado.erro = ''; estado.digitado = ''; estado.historico = false; try { const u = new URL(root.location.href); u.searchParams.delete('pedido'); root.history.replaceState(null, '', u.toString()); } catch (e) { /* sem histórico */ } desenhar(); root.scrollTo(0, 0); focar('q-pedido'); }
  function cartaoResultado(r) {
    const d = r.detalhes || {}, nv = r.resumo.nivel, atual = (r.etapas || []).find((e) => e.estado === 'atual');
    const velha = idadeBaseH() > LIMITE_BASE_VELHA_H;
    const sub = [d.cliente, d.armazem].filter(Boolean).join(' · ');
    return h('div', { class: 'ped', style: 'display:flex;flex-direction:column;gap:14px' },
      faixaSemConexao(),
      h('section', { class: 'card ped-card nv-' + nv, 'aria-label': 'Pedido ' + r.pedido },
        h('div', { class: 'ped-topo' }, h('div', null, h('p', { class: 'ped-rotulo', text: 'Pedido' }), h('h2', { class: 'ped-numero num', text: r.pedido }), sub ? h('p', { class: 'ped-sub', text: sub }) : null), C.selo(rotuloResumo(r), nv)),
        h('div', { class: 'ped-situacao', role: 'status' }, h('div', { class: 'bola' }, ic(iconeResumo(r))),
          h('div', null, h('b', { text: textoSituacao(r) }), nv === 'atraso' && r.resumo.dias != null ? h('span', { text: 'Pedido atrasado há ' + r.resumo.dias + (r.resumo.dias === 1 ? ' dia.' : ' dias.') }) : null, notaDoPasso(r) ? h('span', { text: notaDoPasso(r) }) : null, atual && r.paradoDesde && nv !== 'concluido' ? h('span', { text: 'O pedido está nesta etapa há cerca de ' + C.duracao(r.paradoDesde) + '.' }) : null)),
        r.retirada && r.retirada.estado === 'pronto' ? h('div', { class: 'ok rx-retirada', role: 'status' }, ic('okCirculo'), h('div', null, h('b', { text: 'Pronto para retirar. ' }), h('span', { text: 'Para avisar a cliente, abra "Mais opções" e copie a mensagem pronta.' }))) : null,
        r.riscoHoje ? h('div', { class: 'aviso rx-aviso-risco', role: 'note' }, ic('relogio'), h('div', null, h('b', { text: 'Atenção ao prazo de hoje. ' }), h('span', { text: r.riscoHoje.texto }))) : null,
        r.bloqueio ? h('div', { class: 'ocorrencia', role: 'note' }, ic('alerta'), h('div', null, h('b', { text: 'Parte do pedido está bloqueada. ' }), h('span', { style: 'display:block', text: (quemResolve(r.bloqueio) ? quemResolve(r.bloqueio) + ' ' : '') + 'O andamento abaixo é só das linhas liberadas: o que está bloqueado não anda até o bloqueio sair.' }))) : null,
        r.ocorrencia ? h('div', { class: 'ocorrencia', role: 'note' }, ic('alerta'), h('div', null, h('b', { text: 'Ocorrência da expedição: ' + r.ocorrencia.status + (r.ocorrencia.tipoTexto ? ' · ' + r.ocorrencia.tipoTexto : '') }), r.ocorrencia.quem && !r.ocorrencia.resolvida ? h('span', { style: 'display:block', text: r.ocorrencia.quem }) : null, r.ocorrencia.detalhes ? h('span', { text: r.ocorrencia.detalhes }) : null, r.ocorrencia.solucao ? h('span', { style: 'display:block;margin-top:4px', text: 'Solução: ' + r.ocorrencia.solucao + (r.ocorrencia.dataSolucao ? ' (' + C.dataBR(r.ocorrencia.dataSolucao + 'T12:00:00Z') + ')' : '') }) : null)) : null,
        linhaTempo(r),
        h('p', { class: 'ped-atualizado' + (velha ? ' velha' : ''), role: 'status' }, ic('atualizar'), 'Última atualização: ' + (r.atualizadoEm ? C.dataHora(r.atualizadoEm) : '—') + '.' + (velha ? ' Faz tempo sem atualizar: o andamento pode estar atrasado.' : '')),
        h('div', { class: 'ped-acoes' },
          nv !== 'concluido' ? h('button', { class: 'btn primario ped-prio', type: 'button', onclick: () => abrirPrioridade(r) }, ic('raio'), 'Solicitar prioridade') : null,
          h('button', { class: 'btn', type: 'button', disabled: estado.atualizando, onclick: atualizarAgora }, ic('atualizar'), estado.atualizando ? 'Atualizando…' : 'Atualizar acompanhamento'),
          h('button', { class: 'btn', type: 'button', onclick: () => { estado.historico = true; desenhar(); } }, ic('lista'), 'Ver histórico'),
          h('button', { class: 'btn', type: 'button', onclick: consultarOutro }, ic('busca'), 'Consultar outro pedido')),
        h('details', { class: 'ped-mais', open: Boolean(estado.comoAberto.maisPedido), ontoggle: (ev) => { estado.comoAberto.maisPedido = ev.target.open; } },
          h('summary', null, 'Mais opções'),
          h('div', { class: 'acoes' },
            h('button', { class: 'btn peq', type: 'button', onclick: () => irParaAviso(r.pedido, r) }, ic('comentario'), 'Avisar a expedição'),
            r.achado && nv !== 'concluido' ? (seguindoPedido(r.pedido) ? h('button', { class: 'btn peq seguindo', type: 'button', onclick: () => { pararDeSeguir(r.pedido); C.toast('Você parou de acompanhar este pedido.'); desenhar(); } }, ic('ok'), 'Acompanhando (parar)') : h('button', { class: 'btn peq', type: 'button', onclick: () => { seguir(r); C.toast('Pronto. Você vê o que mudou em "Meus pedidos" e em "Minhas".'); desenhar(); } }, ic('sino'), 'Acompanhar este pedido')) : null,
            h('button', { class: 'btn peq', type: 'button', onclick: () => C.copiar(textoParaCopiar(r), 'Status copiado. É só colar no WhatsApp.') }, ic('copiar'), 'Copiar status'),
            h('button', { class: 'btn peq', type: 'button', onclick: () => { const u = new URL(root.location.href); u.searchParams.set('pedido', r.pedido); C.copiar(u.toString(), 'Link copiado.'); } }, ic('link'), 'Copiar link do pedido')),
          r.mensagemCliente ? h('div', { class: 'msg-card ped-msg', 'aria-label': 'Mensagem para a cliente' }, h('h3', null, ic('comentario'), 'Mensagem para a cliente'), h('p', { class: 'dica', text: 'Texto pronto para colar no WhatsApp. Você pode mudar antes de enviar.' }), h('p', { class: 'balao', text: r.mensagemCliente }),
            h('button', { class: 'btn primario', type: 'button', onclick: () => C.copiar(r.mensagemCliente, 'Mensagem para a cliente copiada. É só colar no WhatsApp.') }, ic('copiar'), 'Copiar mensagem para a cliente')) : null)),
      estado.historico ? historicoPedido(r) : null);
  }
  // Tudo o que aconteceu com o pedido (com horário) + o que ela já pediu sobre ele + os dados do pedido, numa folha que abre por cima.
  function eventosDoPedido(r) {
    const rot = { recebido: 'Pedido recebido', aguard_sep: 'Separação iniciada', em_sep: 'Separação concluída', aguard_conf: 'Conferência iniciada', em_conf: 'Conferência concluída', faturado: 'Nota fiscal emitida', despachado: 'Despachado' }, ev = [];
    (r.linhaDoTempo || []).forEach((e) => { if (e.estado === 'feita' && e.quando && rot[e.cod]) ev.push({ quando: e.quando, soData: e.soData, texto: rot[e.cod] }); });
    const saida = (r.etapas || []).find((e) => e.cod === 'saida' && e.estado === 'feita' && e.quando);
    if (saida) ev.push({ quando: saida.quando, texto: 'Saída do estoque para a expedição' });
    return ev.sort((a, b) => String(a.quando).localeCompare(String(b.quando)));
  }
  function pedidosDela(p) {
    const SV = root.SolicitacoesVend, SC = root.SolComum, lista = [];
    ((estado.prio && estado.prio.meus) || []).filter((l) => soNumeros(l.pedido) === p).forEach((l) => lista.push({ em: l.criadoEm, nome: 'Prioridade ' + String(C.NIVEL[l.nivel] || '').toLowerCase(), status: C.STATUS[l.status] || '' }));
    ((estado.avisos && estado.avisos.meus) || []).filter((l) => soNumeros(l.pedido) === p).forEach((l) => lista.push({ em: l.criadoEm, nome: 'Aviso: ' + (C.TIPO_AVISO[l.tipo] || ''), status: C.STATUS_AVISO[l.status] || '' }));
    (SV && SC ? SV.todas() : []).filter((l) => (l.pedidos && l.pedidos.length ? l.pedidos.some((x) => soNumeros(x.pedido) === p) : soNumeros(l.pedido) === p)).forEach((l) => lista.push({ em: l.criadoEm, nome: SC.tipoDe(l).rotulo, status: SC.statusVend(l.status) }));
    return lista.sort((a, b) => String(b.em).localeCompare(String(a.em)));
  }
  function historicoPedido(r) {
    const fecha = () => { estado.historico = false; desenhar(); }, d = r.detalhes || {}, ev = eventosDoPedido(r), meus = pedidosDela(r.pedido);
    return h('div', { class: 'ped-folha' }, h('div', { class: 'gaveta-fundo', onclick: fecha }),
      h('aside', { class: 'gaveta', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Histórico do pedido ' + r.pedido },
        h('div', { class: 'gaveta-cab' }, h('div', null, h('p', { class: 'mudo peq', text: 'Pedido ' + r.pedido }), h('h3', { text: 'Histórico do pedido' })), h('button', { class: 'btn peq fantasma', type: 'button', id: 'hist-fechar', 'aria-label': 'Fechar', onclick: fecha }, ic('fechar'))),
        h('div', { class: 'gaveta-corpo' },
          h('div', null, h('p', { class: 'bloco-titulo', text: 'O que já aconteceu' }), ev.length ? h('ol', { class: 'hist' }, ev.map((x) => h('li', null, h('span', { class: 'hora', text: x.soData ? C.dataBR(x.quando) : C.dataHora(x.quando) }), ' ', h('b', { text: x.texto })))) : h('p', { class: 'mudo', text: 'Ainda não há registros com horário.' })),
          h('div', null, h('p', { class: 'bloco-titulo', text: 'O que você já pediu sobre este pedido' }), meus.length ? h('ul', { class: 'ped-hist-meus' }, meus.map((x) => h('li', null, h('b', { text: x.nome }), h('span', { class: 'mudo peq', text: (x.status ? x.status + ' · ' : '') + C.dataHora(x.em) })))) : h('p', { class: 'mudo', text: 'Nada ainda. Se precisar de pressa, use "Solicitar prioridade".' }),
            h('button', { class: 'btn peq', type: 'button', onclick: () => { estado.historico = false; estado.tela = 'minhas'; if (root.SolicitacoesVend) root.SolicitacoesVend.carregar(true); desenhar(); root.scrollTo(0, 0); } }, ic('lista'), 'Abrir "Minhas solicitações"')),
          h('div', null, h('p', { class: 'bloco-titulo', text: 'Dados do pedido' }),
            h('div', { class: 'fatos' }, C.fato('pessoa', 'Cliente', d.cliente), C.fato('predio', 'Filial', d.armazem), C.fato('caminhao', 'Transportadora', d.transportadora), C.fato('pacote', 'Peças', d.pecas ? String(d.pecas) : ''), C.fato('lista', 'Itens (linhas)', d.linhas ? String(d.linhas) : ''), C.fato('calendario', 'Data de entrada', d.liberadoEm ? C.dataHora(d.liberadoEm) : ''), C.fato('nota', 'Nota fiscal', d.nf || 'ainda não emitida'), C.fato('okCirculo', 'Despachado em', d.despachadoEm ? C.dataBR(d.despachadoEm) : 'ainda não')))))); // dados antes soltos no cartão: agora só aqui
  }

  /* ---------- "Solicitar prioridade": janela pequena, pedido já preenchido, não altera a fila sozinha (a equipe decide) ---------- */
  function abrirPrioridade(r) {
    const conta = estado.conta;
    estado.modal = { pedido: r.pedido, previa: r, nivel: '', motivo: '', obs: '', nome: conta ? conta.nome : estado.f.nome || lerLS(LS.nome, ''), enviando: false, erro: '', enviada: null };
    desenhar(); focar('mp-motivo');
  }
  const fecharModal = () => { estado.modal = null; desenhar(); };
  async function enviarPrioridade() {
    const m = estado.modal; if (!m || m.enviando) return;
    m.erro = '';
    if (!m.motivo) m.erro = 'Escolha o motivo.';
    else if (!m.nivel) m.erro = 'Escolha o nível: Normal, Alta ou Urgente.';
    else if (m.motivo === 'outro' && m.obs.trim().length < 5) m.erro = 'Explique o motivo no campo "Observação" (mínimo 5 letras).';
    else if (!estado.conta && m.nome.trim().length < 2) m.erro = 'Diga seu nome para a equipe saber quem pediu.';
    if (m.erro) return desenhar();
    m.enviando = true; desenhar();
    try {
      const j = await api('/api/vendedoras/prioridade', { method: 'POST', body: JSON.stringify({ pedido: soNumeros(m.pedido), nivel: m.nivel, motivo: m.motivo, observacao: m.obs, pedidoPor: estado.conta ? estado.conta.nome : m.nome.trim() }) });
      if (!estado.conta) { gravarLS(LS.nome, m.nome.trim()); estado.f.nome = m.nome.trim(); }
      if (m.previa && m.previa.achado) seguir(m.previa); // quem pede prioridade passa a acompanhar o pedido
      gravarLS(LS.meus, [j.linha.id].concat(lerLS(LS.meus, []).filter((x) => x !== j.linha.id)).slice(0, 60));
      m.enviada = { linha: j.linha, duplicado: j.duplicado, naoAchado: j.naoAchado };
      carregarPrioridades(true);
    } catch (e) { m.erro = e.message || 'Não consegui enviar agora. Tente de novo em instantes.'; }
    m.enviando = false; desenhar(); if (m.enviada) focar('mp-acompanhar');
  }
  function modalPrioridade() {
    const m = estado.modal; if (!m) return null;
    const campoNome = estado.conta ? h('div', { class: 'sol-quem' }, ic('usuarioCheck'), h('span', null, 'Pedido feito por ', h('b', { text: estado.conta.nome }))) : h('div', null, h('label', { class: 'rotulo', for: 'mp-nome', text: 'Seu nome' }), h('input', { id: 'mp-nome', class: 'entrada', type: 'text', autocomplete: 'name', maxlength: '60', placeholder: 'Ex.: Ana (Vendas)', value: m.nome, oninput: (ev) => { m.nome = ev.target.value; } }));
    const corpo = m.enviada ? (() => {
      const l = m.enviada.linha;
      return h('div', { class: 'gaveta-corpo mp-ok' }, h('div', { class: 'selo-ok' }, ic('ok')), h('h3', { text: m.enviada.duplicado ? 'Pedido reforçado' : 'Solicitação enviada' }),
        h('p', { class: 'mudo', text: m.enviada.duplicado ? 'Este pedido já estava na fila: reforçamos a solicitação que já existia.' : 'A equipe do estoque vai analisar. Prioridade não passa o pedido na frente sozinha.' }),
        h('div', { class: 'resumo-lista' }, [['Pedido', l.pedido], ['Prioridade', C.NIVEL[l.nivel]], ['Número para acompanhar', l.protocolo || '—']].map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v })))),
        m.enviada.naoAchado ? h('div', { class: 'aviso' }, ic('atualizar'), h('div', null, h('b', { text: 'Este pedido ainda não aparece no sistema. ' }), 'A equipe foi avisada para atualizar os dados. Se o número estava errado, fale com a expedição.')) : null,
        h('div', { class: 'processo compacta forte', role: 'status' }, ic('relogio'), h('p', null, h('b', { text: 'Agora é só aguardar. ' }), 'A resposta aparece em "Minhas solicitações". Não precisa enviar de novo nem cobrar por mensagem.')),
        h('div', { class: 'acoes' }, h('button', { class: 'btn primario', id: 'mp-acompanhar', type: 'button', onclick: () => { fecharModal(); atualizarAgora(); } }, ic('busca'), 'Acompanhar o andamento do pedido'), h('button', { class: 'btn', type: 'button', onclick: () => { estado.modal = null; estado.tela = 'minhas'; if (root.SolicitacoesVend) root.SolicitacoesVend.carregar(true); desenhar(); root.scrollTo(0, 0); } }, ic('lista'), 'Ver em "Minhas solicitações"')));
    })() : h('form', { class: 'gaveta-corpo form', novalidate: true, onsubmit: (ev) => { ev.preventDefault(); enviarPrioridade(); } },
      h('div', { class: 'previa mp-pedido' }, h('span', { class: 'mudo peq', text: 'Pedido' }), h('b', { class: 'num', text: m.pedido }), m.previa && m.previa.resumo ? h('span', { class: 'mudo peq', text: m.previa.resumo.texto }) : null),
      h('div', null, h('label', { class: 'rotulo', for: 'mp-motivo', text: 'Motivo' }), h('select', { id: 'mp-motivo', class: 'entrada', onchange: (ev) => { m.motivo = ev.target.value; m.erro = ''; desenhar(); } }, h('option', { value: '', text: 'Escolha o motivo', selected: !m.motivo }), Object.keys(C.MOTIVO).map((k) => h('option', { value: k, text: C.MOTIVO[k], selected: m.motivo === k })))),
      h('div', null, h('span', { class: 'rotulo', text: 'Nível de prioridade' }), h('div', { class: 'niveis tres', role: 'radiogroup', 'aria-label': 'Nível de prioridade' }, ['normal', 'alta', 'urgente'].map((n) => h('label', null, h('input', { type: 'radio', name: 'mp-nivel', value: n, checked: m.nivel === n, onchange: () => { m.nivel = n; m.erro = ''; desenhar(); } }), h('span', { class: 'op' }, C.NIVEL[n], h('small', { text: C.NIVEL_DICA[n] })))))),
      h('div', null, h('label', { class: 'rotulo', for: 'mp-obs', text: 'Observação (opcional)' }), h('textarea', { id: 'mp-obs', class: 'entrada', rows: '2', maxlength: '300', placeholder: 'Ex.: o cliente retira hoje', oninput: (ev) => { m.obs = ev.target.value; } }, m.obs)),
      campoNome,
      h('p', { class: 'dica', text: 'A equipe do estoque analisa e responde em "Minhas solicitações". Pedir prioridade não muda a fila sozinho.' }),
      m.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), m.erro) : null,
      h('div', { class: 'acoes' }, h('button', { class: 'btn primario', type: 'submit', disabled: m.enviando }, ic('enviar'), m.enviando ? 'Enviando…' : 'Enviar solicitação'), h('button', { class: 'btn', type: 'button', onclick: fecharModal }, 'Cancelar')));
    return h('div', { class: 'ped-folha' }, h('div', { class: 'gaveta-fundo', onclick: fecharModal }),
      h('aside', { class: 'gaveta gaveta-peq', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Solicitar prioridade do pedido ' + m.pedido },
        h('div', { class: 'gaveta-cab' }, h('div', null, h('p', { class: 'mudo peq', text: 'Pedido ' + m.pedido }), h('h3', { text: 'Solicitar prioridade' })), h('button', { class: 'btn peq fantasma', type: 'button', 'aria-label': 'Fechar', onclick: fecharModal }, ic('fechar'))), corpo));
  }
  root.document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && (estado.modal || estado.historico)) { estado.modal = null; estado.historico = false; desenhar(); } });

  /* ---------- aviso: de onde vem o andamento e quem analisa ---------- */
  // Sempre à vista nas telas de pedido: a base é do SC9, carregada 2 a 3 vezes por dia, e a análise de prioridade é da equipe da logística.
  function faixaProcesso(modo, compacta) {
    const velha = idadeBaseH() > LIMITE_BASE_VELHA_H;
    const base = estado.atualizadoEm ? 'Dados atualizados em ' + C.dataHora(estado.atualizadoEm) + ' (há ' + C.duracao(estado.atualizadoEm) + ').' : 'Verificando a última atualização dos dados…';
    const itens = [
      h('li', null, h('b', { text: 'O andamento vem do sistema da logística, que a expedição atualiza 2 a 3 vezes por dia. ' }), h('span', { class: velha ? 'velha' : '', text: base + ' Pedido novo ou mudança recente pode demorar a aparecer: aguarde a próxima carga.' }))
    ];
    if (modo === 'avisar') itens.push(h('li', null, h('b', { text: 'O aviso vai para a equipe da expedição, que trata e responde: não é na hora. ' }), 'Acompanhe em "Minhas solicitações" → "Avisos à expedição". Não precisa mandar de novo nem cobrar por mensagem.'));
    if (modo === 'prioridade' || modo === 'minhas') itens.push(h('li', null, h('b', { text: 'A análise é feita pela equipe da logística, não é na hora. ' }), 'Depois de enviar, aguarde a resposta aqui em "Minhas solicitações". Não precisa mandar de novo nem cobrar por mensagem.'));
    if (compacta) return h('div', { class: 'processo compacta', role: 'note' }, ic('info'), h('p', null, h('b', { text: modo === 'rastrear' ? 'Andamento do pedido. ' : 'Aguarde a análise da equipe. ' }), base));
    if (modo === 'solicitar') itens.push(h('li', null, h('b', { text: 'A logística responde dentro do prazo de cada assunto. ' }), 'O prazo aparece em cada formulário. A resposta fica em "Minhas solicitações": não precisa mandar de novo nem cobrar por mensagem.'));
    const resumoTxt = modo === 'rastrear' ? 'Atualizado às ' + (estado.atualizadoEm ? C.horaBR(estado.atualizadoEm) : '—') + '. Pedido novo pode levar algumas horas para aparecer.' : base;
    // recolhida por padrão (as vendedoras já sabem como funciona); abre e fecha sem perder o estado nos redesenhos
    return h('details', { class: 'processo como-recolhido' + (velha ? ' velha' : ''), open: Boolean(estado.comoAberto[modo]), 'aria-label': 'Como funciona', ontoggle: (ev) => { estado.comoAberto[modo] = ev.target.open; } },
      h('summary', { class: 'resumo-como' }, ic('info'), h('span', { class: 'como-resumo' }, h('b', { text: 'Como funciona' }), h('span', { class: 'mudo peq', text: ' · ' + resumoTxt }))),
      h('ul', { class: 'como-lista' }, itens));
  }

  /* ---------- acesso opcional (login + código) ---------- */
  function salvarSessao(j) {
    estado.conta = { token: j.token, nome: j.conta.nome, login: j.conta.login };
    gravarLS(LS.sessao, estado.conta); estado.f.nome = j.conta.nome; estado.prio = null;
  }
  async function enviarConta(modo) {
    const c = estado.cf; c.erro = '';
    if (modo === 'criar') {
      if (c.nome.trim().length < 2) c.erro = 'Diga seu nome (como a equipe deve te chamar).';
      else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.email.trim())) c.erro = 'Informe seu e-mail corporativo da Implacil (ex.: nome@implacil.com.br).';
      else if (!/(^|\.)implacil\.(com\.br|com|ind\.br|net\.br|net|br)$/.test(c.email.trim().toLowerCase().split('@')[1])) c.erro = 'Só e-mail corporativo da Implacil libera o acesso (o endereço termina em implacil.com.br, ex.: nome@implacil.com.br).';
      else if (c.codigo !== c.codigo2) c.erro = 'Os dois códigos não são iguais.';
    }
    if (c.erro) return desenhar();
    c.enviando = true; desenhar();
    try {
      const corpo = modo === 'criar' ? { acao: 'criar', nome: c.nome, email: c.email, login: c.login, codigo: c.codigo, ids: lerLS(LS.meus, []), idsAvisos: lerLS(LS.avisos, []), idsSolic: lerLS('sc9v_solic', []) } : { acao: 'entrar', login: c.login, codigo: c.codigo, ids: lerLS(LS.meus, []), idsAvisos: lerLS(LS.avisos, []), idsSolic: lerLS('sc9v_solic', []) };
      const j = await api('/api/vendedoras/conta', { method: 'POST', body: JSON.stringify(corpo) });
      salvarSessao(j); c.codigo = ''; c.codigo2 = ''; C.toast(modo === 'criar' ? 'Acesso criado. Você já está dentro.' : 'Bem-vinda, ' + j.conta.nome + '.');
      estado.tela = 'minhas'; estado.visao = 'minhas'; carregarPrioridades(true); carregarAvisos(true); if (root.SolicitacoesVend) root.SolicitacoesVend.carregar(true);
    } catch (e) { c.erro = e.message; }
    c.enviando = false; desenhar(); root.scrollTo(0, 0);
  }
  async function trocarCodigo() {
    const c = estado.cf; c.erroTroca = ''; c.okTroca = ''; c.trocando = true; desenhar();
    try { const j = await api('/api/vendedoras/conta', { method: 'POST', body: JSON.stringify({ acao: 'trocar-codigo', codigoAtual: c.atual, codigoNovo: c.novo }) }); salvarSessao(j); c.atual = ''; c.novo = ''; c.okTroca = 'Código trocado.'; }
    catch (e) { c.erroTroca = e.message; }
    c.trocando = false; desenhar();
  }
  function sairDaConta() { estado.conta = null; gravarLS(LS.sessao, null); estado.prio = null; C.toast('Você saiu deste aparelho.'); estado.tela = 'rastrear'; carregarPrioridades(true); desenhar(); root.scrollTo(0, 0); }
  const campoTexto = (id, rotulo, chave, objeto, opcoes) => h('div', null, h('label', { class: 'rotulo', for: id, text: rotulo }), h('input', Object.assign({ id, class: 'entrada', type: 'text', value: objeto[chave], oninput: (ev) => { objeto[chave] = ev.target.value; } }, opcoes || {})));
  function telaConta() {
    const c = estado.cf, cab = C.cabecalho(estado.conta ? 'usuarioCheck' : 'usuario', estado.conta ? 'Seu acesso' : 'Criar acesso ou entrar', 'Opcional. Sem acesso tudo continua funcionando; com ele, suas solicitações ficam ligadas ao seu login e aparecem em qualquer aparelho.');
    if (estado.conta) return [cab, h('section', { class: 'card' }, h('div', { class: 'resumo-lista', style: 'margin-top:0' }, [['Nome', estado.conta.nome], ['Login', estado.conta.login]].map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v })))),
        h('p', { class: 'dica', style: 'margin-top:10px', text: 'As solicitações que você enviar daqui para frente ficam no seu nome, e a logística vê quem pediu.' }),
        h('div', { class: 'processo compacta', style: 'margin-top:12px', role: 'note' }, ic('info'), h('p', null, h('b', { text: 'Fica registrado: ' }), 'com o acesso, os pedidos que você consulta (número, data, hora e a situação na hora) ficam gravados no seu login. Só você e a administração do sistema veem. Nenhuma outra vendedora vê o que é seu.')),
        h('div', { class: 'acoes' }, h('button', { class: 'btn primario', type: 'button', onclick: () => { estado.tela = 'minhas'; desenhar(); } }, ic('lista'), 'Minhas solicitações'), h('button', { class: 'btn', type: 'button', onclick: () => { estado.tela = 'exportar'; desenhar(); } }, ic('baixar'), 'Exportar'), h('button', { class: 'btn', type: 'button', onclick: sairDaConta }, ic('sair'), 'Sair deste aparelho'))),
      h('section', { class: 'card' }, h('div', { class: 'card-titulo' }, h('h2', { text: 'Trocar meu código' })),
        h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); trocarCodigo(); } },
          campoTexto('c-atual', 'Código atual', 'atual', c, { type: 'password', autocomplete: 'current-password' }), campoTexto('c-novo', 'Código novo (mínimo 6 caracteres)', 'novo', c, { type: 'password', autocomplete: 'new-password' }),
          h('button', { class: 'btn', type: 'submit', disabled: c.trocando, text: c.trocando ? 'Trocando…' : 'Trocar código' }),
          c.erroTroca ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), c.erroTroca) : null, c.okTroca ? h('div', { class: 'ok', role: 'status' }, ic('ok'), c.okTroca) : null))];
    const criar = c.modo === 'criar';
    return [cab, criar ? h('div', { class: 'processo compacta', role: 'note' }, ic('info'), h('p', null, h('b', { text: 'Fica registrado: ' }), 'com o acesso, as solicitações e os pedidos que você consulta ficam gravados no seu login. Só você e a administração do sistema veem.')) : null, h('section', { class: 'card' },
      h('div', { class: 'abas-pequenas', role: 'group', 'aria-label': 'Criar acesso ou entrar', style: 'margin-bottom:14px' }, h('button', { type: 'button', 'aria-pressed': String(criar), onclick: () => { c.modo = 'criar'; c.erro = ''; desenhar(); }, text: 'Criar meu acesso' }), h('button', { type: 'button', 'aria-pressed': String(!criar), onclick: () => { c.modo = 'entrar'; c.erro = ''; desenhar(); }, text: 'Já tenho acesso' })),
      h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); enviarConta(c.modo); } },
        criar ? campoTexto('c-nome', 'Seu nome', 'nome', c, { autocomplete: 'name', maxlength: '60', placeholder: 'Ex.: Ana (Vendas)' }) : null,
        criar ? campoTexto('c-email', 'E-mail corporativo da Implacil', 'email', c, { type: 'email', autocomplete: 'email', maxlength: '120', autocapitalize: 'none', placeholder: 'Ex.: ana@implacil.com.br' }) : null,
        criar ? h('div', { class: 'aviso', role: 'note' }, ic('alerta'), h('div', null, h('b', { text: 'Use o seu próprio e-mail corporativo da Implacil. ' }), 'O acesso é liberado na hora, mas tudo o que você pedir, avisar ou consultar fica registrado com o seu e-mail e o seu nome, e a equipe pode ver. Não use o e-mail de outra pessoa. Sem login você continua consultando e avisando pelo link.')) : null,
        campoTexto('c-login', 'Login', 'login', c, { autocomplete: 'username', maxlength: '24', autocapitalize: 'none', placeholder: 'Ex.: ana.vendas' }),
        criar ? h('p', { class: 'dica', style: 'margin-top:-6px', text: 'De 3 a 24 caracteres: letras, números, ponto, hífen ou sublinhado.' }) : null,
        campoTexto('c-codigo', criar ? 'Código (mínimo 6 caracteres)' : 'Código', 'codigo', c, { type: 'password', autocomplete: criar ? 'new-password' : 'current-password', maxlength: '40' }),
        criar ? campoTexto('c-codigo2', 'Repita o código', 'codigo2', c, { type: 'password', autocomplete: 'new-password', maxlength: '40' }) : null,
        criar ? h('p', { class: 'dica', text: 'Não use a senha de outros sistemas. Esqueceu o código? Peça à expedição para redefinir.' }) : null,
        h('button', { class: 'btn primario', type: 'submit', disabled: c.enviando, text: c.enviando ? 'Aguarde…' : criar ? 'Criar meu acesso' : 'Entrar' }),
        c.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), c.erro) : null)),
      lerLS(LS.meus, []).length ? h('p', { class: 'dica', style: 'margin-top:12px', text: 'As solicitações que você já fez neste aparelho com o mesmo nome passam a ficar no seu login.' }) : null];
  }

  /* ---------- exportar ---------- */
  const historicoTexto = (l) => (l.historico || []).map((x) => C.dataHoraCsv(x.em) + ' - ' + (x.status ? C.STATUS[x.status] || x.status : 'Atualização') + (x.texto ? ' - ' + x.texto : '')).join(' | ');
  const EXPORTAR = {
    minhas: () => C.baixarCsv(C.nomeArquivo('minhas-solicitacoes'), ['Protocolo', 'Pedido', 'Prioridade', 'Motivo', 'Status', 'Pedida em', 'Atualizada em', 'Observação', 'Resposta da logística', 'No SC9 agora?', 'Histórico'],
      ((estado.prio && estado.prio.meus) || []).map((l) => [l.protocolo, l.pedido, C.NIVEL[l.nivel], C.MOTIVO[l.motivo] || '', C.STATUS[l.status], C.dataHoraCsv(l.criadoEm), C.dataHoraCsv(l.atualizadoEm), l.observacao, l.resposta, ['recebida', 'em_analise', 'aprovada', 'em_atendimento'].includes(l.status) ? (l.foraDoSc9 ? 'Não' : 'Sim') : '', historicoTexto(l)])),
    avisos: () => C.baixarCsv(C.nomeArquivo('meus-avisos-a-expedicao'), ['Protocolo', 'Pedido', 'Tipo', 'O que informei', 'Status', 'Resposta da expedição', 'Enviado em', 'Atualizado em', 'No SC9 agora?', 'Histórico'],
      ((estado.avisos && estado.avisos.meus) || []).map((l) => [l.protocolo, l.pedido, C.TIPO_AVISO[l.tipo], l.texto, C.STATUS_AVISO[l.status], l.resposta, C.dataHoraCsv(l.criadoEm), C.dataHoraCsv(l.atualizadoEm), l.status === 'resolvido' ? '' : (l.foraDoSc9 ? 'Não' : 'Sim'), (l.historico || []).map((x) => C.dataHoraCsv(x.em) + ' - ' + (x.status ? C.STATUS_AVISO[x.status] || x.status : 'Atualização') + (x.texto ? ' - ' + x.texto : '')).join(' | ')])),
    solic: () => C.baixarCsv(C.nomeArquivo('minhas-solicitacoes-a-logistica'), ['Protocolo', 'Assunto', 'Pedido(s)', 'Para quando', 'Status', 'Pedida em', 'Atualizada em', 'Resposta da logística', 'Histórico'],
      (root.SolicitacoesVend ? root.SolicitacoesVend.todas() : []).map((l) => [l.protocolo, root.SolComum.tipoDe(l).rotulo, (l.pedidos && l.pedidos.length ? l.pedidos.map((x) => x.pedido) : [l.pedido]).filter(Boolean).join(' '), root.SolComum.paraQuandoTxt(l.paraQuando), root.SolComum.statusVend(l.status), C.dataHoraCsv(l.criadoEm), C.dataHoraCsv(l.atualizadoEm), l.resposta, (l.historico || []).filter((x) => x.acao !== 'interno').map((x) => C.dataHoraCsv(x.em) + ' - ' + (x.status ? root.SolComum.STATUS[x.status] || x.status : 'Atualização') + (x.texto ? ' - ' + x.texto : '')).join(' | ')])),
    consultas: () => C.baixarCsv(C.nomeArquivo('pedidos-consultados'), ['Pedido', 'Consultado em', 'Situação na hora', 'Filial', 'Cliente'], listaConsultas().map((x) => [x.pedido, C.dataHoraCsv(x.em), x.situacao, x.filial, x.cliente]))
  };
  // Com acesso (login) as consultas vêm do servidor (qualquer aparelho); sem acesso, só as deste aparelho.
  const listaConsultas = () => (estado.conta ? (estado.consultasServ && estado.consultasServ.consultas) || [] : lerLS(LS.consultas, []));
  async function carregarConsultas() {
    if (!estado.conta) return;
    try { estado.consultasServ = await api('/api/vendedoras/consultas'); estado.consultasErro = ''; } catch (e) { estado.consultasErro = e.message; }
    if (estado.tela === 'exportar') desenhar();
  }
  function telaExportar() {
    const meus = (estado.prio && estado.prio.meus) || [], consultas = listaConsultas();
    const cartao = (icone, titulo, texto, n, chave, pronto) => h('section', { class: 'card cartao-exportar' }, h('div', { class: 'bola' }, ic(icone)), h('div', { class: 'meio' }, h('h2', { text: titulo }), h('p', { class: 'mudo', text: texto }), h('p', { class: 'peq', style: 'margin-top:4px', text: pronto ? n + (n === 1 ? ' linha' : ' linhas') : 'Carregando…' })),
      h('button', { class: 'btn primario', type: 'button', disabled: !pronto || !n, onclick: EXPORTAR[chave], 'aria-label': 'Baixar ' + titulo }, ic('baixar'), 'Baixar (CSV)'));
    if (!estado.prio && !estado.prioErro) carregarPrioridades(true);
    if (!estado.avisos && !estado.avisosErro) carregarAvisos(true);
    if (estado.conta && !estado.consultasServ && !estado.consultasErro) carregarConsultas();
    if (root.SolicitacoesVend && !root.SolicitacoesVend.carregada() && !root.SolicitacoesVend.erro()) root.SolicitacoesVend.carregar(true);
    return [C.cabecalho('baixar', 'Exportar', 'Baixe só o que é seu em planilha (CSV). Abre direto no Excel.'),
      estado.prioErro || estado.consultasErro ? h('div', { class: 'erro' }, ic('alerta'), estado.prioErro || estado.consultasErro) : null,
      cartao('lista', 'Minhas solicitações', 'Protocolo, prioridade, motivo, status, resposta da logística e histórico de cada pedido de prioridade.', meus.length, 'minhas', Boolean(estado.prio)),
      cartao('enviar', 'Minhas solicitações à logística', 'Transferências, cancelar ou segurar pedido, nota fiscal, consulta de estoque e os outros pedidos feitos à logística, com a resposta e o histórico.', root.SolicitacoesVend ? root.SolicitacoesVend.todas().length : 0, 'solic', Boolean(root.SolicitacoesVend && root.SolicitacoesVend.carregada())),
      cartao('comentario', 'Meus avisos à expedição', 'Cada aviso que você mandou para a expedição, com o que informou, a resposta da equipe e o histórico.', ((estado.avisos && estado.avisos.meus) || []).length, 'avisos', Boolean(estado.avisos)),
      cartao('busca', 'Pedidos que consultei', estado.conta ? 'Cada pedido que você consultou logada, com data, hora e a situação que aparecia na hora. Vem do seu login, de qualquer aparelho.' : 'Cada pedido que você consultou, com data, hora e a situação que aparecia na hora. Fica guardado só neste aparelho; com acesso criado, passa a valer em qualquer aparelho.', consultas.length, 'consultas', !estado.conta || Boolean(estado.consultasServ)),
      h('p', { class: 'dica', text: estado.conta ? 'Suas solicitações vêm do seu login, de qualquer aparelho.' : 'Sem acesso criado, "Minhas solicitações" e "Pedidos que consultei" são só deste aparelho. Crie seu acesso para ter as solicitações em qualquer lugar.' }),
      !estado.conta ? h('div', { class: 'acoes' }, h('button', { class: 'btn peq', type: 'button', onclick: () => { estado.tela = 'conta'; desenhar(); root.scrollTo(0, 0); } }, ic('usuario'), 'Criar meu acesso')) : null];
  }

  function telaRastrear() {
    const blocos = [];
    const temResultado = estado.carregando || estado.consulta || estado.varios || estado.erro;
    const achado = Boolean(estado.consulta && (estado.consulta.achado || estado.consulta.bloqueio) && !estado.varios && !estado.erro && !estado.carregando);
    blocos.push(temResultado ? (achado ? null : h('section', { class: 'card' }, formBusca(true))) : formBusca(false));
    if (estado.carregando) blocos.push(h('p', { class: 'buscando' }, 'Buscando o andamento do pedido…'), C.esqueleto(3));
    else if (estado.erro) blocos.push(h('div', { class: 'erro erro-bloco', role: 'alert' }, h('div', { class: 'linha-erro' }, ic('alerta'), estado.erro), soNumeros(estado.digitado).length >= 4 ? h('button', { class: 'btn peq', type: 'button', onclick: () => consultar(estado.digitado) }, ic('atualizar'), 'Tentar de novo') : null));
    else if (estado.varios) blocos.push(h('section', { class: 'card' }, h('div', { class: 'card-titulo' }, h('h2', { text: 'Seus pedidos' }), h('span', { class: 'mudo peq', text: estado.varios.length + ' consultados' })),
      estado.varios.map((r) => h('button', { class: 'cartao-lista ' + (r.achado ? (r.resumo.nivel === 'atraso' ? 'nv-urgente' : r.resumo.nivel === 'andamento' ? 'nv-media' : 'st-resolvido') : 'nv-alta') + (r.achado ? ' ' + tomDe(r) : ''), type: 'button', disabled: !r.achado, onclick: () => { estado.digitado = r.pedido; consultar(r.pedido); } },
        h('div', { class: 'l1' }, h('b', { class: 'num', text: 'Pedido ' + r.pedido }), r.achado ? C.selo(rotuloResumo(r), r.resumo.nivel) : r.bloqueio ? C.selo('Bloqueado', 'alta') : C.selo('Fora do sistema', 'alta')),
        h('div', { class: 'l2' }, h('span', { text: r.achado ? r.resumo.texto : (r.bloqueio ? r.bloqueio.texto : r.erro || 'Ainda não está no sistema. Se o número está certo, peça prioridade: a equipe é avisada para atualizar os dados.') })), r.achado ? h('div', { style: 'margin-top:10px' }, miniProgresso(r)) : null))));
    else if (estado.consulta && estado.consulta.achado) blocos.push(cartaoResultado(estado.consulta));
    else if (estado.consulta && estado.consulta.bloqueio) blocos.push(cartaoBloqueado(estado.consulta));
    else if (estado.consulta) blocos.push(h('section', { class: 'card' }, C.vazio('atualizar', 'O pedido ' + estado.consulta.pedido + ' ainda não está no sistema', 'Confira o número. Se o pedido é de hoje, ele pode ainda não ter chegado: os dados atualizam algumas vezes ao dia. Se o número está certo, você pode pedir prioridade mesmo assim.' + (estado.consulta.atualizadoEm ? ' Última atualização: ' + C.dataHora(estado.consulta.atualizadoEm) + '.' : '')),
      h('div', { class: 'acoes', style: 'justify-content:center' }, h('button', { class: 'btn peq primario', type: 'button', onclick: () => { estado.consulta = null; estado.digitado = ''; desenhar(); const e = root.document.getElementById('q-pedido'); if (e) e.focus(); } }, ic('busca'), 'Digitar outro número'), h('button', { class: 'btn peq', type: 'button', onclick: () => consultar(estado.digitado) }, ic('atualizar'), 'Tentar de novo'), h('button', { class: 'btn peq', type: 'button', onclick: () => irParaAviso(estado.consulta.pedido) }, ic('comentario'), 'Avisar a expedição'), h('button', { class: 'btn peq', type: 'button', onclick: () => irParaPrioridade(estado.consulta.pedido) }, ic('raio'), 'Solicitar prioridade mesmo assim'))));
    else { if (estado.seguindo.length) blocos.push(cartaoSeguindo()); blocos.push(outrosAssuntos(), faixaProcesso('rastrear'), root.VendVideo ? root.VendVideo.cartao() : null); }
    return blocos.filter(Boolean);
  }

  /* ---------- solicitar prioridade ---------- */
  // com o pedido que ela acabou de consultar, o formulário já abre com ele localizado (sem digitar e buscar de novo)
  function irParaPrioridade(pedido, previa) { const f = estado.f; if (pedido && soNumeros(pedido) !== soNumeros(f.pedido)) { f.pedido = pedido; f.previa = previa && previa.achado && previa.resumo.nivel !== 'concluido' ? previa : null; f.etapa = 'form'; } else if (previa && !f.previa && previa.achado && previa.resumo.nivel !== 'concluido') f.previa = previa; f.erro = ''; if (f.etapa === 'enviada') f.etapa = 'form'; estado.tela = 'prioridade'; desenhar(); root.scrollTo(0, 0); }
  async function localizar() {
    const f = estado.f; f.erro = '';
    const p = soNumeros(f.pedido);
    if (p.length < 4) { f.erro = 'Digite o número do pedido (só números).'; return desenhar(); }
    f.buscando = true; desenhar();
    try {
      const r = await api('/api/vendedoras/pedido?pedido=' + p); estado.atualizadoEm = r.atualizadoEm || estado.atualizadoEm;
      if (r.achado && r.resumo.nivel === 'concluido') { f.erro = 'Este pedido já foi despachado. ' + r.resumo.texto; f.previa = null; } else f.previa = r;
    } catch (e) { f.erro = e.message; f.previa = null; }
    f.buscando = false; desenhar();
  }
  function revisar() {
    const f = estado.f; f.erro = '';
    if (!f.previa || soNumeros(f.previa.pedido) !== soNumeros(f.pedido)) f.erro = 'Toque em "Localizar pedido" antes de continuar.';
    else if (!f.nivel) f.erro = 'Escolha o nível de prioridade (nenhum vem marcado de propósito).';
    else if (!f.motivo) f.erro = 'Escolha o motivo do pedido de prioridade.';
    else if (f.motivo === 'outro' && f.observacao.trim().length < 5) f.erro = 'Explique o motivo na observação.';
    else if (root.SolComum.erroParaQuando(f.pq, hojeISO())) f.erro = root.SolComum.erroParaQuando(f.pq, hojeISO());
    else if (f.nome.trim().length < 2) f.erro = 'Diga seu nome para a equipe saber quem pediu.';
    else f.etapa = 'revisar';
    desenhar();
  }
  async function enviar() {
    const f = estado.f; f.erro = ''; f.enviando = true; desenhar();
    try {
      const j = await api('/api/vendedoras/prioridade', { method: 'POST', body: JSON.stringify({ pedido: soNumeros(f.pedido), nivel: f.nivel, motivo: f.motivo, observacao: f.observacao, pedidoPor: f.nome, paraQuando: root.SolComum.corpoParaQuando(f.pq) }) });
      gravarLS(LS.nome, f.nome.trim());
      if (f.previa && f.previa.achado) seguir(f.previa); // quem pediu prioridade passa a acompanhar o pedido
      gravarLS(LS.meus, [j.linha.id].concat(lerLS(LS.meus, []).filter((x) => x !== j.linha.id)).slice(0, 60));
      f.enviada = { linha: j.linha, duplicado: j.duplicado, naoAchado: j.naoAchado }; f.etapa = 'enviada';
      f.pedido = ''; f.observacao = ''; f.motivo = ''; f.nivel = ''; f.pq = { tipo: '', data: '' }; f.previa = null;
      C.toast('Solicitação enviada.');
      carregarPrioridades(true);
    } catch (e) { f.erro = e.message; f.etapa = 'form'; }
    f.enviando = false; desenhar();
  }
  const campoNivel = () => h('div', null, h('span', { class: 'rotulo', text: '2. Nível de prioridade' }), h('div', { class: 'niveis', role: 'radiogroup', 'aria-label': 'Nível de prioridade' },
    ['normal', 'media', 'alta', 'urgente'].map((n) => h('label', null, h('input', { type: 'radio', name: 'nivel', value: n, checked: estado.f.nivel === n, onchange: () => { estado.f.nivel = n; } }), h('span', { class: 'op' }, C.NIVEL[n], h('small', { text: C.NIVEL_DICA[n] }))))));
  // pedido que está no Protheus mas bloqueado (as linhas bloqueadas não entram no SC9 analisado): mostra por quê, sem prometer andamento
  const quemResolve = (b) => [b.credito && b.credito.length ? 'Crédito: fale com o financeiro.' : '', b.estoque && b.estoque.length ? 'Estoque: fale com o estoque.' : ''].filter(Boolean).join(' ');
  const codigosBloqueio = (b) => [b.credito && b.credito.length ? 'crédito ' + b.credito.join(', ') : '', b.estoque && b.estoque.length ? 'estoque ' + b.estoque.join(', ') : ''].filter(Boolean).join(' · ');
  function cartaoBloqueado(r) {
    const b = r.bloqueio, velha = idadeBaseH() > LIMITE_BASE_VELHA_H;
    return h('div', { class: 'ped', style: 'display:flex;flex-direction:column;gap:14px' }, faixaSemConexao(),
      h('section', { class: 'card ped-card nv-atraso', 'aria-label': 'Pedido ' + r.pedido },
        h('div', { class: 'ped-topo' }, h('div', null, h('p', { class: 'ped-rotulo', text: 'Pedido' }), h('h2', { class: 'ped-numero num', text: r.pedido })), C.selo('Bloqueado', 'atraso')),
        h('div', { class: 'ped-situacao', role: 'status' }, h('div', { class: 'bola' }, ic('alerta')), h('div', null, h('b', { text: 'Este pedido está bloqueado e ainda não pode ser separado.' }), h('span', { text: quemResolve(b) || 'A logística avisa quem precisa liberar.' }), h('span', { class: 'mudo', text: 'Assim que o bloqueio sair, o pedido volta a andar.' }))),
        h('div', { class: 'fatos' }, C.fato('pacote', 'Linhas bloqueadas', String(b.linhas || '')), C.fato('info', 'Código do bloqueio', codigosBloqueio(b))),
        h('p', { class: 'ped-atualizado' + (velha ? ' velha' : ''), role: 'status' }, ic('atualizar'), 'Última atualização: ' + (r.atualizadoEm ? C.dataHora(r.atualizadoEm) : '—') + '.'),
        h('div', { class: 'ped-acoes' },
          h('button', { class: 'btn primario ped-prio', type: 'button', onclick: () => irParaAviso(r.pedido) }, ic('comentario'), 'Avisar a expedição'),
          h('button', { class: 'btn', type: 'button', disabled: estado.atualizando, onclick: atualizarAgora }, ic('atualizar'), estado.atualizando ? 'Atualizando…' : 'Atualizar acompanhamento'),
          LISTA_BLOQUEADOS ? h('button', { class: 'btn', type: 'button', onclick: () => cfgSolic.irPara('bloqueados') }, ic('cadeado'), 'Ver todos os bloqueados') : null,
          h('button', { class: 'btn', type: 'button', onclick: consultarOutro }, ic('busca'), 'Consultar outro pedido'))));
  }
  function previaPedido(r) {
    const d = r.detalhes || {};
    if (!r.achado && r.bloqueio) return h('div', { class: 'aviso' }, ic('alerta'), h('div', null, h('b', { text: 'O pedido ' + r.pedido + ' está bloqueado. ' }), r.bloqueio.texto + ' Pedir prioridade não adianta até o bloqueio sair.'));
    if (!r.achado) return h('div', { class: 'aviso' }, ic('alerta'), h('div', null, h('b', { text: 'O pedido ' + r.pedido + ' ainda não está no sistema. ' }), 'Ele (a base só atualiza a cada carga). Se o número está certo, você pode enviar a solicitação mesmo assim: a equipe é avisada para atualizar os dados e mostrar as informações.'));
    return h('div', { class: 'previa', role: 'group', 'aria-label': 'Dados do pedido ' + r.pedido },
      r.resumo.nivel === 'pronto' ? h('div', { class: 'aviso', style: 'margin-bottom:10px' }, ic('caminhao'), h('div', null, h('b', { text: 'Este pedido já está pronto para despacho. ' }), 'Ele sai na coleta (após as 18h). Peça prioridade só se ele precisa sair antes.')) : null,
      h('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, h('b', { class: 'num', style: 'font-size:18px', text: 'Pedido ' + r.pedido }), C.selo(rotuloResumo(r), r.resumo.nivel)), h('p', { class: 'mudo', style: 'margin-top:4px', text: r.resumo.texto }),
      h('div', { class: 'fatos' }, C.fato('pessoa', 'Cliente', d.cliente), C.fato('predio', 'Filial', d.armazem), C.fato('caminhao', 'Transportadora', d.transportadora), C.fato('pacote', 'Itens', d.pecas ? d.pecas + ' peças' : ''), C.fato('calendario', 'Liberado em', d.liberadoEm ? C.dataHora(d.liberadoEm) : '')));
  }
  function telaPrioridade() {
    const f = estado.f;
    if (f.etapa === 'enviada' && f.enviada) {
      const l = f.enviada.linha;
      return [h('section', { class: 'card' }, h('div', { class: 'protocolo-ok' }, h('div', { class: 'selo-ok' }, ic('ok')), h('h2', { text: f.enviada.duplicado ? 'Pedido reforçado' : 'Solicitação enviada' }), h('p', { class: 'mudo', text: f.enviada.duplicado ? 'Este pedido já estava na fila. Reforçamos a solicitação existente.' : 'Prioridade não passa o pedido na frente sozinha.' }),
        h('div', { class: 'processo compacta forte', role: 'status' }, ic('relogio'), h('p', null, h('b', { text: 'Agora é só aguardar. ' }), 'A equipe da logística vai analisar e a resposta aparece em "Minhas solicitações". Não precisa enviar de novo nem cobrar por mensagem.')),
        h('div', { class: 'codigo', text: l.protocolo || '' }),
        h('div', { class: 'resumo-lista' }, [['Pedido', l.pedido], ['Prioridade', C.NIVEL[l.nivel]], l.paraQuando ? ['Para quando', root.SolComum.paraQuandoTxt(l.paraQuando)] : null, ['Data e horário', C.dataHora(l.criadoEm)], ['Status', C.STATUS[l.status]]].filter(Boolean).map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v })))),
        f.enviada.naoAchado ? h('div', { class: 'aviso', style: 'width:100%' }, ic('atualizar'), h('div', null, h('b', { text: 'Este pedido ainda não está no sistema. ' }), 'A equipe foi avisada para atualizar os dados. Assim que ele entrar, o andamento aparece em "Acompanhar pedidos". Se o número estava errado, fale com a expedição.')) : null,
        h('div', { class: 'acoes', style: 'justify-content:center' }, h('button', { class: 'btn primario', type: 'button', onclick: () => { estado.tela = 'minhas'; estado.visao = 'minhas'; desenhar(); root.scrollTo(0, 0); } }, ic('lista'), 'Ver minhas solicitações'), h('button', { class: 'btn', type: 'button', onclick: () => { f.etapa = 'form'; f.enviada = null; desenhar(); } }, 'Nova solicitação'))))];
    }
    const cab = h('div', { style: 'display:flex;flex-direction:column;gap:14px' }, C.cabecalho('raio', 'Precisa de prioridade no pedido?', 'Informe o pedido, explique a necessidade e acompanhe a análise da logística.'), faixaProcesso('prioridade'));
    if (f.etapa === 'revisar' && f.previa) {
      return [cab, h('section', { class: 'card' }, h('div', { class: 'card-titulo' }, h('h2', { text: 'Confirme a solicitação' })), previaPedido(f.previa),
        h('div', { class: 'resumo-lista', style: 'margin-top:12px' }, [['Prioridade', C.NIVEL[f.nivel]], ['Motivo', C.MOTIVO[f.motivo]], ['Para quando', root.SolComum.paraQuandoTxt(root.SolComum.corpoParaQuando(f.pq) ? { tipo: f.pq.tipo, data: f.pq.data } : null) || 'Não informado'], ['Solicitante', f.nome.trim()], ['Observação', f.observacao.trim() || '—']].map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v })))),
        h('div', { class: 'processo compacta forte', style: 'margin-top:12px', role: 'note' }, ic('relogio'), h('p', null, h('b', { text: 'Depois de enviar, aguarde. ' }), 'A análise é feita pela equipe da logística e não é na hora. Você recebe um número de acompanhamento e acompanha a resposta aqui.')),
        f.erro ? h('div', { class: 'erro', role: 'alert', style: 'margin-top:12px' }, ic('alerta'), f.erro) : null,
        h('div', { class: 'acoes' }, h('button', { class: 'btn primario', type: 'button', disabled: f.enviando, onclick: enviar }, ic('enviar'), f.enviando ? 'Enviando…' : 'Enviar solicitação'), h('button', { class: 'btn', type: 'button', disabled: f.enviando, onclick: () => { f.etapa = 'form'; f.erro = ''; desenhar(); } }, 'Voltar e corrigir')))];
    }
    return [cab, h('section', { class: 'card' }, h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); if (f.previa && soNumeros(f.previa.pedido) === soNumeros(f.pedido)) revisar(); else localizar(); } },
      h('div', null, h('label', { class: 'rotulo', for: 'p-pedido', text: '1. Número do pedido' }),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, h('input', { id: 'p-pedido', class: 'entrada', style: 'flex:1 1 200px', type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Ex.: 123456', value: f.pedido, oninput: (ev) => { f.pedido = ev.target.value; if (f.previa && soNumeros(f.previa.pedido) !== soNumeros(f.pedido)) { f.previa = null; } } }),
          h('button', { class: 'btn', type: 'button', disabled: f.buscando, onclick: localizar }, ic('busca'), f.buscando ? 'Localizando…' : 'Localizar pedido'))),
      f.previa ? previaPedido(f.previa) : null,
      f.previa ? [campoNivel(),
        h('div', null, h('label', { class: 'rotulo', for: 'p-motivo', text: '3. Motivo' }), h('select', { id: 'p-motivo', class: 'entrada', onchange: (ev) => { f.motivo = ev.target.value; } }, h('option', { value: '', text: 'Escolha o motivo', selected: !f.motivo }), Object.keys(C.MOTIVO).map((k) => h('option', { value: k, text: C.MOTIVO[k], selected: f.motivo === k })))),
        root.SolComum.campoParaQuando(f.pq, desenhar, 'p-pq', hojeISO()),
        h('div', null, h('label', { class: 'rotulo', for: 'p-obs', text: 'Observações adicionais' }), h('textarea', { id: 'p-obs', class: 'entrada', maxlength: '300', placeholder: 'Ex.: cliente tem prazo na sexta; retira na expedição', oninput: (ev) => { f.observacao = ev.target.value; } }, f.observacao), h('p', { class: 'dica', text: 'Quanto mais claro, mais rápido a logística decide.' })),
        estado.conta ? h('div', null, h('span', { class: 'rotulo', text: 'Solicitante' }), h('div', { class: 'previa', style: 'display:flex;align-items:center;gap:8px' }, ic('usuarioCheck'), h('b', { text: estado.conta.nome }), h('span', { class: 'mudo peq', text: 'login ' + estado.conta.login })))
          : h('div', null, h('label', { class: 'rotulo', for: 'p-nome', text: 'Seu nome' }), h('input', { id: 'p-nome', class: 'entrada', type: 'text', autocomplete: 'name', maxlength: '60', placeholder: 'Ex.: Ana (Vendas)', value: f.nome, oninput: (ev) => { f.nome = ev.target.value; } }), h('p', { class: 'dica' }, 'Quer acompanhar em qualquer aparelho e saber o que já pediu? ', h('button', { class: 'link-botao', type: 'button', onclick: () => { estado.tela = 'conta'; desenhar(); root.scrollTo(0, 0); } }, 'Crie seu acesso (opcional)'))),
        h('button', { class: 'btn primario', type: 'submit' }, 'Revisar solicitação', ic('seta'))] : h('p', { class: 'dica', text: 'Digite o número e toque em "Localizar pedido" para ver os dados dele antes de pedir.' }),
      f.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), f.erro) : null))];
  }

  /* ---------- avisar a expedição (ocorrência / informação sobre um pedido) ---------- */
  function irParaAviso(pedido, previa) { const a = estado.a; if (pedido && soNumeros(pedido) !== soNumeros(a.pedido)) { a.pedido = pedido; a.previa = previa && previa.achado ? previa : null; } else if (previa && !a.previa && previa.achado) a.previa = previa; a.erro = ''; a.enviado = null; estado.tela = 'avisar'; desenhar(); root.scrollTo(0, 0); }
  async function localizarA() {
    const a = estado.a; a.erro = '';
    const p = soNumeros(a.pedido);
    if (p.length < 4) { a.erro = 'Digite o número do pedido (só números).'; return desenhar(); }
    a.buscando = true; desenhar();
    try { const r = await api('/api/vendedoras/pedido?pedido=' + p); estado.atualizadoEm = r.atualizadoEm || estado.atualizadoEm; a.previa = r; } catch (e) { a.erro = e.message; a.previa = null; }
    a.buscando = false; desenhar();
  }
  async function enviarA() {
    const a = estado.a; a.erro = '';
    if (soNumeros(a.pedido).length < 4) a.erro = 'Digite o número do pedido (só números).';
    else if (!a.tipo) a.erro = 'Escolha o tipo de aviso.';
    else if (a.texto.trim().length < 5) a.erro = 'Escreva a informação para a expedição (mínimo 5 letras).';
    else if (!estado.conta && a.nome.trim().length < 2) a.erro = 'Diga seu nome para a equipe saber quem avisou.';
    if (a.erro) return desenhar();
    a.enviando = true; desenhar();
    try {
      const j = await api('/api/vendedoras/aviso', { method: 'POST', body: JSON.stringify({ pedido: soNumeros(a.pedido), tipo: a.tipo, texto: a.texto, pedidoPor: estado.conta ? estado.conta.nome : a.nome }) });
      if (!estado.conta) gravarLS(LS.nome, a.nome.trim());
      gravarLS(LS.avisos, [j.linha.id].concat(lerLS(LS.avisos, []).filter((x) => x !== j.linha.id)).slice(0, 60));
      a.enviado = { linha: j.linha, naoAchado: j.naoAchado }; a.pedido = ''; a.texto = ''; a.tipo = ''; a.previa = null;
      C.toast('Aviso enviado para a expedição.'); carregarAvisos(true);
    } catch (e) { a.erro = e.message; }
    a.enviando = false; desenhar();
  }
  function telaAvisar() {
    const a = estado.a;
    if (a.enviado) {
      const l = a.enviado.linha;
      return [h('section', { class: 'card' }, h('div', { class: 'protocolo-ok' }, h('div', { class: 'selo-ok' }, ic('ok')), h('h2', { text: 'Aviso enviado para a expedição' }),
        h('div', { class: 'codigo', text: l.protocolo || '' }),
        h('div', { class: 'resumo-lista' }, [['Pedido', l.pedido], ['Tipo', C.TIPO_AVISO[l.tipo]], ['Enviado em', C.dataHora(l.criadoEm)], ['Status', C.STATUS_AVISO[l.status]]].map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v })))),
        h('div', { class: 'processo compacta forte', role: 'status' }, ic('relogio'), h('p', null, h('b', { text: 'Agora é só aguardar. ' }), 'A equipe da expedição vai ver, tratar e responder. A resposta aparece em "Minhas solicitações" → "Avisos à expedição".')),
        a.enviado.naoAchado ? h('div', { class: 'aviso', style: 'width:100%' }, ic('atualizar'), h('div', null, h('b', { text: 'Este pedido ainda não está no sistema. ' }), 'A equipe também foi avisada para atualizar os dados. Se o número estava errado, fale com a expedição.')) : null,
        h('div', { class: 'acoes', style: 'justify-content:center' }, h('button', { class: 'btn primario', type: 'button', onclick: () => { estado.tela = 'minhas'; estado.sub = 'avisos'; desenhar(); root.scrollTo(0, 0); } }, ic('lista'), 'Ver meus avisos'), h('button', { class: 'btn', type: 'button', onclick: () => { a.enviado = null; desenhar(); } }, 'Novo aviso'))))];
    }
    const cab = h('div', { style: 'display:flex;flex-direction:column;gap:14px' }, C.cabecalho('comentario', 'Avisar a expedição', 'Tem uma informação ou ocorrência sobre um pedido (endereço, retirada, transportadora...)? Conte aqui para a equipe tratar.'), faixaProcesso('avisar'));
    return [cab, h('section', { class: 'card' }, h('form', { class: 'form', onsubmit: (ev) => { ev.preventDefault(); enviarA(); } },
      h('div', null, h('label', { class: 'rotulo', for: 'a-pedido', text: '1. Número do pedido' }),
        h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap' }, h('input', { id: 'a-pedido', class: 'entrada', style: 'flex:1 1 200px', type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Ex.: 123456', value: a.pedido, oninput: (ev) => { a.pedido = ev.target.value; if (a.previa && soNumeros(a.previa.pedido) !== soNumeros(a.pedido)) a.previa = null; } }),
          h('button', { class: 'btn', type: 'button', disabled: a.buscando, onclick: localizarA }, ic('busca'), a.buscando ? 'Localizando…' : 'Conferir pedido'))),
      a.previa ? previaPedido(a.previa) : null,
      h('div', null, h('label', { class: 'rotulo', for: 'a-tipo', text: '2. Tipo de aviso' }), h('select', { id: 'a-tipo', class: 'entrada', onchange: (ev) => { a.tipo = ev.target.value; } }, h('option', { value: '', text: 'Escolha o tipo', selected: !a.tipo }), Object.keys(C.TIPO_AVISO).map((k) => h('option', { value: k, text: C.TIPO_AVISO[k], selected: a.tipo === k })))),
      h('div', null, h('label', { class: 'rotulo', for: 'a-texto', text: '3. O que a expedição precisa saber' }), h('textarea', { id: 'a-texto', class: 'entrada', maxlength: '500', rows: '4', placeholder: 'Ex.: o cliente mudou o endereço de entrega para Rua X, 100, Santo André. Já avisei o cliente.', oninput: (ev) => { a.texto = ev.target.value; } }, a.texto), h('p', { class: 'dica', text: 'Escreva tudo que a equipe precisa para agir, sem depender de outra mensagem.' })),
      estado.conta ? h('div', null, h('span', { class: 'rotulo', text: 'Quem avisa' }), h('div', { class: 'previa', style: 'display:flex;align-items:center;gap:8px' }, ic('usuarioCheck'), h('b', { text: estado.conta.nome }), h('span', { class: 'mudo peq', text: 'login ' + estado.conta.login })))
        : h('div', null, h('label', { class: 'rotulo', for: 'a-nome', text: 'Seu nome' }), h('input', { id: 'a-nome', class: 'entrada', type: 'text', autocomplete: 'name', maxlength: '60', placeholder: 'Ex.: Ana (Vendas)', value: a.nome, oninput: (ev) => { a.nome = ev.target.value; } })),
      h('button', { class: 'btn primario', type: 'submit', disabled: a.enviando }, ic('enviar'), a.enviando ? 'Enviando…' : 'Enviar aviso'),
      a.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), a.erro) : null))];
  }
  async function carregarAvisos(silencioso) {
    try { estado.avisos = await api('/api/vendedoras/avisos?ids=' + encodeURIComponent(lerLS(LS.avisos, []).join(',')) + '&nome=' + encodeURIComponent((estado.conta && estado.conta.nome) || lerLS(LS.nome, ''))); estado.avisosErro = ''; } catch (e) { estado.avisosErro = e.message; }
    atualizarSelo();
    if (!silencioso || ['minhas', 'exportar'].includes(estado.tela)) desenhar();
  }
  const cartaoAviso = (l) => h('button', { class: 'cartao-lista st-' + l.status, type: 'button', onclick: () => { estado.abertoAviso = l.id; desenhar(); } },
    h('div', { class: 'l1' }, h('b', { class: 'num', text: 'Pedido ' + l.pedido }), C.selo(C.TIPO_AVISO[l.tipo], 'normal', true), C.selo(C.STATUS_AVISO[l.status], l.status), h('span', { class: 'mudo peq', style: 'margin-left:auto', text: l.protocolo || '' })),
    h('div', { class: 'l2' }, h('span', { text: 'Enviado em ' + C.dataHora(l.criadoEm) }), h('span', { text: 'Atualizado há ' + C.duracao(l.atualizadoEm || l.criadoEm) }), l.resposta ? h('span', { style: 'color:var(--tinta-2)', text: 'Expedição: ' + l.resposta }) : null,
      l.foraDoSc9 ? h('span', { class: 'aguarde', text: 'Este pedido ainda não está no sistema: a equipe foi avisada para atualizar os dados.' }) : null, l.status === 'recebido' ? h('span', { class: 'aguarde', text: 'Aguarde: a expedição ainda vai ver este aviso.' }) : null));
  function gavetaAviso(l) {
    const fecha = () => { estado.abertoAviso = null; estado.gavAnim = null; desenhar(); };
    const abre = estado.gavAnim !== l.id ? ' abre' : ''; estado.gavAnim = l.id;
    return [h('div', { class: 'gaveta-fundo' + abre, onclick: fecha }),
      h('aside', { class: 'gaveta' + abre, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Aviso ' + (l.protocolo || l.pedido) },
        h('div', { class: 'gaveta-cab' }, h('div', null, h('p', { class: 'mudo peq', text: l.protocolo || 'Aviso' }), h('h3', { class: 'num', text: 'Pedido ' + l.pedido }), h('div', { style: 'display:flex;gap:6px;margin-top:8px;flex-wrap:wrap' }, C.selo(C.TIPO_AVISO[l.tipo], 'normal', true), C.selo(C.STATUS_AVISO[l.status], l.status))), h('button', { class: 'btn peq fantasma', type: 'button', 'aria-label': 'Fechar', onclick: fecha }, ic('fechar'))),
        h('div', { class: 'gaveta-corpo' },
          l.foraDoSc9 ? h('div', { class: 'aviso' }, ic('atualizar'), h('div', null, h('b', { text: 'Este pedido ainda não está no sistema. ' }), 'A equipe foi avisada para atualizar os dados.')) : null,
          h('div', { class: 'resumo-lista', style: 'margin-top:0' }, [['O que você informou', l.texto], ['Enviado em', C.dataHora(l.criadoEm)], ['Última atualização', C.dataHora(l.atualizadoEm)]].map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v || '—' })))),
          l.resposta ? h('div', { class: 'ok', style: 'background:var(--azul-claro);border-color:var(--azul-borda);color:var(--azul-escuro)' }, ic('comentario'), h('div', null, h('b', { style: 'display:block', text: 'Resposta da expedição' }), l.resposta)) : null,
          h('div', null, h('p', { class: 'bloco-titulo', text: 'Histórico' }), h('ol', { class: 'hist', 'aria-label': 'Histórico do aviso' }, (l.historico || []).slice().reverse().map((x) => h('li', null, h('span', { class: 'hora', text: C.dataHora(x.em) }), ' ', h('b', { text: x.status ? C.STATUS_AVISO[x.status] || x.status : '' }), x.texto ? (x.status ? ' · ' : '') + x.texto : ''))))))];
  }
  const abasMinhas = () => h('div', { class: 'abas-pequenas abas-3', role: 'group', 'aria-label': 'O que mostrar' },
    h('button', { type: 'button', 'aria-pressed': String(estado.sub === 'prioridades'), onclick: () => { estado.sub = 'prioridades'; desenhar(); }, text: 'Prioridades' }), h('button', { type: 'button', 'aria-pressed': String(estado.sub === 'avisos'), onclick: () => { estado.sub = 'avisos'; carregarAvisos(true); desenhar(); }, text: 'Avisos à expedição' }), h('button', { type: 'button', 'aria-pressed': String(estado.sub === 'acompanho'), onclick: () => { estado.sub = 'acompanho'; carregarSeguindo(true); desenhar(); }, text: 'Acompanho' + (estado.seguindo.length ? ' (' + estado.seguindo.length + ')' : '') }));
  function corpoAvisos() {
    const meus = (estado.avisos && estado.avisos.meus) || [], blocos = [];
    if (estado.avisosErro) blocos.push(h('div', { class: 'erro' }, ic('alerta'), estado.avisosErro));
    if (!estado.avisos && !estado.avisosErro) blocos.push(C.esqueleto(2));
    else if (estado.avisos) blocos.push(h('section', { class: 'card', 'aria-label': 'Avisos à expedição' }, meus.length ? [meus.map(cartaoAviso), h('p', { class: 'dica', style: 'margin-top:12px', text: (estado.conta ? 'Avisos do seu login, em qualquer aparelho.' : 'Estes avisos são deste aparelho. Crie seu acesso para vê-los em qualquer aparelho.') + ' Atualiza sozinho a cada minuto.' })]
      : [C.vazio('comentario', 'Nenhum aviso ainda', 'Quando você avisar a expedição sobre um pedido, ele aparece aqui com a resposta da equipe.'), h('div', { class: 'acoes', style: 'justify-content:center' }, h('button', { class: 'btn primario peq', type: 'button', onclick: () => irParaAviso('') }, ic('comentario'), 'Avisar a expedição'))]));
    const aberto = estado.abertoAviso && meus.find((x) => x.id === estado.abertoAviso);
    if (aberto) blocos.push(...gavetaAviso(aberto));
    return blocos;
  }

  /* ---------- minhas solicitações ---------- */
  async function carregarPrioridades(silencioso) {
    const antes = estado.atualizadoEm + '|' + (estado.conta && estado.conta.login);
    try {
      const j = await api('/api/vendedoras/prioridades?ids=' + encodeURIComponent(lerLS(LS.meus, []).join(',')) + '&nome=' + encodeURIComponent((estado.conta && estado.conta.nome) || lerLS(LS.nome, ''))); estado.prio = j; estado.prioErro = '';
      if (j.baseEm && (!estado.atualizadoEm || j.baseEm > estado.atualizadoEm)) estado.atualizadoEm = j.baseEm;
      if (j.sessaoRecusada && estado.conta) { estado.conta = null; gravarLS(LS.sessao, null); C.toast('Sua sessão acabou. Entre de novo para ver as solicitações do seu login.', 'erro'); }
    } catch (e) { estado.prioErro = e.message; }
    atualizarSelo();
    if (!silencioso || ['minhas', 'exportar'].includes(estado.tela) || antes !== estado.atualizadoEm + '|' + (estado.conta && estado.conta.login)) desenhar();
  }
  const cartaoSolicitacao = (l) => h('button', { class: 'cartao-lista nv-' + l.nivel, type: 'button', onclick: () => { estado.aberta = l.id; desenhar(); } },
    h('div', { class: 'l1' }, h('b', { class: 'num', text: 'Pedido ' + l.pedido }), C.selo(C.NIVEL[l.nivel], l.nivel), C.selo(C.STATUS[l.status], l.status), l.reforco ? C.selo('Você reforçou', 'normal', true) : null, h('span', { class: 'mudo peq', style: 'margin-left:auto', text: l.protocolo || '' })),
    h('div', { class: 'l2' }, h('span', { text: 'Pedida em ' + C.dataHora(l.criadoEm) }), h('span', { text: 'Atualizada há ' + C.duracao(l.atualizadoEm || l.criadoEm) }), l.resposta ? h('span', { style: 'color:var(--tinta-2)', text: 'Equipe: ' + l.resposta }) : null, l.foraDoSc9 ? h('span', { class: 'aguarde', text: 'Este pedido ainda não está no sistema: a equipe foi avisada para atualizar os dados.' }) : null, ['recebida', 'em_analise'].includes(l.status) ? h('span', { class: 'aguarde', text: 'Aguarde: a equipe da logística ainda vai analisar.' }) : null, l.retorno && l.retorno.setor && l.status !== 'concluida' ? h('span', { text: 'Setor responsável: ' + l.retorno.setor }) : null, l.status === 'aguardando_retorno' ? h('span', { class: 'aguarde', text: 'A logística precisa de uma resposta sua: toque para responder.' }) : null));
  // Retorno da central de gestão: o que a vendedora precisa saber, em linguagem simples (sem nomes nem observações internas).
  async function enviarRespostaPrio(l) {
    const r = estado.respPrio[l.id] || (estado.respPrio[l.id] = { texto: '', enviando: false, erro: '' });
    if (r.texto.trim().length < 1) { r.erro = 'Escreva a sua resposta.'; return desenhar(); }
    r.enviando = true; r.erro = ''; desenhar();
    try {
      await api('/api/vendedoras/prioridade/resposta', { method: 'POST', body: JSON.stringify({ id: l.id, ids: lerLS(LS.meus, []), nome: estado.conta ? estado.conta.nome : lerLS(LS.nome, ''), texto: r.texto.trim() }) });
      r.texto = ''; C.toast('Resposta enviada para a logística.'); await carregarPrioridades(true);
    } catch (e) { r.erro = e.message || 'Não consegui enviar agora.'; }
    r.enviando = false; desenhar();
  }
  function blocoRetorno(l) {
    const r = l.retorno; if (!r) return null;
    const dec = r.decisao === 'aprovada' ? 'Prioridade aprovada' + (r.decisaoEm ? ' em ' + C.dataHora(r.decisaoEm) : '') : r.decisao === 'recusada' ? 'Prioridade não aprovada' + (r.decisaoEm ? ' em ' + C.dataHora(r.decisaoEm) : '') : 'Aguardando a análise da logística';
    const conversa = (l.historico || []).filter((x) => x.de);
    const rp = estado.respPrio[l.id] || { texto: '', enviando: false, erro: '' };
    return h('div', { class: 'gx-ret', 'aria-label': 'Andamento da sua solicitação' },
      h('p', { class: 'bloco-titulo', text: 'Andamento' }),
      h('div', { class: 'resumo-lista', style: 'margin-top:0' }, [['Solicitação recebida', C.dataHora(r.recebidaEm)], ['Decisão da logística', dec], ['Setor responsável', r.setor || 'Ainda não definido'], ['Situação', r.situacao], ['Última atualização', C.dataHora(r.atualizadoEm)]].map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v })))),
      r.justificativa ? h('div', { class: 'aviso' }, ic('comentario'), h('div', null, h('b', { style: 'display:block', text: 'Por quê' }), r.justificativa)) : null,
      r.conclusao ? h('div', { class: 'ok' }, ic('okCirculo'), h('div', null, h('b', { style: 'display:block', text: 'Solicitação concluída em ' + C.dataHora(r.conclusao.em) }), r.conclusao.texto)) : null,
      r.aguardaVoce ? h('div', { class: 'aviso' }, ic('alerta'), h('div', null, h('b', { style: 'display:block', text: 'A logística precisa de uma resposta sua' }), r.pergunta || '')) : null,
      conversa.length ? h('div', { style: 'display:grid;gap:8px' }, conversa.map((x) => h('div', { class: 'gx-balao' + (x.de === 'voce' ? ' voce' : '') }, h('span', { class: 'mudo peq', style: 'display:block', text: (x.de === 'voce' ? 'Você' : 'Logística') + ' · ' + C.dataHora(x.em) }), x.texto))) : null,
      ['concluida', 'nao_aprovada'].includes(l.status) || l.reforco ? null : h('div', null,
        h('label', { class: 'rotulo', for: 'rp-' + l.id, text: r.aguardaVoce ? 'Sua resposta' : 'Quer acrescentar algo? (a logística lê)' }),
        h('textarea', { id: 'rp-' + l.id, class: 'entrada', maxlength: '500', placeholder: 'Escreva aqui', oninput: (ev) => { (estado.respPrio[l.id] = estado.respPrio[l.id] || { texto: '', enviando: false, erro: '' }).texto = ev.target.value; } }, rp.texto),
        rp.erro ? h('div', { class: 'erro', role: 'alert', style: 'margin-top:8px' }, ic('alerta'), rp.erro) : null,
        h('button', { class: 'btn peq' + (r.aguardaVoce ? ' primario' : ''), style: 'margin-top:8px', type: 'button', disabled: rp.enviando, onclick: () => enviarRespostaPrio(l) }, ic('enviar'), rp.enviando ? 'Enviando…' : 'Enviar')));
  }
  function gavetaSolicitacao(l) {
    const fecha = () => { estado.aberta = null; estado.gavAnim = null; desenhar(); };
    const abre = estado.gavAnim !== l.id ? ' abre' : ''; estado.gavAnim = l.id;
    return [h('div', { class: 'gaveta-fundo' + abre, onclick: fecha }),
      h('aside', { class: 'gaveta' + abre, role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Solicitação ' + (l.protocolo || l.pedido) },
        h('div', { class: 'gaveta-cab' }, h('div', null, h('p', { class: 'mudo peq', text: l.protocolo || 'Solicitação' }), h('h3', { class: 'num', text: 'Pedido ' + l.pedido }), h('div', { style: 'display:flex;gap:6px;margin-top:8px;flex-wrap:wrap' }, C.selo(C.NIVEL[l.nivel], l.nivel), C.selo(C.STATUS[l.status], l.status))), h('button', { class: 'btn peq fantasma', type: 'button', 'aria-label': 'Fechar', onclick: fecha }, ic('fechar'))),
        h('div', { class: 'gaveta-corpo' },
          l.foraDoSc9 ? h('div', { class: 'aviso' }, ic('atualizar'), h('div', null, h('b', { text: 'Este pedido ainda não está no sistema. ' }), 'A equipe foi avisada para atualizar os dados. Quando ele entrar, o andamento aparece em "Acompanhar pedidos".')) : null,
          h('div', { class: 'resumo-lista', style: 'margin-top:0' }, [['Motivo', C.MOTIVO[l.motivo] || '—'], ['Para quando', root.SolComum.paraQuandoTxt(l.paraQuando) || 'Não informado'], ['Pedida em', C.dataHora(l.criadoEm)], ['Observação', l.observacao || '—'], ['Última atualização', C.dataHora(l.atualizadoEm)]].map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v })))),
          blocoRetorno(l),
          l.resposta ? h('div', { class: 'ok', style: 'background:var(--azul-claro);border-color:var(--azul-borda);color:var(--azul-escuro)' }, ic('comentario'), h('div', null, h('b', { style: 'display:block', text: 'Resposta da logística' }), l.resposta)) : null,
          h('div', null, h('p', { class: 'bloco-titulo', text: 'Histórico' }), h('ol', { class: 'hist', 'aria-label': 'Histórico da solicitação' }, (l.historico || []).slice().reverse().map((x) => h('li', null, h('span', { class: 'hora', text: C.dataHora(x.em) }), ' ', h('b', { text: x.status ? C.STATUS[x.status] || x.status : '' }), x.texto ? (x.status ? ' · ' : '') + x.texto : ''))))))];
  }
  function telaMinhasAntiga() {
    const meus = (estado.prio && estado.prio.meus) || [];
    const blocos = [faixaProcesso('minhas', true), C.cabecalho('lista', 'Minhas solicitações (formato antigo)', 'As mesmas solicitações em abas separadas: prioridades, avisos e quem você acompanha.'),
      h('div', { class: 'acoes' }, h('button', { class: 'btn peq', type: 'button', onclick: () => { estado.minhasAntiga = false; desenhar(); root.scrollTo(0, 0); } }, ic('voltar') , 'Voltar à lista única'))];
    blocos.push(abasMinhas());
    if (estado.sub === 'avisos') return blocos.concat(corpoAvisos());
    if (estado.sub === 'acompanho') return blocos.concat([cartaoSeguindo() || h('section', { class: 'card' }, C.vazio('relogio', 'Você ainda não acompanha nenhum pedido', 'Consulte um pedido e toque em "Acompanhar este pedido". Aqui aparece a situação de cada um e o que mudou desde a última vez.'))]);
    if (estado.prioErro) blocos.push(h('div', { class: 'erro' }, ic('alerta'), estado.prioErro));
    if (!estado.prio && !estado.prioErro) blocos.push(C.esqueleto(2));
    else if (estado.prio) blocos.push(h('section', { class: 'card', 'aria-label': 'Minhas solicitações' }, meus.length ? [meus.map(cartaoSolicitacao), h('p', { class: 'dica', style: 'margin-top:12px', text: estado.conta ? 'Lista do seu login, em qualquer aparelho. Atualiza sozinha a cada minuto.' : 'Esta lista é deste aparelho. Crie seu acesso para vê-la em qualquer aparelho. Atualiza sozinha a cada minuto.' })] : C.vazio('caixaEntrada', 'Nenhuma solicitação ainda', 'Quando você pedir prioridade em um pedido, ele aparece aqui com o protocolo e o andamento.')));
    const aberta = estado.aberta && meus.find((x) => x.id === estado.aberta);
    if (aberta) blocos.push(...gavetaSolicitacao(aberta));
    return blocos;
  }

  /* ---------- respostas novas: selo em "Minhas" e número no título da aba ---------- */
  // Um item tem "resposta nova" quando já tem resposta (ou foi encerrado) e a última atualização ainda não foi vista neste aparelho. Ver = abrir o item
  // ou tocar em "Marcar tudo como visto". Na primeira vez (sem nada guardado) o que já existe vira "visto": o selo só conta o que chegar depois.
  const FINAIS_MINHAS = ['concluida', 'negada', 'nao_aprovada', 'aprovada', 'resolvido'];
  function itensComResposta() {
    const SV = root.SolicitacoesVend, lista = [];
    const pos = (tipo, l) => { if (l && l.id && (l.resposta || FINAIS_MINHAS.includes(l.status) || (l.retorno && l.retorno.visivel) || l.status === 'aguardando_vendedora' || (l.mensagens || []).some((m) => m.de === 'equipe'))) lista.push({ chave: tipo + ':' + l.id, quando: l.atualizadoEm || l.criadoEm || '' }); };
    ((estado.prio && estado.prio.meus) || []).forEach((l) => pos('p', l)); ((estado.avisos && estado.avisos.meus) || []).forEach((l) => pos('a', l)); (SV ? SV.todas() : []).forEach((l) => pos('s', l));
    return lista;
  }
  const tudoCarregado = () => Boolean((estado.prio || estado.prioErro) && (estado.avisos || estado.avisosErro) && (!root.SolicitacoesVend || root.SolicitacoesVend.carregada() || root.SolicitacoesVend.erro()));
  function novosMinhas() {
    let vistos = lerLS(LS.vistos, null);
    if (!vistos) { if (!tudoCarregado()) return []; vistos = {}; itensComResposta().forEach((x) => { vistos[x.chave] = x.quando; }); gravarLS(LS.vistos, vistos); }
    return itensComResposta().filter((x) => vistos[x.chave] !== x.quando).map((x) => x.chave);
  }
  function marcarVistos(chaves) {
    if (!chaves.length) return; const vistos = lerLS(LS.vistos, {}) || {}, por = new Map(itensComResposta().map((x) => [x.chave, x.quando]));
    chaves.forEach((c) => { if (por.has(c)) vistos[c] = por.get(c); }); gravarLS(LS.vistos, vistos); atualizarSelo();
  }
  // Atualiza o número no botão "Minhas" e no título SEM redesenhar a tela (roda a cada minuto, mesmo fora da aba Minhas).
  function atualizarSelo() {
    const n = novosMinhas().length, el = root.document.getElementById('selo-minhas');
    if (el) { el.textContent = String(n); el.hidden = !n; }
    const sem = root.document.title.replace(/^\(\d+\) /, ''); root.document.title = (n ? '(' + n + ') ' : '') + sem;
  }
  let tiquesOculta = 0;
  async function atualizarEmSilencio() {
    // aba em segundo plano: o título é o aviso, mas só consulta de 3 em 3 minutos (3 GETs por minuto por aba pesam no limite do IP do escritório)
    if (root.document && root.document.hidden && (tiquesOculta = (tiquesOculta + 1) % 3) !== 0) return;
    if (!chaveLink || estado.f.enviando || !(estado.conta || lerLS(LS.meus, []).length || lerLS(LS.avisos, []).length || lerLS('sc9v_solic', []).length)) return;
    await Promise.all([carregarPrioridades(true), carregarAvisos(true), root.SolicitacoesVend ? root.SolicitacoesVend.carregar(true) : null]);
    atualizarSelo();
  }
  root.setInterval(atualizarEmSilencio, 60000);

  /* ---------- Minhas: uma lista só (prioridades + avisos + solicitações da Central) ---------- */
  const PRIO_ATIVAS = ['recebida', 'em_analise', 'aprovada', 'em_atendimento', 'aguardando_retorno'];
  const TIPOS_MINHAS = [['', 'Tudo'], ['prioridades', 'Prioridades'], ['avisos', 'Avisos à expedição'], ['solic', 'Solicitações à logística']];
  function itensMinhas() {
    const SV = root.SolicitacoesVend, itens = [];
    const novos = new Set(novosMinhas()), com = (chave, no) => (novos.has(chave) ? h('div', { class: 'minha-nova' }, h('span', { class: 'selo laranja', text: 'Resposta nova' }), no) : no);
    ((estado.prio && estado.prio.meus) || []).forEach((l) => itens.push({ tipo: 'prioridades', chave: 'p:' + l.id, ativo: PRIO_ATIVAS.includes(l.status), quando: l.atualizadoEm || l.criadoEm || '', no: com('p:' + l.id, cartaoSolicitacao(l)) }));
    ((estado.avisos && estado.avisos.meus) || []).forEach((l) => itens.push({ tipo: 'avisos', chave: 'a:' + l.id, ativo: l.status !== 'resolvido', quando: l.atualizadoEm || l.criadoEm || '', no: com('a:' + l.id, cartaoAviso(l)) }));
    (SV ? SV.todas() : []).forEach((l) => itens.push({ tipo: 'solic', chave: 's:' + l.id, ativo: root.SolComum.ATIVOS.includes(l.status), quando: l.atualizadoEm || l.criadoEm || '', no: com('s:' + l.id, SV.cartao(l)) }));
    return itens.sort((a, b) => String(b.quando).localeCompare(String(a.quando)));
  }
  function telaMinhas() {
    if (estado.minhasAntiga) return telaMinhasAntiga();
    // atalhos antigos (sub = 'avisos' vindo de "Ver meus avisos"; 'acompanho') continuam levando ao lugar certo
    if (estado.sub === 'avisos') { estado.tipoMinhas = 'avisos'; estado.filtroMinhas = 'abertas'; estado.sub = 'todas'; }
    if (estado.sub === 'acompanho') { estado.filtroMinhas = 'acompanho'; estado.sub = 'todas'; }
    const SV = root.SolicitacoesVend, todos = itensMinhas(), tipo = estado.tipoMinhas, f = estado.filtroMinhas;
    const doTipo = todos.filter((x) => !tipo || x.tipo === tipo), abertas = doTipo.filter((x) => x.ativo), fechadas = doTipo.filter((x) => !x.ativo);
    const carregando = (!estado.prio && !estado.prioErro) || (!estado.avisos && !estado.avisosErro) || (SV && !SV.carregada() && !SV.erro());
    const erros = [estado.prioErro, estado.avisosErro, SV && SV.erro()].filter(Boolean);
    const filtro = (id, nome, n) => h('button', { type: 'button', 'aria-pressed': String(f === id), onclick: () => { estado.filtroMinhas = id; estado.aberta = null; estado.abertoAviso = null; if (SV) SV.fechar(); desenhar(); } }, nome + ' (' + n + ')');
    const blocos = [faixaProcesso('minhas', true), C.cabecalho('lista', 'Minhas solicitações', 'Tudo o que é seu em uma lista só: prioridades, avisos à expedição e pedidos à logística. A resposta aparece aqui, sem precisar mandar mensagem.'),
      h('div', { class: 'abas-pequenas abas-3', role: 'group', 'aria-label': 'Mostrar' }, filtro('abertas', 'Abertas', abertas.length), filtro('concluidas', 'Concluídas', fechadas.length), filtro('acompanho', 'Acompanho', estado.seguindo.length)),
      f !== 'acompanho' ? h('div', { class: 'sol-tipos-minhas', role: 'group', 'aria-label': 'Tipo de solicitação' }, TIPOS_MINHAS.map(([id, nome]) => h('button', { class: 'chip', type: 'button', 'aria-pressed': String(tipo === id), onclick: () => { estado.tipoMinhas = id; desenhar(); } }, nome))) : null];
    const nNovos = novosMinhas().length;
    if (nNovos) blocos.push(h('div', { class: 'aviso', role: 'status' }, ic('comentario'), h('div', null, h('b', { text: nNovos === 1 ? '1 resposta nova da logística. ' : nNovos + ' respostas novas da logística. ' }), 'Elas estão marcadas na lista.', h('div', { class: 'acoes', style: 'margin-top:8px' }, h('button', { class: 'btn peq', type: 'button', onclick: () => { marcarVistos(todos.map((x) => x.chave)); desenhar(); } }, ic('ok'), 'Marcar tudo como visto')))));
    erros.forEach((m) => blocos.push(h('div', { class: 'erro', role: 'alert' }, ic('alerta'), m)));
    if (f === 'acompanho') blocos.push(cartaoSeguindo() || h('section', { class: 'card' }, C.vazio('relogio', 'Você ainda não acompanha nenhum pedido', 'Consulte um pedido e toque em "Acompanhar este pedido". Aqui aparece a situação de cada um e o que mudou desde a última vez.')));
    else if (carregando && !todos.length) blocos.push(C.esqueleto(2));
    else {
      const lista = f === 'concluidas' ? fechadas : abertas;
      blocos.push(h('section', { class: 'card', 'aria-label': f === 'concluidas' ? 'Concluídas' : 'Abertas' }, lista.length ? lista.map((x) => x.no)
        : C.vazio('lista', f === 'concluidas' ? 'Nada concluído ainda' : 'Nada em aberto', todos.length ? 'Troque o filtro acima para ver o resto.' : 'Quando você pedir prioridade, avisar a expedição ou pedir algo à logística, aparece aqui com o número de acompanhamento e a resposta.'),
        h('p', { class: 'dica', style: 'margin-top:12px', text: (estado.conta ? 'Lista do seu login, em qualquer aparelho.' : 'Esta lista é deste aparelho. Crie seu acesso para vê-la em qualquer aparelho.') + ' Atualiza sozinha a cada minuto.' })));
    }
    const pAberta = estado.aberta && ((estado.prio && estado.prio.meus) || []).find((x) => x.id === estado.aberta), aAberto = estado.abertoAviso && ((estado.avisos && estado.avisos.meus) || []).find((x) => x.id === estado.abertoAviso);
    if (pAberta) { blocos.push(...gavetaSolicitacao(pAberta)); marcarVistos(['p:' + pAberta.id]); }
    if (aAberto) { blocos.push(...gavetaAviso(aAberto)); marcarVistos(['a:' + aAberto.id]); }
    if (SV) { blocos.push(...SV.gavetaAberta()); if (SV.abertaId()) marcarVistos(['s:' + SV.abertaId()]); }
    blocos.push(h('p', { class: 'dica' }, 'Prefere ver separado? ', h('button', { class: 'btn peq fantasma', type: 'button', onclick: () => { estado.minhasAntiga = true; desenhar(); root.scrollTo(0, 0); } }, 'Abrir no formato antigo (abas separadas)')));
    return blocos;
  }

  /* ---------- Central de solicitações (solicitacoes-vend.js): aba "Solicitar" ---------- */
  const cfgSolic = {
    anexar: (id) => { cfgSolic.irPara('minhas'); estado.filtroMinhas = 'abertas'; estado.tipoMinhas = ''; if (root.SolicitacoesVend) { root.SolicitacoesVend.abrirSolicitacao(id); root.SolicitacoesVend.carregar(true); } desenhar(); },
    baixar: baixarArquivo, visto: (id) => marcarVistos(['s:' + id]),
    bloqueados: LISTA_BLOQUEADOS ? () => (root.BloqueadosUI ? root.BloqueadosUI.total(ctxBloqueados) : null) : null,
    api, conta: () => estado.conta, redesenhar: () => desenhar(), faixa: (modo) => faixaProcesso(modo), aoCarregar: () => { atualizarSelo(); return ['minhas', 'exportar'].includes(estado.tela); },
    irPara: (tela, sub) => { if (sub && root.SolicitacoesVend) root.SolicitacoesVend.abrirSub(sub); estado.tela = tela; estado.aberta = null; if (tela === 'minhas') { carregarAvisos(true); if (!estado.prio) carregarPrioridades(true); } desenhar(); root.scrollTo(0, 0); },
    repetir: (l) => { const guiado = root.VendInicio && root.VendInicio.guiado(l.tipo); estado.tela = guiado ? 'inicio' : 'solicitar'; if (guiado) root.VendInicio.repetir(l); else root.SolicitacoesVend.repetir(l); desenhar(); root.scrollTo(0, 0); }
  };
  if (root.SolicitacoesVend) root.SolicitacoesVend.ligar(cfgSolic);
  if (root.VendInicio) root.VendInicio.ligar(cfgSolic);
  /* ---------- pedidos bloqueados (bloqueados-ui.js) ---------- */
  const ctxBloqueados = {
    chave: 'vend', pedir: (consulta, opc) => api('/api/vendedoras/bloqueados' + consulta, opc), redesenhar: () => { if (['bloqueados', 'inicio', 'rastrear'].includes(estado.tela)) desenhar(); },
    abrir: (pedido) => { estado.tela = 'rastrear'; estado.digitado = pedido; consultar(pedido); root.scrollTo(0, 0); }
  };
  function atalhoBloqueados() {
    if (!LISTA_BLOQUEADOS || !root.BloqueadosUI) return null;
    const n = root.BloqueadosUI.total(ctxBloqueados);
    return h('button', { class: 'btn blq-atalho', type: 'button', onclick: () => { cfgSolic.irPara('bloqueados'); } }, ic('cadeado'), 'Pedidos bloqueados' + (n == null ? '' : ' (' + n + ')'));
  }
  function telaBloqueados() {
    if (!root.BloqueadosUI) return [h('div', { class: 'erro', role: 'alert' }, ic('alerta'), 'Não consegui carregar esta tela. Recarregue a página.')];
    return [h('div', { class: 'acoes', style: 'margin:0' }, h('button', { class: 'btn peq', type: 'button', onclick: () => cfgSolic.irPara('inicio') }, ic('voltar'), 'Voltar')),
      C.cabecalho('cadeado', 'Pedidos bloqueados', 'Pedidos parados por crédito ou estoque. Toque num pedido para ver o andamento.'),
      ...root.BloqueadosUI.tela(ctxBloqueados)];
  }
  function telaSolicitar() {
    if (!root.SolicitacoesVend) return [h('div', { class: 'erro', role: 'alert' }, ic('alerta'), 'Não consegui carregar esta aba. Recarregue a página.')];
    root.SolicitacoesVend.ligar(cfgSolic);
    return [h('div', { class: 'acoes', style: 'margin:0' }, h('button', { class: 'btn peq', type: 'button', onclick: () => cfgSolic.irPara('inicio') }, ic('voltar'), 'Voltar')), ...root.SolicitacoesVend.tela()];
  }

  /* ---------- tela ---------- */
  const NAV = [['rastrear', 'busca', 'Acompanhar pedido', 'Acompanhar'], ['inicio', 'enviar', 'Pedir ajuda', 'Pedir ajuda'], ['minhas', 'lista', 'Minhas solicitações', 'Minhas'], ['exportar', 'baixar', 'Exportar planilhas', 'Exportar']];
  const DO_INICIO = ['inicio', 'prioridade', 'avisar', 'solicitar', 'bloqueados']; // os formulários antigos contam como "Pedir ajuda" na barra
  // Tirar da tela um campo que está sendo digitado dispara o "change" dele NO MEIO do redesenho, que pedia outro redesenho por dentro
  // (e pausava o vídeo). O segundo pedido agora espera o primeiro terminar.
  let desenhando = false;
  function desenhar() {
    if (desenhando) { root.setTimeout(desenhar, 0); return; }
    desenhando = true;
    try { desenharTela(); } finally { desenhando = false; }
  }
  function desenharTela() {
    // redesenhar tira o vídeo de "como usar" da tela cheia: enquanto ela assiste assim, o redesenho fica para quando sair
    if (root.VendVideo && root.VendVideo.adiar(desenhar)) return;
    const foco = root.document.activeElement && root.document.activeElement.id ? root.document.activeElement.id : '';
    const digitando = root.document.activeElement, cursor = digitando && digitando.tagName === 'TEXTAREA' ? [digitando.selectionStart, digitando.selectionEnd] : null;
    const y = root.scrollY;
    const gav = root.document.querySelector('.gaveta-corpo'), gavY = gav ? gav.scrollTop : 0, gavNome = gav ? gav.parentNode.getAttribute('aria-label') : '';
    const topo = h('header', { class: 'topo' }, h('div', { class: 'topo-in' }, C.marca('Acompanhamento de pedidos'),
      chaveLink ? h('nav', { class: 'nav', 'aria-label': 'Principal' }, NAV.map(([id, i, nome, curto]) => h('button', { type: 'button', 'aria-label': nome, 'aria-current': (id === 'inicio' ? DO_INICIO.includes(estado.tela) : estado.tela === id) ? 'page' : null, onclick: () => { estado.tela = id; estado.aberta = null; if (root.SolicitacoesVend) root.SolicitacoesVend.fechar(); if ((id === 'minhas' || id === 'exportar') && !estado.prio) carregarPrioridades(); if (id === 'minhas' || id === 'exportar') { carregarAvisos(true); if (root.SolicitacoesVend) root.SolicitacoesVend.carregar(true); } desenhar(); root.scrollTo(0, 0); } }, ic(i), h('span', { class: 'longo', text: nome }), h('span', { class: 'curto', text: curto }), id === 'minhas' ? h('span', { class: 'selo-nav', id: 'selo-minhas', hidden: !novosMinhas().length, role: 'status', 'aria-label': 'respostas novas', text: String(novosMinhas().length) }) : null))) : null,
      chaveLink ? h('div', { class: 'topo-lado' }, estado.atualizadoEm ? h('span', { class: 'atualizado' + (idadeBaseH() > LIMITE_BASE_VELHA_H ? ' velha' : ''), title: 'Dados atualizados em ' + C.dataHora(estado.atualizadoEm) }, h('i', { class: 'ponto' }), h('span', { class: 'rotulo-hora', text: 'Atualizado às ' }), C.horaBR(estado.atualizadoEm)) : null,
        h('button', { class: 'btn peq conta-botao' + (estado.tela === 'conta' ? ' ativo' : ''), type: 'button', 'aria-label': estado.conta ? 'Seu acesso: ' + estado.conta.nome : 'Criar acesso ou entrar', onclick: () => { estado.tela = 'conta'; estado.aberta = null; desenhar(); root.scrollTo(0, 0); } }, ic(estado.conta ? 'usuarioCheck' : 'usuario'), h('span', { class: 'conta-nome', text: estado.conta ? estado.conta.nome.split(' ')[0] : 'Entrar' }))) : null));
    let corpo;
    if (!chaveLink) corpo = [h('div', { class: 'erro', role: 'alert' }, ic('alerta'), 'Este link está incompleto. Peça o link das vendedoras à logística.')];
    else corpo = estado.tela === 'inicio' && root.VendInicio ? [root.VendInicio.tela()] : estado.tela === 'solicitar' ? telaSolicitar() : estado.tela === 'avisar' ? telaAvisar() : estado.tela === 'prioridade' ? telaPrioridade() : estado.tela === 'minhas' ? telaMinhas() : estado.tela === 'exportar' ? telaExportar() : estado.tela === 'conta' ? telaConta() : estado.tela === 'bloqueados' ? telaBloqueados() : telaRastrear();
    const velha = chaveLink && estado.atualizadoEm && idadeBaseH() > LIMITE_BASE_VELHA_H;
    $raiz.replaceChildren(topo, h('main', { class: 'pagina estreita' + (estado.animada !== estado.tela ? ' anima' : '') },
      velha ? h('div', { class: 'aviso', role: 'status' }, ic('relogio'), 'Os dados foram atualizados em ' + C.dataHora(estado.atualizadoEm) + ' (há ' + C.duracao(estado.atualizadoEm) + '). O andamento pode estar atrasado.') : null, ...corpo), ...(estado.modal ? [modalPrioridade()] : []));
    estado.animada = estado.tela;
    auto.garantir(); // voltou para o pedido aberto: garante o relógio da atualização automática (não reinicia o que já corre)
    root.document.title = (novosMinhas().length ? '(' + novosMinhas().length + ') ' : '') + ({ inicio: 'O que você precisa?', bloqueados: 'Pedidos bloqueados', solicitar: 'Solicitar à logística', prioridade: 'Solicitar prioridade', avisar: 'Avisar a expedição', minhas: 'Minhas solicitações', exportar: 'Exportar', conta: 'Seu acesso' }[estado.tela] || 'Acompanhe seus pedidos') + ' · ' + C.NOME;
    root.scrollTo(0, y);
    const gavN = gavY ? root.document.querySelector('.gaveta-corpo') : null; // painel aberto continua onde ela estava lendo
    if (gavN && gavN.parentNode.getAttribute('aria-label') === gavNome) gavN.scrollTop = gavY;
    if (foco) { const e = root.document.getElementById(foco); if (e && e.focus) { e.focus({ preventScroll: true }); if (e.setSelectionRange && (e.type === 'text' || e.type === 'textarea')) { try { if (cursor) e.setSelectionRange(cursor[0], cursor[1]); else e.setSelectionRange(e.value.length, e.value.length); } catch (x) { /* ok */ } } } }
  }

  root.setInterval(() => {
    if (root.document.hidden || !chaveLink || estado.f.enviando) return;
    // (o pedido aberto em 'rastrear' é atualizado por vendedoras-auto.js, com recuo em caso de falha)
    if (estado.tela === 'minhas') { carregarPrioridades(true); carregarAvisos(true); }
    else if (estado.tela === 'rastrear' && !estado.consulta && !estado.carregando) { carregarPrioridades(true); carregarSeguindo(true); }
  }, 60000);

  // Inclinação discreta dos cartões (só com mouse; fica desligada com "reduzir movimento").
  if (root.matchMedia && root.matchMedia('(hover: hover) and (pointer: fine)').matches && !root.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    let alvo = null;
    root.document.addEventListener('pointermove', (ev) => {
      const el = ev.target.closest ? ev.target.closest('.tilt') : null;
      if (alvo && alvo !== el) alvo.classList.remove('inclina');
      alvo = el; if (!el) return;
      const b = el.getBoundingClientRect();
      el.style.setProperty('--ry', (((ev.clientX - b.left) / b.width - .5) * 5).toFixed(2) + 'deg'); el.style.setProperty('--rx', ((.5 - (ev.clientY - b.top) / b.height) * 5).toFixed(2) + 'deg'); el.classList.add('inclina');
    }, { passive: true });
    root.document.addEventListener('mouseleave', () => { if (alvo) { alvo.classList.remove('inclina'); alvo = null; } });
  }

  const pedidoDaUrl = new URLSearchParams(root.location.search).get('pedido');
  desenhar();
  if (chaveLink && pedidoDaUrl) { estado.digitado = pedidoDaUrl; consultar(pedidoDaUrl); }
  if (chaveLink && (lerLS(LS.avisos, []).length || estado.conta)) carregarAvisos(true);
  if (chaveLink && estado.seguindo.length) carregarSeguindo(true);
  if (chaveLink && root.SolicitacoesVend) root.SolicitacoesVend.carregar(true); // solicitações da Central: alimentam Minhas, Exportar e o selo de respostas novas
  if (chaveLink) carregarPrioridades(true); // traz também a hora da última carga do SC9 e confere a sessão do acesso
})(window);
