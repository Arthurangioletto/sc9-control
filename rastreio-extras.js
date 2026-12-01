/* Acréscimos ao rastreio das vendedoras (só ACRESCENTA campos ao resultado de `montarRastreio`; nada do que já existia é removido):
 *  - `retirada`: pedido de RETIRADA (transportadora Retira 02, 03 ou 04, a mesma regra de pedidos-fixados.js) já na expedição: "Pronto para retirar" (com mensagem
 *    pronta para a cliente) ou "aguardando a nota". Retira 01 e pedido já despachado seguem como antes.
 *  - `riscoHoje`: aviso curto "pode não sair hoje" para pedido que não vai cumprir o corte do dia (mesma conta da lista da logística, em risco-hoje.js).
 * Função pura sobre o resultado do rastreio; só texto curto, nunca nome de funcionário, valor nem dado interno. */
'use strict';
const PF = require('./pedidos-fixados.js');
const RH = require('./risco-hoje.js');

const semAcento = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim().replace(/\s+/g, ' ');
const ehRetirada = (nome) => /^retira 0?[234]$/.test(semAcento(nome));
const hhmm = (v) => new Date(v).toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
const ddmm = (v) => new Date(v).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' });

function mensagemRetirada(r) {
  const p = r && r.pedido;
  if (!r || !r.retirada) return '';
  if (r.retirada.estado === 'pronto') return 'Olá! O seu pedido ' + p + ' já está pronto para retirada. Pode vir buscar; se precisar combinar o horário, me avise.';
  if (r.retirada.estado === 'aguardando_nota') return 'Olá! O pedido ' + p + ' já está separado e conferido, só aguardando a emissão da nota fiscal para liberar a retirada. Assim que estiver pronto, aviso você.';
  return '';
}

function decorar(r, opcoes) {
  if (!r || !r.achado || !r.resumo || !Array.isArray(r.etapas)) return r;
  const agora = opcoes && opcoes.agora instanceof Date ? opcoes.agora : new Date();
  const d = r.detalhes || {};
  if (r.resumo.nivel === 'concluido' || d.despachadoEm) return r;
  const feita = (cod) => r.etapas.some((e) => e.cod === cod && e.estado === 'feita');
  const saiu = feita('saida') || Boolean(d.saidaEm);
  const soCambuci = String(d.armazem || '') === 'Cambuci';
  const ocAberta = Boolean(r.ocorrencia && !r.ocorrencia.resolvida);

  // 1) retirada
  if (soCambuci && ehRetirada(d.transportadora) && saiu && !ocAberta) {
    const nf = Boolean(d.nf) || feita('fat');
    const desp = r.etapas.find((e) => e.cod === 'desp');
    if (nf) {
      r.retirada = { estado: 'pronto', desde: d.saidaEm || '', texto: 'Pronto para o cliente retirar' + (d.saidaEm ? ' (na expedição desde ' + ddmm(d.saidaEm) + ' às ' + hhmm(d.saidaEm) + ')' : '') + '.' };
      r.resumo.nivel = 'pronto'; r.resumo.texto = r.retirada.texto;
      if (desp && desp.estado === 'atual') { desp.titulo = 'Pronto para retirada'; desp.nota = 'O cliente pode retirar na expedição.'; }
    } else {
      r.retirada = { estado: 'aguardando_nota', desde: d.saidaEm || '', texto: 'Na expedição, aguardando a nota fiscal para liberar a retirada.' };
      r.resumo.texto = r.retirada.texto;
    }
    r.mensagemCliente = mensagemRetirada(r);
  }

  // 2) risco de não cumprir o corte de saída do dia
  if (soCambuci && !saiu && !(opcoes && opcoes.enviado)) { // status "Enviado" no SC9 = já despachado
    const etapaAtual = r.etapas.find((e) => e.estado === 'atual');
    const cod = !feita('sep') ? (etapaAtual && etapaAtual.cod === 'sep' && /^Em separa/.test(etapaAtual.titulo || '') ? 'em_separacao' : 'a_separar') : !feita('conf') ? 'a_conferir' : 'aguardando_expedicao';
    const liberadoDia = d.liberadoEm ? PF.relogio(d.liberadoEm) : null;
    const hoje = PF.relogio(agora);
    if (liberadoDia && hoje && RH.dentroDoEscopo(liberadoDia.dia, hoje.dia)) {
      const a = RH.avaliarEtapa({ etapa: cod, desde: r.paradoDesde || d.liberadoEm, transportadora: d.transportadora, agora });
      if (a.aviso) r.riscoHoje = { nivel: a.situacao, limite: a.limite, minutos: a.minutos, causa: a.causa, texto: a.aviso };
    }
  }
  return r;
}

module.exports = { decorar, ehRetirada, mensagemRetirada };
