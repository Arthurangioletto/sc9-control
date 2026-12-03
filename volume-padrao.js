/* Volume padrão: pedido SEM volume preenchido conta como 1 volume (vazio, null, texto em branco, não numérico ou 0). Módulo PURO (sem disco, sem rede),
 * usado no servidor (require) e no navegador (window.SC9Volume). Volume realmente preenchido (2, 3, 10...) nunca muda.
 *  - na GRAVAÇÃO nova o servidor grava 1 com volumeAuto:true ("volume padrão, não informado"); quando alguém anota o volume, a marca sai;
 *  - na LEITURA de registro antigo sem volume, vale 1 (nada é regravado): entradaComVolume() devolve uma cópia com volumes e volumeAuto. */
(function (root) {
  'use strict';
  const PADRAO = 1;
  const numero = (v) => { if (v === null || v === undefined || typeof v === 'boolean') return NaN; const s = String(v).trim().replace(',', '.'); return s === '' ? NaN : Number(s); };
  // true só quando há um número maior que zero
  const informado = (v) => { const n = numero(v); return Number.isFinite(n) && n > 0; };
  const volume = (v) => (informado(v) ? numero(v) : PADRAO);
  // o volume desta entrada guardada é o padrão (não foi preenchido, foi marcado como automático ou ficou em 0)?
  const automatico = (e) => !e || e.volumeAuto === true || !informado(e.volumes);
  function entradaComVolume(e) {
    if (!e || typeof e !== 'object') return e;
    const auto = automatico(e);
    return Object.assign({}, e, { volumes: auto ? PADRAO : volume(e.volumes), volumeAuto: auto });
  }
  const api = { PADRAO, informado, volume, automatico, entradaComVolume };
  root.SC9Volume = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
