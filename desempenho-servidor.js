/* Rota do painel "Desempenho por separador": /api/desempenho/painel. SÓ ADMINISTRADOR (exigir(['admin'])): qualquer outro perfil, inclusive "geral", "distribuicao", "conferencia_erros" e "ocorrencias",
 * recebe 403; sem sessão (e vendedora, que não tem sessão de equipe) recebe 401. Nada aqui grava: lê a base do SC9 já carregada e o resultado da medição de erros.
 * Leitura com ETag (hash do corpo, sem a hora de geração) e 304 quando nada mudou. O cálculo é puro (desempenho-core.js). */
'use strict';
const crypto = require('node:crypto');
const C = require('./desempenho-core.js');
const D = require('./distribuicao-core.js');

const ROTAS = new Set(['/api/desempenho/painel']);

module.exports = function criar(d) {
  async function tratar(req, res, pathname, method) {
    if (!ROTAS.has(pathname)) return false;
    const sess = await d.exigir(req, res, ['admin']);
    if (!sess) return true;
    res.setHeader('Cache-Control', 'no-store');
    if (method !== 'GET') { d.sendJson(res, 405, { error: 'método não permitido' }); return true; }
    if (d.limite('desempenho|' + sess.usuario, 30, 60 * 1000)) { d.sendJson(res, 429, { error: 'Muitas consultas seguidas. Aguarde um instante e tente de novo.' }); return true; }
    try {
      const q = new URL(req.url, 'http://x').searchParams;
      const dias = Math.round(Math.min(C.JANELA_MAX, Math.max(C.JANELA_MIN, Number(q.get('dias')) || C.JANELA_PADRAO)));
      const pq = q.get('peso') == null || q.get('peso') === '' ? C.PESO_QUALIDADE_PADRAO : Math.round(Math.min(50, Math.max(0, Number(q.get('peso')) || 0)));
      const snap = await d.loadSnapshot().catch(() => null);
      if (!snap) { d.sendJson(res, 503, { error: 'A base do SC9 ainda não foi carregada.' }); return true; }
      const agora = new Date(), hoje = D.diaDe(agora);
      let qualidade = null;
      try { if (typeof d.qualidade === 'function') qualidade = await d.qualidade(D.diaUtilAntes(hoje, dias), hoje); } catch (e) { qualidade = null; }
      const r = C.calcular(snap, { agora, dias, pesoQualidade: pq, qualidade });
      const { geradoEm, ...estavel } = r;
      const etag = 'W/"desemp-' + crypto.createHash('sha1').update(JSON.stringify(estavel) + '|' + hoje).digest('hex').slice(0, 28) + '"';
      res.setHeader('ETag', etag); res.setHeader('Cache-Control', 'private, no-cache');
      if (String(req.headers['if-none-match'] || '').split(',').map((s) => s.trim()).some((t) => t === etag || t === '*')) { res.writeHead(304); res.end(); return true; }
      d.sendJson(res, 200, Object.assign({ baseEm: snap.savedAt ? String(snap.savedAt) : '' }, r));
      return true;
    } catch (e) {
      d.sendJson(res, 500, d.erroPublico(e, 'erro no cálculo de desempenho'));
      return true;
    }
  }
  return { tratar, ROTAS };
};
module.exports.ROTAS = ROTAS;
