/* Medição de erros de separação: regras puras, sem disco e sem tela. Roda no servidor (require) e no navegador (window.ErrosCore).
 *  - o pedido como o conferente enxerga ao bipar (linhas, lotes, separador de cada linha) montado a partir da base SC9 já salva;
 *  - o registro da conferência (imutável) e os ajustes (acrescentam, nunca apagam);
 *  - o CÁLCULO DE MEDIÇÃO: taxas por pedido, por linha e por peça, índice composto, intervalo de confiança de Wilson, amostra mínima,
 *    meta e semáforo, cobertura, Pareto e tendência. Cada fórmula está explicada no README (seção "Medição de erros de separação").
 * Linhas de pedido com bloqueio de crédito/estoque continuam FORA de toda conta: o parser do SC9 já as descarta e esta camada nunca as recebe. */
(function (raiz, fabrica) {
  if (typeof module === 'object' && module.exports) module.exports = fabrica(); else raiz.ErrosCore = fabrica();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FUSO = 'America/Sao_Paulo';
  const SEM_SEP = { chave: '', nome: 'Sem separador' };
  const TIPOS = [
    { id: 'produto_trocado', nome: 'Produto trocado / item errado' },
    { id: 'qtd_menos', nome: 'Quantidade a menos' },
    { id: 'qtd_mais', nome: 'Quantidade a mais' },
    { id: 'lote_errado', nome: 'Lote errado' },
    { id: 'avaria', nome: 'Avaria / embalagem' },
    { id: 'falta_item', nome: 'Falta de item' },
    { id: 'outro', nome: 'Outro (descrever)' }
  ];
  const TIPO_NOME = Object.fromEntries(TIPOS.map((t) => [t.id, t.nome]));
  const LIMITES = { linhasPedido: 400, errosPorLinha: 10, errosPorPedido: 50, obs: 200, justificativa: 300, justificativaMin: 10, qtMax: 999999, registrosDia: 2500, ajustesDia: 1500, diasPainel: 366 };
  // Metas padrão (o administrador ajusta; ver docs/erros-separacao-analise.md, seção "Metas adotadas", com a justificativa e as fontes).
  //   metaPedidos = % de pedidos com algum erro (verde até a meta); metaLinhas = % de linhas com erro (99,5% de acerto por linha);
  //   metaPecasPorMil = peças divergentes por 1.000 peças (1 por mil = 99,9% das peças certas); faixaAmarela = até quantas vezes a meta ainda é "atenção"
  //   (acima disso, vermelho); pesos = peso de cada taxa no índice composto (a meta do índice é a MESMA média ponderada das três metas, então não é um número solto);
  //   amostraMinima = pedidos conferidos para o semáforo e o ranking valerem (abaixo disso: aviso de amostra insuficiente).
  const CONFIG_PADRAO = { metaPedidos: 3, metaLinhas: 0.5, metaPecasPorMil: 1, faixaAmarela: 2, pesos: { pedidos: 40, linhas: 40, pecas: 20 }, amostraMinima: 30 };
  // Primeira versão das metas (1% de pedidos com erro, sem meta própria de linhas e peças). Config gravada com exatamente isso e sem 'metasVersao' nunca foi escolha de ninguém:
  // passa ao padrão novo. Qualquer outro valor gravado é escolha do administrador e é mantido. Os registros de conferência nunca são tocados.
  const METAS_VERSAO = 2;
  const DIA_BAIXA_AMOSTRA = 10; // dia em que o separador teve menos de 10 pedidos: 'dia de baixa amostra' (entra na média com aviso; o administrador pode ignorar)
  const PERIODO_CURTO_DIAS = 5; // menos de 5 dias com conferência no período: leitura apenas indicativa (aviso na tela)

  /* ---------- texto, datas, nomes ---------- */
  const texto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 80);
  const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '');
  const arred = (n, casas) => { const f = Math.pow(10, casas == null ? 6 : casas); return Math.round(n * f) / f; };
  // Número do pedido: só dígitos, sem zeros à esquerda (4 a 10 dígitos): igual ao da Saída p/ Expedição e do rastreio.
  function normalizarPedido(x) {
    const d = String(x == null ? '' : x).replace(/\.0+$/, '').replace(/\D/g, '').replace(/^0+/, '');
    return d.length >= 4 && d.length <= 10 ? d : '';
  }
  const iso = (v) => { if (!v) return ''; const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); };
  const diaSP = (v) => { const s = iso(v); return s ? new Date(s).toLocaleDateString('sv-SE', { timeZone: FUSO }) : ''; };
  const DIA_RE = /^\d{4}-\d{2}-\d{2}$/;
  const somaDias = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const mesDe = (dia) => String(dia || '').slice(0, 7);
  // segunda-feira da semana do dia (semana ISO: segunda a domingo)
  const semanaDe = (dia) => { const d = new Date(dia + 'T12:00:00Z'); const dow = (d.getUTCDay() + 6) % 7; return somaDias(dia, -dow); };
  const diasEntre = (de, ate) => Math.round((Date.parse(ate + 'T12:00:00Z') - Date.parse(de + 'T12:00:00Z')) / 864e5);

  // Separador/conferente do SC9: "0", vazio ou só espaços = ninguém. Chave sem acento/caixa/pontuação para "SERGIO.CARLOS" e "Sergio Carlos" serem a mesma pessoa.
  function chavePessoa(v) {
    const t = texto(v, 80);
    if (!t || /^0+(\.0+)?$/.test(t)) return '';
    return semAcento(t).toLowerCase().replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function nomePessoa(v) {
    const t = texto(v, 80);
    if (!t || /^0+(\.0+)?$/.test(t)) return '';
    const miudas = new Set(['de', 'da', 'do', 'das', 'dos', 'e']);
    return t.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().split(' ').map((p, i) => (i > 0 && miudas.has(p) ? p : p.charAt(0).toUpperCase() + p.slice(1))).join(' ');
  }

  /* ---------- configuração ---------- */
  function normalizarConfig(bruto) {
    const b = bruto && typeof bruto === 'object' ? bruto : {};
    const num = (v, min, max, pad) => { const n = Number(v); return Number.isFinite(n) && n >= min && n <= max ? n : pad; };
    const p = b.pesos && typeof b.pesos === 'object' ? b.pesos : {};
    let pesos = { pedidos: num(p.pedidos, 0, 100, CONFIG_PADRAO.pesos.pedidos), linhas: num(p.linhas, 0, 100, CONFIG_PADRAO.pesos.linhas), pecas: num(p.pecas, 0, 100, CONFIG_PADRAO.pesos.pecas) };
    if (pesos.pedidos + pesos.linhas + pesos.pecas <= 0) pesos = Object.assign({}, CONFIG_PADRAO.pesos);
    const primeiraVersao = (Number(b.metasVersao) || 0) < METAS_VERSAO && Number(b.metaPedidos) === 1 && Number(b.faixaAmarela) === 2 && b.metaLinhas == null && b.metaPecasPorMil == null;
    return {
      metaPedidos: primeiraVersao ? CONFIG_PADRAO.metaPedidos : num(b.metaPedidos, 0.01, 50, CONFIG_PADRAO.metaPedidos),
      metaLinhas: num(b.metaLinhas, 0.01, 50, CONFIG_PADRAO.metaLinhas),
      metaPecasPorMil: num(b.metaPecasPorMil, 0.01, 500, CONFIG_PADRAO.metaPecasPorMil),
      faixaAmarela: num(b.faixaAmarela, 1, 10, CONFIG_PADRAO.faixaAmarela),
      pesos, amostraMinima: Math.round(num(b.amostraMinima, 1, 500, CONFIG_PADRAO.amostraMinima)),
      metasVersao: METAS_VERSAO,
      versao: Math.max(0, Math.floor(Number(b.versao) || 0))
    };
  }
  // Valida o que o administrador enviou (erro em português para a tela). Devolve { cfg } ou { erro }.
  function validarConfig(entrada) {
    const e = entrada && typeof entrada === 'object' ? entrada : {};
    const faixa = (v, min, max, nome) => { const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) && n >= min && n <= max ? n : { erro: nome + ' deve estar entre ' + String(min).replace('.', ',') + ' e ' + String(max).replace('.', ',') + '.' }; };
    const meta = faixa(e.metaPedidos, 0.01, 50, 'A meta de pedidos com erro (%)'); if (meta.erro) return meta;
    const amar = faixa(e.faixaAmarela, 1, 10, 'A faixa de atenção (múltiplo da meta)'); if (amar.erro) return amar;
    const amostra = faixa(e.amostraMinima, 1, 500, 'A amostra mínima (pedidos)'); if (amostra.erro) return amostra;
    const vazio = (v) => v == null || String(v).trim() === '';
    const metaL = vazio(e.metaLinhas) ? CONFIG_PADRAO.metaLinhas : faixa(e.metaLinhas, 0.01, 50, 'A meta de linhas com erro (%)'); if (metaL.erro) return metaL;
    const metaC = vazio(e.metaPecasPorMil) ? CONFIG_PADRAO.metaPecasPorMil : faixa(e.metaPecasPorMil, 0.01, 500, 'A meta de peças divergentes (por 1.000)'); if (metaC.erro) return metaC;
    const pe = e.pesos || {}; const ped = faixa(pe.pedidos, 0, 100, 'O peso da taxa de pedidos'); if (ped.erro) return ped;
    const lin = faixa(pe.linhas, 0, 100, 'O peso da taxa de linhas'); if (lin.erro) return lin;
    const pec = faixa(pe.pecas, 0, 100, 'O peso das peças divergentes'); if (pec.erro) return pec;
    if (ped + lin + pec <= 0) return { erro: 'Pelo menos um dos pesos precisa ser maior que zero.' };
    return { cfg: { metaPedidos: meta, metaLinhas: metaL, metaPecasPorMil: metaC, metasVersao: METAS_VERSAO, faixaAmarela: amar, pesos: { pedidos: ped, linhas: lin, pecas: pec }, amostraMinima: Math.round(amostra) } };
  }

  /* ---------- o pedido como a base SC9 salva (linhas, lotes, separadores) ---------- */
  // Índice por pedido, uma vez por snapshot (a base é lida e mantida em memória pelo servidor).
  const cacheLinhas = new WeakMap();
  function indiceDeLinhas(snapshot) {
    let m = cacheLinhas.get(snapshot);
    if (m) return m;
    m = new Map();
    const itens = (snapshot && Array.isArray(snapshot.items)) ? snapshot.items : [];
    for (const it of itens) {
      if (!it) continue;
      const p = normalizarPedido(it.pedido);
      if (!p) continue;
      let l = m.get(p); if (!l) m.set(p, l = []);
      l.push(it);
    }
    cacheLinhas.set(snapshot, m);
    return m;
  }
  const mapaDe = (v) => (!v ? new Map() : v instanceof Map ? v : Array.isArray(v) ? new Map(v) : new Map(Object.entries(v)));
  const cacheNomes = new WeakMap();
  const descricaoDe = (snapshot, produto) => {
    let m = cacheNomes.get(snapshot); if (!m) { m = mapaDe(snapshot && snapshot.itemNames); cacheNomes.set(snapshot, m); }
    return texto(m.get(produto) || m.get(String(produto)) || '', 80);
  };

  /* Monta o pedido para a tela do conferente. snapshot = base SC9 salva. Não devolve nada de bloqueado (essas linhas não existem na base).
   * O número da linha é a ORDEM em que as linhas aparecem na base (o parser do SC9 não guarda o nº do item do Protheus). */
  function montarPedido(snapshot, pedidoDigitado, opc) {
    const pedido = normalizarPedido(pedidoDigitado);
    const atualizadoEm = snapshot ? iso(snapshot.savedAt) : '';
    if (!pedido) return { achado: false, pedido: '', atualizadoEm, invalido: true };
    if (!snapshot) return { achado: false, pedido, atualizadoEm };
    const brutas = indiceDeLinhas(snapshot).get(pedido);
    if (!brutas || !brutas.length) return { achado: false, pedido, atualizadoEm };
    const linhas = brutas.map((it, i) => {
      const ini = iso(it.pickStart), fim = iso(it.pickEnd);
      return {
        n: i + 1, armazem: texto(it.armazem, 20), produto: texto(it.produto, 40), descricao: descricaoDe(snapshot, it.produto),
        qt: Math.max(0, Number(it.qt) || 0), lote: texto(it.lote, 40),
        separador: nomePessoa(it.separador), sk: chavePessoa(it.separador), conferenteSC9: nomePessoa(it.conferente),
        inicioPick: ini, fimPick: fim, inicioConf: iso(it.confStart), fimConf: iso(it.confEnd), liberadoEm: iso(it.dtLiberacaoHora) || iso(it.dt)
      };
    });
    const separadoresMapa = new Map();
    for (const l of linhas) {
      const k = l.sk; const s = separadoresMapa.get(k) || { chave: k, nome: l.separador || SEM_SEP.nome, linhas: 0, pecas: 0 };
      s.linhas++; s.pecas += l.qt; separadoresMapa.set(k, s);
    }
    const fins = linhas.map((l) => l.fimPick).filter(Boolean).sort();
    const conferentes = [...new Set(linhas.map((l) => l.conferenteSC9).filter(Boolean))];
    const primeira = brutas[0] || {};
    return {
      achado: true, pedido, atualizadoEm,
      cliente: texto(primeira.nome, 60), armazens: [...new Set(linhas.map((l) => l.armazem).filter(Boolean))],
      linhas, totalLinhas: linhas.length, totalPecas: arred(linhas.reduce((s, l) => s + l.qt, 0), 2),
      separadores: [...separadoresMapa.values()].sort((a, b) => b.linhas - a.linhas || a.nome.localeCompare(b.nome, 'pt-BR')),
      conferentesSC9: conferentes, fimPick: fins.length ? fins[fins.length - 1] : '',
      separado: linhas.every((l) => Boolean(l.fimPick)), semBase: false,
      nf: texto(primeira.nf, 20)
    };
  }

  /* ---------- erros marcados: validação ---------- */
  // erros: [{ tipo, qt, obs }]. Devolve { erros } normalizados ou { erro } (texto para a tela).
  function validarErrosDaLinha(lista, linha) {
    if (!Array.isArray(lista)) return { erro: 'Erros da linha ' + linha + ' em formato inválido.' };
    if (lista.length > LIMITES.errosPorLinha) return { erro: 'A linha ' + linha + ' tem ' + lista.length + ' erros; o máximo é ' + LIMITES.errosPorLinha + ' por linha. Agrupe os erros parecidos ou descreva o restante na observação.' };
    const saida = [];
    for (const e of lista) {
      const tipo = e && TIPO_NOME[e.tipo] ? e.tipo : '';
      if (!tipo) return { erro: 'Escolha o tipo do erro na linha ' + linha + '.' };
      const qt = Number(e.qt);
      if (!Number.isFinite(qt) || qt < 1 || qt > LIMITES.qtMax || Math.floor(qt) !== qt) return { erro: 'Informe a quantidade de peças divergentes (número inteiro, 1 ou mais) na linha ' + linha + '.' };
      const obs = texto(e.obs, LIMITES.obs);
      if (tipo === 'outro' && obs.length < 3) return { erro: 'Descreva o erro "Outro" na linha ' + linha + '.' };
      saida.push({ tipo, qt, obs });
    }
    return { erros: saida };
  }
  // marcacoes: [{ linha, erros }] referindo-se às linhas do pedido (n). Cada linha só pode aparecer uma vez.
  function validarMarcacoes(linhasBase, marcacoes) {
    if (!Array.isArray(marcacoes)) return { erro: 'Marcações em formato inválido.' };
    const porN = new Map(linhasBase.map((l) => [l.n, l])), vistos = new Set(), saida = new Map();
    for (const m of marcacoes) {
      const n = Number(m && m.linha);
      if (!porN.has(n)) return { erro: 'Linha ' + (m && m.linha) + ' não existe neste pedido.' };
      if (vistos.has(n)) return { erro: 'A linha ' + n + ' foi enviada duas vezes.' };
      vistos.add(n);
      const v = validarErrosDaLinha(m.erros, n); if (v.erro) return v;
      saida.set(n, v.erros);
    }
    const total = [...saida.values()].reduce((s, e) => s + e.length, 0);
    if (total > LIMITES.errosPorPedido) return { erro: 'Este pedido tem ' + total + ' erros marcados; o máximo é ' + LIMITES.errosPorPedido + ' por pedido. Remova os que não forem necessários ou agrupe os parecidos (some as peças).' };
    return { marcadas: saida };
  }

  /* ---------- registro da conferência (imutável) e ajustes (só acrescentam) ---------- */
  // pedido = resultado de montarPedido; marcadas = Map(n -> erros); designado = { id, nome } da aba Distribuição (se houver).
  function montarRegistro(pedido, marcadas, ctx) {
    const c = ctx || {};
    const linhas = pedido.linhas.map((l) => {
      const erros = marcadas.get(l.n) || [];
      const o = { n: l.n, a: l.armazem, p: l.produto, q: l.qt, l: l.lote, s: l.separador, sk: l.sk, erros };
      if (erros.length && l.descricao) o.d = l.descricao;
      return o;
    });
    const total = linhas.reduce((s, l) => s + l.erros.length, 0);
    const em = iso(c.agora) || new Date().toISOString();
    return {
      id: c.id, v: 1, pedido: pedido.pedido, dia: diaSP(em), em,
      conferente: { usuario: texto(c.usuario, 40), nome: texto(c.nome || c.usuario, 60) },
      armazens: pedido.armazens.slice(0, 6), cliente: pedido.cliente, baseSavedAt: pedido.atualizadoEm || '', fimPick: pedido.fimPick || '', semFimPick: !pedido.separado,
      designado: c.designado && c.designado.nome ? { id: texto(c.designado.id, 40), nome: texto(c.designado.nome, 60) } : null,
      conferentesSC9: pedido.conferentesSC9.slice(0, 5),
      resultado: total ? 'com_erros' : 'sem_erros', linhas
    };
  }
  // Registro como vale HOJE: aplica os ajustes, na ordem em que foram feitos. O registro original nunca é alterado.
  function efetivo(registro, ajustes) {
    const lista = (ajustes || []).filter((a) => a && a.registro === registro.id).sort((a, b) => (a.em < b.em ? -1 : a.em > b.em ? 1 : 0));
    if (!lista.length) return Object.assign({}, registro, { ajustes: 0, ultimoAjusteEm: '' });
    const linhas = registro.linhas.map((l) => Object.assign({}, l));
    const porN = new Map(linhas.map((l) => [l.n, l]));
    for (const a of lista) for (const m of a.linhas || []) { const l = porN.get(m.n); if (l) l.erros = Array.isArray(m.erros) ? m.erros : []; }
    const total = linhas.reduce((s, l) => s + (l.erros || []).length, 0);
    return Object.assign({}, registro, { linhas, resultado: total ? 'com_erros' : 'sem_erros', ajustes: lista.length, ultimoAjusteEm: lista[lista.length - 1].em });
  }
  // Ajuste: novo registro com justificativa; troca os erros das linhas informadas (lista vazia = nenhum erro naquela linha).
  // Acréscimo (entrada.acrescimo): só ACRESCENTA erros ao que já foi registrado (nenhum erro existente muda ou some) e a justificativa é opcional.
  const estende = (antes, depois) => depois.length > antes.length && antes.every((e, i) => JSON.stringify(e) === JSON.stringify(depois[i]));
  function validarAjuste(registro, entrada) {
    const acrescimo = Boolean(entrada && entrada.acrescimo);
    let just = texto(entrada && entrada.justificativa, LIMITES.justificativa);
    if (acrescimo && !just) just = 'Erro(s) acrescentado(s) depois da conclusão.';
    if (just.length < LIMITES.justificativaMin) return { erro: 'Explique o motivo do ajuste (pelo menos ' + LIMITES.justificativaMin + ' letras).' };
    const base = registro.linhas.map((l) => ({ n: l.n }));
    const v = validarMarcacoes(base, entrada && entrada.linhas); if (v.erro) return v;
    if (!v.marcadas.size) return { erro: 'Informe ao menos uma linha para ajustar.' };
    const antes = new Map(registro.linhas.map((l) => [l.n, l.erros || []]));
    const mudou = [...v.marcadas].filter(([n, e]) => JSON.stringify(e) !== JSON.stringify(antes.get(n)));
    if (!mudou.length) return { erro: 'Nada mudou em relação ao registro atual.' };
    if (acrescimo && !mudou.every(([n, e]) => estende(antes.get(n), e))) return { erro: 'Ao acrescentar, os erros já registrados não podem mudar nem sair. Para corrigir ou remover um erro registrado, use o ajuste com justificativa.' };
    const depois = new Map(antes); for (const [n, e] of mudou) depois.set(n, e);
    const total = [...depois.values()].reduce((s, e) => s + e.length, 0);
    if (total > LIMITES.errosPorPedido) return { erro: 'O pedido ficaria com ' + total + ' erros; o máximo é ' + LIMITES.errosPorPedido + ' por pedido. Fale com o administrador para os demais.' };
    const complemento = mudou.every(([n, e]) => estende(antes.get(n), e));
    return { justificativa: just, linhas: mudou.map(([n, erros]) => ({ n, erros })), tipo: complemento ? 'complemento' : 'retificacao', acrescimo };
  }

  /* ---------- estatística ---------- */
  const Z95 = 1.959964;
  // Intervalo de Wilson (95%) de uma proporção x/n. Melhor que o intervalo "normal" quando n é pequeno ou a taxa é perto de 0.
  function wilson(x, n, z) {
    if (!(n > 0)) return null;
    const zz = z || Z95, p = Math.min(1, Math.max(0, x / n)), z2 = zz * zz, den = 1 + z2 / n;
    const centro = (p + z2 / (2 * n)) / den, meia = (zz * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n))) / den;
    return { lo: arred(Math.max(0, centro - meia)), hi: arred(Math.min(1, centro + meia)) };
  }

  /* ---------- agregação ---------- */
  const novoAgg = () => ({ pedidos: new Set(), pedidosErro: new Set(), linhas: 0, linhasErro: 0, pecas: 0, pecasDiv: 0, pecasDivBruto: 0, erros: 0, tipos: {}, dias: new Set(), porDia: null });
  // chaveDe(registro, linha) -> chave (ou lista de chaves) do grupo. O pedido conta UMA vez em cada grupo em que tem linha.
  function agrupar(registros, chaveDe) {
    const mapa = new Map();
    for (const r of registros) {
      for (const l of r.linhas) {
        const ks = [].concat(chaveDe(r, l));
        for (const k of ks) {
          if (k == null) continue;
          let a = mapa.get(k); if (!a) mapa.set(k, a = novoAgg());
          const erros = l.erros || [];
          a.pedidos.add(r.id); a.linhas++; a.pecas += Number(l.q) || 0;
          if (erros.length) {
            a.pedidosErro.add(r.id); a.linhasErro++; a.erros += erros.length;
            // peças divergentes de uma linha nunca passam das peças da linha (evita taxa acima de 100% quando o erro é "a mais")
            const div = erros.reduce((s, e) => s + (Number(e.qt) || 0), 0);
            a.pecasDiv += Math.min(div, Number(l.q) > 0 ? Number(l.q) : div); a.pecasDivBruto += div;
            for (const e of erros) a.tipos[e.tipo] = (a.tipos[e.tipo] || 0) + 1;
          }
        }
      }
    }
    return mapa;
  }

  /* ---------- indicadores de um grupo ---------- */
  const media = (l) => (l.length ? l.reduce((s, x) => s + x, 0) / l.length : null);
  const mediana = (l) => { if (!l.length) return null; const o = l.slice().sort((x, y) => x - y), m = Math.floor(o.length / 2); return o.length % 2 ? o[m] : (o[m - 1] + o[m]) / 2; };
  /* Regra de contagem (README): OCORRÊNCIA = cada erro lançado (vários por linha e por pedido); LINHA COM ERRO = linha distinta com 1 ou mais ocorrências; PEDIDO COM ERRO = pedido distinto
   * com 1 ou mais ocorrências. Peças divergentes somam todas as ocorrências, limitadas às peças da linha só na TAXA (nunca passa de 100%).
   * Quando o grupo traz `porDia` (medição pelo universo do SC9), as taxas são a MÉDIA DAS TAXAS DIÁRIAS dos dias com produção (cada dia pesa igual); o agregado do período
   * fica em `total` como informação secundária. opc.ignorarBaixa = deixa de fora da média os dias com menos de DIA_BAIXA_AMOSTRA pedidos do grupo. */
  function indicadores(a, cfg, opc) {
    const c = normalizarConfig(cfg), o = opc || {};
    const n = a.pedidos.size, pe = a.pedidosErro.size, lin = a.linhas, le = a.linhasErro, pec = a.pecas, pd = a.pecasDiv;
    const totTaxaPedidos = n ? pe / n : null, totTaxaLinhas = lin ? le / lin : null, totTaxaPecas = pec ? pd / pec : null;
    const soma = c.pesos.pedidos + c.pesos.linhas + c.pesos.pecas;
    const w = { pedidos: c.pesos.pedidos / soma, linhas: c.pesos.linhas / soma, pecas: c.pesos.pecas / soma };
    const icP = wilson(pe, n), icL = wilson(le, lin);
    // peças: os erros se agrupam por linha, então a incerteza é medida com as LINHAS como unidade (não as peças): fica mais larga e mais honesta
    const icC = totTaxaPecas == null || !lin ? null : wilson(totTaxaPecas * lin, lin);
    const meta = c.metaPedidos / 100, metaLin = c.metaLinhas / 100, metaPec = c.metaPecasPorMil / 1000;
    const metaIndiceErro = w.pedidos * meta + w.linhas * metaLin + w.pecas * metaPec;
    // Semáforo: verde até a meta, amarelo até `faixaAmarela` vezes a meta, vermelho acima. Cada taxa tem o seu e o PRINCIPAL é o do índice composto
    // (meta do índice = média ponderada das três metas, com os mesmos pesos). Amostra pequena (menos de `amostraMinima` pedidos): sem semáforo.
    const luzDe = (taxa, m, pequena) => (pequena || taxa == null ? 'insuficiente' : taxa <= m + 1e-12 ? 'verde' : taxa <= m * c.faixaAmarela + 1e-12 ? 'amarelo' : 'vermelho');
    // taxas que valem: no agregado (grupos antigos) ou a média diária (grupos com `porDia`)
    let taxaPedidos = totTaxaPedidos, taxaLinhas = totTaxaLinhas, taxaPecas = totTaxaPecas, indiceErro = null, base = null, porDia = null, diaInfo = null;
    let nAmostra = n;
    if (a.porDia && a.porDia.size) {
      porDia = [...a.porDia.entries()].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([dia, x]) => {
        const dn = x.pedidos.size, dpe = x.pedidosErro.size, dl = x.linhas, dle = x.linhasErro, dpc = x.pecas, dpd = x.pecasDiv;
        const tp = dn ? dpe / dn : null, tl = dl ? dle / dl : null, tc = dpc ? dpd / dpc : null;
        const ie = dn ? w.pedidos * tp + w.linhas * tl + w.pecas * (tc || 0) : null;
        const baixa = dn < DIA_BAIXA_AMOSTRA;
        return { dia, pedidos: dn, pedidosComErro: dpe, linhas: dl, linhasComErro: dle, pecas: arred(dpc, 2), pecasDivergentes: arred(dpd, 2), pecasDivergentesBrutas: arred(x.pecasDivBruto, 2), erros: x.erros,
          taxaPedidos: tp, taxaLinhas: tl, taxaPecas: tc, pecasPorMil: dpc ? arred((dpd / dpc) * 1000, 2) : null, icPedidos: wilson(dpe, dn), indiceErro: ie == null ? null : arred(ie),
          baixaAmostra: baixa, semaforo: baixa ? 'insuficiente' : luzDe(ie, metaIndiceErro, false), semaforoPedidos: baixa ? 'insuficiente' : luzDe(tp, meta, false) };
      });
      const usados = porDia.filter((d) => d.pedidos > 0 && !(o.ignorarBaixa && d.baixaAmostra));
      taxaPedidos = media(usados.map((d) => d.taxaPedidos)); taxaLinhas = media(usados.map((d) => d.taxaLinhas)); taxaPecas = media(usados.map((d) => d.taxaPecas || 0));
      indiceErro = media(usados.map((d) => d.indiceErro));
      nAmostra = usados.reduce((s, d) => s + d.pedidos, 0);
      const ordenados = usados.map((d) => d.taxaPedidos);
      const pior = usados.slice().sort((x, y) => (y.taxaPedidos - x.taxaPedidos) || (x.dia < y.dia ? -1 : 1))[0] || null;
      diaInfo = { dias: usados.length, diasComProducao: porDia.length, diasBaixaAmostra: porDia.filter((d) => d.baixaAmostra).length, diasIgnorados: porDia.length - usados.length, ignorouBaixa: Boolean(o.ignorarBaixa),
        medianaTaxaPedidos: mediana(ordenados) == null ? null : arred(mediana(ordenados)), piorDia: pior ? { dia: pior.dia, taxaPedidos: pior.taxaPedidos, pedidos: pior.pedidos, pedidosComErro: pior.pedidosComErro } : null, baixaAmostraMinima: DIA_BAIXA_AMOSTRA };
      base = 'media_diaria';
    } else if (n) indiceErro = w.pedidos * totTaxaPedidos + w.linhas * totTaxaLinhas + w.pecas * (totTaxaPecas || 0);
    let indiceQualidade = null, icIndice = null;
    if (indiceErro != null) {
      indiceQualidade = arred(100 * (1 - indiceErro), 2);
      if (icP && icL && icC) {
        const hi = w.pedidos * icP.hi + w.linhas * icL.hi + w.pecas * icC.hi, lo = w.pedidos * icP.lo + w.linhas * icL.lo + w.pecas * icC.lo;
        icIndice = { lo: arred(100 * (1 - hi), 2), hi: arred(100 * (1 - lo), 2) };
      }
    }
    const amostraPequena = nAmostra < c.amostraMinima;
    const luz = (taxa, m) => luzDe(taxa, m, amostraPequena);
    const semaforos = { pedidos: luz(taxaPedidos, meta), linhas: luz(taxaLinhas, metaLin), pecas: luz(taxaPecas, metaPec), indice: luz(indiceErro, metaIndiceErro) };
    const semaforo = semaforos.indice;
    // conclusivo: mesmo no melhor caso do intervalo de confiança (limite inferior do erro do índice) a meta continua sendo ultrapassada
    const conclusivo = semaforo !== 'verde' && semaforo !== 'insuficiente' && Boolean(icIndice) && (1 - icIndice.hi / 100) > metaIndiceErro;
    const dias = a.dias && a.dias.size ? a.dias.size : null;
    const r = {
      pedidos: n, pedidosComErro: pe, pedidosPerfeitos: n - pe, linhas: lin, linhasComErro: le, pecas: arred(pec, 2), pecasDivergentes: arred(pd, 2), pecasDivergentesBrutas: arred(a.pecasDivBruto || 0, 2), erros: a.erros, ocorrencias: a.erros,
      taxaPedidos, taxaLinhas, taxaPecas, pecasPorMil: taxaPecas == null ? null : arred(taxaPecas * 1000, 2),
      acuracia: taxaLinhas == null ? null : arred(1 - taxaLinhas), pedidosPerfeitosPct: taxaPedidos == null ? null : arred(1 - taxaPedidos),
      errosPor100Pedidos: n ? arred((a.erros / n) * 100, 2) : null, ocorrenciasPorLinhaComErro: le ? arred(a.erros / le, 2) : null,
      diasTrabalhados: dias,
      mediaPedidosDia: dias ? arred(n / dias, 2) : null, mediaPedidosComErroDia: dias ? arred(pe / dias, 2) : null,
      mediaLinhasDia: dias ? arred(lin / dias, 1) : null, mediaPecasDia: dias ? arred(pec / dias, 0) : null, mediaErrosDia: dias ? arred(a.erros / dias, 2) : null,
      icPedidos: icP, icLinhas: icL, icPecas: icC,
      indiceErro: indiceErro == null ? null : arred(indiceErro), indiceQualidade, icIndice,
      amostraPequena, amostraMinima: c.amostraMinima, semaforo, semaforos, conclusivo, metaPedidos: c.metaPedidos, metaLinhas: c.metaLinhas, metaPecasPorMil: c.metaPecasPorMil, faixaAmarela: c.faixaAmarela,
      metaIndiceErro: arred(metaIndiceErro), metaIndiceQualidade: arred(100 * (1 - metaIndiceErro), 2), limiteIndiceQualidadeAmarelo: arred(100 * (1 - metaIndiceErro * c.faixaAmarela), 2)
    };
    if (base) {
      r.base = base; r.pedidosConsiderados = nAmostra; r.porDia = porDia; r.diaInfo = diaInfo;
      r.total = { pedidos: n, pedidosComErro: pe, taxaPedidos: totTaxaPedidos, linhas: lin, linhasComErro: le, taxaLinhas: totTaxaLinhas, pecas: arred(pec, 2), pecasDivergentes: arred(pd, 2), taxaPecas: totTaxaPecas, pecasPorMil: pec ? arred((pd / pec) * 1000, 2) : null, ocorrencias: a.erros };
    }
    return r;
  }
  const comNome = (obj, nome, chave) => Object.assign({ chave, nome }, obj);

  /* ---------- cobertura: conferidos na aba ÷ separados no SC9 ---------- */
  // Base dos pedidos SEPARADOS no SC9: pedido com todas as linhas com fim de pick; o dia é o do último fim de pick.
  const cacheBase = new WeakMap();
  function baseSeparados(snapshot) {
    let b = cacheBase.get(snapshot); if (b) return b;
    const lista = [];
    for (const [pedido, itens] of indiceDeLinhas(snapshot)) {
      const fins = itens.map((it) => iso(it.pickEnd));
      if (fins.some((f) => !f)) continue;
      const dia = diaSP(fins.sort().slice(-1)[0]);
      const pares = new Set(itens.map((it) => texto(it.armazem, 20) + '\u0001' + chavePessoa(it.separador)));
      lista.push({ pedido, dia, pares: [...pares].map((p) => p.split('\u0001')) });
    }
    b = { pedidos: lista }; cacheBase.set(snapshot, b); return b;
  }
  // Pedidos separados no período (e por separador) e, entre eles, quantos já têm registro de conferência (`conferidos`: Set de pedidos).
  // O numerador é sempre um subconjunto do denominador: a cobertura nunca passa de 100%, mesmo que a base SC9 cubra só parte do período.
  function contarSeparados(base, f) {
    const porSep = new Map(), conf = f.conferidos instanceof Set ? f.conferidos : new Set(); let total = 0, feitos = 0;
    for (const p of base.pedidos) {
      if (f.de && p.dia < f.de) continue; if (f.ate && p.dia > f.ate) continue;
      const pares = p.pares.filter(([a, sk]) => (!f.armazem || a === f.armazem) && (f.sk == null ? true : sk === f.sk));
      if (!pares.length) continue;
      const feito = conf.has(p.pedido); total++; if (feito) feitos++;
      for (const sk of new Set(pares.map((x) => x[1]))) { const x = porSep.get(sk) || { separados: 0, conferidos: 0 }; x.separados++; if (feito) x.conferidos++; porSep.set(sk, x); }
    }
    return { total, conferidos: feitos, porSep };
  }
  function cobertura(conferidos, separados) {
    if (separados == null) return { conferidos, separados: null, taxa: null, baixa: false, semBase: true };
    const taxa = separados > 0 ? conferidos / separados : null;
    return { conferidos, separados, taxa: taxa == null ? null : arred(Math.min(taxa, 1)), baixa: taxa != null && taxa < 0.5, semBase: false };
  }

  /* ---------- Pareto ---------- */
  // campo: 'tipo' | 'produto' | 'lote'. Conta erros (e peças divergentes) e acumula o % (maiores primeiro).
  function pareto(registros, campo, topo) {
    const m = new Map();
    for (const r of registros) for (const l of r.linhas) for (const e of l.erros || []) {
      const k = campo === 'tipo' ? e.tipo : campo === 'produto' ? l.p : (l.l || '(sem lote)');
      const x = m.get(k) || { chave: k, nome: campo === 'tipo' ? TIPO_NOME[k] || k : k, erros: 0, pecas: 0, descricao: '' };
      x.erros++; x.pecas += Number(e.qt) || 0; if (campo === 'produto' && !x.descricao && l.d) x.descricao = l.d;
      m.set(k, x);
    }
    const todos = [...m.values()].sort((a, b) => b.erros - a.erros || b.pecas - a.pecas || String(a.chave).localeCompare(String(b.chave), 'pt-BR'));
    const total = todos.reduce((s, x) => s + x.erros, 0);
    let acum = 0;
    const lista = todos.map((x) => { acum += x.erros; return Object.assign(x, { pecas: arred(x.pecas, 2), pct: total ? arred(x.erros / total) : 0, acumulado: total ? arred(acum / total) : 0 }); });
    const n = topo || 10;
    const outros = lista.slice(n);
    return { total, itens: lista.slice(0, n), outros: outros.length ? { quantidade: outros.length, erros: outros.reduce((s, x) => s + x.erros, 0) } : null };
  }

  /* ---------- tendência (7 e 30 dias, comparando com os 30 anteriores) ---------- */
  const noIntervalo = (dia, de, ate) => dia >= de && dia <= ate;
  function tendenciaDe(registros, ate, chaveDe, cfg) {
    const c = normalizarConfig(cfg);
    const jan = { ult7: [somaDias(ate, -6), ate], ult30: [somaDias(ate, -29), ate], ant30: [somaDias(ate, -59), somaDias(ate, -30)] };
    const por = (par) => agrupar(registros.filter((r) => noIntervalo(r.dia, par[0], par[1])), chaveDe);
    const m7 = por(jan.ult7), m30 = por(jan.ult30), a30 = por(jan.ant30);
    const chaves = new Set([...m7.keys(), ...m30.keys(), ...a30.keys()]);
    const saida = new Map();
    const resumo = (a) => (a ? { pedidos: a.pedidos.size, comErro: a.pedidosErro.size, taxa: a.pedidos.size ? arred(a.pedidosErro.size / a.pedidos.size) : null } : { pedidos: 0, comErro: 0, taxa: null });
    for (const k of chaves) {
      const t = { ult7: resumo(m7.get(k)), ult30: resumo(m30.get(k)), ant30: resumo(a30.get(k)), direcao: 'sem_base' };
      if (t.ult30.pedidos >= c.amostraMinima && t.ant30.pedidos >= c.amostraMinima) {
        const d = t.ult30.taxa - t.ant30.taxa; // 0,5 ponto percentual de tolerância
        t.direcao = d <= -0.005 ? 'melhorando' : d >= 0.005 ? 'piorando' : 'estavel';
      }
      saida.set(k, t);
    }
    return saida;
  }

  /* ---------- recortes e painel ---------- */
  // Filtra por dia, armazém, separador e conferente. Filtro de linha (armazém/separador) mantém só as linhas que passam; o pedido some se não sobrar nenhuma.
  function recortar(registros, f) {
    const ff = f || {}, saida = [];
    for (const r of registros) {
      if (ff.de && r.dia < ff.de) continue; if (ff.ate && r.dia > ff.ate) continue;
      if (ff.conferente && r.conferente.usuario !== ff.conferente) continue;
      let linhas = r.linhas;
      if (ff.armazem) linhas = linhas.filter((l) => l.a === ff.armazem);
      if (ff.sk != null) linhas = linhas.filter((l) => (l.sk || '') === ff.sk); // sk = null: sem filtro; '' = "Sem separador"
      if (!linhas.length) continue;
      saida.push(linhas === r.linhas ? r : Object.assign({}, r, { linhas }));
    }
    return saida;
  }
  const chaveDia = (dia) => dia;
  function resumoErroDoPedido(r) {
    const erros = [];
    for (const l of r.linhas) for (const e of l.erros || []) erros.push({ n: l.n, produto: l.p, descricao: l.d || '', lote: l.l || '', armazem: l.a, separador: l.s || SEM_SEP.nome, tipo: e.tipo, tipoNome: TIPO_NOME[e.tipo] || e.tipo, qt: e.qt, obs: e.obs || '' });
    return {
      id: r.id, pedido: r.pedido, dia: r.dia, em: r.em, cliente: r.cliente, armazens: r.armazens, conferente: r.conferente.nome || r.conferente.usuario,
      linhas: r.linhas.length, pecas: arred(r.linhas.reduce((s, l) => s + (Number(l.q) || 0), 0), 2), ajustes: r.ajustes || 0,
      separadores: [...new Set(r.linhas.filter((l) => (l.erros || []).length).map((l) => l.s || SEM_SEP.nome))], erros
    };
  }

  /* LEGADO (primeira definição: universo = pedidos lançados na própria aba). Mantido para não remover nada; o painel atual usa montarPainelConferidos.
   * Painel "Qualidade da separação". registros = registros EFETIVOS (já com os ajustes), de todos os dias carregados; de/ate em AAAA-MM-DD.
   * base = baseSeparados(snapshot) (ou null); filtros: { de, ate, armazem, sk, conferente }. Tudo calculado sobre o período; a tendência olha os 60 dias até `ate`. */
  function montarPainel(entrada) {
    const cfg = normalizarConfig(entrada.cfg), f = entrada.filtros || {}, ate = f.ate, de = f.de;
    const filtro = { armazem: f.armazem || '', sk: f.sk == null ? null : String(f.sk), conferente: f.conferente || '' };
    const todosNoPeriodo = recortar(entrada.registros, Object.assign({ de, ate }, filtro));
    const historico = recortar(entrada.registros, Object.assign({ de: somaDias(ate, -59), ate }, filtro));
    const geralAgg = agrupar(todosNoPeriodo, () => 'geral').get('geral') || novoAgg();
    const peds = new Set(recortar(entrada.registros, { armazem: filtro.armazem, sk: filtro.sk, conferente: filtro.conferente }).map((r) => r.pedido)); // conferidos em qualquer dia carregado
    const sep = entrada.base ? contarSeparados(entrada.base, { de, ate, armazem: filtro.armazem, sk: filtro.sk, conferidos: peds }) : null;
    const geral = Object.assign(indicadores(geralAgg, cfg), { cobertura: cobertura(sep ? sep.conferidos : 0, sep ? sep.total : null) });
    // período curto: poucos dias com conferência (ex.: primeira semana) dão uma leitura apenas indicativa, mesmo com 30 pedidos
    geral.diasComConferencia = new Set(todosNoPeriodo.map((r) => r.dia)).size; geral.periodoCurto = geral.diasComConferencia < PERIODO_CURTO_DIAS; geral.periodoCurtoDias = PERIODO_CURTO_DIAS;
    const tendG = tendenciaDe(historico, ate, () => 'geral', cfg).get('geral') || null;
    if (tendG) geral.tendencia = tendG;

    // separadores (a linha do SC9 manda: um erro vai para quem separou aquela linha)
    const nomes = new Map();
    for (const r of entrada.registros) for (const l of r.linhas) if (!nomes.has(l.sk || '')) nomes.set(l.sk || '', l.s || SEM_SEP.nome);
    const porSep = agrupar(todosNoPeriodo, (r, l) => l.sk || '');
    const tendSep = tendenciaDe(historico, ate, (r, l) => l.sk || '', cfg);
    const separadores = [...porSep.entries()].map(([k, a]) => {
      const ind = indicadores(a, cfg);
      return comNome(Object.assign(ind, { tendencia: tendSep.get(k) || null, cobertura: (() => { const x = sep && sep.porSep.get(k); return cobertura(x ? x.conferidos : 0, sep ? (x ? x.separados : 0) : null); })(), tipos: a.tipos }), k === '' ? SEM_SEP.nome : (nomes.get(k) || k), k);
    });
    const elegivel = (s) => s.chave !== '' && !s.amostraPequena;
    const ordem = (a, b) => (a.indiceQualidade === b.indiceQualidade ? (a.taxaPedidos - b.taxaPedidos) || (b.pedidos - a.pedidos) : b.indiceQualidade - a.indiceQualidade);
    const ranque = separadores.filter(elegivel).sort(ordem);
    ranque.forEach((s, i) => { s.posicao = i + 1; });
    const demais = separadores.filter((s) => !elegivel(s)).sort((a, b) => b.pedidos - a.pedidos || a.nome.localeCompare(b.nome, 'pt-BR'));
    demais.forEach((s) => { s.posicao = null; s.motivoSemRank = s.chave === '' ? 'Linhas sem separador identificado no SC9 (' + qtdTxt(s.pedidos, 'pedido', 'pedidos') + ', ' + qtdTxt(s.linhas, 'linha', 'linhas') + ', ' + qtdTxt(s.pecas, 'peça', 'peças') + '): não entram no ranking.' : 'Amostra insuficiente (menos de ' + cfg.amostraMinima + ' pedidos conferidos).'; });

    // conferentes (volume conferido e erros encontrados)
    const porConf = agrupar(todosNoPeriodo, (r) => r.conferente.usuario || '(não identificado)');
    const nomeConf = new Map(); for (const r of entrada.registros) nomeConf.set(r.conferente.usuario || '(não identificado)', r.conferente.nome || r.conferente.usuario);
    const conferentes = [...porConf.entries()].map(([k, a]) => ({ usuario: k, nome: nomeConf.get(k) || k, pedidos: a.pedidos.size, pedidosComErro: a.pedidosErro.size, linhas: a.linhas, pecas: arred(a.pecas, 2), errosEncontrados: a.erros, taxaPedidos: a.pedidos.size ? arred(a.pedidosErro.size / a.pedidos.size) : null }))
      .sort((a, b) => b.pedidos - a.pedidos || a.nome.localeCompare(b.nome, 'pt-BR'));

    // por dia / semana / mês
    const periodo = (chave) => [...agrupar(todosNoPeriodo, (r) => chave(r.dia)).entries()].map(([k, a]) => Object.assign({ periodo: k }, indicadores(a, cfg))).sort((a, b) => (a.periodo < b.periodo ? -1 : 1))
      .map((x) => ({ periodo: x.periodo, pedidos: x.pedidos, pedidosComErro: x.pedidosComErro, linhas: x.linhas, linhasComErro: x.linhasComErro, pecas: x.pecas, pecasDivergentes: x.pecasDivergentes, erros: x.erros, taxaPedidos: x.taxaPedidos, taxaLinhas: x.taxaLinhas, pecasPorMil: x.pecasPorMil, icPedidos: x.icPedidos, amostraPequena: x.amostraPequena }));
    const tiposPareto = pareto(todosNoPeriodo, 'tipo', 10);
    return {
      periodo: { de, ate }, filtros: { armazem: filtro.armazem, sk: filtro.sk, conferente: filtro.conferente },
      config: { metaPedidos: cfg.metaPedidos, metaLinhas: cfg.metaLinhas, metaPecasPorMil: cfg.metaPecasPorMil, faixaAmarela: cfg.faixaAmarela, pesos: cfg.pesos, amostraMinima: cfg.amostraMinima, versao: cfg.versao },
      geral, separadores: ranque.concat(demais), conferentes, tipos: tiposPareto,
      porDia: periodo(chaveDia), porSemana: periodo(semanaDe), porMes: periodo(mesDe),
      pareto: { produtos: pareto(todosNoPeriodo, 'produto', 10), lotes: pareto(todosNoPeriodo, 'lote', 10) },
      opcoes: {
        separadores: [...nomes.entries()].map(([chave, nome]) => ({ chave, nome: chave === '' ? SEM_SEP.nome : nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
        armazens: [...new Set(entrada.registros.flatMap((r) => r.linhas.map((l) => l.a)).filter(Boolean))].sort(),
        conferentes: [...nomeConf.entries()].map(([usuario, nome]) => ({ usuario, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      },
      pedidosComErroTotal: todosNoPeriodo.filter((r) => r.linhas.some((l) => (l.erros || []).length)).length
    };
  }
  // Pedidos com erro (mais recentes primeiro), com itens/lotes/tipos/quem conferiu. Os filtros são os do painel.
  function listaComErro(registros, filtros, limite) {
    const f = filtros || {};
    const lista = recortar(registros, { de: f.de, ate: f.ate, armazem: f.armazem, conferente: f.conferente, sk: f.sk == null ? null : String(f.sk) })
      .filter((r) => r.linhas.some((l) => (l.erros || []).length)).sort((a, b) => (a.em < b.em ? 1 : a.em > b.em ? -1 : 0));
    return { total: lista.length, itens: lista.slice(0, limite || 300).map(resumoErroDoPedido) };
  }


  /* ======================================================================================================================================================
   * DEFINIÇÃO ATUAL DO DENOMINADOR (regra do líder logístico): só se lança na aba quando HÁ ERRO. Pedido sem erro não é lançado: segue para a Saída p/ Expedição.
   *   - UNIVERSO (denominador) = todo pedido CONFERIDO no período, tirado do SC9 carregado (linhas, peças, separador e conferente de cada linha);
   *     o dia é o do fim da conferência no SC9. Quando o SC9 ainda não reflete a conferência, a Saída p/ Expedição vale como prova de que o pedido foi conferido e desceu.
   *   - NUMERADOR = erros lançados na aba para pedidos desse universo. Pedido conferido e sem lançamento conta como SEM erro.
   *   - Erro cujo pedido não está no universo (não está na SC9 carregada, ainda sem conferência no SC9 nem saída, bloqueado ou linha não localizada) NÃO entra na taxa: aparece como pendência de dado.
   *   - Linhas/pedidos com bloqueio de crédito ou estoque ficam fora de tudo (o parser já descarta as linhas bloqueadas; o pedido que tem bloqueio fica fora inteiro, como no desempenho por separador).
   * ====================================================================================================================================================== */
  const cacheBloq = new WeakMap();
  function pedidosBloqueados(snapshot) {
    let b = cacheBloq.get(snapshot); if (b) return b;
    b = new Set();
    const bruto = snapshot && snapshot.bloqueioPorPedido;
    for (const [k, v] of mapaDe(bruto)) {
      if (!v || typeof v !== 'object') continue;
      const tem = (l) => Array.isArray(l) && l.some((x) => texto(x, 6));
      if (tem(v.c) || tem(v.e)) { const p = normalizarPedido(k); if (p) b.add(p); }
    }
    cacheBloq.set(snapshot, b); return b;
  }
  const linhaConferida = (it) => Boolean(iso(it.confEnd) || chavePessoa(it.conferente));
  // Pedidos do SC9 com tudo o que a medição precisa, uma vez por snapshot. O nº da linha (n) é a ordem na base, igual ao da tela do conferente.
  const cacheConf = new WeakMap();
  function baseConferidos(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return null;
    let b = cacheConf.get(snapshot); if (b) return b;
    const bloq = pedidosBloqueados(snapshot), lista = [], porPedido = new Map();
    for (const [pedido, itens] of indiceDeLinhas(snapshot)) {
      const linhas = itens.map((it, i) => ({ n: i + 1, a: texto(it.armazem, 20), sk: chavePessoa(it.separador), s: nomePessoa(it.separador), ck: chavePessoa(it.conferente), cn: nomePessoa(it.conferente), q: Math.max(0, Number(it.qt) || 0), p: texto(it.produto, 40), l: texto(it.lote, 40), dp: diaSP(it.pickEnd) }));
      const confEnds = itens.map((it) => iso(it.confEnd)).filter(Boolean).sort(), picks = itens.map((it) => iso(it.pickEnd)).filter(Boolean).sort();
      const e = { pedido, bloqueado: bloq.has(pedido), conferidoSC9: itens.every(linhaConferida), diaConf: confEnds.length ? diaSP(confEnds[confEnds.length - 1]) : '', diaPick: picks.length ? diaSP(picks[picks.length - 1]) : '', linhas };
      lista.push(e); porPedido.set(pedido, e);
    }
    const dias = lista.filter((e) => !e.bloqueado && e.conferidoSC9).map((e) => e.diaConf || e.diaPick).filter(Boolean).sort();
    b = { pedidos: lista, porPedido, bloqueados: bloq, diaMin: dias[0] || '', diaMax: dias.length ? dias[dias.length - 1] : '', savedAt: iso(snapshot.savedAt) }; cacheConf.set(snapshot, b); return b;
  }
  // Pedidos conferidos entre `de` e `ate` (AAAA-MM-DD). saidas: Map(pedido -> ISO da primeira saída p/ expedição) ou objeto; só vale quando o SC9 ainda não reflete a conferência.
  function universoConferidos(base, saidas, de, ate) {
    const sd = mapaDe(saidas), entradas = [], qual = { semData: 0, bloqueadosFora: 0, viaSaida: 0 };
    if (!base) return { entradas, qual };
    for (const e of base.pedidos) {
      const dSaida = sd.has(e.pedido) ? diaSP(sd.get(e.pedido)) : '';
      let dia = '', fonte = '';
      if (e.conferidoSC9) { dia = e.diaConf || dSaida || e.diaPick; fonte = 'sc9'; }
      else if (dSaida) { dia = dSaida; fonte = 'saida'; }
      else continue;
      if (e.bloqueado) { if (!dia || (dia >= de && dia <= ate)) qual.bloqueadosFora++; continue; }
      if (!dia) { qual.semData++; continue; }
      if (dia < de || dia > ate) continue;
      if (fonte === 'saida') qual.viaSaida++;
      entradas.push({ pedido: e.pedido, dia, fonte, linhas: e.linhas });
    }
    return { entradas, qual };
  }
  // Une o universo (denominador) com os erros lançados (numerador). registrosPorPedido: Map(pedido -> registro EFETIVO). Devolve uma lista plana: uma entrada por LINHA conferida.
  // O erro é atribuído pela linha do SC9 (separador e conferente da linha), nunca pelo texto do registro: assim o numerador é sempre parte do denominador.
  function linhasDoUniverso(entradas, registrosPorPedido, f) {
    const ff = f || {}, plano = [], naoLocalizados = [], casados = new Set();
    for (const e of entradas) {
      const reg = registrosPorPedido.get(e.pedido), porN = new Map();
      if (reg && Array.isArray(reg.linhas)) {
        const usadas = new Set();
        for (const rl of reg.linhas) {
          if (!(rl.erros || []).length) continue;
          let ul = e.linhas.find((x) => x.n === rl.n && x.p === rl.p && !usadas.has(x.n)) || e.linhas.find((x) => x.p === rl.p && x.l === rl.l && !usadas.has(x.n));
          if (!ul) { naoLocalizados.push({ pedido: e.pedido, n: rl.n, produto: rl.p, erros: rl.erros.length }); continue; }
          usadas.add(ul.n); porN.set(ul.n, { erros: (porN.get(ul.n) || { erros: [] }).erros.concat(rl.erros), d: rl.d || '' });
        }
        casados.add(e.pedido);
      }
      for (const ul of e.linhas) {
        if (ff.armazem && ul.a !== ff.armazem) continue;
        if (ff.sk != null && ul.sk !== ff.sk) continue;
        if (ff.ck != null && ul.ck !== ff.ck) continue;
        const m = porN.get(ul.n);
        plano.push({ pedido: e.pedido, id: reg ? reg.id : '', dia: ul.dp || e.dia, semDataSep: !ul.dp, diaConf: e.dia, a: ul.a, sk: ul.sk, s: ul.s, ck: ul.ck, cn: ul.cn, q: ul.q, p: ul.p, l: ul.l, d: m ? m.d : '', n: ul.n, erros: m ? m.erros : [] });
      }
    }
    return { plano, naoLocalizados, casados };
  }
  // O dia de cada linha é o dia em que o separador separou (fim do pick no SC9; sem ele, o dia da conferência). Cada grupo guarda também o seu detalhe por dia (`porDia`).
  function somarLinha(a, l) {
    const erros = l.erros || [];
    a.pedidos.add(l.pedido); a.linhas++; a.pecas += Number(l.q) || 0; a.dias.add(l.dia);
    if (erros.length) {
      a.pedidosErro.add(l.pedido); a.linhasErro++; a.erros += erros.length;
      const div = erros.reduce((s, e) => s + (Number(e.qt) || 0), 0);
      a.pecasDiv += Math.min(div, Number(l.q) > 0 ? Number(l.q) : div); a.pecasDivBruto += div;
      for (const e of erros) a.tipos[e.tipo] = (a.tipos[e.tipo] || 0) + 1;
    }
  }
  function agruparPlano(plano, chaveDe) {
    const mapa = new Map();
    for (const l of plano) {
      for (const k of [].concat(chaveDe(l))) {
        if (k == null) continue;
        let a = mapa.get(k); if (!a) { mapa.set(k, a = novoAgg()); a.porDia = new Map(); }
        somarLinha(a, l);
        let d = a.porDia.get(l.dia); if (!d) a.porDia.set(l.dia, d = novoAgg());
        somarLinha(d, l);
      }
    }
    return mapa;
  }
  function paretoPlano(plano, campo, topo) {
    // o Pareto reaproveita a conta de erros do registro: cada linha com erro vira um "registro" de uma linha
    const regs = plano.filter((l) => (l.erros || []).length).map((l) => ({ linhas: [{ p: l.p, l: l.l, d: l.d, erros: l.erros }] }));
    return pareto(regs, campo, topo);
  }
  function tendenciaPlano(plano, ate, chaveDe, cfg) {
    const c = normalizarConfig(cfg);
    const jan = { ult7: [somaDias(ate, -6), ate], ult30: [somaDias(ate, -29), ate], ant30: [somaDias(ate, -59), somaDias(ate, -30)] };
    const por = (par) => agruparPlano(plano.filter((l) => noIntervalo(l.dia, par[0], par[1])), chaveDe);
    const m7 = por(jan.ult7), m30 = por(jan.ult30), a30 = por(jan.ant30), chaves = new Set([...m7.keys(), ...m30.keys(), ...a30.keys()]), saida = new Map();
    const resumo = (a) => { if (!a) return { pedidos: 0, comErro: 0, taxa: null }; const dd = a.porDia ? [...a.porDia.values()].filter((x) => x.pedidos.size).map((x) => x.pedidosErro.size / x.pedidos.size) : null; return { pedidos: a.pedidos.size, comErro: a.pedidosErro.size, taxa: dd ? (dd.length ? arred(dd.reduce((s, x) => s + x, 0) / dd.length) : null) : a.pedidos.size ? arred(a.pedidosErro.size / a.pedidos.size) : null }; };
    for (const k of chaves) {
      const t = { ult7: resumo(m7.get(k)), ult30: resumo(m30.get(k)), ant30: resumo(a30.get(k)), direcao: 'sem_base' };
      if (t.ult30.pedidos >= c.amostraMinima && t.ant30.pedidos >= c.amostraMinima) { const d = t.ult30.taxa - t.ant30.taxa; t.direcao = d <= -0.005 ? 'melhorando' : d >= 0.005 ? 'piorando' : 'estavel'; }
      saida.set(k, t);
    }
    return saida;
  }


  /* ---------- comparativo (admin): leitura em linguagem simples, diferença para a média da equipe e ordenação ---------- */
  const pctTxt = (v, c) => (v == null ? '—' : (v * 100).toFixed(c == null ? 1 : c).replace('.', ',') + '%');
  // Taxa em texto: 1 casa; se a taxa existe mas arredondaria para 0,0%, mostra 2 casas (0,04% não vira "0,0%").
  const pctFino = (v) => (v == null ? '—' : v > 0 && v * 100 < 0.05 ? pctTxt(v, 2) : pctTxt(v, 1));
  const intervaloTexto = (ic) => (ic ? 'entre ' + pctTxt(ic.lo, 1) + ' e ' + pctTxt(ic.hi, 1) : '');
  // Número em pt-BR com separador de milhar (2.318) e vírgula decimal, sem depender do ICU do ambiente. casas = máximo de casas decimais (sem zeros sobrando).
  function numeroBr(v, casas, fixo) {
    if (v == null || v === '' || !Number.isFinite(Number(v))) return '—';
    const n = Number(v), c = casas == null ? 2 : casas, neg = n < 0;
    const f = Math.pow(10, c), r = Math.round(Math.abs(n) * f) / f;
    const [inteiro, dec] = r.toFixed(c).split('.');
    const milhar = inteiro.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
    const d = fixo ? (dec || '') : (dec || '').replace(/0+$/, '');
    return (neg && r !== 0 ? '−' : '') + milhar + (d ? ',' + d : '');
  }
  // Quantidade com unidade no singular/plural: 1 pedido, 30 pedidos, 2.318 peças.
  const qtdTxt = (k, um, varios) => numeroBr(k, 2) + ' ' + (Number(k) === 1 ? um : varios);
  // Produção completa: "30 pedidos (412 linhas, 2.318 peças)".
  const producaoTexto = (ind, um1, umN) => qtdTxt(ind.pedidos || 0, um1 || 'pedido', umN || 'pedidos') + ' (' + qtdTxt(ind.linhas || 0, 'linha', 'linhas') + ', ' + qtdTxt(ind.pecas || 0, 'peça', 'peças') + ')';
  // Erros completos: "1 pedido (2 linhas, 5 peças; 2 ocorrências)". Peças = divergentes (as mesmas da taxa por 1.000).
  const errosTexto = (ind) => qtdTxt(ind.pedidosComErro || 0, 'pedido', 'pedidos') + ' (' + qtdTxt(ind.linhasComErro || 0, 'linha', 'linhas') + ', ' + qtdTxt(ind.pecasDivergentes || 0, 'peça', 'peças') + '; ' + qtdTxt(ind.ocorrencias != null ? ind.ocorrencias : (ind.erros || 0), 'ocorrência', 'ocorrências') + ')';
  const taxasTexto = (ind) => pctFino(ind.taxaPedidos) + ' dos pedidos, ' + pctFino(ind.taxaLinhas) + ' das linhas, ' + (ind.pecasPorMil == null ? '—' : numeroBr(ind.pecasPorMil, 1, true)) + ' por 1.000 peças';
  // tipo: 'separador' | 'sem_separador' | 'conferente' | 'periodo'. Frases curtas, sem jargão, com a produção e os erros em números absolutos (pedidos, linhas e peças).
  function leituraDe(ind, tipo) {
    const n = ind.pedidos, pe = ind.pedidosComErro;
    if (!n) return 'Sem pedidos conferidos no período.';
    const mais = ind.base === 'media_diaria' && ind.diaInfo && ind.diaInfo.dias > 1 && ind.total;
    const dd = mais ? numeroBr(ind.diaInfo.dias, 0) + ' dias' : '';
    let base;
    if (!mais) {
      if (tipo === 'separador') base = 'Separou ' + producaoTexto(ind) + (pe ? ' e errou em ' + errosTexto(ind) : ' e não errou em nenhum pedido') + ': ' + taxasTexto(ind);
      else if (tipo === 'conferente') base = 'Conferiu ' + producaoTexto(ind) + (pe ? ' e registrou erro em ' + errosTexto(ind) : ' e não registrou nenhum erro') + ': ' + taxasTexto(ind);
      else if (tipo === 'sem_separador') base = 'Sem separador identificado no SC9: ' + producaoTexto(ind) + (pe ? ', com erro em ' + errosTexto(ind) : ', nenhum com erro') + ': ' + taxasTexto(ind);
      else base = producaoTexto(ind, 'pedido conferido', 'pedidos conferidos') + (pe ? ', com erro em ' + errosTexto(ind) : ', nenhum com erro') + ': ' + taxasTexto(ind);
    } else {
      const tot = pe + ' de ' + numeroBr(n, 0) + ', ' + pctFino(ind.total.taxaPedidos);
      if (tipo === 'separador') base = 'Em ' + dd + ' separou ' + producaoTexto(ind) + (pe ? '; errou em ' + errosTexto(ind) : '; não errou em nenhum pedido') + '. Média diária: ' + pctFino(ind.taxaPedidos) + ' de pedidos com erro (total do período: ' + tot + ')';
      else if (tipo === 'sem_separador') base = 'Em ' + dd + ', sem separador identificado no SC9: ' + producaoTexto(ind) + (pe ? ', com erro em ' + errosTexto(ind) : ', nenhum com erro') + '. Média diária: ' + pctFino(ind.taxaPedidos) + ' de pedidos com erro (total do período: ' + tot + ')';
      else if (tipo === 'conferente') base = 'Em ' + dd + ' conferiu ' + producaoTexto(ind) + (pe ? '; registrou erro em ' + errosTexto(ind) : '; não registrou nenhum erro') + '. Média diária: ' + pctFino(ind.taxaPedidos) + ' de pedidos com erro lançado (total do período: ' + tot + ')';
      else base = 'Em ' + dd + ', ' + producaoTexto(ind, 'pedido conferido', 'pedidos conferidos') + (pe ? ', com erro em ' + errosTexto(ind) : ', nenhum com erro') + '. Média diária: ' + pctFino(ind.taxaPedidos) + ' de pedidos com erro (total do período: ' + tot + ')';
    }
    if (ind.amostraPequena) return base + '. Amostra pequena (menos de ' + ind.amostraMinima + ' pedidos): não concluir.';
    const st = (l) => (l === 'verde' ? 'dentro da meta' : l === 'amarelo' ? 'acima da meta' : 'bem acima da meta');
    const sp = ind.semaforos ? ind.semaforos.pedidos : ind.semaforo;
    let t = base + ' — ' + st(sp) + ' de pedidos (' + Number(ind.metaPedidos).toFixed(1).replace('.', ',') + '%)';
    if (ind.semaforo !== sp) t += '; no índice composto, ' + (ind.semaforo === 'verde' ? 'dentro da meta' : ind.semaforo === 'amarelo' ? 'em atenção' : 'vermelho');
    else if (ind.semaforo !== 'verde' && !ind.conclusivo) t += ', mas a margem de erro ainda inclui a meta';
    return t + '.';
  }
  // Aviso de "Qualidade do dado" sobre as linhas sem separador identificado no SC9, COM a contagem. sem = { pedidos, linhas, pecas, pedidosComErro, linhasComErro, ocorrencias }.
  function avisoSemSeparador(sem) {
    if (!sem || !(sem.linhas > 0)) return '';
    const erro = sem.ocorrencias ? ' Delas, ' + qtdTxt(sem.pedidosComErro, 'pedido tem', 'pedidos têm') + ' erro lançado (' + qtdTxt(sem.linhasComErro, 'linha', 'linhas') + ', ' + qtdTxt(sem.ocorrencias, 'ocorrência', 'ocorrências') + ').' : '';
    return qtdTxt(sem.pedidos, 'pedido conferido tem', 'pedidos conferidos têm') + ' linhas sem separador identificado no SC9: ' + qtdTxt(sem.linhas, 'linha', 'linhas') + ' e ' + qtdTxt(sem.pecas, 'peça', 'peças') + '. Elas ficam em "Sem separador" e não entram no ranking.' + erro;
  }
  /* ---------- colunas absolutas (tabelas e CSV): pedidos, linhas e peças separados, depois os erros, lado a lado ---------- */
  const COLUNAS_ABS = [['pedidos', 'Pedidos separados'], ['linhas', 'Linhas'], ['pecas', 'Peças'], ['pedidosComErro', 'Pedidos com erro'], ['linhasComErro', 'Linhas com erro'], ['pecasDivergentes', 'Peças divergentes'], ['ocorrencias', 'Ocorrências de erro']];
  const csvNum = (v) => (v == null || v === '' ? '' : String(v).replace('.', ','));
  const csvPct = (v) => (v == null ? '' : (Math.round(v * 10000) / 100).toFixed(2).replace('.', ','));
  const dataBrTxt = (d) => (d && DIA_RE.test(d) ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '');
  const SEMAFORO_TXT = { verde: 'Dentro da meta', amarelo: 'Atenção', vermelho: 'Acima da meta', insuficiente: 'Amostra insuficiente' };
  const cabecalhoCsvComparativo = (nomeDim) => [nomeDim].concat(COLUNAS_ABS.map((c) => c[1]), ['Taxa de pedidos com erro (%) (média diária)', 'IC 95% inferior (%)', 'IC 95% superior (%)', 'Taxa de linhas com erro (%)', 'Peças divergentes por 1.000', 'Acurácia (%)', 'Índice de qualidade', 'Semáforo', 'Diferença p/ média da equipe (p.p.)', 'Posição', 'Leitura', 'Dias com produção', 'Taxa total do período (%) (secundária)', 'Mediana das taxas diárias (%)', 'Pior dia', 'Peças divergentes (soma de todas as ocorrências, sem o limite da linha)']);
  function linhaCsvComparativo(x, nomeCel) {
    return [nomeCel].concat(COLUNAS_ABS.map((c) => csvNum(x[c[0]])), [csvPct(x.taxaPedidos), x.icPedidos ? csvPct(x.icPedidos.lo) : '', x.icPedidos ? csvPct(x.icPedidos.hi) : '', csvPct(x.taxaLinhas), csvNum(x.pecasPorMil), csvPct(x.acuracia), csvNum(x.indiceQualidade),
      x.amostraPequena ? 'Amostra pequena' : SEMAFORO_TXT[x.semaforo] || '', x.difEquipePP == null ? '' : csvNum(x.difEquipePP), x.posicao || '', x.leitura || '', x.diaInfo ? x.diaInfo.dias : '', x.total ? csvPct(x.total.taxaPedidos) : '', x.diaInfo ? csvPct(x.diaInfo.medianaTaxaPedidos) : '',
      x.diaInfo && x.diaInfo.piorDia ? dataBrTxt(x.diaInfo.piorDia.dia) + ' (' + csvPct(x.diaInfo.piorDia.taxaPedidos) + '%)' : '', csvNum(x.pecasDivergentesBrutas)]);
  }
  const cabecalhoCsvDiaADia = () => ['Separador', 'Dia da separação'].concat(COLUNAS_ABS.map((c) => (c[0] === 'pedidos' ? 'Separou (pedidos)' : c[1])), ['Taxa de pedidos com erro do dia (%)', 'Taxa de linhas com erro do dia (%)', 'Peças divergentes por 1.000', 'Semáforo do dia', 'Observação']);
  // grupos: [{ nome, x }] com x.porDia (dias) e x.diaInfo / x.total / x.taxaPedidos / x.taxaLinhas (resumo). Dias primeiro, depois uma linha RESUMO por grupo.
  function linhasCsvDiaADia(grupos) {
    const linhas = [];
    for (const g of grupos) for (const y of (g.x.porDia || [])) linhas.push([g.nome, dataBrTxt(y.dia)].concat(COLUNAS_ABS.map((c) => csvNum(c[0] === 'ocorrencias' && y.ocorrencias == null ? y.erros : y[c[0]])), [csvPct(y.taxaPedidos), csvPct(y.taxaLinhas), csvNum(y.pecasPorMil), y.baixaAmostra ? 'Baixa amostra' : SEMAFORO_TXT[y.semaforo] || '', y.baixaAmostra ? 'dia de baixa amostra' : '']));
    const resumo = grupos.map((g) => {
      const di = g.x.diaInfo, t = g.x.total || {};
      return [g.nome, 'RESUMO'].concat(COLUNAS_ABS.map((c) => csvNum(c[0] === 'pedidos' ? t.pedidos : c[0] === 'linhas' ? t.linhas : c[0] === 'pecas' ? t.pecas : c[0] === 'pedidosComErro' ? t.pedidosComErro : c[0] === 'linhasComErro' ? t.linhasComErro : c[0] === 'pecasDivergentes' ? t.pecasDivergentes : t.ocorrencias)),
        ['média diária ' + csvPct(g.x.taxaPedidos) + '%', 'média diária ' + csvPct(g.x.taxaLinhas) + '%', '', '', (di ? di.dias + ' dias; mediana ' + csvPct(di.medianaTaxaPedidos) + '%; pior dia ' + (di.piorDia ? dataBrTxt(di.piorDia.dia) + ' (' + csvPct(di.piorDia.taxaPedidos) + '%)' : '—') + '; ' : '') + 'total do período (secundário): ' + (t.taxaPedidos != null ? csvPct(t.taxaPedidos) + '%' : '—') + (g.x.leitura ? ' | ' + g.x.leitura : '')]);
    });
    return { linhas, resumo };
  }
  function linhaComparativa(chave, nome, ind, equipe, tipo, extra) {
    const dif = ind.taxaPedidos != null && equipe.taxaPedidos != null ? arred((ind.taxaPedidos - equipe.taxaPedidos) * 100, 2) : null;
    return Object.assign({
      chave, nome, pedidos: ind.pedidos, pedidosComErro: ind.pedidosComErro, taxaPedidos: ind.taxaPedidos, icPedidos: ind.icPedidos, intervalo: intervaloTexto(ind.icPedidos),
      linhas: ind.linhas, linhasComErro: ind.linhasComErro, taxaLinhas: ind.taxaLinhas, pecas: ind.pecas, pecasDivergentes: ind.pecasDivergentes, pecasPorMil: ind.pecasPorMil,
      acuracia: ind.acuracia, indiceQualidade: ind.indiceQualidade, semaforo: ind.semaforo, amostraPequena: ind.amostraPequena, conclusivo: ind.conclusivo,
      difEquipePP: dif, ocorrencias: ind.ocorrencias, pecasDivergentesBrutas: ind.pecasDivergentesBrutas, base: ind.base || 'agregado', total: ind.total || null, porDia: ind.porDia || null, diaInfo: ind.diaInfo || null, pedidosConsiderados: ind.pedidosConsiderados == null ? ind.pedidos : ind.pedidosConsiderados, diasTrabalhados: ind.diasTrabalhados, mediaPedidosDia: ind.mediaPedidosDia, mediaErrosDia: ind.mediaErrosDia, leitura: leituraDe(ind, tipo)
    }, extra || {});
  }
  // modo: 'posicao' (índice; para períodos, cronológico) | 'taxa' (maior taxa de pedidos) | 'erros' (mais pedidos com erro) | 'pedidos' (mais pedidos). Amostra pequena sempre depois (separador e conferente).
  function ordenarComparativo(lista, modo, dimensao) {
    const periodo = dimensao === 'dia' || dimensao === 'semana' || dimensao === 'mes';
    const nomeCmp = (a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR');
    const cmp = {
      posicao: (a, b) => (periodo ? (a.chave < b.chave ? -1 : 1) : ((a.posicao || 1e9) - (b.posicao || 1e9)) || b.pedidos - a.pedidos || nomeCmp(a, b)),
      taxa: (a, b) => (b.taxaPedidos || 0) - (a.taxaPedidos || 0) || b.pedidos - a.pedidos || nomeCmp(a, b),
      erros: (a, b) => b.pedidosComErro - a.pedidosComErro || (b.taxaPedidos || 0) - (a.taxaPedidos || 0) || nomeCmp(a, b),
      pedidos: (a, b) => b.pedidos - a.pedidos || nomeCmp(a, b)
    }[modo] || null;
    const f = cmp || ((a, b) => b.pedidos - a.pedidos);
    return lista.slice().sort((a, b) => (periodo ? 0 : (a.amostraPequena ? 1 : 0) - (b.amostraPequena ? 1 : 0)) || f(a, b));
  }

  /* Painel "Qualidade da separação" com o universo do SC9.
   * entrada: { registros (EFETIVOS, de todos os dias carregados), cfg, filtros { de, ate, armazem, sk, conferente (chave do SC9) }, sc9 = baseConferidos(snapshot) ou null, saidas = Map(pedido -> ISO) }. */
  function montarPainelConferidos(entrada) {
    const cfg = normalizarConfig(entrada.cfg), f = entrada.filtros || {}, ate = f.ate, de = f.de;
    const filtro = { armazem: f.armazem || '', sk: f.sk == null ? null : String(f.sk), ck: f.conferente ? String(f.conferente) : null };
    const inicio = somaDias(ate, -59) < de ? somaDias(ate, -59) : de;
    const sc9 = entrada.sc9 || null;
    const opc = { ignorarBaixa: Boolean(f.ignorarBaixa) };
    // O dia de cada linha é o dia em que o separador separou. O pedido pode ser conferido DEPOIS desse dia (no dia seguinte): por isso a conferência é procurada
    // de 10 dias antes do início até hoje, e depois só ficam as linhas separadas dentro do período.
    const uni = universoConferidos(sc9, entrada.saidas, somaDias(inicio, -10), '9999-12-31');
    // registros por pedido (um por pedido; o mais antigo manda se houver duplicidade antiga)
    const regPorPedido = new Map();
    for (const r of entrada.registros) if (r && r.pedido && !regPorPedido.has(r.pedido)) regPorPedido.set(r.pedido, r);
    const todosPlano = linhasDoUniverso(uni.entradas, regPorPedido, filtro);
    const plano = todosPlano.plano, noPeriodo = plano.filter((l) => l.dia >= de && l.dia <= ate);
    const geralAgg = agruparPlano(noPeriodo, () => 'geral').get('geral') || novoAgg();
    const geral = indicadores(geralAgg, cfg, opc);
    geral.leitura = leituraDe(geral, 'periodo');
    geral.diasComConferencia = geralAgg.dias.size; geral.periodoCurto = geral.diasComConferencia < PERIODO_CURTO_DIAS; geral.periodoCurtoDias = PERIODO_CURTO_DIAS;
    const tendG = tendenciaPlano(plano, ate, () => 'geral', cfg).get('geral') || null; if (tendG) geral.tendencia = tendG;

    // qualidade do dado (no lugar da antiga "cobertura"): o que NÃO conseguiu entrar na conta
    const diaDaLinha = (e, l) => l.dp || e.dia;
    const universoPeriodo = uni.entradas.filter((e) => e.linhas.some((l) => diaDaLinha(e, l) >= de && diaDaLinha(e, l) <= ate));
    const semSepPedidos = universoPeriodo.filter((e) => e.linhas.some((l) => !l.sk) && (!filtro.armazem || e.linhas.some((l) => l.a === filtro.armazem))).length;
    const semSepLinhas = noPeriodo.filter((l) => !l.sk).length;
    const semDataSepLinhas = noPeriodo.filter((l) => l.semDataSep).length, semDataSepPedidos = new Set(noPeriodo.filter((l) => l.semDataSep).map((l) => l.pedido)).size;
    const semSepAgg = novoAgg(); for (const l of noPeriodo) if (!l.sk) somarLinha(semSepAgg, l);
    const semSeparador = { pedidos: semSepPedidos, linhas: semSepLinhas, pecas: arred(semSepAgg.pecas, 2), pedidosComErro: semSepAgg.pedidosErro.size, linhasComErro: semSepAgg.linhasErro, pecasDivergentes: arred(semSepAgg.pecasDiv, 2), ocorrencias: semSepAgg.erros };
    const semConfPedidos = universoPeriodo.filter((e) => e.linhas.some((l) => !l.ck)).length;
    const noUniverso = new Set(); for (const e of uni.entradas) noUniverso.add(e.pedido);
    const pendentes = []; let informativoSemErro = 0;
    const pendMotivos = { nao_na_base: 'Pedido não está na base SC9 carregada', aguardando: 'Pedido ainda sem conferência no SC9 e sem saída p/ expedição', bloqueado: 'Pedido com bloqueio de crédito/estoque (fora de toda conta)', linha_nao_localizada: 'Linha do erro não localizada no pedido do SC9' };
    for (const r of regPorPedido.values()) {
      const temErro = (r.linhas || []).some((l) => (l.erros || []).length);
      if (!temErro) { if (r.dia >= de && r.dia <= ate) informativoSemErro++; continue; }
      if (r.dia < de || r.dia > ate) continue; // só os lançamentos do período
      if (noUniverso.has(r.pedido)) continue;
      const e = sc9 ? sc9.porPedido.get(r.pedido) : null;
      if (e && e.conferidoSC9 && !e.bloqueado) continue; // conferido em outro período (fora da janela): entra na conta daquele período, não é pendência
      const motivo = !e ? 'nao_na_base' : e.bloqueado ? 'bloqueado' : 'aguardando';
      if (filtro.armazem && !(r.linhas || []).some((l) => l.a === filtro.armazem && (l.erros || []).length)) continue;
      pendentes.push({ pedido: r.pedido, dia: r.dia, motivo, motivoTexto: pendMotivos[motivo], erros: r.linhas.reduce((s, l) => s + (l.erros || []).length, 0) });
    }
    // linhas do erro que não casam com o SC9 (dentro do período e do filtro de armazém)
    const emPeriodo = new Set(universoPeriodo.map((e) => e.pedido));
    for (const x of todosPlano.naoLocalizados) if (emPeriodo.has(x.pedido)) pendentes.push({ pedido: x.pedido, dia: (regPorPedido.get(x.pedido) || {}).dia || '', motivo: 'linha_nao_localizada', motivoTexto: pendMotivos.linha_nao_localizada, erros: x.erros });
    pendentes.sort((a, b) => (a.dia < b.dia ? 1 : a.dia > b.dia ? -1 : a.pedido < b.pedido ? -1 : 1));
    const errosPendentes = pendentes.reduce((s, x) => s + x.erros, 0);
    const qualidadeDado = {
      semBase: !sc9, pedidosConferidosSC9: geral.pedidos,
      pedidosViaSaida: universoPeriodo.filter((e) => e.fonte === 'saida').length,
      linhasSemDataSeparacao: semDataSepLinhas, pedidosSemDataSeparacao: semDataSepPedidos,
      conferidosSemSeparador: semSepPedidos, linhasSemSeparador: semSepLinhas, pecasSemSeparador: semSeparador.pecas, semSeparador, avisoSemSeparador: avisoSemSeparador(semSeparador), conferidosSemConferente: semConfPedidos,
      conferidosSemData: uni.qual.semData, bloqueadosFora: uni.qual.bloqueadosFora,
      errosForaDoSC9: errosPendentes, pedidosComErroForaDoSC9: new Set(pendentes.map((x) => x.pedido)).size,
      pendencias: pendentes.slice(0, 50), pendenciasTotal: pendentes.length,
      registrosSemErroAntigos: informativoSemErro,
      alerta: !sc9 || errosPendentes > 0 || semDataSepLinhas > 0 || (geral.pedidos > 0 && semSepPedidos / geral.pedidos > 0.2)
    };
    geral.qualidadeDado = qualidadeDado;

    // separadores: denominador = o que cada um separou e foi conferido; erro pela linha do SC9
    const nomes = new Map();
    for (const e of uni.entradas) for (const l of e.linhas) if (!nomes.has(l.sk)) nomes.set(l.sk, l.s || SEM_SEP.nome);
    const porSep = agruparPlano(noPeriodo, (l) => l.sk), tendSep = tendenciaPlano(plano, ate, (l) => l.sk, cfg);
    const separadores = [...porSep.entries()].map(([k, a]) => comNome(Object.assign(indicadores(a, cfg, opc), { tendencia: tendSep.get(k) || null, tipos: a.tipos }), k === '' ? SEM_SEP.nome : (nomes.get(k) || k), k));
    const elegivel = (s) => s.chave !== '' && !s.amostraPequena;
    const ordem = (a, b) => (a.indiceQualidade === b.indiceQualidade ? (a.taxaPedidos - b.taxaPedidos) || (b.pedidos - a.pedidos) : b.indiceQualidade - a.indiceQualidade);
    const ranque = separadores.filter(elegivel).sort(ordem); ranque.forEach((s, i) => { s.posicao = i + 1; });
    const demais = separadores.filter((s) => !elegivel(s)).sort((a, b) => b.pedidos - a.pedidos || a.nome.localeCompare(b.nome, 'pt-BR'));
    demais.forEach((s) => { s.posicao = null; s.motivoSemRank = s.chave === '' ? 'Linhas sem separador identificado no SC9 (' + qtdTxt(s.pedidos, 'pedido', 'pedidos') + ', ' + qtdTxt(s.linhas, 'linha', 'linhas') + ', ' + qtdTxt(s.pecas, 'peça', 'peças') + '): não entram no ranking.' : 'Amostra insuficiente (menos de ' + cfg.amostraMinima + ' pedidos conferidos).'; });

    // média das médias: média das médias diárias de cada separador identificado (cada separador pesa igual)
    { const md = separadores.filter((x) => x.chave !== '' && x.taxaPedidos != null); geral.mediaDosSeparadores = md.length ? { separadores: md.length, taxaPedidos: arred(media(md.map((x) => x.taxaPedidos))), taxaLinhas: arred(media(md.map((x) => x.taxaLinhas || 0))) } : null; }

    // conferentes (o conferente do SC9): quanto cada um conferiu e quantos erros foram lançados nos pedidos que ele conferiu
    const nomeConf = new Map(); for (const e of uni.entradas) for (const l of e.linhas) if (!nomeConf.has(l.ck)) nomeConf.set(l.ck, l.cn || 'Conferente não identificado');
    const porConf = agruparPlano(noPeriodo, (l) => l.ck);
    const conferentes = [...porConf.entries()].map(([k, a]) => ({ usuario: k, nome: k === '' ? 'Conferente não identificado' : (nomeConf.get(k) || k), pedidos: a.pedidos.size, pedidosComErro: a.pedidosErro.size, linhas: a.linhas, pecas: arred(a.pecas, 2), errosEncontrados: a.erros, taxaPedidos: a.pedidos.size ? arred(a.pedidosErro.size / a.pedidos.size) : null,
      diasTrabalhados: a.dias.size, mediaPedidosDia: a.dias.size ? arred(a.pedidos.size / a.dias.size, 2) : null, mediaErrosDia: a.dias.size ? arred(a.erros / a.dias.size, 2) : null })).sort((a, b) => b.pedidos - a.pedidos || a.nome.localeCompare(b.nome, 'pt-BR'));

    const periodo = (chave) => [...agruparPlano(noPeriodo, (l) => chave(l.dia)).entries()].map(([k, a]) => Object.assign({ periodo: k }, indicadores(a, cfg, opc))).sort((a, b) => (a.periodo < b.periodo ? -1 : 1))
      .map((x) => ({ periodo: x.periodo, pedidos: x.pedidos, pedidosComErro: x.pedidosComErro, linhas: x.linhas, linhasComErro: x.linhasComErro, pecas: x.pecas, pecasDivergentes: x.pecasDivergentes, erros: x.erros, taxaPedidos: x.taxaPedidos, taxaLinhas: x.taxaLinhas, pecasPorMil: x.pecasPorMil, icPedidos: x.icPedidos, amostraPequena: x.amostraPequena }));
    const compPeriodo = (mapa, nomeDe) => [...mapa.entries()].map(([k, a]) => linhaComparativa(k, nomeDe(k), indicadores(a, cfg, opc), geral, 'periodo')).sort((a, b) => (a.chave < b.chave ? -1 : 1));
    const comparativo = {
      equipe: { leitura: geral.leitura, base: geral.base, total: geral.total, porDia: geral.porDia, diaInfo: geral.diaInfo, mediaDosSeparadores: geral.mediaDosSeparadores, ocorrencias: geral.ocorrencias, pedidos: geral.pedidos, pedidosComErro: geral.pedidosComErro, taxaPedidos: geral.taxaPedidos, taxaLinhas: geral.taxaLinhas, pecasPorMil: geral.pecasPorMil, indiceQualidade: geral.indiceQualidade, diasTrabalhados: geral.diasTrabalhados, mediaPedidosDia: geral.mediaPedidosDia, mediaErrosDia: geral.mediaErrosDia, metaPedidos: cfg.metaPedidos },
      separadores: ranque.concat(demais).map((x) => linhaComparativa(x.chave, x.nome, x, geral, x.chave === '' ? 'sem_separador' : 'separador', { posicao: x.posicao, motivoSemRank: x.motivoSemRank || '' })),
      conferentes: [...porConf.entries()].map(([k, a]) => linhaComparativa(k, k === '' ? 'Conferente não identificado' : (nomeConf.get(k) || k), indicadores(a, cfg, opc), geral, 'conferente')),
      dia: compPeriodo(agruparPlano(noPeriodo, (l) => l.dia), (k) => k),
      semana: compPeriodo(agruparPlano(noPeriodo, (l) => semanaDe(l.dia)), (k) => k),
      mes: compPeriodo(agruparPlano(noPeriodo, (l) => mesDe(l.dia)), (k) => k)
    };
    return {
      definicao: 'universo_sc9', comparativo, periodo: { de, ate }, filtros: { armazem: filtro.armazem, sk: filtro.sk, conferente: f.conferente || '', ignorarBaixa: opc.ignorarBaixa },
      config: { diaBaixaAmostra: DIA_BAIXA_AMOSTRA, metaPedidos: cfg.metaPedidos, metaLinhas: cfg.metaLinhas, metaPecasPorMil: cfg.metaPecasPorMil, faixaAmarela: cfg.faixaAmarela, pesos: cfg.pesos, amostraMinima: cfg.amostraMinima, versao: cfg.versao },
      geral, separadores: ranque.concat(demais), conferentes, tipos: paretoPlano(noPeriodo, 'tipo', 10),
      porDia: periodo(chaveDia), porSemana: periodo(semanaDe), porMes: periodo(mesDe),
      pareto: { produtos: paretoPlano(noPeriodo, 'produto', 10), lotes: paretoPlano(noPeriodo, 'lote', 10) },
      opcoes: {
        separadores: [...nomes.entries()].map(([chave, nome]) => ({ chave, nome: chave === '' ? SEM_SEP.nome : nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
        armazens: [...new Set(uni.entradas.flatMap((e) => e.linhas.map((l) => l.a)).filter(Boolean))].sort(),
        conferentes: [...nomeConf.entries()].filter(([k]) => k !== '').map(([usuario, nome]) => ({ usuario, nome })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      },
      pedidosComErroTotal: geral.pedidosComErro
    };
  }

  return {
    TIPOS, TIPO_NOME, LIMITES, DIA_BAIXA_AMOSTRA, CONFIG_PADRAO, METAS_VERSAO, PERIODO_CURTO_DIAS, SEM_SEP, FUSO,
    texto, normalizarPedido, chavePessoa, nomePessoa, diaSP, somaDias, semanaDe, mesDe, diasEntre, DIA_RE,
    normalizarConfig, validarConfig,
    montarPedido, validarErrosDaLinha, validarMarcacoes, montarRegistro, efetivo, validarAjuste,
    wilson, agrupar, indicadores, pedidosBloqueados, baseConferidos, universoConferidos, linhasDoUniverso, agruparPlano, montarPainelConferidos, leituraDe, avisoSemSeparador, numeroBr, COLUNAS_ABS, cabecalhoCsvComparativo, linhaCsvComparativo, cabecalhoCsvDiaADia, linhasCsvDiaADia, ordenarComparativo, intervaloTexto, baseSeparados, contarSeparados, cobertura, pareto, tendenciaDe, recortar, montarPainel, listaComErro, resumoErroDoPedido
  };
});
