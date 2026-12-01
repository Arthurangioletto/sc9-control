/* Painel da logística · acréscimos da pesquisa: aba "Em risco hoje", faixas de "Saúde das cargas" e de risco (em todas as abas) e o resumo
 * "o que mudou desde a última carga" no topo da aba Bloqueados. Plugado em prioridades.js por ganchos (PainelExtras.*).
 * Custo: uma consulta pequena por minuto, só com a aba do navegador visível, e condicional (ETag: o servidor responde "não mudou" sem corpo).
 * JavaScript puro; tudo que vem do servidor entra como textContent. */
(function (root) {
  'use strict';
  const C = root.Central, h = C.h, ic = C.icone;
  const CADA_MS = 60 * 1000;
  const e = { ctx: null, risco: null, assinatura: '', erro: '', em: 0, carregando: false, bloq: null, bloqErro: '', bloqEm: 0, bloqCarregando: false, timer: null };

  async function pedirJson(url) {
    const r = await root.fetch(url, { credentials: 'same-origin', headers: { 'X-SC9-App': '1' } }); // sem "no-store": o navegador revalida com ETag (304 sem corpo)
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'Não consegui falar com o servidor.');
    return j;
  }
  const visivel = () => !root.document.hidden;
  async function carregarRisco() {
    if (e.carregando || !e.ctx || !e.ctx.pode()) return;
    e.carregando = true;
    try {
      const j = await pedirJson('/api/risco-hoje'), ass = JSON.stringify(j);
      e.erro = ''; e.em = Date.now();
      if (ass !== e.assinatura) { e.risco = j; e.assinatura = ass; e.carregando = false; e.ctx.redesenhar(); return; }
    } catch (x) { e.erro = x.message || 'Não consegui carregar.'; }
    e.carregando = false;
  }
  async function carregarBloq() {
    if (e.bloqCarregando || !e.ctx || !e.ctx.pode()) return;
    e.bloqCarregando = true;
    try { e.bloq = await pedirJson('/api/bloqueados/mudancas'); e.bloqErro = ''; } catch (x) { e.bloqErro = x.message || 'Não consegui carregar.'; }
    e.bloqCarregando = false; e.bloqEm = Date.now(); e.ctx.redesenhar();
  }
  // Liga a rotina na primeira vez que o painel desenha; depois só consulta com a aba do navegador à vista.
  function iniciar(ctx) {
    e.ctx = ctx;
    if (e.timer) return;
    e.timer = root.setInterval(() => { if (visivel()) carregarRisco(); }, CADA_MS);
    root.document.addEventListener('visibilitychange', () => { if (visivel() && Date.now() - e.em > CADA_MS) carregarRisco(); });
    carregarRisco();
  }

  const minTxt = (m) => (m >= 60 ? Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + String(m % 60).padStart(2, '0') + ' min' : '') : m + ' min');
  const restante = (x) => (x.minutos < 0 ? 'passou há ' + minTxt(-x.minutos) : 'faltam ' + minTxt(x.minutos));
  const TOM = { perdeu: 'vermelho', urgente: 'vermelho', atencao: 'laranja' };
  const ROTULO = { perdeu: 'Perdeu o corte', urgente: 'Urgente', atencao: 'Atenção' };
  const dh = (iso) => C.dataHora(iso);

  const contagemRisco = () => (e.risco && e.risco.diaUtil ? e.risco.emRisco : 0);

  /* ---------- faixas (todas as abas): saúde das cargas e pedidos em risco ---------- */
  function faixas(ctx) {
    iniciar(ctx);
    const d = e.risco; if (!d) return null;
    const saude = d.saude && d.saude.alertas && d.saude.alertas.length ? d.saude : null, nRisco = contagemRisco();
    const blocos = [];
    if (saude) {
      const vermelho = saude.pior === 'atrasada' || saude.pior === 'nunca';
      blocos.push(h('section', { class: 'alerta-sc9 rx-faixa' + (vermelho ? ' rx-vermelha' : ''), role: 'alert', 'aria-label': 'Saúde das cargas' }, h('div', { class: 'bola' }, ic('atualizar')),
        h('div', { class: 'meio' }, h('h2', { text: saude.alertas.length === 1 ? 'Uma base está sem carga recente' : saude.alertas.length + ' bases estão sem carga recente' }),
          h('p', { text: saude.alertas.slice(0, 3).map((a) => a.texto).join(' ') + (saude.alertas.length > 3 ? ' (e mais ' + (saude.alertas.length - 3) + ')' : '') + ' Carregue o SC9 de novo no painel principal ("Nova base").' }))));
    }
    if (nRisco && e.ctx.aba() !== 'risco') {
      blocos.push(h('section', { class: 'alerta-sc9 rx-faixa rx-vermelha', role: 'status', 'aria-label': 'Pedidos em risco hoje' }, h('div', { class: 'bola' }, ic('relogio')),
        h('div', { class: 'meio' }, h('h2', { text: nRisco === 1 ? '1 pedido em risco de não sair hoje' : nRisco + ' pedidos em risco de não sair hoje' }),
          h('p', { text: (d.resumo.perdeu ? d.resumo.perdeu + ' já passaram do corte. ' : '') + (d.resumo.urgente ? d.resumo.urgente + ' com menos de 30 min. ' : '') + 'Veja a causa e o tempo que falta.' })),
        h('button', { class: 'btn peq', type: 'button', onclick: () => e.ctx.irPara('risco') }, ic('lista'), 'Ver pedidos em risco')));
    }
    return blocos.length ? h('div', { style: 'display:flex;flex-direction:column;gap:10px' }, blocos) : null;
  }

  /* ---------- aba "Em risco hoje" ---------- */
  const kp = (rot, n, dica, tom) => h('div', { class: 'sol-kpi ' + (tom || '') }, h('span', { text: rot }), h('b', { class: 'num', text: String(n) }), dica ? h('small', { text: dica }) : null);
  function telaRisco() {
    const d = e.risco;
    if (!d) return e.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), e.erro) : C.esqueleto(3);
    const r = d.resumo;
    const regras = (d.regras || []).map((x) => x.nome + ' até ' + x.limite + 'h').join(' · ');
    const topo = h('section', { class: 'card' }, h('div', { class: 'card-titulo' }, h('div', null, h('h2', { text: 'Pedidos que podem não sair hoje' }),
      h('p', { class: 'mudo peq', text: 'Só Cambuci, pedidos liberados hoje e no dia útil anterior que ainda não saíram p/ Expedição. Corte: ' + regras + ' (dias úteis, Brasília). Calculado às ' + C.horaBR(d.geradoEm) + '; atualiza sozinho a cada minuto com a tela aberta.' })),
      h('button', { class: 'btn peq', type: 'button', onclick: () => { e.em = 0; carregarRisco(); } }, ic('atualizar'), 'Atualizar agora')),
      !d.diaUtil ? h('div', { class: 'aviso', role: 'status' }, ic('info'), 'Hoje não é dia útil: os cortes só valem de segunda a sexta, então não há pedido em risco.') : null,
      e.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), e.erro + ' Mostrando o último resultado.') : null,
      h('div', { class: 'sol-kpis rx-k6', role: 'group', 'aria-label': 'Resumo' },
        kp('Em risco agora', d.emRisco, 'perdeu, urgente ou atenção', d.emRisco ? 'ruim' : 'bom'), kp('Já perderam o corte', r.perdeu, 'ainda não saíram', r.perdeu ? 'ruim' : 'bom'),
        kp('Urgentes', r.urgente, 'até 30 min para o corte', r.urgente ? 'ruim' : ''), kp('Atenção', r.atencao, 'até 2 h, ou etapa parada acima do prazo'), kp('No prazo', r.ok, 'com regra de corte'), kp('Sem regra de corte', r.semRegra, 'não entram na conta')));
    const lista = d.itens.length
      ? h('section', { class: 'card', 'aria-label': 'Pedidos em risco' }, h('div', { class: 'card-titulo' }, h('h2', { text: 'Pedidos em risco' }), h('span', { class: 'mudo peq', role: 'status', text: d.itens.length + (d.maisItens ? ' de ' + (d.itens.length + d.maisItens) : '') + ' pedidos, os mais urgentes primeiro' })),
        h('div', { class: 'tabela-rolagem' }, h('table', { class: 'tabela' }, h('thead', null, h('tr', null, ['Pedido', 'Cliente', 'Transportadora', 'Corte', 'Tempo', 'Causa provável'].map((t) => h('th', { scope: 'col', text: t })))),
          h('tbody', null, d.itens.map((x) => h('tr', { class: 'linha ' + (x.nivel === 'atencao' ? '' : 'urgente') },
            h('td', null, h('span', { class: 'pedido', text: x.pedido })), h('td', { text: x.cliente || '—' }), h('td', { text: x.transportadora }), h('td', { text: x.limite + 'h' }),
            h('td', null, C.selo(ROTULO[x.nivel], TOM[x.nivel]), h('span', { class: 'sub', text: restante(x) })),
            h('td', null, x.causa, x.paradoHoras != null ? h('span', { class: 'sub', text: 'nesta etapa há ' + (x.paradoHoras < 1 ? 'menos de 1 h' : Math.round(x.paradoHoras) + ' h') }) : null)))))),
        d.maisItens ? h('p', { class: 'dica', text: 'Mais ' + d.maisItens + ' pedido(s) em risco além destes. Resolva os primeiros e a lista se renova.' }) : null)
      : h('section', { class: 'card' }, C.vazio('okCirculo', d.diaUtil ? 'Nenhum pedido em risco agora' : 'Sem pedidos em risco', d.diaUtil ? 'Todos os pedidos com regra de corte estão no prazo ou já saíram p/ Expedição.' : 'Volte em um dia útil.'));
    const sem = d.semRegra && d.semRegra.length
      ? h('section', { class: 'card', 'aria-label': 'Sem regra de corte' }, h('div', { class: 'card-titulo' }, h('h2', { text: 'Sem regra de corte' }), h('span', { class: 'mudo peq', text: r.semRegra + ' pedidos' })),
        h('p', { class: 'mudo peq', text: 'Estas transportadoras não têm horário de corte cadastrado no sistema, então os pedidos delas não entram na conta de risco. Quando a equipe definir os cortes, é só incluir a regra.' }),
        h('ul', { class: 'rx-sem' }, d.semRegra.map((x) => h('li', null, h('b', { text: x.transportadora }), h('span', { text: x.total + (x.total === 1 ? ' pedido' : ' pedidos') })))))
      : null;
    const nota = r.antigos ? h('p', { class: 'dica', text: r.antigos + ' pedido(s) liberados antes do dia útil anterior continuam sem sair. Eles não entram aqui: veja a fila de atrasados.' }) : null;
    return [topo, lista, sem, nota].filter(Boolean);
  }

  /* ---------- aba Bloqueados: o que mudou desde a última carga ---------- */
  function resumoBloqueios() {
    if (!e.bloq && !e.bloqCarregando && !e.bloqErro) carregarBloq();
    else if (e.bloq && !e.bloqCarregando && Date.now() - e.bloqEm > CADA_MS && visivel()) carregarBloq();
    const d = e.bloq;
    if (!d) return e.bloqErro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), e.bloqErro) : null;
    if (d.semBase) return null; // a própria lista já explica que falta carregar o SC9
    const cab = h('div', { class: 'card-titulo' }, h('div', null, h('h2', { text: 'O que mudou desde a última carga' }),
      h('p', { class: 'mudo peq', text: d.semComparacao ? d.motivoSem : 'SC9 de ' + dh(d.atualizadoEm) + ' comparado com o de ' + dh(d.anteriorEm) + '.' })));
    if (d.semComparacao) return h('section', { class: 'card rx-mudou', 'aria-label': 'O que mudou desde a última carga' }, cab, h('div', { class: 'sol-kpis rx-k3' }, kp('Bloqueados agora', d.total)), maisAntigos(d));
    const lib = (d.liberadosLista || []).length ? h('p', { class: 'dica', text: 'Liberados (saíram da lista): ' + d.liberadosLista.join(', ') + (d.liberados > d.liberadosLista.length ? ' e mais ' + (d.liberados - d.liberadosLista.length) + '.' : '.') }) : null;
    return h('section', { class: 'card rx-mudou', 'aria-label': 'O que mudou desde a última carga' }, cab,
      h('div', { class: 'sol-kpis rx-k3' }, kp('Bloqueados agora', d.total), kp('Novos', d.novos, 'não estavam na carga anterior', d.novos ? 'ruim' : ''), kp('Liberados', d.liberados, 'estavam bloqueados e saíram', d.liberados ? 'bom' : '')),
      (d.novosLista || []).length ? h('div', null, h('h3', { class: 'rx-sub', text: 'Novos bloqueios' + (d.novos > d.novosLista.length ? ' (' + d.novosLista.length + ' de ' + d.novos + ')' : '') }), tabelaPedidos(d.novosLista)) : null, lib, maisAntigos(d));
  }
  const MOTIVO = { credito: 'Crédito', estoque: 'Estoque', ambos: 'Crédito e estoque' };
  const tabelaPedidos = (lista) => h('div', { class: 'tabela-rolagem' }, h('table', { class: 'tabela', style: 'min-width:0' }, h('thead', null, h('tr', null, ['Pedido', 'Cliente', 'Filial', 'Motivo', 'Parado'].map((t) => h('th', { scope: 'col', text: t })))),
    h('tbody', null, lista.map((x) => h('tr', null, h('td', null, h('span', { class: 'pedido', text: x.pedido })), h('td', { text: x.cliente || '—' }), h('td', { text: x.filial || '—' }), h('td', { text: MOTIVO[x.motivo] || x.motivo }), h('td', { text: x.dias == null ? 'sem data' : x.dias === 0 ? 'desde hoje' : x.dias + (x.dias === 1 ? ' dia' : ' dias') }))))));
  const maisAntigos = (d) => ((d.maisAntigos || []).length ? h('details', { class: 'sol-detalhes' }, h('summary', { class: 'resumo-como', text: 'Os ' + d.maisAntigos.length + ' bloqueios mais antigos' }), tabelaPedidos(d.maisAntigos)) : null);

  root.PainelExtras = { iniciar, faixas, telaRisco, resumoBloqueios, contagemRisco, _teste: { restante, minTxt } };
})(window);
