/* Distribuição de pedidos por separador: estado do DIA (vínculos pedido -> separador e histórico append-only).
 * Funções puras sobre o objeto do dia (arquivo distribuicao-AAAA-MM-DD.json); quem lê e grava (objLoad/objSave, dentro de comFila) é distribuicao-servidor.js.
 * Regras: nada é apagado (reatribuir acrescenta ao histórico e troca o vínculo atual); limites de tamanho; arquivo por dia; formato aditivo (campo "v"). */
'use strict';
const crypto = require('node:crypto');

const VERSAO_FORMATO = 1;
const MAX_VINCULOS_DIA = 3000, MAX_HISTORICO_DIA = 12000, MAX_LOTES_DIA = 400, MAX_PEDIDOS_LOTE = 500, MAX_PRESENCAS_DIA = 200, MAX_REMOVIDOS_DIA = 3000;
const nomeDoArquivo = (dia) => 'distribuicao-' + dia + '.json';
const DIA_RE = /^\d{4}-\d{2}-\d{2}$/;
const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 80);
const num = (v) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0; };
const iso = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString() : ''; };
const FMT_DIA = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const diaSP = (v) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : FMT_DIA.format(d); };
class ErroDistribuicao extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra || null; } }

// O arquivo de um dia guarda tudo o que VALE PARA AQUELE DIA DE TRABALHO (data de trabalho), mesmo quando o pedido foi bipado antes (programação): cada vínculo traz a hora do bipe (em) e a data de trabalho.
// Campos acrescentados, todos opcionais (arquivos antigos continuam válidos; vínculo sem dataTrabalho vale para o dia do arquivo = dia do bipe): presencas (quem estará presente, só acrescenta) e removidos (vínculos programados retirados, com justificativa).
const novoDia = (dia) => ({ v: VERSAO_FORMATO, dia, versao: 0, vinculos: {}, lotes: [], historico: [], presencas: [], removidos: [] });
// Lê o que veio do disco (pode ser null ou de versão anterior): sempre devolve a forma completa, sem perder nada.
function normalizarDia(bruto, dia) {
  const b = bruto && typeof bruto === 'object' ? bruto : {};
  return Object.assign({}, b, {
    v: VERSAO_FORMATO, dia: b.dia || dia, versao: Math.max(0, Math.floor(Number(b.versao) || 0)),
    vinculos: b.vinculos && typeof b.vinculos === 'object' && !Array.isArray(b.vinculos) ? b.vinculos : {},
    lotes: Array.isArray(b.lotes) ? b.lotes : [], historico: Array.isArray(b.historico) ? b.historico : [],
    presencas: Array.isArray(b.presencas) ? b.presencas : [], removidos: Array.isArray(b.removidos) ? b.removidos : []
  });
}
const sepValido = (s) => (s && typeof s === 'object' && texto(s.id, 40) && texto(s.nome, 60) ? { id: texto(s.id, 40), nome: texto(s.nome, 60) } : null);

// Pedidos que já têm vínculo diferente do pedido agora (para o líder decidir se reatribui). reatribuir = Set de pedidos marcados.
function conflitos(estado, atribuicoes, reatribuir) {
  const ok = reatribuir instanceof Set ? reatribuir : new Set(reatribuir || []);
  const r = [];
  for (const a of atribuicoes) {
    const v = estado.vinculos[a.pedido];
    if (v && v.sep && v.sep.id !== a.sep.id && !ok.has(a.pedido)) r.push({ pedido: a.pedido, separador: v.sep.nome, em: v.em, por: v.porNome || v.por });
  }
  return r;
}

/* Grava um lote de vínculos. atribuicoes: [{ pedido, sep:{id,nome}, pecas, linhas, grupo, cliente }]. Devolve { estado, lote, mantidos, reatribuidos }.
 * Não muta o objeto recebido (devolve cópia rasa com vínculos/lotes/histórico novos), para a gravação só acontecer depois de tudo conferido. */
function aplicarLote(estadoAntigo, { atribuicoes, por, porNome, em, motivo, origem }) {
  const estado = normalizarDia(estadoAntigo, estadoAntigo && estadoAntigo.dia);
  const lista = (Array.isArray(atribuicoes) ? atribuicoes : []).filter((a) => a && a.pedido && sepValido(a.sep));
  if (!lista.length) throw new ErroDistribuicao(400, 'Nenhum pedido para vincular.');
  if (lista.length > MAX_PEDIDOS_LOTE) throw new ErroDistribuicao(400, 'No máximo ' + MAX_PEDIDOS_LOTE + ' pedidos por distribuição.');
  const quando = iso(em) || new Date().toISOString();
  const novos = lista.filter((a) => !estado.vinculos[a.pedido]).length;
  if (Object.keys(estado.vinculos).length + novos > MAX_VINCULOS_DIA) throw new ErroDistribuicao(409, 'Limite de ' + MAX_VINCULOS_DIA + ' pedidos vinculados por dia atingido.');
  if (estado.lotes.length >= MAX_LOTES_DIA) throw new ErroDistribuicao(409, 'Limite de ' + MAX_LOTES_DIA + ' distribuições por dia atingido.');
  const id = 'L' + quando.slice(0, 10).replace(/-/g, '') + '-' + quando.slice(11, 19).replace(/:/g, '') + '-' + crypto.randomBytes(2).toString('hex');
  const vinculos = Object.assign({}, estado.vinculos), historico = estado.historico.slice();
  const porSep = new Map(); let mantidos = 0, reatribuidos = 0, pecas = 0, linhas = 0;
  const versao = estado.versao + 1;
  const jaNoLote = new Set();
  const dataTrabalho = DIA_RE.test(String(estado.dia || '')) ? estado.dia : '', diaBipe = diaSP(quando), programado = Boolean(dataTrabalho && diaBipe && diaBipe < dataTrabalho);
  for (const a of lista) {
    if (jaNoLote.has(a.pedido)) continue; jaNoLote.add(a.pedido);
    const sep = sepValido(a.sep), antes = vinculos[a.pedido];
    if (antes && antes.sep && antes.sep.id === sep.id) { mantidos++; continue; }
    if (antes && antes.sep) reatribuidos++;
    vinculos[a.pedido] = { sep, em: quando, por: texto(por, 60), porNome: texto(porNome || por, 60), lote: id, pecas: num(a.pecas), linhas: Math.floor(num(a.linhas)), grupo: texto(a.grupo, 20) || 'outros', cliente: texto(a.cliente, 40), versao, dataTrabalho, programado: Boolean(programado || (antes && antes.programadoEm)), programadoEm: (antes && antes.programadoEm) || (programado ? diaBipe : '') };
    if (historico.length < MAX_HISTORICO_DIA) historico.push({ em: quando, por: texto(por, 60), tipo: antes && antes.sep ? 'reatribuicao' : 'vinculo', pedido: a.pedido, de: antes && antes.sep ? antes.sep : null, para: sep, lote: id, motivo: texto(motivo, 120), dataTrabalho, programado });
    else throw new ErroDistribuicao(409, 'Limite do histórico do dia atingido.');
    const x = porSep.get(sep.id) || { id: sep.id, nome: sep.nome, pedidos: 0, pecas: 0, linhas: 0 }; x.pedidos++; x.pecas = num(x.pecas + num(a.pecas)); x.linhas += Math.floor(num(a.linhas)); porSep.set(sep.id, x);
    pecas += num(a.pecas); linhas += Math.floor(num(a.linhas));
  }
  const gravados = [...porSep.values()].reduce((t, x) => t + x.pedidos, 0);
  const lote = { id, em: quando, por: texto(por, 60), porNome: texto(porNome || por, 60), origem: origem === 'reatribuicao' ? 'reatribuicao' : 'distribuicao', pedidos: gravados, pecas: num(pecas), linhas, motivo: texto(motivo, 120), dataTrabalho, programado, separadores: [...porSep.values()].sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR')) };
  if (!gravados) return { estado, lote: null, mantidos, reatribuidos: 0 };
  return { estado: Object.assign({}, estado, { versao, vinculos, historico, lotes: estado.lotes.concat([lote]) }), lote, mantidos, reatribuidos };
}

/* Remove vínculos PROGRAMADOS (dia que ainda não chegou), com justificativa. Nada é apagado do registro: o vínculo sai da lista atual, mas fica guardado inteiro em "removidos" e no histórico (evento NOVO tipo "remocao", com quem tinha o pedido).
 * pedidos: [string]. Devolve { estado, lote, removidos }. Quem chama confere antes que o dia é futuro e que há justificativa. */
function removerVinculos(estadoAntigo, { pedidos, por, porNome, em, motivo }) {
  const estado = normalizarDia(estadoAntigo, estadoAntigo && estadoAntigo.dia);
  const just = texto(motivo, 120);
  if (just.length < 3) throw new ErroDistribuicao(400, 'Informe a justificativa da remoção (poucas palavras).');
  const lista = [...new Set((Array.isArray(pedidos) ? pedidos : []).map((p) => String(p || '')).filter(Boolean))].slice(0, MAX_PEDIDOS_LOTE);
  const sem = lista.filter((p) => !estado.vinculos[p] || !estado.vinculos[p].sep);
  if (!lista.length) throw new ErroDistribuicao(400, 'Nenhum pedido para remover.');
  if (sem.length) throw new ErroDistribuicao(422, 'Estes pedidos não têm vínculo neste dia: ' + sem.join(', ') + '.', { semVinculo: sem });
  if (estado.historico.length + lista.length > MAX_HISTORICO_DIA || estado.removidos.length + lista.length > MAX_REMOVIDOS_DIA) throw new ErroDistribuicao(409, 'Limite do histórico do dia atingido.');
  if (estado.lotes.length >= MAX_LOTES_DIA) throw new ErroDistribuicao(409, 'Limite de ' + MAX_LOTES_DIA + ' distribuições por dia atingido.');
  const quando = iso(em) || new Date().toISOString(), versao = estado.versao + 1;
  const id = 'R' + quando.slice(0, 10).replace(/-/g, '') + '-' + quando.slice(11, 19).replace(/:/g, '') + '-' + crypto.randomBytes(2).toString('hex');
  const vinculos = Object.assign({}, estado.vinculos), historico = estado.historico.slice(), removidos = estado.removidos.slice();
  const porSep = new Map(); let pecas = 0, linhas = 0;
  for (const p of lista) {
    const v = vinculos[p]; delete vinculos[p];
    removidos.push(Object.assign({}, v, { pedido: p, removidoEm: quando, removidoPor: texto(por, 60), removidoPorNome: texto(porNome || por, 60), motivo: just, lote: id }));
    historico.push({ em: quando, por: texto(por, 60), tipo: 'remocao', pedido: p, de: v.sep, para: null, lote: id, motivo: just, dataTrabalho: estado.dia });
    const x = porSep.get(v.sep.id) || { id: v.sep.id, nome: v.sep.nome, pedidos: 0, pecas: 0, linhas: 0 }; x.pedidos++; x.pecas = num(x.pecas + num(v.pecas)); x.linhas += Math.floor(num(v.linhas)); porSep.set(v.sep.id, x);
    pecas += num(v.pecas); linhas += Math.floor(num(v.linhas));
  }
  const lote = { id, em: quando, por: texto(por, 60), porNome: texto(porNome || por, 60), origem: 'remocao', pedidos: lista.length, pecas: num(pecas), linhas, motivo: just, dataTrabalho: estado.dia, separadores: [...porSep.values()].sort((x, y) => x.nome.localeCompare(y.nome, 'pt-BR')) };
  return { estado: Object.assign({}, estado, { versao, vinculos, historico, removidos, lotes: estado.lotes.concat([lote]) }), lote, removidos: lista.length };
}

/* Presença: quem estará trabalhando NESTA data de trabalho. Só acrescenta (cada marcação vira um registro novo; vale o último). Marcação igual à última não grava nada. */
const idsDe = (l) => (Array.isArray(l) ? l : []).map((x) => x && x.id).filter(Boolean).sort().join('|');
function presencaAtual(estado) { const e = normalizarDia(estado, estado && estado.dia); return e.presencas.length ? e.presencas[e.presencas.length - 1] : null; }
function registrarPresenca(estadoAntigo, { separadores, por, porNome, em }) {
  const estado = normalizarDia(estadoAntigo, estadoAntigo && estadoAntigo.dia);
  const lista = []; const vistos = new Set();
  for (const s of Array.isArray(separadores) ? separadores : []) { const x = sepValido(s); if (x && !vistos.has(x.id)) { vistos.add(x.id); lista.push(x); } }
  const ultima = presencaAtual(estado);
  if (ultima ? idsDe(ultima.separadores) === idsDe(lista) : !lista.length) return { estado, mudou: false, presenca: ultima };
  if (estado.presencas.length >= MAX_PRESENCAS_DIA) throw new ErroDistribuicao(409, 'Limite de marcações de presença do dia atingido.');
  const registro = { em: iso(em) || new Date().toISOString(), por: texto(por, 60), porNome: texto(porNome || por, 60), separadores: lista.slice(0, 80) };
  return { estado: Object.assign({}, estado, { versao: estado.versao + 1, presencas: estado.presencas.concat([registro]) }), mudou: true, presenca: registro };
}

// Resumo curto de um dia para a visão "Programação": pedidos, peças e linhas por separador (e quem estará presente).
function resumoDia(estado) {
  const e = normalizarDia(estado, estado && estado.dia), v = visao(e), p = presencaAtual(e);
  return { dia: e.dia, versao: e.versao, pedidos: v.totais.pedidos, pecas: v.totais.pecas, linhas: v.totais.linhas, separadores: v.separadores.map((s) => ({ id: s.id, nome: s.nome, pedidos: s.pedidos.length, pecas: s.pecas, linhas: s.linhas })), presentes: p ? p.separadores : [], presencaEm: p ? p.em : '', presencaPor: p ? p.porNome || p.por : '' };
}

// "Com quem está o pedido": vínculo atual + todo o histórico do pedido no dia.
function consulta(estado, pedido) {
  const e = normalizarDia(estado, estado && estado.dia);
  const v = e.vinculos[pedido] || null;
  return { dia: e.dia, vinculo: v, historico: e.historico.filter((h) => h.pedido === pedido) };
}

// Visão compacta do dia para a tela: por separador, pedidos ordenados pela ordem de vínculo (e a tela reordena por corte), últimos lotes e histórico.
function visao(estado, { maxHistorico, maxLotes } = {}) {
  const e = normalizarDia(estado, estado && estado.dia);
  const porSep = new Map();
  for (const [pedido, v] of Object.entries(e.vinculos)) {
    if (!v || !v.sep) continue;
    const s = porSep.get(v.sep.id) || { id: v.sep.id, nome: v.sep.nome, pedidos: [], pecas: 0, linhas: 0 };
    s.pedidos.push({ p: pedido, pecas: num(v.pecas), linhas: num(v.linhas), g: v.grupo || 'outros', c: v.cliente || '', em: v.em, lote: v.lote });
    s.pecas = num(s.pecas + num(v.pecas)); s.linhas += Math.floor(num(v.linhas)); porSep.set(v.sep.id, s);
  }
  const separadores = [...porSep.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  for (const s of separadores) s.pedidos.sort((a, b) => (a.em < b.em ? -1 : a.em > b.em ? 1 : a.p < b.p ? -1 : 1));
  const totais = separadores.reduce((t, s) => ({ pedidos: t.pedidos + s.pedidos.length, pecas: num(t.pecas + s.pecas), linhas: t.linhas + s.linhas }), { pedidos: 0, pecas: 0, linhas: 0 });
  const pr = presencaAtual(e);
  return { dia: e.dia, dataTrabalho: e.dia, versao: e.versao, presentes: pr ? pr.separadores : [], separadores, totais, lotes: e.lotes.slice(-(maxLotes || 20)).reverse(), historico: e.historico.slice(-(maxHistorico || 60)).reverse(), historicoTotal: e.historico.length };
}

module.exports = { diaSP, removerVinculos, registrarPresenca, presencaAtual, resumoDia, MAX_PRESENCAS_DIA, VERSAO_FORMATO, MAX_VINCULOS_DIA, MAX_HISTORICO_DIA, MAX_LOTES_DIA, MAX_PEDIDOS_LOTE, DIA_RE, nomeDoArquivo, ErroDistribuicao, novoDia, normalizarDia, conflitos, aplicarLote, consulta, visao, texto };
