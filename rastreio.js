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

  const mapa = (v) => (!v ? new Map() : v instanceof Map ? v : Array.isArray(v) ? new Map(v) : new Map(Object.entries(v)));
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
    const linhas = (snapshot.orders || []).filter((o) => o && normalizarPedido(o.pedido) === pedido);
    if (!linhas.length) { const bq = bloqueioDoPedido(snapshot, pedido); return bq ? { achado: false, pedido, atualizadoEm, bloqueio: Object.assign(bq, { parcial: false }) } : { achado: false, pedido, atualizadoEm }; }

    const v = juntarLinhas(linhas);
    const entrega = mapa(snapshot.entregaInfo), sc5 = mapa(snapshot.sc5PorPedido), faturamento = mapa(snapshot.faturamento);
    const bruto = String((linhas[0] || {}).pedido || '').trim();
    const e = entrega.get(bruto) || entrega.get(bruto.replace(/^0+/, '')) || entrega.get(pedido);
    const despachadoEm = e ? iso(e.data) : '';
    const codigo = sc5.has(bruto) ? sc5.get(bruto) : sc5.has(pedido) ? sc5.get(pedido) : v.codTransp;
    const transportadora = opc.nomeTransportadora ? texto(opc.nomeTransportadora(codigo), 40) : texto(codigo, 40);
    const nf = v.nfs[0] || '';
    const nfBruta = nf ? String(linhas.find((o) => numeroDaNota(o.nf) === nf).nf).trim().replace(/\.0+$/, '') : '';
    const emissao = nf ? iso(faturamento.get(nfBruta) || faturamento.get(nf)) : '';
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
    // a nota pode sair depois de o pedido sair do estoque (falta só a nota): nesse caso a Saída vem antes
    const ordem = ev.saida.feita && !ev.fat.feita ? ['liberado', 'sep', 'conf', 'saida', 'fat', 'desp'] : ['liberado', 'sep', 'conf', 'fat', 'saida', 'desp'];
    const TITULO = { liberado: 'Pedido recebido', sep: 'Separação', conf: 'Conferência', fat: 'Faturado', saida: 'Saída para expedição', desp: 'Despachado para a transportadora' };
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
      ? (horaSP(agora) < HORA_COLETA ? 'Provável saída hoje, na coleta (após as ' + HORA_COLETA + 'h).' : 'A coleta de hoje é após as ' + HORA_COLETA + 'h: provável saída ainda hoje.')
      : 'Está na expedição desde ' + diaMes(saidaIso) + ', aguardando a coleta (após as ' + HORA_COLETA + 'h). Se já passou da coleta, confirme com a expedição.';
    let ultimaFeita = -1;
    ordem.forEach((c, i) => { if (ev[c].feita) ultimaFeita = i; });
    const etapas = ordem.map((c, i) => {
      const x = ev[c];
      const estado = i < ultimaFeita || x.feita ? 'feita' : i === ultimaFeita + 1 ? 'atual' : 'pendente';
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
      if (c === 'desp' && estado !== 'feita' && !v.soCambuci) item.nota = 'O despacho dos armazéns de fora de Cambuci não é registrado aqui: confirme com a expedição.';
      return item;
    });

    // desde quando está na etapa atual (horário da última etapa concluída com horário)
    const feitasComHora = etapas.filter((s) => s.estado === 'feita' && s.quando && !s.soData).map((s) => s.quando);
    const paradoDesde = despachadoEm ? '' : maiorIso(feitasComHora) || v.liberadoEm;

    const hoje = diaSP(agora), lib = diaSP(v.liberadoEm);
    const dias = lib ? Math.max(0, diasEntre(lib, hoje)) : null;
    const atual = etapas.find((s) => s.estado === 'atual');
    const atrasado = !despachadoEm && (v.atrasado || (dias != null && dias >= LIMITE_ATRASO_DIAS));
    let resumo;
    if (despachadoEm) resumo = { nivel: 'concluido', texto: 'Despachado em ' + diaSP(despachadoEm).split('-').reverse().slice(0, 2).join('/') + '.' };
    else if (pronto) resumo = { nivel: 'pronto', texto: 'Pronto para despacho. ' + avisoColeta };
    else if (nosDois && ocAberta) resumo = { nivel: 'andamento', texto: 'Já está na expedição, mas há uma ocorrência aberta: a saída na coleta de hoje não é garantida. Confirme com a expedição.' };
    else if (atrasado) resumo = { nivel: 'atraso', texto: 'Atrasado' + (dias != null ? ' há ' + dias + (dias === 1 ? ' dia' : ' dias') : '') + (atual ? '. Agora: ' + atual.titulo.toLowerCase() + '.' : '.') };
    else resumo = { nivel: 'andamento', texto: atual ? 'Agora: ' + atual.titulo.toLowerCase() + '.' : 'Em andamento.' };

    const espera = maiorEspera(etapas, paradoDesde, atual, agora, Boolean(despachadoEm));
    const tempo = linhaDoTempo(v, ev, { nf, emissao, despachadoEm, pronto, avisoColeta, nosDois, ocAberta });
    const resultado = {
      achado: true, pedido, atualizadoEm,
      bloqueio: (() => { const bq = bloqueioDoPedido(snapshot, pedido); return bq ? Object.assign(bq, { parcial: true }) : null; })(),
      resumo: Object.assign(resumo, { atrasado, dias }),
      etapas, paradoDesde, espera,
      linhaDoTempo: tempo.etapas, situacaoAmiga: tempo.situacao,
      detalhes: {
        cliente: v.nome, armazem: v.armazens.join(', '), transportadora, pecas: v.pecas, linhas: v.linhasDoPedido, nf: v.nfs.join(', '),
        liberadoEm: v.liberadoEm, despachadoEm, saidaEm: saidaIso, diasDesdeLiberacao: dias
      },
      ocorrencia
    };
    resultado.mensagemCliente = mensagemParaCliente(resultado);
    // acréscimos (retirada pronta e aviso de corte do dia): só somam campos; se falharem, o rastreio segue como era
    const x = acrescimos();
    if (x) { try { x.decorar(resultado, { agora, enviado: linhas.every((o) => o.status === 'Enviado') }); } catch (e) { avisarExtras(e); } }
    return resultado;
  }


  /* Linha do tempo de 8 passos para a vendedora (acompanhar encomenda): Recebido, Aguardando separação, Em separação, Aguardando conferência, Em conferência,
   * Aguardando faturamento, Faturado e Despachado. Vem SÓ do que a base já tem; `etapas` (6 passos, com `cod`) continua como era para o resto do sistema.
   * Cada passo: { cod, titulo, estado: feita|atual|pendente, quando, soData, inferida, nota }. "inferida" = só dá para deduzir (um passo seguinte já aconteceu), sem horário. */
  const TEMPO = [['recebido', 'Recebido'], ['aguard_sep', 'Aguardando separação'], ['em_sep', 'Em separação'], ['aguard_conf', 'Aguardando conferência'], ['em_conf', 'Em conferência'], ['aguard_fat', 'Aguardando faturamento'], ['faturado', 'Faturado'], ['despachado', 'Despachado']];
  const SITUACAO = {
    aguard_sep: 'Seu pedido está aguardando o início da separação.',
    em_sep: 'Nossa equipe está separando os produtos.',
    aguard_conf: 'A separação terminou. Seu pedido está aguardando a conferência.',
    em_conf: 'Seu pedido está passando pela conferência.',
    aguard_fat: 'Pedido aguardando faturamento.',
    faturado: 'Pedido faturado e aguardando expedição.',
    despachado: 'Pedido despachado!'
  };
  function linhaDoTempo(v, ev, x) {
    // evidência DIRETA de cada passo (o que a base confirma) e o horário em que ele terminou, quando existe
    const dir = {
      recebido: [true, v.liberadoEm],
      aguard_sep: [Boolean(ev.sep.inicio || v.separado), ev.sep.inicio || ''],
      em_sep: [Boolean(v.separado), ev.sep.quando || ''],
      aguard_conf: [Boolean(ev.conf.inicio || v.conferido), ev.conf.inicio || ''],
      em_conf: [Boolean(v.conferido), ev.conf.quando || ''],
      aguard_fat: [Boolean(x.nf), x.emissao || ''],
      faturado: [Boolean(x.nf), x.emissao || ''],
      despachado: [Boolean(x.despachadoEm), x.despachadoEm || '']
    };
    let ultima = -1; TEMPO.forEach(([c], i) => { if (dir[c][0]) ultima = i; });
    const etapas = TEMPO.map(([cod, titulo], i) => {
      const quando = dir[cod][1];
      const estado = i <= ultima ? 'feita' : i === ultima + 1 ? 'atual' : 'pendente';
      const item = { cod, titulo, estado, quando: estado === 'feita' ? quando : '', soData: cod === 'despachado' && estado === 'feita', inferida: false, nota: '' };
      if (estado === 'feita' && !quando) item.inferida = true; // sem horário: foi deduzida (o passo seguinte já aconteceu)
      if (cod === 'aguard_fat' && estado === 'atual' && ev.saida.feita) item.nota = 'Já desceu para a expedição: falta a nota fiscal para poder despachar.';
      if (cod === 'em_sep' && estado === 'atual') item.quando = ev.sep.inicio || '';
      if (cod === 'em_conf' && estado === 'atual') item.quando = ev.conf.inicio || '';
      if (cod === 'despachado' && estado === 'atual') item.nota = x.pronto ? x.avisoColeta : x.nosDois && x.ocAberta ? 'Há uma ocorrência aberta: a saída na coleta não é garantida.' : !v.soCambuci ? 'O despacho desta filial não é registrado aqui: confirme com a expedição.' : '';
      return item;
    });
    const atual = etapas.find((e) => e.estado === 'atual');
    let situacao;
    if (!atual) situacao = { cod: 'despachado', titulo: 'Despachado', texto: SITUACAO.despachado };
    else if (atual.cod === 'despachado') situacao = { cod: 'faturado', titulo: x.pronto ? 'Pronto para despacho' : 'Faturado', texto: x.pronto ? 'Pedido faturado e pronto para despacho. ' + x.avisoColeta : SITUACAO.faturado };
    else situacao = { cod: atual.cod, titulo: atual.titulo, texto: SITUACAO[atual.cod] };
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
    return { titulo: melhor.titulo, horas: Math.round(melhor.horas), emCurso: melhor.emCurso, texto: (melhor.emCurso ? 'Está nesta etapa há ' : 'A etapa que mais demorou foi "' + melhor.titulo + '": ') + textoDuracao(melhor.horas) + '.' };
  }

  // Texto pronto para a vendedora mandar à cliente: sem termos internos, sem nome de quem separou/conferiu, sem valor.
  function mensagemParaCliente(r) {
    if (!r || !r.achado) return '';
    const p = r.pedido, d = r.detalhes || {}, atual = (r.etapas || []).find((e) => e.estado === 'atual');
    const emCurso = atual && /^Em /.test(atual.titulo);
    const ONDE = {
      liberado: 'foi liberado e vai entrar na separação no estoque',
      sep: emCurso ? 'está sendo separado no estoque agora' : 'está na fila de separação no estoque',
      conf: emCurso ? 'está sendo conferido antes de sair' : 'já foi separado e aguarda a conferência final',
      fat: 'já foi separado e conferido e aguarda a emissão da nota fiscal',
      saida: 'está pronto no estoque e segue para a expedição',
      desp: 'está na expedição, aguardando a coleta da transportadora'
    };
    const onde = (atual && ONDE[atual.cod]) || 'está em andamento';
    const oc = r.ocorrencia && !r.ocorrencia.resolvida ? r.ocorrencia : null;
    if (r.resumo.nivel === 'concluido') {
      const dia = d.despachadoEm ? diaMes(d.despachadoEm) : '';
      return 'Olá! O seu pedido ' + p + ' foi despachado' + (dia ? ' em ' + dia : '') + (d.transportadora ? ' pela transportadora ' + d.transportadora : '') + '. Qualquer novidade sobre a entrega eu aviso você.';
    }
    if (oc) return 'Olá! Sobre o pedido ' + p + ': ele ' + onde + ', mas identificamos ' + (oc.tipoTexto ? 'um ponto de atenção (' + oc.tipoTexto.toLowerCase() + ')' : 'um ponto que precisa ser resolvido') + ' antes da saída. Já estamos tratando e aviso você assim que for resolvido.';
    if (r.resumo.nivel === 'pronto') return 'Olá! O pedido ' + p + ' já está separado, conferido e com a nota emitida, aguardando a coleta da transportadora. Assim que ele sair, aviso você.';
    if (r.resumo.nivel === 'atraso') return 'Olá! Sobre o pedido ' + p + ': ele ' + onde + '. Sei que passou do prazo e estamos acompanhando de perto para sair o quanto antes. Assim que houver novidade, aviso você.';
    return 'Olá! O pedido ' + p + ' ' + onde + '. Assim que ele sair do estoque, aviso você.';
  }

  const api = { normalizarPedido, montarRastreio, mensagemParaCliente, LIMITE_ATRASO_DIAS, HORA_COLETA };
  root.SC9Rastreio = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
