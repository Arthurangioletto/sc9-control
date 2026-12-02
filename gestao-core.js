/* Central de gestão de prioridades: regras puras, sem disco e sem tela. Roda no servidor (require) e no navegador (window.GestaoCore),
 * assim o número do indicador e a lista que ele abre usam a MESMA definição.
 *  - setores, rótulos dos status e a sugestão de setor pela etapa do pedido (a decisão é sempre humana);
 *  - marcos de tempo (lidos de gestao{} e, nas linhas antigas, do histórico real) e os 5 indicadores de tempo;
 *  - prazos configuráveis: SEM prazo configurado não existe atraso (nada é inventado);
 *  - os grupos dos indicadores clicáveis do líder. */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(); else raiz.GestaoCore = fabrica();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SETORES = [
    { id: 'separacao', nome: 'Separação' }, { id: 'conferencia', nome: 'Conferência' }, { id: 'faturamento', nome: 'Faturamento' },
    { id: 'expedicao', nome: 'Expedição' }, { id: 'estoque', nome: 'Estoque / Almoxarifado' }, { id: 'coordenacao', nome: 'Coordenação / Gerência' }
  ];
  const SETOR_IDS = SETORES.map((s) => s.id);
  const SETOR_NOME = Object.fromEntries(SETORES.map((s) => [s.id, s.nome]));
  const NIVEIS = ['normal', 'media', 'alta', 'urgente'];

  // Status novos (os seis antigos continuam como estavam). Vistos pela equipe; a vendedora vê a tradução simples (statusPublico).
  const STATUS_NOVOS = ['aguardando_encaminhamento', 'encaminhada', 'aguardando_aceite', 'com_pendencia', 'aguardando_retorno'];
  const ROTULO_STATUS = {
    recebida: 'Nova solicitação', em_analise: 'Aguardando análise do Estoque', aprovada: 'Aprovada', nao_aprovada: 'Recusada',
    aguardando_encaminhamento: 'Aguardando encaminhamento', encaminhada: 'Encaminhada ao setor', aguardando_aceite: 'Aguardando aceite do responsável',
    em_atendimento: 'Em atendimento', com_pendencia: 'Com pendência', aguardando_retorno: 'Aguardando retorno do solicitante', concluida: 'Concluída'
  };
  const FINAIS = ['concluida', 'nao_aprovada'];
  const NO_SETOR = ['encaminhada', 'aguardando_aceite', 'em_atendimento', 'com_pendencia', 'aguardando_retorno']; // estágios em que a linha está com um setor

  // O que a vendedora enxerga: o vocabulário antigo (a tela dela já usa) + o novo "aguardando seu retorno".
  const STATUS_PUBLICO = {
    recebida: 'recebida', em_analise: 'em_analise', aprovada: 'aprovada', aguardando_encaminhamento: 'aprovada', encaminhada: 'aprovada', aguardando_aceite: 'aprovada',
    em_atendimento: 'em_atendimento', com_pendencia: 'em_atendimento', aguardando_retorno: 'aguardando_retorno', concluida: 'concluida', nao_aprovada: 'nao_aprovada'
  };
  const statusPublico = (s) => STATUS_PUBLICO[s] || 'recebida';
  const SITUACAO_SIMPLES = {
    recebida: 'Recebemos sua solicitação. A logística vai analisar.',
    em_analise: 'A logística está analisando sua solicitação.',
    aprovada: 'Prioridade aprovada. A logística está encaminhando para quem vai executar.',
    aguardando_encaminhamento: 'Prioridade aprovada. A logística está escolhendo o setor responsável.',
    encaminhada: 'Prioridade aprovada e encaminhada ao setor responsável. Aguardando o setor começar.',
    aguardando_aceite: 'Prioridade aprovada e encaminhada ao setor responsável. Aguardando o setor começar.',
    em_atendimento: 'O setor responsável está atendendo.',
    com_pendencia: 'O setor responsável está atendendo e resolvendo uma providência interna.',
    aguardando_retorno: 'A logística precisa de uma resposta sua para continuar.',
    concluida: 'Solicitação concluída.',
    nao_aprovada: 'A prioridade não foi aprovada.'
  };
  const situacaoSimples = (s) => SITUACAO_SIMPLES[s] || SITUACAO_SIMPLES.recebida;

  // Etapa do pedido (solicitacoes-store.etapaDoRastreio) -> setor sugerido. É só uma SUGESTÃO: quem encaminha decide.
  const SUGESTAO = {
    nao_separado: ['separacao', 'Pedido aguardando o início da separação.'],
    em_separacao: ['separacao', 'Pedido em separação.'],
    separado: ['conferencia', 'Separação registrada, aguardando conferência.'],
    conferido: ['faturamento', 'Separação e conferência registradas, aguardando faturamento (o pedido ainda não desceu para a expedição).'],
    na_expedicao: ['expedicao', 'Pedido na expedição (saída registrada), aguardando nota, despacho ou coleta.'],
    faturado: ['expedicao', 'Pedido faturado: confira se já desceu para a expedição (a nota sozinha não prova que está pronto).'],
    despachado: ['coordenacao', 'Pedido já despachado: situação fora do normal, depende de decisão superior.'],
    bloqueado: ['coordenacao', 'Pedido bloqueado (crédito ou estoque): depende de decisão superior.'],
    nao_achado: ['', 'O pedido não está na carga do SC9: não há etapa para sugerir um setor.']
  };
  // opcoes.semSaida + opcoes.fisica: pedido com nota fiscal, mas SEM saída p/ expedição: a nota não prova que está pronto, então a sugestão segue o ponto físico (campos do SC9), nunca "Expedição só porque tem nota".
  function sugerirSetor(etapa, opcoes) {
    if (etapa === 'faturado' && opcoes && opcoes.semSaida) {
      // ponto físico (campos do SC9) de um pedido que já tem nota: nada de "aguardando faturamento"
      const COM_NOTA = { nao_separado: SUGESTAO.nao_separado, em_separacao: SUGESTAO.em_separacao, separado: SUGESTAO.separado, conferido: ['expedicao', 'Separação e conferência registradas.'] };
      const f = COM_NOTA[opcoes.fisica] || null;
      const pre = 'Já tem nota fiscal, mas ainda não desceu para a expedição (a nota não prova que está pronto). ';
      return f ? { setor: f[0], motivo: pre + f[1], etapa } : { setor: '', motivo: pre + 'Veja o andamento no rastreio antes de encaminhar.', etapa };
    }
    const s = SUGESTAO[etapa];
    return s ? { setor: s[0], motivo: s[1], etapa } : { setor: '', motivo: 'Sem etapa conhecida para sugerir um setor.', etapa: etapa || '' };
  }

  /* ---------- marcos de tempo ---------- */
  const ms = (iso) => { const t = Date.parse(iso || ''); return Number.isNaN(t) ? null : t; };
  const primeiroEvento = (l, f) => { const e = (l.historico || []).find(f); return e ? e.em : ''; };
  // Marcos reais: o que foi gravado em gestao{} e, para solicitações antigas, o que o histórico já provava (nada é estimado).
  function marcos(l) {
    const g = l.gestao || {}, h = l.historico || [];
    const analisadoEm = g.analisadoEm || primeiroEvento(l, (e) => e.por && (e.acao === 'assumir' || (e.acao === 'status' && e.status && e.status !== 'recebida')));
    const aprovadoEm = g.aprovadoEm || primeiroEvento(l, (e) => e.acao === 'status' && e.status === 'aprovada');
    let concluidaEm = g.concluidaEm || '';
    if (!concluidaEm && l.status === 'concluida') { const e = [...h].reverse().find((x) => (x.acao === 'status' && x.status === 'concluida') || x.acao === 'finalizar'); concluidaEm = e ? e.em : ''; }
    return { criadoEm: l.criadoEm || '', analisadoEm: analisadoEm || '', aprovadoEm: aprovadoEm || '', primeiroEncaminhadoEm: g.primeiroEncaminhadoEm || g.encaminhadoEm || '', encaminhadoEm: g.encaminhadoEm || '', aceiteEm: g.aceiteEm || '', concluidaEm: concluidaEm || '' };
  }
  const minutos = (de, ate) => { const a = ms(de), b = ms(ate); return a == null || b == null || b < a ? null : Math.round((b - a) / 60000); };
  // Os cinco indicadores de tempo (minutos, ou null quando o marco ainda não existe).
  function tempos(l) {
    const m = marcos(l);
    return {
      ateAnalise: minutos(m.criadoEm, m.analisadoEm), aprovacaoAteEncaminhamento: minutos(m.aprovadoEm, m.primeiroEncaminhadoEm),
      aguardandoAceite: minutos(m.encaminhadoEm, m.aceiteEm), atendimento: minutos(m.aceiteEm, m.concluidaEm), total: minutos(m.criadoEm, m.concluidaEm)
    };
  }
  const MEDIDAS = [['ateAnalise', 'Solicitação até a análise'], ['aprovacaoAteEncaminhamento', 'Aprovação até o encaminhamento'], ['aguardandoAceite', 'Aguardando aceite do setor'], ['atendimento', 'Tempo de atendimento'], ['total', 'Tempo total até a conclusão']];
  function resumoTempos(linhas) {
    const saida = {};
    for (const [k] of MEDIDAS) {
      const v = linhas.map((l) => tempos(l)[k]).filter((x) => x != null).sort((a, b) => a - b);
      saida[k] = { n: v.length, mediaMin: v.length ? Math.round(v.reduce((s, x) => s + x, 0) / v.length) : null, maiorMin: v.length ? v[v.length - 1] : null };
    }
    return saida;
  }

  // Última movimentação REAL do fluxo (comentário interno e reforço não contam): serve para "parado há".
  const MOVIMENTOS = ['criado', 'status', 'assumir', 'encaminhar', 'redistribuir', 'devolver', 'aceitar', 'andamento', 'pendencia', 'finalizar', 'retorno_pedido', 'resposta_vendedora', 'mensagem', 'observacao'];
  function ultimaMovimentacao(l) {
    const h = (l.historico || []).filter((e) => MOVIMENTOS.includes(e.acao)).map((e) => e.em).filter(Boolean);
    return h.length ? h.reduce((a, b) => (a > b ? a : b)) : (l.criadoEm || '');
  }

  /* ---------- prazos (configurados pelo administrador; sem configuração = sem atraso) ---------- */
  const ETAPAS_PRAZO = [['analise', 'Solicitação até a análise'], ['encaminhamento', 'Aprovação até o encaminhamento'], ['aceite', 'Aguardando aceite do setor'], ['atendimento', 'Atendimento até a conclusão']];
  const numHoras = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0.1 && n <= 720 ? Math.round(n * 100) / 100 : null; };
  function configVazia() { return { prazos: { analise: {}, encaminhamento: {}, aceite: {}, atendimento: {} }, responsaveis: {}, atualizadoEm: '', atualizadoPor: '' }; }
  // prazos.analise[nivel], prazos.encaminhamento[nivel] ; prazos.aceite[setor][nivel], prazos.atendimento[setor][nivel] (horas corridas; vazio = sem prazo)
  function normalizarConfig(x) {
    const c = configVazia(), p = (x && x.prazos) || {};
    for (const e of ['analise', 'encaminhamento']) for (const n of NIVEIS) { const v = numHoras(p[e] && p[e][n]); if (v != null) c.prazos[e][n] = v; }
    for (const e of ['aceite', 'atendimento']) for (const s of SETOR_IDS) for (const n of NIVEIS) { const v = numHoras(p[e] && p[e][s] && p[e][s][n]); if (v != null) { c.prazos[e][s] = c.prazos[e][s] || {}; c.prazos[e][s][n] = v; } }
    const r = (x && x.responsaveis) || {};
    for (const s of SETOR_IDS) { const lista = Array.isArray(r[s]) ? r[s] : []; const vistos = new Set(); c.responsaveis[s] = lista.map((v) => String(v || '').trim().toLowerCase()).filter((v) => /^[a-z0-9._-]{3,30}$/.test(v) && !vistos.has(v) && vistos.add(v)).slice(0, 30); }
    c.atualizadoEm = x && typeof x.atualizadoEm === 'string' ? x.atualizadoEm : ''; c.atualizadoPor = x && typeof x.atualizadoPor === 'string' ? x.atualizadoPor.slice(0, 60) : '';
    return c;
  }
  const temPrazo = (cfg) => { const p = cfg && cfg.prazos; if (!p) return false; return ['analise', 'encaminhamento'].some((e) => Object.keys(p[e] || {}).length) || ['aceite', 'atendimento'].some((e) => Object.values(p[e] || {}).some((o) => Object.keys(o || {}).length)); };
  function prazoHoras(cfg, etapa, nivel, setor) {
    const p = cfg && cfg.prazos; if (!p) return null;
    const v = etapa === 'analise' || etapa === 'encaminhamento' ? (p[etapa] || {})[nivel] : ((p[etapa] || {})[setor] || {})[nivel];
    return typeof v === 'number' ? v : null;
  }
  // Em qual etapa de prazo a linha está agora, e desde quando (marcos reais). Aguardando retorno do solicitante: o relógio PARA (a bola está com a vendedora).
  function etapaDePrazo(l) {
    const g = l.gestao || {}, m = marcos(l);
    if (FINAIS.includes(l.status) || l.status === 'aguardando_retorno') return { etapa: '', desde: '' };
    if (l.status === 'recebida' || l.status === 'em_analise') return { etapa: 'analise', desde: m.criadoEm };
    if (l.status === 'encaminhada' || l.status === 'aguardando_aceite') return { etapa: 'aceite', desde: m.encaminhadoEm };
    if (l.status === 'em_atendimento' && g.setor && !m.aceiteEm) return { etapa: '', desde: '' }; // atendimento sem aceite (líder mexeu direto): sem marco, sem relógio
    if (l.status === 'em_atendimento' || l.status === 'com_pendencia') return g.setor && m.aceiteEm ? { etapa: 'atendimento', desde: m.aceiteEm } : { etapa: '', desde: '' };
    if (l.status === 'aprovada' || l.status === 'aguardando_encaminhamento') return { etapa: 'encaminhamento', desde: g.devolvidaEm && l.status === 'aguardando_encaminhamento' ? g.devolvidaEm : m.aprovadoEm };
    return { etapa: '', desde: '' };
  }
  function calculo(l, cfg, agora) {
    const { etapa, desde } = etapaDePrazo(l), setor = (l.gestao && l.gestao.setor) || '';
    const horas = etapa ? prazoHoras(cfg, etapa, l.nivel, setor) : null;
    const t0 = ms(desde), decorrido = t0 == null ? null : Math.max(0, ((agora || Date.now()) - t0) / 3600000);
    const atrasada = Boolean(etapa && horas != null && decorrido != null && decorrido > horas);
    // Só valores FIXOS saem daqui (desde, prazo, atrasada): o que muda com o relógio (há quanto tempo) o navegador calcula a partir de "desde".
    // Assim a resposta (e o ETag/304) só muda quando algo muda de verdade.
    return { etapa, desde, prazoHoras: horas, atrasada, comPrazo: horas != null };
  }
  // Horas decorridas da etapa (para a tela mostrar "passou X"): calculado no navegador a partir do marco fixo calc.desde.
  function decorridoHoras(calc, agora) { const t0 = calc && ms(calc.desde); return t0 == null ? null : Math.max(0, ((agora || Date.now()) - t0) / 3600000); }

  /* ---------- indicadores clicáveis do líder ---------- */
  const INDICADORES = [
    { id: 'novas', rotulo: 'Novas solicitações', dica: 'Chegaram e ninguém analisou ainda' },
    { id: 'analise', rotulo: 'Aguardando minha análise', dica: 'Novas + em análise (ainda sem aprovar ou recusar)' },
    { id: 'encaminhar', rotulo: 'Aguardando encaminhamento', dica: 'Aprovadas que ainda não foram para um setor' },
    { id: 'encaminhadas', rotulo: 'Encaminhadas aos setores', dica: 'Na fila do setor, ainda sem atendimento' },
    { id: 'atendimento', rotulo: 'Em atendimento', dica: 'O setor aceitou e está atendendo' },
    { id: 'retorno', rotulo: 'Aguardando retorno', dica: 'Esperando resposta da vendedora' },
    { id: 'concluidas', rotulo: 'Concluídas', dica: 'Finalizadas com confirmação' },
    { id: 'recusadas', rotulo: 'Recusadas', dica: 'Prioridade não aprovada' },
    { id: 'atrasadas', rotulo: 'Solicitações atrasadas', dica: 'Passaram do prazo configurado' }
  ];
  const EXTRA = [{ id: 'pendencia', rotulo: 'Com pendência', dica: 'O setor registrou uma pendência: pode precisar de você' },
    { id: 'intervencao', rotulo: 'Precisam de você', dica: 'Aguardando análise, aguardando encaminhamento, com pendência ou atrasadas' }];
  const GRUPOS = INDICADORES.concat(EXTRA);
  // calc = calculo(l, cfg, agora), calculado uma vez pelo servidor.
  function pertence(grupo, l, calc) {
    const s = l.status;
    switch (grupo) {
      case 'novas': return s === 'recebida';
      case 'analise': return s === 'recebida' || s === 'em_analise';
      case 'encaminhar': return s === 'aprovada' || s === 'aguardando_encaminhamento';
      case 'encaminhadas': return s === 'encaminhada' || s === 'aguardando_aceite';
      case 'atendimento': return s === 'em_atendimento';
      case 'retorno': return s === 'aguardando_retorno';
      case 'concluidas': return s === 'concluida';
      case 'recusadas': return s === 'nao_aprovada';
      case 'pendencia': return s === 'com_pendencia';
      case 'atrasadas': return Boolean(calc && calc.atrasada);
      case 'intervencao': return s === 'recebida' || s === 'em_analise' || s === 'aprovada' || s === 'aguardando_encaminhamento' || s === 'com_pendencia' || Boolean(calc && calc.atrasada);
      default: return true;
    }
  }
  function contagens(linhas, cfg, agora) {
    const c = {}; for (const g of GRUPOS) c[g.id] = 0;
    for (const l of linhas) { const k = calculo(l, cfg, agora); for (const g of GRUPOS) if (pertence(g.id, l, k)) c[g.id]++; }
    return c;
  }

  // "Parado há": minutos desde a última movimentação real (só para linhas ainda abertas).
  const paradoMin = (l, agora) => (FINAIS.includes(l.status) ? null : minutos(ultimaMovimentacao(l), new Date(agora || Date.now()).toISOString()));
  function textoDuracao(min) {
    if (min == null) return '—';
    if (min < 1) return 'menos de 1 min';
    if (min < 60) return min + ' min';
    const h = Math.floor(min / 60), m = min % 60;
    if (h < 48) return h + ' h' + (m ? ' ' + m + ' min' : '');
    return Math.floor(h / 24) + ' d' + (h % 24 ? ' ' + (h % 24) + ' h' : '');
  }

  return { SETORES, SETOR_IDS, SETOR_NOME, NIVEIS, STATUS_NOVOS, ROTULO_STATUS, FINAIS, NO_SETOR, STATUS_PUBLICO, statusPublico, situacaoSimples, SUGESTAO, sugerirSetor, marcos, tempos, MEDIDAS, resumoTempos, MOVIMENTOS, ultimaMovimentacao, ETAPAS_PRAZO, configVazia, normalizarConfig, temPrazo, prazoHoras, etapaDePrazo, calculo, decorridoHoras, INDICADORES, EXTRA, GRUPOS, pertence, contagens, paradoMin, textoDuracao, minutos };
});
