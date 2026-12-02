/* Painel único do administrador: "Acessos de Distribuição e Conferência de erros".
 * Usado pelas páginas /distribuicao.html (aba Capacidade e histórico) e /conferencia-erros.html (aba Metas e acessos); fala com /api/acessos-qualidade (só administrador).
 * Cada caixa concede ou retira UM perfil de UMA pessoa na hora (nada de "salvar tudo": não há risco de sobrescrever a escolha feita por outro administrador).
 * Todo texto que vem do servidor entra como textContent. A retirada e a concessão ficam na auditoria exibida no fim do painel. */
(function (root) {
  'use strict';
  const C = root.Central, h = C.h;
  const CAB = { 'Content-Type': 'application/json', 'X-SC9-App': '1' };
  const memo = { dados: null, erro: '', carregando: false, ocupado: '' };
  let ativo = null; // seção atualmente na tela (a página redesenha tudo; aqui só trocamos o miolo)

  async function chamar(corpo) {
    const r = await root.fetch('/api/acessos-qualidade', { method: corpo ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin', headers: CAB, body: corpo ? JSON.stringify(corpo) : undefined });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(r.status === 401 ? 'Sua sessão terminou. Entre de novo.' : r.status === 403 ? 'Somente o administrador gerencia estes acessos.' : j.error || 'Não consegui falar com o servidor.');
    return j;
  }
  async function carregar() {
    if (memo.carregando) return; memo.carregando = true; memo.erro = ''; desenhar();
    try { memo.dados = await chamar(); } catch (e) { memo.erro = e.message; }
    memo.carregando = false; desenhar();
  }
  async function alternar(usuario, perfil, conceder) {
    memo.ocupado = usuario + '|' + perfil; memo.erro = ''; desenhar();
    try { memo.dados = await chamar({ usuario, perfil, conceder }); C.toast(conceder ? 'Acesso concedido.' : 'Acesso retirado.'); }
    catch (e) { memo.erro = e.message; C.toast(e.message, 'erro'); try { memo.dados = await chamar(); } catch (x) { /* mantém a última lista */ } }
    memo.ocupado = ''; desenhar();
  }
  const rotuloPerfil = (id) => (memo.dados && memo.dados.perfis.find((p) => p.id === id) || {}).rotulo || id;

  function corpo() {
    const d = memo.dados, itens = [];
    itens.push(h('p', { class: 'mudo peq', style: 'margin:0 0 10px', text: 'O administrador sempre tem acesso. Vendedoras nunca têm acesso a estas áreas. Marque ou desmarque: cada mudança vale na hora e fica registrada na auditoria abaixo.' }));
    itens.push(h('ul', { style: 'margin:0 0 12px;padding-left:18px;font-size:13px;line-height:1.5' },
      h('li', null, h('b', { text: 'Distribuição' }), ': liderança da expedição e da separação (além do administrador). Vê a distribuição e o andamento do dia; não vê a medição de erros nem o desempenho.'),
      h('li', null, h('b', { text: 'Conferência de erros' }), ': a aba aparece ao lado da Saída p/ Expedição. Quem tem o acesso à Saída p/ Expedição (marcado em Acessos) já vê essa aba automaticamente, sem marcar nada aqui; a caixa abaixo só serve para quem precisa da Conferência sem ter a Saída. Quem usa a aba só lança a conferência (bipar o pedido, marcar o erro e concluir). Não vê resultados, taxas, ranking nem o nome do separador.'),
      h('li', null, h('b', { text: 'Análise (Qualidade da separação, Desempenho por separador, metas e exportações)' }), ': somente o administrador. Nenhum outro acesso, inclusive "Ocorrências", enxerga essas telas.')));
    if (memo.erro) itens.push(h('div', { class: 'erro', role: 'alert', style: 'margin-bottom:10px', text: memo.erro }));
    if (!d) { itens.push(h('p', { class: 'mudo', text: memo.carregando ? 'Carregando…' : 'Lista não carregada.' })); if (!memo.carregando && memo.erro) itens.push(h('button', { type: 'button', class: 'btn peq', onclick: carregar }, 'Tentar de novo')); return itens; }
    if (!d.usuarios.length) { itens.push(h('p', { class: 'mudo', text: 'Nenhum acesso interno ativo.' })); return itens; }
    const cab = h('div', { role: 'row', class: 'acq-linha acq-cab', style: 'font-weight:700;font-size:12px;color:#5b6783' }, h('span', { text: 'Pessoa' }), h('span', { text: 'Distribuição' }), h('span', { text: 'Conferência de erros' }));
    const caixa = (u, perfil) => h('label', { class: 'acq-caixa', style: 'display:flex;align-items:center;gap:6px;cursor:pointer' },
      h('input', Object.assign({ type: 'checkbox', 'aria-label': rotuloPerfil(perfil) + ': ' + u.nome, disabled: memo.ocupado === u.usuario + '|' + perfil, onchange: (ev) => alternar(u.usuario, perfil, ev.target.checked) }, u[perfil] ? { checked: true } : {})),
      h('span', { class: 'acq-rot', text: rotuloPerfil(perfil) }));
    itens.push(h('div', { role: 'table', 'aria-label': 'Acessos internos', style: 'display:flex;flex-direction:column;gap:6px' }, cab,
      d.usuarios.map((u) => h('div', { role: 'row', class: 'acq-linha', style: 'padding:8px 0;border-top:1px solid #e3e8f2' },
        h('span', null, h('b', { text: u.nome }), h('span', { class: 'mudo peq', text: ' · ' + u.usuario })),
        caixa(u, 'distribuicao'), u.conferenciaViaSaida && !u.conferencia_erros ? h('span', { class: 'mudo peq', text: 'Automático: tem a Saída p/ Expedição' }) : caixa(u, 'conferencia_erros')))));
    if (d.auditoria && d.auditoria.length) {
      itens.push(h('details', { style: 'margin-top:12px' }, h('summary', { class: 'peq', style: 'cursor:pointer;font-weight:700', text: 'Auditoria: últimas concessões e retiradas' }),
        h('ul', { style: 'margin:6px 0 0;padding-left:18px;font-size:13px;line-height:1.6' }, d.auditoria.map((a) => h('li', { text: C.dataHora(a.em) + ' · ' + a.por + ' ' + a.acao + ' o acesso de ' + rotuloPerfil(a.perfil) + ' de ' + a.usuario }))))); // tudo como texto
    }
    return itens;
  }
  function desenhar() { if (ativo && ativo.isConnected) ativo.replaceChildren(...corpo()); }

  /* Cria a seção do painel. Chame de novo a cada redesenho da página: reaproveita a lista já carregada. */
  function secao() {
    const el = h('div', { class: 'acq', 'aria-live': 'polite' });
    ativo = el; el.replaceChildren(...corpo());
    if (!memo.dados && !memo.carregando && !memo.erro) carregar();
    return h('section', { class: 'card', 'aria-label': 'Acessos de Distribuição e Conferência de erros' }, h('div', { class: 'card-titulo' }, h('h2', { text: 'Acessos de Distribuição e Conferência' })), el);
  }
  root.SC9AcessosQualidade = { secao };
})(typeof window === 'object' ? window : globalThis);
