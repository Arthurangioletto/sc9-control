/* Bot de WhatsApp das vendedoras: rotas e orquestração (módulo carregado só na primeira vez que alguém usa).
 *  - /api/whatsapp/webhook (GET verificação, POST mensagens): API oficial da Meta (WhatsApp Cloud API). DESLIGADO por padrão: só responde com BOT_WHATSAPP_ATIVO=1.
 *    Sem login (quem chama é a Meta): a autenticação é a assinatura X-Hub-Signature-256 (HMAC-SHA256 do corpo CRU com WHATSAPP_APP_SECRET, comparação em tempo constante).
 *  - /api/whatsapp/estado | config | simular | log: SÓ administrador. O simulador mostra a resposta exata que o bot enviaria, sem enviar nada ao WhatsApp.
 * Nada aqui escreve no SC9 nem no Protheus: lê a mesma base do rastreio da Central das vendedoras e, quando o pedido não está feito, acrescenta UM item à lista de pedidos fixados.
 * Gravações sempre dentro de comFila. Telefones: cadastro só com o administrador; log e telas mascarados. Segredos só em variáveis de ambiente (nunca no código nem nos logs). */
'use strict';
const crypto = require('node:crypto');
const B = require('./whatsapp-bot-core.js');
const Fixados = require('./pedidos-fixados-store.js');
const Visao = require('./whatsapp-bot-visao.js');

const OBJ_CFG = 'whatsapp-bot-config.json';
const OBJ_FIXADOS = 'pedidos-fixados.json';
const OBJ_CONFIRMACOES = 'whatsapp-bot-confirmacoes.json';
const OBJ_SUGESTOES = 'whatsapp-bot-sugestoes.json'; // sem telefone nem nome: só trechos de mensagens que o bot não entendeu, contagem por assunto e as regras aprovadas pelo administrador
const OBJ_REVER = 'whatsapp-bot-reverificar.json'; // pedidos que ainda não estavam no SC9 quando a vendedora pediu retirada/cobrou: conferidos de novo durante o dia para avisar o Retira/Expedição (só os do dia; sem telefone)
const OBJ_ACOMP = 'whatsapp-bot-acompanhamento.json'; // pedidos com prioridade pedida pelo WhatsApp: a vendedora é avisada a cada etapa até o DESPACHO, mesmo que passe da data prevista (guarda por até 15 dias; telefone completo, apagado ao despachar)
const ACOMP_DIAS_MAX = 15;
const OBJ_RESP = 'whatsapp-bot-respostas.json'; // itens da Central que a equipe responde à mão (abastecimento, sugestão, dúvida): guarda o telefone para encaminhar a resposta (expira em 3 dias)
const VALIDADE_CONFIRMACAO_MS = 30 * 60e3;
const arquivoDoDia = (dia) => 'whatsapp-bot-' + dia + '.json';
const VERSAO_API_PADRAO = 'v26.0'; // versão do Graph API usada nos exemplos da documentação oficial da Meta (consultada em 12/2026)
const LIMITE_CORPO_WEBHOOK = 512 * 1024;
const MAX_MENSAGENS_POR_ENVIO = 50; // a Meta pode agrupar atualizações num único POST
const TIMEOUT_ENVIO_MS = 8000;
const ROTAS = new Set(['/api/whatsapp/webhook', '/api/whatsapp/ingest', '/api/whatsapp/estado', '/api/whatsapp/config', '/api/whatsapp/simular', '/api/whatsapp/log', '/api/whatsapp/sugestoes']);
const TIPOS_SIMULADOR = ['text', 'audio', 'image', 'video', 'document', 'sticker', 'location', 'contacts', 'voice'];

const iguaisSeguro = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a)).digest(), y = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(x, y);
};
// X-Hub-Signature-256: "sha256=<hex>" = HMAC-SHA256 do corpo CRU (bytes exatos recebidos) com o segredo do app.
function assinaturaValida(corpo, cabecalho, segredo) {
  if (!segredo || !cabecalho) return false;
  const m = /^sha256=([0-9a-f]{64})$/i.exec(String(cabecalho).trim());
  if (!m) return false;
  const esperado = crypto.createHmac('sha256', segredo).update(corpo).digest(), recebido = Buffer.from(m[1], 'hex');
  return recebido.length === esperado.length && crypto.timingSafeEqual(recebido, esperado);
}
function lerCorpoCru(req, limite) {
  return new Promise((resolve, reject) => {
    const partes = []; let total = 0, fim = false;
    const parar = (e) => { if (!fim) { fim = true; reject(e); } };
    req.on('data', (c) => { if (fim) return; total += c.length; if (total > limite) { partes.length = 0; parar(Object.assign(new Error('corpo excede o limite'), { status: 413 })); req.destroy(); return; } partes.push(c); });
    req.on('end', () => { if (!fim) { fim = true; resolve(Buffer.concat(partes)); } });
    req.on('error', parar); req.on('aborted', () => parar(new Error('envio interrompido'))); req.on('close', () => { if (!fim && !req.readableEnded) parar(new Error('envio interrompido')); });
  });
}

module.exports = function criar(d) {
  const E = () => d.env || process.env;
  const visao = Visao.criar({ get env() { return E(); }, fetch: d.fetchVisao });
  const agoraMs = () => (typeof d.agora === 'function' ? d.agora() : Date.now());
  const http = (...a) => (d.http || globalThis.fetch)(...a);
  const destinosAviso = () => { const t = (k) => B.telefoneE164(E()[k]) || ''; return { retira: t('BOT_RETIRA_TELEFONE'), expedicao: t('BOT_EXPEDICAO_TELEFONE') }; };
  const ativo = () => E().BOT_WHATSAPP_ATIVO === '1';
  const responde = () => ativo() && E().BOT_WHATSAPP_RESPONDE === '1'; // resposta automática pela API oficial (opcional)
  const versaoApi = () => (/^v\d+\.\d+$/.test(String(E().WHATSAPP_GRAPH_VERSION || '')) ? E().WHATSAPP_GRAPH_VERSION : VERSAO_API_PADRAO);
  const pendentes = new Set();          // trabalhos em segundo plano (o POST responde 200 antes de processar)
  const vistos = new Map();             // message id -> quando (idempotência em memória; o registro do dia guarda os ids no armazenamento)
  const limites = new Map();            // chave do telefone -> { inicio, n, avisou }
  const ultimos = new Map();            // chave do telefone -> { pedidos, em }: o último pedido que a vendedora consultou (para "Conseguiu??" sem número)
  const confirmacoes = new Map();       // chave do telefone -> { pedidos, intencoes, em }: pergunta "é sobre o pedido X?" aguardando o sim/não (também gravada no armazenamento, porque a instância gratuita dorme e perde a memória)
  const encaminhados = new Map();       // destino|pedido -> quando: não avisa o Retira/Expedição duas vezes sobre o mesmo pedido em 3 h
  const avisosRecentes = new Map();     // 'tipo|chave' -> quando: arquivo/agradecimento não são respondidos duas vezes seguidas (parece robô)
  const desconhecidos = new Map();      // chave do telefone -> dia em que já recebeu a resposta padrão (uma por dia)
  const estadoEnvio = { ultimo: null };  // { em, ok, status } do último envio real (só em memória)
  const limiteAdmin = new Map();
  const limpeza = setInterval(() => {
    const t = agoraMs();
    for (const [k, v] of vistos) if (t - v > 48 * 3600e3) vistos.delete(k);
    for (const [k, v] of limites) if (t - v.inicio > 2 * 3600e3) limites.delete(k);
    for (const [k, v] of desconhecidos) if (v !== B.diaSP(t)) desconhecidos.delete(k);
  }, 10 * 60 * 1000); limpeza.unref();

  /* ---------- armazenamento ---------- */
  const config = async () => { const c = B.normalizarConfig(await d.objLoad(OBJ_CFG).catch(() => null)); limitesCache = c.limites; return c; };
  const diaLer = async (dia) => B.normalizarDia(await d.objLoad(arquivoDoDia(dia)).catch(() => null), dia);
  const fixadosLer = async () => Fixados.normalizarLista(await d.objLoad(OBJ_FIXADOS).catch(() => null));
  const limiteDeMensagens = (chave, cfg) => {
    const t = agoraMs(), janela = cfg.limites.janelaMin * 60e3;
    const r = limites.get(chave);
    if (!r || t - r.inicio > janela) { limites.set(chave, { inicio: t, n: 1, avisou: false }); return 'ok'; }
    r.n += 1;
    if (r.n <= cfg.limites.mensagensPorJanela) return 'ok';
    if (!r.avisou) { r.avisou = true; return 'primeiro_excesso'; }
    return 'excesso';
  };

  /* ---------- aprendizado: o bot só anota; quem decide é o administrador ---------- */
  let sugMem = null, sugSujo = false, sugGravadoEm = 0, sugLidoEm = 0;
  const sugLer = async () => {
    const t = agoraMs(); if (sugMem && (sugSujo || t - sugLidoEm < 300000)) return sugMem; // não recarrega por cima do que ainda não foi gravado
    let a = null; try { a = await d.objLoad(OBJ_SUGESTOES); } catch { a = null; }
    sugMem = { itens: {}, temas: {}, dias: {}, regras: [], quem: {} }; if (a && typeof a === 'object') for (const k of Object.keys(sugMem)) if (a[k] && typeof a[k] === 'object') sugMem[k] = a[k];
    sugLidoEm = t; return sugMem;
  };
  const sugGravar = async (forcar) => {
    const t = agoraMs(); if (!sugMem || (!forcar && (!sugSujo || t - sugGravadoEm < 600000))) return; // grava no máximo a cada 10 min
    try { await d.comFila('whatsapp-bot-sugestoes', async () => { await d.objSave(OBJ_SUGESTOES, sugMem); }); sugSujo = false; sugGravadoEm = t; } catch (e) { console.error('Bot de WhatsApp: falha ao gravar as sugestões:', e && e.message); }
  };
  /* Números que escreveram e não estão cadastrados: o administrador vê (telefone completo, nome do perfil, quantas vezes) e cadastra com um clique. Nunca guarda o texto; expira em 7 dias. O bot NÃO responde a esses números: o número da empresa também recebe mensagens de clientes. */
  const sugQuem = async (tel, nome) => {
    const s = await sugLer().catch(() => null); if (!s) return;
    const t = agoraMs(), k = String(tel || '').replace(/[^\d+]/g, '').slice(0, 20); if (k.length < 8) return;
    const it = s.quem[k] || (s.quem[k] = { nome: '', n: 0, primeira: new Date(t).toISOString() });
    const novoNumero = it.n === 0; it.n += 1; it.ultima = new Date(t).toISOString(); const nm = B.limparTexto(nome, 40); if (nm) it.nome = nm;
    for (const [q, v] of Object.entries(s.quem)) if (t - Date.parse(v.ultima || v.primeira) > 7 * 864e5) delete s.quem[q];
    const ks = Object.keys(s.quem); if (ks.length > 100) for (const q of ks.sort((a, b) => String(s.quem[a].ultima).localeCompare(String(s.quem[b].ultima))).slice(0, ks.length - 100)) delete s.quem[q];
    sugSujo = true; await sugGravar(novoNumero); // número novo: grava já (o servidor grátis dorme); o mesmo número de novo só marca para gravar (no máximo a cada 10 min), então estranho insistente não gera gravação a cada mensagem
  };
  const sugContar = async ({ intencoes, duvida }) => {
    const s = await sugLer().catch(() => null); if (!s) return;
    const t = agoraMs(), dia = B.diaSP(t), g = s.dias[dia] || (s.dias[dia] = { msgs: 0, naoEntendi: 0, temas: {} });
    g.msgs += 1; for (const k of intencoes || []) { g.temas[k] = (g.temas[k] || 0) + 1; s.temas[k] = (s.temas[k] || 0) + 1; }
    if (duvida) {
      g.naoEntendi += 1;
      const txt = B.limparTexto(duvida, 120).replace(/\d{5,}/g, '#'), chave = txt.toLowerCase().slice(0, 60);
      if (chave.length >= 8) {
        const it = s.itens[chave] || (s.itens[chave] = { t: txt, n: 0, primeira: new Date(t).toISOString() }); it.n += 1; it.ultima = new Date(t).toISOString();
        const ks = Object.keys(s.itens); if (ks.length > 200) { ks.sort((a, b) => s.itens[a].n - s.itens[b].n || String(s.itens[a].ultima).localeCompare(String(s.itens[b].ultima))); for (const k of ks.slice(0, ks.length - 200)) delete s.itens[k]; }
      }
    }
    for (const k of Object.keys(s.dias).sort().slice(0, -14)) delete s.dias[k];
    for (const [k, v] of Object.entries(s.itens)) if (t - Date.parse(v.ultima || v.primeira || 0) > 14 * 864e5) delete s.itens[k]; // trechos expiram em 14 dias
    sugSujo = true; await sugGravar(false);
  };
  /* ---------- acompanhamento: avisa a vendedora a cada passo do pedido (separado, conferido, na expedição, despachado) ---------- */
  const acompManter = (itens, hoje, agora) => itens.filter((x) => x && (x.dia === hoje || (!x.avisado && agora - Date.parse(x.dia + 'T12:00:00-03:00') < ACOMP_DIAS_MAX * 864e5))); // pendente continua até despachar; o que já foi avisado só fica no dia
  const acompGravar = async (tel, pedidos, nome, agora, etapas) => {
    try {
      await d.comFila('whatsapp-bot-acomp', async () => {
        const hoje = B.diaSP(agora), atual = (await d.objLoadParaGravar(OBJ_ACOMP)) || {}, itens = acompManter(atual.itens || [], hoje, agora);
        for (const p of pedidos) if (!itens.some((x) => x.tel === tel && x.pedido === p)) itens.push({ dia: hoje, tel, pedido: p, nome: String(nome || '').slice(0, 60), avisado: false, etapa: Number.isInteger(etapas && etapas[p]) ? etapas[p] : undefined });
        await d.objSave(OBJ_ACOMP, { itens: itens.slice(-300) });
      });
    } catch (e) { console.error('Bot de WhatsApp: falha ao gravar o acompanhamento:', e && e.message); }
  };
  /* Chamado pelo conector a cada ~5 min em horário comercial: devolve as mensagens a enviar ({ tel, texto }), no máximo uma por vendedora por rodada.
     Cada pedido é avisado só quando AVANÇA de etapa (o ponto de partida é o que ela viu quando pediu); ao despachar sai da lista. */
  const acompanhar = async (ctx) => {
    const agora = agoraMs(), hoje = B.diaSP(agora), hm = new Intl.DateTimeFormat('en-GB', { timeZone: B.FUSO, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(agora)).split(':'), min = Number(hm[0]) * 60 + Number(hm[1]);
    if (min < 480 || min > 1080) return [];
    return d.comFila('whatsapp-bot-acomp', async () => {
      const atual = (await d.objLoadParaGravar(OBJ_ACOMP)) || {}, itens = acompManter(atual.itens || [], hoje, agora), pend = itens.filter((x) => !x.avisado);
      if (!pend.length) { if ((atual.itens || []).length !== itens.length) await d.objSave(OBJ_ACOMP, { itens }); return []; } // também apaga os telefones de dias anteriores
      const ocorr = await Promise.resolve(ctx.ocorrencias()).catch(() => []), por = new Map();
      for (const x of pend) {
        let r = null; try { r = await ctx.rastrear(x.pedido, ocorr); } catch { continue; }
        if (!r || (!r.achado && !r.bloqueio)) continue;
        if (B.infoTransporte(r).retira01) { x.avisado = true; continue; } // Retira 01 é retirada no local: não entra
        const e = B.etapaDoPedido(r);
        if (!Number.isInteger(x.etapa)) { x.etapa = e; if (e >= 4) x.avisado = true; continue; } // sem ponto de partida: só anota o que já está
        if (e <= x.etapa) continue;
        x.etapa = e; if (e >= 4) x.avisado = true;
        const g = por.get(x.tel) || { tel: x.tel, nome: x.nome, grupos: {}, primeiro: x.pedido }; (g.grupos[e] = g.grupos[e] || []).push(x.pedido); por.set(x.tel, g);
      }
      await d.objSave(OBJ_ACOMP, { itens });
      return [...por.values()].map((g) => ({ tel: g.tel, pedido: g.primeiro, texto: B.textoAvisoEtapa(g.nome, g.grupos) }));
    });
  };
  /* ---------- resposta da equipe na Central: o conector pergunta e encaminha à vendedora que pediu (uma única vez por resposta) ---------- */
  const respGravar = async (itemId, tel, nome, agora) => {
    try {
      await d.comFila('whatsapp-bot-resp', async () => {
        const atual = (await d.objLoadParaGravar(OBJ_RESP)) || {}, itens = (atual.itens || []).filter((x) => x && agora - Date.parse(x.em || 0) < 3 * 864e5);
        if (!itens.some((x) => x.item === itemId)) itens.push({ item: itemId, tel, nome: String(nome || '').slice(0, 60), em: new Date(agora).toISOString(), enviada: '' });
        await d.objSave(OBJ_RESP, { itens: itens.slice(-200) });
      });
    } catch (e) { console.error('Bot de WhatsApp: falha ao guardar o destino da resposta:', e && e.message); }
  };
  const respostasEquipe = async (ctx) => {
    if (!ctx || !ctx.solicitacoesLer) return [];
    const agora = agoraMs(), hm = new Intl.DateTimeFormat('en-GB', { timeZone: B.FUSO, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(agora)).split(':'), min = Number(hm[0]) * 60 + Number(hm[1]);
    if ((min < 480 || min > 1080) && E().NODE_ENV !== 'test') return [];
    return d.comFila('whatsapp-bot-resp', async () => {
      const atual = (await d.objLoadParaGravar(OBJ_RESP)) || {}, itens = (atual.itens || []).filter((x) => x && agora - Date.parse(x.em || 0) < 3 * 864e5);
      if (!itens.length) { if ((atual.itens || []).length) await d.objSave(OBJ_RESP, { itens }); return []; }
      const linhas = await Promise.resolve(ctx.solicitacoesLer()).catch(() => null), saida = [];
      if (!Array.isArray(linhas)) return [];
      for (const x of itens) {
        const l = linhas.find((y) => y.id === x.item); if (!l) continue;
        const ms = (l.mensagens || []).filter((m) => m.de === 'equipe'), ult = ms[ms.length - 1];
        const bruto = String((ult && ult.texto) || l.resposta || '').trim(), temLink = /(?:https?:\/\/|www\.)\S+/i.test(bruto);
        const t = bruto.replace(/(?:https?:\/\/|www\.)\S+/gi, '').replace(/\s{2,}/g, ' ').trim() + (temLink ? ' (tinha um link; a equipe te manda por aqui)' : ''); // o bot nunca manda link por conta própria (parece spam)
        if (!t || /^(Respondido automaticamente|Simulação)/.test(t)) continue;
        const assin = (ult ? ult.id : 'r') + '|' + t.slice(0, 60); if (x.enviada === assin) continue;
        x.enviada = assin;
        const p = String(x.nome || '').trim().split(/\s+/)[0];
        saida.push({ tel: x.tel, pedido: '', texto: (p ? 'Oi, ' + p + '! ' : 'Oi! ') + 'A logística respondeu: ' + t.slice(0, 600) });
      }
      await d.objSave(OBJ_RESP, { itens });
      return saida;
    });
  };
  /* ---------- pedido que ainda não estava no SC9: confere de novo e avisa Retira/Expedição quando aparecer ---------- */
  const reverGravar = async (itensNovos, agora) => {
    try {
      await d.comFila('whatsapp-bot-rever', async () => {
        const hoje = B.diaSP(agora), atual = (await d.objLoadParaGravar(OBJ_REVER)) || {}, itens = (atual.itens || []).filter((x) => x && x.dia === hoje);
        for (const n of itensNovos) {
          const ja = itens.find((x) => x.pedido === n.pedido);
          if (ja) { ja.ints = [...new Set(ja.ints.concat(n.ints))]; ja.feito = false; } else itens.push({ dia: hoje, pedido: n.pedido, ints: n.ints, nome: n.nome, textoMsg: n.textoMsg, feito: false });
        }
        await d.objSave(OBJ_REVER, { itens: itens.slice(-100) });
      });
    } catch (e) { console.error('Bot de WhatsApp: falha ao gravar a reconferência:', e && e.message); }
  };
  /* Chamado pelo conector a cada ~15 min em horário comercial: devolve os avisos internos ({ para, texto, pedido, destino }) dos pedidos que apareceram no SC9. */
  const reverificar = async (ctx) => {
    const agora = agoraMs(), hoje = B.diaSP(agora), hm = new Intl.DateTimeFormat('en-GB', { timeZone: B.FUSO, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(agora)).split(':'), min = Number(hm[0]) * 60 + Number(hm[1]);
    if ((min < 480 || min > 1050) && E().NODE_ENV !== 'test') return []; // só em horário comercial (nos testes automáticos vale a qualquer hora)
    return d.comFila('whatsapp-bot-rever', async () => {
      const atual = (await d.objLoadParaGravar(OBJ_REVER)) || {}, itens = (atual.itens || []).filter((x) => x && x.dia === hoje), pend = itens.filter((x) => !x.feito);
      if (!pend.length) { if ((atual.itens || []).length !== itens.length) await d.objSave(OBJ_REVER, { itens }); return []; }
      const ocorr = await Promise.resolve(ctx.ocorrencias()).catch(() => []), envios = [], dest = destinosAviso();
      for (const x of pend.slice(0, 30)) {
        let r = null; try { r = await ctx.rastrear(x.pedido, ocorr); } catch { continue; }
        const resumo = r ? B.resumoDoPedido(r, x.pedido) : null;
        if (!resumo || !resumo.encontrado) continue; // continua fora da base: tenta de novo na próxima
        if (resumo.concluido) { x.feito = true; continue; }
        const enc = B.decidirEncaminhamentos({ resultados: [{ pedido: x.pedido, r, resumo }], intencoes: x.ints, nome: x.nome, textoMsg: x.textoMsg, destinos: dest });
        for (const e of enc.envios) {
          const k = e.destino + '|' + e.pedido;
          if (agora - (encaminhados.get(k) || 0) < 3 * 36e5) { x.feito = true; continue; }
          if (encaminhados.size > 5000) encaminhados.clear();
          encaminhados.set(k, agora); x.feito = true;
          envios.push({ para: e.para, destino: e.destino, pedido: e.pedido, texto: String(e.texto).slice(0, 800) + ' (Na hora o pedido ainda não estava no SC9; agora apareceu.)' });
        }
      }
      await d.objSave(OBJ_REVER, { itens });
      return envios;
    });
  };
  /* ---------- pergunta de confirmação pendente (sim/não) ---------- */
  const confirmacoesGravar = async (chave, valor) => {
    try {
      await d.comFila('whatsapp-bot-confirmacoes', async () => {
        const agora = agoraMs(), atual = (await d.objLoadParaGravar(OBJ_CONFIRMACOES)) || {}, itens = {};
        for (const [k, v] of Object.entries(atual.itens || {})) if (v && agora - v.em < VALIDADE_CONFIRMACAO_MS && k !== chave) itens[k] = v;
        if (valor) itens[chave] = valor;
        await d.objSave(OBJ_CONFIRMACOES, { itens });
      });
    } catch (e) { console.error('Bot de WhatsApp: falha ao gravar a confirmação pendente:', e && e.message); }
  };
  // true se este aviso já foi dado a esta pessoa dentro da janela; se não, marca agora
  const jaAvisou = (k, agora, janela) => { const u = avisosRecentes.get(k); if (u && agora - u < janela) return true; if (avisosRecentes.size > 5000) avisosRecentes.clear(); avisosRecentes.set(k, agora); return false; };
  /* menu de opções pendente (mesma gravação das confirmações, chave com prefixo 'menu|'): 'escolher' = menu mostrado, falta o número da opção; 'opcao' = escolheu e falta o pedido (ou o texto) */
  const menus = new Map();
  const menuGravar = async (chave, valor) => { if (menus.size > 5000) menus.clear(); if (valor) menus.set(chave, valor); else menus.delete(chave); await confirmacoesGravar(chave, valor); };
  const menuPendente = async (chave, agora) => {
    let c = menus.get(chave);
    if (!c) { try { const a = await d.objLoad(OBJ_CONFIRMACOES).catch(() => null); c = a && a.itens && a.itens[chave]; } catch { c = null; } }
    return c && c.kind === 'menu' && agora - c.em < VALIDADE_CONFIRMACAO_MS ? c : null;
  };
  const confirmacaoPendente = async (chave, agora) => {
    let c = confirmacoes.get(chave);
    if (!c) { try { const a = await d.objLoad(OBJ_CONFIRMACOES).catch(() => null); c = a && a.itens && a.itens[chave]; } catch { c = null; } }
    return c && agora - c.em < VALIDADE_CONFIRMACAO_MS && Array.isArray(c.pedidos) && c.pedidos.length ? c : null;
  };

  /* ---------- núcleo: uma mensagem entra (de QUALQUER fonte), o item entra na Central e uma resposta sugerida sai ---------- */
  /* msg: { de (telefone: com ou sem +), id, tipo, texto, hora }. opc: { origem: 'whatsapp' (webhook da Meta) | 'ingest' (conector, token próprio) | 'colagem' (administrador cola na tela) | 'simulador',
   *        fixar: boolean (só o simulador escolhe; as origens reais sempre fixam), criarItem: boolean (idem; o simulador cria item de teste), ctx: { rastrear, ocorrencias, solicitacoes } }.
   * Devolve { resposta ('' = nada a enviar), tipo, pedidos, decisoes, vendedora, fixou, fixaria, item, gravou, duplicada, ignorada }. */
  async function atender(msg, opc) {
    let veioDoMenu = false; // pedido fora da base só é fixado se ela escreveu "pedido" (a leitura de print também acrescenta a palavra) ou escolheu uma opção do menu
    const origem = opc.origem, simulando = origem === 'simulador', real = !simulando;
    const fixar = real || opc.fixar === true, criarItem = real || opc.criarItem !== false, gravarLog = real || fixar;
    const agora = agoraMs(), hoje = B.diaSP(agora), telefone = '+' + String(msg.de || '').replace(/\D/g, '');
    const hora = B.horaDaMensagem(msg.hora, agora);
    const cfg = await config();
    let v = B.acharVendedora(cfg, telefone);
    const base = { resposta: '', tipo: '', pedidos: [], decisoes: [], vendedora: v && v.ativo ? { id: v.id, nome: v.nome, mascarado: B.mascararTelefone(v.telefone) } : null, fixou: [], fixaria: [], item: null, gravou: false, duplicada: false, ignorada: false, encaminhar: [] };
    const chave = B.chaveTelefone(telefone) || telefone, chaveMsg = msg.id ? origem + '|' + msg.id : '';
    if (msg.tipo === 'reaction' || msg.tipo === 'sticker') return Object.assign(base, { tipo: msg.tipo === 'sticker' ? 'figurinha' : 'reacao', ignorada: true }); // figurinha também não é pergunta // reação (emoji) a uma mensagem: não é uma pergunta
    if (!v && cfg.autoCadastro && real && (origem === 'whatsapp' || origem === 'ingest')) { // cadastro automático (ligado pelo administrador): entra com o nome do perfil do WhatsApp
      const nova = await cadastrarAutomatico(telefone, msg.nome, agora);
      if (nova) { v = nova; base.vendedora = { id: v.id, nome: v.nome, mascarado: B.mascararTelefone(v.telefone) }; }
    }
    if (!v || !v.ativo) { // número desconhecido (ou vendedora inativa): resposta padrão, uma vez por dia por número; nada é consultado e nenhum item é criado
      if (real && origem === 'ingest') await sugQuem(telefone, msg.nome);
      if (real) {
        if (desconhecidos.get(chave) === hoje || desconhecidos.size > 5000) return Object.assign(base, { tipo: 'nao_autorizado', ignorada: true });
        desconhecidos.set(chave, hoje);
      }
      return Object.assign(base, { tipo: 'nao_autorizado', resposta: B.TEXTOS.naoAutorizado });
    }
    if (real && chaveMsg) {
      if (vistos.has(chaveMsg)) return Object.assign(base, { duplicada: true, ignorada: true });
      vistos.set(chaveMsg, agora);
    }
    if (real && origem === 'whatsapp') { // limite por número só no canal oficial (a colagem e o conector já são controlados por quem os opera)
      const lim = limiteDeMensagens(chave, cfg);
      if (lim === 'excesso') return Object.assign(base, { tipo: 'limite', ignorada: true });
      if (lim === 'primeiro_excesso') { const g = await registrar({ vid: v.id, quem: v.nome, telefone, tipo: 'limite', pedidos: [], fixou: [], origem, mid: chaveMsg, agora }); return Object.assign(base, { tipo: 'limite', resposta: B.TEXTOS.limiteMensagens, gravou: g }); }
    }

    let alertar = '', tipo = '', resposta = '', pedidos = [], excedeu = false, intencoes = [], reaproveitou = false, menuOutros = false, textoEquipe = '';
    let textoMsg = String(msg.texto || ''), leituraImg = null, imagemIrrelevante = false;
    if (real && msg.tipo === 'image' && msg.imagem && !B.extrairPedidos(textoMsg).pedidos.length) { // print/foto sem número na legenda: a IA lê (se ligada) e tira o pedido
      leituraImg = await visao.ler(msg.imagem, hoje);
      if (leituraImg && !leituraImg.relevante) imagemIrrelevante = true;
      else if (leituraImg && leituraImg.pedidos.length) textoMsg = (textoMsg + ' pedido ' + leituraImg.pedidos.join(' ')).trim();
    }
    if (imagemIrrelevante) return Object.assign(base, { tipo: 'imagem_irrelevante', ignorada: true }); // figurinha/meme/foto pessoal: sem resposta e sem item
    const x = B.extrairPedidos(textoMsg);
    if (msg.tipo !== 'text' && !x.pedidos.length) { tipo = 'midia'; if (leituraImg && leituraImg.resumo) textoEquipe = 'Imagem: ' + leituraImg.resumo; resposta = leituraImg ? B.TEXTOS.imagemSemPedido : B.TEXTOS.midia; if (real && jaAvisou('midia|' + chave, agora, 10 * 60e3)) resposta = ''; } // imagem, PDF ou áudio sem número na legenda/nome do arquivo
    else {
      pedidos = x.pedidos; excedeu = x.excedeu;
      if (real && origem === 'ingest') await sugLer().catch(() => null);
      intencoes = B.detectarIntencoes(textoMsg, sugMem && sugMem.regras);
      let classe = B.tipoSemPedido(textoMsg), confirmouPedido = false, negouPedido = false;
      const chaveMenu = 'menu|' + chave, nOpcao = B.opcaoDoMenu(textoMsg);
      const mp = real ? await menuPendente(chaveMenu, agora) : null;
      veioDoMenu = Boolean(mp);
      // transferência / estoque: o número é do PRODUTO, não de um pedido, a menos que ela escreva "pedido"
      if (pedidos.length && (intencoes.includes('estoque') || (mp && mp.estado === 'opcao' && mp.opcao === 5)) && !/(?:\bpedidos?|\bped\b|\bpdd|\bpv)(?![a-z])/i.test(textoMsg)) pedidos = [];
      if (real && pedidos.length && confirmacoes.has(chave)) { confirmacoes.delete(chave); await confirmacoesGravar(chave, null); } // mandou o número: a pergunta pendente perde o sentido
      let menuResp = '', mostrarMenu = false, outrosSemPedido = '', simNaoSolto = false;
      if (mp && !pedidos.length && nOpcao) { menuResp = nOpcao === 5 ? B.comAvisoTransferencia(B.MENU_PERGUNTAS[nOpcao], agora) : B.MENU_PERGUNTAS[nOpcao]; await menuGravar(chaveMenu, { kind: 'menu', estado: 'opcao', opcao: nOpcao, em: agora }); } // escolheu uma opção: o bot pergunta só o que falta
      else if (mp && pedidos.length) { // mandou o pedido: vale a opção escolhida (prioridade, retirada, cancelamento, troca de peça, outros)
        if (mp.estado === 'opcao') { intencoes = [...new Set(intencoes.concat(B.MENU_INTENCOES[mp.opcao] || []))]; menuOutros = mp.opcao >= 5; }
        await menuGravar(chaveMenu, null);
      } else if (mp && mp.estado === 'opcao' && mp.opcao >= 5 && !['ciente', 'agradecimento'].includes(classe)) { // transferência ou outros, só com texto (sem pedido): a equipe lê e analisa
        const junto = (mp.texto ? mp.texto + ' | ' : '') + textoMsg;
        if (mp.opcao === 5 && !mp.perguntou && !B.temProdutoEQuantidade(junto)) { // só o código do produto: pergunta a quantidade UMA vez e guarda o que ela já disse
          menuResp = B.TEXTOS.transfFalta; await menuGravar(chaveMenu, { kind: 'menu', estado: 'opcao', opcao: 5, perguntou: true, texto: B.limparTexto(junto, 200), em: agora });
        } else { outrosSemPedido = mp.opcao === 6 ? B.TEXTOS.outrosAnotado : mp.opcao === 7 ? B.TEXTOS.sugestaoAnotada : B.comAvisoTransferencia(B.TEXTOS.transfAnotada, agora); textoEquipe = (mp.opcao === 7 ? 'SUGESTÃO: ' : mp.opcao === 5 ? 'ABASTECIMENTO: ' : '') + junto; await menuGravar(chaveMenu, null); }
      }
      if (real && !pedidos.length) { // resposta ("sim", "isso mesmo", "não é esse") à pergunta "é sobre o pedido X?": sempre tem retorno
        const sn = B.respostaConfirmacao(textoMsg);
        const pend = sn ? await confirmacaoPendente(chave, agora) : null;
        if (pend && sn === 'sim') { pedidos = pend.pedidos.slice(0, B.MAX_PEDIDOS); intencoes = pend.intencoes.slice(); confirmouPedido = true; }
        else if (pend && sn === 'nao') negouPedido = true;
        if (!pend && sn && !intencoes.length) simNaoSolto = true; // "sim, é esse" / "não, é outro" sem pergunta pendente: não devolve o menu
        if (pend) { confirmacoes.delete(chave); await confirmacoesGravar(chave, null); }
      }
      const leitura = ['cobranca', 'rastreio', 'urgente'].some((k) => intencoes.includes(k)), estoqueLongo = intencoes.includes('estoque') && B.temProdutoEQuantidade(textoMsg), alteracao = ['endereco', 'cancelar', 'estoque', 'substituto', 'retirada', 'emergencia', 'entrada'].some((k) => intencoes.includes(k) && !(k === 'estoque' && estoqueLongo)); // transferência com produto e quantidade na própria frase não é sobre um pedido
      let confirmar = null;
      if (negouPedido) { tipo = 'sem_pedido'; resposta = B.TEXTOS.confirmaNao; }
      else if (!pedidos.length && (leitura || alteracao)) { // "Conseguiu??", "coloca emergência": só consulta vale para o último pedido (até 2 h); alterar algo exige confirmar o pedido
        const u = ultimos.get(chave);
        const recente = u && agora - u.em < 2 * 36e5 && !/n[aã]o (?:localizei|achei|encontr)/i.test(textoMsg);
        if (recente && !alteracao) { pedidos = u.pedidos.slice(0, B.MAX_PEDIDOS); reaproveitou = true; }
        else if (recente) {
          confirmar = B.textoConfirmaPedido(u.pedidos.slice(0, B.MAX_PEDIDOS));
          if (real) { const pend = { pedidos: u.pedidos.slice(0, B.MAX_PEDIDOS), intencoes: intencoes.slice(), em: agora }; if (confirmacoes.size > 5000) confirmacoes.clear(); confirmacoes.set(chave, pend); await confirmacoesGravar(chave, pend); }
        }
        else if (/n[aã]o (?:localizei|achei|encontr)/i.test(textoMsg)) confirmar = B.TEXTOS.naoLocalizeiEla;
      }
      if (negouPedido) { /* resposta já definida acima */ }
      else if (!pedidos.length) {
        tipo = classe;
        const prim = ['cancelar', 'retirada', 'emergencia'].some((k) => intencoes.includes(k)), palavras = textoMsg.trim().split(/\s+/).length;
        if (menuResp) { tipo = 'sem_pedido'; resposta = menuResp; }
        else if (outrosSemPedido) { tipo = 'sem_pedido'; resposta = outrosSemPedido; alertar = 'duvida'; }
        else if (confirmar) resposta = confirmar;
        else if (classe === 'ciente' || simNaoSolto) resposta = '';
        else if (/^\s*sugest[aã]o\s*[:\-–]/i.test(textoMsg)) { resposta = B.TEXTOS.sugestaoAnotada; textoEquipe = 'SUGESTÃO: ' + textoMsg; alertar = 'duvida'; }
        else if (classe === 'agradecimento') resposta = real && jaAvisou('obrigado|' + chave, agora, 30 * 60e3) ? '' : B.agradecer(msg.id || textoMsg);
        else if (classe === 'bem') resposta = B.TEXTOS.bem;
        else if (classe === 'saudacao') { if (real && mp) resposta = B.TEXTOS.saudacaoCurta; else { resposta = B.textoMenu(B.saudacaoDaMensagem(textoMsg, agora)); mostrarMenu = true; } } // o menu aparece no máximo 1 vez a cada 30 minutos por pessoa
        else if (intencoes.includes('entrada')) { resposta = B.TEXTOS.entradaAnotada; alertar = 'entrada'; }
        else if (!prim && ['documento', 'humano', 'itens'].some((k) => intencoes.includes(k))) { resposta = B.TEXTOS.passeiEquipe; alertar = 'duvida'; } // nota, boleto, "me liga", mudança de itens: a equipe lê e responde
        else if (!prim && intencoes.includes('estoque') && B.temProdutoEQuantidade(textoMsg)) { resposta = B.comAvisoTransferencia(B.TEXTOS.transfAnotada, agora); alertar = 'duvida'; } // ela já disse produto, quantidade e filial: não pergunta de novo
        else {
          resposta = B.perguntaSemPedido(intencoes, x.ignorados) || (!intencoes.length && (palavras > 3 || (palavras >= 2 && /\?/.test(textoMsg))) ? (alertar = 'duvida', B.TEXTOS.duvidaEquipe) : null);
          if (!resposta) { if (real && mp) resposta = palavras <= 3 ? B.TEXTOS.semNumeroGenerica : B.TEXTOS.semPedido; else { resposta = B.textoMenu(''); mostrarMenu = true; } }
        }
        if (mostrarMenu && real) await menuGravar(chaveMenu, { kind: 'menu', estado: 'escolher', em: agora });
      }
    }
    if (real && origem === 'ingest' && tipo !== 'midia') await sugContar({ intencoes, duvida: alertar === 'duvida' ? textoMsg : '' });
    const novoItem = async (extra) => { // item na Central das solicitações (mesmo fluxo e lista das vendedoras), em nome da vendedora cadastrada
      if (!criarItem || !opc.ctx || !opc.ctx.solicitacoes) return null;
      try {
        const r = await opc.ctx.solicitacoes({ acao: 'whatsapp', pedidoPor: v.nome, pedidos, texto: '', textoMsg: extra.textoMsg || '', zap: Object.assign({ tel: B.mascararTelefone(telefone), hora, fonte: origem, simulacao: simulando, tipoMsg: tipo === 'midia' ? 'midia' : 'pedidos', int: intencoes }, extra.zap), pedidosInfo: extra.pedidosInfo, statusInicial: simulando ? 'concluida' : '' });
        if (r && r.erro) { console.error('Bot de WhatsApp: item não criado na Central: ' + r.erro); return { erro: r.erro }; }
        if (r && r.id && !simulando && extra.zap && extra.zap.alerta) await respGravar(r.id, B.telefoneE164(telefone), v && v.nome, agoraMs()); // a equipe responde na Central e o conector encaminha
        return r;
      } catch (e) { console.error('Bot de WhatsApp: falha ao criar o item na Central:', e && e.message); return { erro: 'falha' }; }
    };
    if (!pedidos.length) {
      let item = null, gravouLog = false;
      const trabalho1 = async () => {
        if (tipo === 'midia') item = await novoItem({ zap: {}, textoMsg: B.limparTexto(textoEquipe, 300), pedidosInfo: [] });
        else if (alertar) item = await novoItem({ zap: { alerta: alertar }, textoMsg: B.limparTexto(textoEquipe || textoMsg, 300), pedidosInfo: [] }); // a equipe precisa LER a mensagem: só neste caso o texto vai para a Central
        if (gravarLog) gravouLog = await registrar({ vid: v.id, quem: v.nome, telefone, tipo, pedidos: [], fixou: [], origem, mid: chaveMsg, agora, item: item && item.protocolo });
      };
      await trabalho1();
      return Object.assign(base, { tipo, resposta, gravou: gravouLog, item: item && !item.erro ? item : null });
    }

    // consulta (mesma lógica da Central das vendedoras): uma leitura da base e das ocorrências para todos os pedidos da mensagem
    const ocorr = await Promise.resolve(opc.ctx.ocorrencias()).catch(() => []);
    const resultados = [];
    let baseEm = '';
    for (const p of pedidos) {
      let r = null, erro = false;
      try { r = await opc.ctx.rastrear(p, ocorr); } catch (e) { erro = true; console.error('Bot de WhatsApp: erro ao consultar o pedido:', e && e.message); }
      if (r && r.atualizadoEm && !baseEm) baseEm = r.atualizadoEm;
      resultados.push({ pedido: p, r, erro, resumo: erro ? null : B.resumoDoPedido(r, p) });
    }
    if (resultados.every((x) => x.erro)) {
      const g = gravarLog ? await registrar({ vid: v.id, quem: v.nome, telefone, tipo: 'erro', pedidos, fixou: [], origem, mid: chaveMsg, agora }) : false;
      return Object.assign(base, { tipo: 'erro', pedidos, resposta: B.TEXTOS.erro, gravou: g });
    }

    // avisos a outros telefones (Retira e Expedição): só pelo conector; o simulador mostra o texto mas não envia
    const dest = origem === 'ingest' || simulando ? destinosAviso() : {};
    const enc = B.decidirEncaminhamentos({ resultados, intencoes, nome: v.nome, textoMsg, destinos: dest });
    if (real && origem === 'ingest' && dest.retira) { // pedido fora da base na hora: guarda para conferir de novo e avisar o Retira/Expedição quando aparecer
      const faltam = resultados.filter((x) => x.resumo && !x.resumo.encontrado && !x.resumo.concluido).map((x) => x.pedido);
      const cobra = ['cobranca', 'urgente', 'rastreio', 'emergencia'].some((k) => intencoes.includes(k));
      if (faltam.length && (intencoes.includes('retirada') || cobra)) await reverGravar(faltam.map((p) => ({ pedido: p, ints: intencoes.filter((k) => ['retirada', 'cobranca', 'urgente', 'rastreio', 'emergencia'].includes(k)), nome: B.limparTexto(v.nome, 40), textoMsg: B.limparTexto(textoMsg, 220) })), agora);
    }
    const aEnviar = [];
    for (const e of enc.envios) {
      const k = e.destino + '|' + e.pedido;
      if (real && agora - (encaminhados.get(k) || 0) < 3 * 36e5) continue;
      aEnviar.push(e);
    }

    // decide e (quando fixar) fixa, dentro da fila: nada de dois pedidos iguais fixados ao mesmo tempo
    const decisoes = resultados.map((x) => ({ pedido: x.pedido, situacao: x.resumo ? x.resumo.situacao : 'erro', fixacao: !x.resumo ? 'nenhuma' : x.resumo.concluido ? 'concluido' : 'nenhuma' }));
    const fixados = [], fixaria = []; let gravouLog = false, item = null, saiu = '';
    const trabalho = async () => {
      const candidatos = resultados.filter((x) => x.resumo && !x.resumo.concluido && (x.resumo.encontrado || (x.resumo.situacao === 'nao_achado' && (veioDoMenu || /(?<!\d)0\d{4,7}(?!\d)/.test(textoMsg) || /(?:\bpedidos?|\bped\b|\bpdd|\bpv)(?![a-z])/i.test(textoMsg))))); // pedido que NÃO está na base só é fixado se ela escreveu "pedido" (ou veio do menu): um número qualquer não ocupa a lista de fixados. Todo pedido em aberto citado é fixado (cancelamento também: a equipe precisa ver)
      const dia = fixar || gravarLog ? B.normalizarDia(await d.objLoadParaGravar(arquivoDoDia(hoje)), hoje) : await diaLer(hoje);
      if (real && chaveMsg && await idJaGravado(dia, chaveMsg, hoje, agora)) return 'duplicada';
      if (candidatos.length) {
        const rotuloNota = intencoes.includes('cancelar') ? 'CANCELAR · ' : intencoes.includes('emergencia') ? (intencoes.includes('carencia') ? (/emerg[eê]nc/i.test(textoMsg) ? 'EMERGÊNCIA/CARÊNCIA? · ' : 'CARÊNCIA? · ') : 'EMERGÊNCIA? · ') : intencoes.includes('entrada') ? 'ENTRADA · ' : intencoes.includes('retirada') ? 'RETIRADA · ' : intencoes.includes('urgente') ? 'PRIORIDADE · ' : '';
        const destaque = /^(CANCELAR|EMERGÊNCIA|CARÊNCIA|PRIORIDADE)/.test(rotuloNota), baseRotulo = rotuloNota.replace(/[?· ]+$/, ''); // no painel Fixados estes piscam
        const decidir = async (itens) => {
          let atuais = itens, mudou = false, diaTemp = dia;
          for (const x of candidatos) {
            const dec = B.decidirFixacao({ resumo: x.resumo, pedido: x.pedido, itensFixados: atuais, dia: diaTemp, vid: v.id, limites: cfg.limites });
            const alvo = decisoes.find((y) => y.pedido === x.pedido);
            alvo.fixacao = dec.motivo;
            if (!dec.fixa) { // já fixado (por ela mesma, por outra pessoa ou ontem): se agora é cancelamento, a observação do pedido passa a dizer isso
              if (fixar && destaque && ['ja_fixado', 'ja_hoje'].includes(dec.motivo)) { // já estava fixado: a observação passa a dizer o que ela pediu agora (cancelamento vence os demais)
                const marcado = atuais.map((i) => (i.pedido === x.pedido && !/CANCELAR/.test(i.nota || '') && !(i.nota || '').includes(baseRotulo) ? Object.assign({}, i, { nota: (rotuloNota + 'Solicitado por ' + v.nome + ' via WhatsApp' + (i.nota ? ' · ' + i.nota : '')).slice(0, 120) }) : i));
                if (marcado.some((i, n) => i !== atuais[n])) { atuais = marcado; mudou = true; }
              }
              continue;
            }
            fixaria.push(x.pedido);
            if (!fixar) { atuais = atuais.concat([{ pedido: x.pedido }]); diaTemp = Object.assign({}, diaTemp, { fixacoes: diaTemp.fixacoes.concat([{ vid: v.id, pedido: x.pedido }]) }); continue; } // simulação: conta como se tivesse fixado (limite do dia e repetidos na mesma mensagem)
            const res = Fixados.fixarDeOrigem(atuais, { pedido: x.pedido, nota: (x.resumo.encontrado ? '' : 'NÃO ACHADO NO SC9 · ') + rotuloNota + 'Solicitado por ' + v.nome + ' via WhatsApp', por: 'WhatsApp · ' + v.nome, origem: 'whatsapp', vid: v.id }, agora, B.MAX_FIXADOS_BOT);
            if (res.fixou) { atuais = res.itens; mudou = true; fixados.push(x.pedido); diaTemp = Object.assign({}, diaTemp, { fixacoes: diaTemp.fixacoes.concat([{ vid: v.id, pedido: x.pedido }]) }); } else alvo.fixacao = res.motivo === 'lista_cheia' ? 'lista_cheia' : 'ja_fixado';
          }
          return { itens: atuais, mudou };
        };
        if (fixar) {
          try {
            await d.comFila('pedidos-fixados', async () => {
              const r = await decidir(Fixados.normalizarLista(await d.objLoadParaGravar(OBJ_FIXADOS)));
              if (r.mudou) await d.objSave(OBJ_FIXADOS, { itens: r.itens });
            });
          } catch (e) { console.error('Bot de WhatsApp: falha ao fixar:', e && e.message); fixados.length = 0; for (const x of decisoes) if (x.fixacao === 'fixou') x.fixacao = 'falha'; }
        } else await decidir(await fixadosLer());
      }
      // item na Central: pedidos citados, situação de cada um quando perguntou e o que o bot fez; a resposta sugerida é montada na hora de abrir o item
      const fx = {}; for (const y of decisoes) fx[y.pedido] = y.fixacao;
      const saiu_ = (x) => Array.isArray(x.r && x.r.etapas) && x.r.etapas.some((e) => e.cod === 'saida' && e.estado === 'feita');
      const prometeu = !intencoes.includes('emergencia') && resultados.some((x) => x.resumo && !x.resumo.concluido && !saiu_(x) && ['fixou', 'ja_fixado', 'ja_hoje', 'limite', 'lista_cheia', 'falha'].includes(fx[x.pedido])); // o texto disse "vou pedir prioridade": o item da Central sobe junto, mesmo que a fixação tenha falhado
      const equipeLe = B.paraEquipe(intencoes, textoMsg); // nota/boleto, mudar item, "me liga", reclamação: a equipe precisa LER a mensagem
      item = await novoItem({ textoMsg: intencoes.includes('entrada') || menuOutros || equipeLe ? B.limparTexto(textoMsg, 300) : '', zap: { fx, prio: prometeu && !equipeLe, alerta: intencoes.includes('entrada') ? 'entrada' : menuOutros || equipeLe ? 'duvida' : undefined, enc: Object.keys(enc.avisos).length ? [...new Set(Object.values(enc.avisos).flatMap((a) => Object.keys(a)))] : undefined }, pedidosInfo: resultados.map((x) => ({ pedido: x.pedido, etapa: x.r && x.r.etapa, naoAchado: !x.resumo || !x.resumo.encontrado })) });
      if (gravarLog) {
        try {
          const novo = B.registrarInteracao(dia, { em: agora, vid: v.id, quem: v.nome, telefone, tipo: 'pedidos', pedidos, fixou: fixados, origem, mid: chaveMsg, item: item && item.protocolo });
          await d.objSave(arquivoDoDia(hoje), novo); gravouLog = true;
        } catch (e) { console.error('Bot de WhatsApp: falha ao gravar o registro do dia:', e && e.message); }
      }
      return 'ok';
    };
    saiu = fixar || gravarLog ? await d.comFila('whatsapp-bot', trabalho) : await trabalho();
    if (saiu === 'duplicada') return Object.assign(base, { duplicada: true, ignorada: true });
    if (real && origem === 'ingest' && saiu === 'ok') { // confirmação do fim do dia: todo pedido em aberto em que o bot disse "vou pedir prioridade" (também o que já estava fixado), não só o recém-fixado
      const paraConfirmar = [...new Set(fixados.concat(resultados.filter((x) => x.resumo && !x.resumo.concluido && ['ja_fixado', 'ja_hoje'].includes((decisoes.find((y) => y.pedido === x.pedido) || {}).fixacao)).map((x) => x.pedido)))];
      if (paraConfirmar.length) await acompGravar(B.telefoneE164(msg.de), paraConfirmar, v && v.nome, agora, Object.fromEntries(resultados.filter((x) => x.r && !x.erro).map((x) => [x.pedido, B.etapaDoPedido(x.r)])));
    }
    if (real && pedidos.length && !resultados.every((x) => x.erro)) { if (ultimos.size > 5000) ultimos.clear(); ultimos.set(chave, { pedidos: pedidos.slice(), em: agora }); }
    if (real) for (const e of aEnviar) encaminhados.set(e.destino + '|' + e.pedido, agora);
    const blocos = resultados.map((x) => B.blocoPedido(x.erro ? null : x.r, x.pedido, { intencoes, textoMsg, reclama: B.temReclamacao(textoMsg), equipeLe: B.paraEquipe(intencoes, textoMsg), avisos: enc.avisos[x.pedido], baseEm: x.r && x.r.atualizadoEm || baseEm, fixacao: x.erro ? '' : fixacaoDoTexto(decisoes.find((y) => y.pedido === x.pedido).fixacao, fixaria.includes(x.pedido)), limiteDia: cfg.limites.fixadosPorDia }));
    resultados.forEach((x, i) => { if (x.erro) blocos[i] = '*Pedido ' + x.pedido + '*\n' + B.TEXTOS.erro; });
    const texto = B.montarResposta({ blocos, excedeu, baseEm, agora, algumEncontrado: resultados.some((x) => x.resumo && x.resumo.encontrado), saudacao: B.saudacaoDaMensagem(msg.texto, agora), abertura: reaproveitou ? B.textoAbertura(pedidos) : '' });
    return Object.assign(base, { tipo: 'pedidos', pedidos, decisoes, resposta: texto, fixou: fixados, fixaria, gravou: gravouLog, item: item && !item.erro ? item : null, encaminhar: aEnviar.map((e) => ({ para: e.para, texto: e.texto, destino: e.destino, pedido: e.pedido })) });
  }
  // Cadastro automático: dentro da fila do cadastro, relendo o arquivo (quem chegou junto não duplica). Devolve a vendedora (nova ou já existente) ou null.
  async function cadastrarAutomatico(telefone, nome, agora) {
    try {
      let achada = null;
      await d.comFila('whatsapp-bot-config', async () => {
        const atual = B.normalizarConfig(await d.objLoadParaGravar(OBJ_CFG));
        const ja = B.acharVendedora(atual, telefone);
        if (ja) { achada = ja; return; }
        const r = B.cadastrarAutomatico(atual, { telefone, nome }, { em: agora });
        if (!r) return;
        await d.objSave(OBJ_CFG, r.cfg); achada = r.vendedora;
      });
      return achada && achada.ativo ? achada : null;
    } catch (e) { console.error('Bot de WhatsApp: falha no cadastro automático:', e && e.message); return null; }
  }
  // código da decisão -> texto da linha de acompanhamento. Na simulação sem gravar, "fixou" aparece como o bot responderia se fixasse.
  function fixacaoDoTexto(motivo, fixaria) {
    if (motivo === 'fixou') return fixaria ? 'fixou' : '';
    if (['ja_fixado', 'ja_hoje', 'limite', 'lista_cheia', 'falha'].includes(motivo)) return motivo;
    return '';
  }
  async function idJaGravado(dia, id, hoje, agora) {
    if (dia.ids.includes(id)) return true;
    const horaSP = Number(new Date(agora).toLocaleTimeString('en-GB', { timeZone: B.FUSO, hour: '2-digit', hour12: false }).slice(0, 2));
    if (horaSP < 6) { const ontem = B.diaSP(agora - 24 * 3600e3); if (ontem !== hoje && (await diaLer(ontem)).ids.includes(id)) return true; }
    return false;
  }
  // registro de interação sem pedido (saudação, mídia, limite, erro): dentro da fila; devolve se gravou
  async function registrar({ vid, quem, telefone, tipo, pedidos, fixou, origem, mid, agora, item }) {
    try {
      return await d.comFila('whatsapp-bot', async () => {
        const hoje = B.diaSP(agora), dia = B.normalizarDia(await d.objLoadParaGravar(arquivoDoDia(hoje)), hoje);
        if (mid && origem !== 'simulador' && await idJaGravado(dia, mid, hoje, agora)) return false;
        await d.objSave(arquivoDoDia(hoje), B.registrarInteracao(dia, { em: agora, vid, quem, telefone, tipo, pedidos, fixou, origem, mid: origem === 'simulador' ? '' : mid, item }));
        return true;
      });
    } catch (e) { console.error('Bot de WhatsApp: falha ao gravar o registro do dia:', e && e.message); return false; }
  }

  /* Resposta sugerida de um item da Central (origem WhatsApp): refeita na hora, com a situação ATUAL do pedido, e com o que o bot fez quando a vendedora perguntou. */
  async function respostaSugerida(linha, ctx) {
    const zap = linha.zap || {};
    if (zap.tipoMsg === 'midia') return B.TEXTOS.midia;
    const ocorr = await Promise.resolve(ctx.ocorrencias()).catch(() => []);
    const blocos = []; let baseEm = '', achou = false;
    for (const p of (linha.pedidos || []).map((x) => x.pedido)) {
      let r = null;
      try { r = await ctx.rastrear(p, ocorr); } catch { r = null; }
      if (r && r.atualizadoEm && !baseEm) baseEm = r.atualizadoEm;
      const res = r ? B.resumoDoPedido(r, p) : null; if (res && res.encontrado) achou = true;
      blocos.push(r ? B.blocoPedido(r, p, { intencoes: zap.int || [], baseEm: r.atualizadoEm, fixacao: fixacaoDoTexto((zap.fx || {})[p], true), limiteDia: LIMITES_ATUAIS().fixadosPorDia }) : '*Pedido ' + p + '*\n' + B.TEXTOS.erro);
    }
    return B.montarResposta({ blocos, excedeu: false, baseEm, agora: agoraMs(), algumEncontrado: achou });
  }
  const LIMITES_ATUAIS = () => limitesCache;
  let limitesCache = B.LIMITES_PADRAO;

  /* ---------- envio (Cloud API) ---------- */
  async function enviar(para, texto) {
    const e = E(), id = e.WHATSAPP_PHONE_ID, token = e.WHATSAPP_TOKEN;
    if (!id || !token) { estadoEnvio.ultimo = { em: new Date().toISOString(), ok: false, status: 0, motivo: 'credenciais ausentes' }; console.error('Bot de WhatsApp: envio não feito (WHATSAPP_TOKEN ou WHATSAPP_PHONE_ID ausente).'); return false; }
    const url = String(e.WHATSAPP_GRAPH_BASE || 'https://graph.facebook.com').replace(/\/+$/, '') + '/' + versaoApi() + '/' + encodeURIComponent(id) + '/messages';
    try {
      const r = await http(url, { method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: String(para), type: 'text', text: { preview_url: false, body: texto } }), signal: AbortSignal.timeout(TIMEOUT_ENVIO_MS) });
      estadoEnvio.ultimo = { em: new Date().toISOString(), ok: Boolean(r && r.ok), status: r ? r.status : 0 };
      if (!r || !r.ok) console.error('Bot de WhatsApp: a Meta recusou o envio (HTTP ' + (r ? r.status : '?') + ').');
      return Boolean(r && r.ok);
    } catch (err) { estadoEnvio.ultimo = { em: new Date().toISOString(), ok: false, status: 0, motivo: 'falha de rede' }; console.error('Bot de WhatsApp: falha de rede ao enviar:', err && err.name); return false; }
  }

  /* ---------- payload da Meta ---------- */
  // Campos conforme a documentação oficial (messages webhook): object="whatsapp_business_account"; entry[].changes[] com field="messages";
  // value.metadata.phone_number_id; value.messages[] { from, id, timestamp, type, text.body }; value.statuses[] (entrega/leitura) é ignorado.
  // Texto lido da mensagem: corpo (texto) ou legenda e nome do arquivo (imagem/documento/vídeo), para achar o número do pedido ("PV_370142.pdf").
  function textoDaMensagem(m) {
    const t = typeof m.type === 'string' ? m.type : '';
    if (t === 'text') return m.text && typeof m.text.body === 'string' ? m.text.body : '';
    const o = m[t];
    if (!o || typeof o !== 'object') return '';
    return ['caption', 'filename'].map((k) => (typeof o[k] === 'string' ? o[k] : '')).filter(Boolean).join(' ');
  }
  function mensagensDoPayload(p) {
    const r = [], meu = String(E().WHATSAPP_PHONE_ID || '');
    if (!p || p.object !== 'whatsapp_business_account' || !Array.isArray(p.entry)) return r;
    for (const en of p.entry) for (const ch of (en && Array.isArray(en.changes) ? en.changes : [])) {
      if (!ch || ch.field !== 'messages' || !ch.value) continue;
      const v = ch.value, pid = v.metadata && v.metadata.phone_number_id;
      const nomes = new Map((Array.isArray(v.contacts) ? v.contacts : []).filter((c) => c && typeof c.wa_id === 'string' && c.profile && typeof c.profile.name === 'string').map((c) => [c.wa_id.slice(0, 20), c.profile.name.slice(0, 60)])); // nome do perfil do WhatsApp (usado só no cadastro automático)
      if (meu && String(pid || '') !== meu) continue; // evento de outro número da mesma conta: não é deste bot
      for (const m of (Array.isArray(v.messages) ? v.messages : [])) {
        if (!m || typeof m.from !== 'string' || typeof m.id !== 'string' || typeof m.type !== 'string') continue;
        r.push({ de: m.from.slice(0, 20), nome: nomes.get(m.from.slice(0, 20)) || '', id: m.id.slice(0, 200), hora: m.timestamp, tipo: m.type.slice(0, 20), texto: textoDaMensagem(m).slice(0, B.MAX_TEXTO) });
        if (r.length >= MAX_MENSAGENS_POR_ENVIO) return r;
      }
    }
    return r;
  }
  async function processarPayload(payload, ctx) {
    for (const m of mensagensDoPayload(payload)) {
      try {
        const r = await atender(m, { origem: 'whatsapp', ctx });
        // Resposta automática: OPCIONAL e desligada por padrão (BOT_WHATSAPP_RESPONDE=1). Sem ela a equipe acompanha pela Central e responde (ou copia a resposta sugerida).
        if (r.resposta && responde()) {
          const ok = await enviar(m.de, r.resposta);
          if (ok && r.item && r.item.id && ctx && ctx.solicitacoes) await ctx.solicitacoes({ acao: 'status', id: r.item.id, status: 'concluida', resposta: 'Respondido automaticamente pelo bot de WhatsApp.' }).catch((e) => console.error('Bot de WhatsApp: item não marcado como respondido:', e && e.message));
        }
      } catch (e) {
        console.error('Bot de WhatsApp: erro ao atender uma mensagem:', e && e.message);
        if (responde()) { try { await enviar(m.de, B.TEXTOS.erro); } catch { /* já registrado acima */ } }
      }
    }
  }
  const emSegundoPlano = (p) => { const t = p.catch((e) => console.error('Bot de WhatsApp (segundo plano):', e && e.message)).finally(() => pendentes.delete(t)); pendentes.add(t); return t; };

  /* ---------- rotas ---------- */
  const limiteAdminExcedido = (chave, max, janelaMs) => {
    const t = agoraMs(), r = limiteAdmin.get(chave);
    if (!r || t - r.inicio > janelaMs) { limiteAdmin.set(chave, { inicio: t, n: 1 }); return false; }
    r.n++; return r.n > max;
  };
  async function webhook(req, res, method, ctx) {
    if (!ativo()) return d.sendJson(res, 404, { error: 'não encontrado' });
    const e = E();
    if (method === 'GET') {
      const q = new URL(req.url, 'http://x').searchParams, desafio = String(q.get('hub.challenge') || '');
      const ok = q.get('hub.mode') === 'subscribe' && e.WHATSAPP_VERIFY_TOKEN && iguaisSeguro(q.get('hub.verify_token') || '', e.WHATSAPP_VERIFY_TOKEN) && /^[A-Za-z0-9_.\-]{1,200}$/.test(desafio);
      if (!ok) return d.sendJson(res, 403, { error: 'verificação recusada' });
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(desafio), 'X-Content-Type-Options': 'nosniff' });
      return res.end(desafio);
    }
    if (method !== 'POST') return d.sendJson(res, 405, { error: 'método não permitido' });
    let corpo;
    try { corpo = await lerCorpoCru(req, LIMITE_CORPO_WEBHOOK); } catch (err) { return d.sendJson(res, err && err.status === 413 ? 413 : 400, { error: err && err.status === 413 ? 'corpo excede o limite' : 'envio interrompido' }); }
    if (!assinaturaValida(corpo, req.headers['x-hub-signature-256'], e.WHATSAPP_APP_SECRET)) return d.sendJson(res, 401, { error: 'assinatura inválida' });
    let payload;
    try { payload = JSON.parse(corpo.toString('utf8')); } catch { return d.sendJson(res, 400, { error: 'JSON inválido' }); }
    d.sendJson(res, 200, { ok: true }); // responde rápido: o processamento e o envio seguem em segundo plano
    emSegundoPlano(processarPayload(payload, ctx));
    return true;
  }

  let avisouTokenFraco = false;
  const falhasToken = new Map();
  const tokenInvalidoDemais = (ip) => { const t = agoraMs(), r = falhasToken.get(ip); return Boolean(r && t - r.inicio < 10 * 60e3 && r.n >= 20); };
  const registraFalhaToken = (ip) => { const t = agoraMs(), r = falhasToken.get(ip); if (!r || t - r.inicio > 10 * 60e3) falhasToken.set(ip, { inicio: t, n: 1 }); else r.n++; if (falhasToken.size > 2000) falhasToken.clear(); };
  /* POST /api/whatsapp/ingest { id, telefone, texto, hora, tipo }: ponto de entrada ÚNICO para qualquer fonte (conector local, colagem na tela). A mesma função interna (atender) do webhook da Meta.
   * Autenticação: cabeçalho X-Ingest-Token (ou Authorization: Bearer) = WHATSAPP_INGEST_TOKEN, comparado em tempo constante (exige BOT_WHATSAPP_ATIVO=1); ou administrador logado (colagem manual). */
  async function ingest(req, res, ctx) {
    const e = E(), cab = String(req.headers['x-ingest-token'] || '').trim() || (/^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || '')) || [])[1] || '';
    const xff = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean), saltos = Math.max(0, Number(e.TRUST_PROXY_HOPS) || 0); // o primeiro IP da lista o cliente forja; com TRUST_PROXY_HOPS vale o que o proxy anotou (contado do fim)
    let origem, ip = !xff.length ? String(req.socket.remoteAddress || '') : saltos > 0 ? xff[Math.max(0, xff.length - saltos)] : xff[0];
    if (cab) {
      if (!ativo()) return d.sendJson(res, 404, { error: 'não encontrado' });
      const tokenCerto = Boolean(e.WHATSAPP_INGEST_TOKEN) && iguaisSeguro(cab, e.WHATSAPP_INGEST_TOKEN); // o token certo nunca fica bloqueado (quem forja X-Forwarded-For não consegue trancar o conector); o bloqueio só vale para token errado
      if (!tokenCerto && tokenInvalidoDemais(ip)) return d.sendJson(res, 429, { error: 'Muitas tentativas com token inválido. Aguarde alguns minutos.' });
      if (!tokenCerto) { registraFalhaToken(ip); return d.sendJson(res, 401, { error: 'token inválido' }); }
      if (String(e.WHATSAPP_INGEST_TOKEN).length < 32 && !avisouTokenFraco) { avisouTokenFraco = true; console.warn('Bot de WhatsApp: WHATSAPP_INGEST_TOKEN tem menos de 32 caracteres; troque por um token longo e aleatório (mesmo valor no conector).'); }
      origem = 'ingest';
    } else {
      const sess = await d.exigir(req, res, ['admin']); if (!sess) return;
      origem = 'colagem';
    }
    let corpo;
    try { corpo = await d.readJsonBody(req); } catch (err) { return d.sendJson(res, 400, { error: err.message || 'JSON inválido' }); }
    corpo = corpo && typeof corpo === 'object' && !Array.isArray(corpo) ? corpo : {};
    if (corpo.acao === 'respostas_equipe') { // o conector busca respostas que a equipe escreveu na Central para encaminhar à vendedora (só com o token do conector)
      if (origem !== 'ingest') return d.sendJson(res, 403, { error: 'ação permitida apenas ao conector' });
      return d.sendJson(res, 200, { ok: true, avisos: await respostasEquipe(ctx).catch((e) => { console.error('Bot de WhatsApp: respostas da equipe:', e && e.message); return []; }) });
    }
    if (corpo.acao === 'acompanhar') { // o conector pergunta, no fim do dia, o que avisar às vendedoras que pediram prioridade (só com o token do conector)
      if (origem !== 'ingest') return d.sendJson(res, 403, { error: 'ação permitida apenas ao conector' });
      return d.sendJson(res, 200, { ok: true, avisos: await acompanhar(ctx).catch((e) => { console.error('Bot de WhatsApp: acompanhamento:', e && e.message); return []; }) });
    }
    if (corpo.acao === 'reverificar') { // o conector pede, em horário comercial, os avisos internos dos pedidos que não estavam no SC9 e apareceram (só com o token do conector)
      if (origem !== 'ingest') return d.sendJson(res, 403, { error: 'ação permitida apenas ao conector' });
      return d.sendJson(res, 200, { ok: true, encaminhar: await reverificar(ctx).catch((e) => { console.error('Bot de WhatsApp: reconferência:', e && e.message); return []; }) });
    }
    if (corpo.acao === 'respondida') { // o conector avisa que ENVIOU a resposta: o item da Central é encerrado como no canal oficial (só com o token do conector)
      if (origem !== 'ingest') return d.sendJson(res, 403, { error: 'ação permitida apenas ao conector' });
      const itemId = typeof corpo.item === 'string' ? corpo.item : '';
      if (!/^[\w.:\-]{1,80}$/.test(itemId)) return d.sendJson(res, 400, { error: 'Informe "item" (o id do item da Central).' });
      let podeFechar = false; // só fecha item que o próprio bot abriu pelo WhatsApp e que ninguém da equipe assumiu ainda
      try { const linhas = ctx && ctx.solicitacoesLer ? await Promise.resolve(ctx.solicitacoesLer()) : null; const l = Array.isArray(linhas) ? linhas.find((x) => x && x.id === itemId) : null; podeFechar = Boolean(l && l.zap && ['ingest', 'whatsapp'].includes(l.zap.fonte) && !l.zap.simulacao && l.status === 'recebida'); } catch { podeFechar = false; }
      if (!podeFechar) return d.sendJson(res, 200, { ok: true, ignorado: true });
      if (ctx && ctx.solicitacoes) await ctx.solicitacoes({ acao: 'status', id: itemId, status: 'concluida', resposta: 'Respondido automaticamente pelo conector de WhatsApp.' }).catch((e) => console.error('Bot de WhatsApp: item não marcado como respondido:', e && e.message));
      return d.sendJson(res, 200, { ok: true });
    }
    const tel = B.telefoneE164(corpo.telefone);
    if (!tel) return d.sendJson(res, 400, { error: 'Informe "telefone" em formato internacional (por exemplo: +5511900000000).' });
    const id = corpo.id == null ? '' : String(corpo.id).slice(0, 200);
    if (origem === 'ingest' && !id) return d.sendJson(res, 400, { error: 'Informe "id" (identificador único da mensagem, usado para não processar duas vezes).' });
    const tipo = corpo.tipo == null || corpo.tipo === '' ? 'text' : String(corpo.tipo).slice(0, 20);
    if (!/^[a-z_]{2,20}$/.test(tipo)) return d.sendJson(res, 400, { error: 'Tipo inválido.' });
    if (tipo === 'text' && typeof corpo.texto !== 'string') return d.sendJson(res, 400, { error: 'Informe "texto" (a mensagem recebida).' });
    if (tipo === 'text' && corpo.texto.length > B.MAX_TEXTO * 2) return d.sendJson(res, 413, { error: 'Texto muito longo.' });
    // para imagem, PDF e vídeo vale a legenda e o nome do arquivo (ex.: "PV_370142.pdf"), como no webhook oficial
    const r = await atender({ de: tel, id, tipo, texto: typeof corpo.texto === 'string' ? corpo.texto.slice(0, B.MAX_TEXTO) : '', hora: corpo.hora, nome: typeof corpo.nome === 'string' ? corpo.nome.slice(0, 60) : '', imagem: origem === 'ingest' && tipo === 'image' && corpo.imagem && typeof corpo.imagem === 'object' ? { mime: String(corpo.imagem.mime || '').slice(0, 30), b64: typeof corpo.imagem.b64 === 'string' ? corpo.imagem.b64 : '' } : null }, { origem, ctx });
    if (origem === 'ingest' && r.vendedora && !r.duplicada && typeof d.diarioGravar === 'function') { // diário de 7 dias para a análise semanal (sem telefone nem nome)
      const txt = typeof corpo.texto === 'string' ? B.limparTexto(corpo.texto, 300) : '';
      d.diarioGravar({ vid: String(r.vendedora.id || '').slice(0, 40), origem, tipo: String(r.tipo || tipo || '').slice(0, 20), texto: txt, intencoes: B.detectarIntencoes(txt), pedidos: (r.pedidos || []).map(String).slice(0, 5), resposta: String(r.resposta || '').slice(0, 400), desfecho: r.ignorada ? 'ignorada' : !r.resposta ? 'sem_resposta' : r.item ? 'central' : (r.fixou || []).length ? 'fixou' : 'respondeu' }).catch(() => {});
    }
    return d.sendJson(res, 200, { ok: true, duplicada: r.duplicada, autorizada: Boolean(r.vendedora), tipo: r.tipo, pedidos: r.pedidos, fixou: r.fixou, item: r.item ? { id: r.item.id, protocolo: r.item.protocolo, repetida: Boolean(r.item.duplicado) } : null, respostaSugerida: r.resposta, encaminhar: origem === 'ingest' ? r.encaminhar : undefined });
  }

  // Devolve true sempre que a rota é do bot (a resposta já foi enviada); false só para rotas que não são dele.
  async function tratar(req, res, pathname, method, ctx) {
    if (!ROTAS.has(pathname)) return false;
    await tratarRota(req, res, pathname, method, ctx);
    return true;
  }
  async function tratarRota(req, res, pathname, method, ctx) {
    if (pathname === '/api/whatsapp/webhook') { await webhook(req, res, method, ctx); return true; }
    if (pathname === '/api/whatsapp/ingest') { if (method !== 'POST') { d.sendJson(res, 405, { error: 'método não permitido' }); return true; } try { await ingest(req, res, ctx); } catch (e) { d.sendJson(res, 500, d.erroPublico(e, 'erro no bot de WhatsApp')); } return true; }
    const sess = await d.exigir(req, res, ['admin']); if (!sess) return true;
    res.setHeader('Cache-Control', 'no-store');
    const por = sess.nome || sess.usuario || 'administrador';
    try {
      if (pathname === '/api/whatsapp/estado' && method === 'GET') {
        const e = E(), cfg = await config(), hoje = B.diaSP(agoraMs()), dia = await diaLer(hoje);
        const meta = Boolean(e.WHATSAPP_VERIFY_TOKEN && e.WHATSAPP_APP_SECRET);
        return d.sendJson(res, 200, {
          ativo: ativo(), responde: responde(), versaoApi: versaoApi(), webhook: '/api/whatsapp/webhook', ingest: '/api/whatsapp/ingest',
          variaveis: { BOT_WHATSAPP_ATIVO: ativo(), BOT_WHATSAPP_RESPONDE: E().BOT_WHATSAPP_RESPONDE === '1', WHATSAPP_VERIFY_TOKEN: Boolean(e.WHATSAPP_VERIFY_TOKEN), WHATSAPP_APP_SECRET: Boolean(e.WHATSAPP_APP_SECRET), WHATSAPP_TOKEN: Boolean(e.WHATSAPP_TOKEN), WHATSAPP_PHONE_ID: Boolean(e.WHATSAPP_PHONE_ID), WHATSAPP_INGEST_TOKEN: Boolean(e.WHATSAPP_INGEST_TOKEN) },
          prontoWebhook: ativo() && meta, prontoResposta: responde() && meta && Boolean(e.WHATSAPP_TOKEN && e.WHATSAPP_PHONE_ID), prontoIngest: ativo() && Boolean(e.WHATSAPP_INGEST_TOKEN),
          limites: cfg.limites, padraoLimites: B.LIMITES_PADRAO, faixas: B.FAIXAS,
          hoje: { dia: hoje, interacoes: dia.interacoes.length, fixacoes: dia.fixacoes.length },
          vendedoras: { ativas: cfg.vendedoras.filter((x) => x.ativo).length, total: cfg.vendedoras.length },
          ultimoEnvio: estadoEnvio.ultimo, agora: new Date(agoraMs()).toISOString()
        });
      }
      if (pathname === '/api/whatsapp/config') {
        if (method === 'GET') {
          const cfg = await config(), etag = B.etagDe(cfg);
          res.setHeader('ETag', etag);
          if (String(req.headers['if-none-match'] || '').split(',').map((x) => x.trim()).includes(etag)) { res.writeHead(304, { ETag: etag, 'Cache-Control': 'no-store' }); return res.end(); }
          return d.sendJson(res, 200, visaoConfig(cfg));
        }
        if (method !== 'POST') return d.sendJson(res, 405, { error: 'método não permitido' });
        const quero = String(req.headers['if-match'] || '').trim();
        if (!quero) return d.sendJson(res, 428, { error: 'Atualize a tela antes de salvar (o cadastro mudou ou a versão não foi informada).' });
        const corpo = await d.readJsonBody(req).catch((e) => { throw Object.assign(e, { status: 400 }); });
        let saida;
        await d.comFila('whatsapp-bot-config', async () => {
          const atual = B.normalizarConfig(await d.objLoadParaGravar(OBJ_CFG)), etagAtual = B.etagDe(atual);
          if (quero !== etagAtual) { saida = { status: 412, corpo: Object.assign({ error: 'O cadastro foi alterado por outra pessoa. A tela foi atualizada: confira e salve de novo.' }, visaoConfig(atual)), etag: etagAtual }; return; }
          const nova = B.aplicarAcao(atual, corpo, { por, em: agoraMs() });
          await d.objSave(OBJ_CFG, nova);
          saida = { status: 200, corpo: visaoConfig(nova), etag: B.etagDe(nova) };
        });
        res.setHeader('ETag', saida.etag);
        return d.sendJson(res, saida.status, saida.corpo);
      }
      if (pathname === '/api/whatsapp/simular' && method === 'POST') {
        if (limiteAdminExcedido('sim|' + por, 60, 60e3)) return d.sendJson(res, 429, { error: 'Muitas simulações seguidas. Aguarde um instante.' });
        const corpo = await d.readJsonBody(req).catch((e) => { throw Object.assign(e, { status: 400 }); });
        const tel = B.telefoneE164(corpo && corpo.telefone);
        if (!tel) return d.sendJson(res, 400, { error: 'Informe o telefone da vendedora em formato internacional (por exemplo: +5511900000000).' });
        const tipo = TIPOS_SIMULADOR.includes(corpo.tipo) ? corpo.tipo : 'text';
        const fixar = corpo.fixar === true, criarItem = corpo.criarItem !== false;
        const r = await atender({ de: tel, id: '', tipo: tipo === 'voice' ? 'audio' : tipo, texto: String(corpo.mensagem == null ? '' : corpo.mensagem).slice(0, B.MAX_TEXTO) }, { origem: 'simulador', fixar, criarItem, ctx });
        return d.sendJson(res, 200, { simulacao: true, enviadoAoWhatsapp: false, fixouDeVerdade: r.fixou.length > 0, tipo: r.tipo, autorizada: Boolean(r.vendedora), vendedora: r.vendedora ? { nome: r.vendedora.nome, mascarado: r.vendedora.mascarado } : null, pedidos: r.pedidos, decisoes: r.decisoes, fixaria: r.fixaria, fixou: r.fixou, item: r.item ? { id: r.item.id, protocolo: r.item.protocolo } : null, resposta: r.resposta });
      }
      if (pathname === '/api/whatsapp/sugestoes') {
        const s = await sugLer();
        if (method === 'POST') {
          const corpo = (await d.readJsonBody(req).catch((e) => { throw Object.assign(e, { status: 400 }); })) || {};
          if (corpo.acao === 'ignorar') { delete s.itens[String(corpo.chave || '')]; }
          else if (corpo.acao === 'esquecer_numero') { delete s.quem[String(corpo.tel || '')]; }
          else if (corpo.acao === 'remover_regra') { s.regras = s.regras.filter((g) => g.id !== String(corpo.id || '')); }
          else if (corpo.acao === 'regra') {
            const palavras = (Array.isArray(corpo.palavras) ? corpo.palavras : String(corpo.palavras || '').split(',')).map((p) => B.limparTexto(p, 40).toLowerCase()).filter((p) => p.length >= 2).slice(0, 8);
            if (!B.INTENCOES.includes(corpo.intencao) || !palavras.length) return d.sendJson(res, 400, { error: 'Escolha o assunto e informe ao menos uma palavra.' });
            if (s.regras.length >= 50) return d.sendJson(res, 400, { error: 'Limite de 50 regras atingido: remova alguma antes.' });
            s.regras.push({ id: 'r' + agoraMs().toString(36) + Math.random().toString(36).slice(2, 6), intencao: corpo.intencao, palavras, por, em: new Date(agoraMs()).toISOString() });
            if (corpo.chave) delete s.itens[String(corpo.chave)];
          } else return d.sendJson(res, 400, { error: 'Ação desconhecida.' });
          sugSujo = true; await sugGravar(true);
        }
        const itens = Object.entries(s.itens).map(([chave, v]) => Object.assign({ chave }, v)).sort((a, b) => b.n - a.n).slice(0, 60);
        return d.sendJson(res, 200, { itens, temas: s.temas, dias: Object.keys(s.dias).sort().slice(-7).map((k) => Object.assign({ dia: k }, s.dias[k])), regras: s.regras, assuntos: B.INTENCOES, quem: Object.entries(s.quem).map(([tel, v]) => Object.assign({ tel }, v)).sort((a, b) => String(b.ultima).localeCompare(String(a.ultima))) });
      }
      if (pathname === '/api/whatsapp/log' && method === 'GET') {
        const q = new URL(req.url, 'http://x').searchParams, hoje = B.diaSP(agoraMs());
        const dia = /^\d{4}-\d{2}-\d{2}$/.test(q.get('dia') || '') ? q.get('dia') : hoje;
        const reg = await diaLer(dia);
        return d.sendJson(res, 200, { dia, total: reg.interacoes.length, fixacoesTotal: reg.fixacoes.length, interacoes: reg.interacoes.slice(-200).reverse(), fixacoes: reg.fixacoes.slice(-200).reverse() });
      }
      return d.sendJson(res, 405, { error: 'método não permitido' });
    } catch (e) {
      if (e && e.status && e.status < 500) return d.sendJson(res, e.status, { error: e.message });
      return d.sendJson(res, 500, d.erroPublico(e, 'erro no bot de WhatsApp'));
    }
  }
  const visaoConfig = (cfg) => ({ versao: cfg.versao, autoCadastro: cfg.autoCadastro === true, maxAutoDia: B.MAX_AUTO_DIA, vendedoras: cfg.vendedoras.map(B.visaoVendedora), limites: cfg.limites, padraoLimites: B.LIMITES_PADRAO, faixas: B.FAIXAS, alteracoes: cfg.alteracoes.slice(-50).reverse() });

  return { tratar, atender, respostaSugerida, mensagensDoPayload, processarPayload, assinaturaValida, ocioso: () => Promise.all([...pendentes]), ultimoEnvio: () => estadoEnvio.ultimo };
};
module.exports.assinaturaValida = assinaturaValida;
