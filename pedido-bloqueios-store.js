'use strict';

const OBJETO = 'separacao-bloqueios-impressao.json';
// Aba "Pedidos a alterar", confirmada contra "Base pedidos" da planilha do armazém 59.
const PEDIDOS_INICIAIS = [
  '2401', '2408', '2416', '2432', '2451', '2462', '2466', '2474', '2480',
  '2488', '2489', '2494', '2510', '2511', '2521', '2533', '2534', '2542',
  '2546', '2568', '2571', '2576', '2577', '2598', '2606', '2610', '2628',
  '2635', '2645', '2687', '2690', '2714', '2718', '2734', '2758', '2777',
  '2803', '2816', '2832', '2877', '2879', '2883', '2892', '2903', '2916',
  '2922', '2926', '2953', '2961', '2973', '2999',
];
const inicial = () => new Map(PEDIDOS_INICIAIS.map((pedido) => [pedido, {
  pedido, motivo: 'Revisão de origem no armazém 59', por: 'Lista inicial', em: null,
}]));

module.exports = function criar(d) {
  async function ler() {
    const estado = await d.objLoadParaGravar(OBJETO);
    if (estado === null) return inicial();
    if (estado?.versao !== 1 || !Array.isArray(estado.bloqueios) ||
        estado.bloqueios.some((item) => !item || typeof item.pedido !== 'string' || d.normalizarPedido(item.pedido) !== item.pedido)) {
      throw new Error('Registro de bloqueios de impressão inválido');
    }
    return new Map(estado.bloqueios.map((item) => [item.pedido, item]));
  }

  function alterar({ pedido, bloqueado, motivo, por }) {
    return d.comFila(OBJETO, async () => {
      const lista = await ler();
      if (bloqueado) lista.set(pedido, { pedido, motivo, por, em: new Date().toISOString() });
      else lista.delete(pedido);
      await d.objSave(OBJETO, { versao: 1, bloqueios: [...lista.values()] });
      return lista;
    });
  }

  return { ler, alterar };
};
