/* Conector do bot de WhatsApp: orquestração (o "o que fazer com cada mensagem"), SEM Baileys e SEM rede própria.
 * Tudo que toca o mundo de fora entra por injeção (sc9, enviar, presenca, armazem, agora, rnd, esperar, log), então os testes usam falsos.
 *
 * Regras (as de proteção do número primeiro):
 *  - SÓ RESPONDE a quem escreveu. Nunca inicia conversa, nunca manda em massa, nunca envia mídia ou link.
 *  - Em MODO "sombra" (o padrão) lê, entrega ao SC9 (a Central recebe o item e a resposta sugerida) e NÃO envia nada ao WhatsApp.
 *  - Ritmo lento e variável: espera antes de responder, "digitando…" proporcional ao texto, no mínimo 6 s entre quaisquer duas mensagens enviadas.
 *  - Tetos por dia (total e por contato). Estourou: para de responder até o dia seguinte (a mensagem fica na fila).
 *  - Quem o SC9 não reconhece como cadastrado NÃO recebe resposta (a não ser que RESPONDER_DESCONHECIDOS=1).
 *  - Fora do horário (padrão seg–sex 08:00–17:30): guarda a mensagem na fila, manda UMA mensagem de ausência por contato por janela (só para quem já foi
 *    reconhecido como cadastrado) e, ao abrir, processa a fila em ordem. */
'use strict';
const L = require('./logica.js');

const MAX_VISTOS = 3000;

function criarOrquestrador(d) {
  const cfg = d.cfg, agora = () => d.agora(), log = (n, t) => (d.log ? d.log(n, t) : undefined);
  const ler = async (nome, padrao) => { try { const v = await d.armazem.ler(nome); return v == null ? padrao : v; } catch { return padrao; } };
  const gravar = async (nome, obj) => { try { await d.armazem.gravar(nome, obj); } catch (e) { log('erro', 'Não consegui gravar ' + nome + ': ' + (e && e.message)); } };

  let carregado = false, fila = [], vistos = [], conhecidos = [], ausencias = {}, pausas = {}, humanoUltimo = {}, ultimaEntrada = {}, quietoAte = 0, drenarApos = 0, envios = L.estadoNovo(''), ultimoEnvio = 0, fechado = false;
  let corrente = Promise.resolve();
  const serial = (fn) => { const p = corrente.then(fn, fn); corrente = p.catch(() => {}); return p; };

  async function carregar() {
    if (carregado) return;
    fila = await ler('fila.json', []); vistos = await ler('vistos.json', []); conhecidos = await ler('conhecidos.json', []);
    const est = await ler('estado.json', {}); ausencias = est.ausencias || {}; pausas = est.pausas && typeof est.pausas === 'object' ? est.pausas : {}; humanoUltimo = est.humanoUltimo && typeof est.humanoUltimo === 'object' ? est.humanoUltimo : {}; ultimaEntrada = est.ultimaEntrada && typeof est.ultimaEntrada === 'object' ? est.ultimaEntrada : {}; if (est.avisosInternos && typeof est.avisosInternos === 'object') Object.assign(avisosInternos, { dia: String(est.avisosInternos.dia || ''), n: est.avisosInternos.n || {}, vistos: est.avisosInternos.vistos || {} }); envios = est.envios || L.estadoNovo('');
    if (!Array.isArray(fila)) fila = []; if (!Array.isArray(vistos)) vistos = []; if (!Array.isArray(conhecidos)) conhecidos = [];
    carregado = true;
  }
  const salvarFila = () => gravar('fila.json', fila);
  const salvarEstado = () => gravar('estado.json', { envios, ausencias, pausas, humanoUltimo, ultimaEntrada, avisosInternos });
  const marcarVisto = async (id) => { vistos.push(id); if (vistos.length > MAX_VISTOS) vistos = vistos.slice(vistos.length - MAX_VISTOS); await gravar('vistos.json', vistos); };
  const hoje = () => L.partesSP(agora()).dia;
  const LIMITE_AVISOS_INTERNOS_DIA = 10, avisosInternos = { dia: '', n: {}, vistos: {} };
  const PAUSA_HUMANO_MS = Math.max(1, Math.round(Number(cfg.pausaHumanoMin) || 60)) * 60e3; // um humano da equipe falou na conversa: o bot fica quieto por 1 h depois da última fala dele
  const pausado = (tel) => Number(pausas[tel]) > agora();
  const jaRespondidaPorHumano = (m) => Number(humanoUltimo[m.telefone]) >= Number(m.hora || 0); // um humano escreveu na conversa depois desta mensagem do cliente
  const iso = (ms) => new Date(ms).toISOString();

  /* envio com ritmo humano; devolve true se enviou */
  async function enviarComRitmo(jid, texto, contato, rotulo, proativo) {
    const dia = hoje(), pode = L.podeEnviar(envios, contato, dia, cfg.limites, proativo);
    if (!pode.ok) { log('aviso', 'Não enviei (' + pode.motivo + '). A mensagem fica para o próximo dia.'); return false; }
    if (quietoAte > agora()) await d.esperar(quietoAte - agora()); // acabou de reconectar: espera o modo quieto passar antes de falar
    const falta = ultimoEnvio + L.intervaloEntreEnvios(d.rnd) - agora();
    if (falta > 0) await d.esperar(falta);
    await d.esperar(L.atrasoAntesDeResponder(d.rnd));
    const cedeAoHumano = rotulo !== 'aviso interno' && pausado(contato); // um humano pode ter respondido enquanto o bot esperava: nunca falar por cima
    const desiste = () => { log('info', 'Humano entrou na conversa com ***' + String(contato).slice(-4) + ' enquanto eu esperava: não envio (' + rotulo + ').'); return false; };
    if (cedeAoHumano) return desiste();
    try {
      await d.presenca.digitando(jid);
      await d.esperar(L.atrasoDigitando(texto, d.rnd));
      await d.presenca.parou(jid);
      if (rotulo !== 'aviso interno' && pausado(contato)) return desiste();
      await d.enviar(jid, texto);
    } catch (e) { log('erro', 'Falha ao enviar (' + rotulo + '): ' + (e && e.message)); return false; }
    ultimoEnvio = agora();
    envios = L.contarEnvio(envios, contato, dia, proativo); await salvarEstado();
    log('info', 'Enviado (' + rotulo + ') a ***' + String(contato).slice(-4) + ' · ' + envios.total + ' hoje');
    return true;
  }

  /* Mensagem que chegou em outro dia (noite, fim de semana) e só agora é respondida: avisa que foi vista, sem pedir desculpa de "atraso". */
  const NOMES_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
  function abrirComContexto(m, texto) {
    const antes = L.partesSP(m.hora || agora()), agoraP = L.partesSP(agora());
    if (antes.dia === agoraP.dia) return texto;
    const ontem = L.partesSP(agora() - 24 * 3600e3).dia, quando = antes.dia === ontem ? 'ontem' : (NOMES_DIA[antes.dow] || 'outro dia');
    const saud = agoraP.hh < 12 ? 'Bom dia' : agoraP.hh < 18 ? 'Boa tarde' : 'Boa noite';
    return saud + '! Vi sua mensagem de ' + quando + '. ' + String(texto).replace(/^\s*(?:bom dia|boa tarde|boa noite)[!,.]?\s*/i, '');
  }

  /* Uma mensagem entra no SC9 e, se for o caso, é respondida. Devolve 'ok' | 'adiado' | 'descartada'. */
  async function processar(m) {
    const corpo = { id: m.id, telefone: '+' + m.telefone, texto: m.texto || '', hora: iso(m.hora || agora()), tipo: m.tipo || 'text', nome: m.nome || '' };
    const img = m.tipo === 'image' && d.imagemDe ? d.imagemDe(m.id) : null; if (img) corpo.imagem = img;
    let r;
    try { r = await d.sc9.ingest(corpo); } catch (e) { log('aviso', 'SC9 inacessível; mantenho na fila: ' + (e && e.message)); return 'adiado'; }
    if (r.status === 401 || r.status === 404) { log('erro', 'O SC9 recusou o conector (HTTP ' + r.status + '). Confira WHATSAPP_INGEST_TOKEN e BOT_WHATSAPP_ATIVO=1. Mantenho na fila.'); return 'adiado'; }
    if (r.status === 429 || r.status >= 500) { log('aviso', 'SC9 respondeu HTTP ' + r.status + '; tento de novo depois.'); return 'adiado'; }
    if (!r.ok) { log('aviso', 'SC9 recusou a mensagem (HTTP ' + r.status + '); descartada.'); return 'descartada'; }
    const x = r.dados || {};
    if (x.autorizada && !conhecidos.includes(m.telefone)) { conhecidos.push(m.telefone); await gravar('conhecidos.json', conhecidos); }
    const resposta = String(x.respostaSugerida || '').trim();
    if (x.duplicada) return 'ok';
    // o servidor já marcou estes avisos internos como decididos (não repete em 3 h): com humano na conversa ou sem resposta ao cliente, o Retira/Expedição ainda precisa receber
    if (!resposta) { if (cfg.modo === 'responde') await enviarAvisosInternos(x.encaminhar); return 'ok'; }
    if (jaRespondidaPorHumano(m)) { log('info', 'Mensagem de ***' + m.telefone.slice(-4) + ' já foi respondida por um humano da equipe: não respondo (ela já foi para a Central).'); if (cfg.modo === 'responde') await enviarAvisosInternos(x.encaminhar); return 'ok'; }
    if (pausado(m.telefone)) { log('info', 'Humano na conversa com ***' + m.telefone.slice(-4) + ': não respondo até ' + new Date(pausas[m.telefone]).toISOString().slice(11, 16) + ' UTC (a mensagem já foi para a Central).'); if (cfg.modo === 'responde') await enviarAvisosInternos(x.encaminhar); return 'ok'; }
    if (!x.autorizada && !cfg.responderDesconhecidos) { log('info', 'Número não cadastrado: sem resposta (RESPONDER_DESCONHECIDOS desligado).'); return 'ok'; }
    if (cfg.modo !== 'responde') { log('info', 'SOMBRA: responderia a ***' + m.telefone.slice(-4) + ' com ' + resposta.length + ' caracteres (nada foi enviado).'); return 'ok'; }
    const enviou = await enviarComRitmo(m.jid, abrirComContexto(m, resposta), m.telefone, 'resposta', false);
    if (!enviou) return 'adiado';
    if (x.item && x.item.id) { try { await d.sc9.respondida({ acao: 'respondida', id: m.id, item: x.item.id }); } catch (e) { log('aviso', 'Não consegui marcar o item como respondido: ' + (e && e.message)); } }
    await enviarAvisosInternos(x.encaminhar);
    return 'ok';
  }

  /* avisos internos (Retira e Expedição): só para números liberados em ENCAMINHAR_PERMITIDOS, no mesmo ritmo humano */
  async function enviarAvisosInternos(lista, max = 3) {
    const permitidos = cfg.encaminharPermitidos || [];
    for (const e of (Array.isArray(lista) ? lista : []).slice(0, max)) {
      const tel = String((e && e.para) || '').replace(/\D/g, ''), txt = String((e && e.texto) || '').trim().slice(0, 900);
      if (!tel || !txt) continue;
      if (!permitidos.includes(tel)) { log('aviso', 'Aviso interno para ***' + tel.slice(-4) + ' não enviado: número fora de ENCAMINHAR_PERMITIDOS.'); continue; }
      const chave = tel + '|' + String((e && e.pedido) || txt.slice(0, 40)), dia = hoje();
      if (avisosInternos.dia !== dia) { avisosInternos.dia = dia; avisosInternos.n = {}; avisosInternos.vistos = {}; }
      if (avisosInternos.vistos[chave] && agora() - avisosInternos.vistos[chave] < 3 * 3600e3) continue; // o mesmo aviso não sai duas vezes em 3 h (vale também depois de o servidor dormir)
      if ((avisosInternos.n[tel] || 0) >= LIMITE_AVISOS_INTERNOS_DIA) { log('aviso', 'Aviso interno para ***' + tel.slice(-4) + ' não enviado: teto diário de ' + LIMITE_AVISOS_INTERNOS_DIA + ' atingido.'); continue; }
      if (await enviarComRitmo(tel + '@s.whatsapp.net', txt, tel, 'aviso interno', false)) { avisosInternos.vistos[chave] = agora(); avisosInternos.n[tel] = (avisosInternos.n[tel] || 0) + 1; }
    }
  }

  /* Em horário comercial: pergunta ao SC9 quais pedidos que não estavam na base na hora (retirada/cobrança) já apareceram e avisa Retira/Expedição. */
  async function reverificar() {
    if (!L.aberto(agora(), cfg.horario) || cfg.modo !== 'responde') return 0;
    return serial(async () => {
      let r; try { r = await d.sc9.ingest({ acao: 'reverificar' }); } catch (e) { log('aviso', 'Reconferência: SC9 inacessível (' + (e && e.message) + ').'); return 0; }
      const lista = r && r.ok && r.dados && Array.isArray(r.dados.encaminhar) ? r.dados.encaminhar.slice(0, 10) : [];
      if (lista.length) { log('info', 'Reconferência: ' + lista.length + ' pedido(s) apareceram no SC9; avisando a equipe interna.'); await enviarAvisosInternos(lista, 10); }
      return lista.length;
    });
  }

  async function ausencia(m) {
    if (!cfg.ausenciaAtiva) return;
    if (pausado(m.telefone)) return;
    if (!conhecidos.includes(m.telefone) && !cfg.ausenciaParaTodos) return; // só para quem já foi reconhecido como cadastrado
    const janela = L.chaveJanelaFechada(agora(), cfg.horario);
    if (ausencias[m.telefone] === janela) return;
    if (cfg.modo !== 'responde') { log('info', 'SOMBRA: mandaria a mensagem de ausência a ***' + m.telefone.slice(-4) + ' (nada foi enviado).'); return; }
    ausencias[m.telefone] = janela;
    for (const k of Object.keys(ausencias)) if (Number(ausencias[k]) < agora()) delete ausencias[k]; // janelas antigas
    await salvarEstado();
    const ok = await enviarComRitmo(m.jid, cfg.ausenciaTexto, m.telefone, 'ausência', false);
    if (!ok) { delete ausencias[m.telefone]; await salvarEstado(); }
  }

  /* Entrada: uma mensagem nova do WhatsApp (já filtrada: conversa individual, não enviada por nós, tipo reconhecido). */
  async function receber(m) {
    await carregar();
    if (!m || !m.id || !m.telefone) return 'ignorada';
    if (vistos.includes(m.id) || fila.some((x) => x.id === m.id)) return 'repetida';
    const idadeH = (agora() - (m.hora || agora())) / 3600e3;
    if (idadeH <= (cfg.limites.janelaProativoH || 24) && Number(m.hora || agora()) > (Number(ultimaEntrada[m.telefone]) || 0)) { ultimaEntrada[m.telefone] = m.hora || agora(); for (const k of Object.keys(ultimaEntrada)) if (agora() - Number(ultimaEntrada[k]) > 72 * 3600e3) delete ultimaEntrada[k]; await salvarEstado(); } // última vez que ELA falou: só então o bot pode avisar sozinho
    if (idadeH > cfg.limites.idadeMaximaH) { log('info', 'Mensagem antiga demais (' + Math.round(idadeH) + ' h): ignorada.'); await marcarVisto(m.id); return 'antiga'; }
    if (L.aberto(agora(), cfg.horario)) {
      return serial(async () => {
        const r = await processar(m);
        if (r === 'adiado') { fila = L.enfileirar(fila, m); await salvarFila(); return 'adiada'; }
        await marcarVisto(m.id); return r === 'ok' ? 'processada' : 'descartada';
      });
    }
    if (L.filaCheia(fila, m.telefone, conhecidos.includes(m.telefone))) { log('aviso', 'Fila: número não reconhecido com mensagens demais; ignorada (***' + m.telefone.slice(-4) + ').'); await marcarVisto(m.id); return 'ignorada'; }
    fila = L.enfileirar(fila, m); await salvarFila();
    log('info', 'Fora do horário: mensagem de ***' + m.telefone.slice(-4) + ' guardada para a próxima abertura (' + fila.length + ' na fila).');
    await serial(() => ausencia(m));
    return 'enfileirada';
  }

  /* Um humano da equipe escreveu na conversa (pelo celular ou pelo WhatsApp Web): o bot só volta a responder 1 h depois da última fala dele. Só vale fala recente. */
  async function humanoEntrou({ telefone, hora }) {
    await carregar();
    if (!telefone) return false;
    const quando = Number(hora) || agora(), ate = quando + PAUSA_HUMANO_MS;
    if (agora() - quando < 72 * 3600e3 && quando > (Number(humanoUltimo[telefone]) || 0)) { // lembra a última fala do humano: mensagem do cliente anterior a ela já foi respondida
      humanoUltimo[telefone] = quando;
      for (const k of Object.keys(humanoUltimo)) if (agora() - Number(humanoUltimo[k]) > 72 * 3600e3) delete humanoUltimo[k];
      await salvarEstado();
    }
    if (ate <= agora() || ate <= (Number(pausas[telefone]) || 0)) return false; // fala antiga (histórico) ou que não estende a pausa
    pausas[telefone] = ate;
    for (const k of Object.keys(pausas)) if (Number(pausas[k]) <= agora()) delete pausas[k];
    await salvarEstado();
    log('info', 'Humano entrou na conversa com ***' + String(telefone).slice(-4) + ': o bot fica quieto nesta conversa por 1 h.');
    return true;
  }

  /* Avisos proativos às vendedoras (08:00 às 18:05): o SC9 devolve o que há de novo e cada aviso sai uma única vez.
     'acompanhar' = o pedido em que ela pediu prioridade mudou de etapa; 'respostas_equipe' = a logística respondeu algo na Central. */
  const adiados = { acompanhar: [], respostas_equipe: [] }; // avisos que esperam o humano sair da conversa (só em memória)
  async function avisosProativos(acao, rotulo) {
    if (!L.aberto(agora(), cfg.horario) || quietoAte > agora()) return 0; // só em dia útil e dentro do horário de atendimento (nunca fim de semana, feriado ou fora do expediente) e nunca logo depois de reconectar
    return serial(async () => {
      let r; try { r = await d.sc9.ingest({ acao }); } catch (e) { log('aviso', rotulo + ': SC9 inacessível (' + (e && e.message) + ').'); return 0; }
      const novos = r && r.ok && r.dados && Array.isArray(r.dados.avisos) ? r.dados.avisos.slice(0, 20) : [];
      const avisos = adiados[acao].splice(0).concat(novos).slice(0, 40); // o servidor já marcou estes como avisados: o que ficou esperando (humano na conversa, ou ela não fala com o bot há mais de 24 h) sai assim que possível
      let n = 0;
      for (const a of avisos) {
        const tel = String(a && a.tel || '').replace(/\D/g, ''), txt = String(a && a.texto || '').slice(0, 900);
        if (!tel || !txt) continue;
        if (!a._t) a._t = agora();
        if (agora() - a._t > 72 * 3600e3) { log('info', rotulo + ' de ***' + tel.slice(-4) + ' descartado: esperou mais de 3 dias.'); continue; }
        if (pausado(tel)) { log('info', rotulo + ' de ***' + tel.slice(-4) + ' fica esperando: há um humano na conversa.'); adiados[acao].push(a); continue; }
        if (!conhecidos.includes(tel)) { log('aviso', rotulo + ' ignorado: ***' + tel.slice(-4) + ' nunca falou com o bot.'); continue; }
        if (!L.dentroDaJanela(ultimaEntrada[tel], agora(), cfg.limites)) { log('info', rotulo + ' de ***' + tel.slice(-4) + ' fica esperando: ela não fala com o bot há mais de ' + (cfg.limites.janelaProativoH || 24) + ' h.'); adiados[acao].push(a); continue; }
        if (!L.podeEnviar(envios, tel, hoje(), cfg.limites, true).ok) { adiados[acao].push(a); continue; } // teto diário de avisos sozinhos para esta pessoa: fica para amanhã
        if (cfg.modo !== 'responde') { log('info', 'SOMBRA: avisaria ***' + tel.slice(-4) + ' (' + rotulo + '; nada foi enviado).'); continue; }
        if (await enviarComRitmo(tel + '@s.whatsapp.net', txt, tel, rotulo, true)) n++;
      }
      return n;
    });
  }
  const acompanhar = () => avisosProativos('acompanhar', 'aviso de etapa do pedido');
  const respostasEquipe = () => avisosProativos('respostas_equipe', 'resposta da equipe');

  /* Chamado a cada minuto: dentro do horário, esvazia a fila em ordem. */
  async function tick() {
    await carregar();
    const abertoAgora = L.aberto(agora(), cfg.horario);
    if (fechado === abertoAgora) { fechado = !abertoAgora; log('info', abertoAgora ? 'Horário de atendimento aberto.' : 'Fora do horário de atendimento: só guardo as mensagens.'); if (abertoAgora && fila.length && cfg.esperaAbertura !== false) { drenarApos = agora() + L.esperaAbertura(d.rnd); log('info', 'Fila de ' + fila.length + ' mensagem(ns): começo a responder daqui a ' + Math.round((drenarApos - agora()) / 60e3) + ' min (sem rajada na abertura).'); } }
    if (!abertoAgora || !fila.length || agora() < drenarApos || quietoAte > agora()) return { processadas: 0, restantes: fila.length };
    return serial(async () => {
      let feitas = 0;
      for (const m of fila.slice()) {
        if (!L.aberto(agora(), cfg.horario)) break;
        const idadeH = (agora() - (m.hora || agora())) / 3600e3;
        let r = 'descartada';
        if (idadeH <= cfg.limites.idadeMaximaH) r = await processar(m);
        if (r === 'adiado') { log('aviso', 'Parei a fila: ' + fila.length + ' mensagem(ns) ficaram para a próxima tentativa.'); break; }
        fila = L.retirar(fila, m.id); await salvarFila(); await marcarVisto(m.id); feitas++;
      }
      return { processadas: feitas, restantes: fila.length };
    });
  }

  const reconectou = () => { quietoAte = agora() + 2 * 60e3; }; // modo quieto: 2 min sem enviar depois de cada reconexão
  return { receber, humanoEntrou, reconectou, ehConhecido: (tel) => conhecidos.includes(tel), tick, acompanhar, respostasEquipe, reverificar, carregar, estado: () => ({ fila: fila.length, enviosHoje: L.estadoDoDia(envios, hoje()).total, conhecidos: conhecidos.length, aberto: L.aberto(agora(), cfg.horario) }) };
}

module.exports = { criarOrquestrador };
