/* Distribuição de pedidos por separador: NÚCLEO (funções puras, sem disco, sem rede, sem tela).
 * Usado pelo servidor (distribuicao-servidor.js) e pela página (distribuicao-ui.js). Nada aqui altera o SC9 nem o Protheus:
 * lê a base carregada (snapshot), valida os pedidos bipados, reparte entre os separadores de forma DETERMINÍSTICA e balanceada
 * (mesma entrada, mesma saída; desempate pela ordem de bipagem) e monta a prévia que o líder confere antes de confirmar.
 * Regras de negócio: pedido nunca é dividido; só Cambuci (onde o pick é registrado); bloqueado, já separado, despachado,
 * de outro armazém e já vinculado hoje geram aviso; o que não cabe na capacidade fica em "não alocado", nunca sobrecarrega em silêncio. */
(function (root) {
  'use strict';

  const FUSO = 'America/Sao_Paulo';
  const ARMAZEM = 'Cambuci';
  const MAX_BIPADOS = 500;

  /* ---------- grupos de prioridade ---------- */
  // Ordem padrão de urgência (a que o Arthur falou: Retira 04, Retira 02, Retira 03; depois Brasil e São Paulo). Configurável.
  const GRUPOS = [
    { id: 'retira04', nome: 'Retira 04' }, { id: 'retira02', nome: 'Retira 02' }, { id: 'retira03', nome: 'Retira 03' },
    { id: 'brasil', nome: 'Brasil' }, { id: 'sao_paulo', nome: 'São Paulo' }, { id: 'outros', nome: 'Outras transportadoras' }
  ];
  const GRUPO_IDS = GRUPOS.map((g) => g.id);
  const NOME_GRUPO = Object.fromEntries(GRUPOS.map((g) => [g.id, g.nome]));
  const semAcento = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
  function grupoDe(nome) {
    const n = semAcento(nome);
    const m = /^retira 0?([234])$/.exec(n);
    if (m) return m[1] === '4' ? 'retira04' : m[1] === '2' ? 'retira02' : 'retira03';
    if (n === 'brasil') return 'brasil';
    if (n === 'sao paulo') return 'sao_paulo';
    return 'outros';
  }

  /* ---------- configuração ---------- */
  const CONFIG_PADRAO = {
    // Capacidade por separador, por dia: DUAS restrições separadas (peças e linhas não andam juntas). meta = o que se espera no dia; teto = limite que a distribuição não passa.
    // Valor de partida (só quando ainda não há histórico para calcular): 800 peças, 350 linhas (meta) e 400 linhas (teto). Com histórico, o padrão é a média do top 3 (ver produtividade()).
    capacidade: { pecas: 800, pecasTeto: 880, linhasMeta: 350, linhasTeto: 400, origem: 'inicial' },
    porSeparador: {},                                              // { "Nome": { pecas, linhasMeta, linhasTeto } }
    // Corte = horário até o qual o pedido do grupo precisa estar pronto (separado e conferido). Regra da liderança: Retira 02, 03 e 04 saem às 16:00; Brasil e São Paulo, às 18:00;
    // os demais grupos ('' = sem corte) não têm urgência por horário e entram na ordem normal de prioridade. O administrador edita hora ou "sem corte" por grupo.
    cortes: { retira04: '16:00', retira02: '16:00', retira03: '16:00', brasil: '18:00', sao_paulo: '18:00', outros: '' },
    ordemGrupos: GRUPO_IDS.slice(),
    pesoPecas: 0.5,      // peso das peças (o restante é das linhas) na carga relativa
    pesoGrupo: 0.6,      // quanto o equilíbrio por grupo pesa na escolha do separador
    janelaDias: 30,      // janela (dias úteis) do histórico usado para o padrão de capacidade
    extras: [],          // separadores cadastrados à mão (quem ainda não tem produção na base)
    ocultos: []          // separadores que o líder tirou da lista
  };
  // Padrões das versões anteriores: versão 1 = 16:00 para todos os grupos com corte; versão 2 (#179) = 18:00 para todos. Config gravada com EXATAMENTE um destes conjuntos, de uma versão
  // anterior à atual e sem nenhuma alteração de corte no histórico, nunca foi editada de propósito: passa ao padrão atual. Qualquer outro valor gravado, ou qualquer alteração de corte
  // registrada no histórico de alterações, é escolha do administrador e é mantido (nunca se sobrescreve o que ele definiu).
  const CORTES_VERSAO = 3;
  const CORTES_V1 = { retira04: '16:00', retira02: '16:00', retira03: '16:00', brasil: '16:00', sao_paulo: '16:00', outros: '' };
  const CORTES_V2 = { retira04: '18:00', retira02: '18:00', retira03: '18:00', brasil: '18:00', sao_paulo: '18:00', outros: '' };
  const num = (v, min, max, padrao) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao; };
  const nomeLimpo = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const horaOk = (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? String(v) : null);
  function capacidadeValida(c, base) {
    const b = base || CONFIG_PADRAO.capacidade, o = c && typeof c === 'object' ? c : {};
    const pecas = Math.round(num(o.pecas, 1, 20000, b.pecas));
    const pecasTeto = Math.max(pecas, Math.round(num(o.pecasTeto, 1, 40000, o.pecas != null ? Math.ceil(pecas * 1.1) : b.pecasTeto)));
    const linhasMeta = Math.round(num(o.linhasMeta, 1, 5000, b.linhasMeta));
    const linhasTeto = Math.max(linhasMeta, Math.round(num(o.linhasTeto, 1, 5000, o.linhasMeta != null && o.linhasTeto == null ? Math.ceil(linhasMeta * 1.1) : b.linhasTeto)));
    const origem = ['inicial', 'historico', 'manual'].includes(o.origem) ? o.origem : (b.origem || 'inicial');
    return { pecas, pecasTeto, linhasMeta, linhasTeto, origem };
  }
  function normalizarConfig(bruto) {
    const b = bruto && typeof bruto === 'object' ? bruto : {};
    const capacidade = capacidadeValida(b.capacidade, CONFIG_PADRAO.capacidade);
    const porSeparador = {};
    for (const [k, v] of Object.entries(b.porSeparador && typeof b.porSeparador === 'object' ? b.porSeparador : {}).slice(0, 200)) { const n = nomeLimpo(k); if (n) porSeparador[n] = capacidadeValida(v, capacidade); }
    const cortes = {};
    const gravados = b.cortes && typeof b.cortes === 'object' ? b.cortes : {};
    const ver = Number(b.cortesVersao) || 0;
    const iguais = (L) => GRUPO_IDS.every((g) => (Object.prototype.hasOwnProperty.call(gravados, g) ? gravados[g] : L[g]) === L[g]);
    const editouCortes = Array.isArray(b.alteracoes) && b.alteracoes.some((a) => a && /corte/i.test(String(a.texto || '')));
    const eraPadraoAntigo = ver < CORTES_VERSAO && !editouCortes && ((ver < 2 && iguais(CORTES_V1)) || iguais(CORTES_V2));
    for (const g of GRUPO_IDS) { const c = !eraPadraoAntigo && Object.prototype.hasOwnProperty.call(gravados, g) ? gravados[g] : CONFIG_PADRAO.cortes[g]; cortes[g] = c === '' || c == null ? '' : (horaOk(c) || CONFIG_PADRAO.cortes[g]); }
    let ordem = Array.isArray(b.ordemGrupos) ? b.ordemGrupos.filter((g, i, a) => GRUPO_IDS.includes(g) && a.indexOf(g) === i) : [];
    for (const g of GRUPO_IDS) if (!ordem.includes(g)) ordem.push(g);
    const lista = (v) => (Array.isArray(v) ? v : []).map(nomeLimpo).filter((x, i, a) => x && a.indexOf(x) === i).slice(0, 200);
    return {
      capacidade, porSeparador, cortes, cortesVersao: CORTES_VERSAO, ordemGrupos: ordem,
      pesoPecas: num(b.pesoPecas, 0, 1, CONFIG_PADRAO.pesoPecas), pesoGrupo: num(b.pesoGrupo, 0, 3, CONFIG_PADRAO.pesoGrupo),
      janelaDias: Math.round(num(b.janelaDias, 5, 120, CONFIG_PADRAO.janelaDias)), extras: lista(b.extras), ocultos: lista(b.ocultos),
      versao: Math.max(0, Math.floor(Number(b.versao) || 0)), atualizadoEm: String(b.atualizadoEm || '').slice(0, 30), atualizadoPor: String(b.atualizadoPor || '').slice(0, 60)
    };
  }
  const capacidadeDe = (cfg, nome) => (cfg.porSeparador && cfg.porSeparador[nome]) || cfg.capacidade;

  /* ---------- datas ---------- */
  let FMT = null;
  function relogio(data) {
    const d = data instanceof Date ? data : new Date(data);
    if (Number.isNaN(d.getTime())) return null;
    if (!FMT) FMT = new Intl.DateTimeFormat('en-CA', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });
    const p = {}; for (const x of FMT.formatToParts(d)) p[x.type] = x.value;
    return { dia: p.year + '-' + p.month + '-' + p.day, min: Number(p.hour) * 60 + Number(p.minute), util: !['Sat', 'Sun'].includes(p.weekday) };
  }
  const diaDe = (v) => { const r = v ? relogio(v) : null; return r ? r.dia : ''; };
  const iso = (v) => { if (!v) return ''; const d = v instanceof Date ? v : new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toISOString(); };
  const minutosDoCorte = (hhmm) => { const m = /^(\d{2}):(\d{2})$/.exec(String(hhmm || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const hhmm = (min) => { const m = Math.max(0, Math.round(min)); return String(Math.floor(m / 60) % 24).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };

  /* ---------- pedidos bipados ---------- */
  // Mesma regra do servidor e do rastreio: só dígitos, sem zeros à esquerda, de 4 a 10 dígitos.
  function normalizarPedido(x) {
    const d = String(x == null ? '' : x).trim().replace(/\.0+$/, '').replace(/\D/g, '').replace(/^0+/, '');
    return d.length >= 4 && d.length <= 10 ? d : '';
  }
  // Aceita um número (bipe) ou vários colados (linhas, espaços, vírgulas, ponto e vírgula). Mantém a ORDEM e ignora repetidos.
  function extrairPedidos(texto, max) {
    const limite = max || MAX_BIPADOS;
    const partes = String(texto == null ? '' : texto).split(/[\s,;]+/).filter(Boolean).slice(0, limite * 2);
    const pedidos = [], invalidos = [], repetidos = [], vistos = new Set();
    for (const p of partes) {
      const n = normalizarPedido(p);
      if (!n) { if (invalidos.length < 20) invalidos.push(p.slice(0, 30)); continue; }
      if (vistos.has(n)) { repetidos.push(n); continue; }
      vistos.add(n); if (pedidos.length < limite) pedidos.push(n);
    }
    return { pedidos, invalidos, repetidos };
  }

  /* ---------- leitura da base (snapshot) ---------- */
  const mapaDe = (v) => (!v ? new Map() : v instanceof Map ? v : Array.isArray(v) ? new Map(v) : new Map(Object.entries(v)));
  const cacheIdx = new WeakMap();
  // Índice por pedido (feito uma vez por base carregada): linhas do SC9, bloqueios, código da transportadora e despacho.
  function indexar(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return { porPedido: new Map(), bloqueios: new Map(), sc5: new Map(), entrega: new Map(), savedAt: '' };
    let idx = cacheIdx.get(snapshot);
    if (idx) return idx;
    const porPedido = new Map();
    for (const o of snapshot.orders || []) { const k = normalizarPedido(o && o.pedido); if (!k) continue; if (!porPedido.has(k)) porPedido.set(k, []); porPedido.get(k).push(o); }
    const bloqueios = new Map();
    for (const [k, v] of mapaDe(snapshot.bloqueioPorPedido)) { const n = normalizarPedido(k); if (n && v && typeof v === 'object') bloqueios.set(n, v); }
    const sc5 = new Map(); for (const [k, v] of mapaDe(snapshot.sc5PorPedido)) { const n = normalizarPedido(k); if (n) sc5.set(n, String(v).replace(/\.0$/, '')); }
    const entrega = new Map(); for (const [k, v] of mapaDe(snapshot.entregaInfo)) { const n = normalizarPedido(k); if (n) entrega.set(n, v); }
    idx = { porPedido, bloqueios, sc5, entrega, savedAt: iso(snapshot.savedAt) };
    cacheIdx.set(snapshot, idx);
    return idx;
  }
  const maiorIso = (l) => l.filter(Boolean).sort().slice(-1)[0] || '';
  const menorIso = (l) => l.filter(Boolean).sort()[0] || '';
  const textoCurto = (v, max) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 80);
  const sepValido = (v) => { const t = textoCurto(v, 60); return t && t !== '0' ? t : ''; };

  function bloqueioDe(idx, ped) {
    const v = idx.bloqueios.get(ped);
    if (!v) return null;
    const cods = (l) => (Array.isArray(l) ? l : []).map((x) => textoCurto(x, 6)).filter(Boolean).slice(0, 5);
    const credito = cods(v.c), estoque = cods(v.e);
    if (!credito.length && !estoque.length) return null;
    const motivo = credito.length && estoque.length ? 'crédito e estoque' : credito.length ? 'crédito' : 'estoque';
    return { credito, estoque, linhas: Math.max(0, Math.floor(Number(v.n) || 0)), motivo };
  }

  /* Descreve UM pedido a partir da base. ctx: { nomeTransportadora(codigo) }. Só Cambuci entra nas peças/linhas. */
  function descrever(idx, ped, ctx) {
    const c = ctx || {};
    const todas = idx.porPedido.get(ped) || [];
    const cam = todas.filter((o) => textoCurto(o.armazem, 20) === ARMAZEM);
    const base = { pedido: ped, achado: todas.length > 0, bloqueio: bloqueioDe(idx, ped), armazens: [...new Set(todas.map((o) => textoCurto(o.armazem, 20)).filter(Boolean))], cambuci: cam.length > 0 };
    if (!todas.length) return Object.assign(base, { pecas: 0, linhas: 0, grupo: 'outros', transportadora: '', cliente: '', etapa: '' });
    const linhasDe = cam.length ? cam : todas;
    const codigo = idx.sc5.has(ped) ? idx.sc5.get(ped) : (linhasDe.find((o) => o.transportadora != null && o.transportadora !== '') || {}).transportadora;
    let transportadora = '';
    if (codigo != null && codigo !== '') { const t = String(codigo).trim(); transportadora = textoCurto(/^\d+(\.0+)?$/.test(t) && typeof c.nomeTransportadora === 'function' ? (c.nomeTransportadora(t) || t) : t, 40); } // código numérico do SC5 vira nome; texto do SC9 fica como está
    const pecas = Math.round(linhasDe.reduce((s, o) => s + (Number(o.qt) || 0), 0) * 100) / 100;
    const linhas = Math.max(1, linhasDe.reduce((s, o) => s + (Number(o.itens) || 0), 0));
    const pickEnd = linhasDe.every((o) => iso(o.pickEnd)) ? maiorIso(linhasDe.map((o) => iso(o.pickEnd))) : '';
    const confEnd = linhasDe.every((o) => iso(o.confEnd)) ? maiorIso(linhasDe.map((o) => iso(o.confEnd))) : '';
    const pickStart = menorIso(linhasDe.map((o) => iso(o.pickStart)));
    const despachado = todas.every((o) => o.status === 'Enviado') || idx.entrega.has(ped);
    const saidaEm = iso(c.saidaEm);
    const etapa = despachado ? 'despachado' : saidaEm ? 'na_expedicao' : confEnd ? 'conferido' : pickEnd ? 'separado' : pickStart ? 'em_separacao' : 'a_separar';
    const sepNomes = [...new Set(linhasDe.map((o) => sepValido(o.separador)).filter(Boolean))];
    return Object.assign(base, {
      cliente: textoCurto((linhasDe.find((o) => o.nome) || {}).nome, 60), transportadora, grupo: grupoDe(transportadora), pecas, linhas,
      liberadoEm: menorIso(linhasDe.map((o) => iso(o.dtLiberacaoHora) || iso(o.dt))), pickStart, pickEnd, confEnd, nf: textoCurto((linhasDe.find((o) => o.nf) || {}).nf, 20),
      despachado, saidaEm, etapa, separadorSc9: sepNomes.join(', ').slice(0, 80), soCambuci: todas.every((o) => textoCurto(o.armazem, 20) === ARMAZEM)
    });
  }

  const ETAPA_TEXTO = { a_separar: 'A separar', em_separacao: 'Em separação', separado: 'Separado', conferido: 'Conferido', na_expedicao: 'Na expedição', despachado: 'Despachado' };

  /* Valida um pedido bipado. vinculo = o vínculo de hoje (ou null); marcas = { forcar, reatribuir }.
   * Devolve { status, avisos[], distribuivel, ... }. status = o impedimento principal (ordem de gravidade). */
  function avaliar(d, vinculo, marcas) {
    const m = marcas || {};
    const avisos = [];
    const problemas = [];
    if (!d.achado && !d.bloqueio) {
      problemas.push('nao_encontrado');
      avisos.push({ nivel: 'erro', texto: 'Pedido não encontrado na base do SC9 carregada: ainda não foi liberado ou a base está desatualizada.' });
    } else if (!d.achado && d.bloqueio) {
      problemas.push('bloqueado');
      avisos.push({ nivel: 'erro', texto: 'Pedido bloqueado por ' + d.bloqueio.motivo + ' no Protheus. Não é distribuído até o desbloqueio.' });
    } else {
      if (!d.cambuci) { problemas.push('outro_armazem'); avisos.push({ nivel: 'erro', texto: 'Pedido de outro armazém (' + d.armazens.join(', ') + '): a separação deste painel é só de Cambuci.' }); }
      if (d.bloqueio) { problemas.push('bloqueado'); avisos.push({ nivel: 'erro', texto: 'Pedido com linha bloqueada por ' + d.bloqueio.motivo + ' no Protheus (' + (d.bloqueio.linhas || '?') + ' linha(s)). Não é distribuído até o desbloqueio.' }); }
      if (d.despachado) { problemas.push('despachado'); avisos.push({ nivel: 'aviso', texto: 'Pedido já despachado.' + (m.forcar ? ' Incluído por decisão do líder.' : ' Marque "incluir mesmo assim" se for necessário.') }); }
      else if (d.pickEnd) { problemas.push('ja_separado'); avisos.push({ nivel: 'aviso', texto: 'Pedido já separado' + (d.separadorSc9 ? ' (SC9: ' + d.separadorSc9 + ')' : '') + '.' + (m.forcar ? ' Incluído por decisão do líder.' : ' Marque "incluir mesmo assim" se for necessário.') }); }
      else if (d.pickStart) avisos.push({ nivel: 'info', texto: 'Separação já iniciada no SC9' + (d.separadorSc9 ? ' por ' + d.separadorSc9 : '') + '.' });
      if (d.cambuci && !d.soCambuci) avisos.push({ nivel: 'info', texto: 'O pedido também tem linhas em outro armazém; só as de Cambuci entram na conta.' });
    }
    if (vinculo) { problemas.push('ja_vinculado'); avisos.push({ nivel: 'aviso', texto: 'Já vinculado ' + (m.quando || 'hoje') + ' a ' + vinculo.sep.nome + (vinculo.em ? ' às ' + hhmm(relogio(vinculo.em) ? relogio(vinculo.em).min : 0) : '') + '.' + (m.reatribuir ? ' Será reatribuído.' : ' Marque "reatribuir" para trocar de separador.') }); }
    const duros = ['nao_encontrado', 'outro_armazem', 'bloqueado'];
    const moles = problemas.filter((p) => !duros.includes(p));
    const ordemP = ['nao_encontrado', 'outro_armazem', 'bloqueado', 'despachado', 'ja_separado', 'ja_vinculado'];
    const status = problemas.slice().sort((a, b) => ordemP.indexOf(a) - ordemP.indexOf(b))[0] || 'ok';
    const resolvido = (p) => (p === 'ja_vinculado' ? Boolean(m.reatribuir) : Boolean(m.forcar));
    const distribuivel = !problemas.some((p) => duros.includes(p)) && moles.every(resolvido);
    return { status, avisos, distribuivel, problemas };
  }

  /* ---------- corte e peso ---------- */
  const corteDoGrupo = (cfg, grupo) => { const c = cfg.cortes && cfg.cortes[grupo]; return c ? minutosDoCorte(c) : null; };
  const pesoPadrao = (cfg, pecas, linhas) => cfg.pesoPecas * (pecas / cfg.capacidade.pecas) + (1 - cfg.pesoPecas) * (linhas / cfg.capacidade.linhasMeta);

  /* ---------- distribuição ---------- */
  // pedidos: [{ pedido, pecas, linhas, grupo, ordem, cliente? }]   separadores: [{ id, nome, capacidade:{pecas,linhasMeta,linhasTeto}, carga:{pecas,linhas,pedidos,porGrupo:{g:{pecas,linhas}}}, ritmo? }]
  // Devolve { atribuicao: { pedido: sepId }, naoAlocados: [{pedido, motivo}] }. Determinístico: sem aleatoriedade; empates resolvidos por nome e id.
  function repartir(pedidos, separadores, cfg) {
    const a = cfg.pesoPecas, y = cfg.pesoGrupo;
    const rank = (g) => { const i = cfg.ordemGrupos.indexOf(g); return i < 0 ? 99 : i; };
    const corte = (g) => { const c = corteDoGrupo(cfg, g); return c == null ? 99999 : c; };
    const fila = pedidos.slice().sort((p, q) => corte(p.grupo) - corte(q.grupo) || rank(p.grupo) - rank(q.grupo) || pesoPadrao(cfg, q.pecas, q.linhas) - pesoPadrao(cfg, p.pecas, p.linhas) || p.ordem - q.ordem);
    const seps = separadores.slice().sort((s, t) => String(s.nome).localeCompare(String(t.nome), 'pt-BR') || String(s.id).localeCompare(String(t.id))).map((s) => ({
      s, pecas: Number(s.carga.pecas) || 0, linhas: Number(s.carga.linhas) || 0, n: Number(s.carga.pedidos) || 0,
      grupo: Object.fromEntries(Object.entries(s.carga.porGrupo || {}).map(([g, v]) => [g, { pecas: Number(v.pecas) || 0, linhas: Number(v.linhas) || 0 }]))
    }));
    const maiorPecas = Math.max(0, ...seps.map((x) => x.s.capacidade.pecasTeto)), maiorTeto = Math.max(0, ...seps.map((x) => x.s.capacidade.linhasTeto));
    const atribuicao = {}, naoAlocados = [];
    for (const p of fila) {
      let melhor = null, melhorScore = Infinity;
      for (const x of seps) {
        const cap = x.s.capacidade, pecas = x.pecas + p.pecas, linhas = x.linhas + p.linhas;
        if (pecas > cap.pecasTeto + 1e-9 || linhas > cap.linhasTeto) continue;
        const g = x.grupo[p.grupo] || { pecas: 0, linhas: 0 };
        const total = a * pecas / cap.pecas + (1 - a) * linhas / cap.linhasMeta;
        const doGrupo = a * (g.pecas + p.pecas) / cap.pecas + (1 - a) * (g.linhas + p.linhas) / cap.linhasMeta;
        const score = total + y * doGrupo;
        if (score < melhorScore - 1e-12 || (Math.abs(score - melhorScore) <= 1e-12 && melhor && x.n < melhor.n)) { melhor = x; melhorScore = score; }
      }
      if (!melhor) {
        const gigante = p.pecas > maiorPecas || p.linhas > maiorTeto;
        naoAlocados.push({ pedido: p.pedido, motivo: gigante ? 'maior_que_capacidade' : 'sem_capacidade' });
        continue;
      }
      atribuicao[p.pedido] = melhor.s.id;
      melhor.pecas += p.pecas; melhor.linhas += p.linhas; melhor.n += 1;
      const g = melhor.grupo[p.grupo] || (melhor.grupo[p.grupo] = { pecas: 0, linhas: 0 }); g.pecas += p.pecas; g.linhas += p.linhas;
    }
    return { atribuicao, naoAlocados };
  }

  const MOTIVO_TEXTO = {
    maior_que_capacidade: 'Maior que a capacidade diária de qualquer separador selecionado',
    sem_capacidade: 'Excede a capacidade restante dos separadores selecionados',
    sem_separador: 'Nenhum separador selecionado'
  };
  const r1 = (n) => Math.round(n * 10) / 10;
  const pct = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

  /* Monta a prévia a partir de uma atribuição (feita pelo algoritmo ou ajustada à mão). Também recalcula depois de mover um pedido.
   * entrada: { pedidos, separadores, cfg, agoraIso }   atribuicao: { pedido: sepId | null }   naoAlocados: { pedido: motivo } */
  function montarPlano(entrada, atribuicao, motivos) {
    const cfg = entrada.cfg, agora = entrada.agoraIso ? new Date(entrada.agoraIso) : new Date(), rel = relogio(agora);
    const porPedido = new Map(entrada.pedidos.map((p) => [p.pedido, p]));
    const linhasSep = entrada.separadores.map((s) => ({
      id: s.id, nome: s.nome, capacidade: s.capacidade, ritmo: s.ritmo || null, previa: { pecas: Number(s.carga.pecas) || 0, linhas: Number(s.carga.linhas) || 0, pedidos: Number(s.carga.pedidos) || 0 }, pedidos: []
    }));
    const porId = new Map(linhasSep.map((s) => [s.id, s]));
    const naoAlocados = [];
    for (const p of entrada.pedidos.slice().sort((x, y) => x.ordem - y.ordem)) {
      const sid = atribuicao[p.pedido];
      if (sid && porId.has(sid)) porId.get(sid).pedidos.push(p);
      else naoAlocados.push({ pedido: p.pedido, cliente: p.cliente || '', grupo: p.grupo, pecas: p.pecas, linhas: p.linhas, corte: cfg.cortes[p.grupo] || '', motivo: (motivos && motivos[p.pedido]) || 'sem_separador' });
    }
    const cortes = (g) => corteDoGrupo(cfg, g);
    const rank = (g) => { const i = cfg.ordemGrupos.indexOf(g); return i < 0 ? 99 : i; };
    const avisos = [];
    for (const s of linhasSep) {
      s.pedidos.sort((p, q) => (cortes(p.grupo) == null ? 99999 : cortes(p.grupo)) - (cortes(q.grupo) == null ? 99999 : cortes(q.grupo)) || rank(p.grupo) - rank(q.grupo) || p.ordem - q.ordem);
      const novas = { pecas: 0, linhas: 0 }, porGrupo = {};
      for (const p of s.pedidos) { novas.pecas += p.pecas; novas.linhas += p.linhas; const g = porGrupo[p.grupo] || (porGrupo[p.grupo] = { pedidos: 0, pecas: 0, linhas: 0 }); g.pedidos++; g.pecas += p.pecas; g.linhas += p.linhas; }
      s.novas = { pecas: r1(novas.pecas), linhas: novas.linhas, pedidos: s.pedidos.length }; s.porGrupo = porGrupo;
      s.total = { pecas: r1(s.previa.pecas + novas.pecas), linhas: s.previa.linhas + novas.linhas, pedidos: s.previa.pedidos + s.pedidos.length };
      s.pctPecas = pct(s.total.pecas, s.capacidade.pecas); s.pctLinhas = pct(s.total.linhas, s.capacidade.linhasMeta);
      s.pct = Math.max(s.pctPecas, s.pctLinhas);
      s.cargaRel = Math.round(cfg.pesoPecas * s.pctPecas + (1 - cfg.pesoPecas) * s.pctLinhas); // o que o algoritmo equilibra: peças e linhas juntas, pelo peso da configuração
      s.acimaDaMeta = s.total.linhas > s.capacidade.linhasMeta || s.total.pecas > s.capacidade.pecas;
      s.estouro = s.total.pecas > s.capacidade.pecasTeto || s.total.linhas > s.capacidade.linhasTeto;
      // horário estimado: só com ritmo real (peças ou linhas por hora, do histórico); sem ritmo, só o percentual da capacidade
      s.estimativa = null;
      const rt = s.ritmo;
      if (rt && (rt.pecasHora > 0 || rt.linhasHora > 0) && rel && rel.util) {
        let cumP = s.previa.pecas, cumL = s.previa.linhas, risco = 0, fim = rel.min;
        for (const p of s.pedidos) {
          cumP += p.pecas; cumL += p.linhas;
          const h = Math.max(rt.pecasHora > 0 ? cumP / rt.pecasHora : 0, rt.linhasHora > 0 ? cumL / rt.linhasHora : 0);
          fim = rel.min + h * 60;
          const c = cortes(p.grupo);
          if (c != null && fim > c) risco++;
        }
        const h0 = Math.max(rt.pecasHora > 0 ? s.previa.pecas / rt.pecasHora : 0, rt.linhasHora > 0 ? s.previa.linhas / rt.linhasHora : 0);
        s.estimativa = { terminoMin: s.pedidos.length || s.previa.pecas ? Math.round(fim === rel.min ? rel.min + h0 * 60 : fim) : null, termino: s.pedidos.length ? hhmm(fim) : '', pedidosAposCorte: risco };
        if (risco) avisos.push({ nivel: 'aviso', texto: s.nome + ': pelo ritmo médio, ' + risco + (risco === 1 ? ' pedido pode' : ' pedidos podem') + ' terminar depois do corte.' });
      }
      if (s.estouro) avisos.push({ nivel: 'erro', texto: s.nome + ' ficou acima da capacidade (' + s.total.pecas + ' peças e ' + s.total.linhas + ' linhas, para ' + s.capacidade.pecasTeto + ' peças e ' + s.capacidade.linhasTeto + ' linhas no máximo). Mova pedidos ou aumente a capacidade.' });
      else if (s.acimaDaMeta) avisos.push({ nivel: 'aviso', texto: s.nome + ' ficou acima da meta do dia (' + s.capacidade.pecas + ' peças e ' + s.capacidade.linhasMeta + ' linhas), dentro do limite (' + s.capacidade.pecasTeto + ' peças e ' + s.capacidade.linhasTeto + ' linhas).' });
    }
    const totNao = naoAlocados.reduce((t, p) => { t.pecas += p.pecas; t.linhas += p.linhas; return t; }, { pecas: 0, linhas: 0 });
    const alocados = linhasSep.reduce((t, s) => t + s.pedidos.length, 0);
    let sugestao = null;
    if (naoAlocados.length) {
      const frac = Math.max(totNao.pecas / cfg.capacidade.pecas, totNao.linhas / cfg.capacidade.linhasMeta);
      const falta = Math.max(1, Math.ceil(frac - 1e-9));
      const gigantes = naoAlocados.filter((p) => p.motivo === 'maior_que_capacidade').length;
      sugestao = 'Não coube: ' + naoAlocados.length + (naoAlocados.length === 1 ? ' pedido' : ' pedidos') + ' (' + r1(totNao.pecas) + ' peças, ' + totNao.linhas + ' linhas). '
        + (gigantes ? gigantes + (gigantes === 1 ? ' pedido é maior' : ' pedidos são maiores') + ' que a capacidade de um separador: decida se divide a separação à mão. ' : '')
        + 'Faltam cerca de ' + falta + (falta === 1 ? ' separador' : ' separadores') + ' neste dia; ou transfira esses pedidos para o próximo dia útil.';
      avisos.unshift({ nivel: 'erro', texto: naoAlocados.length + (naoAlocados.length === 1 ? ' pedido ficou' : ' pedidos ficaram') + ' sem separador por excederem a capacidade. ' + sugestao });
    }
    const porGrupoTotal = {};
    for (const p of entrada.pedidos) { const g = porGrupoTotal[p.grupo] || (porGrupoTotal[p.grupo] = { pedidos: 0, pecas: 0, linhas: 0 }); g.pedidos++; g.pecas += p.pecas; g.linhas += p.linhas; }
    return {
      geradoEm: agora.toISOString(), separadores: linhasSep, naoAlocados, sugestao, avisos,
      totais: { pedidos: entrada.pedidos.length, alocados, naoAlocados: naoAlocados.length, pecas: r1(entrada.pedidos.reduce((t, p) => t + p.pecas, 0)), linhas: entrada.pedidos.reduce((t, p) => t + p.linhas, 0), porGrupo: porGrupoTotal },
      equilibrio: equilibrio(linhasSep),
      atribuicao: Object.assign({}, atribuicao)
    };
  }
  // Quão desigual ficou a carga (0 = igual): diferença entre o mais e o menos carregado, em pontos percentuais da capacidade.
  function equilibrio(seps) {
    if (seps.length < 2) return { diferenca: 0, maior: seps[0] ? seps[0].cargaRel : 0, menor: seps[0] ? seps[0].cargaRel : 0 };
    const p = seps.map((s) => s.cargaRel);
    return { diferenca: Math.max(...p) - Math.min(...p), maior: Math.max(...p), menor: Math.min(...p) };
  }

  /* Distribuição completa (prévia). pedidos: já validados/distribuíveis, na ordem de bipagem. */
  function distribuir(entrada) {
    const pedidos = entrada.pedidos.map((p, i) => Object.assign({}, p, { ordem: Number.isFinite(p.ordem) ? p.ordem : i }));
    const ent = Object.assign({}, entrada, { pedidos });
    if (!entrada.separadores.length) {
      const m = {}; for (const p of pedidos) m[p.pedido] = 'sem_separador';
      return { entrada: ent, plano: montarPlano(ent, {}, m) };
    }
    const r = repartir(pedidos, entrada.separadores, entrada.cfg);
    const m = {}; for (const n of r.naoAlocados) m[n.pedido] = n.motivo;
    return { entrada: ent, plano: montarPlano(ent, r.atribuicao, m) };
  }
  // Move um pedido (ajuste manual do líder) e recalcula. paraId vazio/nulo = tira do separador (fica em "não alocado").
  function mover(entrada, plano, pedido, paraId) {
    const at = Object.assign({}, plano.atribuicao);
    if (paraId) at[pedido] = paraId; else delete at[pedido];
    const m = {}; for (const n of plano.naoAlocados) m[n.pedido] = n.motivo;
    if (paraId) delete m[pedido]; else m[pedido] = 'sem_separador';
    return montarPlano(entrada, at, m);
  }

  /* ---------- carga já vinculada hoje ---------- */
  // vinculos: { pedido: { sep: {id,nome}, pecas, linhas, grupo } } -> { sepId: { pecas, linhas, pedidos, porGrupo } }
  function cargaPorSeparador(vinculos, ignorar) {
    const r = {}, sair = ignorar instanceof Set ? ignorar : new Set(ignorar || []);
    for (const [ped, v] of Object.entries(vinculos || {})) {
      if (!v || !v.sep || sair.has(ped)) continue;
      const c = r[v.sep.id] || (r[v.sep.id] = { pecas: 0, linhas: 0, pedidos: 0, porGrupo: {} });
      c.pecas += Number(v.pecas) || 0; c.linhas += Number(v.linhas) || 0; c.pedidos++;
      const g = c.porGrupo[v.grupo || 'outros'] || (c.porGrupo[v.grupo || 'outros'] = { pecas: 0, linhas: 0 });
      g.pecas += Number(v.pecas) || 0; g.linhas += Number(v.linhas) || 0;
    }
    return r;
  }
  const idDoSeparador = (nome) => semAcento(nome).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'sem-nome';

  /* ---------- produtividade real (histórico do SC9) ---------- */
  const mediana = (l) => { if (!l.length) return 0; const s = l.slice().sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const percentil = (l, p) => { if (!l.length) return 0; const s = l.slice().sort((a, b) => a - b); const i = (s.length - 1) * p, lo = Math.floor(i), hi = Math.ceil(i); return s[lo] + (s[hi] - s[lo]) * (i - lo); };
  const media = (l) => (l.length ? l.reduce((t, x) => t + x, 0) / l.length : 0);
  const somaDias = (dia, n) => { const d = new Date(dia + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const ehUtil = (dia) => { const w = new Date(dia + 'T12:00:00Z').getUTCDay(); return w !== 0 && w !== 6; };
  // dia útil (segunda a sexta) que está `n` dias úteis antes de `dia` (feriados não são conhecidos: dia sem produção simplesmente não conta)
  function diaUtilAntes(dia, n) { let d = dia, k = 0; while (k < n) { d = somaDias(d, -1); if (ehUtil(d)) k++; } return d; }
  /* ---------- programar para outro dia ---------- */
  // Próximo dia útil depois de `dia` (segunda a sexta; feriados ainda não são conhecidos: o líder pode escolher qualquer data). Sexta, sábado e domingo levam para a segunda.
  function proximoDiaUtil(dia) { let d = somaDias(dia, 1); while (!ehUtil(d)) d = somaDias(d, 1); return d; }
  const diaValido = (v) => { const t = String(v == null ? '' : v); return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(new Date(t + 'T12:00:00Z').getTime()) && new Date(t + 'T12:00:00Z').toISOString().slice(0, 10) === t; };
  const MAX_DIAS_A_FRENTE = 60;          // a programação aceita qualquer data de hoje até 60 dias à frente
  const INICIO_DIA_PROGRAMADO = '08:00'; // o término estimado de um dia futuro parte do início do expediente
  const inicioDoDia = (dia) => new Date(dia + 'T' + INICIO_DIA_PROGRAMADO + ':00-03:00').toISOString(); // Brasília não tem horário de verão desde 2019
  // Data de trabalho de um vínculo: a gravada ou, nos vínculos antigos (sem o campo), o dia do arquivo em que está = o dia do bipe.
  const dataTrabalhoDe = (v, diaArquivo) => (v && diaValido(v.dataTrabalho) ? v.dataTrabalho : diaArquivo || diaDe(v && v.em));
  const foiProgramado = (v, diaArquivo) => Boolean(v && (v.programado === true || (diaValido(v.dataTrabalho) && diaDe(v.em) && diaDe(v.em) < v.dataTrabalho) || (!v.dataTrabalho && diaArquivo && diaDe(v.em) && diaDe(v.em) < diaArquivo)));
  const MIN_DIAS_RANKING = 3;   // quem trabalhou menos dias que isso aparece no quadro, mas não entra no top 3 (amostra pequena engana)
  const TETO_FOLGA = 0.10;      // teto do dia = padrão + 10%
  const cacheProd = new WeakMap();
  /* Lê as linhas (items) do SC9: dia em que o pick terminou (pickEnd), separador, peças (qt). Só armazém do pick (Cambuci), só DIAS ÚTEIS COM PRODUÇÃO
   * e só dias COMPLETOS (antes de hoje), dentro da janela de `dias` dias úteis (padrão 30). Linha = uma linha de item do SC9 (como no painel Separadores).
   * Por separador: dias trabalhados, média diária de peças e de linhas (a MÉDIA dos dias trabalhados é o critério do ranking), mediana, P75 e melhor dia.
   * PADRÃO de capacidade = média, entre os 3 que mais separam, da média diária de cada um. Peças e linhas não andam juntas (um separa muitas peças por linha, outro
   * muitas linhas), então são DUAS restrições e há um top 3 para cada métrica. Teto = padrão + 10%. */
  function produtividade(snapshot, opcoes) {
    const o = opcoes || {}, agora = o.agora instanceof Date ? o.agora : new Date(), dias = Math.min(120, Math.max(5, Math.floor(Number(o.dias)) || 30)), hoje = diaDe(agora);
    const armazem = o.armazem || ARMAZEM;
    if (snapshot && typeof snapshot === 'object') { const c = cacheProd.get(snapshot); if (c && c.chave === hoje + '|' + dias + '|' + armazem) return c.r; }
    const limiteDia = diaUtilAntes(hoje, dias);
    const porSepDia = new Map(), armazensComPick = {};
    for (const it of (snapshot && snapshot.items) || []) {
      const fim = it && it.pickEnd ? new Date(it.pickEnd) : null;
      if (!fim || Number.isNaN(fim.getTime())) continue;
      const dia = diaDe(fim);
      if (!dia || dia < limiteDia || dia >= hoje || !ehUtil(dia)) continue;
      const arm = textoCurto(it.armazem, 20); if (arm) armazensComPick[arm] = (armazensComPick[arm] || 0) + 1;
      if (arm !== armazem) continue;
      const nome = sepValido(it.separador); if (!nome) continue;
      const k = nome + '|' + dia;
      let r = porSepDia.get(k); if (!r) { r = { nome, dia, pecas: 0, linhas: 0, pedidos: new Set(), primeiro: fim, ultimo: fim }; porSepDia.set(k, r); }
      r.pecas += Number(it.qt) || 0; r.linhas += 1; r.pedidos.add(normalizarPedido(it.pedido) || String(it.pedido)); if (fim < r.primeiro) r.primeiro = fim; if (fim > r.ultimo) r.ultimo = fim;
    }
    const porSep = new Map();
    for (const r of porSepDia.values()) { let s = porSep.get(r.nome); if (!s) { s = { nome: r.nome, dias: [] }; porSep.set(r.nome, s); } s.dias.push(r); }
    const lista = [];
    for (const s of porSep.values()) {
      const ds = s.dias.sort((a, b) => (a.dia < b.dia ? -1 : 1)), pecas = ds.map((r) => r.pecas), linhas = ds.map((r) => r.linhas);
      const horas = ds.filter((r) => (r.ultimo - r.primeiro) / 36e5 >= 2).map((r) => ({ p: r.pecas / ((r.ultimo - r.primeiro) / 36e5), l: r.linhas / ((r.ultimo - r.primeiro) / 36e5) }));
      const ultimoDia = ds[ds.length - 1].dia;
      lista.push({
        nome: s.nome, id: idDoSeparador(s.nome), diasTrabalhados: ds.length, ultimoDia, diasDesdeUltimo: (() => { let n = 0, d = ultimoDia; while (d < hoje) { d = somaDias(d, 1); if (ehUtil(d)) n++; } return n; })(),
        pecas: { media: Math.round(media(pecas)), mediana: Math.round(mediana(pecas)), p75: Math.round(percentil(pecas, 0.75)), melhorDia: Math.round(Math.max(0, ...pecas)) },
        linhas: { media: Math.round(media(linhas)), mediana: Math.round(mediana(linhas)), p75: Math.round(percentil(linhas, 0.75)), melhorDia: Math.max(0, ...linhas) },
        pedidosMedia: Math.round(media(ds.map((r) => r.pedidos.size))),
        ritmo: horas.length >= 3 ? { pecasHora: r1(mediana(horas.map((x) => x.p))), linhasHora: r1(mediana(horas.map((x) => x.l))), dias: horas.length } : null
      });
    }
    const porPecas = lista.filter((s) => s.diasTrabalhados >= MIN_DIAS_RANKING).sort((a, b) => b.pecas.media - a.pecas.media || a.nome.localeCompare(b.nome, 'pt-BR'));
    const porLinhas = lista.filter((s) => s.diasTrabalhados >= MIN_DIAS_RANKING).sort((a, b) => b.linhas.media - a.linhas.media || a.nome.localeCompare(b.nome, 'pt-BR'));
    lista.sort((a, b) => b.pecas.media - a.pecas.media || a.nome.localeCompare(b.nome, 'pt-BR'));
    const posP = new Map(porPecas.map((s, i) => [s.nome, i + 1])), posL = new Map(porLinhas.map((s, i) => [s.nome, i + 1]));
    for (const s of lista) { s.posicaoPecas = posP.get(s.nome) || null; s.posicaoLinhas = posL.get(s.nome) || null; }
    const top = (arr, campo) => arr.slice(0, 3).map((s) => ({ nome: s.nome, media: s[campo].media, melhorDia: s[campo].melhorDia, dias: s.diasTrabalhados }));
    const topPecas = top(porPecas, 'pecas'), topLinhas = top(porLinhas, 'linhas');
    const todosPecas = [].concat(...[...porSepDia.values()].map((r) => [r.pecas])), todosLinhas = [...porSepDia.values()].map((r) => r.linhas);
    const geral = { separadores: lista.length, diasSeparador: porSepDia.size, mediaPecas: Math.round(media(todosPecas)), mediaLinhas: Math.round(media(todosLinhas)), mediaPecasPorSeparador: Math.round(media(lista.map((s) => s.pecas.media))), mediaLinhasPorSeparador: Math.round(media(lista.map((s) => s.linhas.media))) };
    let padrao = null;
    if (topPecas.length === 3 && topLinhas.length === 3) {
      const pecas = Math.round(media(topPecas.map((x) => x.media))), linhasMeta = Math.round(media(topLinhas.map((x) => x.media)));
      padrao = {
        pecas, pecasTeto: Math.ceil(pecas * (1 + TETO_FOLGA)), linhasMeta, linhasTeto: Math.ceil(linhasMeta * (1 + TETO_FOLGA)), topPecas, topLinhas,
        melhorDiaPecas: Math.max(...topPecas.map((x) => x.melhorDia)), melhorDiaLinhas: Math.max(...topLinhas.map((x) => x.melhorDia)),
        criterio: 'Média diária de cada separador nos dias úteis em que trabalhou (mínimo de ' + MIN_DIAS_RANKING + ' dias). O padrão é a média dos 3 que mais separam, uma vez para peças e outra para linhas; o teto é o padrão + 10%.'
      };
    }
    const r = { geradoEm: agora.toISOString(), janelaDias: dias, de: limiteDia, ate: somaDias(hoje, -1), armazem, armazensComPick, minDiasRanking: MIN_DIAS_RANKING, separadores: lista, geral, padrao };
    if (snapshot && typeof snapshot === 'object') cacheProd.set(snapshot, { chave: hoje + '|' + dias + '|' + armazem, r });
    return r;
  }

  /* Planejado × separado de fato: por separador, o que foi vinculado hoje e o que o SC9 já mostra como separado (pickEnd hoje). */
  function planejadoXFeito(vinculos, snapshot, dia) {
    const idx = indexar(snapshot), r = {};
    for (const [ped, v] of Object.entries(vinculos || {})) {
      if (!v || !v.sep) continue;
      const linhas = (idx.porPedido.get(ped) || []).filter((o) => textoCurto(o.armazem, 20) === ARMAZEM);
      const feito = linhas.length > 0 && linhas.every((o) => o.pickEnd);
      const fim = feito ? maiorIso(linhas.map((o) => iso(o.pickEnd))) : '';
      const x = r[v.sep.id] || (r[v.sep.id] = { nome: v.sep.nome, planejado: { pedidos: 0, pecas: 0, linhas: 0 }, feito: { pedidos: 0, pecas: 0, linhas: 0 }, feitoPorOutro: 0 });
      x.planejado.pedidos++; x.planejado.pecas += Number(v.pecas) || 0; x.planejado.linhas += Number(v.linhas) || 0;
      if (feito && (!dia || diaDe(fim) === dia)) {
        x.feito.pedidos++; x.feito.pecas += Number(v.pecas) || 0; x.feito.linhas += Number(v.linhas) || 0;
        const quem = [...new Set(linhas.map((o) => sepValido(o.separador)).filter(Boolean))];
        if (quem.length && !quem.some((n) => semAcento(n) === semAcento(v.sep.nome))) x.feitoPorOutro++;
      }
    }
    for (const x of Object.values(r)) { x.pctPecas = pct(x.feito.pecas, x.planejado.pecas); x.pctPedidos = pct(x.feito.pedidos, x.planejado.pedidos); }
    return r;
  }

  /* ---------- Andamento do dia (distribuído × separado × conferido × saiu) ---------- */
  // Horário em que a base do SC9 deveria estar sendo renovada (segunda a sexta, hora de Brasília) e idade a partir da qual a base é considerada velha.
  const HORARIO_TRABALHO = { inicio: 6 * 60, fim: 19 * 60 };
  const SC9_VELHO_MIN = 120;
  const JANELA_SEM_SEPARADOR_DIAS = 5;   // pedidos ainda sem separação e sem vínculo só entram na conta se foram liberados nos últimos 5 dias corridos
  const MAX_FALTAM_LISTA = 400, MAX_SEM_SEPARADOR_LISTA = 100;
  const ESTAGIO_TEXTO = {
    aguardando_sc9: 'Aguardando SC9', a_separar: 'A separar', em_separacao: 'Em separação', separado: 'Separado, aguardando conferência',
    pronto: 'Pronto (separado e conferido)', saiu: 'Saiu para a expedição', despachado: 'Despachado'
  };
  /* Idade da base do SC9 carregada. Só é "desatualizada" se tiver mais de 2 h E estivermos em horário de trabalho (fora dele a base parada é normal). */
  function idadeSc9(baseEm, agora) {
    const t = baseEm ? new Date(baseEm) : null, a = agora instanceof Date ? agora : new Date(agora || Date.now());
    if (!t || Number.isNaN(t.getTime())) return { em: '', idadeMin: null, emHorarioDeTrabalho: false, desatualizado: false, semBase: true };
    const idadeMin = Math.max(0, Math.floor((a.getTime() - t.getTime()) / 60000)), rel = relogio(a);
    const emHorario = Boolean(rel && rel.util && rel.min >= HORARIO_TRABALHO.inicio && rel.min < HORARIO_TRABALHO.fim);
    return { em: t.toISOString(), idadeMin, emHorarioDeTrabalho: emHorario, desatualizado: idadeMin > SC9_VELHO_MIN && emHorario, semBase: false };
  }
  /* Situação de UM pedido já descrito (descrever). Definições (as mesmas na tela e nos testes):
   *   separado = o SC9 tem o fim do pick em todas as linhas de Cambuci;  conferido = o SC9 tem o fim da conferência em todas as linhas;
   *   saiu = há registro na Saída p/ Expedição (ou o pedido já foi despachado): SÓ a saída prova que o pedido foi para a expedição;
   *   pronto = separado E conferido (ou saiu: uma saída registrada nunca deixa o pedido como "faltando"). */
  function situacaoDoPedido(d) {
    if (!d || !d.achado) return { estagio: 'aguardando_sc9', separado: false, conferido: false, saiu: false, pronto: false };
    const separado = Boolean(d.pickEnd), conferido = Boolean(d.confEnd), saiu = Boolean(d.saidaEm) || Boolean(d.despachado), pronto = (separado && conferido) || saiu;
    const estagio = d.despachado ? 'despachado' : saiu ? 'saiu' : pronto ? 'pronto' : separado ? 'separado' : d.pickStart ? 'em_separacao' : 'a_separar';
    return { estagio, separado, conferido, saiu, pronto };
  }
  const saidaDe = (saidas, ped) => (!saidas ? '' : saidas instanceof Map ? saidas.get(ped) || '' : saidas[ped] || '');
  /* Andamento do dia. vinculos = { pedido: { sep:{id,nome}, pecas, linhas, grupo, cliente, em } } (arquivo do dia);  opcoes: { agora, cfg (cortes e ordem), saidas (pedido -> ISO), nomeTransportadora }.
   * Fora de toda conta: pedido com bloqueio de crédito/estoque e pedido que não é de Cambuci (aparecem só como contagem de "fora da conta"). Pedido distribuído que ainda não está na base = "aguardando SC9". */
  function andamento(vinculos, snapshot, opcoes) {
    const o = opcoes || {}, agora = o.agora instanceof Date ? o.agora : new Date(o.agora || Date.now()), cfg = o.cfg || CONFIG_PADRAO, rel = relogio(agora) || { dia: '', min: 0, util: false };
    const idx = indexar(snapshot), ctx = { nomeTransportadora: o.nomeTransportadora };
    // Data de trabalho do andamento: hoje (padrão) ou outro dia. Dia futuro: ainda não há corte vencido nem "a vencer" (o relógio de hoje não vale para ele) e a lista "sem separador" não se aplica.
    const diaTrab = diaValido(o.dia) ? o.dia : rel.dia, futuro = diaTrab > rel.dia;
    const vazio = () => ({ deAnteriores: 0, programados: 0, distribuidos: 0, separados: 0, conferidos: 0, saiu: 0, prontos: 0, faltam: 0, aguardandoSc9: 0, atrasados: 0, aVencer: 0, pecas: 0, linhas: 0, pecasPendentes: 0, linhasPendentes: 0 });
    const total = vazio(), porSep = new Map(), faltam = [];
    const fora = { bloqueados: 0, outroArmazem: 0 };
    const ordemGrupo = (g) => { const i = (cfg.ordemGrupos || GRUPO_IDS).indexOf(g); return i < 0 ? 99 : i; };
    for (const [ped, v] of Object.entries(vinculos || {})) {
      if (!v || !v.sep) continue;
      const d = descrever(idx, ped, Object.assign({ saidaEm: saidaDe(o.saidas, ped) }, ctx));
      // v.deDia = pedido distribuído em dia anterior que ainda aparece no andamento (carry-over): só entra se continua pendente, está na base do SC9 e é de Cambuci sem bloqueio
      if (v.deDia && (d.bloqueio || !d.achado || !d.cambuci)) continue;
      if (d.bloqueio) { fora.bloqueados++; continue; }
      if (d.achado && !d.cambuci) { fora.outroArmazem++; continue; }
      const sit = situacaoDoPedido(d);
      if (v.deDia && sit.pronto) continue; // ficou pronto: sai da lista de pendentes
      const grupo = d.achado ? d.grupo : (v.grupo || 'outros');
      const pecas = d.achado ? d.pecas : Number(v.pecas) || 0, linhas = d.achado ? d.linhas : Math.floor(Number(v.linhas) || 0);
      const corte = corteDoGrupo(cfg, grupo), minutosParaCorte = corte != null && rel.util && !futuro ? corte - rel.min : null;
      const atrasado = !sit.pronto && minutosParaCorte != null && minutosParaCorte < 0;
      const aVencer = !sit.pronto && minutosParaCorte != null && minutosParaCorte >= 0 && minutosParaCorte <= 120;
      let s = porSep.get(v.sep.id); if (!s) { s = Object.assign({ id: v.sep.id, nome: v.sep.nome }, vazio()); porSep.set(v.sep.id, s); }
      const progEm = v.deDia ? '' : v.programadoEm || (diaDe(v.em) && diaDe(v.em) < diaTrab ? diaDe(v.em) : ''), prog = Boolean(progEm); // programado antes: bipado em um dia anterior para ESTE dia de trabalho (programadoEm sobrevive a uma troca de separador)
      for (const x of [s, total]) {
        x.distribuidos++; x.pecas += pecas; x.linhas += linhas; if (v.deDia) x.deAnteriores++; if (prog) x.programados++;
        if (sit.estagio === 'aguardando_sc9') x.aguardandoSc9++;
        if (sit.separado) x.separados++; if (sit.conferido) x.conferidos++; if (sit.saiu) x.saiu++;
        if (sit.pronto) x.prontos++;
        else { x.faltam++; x.pecasPendentes += pecas; x.linhasPendentes += linhas; if (atrasado) x.atrasados++; if (aVencer) x.aVencer++; }
      }
      if (!sit.pronto) faltam.push({ deDia: v.deDia || '', programadoEm: progEm, pedido: ped, cliente: textoCurto(d.achado ? d.cliente : v.cliente, 60), separador: v.sep.nome, separadorId: v.sep.id, grupo, grupoNome: NOME_GRUPO[grupo] || grupo, corte: (cfg.cortes && cfg.cortes[grupo]) || '', minutosParaCorte, atrasado, aVencer, estagio: sit.estagio, estagioTexto: ESTAGIO_TEXTO[sit.estagio], pecas: Math.round(pecas * 100) / 100, linhas, _o: ordemGrupo(grupo) });
    }
    const r2 = (x) => { x.pecas = Math.round(x.pecas * 10) / 10; x.pecasPendentes = Math.round(x.pecasPendentes * 10) / 10; return x; };
    const separadores = [...porSep.values()].map(r2).map((x) => Object.assign(x, { pctProntos: pct(x.prontos, x.distribuidos) })).sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
    faltam.sort((a, b) => (b.atrasado ? 1 : 0) - (a.atrasado ? 1 : 0) || (a.corte ? 0 : 1) - (b.corte ? 0 : 1) || String(a.corte).localeCompare(String(b.corte)) || a._o - b._o || String(a.pedido).localeCompare(String(b.pedido)));
    for (const f of faltam) delete f._o;
    // Pedidos de Cambuci liberados há pouco, sem separação e SEM separador designado (não distribuídos): o que ainda não entrou na distribuição.
    const limiteLib = somaDias(rel.dia || diaDe(agora), -JANELA_SEM_SEPARADOR_DIAS), semSep = [], semSepTot = { pedidos: 0, pecas: 0, linhas: 0 };
    const jaVinculados = new Set(Object.keys(vinculos || {}));
    for (const p of (o.programadosFuturos instanceof Set ? o.programadosFuturos : new Set(o.programadosFuturos || []))) jaVinculados.add(p); // já programado para outro dia: tem separador, não entra aqui
    if (!futuro) for (const [ped, ls] of idx.porPedido) {
      if (jaVinculados.has(ped) || idx.bloqueios.has(ped)) continue;
      const cam = ls.filter((x) => textoCurto(x.armazem, 20) === ARMAZEM);
      if (!cam.length || cam.some((x) => x.pickEnd) || ls.every((x) => x.status === 'Enviado') || idx.entrega.has(ped)) continue;
      const d = descrever(idx, ped, ctx);
      if (!d.cambuci || d.bloqueio || (d.liberadoEm && diaDe(d.liberadoEm) < limiteLib)) continue;
      semSepTot.pedidos++; semSepTot.pecas += d.pecas; semSepTot.linhas += d.linhas;
      semSep.push({ pedido: ped, cliente: d.cliente, grupo: d.grupo, grupoNome: NOME_GRUPO[d.grupo] || d.grupo, corte: (cfg.cortes && cfg.cortes[d.grupo]) || '', pecas: d.pecas, linhas: d.linhas, liberadoEm: d.liberadoEm || '', _c: corteDoGrupo(cfg, d.grupo), _o: ordemGrupo(d.grupo) });
    }
    semSep.sort((a, b) => (a._c == null ? 99999 : a._c) - (b._c == null ? 99999 : b._c) || a._o - b._o || String(a.liberadoEm).localeCompare(String(b.liberadoEm)) || String(a.pedido).localeCompare(String(b.pedido)));
    for (const f of semSep) { delete f._c; delete f._o; }
    return {
      dia: diaTrab, hoje: rel.dia, futuro, totais: r2(total), pctProntos: pct(total.prontos, total.distribuidos), separadores, faltam: faltam.slice(0, MAX_FALTAM_LISTA), faltamTotal: faltam.length, fora,
      semSeparador: { pedidos: semSepTot.pedidos, pecas: Math.round(semSepTot.pecas * 10) / 10, linhas: semSepTot.linhas, lista: semSep.slice(0, MAX_SEM_SEPARADOR_LISTA), janelaDias: JANELA_SEM_SEPARADOR_DIAS },
      sc9: idadeSc9(idx.savedAt, agora), util: rel.util
    };
  }

  /* Pedidos distribuídos que FICARAM PRONTOS (separados e conferidos segundo o SC9 carregado; ou com saída registrada) e ainda não foram despachados: o aviso para o Despacho.
   * vinculos = { pedido: { sep, em, deDia? } }; opcoes: { saidas (pedido -> ISO), vistos (Set de pedidos já vistos), nomeTransportadora }.
   * Devolve [{ pedido, prontoEm, saiuEm, distribuidoDia, distribuidoEm, separador, grupo, pecas, linhas }] do mais recente para o mais antigo. Bloqueado, de outro armazém, fora da base e já despachado ficam de fora. */
  function finalizados(vinculos, snapshot, opcoes) {
    const o = opcoes || {}, idx = indexar(snapshot), vistos = o.vistos instanceof Set ? o.vistos : new Set(o.vistos || []), r = [];
    for (const [ped, v] of Object.entries(vinculos || {})) {
      if (!v || !v.sep || vistos.has(ped)) continue;
      const d = descrever(idx, ped, { saidaEm: saidaDe(o.saidas, ped), nomeTransportadora: o.nomeTransportadora });
      if (!d.achado || !d.cambuci || d.bloqueio || d.despachado) continue;
      const sit = situacaoDoPedido(d);
      if (!sit.pronto) continue;
      const prontoEm = sit.separado && sit.conferido ? maiorIso([d.pickEnd, d.confEnd]) : (d.saidaEm || '');
      r.push({ pedido: ped, prontoEm, saiuEm: d.saidaEm || '', distribuidoDia: v.deDia || dataTrabalhoDe(v, '') || diaDe(v.em) || '', distribuidoEm: v.em || '', separador: v.sep.nome, grupo: d.grupo, pecas: d.pecas, linhas: d.linhas });
    }
    return r.sort((a, b) => String(b.prontoEm).localeCompare(String(a.prontoEm)) || String(a.pedido).localeCompare(String(b.pedido)));
  }

  /* Pedidos que ainda não têm separador e estão perto do corte (minutos até o corte do grupo). */
  function proximosDoCorte(pedidos, cfg, agora, limiteMin) {
    const rel = relogio(agora || new Date());
    if (!rel || !rel.util) return [];
    return pedidos.map((p) => { const c = corteDoGrupo(cfg, p.grupo); return c == null ? null : Object.assign({}, p, { minutosParaCorte: c - rel.min }); })
      .filter((p) => p && p.minutosParaCorte <= (limiteMin == null ? 120 : limiteMin)).sort((a, b) => a.minutosParaCorte - b.minutosParaCorte || String(a.pedido).localeCompare(String(b.pedido)));
  }

  const api = {
    ARMAZEM, MAX_BIPADOS, GRUPOS, GRUPO_IDS, NOME_GRUPO, CONFIG_PADRAO, ETAPA_TEXTO, MOTIVO_TEXTO,
    semAcento, grupoDe, normalizarConfig, capacidadeValida, capacidadeDe, relogio, diaDe, minutosDoCorte, hhmm, corteDoGrupo, pesoPadrao,
    normalizarPedido, extrairPedidos, indexar, descrever, avaliar, repartir, montarPlano, distribuir, mover, equilibrio,
    cargaPorSeparador, idDoSeparador, produtividade, planejadoXFeito, proximosDoCorte, andamento, finalizados, situacaoDoPedido, idadeSc9, ESTAGIO_TEXTO, HORARIO_TRABALHO, SC9_VELHO_MIN, mediana, percentil, media, diaUtilAntes,
    somaDias, ehUtil, proximoDiaUtil, diaValido, MAX_DIAS_A_FRENTE, INICIO_DIA_PROGRAMADO, inicioDoDia, dataTrabalhoDe, foiProgramado
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.SC9Distribuicao = api;
})(typeof window === 'object' ? window : globalThis);
