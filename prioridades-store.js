/* Pedidos de prioridade das vendedoras: lista compartilhada, guardada em prioridades-vendedoras.json.
 * A vendedora CRIA o pedido (nasce "recebida", com protocolo); só a equipe (logada) muda o status, assume, comenta e responde.
 * Cada linha: { id, protocolo, pedido, nivel, motivo, observacao, pedidoPor, filial, status, resposta, responsavel, respondidoPor, naoAchado,
 *               conta (login da vendedora, quando ela criou acesso; vazio se enviou só com o nome), criadoEm, atualizadoEm, historico[] }. O histórico só cresce (cada mudança: quem, quando, o quê).
 * Só validação e mesclagem, sem acesso a disco. */
'use strict';
const PQ = require('./para-quando.js');
const G = require('./gestao-core.js');

const MAX_LINHAS = 5000; // teto para CRIAR (o arquivamento abaixo mantém a lista bem longe dele)
const MAX_LEITURA = 20000; // teto só de leitura: nunca corta o que já está gravado
const LIMITE_ARQUIVO = 4000; // passou disso, as finalizadas mais antigas vão para o arquivo mensal (prioridades-arquivo-AAAA-MM.json)
const ALVO_ARQUIVO = 3000; // e a lista volta para cá (evita gravar o arquivo a cada pedido)
const MAX_HISTORICO = 400; // o histórico é permanente: passando disso, os eventos mais antigos vão para o arquivo (e fica um marcador na solicitação)
const ALVO_HISTORICO = 360;
const MAX_TEXTO = 500;
const NIVEIS = ['normal', 'media', 'alta', 'urgente'];
const PESO_NIVEL = { normal: 0, media: 1, alta: 2, urgente: 3 };
// Os seis status antigos continuam como estavam; os cinco da central de gestão (gestao-core.js) são acrescentados.
const STATUS_LEGADOS = ['recebida', 'em_analise', 'aprovada', 'em_atendimento', 'concluida', 'nao_aprovada'];
const STATUS = STATUS_LEGADOS.concat(G.STATUS_NOVOS);
const ATIVOS = ['recebida', 'em_analise', 'aprovada', 'em_atendimento'].concat(G.STATUS_NOVOS);
const MOTIVOS = ['cliente_aguardando', 'prazo_combinado', 'cliente_importante', 'erro_nosso', 'retirada', 'outro'];
const ACOES_GESTAO = ['encaminhar', 'redistribuir', 'devolver', 'aceitar', 'andamento', 'observacao', 'pendencia', 'finalizar', 'pedir_retorno', 'resposta_vendedora', 'mensagem']; // ações aceitas
const ACOES_HIST = ['criado', 'reforco', 'status', 'assumir', 'interno', 'encaminhar', 'redistribuir', 'devolver', 'aceitar', 'andamento', 'observacao', 'pendencia', 'finalizar', 'retorno_pedido', 'resposta_vendedora', 'mensagem', 'sistema', 'arquivo']; // eventos gravados ('arquivo' = marcador de eventos antigos que foram para o arquivo)
const CANAIS = ['vendedora', 'setor']; // quem lê a mensagem: 'vendedora' = todos (inclusive ela); 'setor' = líder e o setor da solicitação
const MAX_MSG_VENDEDORA = 20; // respostas dela por solicitação
const LIMITE_POR_DIA = 10; // pedidos de prioridade por vendedora (nome) em 24 h, para a fila não virar tudo urgente
const DIAS_PARA_LIMPAR = 60;
const FUSO = 'America/Sao_Paulo';
// nomes antigos (versão de teste) viram os novos
const STATUS_ANTIGO = { recebido: 'recebida', atendido: 'concluida', nao_foi_possivel: 'nao_aprovada', cancelado: 'nao_aprovada' };

// Número do pedido: só dígitos, sem zeros à esquerda, de 4 a 10 dígitos (igual ao servidor).
function numeroDoPedido(x) {
  const d = String(x == null ? '' : x).trim().replace(/\.0+$/, '').replace(/\D/g, '').replace(/^0+/, '');
  return d.length >= 4 && d.length <= 10 ? d : null;
}
const texto = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[ \t]+/g, ' ').trim().slice(0, max) : '');
const dataHora = (v) => { const s = texto(v, 30); return s && !Number.isNaN(Date.parse(s)) ? new Date(s).toISOString() : ''; };
const statusDe = (v) => (STATUS.includes(v) ? v : STATUS_ANTIGO[v] || '');
const setorDe = (v) => (G.SETOR_IDS.includes(v) ? v : '');

// Campos da central de gestão (todos opcionais: solicitação antiga não tem nenhum e continua legível). Só existe `gestao` depois que alguém mexe pelo fluxo novo.
const CAMPOS_DATA = ['analisadoEm', 'aprovadoEm', 'primeiroEncaminhadoEm', 'encaminhadoEm', 'aceiteEm', 'pendenciaEm', 'devolvidaEm', 'concluidaEm', 'recusadaEm', 'retornoPedidoEm', 'despachadoAvisadoEm'];
const CAMPOS_PESSOA = ['analisadoPor', 'aprovadoPor', 'encaminhadoPor', 'aceitoPor', 'concluidaPor', 'recusadaPor'];
function normalizarGestao(x) {
  if (!x || typeof x !== 'object') return null;
  const g = { setor: setorDe(x.setor), setorSugerido: setorDe(x.setorSugerido), responsavelSetor: texto(x.responsavelSetor, 30), setorAnterior: setorDe(x.setorAnterior), pendencia: texto(x.pendencia, MAX_TEXTO), motivoConclusao: texto(x.motivoConclusao, MAX_TEXTO), retornoPedido: texto(x.retornoPedido, MAX_TEXTO), statusAntesRetorno: ATIVOS.includes(x.statusAntesRetorno) && x.statusAntesRetorno !== 'aguardando_retorno' ? x.statusAntesRetorno : '', passou: (Array.isArray(x.passou) ? x.passou : []).map(setorDe).filter(Boolean).slice(0, 12) };
  for (const c of CAMPOS_DATA) g[c] = dataHora(x[c]);
  for (const c of CAMPOS_PESSOA) g[c] = texto(x[c], 60);
  return g;
}
const gg = (l) => l.gestao || {};
const gestaoDe = (l) => { if (!l.gestao) l.gestao = normalizarGestao({}); return l.gestao; };

let contador = 0;
const novoId = (agora) => 'p' + Number(agora || Date.now()).toString(36) + (contador++ % 1296).toString(36).padStart(2, '0') + Math.random().toString(36).slice(2, 6);

function normalizarLinha(x) {
  if (!x || typeof x !== 'object') return null;
  const pedido = numeroDoPedido(x.pedido);
  const id = texto(x.id, 40);
  if (!pedido || !id) return null;
  const linha = {
    id, pedido, protocolo: texto(x.protocolo, 30),
    nivel: NIVEIS.includes(x.nivel) ? x.nivel : 'normal',
    motivo: MOTIVOS.includes(x.motivo) ? x.motivo : 'outro',
    observacao: texto(x.observacao, 300), pedidoPor: texto(x.pedidoPor, 60), conta: texto(x.conta, 24), filial: texto(x.filial, 40),
    status: statusDe(x.status) || 'recebida',
    resposta: texto(x.resposta, 300), responsavel: texto(x.responsavel, 60), respondidoPor: texto(x.respondidoPor, 60),
    naoAchado: Boolean(x.naoAchado), paraQuando: PQ.normalizar(x.paraQuando),
    criadoEm: dataHora(x.criadoEm), atualizadoEm: dataHora(x.atualizadoEm),
    historico: (Array.isArray(x.historico) ? x.historico : []).slice(-MAX_HISTORICO).map((h) => {
      const e = {
        em: dataHora(h && h.em), acao: ACOES_HIST.includes(h && h.acao) ? h.acao : 'status', por: texto(h && h.por, 60), conta: texto(h && h.conta, 24), texto: texto(h && h.texto, MAX_TEXTO),
        nivel: NIVEIS.includes(h && h.nivel) ? h.nivel : '', status: statusDe(h && h.status)
      };
      const setor = setorDe(h && h.setor), canal = CANAIS.includes(h && h.canal) ? h.canal : '';
      if (setor) e.setor = setor;
      if (canal) e.canal = canal;
      return e;
    })
  };
  const etapaInicial = texto(x.etapaInicial, 120); if (etapaInicial) linha.etapaInicial = etapaInicial;
  const arq = Math.floor(Number(x.eventosArquivados)); if (arq > 0) linha.eventosArquivados = arq;
  const gestao = normalizarGestao(x.gestao); if (gestao) linha.gestao = gestao;
  return linha;
}

function normalizarLista(dado) {
  const lista = [], ids = new Set();
  for (const it of (dado && Array.isArray(dado.linhas) ? dado.linhas : [])) {
    const l = normalizarLinha(it);
    if (!l || ids.has(l.id)) continue;
    ids.add(l.id); lista.push(l);
    if (lista.length >= MAX_LEITURA) break;
  }
  return lista;
}

// Os que já terminaram há mais de 60 dias saem da lista (a lista não cresce para sempre).
function limpar(linhas, agora) { return dividirIdade(linhas, agora).mantidas; }
// Quem sai da lista NÃO é apagado: vai para o arquivo mensal (ver paraArquivo). Solicitações que foram encaminhadas a um setor (gestao.encaminhadoEm)
// continuam na lista (histórico permanente) até a regra de tamanho abaixo; as demais finalizadas há mais de 60 dias seguem a regra antiga, agora arquivadas.
function dividirIdade(linhas, agora) {
  const corte = (agora || Date.now()) - DIAS_PARA_LIMPAR * 864e5, mantidas = [], arquivar = [];
  for (const l of linhas) ((l.gestao && l.gestao.encaminhadoEm) || ATIVOS.includes(l.status) || Date.parse(l.atualizadoEm || l.criadoEm || 0) >= corte ? mantidas : arquivar).push(l);
  return { mantidas, arquivar };
}
// Regra de tamanho: passou de ~4.000, as finalizadas (concluídas/recusadas) mais antigas vão para o arquivo até sobrar ~3.000. Nunca as ativas.
function dividirTamanho(linhas, limite, alvo) {
  if (linhas.length <= (limite || LIMITE_ARQUIVO)) return { mantidas: linhas, arquivar: [] };
  const querer = linhas.length - (alvo || ALVO_ARQUIVO);
  const velhas = linhas.filter((l) => !ATIVOS.includes(l.status)).sort((a, b) => String(a.atualizadoEm || a.criadoEm).localeCompare(String(b.atualizadoEm || b.criadoEm))).slice(0, Math.max(0, querer));
  const sai = new Set(velhas.map((l) => l.id));
  return { mantidas: linhas.filter((l) => !sai.has(l.id)), arquivar: velhas };
}
// O que gravar depois de uma ação: { linhas (para a lista), arquivar (linhas que saem da lista), eventos ([{id, protocolo, pedido, eventos}] antigos de linhas que continuam) }.
// Tudo que sai da lista vai para o arquivo; quem chama grava o arquivo ANTES da lista (se cair no meio, sobra cópia, nunca falta).
function paraArquivo(linhas, limite, alvo) {
  const idade = linhas.arquivarIdade || [], t = dividirTamanho(linhas, limite, alvo), eventos = [];
  for (const l of linhas.concat(idade)) if (l.paraArquivo && l.paraArquivo.length) { eventos.push({ id: l.id, protocolo: l.protocolo, pedido: l.pedido, eventos: l.paraArquivo }); }
  for (const l of linhas.concat(idade)) delete l.paraArquivo;
  return { linhas: t.mantidas, arquivar: idade.concat(t.arquivar), eventos };
}

// Protocolo legível: PRI-AAAAMMDD-NNN (NNN = ordem do dia). Como a lista guarda 60 dias, o número não se repete no mesmo dia.
function novoProtocolo(linhas, agora) {
  const dia = new Date(agora || Date.now()).toLocaleDateString('sv-SE', { timeZone: FUSO }).replace(/-/g, '');
  const prefixo = 'PRI-' + dia + '-';
  let maior = 0;
  for (const l of linhas) if (l.protocolo && l.protocolo.startsWith(prefixo)) maior = Math.max(maior, Number(l.protocolo.slice(prefixo.length)) || 0);
  return prefixo + String(maior + 1).padStart(3, '0');
}

// Acrescenta um evento. Passou de MAX_HISTORICO: os mais antigos (menos o "criado") saem para l.paraArquivo (quem grava leva ao arquivo mensal) e fica
// um marcador "N eventos antigos arquivados". Nada se perde.
const add = (l, h) => {
  let ev = l.historico.concat([h]);
  if (ev.length > MAX_HISTORICO) {
    const cabeca = ev[0] && ev[0].acao === 'criado' ? [ev[0]] : [];
    const resto = ev.slice(cabeca.length);
    if (resto[0] && resto[0].acao === 'arquivo') resto.shift();
    const saiu = resto.splice(0, Math.max(1, resto.length - (ALVO_HISTORICO - cabeca.length - 1)));
    l.paraArquivo = (l.paraArquivo || []).concat(saiu);
    l.eventosArquivados = (l.eventosArquivados || 0) + saiu.length;
    ev = cabeca.concat([{ em: h.em, acao: 'arquivo', por: 'Sistema', conta: '', texto: l.eventosArquivados + ' eventos antigos arquivados', nivel: '', status: '' }], resto);
  }
  l.historico = ev;
};

// Aplica uma ação e devolve { linhas, erro?, resultado? }.
//  criar   { pedido, nivel, motivo, observacao, pedidoPor, filial?, naoAchado? }  (a vendedora; quem = nome digitado)
//  status  { id, status, resposta }                                              (a equipe logada; quem = usuário)
//  assumir { id }                                                                (a equipe: registra quem pegou; recebida vira em análise)
//  interno { id, texto }                                                         (comentário só da equipe, a vendedora nunca vê)
//  Central de gestão (ctx = { papel: 'lider'|'setor'|'vendedora', setores: [ids do responsável], login, config, sugestao }; sem ctx = líder, como sempre foi):
//  encaminhar { id, setor, responsavel?, texto?, aprovar? } · redistribuir { id, setor, responsavel?, texto } · devolver { id, texto } · aceitar { id } · andamento { id, texto? }
//  observacao { id, texto } · pendencia { id, texto } · finalizar { id, motivo, confirmar:true } · pedir_retorno { id, texto } · mensagem { id, texto, canal } · resposta_vendedora { id, texto }
function aplicar(linhasAtuais, corpo, quem, agora, ctx) {
  const div = dividirIdade(normalizarLista({ linhas: linhasAtuais }), agora), linhas = div.mantidas;
  Object.defineProperty(linhas, 'arquivarIdade', { value: div.arquivar, enumerable: false }); // quem grava leva isto ao arquivo (paraArquivo)
  const acao = corpo && corpo.acao;
  const quando = new Date(agora || Date.now()).toISOString();
  const por = texto(quem, 60);
  const papel = (ctx && ctx.papel) || 'lider';
  if (acao === 'resposta_vendedora' && papel !== 'vendedora') return { linhas, erro: 'ação inválida' };
  if (papel === 'setor' && !ACOES_SETOR.includes(acao)) return { linhas, erro: 'Seu acesso não permite esta ação.' };
  if (papel === 'vendedora' && acao !== 'resposta_vendedora') return { linhas, erro: 'Seu acesso não permite esta ação.' };
  if (acao === 'criar') {
    const pedido = numeroDoPedido(corpo.pedido);
    if (!pedido) return { linhas, erro: 'Número do pedido inválido (só números, de 4 a 10 dígitos).' };
    const nivel = corpo.nivel;
    if (!NIVEIS.includes(nivel)) return { linhas, erro: 'Escolha o nível de prioridade.' };
    const motivo = corpo.motivo;
    if (!MOTIVOS.includes(motivo)) return { linhas, erro: 'Escolha o motivo do pedido de prioridade.' };
    const pedidoPor = texto(corpo.pedidoPor, 60);
    if (pedidoPor.length < 2) return { linhas, erro: 'Diga seu nome para a equipe saber quem pediu.' };
    const observacao = texto(corpo.observacao, 300);
    if (motivo === 'outro' && observacao.length < 5) return { linhas, erro: 'Explique o motivo na observação.' };
    const pq = PQ.validar(corpo.paraQuando, agora); // "Para quando": opcional, mas se vier tem que ser válido
    if (pq.erro) return { linhas, erro: pq.erro };
    const ativa = linhas.find((l) => l.pedido === pedido && ATIVOS.includes(l.status));
    if (ativa) {
      // já está na fila: não cria outro, reforça o existente (sobe o nível se for maior) e registra a observação
      if (PESO_NIVEL[nivel] > PESO_NIVEL[ativa.nivel]) ativa.nivel = nivel;
      add(ativa, { em: quando, acao: 'reforco', por: pedidoPor, conta: texto(corpo.conta, 24), texto: observacao, nivel, status: '' });
      if (pq.valor && !ativa.paraQuando) ativa.paraQuando = pq.valor;
      ativa.atualizadoEm = quando;
      return { linhas, resultado: { id: ativa.id, duplicado: true } };
    }
    const desde = (agora || Date.now()) - 864e5, quemPediu = pedidoPor.toLowerCase();
    if (linhas.filter((l) => l.pedidoPor.toLowerCase() === quemPediu && Date.parse(l.criadoEm) >= desde).length >= LIMITE_POR_DIA) return { linhas, erro: 'Você já fez ' + LIMITE_POR_DIA + ' pedidos de prioridade hoje. Fale direto com a equipe da expedição.' };
    if (linhas.length >= MAX_LINHAS) return { linhas, erro: 'A fila está cheia no momento. Fale com a equipe da expedição.' };
    const nova = {
      id: novoId(agora), protocolo: novoProtocolo(linhas, agora), pedido, nivel, motivo, observacao, pedidoPor, conta: texto(corpo.conta, 24), filial: texto(corpo.filial, 40), status: 'recebida', resposta: '', responsavel: '', respondidoPor: '', naoAchado: Boolean(corpo.naoAchado), paraQuando: pq.valor,
      criadoEm: quando, atualizadoEm: quando, historico: [{ em: quando, acao: 'criado', por: pedidoPor, texto: observacao, nivel, status: 'recebida' }]
    };
    const etapaInicial = texto(corpo.etapaInicial, 120); if (etapaInicial) nova.etapaInicial = etapaInicial; // etapa do pedido NO MOMENTO da solicitação (a atual vem ao vivo)
    linhas.unshift(nova);
    return { linhas, resultado: { id: nova.id, duplicado: false } };
  }
  const l = linhas.find((x) => x.id === texto(corpo && corpo.id, 40));
  if (acao === 'status' || acao === 'assumir' || acao === 'interno' || ACOES_GESTAO.includes(acao)) {
    if (!l) return { linhas, erro: 'Pedido de prioridade não encontrado.' };
  }
  if (ACOES_GESTAO.includes(acao)) return aplicarGestao(linhas, l, acao, corpo, por, quando, ctx || {}, papel);
  if (acao === 'status') {
    if (!STATUS.includes(corpo.status)) return { linhas, erro: 'Status inválido.' };
    if (G.STATUS_NOVOS.includes(corpo.status)) return { linhas, erro: 'Este status é do fluxo de encaminhamento: use Encaminhar, Aceitar, Pendência ou Pedir retorno.' };
    const resposta = texto(corpo.resposta, 300);
    if (corpo.status === 'nao_aprovada' && !resposta) return { linhas, erro: 'Explique o motivo na resposta para a vendedora.' };
    const g0 = gg(l);
    if (g0.setor && G.NO_SETOR.includes(l.status) && ['recebida', 'em_analise', 'aprovada'].includes(corpo.status)) return { linhas, erro: 'A solicitação já está com o setor ' + G.SETOR_NOME[g0.setor] + '. Use Redistribuir ou conclua.' };
    if (corpo.status === 'concluida') { // conclusão sempre exige o responsável: confirmação + texto (com ou sem setor)
      const motivo = texto(corpo.motivo || corpo.resposta, MAX_TEXTO);
      if (corpo.confirmar !== true) return { linhas, erro: 'Confirme a conclusão (é preciso a confirmação do responsável).' };
      if (motivo.length < 3) return { linhas, erro: 'Escreva como a solicitação foi concluída (a vendedora vê).' };
    }
    const g = gestaoDe(l);
    if (!g.analisadoEm && por) { g.analisadoEm = quando; g.analisadoPor = por; }
    if (corpo.status === 'aprovada' && l.status !== 'aprovada') { g.aprovadoEm = quando; g.aprovadoPor = por; }
    if (corpo.status === 'nao_aprovada') { g.recusadaEm = quando; g.recusadaPor = por; }
    if (corpo.status === 'concluida') { g.concluidaEm = quando; g.concluidaPor = por; g.motivoConclusao = texto(corpo.motivo || corpo.resposta, MAX_TEXTO); }
    else if (G.FINAIS.includes(l.status)) { g.concluidaEm = ''; g.concluidaPor = ''; } // reaberta: o novo marco de conclusão virá na próxima conclusão (o histórico guarda a anterior)
    let voltouAoLider = '';
    if (G.FINAIS.includes(l.status) && !G.FINAIS.includes(corpo.status) && g.setor) { // reaberta: volta para o líder, não fica na fila do setor
      voltouAoLider = g.setor; g.setorAnterior = g.setor; g.setor = ''; g.responsavelSetor = ''; g.aceiteEm = ''; g.aceitoPor = ''; g.pendencia = ''; g.devolvidaEm = quando;
    }
    l.status = corpo.status;
    if (resposta) l.resposta = resposta;
    if (!l.responsavel && por) l.responsavel = por; // quem mexeu primeiro assume
    l.respondidoPor = por; l.atualizadoEm = quando;
    add(l, { em: quando, acao: 'status', por, texto: resposta, nivel: '', status: corpo.status });
    if (voltouAoLider) add(l, { em: quando, acao: 'sistema', por: 'Sistema', texto: 'Reaberta: voltou para o líder; deixou a fila do setor ' + (G.SETOR_NOME[voltouAoLider] || voltouAoLider) + '. Encaminhe de novo se precisar.', nivel: '', status: '' });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'assumir') {
    if (!por) return { linhas, erro: 'Quem está assumindo?' };
    if (!ATIVOS.includes(l.status)) return { linhas, erro: 'Este pedido de prioridade já foi finalizado.' };
    l.responsavel = por; l.atualizadoEm = quando;
    const g = gestaoDe(l); if (!g.analisadoEm) { g.analisadoEm = quando; g.analisadoPor = por; }
    const muda = l.status === 'recebida';
    if (muda) l.status = 'em_analise';
    add(l, { em: quando, acao: 'assumir', por, texto: '', nivel: '', status: muda ? 'em_analise' : '' });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'interno') {
    const t = texto(corpo.texto, 300);
    if (!t) return { linhas, erro: 'Escreva o comentário.' };
    l.atualizadoEm = quando;
    add(l, { em: quando, acao: 'interno', por, texto: t, nivel: '', status: '' });
    return { linhas, resultado: { id: l.id } };
  }
  return { linhas, erro: 'ação inválida' };
}

const ACOES_SETOR = ['aceitar', 'andamento', 'observacao', 'pendencia', 'finalizar', 'devolver', 'mensagem', 'pedir_retorno'];
const NOMES_STATUS_ERRO = (s) => G.ROTULO_STATUS[s] || s;

// Ações do fluxo de gestão. Toda mudança grava quem, quando e em qual setor (histórico imutável: só se acrescenta).
function aplicarGestao(linhas, l, acao, corpo, por, quando, ctx, papel) {
  const erro = (m) => ({ linhas, erro: m });
  const g0 = gg(l), lider = papel === 'lider';
  // setor só mexe no que está com o setor dele; qualquer outro caso responde "não encontrado" (não confirma que existe)
  if (papel === 'setor' && !(ctx.setores || []).includes(g0.setor)) return erro('Pedido de prioridade não encontrado.');
  if (!por && papel !== 'vendedora') return erro('Quem está fazendo isso? Entre de novo.');
  const ativa = ATIVOS.includes(l.status);
  if (!ativa) return erro('Esta solicitação já foi finalizada (' + NOMES_STATUS_ERRO(l.status) + '). O histórico continua guardado.');
  const g = gestaoDe(l);
  const t = (max) => texto(corpo.texto, max || MAX_TEXTO);
  const reg = (extra) => add(l, Object.assign({ em: quando, acao, por, texto: '', nivel: '', status: '' }, extra));
  const tocar = () => { l.atualizadoEm = quando; };
  const marcaAnalise = () => { if (!g.analisadoEm && lider) { g.analisadoEm = quando; g.analisadoPor = por; } };
  const configResp = (setor) => ((ctx.config && ctx.config.responsaveis) || {})[setor] || [];

  if (acao === 'encaminhar' || acao === 'redistribuir') {
    if (!lider) return erro('Só o líder encaminha ou redistribui.');
    const setor = corpo.setor;
    if (!G.SETOR_IDS.includes(setor)) return erro('Escolha o setor responsável.');
    const resp = texto(corpo.responsavel, 30).toLowerCase();
    if (resp && !configResp(setor).includes(resp)) return erro('Essa pessoa não está na lista de responsáveis do setor ' + G.SETOR_NOME[setor] + ' (o administrador cadastra em Configuração).');
    const nota = t();
    if (acao === 'encaminhar') {
      if (G.NO_SETOR.includes(l.status)) return erro('A solicitação já está com o setor ' + (G.SETOR_NOME[g.setor] || '') + '. Use Redistribuir (e explique o motivo).');
      if (['recebida', 'em_analise'].includes(l.status)) {
        if (corpo.aprovar !== true) return erro('Toda prioridade passa por aprovação: aprove antes de encaminhar.');
        marcaAnalise();
        g.aprovadoEm = quando; g.aprovadoPor = por; l.status = 'aprovada'; if (!l.responsavel) l.responsavel = por; l.respondidoPor = por;
        reg({ acao: 'status', status: 'aprovada' });
      }
      if (!['aprovada', 'aguardando_encaminhamento'].includes(l.status)) return erro('Não dá para encaminhar uma solicitação ' + NOMES_STATUS_ERRO(l.status).toLowerCase() + '.');
    } else {
      if (!G.NO_SETOR.includes(l.status)) return erro('Só se redistribui o que já está com um setor.');
      if (setor === g.setor && (resp || '') === (g.responsavelSetor || '')) return erro('Escolha outro setor ou outro responsável.');
      if (nota.length < 3) return erro('Explique o motivo da redistribuição.');
    }
    g.setorAnterior = g.setor || g.setorAnterior; g.passou = (g.passou || []).concat(g.setor && !(g.passou || []).includes(g.setor) ? [g.setor] : []).slice(-12);
    g.setor = setor; g.setorSugerido = G.SETOR_IDS.includes(ctx.sugestao) ? ctx.sugestao : ''; g.responsavelSetor = resp;
    g.encaminhadoEm = quando; g.encaminhadoPor = por; g.primeiroEncaminhadoEm = g.primeiroEncaminhadoEm || quando;
    g.aceiteEm = ''; g.aceitoPor = ''; g.pendencia = ''; g.retornoPedido = ''; g.statusAntesRetorno = ''; g.devolvidaEm = '';
    l.status = resp ? 'aguardando_aceite' : 'encaminhada';
    tocar(); marcaAnalise();
    reg({ setor, status: l.status, texto: nota });
    return { linhas, resultado: { id: l.id } };
  }

  if (acao === 'aceitar') {
    if (!['encaminhada', 'aguardando_aceite'].includes(l.status)) return erro('Esta solicitação não está aguardando aceite (' + NOMES_STATUS_ERRO(l.status) + ').');
    if (papel === 'setor' && l.status === 'aguardando_aceite' && g.responsavelSetor && g.responsavelSetor !== String(ctx.login || '').toLowerCase()) return erro('Esta solicitação foi encaminhada para outro responsável do setor.');
    g.aceiteEm = quando; g.aceitoPor = por; g.responsavelSetor = String(ctx.login || por).toLowerCase().slice(0, 30);
    l.status = 'em_atendimento'; tocar(); reg({ setor: g.setor, status: 'em_atendimento', texto: t() });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'andamento') {
    if (!['em_atendimento', 'com_pendencia'].includes(l.status)) return erro('Aceite o atendimento primeiro.');
    const antes = l.status; g.pendencia = ''; l.status = 'em_atendimento'; tocar();
    reg({ setor: g.setor, status: 'em_atendimento', texto: t() || (antes === 'com_pendencia' ? 'Pendência resolvida, atendimento retomado.' : '') });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'observacao') {
    if (!G.NO_SETOR.includes(l.status)) return erro('A observação do setor só vale depois do encaminhamento.');
    const x = t(); if (x.length < 3) return erro('Escreva a observação.');
    tocar(); reg({ setor: g.setor, texto: x, canal: 'setor' });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'pendencia') {
    if (!['em_atendimento', 'com_pendencia'].includes(l.status)) return erro('Só dá para registrar pendência depois de aceitar o atendimento.');
    const x = t(); if (x.length < 3) return erro('Descreva a pendência (o que está faltando e com quem).');
    g.pendencia = x; g.pendenciaEm = quando; l.status = 'com_pendencia'; tocar();
    reg({ setor: g.setor, status: 'com_pendencia', texto: x, canal: 'setor' });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'devolver') {
    if (!['encaminhada', 'aguardando_aceite', 'em_atendimento', 'com_pendencia'].includes(l.status)) return erro('Só se devolve o que está com o setor.');
    const x = t(); if (x.length < 3) return erro('Explique por que está devolvendo ao líder.');
    const setor = g.setor;
    g.setorAnterior = setor; g.setor = ''; g.responsavelSetor = ''; g.aceiteEm = ''; g.aceitoPor = ''; g.pendencia = ''; g.devolvidaEm = quando;
    l.status = 'aguardando_encaminhamento'; tocar();
    reg({ setor, status: 'aguardando_encaminhamento', texto: x, canal: 'setor' });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'finalizar') {
    if (!lider && !['em_atendimento', 'com_pendencia'].includes(l.status)) return erro('Aceite o atendimento antes de finalizar.');
    if (lider && !G.NO_SETOR.includes(l.status)) return erro('Para concluir uma solicitação que não está com setor, use "Concluir" na resposta.');
    if (corpo.confirmar !== true) return erro('Confirme a finalização: é preciso a confirmação do responsável.');
    const motivo = texto(corpo.motivo, MAX_TEXTO); if (motivo.length < 3) return erro('Escreva como a solicitação foi concluída (a vendedora vê este texto).');
    g.concluidaEm = quando; g.concluidaPor = por; g.motivoConclusao = motivo; g.pendencia = '';
    l.status = 'concluida'; l.resposta = motivo.slice(0, 300); l.respondidoPor = por; tocar();
    reg({ setor: g.setor, status: 'concluida', texto: motivo });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'pedir_retorno') {
    if (l.status === 'aguardando_retorno') return erro('Já está aguardando o retorno da vendedora.');
    if (papel === 'setor' && !G.NO_SETOR.includes(l.status)) return erro('Não dá para pedir retorno agora.');
    const x = t(); if (x.length < 3) return erro('Escreva o que você precisa que a vendedora responda.');
    g.statusAntesRetorno = l.status; g.retornoPedido = x; g.retornoPedidoEm = quando; l.status = 'aguardando_retorno'; tocar();
    reg({ acao: 'retorno_pedido', setor: g.setor || '', status: 'aguardando_retorno', texto: x, canal: 'vendedora' });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'mensagem') {
    const x = t(); if (x.length < 1) return erro('Escreva a mensagem.');
    const canal = papel === 'setor' ? 'setor' : (CANAIS.includes(corpo.canal) ? corpo.canal : 'setor');
    if (canal === 'setor' && !g.setor) return erro('A solicitação ainda não está com um setor: escreva para a vendedora ou encaminhe primeiro.');
    marcaAnalise(); tocar();
    reg({ setor: canal === 'setor' ? g.setor : (g.setor || ''), texto: x, canal });
    return { linhas, resultado: { id: l.id } };
  }
  if (acao === 'resposta_vendedora') {
    const x = t(); if (x.length < 1) return erro('Escreva a mensagem.');
    if (l.historico.filter((h) => h.acao === 'resposta_vendedora').length >= MAX_MSG_VENDEDORA) return erro('Você já mandou muitas mensagens nesta solicitação. Fale direto com a equipe.');
    const volta = l.status === 'aguardando_retorno';
    if (volta) { l.status = g.statusAntesRetorno || (g.setor ? 'em_atendimento' : 'em_analise'); g.retornoPedido = ''; g.statusAntesRetorno = ''; }
    tocar(); reg({ setor: g.setor || '', texto: x, canal: 'vendedora', status: volta ? l.status : '' });
    return { linhas, resultado: { id: l.id, voltou: volta } };
  }
  return erro('ação inválida');
}

// Liga ao login da vendedora as solicitações que ela já tinha feito neste aparelho (só as sem conta e com o mesmo nome).
function vincularConta(linhasAtuais, ids, nome, login) {
  const linhas = normalizarLista({ linhas: linhasAtuais });
  const quero = new Set((Array.isArray(ids) ? ids : []).map((x) => texto(x, 40)).filter(Boolean).slice(0, 100)), n = texto(nome, 60).toLowerCase();
  let mudou = 0;
  for (const l of linhas) if (quero.has(l.id) && !l.conta && l.pedidoPor.toLowerCase() === n) { l.conta = login; mudou++; }
  return { linhas, mudou };
}

// Pedidos que já foram despachados deixam de precisar de prioridade: o sistema conclui sozinho (registrado como "Sistema").
function fecharDespachados(linhasAtuais, despachados, agora) {
  const linhas = normalizarLista({ linhas: linhasAtuais });
  const quando = new Date(agora || Date.now()).toISOString();
  let mudou = 0;
  for (const l of linhas) {
    if (!ATIVOS.includes(l.status) || !despachados.has(l.pedido)) continue;
    if (gg(l).setor || G.NO_SETOR.includes(l.status)) {
      // já está com um setor: conclusão exige confirmação do responsável, então o sistema só avisa (uma vez) no histórico
      const g = gestaoDe(l);
      if (!g.despachadoAvisadoEm) { g.despachadoAvisadoEm = quando; add(l, { em: quando, acao: 'sistema', por: 'Sistema', texto: 'O pedido já foi despachado: o responsável pode finalizar esta solicitação.', nivel: '', status: '', setor: g.setor, canal: 'setor' }); l.atualizadoEm = quando; mudou++; }
      continue;
    }
    { const g = gestaoDe(l); g.concluidaEm = quando; g.concluidaPor = 'Sistema'; g.motivoConclusao = 'Pedido despachado (conclusão automática do sistema).'; }
    l.status = 'concluida'; l.resposta = 'Pedido despachado.'; l.respondidoPor = 'Sistema'; l.atualizadoEm = quando;
    add(l, { em: quando, acao: 'status', por: 'Sistema', texto: 'Pedido despachado.', nivel: '', status: 'concluida' });
    mudou++;
  }
  return { linhas, mudou };
}

// O que a vendedora vê do histórico: o que aconteceu e quando, sem nomes da equipe e sem comentários internos.
function historicoPublico(l, dono) {
  const saida = [];
  for (const h of l.historico) {
    if (h.acao === 'criado') saida.push({ em: h.em, status: 'recebida', texto: '' });
    else if (h.acao === 'reforco') saida.push({ em: h.em, status: '', texto: 'Pedido reforçado' + (h.nivel ? ' (nível ' + h.nivel + ')' : '') });
    else if (h.acao === 'status') saida.push({ em: h.em, status: G.statusPublico(h.status), texto: h.texto });
    else if (h.acao === 'assumir' && h.status) saida.push({ em: h.em, status: h.status, texto: '' });
    // central de gestão: só o que a vendedora pode ver (setor responsável, início do atendimento, conclusão, perguntas e as mensagens dela). Sem nomes, sem observação, sem pendência.
    else if ((h.acao === 'encaminhar' || h.acao === 'redistribuir') && h.setor) saida.push({ em: h.em, status: 'aprovada', texto: 'Encaminhada ao setor ' + G.SETOR_NOME[h.setor] });
    else if (h.acao === 'aceitar') saida.push({ em: h.em, status: 'em_atendimento', texto: 'O setor responsável iniciou o atendimento' });
    else if (h.acao === 'finalizar') saida.push({ em: h.em, status: 'concluida', texto: dono === false ? '' : h.texto }); // quem só reforçou não lê o texto da conclusão
    else if (dono !== false && h.acao === 'retorno_pedido') saida.push({ em: h.em, status: 'aguardando_retorno', texto: h.texto, de: 'logistica' });
    else if (dono !== false && h.acao === 'resposta_vendedora') saida.push({ em: h.em, status: '', texto: h.texto, de: 'voce' });
    else if (dono !== false && h.acao === 'mensagem' && h.canal === 'vendedora') saida.push({ em: h.em, status: '', texto: h.texto, de: 'logistica' });
  }
  return saida;
}

// O retorno que a vendedora recebe, em linguagem simples: recebida, aprovada/recusada, setor responsável, situação, última atualização, justificativa e conclusão.
// Nunca leva nome de quem atendeu, observação do setor, pendência, comentário interno nem prazo.
function retornoVendedora(l, dono) {
  const g = gg(l), pub = G.statusPublico(l.status);
  const decisao = l.status === 'nao_aprovada' ? 'recusada' : (['aprovada', 'aguardando_encaminhamento', 'encaminhada', 'aguardando_aceite', 'em_atendimento', 'com_pendencia', 'concluida'].includes(l.status) || (l.status === 'aguardando_retorno' && g.aprovadoEm) ? 'aprovada' : '');
  const aprov = decisao === 'aprovada' ? (g.aprovadoEm || ((l.historico.find((h) => h.acao === 'status' && h.status === 'aprovada') || {}).em) || '') : '';
  const fim = l.status === 'concluida' ? (g.concluidaEm || '') : '';
  const feito = l.historico.slice().reverse().find((h) => h.acao === 'finalizar');
  return {
    recebidaEm: l.criadoEm, decisao, decisaoEm: decisao === 'recusada' ? (g.recusadaEm || l.atualizadoEm) : aprov,
    setor: g.setor ? G.SETOR_NOME[g.setor] : '', situacao: G.situacaoSimples(l.status), situacaoCod: pub, atualizadoEm: l.atualizadoEm,
    justificativa: l.status === 'nao_aprovada' ? l.resposta : '', pergunta: l.status === 'aguardando_retorno' && dono !== false ? g.retornoPedido : '', aguardaVoce: l.status === 'aguardando_retorno' && dono !== false,
    conclusao: l.status === 'concluida' ? { em: fim || l.atualizadoEm, texto: dono === false ? '' : (g.motivoConclusao || (feito && feito.texto) || l.resposta) } : null,
    visivel: !['recebida', 'em_analise'].includes(l.status) // há novidade para ela (aprovada em diante)
  };
}

// Cada vendedora vê só o que é dela. "Dela" = criou a solicitação (pelo login, ou pelo nome quando não tem login) ou reforçou uma que já existia.
// Dono vê motivo, observação e nome; quem só reforçou o pedido de outra pessoa vê status, nível e resposta, sem a observação nem o nome de quem pediu.
const mesmoNome = (a, b) => Boolean(a) && Boolean(b) && String(a).toLowerCase() === String(b).toLowerCase();
const ehDono = (l, quem) => (l.conta ? Boolean(quem && quem.login) && l.conta === quem.login : mesmoNome(l.pedidoPor, quem && quem.nome));
const reforcou = (l, login) => Boolean(login) && l.historico.some((h) => h.acao === 'reforco' && h.conta === login);
const ehDela = (l, login) => Boolean(login) && (l.conta === login || reforcou(l, login));
// Quem só reforçou o pedido de outra pessoa recebe um id DIFERENTE (idReforco(id), que não dá para desfazer): o id verdadeiro só fica com quem criou.
// Assim ninguém consegue pedir a linha de outra pessoa pelo id e ler a observação dela.
const visaoMeu = (l, dono, idReforco) => ({ id: dono === false && typeof idReforco === 'function' ? idReforco(l.id) : l.id, protocolo: l.protocolo, pedido: l.pedido, nivel: l.nivel, motivo: dono === false ? '' : l.motivo, status: G.statusPublico(l.status), observacao: dono === false ? '' : l.observacao, pedidoPor: dono === false ? '' : l.pedidoPor, resposta: l.resposta, reforco: dono === false, criadoEm: l.criadoEm, atualizadoEm: l.atualizadoEm, historico: historicoPublico(l, dono), paraQuando: dono === false ? null : l.paraQuando, retorno: retornoVendedora(l, dono) });

// O que o responsável de um setor enxerga: SÓ as solicitações com o setor dele; nunca comentário interno do líder nem eventos de outro setor.
// Pode ver quem pediu e a justificativa (é para isso que ele atende). Prazo/atraso vêm do cálculo do servidor (calc).
function visaoSetor(l, calc) {
  const g = gg(l), meu = g.setor;
  const hist = l.historico.filter((h) => {
    if (h.acao === 'interno') return false; // comentário interno do líder: o setor nunca vê
    if (h.acao === 'reforco') return true;
    if (h.setor) return h.setor === meu; // evento de outro setor (antes de redistribuir) não aparece
    if (h.acao === 'mensagem') return h.canal === 'vendedora';
    return ['criado', 'status', 'resposta_vendedora', 'retorno_pedido', 'sistema', 'arquivo'].includes(h.acao);
  }).map((h) => ({ em: h.em, acao: h.acao, por: h.por, texto: h.texto, status: h.status, setor: h.setor || '', canal: h.canal || '' }));
  return {
    id: l.id, protocolo: l.protocolo, pedido: l.pedido, nivel: l.nivel, motivo: l.motivo, justificativa: l.observacao, pedidoPor: l.pedidoPor, filial: l.filial,
    status: l.status, setor: meu, setorNome: G.SETOR_NOME[meu] || '', responsavelSetor: g.responsavelSetor || '', encaminhadoEm: g.encaminhadoEm || '', encaminhadoPor: g.encaminhadoPor || '',
    aceiteEm: g.aceiteEm || '', aceitoPor: g.aceitoPor || '', pendencia: g.pendencia || '', retornoPedido: g.retornoPedido || '', criadoEm: l.criadoEm, atualizadoEm: l.atualizadoEm, paraQuando: l.paraQuando, etapaInicial: l.etapaInicial || '',
    parado: G.ultimaMovimentacao(l), calc: calc || null, historico: hist
  };
}
const visaoDoSetor = (l, setores) => Boolean(gg(l).setor) && setores.includes(gg(l).setor);
const visaoFila = (l) => ({ pedido: l.pedido, nivel: l.nivel, status: l.status, criadoEm: l.criadoEm });

// Fila ordenada: urgente primeiro, depois a mais antiga.
function ordenarFila(linhas) {
  return linhas.slice().sort((a, b) => (PESO_NIVEL[b.nivel] - PESO_NIVEL[a.nivel]) || String(a.criadoEm).localeCompare(String(b.criadoEm)));
}

module.exports = { dividirIdade, dividirTamanho, paraArquivo, LIMITE_ARQUIVO, ALVO_ARQUIVO, MAX_HISTORICO, ACOES_GESTAO, ACOES_SETOR, STATUS_LEGADOS, MAX_MSG_VENDEDORA, retornoVendedora, visaoSetor, visaoDoSetor, normalizarGestao, MAX_LINHAS, LIMITE_POR_DIA, NIVEIS, STATUS, ATIVOS, MOTIVOS, numeroDoPedido, normalizarLinha, normalizarLista, limpar, novoProtocolo, aplicar, fecharDespachados, vincularConta, ehDono, ehDela, historicoPublico, visaoMeu, visaoFila, ordenarFila };
