/* Painel "Desempenho por separador": SÓ ADMINISTRADOR. É uma aba da página /conferencia-erros.html (carregada por erros-ui.js apenas quando a pessoa é administradora).
 * O servidor (rota /api/desempenho/painel) responde 403 a qualquer outro perfil, então mesmo que este arquivo seja aberto por outra pessoa não há dado nenhum para mostrar.
 * Tudo que vem do servidor entra como textContent. Sem polling: só consulta quando a pessoa abre a aba, muda a janela ou clica em Atualizar (ETag/304 no navegador). */
(function (root) {
  'use strict';
  const C = root.Central, h = C.h, ic = C.icone;
  const st = { dados: null, erro: '', carregando: false, dias: 30, peso: 30, aberta: '', carregouUmaVez: false };

  const n0 = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 0 }));
  const n1 = (v) => (v == null ? '—' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }));
  const dataBr = (d) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '');
  const td = (rot, conteudo, cls) => h('td', { 'data-rotulo': rot, class: cls || null }, conteudo);
  const BASE = { produtividade_e_qualidade: 'Produtividade + qualidade', so_produtividade: 'Só produtividade', sem_referencia: 'Sem referência' };
  const SEMAFORO = { verde: ['Dentro da meta', 'verde'], amarelo: ['Atenção', 'amarelo'], vermelho: ['Acima da meta', 'vermelho'], insuficiente: ['Amostra insuficiente', 'cinza'] };
  const AMOSTRA = { ok: ['Amostra adequada', 'verde'], pequena: ['Amostra pequena', 'amarelo'], insuficiente: ['Amostra insuficiente', 'cinza'], sem_dados: ['Sem conferências', 'cinza'] };

  async function carregar(ctx) {
    st.carregando = true; st.erro = ''; ctx.desenhar();
    try { st.dados = await ctx.api('/api/desempenho/painel?dias=' + encodeURIComponent(st.dias) + '&peso=' + encodeURIComponent(st.peso)); st.carregouUmaVez = true; }
    catch (e) { st.erro = e.message; }
    st.carregando = false; ctx.desenhar();
  }

  const vz = (v) => (v == null ? '' : String(v).replace('.', ','));
  function csvResumo(d) {
    C.baixarCsv('desempenho-separador-' + d.de + '-a-' + d.ate + '.csv',
      ['Posição', 'Separador', 'Dias trabalhados', 'Pedidos por dia', 'Linhas por dia', 'Peças por dia (volume)', 'Pedidos no período', 'Linhas no período', 'Peças no período', 'Índice de produtividade', 'Pedidos conferidos (erros)', 'Linhas conferidas (erros)', 'Peças conferidas (erros)', 'Pedidos com erro', 'Linhas com erro', 'Peças divergentes', 'Ocorrências de erro', 'Índice de qualidade', 'Amostra de erros', 'Índice de desempenho', 'Base do índice'],
      d.pessoas.map((p) => [p.posicao || '', p.nome, p.diasTrabalhados, String(p.mediaDia.pedidos).replace('.', ','), String(p.mediaDia.linhas).replace('.', ','), p.mediaDia.pecas, p.total.pedidos, p.total.linhas, String(p.total.pecas).replace('.', ','),
        p.indiceProdutividade == null ? '' : String(p.indiceProdutividade).replace('.', ','), p.qualidade.pedidosConferidos, vz(p.qualidade.linhasConferidas), vz(p.qualidade.pecasConferidas), p.qualidade.amostra === 'sem_dados' ? '' : p.qualidade.pedidosComErro, vz(p.qualidade.linhasComErro), vz(p.qualidade.pecasDivergentes), vz(p.qualidade.ocorrencias), p.qualidade.indiceQualidade == null ? '' : String(p.qualidade.indiceQualidade).replace('.', ','), (AMOSTRA[p.qualidade.amostra] || [''])[0],
        p.indiceDesempenho == null ? '' : String(p.indiceDesempenho).replace('.', ','), BASE[p.base] || '']));
  }
  function csvDias(d) {
    const linhas = []; for (const p of d.pessoas) for (const x of p.porDia) { const e = (p.qualidade.porDia || []).find((y) => y.dia === x.dia); linhas.push([p.nome, dataBr(x.dia), x.pedidos, x.linhas, String(x.pecas).replace('.', ','), e ? e.pedidos : '', e ? vz(e.linhas) : '', e ? vz(e.pecas) : '', e ? e.pedidosComErro : '', e ? vz(e.linhasComErro) : '', e ? vz(e.pecasDivergentes) : '', e ? vz(e.erros) : '', e && e.taxaPedidos != null ? String(Math.round(e.taxaPedidos * 10000) / 100).replace('.', ',') : '', e && e.baixaAmostra ? 'baixa amostra' : '']); }
    C.baixarCsv('desempenho-separador-por-dia-' + d.de + '-a-' + d.ate + '.csv', ['Separador', 'Dia', 'Pedidos', 'Linhas', 'Peças (volume)', 'Pedidos conferidos', 'Linhas conferidas', 'Peças conferidas', 'Pedidos com erro', 'Linhas com erro', 'Peças divergentes', 'Ocorrências de erro', 'Taxa de erro do dia (%)', 'Observação'], linhas);
  }

  function celulaQualidade(p) {
    const q = p.qualidade, a = AMOSTRA[q.amostra] || AMOSTRA.sem_dados, sm = q.semaforo && SEMAFORO[q.semaforo];
    return h('div', null,
      h('b', { text: q.indiceQualidade == null ? '—' : n1(q.indiceQualidade) }),
      h('span', { class: 'ic', text: n0(q.pedidosConferidos) + (q.pedidosConferidos === 1 ? ' pedido conferido' : ' pedidos conferidos') + (q.diasConsiderados ? ' em ' + q.diasConsiderados + (q.diasConsiderados === 1 ? ' dia' : ' dias') : '') }),
      q.linhasConferidas != null && q.amostra !== 'sem_dados' ? h('span', { class: 'ic leitura-abs', text: n0(q.linhasConferidas) + ' linhas, ' + n0(q.pecasConferidas) + ' peças · erro em ' + n0(q.pedidosComErro) + (q.pedidosComErro === 1 ? ' pedido' : ' pedidos') + ' (' + n0(q.linhasComErro) + (q.linhasComErro === 1 ? ' linha' : ' linhas') + ', ' + n0(q.pecasDivergentes) + (q.pecasDivergentes === 1 ? ' peça' : ' peças') + ')' }) : null,
      q.taxaPedidos != null && q.amostra !== 'sem_dados' ? h('span', { class: 'ic', text: 'Média diária de pedidos com erro: ' + (q.taxaPedidos * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' + (q.piorDia ? ' · pior dia ' + dataBr(q.piorDia.dia) + ': ' + (q.piorDia.taxaPedidos * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' : '') }) : null,
      q.totalPeriodo && q.totalPeriodo.pedidos ? h('span', { class: 'ic', text: 'Total do período: ' + n0(q.totalPeriodo.pedidosComErro) + ' de ' + n0(q.totalPeriodo.pedidos) + ' pedidos' }) : null,
      C.selo(a[0], a[1], true), q.amostra === 'ok' && sm ? C.selo(sm[0], sm[1], true) : null);
  }
  function detalheDias(p) {
    return h('div', { class: 'corpo' },
      p.qualidade.leitura && p.qualidade.amostra !== 'sem_dados' ? h('p', { class: 'er-nota', style: 'font-weight:600;margin:0 0 8px', text: p.qualidade.leitura }) : null,
      p.avisos.length ? h('ul', { class: 'er-nota', style: 'margin:0 0 8px;padding-left:18px' }, p.avisos.map((a) => h('li', { text: a }))) : null,
      h('p', { class: 'er-nota', text: 'Componentes (média diária ÷ referência): pedidos ' + (p.componentes.pedidos == null ? '—' : p.componentes.pedidos.toLocaleString('pt-BR')) + ' · linhas ' + (p.componentes.linhas == null ? '—' : p.componentes.linhas.toLocaleString('pt-BR')) + ' · peças ' + (p.componentes.pecas == null ? '—' : p.componentes.pecas.toLocaleString('pt-BR')) + '. Melhor dia: ' + n0(p.melhorDia.pedidos) + ' pedidos, ' + n0(p.melhorDia.linhas) + ' linhas, ' + n0(p.melhorDia.pecas) + ' peças.' }),
      h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes', 'aria-label': 'Produção por dia de ' + p.nome },
        h('thead', null, h('tr', null, ['Dia', 'Pedidos', 'Linhas', 'Peças (volume)', 'Pedidos conferidos', 'Linhas conferidas', 'Peças conferidas', 'Pedidos com erro', 'Linhas com erro', 'Peças divergentes', 'Ocorrências de erro', 'Taxa de erro do dia'].map((t, i) => h('th', { class: i ? 'num' : null, text: t })))),
        h('tbody', null, p.porDia.map((x) => { const e = (p.qualidade.porDia || []).find((y) => y.dia === x.dia); return h('tr', null, td('Dia', dataBr(x.dia)), td('Pedidos', n0(x.pedidos), 'num'), td('Linhas', n0(x.linhas), 'num'), td('Peças (volume)', n0(x.pecas), 'num'), ...[['Pedidos conferidos', 'pedidos'], ['Linhas conferidas', 'linhas'], ['Peças conferidas', 'pecas'], ['Pedidos com erro', 'pedidosComErro'], ['Linhas com erro', 'linhasComErro'], ['Peças divergentes', 'pecasDivergentes'], ['Ocorrências de erro', 'erros']].map(([r, k]) => td(r, e && e[k] != null ? n0(e[k]) : '—', 'num')), td('Taxa de erro do dia', e && e.taxaPedidos != null ? (e.taxaPedidos * 100).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%' + (e.baixaAmostra ? ' (baixa amostra)' : '') : '—', 'num')); })))));
  }

  function tela(ctx) {
    if (!st.dados && !st.carregando && !st.erro && !st.carregouUmaVez) carregar(ctx);
    const d = st.dados, partes = [];
    partes.push(h('section', { class: 'card', 'aria-label': 'Filtros do desempenho' },
      h('div', { class: 'card-titulo' }, h('h3', { text: 'Desempenho por separador' }), C.selo('Exclusivo do administrador', 'azul', true)),
      h('p', { class: 'er-nota', style: 'margin-bottom:10px', text: 'Visão só sua: separadores, conferentes e demais perfis não veem esta tela nem estes números.' }),
      h('div', { class: 'er-filtros' },
        h('div', null, h('label', { class: 'rotulo', for: 'dp-dias', text: 'Janela (dias úteis)' }), h('input', { id: 'dp-dias', class: 'entrada', type: 'number', min: '5', max: '120', value: String(st.dias), onchange: (ev) => { st.dias = Math.min(120, Math.max(5, Number(ev.target.value) || 30)); carregar(ctx); } })),
        h('div', null, h('label', { class: 'rotulo', for: 'dp-peso', text: 'Peso da qualidade no índice (%)' }), h('input', { id: 'dp-peso', class: 'entrada', type: 'number', min: '0', max: '50', value: String(st.peso), onchange: (ev) => { st.peso = Math.min(50, Math.max(0, Number(ev.target.value) || 0)); carregar(ctx); } })),
        h('div', { class: 'er-atalhos', style: 'align-self:end' },
          h('button', { class: 'btn', type: 'button', disabled: st.carregando || null, onclick: () => carregar(ctx) }, ic('atualizar'), st.carregando ? 'Calculando…' : 'Atualizar'),
          h('button', { class: 'btn', type: 'button', disabled: !d || null, onclick: () => d && csvResumo(d) }, ic('baixar'), 'Resumo (CSV)'),
          h('button', { class: 'btn', type: 'button', disabled: !d || null, onclick: () => d && csvDias(d) }, ic('baixar'), 'Por dia (CSV)')))));
    if (st.erro) partes.push(h('div', { class: 'erro', role: 'alert' }, ic('alerta'), st.erro));
    if (st.carregando && !d) partes.push(C.esqueleto(3));
    if (!d) return partes;

    partes.push(h('section', { class: 'card', 'aria-label': 'Referência e fórmula' },
      h('div', { class: 'card-titulo' }, h('h3', { text: 'Referência do top 3 · ' + dataBr(d.de) + ' a ' + dataBr(d.ate) }), C.selo(d.janelaDias + ' dias úteis', 'azul', true)),
      d.referencia.disponivel
        ? h('div', { class: 'er-kpis' },
          h('div', { class: 'er-kpi' }, h('span', { class: 'rot', text: 'Pedidos por dia (referência)' }), h('b', { text: n0(d.referencia.pedidos) }), h('small', { text: 'Média do top 3: ' + d.referencia.quem.pedidos.join(', ') })),
          h('div', { class: 'er-kpi' }, h('span', { class: 'rot', text: 'Linhas por dia (referência)' }), h('b', { text: n0(d.referencia.linhas) }), h('small', { text: 'Média do top 3: ' + d.referencia.quem.linhas.join(', ') })),
          h('div', { class: 'er-kpi' }, h('span', { class: 'rot', text: 'Peças por dia, o volume (referência)' }), h('b', { text: n0(d.referencia.pecas) }), h('small', { text: 'Média do top 3: ' + d.referencia.quem.pecas.join(', ') })))
        : h('div', { class: 'aviso', role: 'status' }, ic('alerta'), 'Sem referência: é preciso ter pelo menos 3 separadores com ' + d.minDiasRanking + ' dias trabalhados na janela. Os índices não são calculados.'),
      h('div', { class: 'info', role: 'status', style: 'margin-top:12px;display:flex;gap:8px;align-items:flex-start' }, ic('info'), d.volume.texto),
      h('details', { class: 'er-det', open: true, style: 'margin-top:12px' }, h('summary', { text: 'Como o índice é calculado' }), h('ol', { class: 'er-nota', style: 'margin:8px 0 0;padding-left:20px;line-height:1.6' }, d.formula.map((f) => h('li', { text: f })))),
      d.linhasForaPorBloqueio ? h('p', { class: 'er-nota', style: 'margin-top:8px', text: d.linhasForaPorBloqueio + ' linhas de pedidos com bloqueio de crédito ou estoque ficaram fora da conta.' }) : null));

    const sem = d.pessoas.length === 0;
    const linhas = d.pessoas.map((p) => {
      const ab = st.aberta === p.chave;
      return [h('tr', { class: p.posicao ? null : 'fraca' },
        td('Posição', p.posicao ? p.posicao + 'º' : '—', 'num'),
        td('Separador', h('button', { class: 'nome', type: 'button', 'aria-expanded': String(ab), title: 'Ver a produção dia a dia', onclick: () => { st.aberta = ab ? '' : p.chave; ctx.desenhar(); }, text: p.nome })),
        td('Dias', n0(p.diasTrabalhados), 'num'),
        td('Pedidos/dia', n1(p.mediaDia.pedidos), 'num'), td('Linhas/dia', n0(p.mediaDia.linhas), 'num'), td('Peças/dia (volume)', n0(p.mediaDia.pecas), 'num'),
        td('Produtividade', p.indiceProdutividade == null ? '—' : n1(p.indiceProdutividade), 'num'),
        td('Qualidade (erros)', celulaQualidade(p)),
        td('Índice de desempenho', h('div', null, h('b', { text: p.indiceDesempenho == null ? '—' : n1(p.indiceDesempenho) }), h('span', { class: 'ic', text: BASE[p.base] || '' })), 'num')),
      ab ? h('tr', { class: 'er-detalhe' }, h('td', { colspan: '9' }, detalheDias(p))) : null];
    }).flat().filter(Boolean);
    partes.push(h('section', { class: 'card', 'aria-label': 'Ranking de desempenho' },
      h('div', { class: 'card-titulo' }, h('h3', { text: 'Ranking por separador' }), h('span', { class: 'mudo peq', text: 'Média por dia trabalhado; só quem tem ' + d.minDiasRanking + ' dias ou mais entra no ranking.' })),
      sem ? C.vazio('busca', 'Nenhuma produção na janela', 'Carregue o SC9 com histórico ou aumente a janela.')
        : h('div', { class: 'tabela-rolagem' }, h('table', { class: 'er-tabela er-tabela-cartoes', 'aria-label': 'Desempenho por separador' },
          h('thead', null, h('tr', null, ['Posição', 'Separador', 'Dias', 'Pedidos/dia', 'Linhas/dia', 'Peças/dia (volume)', 'Produtividade', 'Qualidade (erros)', 'Índice de desempenho'].map((t, i) => h('th', { class: [0, 2, 3, 4, 5, 6, 8].includes(i) ? 'num' : null, text: t })))),
          h('tbody', null, linhas))),
      h('p', { class: 'er-nota', style: 'margin-top:10px', text: 'Equipe na janela: média de ' + n1(d.equipe.mediaPedidos) + ' pedidos, ' + n0(d.equipe.mediaLinhas) + ' linhas e ' + n0(d.equipe.mediaPecas) + ' peças por pessoa por dia trabalhado. Produtividade 100 = nível do top 3; o índice de desempenho combina produtividade e qualidade (peso da qualidade: ' + d.pesoQualidade + '%). Leia com o contexto do tipo de pedido de cada dia: números isolados não substituem a conversa com a pessoa.' })));
    return partes;
  }
  root.SC9DesempenhoUI = { tela, estado: st };
})(window);
