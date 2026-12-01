/* Rotas da central de gestão de prioridades (/api/gestao/*) e as peças que o servidor usa nas rotas de prioridades.
 * Papéis: líder (administrador ou quem tem o acesso "Ocorrências"), responsável de setor (conta de operador listada na configuração do administrador)
 * e vendedora (rotas dela ficam em /api/vendedoras/*). Um setor só enxerga e mexe no que está com ele.
 * Leituras com ETag/304 e sem corpo repetido; gravações sempre dentro de comFila. Nada aqui escreve no SC9 nem no Protheus. */
'use strict';
const crypto = require('node:crypto');
const P = require('./prioridades-store.js');
const G = require('./gestao-core.js');
const SS = require('./solicitacoes-store.js');
const Rastreio = require('./rastreio.js');

const OBJ_PRIO = 'prioridades-vendedoras.json';
const OBJ_CFG = 'prioridades-gestao.json';
const ROTAS = new Set(['/api/gestao/eu', '/api/gestao/resumo', '/api/gestao/setor', '/api/gestao/acao', '/api/gestao/config', '/api/gestao/tempos']);
const DIA = 864e5;
const MAX_ALTERACOES = 100;

module.exports = function criar(d) {
  /* ---------- configuração ---------- */
  async function config() {
    const bruto = await d.objLoad(OBJ_CFG).catch(() => null);
    const c = G.normalizarConfig(bruto);
    c.alteracoes = (bruto && Array.isArray(bruto.alteracoes) ? bruto.alteracoes : []).slice(-MAX_ALTERACOES).map((a) => ({ em: String(a.em || '').slice(0, 30), por: String(a.por || '').slice(0, 60), texto: String(a.texto || '').slice(0, 300) }));
    return c;
  }
  // Líder = administrador ou quem tem o acesso "Ocorrências" (como sempre foi). Responsável de setor = conta listada em responsaveis[setor].
  function papelDe(sess, cfg) {
    const login = String(sess.usuario || '').toLowerCase();
    const meus = G.SETOR_IDS.filter((s) => ((cfg.responsaveis || {})[s] || []).includes(login));
    const lider = sess.role === 'admin' || (sess.perfis || []).includes('ocorrencias');
    return { papel: lider ? 'lider' : meus.length ? 'setor' : 'nenhum', setores: meus, login };
  }

  /* ---------- resposta com ETag (304 quando nada mudou) ---------- */
  function jsonComEtag(req, res, obj) {
    const chave = JSON.stringify(obj, (k, v) => (k === 'agora' ? undefined : v));
    const etag = 'W/"' + crypto.createHash('sha1').update(chave).digest('hex').slice(0, 32) + '"';
    res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, no-cache');
    if (req.method === 'GET' && String(req.headers['if-none-match'] || '').split(',').map((s) => s.trim()).some((t) => t === etag || t === '*')) { res.writeHead(304); return res.end(); }
    return d.sendJson(res, 200, obj);
  }

  /* ---------- etapa do pedido e sugestão de setor ---------- */
  async function etapas(linhas) {
    const snap = await d.loadSnapshot().catch(() => null), saida = new Map();
    for (const l of linhas) {
      const r = Rastreio.montarRastreio(snap, l.pedido, { agora: new Date() });
      saida.set(l.id, G.sugerirSetor(SS.etapaDoRastreio(r)));
    }
    return saida;
  }
  // O que a lista do líder ganha por solicitação ativa: prazo/atraso (se houver prazo configurado) e a sugestão de setor. Nada disso é gravado.
  async function extras(ativos, cfg, agora) {
    const sug = await etapas(ativos), mapa = new Map();
    for (const l of ativos) mapa.set(l.id, { calc: G.calculo(l, cfg, agora), sugestao: sug.get(l.id), parado: G.ultimaMovimentacao(l) });
    return mapa;
  }
  // Aplica uma ação do líder (inclui a sugestão do momento, para ficar gravado o que o sistema sugeriu x o que foi escolhido).
  async function aplicarLider(atual, corpo, sess, agora) {
    const cfg = await config(), linhas = P.normalizarLista(atual), alvo = linhas.find((l) => l.id === String(corpo && corpo.id));
    let sugestao = '';
    if (alvo && ['encaminhar', 'redistribuir'].includes(corpo.acao)) sugestao = (await etapas([alvo])).get(alvo.id).setor;
    return P.aplicar(linhas, corpo, sess.usuario, agora, { papel: 'lider', login: sess.usuario, config: cfg, sugestao });
  }

  /* ---------- números, setores e avisos (tudo derivado dos dados reais) ---------- */
  function porSetor(linhas, cfg, agora, ids) {
    const saida = {};
    for (const s of ids) saida[s] = { fila: 0, atendimento: 0, pendencia: 0, retorno: 0, atrasadas: 0, maisAntigaMin: null };
    for (const l of linhas) {
      const s = (l.gestao || {}).setor; if (!s || !saida[s] || !G.NO_SETOR.includes(l.status)) continue;
      const o = saida[s];
      if (l.status === 'encaminhada' || l.status === 'aguardando_aceite') o.fila++; else if (l.status === 'em_atendimento') o.atendimento++; else if (l.status === 'com_pendencia') o.pendencia++; else o.retorno++;
      if (G.calculo(l, cfg, agora).atrasada) o.atrasadas++;
      const parado = G.paradoMin(l, agora); if (parado != null && (o.maisAntigaMin == null || parado > o.maisAntigaMin)) o.maisAntigaMin = parado;
    }
    return saida;
  }
  const rot = (s) => G.SETOR_NOME[s] || '';
  function notificacoes(linhas, papel, cfg, agora) {
    const desde = new Date(agora - 7 * DIA).toISOString(), itens = [], meus = papel.setores;
    const add = (l, quando, tipo, texto) => { if (quando) itens.push({ id: l.id + ':' + tipo + ':' + quando, quando, tipo, pedido: l.pedido, protocolo: l.protocolo, texto }); };
    for (const l of linhas) {
      const g = l.gestao || {};
      if (papel.papel === 'setor' && !meus.includes(g.setor) && !l.historico.some((h) => h.setor && meus.includes(h.setor))) continue;
      for (const h of l.historico) {
        if (!h.em || h.em < desde) continue;
        if (papel.papel === 'lider') {
          if (h.acao === 'criado') add(l, h.em, 'nova', 'Nova solicitação de prioridade (' + (l.pedidoPor || 'vendedora') + ')');
          else if (h.acao === 'aceitar') add(l, h.em, 'aceite', rot(h.setor) + ' aceitou o atendimento');
          else if (h.acao === 'pendencia') add(l, h.em, 'pendencia', rot(h.setor) + ' registrou uma pendência');
          else if (h.acao === 'finalizar') add(l, h.em, 'concluida', 'Concluída por ' + rot(h.setor || g.setor || ''));
          else if (h.acao === 'devolver') add(l, h.em, 'devolvida', rot(h.setor) + ' devolveu para você encaminhar de novo');
          else if (h.acao === 'resposta_vendedora') add(l, h.em, 'resposta', (l.pedidoPor || 'A vendedora') + ' respondeu');
        } else if (h.setor && meus.includes(h.setor)) {
          if (h.acao === 'encaminhar' || h.acao === 'redistribuir') { if (!(l.status === 'aguardando_aceite' && g.responsavelSetor && g.responsavelSetor !== papel.login)) add(l, h.em, 'encaminhada', 'Encaminhada para ' + rot(h.setor)); }
          else if (h.acao === 'sistema') add(l, h.em, 'despachado', 'O pedido já foi despachado: você pode finalizar');
          else if (h.acao === 'resposta_vendedora') add(l, h.em, 'resposta', 'A vendedora respondeu');
        }
      }
      const c = G.calculo(l, cfg, agora);
      if (c.atrasada && (papel.papel === 'lider' || meus.includes(g.setor))) add(l, new Date(Date.parse(c.desde) + c.prazoHoras * 3600000).toISOString(), 'atrasada', 'Passou do prazo configurado (' + c.prazoHoras + ' h)');
    }
    return itens.sort((a, b) => String(b.quando).localeCompare(String(a.quando))).slice(0, 40);
  }

  /* ---------- as rotas ---------- */
  async function tratar(req, res, pathname, method, ctx) {
    if (!ROTAS.has(pathname)) return false;
    const sess = await d.getSession(req);
    if (!sess) { d.sendJson(res, 401, { error: 'não autenticado' }); return true; }
    res.setHeader('Cache-Control', 'no-store');
    if (d.limite('gest|' + (method === 'POST' ? 'w|' : 'r|') + sess.usuario, method === 'POST' ? 60 : 180, 60 * 1000)) { d.sendJson(res, 429, { error: 'Muitas requisições em pouco tempo. Aguarde um instante.' }); return true; }
    try {
      const cfg = await config(), papel = papelDe(sess, cfg), agora = Date.now();
      const so = (...ok) => { if (!ok.includes(papel.papel)) { d.sendJson(res, 403, { error: 'seu acesso não permite isso' }); return false; } return true; };
      const setoresDe = (ids) => ids.map((id) => ({ id, nome: rot(id) }));

      if (pathname === '/api/gestao/eu' && method === 'GET') {
        d.sendJson(res, 200, { papel: papel.papel, admin: sess.role === 'admin', usuario: sess.usuario, nome: sess.nome || sess.usuario, setores: setoresDe(papel.setores), todosSetores: G.SETORES, prazosConfigurados: G.temPrazo(cfg) });
        return true;
      }

      if (pathname === '/api/gestao/resumo' && method === 'GET') {
        if (!so('lider', 'setor')) return true;
        const todas = await ctx.prioridadesLinhas();
        if (papel.papel === 'lider') {
          const sa = porSetor(todas, cfg, agora, G.SETOR_IDS);
          jsonComEtag(req, res, { papel: 'lider', contagens: G.contagens(todas, cfg, agora), setores: sa, prazosConfigurados: G.temPrazo(cfg), notificacoes: notificacoes(todas, papel, cfg, agora), agora: new Date(agora).toISOString() });
        } else {
          const sa = porSetor(todas, cfg, agora, papel.setores);
          const soMinhas = todas.filter((l) => papel.setores.includes((l.gestao || {}).setor));
          jsonComEtag(req, res, { papel: 'setor', setores: sa, prazosConfigurados: G.temPrazo(cfg), notificacoes: notificacoes(soMinhas, papel, cfg, agora), agora: new Date(agora).toISOString() });
        }
        return true;
      }

      if (pathname === '/api/gestao/setor' && method === 'GET') {
        if (!so('lider', 'setor')) return true;
        const url = new URL(req.url, 'http://x'), pedido = url.searchParams.get('setor') || '';
        const permitidos = papel.papel === 'lider' ? G.SETOR_IDS : papel.setores;
        const escolhidos = pedido && G.SETOR_IDS.includes(pedido) ? (permitidos.includes(pedido) ? [pedido] : []) : permitidos;
        const todas = await ctx.prioridadesLinhas();
        const minhas = todas.filter((l) => P.visaoDoSetor(l, escolhidos));
        const abertas = minhas.filter((l) => P.ATIVOS.includes(l.status)), feitas = minhas.filter((l) => l.status === 'concluida').sort((a, b) => String(b.atualizadoEm).localeCompare(String(a.atualizadoEm))).slice(0, 30);
        const sit = await ctx.situacoes(abertas);
        const rank = (l) => (['encaminhada', 'aguardando_aceite'].includes(l.status) ? 0 : 1); // o que ainda espera aceite vem primeiro; dentro disso, o mais antigo
        const ordem = abertas.slice().sort((a, b) => rank(a) - rank(b) || String(a.gestao.encaminhadoEm).localeCompare(String(b.gestao.encaminhadoEm)));
        const vis = (l) => Object.assign(P.visaoSetor(l, G.calculo(l, cfg, agora)), { situacao: sit.get(l.id) || null });
        jsonComEtag(req, res, { setores: setoresDe(escolhidos), itens: ordem.map(vis), concluidas: feitas.map((l) => P.visaoSetor(l, null)), prazosConfigurados: G.temPrazo(cfg), agora: new Date(agora).toISOString() });
        return true;
      }

      if (pathname === '/api/gestao/acao' && method === 'POST') {
        if (!so('lider', 'setor')) return true;
        let corpo; try { corpo = await d.readJsonBody(req); } catch (e) { d.sendJson(res, 400, { error: e.message }); return true; }
        const acao = corpo && corpo.acao;
        const permitidas = papel.papel === 'setor' ? P.ACOES_SETOR : P.ACOES_GESTAO.filter((a) => a !== 'resposta_vendedora');
        if (!permitidas.includes(acao)) { d.sendJson(res, 400, { error: 'ação inválida' }); return true; }
        let resultado;
        await d.comFila('prioridades-vendedoras', async () => {
          const atual = await d.objLoadParaGravar(OBJ_PRIO);
          const feito = papel.papel === 'setor' ? P.aplicar(P.normalizarLista(atual), corpo, sess.usuario, Date.now(), { papel: 'setor', setores: papel.setores, login: papel.login, config: cfg }) : await aplicarLider(atual, corpo, sess, Date.now());
          if (feito.erro) { resultado = { erro: feito.erro }; return; }
          resultado = feito.resultado; await d.objSave(OBJ_PRIO, { linhas: feito.linhas });
        });
        if (resultado.erro) { d.sendJson(res, resultado.erro.includes('não encontrad') ? 404 : 400, { error: resultado.erro }); return true; }
        d.sendJson(res, 200, { ok: true, id: resultado.id });
        return true;
      }

      if (pathname === '/api/gestao/tempos' && method === 'GET') {
        if (!so('lider')) return true;
        const dias = Math.min(180, Math.max(1, Math.floor(Number(new URL(req.url, 'http://x').searchParams.get('dias'))) || 30));
        const corte = new Date(agora - dias * DIA).toISOString();
        const linhas = (await ctx.prioridadesLinhas()).filter((l) => l.criadoEm >= corte);
        const porS = {};
        for (const s of G.SETOR_IDS) porS[s] = G.resumoTempos(linhas.filter((l) => (l.gestao || {}).setor === s || (l.gestao || {}).passou && l.gestao.passou.includes(s)));
        jsonComEtag(req, res, { dias, solicitacoes: linhas.length, geral: G.resumoTempos(linhas), porSetor: porS, medidas: G.MEDIDAS, prazosConfigurados: G.temPrazo(cfg), agora: new Date(agora).toISOString() });
        return true;
      }

      if (pathname === '/api/gestao/config') {
        if (!so('lider')) return true;
        const montar = async () => {
          const usuarios = (await d.carregarUsuarios(false).catch(() => [])).map((u) => ({ usuario: u.usuario, nome: u.nome, ativo: u.ativo !== false }));
          const citados = new Set(G.SETOR_IDS.flatMap((s) => cfg.responsaveis[s]));
          return { prazos: cfg.prazos, responsaveis: cfg.responsaveis, atualizadoEm: cfg.atualizadoEm, atualizadoPor: cfg.atualizadoPor, alteracoes: cfg.alteracoes.slice(-20).reverse(), unidade: 'horas corridas', etapas: G.ETAPAS_PRAZO, setores: G.SETORES, niveis: G.NIVEIS,
            usuarios: sess.role === 'admin' ? usuarios : usuarios.filter((u) => citados.has(u.usuario)), podeEditar: sess.role === 'admin', prazosConfigurados: G.temPrazo(cfg) };
        };
        if (method === 'GET') { jsonComEtag(req, res, await montar()); return true; }
        if (method !== 'POST') return false;
        if (sess.role !== 'admin') { d.sendJson(res, 403, { error: 'Só o administrador configura prazos e responsáveis.' }); return true; }
        let corpo; try { corpo = await d.readJsonBody(req); } catch (e) { d.sendJson(res, 400, { error: e.message }); return true; }
        const novo = G.normalizarConfig({ prazos: corpo && corpo.prazos, responsaveis: corpo && corpo.responsaveis });
        const usuarios = await d.carregarUsuarios(false);
        for (const s of G.SETOR_IDS) for (const login of novo.responsaveis[s]) {
          const u = usuarios.find((x) => x.usuario === login);
          if (!u || u.ativo === false) { d.sendJson(res, 400, { error: 'O usuário "' + login + '" não existe ou está desativado. Crie o acesso em Acessos (SC9) antes de indicar como responsável de ' + rot(s) + '.' }); return true; }
        }
        // só avisa o que mudou (para o histórico de alterações da configuração)
        const mudou = [];
        if (JSON.stringify(novo.prazos) !== JSON.stringify(cfg.prazos)) mudou.push('prazos');
        if (JSON.stringify(novo.responsaveis) !== JSON.stringify(cfg.responsaveis)) mudou.push('responsáveis dos setores');
        if (!mudou.length) { d.sendJson(res, 200, await montar()); return true; }
        const quando = new Date().toISOString();
        const gravar = Object.assign({}, novo, { atualizadoEm: quando, atualizadoPor: sess.usuario, alteracoes: cfg.alteracoes.concat([{ em: quando, por: sess.usuario, texto: 'Alterou ' + mudou.join(' e ') }]).slice(-MAX_ALTERACOES) });
        await d.comFila('prioridades-gestao', async () => { await d.objSave(OBJ_CFG, gravar); });
        Object.assign(cfg, G.normalizarConfig(gravar), { alteracoes: gravar.alteracoes });
        d.sendJson(res, 200, await montar());
        return true;
      }
      d.sendJson(res, 405, { error: 'método não permitido' });
      return true;
    } catch (e) {
      d.sendJson(res, 500, d.erroPublico(e, 'erro na central de gestão'));
      return true;
    }
  }

  // A vendedora responde (ou escreve) dentro do pedido de prioridade dela. Só a dona; qualquer outro caso: "não encontrada".
  async function responderVendedora({ id, ids, texto, conta, nome }) {
    let resultado;
    await d.comFila('prioridades-vendedoras', async () => {
      const linhas = P.normalizarLista(await d.objLoadParaGravar(OBJ_PRIO));
      const quem = { login: conta && conta.login, nome: conta ? conta.nome : nome };
      const alvo = linhas.find((l) => l.id === id && ((conta && l.conta === conta.login) || ids.has(l.id)) && P.ehDono(l, quem));
      if (!alvo) { resultado = { erro: 'Solicitação não encontrada neste aparelho. Se ela é do seu login, entre com o seu acesso.', status: 404 }; return; }
      const feito = P.aplicar(linhas, { acao: 'resposta_vendedora', id, texto }, alvo.pedidoPor, Date.now(), { papel: 'vendedora' });
      if (feito.erro) { resultado = { erro: feito.erro, status: 400 }; return; }
      await d.objSave(OBJ_PRIO, { linhas: feito.linhas });
      resultado = { ok: true, linha: feito.linhas.find((l) => l.id === id), quem };
    });
    return resultado;
  }

  return { tratar, config, extras, aplicarLider, jsonComEtag, responderVendedora, notificacoes, papelDe };
};
module.exports.ROTAS = ROTAS;
