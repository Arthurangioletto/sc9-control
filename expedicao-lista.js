/* Lista de saída para a transportadora assinar (impressão em A4). Recebe a resposta de POST /api/expedicao/lista e monta
 * uma folha por transportadora; o estilo de impressão (@media print) fica em expedicao.css (classes "lista-*").
 * Funciona em tela cheia e dentro do SC9 (moldura ?embed=1): window.print() imprime o documento da própria moldura.
 * Tudo que vem do servidor entra como texto (nunca como HTML). JavaScript puro, sem nada de fora. */
(function (root) {
  'use strict';
  const FUSO = 'America/Sao_Paulo';
  const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
  const ID_RAIZ = 'exp-lista-impressao';
  // Nº da linha: 01, 02, 03... (mesma regra da tela: transportadoras.js). Sem o módulo, usa a mesma conta.
  const numeroOrdem = (i, total) => (root.SC9Transportadoras && root.SC9Transportadoras.numeroOrdem) ? root.SC9Transportadoras.numeroOrdem(i, total) : String(i).padStart(Math.max(2, String(total || 0).length), '0');

  // Nome padrão da transportadora na hora de desenhar: lista guardada/recebida com o código ("5", "005", "10085", "Código 000007") sai com o NOME. Não altera o que veio.
  let Transp = root.SC9Transportadoras || null;
  if (!Transp && typeof require === 'function') { try { Transp = require('./transportadoras.js'); } catch (e) { Transp = null; } }
  const nomeTr = (v) => { const n = Transp && Transp.nome ? Transp.nome(v) : String(v == null ? '' : v).trim(); return n || ''; };
  const comNomes = (dados) => {
    if (!dados || !Array.isArray(dados.grupos)) return dados;
    const esc = dados.escopo && Array.isArray(dados.escopo.nomes) ? Object.assign({}, dados.escopo, { nomes: dados.escopo.nomes.map(nomeTr).filter(Boolean) }) : dados.escopo;
    return Object.assign({}, dados, { escopo: esc, grupos: dados.grupos.map((g) => Object.assign({}, g, { transportadora: nomeTr(g && g.transportadora) })) });
  };

  /* ---------- funções puras (testáveis sem navegador) ---------- */
  const ehDia = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));
  const dmy = (d) => (ehDia(d) ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '');
  const diaLongo = (d) => (ehDia(d) ? DIAS[new Date(d + 'T12:00:00Z').getUTCDay()] + ', ' + dmy(d) : '');
  const hora = (iso) => { const t = iso ? new Date(iso) : null; return t && !isNaN(t) ? t.toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit' }) : ''; };
  const dataHora = (iso) => { const t = iso ? new Date(iso) : null; return t && !isNaN(t) ? t.toLocaleDateString('pt-BR', { timeZone: FUSO }) + ' às ' + hora(iso) : ''; };
  const plural = (n, um, varios) => Number(n || 0).toLocaleString('pt-BR') + ' ' + (Number(n) === 1 ? um : varios);
  // volume não preenchido = 1 (padrão): no papel sai só o número, sem marcador
  let Vol = root.SC9Volume || null;
  if (!Vol && typeof require === 'function') { try { Vol = require('./volume-padrao.js'); } catch (e) { Vol = null; } }
  const volDe = (v) => (Vol ? Vol.volume(v) : (Number(v) > 0 ? Number(v) : 1));
  const textoVolumes = (v) => String(volDe(v));
  const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'transportadora';
  // Nome sugerido ao salvar em PDF: "Lista de saida - retira-3 - 2026-11-25"
  const nomeDocumento = (dados, grupo) => 'Lista de saida - ' + slug(nomeTr(grupo && grupo.transportadora)) + ' - ' + String((dados && dados.dia) || '');
  const totaisGrupo = (g) => {
    const linhas = (g && g.linhas) || [];
    return { pedidos: g && g.totalPedidos != null ? g.totalPedidos : linhas.length, volumes: g && g.totalVolumes != null ? g.totalVolumes : linhas.reduce((a, l) => a + volDe(l.volumes), 0), semNota: linhas.filter((l) => l.aguardandoNota || !l.nf).length };
  };
  // Texto do "Filtro" no cabeçalho: o que foi impresso (pedidos marcados ou transportadoras escolhidas).
  function textoFiltro(dados, compacto) {
    const e = dados && dados.escopo;
    if (!e) return '';
    if (e.tipo === 'marcados') return plural(e.pedidos, 'pedido marcado', 'pedidos marcados');
    const nomes = (e.nomes || []).map(nomeTr).filter(Boolean);
    if (compacto && nomes.length > 3) return plural(nomes.length, 'transportadora', 'transportadoras') + ' (lista completa no resumo)';
    return nomes.length ? 'Transportadoras: ' + nomes.join(', ') : '';
  }
  const textoRodape = (dados) => 'Lista ' + (dados.listaId || '') + ' · gerada por ' + (dados.geradoPor || '—') + ' em ' + dataHora(dados.geradoEm) + ' · Central de Pedidos';
  function validar(dados) {
    if (!dados || !Array.isArray(dados.grupos) || !dados.grupos.length) throw new Error('A lista veio vazia. Marque os pedidos e tente de novo.');
    return dados;
  }

  /* ---------- montagem do documento ---------- */
  const el = (tag, classe, texto, extra) => {
    const e = root.document.createElement(tag);
    if (classe) e.className = classe;
    if (texto != null && texto !== '') e.textContent = String(texto);
    for (const [k, v] of Object.entries(extra || {})) e.setAttribute(k, v);
    return e;
  };
  function campoAssinatura(rotulo) {
    const c = el('div', 'lista-campo');
    c.append(el('span', 'lista-linha'), el('span', 'lista-rotulo', rotulo));
    return c;
  }
  // Contagem no topo: total do dia (sem filtro), o que está nesta lista e quantos pedidos de cada transportadora (na ordem em que saem).
  const volTxt = (v) => plural(Math.round((Number(v) || 0) * 100) / 100, 'volume', 'volumes');
  function contagem(dados) {
    const grupos = dados.grupos, bloco = el('div', 'lista-contagem');
    const td = dados.totalDia;
    if (td && td.pedidos != null) { const p = el('p', 'lista-total-dia'); bloco.append(p); p.append(el('b', null, 'Total do dia ' + dmy(td.dia || dados.dia) + ': '), plural(td.pedidos, 'pedido', 'pedidos') + ' · ' + volTxt(td.volumes) + ' · ' + (Number(td.aguardandoNota) || 0) + ' aguardando nota'); }
    const geral = grupos.reduce((a, g) => { const t = totaisGrupo(g); a.pedidos += t.pedidos; a.volumes += t.volumes; return a; }, { pedidos: 0, volumes: 0 });
    const nesta = el('p', 'lista-nesta'); nesta.append(el('b', null, 'Nesta lista: '), plural(geral.pedidos, 'pedido', 'pedidos') + ' · ' + volTxt(geral.volumes));
    bloco.append(nesta);
    if (grupos.length > 1) bloco.append(el('p', 'lista-por-transp', grupos.map((g) => (g.transportadora || 'Sem transportadora') + ': ' + totaisGrupo(g).pedidos).join('  ·  ')));
    return bloco;
  }
  // UMA folha contínua: com mais de uma transportadora, tudo na mesma tabela (um cabeçalho de grupo para cada uma, na ordem da seleção),
  // numeração 01, 02, 03... seguida do começo ao fim e uma linha de "recebido por" compacta ao fim de cada grupo (sem quebrar página).
  function folha(dados) {
    const grupos = dados.grupos, varios = grupos.length > 1;
    const total = grupos.reduce((n, g) => n + (g.linhas || []).length, 0);
    const f = el('section', 'lista-folha' + (varios ? ' lista-unica' : ''));
    const cab = el('header', 'lista-cab');
    cab.append(el('p', 'lista-marca', 'Central de Pedidos · Expedição'), el('h1', 'lista-titulo', varios ? 'Lista de saída para as transportadoras' : 'Lista de saída para a transportadora'));
    const meta = el('div', 'lista-meta');
    const transp = el('div', 'lista-transp'); transp.append(el('span', null, varios ? grupos.length + ' transportadoras' : 'Transportadora'), el('b', varios ? 'lista-transp-varias' : null, varios ? grupos.map((g) => g.transportadora || 'Sem transportadora').join(' · ') : (grupos[0].transportadora || 'Sem transportadora')));
    const dl = el('dl', 'lista-dados');
    const par = (k, v) => { const d = el('div'); d.append(el('dt', null, k), el('dd', null, v)); return d; };
    const t = grupos.reduce((a, g) => { const x = totaisGrupo(g); a.pedidos += x.pedidos; a.volumes += x.volumes; a.semNota += x.semNota; return a; }, { pedidos: 0, volumes: 0, semNota: 0 });
    dl.append(par('Data', diaLongo(dados.dia)), par('Lista nº', dados.listaId || ''), par('Gerada por', (dados.geradoPor || '—') + (dados.geradoEm ? ' · ' + dataHora(dados.geradoEm) : '')), par('Total', plural(t.pedidos, 'pedido', 'pedidos') + ' · ' + plural(t.volumes, 'volume', 'volumes')));
    const filtro = varios && dados.escopo && dados.escopo.tipo === 'transportadoras' ? '' : textoFiltro(dados, varios);
    if (filtro) { const d = par('Filtro', filtro); d.className = 'lista-filtro'; dl.append(d); }
    meta.append(transp, dl);
    f.append(cab, meta, contagem(dados));

    const tab = el('table', 'lista-tab');
    tab.append(el('caption', 'lista-sr', varios ? 'Pedidos de cada transportadora, na ordem escolhida' : 'Pedidos desta transportadora'));
    const cols = [['Nº', 'c-n'], ['Pedido', 'c-ped'], ['Nota fiscal', 'c-nf'], ['Cliente', 'c-cli'], ['Vol.', 'c-vol'], ['Observação', 'c-obs'], ['Assinatura / OK', 'c-ass']];
    const thead = el('thead'), trh = el('tr');
    for (const [nome, cls] of cols) trh.append(el('th', cls, nome, { scope: 'col' }));
    thead.append(trh); tab.append(thead);
    let seq = 0;
    for (const g of grupos) {
      const tbody = el('tbody', varios ? 'lista-grupo-corpo' : '');
      const tg = totaisGrupo(g);
      if (varios) {
        const tr = el('tr', 'lista-grupo'), td = el('td', 'lista-grupo-td', null, { colspan: String(cols.length) });
        td.append(el('b', 'lista-grupo-nome', g.transportadora || 'Sem transportadora'), el('span', 'lista-grupo-cont', plural(tg.pedidos, 'pedido', 'pedidos') + ' · ' + volTxt(tg.volumes)));
        tr.append(td); tbody.append(tr);
      }
      (g.linhas || []).forEach((l) => {
        const tr = el('tr', seq % 2 ? 'zebra' : '');
        const nf = l.aguardandoNota || !l.nf ? el('td', 'c-nf sem-nota', 'aguardando nota') : el('td', 'c-nf', l.nf);
        tr.append(el('td', 'c-n', numeroOrdem(++seq, total)), el('td', 'c-ped', l.pedido), nf, el('td', 'c-cli', l.cliente || '—'), el('td', 'c-vol', textoVolumes(l.volumes)), el('td', 'c-obs', l.observacao || ''), el('td', 'c-ass'));
        tbody.append(tr);
      });
      if (varios) { // quem leva assina aqui mesmo, no fim do próprio grupo (compacto, não quebra a página)
        const tr = el('tr', 'lista-grupo-ass'), td = el('td', 'lista-grupo-ass-td', null, { colspan: String(cols.length) });
        td.append(el('span', 'lista-ga-rot', 'Recebido por (' + (g.transportadora || 'Sem transportadora') + '):'), el('span', 'lista-ga-linha'), el('span', 'lista-ga-rot', 'Data e hora:'), el('span', 'lista-ga-linha curta'));
        tr.append(td); tbody.append(tr);
      }
      tab.append(tbody);
    }
    f.append(tab);

    const tot = el('p', 'lista-totais');
    tot.append(el('b', null, plural(t.pedidos, 'pedido', 'pedidos') + ' · ' + plural(t.volumes, 'volume', 'volumes')), t.semNota ? el('span', null, ' · ' + plural(t.semNota, 'pedido aguardando nota', 'pedidos aguardando nota')) : '');
    const assin = el('div', 'lista-assin');
    assin.append(campoAssinatura('Entregue por (expedição)'), campoAssinatura('Recebido por (transportadora)'), campoAssinatura('Data e hora'));
    const bloco = el('div', 'lista-fim'); bloco.append(tot, assin);
    f.append(bloco);
    return f;
  }
  function montar(dadosOriginais) {
    validar(dadosOriginais);
    const dados = comNomes(dadosOriginais);
    const raiz = el('div', 'lista-impressao', null, { id: ID_RAIZ, 'aria-hidden': 'true' });
    raiz.append(folha(dados));
    // rodapé fixo: o navegador o repete em todas as páginas impressas
    const rodape = textoRodape(dados);
    raiz.append(el('footer', 'lista-pe', rodape));
    // o mesmo texto vai para a margem da página (CSS @page), que não cobre as linhas da tabela; o navegador repete em todas as páginas
    try { root.document.documentElement.style.setProperty('--lista-rodape', JSON.stringify(rodape)); } catch (e) { /* sem documentElement (testes): fica o rodapé fixo */ }
    return raiz;
  }
  function limpar() {
    const antigo = root.document.getElementById(ID_RAIZ); if (antigo) antigo.remove();
    root.document.body.classList.remove('imprimindo-lista');
    try { root.document.documentElement.style.removeProperty('--lista-rodape'); } catch (e) { /* ok */ }
  }
  // Põe a lista na página (escondida na tela) e abre a janela de impressão. Devolve o elemento montado.
  function preparar(dados) {
    limpar();
    const raiz = montar(dados);
    root.document.body.appendChild(raiz);
    root.document.body.classList.add('imprimindo-lista');
    return raiz;
  }
  function imprimir(dadosOriginais) {
    const dados = comNomes(dadosOriginais) || dadosOriginais;
    const raiz = preparar(dados);
    const tituloAntes = root.document.title;
    root.document.title = nomeDocumento(dados, dados.grupos.length === 1 ? dados.grupos[0] : { transportadora: 'varias-transportadoras' });
    const fim = () => { root.document.title = tituloAntes; root.document.body.classList.remove('imprimindo-lista'); try { root.document.documentElement.style.removeProperty('--lista-rodape'); } catch (e) { /* ok */ } root.removeEventListener('afterprint', fim); };
    root.addEventListener('afterprint', fim);
    // dá um respiro para o navegador montar o layout antes de abrir a impressão
    return new Promise((ok) => root.setTimeout(() => { try { root.print(); } finally { ok(raiz); } }, 60));
  }

  const api = { comNomes, montar, textoFiltro, numeroOrdem, preparar, imprimir, limpar, ehDia, dmy, diaLongo, plural, slug, nomeDocumento, totaisGrupo, validar, ID_RAIZ };
  root.SC9ExpedicaoLista = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
