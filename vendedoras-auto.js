/* Atualização automática do acompanhamento de UM pedido aberto (área das vendedoras). Regras:
 *  - consulta a cada 90 s, mas só com a aba visível e só enquanto houver pedido aberto; aba oculta = nenhuma consulta;
 *  - ao voltar para a aba, consulta na hora (se a última foi há mais de `minimoMs`);
 *  - falhou (rede, servidor ou limite de requisições): recua 90 -> 180 -> 300 s e volta a 90 s no primeiro sucesso;
 *  - nunca duas consultas ao mesmo tempo. Sem dependências: a página entrega as funções (consultar, visivel, temPedido). */
(function (root) {
  'use strict';
  function criar(opc) {
    const intervalos = (opc.intervalos || [90, 180, 300]).slice();
    const agora = opc.agora || Date.now;
    const setT = opc.setTimeout || ((f, ms) => root.setTimeout(f, ms));
    const clearT = opc.clearTimeout || ((t) => root.clearTimeout(t));
    const minimoMs = opc.minimoMs == null ? 15000 : opc.minimoMs;
    const variar = opc.variar || ((ms) => ms); // a página espalha ±10% para as abas não baterem juntas no servidor
    let nivel = 0, timer = null, emCurso = false, ultimo = -Infinity;

    const limpar = () => { if (timer != null) { clearT(timer); timer = null; } };
    function agendar() {
      limpar();
      if (!opc.visivel() || !opc.temPedido()) return; // sem aba visível ou sem pedido aberto: nenhum timer, nenhuma consulta
      timer = setT(disparar, Math.round(variar(intervalos[nivel] * 1000)));
    }
    // Resultado de QUALQUER consulta (automática ou manual): sucesso volta ao ritmo normal, falha recua. Limite de requisições (429) vai direto ao mais longo.
    function registrar(ok, status) {
      ultimo = agora();
      nivel = ok ? 0 : (status === 429 ? intervalos.length - 1 : Math.min(nivel + 1, intervalos.length - 1));
      agendar();
    }
    async function executar() {
      if (emCurso) return;
      emCurso = true; limpar();
      let ok = false, status = 0;
      try { const r = await opc.consultar(); ok = r === true || Boolean(r && r.ok); status = r && r.status ? r.status : 0; }
      catch (e) { ok = false; status = (e && e.status) || 0; }
      emCurso = false;
      registrar(ok, status);
    }
    function disparar() {
      timer = null;
      if (!opc.visivel() || !opc.temPedido()) return;
      executar();
    }
    function aoVisibilidade() {
      if (!opc.visivel()) { limpar(); return; } // oculta: pausa
      if (!opc.temPedido() || emCurso) return;
      if (agora() - ultimo < minimoMs) { agendar(); return; }
      executar(); // voltou: consulta imediata
    }
    // garante que há um timer quando as condições valem (ex.: ela voltou para a aba "Acompanhar" com o pedido ainda aberto); não reinicia o que já corre
    function garantir() { if (timer == null && !emCurso) agendar(); }
    return { registrar, aoVisibilidade, garantir, parar: limpar, estado: () => ({ nivel, agendado: timer != null, emCurso, proximoEmS: intervalos[nivel] }) };
  }
  const api = { criar, INTERVALOS_S: [90, 180, 300] };
  root.VendAuto = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
