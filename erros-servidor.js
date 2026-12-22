/* Medição de erros de separação: rotas /api/erros/* e a gravação (um arquivo por dia: erros-separacao-AAAA-MM-DD.json).
 * Quem pode o quê (regra do Arthur: quem LANÇA só lança; quem ANALISA é só o administrador):
 *   - LANÇAR (bipar o pedido, itens e lotes, marcar o erro, concluir, ajuste do próprio lançamento): administrador, quem tem o acesso "Saída p/ Expedição" (perfil "saida": a aba Conferência de erros aparece ao lado dela, sem concessão separada)
 *     ou o perfil "conferencia_erros" (mantido por compatibilidade; o bundle.js não o conhece, como "gestao_setor").
 *     Esse perfil nunca recebe resultado agregado, taxa, meta, ranking, nome de separador nem o histórico do pedido;
 *   - TUDO o que é leitura de resultado (painel "Qualidade da separação", pedidos com erro, metas e semáforo, configuração, histórico do pedido, quem confere): SÓ o administrador.
 *     Nenhum outro perfil interno (inclusive "Ocorrências", "geral" e "distribuicao") entra nessas rotas. Vendedora nunca passa: ela não tem sessão aqui.
 * Gravação append-only: o registro da conferência nunca muda; correção = ajuste novo com justificativa. Tudo dentro de comFila.
 * Leituras com ETag/304 e corpo estável; sem polling: a tela só consulta quando a pessoa pede. */
'use strict';
const crypto = require('node:crypto');
const C = require('./erros-core.js');
const Rastreio = require('./rastreio.js');

const OBJ_CFG = 'erros-separacao-config.json';
const OBJ_DIAS = 'erros-separacao-dias.json';
const objDia = (dia) => 'erros-separacao-' + dia + '.json';
const PERFIL = 'conferencia_erros';
const ROTAS = new Set(['/api/erros/eu', '/api/erros/pedido', '/api/erros/historico', '/api/erros/registrar', '/api/erros/ajuste', '/api/erros/painel', '/api/erros/lista', '/api/erros/config', '/api/erros/acessos']);
const JANELA_JA_CONFERIDO_DIAS = 31; // um pedido já conferido nesses dias volta como "já conferido"
const MAX_AJUSTES_POR_REGISTRO = 20;
const MAX_ALTERACOES = 100;
const MIN = 60 * 1000;

module.exports = function criar(d) {
  const dias = new Map(); // dia -> { doc, at }
  const porPedido = new Map(); // pedido -> dia (só dos dias já carregados)
  let indice = null, indiceAt = 0, cfgCache = null;
  const painelCache = new Map();

  const hojeSP = () => C.diaSP(new Date());
  const novoDia = (dia) => ({ v: 1, dia, versao: 0, registros: [], ajustes: [] });
  function normalizarDia(bruto, dia) {
    const b = bruto && typeof bruto === 'object' ? bruto : {};
    return Object.assign({}, b, { v: 1, dia: b.dia || dia, versao: Math.max(0, Math.floor(Number(b.versao) || 0)), registros: Array.isArray(b.registros) ? b.registros : [], ajustes: Array.isArray(b.ajustes) ? b.ajustes : [] });
  }
  function guardarDia(dia, doc) {
    dias.set(dia, { doc, at: Date.now() });
    for (const r of doc.registros) if (r && r.pedido) porPedido.set(r.pedido, dia);
  }
  // Dia de hoje relê (poucos segundos de cache; quase sem custo: objLoad tem cache e ETag); dias passados só mudam por ajuste, que atualiza esta cópia.
  async function carregarDia(dia) {
    const c = dias.get(dia);
    if (c && (dia < hojeSP() || Date.now() - c.at < MIN)) return c.doc;
    const doc = normalizarDia(await d.objLoad(objDia(dia)), dia);
    guardarDia(dia, doc);
    return doc;
  }
  async function carregarIndice() {
    if (indice && Date.now() - indiceAt < 5 * MIN) return indice;
    const b = await d.objLoad(OBJ_DIAS);
    indice = { v: 1, dias: Array.isArray(b && b.dias) ? b.dias.filter((x) => C.DIA_RE.test(x)).sort() : [] }; indiceAt = Date.now();
    return indice;
  }
  async function config() {
    if (cfgCache && Date.now() - cfgCache.at < 30 * 1000) return cfgCache.data;
    const bruto = await d.objLoad(OBJ_CFG).catch((e) => { if (cfgCache) return cfgCache.bruto; throw e; });
    const cfg = C.normalizarConfig(bruto);
    cfg.alteracoes = (bruto && Array.isArray(bruto.alteracoes) ? bruto.alteracoes : []).slice(-MAX_ALTERACOES).map((a) => ({ em: String(a.em || '').slice(0, 30), por: String(a.por || '').slice(0, 60), versao: Number(a.versao) || 0, texto: String(a.texto || '').slice(0, 400) }));
    cfgCache = { at: Date.now(), data: cfg, bruto };
    return cfg;
  }

  /* ---------- permissões ---------- */
  const ehAdmin = (s) => s.role === 'admin';
  const tem = (s, p) => ehAdmin(s) || (s.perfis || []).includes(p);
  const papeis = (s) => ({
    registrar: tem(s, PERFIL) || tem(s, 'saida'), descer: tem(s, 'saida'), // lança quem tem "Conferência de erros" (compatibilidade) ou a aba "Saída p/ Expedição": a aba aparece ao lado dela
    // tudo abaixo é só do administrador: resultados, metas, nomes de separador e histórico do pedido
    painel: ehAdmin(s), config: ehAdmin(s), verSeparador: ehAdmin(s), historico: ehAdmin(s)
  });
  async function exigirPapel(req, res, quais) {
    const s = await d.getSession(req);
    if (!s) { d.sendJson(res, 401, { error: 'não autenticado' }); return null; }
    const p = papeis(s);
    if (!quais.some((q) => p[q])) { d.sendJson(res, 403, { error: 'seu acesso não permite isso' }); return null; }
    return { s, p };
  }
  const limitado = (res, chave, max, janela) => { if (d.limite(chave, max, janela)) { d.sendJson(res, 429, { error: 'Muitas consultas seguidas. Aguarde um instante e tente de novo.' }); return true; } return false; };

  function jsonComEtag(req, res, obj) {
    const etag = 'W/"' + crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, 32) + '"';
    res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, no-cache');
    if (req.method === 'GET' && String(req.headers['if-none-match'] || '').split(',').map((s) => s.trim()).some((t) => t === etag || t === '*')) { res.writeHead(304); res.end(); return true; }
    d.sendJson(res, 200, obj);
    return true; // a rota foi tratada
  }

  /* ---------- pedido ---------- */
  const mapa = (v) => (!v ? new Map() : v instanceof Map ? v : Array.isArray(v) ? new Map(v) : new Map(Object.entries(v)));
  function bloqueioDe(snap, ped) {
    if (!snap || !snap.bloqueioPorPedido) return null;
    for (const [k, v] of mapa(snap.bloqueioPorPedido)) {
      if (C.normalizarPedido(k) !== ped || !v || typeof v !== 'object') continue;
      const cods = (l) => (Array.isArray(l) ? l : []).map((x) => C.texto(x, 6)).filter(Boolean).slice(0, 5);
      const credito = cods(v.c), estoque = cods(v.e);
      if (!credito.length && !estoque.length) return null;
      return { credito, estoque };
    }
    return null;
  }
  const assinaturaDe = (p) => crypto.createHash('sha1').update(p.linhas.map((l) => l.n + '|' + l.produto + '|' + l.lote + '|' + l.qt).join(';')).digest('hex').slice(0, 12);
  async function designadoDe(ped) {
    // aba Distribuição (distribuicao-AAAA-MM-DD.json), se existir: só leitura, nunca obrigatória
    for (const dia of [hojeSP(), C.somaDias(hojeSP(), -1), C.somaDias(hojeSP(), -2)]) {
      try {
        const o = await d.objLoad('distribuicao-' + dia + '.json');
        const v = o && o.vinculos && typeof o.vinculos === 'object' ? o.vinculos[ped] : null;
        if (v && v.sep && v.sep.nome) return { id: C.texto(v.sep.id, 40), nome: C.texto(v.sep.nome, 60) };
      } catch (e) { /* sem arquivo ou ilegível: segue sem separador designado */ }
    }
    return null;
  }
  async function garantirJanela() {
    const idx = await carregarIndice();
    for (const dia of idx.dias.slice(-JANELA_JA_CONFERIDO_DIAS)) if (!dias.has(dia)) await carregarDia(dia);
    const hoje = hojeSP(); if (!dias.has(hoje) || Date.now() - dias.get(hoje).at >= MIN) await carregarDia(hoje);
  }
  async function acharRegistro(ped) {
    await garantirJanela();
    const dia = porPedido.get(ped); if (!dia) return null;
    const doc = await carregarDia(dia);
    const reg = doc.registros.find((r) => r.pedido === ped);
    return reg ? { dia, doc, registro: reg } : null;
  }
  const ajustesDe = (doc, id) => doc.ajustes.filter((a) => a.registro === id);
  const registroVisivel = (doc, reg) => {
    const ef = C.efetivo(reg, doc.ajustes);
    return Object.assign({}, ef, { historicoAjustes: ajustesDe(doc, reg.id).map((a) => ({ id: a.id, em: a.em, por: a.por.nome || a.por.usuario, justificativa: a.justificativa, tipo: a.tipo, linhas: a.linhas })), original: reg.resultado });
  };

  /* Tira o nome do separador da resposta de quem só confere (quem não é administrador). O registro gravado continua com o nome:
   * é o servidor que usa para atribuir o erro; só a resposta à tela é filtrada. */
  function semNomeDeSeparador(papel, obj) {
    if (papel.verSeparador || !obj) return obj;
    const limpaLinhas = (ls) => (Array.isArray(ls) ? ls.map((l) => Object.assign({}, l, { separador: '', sk: '', s: '' })) : ls);
    const limpaRegistro = (r) => (r ? Object.assign({}, r, { designado: null, linhas: limpaLinhas(r.linhas) }) : r);
    const o = Object.assign({}, obj);
    if (o.pedido && typeof o.pedido === 'object') o.pedido = Object.assign({}, o.pedido, { linhas: limpaLinhas(o.pedido.linhas), separadores: [] });
    if ('designado' in o) o.designado = null;
    if ('registro' in o) o.registro = limpaRegistro(o.registro);
    if (Array.isArray(o.separadores)) o.separadores = [];
    if (Array.isArray(o.linhas)) o.linhas = limpaLinhas(o.linhas);
    if ('conferenciaErros' in o) o.conferenciaErros = limpaRegistro(o.conferenciaErros);
    o.separadorOculto = true;
    return o;
  }

  async function visaoDoPedido(sess, papel, ped) {
    const snap = await d.loadSnapshot();
    const p = C.montarPedido(snap, ped);
    const avisos = [];
    const bq = bloqueioDe(snap, ped);
    const saida = await d.saidaDoPedido(ped).catch(() => null);
    const jaCon = p.achado || bq ? await acharRegistro(ped) : null;
    let estado = 'novo';
    if (!p.achado) {
      estado = bq ? 'bloqueado' : 'nao_achado';
      avisos.push(bq
        ? { nivel: 'erro', texto: 'Pedido bloqueado no Protheus por ' + [bq.credito.length ? 'crédito (código ' + bq.credito.join(', ') + ')' : '', bq.estoque.length ? 'estoque (código ' + bq.estoque.join(', ') + ')' : ''].filter(Boolean).join(' e ') + '. Ele não entra na conferência até ser liberado.' }
        : { nivel: 'erro', texto: 'Pedido não encontrado na base SC9 carregada. Confira o número ou aguarde a próxima carga do SC9.' });
    } else {
      if (bq) avisos.push({ nivel: 'aviso', texto: 'Este pedido tem outras linhas bloqueadas no Protheus (crédito/estoque). Elas não aparecem aqui e o pedido fica fora das contas de medição.' });
      if (!p.separado) avisos.push({ nivel: 'aviso', texto: 'O SC9 ainda não registra o fim do pick de ' + (p.linhas.every((l) => !l.fimPick) ? 'nenhuma linha' : 'todas as linhas') + ' deste pedido. Ele pode não ter sido separado, ou a carga do SC9 está desatualizada.' });
      if (!saida) avisos.push({ nivel: 'info', texto: 'Este pedido ainda não consta como descido para a expedição (Saída p/ Expedição).' });
      if (jaCon) { estado = 'ja_conferido'; avisos.push({ nivel: 'aviso', texto: 'Este pedido já tem erro registrado. O registro original não muda. Achou mais erros (outro lote, outro tipo, outra pessoa)? Use "Acrescentar mais erros a este pedido"; para corrigir um erro já registrado, use o ajuste com justificativa.' }); }
    }
    const designado = estado === 'novo' || estado === 'ja_conferido' ? await designadoDe(ped) : null;
    return {
      pedido: p, estado, avisos, assinatura: p.achado ? assinaturaDe(p) : '', designado,
      desceu: saida ? { em: saida.registradoEm || '', por: saida.registradoPorNome || saida.registradoPorUsuario || '' } : null,
      registro: jaCon ? registroVisivel(jaCon.doc, jaCon.registro) : null,
      permissoes: { registrar: papel.registrar && p.achado && !jaCon, ajustar: papel.registrar && Boolean(jaCon), descer: papel.descer && p.achado && !saida }
    };
  }

  // O conferente só vê quantos pedidos ele mesmo conferiu hoje (volume do próprio trabalho): nada de taxa, erro por pessoa ou resultado agregado.
  function contadoresHoje(usuario) {
    const c = dias.get(hojeSP());
    return { conferidos: c ? c.doc.registros.filter((r) => r.conferente && r.conferente.usuario === usuario).length : 0 };
  }

  /* ---------- gravação (append-only, uma de cada vez) ---------- */
  async function registrar(sess, corpo) {
    const ped = C.normalizarPedido(corpo.pedido);
    if (!ped) return { status: 400, body: { error: 'Código inválido: leia só o número do pedido.' } };
    const snap = await d.loadSnapshot();
    const p = C.montarPedido(snap, ped);
    if (!p.achado) return { status: 404, body: { error: bloqueioDe(snap, ped) ? 'Pedido bloqueado no Protheus: não pode ser conferido agora.' : 'Pedido não encontrado na base SC9 carregada.' } };
    if (corpo.assinatura && corpo.assinatura !== assinaturaDe(p)) return { status: 409, body: { error: 'As linhas deste pedido mudaram na base SC9 desde que você abriu a conferência. Busque o pedido de novo.', codigo: 'base_mudou' } };
    const v = C.validarMarcacoes(p.linhas, corpo.marcacoes || []); if (v.erro) return { status: 400, body: { error: v.erro } };
    const total = [...v.marcadas.values()].reduce((s, e) => s + e.length, 0);
    if (corpo.resultado !== 'sem_erros' && corpo.resultado !== 'com_erros') return { status: 400, body: { error: 'Resultado inválido. Só lance quando houver erro: marque o item com erro e registre.' } };
    if (corpo.resultado === 'sem_erros' && total > 0) return { status: 400, body: { error: 'Há erros marcados: conclua como "Conferido com erro(s)" ou remova as marcações.' } };
    if (corpo.resultado === 'com_erros' && total === 0) return { status: 400, body: { error: 'Marque o item com erro antes de registrar. Pedido sem erro não precisa ser lançado: segue para a Saída p/ Expedição.' } };
    if (p.linhas.length > C.LIMITES.linhasPedido) return { status: 400, body: { error: 'Pedido com linhas demais para registrar (máximo ' + C.LIMITES.linhasPedido + ').' } };
    if (!p.separado && corpo.aceitaSemPick !== true) return { status: 409, body: { error: 'O SC9 ainda não registra o fim do pick deste pedido. Confirme para registrar mesmo assim.', codigo: 'sem_pick' } };
    const designado = await designadoDe(ped);
    return d.comFila('erros-separacao', async () => {
      await garantirJanela();
      const antes = await acharRegistro(ped);
      if (antes) return { status: 409, body: { error: 'Este pedido já tem erro registrado e o registro original não muda. Para lançar mais erros, use "Acrescentar mais erros a este pedido" (ou o ajuste, para corrigir).', codigo: 'ja_conferido', registro: registroVisivel(antes.doc, antes.registro) } };
      const agora = new Date(), dia = C.diaSP(agora);
      const atual = normalizarDia(await d.objLoadParaGravar(objDia(dia)), dia);
      if (atual.registros.length >= C.LIMITES.registrosDia) return { status: 409, body: { error: 'Limite de ' + C.LIMITES.registrosDia + ' conferências por dia atingido.' } };
      const id = 'ce_' + ped + '_' + agora.getTime().toString(36) + '_' + crypto.randomBytes(3).toString('hex');
      const reg = C.montarRegistro(p, v.marcadas, { id, usuario: sess.usuario, nome: sess.nome, agora, designado });
      const novo = Object.assign({}, atual, { versao: atual.versao + 1, registros: atual.registros.concat([reg]) });
      await d.objSave(objDia(dia), novo);
      guardarDia(dia, novo);
      const idx = await carregarIndice();
      if (!idx.dias.includes(dia)) { const n = { v: 1, dias: idx.dias.concat([dia]).sort() }; await d.objSave(OBJ_DIAS, n); indice = n; indiceAt = Date.now(); }
      painelCache.clear();
      return { status: 200, body: { ok: true, registro: registroVisivel(novo, reg), hoje: contadoresHoje(sess.usuario) } };
    });
  }

  async function ajustar(sess, corpo) {
    const ped = C.normalizarPedido(corpo.pedido);
    if (!ped) return { status: 400, body: { error: 'Pedido inválido.' } };
    return d.comFila('erros-separacao', async () => {
      await garantirJanela();
      const achado = await acharRegistro(ped);
      if (!achado) return { status: 404, body: { error: 'Este pedido ainda não foi conferido: registre a conferência primeiro.' } };
      const doc0 = normalizarDia(await d.objLoadParaGravar(objDia(achado.dia)), achado.dia);
      const reg = doc0.registros.find((r) => r.pedido === ped);
      if (!reg) return { status: 404, body: { error: 'Registro não encontrado.' } };
      if (doc0.ajustes.length >= C.LIMITES.ajustesDia) return { status: 409, body: { error: 'Limite de ajustes do dia atingido.' } };
      if (ajustesDe(doc0, reg.id).length >= MAX_AJUSTES_POR_REGISTRO) return { status: 409, body: { error: 'Este pedido já tem ' + MAX_AJUSTES_POR_REGISTRO + ' ajustes. Fale com o administrador.' } };
      const atualEf = C.efetivo(reg, doc0.ajustes);
      const v = C.validarAjuste(atualEf, corpo); if (v.erro) return { status: 400, body: { error: v.erro } };
      const aj = { id: 'aj_' + ped + '_' + Date.now().toString(36) + '_' + crypto.randomBytes(3).toString('hex'), registro: reg.id, pedido: ped, em: new Date().toISOString(), por: { usuario: C.texto(sess.usuario, 40), nome: C.texto(sess.nome || sess.usuario, 60) }, justificativa: v.justificativa, tipo: v.tipo, linhas: v.linhas };
      if (v.acrescimo) aj.acrescimo = true;
      const novo = Object.assign({}, doc0, { versao: doc0.versao + 1, ajustes: doc0.ajustes.concat([aj]) });
      await d.objSave(objDia(achado.dia), novo);
      guardarDia(achado.dia, novo);
      painelCache.clear();
      return { status: 200, body: { ok: true, registro: registroVisivel(novo, reg), hoje: contadoresHoje(sess.usuario) } };
    });
  }

  /* ---------- painel ---------- */
  // Período padrão = TODOS os dias de conferência da base SC9 carregada (no máximo 366 dias até hoje); quem informa de/ate manda.
  function lerFiltros(consulta, base) {
    const hoje = hojeSP();
    let ate = String(consulta.get('ate') || '').slice(0, 10); if (!C.DIA_RE.test(ate) || ate > hoje) ate = hoje;
    let de = String(consulta.get('de') || '').slice(0, 10);
    if (!C.DIA_RE.test(de)) de = base && base.diaMin && base.diaMin <= ate ? base.diaMin : C.somaDias(ate, -29);
    if (de > ate) de = ate;
    if (C.diasEntre(de, ate) > C.LIMITES.diasPainel) de = C.somaDias(ate, -C.LIMITES.diasPainel);
    const sep = consulta.get('separador');
    return { de, ate, armazem: C.texto(consulta.get('armazem'), 20), sk: sep == null || sep === '' || sep === '*' ? null : sep === '__sem__' ? '' : C.texto(sep, 80), conferente: C.texto(consulta.get('conferente'), 80), ignorarBaixa: consulta.get('ignorarBaixa') === '1' };
  }
  async function registrosEfetivos(de, ate) {
    const idx = await carregarIndice();
    const lista = idx.dias.filter((x) => x >= de && x <= ate), saida = [];
    for (const dia of lista) { const doc = await carregarDia(dia); for (const r of doc.registros) saida.push(C.efetivo(r, doc.ajustes)); }
    return { registros: saida, assinatura: lista.map((x) => x + ':' + ((dias.get(x) || { doc: {} }).doc.versao || 0)).join(',') };
  }
  async function saidasDe(de, ate) { return typeof d.saidasDoPeriodo === 'function' ? await d.saidasDoPeriodo(de, ate).catch(() => new Map()) : new Map(); }
  async function painel(filtros) {
    const cfg = await config(), snap = await d.loadSnapshot().catch(() => null);
    const inicio = C.somaDias(filtros.ate, -59) < filtros.de ? C.somaDias(filtros.ate, -59) : filtros.de;
    // os lançamentos são lidos até HOJE e a partir de 3 dias antes: o erro pode ser lançado um pouco antes ou depois de o SC9 refletir a conferência
    const { registros, assinatura } = await registrosEfetivos(C.somaDias(inicio, -3), hojeSP());
    const saidas = await saidasDe(C.somaDias(inicio, -10), hojeSP()); // a conferência pode ser depois do dia da separação
    const chave = JSON.stringify([filtros, assinatura, cfg.versao, snap ? snap.savedAt : '', saidas.size, Math.floor(Date.now() / MIN)]);
    const memo = painelCache.get(chave); if (memo) return memo;
    const sc9 = snap ? C.baseConferidos(snap) : null;
    const out = C.montarPainelConferidos({ registros, cfg, filtros, sc9, saidas });
    out.atualizadoBase = snap ? C.texto(snap.savedAt, 40) : '';
    out.sc9 = { cargaEm: out.atualizadoBase, primeiroDia: sc9 ? sc9.diaMin : '', ultimoDia: sc9 ? sc9.diaMax : '', pedidos: sc9 ? sc9.pedidos.length : 0 };
    if (painelCache.size > 30) painelCache.clear();
    painelCache.set(chave, out);
    return out;
  }

  /* ---------- histórico do pedido (separador, conferente e horários) ---------- */
  async function historico(ped) {
    const snap = await d.loadSnapshot();
    const p = C.montarPedido(snap, ped);
    if (!p.achado) return { achado: false, pedido: ped, bloqueado: Boolean(bloqueioDe(snap, ped)) };
    const saida = await d.saidaDoPedido(ped).catch(() => null);
    const r = Rastreio.montarRastreio(snap, ped, { saidaIso: saida ? saida.registradoEm : '', agora: new Date() });
    const jaCon = await acharRegistro(ped);
    return {
      achado: true, pedido: ped, atualizadoEm: p.atualizadoEm, cliente: p.cliente, armazens: p.armazens, totalLinhas: p.totalLinhas, totalPecas: p.totalPecas,
      separadores: p.separadores, conferentesSC9: p.conferentesSC9,
      etapas: r.achado ? r.etapas.map((e) => ({ cod: e.cod, titulo: e.titulo, estado: e.estado, quando: e.quando, soData: e.soData, nota: e.nota })) : [],
      saida: saida ? { em: saida.registradoEm || '', por: saida.registradoPorNome || saida.registradoPorUsuario || '' } : null,
      despachadoEm: r.achado ? r.detalhes.despachadoEm : '', nf: r.achado ? r.detalhes.nf : '',
      linhas: p.linhas.map((l) => ({ n: l.n, armazem: l.armazem, produto: l.produto, descricao: l.descricao, qt: l.qt, lote: l.lote, separador: l.separador, conferente: l.conferenteSC9, liberadoEm: l.liberadoEm, inicioPick: l.inicioPick, fimPick: l.fimPick, inicioConf: l.inicioConf, fimConf: l.fimConf })),
      conferenciaErros: jaCon ? registroVisivel(jaCon.doc, jaCon.registro) : null
    };
  }

  /* ---------- roteador ---------- */
  async function tratar(req, res, pathname, method) {
    if (!ROTAS.has(pathname)) return false;
    const url = new URL(req.url, 'http://x'), q = url.searchParams;
    try {
      if (pathname === '/api/erros/eu' && method === 'GET') {
        const a = await exigirPapel(req, res, ['registrar', 'config']); if (!a) return true;
        if (a.p.registrar) await carregarDia(hojeSP()).catch(() => {}); // só precisa do dia de hoje (contador do conferente); a janela de 31 dias é carregada por quem consulta/registra pedido
        const cfg = a.p.config ? await config() : null;
        return jsonComEtag(req, res, { usuario: a.s.usuario, nome: a.s.nome, papeis: a.p, hoje: a.p.registrar ? contadoresHoje(a.s.usuario) : null, tipos: C.TIPOS, limites: { obs: C.LIMITES.obs, errosPorLinha: C.LIMITES.errosPorLinha, errosPorPedido: C.LIMITES.errosPorPedido, justificativaMin: C.LIMITES.justificativaMin }, config: a.p.config ? { metaPedidos: cfg.metaPedidos, metaLinhas: cfg.metaLinhas, metaPecasPorMil: cfg.metaPecasPorMil, amostraMinima: cfg.amostraMinima } : null });
      }
      if (pathname === '/api/erros/pedido' && method === 'GET') {
        const a = await exigirPapel(req, res, ['registrar']); if (!a) return true;
        if (limitado(res, 'erros|pedido|' + a.s.usuario, 120, MIN)) return true;
        const ped = C.normalizarPedido(q.get('pedido'));
        if (!ped) return d.sendJson(res, 400, { error: 'Código inválido: leia só o número do pedido.' }), true;
        return jsonComEtag(req, res, semNomeDeSeparador(a.p, await visaoDoPedido(a.s, a.p, ped)));
      }
      if (pathname === '/api/erros/historico' && method === 'GET') {
        const a = await exigirPapel(req, res, ['historico']); if (!a) return true;
        if (limitado(res, 'erros|hist|' + a.s.usuario, 60, MIN)) return true;
        const ped = C.normalizarPedido(q.get('pedido'));
        if (!ped) return d.sendJson(res, 400, { error: 'Código inválido: informe o número do pedido.' }), true;
        return jsonComEtag(req, res, semNomeDeSeparador(a.p, await historico(ped)));
      }
      if (pathname === '/api/erros/registrar' && method === 'POST') {
        const a = await exigirPapel(req, res, ['registrar']); if (!a) return true;
        if (limitado(res, 'erros|registrar|' + a.s.usuario, 60, MIN)) return true;
        let corpo; try { corpo = await d.readJsonBody(req); } catch (e) { return d.sendJson(res, 400, { error: e.message }), true; }
        const r = await registrar(a.s, corpo || {});
        return d.sendJson(res, r.status, r.body && r.body.registro ? Object.assign({}, r.body, semNomeDeSeparador(a.p, { registro: r.body.registro })) : r.body), true;
      }
      if (pathname === '/api/erros/ajuste' && method === 'POST') {
        const a = await exigirPapel(req, res, ['registrar']); if (!a) return true;
        if (limitado(res, 'erros|ajuste|' + a.s.usuario, 30, MIN)) return true;
        let corpo; try { corpo = await d.readJsonBody(req); } catch (e) { return d.sendJson(res, 400, { error: e.message }), true; }
        const r = await ajustar(a.s, corpo || {});
        return d.sendJson(res, r.status, r.body && r.body.registro ? Object.assign({}, r.body, semNomeDeSeparador(a.p, { registro: r.body.registro })) : r.body), true;
      }
      if ((pathname === '/api/erros/painel' || pathname === '/api/erros/lista') && method === 'GET') {
        const a = await exigirPapel(req, res, ['painel']); if (!a) return true;
        if (limitado(res, 'erros|painel|' + a.s.usuario, 60, MIN)) return true;
        const snapF = await d.loadSnapshot().catch(() => null);
        const f = lerFiltros(q, snapF ? C.baseConferidos(snapF) : null);
        if (pathname === '/api/erros/painel') return jsonComEtag(req, res, await painel(f));
        const { registros } = await registrosEfetivos(f.de, f.ate);
        const lim = Math.min(500, Math.max(1, Math.floor(Number(q.get('limite')) || 300)));
        // o filtro de conferente é o do SC9 (chave do nome); o registro guarda quem lançou e os conferentes do SC9
        const doConferente = f.conferente ? registros.filter((r) => [r.conferente && r.conferente.usuario].concat(r.conferentesSC9 || []).some((x) => C.chavePessoa(x) === f.conferente)) : registros;
        return jsonComEtag(req, res, Object.assign({ periodo: { de: f.de, ate: f.ate } }, C.listaComErro(doConferente, Object.assign({}, f, { conferente: '' }), lim)));
      }
      if (pathname === '/api/erros/config' && method === 'GET') {
        const a = await exigirPapel(req, res, ['config']); if (!a) return true;
        const cfg = await config();
        return jsonComEtag(req, res, { config: { metaPedidos: cfg.metaPedidos, metaLinhas: cfg.metaLinhas, metaPecasPorMil: cfg.metaPecasPorMil, faixaAmarela: cfg.faixaAmarela, pesos: cfg.pesos, amostraMinima: cfg.amostraMinima, versao: cfg.versao }, alteracoes: cfg.alteracoes.slice(-30).reverse(), padrao: C.CONFIG_PADRAO, podeEditar: a.p.config });
      }
      if (pathname === '/api/erros/config' && method === 'POST') {
        const a = await exigirPapel(req, res, ['config']); if (!a) return true;
        if (limitado(res, 'erros|config|' + a.s.usuario, 20, MIN)) return true;
        let corpo; try { corpo = await d.readJsonBody(req); } catch (e) { return d.sendJson(res, 400, { error: e.message }), true; }
        const v = C.validarConfig(corpo || {}); if (v.erro) return d.sendJson(res, 400, { error: v.erro }), true;
        const r = await d.comFila('erros-config', async () => {
          const bruto = await d.objLoadParaGravar(OBJ_CFG), antes = C.normalizarConfig(bruto);
          if (corpo.versao != null && Number(corpo.versao) !== antes.versao) return { status: 409, body: { error: 'A configuração foi alterada por outra pessoa. Recarregue a tela e confira os valores.' } };
          const muda = [];
          const pct = (n) => String(n).replace('.', ',');
          if (antes.metaLinhas !== v.cfg.metaLinhas) muda.push('meta de linhas com erro ' + pct(antes.metaLinhas) + '% → ' + pct(v.cfg.metaLinhas) + '%');
          if (antes.metaPecasPorMil !== v.cfg.metaPecasPorMil) muda.push('meta de peças divergentes ' + pct(antes.metaPecasPorMil) + ' → ' + pct(v.cfg.metaPecasPorMil) + ' por 1.000');
          if (antes.metaPedidos !== v.cfg.metaPedidos) muda.push('meta de pedidos com erro ' + pct(antes.metaPedidos) + '% → ' + pct(v.cfg.metaPedidos) + '%');
          if (antes.faixaAmarela !== v.cfg.faixaAmarela) muda.push('faixa de atenção ' + pct(antes.faixaAmarela) + '× → ' + pct(v.cfg.faixaAmarela) + '× a meta');
          if (antes.amostraMinima !== v.cfg.amostraMinima) muda.push('amostra mínima ' + antes.amostraMinima + ' → ' + v.cfg.amostraMinima + ' pedidos');
          if (JSON.stringify(antes.pesos) !== JSON.stringify(v.cfg.pesos)) muda.push('pesos do índice (pedidos/linhas/peças) ' + [antes.pesos.pedidos, antes.pesos.linhas, antes.pesos.pecas].map(pct).join('/') + ' → ' + [v.cfg.pesos.pedidos, v.cfg.pesos.linhas, v.cfg.pesos.pecas].map(pct).join('/'));
          if (!muda.length) return { status: 200, body: { ok: true, config: Object.assign({}, v.cfg, { versao: antes.versao }), semMudanca: true } };
          const versao = antes.versao + 1;
          const alter = (bruto && Array.isArray(bruto.alteracoes) ? bruto.alteracoes : []).concat([{ em: new Date().toISOString(), por: C.texto(a.s.nome || a.s.usuario, 60), versao, texto: muda.join('; ') }]).slice(-MAX_ALTERACOES);
          const novo = Object.assign({ v: 1 }, v.cfg, { versao, alteracoes: alter });
          await d.objSave(OBJ_CFG, novo);
          cfgCache = null; painelCache.clear();
          return { status: 200, body: { ok: true, config: Object.assign({}, v.cfg, { versao }) } };
        });
        return d.sendJson(res, r.status, r.body), true;
      }
      if (pathname === '/api/erros/acessos' && method === 'GET') {
        const a = await exigirPapel(req, res, ['config']); if (!a) return true;
        const usuarios = (await d.carregarUsuarios(true)).filter((u) => u.ativo !== false).map((u) => ({ usuario: u.usuario, nome: u.nome, conferente: (u.perfis || []).includes(PERFIL), outrasTelas: (u.perfis || []).filter((p) => p !== PERFIL).length }));
        return jsonComEtag(req, res, { usuarios: usuarios.sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR')) });
      }
      if (pathname === '/api/erros/acessos' && method === 'POST') {
        const a = await exigirPapel(req, res, ['config']); if (!a) return true;
        if (limitado(res, 'erros|acessos|' + a.s.usuario, 30, MIN)) return true;
        let corpo; try { corpo = await d.readJsonBody(req); } catch (e) { return d.sendJson(res, 400, { error: e.message }), true; }
        const login = String((corpo && corpo.usuario) || '').trim().toLowerCase(), quer = Boolean(corpo && corpo.conferente);
        const r = await d.alterarPerfilQualidade({ login, perfil: PERFIL, quer, por: a.s.nome || a.s.usuario, origem: 'aba Conferência de erros' });
        if (!r.ok) return d.sendJson(res, r.status, { error: r.error }), true;
        return d.sendJson(res, 200, { ok: true }), true;
      }
      d.sendJson(res, 405, { error: 'método não permitido' });
      return true;
    } catch (e) {
      d.sendJson(res, 500, d.erroPublico(e, 'erro na medição de erros de separação'));
      return true;
    }
  }

  /* Qualidade por separador num período, para o painel "Desempenho por separador" (só do administrador; essa rota nunca passa por aqui sem a checagem de administrador). */
  async function qualidade(de, ate) {
    const p = await painel({ de, ate, armazem: 'Cambuci', sk: null, conferente: '' }); // mesmo universo do desempenho: só Cambuci
    return {
      amostraMinima: p.config.amostraMinima, metaPedidos: p.config.metaPedidos,
      separadores: p.separadores.filter((s) => s.chave !== '').map((s) => ({ chave: s.chave, nome: s.nome, pedidos: s.pedidos, pedidosConsiderados: s.pedidosConsiderados, pedidosComErro: s.pedidosComErro, linhas: s.linhas, linhasComErro: s.linhasComErro, pecas: s.pecas, pecasDivergentes: s.pecasDivergentes, ocorrencias: s.ocorrencias, leitura: C.leituraDe(s, 'separador'), base: s.base || 'agregado', diasConsiderados: s.diaInfo ? s.diaInfo.dias : null, diasBaixaAmostra: s.diaInfo ? s.diaInfo.diasBaixaAmostra : null, medianaTaxaPedidos: s.diaInfo ? s.diaInfo.medianaTaxaPedidos : null, piorDia: s.diaInfo ? s.diaInfo.piorDia : null, total: s.total || null, porDia: (s.porDia || []).map((x) => ({ dia: x.dia, pedidos: x.pedidos, pedidosComErro: x.pedidosComErro, linhas: x.linhas, linhasComErro: x.linhasComErro, pecas: x.pecas, pecasDivergentes: x.pecasDivergentes, erros: x.erros, taxaPedidos: x.taxaPedidos, baixaAmostra: x.baixaAmostra })), taxaPedidos: s.taxaPedidos, taxaLinhas: s.taxaLinhas, pecasPorMil: s.pecasPorMil, indiceQualidade: s.indiceQualidade, semaforo: s.semaforo, amostraPequena: s.amostraPequena })),
      geral: { pedidos: p.geral.pedidos, indiceQualidade: p.geral.indiceQualidade }, atualizadoBase: p.atualizadoBase || ''
    };
  }
  return { tratar, ROTAS, PERFIL, qualidade, _teste: { carregarDia, painel, config } };
};
module.exports.ROTAS = ROTAS;
module.exports.PERFIL = PERFIL;
