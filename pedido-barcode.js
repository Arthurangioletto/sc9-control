/* Código de barras Code 128 (subconjunto C: dígitos em pares) para o romaneio do pedido. JavaScript puro, sem nada de fora.
 * O número é completado com zero à esquerda até 6 dígitos e até um comprimento par (Tamboré: 001234); o leitor devolve esses dígitos e o SC9 já tira os zeros ao bipar. */
(function (root) {
  'use strict';
  // larguras (barra, espaço, barra, espaço, barra, espaço) de cada símbolo, valores 0 a 105; o 106 é o de parada (7 elementos)
  const PADROES = ['212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112'];
  const START_C = 105, PARADA = 106;

  function textoDoCodigo(numero) {
    const d = String(numero == null ? '' : numero).replace(/\D/g, '');
    if (!d || d.length > 20) throw new Error('Número inválido para o código de barras.');
    let t = d.padStart(6, '0'); if (t.length % 2) t = '0' + t;
    return t;
  }
  /* Larguras dos elementos (em módulos), começando por uma barra: início, dígitos, dígito verificador e parada. */
  function codificar(numero) {
    const t = textoDoCodigo(numero), valores = [START_C];
    for (let i = 0; i < t.length; i += 2) valores.push(Number(t.slice(i, i + 2)));
    let soma = START_C; for (let i = 1; i < valores.length; i++) soma += i * valores[i];
    valores.push(soma % 103, PARADA);
    const larguras = []; for (const v of valores) for (const c of PADROES[v]) larguras.push(Number(c));
    return { texto: t, valores, larguras, modulos: larguras.reduce((s, x) => s + x, 0) };
  }
  /* SVG pronto (altura em px, módulo em px). Zona silenciosa de 10 módulos dos dois lados. */
  function svg(numero, opc) {
    const o = Object.assign({ altura: 56, modulo: 2, legenda: true }, opc || {}), c = codificar(numero), q = 10 * o.modulo, larg = c.modulos * o.modulo + 2 * q;
    let x = q, barras = '';
    c.larguras.forEach((w, i) => { if (i % 2 === 0) barras += '<rect x="' + x + '" y="0" width="' + w * o.modulo + '" height="' + o.altura + '"/>'; x += w * o.modulo; });
    const alt = o.altura + (o.legenda ? 16 : 0);
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + larg + ' ' + alt + '" width="' + larg + '" height="' + alt + '" role="img" aria-label="Código de barras do pedido ' + c.texto + '" shape-rendering="crispEdges"><rect width="' + larg + '" height="' + alt + '" fill="#fff"/><g fill="#000">' + barras + '</g>' +
      (o.legenda ? '<text x="' + larg / 2 + '" y="' + (o.altura + 13) + '" text-anchor="middle" font-family="monospace" font-size="13" fill="#000">' + c.texto + '</text>' : '') + '</svg>';
  }
  const api = { PADROES, textoDoCodigo, codificar, svg };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SC9Barcode = api;
})(typeof window !== 'undefined' ? window : globalThis);
