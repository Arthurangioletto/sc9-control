/* Ligação do servidor com as funções "Em risco hoje", "Saúde das cargas", "Bloqueios: o que mudou" e "Cumprimento do sair hoje".
 * Toda a conta fica nos módulos puros (risco-hoje.js, saude-cargas.js, bloqueados-mudancas.js, sair-hoje.js); aqui só há rotas, cache e o registro
 * pequeno `cargas-meta.json` (hora da última carga de cada base + conjunto de pedidos bloqueados da carga anterior).
 * Custo: cada resultado é calculado UMA vez e servido igual a todos (cache em memória; muda quando chega SC9 novo, bipe novo ou a cada minuto) com ETag/304. */
'use strict';
const crypto = require('node:crypto');

module.exports = function criar(ctx) {
  const RH = require('./risco-hoje.js'), SC = require('./saude-cargas.js'), BM = require('./bloqueados-mudancas.js'), SH = require('./sair-hoje.js');
  const META = 'cargas-meta.json', TTL_META_MS = 60 * 1000;
  let metaCache = null, riscoCache = null, bloqCache = null;

  async function carregarMeta() {
    if (metaCache && Date.now() - metaCache.at < TTL_META_MS) return metaCache.data;
    try { const d = await ctx.objLoad(META, { fresh: true }); metaCache = { at: Date.now(), data: d && typeof d === 'object' ? d : null }; }
    catch (e) { console.error('Erro ao ler o registro das cargas:', e); if (!metaCache) return null; }
    return metaCache.data;
  }

  // Chamado em /api/save: `antes` é a carga que estava salva antes desta (ponto de partida da comparação de bloqueios na 1ª vez). Nunca derruba o salvamento.
  async function capturar() { try { const m = await carregarMeta(); return m && m.bloqueios && m.bloqueios.atual ? null : await ctx.loadSnapshot(); } catch (e) { return null; } } // já tem registro: não precisa reler a carga
  async function aoSalvar(payload, antes) {
    try {
      await ctx.comFila(META, async () => {
        const atual = await ctx.objLoadParaGravar(META); // falha de leitura sobe: nada é gravado por cima
        const meta = atual && typeof atual === 'object' ? atual : {};
        const novo = { bases: SC.registrarCarga(meta, payload, payload.savedAt), bloqueios: BM.registrarCarga(meta, payload, antes), atualizadoEm: payload.savedAt };
        await ctx.objSave(META, novo);
        metaCache = { at: Date.now(), data: novo };
      });
    } catch (e) { console.error('Erro ao registrar a carga (saúde das cargas e bloqueios):', e); }
    riscoCache = null; bloqCache = null;
  }

  function enviar(req, res, obj) {
    const etag = 'W/"' + crypto.createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, 24) + '"';
    res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, no-cache');
    if (String(req.headers['if-none-match'] || '').split(',').map((s) => s.trim()).some((t) => t === etag || t === '*')) { res.writeHead(304); return res.end(); }
    return ctx.sendJson(res, 200, obj);
  }

  // Bipes (Saída p/ Expedição): pedido -> 1º registro. Assinatura barata (versões dos dias); o mapa só é montado quando algo mudou.
  async function bipes() {
    const dias = await ctx.saidaDiasCarregar(), versoes = [], map = new Map();
    for (const dia of dias) { const d = await ctx.saidaCarregar(dia); versoes.push(dia + ':' + (d.versao || 0)); for (const e of d.entries) if (!map.has(e.pedido)) map.set(e.pedido, e.registradoEm); }
    return { sig: versoes.join(','), map };
  }
  const nomeTransp = (sc5) => (o) => {
    const cod = sc5.get(String(o.pedido)), cru = String(o.transportadora == null ? '' : o.transportadora).replace(/\.0$/, '').trim();
    return cod ? (ctx.TRANSP_NOMES[cod] || 'Código ' + cod) : cru ? (ctx.TRANSP_NOMES[cru] || cru) : 'Sem transportadora definida';
  };

  async function risco(agora) {
    const base = await ctx.dashboardOrdersCarregar().catch(() => null), snap = await ctx.loadSnapshot().catch(() => null), meta = await carregarMeta();
    const dias = await ctx.saidaDiasCarregar().catch(() => []);
    const versoes = []; for (const dia of dias) { try { versoes.push(dia + ':' + ((await ctx.saidaCarregar(dia)).versao || 0)); } catch (e) { versoes.push(dia + ':?'); } }
    const sig = [base && base.savedAt, snap && snap.savedAt, meta && meta.atualizadoEm, versoes.join(','), Math.floor(agora.getTime() / 60000)].join('|');
    if (riscoCache && riscoCache.sig === sig) return riscoCache.corpo;
    const b = await bipes().catch(() => ({ map: new Map() }));
    const sc5 = new Map(((base && base.sc5PorPedido) || []).map(([k, v]) => [String(k), String(v).replace(/\.0$/, '')]));
    const lista = RH.calcular({ orders: (base && base.orders) || [], saidas: b.map, nomeTransportadora: nomeTransp(sc5), agora, sla: { separarH: ctx.SLA.separarH, conferirH: ctx.SLA.conferirH, expedicaoH: ctx.SLA.expedicaoH } });
    const corpo = Object.assign(lista, { semBase: !base, baseEm: base && base.savedAt ? new Date(base.savedAt).toISOString() : null, saude: SC.avaliar({ meta, snapshot: snap, agora }) });
    riscoCache = { sig, corpo };
    return corpo;
  }

  async function mudancas(soContagem, agora) {
    const snap = await ctx.loadSnapshot(), meta = await carregarMeta();
    const hoje = agora.toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
    const sig = [snap && snap.savedAt, meta && meta.atualizadoEm, hoje, soContagem ? 'c' : 'l'].join('|');
    if (bloqCache && bloqCache.sig === sig) return bloqCache.corpo;
    const corpo = BM.comparar({ snapshot: snap, meta, agora, soContagem });
    bloqCache = { sig, corpo };
    return corpo;
  }

  // Cumprimento do "sair hoje" para o dashboard das solicitações (a rota existente só chama isto e acrescenta o campo).
  async function sairHoje(solicitacoes, dias) {
    try { return SH.calcularComCache({ solicitacoes, snapshot: await ctx.loadSnapshot().catch(() => null), agora: Date.now(), dias }); }
    catch (e) { console.error('Erro no cumprimento do sair hoje:', e); return null; }
  }

  // Só no ambiente de teste a hora pode ser informada (?agora=ISO), para os testes não dependerem do relógio.
  const agoraDe = (q) => { const t = process.env.NODE_ENV === 'test' ? Date.parse(q.get('agora') || '') : NaN; return Number.isNaN(t) ? new Date() : new Date(t); };

  // Rotas. Devolve true quando tratou a requisição.
  async function tratar(req, res, pathname, method) {
    if (method !== 'GET' || !['/api/risco-hoje', '/api/saude-cargas', '/api/bloqueados/mudancas'].includes(pathname)) return false;
    const equipe = pathname === '/api/bloqueados/mudancas'
      ? await ctx.exigir(req, res, ['admin', 'operador'], 'ocorrencias') // mesma permissão da aba Bloqueados
      : await ctx.exigirPerfis(req, res, ['geral', 'ocorrencias']); // painel da logística (Ocorr.) e Resumo da operação (Geral)
    if (!equipe) return true;
    if (ctx.limite('pesq|' + equipe.usuario, 240, 60 * 1000)) { ctx.sendJson(res, 429, { error: 'Muitas requisições em pouco tempo. Aguarde um instante.' }); return true; }
    try {
      const q = new URL(req.url, 'http://x').searchParams, agora = agoraDe(q);
      if (pathname === '/api/risco-hoje') enviar(req, res, await risco(agora));
      else if (pathname === '/api/saude-cargas') enviar(req, res, (await risco(agora)).saude);
      else enviar(req, res, await mudancas(q.get('contar') === '1', agora));
    } catch (e) { ctx.sendJson(res, 500, ctx.erroPublico(e, 'erro ao montar o painel de risco e cargas')); }
    return true;
  }

  return { tratar, aoSalvar, capturar, sairHoje, _meta: carregarMeta };
};
