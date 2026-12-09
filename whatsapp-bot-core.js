/* Bot de WhatsApp das vendedoras: regras puras (sem rede, sem disco).
 *  - extrair os números de pedido de um texto livre;
 *  - telefone: validação (E.164), comparação (inclui o 9º dígito de celular do Brasil) e máscara;
 *  - redação da resposta (reaproveita o rastreio da Central das vendedoras: só o que a vendedora pode ver);
 *  - decisão de FIXAR o pedido para acompanhamento da equipe;
 *  - formato do cadastro das vendedoras autorizadas (com ETag) e do registro diário de auditoria (só acrescenta).
 * Quem lê e grava (objLoad/objSave, dentro de comFila) e quem fala com a Meta é whatsapp-bot-servidor.js. */
'use strict';
const crypto = require('node:crypto');

const FUSO = 'America/Sao_Paulo';
const VERSAO_FORMATO = 1;
const LIMITES_PADRAO = Object.freeze({ fixadosPorDia: 30, mensagensPorJanela: 20, janelaMin: 10 });
const FAIXAS = Object.freeze({ fixadosPorDia: [1, 100], mensagensPorJanela: [3, 60], janelaMin: [1, 60] });
const MAX_PEDIDOS = 5;            // pedidos consultados por mensagem
const MAX_TEXTO = 1000;           // só os primeiros 1.000 caracteres da mensagem são lidos
const MAX_RESPOSTA = 3800;        // o WhatsApp aceita até 4.096 caracteres por mensagem de texto
const MAX_VENDEDORAS = 300, MAX_ALTERACOES = 2000;
const MAX_INTERACOES_DIA = 2500, MAX_FIXACOES_DIA = 3000, MAX_IDS_DIA = 6000;
const BASE_VELHA_H = 10;          // mesma régua da Central das vendedoras (carga do SC9 mais velha que isso fica em destaque)
const MAX_FIXADOS_BOT = 120;      // o bot não ocupa a lista de fixados inteira (o limite da lista é 200: o resto fica para a equipe)

class ErroBot extends Error { constructor(status, msg) { super(msg); this.status = status; } }

const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 80);
const iso = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString() : ''; };
const diaSP = (v) => { const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('sv-SE', { timeZone: FUSO }); };
const ddmmhhmm = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', hour12: false }); };
const ddmm = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('pt-BR', { timeZone: FUSO, day: '2-digit', month: '2-digit' }); };

/* ---------------------------------------------------------------- telefone */
const soDigitos = (s) => String(s == null ? '' : s).replace(/\D/g, '');
// Aceita "+5511999990000" (formato E.164), "5511999990000" ou "(11) 99999-0000" (sem país: assume Brasil). Devolve '' se não for um número plausível.
function telefoneE164(x) {
  const t = String(x == null ? '' : x).trim(), d = soDigitos(t);
  if (t.startsWith('+')) return d.length >= 10 && d.length <= 15 && d[0] !== '0' ? '+' + d : '';
  if (d.length === 10 || d.length === 11) return '+55' + d;
  if (d.length >= 12 && d.length <= 15 && d[0] !== '0') return '+' + d;
  return '';
}
// Chave de comparação: celular brasileiro com e sem o 9º dígito (a Meta às vezes entrega o número antigo, sem o 9) vira a mesma chave.
function chaveTelefone(x) {
  const e = telefoneE164(x);
  if (!e) return '';
  const d = e.slice(1);
  return d.startsWith('55') && d.length === 13 && d[4] === '9' ? d.slice(0, 4) + d.slice(5) : d;
}
// Máscara: país e os dois últimos dígitos (+55*********78). Usada em logs, auditoria e telas; só o administrador vê o número inteiro, no cadastro.
function mascararTelefone(x) {
  const e = telefoneE164(x) || (soDigitos(x) ? '+' + soDigitos(x) : '');
  if (!e) return '';
  return e.length <= 6 ? '*'.repeat(e.length) : e.slice(0, 3) + '*'.repeat(e.length - 5) + e.slice(-2);
}

// Hora em que a mensagem foi enviada: ISO, milissegundos ou segundos (o webhook da Meta manda "timestamp" em segundos). Inválida ou fora de ±7 dias do agora: vale o agora.
function horaDaMensagem(x, agora) {
  const a = agora || Date.now(); let ms = NaN;
  if (typeof x === 'number' || (typeof x === 'string' && /^\d{9,13}$/.test(x.trim()))) { const n = Number(x); ms = n < 1e11 ? n * 1000 : n; }
  else if (typeof x === 'string' && x.trim()) ms = Date.parse(x);
  return Number.isFinite(ms) && Math.abs(ms - a) <= 7 * 864e5 ? new Date(ms).toISOString() : new Date(a).toISOString();
}

/* ---------------------------------------------------------------- pedido no texto livre */
// Mesma regra do servidor: só dígitos, sem zeros à esquerda, de 4 a 10 dígitos.
function numeroDoPedido(x) {
  const d = String(x == null ? '' : x).replace(/\D/g, '').replace(/^0+/, '');
  return d.length >= 4 && d.length <= 10 ? d : '';
}
const RE_FIM_PEDIDO = /(?:\bpedidos?|\bped\.?|\bpdd|\bpd)\W{0,3}(?:(?:n[ºo°.]*|n[úu]mero|nro|num)\W{0,3})?$/i;
const RE_FIM_OUTRO = /(?:\bnota(?:\s+fiscal)?|\bnfe?|\bnf-e|\bcnpj|\bcpf|\bcep|\btel(?:efone)?|\bcel(?:ular)?|\bfone|\bwhats(?:app)?|\bzap|\bvalor|r\$|\btotal|\bboleto|\bprotocolo|\bchamado|\blote|\bc[óo]d(?:igo)?|\bsku|\bref|\brastreio|\bcontrato|\bcarga)\W{0,3}(?:(?:n[ºo°.]*|n[úu]mero|nro|num)\W{0,3})?$/i;
const RE_SO_LIGACAO = /^(?:[\s,;&/+.:]|\be\b|\bou\b|\bo\b|\bos\b|\bdo\b|\bdos\b|\bpedidos?\b|\bped\b|\bn[ºo°]?\b|\bnúmero\b|\bnumero\b)+$/i;
const RE_UNIDADE_DEPOIS = /^\s*(?:reais|real|r\$|%|kg|un\b|und\b|unid|pe[çc]as?|caixas?|m[²2]|metros?|litros?|dias?\b|horas?\b|h\b|min\b)/i;

// Devolve { pedidos: [até 5, sem repetir], excedeu: true se havia mais de 5, ignorados: quantidade de números que não pareciam pedido }.
function extrairPedidos(bruto) {
  let t = String(bruto == null ? '' : bruto).slice(0, MAX_TEXTO);
  t = t.replace(/(?<![\w])pv[\s_\-.]*(?=\d)/gi, 'pedido '); // "PV 370142", "PV_370142.pdf": o número do pedido de venda
  // telefones escritos com DDD entre parênteses ou com espaços não são pedidos
  t = t.replace(/(?:\+\d{2}\s?)?\(\d{2}\)\s?\d{4,5}[\s-]?\d{4}/g, (m) => ' '.repeat(m.length)).replace(/(?<!\d)\d{2}\s\d{5}[\s-]\d{4}(?!\d)/g, (m) => ' '.repeat(m.length));
  const re = /(?<![\w])\d+(?:[.\-]\d+)*(?![\w])/g;
  const achados = [];
  let m, anterior = null, ignorados = 0, fimAnterior = 0;
  while ((m = re.exec(t))) {
    const bruto1 = m[0], digitos = soDigitos(bruto1), ini = m.index, fim = ini + bruto1.length;
    const antes = t.slice(Math.max(0, ini - 40), ini), depois = t.slice(fim, fim + 24), entre = t.slice(fimAnterior, ini);
    fimAnterior = fim;
    const norm = digitos.replace(/^0+/, '');
    const parece4 = digitos.length >= 4;
    const formatoAlheio = /^\d{1,2}[.\-]\d{1,2}[.\-]\d{2,4}$/.test(bruto1) || /^\d{5}-\d{3}$/.test(bruto1) || /^\d{4,5}-\d{4}$/.test(bruto1) || /^,\d{2}(?!\d)/.test(depois);
    const rotuloPedido = RE_FIM_PEDIDO.test(antes), rotuloOutro = !rotuloPedido && RE_FIM_OUTRO.test(antes);
    const naLista = Boolean(anterior) && anterior.forte && RE_SO_LIGACAO.test(entre) && entre.length > 0;
    let forte = rotuloPedido || naLista, aceito = false;
    if (norm.length < 4 || norm.length > 10 || formatoAlheio || rotuloOutro || RE_UNIDADE_DEPOIS.test(depois)) aceito = false;
    else if (forte) aceito = true;
    else aceito = norm.length >= 5 && norm.length <= 8; // sem a palavra "pedido": só números com cara de pedido (5 a 8 dígitos)
    if (!aceito) { if (parece4) ignorados++; anterior = null; continue; }
    achados.push(norm);
    anterior = { forte: forte || false };
  }
  const unicos = [...new Set(achados)];
  return { pedidos: unicos.slice(0, MAX_PEDIDOS), excedeu: unicos.length > MAX_PEDIDOS, ignorados };
}

const RE_AGRADECIMENTO = /\b(obrigad[oa]s?|brigad[oa]|valeu|vlw|agradec\w*|perfeito|show|ok|certo|beleza|blz|entendi|combinado|tá bom|ta bom)\b/i;
const RE_SAUDACAO = /\b(oi+|ol[aá]|bom dia|boa tarde|boa noite|e a[ií]|opa|tudo bem|tudo certo|hello|hey)\b/i;

/* O que a vendedora quer além de "como está o pedido": só reconhece o assunto e ajusta a resposta; nunca promete nada que dependa da equipe. */
const RE_INT = {
  urgente: /\b(?:urgen\w*|emerg[eê]nc\w*|prioriz\w*|prioridade|sem falta)\b|\b(?:sair|sai|saia|sa[ií]da|enviar|envia|enviado|entregar|entrega|despachar|despacha|mandar|manda|embarcar)\b(?:\W+\w+){0,4}?\W+(?:hoje|hj)\b/i,
  rastreio: /\brastre\w*|\bonde est[aá]\b|\bcad[eê]\b|\bchegou\b/i,
  cobranca: /\b(?:conseguiu|conseguiram|novidades?|posi[cç][aã]o|retorno|tem como|e a[ií]|j[aá] (?:saiu|foi)|saiu)\b/i,
  endereco: /\b(?:endere[cç]o|outro local|retirad[ao]|retira|retirar)\b/i,
  cancelar: /\bcancel\w*/i,
  estoque: /\b(?:transfer\w*|estoque|saldo|lote)\b/i,
  substituto: /\b(?:pedido anterior|foi errado|est[aá] errado|errad[oa]|substitu\w*|refaz\w*)\b/i
};
const INTENCOES = Object.freeze(Object.keys(RE_INT));
function detectarIntencoes(t) {
  const s = String(t == null ? '' : t).slice(0, MAX_TEXTO);
  return INTENCOES.filter((k) => RE_INT[k].test(s));
}
function saudacaoDoDia(agora) {
  const h = Number(new Date(agora || Date.now()).toLocaleTimeString('en-GB', { timeZone: FUSO, hour: '2-digit', hour12: false }).slice(0, 2));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}
const saudacaoDaMensagem = (t, agora) => (RE_SAUDACAO.test(String(t || '')) ? saudacaoDoDia(agora) : '');
const tipoSemPedido = (t) => (RE_AGRADECIMENTO.test(t) ? 'agradecimento' : RE_SAUDACAO.test(t) ? 'saudacao' : 'sem_pedido');

/* ---------------------------------------------------------------- textos padrão */
const TEXTOS = Object.freeze({
  naoAutorizado: 'Este canal é exclusivo para vendedoras cadastradas. Fale com o responsável.',
  semPedido: 'Para consultar um pedido, envie o número dele (por exemplo: pedido 123456). É possível consultar até ' + MAX_PEDIDOS + ' pedidos por mensagem.',
  saudacao: 'Olá! Para consultar um pedido, envie o número dele (por exemplo: pedido 123456). É possível consultar até ' + MAX_PEDIDOS + ' pedidos por mensagem.',
  agradecimento: 'Por nada. Se precisar consultar outro pedido, envie o número dele.',
  midia: 'Recebi seu arquivo, mas ainda não consigo ler imagem, PDF ou áudio. Envie o número do pedido por escrito (por exemplo: pedido 123456) que confirmo a situação na hora. Sua mensagem ficou registrada para a equipe.',
  semNumero: 'Não encontrei nesta conversa o número do pedido. Envie o número (por exemplo: pedido 123456) que confirmo a situação.',
  rastreioPendente: 'O rastreio só existe depois do despacho; quando sair, a transportadora aparece aqui.',
  jaDespachado: 'Este pedido já foi despachado; para alterações, fale com a expedição.',
  abertura: 'Sobre o pedido que você consultou antes:',
  limiteMensagens: 'Foram recebidas muitas mensagens em pouco tempo. Aguarde alguns minutos e envie novamente.',
  excesso: 'Foram consultados os primeiros ' + MAX_PEDIDOS + ' pedidos desta mensagem. Envie os demais em uma nova mensagem.',
  erro: 'Não foi possível consultar o pedido agora. Tente novamente em alguns minutos.',
  semBase: 'Não consegui consultar agora. Tente novamente em alguns minutos ou fale com a logística.',
  registrou: 'Vou pedir prioridade para este pedido.',
  prioridadeDespacho: 'Vou pedir prioridade no despacho deste pedido.',
  jaAcompanhado: 'Este pedido já está sendo acompanhado.',
  jaHoje: 'Este pedido já está sendo acompanhado.',
  falhaFixar: 'Não foi possível registrar o acompanhamento agora. Tente novamente em instantes.'
});
const TEXTO_INTENCAO = Object.freeze({
  endereco: 'Troca de endereço ou retirada precisa ser confirmada pela equipe: registrei a sua solicitação.',
  cancelar: 'Cancelamento precisa ser confirmado pela equipe: registrei a sua solicitação.',
  estoque: 'Transferência ou falta de estoque precisa ser confirmada pelo estoque: registrei a sua solicitação.',
  substituto: 'Troca ou correção de pedido precisa ser confirmada pela equipe: registrei a sua solicitação.'
});
const textoLimiteDia = () => 'Já recebi vários pedidos seus hoje; a equipe vai olhar este com os demais.';
const textoListaCheia = 'A equipe vai olhar este pedido com os demais.';

/* ---------------------------------------------------------------- resposta de um pedido */
const FALTA = { sep: 'separação', conf: 'conferência', fat: 'emissão da nota fiscal', saida: 'saída para a expedição', desp: 'despacho pela transportadora' };
const lista = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1]);
// A vendedora recebe o andamento do processo, nunca a palavra "atraso" nem prazo estourado.
const semAtraso = (s) => String(s == null ? '' : s).split(/(?<=[.!?])\s+/).filter((x) => x && !/atras|prazo|venc[ei]|fora do (?:prazo|sla)/i.test(x)).join(' ');
const frase = (s) => { const t = texto(s, 400); return t && !/[.!?]$/.test(t) ? t + '.' : t; };

/* r = resultado do rastreio da Central das vendedoras (rastreio.js, com a etapa). Devolve { linhas, concluido, encontrado, bloqueado, situacao }.
 * Só entram textos prontos do rastreio e dados sem pessoa: nunca nome de separador/conferente, cliente, valor ou observação de ocorrência. */
function resumoDoPedido(r, pedido) {
  if (!r || (!r.achado && !r.bloqueio)) return { encontrado: false, concluido: false, bloqueado: false, situacao: 'nao_achado', pedido };
  if (!r.achado) return { encontrado: true, concluido: false, bloqueado: true, situacao: 'bloqueado', pedido };
  const concluido = Boolean(r.resumo && r.resumo.nivel === 'concluido');
  return { encontrado: true, concluido, bloqueado: Boolean(r.bloqueio), situacao: concluido ? 'despachado' : String((r.etapa) || (r.resumo && r.resumo.nivel) || 'andamento'), pedido };
}
function quemResolve(b) {
  return [b.credito && b.credito.length ? 'Crédito: fale com o financeiro.' : '', b.estoque && b.estoque.length ? 'Estoque: fale com o estoque.' : ''].filter(Boolean).join(' ');
}

function blocoPedido(r, pedido, opc) {
  const o = opc || {}, L = ['*Pedido ' + pedido + '*'];
  if (!r || (!r.achado && !r.bloqueio)) {
    const base = o.baseEm ? ddmmhhmm(o.baseEm) : '';
    L.push(base ? 'Não localizei esse pedido; confirme o número.' : TEXTOS.semBase);
    return L.join('\n');
  }
  if (!r.achado) { // só está bloqueado no Protheus: a vendedora digitou o número, então pode saber (a lista de bloqueados nunca é enviada)
    L.push('Situação: ' + frase(r.bloqueio.texto) + ' O pedido ainda não pode ser separado.');
    L.push('Etapa atual: bloqueado.');
    L.push('O que falta: liberar o bloqueio. ' + (quemResolve(r.bloqueio) || 'A logística avisa quem precisa liberar.') + ' Depois disso, o pedido volta a andar.');
  } else if (r.resumo && r.resumo.nivel === 'concluido') {
    const d = r.detalhes || {};
    L.push('Situação: ' + frase(r.resumo.texto) + (d.transportadora ? ' Transportadora: ' + texto(d.transportadora, 40) + '.' : ''));
    L.push('Etapa atual: despachado.');
    L.push('O que falta: nada, o pedido já foi despachado.');
  } else {
    const etapas = Array.isArray(r.etapas) ? r.etapas : [];
    const sit = r.situacaoAmiga || {};
    L.push('Situação: ' + (frase(semAtraso(r.resumo && r.resumo.texto)) || 'Em andamento.'));
    L.push('Etapa atual: ' + texto(sit.titulo || (etapas.find((e) => e.estado === 'atual') || {}).titulo || 'em andamento', 60).replace(/^./, (c) => c.toLowerCase()) + '.');
    const falta = etapas.filter((e) => e.estado !== 'feita' && FALTA[e.cod]).map((e) => FALTA[e.cod]);
    if (falta.length) L.push('O que falta: ' + lista(falta) + '.');
    const desp = etapas.find((e) => e.cod === 'desp');
    if (r.retirada && r.retirada.texto && semAtraso(r.retirada.texto)) L.push('Previsão: ' + frase(semAtraso(r.retirada.texto)));
    else if (r.resumo && r.resumo.nivel === 'pronto' && desp && desp.nota && semAtraso(desp.nota)) L.push('Previsão: ' + frase(semAtraso(desp.nota)));
    if (r.bloqueio) L.push('Parte do pedido está bloqueada. ' + (quemResolve(r.bloqueio) ? quemResolve(r.bloqueio) + ' ' : '') + 'O andamento acima é só das linhas liberadas.');
  }
  const ints = Array.isArray(o.intencoes) ? o.intencoes : [], achado = Boolean(r.achado || r.bloqueio), aberto = achado && !(r.resumo && r.resumo.nivel === 'concluido');
  const pedidoAlteracao = ['endereco', 'cancelar', 'estoque', 'substituto'].filter((k) => ints.includes(k));
  if (aberto) {
    if (ints.includes('rastreio') && !ints.includes('urgente')) L.push(TEXTOS.rastreioPendente);
    for (const k of pedidoAlteracao) L.push(TEXTO_INTENCAO[k]);
  } else if (achado && pedidoAlteracao.length) L.push(TEXTOS.jaDespachado);
  // Pedido ainda não desceu para a expedição: a vendedora ouve que vamos pedir prioridade (a fixação para a equipe acontece por trás, sem expor controle interno).
  const desceu = Array.isArray(r.etapas) && r.etapas.some((e) => e.cod === 'saida' && e.estado === 'feita');
  if (aberto && !desceu) L.push(TEXTOS.registrou);
  else if (aberto && desceu && ints.includes('urgente')) L.push(TEXTOS.prioridadeDespacho);
  else if (aberto && o.fixacao === 'ja_fixado') L.push(TEXTOS.jaAcompanhado);
  return L.join('\n');
}

/* Resposta completa: blocos dos pedidos + rodapé com a idade da base. Nunca ecoa o texto da vendedora (só os números já normalizados). */
function montarResposta({ blocos, excedeu, baseEm, agora, algumEncontrado, saudacao, abertura }) {
  const partes = blocos.slice();
  const topo = [saudacao ? texto(saudacao, 20) + '!' : '', abertura ? texto(abertura, 120) : ''].filter(Boolean).join(' ');
  if (topo) partes.unshift(topo);
  if (excedeu) partes.push(TEXTOS.excesso);
  if (baseEm && algumEncontrado) {
    const idade = (new Date(agora || Date.now()) - new Date(baseEm)) / 36e5;
    partes.push('Posição de ' + ddmmhhmm(baseEm) + '.' + (idade > BASE_VELHA_H ? ' Esta posição tem mais de ' + BASE_VELHA_H + ' horas; em caso de urgência, confirme com a logística.' : ''));
  }
  let t = partes.join('\n\n');
  if (t.length > MAX_RESPOSTA) t = t.slice(0, MAX_RESPOSTA - 1).replace(/\s+\S*$/, '') + '…';
  return t;
}

/* ---------------------------------------------------------------- fixar */
// itensFixados: lista atual de pedidos fixados; dia: registro do dia (fixacoes); vid: id da vendedora. Devolve { fixa, motivo }.
function decidirFixacao({ resumo, pedido, itensFixados, dia, vid, limites, maxLista }) {
  if (!resumo || !resumo.encontrado) return { fixa: false, motivo: 'nao_encontrado' };
  if (resumo.concluido) return { fixa: false, motivo: 'concluido' };
  const fixados = Array.isArray(itensFixados) ? itensFixados : [];
  if (fixados.some((x) => x && x.pedido === pedido)) return { fixa: false, motivo: 'ja_fixado' };
  const hoje = (dia && dia.fixacoes) || [];
  if (hoje.some((f) => f.vid === vid && f.pedido === pedido)) return { fixa: false, motivo: 'ja_hoje' };
  const lim = (limites && limites.fixadosPorDia) || LIMITES_PADRAO.fixadosPorDia;
  if (hoje.filter((f) => f.vid === vid).length >= lim) return { fixa: false, motivo: 'limite' };
  if (fixados.length >= (maxLista || MAX_FIXADOS_BOT)) return { fixa: false, motivo: 'lista_cheia' };
  return { fixa: true, motivo: 'fixou' };
}

/* ---------------------------------------------------------------- cadastro das vendedoras (objeto próprio, com ETag) */
const novaConfig = () => ({ v: VERSAO_FORMATO, versao: 0, autoCadastro: false, vendedoras: [], limites: Object.assign({}, LIMITES_PADRAO), alteracoes: [] });
function limitesValidos(x) {
  const r = {};
  for (const k of Object.keys(LIMITES_PADRAO)) {
    const n = Math.floor(Number(x && x[k])), [min, max] = FAIXAS[k];
    r[k] = Number.isFinite(n) && n >= min && n <= max ? n : LIMITES_PADRAO[k];
  }
  return r;
}
function normalizarConfig(b) {
  const c = b && typeof b === 'object' ? b : {};
  const vistas = new Set(), vendedoras = [];
  for (const x of Array.isArray(c.vendedoras) ? c.vendedoras : []) {
    const tel = telefoneE164(x && x.telefone), id = texto(x && x.id, 30), nome = texto(x && x.nome, 60);
    if (!id || !nome || !tel || vistas.has(id)) continue;
    vistas.add(id);
    vendedoras.push({ id, nome, telefone: tel, auto: x.auto === true, ativo: x.ativo !== false, criadoEm: iso(x.criadoEm), atualizadoEm: iso(x.atualizadoEm), telefonesAnteriores: (Array.isArray(x.telefonesAnteriores) ? x.telefonesAnteriores : []).map((t) => ({ telefone: telefoneE164(t && t.telefone), ate: iso(t && t.ate) })).filter((t) => t.telefone) });
  }
  return { v: VERSAO_FORMATO, versao: Math.max(0, Math.floor(Number(c.versao) || 0)), autoCadastro: c.autoCadastro === true, vendedoras, limites: limitesValidos(c.limites), alteracoes: (Array.isArray(c.alteracoes) ? c.alteracoes : []).map((a) => ({ em: iso(a && a.em), por: texto(a && a.por, 60), texto: texto(a && a.texto, 300) })).filter((a) => a.em) };
}
const etagDe = (obj) => '"' + crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 32) + '"';
const novoId = () => 'v' + crypto.randomBytes(6).toString('hex');
// Acrescenta ou atualiza (nunca apaga: "inativar" é a forma de tirar o acesso). Devolve a configuração nova; a anterior não é alterada.
function aplicarAcao(cfgAntiga, corpo, { por, em }) {
  const cfg = normalizarConfig(cfgAntiga), quando = iso(em) || new Date().toISOString(), quem = texto(por, 60) || 'administrador';
  const acao = corpo && corpo.acao;
  if (cfg.alteracoes.length >= MAX_ALTERACOES) throw new ErroBot(409, 'O registro de alterações atingiu o limite de ' + MAX_ALTERACOES + ' itens.');
  let descricao = '';
  if (acao === 'vendedora') {
    const nome = texto(corpo.nome, 60), tel = telefoneE164(corpo.telefone), ativo = corpo.ativo !== false;
    if (nome.length < 2) throw new ErroBot(400, 'Informe o nome da vendedora (de 2 a 60 caracteres).');
    if (!tel || !/^\+[1-9]\d{9,14}$/.test(tel)) throw new ErroBot(400, 'Informe o telefone no formato internacional (por exemplo: +5511900000000).');
    const chave = chaveTelefone(tel), id = texto(corpo.id, 30);
    const atual = id ? cfg.vendedoras.find((x) => x.id === id) : null;
    if (id && !atual) throw new ErroBot(404, 'Vendedora não encontrada.');
    if (cfg.vendedoras.some((x) => x.id !== (atual && atual.id) && chaveTelefone(x.telefone) === chave)) throw new ErroBot(409, 'Este telefone já está cadastrado para outra vendedora.');
    if (atual) {
      if (atual.telefone !== tel) atual.telefonesAnteriores.push({ telefone: atual.telefone, ate: quando });
      descricao = (atual.ativo && !ativo ? 'Vendedora inativada: ' : !atual.ativo && ativo ? 'Vendedora reativada: ' : 'Vendedora atualizada: ') + nome + ' (' + mascararTelefone(tel) + ')';
      Object.assign(atual, { nome, telefone: tel, ativo, atualizadoEm: quando });
    } else {
      if (cfg.vendedoras.length >= MAX_VENDEDORAS) throw new ErroBot(409, 'Limite de ' + MAX_VENDEDORAS + ' vendedoras cadastradas.');
      cfg.vendedoras.push({ id: novoId(), nome, telefone: tel, ativo, criadoEm: quando, atualizadoEm: quando, telefonesAnteriores: [] });
      descricao = 'Vendedora cadastrada: ' + nome + ' (' + mascararTelefone(tel) + ')';
    }
  } else if (acao === 'autocadastro') {
    if (typeof corpo.ativo !== 'boolean') throw new ErroBot(400, 'Informe se o cadastro automático fica ligado ou desligado.');
    cfg.autoCadastro = corpo.ativo;
    descricao = corpo.ativo ? 'Cadastro automático LIGADO: quem escrever pelo WhatsApp é cadastrado com o nome do perfil.' : 'Cadastro automático desligado.';
  } else if (acao === 'limites') {
    const novo = {};
    for (const k of Object.keys(LIMITES_PADRAO)) {
      const n = Number(corpo[k]), [min, max] = FAIXAS[k];
      if (!Number.isInteger(n) || n < min || n > max) throw new ErroBot(400, 'Valor inválido em "' + k + '": use um número inteiro de ' + min + ' a ' + max + '.');
      novo[k] = n;
    }
    cfg.limites = novo;
    descricao = 'Limites alterados: ' + novo.fixadosPorDia + ' fixações por vendedora por dia; ' + novo.mensagensPorJanela + ' mensagens a cada ' + novo.janelaMin + ' min.';
  } else throw new ErroBot(400, 'Ação inválida.');
  cfg.versao += 1;
  cfg.alteracoes.push({ em: quando, por: quem, texto: descricao });
  return cfg;
}
/* Cadastro automático (só quando o administrador ligou): a pessoa que escreve pela primeira vez entra com o nome do perfil do WhatsApp e o telefone de quem escreveu.
 * Trava de segurança: no máximo MAX_AUTO_DIA novos cadastros por dia (evita lotar a lista se alguém espalhar o número). Devolve { cfg, vendedora } ou null. */
const MAX_AUTO_DIA = 20;
function cadastrarAutomatico(cfgAntiga, { telefone, nome }, { em }) {
  const cfg = normalizarConfig(cfgAntiga), quando = iso(em) || new Date().toISOString(), tel = telefoneE164(telefone);
  if (!cfg.autoCadastro || !tel || !/^\+[1-9]\d{9,14}$/.test(tel)) return null;
  if (acharVendedora(cfg, tel)) return null;
  if (cfg.vendedoras.length >= MAX_VENDEDORAS || cfg.alteracoes.length >= MAX_ALTERACOES) return null;
  const desde = Date.parse(quando) - 864e5;
  if (cfg.vendedoras.filter((x) => x.auto && Date.parse(x.criadoEm) >= desde).length >= MAX_AUTO_DIA) return null;
  let n = texto(nome, 60); if (n.length < 2) n = 'Vendedora ' + soDigitos(tel).slice(-4);
  const v = { id: novoId(), nome: n, telefone: tel, auto: true, ativo: true, criadoEm: quando, atualizadoEm: quando, telefonesAnteriores: [] };
  cfg.vendedoras.push(v); cfg.versao += 1;
  cfg.alteracoes.push({ em: quando, por: 'cadastro automático', texto: 'Vendedora cadastrada automaticamente: ' + n + ' (' + mascararTelefone(tel) + ')' });
  return { cfg, vendedora: v };
}
const acharVendedora = (cfg, telefone) => {
  const chave = chaveTelefone(telefone);
  return chave ? (cfg.vendedoras.find((x) => chaveTelefone(x.telefone) === chave) || null) : null;
};
// Visão para a tela: o administrador vê o telefone inteiro no cadastro; o restante (log, estado) sempre mascarado.
const visaoVendedora = (x) => ({ id: x.id, auto: x.auto === true, nome: x.nome, telefone: x.telefone, mascarado: mascararTelefone(x.telefone), ativo: x.ativo, criadoEm: x.criadoEm, atualizadoEm: x.atualizadoEm, telefonesAnteriores: x.telefonesAnteriores.length });

/* ---------------------------------------------------------------- registro diário (auditoria: só acrescenta) */
const novoDia = (dia) => ({ v: VERSAO_FORMATO, dia, versao: 0, interacoes: [], fixacoes: [], ids: [] });
function normalizarDia(b, dia) {
  const c = b && typeof b === 'object' ? b : {};
  return Object.assign({}, c, { v: VERSAO_FORMATO, dia: c.dia || dia, versao: Math.max(0, Math.floor(Number(c.versao) || 0)), interacoes: Array.isArray(c.interacoes) ? c.interacoes : [], fixacoes: Array.isArray(c.fixacoes) ? c.fixacoes : [], ids: Array.isArray(c.ids) ? c.ids : [] });
}
// Devolve uma cópia rasa do dia com a interação (e as fixações) ACRESCENTADAS; nada do que já estava gravado muda. Guarda só: quem (nome cadastrado e telefone MASCARADO), pedidos citados, tipo, se fixou e a hora.
function registrarInteracao(diaAntigo, { em, vid, quem, telefone, tipo, pedidos, fixou, origem, envio, mid, item }) {
  const d = normalizarDia(diaAntigo, diaAntigo && diaAntigo.dia);
  if (d.interacoes.length >= MAX_INTERACOES_DIA) throw new ErroBot(409, 'Limite de ' + MAX_INTERACOES_DIA + ' interações por dia atingido.');
  const quando = iso(em) || new Date().toISOString(), fix = (fixou || []).map((p) => String(p));
  if (d.fixacoes.length + fix.length > MAX_FIXACOES_DIA) throw new ErroBot(409, 'Limite de fixações por dia atingido.');
  const interacoes = d.interacoes.concat([{ em: quando, vid: vid || '', quem: texto(quem, 60), tel: mascararTelefone(telefone), tipo, pedidos: (pedidos || []).map(String).slice(0, MAX_PEDIDOS), fixou: fix.length > 0, fixados: fix, origem: origem || 'whatsapp', item: texto(item, 30) }]);
  const fixacoes = d.fixacoes.concat(fix.map((p) => ({ em: quando, vid: vid || '', quem: texto(quem, 60), pedido: p, origem: origem || 'whatsapp' })));
  const ids = mid && d.ids.length < MAX_IDS_DIA ? d.ids.concat([String(mid)]) : d.ids;
  return Object.assign({}, d, { versao: d.versao + 1, interacoes, fixacoes, ids });
}

module.exports = {
  ErroBot, FUSO, VERSAO_FORMATO, LIMITES_PADRAO, FAIXAS, MAX_PEDIDOS, MAX_TEXTO, MAX_RESPOSTA, MAX_VENDEDORAS, MAX_ALTERACOES, MAX_INTERACOES_DIA, MAX_FIXADOS_BOT, BASE_VELHA_H, TEXTOS, TEXTO_INTENCAO, INTENCOES,
  detectarIntencoes, saudacaoDoDia, saudacaoDaMensagem,
  telefoneE164, chaveTelefone, mascararTelefone, horaDaMensagem, numeroDoPedido, extrairPedidos, tipoSemPedido,
  resumoDoPedido, blocoPedido, montarResposta, textoLimiteDia, decidirFixacao,
  novaConfig, normalizarConfig, limitesValidos, etagDe, aplicarAcao, cadastrarAutomatico, MAX_AUTO_DIA, acharVendedora, visaoVendedora,
  novoDia, normalizarDia, registrarInteracao, diaSP, ddmmhhmm, ddmm
};
