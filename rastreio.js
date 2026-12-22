/* Rastreio do pedido (como o rastreio dos Correios) para a página das vendedoras.
 * Função pura: recebe a base salva do SC9 (snapshot), o número do pedido, onde ele aparece na Saída p/ Expedição e as ocorrências da
 * expedição, e devolve SÓ o que a vendedora pode ver (lista de campos permitidos): etapas com data/hora, atraso e detalhes básicos.
 * Não devolve valor da nota, nome de separador/conferente, itens ou lotes. */
(function (root) {
  'use strict';

  const OC = () => root.SC9Ocorrencias || require('./ocorrencias.js');
  const FUSO = 'America/Sao_Paulo';
  const HORA_COLETA = 18; // a transportadora coleta depois das 18h: pedido que já desceu para a expedição, com nota, sai nessa coleta
  const LIMITE_ATRASO_DIAS = 5;

  // Acréscimos opcionais (retirada pronta, aviso de corte): carregados UMA vez; se faltarem ou falharem, o rastreio segue como era e o erro é registrado uma única vez.
  let extras, avisouExtras = false;
  const avisarExtras = (e) => { if (!avisouExtras) { avisouExtras = true; if (typeof console !== 'undefined') console.error('Acréscimos do rastreio indisponíveis (rastreio-extras.js):', e && e.message); } };
  function acrescimos() {
    if (extras === undefined) { extras = null; try { if (typeof require === 'function') extras = require('./rastreio-extras.js'); } catch (e) { avisarExtras(e); } }
    return extras;
  }

  // Número do pedido: só dígitos, sem zeros à esquerda (4 a 10 dígitos), igual ao do servidor.
  function normalizarPedido(x) {
    const d = String(x == null ? '' : x).replace(/\.0+$/, '').replace(/\D/g, '').replace(/^0+/, '');
    return d.length >= 4 && d.length <= 10 ? d : '';
  }
  const numeroDaNota = (x) => { const d = String(x == null ? '' : x).trim().replace(/\.0+$/, '').replace(/\D/g, '').replace(/^0+/, ''); return d.length >= 3 && d.length <= 12 ? d : ''; };

  // Listas da base (sc5PorPedido, faturamento, entregaInfo: milhares de pares) viravam um Map NOVO a cada consulta de cada pedido; agora um Map por lista (a base é um objeto compartilhado e só leitura)
  const mapasPorLista = new WeakMap();
  const mapa = (v) => {
    if (!v) return new Map(); if (v instanceof Map) return v;
    if (typeof v !== 'object') return new Map(Object.entries(v));
    let m = mapasPorLista.get(v); if (!m) { m = Array.isArray(v) ? new Map(v) : new Map(Object.entries(v)); mapasPorLista.set(v, m); }
    return m;
  };
  // linhas do SC9 por pedido normalizado (uma varredura por base carregada, em vez de uma por consulta)
  const linhasPorBase = new WeakMap();
  function linhasDoPedido(snapshot, pedido) {
    const orders = snapshot.orders; if (!Array.isArray(orders)) return [];
    let c = linhasPorBase.get(orders);
    if (!c) { c = new Map(); for (const o of orders) { if (!o) continue; const k = normalizarPedido(o.pedido); if (!k) continue; const l = c.get(k); if (l) l.push(o); else c.set(k, [o]); } linhasPorBase.set(orders, c); }
    return c.get(pedido) || [];
  }
  const iso = (v) => {
    if (!v) return '';
    const d = v instanceof Date ? v : new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
  };
  const horaSP = (d) => Number(new Date(d).toLocaleTimeString('en-GB', { timeZone: FUSO, hour: '2-digit', hour12: false }).slice(0, 2));
  const diaMes = (v) => diaSP(v).split('-').reverse().slice(0, 2).join('/');
  const diaSP = (v) => { const s = iso(v); return s ? new Date(s).toLocaleDateString('sv-SE', { timeZone: FUSO }) : ''; };
  const diasEntre = (de, ate) => Math.round((Date.UTC(+ate.slice(0, 4), +ate.slice(5, 7) - 1, +ate.slice(8, 10)) - Date.UTC(+de.slice(0, 4), +de.slice(5, 7) - 1, +de.slice(8, 10))) / 864e5);
  const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 80);
  const menorIso = (lista) => lista.filter(Boolean).sort()[0] || '';
  const maiorIso = (lista) => lista.filter(Boolean).sort().slice(-1)[0] || '';

  /* O pedido pode ter linhas em mais de um armazém: junta tudo numa visão só. */
  function juntarLinhas(linhas) {
    const todas = (campo) => linhas.map((o) => iso(o[campo]));
    const separado = (o) => Boolean(iso(o.pickEnd) || (texto(o.separador) && texto(o.separador) !== '0'));
    const conferido = (o) => Boolean(iso(o.confEnd) || (texto(o.conferente) && texto(o.conferente) !== '0'));
    const armazens = [...new Set(linhas.map((o) => texto(o.armazem, 20)).filter(Boolean))];
    const nfs = [...new Set(linhas.map((o) => numeroDaNota(o.nf)).filter(Boolean))];
    return {
      armazens, nfs,
      nome: texto((linhas.find((o) => o.nome) || {}).nome, 80),
      liberadoEm: menorIso(linhas.map((o) => iso(o.dtLiberacaoHora) || iso(o.dt))),
      pickStart: menorIso(todas('pickStart')), pickEnd: linhas.every((o) => iso(o.pickEnd)) ? maiorIso(todas('pickEnd')) : '',
      confStart: menorIso(todas('confStart')), confEnd: linhas.every((o) => iso(o.confEnd)) ? maiorIso(todas('confEnd')) : '',
      separado: linhas.every(separado), conferido: linhas.every(conferido),
      pecas: Math.round(linhas.reduce((s, o) => s + (Number(o.qt) || 0), 0) * 100) / 100,
      linhasDoPedido: linhas.reduce((s, o) => s + (Number(o.itens) || 0), 0),
      atrasado: linhas.some((o) => o.status === 'Atrasado'),
      enviado: linhas.every((o) => o.status === 'Enviado'),
      soCambuci: linhas.every((o) => texto(o.armazem, 20) === 'Cambuci'),
      codTransp: (linhas.find((o) => o.transportadora != null && o.transportadora !== '') || {}).transportadora
    };
  }

  // Ocorrência mais importante do pedido (aberta mais antiga; senão a resolvida mais recente), só com o que a vendedora precisa.
  function ocorrenciaDoPedido(ocorrencias, pedido, nfs, info, saidaIso, agora) {
    const O = OC();
    const lista = (ocorrencias || []).filter((l) => (l.nf && nfs.includes(numeroDaNota(l.nf))) || (l.pedido && normalizarPedido(l.pedido) === pedido));
    if (!lista.length) return null;
    const todas = lista.map((oc) => ({ oc, av: O.avaliar(oc, info, saidaIso || '', agora) }));
    const abertas = todas.filter((x) => !x.av.resolvida).sort((a, b) => b.av.dias - a.av.dias);
    const resolvidas = todas.filter((x) => x.av.resolvida).sort((a, b) => String(b.oc.dataOcorrencia).localeCompare(String(a.oc.dataOcorrencia)));
    const x = abertas[0] || resolvidas[0];
    const tp = O.tipoDe ? O.tipoDe(x.oc.tipo) : null;
    return { status: x.av.status, resolvida: x.av.resolvida, dias: x.av.dias, desde: x.oc.dataOcorrencia, tipo: x.oc.tipo || '', tipoTexto: tp ? tp.nome : '', quem: tp ? tp.quem : '', detalhes: texto(x.oc.detalhes, 300), solucao: texto(x.oc.solucao, 300), dataSolucao: x.oc.dataSolucao || '', total: lista.length };
  }

  /* Monta o rastreio. snapshot = base salva do SC9; opcoes = { saidaIso, ocorrencias, agora, nomeTransportadora }.
   * Devolve { achado:false, atualizadoEm } quando o pedido não está na base. */
  // Pedidos com linha BLOQUEADA no SC9 (crédito/estoque). Essas linhas continuam FORA de todas as contas e análises (o parser as descarta como sempre);
  // o snapshot só guarda à parte o código do bloqueio para a vendedora ver por que o pedido não anda. { c: [códigos de crédito], e: [códigos de estoque], n: linhas }
  const cacheBloqueios = new WeakMap();
  function bloqueioDoPedido(snapshot, pedido) {
    if (!snapshot || !snapshot.bloqueioPorPedido) return null;
    let m = cacheBloqueios.get(snapshot);
    if (!m) {
      m = new Map();
      for (const [k, v] of mapa(snapshot.bloqueioPorPedido)) { const n = normalizarPedido(k); if (n && v && typeof v === 'object') m.set(n, v); }
      cacheBloqueios.set(snapshot, m);
    }
    const v = m.get(pedido);
    if (!v) return null;
    const cods = (l) => (Array.isArray(l) ? l : []).map((x) => texto(x, 6)).filter(Boolean).slice(0, 5);
    const credito = cods(v.c), estoque = cods(v.e), linhas = Math.max(0, Math.floor(Number(v.n) || 0));
    if (!credito.length && !estoque.length) return null;
    const partes = [];
    if (credito.length) partes.push('crédito (código ' + credito.join(', ') + ')');
    if (estoque.length) partes.push('estoque (código ' + estoque.join(', ') + ')');
    return { credito, estoque, linhas, texto: 'Bloqueado no Protheus por ' + partes.join(' e ') + '.' };
  }

  function montarRastreio(snapshot, pedidoDigitado, opcoes) {
    const opc = opcoes || {};
    const agora = opc.agora instanceof Date ? opc.agora : new Date();
    const pedido = normalizarPedido(pedidoDigitado);
    const atualizadoEm = snapshot ? iso(snapshot.savedAt) : '';
    if (!pedido || !snapshot) return { achado: false, pedido: pedido || '', atualizadoEm };
    const linhas = linhasDoPedido(snapshot, pedido);
    if (!linhas.length) { const bq = bloqueioDoPedido(snapshot, pedido); return bq ? { achado: false, pedido, atualizadoEm, bloqueio: Object.assign(bq, { parcial: false }) } : { achado: false, pedido, atualizadoEm }; }

    const v = juntarLinhas(linhas);
    const entrega = mapa(snapshot.entregaInfo), sc5 = mapa(snapshot.sc5PorPedido), faturamento = mapa(snapshot.faturamento);
    const bruto = String((linhas[0] || {}).pedido || '').trim();
    const e = entrega.get(bruto) || entrega.get(bruto.replace(/^0+/, '')) || entrega.get(pedido);
    const despachadoEm = e ? iso(e.data) : '';
    const codigo = sc5.has(bruto) ? sc5.get(bruto) : sc5.has(pedido) ? sc5.get(pedido) : v.codTransp;
    const transportadora = opc.nomeTransportadora ? texto(opc.nomeTransportadora(codigo), 40) : texto(codigo, 40);
    const nf = v.nfs[0] || '';
    // vários nºs de nota no mesmo pedido: a ordem na linha do tempo usa a PRIMEIRA emissão (a mais antiga)
    const emissaoDe = (n) => { const bruta = String((linhas.find((o) => numeroDaNota(o.nf) === n) || {}).nf || '').trim().replace(/\.0+$/, ''); return iso(faturamento.get(bruta) || faturamento.get(n)); };
    const emissao = menorIso(v.nfs.map(emissaoDe));
    const saidaIso = iso(opc.saidaIso);

    // evidências de cada etapa: feita? quando?
    const ev = {
      liberado: { feita: true, quando: v.liberadoEm },
      sep: { feita: v.separado, quando: v.pickEnd, inicio: v.pickStart },
      conf: { feita: v.conferido, quando: v.confEnd, inicio: v.confStart },
      fat: { feita: Boolean(nf), quando: emissao },
      saida: { feita: Boolean(saidaIso), quando: saidaIso },
      desp: { feita: Boolean(despachadoEm), quando: despachadoEm, soData: true }
    };
    // Pronto para despacho: já desceu para a expedição (planilha de saída), a nota fiscal está emitida e ainda não foi despachado.
    // Só para Cambuci (o despacho dos outros armazéns não é registrado aqui). A coleta é depois das 18h.
    const info = { pedido, liberadoEm: v.liberadoEm ? diaSP(v.liberadoEm) : '', despachadoEm: despachadoEm ? diaSP(despachadoEm) : '' };
    const ocorrencia = ocorrenciaDoPedido(opc.ocorrencias, pedido, v.nfs, info, saidaIso, agora);
    const nosDois = ev.saida.feita && ev.fat.feita && !despachadoEm && v.soCambuci;
    const ocAberta = Boolean(ocorrencia && !ocorrencia.resolvida);
    // Com ocorrência ABERTA na expedição não prometemos saída: avisa e manda confirmar.
    const pronto = nosDois && !ocAberta;
    const hojeSP = diaSP(agora);
    const avisoColeta = !pronto ? '' : diaSP(saidaIso) === hojeSP
      ? (horaSP(agora) < HORA_COLETA ? 'Aguardando a coleta da transportadora (após as ' + HORA_COLETA + 'h). Provável saída hoje.' : 'A coleta de hoje é após as ' + HORA_COLETA + 'h: provável saída ainda hoje.')
      : 'Está na expedição desde ' + diaMes(saidaIso) + ', aguardando a coleta (após as ' + HORA_COLETA + 'h). Se já passou da coleta, confirme com a expedição.';

    // Processo montado pelos horários reais; a nota fiscal NÃO prova separação nem conferência (no fechamento do mês a empresa fatura tudo de uma vez).
    const plano = planejarProcesso(v, ev, { nf, emissao, despachadoEm, saidaIso, soCambuci: v.soCambuci });
    const TITULO = { liberado: 'Pedido recebido', sep: 'Separação', conf: 'Conferência', fat: 'Faturado', saida: 'Saída para expedição', desp: 'Despachado para a transportadora' };
    const ordem = plano.ordemEtapas;
    const feitaDe = (c) => (c === 'liberado' ? true : c === 'sep' ? plano.feita.em_sep : c === 'conf' ? plano.feita.em_conf : c === 'fat' ? plano.feita.faturado : c === 'saida' ? Boolean(plano.feita.na_exp || despachadoEm) : Boolean(despachadoEm));
    const primeiraPendente = ordem.find((c) => !feitaDe(c));
    const etapas = ordem.map((c) => {
      const x = ev[c], feitaAqui = feitaDe(c);
      const estado = feitaAqui ? 'feita' : c === primeiraPendente ? 'atual' : 'pendente';
      const item = { cod: c, titulo: TITULO[c], estado, quando: estado === 'feita' ? (x.quando || '') : '', soData: Boolean(x.soData), semHorario: estado === 'feita' && !x.quando, nota: '' };
      if (estado === 'feita' && !x.quando) item.nota = 'Horário não registrado';
      // inferida: só está "feita" por dedução (uma etapa posterior já aconteceu); a própria etapa não tem confirmação nem horário. Não inventa horário.
      if (estado === 'feita' && !x.feita && !x.quando) item.inferida = true;
      if (estado === 'atual') {
        if (c === 'sep') { item.titulo = x.inicio ? 'Em separação' : 'Aguardando separação'; item.quando = x.inicio || ''; item.nota = x.inicio ? 'Iniciada' : ''; }
        if (c === 'conf') { item.titulo = x.inicio ? 'Em conferência' : 'Aguardando conferência'; item.quando = x.inicio || ''; item.nota = x.inicio ? 'Iniciada' : ''; }
        if (c === 'fat') item.titulo = 'Aguardando faturamento';
        if (c === 'saida') item.titulo = 'Aguardando saída para expedição';
        if (c === 'desp') item.titulo = v.soCambuci ? 'Aguardando despacho' : 'Aguardando despacho (' + v.armazens.join(', ') + ')';
      }
      if (c === 'desp' && estado === 'atual' && pronto) { item.titulo = 'Pronto para despacho'; item.nota = avisoColeta; }
      if (c === 'desp' && estado === 'atual' && nosDois && ocAberta) item.nota = 'Há uma ocorrência aberta: a saída na coleta não é garantida.';
      if (c === 'fat' && estado === 'atual' && ev.saida.feita) item.nota = 'Já desceu para a expedição: falta a nota fiscal para poder despachar.';
      if (c === 'fat' && estado === 'feita' && plano.antecipada) item.nota = plano.notaTexto;
      if (c === 'desp' && estado !== 'feita' && !v.soCambuci) item.nota = 'O despacho dos armazéns de fora de Cambuci não é registrado aqui: confirme com a expedição.';
      return item;
    });

    // desde quando está na etapa atual (horário da última etapa concluída com horário). Com a nota emitida antes da separação, a hora da nota não conta como "chegou nesta etapa".
    const contaNoTempo = (s) => !(plano.antecipada && s.cod === 'fat');
    const feitasComHora = etapas.filter((s) => s.estado === 'feita' && s.quando && !s.soData && contaNoTempo(s)).map((s) => s.quando);
    const paradoDesde = despachadoEm ? '' : maiorIso(feitasComHora) || v.liberadoEm;

    const hoje = diaSP(agora), lib = diaSP(v.liberadoEm);
    const dias = lib ? Math.max(0, diasEntre(lib, hoje)) : null;
    const atual = etapas.find((s) => s.estado === 'atual');
    const atrasado = !despachadoEm && (v.atrasado || (dias != null && dias >= LIMITE_ATRASO_DIAS));
    const tempo = linhaDoTempo(v, plano, { nf, despachadoEm, pronto, avisoColeta, nosDois, ocAberta });
    let resumo;
    if (despachadoEm) resumo = { nivel: 'concluido', texto: 'Despachado em ' + diaSP(despachadoEm).split('-').reverse().slice(0, 2).join('/') + '.' };
    else if (pronto) resumo = { nivel: 'pronto', texto: tempo.situacao.texto };
    else if (nosDois && ocAberta) resumo = { nivel: 'andamento', texto: 'O pedido já está na expedição, mas há uma ocorrência aberta: a saída na coleta de hoje não é garantida. Confirme com a expedição.' };
    else if (atrasado) resumo = { nivel: 'atraso', texto: 'Atrasado' + (dias != null ? ' há ' + dias + (dias === 1 ? ' dia' : ' dias') : '') + '. ' + tempo.situacao.texto };
    else resumo = { nivel: 'andamento', texto: tempo.situacao.texto || 'Em andamento.' };

    const espera = maiorEspera(etapas.filter(contaNoTempo), paradoDesde, atual, agora, Boolean(despachadoEm));
    const resultado = {
      achado: true, pedido, atualizadoEm,
      bloqueio: (() => { const bq = bloqueioDoPedido(snapshot, pedido); return bq ? Object.assign(bq, { parcial: true }) : null; })(),
      resumo: Object.assign(resumo, { atrasado, dias }),
      etapas, paradoDesde, espera,
      linhaDoTempo: tempo.etapas, situacaoAmiga: tempo.situacao,
      notaAntecipada: plano.antecipada ? { antesDaSeparacao: plano.antes, fechamentoDoMes: plano.fechamento, notas: plano.notas, texto: plano.notaTexto } : null,
      detalhes: {
        cliente: v.nome, armazem: v.armazens.join(', '), transportadora, pecas: v.pecas, linhas: v.linhasDoPedido, nf: v.nfs.join(', '),
        liberadoEm: v.liberadoEm, despachadoEm, saidaEm: saidaIso, diasDesdeLiberacao: dias
      },
      ocorrencia
    };
    resultado.mensagemCliente = mensagemParaCliente(resultado);
    // acréscimos (retirada pronta e aviso de corte do dia): só somam campos; se falharem, o rastreio segue como era
    const x = acrescimos();
    if (x) { try { x.decorar(resultado, { agora, enviado: v.enviado }); } catch (e) { avisarExtras(e); } }
    return resultado;
  }


  /* Linha do tempo para a vendedora (acompanhar encomenda), na ORDEM REAL DOS HORÁRIOS. Passos do processo: Recebido, Aguardando separação, Em separação,
   * Aguardando conferência, Em conferência, Na expedição (só Cambuci, onde a Saída p/ Expedição é registrada) e Despachado; a NOTA FISCAL entra onde o horário dela manda:
   *  - caso normal (nota depois da conferência): "Aguardando faturamento" (de quando a conferência terminou até a nota) e "Nota fiscal emitida" (só o horário da nota, sem repetir);
   *  - FECHAMENTO DO MÊS (nota antes de o pedido ser separado/conferido): "Nota fiscal emitida" logo depois de "Recebido", com a data/hora real e a explicação; não existe "Aguardando faturamento".
   * A nota NÃO prova separação nem conferência (faturamento em lote). Só provam: os campos/horários da própria etapa, o pedido já ter descido para a expedição, ou já ter sido despachado/enviado.
   * `etapas` (6 passos, com `cod`) continua como era para o resto do sistema e sai da mesma ordem.
   * Cada passo: { cod, titulo, estado: feita|atual|pendente, quando (fim do passo), inicio (começo, quando se sabe), soData, inferida, nota, explicacao }. "inferida" = sem horário (só dá para deduzir). */
  const PROCESSO = ['recebido', 'aguard_sep', 'em_sep', 'aguard_conf', 'em_conf', 'na_exp', 'despachado'];
  const TEMPO_TITULO = { recebido: 'Recebido', aguard_sep: 'Aguardando separação', em_sep: 'Em separação', aguard_conf: 'Aguardando conferência', em_conf: 'Em conferência', aguard_fat: 'Aguardando faturamento', faturado: 'Nota fiscal emitida', na_exp: 'Na expedição', despachado: 'Despachado' };
  const EXPLICACAO = {
    recebido: 'O pedido entrou na logística e foi liberado para separar.',
    aguard_sep: 'O pedido foi liberado e espera a equipe começar a separar os produtos.',
    em_sep: 'A equipe está pegando os produtos no estoque.',
    aguard_conf: 'Separação registrada: espera a conferência (checagem do que foi separado).',
    em_conf: 'A equipe confere se produtos e quantidades estão certos.',
    aguard_fat: 'Separação e conferência registradas: espera a emissão da nota fiscal (faturamento).',
    faturado: 'A nota fiscal do pedido foi emitida.',
    na_exp: 'Quando o pedido desce para a expedição, ele espera a coleta da transportadora.',
    despachado: 'O pedido passa para Despachado quando a transportadora o retira da expedição.'
  };
  const ETAPA_DO_PASSO = { recebido: 'liberado', aguard_sep: 'sep', em_sep: 'sep', aguard_conf: 'conf', em_conf: 'conf', aguard_fat: 'fat', faturado: 'fat', na_exp: 'saida', despachado: 'desp' };
  // O fechamento do mês: a nota emitida nos últimos dias do mês (a partir do dia 28), antes de o pedido ser separado/conferido.
  const emissaoNoFechamento = (emissao) => { const d = Number(diaSP(emissao).slice(8, 10)); return Boolean(emissao) && d >= 28; };

  /* REGRA: só a Saída p/ Expedição (o pedido "desceu para a expedição") prova que o pedido está separado, conferido e pronto para despachar; ou já estar despachado/Enviado.
   * A nota fiscal NÃO prova nada disso (o fechamento do mês fatura tudo antes), e os campos de separação/conferência do SC9 só valem como o horário daquele passo na linha do tempo:
   * sem a saída registrada o texto nunca afirma "separado", "conferido", "na expedição" nem "pronto". `semSaida` devolve o que se pode dizer sem a saída. */
  const maiuscula = (t) => String(t || '').charAt(0).toUpperCase() + String(t || '').slice(1);
  const FILIAL = 'A separação, a conferência e o despacho desta filial não são registrados aqui: confirme com a expedição.';
  function semSaida(feita, saida) {
    if (saida) return { nenhum: false, texto: 'o pedido ainda precisa ser despachado' };
    if (feita.em_conf) return { nenhum: false, texto: 'separação e conferência registradas, mas o pedido ainda não desceu para a expedição' };
    if (feita.em_sep) return { nenhum: false, texto: 'separação registrada, mas o pedido ainda não desceu para a expedição' };
    return { nenhum: true, texto: 'o pedido ainda precisa ser separado, conferido e levado para a expedição' };
  }

  function planejarProcesso(v, ev, x) {
    const idx = (c) => PROCESSO.indexOf(c);
    // evidência DIRETA de cada passo do processo (a nota não entra aqui: ela não prova nada sobre separação/conferência)
    const dir = { recebido: true, aguard_sep: Boolean(ev.sep.inicio || v.separado), em_sep: v.separado, aguard_conf: Boolean(ev.conf.inicio || v.conferido), em_conf: v.conferido, na_exp: ev.saida.feita, despachado: ev.desp.feita };
    let ultima = -1; PROCESSO.forEach((c, i) => { if (dir[c]) ultima = i; });
    // Enviado no Cambuci = está na Entrega (despachado): passou por separação e conferência. Nas filiais "Enviado" é só ter nota fiscal (Consolidado): não prova separação nem conferência.
    if (v.enviado && x.soCambuci) ultima = Math.max(ultima, idx('em_conf'));
    const feita = {}; PROCESSO.forEach((c, i) => { feita[c] = i <= ultima; });
    const nfFeita = Boolean(x.nf) || Boolean(x.despachadoEm); // despachado sem nota registrada: a nota existe (dedução do despacho)
    feita.aguard_fat = nfFeita; feita.faturado = nfFeita;
    // horário em que cada passo termina (ponto onde a nota pode entrar); passo sem horário conhecido não impede nada
    const fim = { recebido: v.liberadoEm, aguard_sep: ev.sep.inicio, em_sep: ev.sep.quando, aguard_conf: ev.conf.inicio, em_conf: ev.conf.quando, na_exp: x.saidaIso };
    const incluiSaida = x.soCambuci || ev.saida.feita;
    const passos = PROCESSO.filter((c) => c !== 'despachado' && (c !== 'na_exp' || incluiSaida));
    // onde a nota entra: depois do último passo já feito cujo fim não é posterior à emissão
    let k = 0; // sempre depois de "Recebido"
    const notaSemHora = !x.emissao;
    if (x.nf && !notaSemHora) {
      for (let i = 1; i < passos.length; i++) { const c = passos[i], f = fim[c]; if (!feita[c] || (f && f > x.emissao) || (c === 'na_exp' && !f)) break; k = i; } // "Na expedição" sem horário conhecido não prende a nota: a ordem normal é conferência, nota, expedição
    } else if (x.nf) {
      for (let i = 1; i < passos.length && passos[i] !== 'na_exp'; i++) { if (!feita[passos[i]]) break; k = i; } // sem horário: só depois do que está provado, até a conferência
    } else {
      k = passos.indexOf(ev.saida.feita && incluiSaida ? 'na_exp' : 'em_conf'); // ainda sem nota: ela virá depois da conferência (ou da saída, se já desceu)
    }
    const antecipada = Boolean(x.nf) && k < passos.indexOf('em_conf');
    const ordem = passos.slice(0, k + 1).concat(antecipada ? ['faturado'] : ['aguard_fat', 'faturado'], passos.slice(k + 1), ['despachado']);
    const ordemEtapas = []; ordem.forEach((c) => { const e = ETAPA_DO_PASSO[c]; if (!ordemEtapas.includes(e)) ordemEtapas.push(e); });
    if (!ordemEtapas.includes('saida')) ordemEtapas.splice(ordemEtapas.indexOf('desp'), 0, 'saida');
    // texto da explicação (sem inventar: só diz "antes da separação" quando o horário da nota mostra isso)
    const fechamento = antecipada && emissaoNoFechamento(x.emissao);
    const quandoFoi = k === 0 ? 'antes da separação' : !feita.em_sep ? 'antes de a separação terminar' : 'antes de a conferência terminar';
    const sem = semSaida(feita, ev.saida.feita);
    const mais = v.nfs.length > 1 ? ' Foram emitidas ' + v.nfs.length + ' notas (o horário é o da primeira).' : '';
    const filialSemSaida = !x.soCambuci && !ev.saida.feita;
    const notaTexto = !antecipada ? '' : filialSemSaida
      ? 'A nota fiscal já foi emitida' + (x.emissao ? ' ' + quandoFoi : ' (horário não registrado)') + '. ' + FILIAL + mais
      : (x.emissao
        ? 'A nota foi emitida ' + quandoFoi + (fechamento ? ' (faturamento do fechamento do mês)' : '') + '.' + (x.despachadoEm ? '' : ' ' + maiuscula(sem.texto) + '.')
        : (x.despachadoEm ? 'A nota fiscal já foi emitida (horário não registrado).' : 'A nota fiscal já foi emitida (horário não registrado)' + (sem.nenhum ? ', mas ' + sem.texto : '. ' + maiuscula(sem.texto)) + '.')) + mais;
    const notaDepoisDoDespacho = Boolean(x.emissao && x.despachadoEm && diaSP(x.emissao) > diaSP(x.despachadoEm));
    return { ordem, ordemEtapas, ev, feita, fim, antecipada, antes: k === 0, fechamento, notaTexto, notaDepoisDoDespacho, nf: x.nf, emissao: x.emissao, despachadoEm: x.despachadoEm, nfFeita, notas: v.nfs.length };
  }

  const SITUACAO = {
    aguard_sep: 'O pedido foi liberado e está aguardando a equipe começar a separar.',
    em_sep: 'A equipe está separando os produtos no estoque.',
    aguard_conf: 'Separação registrada, mas o pedido ainda não desceu para a expedição. Aguardando a conferência.',
    em_conf: 'O pedido está sendo conferido e ainda não desceu para a expedição.',
    aguard_fat: 'Separação e conferência registradas, mas o pedido ainda não desceu para a expedição. Falta emitir a nota fiscal.',
    na_exp: 'A nota fiscal já foi emitida. Separação e conferência registradas, mas o pedido ainda não desceu para a expedição.',
    despachado: 'O pedido está na expedição, aguardando a coleta da transportadora.',
    despachado_fora: 'A nota fiscal já foi emitida. ' + FILIAL,
    concluido: 'Pedido despachado!'
  };
  // filiais (sem Saída p/ Expedição registrada aqui): o que se sabe, sem afirmar separação nem conferência
  const SITUACAO_FILIAL = {
    aguard_conf: 'Separação registrada. A conferência e o despacho desta filial não são registrados aqui: confirme com a expedição.',
    em_conf: 'O pedido está sendo conferido. O despacho desta filial não é registrado aqui: confirme com a expedição.',
    aguard_fat: 'Separação e conferência registradas, mas ainda falta a nota fiscal. O despacho desta filial não é registrado aqui: confirme com a expedição.'
  };
  // com a nota já emitida antes de o pedido descer para a expedição: o que o pedido ainda está fazendo (sem afirmar separado/conferido a partir só dos campos)
  const AINDA = {
    aguard_sep: 'o pedido ainda precisa ser separado, conferido e levado para a expedição',
    em_sep: 'o pedido ainda está sendo separado e ainda precisa ser conferido e levado para a expedição',
    aguard_conf: 'separação registrada, mas o pedido ainda não desceu para a expedição',
    em_conf: 'a conferência está em andamento e o pedido ainda não desceu para a expedição',
    na_exp: 'separação e conferência registradas, mas o pedido ainda não desceu para a expedição'
  };

  function linhaDoTempo(v, plano, x) {
    const feita = plano.feita, ev = plano.ev;
    // ordem de exibição, estados e horários
    let primeira = plano.ordem.find((c) => !feita[c]);
    const prev = (c) => { const i = plano.ordem.indexOf(c); return i > 0 ? plano.ordem[i - 1] : ''; };
    const horaDe = { recebido: v.liberadoEm, aguard_sep: plano.fim.aguard_sep, em_sep: plano.fim.em_sep, aguard_conf: plano.fim.aguard_conf, em_conf: plano.fim.em_conf, aguard_fat: plano.emissao, faturado: plano.emissao, na_exp: plano.fim.na_exp, despachado: x.despachadoEm };
    const iniDe = { aguard_sep: v.liberadoEm, em_sep: plano.fim.aguard_sep, aguard_conf: plano.fim.em_sep, em_conf: plano.fim.aguard_conf, aguard_fat: plano.fim.em_conf };
    const etapas = plano.ordem.map((cod) => {
      const estado = feita[cod] ? 'feita' : cod === primeira ? 'atual' : 'pendente';
      const quando = horaDe[cod] || '';
      const item = { cod, titulo: TEMPO_TITULO[cod], estado, quando: estado === 'feita' ? quando : '', soData: cod === 'despachado' && estado === 'feita', inferida: false, nota: '', explicacao: EXPLICACAO[cod] };
      if (cod === 'na_exp' && estado === 'atual') item.titulo = 'Aguardando descer para a expedição'; // ainda não desceu: não pode aparecer como "Na expedição"
      if (estado === 'feita' && !quando) item.inferida = true; // sem horário: foi deduzida (o passo seguinte já aconteceu)
      if (iniDe[cod] && (estado === 'feita' || estado === 'atual')) { const ini = iniDe[cod]; if (ini && (estado === 'atual' || quando)) item.inicio = ini; }
      if (estado === 'atual' && item.inicio) item.quando = item.inicio; // etapa de agora: "desde" quando
      if (cod === 'faturado' && plano.notas > 1) item.explicacao = plano.notas + ' notas fiscais foram emitidas; o horário é o da primeira.';
      if (cod === 'faturado' && feita.faturado && plano.antecipada) item.nota = plano.notaTexto;
      if (cod === 'faturado' && feita.faturado && plano.notaDepoisDoDespacho) item.nota = 'A data da nota aparece depois do despacho registrado: confirme com o faturamento.';
      if (cod === 'aguard_fat' && estado === 'atual' && ev.saida.feita) item.nota = 'Já desceu para a expedição: falta a nota fiscal para poder despachar.';
      if (cod === 'despachado' && estado === 'atual') item.aguardando = v.soCambuci ? 'Aguardando a coleta' : 'Despacho não registrado aqui';
      if (cod === 'despachado' && estado === 'atual') item.nota = x.pronto ? x.avisoColeta : x.nosDois && x.ocAberta ? 'Há uma ocorrência aberta: a saída na coleta não é garantida.' : !v.soCambuci ? 'O despacho desta filial não é registrado aqui: confirme com a expedição.' : '';
      return item;
    });
    const atual = etapas.find((e) => e.estado === 'atual');
    let situacao;
    const filialSemSaida = !v.soCambuci && !ev.saida.feita; // nas filiais a saída/despacho não é registrada aqui
    if (!atual) situacao = { cod: 'despachado', titulo: 'Despachado', texto: SITUACAO.concluido };
    else if (atual.cod === 'despachado') {
      if (x.pronto) situacao = { cod: 'faturado', titulo: 'Pronto para despacho', texto: 'Pedido separado, conferido e na expedição, com nota fiscal emitida. ' + x.avisoColeta };
      else if (filialSemSaida) situacao = { cod: 'faturado', titulo: 'Despacho não registrado aqui', texto: SITUACAO.despachado_fora };
      else situacao = { cod: 'faturado', titulo: 'Na expedição', texto: SITUACAO.despachado };
    } else if (filialSemSaida && x.nf) situacao = { cod: atual.cod, titulo: atual.titulo, texto: SITUACAO.despachado_fora };
    else if (plano.antecipada && x.nf && AINDA[atual.cod]) {
      const lead = 'A nota fiscal já foi emitida' + (plano.fechamento ? ' (faturamento do fechamento do mês)' : ''), t = AINDA[atual.cod];
      situacao = { cod: atual.cod, titulo: atual.titulo, texto: /, mas /.test(t) ? lead + '. ' + maiuscula(t) + '.' : lead + ', mas ' + t + '.' };
    } else if (atual.cod === 'aguard_fat' && ev.saida.feita) situacao = { cod: atual.cod, titulo: atual.titulo, texto: 'O pedido já está na expedição, mas ainda falta emitir a nota fiscal para poder despachar.' };
    else situacao = { cod: atual.cod, titulo: atual.titulo, texto: (filialSemSaida && SITUACAO_FILIAL[atual.cod]) || SITUACAO[atual.cod] };
    return { etapas, situacao };
  }

  // Onde o pedido mais demorou: o maior intervalo entre duas etapas com horário, ou a espera da etapa de agora (se for maior).
  function textoDuracao(horas) {
    if (horas < 1) return 'menos de 1 hora';
    if (horas < 48) return Math.round(horas) + (Math.round(horas) === 1 ? ' hora' : ' horas');
    const d = Math.round(horas / 24); return d + ' dias';
  }
  function maiorEspera(etapas, paradoDesde, atual, agora, despachado) {
    const feitas = etapas.filter((s) => s.estado === 'feita' && s.quando && !s.soData);
    let melhor = null;
    for (let i = 1; i < feitas.length; i++) {
      const horas = Math.max(0, (new Date(feitas[i].quando) - new Date(feitas[i - 1].quando)) / 36e5);
      if (!melhor || horas > melhor.horas) melhor = { titulo: feitas[i].titulo, horas, emCurso: false };
    }
    if (!despachado && atual && paradoDesde) {
      const horas = Math.max(0, (agora - new Date(paradoDesde)) / 36e5);
      if (!melhor || horas > melhor.horas) melhor = { titulo: atual.titulo, horas, emCurso: true };
    }
    if (!melhor || melhor.horas < 4) return null; // abaixo de 4 horas não vale destacar
    return { titulo: melhor.titulo, horas: Math.round(melhor.horas), emCurso: melhor.emCurso, texto: (melhor.emCurso ? 'O pedido está nesta etapa há ' : 'A etapa que mais demorou foi "' + melhor.titulo + '": ') + textoDuracao(melhor.horas) + '.' };
  }

  // Texto pronto para a vendedora mandar à cliente: sem termos internos, sem nome de quem separou/conferiu, sem valor.
  function mensagemParaCliente(r) {
    if (!r || !r.achado) return '';
    const p = r.pedido, d = r.detalhes || {}, atual = (r.etapas || []).find((e) => e.estado === 'atual');
    const emCurso = atual && /^Em /.test(atual.titulo);
    // Só a saída registrada (o pedido "desceu para a expedição") prova separado/conferido/na expedição; a nota fiscal e os campos do SC9 não: sem ela, a cliente só ouve que o pedido está em preparação.
    const saiu = Boolean((r.etapas || []).some((e) => e.cod === 'saida' && e.estado === 'feita') || d.saidaEm);
    const soCambuci = String(d.armazem || '') === 'Cambuci';
    const semSaida = 'está em preparação no estoque e ainda não foi levado para a expedição';
    const ONDE = {
      liberado: 'foi liberado e vai entrar na separação no estoque',
      sep: emCurso ? 'está sendo separado no estoque agora' : 'está na fila de separação no estoque',
      conf: emCurso ? 'está sendo conferido antes de sair' : semSaida,
      fat: saiu ? 'já está na expedição e aguarda a emissão da nota fiscal' : semSaida,
      saida: semSaida,
      desp: 'está na expedição, aguardando a coleta da transportadora'
    };
    // nota emitida: só avisa que a nota saiu; não diz "faturado/pronto" (a nota não prova que o pedido está pronto)
    const notaJa = (r.notaAntecipada || (d.nf && !saiu)) ? ', e a nota fiscal já foi emitida' : '';
    const onde = ((atual && ONDE[atual.cod]) || 'está em andamento') + notaJa;
    const oc = r.ocorrencia && !r.ocorrencia.resolvida ? r.ocorrencia : null;
    if (r.resumo.nivel === 'concluido') {
      const dia = d.despachadoEm ? diaMes(d.despachadoEm) : '';
      return 'Olá! O seu pedido ' + p + ' foi despachado' + (dia ? ' em ' + dia : '') + (d.transportadora ? ' pela transportadora ' + d.transportadora : '') + '. Qualquer novidade sobre a entrega eu aviso você.';
    }
    if (!soCambuci && d.nf && !saiu) return 'Olá! A nota fiscal do pedido ' + p + ' já foi emitida. Vou confirmar com a expedição quando ele sai e aviso você.';
    if (oc) return 'Olá! Sobre o pedido ' + p + ': ele ' + onde + ', mas identificamos ' + (oc.tipoTexto ? 'um ponto de atenção (' + oc.tipoTexto.toLowerCase() + ')' : 'um ponto que precisa ser resolvido') + ' antes da saída. Já estamos tratando e aviso você assim que for resolvido.';
    if (r.resumo.nivel === 'pronto') return 'Olá! O pedido ' + p + ' já está separado, conferido e com a nota emitida, aguardando a coleta da transportadora. Assim que ele sair, aviso você.';
    if (r.resumo.nivel === 'atraso') return 'Olá! Sobre o pedido ' + p + ': ele ' + onde + '. Sei que passou do prazo e estamos acompanhando de perto para sair o quanto antes. Assim que houver novidade, aviso você.';
    return 'Olá! O pedido ' + p + ' ' + onde + '. Assim que ele sair do estoque, aviso você.';
  }

  const api = { normalizarPedido, montarRastreio, mensagemParaCliente, LIMITE_ATRASO_DIAS, HORA_COLETA };
  root.SC9Rastreio = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
