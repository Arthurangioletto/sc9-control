/* Acessos de Distribuição e Conferência de erros: painel único do administrador (rota /api/acessos-qualidade) e registro de auditoria.
 * Perfis tratados (ambos preservados quando alguém salva a tela "Acessos" do bundle, que não os conhece):
 *   - "distribuicao"       abre a página /distribuicao.html (distribuir pedidos entre separadores). Sugestão: liderança da expedição/separação.
 *   - "conferencia_erros"  abre /conferencia-erros.html só para LANÇAR conferências (bipar, itens e lotes, tique de erro, concluir). Não é mais necessário para quem tem a aba "Saída p/ Expedição"
 *                          (perfil "saida"): esses usuários veem a aba Conferência de erros ao lado dela automaticamente; o perfil continua válido (compatibilidade). Esse perfil NÃO vê resultados,
 *                          taxas, metas, ranking nem nome de separador: o painel "Qualidade da separação", o "Desempenho por separador" e a configuração são SÓ do administrador.
 * Vendedora nunca: a conta dela não tem sessão de equipe, então nenhuma destas rotas a aceita (401).
 * Só o administrador concede ou retira. Cada concessão/retirada vira uma linha no arquivo de auditoria (só acrescenta; guarda as últimas MAX_AUDITORIA).
 * Quem tem só o perfil que está sendo retirado não pode ficar sem nenhuma tela: o servidor recusa e pede para desativar o acesso em "Acessos". */
'use strict';

const OBJ_AUDITORIA = 'acessos-qualidade-auditoria.json';
const MAX_AUDITORIA = 500;
const PERFIS = {
  distribuicao: { rotulo: 'Distribuição', sugestao: 'Liderança da expedição e da separação (além do administrador).' },
  conferencia_erros: { rotulo: 'Conferência de erros', sugestao: 'Quem tem "Saída p/ Expedição" já vê esta aba, sem marcar nada aqui. Este acesso serve para quem precisa só dela: só lança a conferência (bipar, marcar o erro, concluir). Não vê resultados, taxas, ranking nem o nome do separador.' }
};
const LOGIN_RE = /^[a-z0-9._-]{3,30}$/;
const MIN = 60 * 1000;

module.exports = function criar(d) {
  const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 60);

  async function lerAuditoria() {
    const b = await d.objLoad(OBJ_AUDITORIA).catch(() => null);
    return b && Array.isArray(b.itens) ? b.itens : [];
  }
  /* Registra uma concessão ou retirada. Nunca derruba a operação principal: falha de gravação do log é só avisada no console. */
  async function auditar(evento) {
    try {
      await d.comFila('acessos-qualidade-auditoria', async () => {
        const atual = await (d.objLoadParaGravar ? d.objLoadParaGravar(OBJ_AUDITORIA) : d.objLoad(OBJ_AUDITORIA)).catch(() => null);
        const itens = atual && Array.isArray(atual.itens) ? atual.itens : [];
        const novo = { em: new Date().toISOString(), por: texto(evento.por, 60), usuario: texto(evento.usuario, 40), perfil: texto(evento.perfil, 30), acao: evento.acao === 'retirou' ? 'retirou' : 'concedeu', origem: texto(evento.origem || 'painel', 30) };
        await d.objSave(OBJ_AUDITORIA, { v: 1, itens: itens.concat([novo]).slice(-MAX_AUDITORIA) });
      });
    } catch (e) { console.error('Auditoria de acessos não gravada:', e && e.message); }
  }

  const nomeDoPerfil = (p) => (PERFIS[p] ? PERFIS[p].rotulo : p);
  const usuarioPublico = (u) => {
    const perfis = Array.isArray(u.perfis) ? u.perfis : [];
    return {
      usuario: u.usuario, nome: u.nome, ativo: u.ativo !== false,
      distribuicao: perfis.includes('distribuicao'), conferencia_erros: perfis.includes('conferencia_erros'),
      conferenciaViaSaida: perfis.includes('saida'), // quem tem "Saída p/ Expedição" já vê a aba Conferência de erros ao lado, só para lançar

      outrasTelas: perfis.filter((p) => !PERFIS[p]).length
    };
  };
  const visao = async () => {
    const lista = (await d.carregarUsuarios(true)).filter((u) => u && u.ativo !== false).map(usuarioPublico).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
    const aud = (await lerAuditoria()).slice(-30).reverse();
    return { usuarios: lista, perfis: Object.entries(PERFIS).map(([id, p]) => ({ id, rotulo: p.rotulo, sugestao: p.sugestao })), auditoria: aud };
  };

  /* Concede ou retira UM perfil de UMA pessoa. Devolve { ok } ou { status, error }. Usada pelo painel único e pelas rotas antigas de cada aba. */
  async function alterarPerfil({ login, perfil, quer, por, origem }) {
    if (!PERFIS[perfil]) return { status: 400, error: 'Perfil desconhecido.' };
    const l = String(login || '').trim().toLowerCase();
    if (!LOGIN_RE.test(l)) return { status: 400, error: 'Usuário inválido.' };
    let erro = null, mudou = false;
    await d.alterarUsuarios(async (users) => {
      const u = users.find((x) => x.usuario === l);
      if (!u) { erro = { status: 404, error: 'Usuário não encontrado.' }; return users; }
      const perfis = Array.isArray(u.perfis) ? u.perfis.slice() : [], tem = perfis.includes(perfil);
      if (quer && !tem) {
        if (u.ativo === false) { erro = { status: 400, error: 'Este acesso está desativado: reative em "Acessos" antes de conceder.' }; return users; }
        u.perfis = perfis.concat(perfil); mudou = true;
      } else if (!quer && tem) {
        const resto = perfis.filter((p) => p !== perfil);
        if (!resto.length) { erro = { status: 400, error: 'Esta pessoa só tem o acesso de ' + nomeDoPerfil(perfil) + '. Para tirá-lo, desative o acesso dela em "Acessos".' }; return users; }
        u.perfis = resto; mudou = true;
      }
      return users;
    });
    if (erro) return erro;
    if (mudou) await auditar({ por, usuario: l, perfil, acao: quer ? 'concedeu' : 'retirou', origem });
    return { ok: true, mudou };
  }

  async function tratar(req, res, pathname, method) {
    if (pathname !== '/api/acessos-qualidade') return false;
    const sess = await d.exigir(req, res, ['admin']);
    if (!sess) return true;
    res.setHeader('Cache-Control', 'no-store');
    if (d.limite('acessos-qualidade|' + (method === 'POST' ? 'w|' : 'r|') + sess.usuario, method === 'POST' ? 60 : 120, MIN)) { d.sendJson(res, 429, { error: 'Muitas requisições em pouco tempo. Aguarde um instante.' }); return true; }
    try {
      if (method === 'GET') { d.sendJson(res, 200, await visao()); return true; }
      if (method === 'POST') {
        let corpo; try { corpo = (await d.readJsonBody(req)) || {}; } catch (e) { d.sendJson(res, 400, { error: e && e.message ? e.message : 'Corpo inválido.' }); return true; }
        if (typeof corpo.conceder !== 'boolean') { d.sendJson(res, 400, { error: 'Informe se é para conceder ou retirar o acesso.' }); return true; }
        const r = await alterarPerfil({ login: corpo.usuario, perfil: String(corpo.perfil || ''), quer: corpo.conceder, por: sess.nome || sess.usuario, origem: 'painel' });
        if (!r.ok) { d.sendJson(res, r.status, { error: r.error }); return true; }
        d.sendJson(res, 200, Object.assign({ ok: true, mudou: r.mudou }, await visao())); return true;
      }
      d.sendJson(res, 405, { error: 'método não permitido' }); return true;
    } catch (e) {
      d.sendJson(res, 500, d.erroPublico(e, 'erro nos acessos de distribuição e conferência')); return true;
    }
  }

  return { tratar, auditar, alterarPerfil, PERFIS };
};
module.exports.PERFIS = PERFIS;
module.exports.OBJ_AUDITORIA = OBJ_AUDITORIA;
