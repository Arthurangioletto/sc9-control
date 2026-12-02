/* Rotas da Distribuição de pedidos por separador (/api/distribuicao/*). Módulo carregado só na primeira vez que alguém usa.
 * Quem acessa: administrador e quem tem o perfil "distribuicao" (concedido pelo administrador em /api/distribuicao/acesso). Vendedora nunca: a conta dela nem tem sessão de equipe.
 * Leituras com ETag/304 e corpo estável; gravações sempre dentro de comFila (um arquivo por dia: distribuicao-AAAA-MM-DD.json) e conferidas de novo no servidor.
 * Nada aqui escreve no SC9 nem no Protheus: só lê a base carregada (cache em memória) e guarda o vínculo pedido -> separador.
 * Andamento do dia (/api/distribuicao/andamento): lê o vínculo do dia, a MESMA base do SC9 (snapshot em memória) e a Saída p/ Expedição; ETag por (dia, versão do vínculo, base, saída, faixa de 5 min), então a tela
 * pergunta de novo a cada 90 s com a aba visível e recebe 304 enquanto nada mudou. */
'use strict';
const crypto = require('node:crypto');
const C = require('./distribuicao-core.js');
const S = require('./distribuicao-store.js');
const Rastreio = require('./rastreio.js');

const OBJ_CFG = 'distribuicao-config.json';
const PERFIL = 'distribuicao';
const ROTAS = new Set(['/api/distribuicao/estado', '/api/distribuicao/config', '/api/distribuicao/validar', '/api/distribuicao/previa', '/api/distribuicao/confirmar', '/api/distribuicao/reatribuir', '/api/distribuicao/pedido', '/api/distribuicao/andamento', '/api/distribuicao/acesso']);
const DIAS_CARRY = 7;          // Andamento e aviso do Despacho: também olham os pedidos distribuídos nos 7 dias anteriores que ainda não estão prontos
const DIAS_VISTOS = 9;         // janela (dias) dos arquivos de "visto" consultados
const MAX_VISTOS_DIA = 5000, MAX_VISTO_LOTE = 200;
const OBJ_VISTOS = (dia) => 'distribuicao-vistos-' + dia + '.json';
const DIAS_BUSCA = 5;          // "com quem está o pedido": procura hoje e nos 5 dias anteriores
const MAX_ALTERACOES = 50;
const DIA_RE = /^\d{4}-\d{2}-\d{2}$/;
const somaDias = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

module.exports = function criar(d) {
  const hoje = () => (typeof d.diaSP === 'function' ? d.diaSP() : C.diaDe(new Date()));
  const baseEmDe = (snap) => (snap && snap.savedAt ? String(snap.savedAt) : '');

  /* ---------- configuração (arquivo próprio) ---------- */
  async function lerConfigBruta() { return (await d.objLoad(OBJ_CFG).catch(() => null)) || {}; }
  async function config() {
    const bruto = await lerConfigBruta();
    const cfg = C.normalizarConfig(bruto);
    cfg.alteracoes = (Array.isArray(bruto.alteracoes) ? bruto.alteracoes : []).slice(-MAX_ALTERACOES).map((a) => ({ em: String(a.em || '').slice(0, 30), por: String(a.por || '').slice(0, 60), texto: String(a.texto || '').slice(0, 300) }));
    return cfg;
  }
  // Configuração que vale de fato: enquanto ninguém definiu a capacidade, vale o padrão calculado do histórico (média do top 3); sem histórico, o valor inicial.
  function efetiva(cfg, prod) {
    const e = Object.assign({}, cfg);
    if (cfg.capacidade.origem === 'inicial' && prod && prod.padrao) e.capacidade = C.capacidadeValida({ pecas: prod.padrao.pecas, pecasTeto: prod.padrao.pecasTeto, linhasMeta: prod.padrao.linhasMeta, linhasTeto: prod.padrao.linhasTeto, origem: 'historico' }, cfg.capacidade);
    return e;
  }

  /* ---------- estado do dia ---------- */
  const arquivoDoDia = (dia) => S.nomeDoArquivo(dia);
  async function estadoDoDia(dia) { return S.normalizarDia(await d.objLoad(arquivoDoDia(dia)).catch((e) => { throw e; }), dia); }

  /* Dias anteriores (carry-over): dias passados quase não mudam, então ficam 5 min em memória (o Andamento já confere o ETag a cada 5 min). */
  const cacheAnteriores = new Map();
  async function estadoAnterior(dia) {
    const c = cacheAnteriores.get(dia);
    if (c && Date.now() - c.at < 5 * 60 * 1000) return c.estado;
    const estado = await estadoDoDia(dia);
    cacheAnteriores.set(dia, { at: Date.now(), estado });
    return estado;
  }
  /* Vínculos de hoje + os dos 7 dias anteriores que NÃO foram redistribuídos hoje (o do dia mais recente vale), marcados com deDia. Nada é gravado nem apagado. */
  async function vinculosComAnteriores(dia, estadoHoje) {
    const hojeE = estadoHoje || await estadoDoDia(dia), merged = Object.assign({}, hojeE.vinculos), versoes = [];
    for (let i = 1; i <= DIAS_CARRY; i++) {
      const e = await estadoAnterior(somaDias(dia, -i));
      if (!Object.keys(e.vinculos).length) continue;
      versoes.push(e.dia + ':' + e.versao);
      for (const [ped, v] of Object.entries(e.vinculos)) if (v && v.sep && !Object.prototype.hasOwnProperty.call(merged, ped)) merged[ped] = Object.assign({}, v, { deDia: e.dia });
    }
    return { vinculos: merged, hoje: hojeE, assinatura: versoes.join(',') };
  }

  /* ---------- "visto" dos pedidos finalizados (arquivo por dia, só acrescenta) ---------- */
  const cacheVistos = new Map();
  async function vistosDoDia(dia) {
    const c = cacheVistos.get(dia);
    if (c && Date.now() - c.at < 60 * 1000) return c.itens;
    const b = await d.objLoad(OBJ_VISTOS(dia)).catch(() => null);
    const itens = b && Array.isArray(b.itens) ? b.itens : [];
    cacheVistos.set(dia, { at: Date.now(), itens });
    return itens;
  }
  async function vistos(dia) {
    const set = new Set(); let n = 0;
    for (let i = 0; i < DIAS_VISTOS; i++) for (const it of await vistosDoDia(somaDias(dia, -i))) { if (it && it.pedido) set.add(String(it.pedido)); n++; }
    return { set, n };
  }

  /* ---------- resposta com ETag (304 quando nada mudou) ---------- */
  function comEtag(req, res, chave, montar) {
    const etag = 'W/"dist-' + crypto.createHash('sha1').update(chave).digest('hex').slice(0, 28) + '"';
    res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, no-cache');
    if (req.method === 'GET' && String(req.headers['if-none-match'] || '').split(',').map((s) => s.trim()).some((t) => t === etag || t === '*')) { res.writeHead(304); res.end(); return true; }
    return montar().then((obj) => { d.sendJson(res, 200, obj); return true; });
  }

  /* ---------- separadores ---------- */
  function listaDeSeparadores(cfg, prod, estado) {
    const mapa = new Map();
    for (const s of prod.separadores) mapa.set(s.id, { id: s.id, nome: s.nome, producao: s });
    for (const nome of cfg.extras) { const id = C.idDoSeparador(nome); if (!mapa.has(id)) mapa.set(id, { id, nome, producao: null }); }
    for (const v of Object.values(estado.vinculos)) if (v && v.sep && !mapa.has(v.sep.id)) mapa.set(v.sep.id, { id: v.sep.id, nome: v.sep.nome, producao: null });
    const ocultos = new Set(cfg.ocultos.map((n) => C.idDoSeparador(n)));
    const carga = C.cargaPorSeparador(estado.vinculos);
    return [...mapa.values()].filter((s) => !ocultos.has(s.id)).map((s) => {
      const over = cfg.porSeparador[s.nome];
      const p = s.producao;
      return {
        id: s.id, nome: s.nome, capacidade: C.capacidadeValida(over || cfg.capacidade, cfg.capacidade), temOverride: Boolean(over),
        producao: p ? { diasTrabalhados: p.diasTrabalhados, ultimoDia: p.ultimoDia, diasDesdeUltimo: p.diasDesdeUltimo, pecas: p.pecas, linhas: p.linhas, ritmo: p.ritmo, posicaoPecas: p.posicaoPecas, posicaoLinhas: p.posicaoLinhas } : null,
        carga: carga[s.id] ? { pecas: carga[s.id].pecas, linhas: carga[s.id].linhas, pedidos: carga[s.id].pedidos, porGrupo: carga[s.id].porGrupo } : { pecas: 0, linhas: 0, pedidos: 0, porGrupo: {} }
      };
    }).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }
  const cfgParaCliente = (cfg) => ({ capacidade: cfg.capacidade, porSeparador: cfg.porSeparador, cortes: cfg.cortes, ordemGrupos: cfg.ordemGrupos, pesoPecas: cfg.pesoPecas, pesoGrupo: cfg.pesoGrupo, janelaDias: cfg.janelaDias, extras: cfg.extras, ocultos: cfg.ocultos, versao: cfg.versao, atualizadoEm: cfg.atualizadoEm, atualizadoPor: cfg.atualizadoPor, alteracoes: (cfg.alteracoes || []).slice(-10).reverse() });

  /* ---------- análise de um pedido bipado ---------- */
  function analisar(idx, ped, cfg, estado, marca) {
    const desc = C.descrever(idx, ped, { nomeTransportadora: d.nomeTransportadora });
    const vinculo = estado.vinculos[ped] || null;
    const av = C.avaliar(desc, vinculo, marca || {});
    return {
      desc, av,
      item: {
        pedido: ped, status: av.status, problemas: av.problemas, distribuivel: av.distribuivel, avisos: av.avisos, cliente: desc.cliente || '', transportadora: desc.transportadora || '', grupo: desc.grupo, grupoNome: C.NOME_GRUPO[desc.grupo], corte: cfg.cortes[desc.grupo] || '',
        pecas: desc.pecas, linhas: desc.linhas, etapa: desc.etapa || '', etapaTexto: C.ETAPA_TEXTO[desc.etapa] || '', liberadoEm: desc.liberadoEm || '', separadorSc9: desc.separadorSc9 || '',
        vinculo: vinculo ? { separador: vinculo.sep.nome, id: vinculo.sep.id, em: vinculo.em, por: vinculo.porNome || vinculo.por } : null
      }
    };
  }
  const lerMarcas = (corpo) => (corpo && corpo.marcas && typeof corpo.marcas === 'object' ? corpo.marcas : {});
  const marcaDe = (marcas, ped) => { const m = marcas[ped]; return m && typeof m === 'object' ? { forcar: m.forcar === true, reatribuir: m.reatribuir === true } : {}; };
  function lerPedidos(corpo, max) {
    const bruto = Array.isArray(corpo && corpo.pedidos) ? corpo.pedidos.map((x) => (x && typeof x === 'object' ? x.pedido : x)) : String((corpo && corpo.texto) || '').split(/[\s,;]+/);
    const r = C.extrairPedidos(bruto.slice(0, (max || C.MAX_BIPADOS) * 2).join(' '), max || C.MAX_BIPADOS);
    return r;
  }
  const semBase = (res) => { d.sendJson(res, 503, { error: 'A base do SC9 ainda não foi carregada. Peça ao administrador para carregar o SC9.' }); return true; };

  /* ---------- Rastreio interno de um pedido (histórico resumido) ---------- */
  async function historicoDoPedido(snap, ped) {
    let saidaIso = '';
    try { saidaIso = typeof d.saidaDoPedido === 'function' ? (await d.saidaDoPedido(ped)) || '' : ''; } catch (e) { saidaIso = ''; }
    const r = Rastreio.montarRastreio(snap, ped, { saidaIso, ocorrencias: [], agora: new Date(), nomeTransportadora: (cod) => (d.nomeTransportadora ? d.nomeTransportadora(cod) : cod) });
    if (!r.achado) return { achado: false, bloqueio: r.bloqueio ? { texto: r.bloqueio.texto } : null };
    return {
      achado: true, resumo: r.resumo && r.resumo.texto, nivel: r.resumo && r.resumo.nivel, bloqueio: r.bloqueio ? { texto: r.bloqueio.texto } : null,
      etapas: (r.linhaDoTempo || r.etapas || []).map((e) => ({ titulo: e.titulo, estado: e.estado, quando: e.quando || '', nota: e.nota || '' })).slice(0, 12),
      detalhes: { cliente: r.detalhes.cliente, armazem: r.detalhes.armazem, transportadora: r.detalhes.transportadora, pecas: r.detalhes.pecas, linhas: r.detalhes.linhas, liberadoEm: r.detalhes.liberadoEm, saidaEm: r.detalhes.saidaEm, despachadoEm: r.detalhes.despachadoEm }
    };
  }

  /* Procura o vínculo do pedido hoje e nos dias anteriores (para o "com quem está", inclusive o histórico de reatribuições). */
  async function vinculoDoPedido(ped, aPartirDe) {
    const base = aPartirDe || hoje();
    for (let i = 0; i <= DIAS_BUSCA; i++) {
      const dia = somaDias(base, -i);
      const e = S.consulta(await estadoDoDia(dia), ped);
      if (e.vinculo || e.historico.length) return e;
    }
    return { dia: base, vinculo: null, historico: [] };
  }

  /* ---------- as rotas ---------- */
  async function tratar(req, res, pathname, method) {
    if (!ROTAS.has(pathname)) return false;
    const lerCorpo = async () => { try { return (await d.readJsonBody(req)) || {}; } catch (e) { throw new S.ErroDistribuicao(400, e && e.message ? e.message : 'Corpo inválido.'); } };
    const ehAcesso = pathname === '/api/distribuicao/acesso';
    const sess = ehAcesso ? await d.exigir(req, res, ['admin']) : await d.exigir(req, res, ['admin', 'operador'], PERFIL);
    if (!sess) return true;
    res.setHeader('Cache-Control', 'no-store');
    const escrita = method === 'POST';
    const peso = pathname === '/api/distribuicao/validar' ? 120 : escrita ? 60 : 240;
    if (d.limite('dist|' + (escrita ? 'w|' : 'r|') + pathname + '|' + sess.usuario, peso, 60 * 1000)) { d.sendJson(res, 429, { error: 'Muitas requisições em pouco tempo. Aguarde um instante.' }); return true; }
    try {
      const url = new URL(req.url, 'http://x');

      /* ----- acesso (só administrador): quem tem o perfil de distribuição ----- */
      if (ehAcesso) {
        if (method === 'GET') {
          const lista = (await d.carregarUsuarios(false).catch(() => [])).map((u) => ({ usuario: u.usuario, nome: u.nome, ativo: u.ativo !== false, tem: (u.perfis || []).includes(PERFIL) }));
          d.sendJson(res, 200, { usuarios: lista }); return true;
        }
        if (method === 'POST') {
          const corpo = await lerCorpo();
          const logins = (Array.isArray(corpo && corpo.logins) ? corpo.logins : []).map((x) => String(x || '').toLowerCase().slice(0, 60)).slice(0, 200);
          const existentes = new Set((await d.carregarUsuarios(false)).map((u) => u.usuario));
          const falta = logins.filter((l) => !existentes.has(l));
          if (falta.length) { d.sendJson(res, 400, { error: 'Usuário inexistente: ' + falta.join(', ') }); return true; }
          // cada concessão/retirada passa pelo mesmo caminho do painel único (valida, preserva as demais telas e grava na auditoria)
          for (const u of await d.carregarUsuarios(true)) {
            const tem = (u.perfis || []).includes(PERFIL), quer = logins.includes(u.usuario);
            if (tem === quer || (quer && u.ativo === false && !tem)) continue;
            const r = await d.alterarPerfilQualidade({ login: u.usuario, perfil: PERFIL, quer, por: sess.nome || sess.usuario, origem: 'aba Distribuição' });
            if (!r.ok) { d.sendJson(res, r.status, { error: r.error }); return true; }
          }
          const lista = (await d.carregarUsuarios(true)).map((u) => ({ usuario: u.usuario, nome: u.nome, ativo: u.ativo !== false, tem: (u.perfis || []).includes(PERFIL) }));
          d.sendJson(res, 200, { ok: true, usuarios: lista }); return true;
        }
        return false;
      }

      /* ----- configuração + separadores + produtividade ----- */
      if (pathname === '/api/distribuicao/config' && method === 'GET') {
        const snap = await d.loadSnapshot().catch(() => null), cfg = await config(), dia = hoje(), estado = await estadoDoDia(dia);
        return comEtag(req, res, ['cfg', cfg.versao, baseEmDe(snap), dia, estado.versao, sess.role === 'admin' ? 'a' : 'o'].join('|'), async () => {
          const prod = C.produtividade(snap, { agora: new Date(), dias: cfg.janelaDias }), ef = efetiva(cfg, prod);
          return { dia, baseEm: baseEmDe(snap), config: cfgParaCliente(ef), capacidadePadraoHistorico: prod.padrao, grupos: C.GRUPOS, separadores: listaDeSeparadores(ef, prod, estado), produtividade: { janelaDias: prod.janelaDias, de: prod.de, ate: prod.ate, armazem: prod.armazem, armazensComPick: prod.armazensComPick, minDiasRanking: prod.minDiasRanking, geral: prod.geral, padrao: prod.padrao, rankingRestrito: sess.role !== 'admin', ranking: sess.role !== 'admin' ? [] : prod.separadores.map((s) => ({ nome: s.nome, id: s.id, diasTrabalhados: s.diasTrabalhados, ultimoDia: s.ultimoDia, pecas: s.pecas, linhas: s.linhas, posicaoPecas: s.posicaoPecas, posicaoLinhas: s.posicaoLinhas, ritmo: s.ritmo })) } };
        });
      }
      if (pathname === '/api/distribuicao/config' && method === 'POST') {
        const corpo = await lerCorpo();
        const snap = await d.loadSnapshot().catch(() => null);
        const resultado = await d.comFila('distribuicao-config', async () => {
          const bruto = await (d.objLoadParaGravar ? d.objLoadParaGravar(OBJ_CFG) : d.objLoad(OBJ_CFG)) || {};
          const atual = C.normalizarConfig(bruto), novo = JSON.parse(JSON.stringify(atual)), notas = [];
          if (corpo && corpo.capacidade && typeof corpo.capacidade === 'object') { novo.capacidade = C.capacidadeValida(Object.assign({}, corpo.capacidade, { origem: 'manual' }), atual.capacidade); notas.push('Capacidade padrão ajustada: ' + novo.capacidade.pecas + ' peças (limite ' + novo.capacidade.pecasTeto + ') e ' + novo.capacidade.linhasMeta + ' linhas (limite ' + novo.capacidade.linhasTeto + ')'); }
          if (corpo && corpo.janelaDias != null) { novo.janelaDias = Math.round(Math.min(120, Math.max(5, Number(corpo.janelaDias) || atual.janelaDias))); }
          if (corpo && corpo.recalcular === true) {
            const prod = C.produtividade(snap, { agora: new Date(), dias: novo.janelaDias });
            if (!prod.padrao) throw new S.ErroDistribuicao(400, 'Histórico insuficiente: é preciso ter pelo menos 3 separadores com 3 dias trabalhados na janela de ' + novo.janelaDias + ' dias úteis.');
            novo.capacidade = C.capacidadeValida({ pecas: prod.padrao.pecas, pecasTeto: prod.padrao.pecasTeto, linhasMeta: prod.padrao.linhasMeta, linhasTeto: prod.padrao.linhasTeto, origem: 'historico' }, atual.capacidade);
            notas.push('Capacidade recalculada pelo histórico (' + novo.janelaDias + ' dias úteis): ' + novo.capacidade.pecas + ' peças e ' + novo.capacidade.linhasMeta + ' linhas por dia');
          }
          if (corpo && corpo.separador && typeof corpo.separador === 'object') {
            const nome = S.texto(corpo.separador.nome, 60);
            if (!nome) throw new S.ErroDistribuicao(400, 'Informe o separador.');
            if (corpo.separador.capacidade === null) { delete novo.porSeparador[nome]; notas.push('Capacidade de ' + nome + ' voltou ao padrão'); }
            else if (corpo.separador.capacidade && typeof corpo.separador.capacidade === 'object') { novo.porSeparador[nome] = C.capacidadeValida(Object.assign({}, corpo.separador.capacidade, { origem: 'manual' }), novo.capacidade); notas.push('Capacidade de ' + nome + ' ajustada: ' + novo.porSeparador[nome].pecas + ' peças e ' + novo.porSeparador[nome].linhasMeta + ' linhas'); }
          }
          if (corpo && corpo.cortes && typeof corpo.cortes === 'object') { novo.cortes = Object.assign({}, novo.cortes, corpo.cortes); notas.push('Horários de corte ajustados'); }
          if (corpo && Array.isArray(corpo.ordemGrupos)) { novo.ordemGrupos = corpo.ordemGrupos; notas.push('Ordem de prioridade dos grupos ajustada'); }
          if (corpo && corpo.pesoPecas != null) novo.pesoPecas = corpo.pesoPecas;
          if (corpo && corpo.pesoGrupo != null) novo.pesoGrupo = corpo.pesoGrupo;
          if (corpo && Array.isArray(corpo.extras)) { novo.extras = corpo.extras; notas.push('Lista de separadores ajustada'); }
          if (corpo && Array.isArray(corpo.ocultos)) { novo.ocultos = corpo.ocultos; notas.push('Lista de separadores ajustada'); }
          const valido = C.normalizarConfig(novo);
          valido.versao = atual.versao + 1; valido.atualizadoEm = new Date().toISOString(); valido.atualizadoPor = sess.usuario;
          const alteracoes = (Array.isArray(bruto.alteracoes) ? bruto.alteracoes : []).slice(-(MAX_ALTERACOES - 1)).concat(notas.length ? [{ em: valido.atualizadoEm, por: sess.usuario, texto: notas.join('; ').slice(0, 300) }] : []);
          await d.objSave(OBJ_CFG, Object.assign({}, valido, { alteracoes }));
          return valido;
        });
        const prod = C.produtividade(snap, { agora: new Date(), dias: resultado.janelaDias });
        d.sendJson(res, 200, { ok: true, config: cfgParaCliente(efetiva(resultado, prod)) }); return true;
      }

      /* ----- estado do dia ----- */
      if (pathname === '/api/distribuicao/estado' && method === 'GET') {
        const dia = DIA_RE.test(url.searchParams.get('dia') || '') ? url.searchParams.get('dia') : hoje();
        const snap = await d.loadSnapshot().catch(() => null), estado = await estadoDoDia(dia);
        return comEtag(req, res, ['estado', dia, estado.versao, baseEmDe(snap)].join('|'), async () => {
          const v = S.visao(estado);
          return Object.assign(v, { baseEm: baseEmDe(snap), feito: snap ? C.planejadoXFeito(estado.vinculos, snap, dia) : {} });
        });
      }

      /* ----- validar pedidos bipados ----- */
      if (pathname === '/api/distribuicao/validar' && method === 'POST') {
        const corpo = await lerCorpo(), snap = await d.loadSnapshot().catch(() => null);
        if (!snap) return semBase(res);
        const lista = lerPedidos(corpo), cfg = efetiva(await config(), C.produtividade(snap, { agora: new Date(), dias: 30 })), estado = await estadoDoDia(hoje()), idx = C.indexar(snap), marcas = lerMarcas(corpo);
        const itens = lista.pedidos.map((p) => analisar(idx, p, cfg, estado, marcaDe(marcas, p)).item);
        d.sendJson(res, 200, { baseEm: baseEmDe(snap), itens, invalidos: lista.invalidos, repetidos: lista.repetidos }); return true;
      }

      /* ----- prévia (nada é gravado) ----- */
      if (pathname === '/api/distribuicao/previa' && method === 'POST') {
        const corpo = await lerCorpo(), snap = await d.loadSnapshot().catch(() => null);
        if (!snap) return semBase(res);
        const cfgBase = await config(), prod = C.produtividade(snap, { agora: new Date(), dias: cfgBase.janelaDias }), cfg = efetiva(cfgBase, prod);
        const estado = await estadoDoDia(hoje()), idx = C.indexar(snap), marcas = lerMarcas(corpo), lista = lerPedidos(corpo);
        const disponiveis = listaDeSeparadores(cfg, prod, estado), porId = new Map(disponiveis.map((s) => [s.id, s]));
        const ids = [...new Set((Array.isArray(corpo && corpo.separadores) ? corpo.separadores : []).map((s) => String(s && typeof s === 'object' ? s.id : s).slice(0, 40)))].slice(0, 80);
        const desconhecidos = ids.filter((i) => !porId.has(i));
        if (desconhecidos.length) { d.sendJson(res, 400, { error: 'Separador não encontrado na lista: ' + desconhecidos.join(', ') }); return true; }
        const analises = lista.pedidos.map((p) => analisar(idx, p, cfg, estado, marcaDe(marcas, p)));
        const aDistribuir = analises.filter((a) => a.av.distribuivel);
        const reatribuindo = new Set(aDistribuir.filter((a) => a.item.vinculo).map((a) => a.item.pedido));
        const carga = C.cargaPorSeparador(estado.vinculos, reatribuindo);
        const ritmoDe = new Map(prod.separadores.map((s) => [s.id, s.ritmo]));
        const entrada = {
          agoraIso: new Date().toISOString(),
          cfg: { cortes: cfg.cortes, ordemGrupos: cfg.ordemGrupos, pesoPecas: cfg.pesoPecas, pesoGrupo: cfg.pesoGrupo, capacidade: cfg.capacidade },
          pedidos: aDistribuir.map((a, i) => ({ pedido: a.item.pedido, pecas: a.desc.pecas, linhas: a.desc.linhas, grupo: a.desc.grupo, cliente: a.desc.cliente, ordem: i })),
          separadores: ids.map((id) => { const s = porId.get(id); const c = carga[id] || { pecas: 0, linhas: 0, pedidos: 0, porGrupo: {} }; return { id, nome: s.nome, capacidade: s.capacidade, carga: c, ritmo: ritmoDe.get(id) || null }; })
        };
        const r = C.distribuir(entrada);
        d.sendJson(res, 200, { baseEm: baseEmDe(snap), itens: analises.map((a) => a.item), entrada: r.entrada, plano: r.plano, invalidos: lista.invalidos, repetidos: lista.repetidos }); return true;
      }

      /* ----- confirmar (grava o vínculo) ----- */
      if (pathname === '/api/distribuicao/confirmar' && method === 'POST') {
        const corpo = await lerCorpo(), snap = await d.loadSnapshot().catch(() => null);
        if (!snap) return semBase(res);
        const marcas = lerMarcas(corpo), brutas = Array.isArray(corpo && corpo.atribuicoes) ? corpo.atribuicoes.slice(0, S.MAX_PEDIDOS_LOTE + 1) : [];
        if (!brutas.length) { d.sendJson(res, 400, { error: 'Nenhum pedido para vincular.' }); return true; }
        if (brutas.length > S.MAX_PEDIDOS_LOTE) { d.sendJson(res, 400, { error: 'No máximo ' + S.MAX_PEDIDOS_LOTE + ' pedidos por distribuição.' }); return true; }
        const dia = hoje();
        const out = await d.comFila('distribuicao-' + dia, async () => {
          const cfgBase = await config(), prod = C.produtividade(snap, { agora: new Date(), dias: cfgBase.janelaDias }), cfg = efetiva(cfgBase, prod);
          const bruto = await (d.objLoadParaGravar ? d.objLoadParaGravar(arquivoDoDia(dia)) : d.objLoad(arquivoDoDia(dia)));
          const estado = S.normalizarDia(bruto, dia), idx = C.indexar(snap);
          const disponiveis = listaDeSeparadores(cfg, prod, estado), porId = new Map(disponiveis.map((s) => [s.id, s]));
          const atribuicoes = [], recusados = [], vistos = new Set();
          for (const b of brutas) {
            const ped = C.normalizarPedido(b && b.pedido), sepId = String((b && (b.separador && typeof b.separador === 'object' ? b.separador.id : b.separador)) || '').slice(0, 40);
            if (!ped || vistos.has(ped)) continue; vistos.add(ped);
            const sep = porId.get(sepId);
            if (!sep) { recusados.push({ pedido: ped, motivo: 'Separador não encontrado na lista.' }); continue; }
            const a = analisar(idx, ped, cfg, estado, marcaDe(marcas, ped));
            if (!a.av.distribuivel) { recusados.push({ pedido: ped, motivo: a.item.avisos.map((x) => x.texto).join(' ') || 'Pedido não pode ser distribuído.' }); continue; }
            atribuicoes.push({ pedido: ped, sep: { id: sep.id, nome: sep.nome }, pecas: a.desc.pecas, linhas: a.desc.linhas, grupo: a.desc.grupo, cliente: a.desc.cliente });
          }
          if (recusados.length) throw new S.ErroDistribuicao(422, 'Alguns pedidos mudaram desde a prévia e não podem ser vinculados. Gere a prévia de novo.', { recusados });
          const conf = S.conflitos(estado, atribuicoes, new Set(Object.keys(marcas).filter((p) => marcas[p] && marcas[p].reatribuir === true)));
          if (conf.length) throw new S.ErroDistribuicao(409, 'Outra pessoa já vinculou ' + (conf.length === 1 ? 'um destes pedidos' : conf.length + ' destes pedidos') + ' desde a prévia. Confira e gere a prévia de novo.', { conflitos: conf });
          // capacidade: o servidor confere de novo (ninguém sobrecarrega em silêncio); o líder pode aceitar o estouro de propósito
          const trocados = new Set(atribuicoes.filter((a) => estado.vinculos[a.pedido] && estado.vinculos[a.pedido].sep.id !== a.sep.id).map((a) => a.pedido));
          const carga = C.cargaPorSeparador(estado.vinculos, trocados), estouros = [];
          const novos = new Map();
          for (const a of atribuicoes) { const x = novos.get(a.sep.id) || { pecas: 0, linhas: 0 }; x.pecas += a.pecas; x.linhas += a.linhas; novos.set(a.sep.id, x); }
          for (const [id, x] of novos) {
            const s = porId.get(id), c = carga[id] || { pecas: 0, linhas: 0 };
            const pecas = c.pecas + x.pecas, linhas = c.linhas + x.linhas;
            if (pecas > s.capacidade.pecasTeto || linhas > s.capacidade.linhasTeto) estouros.push({ separador: s.nome, pecas: Math.round(pecas), linhas, limitePecas: s.capacidade.pecasTeto, limiteLinhas: s.capacidade.linhasTeto });
          }
          if (estouros.length && corpo.aceitarEstouro !== true) throw new S.ErroDistribuicao(409, 'A distribuição deixa ' + estouros.map((e) => e.separador).join(', ') + ' acima da capacidade. Confirme que deseja seguir assim.', { estouros });
          const r = S.aplicarLote(estado, { atribuicoes, por: sess.usuario, porNome: sess.nome || sess.usuario, em: new Date().toISOString(), motivo: corpo.motivo, origem: 'distribuicao' });
          if (r.lote) await d.objSave(arquivoDoDia(dia), r.estado);
          return { r, estado: r.estado };
        });
        const v = S.visao(out.estado);
        d.sendJson(res, 200, { ok: true, lote: out.r.lote, mantidos: out.r.mantidos, reatribuidos: out.r.reatribuidos, estado: Object.assign(v, { baseEm: baseEmDe(snap), feito: C.planejadoXFeito(out.estado.vinculos, snap, dia) }) }); return true;
      }

      /* ----- reatribuir (alguém faltou, troca de separador) ----- */
      if (pathname === '/api/distribuicao/reatribuir' && method === 'POST') {
        const corpo = await lerCorpo(), snap = await d.loadSnapshot().catch(() => null);
        const lista = lerPedidos(corpo, 200), paraId = String((corpo && corpo.para) || '').slice(0, 40), dia = hoje();
        if (!lista.pedidos.length) { d.sendJson(res, 400, { error: 'Informe os pedidos.' }); return true; }
        const out = await d.comFila('distribuicao-' + dia, async () => {
          const cfgBase = await config(), prod = C.produtividade(snap, { agora: new Date(), dias: cfgBase.janelaDias }), cfg = efetiva(cfgBase, prod);
          const estado = S.normalizarDia(await (d.objLoadParaGravar ? d.objLoadParaGravar(arquivoDoDia(dia)) : d.objLoad(arquivoDoDia(dia))), dia);
          const sep = listaDeSeparadores(cfg, prod, estado).find((s) => s.id === paraId);
          if (!sep) throw new S.ErroDistribuicao(400, 'Separador não encontrado na lista.');
          const semVinculo = lista.pedidos.filter((p) => !estado.vinculos[p]);
          if (semVinculo.length) throw new S.ErroDistribuicao(422, 'Estes pedidos não têm vínculo hoje: ' + semVinculo.join(', ') + '. Use a distribuição.', { semVinculo });
          const atribuicoes = lista.pedidos.map((p) => { const v = estado.vinculos[p]; return { pedido: p, sep: { id: sep.id, nome: sep.nome }, pecas: v.pecas, linhas: v.linhas, grupo: v.grupo, cliente: v.cliente }; });
          const trocados = new Set(atribuicoes.filter((a) => estado.vinculos[a.pedido].sep.id !== sep.id).map((a) => a.pedido));
          const carga = C.cargaPorSeparador(estado.vinculos, trocados)[sep.id] || { pecas: 0, linhas: 0 };
          const somaP = atribuicoes.filter((a) => trocados.has(a.pedido)).reduce((t, a) => t + a.pecas, 0), somaL = atribuicoes.filter((a) => trocados.has(a.pedido)).reduce((t, a) => t + a.linhas, 0);
          const estouro = carga.pecas + somaP > sep.capacidade.pecasTeto || carga.linhas + somaL > sep.capacidade.linhasTeto;
          if (estouro && corpo.aceitarEstouro !== true) throw new S.ErroDistribuicao(409, sep.nome + ' ficaria acima da capacidade. Confirme que deseja seguir assim.', { estouros: [{ separador: sep.nome, pecas: Math.round(carga.pecas + somaP), linhas: carga.linhas + somaL, limitePecas: sep.capacidade.pecasTeto, limiteLinhas: sep.capacidade.linhasTeto }] });
          const r = S.aplicarLote(estado, { atribuicoes, por: sess.usuario, porNome: sess.nome || sess.usuario, em: new Date().toISOString(), motivo: corpo.motivo, origem: 'reatribuicao' });
          if (r.lote) await d.objSave(arquivoDoDia(dia), r.estado);
          return { r, estado: r.estado };
        });
        d.sendJson(res, 200, { ok: true, lote: out.r.lote, mantidos: out.r.mantidos, estado: Object.assign(S.visao(out.estado), { baseEm: baseEmDe(snap), feito: snap ? C.planejadoXFeito(out.estado.vinculos, snap, dia) : {} }) }); return true;
      }

      /* ----- andamento do dia: distribuídos × separados × conferidos × saíram (admin e perfil distribuição) ----- */
      if (pathname === '/api/distribuicao/andamento' && method === 'GET') {
        const snap = await d.loadSnapshot().catch(() => null), dia = hoje(), estado = await estadoDoDia(dia), cfg = await config();
        const sig = typeof d.saidaAssinatura === 'function' ? await Promise.resolve(d.saidaAssinatura()).catch(() => '') : '';
        const ant = await vinculosComAnteriores(dia, estado); // hoje + dias anteriores ainda pendentes (carry-over de até 7 dias)
        return comEtag(req, res, ['and', dia, estado.versao, ant.assinatura, baseEmDe(snap), cfg.versao, sig, Math.floor(Date.now() / 300000)].join('|'), async () => {
          const saidas = typeof d.saidasDosPedidos === 'function' ? await Promise.resolve(d.saidasDosPedidos(Object.keys(ant.vinculos))).catch(() => new Map()) : new Map();
          const r = C.andamento(ant.vinculos, snap, { agora: new Date(), cfg, saidas, nomeTransportadora: d.nomeTransportadora });
          return Object.assign(r, { baseEm: baseEmDe(snap), semBase: !snap, versao: estado.versao, cortes: cfg.cortes, diasAnteriores: DIAS_CARRY });
        });
      }

      /* ----- com quem está o pedido ----- */
      if (pathname === '/api/distribuicao/pedido' && method === 'GET') {
        const ped = C.normalizarPedido(url.searchParams.get('pedido'));
        if (!ped) { d.sendJson(res, 400, { error: 'Informe o número do pedido.' }); return true; }
        const snap = await d.loadSnapshot().catch(() => null), e = await vinculoDoPedido(ped);
        let saidaIso = ''; try { saidaIso = typeof d.saidaDoPedido === 'function' ? (await d.saidaDoPedido(ped)) || '' : ''; } catch (err) { saidaIso = ''; }
        const idx = C.indexar(snap), desc = snap ? C.descrever(idx, ped, { nomeTransportadora: d.nomeTransportadora, saidaEm: saidaIso }) : null;
        const sit = desc ? C.situacaoDoPedido(desc) : null;
        const hist = snap ? await historicoDoPedido(snap, ped) : { achado: false };
        d.sendJson(res, 200, { pedido: ped, dia: e.dia, vinculo: e.vinculo ? { separador: e.vinculo.sep.nome, id: e.vinculo.sep.id, em: e.vinculo.em, por: e.vinculo.porNome || e.vinculo.por, lote: e.vinculo.lote, pecas: e.vinculo.pecas, linhas: e.vinculo.linhas, grupo: e.vinculo.grupo } : null, reatribuicoes: e.historico, separadorSc9: desc ? desc.separadorSc9 || '' : '', estagio: desc ? Object.assign({ texto: desc.bloqueio ? 'Bloqueado no Protheus (' + desc.bloqueio.motivo + ')' : C.ESTAGIO_TEXTO[sit.estagio], bloqueado: Boolean(desc.bloqueio), saidaEm: desc.saidaEm || '' }, sit) : { estagio: 'aguardando_sc9', texto: C.ESTAGIO_TEXTO.aguardando_sc9, separado: false, conferido: false, saiu: false, pronto: false, bloqueado: false, saidaEm: '' }, historico: hist, baseEm: baseEmDe(snap) }); return true;
      }
      return false;
    } catch (e) {
      if (e instanceof S.ErroDistribuicao) { d.sendJson(res, e.status, Object.assign({ error: e.message }, e.extra || {})); return true; }
      if (e && e.status && e.message && e.status >= 400 && e.status < 500) { d.sendJson(res, e.status, { error: e.message }); return true; }
      console.error('Erro na distribuição:', e);
      d.sendJson(res, 500, d.erroPublico(e, 'erro na distribuição de pedidos')); return true;
    }
  }

  /* ---------- aviso do Despacho: pedidos distribuídos que ficaram prontos (/api/despacho/finalizados) ----------
   * Quem vê: administrador e quem tem o perfil "despacho". Só o administrador recebe o nome do separador; o Despacho vê pedido, horas e o dia da distribuição.
   * Detectado a cada SC9 carregado: o ETag muda com a base, os vínculos, a saída e os "vistos"; sem mudança a resposta é 304.
   * "Marcar como visto" só acrescenta (arquivo distribuicao-vistos-AAAA-MM-DD.json); o que já foi visto não volta. */
  const ROTAS_DESPACHO = new Set(['/api/despacho/finalizados', '/api/despacho/finalizados/visto']);
  const MAX_LISTA_DESPACHO = 200;
  async function montarFinalizados(admin) {
    const snap = await d.loadSnapshot().catch(() => null), dia = hoje();
    const ant = await vinculosComAnteriores(dia), v = await vistos(dia);
    const sig = typeof d.saidaAssinatura === 'function' ? await Promise.resolve(d.saidaAssinatura()).catch(() => '') : '';
    const chave = ['fin', admin ? 'a' : 'd', dia, ant.hoje.versao, ant.assinatura, baseEmDe(snap), sig, v.n].join('|');
    const calcular = async () => {
      if (!snap) return { itens: [], total: 0, semBase: true, baseEm: '', admin };
      const saidas = typeof d.saidasDosPedidos === 'function' ? await Promise.resolve(d.saidasDosPedidos(Object.keys(ant.vinculos))).catch(() => new Map()) : new Map();
      const todos = C.finalizados(ant.vinculos, snap, { saidas, vistos: v.set, nomeTransportadora: d.nomeTransportadora });
      const itens = todos.slice(0, MAX_LISTA_DESPACHO).map((f) => {
        const r = { pedido: f.pedido, prontoEm: f.prontoEm, saiuEm: f.saiuEm, distribuidoDia: f.distribuidoDia };
        if (admin) r.separador = f.separador;
        return r;
      });
      return { itens, total: todos.length, semBase: false, baseEm: baseEmDe(snap), admin, _todos: todos.map((f) => ({ pedido: f.pedido, dia: f.distribuidoDia, prontoEm: f.prontoEm })) };
    };
    return { chave, calcular, dia };
  }
  async function tratarDespacho(req, res, pathname, method) {
    if (!ROTAS_DESPACHO.has(pathname)) return false;
    const sess = await d.exigir(req, res, ['admin', 'operador'], 'despacho');
    if (!sess) return true;
    const escrita = method === 'POST';
    if (d.limite('despacho|fin|' + (escrita ? 'w|' : 'r|') + sess.usuario, escrita ? 60 : 240, 60 * 1000)) { d.sendJson(res, 429, { error: 'Muitas requisições em pouco tempo. Aguarde um instante.' }); return true; }
    const admin = sess.role === 'admin';
    try {
      if (pathname === '/api/despacho/finalizados' && method === 'GET') {
        const m = await montarFinalizados(admin);
        return comEtag(req, res, m.chave, async () => { const r = await m.calcular(); delete r._todos; return r; });
      }
      if (pathname === '/api/despacho/finalizados/visto' && method === 'POST') {
        res.setHeader('Cache-Control', 'no-store');
        let corpo; try { corpo = (await d.readJsonBody(req)) || {}; } catch (e) { d.sendJson(res, 400, { error: e && e.message ? e.message : 'Corpo inválido.' }); return true; }
        const pedidos = Array.isArray(corpo.pedidos) ? corpo.pedidos.map((x) => C.normalizarPedido(x)).filter(Boolean) : [];
        if (corpo.todos !== true && !pedidos.length) { d.sendJson(res, 400, { error: 'Informe os pedidos a marcar como vistos.' }); return true; }
        if (pedidos.length > MAX_VISTO_LOTE) { d.sendJson(res, 400, { error: 'No máximo ' + MAX_VISTO_LOTE + ' pedidos por vez.' }); return true; }
        const m0 = await montarFinalizados(admin), r0 = await m0.calcular();
        const atuais = new Map((r0._todos || []).map((f) => [f.pedido, f]));
        const quer = corpo.todos === true ? [...atuais.keys()].slice(0, MAX_LISTA_DESPACHO * 2) : pedidos.filter((p) => atuais.has(p)); // só marca o que de fato está na lista de finalizados
        if (quer.length) {
          const dia = hoje(), em = new Date().toISOString();
          await d.comFila('distribuicao-vistos', async () => {
            const bruto = await (d.objLoadParaGravar ? d.objLoadParaGravar(OBJ_VISTOS(dia)) : d.objLoad(OBJ_VISTOS(dia))).catch(() => null);
            const itens = bruto && Array.isArray(bruto.itens) ? bruto.itens.slice() : [];
            const ja = new Set(itens.map((x) => x && x.pedido));
            for (const p of quer) { if (ja.has(p) || itens.length >= MAX_VISTOS_DIA) continue; const f = atuais.get(p); itens.push({ pedido: p, em, por: String(sess.usuario || '').slice(0, 60), porNome: String(sess.nome || sess.usuario || '').slice(0, 60), distribuidoDia: f.dia, prontoEm: f.prontoEm }); }
            await d.objSave(OBJ_VISTOS(dia), { v: 1, dia, itens });
          });
          cacheVistos.delete(dia);
        }
        const m1 = await montarFinalizados(admin), r1 = await m1.calcular(); delete r1._todos;
        d.sendJson(res, 200, Object.assign({ ok: true, marcados: quer.length }, r1)); return true;
      }
      d.sendJson(res, 405, { error: 'método não permitido' }); return true;
    } catch (e) {
      console.error('Erro no aviso do Despacho:', e);
      d.sendJson(res, 500, d.erroPublico(e, 'erro no aviso de pedidos finalizados')); return true;
    }
  }

  return { tratar, tratarDespacho, config, vinculoDoPedido, efetiva, estadoDoDia, PERFIL };
};
