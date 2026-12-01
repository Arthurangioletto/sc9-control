/* Central de gestão de prioridades · telas do painel da logística (prioridades.html):
 * faixa de indicadores clicáveis, sino de notificações (só dentro do sistema), acompanhamento dos setores, fila do setor, configuração de prazos e
 * responsáveis, e o bloco "Encaminhar solicitação" da gaveta. JavaScript puro; tudo que vem do servidor entra como textContent.
 * Rede: resumo a cada 60 s só com a aba visível e com ETag (304 = nada baixado). */
(function (root) {
  'use strict';
  const C = root.Central, h = C.h, ic = C.icone, GC = root.GestaoCore;
  const CAB = { 'Content-Type': 'application/json', 'X-SC9-App': '1' };
  const EVENTO = { criado: 'Solicitação criada', reforco: 'Pedido reforçado', status: 'Status', assumir: 'Assumiu a análise', interno: 'Comentário interno', encaminhar: 'Encaminhada', redistribuir: 'Redistribuída', devolver: 'Devolvida ao líder', aceitar: 'Aceitou o atendimento', andamento: 'Atualizou o andamento', observacao: 'Observação do setor', pendencia: 'Pendência', finalizar: 'Finalizada', retorno_pedido: 'Pediu retorno à vendedora', resposta_vendedora: 'Resposta da vendedora', mensagem: 'Mensagem', sistema: 'Sistema', arquivo: 'Histórico antigo arquivado' };
  const ICONE_IND = { novas: 'caixaEntrada', analise: 'relogio', encaminhar: 'seta', encaminhadas: 'enviar', atendimento: 'pacote', retorno: 'comentario', concluidas: 'okCirculo', recusadas: 'fechar', atrasadas: 'alerta', pendencia: 'alerta', intervencao: 'raio' };
  const VAZIO_FILTRO = { setor: '', resp: '', vend: '', pedido: '', nivel: '', de: '', ate: '', status: '' };
  const S = { eu: null, resumo: null, etags: {}, setor: null, cfg: null, form: null, tempos: null, notifAberto: false, filtro: Object.assign({}, VAZIO_FILTRO), enc: {}, msg: {}, nota: {}, ocupado: '', erro: '', aberto: {}, dias: 30 };
  let ctx = null, relogio = null;

  /* ---------- rede (ETag/304) ---------- */
  async function req(url, { corpo, chave } = {}) {
    const cab = Object.assign({}, CAB);
    if (!corpo && chave && S.etags[chave]) cab['If-None-Match'] = S.etags[chave];
    const r = await root.fetch(url, { method: corpo ? 'POST' : 'GET', cache: 'no-store', credentials: 'same-origin', headers: cab, body: corpo ? JSON.stringify(corpo) : undefined });
    if (r.status === 304) return { igual: true };
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(r.status === 401 ? 'Entre com usuário e senha.' : j.error || 'Não consegui falar com o servidor.');
    if (!corpo && chave) S.etags[chave] = r.headers.get('etag') || '';
    return { dados: j };
  }
  async function carregarEu() {
    try { S.eu = (await req('/api/gestao/eu')).dados; } catch (e) { S.eu = null; }
    return S.eu;
  }
  async function carregarResumo() {
    if (!S.eu || !['lider', 'setor'].includes(S.eu.papel)) return false;
    try { const r = await req('/api/gestao/resumo', { chave: 'resumo' }); if (r.igual) return false; S.resumo = r.dados; S.erro = ''; return true; } catch (e) { S.erro = e.message; return false; }
  }
  async function carregarSetor(forcar) {
    if (!S.eu || !['lider', 'setor'].includes(S.eu.papel)) return false;
    if (forcar) S.etags.setor = '';
    try { const r = await req('/api/gestao/setor', { chave: 'setor' }); if (r.igual) return false; S.setor = r.dados; return true; } catch (e) { S.erro = e.message; return false; }
  }
  async function carregarCfg(forcar) {
    if (forcar) S.etags.cfg = '';
    try { const r = await req('/api/gestao/config', { chave: 'cfg' }); if (r.igual) return false; S.cfg = r.dados; S.form = JSON.parse(JSON.stringify({ prazos: r.dados.prazos, responsaveis: r.dados.responsaveis })); return true; } catch (e) { S.erro = e.message; return false; }
  }
  async function carregarTempos(forcar) {
    if (forcar) S.etags.tempos = '';
    try { const r = await req('/api/gestao/tempos?dias=' + S.dias, { chave: 'tempos' }); if (r.igual) return false; S.tempos = r.dados; return true; } catch (e) { S.erro = e.message; return false; }
  }
  async function atualizar(abaAtual) { // chamada do relógio de 60 s e ao voltar para a aba
    const mudou = await carregarResumo();
    let extra = false;
    if (abaAtual === 'minhafila' || (S.eu && S.eu.papel === 'setor')) extra = await carregarSetor(mudou);
    if (abaAtual === 'setores' && mudou) extra = (await carregarTempos(true)) || extra;
    if (mudou || extra) ctx.redesenhar();
    return mudou;
  }

  /* ---------- apoio ---------- */
  const nomeSetor = (id) => (GC.SETOR_NOME[id] || '');
  const nomeDe = (login) => { const u = S.cfg && (S.cfg.usuarios || []).find((x) => x.usuario === login); return u ? u.nome + ' (' + login + ')' : login || ''; };
  const rotuloStatus = (s) => GC.ROTULO_STATUS[s] || C.STATUS[s] || s;
  const textoParado = (l) => GC.textoDuracao(GC.paradoMin(l, Date.now()));
  // "Há quanto tempo" nunca vem pronto do servidor (a resposta ficaria diferente a cada minuto e o 304 não funcionaria): vem o marco FIXO (data-de) e o relógio daqui conta.
  const duracaoDe = (iso) => GC.textoDuracao(GC.minutos(iso, new Date().toISOString()));
  const tempoRel = (iso, antes, props) => (iso ? h('span', Object.assign({ class: 'gx-tempo', 'data-de': iso, 'data-ant': antes || '', text: (antes || '') + duracaoDe(iso) }, props || {})) : h('span', Object.assign({ text: '—' }, props || {})));
  function tictac() { try { root.document.querySelectorAll('.gx-tempo[data-de]').forEach((el) => { el.textContent = (el.getAttribute('data-ant') || '') + duracaoDe(el.getAttribute('data-de')); }); } catch (e) { /* tela sem DOM */ } }
  const visto = () => { try { return root.localStorage.getItem('sc9:gestao:visto:' + ((S.eu && S.eu.usuario) || '')) || ''; } catch (e) { return ''; } };
  const gravarVisto = (v) => { try { root.localStorage.setItem('sc9:gestao:visto:' + ((S.eu && S.eu.usuario) || ''), v); } catch (e) { /* sem armazenamento: o contador só não lembra */ } };
  const naoLidas = () => { const v = visto(); return ((S.resumo && S.resumo.notificacoes) || []).filter((n) => n.quando > v); };
  function bloco(titulo, ...filhos) { return h('div', null, h('p', { class: 'bloco-titulo', text: titulo }), ...filhos); }
  function campo(id, rotulo, el, dica) { return h('div', null, h('label', { class: 'rotulo', for: id, text: rotulo }), el, dica ? h('p', { class: 'dica', text: dica }) : null); }
  const sel = (id, valor, opcoes, onch, vazio) => h('select', { id, class: 'entrada', onchange: (ev) => onch(ev.target.value) }, vazio != null ? h('option', { value: '', text: vazio }) : null, opcoes.map(([v, t]) => h('option', { value: v, text: t, selected: String(valor) === String(v) })));
  const semPrazoAviso = (admin) => h('div', { class: 'aviso', role: 'note' }, ic('info'), h('div', null, h('b', { text: 'Prazos ainda não configurados: nada é marcado como atrasado. ' }), 'O sistema não inventa prazos. ' + (admin ? 'Defina em "Prazos e setores".' : 'O administrador define em "Prazos e setores".'), admin ? h('button', { class: 'btn peq', style: 'margin-left:10px', type: 'button', onclick: () => ctx.irPara('gestaocfg') }, 'Configurar prazos') : null));

  /* ---------- faixa de indicadores (líder) ---------- */
  function contagensAtuais() {
    if (S.resumo && S.resumo.contagens) return S.resumo.contagens;
    const c = {}; for (const g of GC.GRUPOS) c[g.id] = ctx.todas().filter((l) => GC.pertence(g.id, l, l.calc)).length;
    return c;
  }
  function faixa(grupoAtivo, aoClicar) {
    const c = contagensAtuais();
    const botao = (g, extra) => {
      const n = c[g.id] || 0, ativo = grupoAtivo === g.id;
      return h('button', { class: 'kpi gx-ind ' + (n === 0 ? 'zero ' : '') + (extra || '') + (ativo ? ' ativo' : ''), type: 'button', title: g.dica, 'aria-pressed': String(ativo), 'data-grupo': g.id, onclick: () => aoClicar(ativo ? '' : g.id) }, ic(ICONE_IND[g.id] || 'lista'), h('b', { text: String(n) }), h('span', { text: g.rotulo }));
    };
    const prazos = S.resumo ? S.resumo.prazosConfigurados : null;
    const interv = botao(GC.EXTRA[1], c.intervencao ? 'gx-atencao' : '');
    return h('section', { class: 'card gx-faixa', 'aria-label': 'Indicadores da gestão de prioridades' },
      h('div', { class: 'card-titulo' }, h('div', null, h('h2', { text: 'Gestão de prioridades' }), h('p', { class: 'mudo peq', text: 'Toque em um indicador para ver a lista. Os números vêm do servidor e se atualizam sozinhos a cada minuto (com a aba aberta).' }))),
      h('div', { class: 'gx-linha-topo' }, interv),
      h('div', { class: 'kpis gx-kpis' }, GC.INDICADORES.map((g) => botao(g, (g.id === 'novas' && c.novas) ? 'gx-nova' : (g.id === 'atrasadas' && c.atrasadas) ? 'urg' : '')).concat([botao(GC.EXTRA[0], c.pendencia ? 'gx-atencao' : '')])),
      prazos === false ? h('div', { style: 'margin-top:12px' }, semPrazoAviso(Boolean(ctx.sessao() && ctx.sessao().admin))) : null);
  }

  /* ---------- sino (notificações internas) ---------- */
  function sino() {
    if (!S.eu || !['lider', 'setor'].includes(S.eu.papel)) return null;
    const n = naoLidas().length;
    return h('button', { class: 'btn peq gx-sino' + (n ? ' tem' : ''), type: 'button', 'aria-label': n ? n + ' notificações novas' : 'Notificações', 'aria-expanded': String(S.notifAberto), onclick: () => { S.notifAberto = !S.notifAberto; ctx.redesenhar(); } }, ic('sino'), n ? h('span', { class: 'gx-sino-n', text: String(n > 99 ? '99+' : n) }) : null);
  }
  const TIPO_NOTIF = { nova: 'Nova', aceite: 'Aceite', pendencia: 'Pendência', concluida: 'Concluída', devolvida: 'Devolvida', resposta: 'Resposta', atrasada: 'Atrasada', encaminhada: 'Encaminhada', despachado: 'Despachado' };
  function painelNotificacoes() {
    if (!S.notifAberto) return null;
    const lista = (S.resumo && S.resumo.notificacoes) || [], v = visto();
    return h('section', { class: 'card', role: 'region', 'aria-label': 'Notificações' },
      h('div', { class: 'card-titulo' }, h('div', null, h('h2', { text: 'Notificações' }), h('p', { class: 'mudo peq', text: 'Só dentro do sistema, dos últimos 7 dias. E-mail e WhatsApp não estão ligados.' })),
        h('div', { style: 'display:flex;gap:8px' }, h('button', { class: 'btn peq', type: 'button', disabled: !naoLidas().length, onclick: () => { if (lista.length) gravarVisto(lista[0].quando); ctx.redesenhar(); } }, ic('ok'), 'Marcar como lidas'), h('button', { class: 'btn peq fantasma', type: 'button', onclick: () => { S.notifAberto = false; ctx.redesenhar(); } }, ic('fechar'), 'Fechar'))),
      !lista.length ? C.vazio('sino', 'Nenhuma notificação', 'Quando algo precisar da sua atenção, aparece aqui.')
        : h('ol', { class: 'hist' }, lista.map((n) => h('li', { class: n.quando > v ? '' : 'interno' },
          h('button', { class: 'btn peq fantasma', type: 'button', style: 'padding:0;min-height:0;text-align:left', onclick: () => { S.notifAberto = false; if (S.eu.papel === 'setor') ctx.irPara('minhafila'); else ctx.abrir(n.protocolo, n.pedido); } },
            h('span', { class: 'hora', text: C.dataHora(n.quando) }), ' ', C.selo(TIPO_NOTIF[n.tipo] || n.tipo, n.tipo === 'atrasada' || n.tipo === 'pendencia' ? 'urgente' : n.tipo === 'concluida' ? 'concluida' : 'azul', true), ' ', h('b', { text: 'Pedido ' + n.pedido }), ' · ' + n.texto)))));
  }

  /* ---------- lista: selo "Nova" e coluna Setor ---------- */
  const seloNova = (l) => (l.status === 'recebida' ? C.selo('Nova: não analisada', 'alta') : null);
  function celulaStatus(l) {
    const calc = l.calc;
    return h('td', null, C.selo(rotuloStatus(l.status), l.status), seloNova(l), calc && calc.atrasada ? C.selo('Atrasada', 'atraso') : null,
      GC.FINAIS.includes(l.status) ? null : tempoRel(GC.ultimaMovimentacao(l), 'parado há ', { class: 'sub gx-tempo' }));
  }
  const celulaSetor = (l) => h('td', { class: l.gestao && l.gestao.setor ? '' : 'mudo', text: l.gestao && l.gestao.setor ? nomeSetor(l.gestao.setor) : '—' });

  /* ---------- gaveta do líder: encaminhar, tempos, mensagens ---------- */
  function temposDaLinha(l) {
    const t = GC.tempos(l), c = l.calc;
    const itens = GC.MEDIDAS.map(([k, nome]) => [nome, t[k] == null ? 'ainda sem este marco' : GC.textoDuracao(t[k])]);
    const prazo = !c || !c.etapa ? null : c.comPrazo ? 'Prazo desta etapa: ' + c.prazoHoras + ' h corridas · passou ' + (GC.decorridoHoras(c) == null ? '—' : GC.textoDuracao(Math.round(GC.decorridoHoras(c) * 60))) + (c.atrasada ? ' · ATRASADA' : '') : 'Sem prazo configurado para esta etapa: não há alerta de atraso.';
    return bloco('Tempos desta solicitação', h('div', { class: 'resumo-lista', style: 'margin-top:0' }, itens.map(([t1, v]) => h('div', null, h('span', { text: t1 }), h('b', { text: v })))), prazo ? h('p', { class: 'dica', style: c && c.atrasada ? 'color:var(--vermelho);font-weight:700' : '', text: prazo }) : null);
  }
  const ENC_ESTAGIOS = ['recebida', 'em_analise', 'aprovada', 'aguardando_encaminhamento'];
  function formEncaminhar(l) {
    const g = l.gestao || {}, noSetor = GC.NO_SETOR.includes(l.status), pode = ENC_ESTAGIOS.includes(l.status) || noSetor;
    if (!pode) return null;
    const e = S.enc[l.id] || (S.enc[l.id] = { setor: noSetor ? '' : (l.sugestao && l.sugestao.setor) || '', resp: '', texto: '' });
    const sug = l.sugestao || { setor: '', motivo: '' }, resps = (S.cfg && S.cfg.responsaveis && S.cfg.responsaveis[e.setor]) || [];
    const ocupado = S.ocupado === l.id, aprova = ['recebida', 'em_analise'].includes(l.status);
    const rotulo = noSetor ? 'Redistribuir solicitação' : 'Encaminhar solicitação';
    const enviar = async () => {
      if (!e.setor) { C.toast('Escolha o setor responsável.', 'erro'); return; }
      if (noSetor && (e.texto || '').trim().length < 3) { C.toast('Explique o motivo da redistribuição.', 'erro'); return; }
      const dif = sug.setor && sug.setor !== e.setor ? '\n\nAtenção: o sistema sugeriu ' + nomeSetor(sug.setor) + ' pela etapa do pedido; você escolheu outro setor (a decisão é sua e fica registrada).' : '';
      if (!root.confirm((aprova ? 'Aprovar e encaminhar' : noSetor ? 'Redistribuir' : 'Encaminhar') + ' o pedido ' + l.pedido + ' para ' + nomeSetor(e.setor) + (e.resp ? ' (responsável: ' + nomeDe(e.resp) + ')' : '') + '?' + dif)) return;
      S.ocupado = l.id;
      const ok = await ctx.enviar(l, { acao: noSetor ? 'redistribuir' : 'encaminhar', setor: e.setor, responsavel: e.resp, texto: e.texto, aprovar: aprova }, 'Encaminhada para ' + nomeSetor(e.setor) + '. O setor já vê na fila dele.');
      S.ocupado = ''; if (ok) { delete S.enc[l.id]; S.etags.resumo = ''; await carregarResumo(); ctx.redesenhar(); }
    };
    return h('div', { class: 'gx-enc', 'data-acao': 'encaminhar' }, h('p', { class: 'bloco-titulo', text: rotulo }),
      l.situacao ? h('div', { class: 'cx-situacao' }, h('b', { text: 'Etapa do pedido agora: ' }), l.situacao.texto) : h('div', { class: 'aviso' }, ic('alerta'), 'O pedido não está na carga do SC9: não há etapa para sugerir um setor. Escolha você.'),
      sug.setor ? h('div', { class: 'gx-sugestao', role: 'note' }, ic('info'), h('div', null, h('b', { text: 'Sugestão do sistema: ' + nomeSetor(sug.setor) + '. ' }), sug.motivo + ' A decisão é sua.')) : (l.situacao ? h('div', { class: 'mudo peq', text: sug.motivo }) : null),
      noSetor ? h('p', { class: 'mudo peq', text: 'Hoje está com ' + nomeSetor(g.setor) + (g.responsavelSetor ? ' (responsável ' + nomeDe(g.responsavelSetor) + ')' : '') + '.' }) : null,
      campo('enc-setor-' + l.id, 'Setor responsável', sel('enc-setor-' + l.id, e.setor, GC.SETORES.map((s) => [s.id, s.nome + (s.id === sug.setor ? ' (sugerido)' : '')]), (v) => { e.setor = v; e.resp = ''; ctx.redesenhar(); }, 'Escolha o setor…')),
      resps.length ? campo('enc-resp-' + l.id, 'Responsável (opcional)', sel('enc-resp-' + l.id, e.resp, resps.map((r) => [r, nomeDe(r)]), (v) => { e.resp = v; }, 'Qualquer responsável do setor (fila)'), 'Se escolher uma pessoa, a solicitação fica "aguardando aceite" dela.') : (e.setor ? h('p', { class: 'dica', text: 'Este setor ainda não tem responsáveis cadastrados: a solicitação vai para a fila do setor. O administrador cadastra em "Prazos e setores".' }) : null),
      campo('enc-nota-' + l.id, noSetor ? 'Motivo da redistribuição (obrigatório)' : 'Observação para o setor (opcional)', h('textarea', { id: 'enc-nota-' + l.id, class: 'entrada', maxlength: '500', placeholder: 'Ex.: cliente na loja esperando', oninput: (ev) => { e.texto = ev.target.value; } }, e.texto || '')),
      h('button', { class: 'btn primario', type: 'button', disabled: ocupado, onclick: enviar }, ic('enviar'), aprova ? 'Aprovar e encaminhar' : noSetor ? 'Redistribuir' : 'Encaminhar'));
  }
  function acoesLider(l) {
    if (!GC.NO_SETOR.includes(l.status) && !['recebida', 'em_analise', 'aprovada', 'aguardando_encaminhamento'].includes(l.status)) return null;
    const m = S.msg[l.id] || (S.msg[l.id] = { canal: l.gestao && l.gestao.setor ? 'setor' : 'vendedora', texto: '', fim: '', ok: false });
    const ocupado = S.ocupado === l.id, tem = Boolean(l.gestao && l.gestao.setor);
    const manda = async (acao, corpo, aviso, validar) => {
      const erro = validar && validar(); if (erro) { C.toast(erro, 'erro'); return; }
      S.ocupado = l.id; const ok = await ctx.enviar(l, Object.assign({ acao }, corpo), aviso); S.ocupado = '';
      if (ok) { m.texto = ''; m.fim = ''; m.ok = false; S.etags.resumo = ''; await carregarResumo(); ctx.redesenhar(); }
    };
    return h('div', { style: 'display:flex;flex-direction:column;gap:12px' },
      campo('msg-texto-' + l.id, 'Mensagem na solicitação (fica no histórico, com seu nome)', h('textarea', { id: 'msg-texto-' + l.id, class: 'entrada', maxlength: '500', placeholder: 'Ex.: Aprovada e encaminhada para a Separação.', oninput: (ev) => { m.texto = ev.target.value; } }, m.texto)),
      h('div', { style: 'display:flex;gap:8px;flex-wrap:wrap;align-items:end' },
        h('div', { style: 'flex:1 1 200px' }, campo('msg-canal-' + l.id, 'Quem lê', sel('msg-canal-' + l.id, m.canal, [['vendedora', 'A vendedora e o setor'], ['setor', 'Só líder e setor']], (v) => { m.canal = v; }))),
        h('button', { class: 'btn peq', type: 'button', disabled: ocupado, onclick: () => manda('mensagem', { texto: m.texto, canal: m.canal }, 'Mensagem registrada.', () => ((m.texto || '').trim() ? (m.canal === 'setor' && !tem ? 'A solicitação ainda não está com um setor: escreva para a vendedora.' : '') : 'Escreva a mensagem.')) }, ic('comentario'), 'Enviar mensagem'),
        h('button', { class: 'btn peq', type: 'button', disabled: ocupado, title: 'A solicitação fica "aguardando retorno" e o relógio de prazo para', onclick: () => manda('pedir_retorno', { texto: m.texto }, 'Retorno pedido: a vendedora vê a pergunta e responde pelo link dela.', () => ((m.texto || '').trim().length < 3 ? 'Escreva o que você precisa que a vendedora responda.' : '')) }, ic('usuario'), 'Pedir retorno da vendedora')),
      tem ? h('div', { class: 'gx-fim' }, h('p', { class: 'bloco-titulo', text: 'Concluir esta solicitação' }),
        campo('fim-' + l.id, 'Como foi concluída (a vendedora vê este texto)', h('textarea', { id: 'fim-' + l.id, class: 'entrada', maxlength: '500', oninput: (ev) => { m.fim = ev.target.value; } }, m.fim)),
        h('label', { class: 'peq', style: 'display:flex;gap:8px;align-items:center;margin:8px 0' }, h('input', { type: 'checkbox', id: 'fim-ok-' + l.id, checked: m.ok || null, onchange: (ev) => { m.ok = ev.target.checked; } }), 'Confirmo que a solicitação foi concluída'),
        h('button', { class: 'btn verde peq', type: 'button', disabled: ocupado, onclick: () => manda('finalizar', { motivo: m.fim, confirmar: m.ok }, 'Solicitação concluída.', () => (!m.ok ? 'Marque a confirmação de conclusão.' : (m.fim || '').trim().length < 3 ? 'Escreva como foi concluída.' : '')) }, ic('ok'), 'Finalizar')) : null);
  }
  const estagioDoPedido = (l) => (l.etapaInicial ? h('div', { class: 'resumo-lista', style: 'margin-top:0' }, h('div', null, h('span', { text: 'Etapa quando a vendedora pediu' }), h('b', { text: l.etapaInicial }))) : null);
  function blocoGaveta(l) {
    const g = l.gestao || {};
    const resumoSetor = g.setor ? h('div', { class: 'resumo-lista', style: 'margin-top:0' }, [['Setor', nomeSetor(g.setor)], ['Responsável', g.responsavelSetor ? nomeDe(g.responsavelSetor) : g.aceitoPor ? g.aceitoPor : 'Qualquer um do setor'], ['Encaminhada', g.encaminhadoEm ? C.dataHora(g.encaminhadoEm) + ' por ' + (g.encaminhadoPor || '—') : '—'], ['Aceite', g.aceiteEm ? C.dataHora(g.aceiteEm) + ' por ' + (g.aceitoPor || '—') : 'ainda não aceitou'], ['Sugerido pelo sistema', g.setorSugerido ? nomeSetor(g.setorSugerido) : '—'], ['Pendência', g.pendencia || '—']].map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v })))) : null;
    const ativa = !GC.FINAIS.includes(l.status);
    return [estagioDoPedido(l), resumoSetor, g.pendencia ? h('div', { class: 'aviso' }, ic('alerta'), h('div', null, h('b', { text: 'Pendência do setor: ' }), g.pendencia)) : null,
      ativa ? formEncaminhar(l) : null, ativa ? acoesLider(l) : null, temposDaLinha(l)];
  }
  // texto extra do histórico antigo (setor e quem lê)
  const detalheEvento = (x) => [x.setor ? 'setor ' + nomeSetor(x.setor) : '', x.canal === 'setor' ? 'só líder e setor' : x.canal === 'vendedora' ? 'visível à vendedora' : ''].filter(Boolean).join(' · ');

  /* ---------- acompanhamento dos setores ---------- */
  function passa(l) {
    const f = S.filtro, g = l.gestao || {};
    if (f.setor === '_sem' ? g.setor : f.setor && g.setor !== f.setor) return false;
    if (f.resp && ![g.responsavelSetor, g.aceitoPor, l.responsavel].map((x) => String(x || '').toLowerCase()).includes(f.resp.toLowerCase())) return false;
    if (f.vend && String(l.pedidoPor || '').toLowerCase() !== f.vend) return false;
    if (f.pedido && !String(l.pedido).includes(f.pedido.replace(/\D/g, '')) && !String(l.protocolo || '').toLowerCase().includes(f.pedido.toLowerCase())) return false;
    if (f.nivel && l.nivel !== f.nivel) return false;
    if (f.status && l.status !== f.status) return false;
    const dia = C.diaSP(l.criadoEm);
    if (f.de && dia < f.de) return false;
    if (f.ate && dia > f.ate) return false;
    return true;
  }
  const filtroAtivo = () => Object.values(S.filtro).some(Boolean);
  function cartoesSetores() {
    const sa = (S.resumo && S.resumo.setores) || null;
    return h('div', { class: 'gx-setores' }, GC.SETORES.map((s) => {
      const o = sa && sa[s.id], n = o ? o.fila + o.atendimento + o.pendencia + o.retorno : 0, ativo = S.filtro.setor === s.id;
      return h('button', { class: 'gx-setor' + (ativo ? ' ativo' : '') + (o && o.atrasadas ? ' atraso' : ''), type: 'button', 'aria-pressed': String(ativo), onclick: () => { S.filtro = Object.assign({}, VAZIO_FILTRO, ativo ? {} : { setor: s.id }); ctx.redesenhar(); } },
        h('b', { text: s.nome }), h('span', { class: 'gx-setor-n', text: o ? n + (n === 1 ? ' solicitação' : ' solicitações') : '—' }),
        o ? h('span', { class: 'peq mudo', text: 'Fila ' + o.fila + ' · atendimento ' + o.atendimento + ' · pendência ' + o.pendencia }) : null,
        o && n ? h('span', { class: 'peq' + (o.maisAntigaEm && o.atrasadas ? ' gx-vermelho' : '') }, o.maisAntigaEm ? tempoRel(o.maisAntigaEm, 'Mais antiga parada há ') : null, o.atrasadas ? ' · ' + o.atrasadas + ' atrasada(s)' : '') : null);
    }));
  }
  function filtrosSetores(todas) {
    const f = S.filtro, set = (k) => (v) => { f[k] = v; ctx.redesenhar(); };
    const resps = [...new Set(todas.flatMap((l) => [(l.gestao || {}).responsavelSetor, (l.gestao || {}).aceitoPor, l.responsavel]).filter(Boolean).map((x) => x.toLowerCase()))].sort();
    const vend = [...new Map(todas.filter((l) => l.pedidoPor).map((l) => [l.pedidoPor.toLowerCase(), l.pedidoPor])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
    return h('div', { class: 'filtros' },
      campo('gf-setor', 'Setor', sel('gf-setor', f.setor, [['_sem', '(ainda sem setor)']].concat(GC.SETORES.map((s) => [s.id, s.nome])), set('setor'), 'Todos')),
      campo('gf-resp', 'Responsável', sel('gf-resp', f.resp, resps.map((r) => [r, nomeDe(r)]), set('resp'), 'Todos')),
      campo('gf-vend', 'Vendedora', sel('gf-vend', f.vend, vend, set('vend'), 'Todas')),
      campo('gf-pedido', 'Número do pedido ou protocolo', h('input', { id: 'gf-pedido', class: 'entrada', value: f.pedido, inputmode: 'search', placeholder: 'Ex.: 369046', oninput: (ev) => { f.pedido = ev.target.value; }, onchange: () => ctx.redesenhar(), onkeydown: (ev) => { if (ev.key === 'Enter') ctx.redesenhar(); } })),
      campo('gf-nivel', 'Prioridade', sel('gf-nivel', f.nivel, Object.entries(C.NIVEL), set('nivel'), 'Todas')),
      campo('gf-status', 'Status', sel('gf-status', f.status, Object.entries(GC.ROTULO_STATUS), set('status'), 'Todos')),
      campo('gf-de', 'Solicitada de', h('input', { id: 'gf-de', class: 'entrada', type: 'date', value: f.de, onchange: (ev) => set('de')(ev.target.value) })),
      campo('gf-ate', 'Até', h('input', { id: 'gf-ate', class: 'entrada', type: 'date', value: f.ate, onchange: (ev) => set('ate')(ev.target.value) })),
      filtroAtivo() ? h('button', { class: 'btn peq', type: 'button', onclick: () => { S.filtro = Object.assign({}, VAZIO_FILTRO); ctx.redesenhar(); } }, ic('fechar'), 'Limpar filtros') : null);
  }
  function cartaoTempos() {
    const t = S.tempos;
    return h('section', { class: 'card' }, h('div', { class: 'card-titulo' }, h('div', null, h('h2', { text: 'Indicadores de tempo' }), h('p', { class: 'mudo peq', text: 'Médias calculadas dos horários realmente gravados (quem pediu, aprovou, encaminhou, aceitou e concluiu). Onde ainda não há marco, não há número.' })),
      h('div', { style: 'display:flex;gap:8px;align-items:center' }, sel('tp-dias', S.dias, [[7, 'Últimos 7 dias'], [30, 'Últimos 30 dias'], [90, 'Últimos 90 dias'], [180, 'Últimos 180 dias']], (v) => { S.dias = Number(v); carregarTempos(true).then(() => ctx.redesenhar()); }))),
      !t ? C.esqueleto(1) : h('div', { class: 'tabela-rolagem' }, h('table', { class: 'tabela' }, h('thead', null, h('tr', null, ['Medida', 'Média', 'Maior', 'Solicitações medidas'].map((x) => h('th', { scope: 'col', text: x })))),
        h('tbody', null, t.medidas.map(([k, nome]) => { const m = t.geral[k]; return h('tr', null, h('td', { text: nome }), h('td', { text: m.mediaMin == null ? '—' : GC.textoDuracao(m.mediaMin) }), h('td', { text: m.maiorMin == null ? '—' : GC.textoDuracao(m.maiorMin) }), h('td', { text: String(m.n) })); })))),
      t && !t.prazosConfigurados ? h('div', { style: 'margin-top:12px' }, semPrazoAviso(Boolean(ctx.sessao() && ctx.sessao().admin))) : null);
  }
  function telaSetores() {
    const todas = ctx.todas(), linhas = todas.filter((l) => (GC.NO_SETOR.includes(l.status) || ['aguardando_encaminhamento', 'aprovada'].includes(l.status) || GC.FINAIS.includes(l.status) || ['recebida', 'em_analise'].includes(l.status)) && passa(l));
    linhas.sort((a, b) => (GC.FINAIS.includes(a.status) ? 1 : 0) - (GC.FINAIS.includes(b.status) ? 1 : 0) || (GC.paradoMin(b, Date.now()) || 0) - (GC.paradoMin(a, Date.now()) || 0));
    const mostradas = linhas.slice(0, 200);
    return [h('section', { class: 'card' }, h('div', { class: 'card-titulo' }, h('div', null, h('h2', { text: 'Acompanhamento dos setores' }), h('p', { class: 'mudo peq', text: 'Onde está cada solicitação, com quem e há quanto tempo está parada. Toque em um setor para filtrar.' }))), cartoesSetores(),
      h('div', { style: 'margin-top:14px' }, filtrosSetores(todas)), h('p', { class: 'mudo peq', style: 'margin:12px 0 4px', text: linhas.length + (linhas.length === 1 ? ' solicitação' : ' solicitações') + (linhas.length > 200 ? ' (mostrando as 200 mais paradas)' : '') }),
      !mostradas.length ? C.vazio('busca', filtroAtivo() ? 'Nada com esses filtros' : 'Nenhuma solicitação por enquanto', filtroAtivo() ? 'Tire algum filtro para ver mais.' : 'Quando você encaminhar uma solicitação, ela aparece aqui.')
        : h('div', { class: 'tabela-rolagem' }, h('table', { class: 'tabela gx-tab' }, h('thead', null, h('tr', null, ['Pedido', 'Setor', 'Status', 'Responsável', 'Vendedora', 'Prioridade', 'Solicitada', 'Parada há'].map((x) => h('th', { scope: 'col', text: x })))),
          h('tbody', null, mostradas.map((l) => { const g = l.gestao || {}; return h('tr', { class: 'linha ' + (GC.FINAIS.includes(l.status) ? '' : l.nivel), tabindex: '0', role: 'button', 'aria-label': 'Abrir solicitação do pedido ' + l.pedido, onclick: () => ctx.abrir(l.protocolo, l.pedido, l.id), onkeydown: (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ctx.abrir(l.protocolo, l.pedido, l.id); } } },
            h('td', null, h('span', { class: 'pedido', text: l.pedido }), h('span', { class: 'sub', text: l.protocolo || '' })), celulaSetor(l),
            h('td', null, C.selo(rotuloStatus(l.status), l.status), l.calc && l.calc.atrasada ? C.selo('Atrasada', 'atraso') : null), h('td', { text: g.responsavelSetor ? nomeDe(g.responsavelSetor) : g.aceitoPor || l.responsavel || '—', class: g.responsavelSetor || g.aceitoPor || l.responsavel ? '' : 'mudo' }),
            h('td', { text: l.pedidoPor || '—' }), h('td', null, C.selo(C.NIVEL[l.nivel], l.nivel)), h('td', null, C.dataHora(l.criadoEm)), h('td', { class: l.calc && l.calc.atrasada ? 'gx-vermelho' : '' }, GC.FINAIS.includes(l.status) ? '—' : tempoRel(GC.ultimaMovimentacao(l), ''))); }))))), cartaoTempos()];
  }

  /* ---------- fila do setor ---------- */
  async function agirSetor(item, acao, corpo, aviso, validar) {
    const erro = validar && validar(); if (erro) { C.toast(erro, 'erro'); return; }
    S.ocupado = item.id; ctx.redesenhar();
    try { await req('/api/gestao/acao', { corpo: Object.assign({ acao, id: item.id }, corpo) }); C.toast(aviso); delete S.nota[item.id]; S.etags.resumo = ''; await carregarResumo(); await carregarSetor(true); }
    catch (e) { C.toast(e.message, 'erro'); }
    S.ocupado = ''; ctx.redesenhar();
  }
  function cartaoDaFila(it) {
    const n = S.nota[it.id] || (S.nota[it.id] = { texto: '', ok: false }), ocupado = S.ocupado === it.id, aguarda = ['encaminhada', 'aguardando_aceite'].includes(it.status), atende = ['em_atendimento', 'com_pendencia'].includes(it.status), c = it.calc;
    const btn = (rotulo, fn, cls) => h('button', { class: 'btn peq ' + (cls || ''), type: 'button', disabled: ocupado, onclick: fn }, rotulo);
    const txt = () => (n.texto || '').trim();
    const aberto = Boolean(S.aberto[it.id]);
    return h('article', { class: 'card gx-item ' + it.nivel, 'data-pedido': it.pedido },
      h('div', { class: 'l1', style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' }, h('b', { class: 'num', style: 'font-size:18px', text: 'Pedido ' + it.pedido }), C.selo(C.NIVEL[it.nivel], it.nivel), C.selo(rotuloStatus(it.status), it.status), c && c.atrasada ? C.selo('Atrasada', 'atraso') : null, h('span', { class: 'mudo peq', style: 'margin-left:auto', text: it.protocolo || '' })),
      h('div', { class: 'resumo-lista' }, [['Quem solicitou', it.pedidoPor || '—'], ['Motivo da prioridade', C.MOTIVO[it.motivo] || '—'], ['Justificativa', it.justificativa || '—'], ['Encaminhada', it.encaminhadoEm ? C.dataHora(it.encaminhadoEm) + ' por ' + (it.encaminhadoPor || '—') : '—'], ['Parada há', GC.textoDuracao(GC.paradoMin({ historico: it.historico, criadoEm: it.criadoEm, status: it.status }, Date.now())) ], ['Etapa do pedido agora', it.situacao ? it.situacao.texto : 'Pedido fora da carga do SC9']].map(([t, v]) => h('div', null, h('span', { text: t }), h('b', { text: v })))),
      c ? h('p', { class: 'dica', style: c.atrasada ? 'color:var(--vermelho);font-weight:700' : '', text: c.comPrazo ? 'Prazo desta etapa: ' + c.prazoHoras + ' h corridas' + (c.atrasada ? ' · passou do prazo' : '') : 'Sem prazo configurado: não há alerta de atraso.' }) : null,
      it.pendencia ? h('div', { class: 'aviso', style: 'margin-top:8px' }, ic('alerta'), h('div', null, h('b', { text: 'Pendência registrada: ' }), it.pendencia)) : null,
      it.retornoPedido ? h('div', { class: 'aviso', style: 'margin-top:8px' }, ic('comentario'), h('div', null, h('b', { text: 'Aguardando a vendedora responder: ' }), it.retornoPedido)) : null,
      h('div', { style: 'margin-top:12px' },
        campo('nota-' + it.id, atende ? 'Observação, pendência ou como foi concluída' : 'Observação (opcional)', h('textarea', { id: 'nota-' + it.id, class: 'entrada', maxlength: '500', placeholder: 'Escreva aqui e use o botão da ação', oninput: (ev) => { n.texto = ev.target.value; } }, n.texto), 'Tudo o que você registrar fica no histórico com seu nome e o horário.'),
        h('div', { class: 'botoes-status', style: 'margin-top:8px' },
          aguarda ? btn('Aceitar atendimento', () => agirSetor(it, 'aceitar', { texto: txt() }, 'Atendimento aceito. O líder e a vendedora já veem.'), 'verde') : null,
          atende ? btn(it.status === 'com_pendencia' ? 'Pendência resolvida / em andamento' : 'Informar andamento', () => agirSetor(it, 'andamento', { texto: txt() }, 'Andamento registrado.')) : null,
          btn('Registrar observação', () => agirSetor(it, 'observacao', { texto: txt() }, 'Observação registrada.', () => (txt().length < 3 ? 'Escreva a observação.' : '')) ),
          atende ? btn('Informar pendência', () => agirSetor(it, 'pendencia', { texto: txt() }, 'Pendência registrada. O líder foi avisado.', () => (txt().length < 3 ? 'Descreva a pendência (o que falta e com quem).' : '')), 'perigo') : null,
          btn('Devolver ao líder', () => { if (root.confirm('Devolver o pedido ' + it.pedido + ' ao líder? Ele vai encaminhar de novo.')) agirSetor(it, 'devolver', { texto: txt() }, 'Devolvida ao líder.', () => (txt().length < 3 ? 'Explique por que está devolvendo.' : '')); })),
        atende ? h('div', { class: 'gx-fim', style: 'margin-top:12px' }, h('label', { class: 'peq', style: 'display:flex;gap:8px;align-items:center;margin-bottom:8px' }, h('input', { type: 'checkbox', id: 'ok-' + it.id, checked: n.ok || null, onchange: (ev) => { n.ok = ev.target.checked; } }), 'Confirmo que o atendimento foi concluído (o texto acima é o que a vendedora lê)'),
          btn('Finalizar atendimento', () => agirSetor(it, 'finalizar', { motivo: n.texto, confirmar: n.ok }, 'Atendimento finalizado.', () => (!n.ok ? 'Marque a confirmação de conclusão.' : txt().length < 3 ? 'Escreva como foi concluído.' : '')), 'primario')) : null),
      h('button', { class: 'btn peq fantasma', type: 'button', style: 'margin-top:8px', 'aria-expanded': String(aberto), onclick: () => { S.aberto[it.id] = !aberto; ctx.redesenhar(); } }, ic('lista'), aberto ? 'Esconder o histórico' : 'Ver o histórico (' + it.historico.length + ')'),
      aberto ? h('ol', { class: 'hist', style: 'margin-top:8px' }, it.historico.slice().reverse().map((x) => h('li', { class: x.canal === 'setor' ? 'interno' : '' }, h('span', { class: 'hora', text: C.dataHora(x.em) }), ' ', h('b', { text: (EVENTO[x.acao] || x.acao) + (x.acao === 'status' && x.status ? ': ' + rotuloStatus(x.status) : '') }), x.por ? h('span', { class: 'quem', text: ' · ' + x.por }) : null, x.texto ? ' · ' + x.texto : ''))) : null);
  }
  function telaMinhaFila() {
    const d = S.setor, eu = S.eu;
    const nomes = eu ? eu.setores.map((s) => s.nome).join(', ') : '';
    const cab = h('div', { class: 'card-titulo' }, h('div', null, h('h2', { text: 'Minha fila do setor' + (nomes ? ' · ' + nomes : '') }), h('p', { class: 'mudo peq', text: 'Só aparecem as solicitações encaminhadas ao seu setor. Você aceita, informa o andamento, registra observação ou pendência e finaliza. Cada ação grava seu nome e o horário.' })),
      h('button', { class: 'btn peq', type: 'button', onclick: async () => { await carregarResumo(); await carregarSetor(true); ctx.redesenhar(); } }, ic('atualizar'), 'Atualizar agora'));
    if (!d) return h('section', { class: 'card' }, cab, S.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), S.erro) : C.esqueleto(2));
    return [h('section', { class: 'card' }, cab, d.prazosConfigurados ? null : semPrazoAviso(Boolean(ctx.sessao() && ctx.sessao().admin)), h('p', { class: 'mudo peq', style: 'margin-top:8px', text: d.itens.length + (d.itens.length === 1 ? ' solicitação em aberto' : ' solicitações em aberto') + '. Atualiza sozinho a cada minuto (com a aba aberta).' })),
      d.itens.length ? d.itens.map(cartaoDaFila) : h('section', { class: 'card' }, C.vazio('caixaEntrada', 'Nada na fila do seu setor', 'Quando o líder encaminhar uma solicitação para o seu setor, ela aparece aqui e você recebe a notificação.')),
      d.concluidas.length ? h('section', { class: 'card' }, h('h3', { text: 'Finalizadas recentemente' }), h('ul', { class: 'gx-lista' }, d.concluidas.map((c) => h('li', null, h('b', { class: 'num', text: 'Pedido ' + c.pedido }), ' · ' + C.dataHora(c.atualizadoEm) + (c.aceitoPor ? ' · ' + c.aceitoPor : ''))))) : null];
  }
  function telaSoSetor() { // quem só é responsável de setor enxerga apenas esta tela
    return h('main', { class: 'pagina' }, h('div', { class: 'card-titulo', style: 'margin:0' }, C.cabecalho('pacote', 'Fila do meu setor', 'Solicitações de prioridade encaminhadas pelo líder logístico ao seu setor.')), painelNotificacoes(), S.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), S.erro) : null, telaMinhaFila());
  }

  /* ---------- configuração (prazos, setores e responsáveis) ---------- */
  async function salvarCfg() {
    try { const j = await req('/api/gestao/config', { corpo: { prazos: S.form.prazos, responsaveis: S.form.responsaveis, limitar: S.form.limitar || [] } }); S.cfg = j.dados; S.form = JSON.parse(JSON.stringify({ prazos: j.dados.prazos, responsaveis: j.dados.responsaveis })); S.etags.cfg = ''; C.toast('Configuração salva.'); S.etags.resumo = ''; await carregarResumo(); await carregarEu(); }
    catch (e) { C.toast(e.message, 'erro'); }
    ctx.redesenhar();
  }
  function entradaPrazo(chave, setor, nivel, editar) {
    const p = S.form.prazos, atual = setor ? ((p[chave] || {})[setor] || {})[nivel] : (p[chave] || {})[nivel];
    return h('input', { class: 'entrada gx-prazo', id: 'pz-' + chave + '-' + (setor || 'geral') + '-' + nivel, type: 'number', min: '0.1', max: '720', step: '0.25', inputmode: 'decimal', placeholder: 'sem prazo', 'aria-label': (setor ? nomeSetor(setor) + ' · ' : '') + chave + ' · ' + C.NIVEL[nivel], value: atual == null ? '' : String(atual), disabled: !editar || null,
      oninput: (ev) => { const v = ev.target.value === '' ? null : Number(ev.target.value); const alvo = setor ? ((p[chave] = p[chave] || {})[setor] = (p[chave][setor] || {})) : (p[chave] = p[chave] || {}); if (v == null || Number.isNaN(v)) delete alvo[nivel]; else alvo[nivel] = v; } });
  }
  function telaConfig() {
    const cab = h('div', { class: 'card-titulo' }, h('div', null, h('h2', { text: 'Prazos e setores' }), h('p', { class: 'mudo peq', text: 'Prazos em horas corridas, por prioridade e setor. Campo vazio = sem prazo = sem alerta de atraso. O sistema não inventa prazos.' })));
    if (!S.cfg || !S.form) { if (!S.cfg && !S.erro) carregarCfg().then(() => ctx.redesenhar()); return h('section', { class: 'card' }, cab, S.erro ? h('div', { class: 'erro', role: 'alert' }, ic('alerta'), S.erro) : C.esqueleto(3)); }
    const editar = Boolean(S.cfg.podeEditar), n = GC.NIVEIS;
    const linhaPrazo = (nome, chave, setor) => h('tr', null, h('td', { text: nome }), n.map((nv) => h('td', null, entradaPrazo(chave, setor, nv, editar))));
    const cabNiveis = h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Etapa' }), n.map((nv) => h('th', { scope: 'col', text: C.NIVEL[nv] }))));
    const usuarios = (S.cfg.usuarios || []).filter((u) => u.ativo);
    const PERFIL_NOME = { geral: 'Geral', controle0201: 'Controle 02→01 (saldos)', saida: 'Saída', alteracoes: 'Alterações', cadastro: 'Cadastro de lotes', recebimento: 'Recebimento', despacho: 'Despacho', transferencia: 'Transferência', gaveta: 'Gaveta', exp_bipar: 'Expedição: bipar', exp_planilha: 'Expedição: planilha', exp_pod: 'Expedição: POD' };
    // Responsável que ainda tem telas/dados do SC9: avisa e oferece limitar o acesso só à central (o servidor aplica ao salvar).
    const avisosAcesso = () => {
      const citados = [...new Set(GC.SETOR_IDS.flatMap((id) => S.form.responsaveis[id] || []))], saida = [];
      for (const lg of citados) {
        const u = (S.cfg.usuarios || []).find((x) => x.usuario === lg); if (!u) continue;
        const limitar = (S.form.limitar || []).includes(lg);
        if (u.perfisSC9 && u.perfisSC9.length && !u.soCentral) saida.push(h('div', { class: 'aviso gx-aviso-acesso', role: 'note', style: 'margin-top:10px' }, ic('alerta'), h('div', null,
          h('b', { text: nomeDe(lg) + ' ainda tem acesso a telas e dados do SC9' }), ' (' + u.perfisSC9.map((x) => PERFIL_NOME[x] || x).join(', ') + '). ',
          editar ? h('label', { style: 'display:flex;gap:8px;align-items:center;margin-top:6px;font-weight:700' }, h('input', { type: 'checkbox', checked: limitar, onchange: (ev) => { const l0 = (S.form.limitar || []).filter((x) => x !== lg); S.form.limitar = ev.target.checked ? l0.concat([lg]) : l0; } }), 'Limitar o acesso desta pessoa só à central de prioridades (ao salvar)') : h('span', { text: 'Só o administrador pode limitar o acesso.' }))));
        else if (u.lider) saida.push(h('div', { class: 'aviso', role: 'note', style: 'margin-top:10px' }, ic('info'), nomeDe(lg) + ' também tem o acesso "Ocorrências": ela vê todos os setores, não só o dela.'));
      }
      return saida;
    };
    const respSetor = (s) => {
      const lista = S.form.responsaveis[s.id] || [], livres = usuarios.filter((u) => !lista.includes(u.usuario));
      return h('div', { class: 'gx-resp' }, h('b', { text: s.nome }),
        h('div', { class: 'gx-chips' }, lista.length ? lista.map((lg) => h('span', { class: 'gx-chip' }, nomeDe(lg), editar ? h('button', { class: 'gx-chip-x', type: 'button', 'aria-label': 'Tirar ' + lg + ' de ' + s.nome, onclick: () => { S.form.responsaveis[s.id] = lista.filter((x) => x !== lg); ctx.redesenhar(); } }, '×') : null)) : [h('span', { class: 'mudo peq', text: 'Nenhum responsável: as solicitações vão para a fila do setor, mas ninguém consegue aceitar.' })]),
        editar ? sel('add-' + s.id, '', livres.map((u) => [u.usuario, u.nome + ' (' + u.usuario + ')']), (v) => { if (v) { S.form.responsaveis[s.id] = lista.concat([v]); ctx.redesenhar(); } }, livres.length ? 'Adicionar responsável…' : 'Nenhum usuário disponível') : null);
    };
    return [h('section', { class: 'card' }, cab, !editar ? h('div', { class: 'aviso', role: 'note' }, ic('info'), 'Só o administrador altera estas configurações. Você está vendo o que está valendo.') : null,
      !S.cfg.prazosConfigurados ? h('div', { class: 'aviso', style: 'margin-top:10px' }, ic('info'), h('div', null, h('b', { text: 'Nenhum prazo configurado ainda: ' }), 'por isso nenhuma solicitação aparece como atrasada.')) : null),
    h('section', { class: 'card' }, h('h3', { text: 'Prazos de análise e encaminhamento (por prioridade)' }), h('p', { class: 'mudo peq', style: 'margin:4px 0 10px', text: 'Valem para qualquer setor, enquanto a solicitação está com o líder.' }),
      h('div', { class: 'tabela-rolagem' }, h('table', { class: 'tabela' }, cabNiveis, h('tbody', null, linhaPrazo('Da solicitação até a análise (horas)', 'analise', ''), linhaPrazo('Da aprovação até o encaminhamento (horas)', 'encaminhamento', ''))))),
    h('section', { class: 'card' }, h('h3', { text: 'Prazos por setor e prioridade' }), h('p', { class: 'mudo peq', style: 'margin:4px 0 10px', text: 'Aguardando aceite: do encaminhamento até o setor aceitar. Atendimento: do aceite até a conclusão. O relógio para quando a solicitação aguarda o retorno da vendedora.' }),
      h('div', { class: 'tabela-rolagem' }, h('table', { class: 'tabela' }, h('thead', null, h('tr', null, h('th', { scope: 'col', text: 'Setor · etapa' }), n.map((nv) => h('th', { scope: 'col', text: C.NIVEL[nv] })))),
        h('tbody', null, GC.SETORES.flatMap((s) => [linhaPrazo(s.nome + ' · aguardando aceite (horas)', 'aceite', s.id), linhaPrazo(s.nome + ' · atendimento (horas)', 'atendimento', s.id)]))))),
    h('section', { class: 'card' }, h('h3', { text: 'Responsáveis de cada setor' }), h('p', { class: 'mudo peq', style: 'margin:4px 0 10px', text: 'Quem pode ver e atender a fila de cada setor. A pessoa precisa ter um acesso criado em "Acessos" do SC9 (use uma tela sem dados sensíveis, como Gaveta). Ao salvar, ela ganha o perfil da central: entra por esta mesma página (prioridades.html) e só vê a fila do próprio setor. Se o acesso dela tiver outras telas do SC9, o aviso abaixo permite limitá-lo só à central.' }),
      h('div', { class: 'gx-resp-grade' }, GC.SETORES.map(respSetor)), avisosAcesso(),
      editar ? h('div', { style: 'margin-top:14px;display:flex;gap:8px;flex-wrap:wrap' }, h('button', { class: 'btn primario', type: 'button', onclick: salvarCfg }, ic('ok'), 'Salvar configuração'), h('button', { class: 'btn', type: 'button', onclick: async () => { await carregarCfg(true); ctx.redesenhar(); } }, 'Descartar alterações')) : null,
      S.cfg.atualizadoEm ? h('p', { class: 'dica', style: 'margin-top:10px', text: 'Última alteração: ' + C.dataHora(S.cfg.atualizadoEm) + ' por ' + (S.cfg.atualizadoPor || '—') }) : null),
    S.cfg.alteracoes && S.cfg.alteracoes.length ? h('section', { class: 'card' }, h('h3', { text: 'Alterações recentes' }), h('ol', { class: 'hist', style: 'margin-top:8px' }, S.cfg.alteracoes.map((a) => h('li', null, h('span', { class: 'hora', text: C.dataHora(a.em) }), ' ', h('b', { text: a.texto }), h('span', { class: 'quem', text: ' · ' + a.por }))))) : null];
  }

  /* ---------- ligação com o painel ---------- */
  function iniciar(contexto) {
    ctx = contexto;
    if (relogio) return;
    relogio = root.setInterval(() => { if (!root.document.hidden) atualizar(ctx.aba()).then(tictac, tictac); }, 60000);
    root.document.addEventListener('visibilitychange', () => { if (!root.document.hidden) atualizar(ctx.aba()).then(tictac, tictac); });
  }
  async function aoAbrirAba(id) {
    if (id === 'setores') await Promise.all([carregarTempos(), carregarCfg(), carregarResumo()]);
    else if (id === 'minhafila') await Promise.all([carregarSetor(true), carregarResumo()]);
    else if (id === 'gestaocfg') await carregarCfg(true);
    ctx.redesenhar();
  }
  const pendentes = () => { const sa = S.resumo && S.resumo.setores; return sa ? Object.values(sa).reduce((t, o) => t + o.fila, 0) : 0; };
  root.GestaoUI = { iniciar, carregarEu, carregarResumo, carregarSetor, carregarCfg, carregarTempos, atualizar, faixa, sino, painelNotificacoes, blocoGaveta, detalheEvento, celulaSetor, celulaStatus, seloNova, telaSetores, telaMinhaFila, telaSoSetor, telaConfig, eu: () => S.eu, resumo: () => S.resumo, contagemNaoLidas: () => naoLidas().length, filaDoSetor: pendentes, aoAbrirAba, EVENTO };
})(window);
