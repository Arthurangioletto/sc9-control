/* Aba "Pedido" (romaneio de separação): rotas /api/separacao/*.
 * O separador digita o número do pedido (com ou sem zeros à esquerda: "001234" e "1234" são o mesmo) e recebe um romaneio com produto, descrição e quantidade,
 * marca (tique) o que já separou e assina a separação com o próprio nome. Nada aqui escreve no SC9 nem no Protheus: lê o índice de pedidos da base carregada
 * e guarda só a execução (quem separou, quando, o que foi marcado) e os endereços que o administrador enviou.
 * Login: só o nome (sem senha), a pedido do dono. Como o endereço do Control é público, ficam estas travas: chave de liga/desliga do administrador, revogação por nome,
 * limite de logins novos por IP, limite de consultas e de pedidos NÃO encontrados (quem tenta adivinhar números é barrado) e nada além de cliente/produto/quantidade/lote/endereço.
 * A sessão do separador é um cookie próprio (sc9_sep) que NUNCA vale como sessão de operador ou administrador. */
'use strict';

const OBJ_CFG = 'separacao-config.json';
const OBJ_LOGINS = 'separacao-logins.json';
const OBJ_EXEC = 'separacao-execucao.json';
const OBJ_END = 'separacao-enderecos.json';
const OBJ_IMP = 'separacao-impressos.json', MAX_IMPRESSOS = 20000, DIAS_IMPRESSOS = 90;
const COOKIE = 'sc9_sep';
const TTL_S = 12 * 3600;
const MAX_LOGINS = 300, MAX_EXEC = 3000, DIAS_EXEC = 20, MAX_END_LINHAS = 150000, MAX_END_POR_PRODUTO = 4, MAX_END_POR_CHAVE = 40, MAX_END_POR_LOTE = 8, MAX_LOTE_LISTA = 1500, MAX_LOTE_IMPRESSAO = 150;
const MAX_ITENS_MARCAR = 400;

const semAcento = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const limparNome = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
const NOME_OK = /^[\p{L}][\p{L} .'-]{1,39}$/u;
const idDoNome = (nome) => semAcento(nome).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
const semZeros = (s) => s.replace(/^0+(?=\d)/, ''); /* tira zeros à esquerda sem passar por Number (que arredonda acima de 15 dígitos) */
const codigoProduto = (v) => { const s = String(v == null ? '' : v).trim().toUpperCase(); return /^\d+$/.test(s) ? semZeros(s) : s; };
/* Lote do SC9 / da planilha: só dígitos perde os zeros e o ".0" que o Excel põe ("0168702", "168702.0" = 168702). */
const codigoLote = (v) => { let s = String(v == null ? '' : v).trim().toUpperCase().replace(/\.0+$/, ''); if (/^\d+$/.test(s)) s = semZeros(s); return s.length > 30 ? '' : s; };
const chaveItem = (i) => String(i.produto) + '|' + String(i.lote || '');
const iso = () => new Date().toISOString();

/* Escolhe os endereços do produto que valem para o armazém do pedido ("Cambuci", "Tambore"...). linha.l vazio = vale para todos. */
function enderecoDoProduto(lista, armazem, max, natural) {
  const arm = semAcento(armazem), tambore = /tambor/.test(arm), cambuci = /cambuci/.test(arm) || (!tambore && /^(?:01|1)?$/.test(arm));
  const casa = (l) => !l || arm.includes(l) || (/^0?1$/.test(l) && cambuci) || (/^0?3$/.test(l) && tambore) || (/tambor/.test(l) && tambore) || (/cambuci/.test(l) && cambuci);
  /* o endereço com mais saldo (q) vem primeiro; sem q mantém a ordem da planilha */
  const certos = (Array.isArray(lista) ? lista : []).filter((x) => casa(x.l)).sort((a, b) => (Number(b.q) || 0) - (Number(a.q) || 0)).map((x) => x.e);
  const unicos = [...new Set(certos)].slice(0, max || MAX_END_POR_PRODUTO);
  if (natural) unicos.sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' })); /* A1, A2, A10: ordem natural */
  return unicos.join(' · ');
}
/* Linhas de endereço vindas da planilha: { lote?, produto?, endereco, local?, qt? }. Devolve o mapa chave -> [{ l, e, q }].
   Linha com lote grava o endereço do LOTE (chave "L:<lote>") e também do produto (chave = código do produto, usada quando o lote não está na planilha). */
function montarMapaEnderecos(linhas, base) {
  const mapa = base && typeof base === 'object' ? JSON.parse(JSON.stringify(base)) : {};
  let aceitas = 0, ignoradas = 0;
  const por = (chave, l, e, q) => {
    const lista = mapa[chave] || (mapa[chave] = []), ja = lista.find((x) => x.e === e && x.l === l);
    if (ja) { if (q) ja.q = (Number(ja.q) || 0) + q; } else if (lista.length < MAX_END_POR_CHAVE) lista.push(q ? { l, e, q } : { l, e });
  };
  const limpos = new Set(); // local fixo reenviado: troca o anterior do mesmo lote/armazém (não acumula caixas velhas)
  for (const r of Array.isArray(linhas) ? linhas : []) {
    const lote = codigoLote(r && r.lote), produto = codigoProduto(r && r.produto), e = limparNome(r && r.endereco).slice(0, 40), l = semAcento(limparNome(r && r.local)).slice(0, 20);
    const q = Math.max(0, Math.min(1e9, Number(String(r && r.qt != null ? r.qt : '').replace(',', '.')) || 0));
    const padrao = !!(r && r.padrao === true); // endereço de reserva do lote (ex.: retorno da Sterigenics = Sala M): só vale se o lote não tiver endereço próprio
    if ((!lote && !produto) || (produto && produto.length > 40) || !e || (padrao && !lote)) { ignoradas++; continue; }
    if (padrao) { const ch = 'D:' + lote, marca = ch + '|' + l; if (!limpos.has(marca)) { limpos.add(marca); if (mapa[ch]) { mapa[ch] = mapa[ch].filter((x) => x.l !== l); if (!mapa[ch].length) delete mapa[ch]; } } por(ch, l, e, 0); aceitas++; continue; }
    if (lote) por('L:' + lote, l, e, q);
    if (produto) por(produto, l, e, q);
    aceitas++;
  }
  return { mapa, aceitas, ignoradas };
}
/* Tira da lista tudo o que foi marcado para o armazém `local` (para trocar só a planilha de um armazém sem apagar a do outro). */
function semArmazem(mapa, local) {
  const l = semAcento(limparNome(local)).slice(0, 20), out = {};
  for (const [k, lista] of Object.entries(mapa || {})) { const resto = (lista || []).filter((x) => x.l !== l); if (resto.length) out[k] = resto; }
  return out;
}

/* Endereço de um item do pedido: SÓ o do LOTE (planilha do ADM). Lote fora da planilha = em branco (nunca cai no endereço do produto).
   Lote em vários endereços mostra todos, em ordem natural (A1, A2, A10). */
function enderecoDoItem(mapa, armazem, i) {
  const lote = codigoLote(i && i.lote), end = lote ? enderecoDoProduto(mapa['L:' + lote], armazem, MAX_END_POR_LOTE, true) : '';
  if (!end && lote) { const d2 = enderecoDoProduto(mapa['D:' + lote], armazem, MAX_END_POR_LOTE, true); if (d2) return { endereco: d2, por: 'lote' }; } // lote sem endereço na planilha de endereços, mas com o local fixo (Sala M)
  return { endereco: end, por: end ? 'lote' : '' };
}

function criar(d) {
  const bloqueiosImpressao = require('./pedido-bloqueios-store.js')(d);
  const cache = { at: 0, cfg: null, logins: null };
  const lerCfg = async () => { const c = await d.objLoad(OBJ_CFG, { fresh: true }).catch(() => null); return { ligado: !(c && c.ligado === false) }; };
  async function estadoAcesso() { // lido no máximo a cada 10 s: revogar um nome ou desligar o acesso vale quase na hora
    if (cache.cfg && Date.now() - cache.at < 10000) return cache;
    let falhou = false;
    const [cfg, lg] = await Promise.all([lerCfg(), d.objLoad(OBJ_LOGINS, { fresh: true }).catch(() => { falhou = true; return null; })]);
    cache.cfg = cfg; cache.logins = Array.isArray(lg && lg.logins) ? lg.logins : []; cache.at = falhou ? Date.now() - 9000 : Date.now(); // leitura falhou: tenta de novo em ~1 s, em vez de dar 401 a todos por 10 s
    return cache;
  }
  const invalidar = () => { cache.at = 0; };
  const https = (req) => req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production' || Boolean(req.socket && req.socket.encrypted);
  const cookieSep = (req, res, valor, ttl) => res.setHeader('Set-Cookie', COOKIE + '=' + valor + '; HttpOnly; SameSite=Lax; Max-Age=' + ttl + (https(req) ? '; Secure' : '') + '; Path=/');

  /* Quem está falando: administrador (sessão normal) ou separador (cookie próprio). */
  async function quem(req) {
    const s = await d.getSession(req).catch(() => null);
    if (s && s.role === 'admin') return { admin: true, gestor: true, id: 'admin', nome: 'Administrador' };
    /* quem já está logado no Control com o perfil da Saída/Distribuição (as mesmas pessoas que veem a aba Pedido) também entra, sem pedir nome */
    if (s && s.role === 'operador' && Array.isArray(s.perfis) && (s.perfis.includes('saida') || s.perfis.includes('distribuicao'))) return { admin: false, gestor: true, id: 'op:' + String(s.usuario || '').slice(0, 30), nome: String(s.nome || s.usuario || 'Operador').slice(0, 40) };
    const p = d.verificarToken(d.parseCookies(req.headers.cookie)[COOKIE]);
    if (!p || p.r !== 'separador' || typeof p.u !== 'string' || !p.u.startsWith('sep:')) return null;
    const est = await estadoAcesso();
    if (!est.cfg.ligado) return null;
    const lg = est.logins.find((x) => x.id === p.u.slice(4));
    if (!lg || lg.ativo === false) return null;
    return { admin: false, id: lg.id, nome: lg.nome };
  }

  async function montarRomaneio(num, quemE, ctx) {
    const indice = ctx ? ctx.indice : await d.indiceCarregar().catch(() => null);
    const info = d.infoDoPedido(indice, num);
    if (!info) return null;
    const end = ctx ? ctx.end : await d.objLoad(OBJ_END).catch(() => null), mapa = (end && end.mapa) || {};
    /* endereço do LOTE primeiro; só se o lote não estiver na planilha cai para o endereço do produto */
    const itens = (info.itens || []).map((i) => {
      const o = { chave: chaveItem(i), produto: String(i.produto), descricao: i.nome || '', qt: Number(i.qt) || 0, lote: i.lote || '', endereco: '', enderecoPor: '' };
      const a = enderecoDoItem(mapa, info.armazem, i); o.endereco = a.endereco; o.enderecoPor = a.por;
      return o;
    });
    itens.sort((a, b) => (a.endereco ? 0 : 1) - (b.endereco ? 0 : 1) || a.endereco.localeCompare(b.endereco, 'pt-BR', { numeric: true }) || a.produto.localeCompare(b.produto, 'pt-BR', { numeric: true }));
    const ex = ctx ? ctx.ex : ((await d.objLoad(OBJ_EXEC).catch(() => null)) || {});
    const e = (ex.pedidos && ex.pedidos[num]) || null;
    let fixado = null; try { fixado = d.fixadoDoPedido ? await d.fixadoDoPedido(num) : null; } catch { fixado = null; }
    return {
      pedido: num, codigoBarras: String(num).padStart(6, '0'), cliente: info.cliente || '', codCliente: String(info.codCliente || '').slice(0, 20), armazem: info.armazem || '', transportadora: info.transportadora || '', retira: /^retira/i.test(semAcento(info.transportadora || '')),
      liberadoEm: info.liberadoEm || null, linhas: info.linhas || itens.length, pecas: info.pecas || itens.reduce((s, i) => s + i.qt, 0), nf: info.nf || '', separadorSC9: info.separador || '', conferidoSC9: Boolean(info.conferente || info.fimConferencia),
      fixado: fixado ? { nota: String(fixado.nota || '').slice(0, 160) } : null,
      enderecosEm: (end && end.atualizadoEm) || null, itens,
      execucao: e ? { separador: e.separador, iniciadoEm: e.iniciadoEm, marcados: e.marcados || {}, concluidoEm: e.concluidoEm || null, concluidoPor: e.concluidoPor || '' } : null,
    };
  }

  /* Leitura-modificação-gravação da execução, sempre na fila (dois separadores marcando ao mesmo tempo não se atropelam). */
  const mexerExec = (fn) => d.comFila(OBJ_EXEC, async () => {
    const dado = (await d.objLoadParaGravar(OBJ_EXEC)) || {};
    const ex = { pedidos: dado.pedidos && typeof dado.pedidos === 'object' ? dado.pedidos : {} };
    const r = await fn(ex);
    if (r && r.gravar) {
      const corte = Date.now() - DIAS_EXEC * 864e5;
      for (const [k, v] of Object.entries(ex.pedidos)) if (!v || Date.parse(v.iniciadoEm || 0) < corte) delete ex.pedidos[k];
      const chaves = Object.keys(ex.pedidos);
      if (chaves.length > MAX_EXEC) for (const k of chaves.sort((a, b) => Date.parse(ex.pedidos[a].iniciadoEm) - Date.parse(ex.pedidos[b].iniciadoEm)).slice(0, chaves.length - MAX_EXEC)) delete ex.pedidos[k];
      await d.objSave(OBJ_EXEC, ex);
    }
    return r;
  });

  function registrarImpressao(numeros, q) {
    if (!numeros.length) return;
    return d.comFila(OBJ_IMP, async () => {
      const dado = (await d.objLoadParaGravar(OBJ_IMP)) || {};
      const pedidos = dado.pedidos || {}, em = iso();
      for (const pedido of numeros) pedidos[pedido] = { em, por: String(q.nome || q.id).slice(0, 40) };
      const corte = Date.now() - DIAS_IMPRESSOS * 864e5;
      for (const [pedido, registro] of Object.entries(pedidos)) {
        if (Date.parse(registro.em) < corte) delete pedidos[pedido];
      }
      const chaves = Object.keys(pedidos);
      if (chaves.length > MAX_IMPRESSOS) {
        chaves.sort((a, b) => Date.parse(pedidos[a].em) - Date.parse(pedidos[b].em));
        for (const pedido of chaves.slice(0, chaves.length - MAX_IMPRESSOS)) delete pedidos[pedido];
      }
      await d.objSave(OBJ_IMP, { pedidos });
    }).catch((e) => { console.error('[separacao] não consegui gravar os impressos:', e && e.message); });
  }

  const api = {
    COOKIE, enderecoDoProduto, montarMapaEnderecos,
    async tratar(req, res, pathname, method) { // true = a rota é desta aba e já respondeu
      if (!pathname.startsWith('/api/separacao/')) return false;
      await rotear(req, res, pathname, method);
      return true;
    },
  };
  async function rotear(req, res, pathname, method) {
    {
      const u = new URL(req.url, 'http://localhost');
      const nunca = () => res.setHeader('Cache-Control', 'no-store');
      const erro = (st, msg, extra) => d.sendJson(res, st, Object.assign({ error: msg }, extra || {}));
      const bloqueado = (pedido, registro, q) => erro(423, 'Pedido ' + pedido + ' bloqueado para impressão. Aguarde a liberação.' +
        (q.gestor && registro.motivo ? ' Motivo: ' + registro.motivo : ''), { bloqueado: true, pedido });
      const semConsulta = () => erro(503, 'Não foi possível confirmar os bloqueios de impressão. Tente de novo.');
      nunca();
      try {
        const ip = d.ipDe(req);
        /* ---- entrar / sair / sessão ---- */
        if (pathname === '/api/separacao/sessao' && method === 'GET') {
          const q = await quem(req), est = await estadoAcesso();
          return d.sendJson(res, 200, { ligado: est.cfg.ligado, autenticado: Boolean(q), admin: Boolean(q && q.admin), gestor: Boolean(q && q.gestor), nome: q ? q.nome : '' });
        }
        if (pathname === '/api/separacao/entrar' && method === 'POST') {
          const est = await estadoAcesso();
          if (!est.cfg.ligado) return erro(403, 'O acesso de separação está desligado. Fale com o administrador.');
          if (d.limite('sep-entrar|' + ip, 10, 3600e3) || d.limite('sep-entrar-global', 150, 3600e3)) return erro(429, 'Muitos logins novos deste aparelho. Tente de novo mais tarde.'); // o teto global vale mesmo se alguém variar o IP
          const corpo = await d.readJsonBody(req), nome = limparNome(corpo && corpo.nome);
          if (!NOME_OK.test(nome)) return erro(400, 'Escreva seu nome (só letras, de 2 a 40 caracteres).');
          const id = idDoNome(nome); if (!id) return erro(400, 'Escreva seu nome (só letras, de 2 a 40 caracteres).');
          const r = await d.comFila(OBJ_LOGINS, async () => {
            const dado = (await d.objLoadParaGravar(OBJ_LOGINS)) || {}; let logins = Array.isArray(dado.logins) ? dado.logins : [];
            let lg = logins.find((x) => x.id === id);
            if (lg && lg.ativo === false) return { bloqueado: true };
            if (!lg) { lg = { id, nome, criadoEm: iso(), ativo: true }; logins.push(lg); if (logins.length > MAX_LOGINS) logins = logins/* nomes bloqueados nunca saem da lista (senão voltariam a entrar) */.sort((a, b) => ((b.ativo === false) - (a.ativo === false)) || (Date.parse(b.ultimoAcesso || b.criadoEm) - Date.parse(a.ultimoAcesso || a.criadoEm))).slice(0, MAX_LOGINS); }
            lg.ultimoAcesso = iso(); await d.objSave(OBJ_LOGINS, { logins }); return { lg };
          });
          invalidar();
          if (r.bloqueado) return erro(403, 'Este nome foi bloqueado pelo administrador.');
          console.log('[separacao] login nome=' + String(r.lg.nome).replace(/[^\p{L} .'-]/gu, '?') + ' ip=' + ip);
          cookieSep(req, res, d.assinarToken({ u: 'sep:' + r.lg.id, r: 'separador', jti: d.gerarJti(), exp: Math.floor(Date.now() / 1000) + TTL_S }), TTL_S);
          return d.sendJson(res, 200, { ok: true, nome: r.lg.nome });
        }
        if (pathname === '/api/separacao/sair' && method === 'POST') { cookieSep(req, res, '', 0); return d.sendJson(res, 200, { ok: true }); }

        const q = await quem(req);
        if (!q) return erro(401, 'Entre com o seu nome para continuar.');

        if (pathname === '/api/separacao/bloqueios' && (method === 'GET' || method === 'POST')) {
          if (!q.gestor) return erro(403, 'Só para quem tem acesso à Saída ou à Distribuição no Control.');
          let lista;
          if (method === 'POST') {
            const c = await d.readJsonBody(req), pedido = d.normalizarPedido(c?.numero);
            if (!pedido || typeof c.bloqueado !== 'boolean') return erro(400, 'Informe o número do pedido e a ação.');
            const motivo = limparNome(typeof c.motivo === 'string' ? c.motivo : '').slice(0, 160) || 'Pedido em alteração';
            try {
              lista = await bloqueiosImpressao.alterar({ pedido, bloqueado: c.bloqueado, motivo, por: q.nome });
            } catch {
              return erro(503, 'Não foi possível salvar o bloqueio de impressão. Confira a lista e tente de novo.');
            }
          } else {
            lista = await bloqueiosImpressao.ler().catch(() => null);
            if (!lista) return semConsulta();
          }
          return d.sendJson(res, 200, { ok: true, gestor: true, bloqueios: [...lista.values()] });
        }

        /* ---- administração (só administrador) ---- */
        if (pathname === '/api/separacao/admin') {
          if (!q.admin) return erro(403, 'Só o administrador.');
          if (method === 'GET') {
            const est = await estadoAcesso(); const end = await d.objLoad(OBJ_END).catch(() => null); const ex = (await d.objLoad(OBJ_EXEC).catch(() => null)) || {};
            const hoje = d.diaSP(); const diaBR = (t) => { const v = Date.parse(t || ''); return v ? d.diaSP(new Date(v)) : ''; }; const execHoje = Object.values(ex.pedidos || {}).filter((x) => diaBR(x.iniciadoEm) >= hoje || diaBR(x.concluidoEm) === hoje).length;
            return d.sendJson(res, 200, { ligado: est.cfg.ligado, logins: est.logins.map((x) => ({ id: x.id, nome: x.nome, criadoEm: x.criadoEm, ultimoAcesso: x.ultimoAcesso || '', ativo: x.ativo !== false })), enderecos: { produtos: Object.keys((end && end.mapa) || {}).filter((k) => !k.startsWith('L:')).length, lotes: Object.keys((end && end.mapa) || {}).filter((k) => k.startsWith('L:')).length, atualizadoEm: (end && end.atualizadoEm) || null }, pedidosHoje: execHoje });
          }
          if (method === 'POST') {
            const c = await d.readJsonBody(req);
            if (c && c.acao === 'ligado') { await d.comFila(OBJ_CFG, () => d.objSave(OBJ_CFG, { ligado: c.valor !== false })); invalidar(); return d.sendJson(res, 200, { ok: true, ligado: c.valor !== false }); }
            if (c && (c.acao === 'revogar' || c.acao === 'liberar') && typeof c.id === 'string') {
              await d.comFila(OBJ_LOGINS, async () => { const dado = (await d.objLoadParaGravar(OBJ_LOGINS)) || {}; const logins = Array.isArray(dado.logins) ? dado.logins : []; const lg = logins.find((x) => x.id === c.id); if (lg) lg.ativo = c.acao === 'liberar'; await d.objSave(OBJ_LOGINS, { logins }); });
              invalidar(); return d.sendJson(res, 200, { ok: true });
            }
            return erro(400, 'ação inválida');
          }
        }
        if (pathname === '/api/separacao/enderecos' && method === 'POST') {
          if (!q.admin) return erro(403, 'Só o administrador.');
          const c = await d.readJsonBody(req); const linhas = Array.isArray(c && c.linhas) ? c.linhas : [];
          if (!linhas.length || linhas.length > 20000) return erro(400, 'Envie entre 1 e 20.000 linhas por vez.');
          const r = await d.comFila(OBJ_END, async () => {
            const atual = (await d.objLoadParaGravar(OBJ_END)) || {};
            if (c.modo !== 'somar' && atual.mapa && Object.keys(atual.mapa).length) await d.objSave('separacao-enderecos.bak.json', atual).catch((e) => console.error('[separacao] backup dos endereços falhou:', e && e.message)); // cópia antes de trocar/apagar
            const base = c.modo === 'somar' ? atual.mapa : c.modo === 'trocar_armazem' ? semArmazem(atual.mapa, c.local) : {};
            const m = montarMapaEnderecos(linhas, base);
            const total = Object.values(m.mapa).reduce((s, l) => s + l.length, 0);
            if (total > MAX_END_LINHAS) return { limite: true };
            await d.objSave(OBJ_END, { mapa: m.mapa, atualizadoEm: iso(), por: 'admin' });
            return { aceitas: m.aceitas, ignoradas: m.ignoradas, produtos: Object.keys(m.mapa).filter((k) => !/^[LD]:/.test(k)).length, lotes: Object.keys(m.mapa).filter((k) => k.startsWith('L:')).length, lotesPadrao: Object.keys(m.mapa).filter((k) => k.startsWith('D:')).length };
          });
          if (r.limite) return erro(413, 'Muitos endereços (limite de ' + MAX_END_LINHAS + ').');
          return d.sendJson(res, 200, Object.assign({ ok: true }, r));
        }

        /* ---- impressão em lote (só administrador e quem tem Saída/Distribuição no Control) ---- */
        if (pathname === '/api/separacao/pendentes' && method === 'GET') {
          if (!q.gestor) return erro(403, 'Só para quem tem acesso à Saída ou à Distribuição no Control.');
          if (d.limite('sep-pend|' + q.id + '|' + ip, 30, 600e3)) return erro(429, 'Muitas consultas seguidas. Espere um pouco.');
          const dias = Math.max(1, Math.min(60, Number(u.searchParams.get('dias')) || 3)), corte = Date.now() - dias * 864e5;
          const indice = await d.indiceCarregar().catch(() => null), ex = (await d.objLoad(OBJ_EXEC).catch(() => null)) || {}, imp = ((await d.objLoad(OBJ_IMP, { fresh: true }).catch(() => null)) || {}).pedidos || {};
          const bloqueios = await bloqueiosImpressao.ler().catch(() => null);
          if (!bloqueios) return semConsulta();
          const lista = [], arms = new Set(), trs = new Set();
          for (const num of Object.keys((indice && indice.pedidos) || {})) {
            if (bloqueios.has(num)) continue;
            const i = d.infoDoPedido(indice, num);
            if (!i || i.separador || i.conferente || i.fimConferencia || i.nf) continue; // já separado, conferido ou faturado no SC9
            const dt = Date.parse(i.liberadoEm || 0); if (!dt || dt < corte) continue;
            arms.add(i.armazem || ''); trs.add(i.transportadora || '');
            const e = ex.pedidos && ex.pedidos[num];
            lista.push({ pedido: num, codigoBarras: String(num).padStart(6, '0'), cliente: i.cliente || '', armazem: i.armazem || '', transportadora: i.transportadora || '', liberadoEm: i.liberadoEm, linhas: i.linhas || (i.itens || []).length, pecas: i.pecas || 0, emSeparacao: Boolean(e && e.iniciadoEm && !e.concluidoEm), separadoNaAba: Boolean(e && e.concluidoEm), impresso: imp[num] ? { em: imp[num].em, por: imp[num].por } : null });
          }
          lista.sort((a, b) => Date.parse(a.liberadoEm) - Date.parse(b.liberadoEm));
          return d.sendJson(res, 200, { ok: true, dias, total: lista.length, cortado: lista.length > MAX_LOTE_LISTA, armazens: [...arms].sort(), transportadoras: [...trs].sort((a, b) => a.localeCompare(b, 'pt-BR')), pedidos: lista.slice(0, MAX_LOTE_LISTA) });
        }
        if (pathname === '/api/separacao/impressos' && method === 'POST') { // desfaz a marca de "já impresso" (ex.: cancelou a impressão ou precisa refazer)
          if (!q.gestor) return erro(403, 'Só para quem tem acesso à Saída ou à Distribuição no Control.');
          const c = await d.readJsonBody(req), nums = [...new Set((Array.isArray(c && c.pedidos) ? c.pedidos : []).map((x) => d.normalizarPedido(x)).filter(Boolean))].slice(0, 500);
          if (!nums.length) return erro(400, 'Escolha ao menos um pedido.');
          await d.comFila(OBJ_IMP, async () => { const dado = (await d.objLoadParaGravar(OBJ_IMP)) || {}, ped = dado.pedidos || {}; for (const n of nums) delete ped[n]; await d.objSave(OBJ_IMP, { pedidos: ped }); });
          return d.sendJson(res, 200, { ok: true, desmarcados: nums.length });
        }
        /* Consulta por lista: o gestor cola só números de pedido (um por linha, repetidos por causa dos itens) e o sistema acha cada pedido distinto na base do SC9, sem filtrar por separação/NF. */
        if (pathname === '/api/separacao/consulta' && method === 'POST') {
          if (!q.gestor) return erro(403, 'Só para quem tem acesso à Saída ou à Distribuição no Control.');
          if (d.limite('sep-consulta|' + q.id + '|' + ip, 30, 600e3)) return erro(429, 'Muitas consultas seguidas. Espere um pouco.');
          const c = await d.readJsonBody(req), bruto = Array.isArray(c && c.pedidos) ? c.pedidos : [];
          if (!bruto.length) return erro(400, 'Cole ao menos um número de pedido.');
          if (bruto.length > 20000) return erro(400, 'Lista grande demais (máximo 20000 linhas).');
          const vistos = new Set(), nums = [], invalidos = new Set(); let repetidos = 0;
          for (const x of bruto) {
            const n = d.normalizarPedido(x);
            if (!n) { invalidos.add(String(x).slice(0, 20)); continue; }
            if (vistos.has(n)) { repetidos++; continue; }
            vistos.add(n); nums.push(n);
          }
          if (nums.length > MAX_LOTE_LISTA) return erro(400, 'Máximo de ' + MAX_LOTE_LISTA + ' pedidos diferentes por lista.');
          const indice = await d.indiceCarregar().catch(() => null), ex = (await d.objLoad(OBJ_EXEC).catch(() => null)) || {}, imp = ((await d.objLoad(OBJ_IMP, { fresh: true }).catch(() => null)) || {}).pedidos || {};
          const bloqueios = await bloqueiosImpressao.ler().catch(() => null);
          if (!bloqueios) return semConsulta();
          const achados = [], naoAchados = [];
          for (const num of nums) {
            const i = d.infoDoPedido(indice, num);
            if (!i) { naoAchados.push(num); continue; }
            const e = ex.pedidos && ex.pedidos[num];
            achados.push({ pedido: num, codigoBarras: String(num).padStart(6, '0'), cliente: i.cliente || '', armazem: i.armazem || '', transportadora: i.transportadora || '', liberadoEm: i.liberadoEm || '', linhas: i.linhas || (i.itens || []).length, pecas: i.pecas || 0,
              sc9: i.nf ? 'faturado' : (i.conferente || i.fimConferencia) ? 'conferido' : i.separador ? 'separado' : '', emSeparacao: Boolean(e && e.iniciadoEm && !e.concluidoEm), separadoNaAba: Boolean(e && e.concluidoEm),
              bloqueado: bloqueios.has(num), impresso: imp[num] ? { em: imp[num].em, por: imp[num].por } : null });
          }
          return d.sendJson(res, 200, { ok: true, linhas: bruto.length, distintos: nums.length, repetidos, invalidos: [...invalidos].slice(0, 20), pedidos: achados, naoAchados });
        }
        /* Cobertura: quantos itens dos pedidos carregados do SC9 têm endereço na base subida pelo ADM (e quais lotes/produtos faltam). */
        if (pathname === '/api/separacao/cobertura' && method === 'GET') {
          if (!q.gestor) return erro(403, 'Só para quem tem acesso à Saída ou à Distribuição no Control.');
          if (d.limite('sep-cob|' + q.id + '|' + ip, 10, 600e3)) return erro(429, 'Muitas consultas seguidas. Espere um pouco.');
          const dias = Math.max(1, Math.min(120, Number(u.searchParams.get('dias')) || 30)), corte = Date.now() - dias * 864e5, soPend = u.searchParams.get('pendentes') === '1';
          const indice = await d.indiceCarregar().catch(() => null), end = await d.objLoad(OBJ_END).catch(() => null), mapa = (end && end.mapa) || {};
          const tot = { pedidos: 0, itens: 0, porLote: 0, semEndereco: 0, pedidosCompletos: 0 }, porArm = {}, falta = new Map();
          for (const num of Object.keys((indice && indice.pedidos) || {})) {
            const i = d.infoDoPedido(indice, num); if (!i) continue;
            const dt = Date.parse(i.liberadoEm || 0); if (!dt || dt < corte) continue;
            if (soPend && (i.separador || i.conferente || i.fimConferencia || i.nf)) continue;
            const arm = i.armazem || '—', A = porArm[arm] || (porArm[arm] = { itens: 0, porLote: 0, semEndereco: 0 }); let todos = true;
            tot.pedidos++;
            for (const it of i.itens || []) {
              tot.itens++; A.itens++;
              const a = enderecoDoItem(mapa, i.armazem, it);
              if (a.por === 'lote') { tot.porLote++; A.porLote++; } else {
                tot.semEndereco++; A.semEndereco++; todos = false;
                const chave = arm + '|' + codigoLote(it.lote) + '|' + it.produto, f = falta.get(chave) || { armazem: arm, lote: String(it.lote || ''), produto: String(it.produto), descricao: it.nome || '', pedidos: 0, pecas: 0 };
                f.pedidos++; f.pecas += Number(it.qt) || 0; falta.set(chave, f);
              }
            }
            if (todos) tot.pedidosCompletos++;
          }
          const lista = [...falta.values()].sort((a, b) => b.pedidos - a.pedidos || a.produto.localeCompare(b.produto, 'pt-BR', { numeric: true }));
          return d.sendJson(res, 200, { ok: true, dias, soPendentes: soPend, enderecosEm: (end && end.atualizadoEm) || null, baseSubida: Object.keys(mapa).length > 0, lotesNaBase: Object.keys(mapa).filter((k) => k.startsWith('L:')).length, produtosNaBase: Object.keys(mapa).filter((k) => !k.startsWith('L:')).length, total: tot, porArmazem: porArm, faltam: lista.slice(0, 3000) });
        }
        /* Relatório simples do SC9 carregado: pedidos e peças liberados por dia (data de liberação), por armazém. */
        if (pathname === '/api/separacao/relatorio-dias' && method === 'GET') {
          if (!q.gestor) return erro(403, 'Só para quem tem acesso à Saída ou à Distribuição no Control.');
          if (d.limite('sep-rel|' + q.id + '|' + ip, 20, 600e3)) return erro(429, 'Muitas consultas seguidas. Espere um pouco.');
          const hoje = d.diaSP(), DIA = /^\d{4}-\d{2}-\d{2}$/;
          const dataOk = (x) => { if (!DIA.test(x || '')) return false; const t = new Date(x + 'T12:00:00Z'); return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === x; };
          if ((u.searchParams.get('ate') && !dataOk(u.searchParams.get('ate'))) || (u.searchParams.get('de') && !dataOk(u.searchParams.get('de')))) return erro(400, 'Data inválida. Use o formato AAAA-MM-DD.');
          const ate = dataOk(u.searchParams.get('ate')) ? u.searchParams.get('ate') : hoje;
          let de = u.searchParams.get('de'); if (!DIA.test(de || '')) { const t = new Date(hoje + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7)); de = t.toISOString().slice(0, 10); } /* padrão: segunda-feira desta semana */
          if (de > ate) return erro(400, 'A data inicial é depois da final.');
          const dias = []; for (let t = new Date(de + 'T12:00:00Z'); t.toISOString().slice(0, 10) <= ate && dias.length < 63; t.setUTCDate(t.getUTCDate() + 1)) dias.push(t.toISOString().slice(0, 10));
          const arm = String(u.searchParams.get('armazem') || '').slice(0, 30), armN = semAcento(arm);
          const indice = await d.indiceCarregar().catch(() => null), por = {}, armazens = new Set();
          for (const dia of dias) por[dia] = { dia, pedidos: 0, pecas: 0, itens: 0 };
          for (const num of Object.keys((indice && indice.pedidos) || {})) {
            const i = d.infoDoPedido(indice, num); if (!i) continue; armazens.add(i.armazem || '');
            if (arm && !semAcento(i.armazem || '').includes(armN)) continue;
            const dt = Date.parse(i.liberadoEm || 0); if (!dt) continue;
            const x = por[d.diaSP(new Date(dt))]; if (!x) continue;
            x.pedidos++; x.pecas += Number(i.pecas) || 0; x.itens += Number(i.linhas) || (i.itens || []).length;
          }
          const lista = dias.map((dia) => por[dia]), total = lista.reduce((a, x) => ({ pedidos: a.pedidos + x.pedidos, pecas: a.pecas + x.pecas, itens: a.itens + x.itens }), { pedidos: 0, pecas: 0, itens: 0 });
          return d.sendJson(res, 200, { ok: true, armazem: arm, de, ate, armazens: [...armazens].filter(Boolean).sort(), dias: lista, total, atualizadoEm: (indice && indice.savedAt) || null });
        }
        if (pathname === '/api/separacao/lote/confirmar-impressao' && method === 'POST') {
          if (!q.gestor) return erro(403, 'Só para quem tem acesso à Saída ou à Distribuição no Control.');
          if (d.limite('sep-conf-imp|' + q.id + '|' + ip, 12, 600e3)) return erro(429, 'Muitas impressões seguidas. Espere um pouco.');
          const c = await d.readJsonBody(req);
          if (!Array.isArray(c?.pedidos) || !c.pedidos.length || c.pedidos.length > MAX_LOTE_LISTA) {
            return erro(400, 'Escolha entre 1 e ' + MAX_LOTE_LISTA + ' pedidos.');
          }
          const indice = await d.indiceCarregar();
          const lista = await bloqueiosImpressao.ler().catch(() => null);
          if (!lista) return semConsulta();
          const nums = [...new Set(c.pedidos.map(d.normalizarPedido).filter(Boolean))];
          const bloqueados = nums.filter((n) => lista.has(n));
          const autorizados = nums.filter((n) => !lista.has(n) && d.infoDoPedido(indice, n));
          await registrarImpressao(autorizados, q);
          return d.sendJson(res, 200, { ok: true, bloqueados, autorizados });
        }

        if (pathname === '/api/separacao/lote' && method === 'POST') {
          if (!q.gestor) return erro(403, 'Só para quem tem acesso à Saída ou à Distribuição no Control.');
          if (d.limite('sep-lote|' + q.id + '|' + ip, 12, 600e3)) return erro(429, 'Muitas impressões seguidas. Espere um pouco.');
          const c = await d.readJsonBody(req), nums = [...new Set((Array.isArray(c && c.pedidos) ? c.pedidos : []).map((x) => d.normalizarPedido(x)).filter(Boolean))];
          if (!nums.length) return erro(400, 'Escolha ao menos um pedido.');
          if (nums.length > MAX_LOTE_IMPRESSAO) return erro(400, 'No máximo ' + MAX_LOTE_IMPRESSAO + ' romaneios por vez.');
          const ctx = { indice: await d.indiceCarregar().catch(() => null), end: await d.objLoad(OBJ_END).catch(() => null), ex: (await d.objLoad(OBJ_EXEC).catch(() => null)) || {} };
          const lista = await bloqueiosImpressao.ler().catch(() => null);
          if (!lista) return semConsulta();
          const bloqueados = nums.filter((n) => lista.has(n));
          const romaneios = [];
          for (const n of nums) {
            if (lista.has(n)) continue;
            const r = await montarRomaneio(n, q, ctx);
            if (r) romaneios.push(r);
          }
          if (c.marcar !== false) await registrarImpressao(romaneios.map((r) => r.pedido), q);
          console.log('[separacao] lote login=' + String(q.id).slice(0, 20) + ' pedidos=' + romaneios.length);
          return d.sendJson(res, 200, { ok: true, romaneios, bloqueados, naoAchados: nums.length - bloqueados.length - romaneios.length });
        }

        /* ---- pedido (romaneio) ---- */
        if (pathname === '/api/separacao/pedido' && method === 'GET') {
          const num = d.normalizarPedido(u.searchParams.get('numero'));
          if (!num) return erro(400, 'Digite o número do pedido (só números; os zeros à esquerda podem ficar).');
          if (d.limite('sep-cons|' + q.id + '|' + ip, 40, 600e3) || d.limite('sep-cons-h|' + q.id + '|' + ip, 250, 3600e3)) return erro(429, 'Muitas consultas seguidas. Espere alguns minutos.');
          const r = await montarRomaneio(num, q);
          const lista = await bloqueiosImpressao.ler().catch(() => null);
          if (!lista) return semConsulta();
          if (lista.has(num)) return bloqueado(num, lista.get(num), q);
          if (!r) {
            if (!q.admin && (d.limite('sep-falta|' + ip, 12, 600e3) || d.limite('sep-falta-global', 400, 600e3))) return erro(429, 'Muitos números sem pedido. Espere alguns minutos e confira o número.');
            return erro(404, 'Não achei o pedido ' + num + ' na base. Confira o número ou espere a próxima atualização do SC9.');
          }
          console.log('[separacao] consulta login=' + String(q.id).slice(0, 20) + ' pedido=' + num);
          return d.sendJson(res, 200, { ok: true, romaneio: r });
        }

        /* ---- iniciar / marcar / concluir / reabrir ---- */
        if (['/api/separacao/iniciar', '/api/separacao/marcar', '/api/separacao/concluir', '/api/separacao/reabrir'].includes(pathname) && method === 'POST') {
          const c = await d.readJsonBody(req), num = d.normalizarPedido(c && c.pedido);
          if (!num) return erro(400, 'pedido inválido');
          if (d.limite('sep-acao|' + q.id + '|' + ip, 400, 600e3)) return erro(429, 'Muitas ações seguidas. Espere um pouco.');
          const infoAcao = d.infoDoPedido(await d.indiceCarregar().catch(() => null), num); if (!infoAcao) return erro(404, 'Pedido não encontrado na base.');
          const chaves = new Set((infoAcao.itens || []).map(chaveItem)); // só as chaves dos itens: não precisa remontar o romaneio (endereços etc.) a cada tique
          if (pathname === '/api/separacao/iniciar') {
            const nome = limparNome((c && c.nome) || q.nome);
            if (!NOME_OK.test(nome)) return erro(400, 'Escreva o nome de quem está separando.');
            const r = await mexerExec((ex) => {
              const e = ex.pedidos[num];
              if (e && !e.concluidoEm && e.separador && semAcento(e.separador) !== semAcento(nome) && !(c && c.assumir === true)) return { conflito: e };
              ex.pedidos[num] = { separador: nome, loginId: q.id, iniciadoEm: (e && !e.concluidoEm && semAcento(e.separador) === semAcento(nome) && e.iniciadoEm) || iso(), marcados: (e && !e.concluidoEm && e.marcados) || {}, concluidoEm: null, concluidoPor: '' };
              return { gravar: true, e: ex.pedidos[num] };
            });
            if (r.conflito) return erro(409, 'Este pedido já está sendo separado por ' + r.conflito.separador + '.', { separador: r.conflito.separador, iniciadoEm: r.conflito.iniciadoEm });
            return d.sendJson(res, 200, { ok: true, execucao: r.e });
          }
          if (pathname === '/api/separacao/marcar') {
            const chave = String((c && c.chave) || '');
            if (!chaves.has(chave)) return erro(400, 'item inválido');
            const r = await mexerExec((ex) => {
              const e = ex.pedidos[num]; if (!e || e.concluidoEm) return { naoIniciado: !e, concluido: Boolean(e && e.concluidoEm) };
              if (c.marcado === false) delete e.marcados[chave]; else e.marcados[chave] = { por: q.nome, em: iso() };
              return { gravar: true, e };
            });
            if (r.naoIniciado) return erro(409, 'Antes, toque em "Iniciar separação" e escreva seu nome.');
            if (r.concluido) return erro(409, 'Esta separação já foi concluída. Reabra para mudar.');
            return d.sendJson(res, 200, { ok: true, execucao: r.e });
          }
          if (pathname === '/api/separacao/concluir') {
            const r = await mexerExec((ex) => {
              const e = ex.pedidos[num]; if (!e) return { naoIniciado: true };
              const faltam = [...chaves].filter((k) => !e.marcados[k]).length;
              if (faltam) return { faltam };
              e.concluidoEm = iso(); e.concluidoPor = q.nome; return { gravar: true, e };
            });
            if (r.naoIniciado) return erro(409, 'Antes, toque em "Iniciar separação".');
            if (r.faltam) return erro(409, 'Ainda faltam ' + r.faltam + ' item(ns) sem tique.', { faltam: r.faltam });
            return d.sendJson(res, 200, { ok: true, execucao: r.e });
          }
          if (pathname === '/api/separacao/reabrir') {
            const r = await mexerExec((ex) => { const e = ex.pedidos[num]; if (!e) return {}; e.concluidoEm = null; e.concluidoPor = ''; return { gravar: true, e }; });
            return d.sendJson(res, 200, { ok: true, execucao: r.e || null });
          }
        }
        return erro(404, 'rota não encontrada');
      } catch (e) {
        if (e && /^(corpo da requisi|JSON inv|n[aã]o consegui descomprimir|envio interrompido)/i.test(String(e.message))) return d.sendJson(res, 400, { error: 'requisição inválida' });
        console.error('[separacao] erro:', pathname, e && e.message);
        return d.sendJson(res, 500, d.erroPublico(e, 'erro interno'));
      }
    }
  }
  return api;
}
criar.codigoLote = codigoLote; criar.enderecoDoProduto = enderecoDoProduto; criar.montarMapaEnderecos = montarMapaEnderecos; criar.enderecoDoItem = enderecoDoItem; criar.COOKIE = COOKIE;
module.exports = criar;
