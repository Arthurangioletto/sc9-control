/* Transportadoras: UMA fonte para código -> NOME, ordem de exibição e numeração das listas (Recebimento Expedição, lista de saída impressa,
 * Fechamento do dia, manifesto e painel). Módulo PURO (sem disco, sem rede), usado no servidor (require) e no navegador (window.SC9Transportadoras).
 *
 * Regras:
 *  - código do SC5 / SC9 / Entrega (com zeros à esquerda ou ".0") vira o NOME da tabela abaixo (2 = Brasil, 5 = Retira 02, 10085 = TCS ...);
 *  - código que não está na tabela vira "Transportadora <código>" (nunca quebra e nunca fica um número solto);
 *  - nome digitado de outro jeito ("RETIRA 2", "retira 02", "SAO PAULO") vira o nome padrão ("Retira 02", "São Paulo"); outros nomes ficam como vieram;
 *  - ordem de exibição: Retira 02, Retira 03, Retira 04, Brasil, São Paulo, TCS, depois as demais (Retira 01, Emergência, outras por nome) e,
 *    por último, "Sem transportadora". Para mudar a ordem, mexa SÓ em ORDEM;
 *  - numeração das listas: 01, 02, 03... (dois dígitos; três quando a lista passa de 99). */
(function (root) {
  'use strict';

  // Mesma tabela do SC5 usada em server.js (TRANSP_NOMES) e consolidado.js (TRANSPORTADORAS); tests/transportadoras.test.cjs confere que não divergem.
  const TABELA = { '2': 'Brasil', '4': 'Retira 01', '5': 'Retira 02', '6': 'Retira 03', '7': 'Retira 04', '10057': 'Emergência', '10023': 'São Paulo', '10085': 'TCS' };
  const ORDEM = ['Retira 02', 'Retira 03', 'Retira 04', 'Brasil', 'São Paulo', 'TCS', 'Retira 01', 'Emergência'];
  const SEM_TRANSPORTADORA = 'Sem transportadora';

  const limpar = (v) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  const semAcento = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  // "10085", "010085", "10085.0" -> "10085"; "0", "", "TCS" -> ''
  function codigoDe(v) {
    const s = limpar(v).replace(/\.0+$/, '');
    if (!/^\d+$/.test(s)) return '';
    return s.replace(/^0+/, '');
  }

  // devolve o NOME padrão (ou '' se vazio). Texto desconhecido volta como veio (já limpo).
  function nome(v) {
    const s = limpar(v);
    if (!s || s === '0') return '';
    const cod = codigoDe(s);
    if (cod) return TABELA[cod] || 'Transportadora ' + cod;
    let t = s;
    // textos antigos gravados antes do nome padrão: "Código 5", "Cód. 10085", "Transportadora 5", "COD 005"
    const leg = /^(?:cod(?:igo)?\.?|transportadora|transp\.?)\s*[:#-]?\s*(\d+)(?:\.0+)?$/i.exec(semAcento(t));
    if (leg) { const c = leg[1].replace(/^0+/, ''); return c ? (TABELA[c] || 'Transportadora ' + c) : ''; }
    const par = /^0*(\d+)(?:\.0+)?\s*[-–—:/]\s*(.+)$/.exec(t); // "10085 - TCS", "5 / RETIRA 02", "5.0 - RETIRA 02"
    if (par) { if (TABELA[par[1]]) return TABELA[par[1]]; t = par[2]; }
    const k = semAcento(t).replace(/\s+/g, ' ').trim();
    const r = /^retira\s*0?([1-4])$/.exec(k);
    if (r) return 'Retira 0' + r[1];
    if (k === 'brasil') return 'Brasil';
    if (k === 'sao paulo') return 'São Paulo';
    if (k === 'tcs') return 'TCS';
    if (k === 'emergencia') return 'Emergência';
    return t;
  }

  // Código de um valor (quando ele É um código conhecido ou não); '' se vier um nome.
  const codigo = (v) => codigoDe(v);

  // Posição para ordenar: nomes da ORDEM primeiro, outros depois (por nome), vazio por último.
  function posicao(v) {
    const n = nome(v);
    if (!n || semAcento(n) === semAcento(SEM_TRANSPORTADORA)) return 10000;
    const i = ORDEM.indexOf(n);
    return i >= 0 ? i : 1000;
  }
  function comparar(a, b) {
    const pa = posicao(a), pb = posicao(b);
    if (pa !== pb) return pa - pb;
    return nome(a).localeCompare(nome(b), 'pt-BR');
  }
  const ordenar = (lista, porNome) => lista.slice().sort((x, y) => comparar(porNome ? porNome(x) : x, porNome ? porNome(y) : y));

  // Identificador do grupo de prioridade (os mesmos de distribuicao-core.js para os cinco grupos que ele conhece).
  function grupoDe(v) {
    const n = nome(v);
    const r = /^Retira 0([1-4])$/.exec(n);
    if (r) return 'retira0' + r[1];
    if (n === 'Brasil') return 'brasil';
    if (n === 'São Paulo') return 'sao_paulo';
    if (n === 'TCS') return 'tcs';
    if (n === 'Emergência') return 'emergencia';
    return 'outros';
  }

  // Número de ordem da lista: 1 -> "01"; com 100 ou mais linhas, "001". total é opcional.
  function numeroOrdem(posicaoDaLinha, total) {
    const n = Math.max(1, Math.floor(Number(posicaoDaLinha) || 1));
    const largura = Math.max(2, String(Math.max(Number(total) || 0, n)).length);
    return String(n).padStart(largura, '0');
  }

  // Cópia do objeto com o campo `transportadora` (e os de `campos`) já em NOME, sem mexer no original (leitura/renderização, nunca regrava).
  function comNome(obj, campos) {
    if (!obj || typeof obj !== 'object') return obj;
    const r = Object.assign({}, obj);
    for (const c of campos || ['transportadora']) if (r[c] != null && r[c] !== '') r[c] = nome(r[c]) || r[c];
    return r;
  }

  // Registro guardado do Recebimento/Saída (entrada) com a transportadora em NOME em todos os lugares onde ela aparece. Cópia: o original não muda.
  function entradaComNome(e) {
    if (!e || typeof e !== 'object') return e;
    const r = Object.assign({}, e);
    if (r.info && typeof r.info === 'object') r.info = comNome(r.info);
    if (r.saiuEntrega && typeof r.saiuEntrega === 'object') r.saiuEntrega = comNome(r.saiuEntrega);
    if (r.transportadoraOriginal) r.transportadoraOriginal = nome(r.transportadoraOriginal) || r.transportadoraOriginal;
    const troca = (t) => (t && typeof t === 'object' ? comNome(t, ['de', 'para']) : t);
    if (r.transportadoraSaiu) r.transportadoraSaiu = troca(r.transportadoraSaiu);
    if (Array.isArray(r.trocas)) r.trocas = r.trocas.map(troca);
    if (Array.isArray(r.impressoes)) r.impressoes = r.impressoes.map((i) => comNome(i));
    return r;
  }

  const api = { entradaComNome, comNome, TABELA, ORDEM, SEM_TRANSPORTADORA, nome, codigo, posicao, comparar, ordenar, grupoDe, numeroOrdem };
  root.SC9Transportadoras = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
