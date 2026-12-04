/* Desempenho por separador (SÓ ADMINISTRADOR): cálculo puro, sem disco e sem rede. Quem usa é o servidor (desempenho-servidor.js); nada daqui vai para separadores, conferentes,
 * vendedoras nem para a tela da Distribuição.
 *
 * O que entra: a base do SC9 carregada (snapshot.items). Linha = uma linha de item do SC9. O dia de uma linha é o dia do FIM DO PICK (pickEnd), na hora de Brasília.
 * O que fica de fora (mesma regra do módulo de capacidade da Distribuição): armazém que não é Cambuci, linha sem separador (vazio ou "0"), sábado e domingo, o dia de hoje (incompleto) e a
 * produção anterior à janela. Em acréscimo: pedido com bloqueio de crédito ou estoque (bloqueioPorPedido) fica FORA de toda conta, inclusive as linhas que estiverem liberadas.
 *
 * VOLUME: o SC9 não traz número de volumes/embalagens por pedido (o item não tem esse campo; "volumes" só existe no registro manual da expedição, sem ligação com quem separou). Por isso
 * "volume" = PEÇAS LIBERADAS (Qt Liberada) das linhas separadas. A tela e o PR dizem isso.
 *
 * Fórmulas (todas mostradas na tela):
 *   por pessoa e por dia: pedidos (distintos), linhas e peças;  média por dia trabalhado = soma ÷ dias com produção na janela (só dias com produção contam);
 *   referência "top 3": média, entre as 3 pessoas que mais produzem (mínimo de 3 dias trabalhados), da média diária de cada métrica, uma referência para pedidos, outra para linhas e outra
 *     para peças (as mesmas de peças e linhas que definem a capacidade da Distribuição);
 *   componente = média diária da pessoa ÷ referência (1,00 = no nível do top 3);
 *   índice de produtividade = 100 × média dos três componentes (pedidos, linhas, peças; pesos iguais);
 *   índice de qualidade (da medição de erros) = 100 − erro composto %, só quando há amostra (mínimo da medição: 30 pedidos conferidos; recomendado: 100);
 *   ÍNDICE DE DESEMPENHO = (1 − p) × produtividade + p × qualidade, com p = peso da qualidade (padrão 30%). Sem amostra suficiente, vale só a produtividade e a tela avisa. */
'use strict';
const D = require('./distribuicao-core.js');

const ARMAZEM = D.ARMAZEM;
const MIN_DIAS_RANKING = D.produtividade(null, {}).minDiasRanking;   // mesma regra da capacidade: quem trabalhou menos dias que isso aparece, mas fora da referência e do ranking
const AMOSTRA_RECOMENDADA = 100;                                        // pedidos conferidos: abaixo disso a leitura da qualidade é frágil (aviso de amostra pequena)
const PESO_QUALIDADE_PADRAO = 30;                                       // em %
const JANELA_PADRAO = 30, JANELA_MIN = 5, JANELA_MAX = 120;
const METRICAS = ['pedidos', 'linhas', 'pecas'];
const r1 = (n) => Math.round(n * 10) / 10;
const r2 = (n) => Math.round(n * 100) / 100;
const media = (l) => (l.length ? l.reduce((t, x) => t + x, 0) / l.length : 0);
const chaveNome = (n) => D.semAcento(n);
const ehUtil = (dia) => { const w = new Date(dia + 'T12:00:00Z').getUTCDay(); return w !== 0 && w !== 6; };
const sepValido = (v) => { const t = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60); return t && t !== '0' ? t : ''; };

const FORMULA = [
  'Por pessoa e por dia: pedidos (distintos), linhas e peças separadas (dia do fim do pick no SC9). Só dias com produção contam; só Cambuci; pedido bloqueado por crédito ou estoque fica fora.',
  'Média por dia trabalhado = total da janela ÷ dias em que a pessoa separou.',
  'Referência = média das 3 pessoas que mais separam (mínimo de ' + MIN_DIAS_RANKING + ' dias trabalhados), uma referência para pedidos, outra para linhas e outra para peças (as mesmas de peças e linhas da capacidade da Distribuição).',
  'Componente = média diária da pessoa ÷ referência (1,00 = no nível do top 3). Índice de produtividade = 100 × média dos três componentes (pedidos, linhas e peças, pesos iguais).',
  'Índice de desempenho = (100% − peso da qualidade) × produtividade + peso da qualidade × índice de qualidade da medição de erros (100 = nenhum erro; calculado sobre a MÉDIA DAS TAXAS DIÁRIAS de erro: cada dia em que a pessoa separou pesa igual, e o erro conta no dia em que ela separou). Só combina com amostra suficiente (mínimo da medição; recomendado ' + AMOSTRA_RECOMENDADA + ' pedidos conferidos); senão, vale só a produtividade.'
];

/* Produção por separador e dia a partir de snapshot.items (memoizada por base carregada e janela). */
const cacheProducao = new WeakMap();
function producao(snapshot, agora, dias) {
  const hoje = D.diaDe(agora), limite = D.diaUtilAntes(hoje, dias), chave = hoje + '|' + dias;
  if (snapshot && typeof snapshot === 'object') { const c = cacheProducao.get(snapshot); if (c && c.chave === chave) return c.r; }
  const idx = D.indexar(snapshot), porPessoaDia = new Map();
  let linhasForaBloqueio = 0;
  for (const it of (snapshot && snapshot.items) || []) {
    const fim = it && it.pickEnd ? new Date(it.pickEnd) : null;
    if (!fim || Number.isNaN(fim.getTime())) continue;
    const dia = D.diaDe(fim);
    if (!dia || dia < limite || dia >= hoje || !ehUtil(dia)) continue;
    if (String(it.armazem || '').trim() !== ARMAZEM) continue;
    const nome = sepValido(it.separador); if (!nome) continue;
    const ped = D.normalizarPedido(it.pedido) || String(it.pedido);
    if (idx.bloqueios.has(ped)) { linhasForaBloqueio++; continue; }
    const k = chaveNome(nome) + '|' + dia;
    let r = porPessoaDia.get(k); if (!r) { r = { nome, chave: chaveNome(nome), dia, pecas: 0, linhas: 0, pedidos: new Set() }; porPessoaDia.set(k, r); }
    r.pecas += Number(it.qt) || 0; r.linhas += 1; r.pedidos.add(ped);
  }
  const porPessoa = new Map();
  for (const r of porPessoaDia.values()) { let p = porPessoa.get(r.chave); if (!p) { p = { nome: r.nome, chave: r.chave, dias: [] }; porPessoa.set(r.chave, p); } p.dias.push({ dia: r.dia, pedidos: r.pedidos.size, linhas: r.linhas, pecas: Math.round(r.pecas * 100) / 100 }); }
  const r = { de: limite, ate: ultimoDiaAntes(hoje), hoje, pessoas: [...porPessoa.values()], linhasForaBloqueio };
  if (snapshot && typeof snapshot === 'object') cacheProducao.set(snapshot, { chave, r });
  return r;
}
function ultimoDiaAntes(hoje) { const d = new Date(hoje + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); }

const clamp = (v, a, b, p) => { const n = Number(v); return Number.isFinite(n) ? Math.min(b, Math.max(a, n)) : p; };

/* Cálculo completo. opcoes: { agora, dias (30 dias úteis), pesoQualidade (% 0 a 50), qualidade (resultado de erros-servidor.qualidade) }. */
function calcular(snapshot, opcoes) {
  const o = opcoes || {}, agora = o.agora instanceof Date ? o.agora : new Date(o.agora || Date.now());
  const dias = Math.round(clamp(o.dias, JANELA_MIN, JANELA_MAX, JANELA_PADRAO)), pq = Math.round(clamp(o.pesoQualidade, 0, 50, PESO_QUALIDADE_PADRAO)) / 100;
  const pr = producao(snapshot, agora, dias);
  const pessoas = pr.pessoas.map((p) => {
    const ds = p.dias.slice().sort((a, b) => (a.dia < b.dia ? 1 : -1)), n = ds.length;
    const tot = { pedidos: 0, linhas: 0, pecas: 0 }; for (const d of ds) for (const m of METRICAS) tot[m] += d[m];
    const med = {}, melhor = {}; for (const m of METRICAS) { med[m] = tot[m] / n; melhor[m] = Math.max(...ds.map((d) => d[m])); }
    return { nome: p.nome, chave: p.chave, diasTrabalhados: n, total: { pedidos: tot.pedidos, linhas: tot.linhas, pecas: r1(tot.pecas) }, mediaDia: { pedidos: r1(med.pedidos), linhas: r1(med.linhas), pecas: Math.round(med.pecas) }, melhorDia: { pedidos: melhor.pedidos, linhas: melhor.linhas, pecas: Math.round(melhor.pecas) }, _med: med, porDia: ds };
  });
  // referência: média das 3 maiores médias diárias (de quem tem o mínimo de dias), uma por métrica
  const elegiveis = pessoas.filter((p) => p.diasTrabalhados >= MIN_DIAS_RANKING);
  const referencia = { pedidos: 0, linhas: 0, pecas: 0, quem: { pedidos: [], linhas: [], pecas: [] }, disponivel: false };
  if (elegiveis.length >= 3) {
    referencia.disponivel = true;
    // mesma conta da capacidade: média diária ARREDONDADA de cada pessoa, depois a média das 3 maiores, arredondada
    for (const m of METRICAS) { const top = elegiveis.slice().sort((a, b) => Math.round(b._med[m]) - Math.round(a._med[m]) || a.nome.localeCompare(b.nome, 'pt-BR')).slice(0, 3); referencia[m] = Math.round(media(top.map((x) => Math.round(x._med[m])))); referencia.quem[m] = top.map((x) => x.nome); }
  }
  const q = o.qualidade && Array.isArray(o.qualidade.separadores) ? o.qualidade : null;
  const qualPorNome = new Map(q ? q.separadores.map((s) => [chaveNome(s.nome), s]) : []);
  const minAmostra = q ? q.amostraMinima : 30;
  for (const p of pessoas) {
    const comp = {}; let ok = referencia.disponivel;
    for (const m of METRICAS) { comp[m] = referencia.disponivel && referencia[m] > 0 ? r2(p._med[m] / referencia[m]) : null; if (comp[m] == null) ok = false; }
    p.componentes = comp;
    p.indiceProdutividade = ok ? r1(100 * media(METRICAS.map((m) => p._med[m] / referencia[m]))) : null;
    const qs = qualPorNome.get(p.chave) || null, n = qs ? (qs.pedidosConsiderados != null ? qs.pedidosConsiderados : qs.pedidos) : 0;
    const amostra = !qs || n === 0 ? 'sem_dados' : n < minAmostra ? 'insuficiente' : n < AMOSTRA_RECOMENDADA ? 'pequena' : 'ok';
    p.qualidade = { regra: 'media_diaria', diasConsiderados: qs && qs.diasConsiderados != null ? qs.diasConsiderados : null, diasBaixaAmostra: qs && qs.diasBaixaAmostra != null ? qs.diasBaixaAmostra : null, medianaTaxaPedidos: qs ? qs.medianaTaxaPedidos : null, piorDia: qs ? qs.piorDia || null : null, totalPeriodo: qs ? qs.total || null : null, porDia: qs && Array.isArray(qs.porDia) ? qs.porDia : [], pedidosConferidos: n, pedidosComErro: qs ? qs.pedidosComErro : 0, linhasConferidas: qs && qs.linhas != null ? qs.linhas : null, linhasComErro: qs && qs.linhasComErro != null ? qs.linhasComErro : null, pecasConferidas: qs && qs.pecas != null ? qs.pecas : null, pecasDivergentes: qs && qs.pecasDivergentes != null ? qs.pecasDivergentes : null, ocorrencias: qs && qs.ocorrencias != null ? qs.ocorrencias : null, leitura: qs && qs.leitura ? qs.leitura : '', indiceQualidade: qs && qs.indiceQualidade != null && (amostra === 'pequena' || amostra === 'ok') ? r1(qs.indiceQualidade) : null, taxaPedidos: qs ? qs.taxaPedidos : null, semaforo: qs ? qs.semaforo : null, amostra };
    const usaQualidade = p.indiceProdutividade != null && (amostra === 'pequena' || amostra === 'ok') && p.qualidade.indiceQualidade != null;
    p.indiceDesempenho = p.indiceProdutividade == null ? null : r1(usaQualidade ? (1 - pq) * p.indiceProdutividade + pq * p.qualidade.indiceQualidade : p.indiceProdutividade);
    p.base = p.indiceProdutividade == null ? 'sem_referencia' : usaQualidade ? 'produtividade_e_qualidade' : 'so_produtividade';
    p.avisos = [];
    if (p.diasTrabalhados < MIN_DIAS_RANKING) p.avisos.push('Poucos dias trabalhados (' + p.diasTrabalhados + '): fora da referência e do ranking.');
    if (amostra === 'insuficiente') p.avisos.push('Amostra de erros insuficiente (' + n + ' de ' + minAmostra + ' pedidos conferidos): vale só a produtividade.');
    else if (amostra === 'pequena') p.avisos.push('Amostra de erros pequena (' + n + ' pedidos conferidos; recomendado ' + AMOSTRA_RECOMENDADA + '): leia a qualidade com cautela.');
    else if (amostra === 'sem_dados') p.avisos.push('Sem pedidos conferidos na medição de erros no período: vale só a produtividade.');
    delete p._med;
  }
  // ranking: só quem tem o mínimo de dias e índice calculado
  const ranque = pessoas.filter((p) => p.indiceDesempenho != null && p.diasTrabalhados >= MIN_DIAS_RANKING).sort((a, b) => b.indiceDesempenho - a.indiceDesempenho || b.indiceProdutividade - a.indiceProdutividade || a.nome.localeCompare(b.nome, 'pt-BR'));
  ranque.forEach((p, i) => { p.posicao = i + 1; });
  const resto = pessoas.filter((p) => !ranque.includes(p)).sort((a, b) => b.diasTrabalhados - a.diasTrabalhados || a.nome.localeCompare(b.nome, 'pt-BR'));
  resto.forEach((p) => { p.posicao = null; });
  const lista = ranque.concat(resto);
  const equipe = { pessoas: lista.length, mediaPedidos: r1(media(lista.map((p) => p.mediaDia.pedidos))), mediaLinhas: r1(media(lista.map((p) => p.mediaDia.linhas))), mediaPecas: Math.round(media(lista.map((p) => p.mediaDia.pecas))) };
  return {
    geradoEm: agora.toISOString(), armazem: ARMAZEM, janelaDias: dias, de: pr.de, ate: pr.ate, minDiasRanking: MIN_DIAS_RANKING, pesoQualidade: Math.round(pq * 100), amostraRecomendada: AMOSTRA_RECOMENDADA, amostraMinima: minAmostra,
    volume: { campo: 'pecas', texto: 'O SC9 não informa volumes (embalagens) por pedido: "volume" é a quantidade de peças liberadas das linhas separadas.' },
    formula: FORMULA, referencia, equipe, pessoas: lista, linhasForaPorBloqueio: pr.linhasForaBloqueio, qualidadeDisponivel: Boolean(q)
  };
}

module.exports = { calcular, producao, FORMULA, MIN_DIAS_RANKING, AMOSTRA_RECOMENDADA, PESO_QUALIDADE_PADRAO, JANELA_PADRAO, JANELA_MIN, JANELA_MAX };
