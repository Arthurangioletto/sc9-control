/* Pedidos BLOQUEADOS no SC9 (crédito/estoque): a mesma tela para o painel da logística (aba "Bloqueados") e para as vendedoras (tela "Pedidos bloqueados").
 * Só leitura: as linhas bloqueadas continuam FORA de todas as contas e análises do SC9. JavaScript puro; tudo que vem do servidor entra como textContent.
 * Uso: BloqueadosUI.tela({ chave:'equipe'|'vend', pedir(consulta) -> Promise, abrir(pedido)?, exportar? }) devolve os elementos; BloqueadosUI.total(ctx) devolve a contagem para o cartão do Início. */
(function (root) {
  'use strict';
  const C = root.Central, h = C.h, ic = C.icone;
  const VELHO_MS = 60000, PAGINA = 100, VOO_MAX_MS = 15000; // consulta em voo há mais de 15 s não bloqueia mais uma igual (o aparelho pode ter ficado sem rede e o fetch pendurado)
  const MOTIVOS = { credito: 'Crédito', estoque: 'Estoque', ambos: 'Crédito e estoque' };
  const novoEstado = () => ({ ctx: null, dados: null, base: null, erro: '', carregando: false, em: 0, motivo: '', filial: '', busca: '', mostrar: PAGINA, seq: 0, timer: null, voo: null });
  const estados = {};
  const estadoDe = (ctx) => { const e = estados[ctx.chave] || (estados[ctx.chave] = novoEstado()); e.ctx = ctx; return e; };
  const temFiltro = (e) => Boolean(e.motivo || e.filial || e.busca.trim());
  const consultaDe = (e) => {
    const p = [];
    if (e.motivo) p.push('motivo=' + encodeURIComponent(e.motivo));
    if (e.filial) p.push('filial=' + encodeURIComponent(e.filial));
    if (e.busca.trim()) p.push('busca=' + encodeURIComponent(e.busca.trim()));
    return p.length ? '?' + p.join('&') : '';
  };
  // Toques rápidos: a mesma consulta que já está a caminho não é pedida de novo; uma consulta nova cancela a anterior (e, se ela ainda chegar, a resposta velha é ignorada).
  async function carregar(e) {
    const consulta = consultaDe(e);
    if (e.voo && e.voo.consulta === consulta && Date.now() - e.voo.em < VOO_MAX_MS) return;
    if (e.voo) { root.clearTimeout(e.voo.corte); if (e.voo.ctl) { try { e.voo.ctl.abort(); } catch (x) { /* já terminou */ } } }
    const meu = ++e.seq, ctl = typeof root.AbortController === 'function' ? new root.AbortController() : null;
    const voo = { consulta, ctl, em: Date.now(), corte: ctl ? root.setTimeout(() => { voo.estourou = true; try { ctl.abort(); } catch (x) { /* já terminou */ } }, VOO_MAX_MS) : null };
    e.voo = voo;
    e.carregando = true; e.erro = '';
    marcarOcupado(e);
    try {
      const j = await e.ctx.pedir(consulta, ctl ? { signal: ctl.signal } : undefined);
      if (meu !== e.seq) return;
      e.dados = j;
    } catch (x) { if (meu !== e.seq) return; e.erro = voo.estourou ? 'A consulta demorou demais. Tente de novo.' : (x.message || 'Não consegui carregar os pedidos bloqueados.'); }
    root.clearTimeout(voo.corte);
    if (meu === e.seq) e.voo = null;
    e.carregando = false; e.em = Date.now();
    pintar(e);
  }
  const marcarOcupado = (e) => { const caixa = root.document.getElementById('blq-miolo-' + e.ctx.chave); if (caixa) caixa.setAttribute('aria-busy', String(e.carregando)); };
  // Foco do teclado: ao filtrar, a tela é refeita; o controle que estava com o foco (busca, motivo, filial, cartões de motivo, "Mostrar mais") o recebe de volta.
  const focoAtual = () => { const a = root.document.activeElement; return a && a.id && a.id.indexOf('blq-') === 0 ? a.id : ''; };
  const devolverFoco = (id) => { const x = id ? root.document.getElementById(id) : null; if (x && root.document.activeElement !== x && x.focus) x.focus({ preventScroll: true }); };
  // Repinta só o miolo (resumo + lista): o campo de busca não perde o foco enquanto a pessoa digita. Fora da tela, pede o redesenho da página.
  function pintar(e) {
    const caixa = root.document.getElementById('blq-miolo-' + e.ctx.chave);
    if (caixa) {
      const foco = caixa.contains(root.document.activeElement) ? focoAtual() : '';
      caixa.replaceChildren(...miolo(e).filter(Boolean)); caixa.setAttribute('aria-busy', String(e.carregando)); pintarFiliais(e); devolverFoco(foco);
    } else if (e.ctx.redesenhar) { const foco = focoAtual(); e.ctx.redesenhar(); if (foco) root.setTimeout(() => devolverFoco(foco), 0); }
  }
  const opcoesFilial = (e) => {
    const l = (e.dados && e.dados.filiais) || [];
    return [h('option', { value: '', text: 'Todas', selected: !e.filial })].concat((e.filial && !l.includes(e.filial) ? l.concat(e.filial) : l).map((f) => h('option', { value: f, text: f, selected: e.filial === f })));
  };
  function pintarFiliais(e) { const s = root.document.getElementById('blq-filial-' + e.ctx.chave); if (s && root.document.activeElement !== s) s.replaceChildren(...opcoesFilial(e)); }
  function mudarFiltro(e, campo, valor, espera) {
    e[campo] = valor; e.mostrar = PAGINA;
    root.clearTimeout(e.timer);
    e.timer = root.setTimeout(() => carregar(e), espera || 0);
    if (!espera && e.ctx.redesenhar) { const foco = focoAtual(); e.ctx.redesenhar(); if (foco) root.setTimeout(() => devolverFoco(foco), 0); }
  }

  const diasTxt = (n) => (n == null ? 'sem data' : n === 0 ? 'desde hoje' : n === 1 ? 'há 1 dia' : 'há ' + n + ' dias');
  const codigosTxt = (x) => [x.credito.length ? 'crédito ' + x.credito.join(', ') : '', x.estoque.length ? 'estoque ' + x.estoque.join(', ') : ''].filter(Boolean).join(' · ');
  const AJUDA_DIAS = 'Os dias contam desde a data de liberação da linha no pedido.';
  function resumo(e) {
    const r = e.dados.resumo;
    const num = (id, rotulo, n) => (id === null
      ? h('div', { class: 'blq-num' }, h('b', { class: 'num', text: String(n) }), h('span', { text: rotulo }))
      : h('button', { id: 'blq-num-' + (id || 'todos') + '-' + e.ctx.chave, class: 'blq-num' + (e.motivo === id ? ' ativo' : ''), type: 'button', 'aria-pressed': String(e.motivo === id), onclick: () => mudarFiltro(e, 'motivo', e.motivo === id ? '' : id) }, h('b', { class: 'num', text: String(n) }), h('span', { text: rotulo })));
    return h('div', { class: 'blq-resumo', role: 'group', 'aria-label': 'Resumo dos pedidos bloqueados. Toque num motivo para filtrar.' },
      num('', 'Pedidos bloqueados', r.total), num('credito', 'Com crédito', r.credito), num('estoque', 'Com estoque', r.estoque), num('ambos', 'Os dois motivos', r.ambos), num(null, 'Parciais', r.parciais));
  }
  function item(e, x) {
    const dentro = [
      h('div', { class: 'l1' }, h('b', { class: 'num', text: 'Pedido ' + x.pedido }), C.selo(MOTIVOS[x.motivo] || x.motivo, x.motivo === 'ambos' ? 'vermelho' : x.motivo === 'credito' ? 'laranja' : 'azul'), x.parcial ? C.selo('Parcial', 'normal') : null, h('span', { class: 'blq-dias', title: AJUDA_DIAS, text: diasTxt(x.dias) })),
      h('p', { class: 'blq-cliente', text: x.cliente || 'Cliente não informado' }),
      h('div', { class: 'l2' }, h('span', { text: (x.filiais && x.filiais.length > 1 ? 'Filiais: ' : 'Filial: ') + ((x.filiais && x.filiais.length ? x.filiais.join(', ') : x.filial) || '—') }), h('span', { text: 'Código no Protheus: ' + codigosTxt(x) }), h('span', { text: x.linhas + (x.linhas === 1 ? ' linha bloqueada' : ' linhas bloqueadas') + ' · ' + x.pecas + (x.pecas === 1 ? ' peça' : ' peças') })),
      x.parcial ? h('p', { class: 'blq-parcial', text: 'Parte deste pedido está liberada e segue o andamento normal. Só o que está bloqueado aparece aqui.' }) : null
    ];
    return h('li', null, e.ctx.abrir
      ? h('button', { class: 'cartao-lista blq-item', type: 'button', onclick: () => e.ctx.abrir(x.pedido) }, dentro, h('span', { class: 'blq-abrir' }, ic('busca'), 'Ver o andamento'))
      : h('div', { class: 'cartao-lista blq-item parado' }, dentro));
  }
  const CAB_CSV = ['Pedido', 'Cliente', 'Filial', 'Motivo', 'Códigos de crédito', 'Códigos de estoque', 'Linhas bloqueadas', 'Peças bloqueadas', 'Data de liberação', 'Dias', 'Parcial'];
  const linhaCsv = (x) => [x.pedido, x.cliente, (x.filiais && x.filiais.length ? x.filiais.join(', ') : x.filial), MOTIVOS[x.motivo] || x.motivo, x.credito.join(', '), x.estoque.join(', '), x.linhas, x.pecas, x.liberadoEm ? x.liberadoEm.split('-').reverse().join('/') : '', x.dias == null ? '' : x.dias, x.parcial ? 'Sim' : 'Não'];
  function miolo(e) {
    if (e.erro && !e.dados) return [h('div', { class: 'erro', role: 'alert' }, ic('alerta'), e.erro), h('div', { class: 'acoes' }, h('button', { class: 'btn peq', type: 'button', onclick: () => { carregar(e); } }, ic('atualizar'), 'Tentar de novo'))];
    if (!e.dados) return [C.esqueleto(3)];
    const d = e.dados;
    if (d.semBase) return [h('div', { class: 'aviso', role: 'status' }, ic('info'), h('div', null, h('b', { text: 'A lista ainda não está disponível. ' }), e.ctx.chave === 'equipe' ? 'A base salva do SC9 foi carregada antes desta função. Carregue o SC9 de novo no painel ("Nova base") para os bloqueios aparecerem.' : 'A logística precisa atualizar os dados para os bloqueios aparecerem. Isso não quer dizer que não existam pedidos bloqueados.'))];
    const visiveis = d.pedidos.slice(0, e.mostrar);
    return [
      e.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), e.erro + ' Mostrando a última lista carregada.') : null,
      resumo(e),
      h('section', { class: 'card', 'aria-label': 'Lista de pedidos bloqueados' },
        h('div', { class: 'card-titulo' }, h('h2', { text: 'Lista' }), h('span', { class: 'mudo peq', role: 'status', text: (temFiltro(e) ? d.total + ' com este filtro' : d.total + (d.total === 1 ? ' pedido' : ' pedidos')) + (d.atualizadoEm ? ' · SC9 de ' + C.dataHora(d.atualizadoEm) : '') })),
        e.ctx.exportar && d.pedidos.length ? h('div', { class: 'acoes', style: 'margin:0 0 12px' }, h('button', { class: 'btn peq', type: 'button', onclick: () => C.baixarCsv(C.nomeArquivo('pedidos-bloqueados'), CAB_CSV, d.pedidos.map(linhaCsv)) }, ic('baixar'), 'Exportar CSV (' + d.pedidos.length + ')')) : null,
        d.total > d.mostrando ? h('p', { class: 'dica', text: 'A lista mostra os ' + d.mostrando + ' parados há mais tempo. Use os filtros para ver o resto.' }) : null,
        visiveis.length ? h('ul', { class: 'blq-lista' }, visiveis.map((x) => item(e, x)))
          : C.vazio('okCirculo', temFiltro(e) ? 'Nenhum pedido com este filtro' : 'Nenhum pedido bloqueado', temFiltro(e) ? 'Limpe a busca ou troque o motivo e a filial.' : 'Na última atualização não havia linha com bloqueio de crédito ou de estoque.'),
        d.pedidos.length > visiveis.length ? h('div', { class: 'acoes' }, h('button', { id: 'blq-mais-' + e.ctx.chave, class: 'btn peq', type: 'button', onclick: () => { const antes = e.mostrar; e.mostrar += PAGINA; pintar(e); const li = root.document.querySelector('#blq-miolo-' + e.ctx.chave + ' .blq-lista li:nth-child(' + (antes + 1) + ')'), novo = li && (li.querySelector('button') || li.firstElementChild); if (novo) { if (!novo.matches('button, a[href], [tabindex]')) novo.setAttribute('tabindex', '-1'); novo.focus({ preventScroll: true }); } } }, ic('lista'), 'Mostrar mais (' + (d.pedidos.length - visiveis.length) + ')')) : null,
        h('p', { class: 'dica', style: 'margin-top:12px', text: (e.ctx.chave === 'equipe' ? 'Os códigos são os do Protheus, do jeito que vêm no SC9. ' + AJUDA_DIAS + ' Pedido bloqueado continua fora das contas e dos relatórios do SC9.' : 'Os códigos são os do sistema de pedidos: use-os ao falar com o financeiro ou com o estoque. ' + AJUDA_DIAS) }))
    ];
  }
  function tela(ctx) {
    const e = estadoDe(ctx), k = ctx.chave;
    if (!e.carregando && Date.now() - e.em > VELHO_MS) carregar(e);
    const filtros = h('section', { class: 'card blq-filtros', 'aria-label': 'Filtros' }, h('div', { class: 'filtros' },
      h('div', null, h('label', { class: 'rotulo', for: 'blq-busca-' + k, text: 'Buscar pedido ou cliente' }), h('input', { id: 'blq-busca-' + k, class: 'entrada', type: 'search', maxlength: '40', autocomplete: 'off', value: e.busca, oninput: (ev) => mudarFiltro(e, 'busca', ev.target.value, 300) })),
      h('div', null, h('label', { class: 'rotulo', for: 'blq-motivo-' + k, text: 'Motivo' }), h('select', { id: 'blq-motivo-' + k, class: 'entrada', onchange: (ev) => mudarFiltro(e, 'motivo', ev.target.value) }, h('option', { value: '', text: 'Todos', selected: !e.motivo }), Object.entries(MOTIVOS).map(([v, t]) => h('option', { value: v, text: t, selected: e.motivo === v })))),
      h('div', null, h('label', { class: 'rotulo', for: 'blq-filial-' + k, text: 'Filial' }), h('select', { id: 'blq-filial-' + k, class: 'entrada', onchange: (ev) => mudarFiltro(e, 'filial', ev.target.value) }, opcoesFilial(e)))));
    return [e.dados && e.dados.semBase ? null : filtros, h('div', { class: 'blq-miolo', id: 'blq-miolo-' + k, 'aria-busy': String(e.carregando) }, miolo(e).filter(Boolean))].filter(Boolean);
  }
  // Contagem total (sem filtro) para o cartão "Pedidos bloqueados (N)" do Início. null enquanto não souber (ou sem a informação na base).
  // Pede só o total (?contar=1, resposta de poucos bytes) em vez de baixar a lista inteira.
  const contagens = {};
  function total(ctx) {
    const c = contagens[ctx.chave] || (contagens[ctx.chave] = { n: null, em: 0, carregando: false });
    if (!c.carregando && Date.now() - c.em > VELHO_MS) {
      c.carregando = true;
      ctx.pedir('?contar=1').then((j) => { const n = j.semBase ? null : j.resumo.total, mudou = n !== c.n; c.n = n; return mudou; }, () => false).then((mudou) => { c.carregando = false; c.em = Date.now(); if (mudou && ctx.redesenhar) ctx.redesenhar(); });
    }
    return c.n;
  }
  root.BloqueadosUI = { tela, total, _teste: { consultaDe, linhaCsv, CAB_CSV, diasTxt, codigosTxt } };
})(window);
