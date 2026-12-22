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
const RE_FIM_OUTRO = /(?:(?:\bnota(?:\s+fiscal)?|\bnfe?|\bnf-e|\bcnpj|\bcpf|\bcep|\btel(?:efone)?|\bcel(?:ular)?|\bfone|\bwhats(?:app)?|\bzap|\bvalor|r\$|\btotal|\bboleto|\bprotocolo|\bchamado|\brastreio|\bcontrato|\bcarga)\W{0,3}(?:(?:n[ºo°.]*|n[úu]mero|nro|num)\W{0,3})?|(?:\blote|\bc[óo]d(?:igo)?|\bsku|\bref(?:er[êe]ncia)?|\bproduto|\bitem|\bpe[çc]a|\bmaterial|\bmodelo|\bimplante|\bkit)\W{0,3}(?:(?:n[º°]\.?|n\.|no\.|n[úu]mero|nro|num)\W{0,3})?)$/i; // 'no' sem ponto é a preposição (\"item no 400003\"), não 'nº'
const RE_SO_LIGACAO = /^(?:[\s,;&/+.:]|\be\b|\bou\b|\bo\b|\bos\b|\bdo\b|\bdos\b|\bpedidos?\b|\bped\b|\bn[ºo°]?\b|\bnúmero\b|\bnumero\b)+$/i;
const RE_PRODUTO_QTD = /^\s*[-–x×]\s*\d{1,4}\s*(?:un\b|und\b|unid|pe[çc]as?|pcs?\b|caixas?)/i; // "34619 - 1 unidade": código de produto e quantidade, não pedido
const RE_UNIDADE_DEPOIS = /^\s*(?:reais|real|r\$|%|kg|un\b|und\b|unid|pe[çc]as?|caixas?|m[²2]|metros?|litros?|dias?\b|horas?\b|h\b|min\b)/i;

// Devolve { pedidos: [até 5, sem repetir], excedeu: true se havia mais de 5, ignorados: quantidade de números que não pareciam pedido }.
function extrairPedidos(bruto) {
  let t = String(bruto == null ? '' : bruto).slice(0, MAX_TEXTO);
  t = t.replace(/(?<![\w])pv[\s_\-.]*(?=\d)/gi, 'pedido '); // "PV 370142", "PV_370142.pdf": o número do pedido de venda
  t = t.replace(/(?<![\p{L}])(?:(?:zero|uma?|dois|duas|tr[eê]s|quatro|cinco|seis|sete|oito|nove)(?![\p{L}])[\s,.\-]*){6,10}/giu, (m) => (m.match(/\p{L}+/gu).map((w) => ({ zero: 0, um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9 })[w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()]).join('') + ' ')); // áudio transcrito por extenso: "pedido quatro zero zero zero zero um"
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
    const zeroEsq = /^0/.test(digitos) && digitos.length >= 5 && digitos.length <= 8; // formato do Protheus, preenchido com zeros à esquerda (ex.: Tamboré "001234"): no Excel/SC9 o zero não existe, mas escrito assim só pode ser pedido
    if (norm.length < 4 || norm.length > 10 || formatoAlheio || rotuloOutro || RE_UNIDADE_DEPOIS.test(depois) || (!rotuloPedido && RE_PRODUTO_QTD.test(depois))) aceito = false;
    else if (forte) aceito = true;
    else aceito = (norm.length >= 5 && norm.length <= 8) || zeroEsq; // sem a palavra "pedido": só números com cara de pedido (5 a 8 dígitos)
    if (!aceito) { if (parece4) ignorados++; anterior = null; continue; }
    achados.push(norm);
    anterior = { forte: forte || false };
  }
  const unicos = [...new Set(achados)];
  return { pedidos: unicos.slice(0, MAX_PEDIDOS), excedeu: unicos.length > MAX_PEDIDOS, ignorados };
}

/* Detectores: o texto é normalizado ANTES (sem acento, minúsculo), porque o \b do JavaScript não trata "á", "ê", "ã" como letra ("Olá", "cadê", "e aí", "urgência"). */
const sa = (t) => String(t == null ? '' : t).slice(0, 1000).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const RE_SAUDACAO = /(?<![a-z])(?:oi+e*|ola+|bom di+a+|boa tard+e+|boa noit+e+|e ai|eai|opa|tudo bem|tudo certo|hello|hey|salve)(?![a-z])/;
const RE_AGRADECE = /(?<![a-z])(?:obrigad[oa]s?|obrigadaa+|brigad[oa]|obg|valeu|vlw|agradec\w*|perfeito|otimo|show|beleza|blz|combinado|fechado)(?![a-z])/;
// "Tudo bem, e você?" / "estou bem": é a resposta ao cumprimento do bot, não um novo cumprimento. "Oi, tudo bem?" (pergunta, ou começa com saudação) continua sendo cumprimento.
const RE_BEM = /(?<![a-z])(?:tudo (?:bem|certo|otimo|ok|tranquilo|joia|sim)|(?:estou|to|tou|vou) bem|bem(?: obrigad[oa])?(?:,| e (?:voce|vc))|gracas a deus|na paz|de boa)(?![a-z])/;
const RE_E_VOCE = /(?<![a-z])e (?:voce|vc|c|contigo|com voce)(?![a-z])/;
const RE_ABRE = /(?<![a-z])(?:oi+e*|ola+|bom di+a+|boa tard+e+|boa noit+e+|e ai|eai|opa|hello|hey|salve)(?![a-z])/;
const RE_CIENTE = /^(?:ok+|okay|certo|entendi|ta bom|ta|blz|beleza|sim|isso|tudo certo|tchau|flw|falou|tmj|de nada|disponha|ate mais|ate logo|bom trabalho|boa semana|bom fim de semana|k{3,}|(?:ha|he|rs){2,}|[\p{Extended_Pictographic}\u200d\ufe0f\s]+)[\s.!]*$/u;
// Resposta à pergunta "É sobre o pedido X?": só vale quando o bot acabou de perguntar (o servidor guarda a pergunta pendente).
const PALAVRAS_SIM = new Set(['sim', 'ss', 's', 'isso', 'esse', 'essa', 'mesmo', 'mesma', 'e', 'eh', 'ai', 'uhum', 'aham', 'positivo', 'correto', 'exato', 'confirmo', 'confirmado', 'certo', 'claro', 'pode', 'ser', 'com', 'certeza', 'ok', 'ta', '\u{1F44D}']);
const NUCLEO_SIM = new Set(['sim', 'ss', 's', 'isso', 'esse', 'essa', 'uhum', 'aham', 'positivo', 'correto', 'exato', 'confirmo', 'confirmado', 'certo', 'claro', 'ok', 'certeza', '\u{1F44D}']);
function respostaConfirmacao(t) {
  const w = sa(t).replace(/[.,!?;:()]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!w.length || w.length > 5) return '';
  if (w.every((x) => PALAVRAS_SIM.has(x)) && w.some((x) => NUCLEO_SIM.has(x))) return 'sim';
  if (w.length <= 4 && ['nao', 'n', 'negativo', 'nope', 'outro', 'outra', 'errado'].includes(w[0])) return 'nao';
  return '';
}
const RE_PEDE = /(?<![a-z])(?:mas|porem|preciso|precisa|precisamos|pode|quero|queria|ainda)(?![a-z])/;

/* O que a vendedora quer além de "como está o pedido": só reconhece o assunto e ajusta a resposta; nunca promete o que depende da equipe. */
const RE_INT = {
  urgente: /(?<!\b(?:nao|sem) (?:e |eh |ha |tem |precisa ser |precisa de )?)(?<![a-z])(?:urgen\w*|emergenc\w*|priori[zd]\w*|prioridade|asap|sem falta(?! de)|o mais rapido|pra ontem|para ontem|quanto antes|com pressa)(?![a-z])|(?<!\b(?:vou|vamos|irei|nao|sera|vai|vai ser|sera que) )(?<![a-z])(?:sair|sai|saia|saindo|saida|enviar|envie|envia|enviado|entregar|entregue|entrega|despachar|despache|despacha|mandar|mande|manda|embarcar|embarque)(?![a-z])(?:\W+\w+){0,4}?\W+(?:hoje|hj)(?![a-z])|(?<![a-z])(?:preciso|precisa|precisamos|tem que (?:chegar|sair))(?![a-z])[^.?!]{0,25}(?<![a-z])(?:hoje|hj|amanha cedo)(?![a-z])/,
  rastreio: /(?<![a-z])rastre\w*|(?<![a-z])onde (?:esta|ta)(?![a-z])|(?<![a-z])cade(?![a-z])|(?<![a-z])quando chega(?![a-z])|(?<![a-z])(?:ja )?chegou(?![a-z])(?=[^.!]*\?)/,
  cobranca: /(?<![a-z])(?:sera|vai) (?:que )?(?:ser )?(?:enviad\w+|entregue|despachad\w+|faturad\w+|sair|chegar)(?![a-z])|(?<![a-z])ainda nao (?:saiu|chegou|foi|enviou|veio)(?![a-z])|(?<![a-z])nao (?:saiu|chegou)(?![a-z])|(?<![a-z])nao foi (?:enviad\w+|despachad\w+|entregue)(?![a-z])|(?<![a-z])tem como\s*\?|(?<![a-z])e ai\s*\?|(?<![a-z])(?:conseguiu|conseguiram|novidades?|posicao|retorno|ja (?:saiu|foi)|alguma (?:noticia|posicao)|ficou pronto)(?![a-z])|(?<![a-z])saiu(?![a-z])(?=[^.!]*\?)/,
  endereco: /(?<![a-z])endereco(?![a-z])|(?<![a-z])cep(?![a-z])[^.?!]{0,20}errad\w*|(?<![a-z])(?:outro|novo) local(?![a-z])|(?<![a-z])(?:mudar|trocar|alterar) (?:o )?(?:local|entrega)(?![a-z])/,
  cancelar: /(?<!\bnao (?:precisa |quero |vou |e |precisa mais )?)(?<![a-z])(?:cancel(?:a|ar|e|em|amento)|estorn(?:a|ar|e)|suspend(?:e|er)|segur(?:a|ar))(?![a-z])|(?<![a-z])desist\w*|(?<![a-z])nao quer(?:em)? mais(?![a-z])|(?<![a-z])nao (?:precisa|preciso|precisam|vai precisar) mais(?![a-z])(?![^.?!]*(?<![a-z])(?:urgen\w*|prioridade|boleto|nota|nf|danfe))|(?<![a-z])nao vai (?:querer|levar)(?![a-z])|(?<!\bnao (?:precisa |quero |vou |e |precisa mais )?)(?<![a-z])volt(?:a|ar|e|em)(?![a-z])(?: (?:esse|este|aquele|o|ele|ela|isso|esse ai))* ?pedido(?![a-z])|(?<![a-z])volt(?:a|ar|e|em) (?:ele|ela|isso)(?![a-z])|(?<![a-z])(?:exclu(?:i|ir|ao|sao|a|am|ido)|apag(?:a|ar|ue|uem)|delet(?:a|ar|e)|desfaz(?:er)?|desfa(?:ca|zer)|anul(?:a|ar|e|em|acao)|cenc\w+|cancl\w+|cacel\w+)(?![a-z])|(?<!\bnao (?:precisa |quero |vou |e |precisa mais )?)(?<![a-z])(?:remov(?:e|er|a|am)|tir(?:a|ar|e)|retorn(?:a|ar|e)|devolv(?:e|er|a)|estorn\w+)(?![a-z])(?: (?:esse|este|aquele|o|ele|ela|isso))* ?pedido(?![a-z])/,
  entrada: /(?<![a-z])(?:(?:da|dar|de|dah|faca|faz|fazer|lance|lancar|registr\w*) (?:a |uma )?entrada|entrada (?:d[aeo]s?|n[aeo]s?) (?:essa |esse |essas |esses )?(?:peca|pecas|produto|produtos|item|itens|material|mercadoria|nf|nota))(?![a-z])/,
  retirada: /(?<![a-z])(?:(?:mandar|manda|mande|enviar|envia|envie|pode|vai|quer|querem|prefere|preferem|ser|sair) (?:\w+ )?(?:pelo|por|via) correio|(?:vai|vem|vao|quer|querem|pode|ira|iram) (?:retirar|buscar|pegar)|(?:sera|vai ser|vai ficar) (?:uma )?retirad[oa]|retirada(?![a-z])(?! ?0\d)|retirar(?![a-z])(?! (?:mais )?(?:um|uma|\d+)? ?(?:item|itens|produto|peca|implante))|cliente (?:retira|busca|pega)(?![a-z])|(?:ele|ela|eles|elas|dr|dra|doutor|doutora|paciente|clinica|motoboy|motoqueiro) (?:retira|busca|pega)(?![a-z])|(?<![a-z])(?:motoboy|motoqueiro|uber|loggi|lalamove|99 ?entrega)(?![a-z])|(?<![a-z])retira(?![a-z0-9])(?! ?0\d)(?! (?:o|a|esse|essa|este|esta|isso|aquele|aquela) (?:pedido|pv|ped))|retira ?0?1(?![0-9]))/,
  emergencia: /(?<!\b(?:nao|sem) (?:e |eh |ha |tem |precisa ser |precisa de )?)(?<![a-z])(?:emergenc\w*|carenc\w*)(?![a-z])/,
  carencia: /(?<!\b(?:nao|sem) (?:e |eh |ha |tem |precisa ser |precisa de )?)(?<![a-z])carenc\w*(?![a-z])/, // junto com 'emergencia' (mesmo atendimento); só serve para escrever CARÊNCIA na mensagem fixada
  estoque: /(?<![a-z])(?:abastec\w*|repor(?![a-z])|reposicao|transfer(?:e|ir|encia|encias)(?![a-z])(?![^.?!]*(?<![a-z])(?:pix|pagamento|bancaria|ted|boleto))|estoque|saldo|tem \d+ (?:pecas?|un\w*)|(?:preciso|precisamos|queria|quero|vou precisar) de \d+ (?:pecas?|un\w*|pcs?|caixas?|cx|do|da|dos|das)|quantas pecas)(?![a-z])|(?<![a-z\d])[a-z]{2,4}-?\d{2,}[\w.\/-]*\s+x?\d{1,4}(?![a-z\d])|(?<![a-z\d])\d{3,6}\s*[-x]\s*\d{1,4}\s*(?:un\b|und\b|unid\w*|pecas?|pcs?\b)/,
  substituto: /(?<![a-z])(?:pedido anterior|veio (?:errado|trocado|faltando|incompleto)|foi errado|esta errado|errou|refaz\w*|substitu\w*|faltou \w+|faltando)(?![a-z])/,
  documento: /(?<![a-z])(?:nota fiscal|danfe|nf-?e?|boleto|segunda via|comprovante|xml)(?![a-z])/,
  humano: /(?<![a-z])(?:falar com (?:alguem|a equipe|voce|uma pessoa|atendente)|atendente|me liga|ligar|ligacao)(?![a-z])|(?<![a-z\[])telefone(?![a-z\]])/,
  itens: /(?<![a-z])(?:incluir|inclui|inclua|adicionar|adiciona|adicione|acrescentar|acrescenta|acrescente|tirar|tira|tire|retirar|remover|remove|remova|colocar|coloca|bota|botar) (?:mais )?(?:um|uma|\d+)?\s*(?:item|itens|produto|peca|implante)(?![a-z])|(?<![a-z])(?:mudar|alterar|trocar) (?:a )?(?:quantidade|produto|item)(?![a-z])/
};
const INTENCOES = Object.freeze(Object.keys(RE_INT));
function detectarIntencoes(t, regras) {
  const s = sa(t), r = INTENCOES.filter((k) => RE_INT[k].test(s));
  // regras aprovadas pelo administrador no painel de sugestões: palavra inteira -> assunto que o bot já conhece
  for (const g of Array.isArray(regras) ? regras : []) {
    if (!g || !INTENCOES.includes(g.intencao) || r.includes(g.intencao)) continue;
    if ((Array.isArray(g.palavras) ? g.palavras : []).some((p) => { const q = sa(p).trim(); return q.length >= 2 && new RegExp('(?<![a-z])' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![a-z])').test(s); })) r.push(g.intencao);
  }
  return r;
}
function saudacaoDoDia(agora) {
  const h = Number(new Date(agora || Date.now()).toLocaleTimeString('en-GB', { timeZone: FUSO, hour: '2-digit', hour12: false }).slice(0, 2));
  return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
}
// Devolve o mesmo cumprimento que ela usou ("boa tarde" -> "Boa tarde"); se ela só disse "oi", usa o horário de Brasília.
const saudacaoDaMensagem = (t, agora) => {
  const s = sa(t);
  if (!RE_SAUDACAO.test(s)) return '';
  if (/(?<![a-z])bom di+a+(?![a-z])/.test(s)) return 'Bom dia';
  if (/(?<![a-z])boa tard+e+(?![a-z])/.test(s)) return 'Boa tarde';
  if (/(?<![a-z])boa noit+e+(?![a-z])/.test(s)) return 'Boa noite';
  return saudacaoDoDia(agora);
};
// 'ciente' (ok, certo, joinha) não recebe resposta; agradecimento e saudação só valem se ela não estiver pedindo nada junto ("ok pode cancelar" é pedido).
function tipoSemPedido(t) {
  const s = sa(t).trim(), palavras = (s.match(/[a-z0-9]+/g) || []).length; // pontuação solta ('!', '?') não conta como palavra
  if (RE_CIENTE.test(s)) return 'ciente';
  if (RE_BEM.test(s) && !detectarIntencoes(t).length && (RE_E_VOCE.test(s) || (!/\?/.test(s) && !RE_ABRE.test(s)))) return 'bem';
  if (RE_AGRADECE.test(s) && palavras <= (/(?<![a-z])(?:obrigad|brigad|obg|agradec|valeu|vlw)/.test(s) ? 10 : 5) && !RE_PEDE.test(s) && !detectarIntencoes(t).length) return 'agradecimento'; // mensagem longa com "blz"/"obrigado" no meio é conversa: vai para a equipe
  if (RE_SAUDACAO.test(s) && !detectarIntencoes(t).length && palavras <= 5) return 'saudacao'; // "bom dia, o cliente reclamou da peça" não é só um oi: vai para a equipe
  return 'sem_pedido';
}

const RE_RECLAMA = /(?<![a-z])(?:absurdo|inaceitavel|palhacada|vergonha|pessimo|horrivel|insatisfe\w+|decepcion\w+|reclam\w+|cansad[oa] de)(?![a-z])/;
const temReclamacao = (t) => RE_RECLAMA.test(sa(t));
const paraEquipe = (ints, t) => { const i = ints || [], s = sa(t); return i.includes('itens') || (i.includes('documento') && /(?<![a-z])(?:segunda via|2a via|manda\w*|envi\w+|preciso|precisa\w*|quero|queria|pode|xml|danfe|boleto|copia)(?![a-z])/.test(s)) || (i.includes('humano') && /(?<![a-z])(?:liga\w*|ligacao|falar com|atendente)(?![a-z])/.test(s)) || temReclamacao(t); }; // pedido com número + 2ª via de nota, mudança de item, "me liga", reclamação: a equipe precisa LER a mensagem ("nf 885001 pedido 400002" é só identificação)

/* ---------------------------------------------------------------- textos padrão */
const TEXTOS = Object.freeze({
  naoAutorizado: 'Oi! Este número ainda não está liberado para consultar pedidos por aqui. Peça ao seu contato da logística para fazer o cadastro, combinado?',
  semPedido: 'Não entendi bem o que você precisa. Me diz o número do pedido ou, em uma frase, qual é a dúvida?',
  saudacao: 'Tudo bem? Me manda o número do pedido que eu olho para você.',
  bem: 'Também estou bem, obrigado! Me manda o número do pedido que eu olho para você.',
  agradecimento: 'Imagina, de nada! Se precisar de mais alguma coisa, é só chamar.',
  imagemSemPedido: 'Vi a imagem, mas não achei o número do pedido nela. Me manda o número por escrito? Já deixei anotado para a equipe.',
  agradecimentos: ['Imagina, de nada! Se precisar de mais alguma coisa, é só chamar.', 'Por nada! Qualquer coisa é só chamar.', 'Disponha! Se precisar, estou por aqui.'],
  saudacaoCurta: 'Pode falar, estou aqui! É só mandar o número do pedido ou a opção do menu.',
  ciente: '',
  midia: 'Ainda não consigo abrir imagem, PDF ou áudio 😕 Me manda só o número do pedido por escrito que eu olho para você. Já deixei sua mensagem anotada para a equipe.',
  semNumero: 'Claro! De qual pedido você está falando?',
  semNumeroCobranca: 'Quero ver isso para você! Qual é o número do pedido?',
  semNumeroUrgente: 'Posso pedir prioridade, sim. Qual é o número do pedido?',
  semNumeroGenerica: 'Claro, estou aqui! Me diz qual pedido ou o que você precisa?',
  semNumeroCancelar: 'Entendi que é um cancelamento. Qual é o número do pedido? Eu anoto e a equipe confirma se ainda dá tempo.',
  semNumeroEndereco: 'Para anotar a mudança de endereço preciso do número do pedido. Qual é?',
  semNumeroEstoque: 'Para anotar o abastecimento preciso só de duas coisas: o produto e a quantidade. Onde tem saldo a equipe vê. Pode me mandar?',
  semNumeroSubstituto: 'Qual é o número do pedido que precisa de correção?',
  numeroDuvida: 'Vi um número aqui, mas não sei se é do pedido ou da nota. Qual é o número do pedido?',
  confirmaNao: 'Sem problema! Me manda o número do pedido certo que eu olho para você.',
  semNumeroRetirada: 'Combinado, retirada ou correio. Qual é o número do pedido? Eu aviso o pessoal.',
  semNumeroEmergencia: 'Posso pedir análise de emergência. Qual é o número do pedido?',
  retiradaEncaminhada: 'Encaminhei para o pessoal da retirada; passamos o aviso assim que possível.',
  entradaAnotada: 'Anotei o pedido de entrada e já avisei a equipe; eles confirmam assim que fizerem.',
  duvidaEquipe: 'Vou passar isso para a equipe, e alguém te responde em breve.',
  retiradaAnotada: 'Anotei que o cliente vai retirar; a equipe passa o aviso assim que possível.',
  retiradaAnotadaCorreio: 'Anotei o envio pelo correio; a equipe passa o aviso assim que possível.',
  reclamacao: 'Entendo a preocupação. Já deixei a equipe ciente para olhar com atenção.',
  emergenciaAnalise: 'Iremos fazer uma análise se o pedido pode ser como emergência, mas já estamos pedindo uma prioridade.',
  emergenciaJa: 'Ele já está como emergência; já estamos acompanhando.',
  expedicaoAvisada: 'Mandei mensagem para a expedição verificar.',
  naoLocalizeiEla: 'Me manda o número que você está procurando que eu busco aqui.',
  documento: 'Nota fiscal, boleto e segunda via a equipe resolve direto; fale com a logística.',
  humano: 'Para falar com a equipe, chame a logística direto; por aqui eu só olho o andamento dos pedidos.',
  itens: 'Mudança de itens ou de quantidade a equipe faz direto; fale com a logística.',
  rastreioPendente: 'O rastreio só existe depois do despacho. Quando ele sair, é só me chamar que eu te passo a transportadora.',
  rastreioDespachado: 'Não tenho o código de rastreio por aqui; anotei para a equipe te passar.',
  jaDespachado: 'Como ele já saiu, não consigo mexer por aqui. Anotei seu pedido para a equipe avaliar.',
  limiteMensagens: 'Recebi muitas mensagens suas em pouco tempo. Me dá uns minutinhos e manda de novo, por favor?',
  excesso: 'Olhei os primeiros pedidos da sua lista. Me manda os outros em uma nova mensagem que eu vejo na sequência.',
  fechoVarios: 'Se algum deles for mais urgente, me diz qual que eu peço prioridade.',
  erro: 'Não consegui olhar esse pedido agora. Tenta de novo daqui a pouco, por favor?',
  semBase: 'Não consegui olhar os pedidos agora. Tenta de novo em alguns minutos, por favor?',
  outraUnidade: 'Esse pedido sai de outra unidade e eu não vejo o despacho por aqui; pedi para a equipe confirmar.',
  bloqueioParcial: 'Uma parte dele está com pendência; o restante segue andando.',
  naoAchado: 'Não achei esse pedido. Confere o número? Se acabou de ser liberado, pode demorar a aparecer.',
  naoAchadoPrioridade: 'Ainda não vejo esse pedido na base; pode ser que tenha acabado de ser lançado. Já pedi prioridade e avisei a equipe para atualizar os dados.',
  naoAchadoJaPedido: 'Ainda não vejo esse pedido na base, e a prioridade já está pedida; a equipe acompanha e atualiza os dados.',
  registrou: 'Como ele ainda não desceu para a expedição, vou pedir prioridade.',
  registrouVar: ['Como ele ainda não desceu para a expedição, vou pedir prioridade.', 'Já que ele ainda não desceu para a expedição, vou pedir prioridade.', 'Como ainda não desceu para a expedição, vou pedir prioridade.'],
  outrosAnotado: 'Anotei e já passei para a equipe; eles te respondem em breve.',
  passeiEquipe: 'Anotei e já passei para a equipe; eles te respondem em breve.',
  transfFalta: 'Anotei o produto! Me diz também a quantidade que você precisa, por favor. Onde tem saldo a equipe vê.',
  sugestaoAnotada: 'Obrigado pela sugestão! Já passei para a equipe.',
  transfAnotada: 'Anotei o produto e a quantidade e já passei para a equipe de logística. Eles veem onde tem saldo e te respondem; se não tiver, também te avisam.',
  registrouFalha: 'Anotei e vou avisar a equipe para dar prioridade.',
  registrouUrgente: 'Entendi a urgência: vou pedir prioridade.',
  prioridadeDespacho: 'Vou pedir prioridade na saída dele.',
  prioridadeBloqueio: 'Assim que o bloqueio sair, peço prioridade.',
  jaAcompanhado: 'Já pedi prioridade antes; a equipe acompanha.',
  jaHoje: 'Já pedi prioridade antes; a equipe acompanha.',
  falhaFixar: 'Não consegui registrar o pedido de prioridade agora. Tenta de novo daqui a pouco?'
});
const TEXTO_INTENCAO = Object.freeze({
  entrada: 'Anotei o pedido de entrada e já avisei a equipe.',
  endereco: 'Anotei o pedido de mudança de endereço; a equipe confirma se ainda dá.',
  cancelar: 'Certo, vou solicitar o cancelamento (exclusão) do pedido. Aguarde a confirmação da equipe: ela confirma se ainda dá tempo.',
  estoque: 'Anotei sua solicitação de estoque; o time de estoque confirma se tem como.',
  substituto: 'Anotei que esse pedido precisa de correção; a equipe vê como resolver.'
});
/* Menu em texto simples (nunca botões do WhatsApp: no cliente não oficial são instáveis e arriscam bloqueio). Só aparece em resposta a algo que ela escreveu e o bot não entendeu, ou a um "oi". */
const textoMenu = (saud) => (saud ? saud + '! ' : '') + 'Sou um protótipo da logística: o que você pedir aqui eu passo para a equipe.\n\nMe manda o número do pedido que eu já te passo como está. Ou escolhe uma opção:\n\n1 – Ver o status de um pedido\n2 – Pedir prioridade\n3 – Retirada ou correio\n4 – Cancelar ou voltar pedido\n5 – Abastecimento de estoque ou troca de peça\n6 – Outros\n7 – Sugestão\n\nÉ só mandar o número da opção.';
const MENU_PERGUNTAS = Object.freeze({
  1: 'Claro! Qual é o número do pedido? Pode mandar mais de um.',
  2: 'Posso pedir prioridade, sim. Qual é o número do pedido?',
  3: 'Certo! Me manda o número do pedido e me diz se o cliente vai retirar aqui ou prefere o correio.',
  4: 'Certo. Qual é o número do pedido que precisa ser cancelado? Eu solicito a exclusão e a equipe confirma.',
  5: 'Certo! É abastecimento de estoque (me manda só o produto e a quantidade, que a equipe vê onde tem saldo) ou troca de peça de um pedido (me manda o número do pedido)?',
  6: 'Pode me contar o que você precisa? Eu passo para a equipe analisar e já peço prioridade.',
  7: 'Pode mandar! Qualquer ideia para a gente melhorar este atendimento ou o dia a dia com a logística. Eu passo para a equipe.'
});
const MENU_INTENCOES = Object.freeze({ 1: [], 2: ['urgente'], 3: ['retirada'], 4: ['cancelar'], 5: ['substituto'], 6: ['urgente'], 7: [] });
const opcaoDoMenu = (t) => { const m = /^\s*(?:op[cç][aã]o\s*)?([1-7])\s*[.)\-–]?\s*$/i.exec(String(t || '')); return m ? Number(m[1]) : 0; };
const agradecer = (seed) => { const l = TEXTOS.agradecimentos; let h = 0; for (const c of String(seed || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return l[h % l.length]; };
const textoSaudacao = (saud) => (saud ? saud + '! ' : '') + TEXTOS.saudacao;

/* Abastecimento: ela só precisa dizer produto e quantidade ("OSS123 10", "preciso de 10 unidades do 4010"); onde tem saldo a equipe vê. */
function temProdutoEQuantidade(t) {
  const s = sa(t).trim(), w = s.split(/\s+/).filter(Boolean);
  if (w.length >= 5) return true;
  if (/(?<![a-z\d])\d{1,5}\s*(?:x|un\w*|pcs?|pecas?|caixas?|cx)(?![a-z])|(?<![a-z])(?:x|qtd|quant\w*)\s*:?\s*\d{1,5}(?![a-z\d])/.test(s)) return true;
  const num = w.filter((x) => /^\d{1,4}$/.test(x)), cod = w.filter((x) => /^[a-z0-9.\-\/]{3,}$/.test(x) && /\d/.test(x) && !/^\d{1,4}$/.test(x));
  return num.length >= 1 && cod.length >= 1;
}
const textoAbertura = (pedidos) => 'Estou olhando ' + (pedidos.length > 1 ? 'os pedidos ' + lista(pedidos.map(String)) + ', os últimos que você me mandou' : 'o pedido ' + pedidos[0] + ', o último que você me mandou') + '. Se for outro, me avisa.';
const textoConfirmaPedido = (pedidos) => 'É sobre ' + (pedidos.length > 1 ? 'os pedidos ' + lista(pedidos.map(String)) : 'o pedido ' + pedidos[0]) + ', o último que você me mandou?';
// Pergunta certeira quando não há número de pedido: depende do assunto.
function perguntaSemPedido(intencoes, ignorados) {
  const i = intencoes || [];
  if (i.includes('cancelar')) return TEXTOS.semNumeroCancelar;
  if (i.includes('retirada')) return TEXTOS.semNumeroRetirada;
  if (i.includes('emergencia')) return TEXTOS.semNumeroEmergencia;
  if (i.includes('estoque')) return TEXTOS.semNumeroEstoque;
  if (i.includes('endereco')) return TEXTOS.semNumeroEndereco;
  if (i.includes('substituto')) return TEXTOS.semNumeroSubstituto;
  if (i.includes('documento')) return TEXTOS.documento;
  if (i.includes('humano')) return TEXTOS.humano;
  if (i.includes('itens')) return TEXTOS.itens;
  if (i.includes('urgente')) return TEXTOS.semNumeroUrgente;
  if (i.includes('cobranca') || i.includes('rastreio')) return TEXTOS.semNumeroCobranca;
  if (ignorados > 0) return TEXTOS.numeroDuvida;
  return '';
}
/* Aviso temporário da logística, anexado às respostas de abastecimento/transferência. Vale até o fim de segunda 14/12/2026 (18:00, Brasília); depois some sozinho. */
const AVISO_TRANSFERENCIA = 'Aviso: a transferência do armazém 02 para o 01 está interrompida e as peças estão indo para o Tamboré. Na segunda-feira os itens já estarão no Tamboré 01, e aí vocês poderão tirar os pedidos.';
const AVISO_TRANSFERENCIA_ATE = Date.parse('2026-12-14T18:00:00-03:00');
const comAvisoTransferencia = (texto, agora) => (texto && (agora || Date.now()) < AVISO_TRANSFERENCIA_ATE ? texto + '\n\n' + AVISO_TRANSFERENCIA : texto);
const textoLimiteDia = () => 'Já recebi vários pedidos seus hoje; a equipe vai olhar este junto com os demais.';
const textoListaCheia = 'A equipe vai olhar este pedido junto com os demais.';

/* ---------------------------------------------------------------- resposta de um pedido */
const FALTA = { sep: 'separação', conf: 'conferência', fat: 'emissão da nota fiscal', saida: 'saída para a expedição', desp: 'despacho pela transportadora' };
const lista = (a) => (a.length <= 1 ? a.join('') : a.slice(0, -1).join(', ') + ' e ' + a[a.length - 1]);
// A vendedora recebe o andamento do processo, nunca a palavra "atraso" nem prazo estourado.
const semAtraso = (s) => String(s == null ? '' : s).split(/(?<=[.!?])\s+/).filter((x) => x && !/atras|prazo|venc[ei]|fora do (?:prazo|sla)/i.test(x)).join(' ');
const frase = (s) => { const t = texto(s, 400); return t && !/[.!?]$/.test(t) ? t + '.' : t; };

/* r = resultado do rastreio da Central das vendedoras (rastreio.js, com a etapa). Devolve { linhas, concluido, encontrado, bloqueado, situacao }.
 * Só entram textos prontos do rastreio e dados sem pessoa: nunca nome de separador/conferente, cliente, valor ou observação de ocorrência. */
const semAc = (t) => String(t == null ? '' : t).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
// Transportadora do pedido (nome do SC9): Retira 01 é a retirada NO LOCAL; Retira 02, 03 e 04 são correio; Emergência é uma transportadora própria.
function infoTransporte(r) {
  const nome = String((r && r.detalhes && r.detalhes.transportadora) || ''), n = semAc(nome);
  const etapas = r && Array.isArray(r.etapas) ? r.etapas : [];
  const feita = (c) => (etapas.find((x) => x.cod === c) || {}).estado === 'feita';
  const concluido = Boolean(r && r.achado && r.resumo && r.resumo.nivel === 'concluido');
  return { nome, retira01: /^retira 0?1$/.test(n), emergencia: n === 'emergencia', concluido, naExpedicao: !concluido && feita('saida'), separadoConferido: feita('sep') && feita('conf') };
}
/* Acompanhamento do fim do dia: só avisa a vendedora quando há boa notícia. Correio (Retira 02/03/04) é conferido a partir de 16:30; Brasil, São Paulo, TCS e demais a partir de 17:30.
   min = minutos desde 00:00 (horário de Brasília). Retorna 'saiu' | 'sai' | '' (ainda não: continua na lista; Retira 01 é retirada no local e não entra). */
function decidirAcompanhamento(r, min) {
  const i = infoTransporte(r);
  if (i.retira01) return 'descartar';
  const correio = /^retira 0?[234]$/.test(semAc(i.nome));
  if (min < (correio ? 990 : 1050)) return '';
  if (i.concluido) return 'saiu';
  return i.naExpedicao || i.separadoConferido ? 'sai' : '';
}
/* Etapa do pedido para avisar a vendedora a cada passo: 0 na fila, 1 separado, 2 conferido, 3 na expedição, 4 despachado. */
function etapaDoPedido(r) {
  const i = infoTransporte(r);
  if (i.concluido) return 4;
  const etapas = r && Array.isArray(r.etapas) ? r.etapas : [], feita = (c) => (etapas.find((x) => x.cod === c) || {}).estado === 'feita';
  if (i.naExpedicao) return 3;
  if (feita('sep') && feita('conf')) return 2;
  return feita('sep') ? 1 : 0;
}
const FRASE_ETAPA = Object.freeze({ 1: ['já foi separado', 'já foram separados'], 2: ['já foi conferido', 'já foram conferidos'], 3: ['já está na expedição, esperando a coleta', 'já estão na expedição, esperando a coleta'], 4: ['já foi despachado', 'já foram despachados'] });
/* grupos = { etapa: [pedidos] } da mesma vendedora; uma única mensagem por rodada. */
const primeiroNome = (n) => { const p = String(n || '').trim().split(/\s+/)[0]; return p ? p.charAt(0).toUpperCase() + p.slice(1).toLowerCase() : ''; };
function textoAvisoEtapa(nome, grupos) {
  const p = primeiroNome(nome), pl = (a) => a.join(', ').replace(/, ([^,]*)$/, ' e $1');
  const partes = Object.keys(grupos || {}).map(Number).sort((a, b) => a - b).filter((e) => FRASE_ETAPA[e] && grupos[e].length).map((e) => {
    const l = grupos[e];
    return l.length > 1 ? 'os pedidos ' + pl(l) + ' ' + FRASE_ETAPA[e][1] : 'o pedido ' + l[0] + ' ' + FRASE_ETAPA[e][0];
  });
  const base = Object.keys(grupos || {}).map(Number).sort((x, y) => x - y).map((e) => (grupos[e] || [])[0]).find(Boolean), abre = ['Boa notícia:', 'Passando para avisar:', 'Andamento:'][(parseInt(String(base || '0').replace(/\D/g, '').slice(-3), 10) || 0) % 3]; // abertura varia (sempre igual parece robô)
  return (p ? 'Oi, ' + p + '! ' : 'Oi! ') + abre + ' ' + (partes.length === 2 && !partes.some((x) => x.includes(',')) ? partes.join(' e ') : partes.join('; ')) + '.';
}
function textoAcompanhamento(nome, saiu, sai) {
  const p = primeiroNome(nome), pl = (a) => a.join(', ').replace(/, ([^,]*)$/, ' e $1');
  const partes = [];
  if (saiu.length) partes.push(saiu.length > 1 ? 'os pedidos ' + pl(saiu) + ' já foram despachados' : 'o pedido ' + saiu[0] + ' já foi despachado');
  if (sai.length) partes.push(sai.length > 1 ? 'os pedidos ' + pl(sai) + ' estão separados e conferidos, e devem sair hoje' : 'o pedido ' + sai[0] + ' está separado e conferido, e deve sair hoje');
  return (p ? 'Oi, ' + p + '! ' : 'Oi! ') + 'Sobre o que você pediu prioridade: ' + partes.join('; ') + '.';
}
function resumoDoPedido(r, pedido) {
  if (!r || (!r.achado && !r.bloqueio)) return { encontrado: false, concluido: false, bloqueado: false, situacao: 'nao_achado', pedido };
  if (!r.achado) return { encontrado: true, concluido: false, bloqueado: true, situacao: 'bloqueado', pedido };
  const concluido = Boolean(r.resumo && r.resumo.nivel === 'concluido');
  return { encontrado: true, concluido, bloqueado: Boolean(r.bloqueio), situacao: concluido ? 'despachado' : String((r.etapa) || (r.resumo && r.resumo.nivel) || 'andamento'), pedido };
}
function quemResolve(b) {
  return [b.credito && b.credito.length ? 'Crédito: fale com o financeiro.' : '', b.estoque && b.estoque.length ? 'Estoque: fale com o estoque.' : ''].filter(Boolean).join(' ');
}

// Frase de andamento montada pela ETAPA (nunca copiando o texto do rastreio): sem horário de coleta, sem promessa de saída, sem termo interno.
function fraseDeAndamento(r) {
  const etapas = Array.isArray(r.etapas) ? r.etapas : [];
  const e = (c) => etapas.find((x) => x.cod === c) || {};
  const feita = (c) => e(c).estado === 'feita';
  const sepF = feita('sep'), confF = feita('conf'), fatF = feita('fat'), saidaF = feita('saida');
  const ocAberta = Boolean(r.ocorrencia && !r.ocorrencia.resolvida);
  if (/fora de Cambuci/i.test(String(e('desp').nota || ''))) return TEXTOS.outraUnidade;
  if (!sepF) return /^Em separa/i.test(String(e('sep').titulo || '')) ? 'Está sendo separado agora.' : 'Foi liberado e está na fila para ser separado.';
  if (!confF) return /^Em confer/i.test(String(e('conf').titulo || '')) ? 'Já foi separado e está sendo conferido agora.' : 'Já foi separado e está esperando a conferência.';
  if (!saidaF) return fatF ? 'A nota já foi emitida e ele está esperando para descer para a expedição.' : 'Já foi separado e conferido; falta a nota fiscal para ele descer para a expedição.';
  if (r.retirada && r.retirada.estado === 'pronto') return 'Já está pronto na expedição para o cliente retirar.';
  if ((r.retirada && r.retirada.estado === 'aguardando_nota') || !fatF) return 'Já está na expedição, só esperando a nota fiscal.';
  if (ocAberta) return 'Já está na expedição, mas tem uma pendência por lá que pode segurar a saída.';
  return 'Já está na expedição, com a nota emitida, esperando a coleta da transportadora.';
}

/* Linha de etapas em texto (✓ feita, … em andamento): a vendedora vê de relance onde o pedido está. Só usa etapas que o rastreio já informa. */
const ETAPAS_LINHA = [['sep', 'Separado'], ['conf', 'Conferido'], ['fat', 'Nota'], ['saida', 'Expedição'], ['desp', 'Despachado']];
function linhaEtapas(r) {
  const et = Array.isArray(r && r.etapas) ? r.etapas : [];
  if (!et.length) return '';
  const feita = (cod) => (et.find((x) => x.cod === cod) || {}).estado === 'feita';
  const concluido = Boolean(r.resumo && r.resumo.nivel === 'concluido');
  let marcou = false;
  return ETAPAS_LINHA.map(([cod, nome]) => {
    if (concluido || feita(cod)) return nome + ' ✓';
    if (!marcou) { marcou = true; return nome + ' …'; }
    return nome;
  }).join(' → ');
}
/* Só o NÚMERO da nota (nunca cliente, valor nem a chave de 44 dígitos). Nota emitida no fechamento do mês, antes da separação, não prova que o pedido está pronto: o número só vai quando o pedido já foi despachado. */
function linhaNota(r, despachado) {
  const nfs = String((r && r.detalhes && r.detalhes.nf) || '').split(',').map((x) => x.replace(/\D/g, '')).filter((x) => x.length >= 1 && x.length <= 9);
  if (!nfs.length) return '';
  if (!despachado && r.notaAntecipada && r.notaAntecipada.fechamentoDoMes) return '';
  const fat = (Array.isArray(r.linhaDoTempo) ? r.linhaDoTempo : []).find((x) => x && x.cod === 'faturado'), em = !despachado && fat ? ddmm(fat.quando) : '';
  return (nfs.length > 1 ? 'Notas fiscais ' : 'Nota fiscal ') + nfs.slice(0, 3).join(', ') + (nfs.length > 3 ? ' e outras' : '') + (em ? ', emitida em ' + em : '') + '.';
}
function blocoPedido(r, pedido, opc) {
  const o = opc || {}, L = ['*Pedido ' + pedido + '*'];
  const ints = Array.isArray(o.intencoes) ? o.intencoes : [];
  if (!r || (!r.achado && !r.bloqueio)) {
    L.push(!o.baseEm ? TEXTOS.semBase : o.fixacao === 'fixou' ? TEXTOS.naoAchadoPrioridade : ['ja_fixado', 'ja_hoje'].includes(o.fixacao) ? TEXTOS.naoAchadoJaPedido : TEXTOS.naoAchado);
    return L.join('\n');
  }
  const totalBloq = !r.achado; // só está bloqueado: a vendedora digitou o número, então pode saber (a lista de bloqueados nunca é enviada)
  const concluido = Boolean(r.achado && r.resumo && r.resumo.nivel === 'concluido');
  const outraUnidade = !totalBloq && !concluido && /fora de Cambuci/i.test(String(((Array.isArray(r.etapas) ? r.etapas : []).find((x) => x.cod === 'desp') || {}).nota || ''));
  if (totalBloq) {
    const b = r.bloqueio || {};
    L.push('Está parado por uma pendência ' + (b.credito && b.credito.length ? 'de crédito' : b.estoque && b.estoque.length ? 'de estoque' : 'no pedido') + ', então ainda não foi separado. ' + (b.credito && b.credito.length ? 'Quem libera é o financeiro.' : b.estoque && b.estoque.length ? 'Quem resolve é o estoque.' : 'A logística avisa quem precisa liberar.'));
  } else if (concluido) {
    const d = r.detalhes || {}, m = /\d{2}\/\d{2}/.exec(String((r.resumo && r.resumo.texto) || ''));
    const le = linhaEtapas(r); if (le) L.push(le);
    const dsp = (Array.isArray(r.etapas) ? r.etapas : []).find((e) => e.cod === 'desp'), dm = dsp && ddmm(dsp.quando);
    const tn = texto(d.transportadora, 40), correio = /^retira 0?[234]$/.test(semAc(tn));
    const retira01 = /^retira 0?1$/.test(semAc(tn)), diaSaida = dm || (m && m[0]);
    L.push(retira01 ? 'Já está liberado para o cliente retirar' + (diaSaida ? ', liberado desde ' + diaSaida : '') + '.' : 'Saiu' + (dm ? ' em ' + dm : m ? ' em ' + m[0] : '') + (correio ? ' pelo correio (' + tn + ')' : tn ? ' pela transportadora ' + tn : '') + '.');
    const lnD = linhaNota(r, true); if (lnD) L.push(lnD);
  } else {
    const le = linhaEtapas(r); if (le) L.push(le);
    L.push(fraseDeAndamento(r));
    if (r.expedicaoRecebeu && r.expedicaoRecebeu.em) L.push('A expedição já confirmou que está com o pedido' + (ddmmhhmm(r.expedicaoRecebeu.em) ? ' (' + ddmmhhmm(r.expedicaoRecebeu.em).replace(' ', ' às ') + ')' : '') + '.');
    const lnA = linhaNota(r, false); if (lnA) L.push(lnA);
    if (r.bloqueio) L.push(TEXTOS.bloqueioParcial);
  }
  const achado = true, aberto = !concluido;
  const pedidoAlteracao = ['endereco', 'cancelar', 'estoque', 'substituto', 'entrada'].filter((k) => ints.includes(k));
  const av = o.avisos || {}, tr = infoTransporte(r), quer = ints.includes('retirada'), emerg = ints.includes('emergencia');
  if (aberto) {
    if (ints.includes('rastreio') && !ints.includes('urgente')) L.push(TEXTOS.rastreioPendente);
    for (const k of pedidoAlteracao) L.push(TEXTO_INTENCAO[k]);
    if (quer) L.push(av.retira ? TEXTOS.retiradaEncaminhada : /correio|motoboy|motoqueiro|uber|loggi|lalamove|99 ?entrega/.test(sa(o.textoMsg)) ? TEXTOS.retiradaAnotadaCorreio : TEXTOS.retiradaAnotada);
    else if (av.retira) L.push(TEXTOS.retiradaEncaminhada);
    if (emerg) L.push(tr.emergencia ? TEXTOS.emergenciaJa : TEXTOS.emergenciaAnalise);
  } else if (achado && (pedidoAlteracao.length || quer || emerg)) L.push(TEXTOS.jaDespachado);
  else if (ints.includes('rastreio')) L.push(TEXTOS.rastreioDespachado);
  if (av.expedicao) L.push(TEXTOS.expedicaoAvisada);
  const equipeLe = o.equipeLe != null ? Boolean(o.equipeLe) : ints.includes('itens'); // já anotado para a equipe: não promete prioridade que ela não pediu
  if (o.reclama) L.push(TEXTOS.reclamacao); else if (equipeLe) L.push(TEXTOS.passeiEquipe);
  // Prioridade (a fixação para a equipe acontece por trás, sem expor controle interno): não se promete para cancelamento nem para pedido de outra unidade.
  const desceu = Array.isArray(r.etapas) && r.etapas.some((e) => e.cod === 'saida' && e.estado === 'feita');
  if (aberto && !desceu && !outraUnidade && !ints.includes('cancelar') && !emerg && !(equipeLe && !o.reclama && !ints.includes('urgente'))) L.push(totalBloq ? TEXTOS.prioridadeBloqueio : o.fixacao === 'falha' ? TEXTOS.registrouFalha : ints.includes('urgente') ? TEXTOS.registrouUrgente : TEXTOS.registrouVar[(parseInt(String(pedido).slice(-2), 10) || 0) % TEXTOS.registrouVar.length]);
  else if (aberto && desceu && ints.includes('urgente') && !ints.includes('cancelar') && !emerg) L.push(TEXTOS.prioridadeDespacho);
  else if (aberto && o.fixacao === 'ja_fixado' && !ints.includes('cancelar')) L.push(TEXTOS.jaAcompanhado);
  return L.join('\n');
}

/* Resposta completa: blocos dos pedidos + (só com base velha) aviso da última atualização, sem citar a régua. Nunca ecoa o texto da vendedora (só os números já normalizados). */
function montarResposta({ blocos, excedeu, baseEm, agora, algumEncontrado, saudacao, abertura }) {
  const partes = blocos.slice();
  const topo = [saudacao ? texto(saudacao, 20) + '!' : '', abertura ? texto(abertura, 220) : ''].filter(Boolean).join(' ');
  if (topo) partes.unshift(topo);
  if (blocos.length >= 3) partes.push(TEXTOS.fechoVarios);
  if (excedeu) partes.push(TEXTOS.excesso);
  if (baseEm && algumEncontrado) {
    const idade = (new Date(agora || Date.now()) - new Date(baseEm)) / 36e5;
    if (idade > BASE_VELHA_H) { const [d, h] = ddmmhhmm(baseEm).split(' '); partes.push('Minha última atualização é de ' + d + ' às ' + h + '; pode ter andado desde então.'); }
  }
  let t = partes.join('\n\n');
  if (t.length > MAX_RESPOSTA) t = t.slice(0, MAX_RESPOSTA - 1).replace(/\s+\S*$/, '') + '…';
  return t;
}

/* ---------------------------------------------------------------- avisos a outros telefones (Retira e Expedição) */
// resultados: [{ pedido, r, resumo }]; destinos: { retira: '+55...', expedicao: '+55...' } (só os configurados). Puro: não envia nada.
// Devolve { envios: [{ destino, para, pedido, texto }], avisos: { pedido: { retira, expedicao } } }.
// Retira: o cliente vai retirar (qualquer pedido em aberto) ou o pedido é Retira 01 (retirada no local) e ela está cobrando.
// Expedição: ela está cobrando/pedindo urgência/rastreio e o pedido consta despachado ou já na expedição para despachar (e não é caso da retirada).
/* Texto de terceiro que vai para outra pessoa ou para a Central: sem links, sem formatação do WhatsApp e sem dados sensíveis (CPF, CNPJ, e-mail, telefone). */
const limparTexto = (t, max) => texto(String(t == null ? '' : t)
  .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
  .replace(/[*_~`]/g, '')
  .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[e-mail]')
  .replace(/(?<!\d)\d{2}\.?\d{3}\.?\d{3}\/?\d{4}-?\d{2}(?!\d)/g, '[CNPJ]')
  .replace(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, '[CPF]')
  .replace(/(?<!\d)(?:\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4}(?!\d)/g, '[telefone]'), max);
function decidirEncaminhamentos({ resultados, intencoes, nome, textoMsg, destinos }) {
  const ints = Array.isArray(intencoes) ? intencoes : [], dst = destinos || {}, envios = [], avisos = {};
  const cobra = ['cobranca', 'urgente', 'rastreio'].some((k) => ints.includes(k)) || ints.includes('emergencia');
  const quem = limparTexto(nome, 40) || 'A vendedora', dela = limparTexto(textoMsg, 220);
  for (const x of resultados || []) {
    if (!x || !x.resumo || !x.resumo.encontrado) continue;
    const t = infoTransporte(x.r), p = x.pedido, a = {};
    if (dst.retira && !t.concluido && (ints.includes('retirada') || (t.retira01 && cobra))) {
      a.retira = true;
      envios.push({ destino: 'retira', para: dst.retira, pedido: p, texto: 'Oi, retirada! ' + quem + ' avisou do pedido ' + p + (t.retira01 ? ' (Retira 01, retirada no local)' : '') + (ints.includes('retirada') ? (/correio|motoboy|motoqueiro|uber|loggi|lalamove|99 ?entrega/.test(semAc(textoMsg)) ? ': pediu envio pelo correio/motoboy.' : ': o cliente vai retirar.') : ': está cobrando o andamento.') + (dela ? ' Mensagem dela: "' + dela + '"' : '') + ' Podem verificar e avisar por aqui assim que possível? Obrigado!' });
    } else if (dst.expedicao && cobra && (t.concluido || t.naExpedicao)) {
      a.expedicao = true;
      envios.push({ destino: 'expedicao', para: dst.expedicao, pedido: p, texto: 'Oi, expedição! ' + quem + ' perguntou pelo pedido ' + p + '. No SC9 consta ' + (t.concluido ? 'despachado' : 'separado, conferido e na expedição para despachar') + (t.nome ? ' (' + t.nome + ')' : '') + '. Podem verificar, por favor?' });
    }
    if (a.retira || a.expedicao) avisos[p] = a;
  }
  return { envios, avisos };
}

/* ---------------------------------------------------------------- fixar */
// itensFixados: lista atual de pedidos fixados; dia: registro do dia (fixacoes); vid: id da vendedora. Devolve { fixa, motivo }.
function decidirFixacao({ resumo, pedido, itensFixados, dia, vid, limites, maxLista }) {
  if (!resumo) return { fixa: false, motivo: 'nao_encontrado' }; // pedido que não está na base (acabou de ser lançado ou o SC9 está desatualizado) também é fixado: a equipe confere
  if (resumo.concluido) return { fixa: false, motivo: 'concluido' };
  const fixados = Array.isArray(itensFixados) ? itensFixados : [];
  if (fixados.some((x) => x && x.pedido === pedido)) return { fixa: false, motivo: 'ja_fixado' };
  const hoje = (dia && dia.fixacoes) || [];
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
  comAvisoTransferencia, AVISO_TRANSFERENCIA,
  etapaDoPedido, textoAvisoEtapa,
  temProdutoEQuantidade, temReclamacao, paraEquipe,
  agradecer, textoMenu, MENU_PERGUNTAS, MENU_INTENCOES, opcaoDoMenu,
  INTENCOES, ErroBot, FUSO, VERSAO_FORMATO, LIMITES_PADRAO, FAIXAS, MAX_PEDIDOS, MAX_TEXTO, MAX_RESPOSTA, MAX_VENDEDORAS, MAX_ALTERACOES, MAX_INTERACOES_DIA, MAX_FIXADOS_BOT, BASE_VELHA_H, TEXTOS, TEXTO_INTENCAO, INTENCOES,
  detectarIntencoes, saudacaoDoDia, saudacaoDaMensagem, textoSaudacao, textoAbertura, textoConfirmaPedido, respostaConfirmacao, infoTransporte, decidirAcompanhamento, textoAcompanhamento, decidirEncaminhamentos, limparTexto, perguntaSemPedido,
  telefoneE164, chaveTelefone, mascararTelefone, horaDaMensagem, numeroDoPedido, extrairPedidos, tipoSemPedido,
  resumoDoPedido, blocoPedido, montarResposta, textoLimiteDia, decidirFixacao,
  novaConfig, normalizarConfig, limitesValidos, etagDe, aplicarAcao, cadastrarAutomatico, MAX_AUTO_DIA, acharVendedora, visaoVendedora,
  novoDia, normalizarDia, registrarInteracao, diaSP, ddmmhhmm, ddmm
};
