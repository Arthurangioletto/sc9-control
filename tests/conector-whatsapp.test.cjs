/* Conector do bot de WhatsApp (conector-whatsapp/): regras puras e orquestração, com WhatsApp e SC9 de mentira (nada de rede, nada de Baileys). */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../conector-whatsapp/logica.js');
const { criarOrquestrador } = require('../conector-whatsapp/orquestrador.js');

const H = L.lerHorario({});                                    // seg–sex 08:00–17:30
const em = (dia, hh, mm) => L.msDeSP(dia, hh, mm);
// calendário de dezembro/2026: 07 seg, 08 ter, 09 qua, 10 qui, 11 sex, 12 sáb, 13 dom, 14 seg, 15 ter, 25 sex (Natal)

test('horário comercial: segunda a sexta, 08:00 às 17:30 (Brasília); sábado, domingo e feriado fechados', () => {
  assert.equal(L.aberto(em('2026-12-07', 7, 59), H), false);
  assert.equal(L.aberto(em('2026-12-07', 8, 0), H), true);
  assert.equal(L.aberto(em('2026-12-07', 17, 29), H), true);
  assert.equal(L.aberto(em('2026-12-07', 17, 30), H), false);
  assert.equal(L.aberto(em('2026-12-12', 10, 0), H), false, 'sábado');
  assert.equal(L.aberto(em('2026-12-13', 10, 0), H), false, 'domingo');
  const comFeriado = L.lerHorario({ FERIADOS: '2026-12-25, 2027-01-01' });
  assert.equal(L.aberto(em('2026-12-25', 10, 0), comFeriado), false);
  assert.equal(L.aberto(em('2026-12-25', 10, 0), H), true, 'sem a lista de feriados, sexta normal');
});
test('horário: o fuso do servidor não importa (cálculo em America/Sao_Paulo) e o ida-e-volta de msDeSP é exato', () => {
  const ms = em('2026-12-09', 8, 0);
  assert.equal(new Date(ms).toISOString(), '2026-12-09T11:00:00.000Z');
  const p = L.partesSP(ms); assert.deepEqual([p.dia, p.hh, p.mm, p.dow], ['2026-12-09', 8, 0, 3]);
  assert.equal(L.somaDias('2026-12-31', 1), '2027-01-01'); assert.equal(L.somaDias('2026-02-28', 1), '2026-03-01');
});
test('próxima abertura: sexta 17:31 -> segunda 08:00; antes da abertura -> mesmo dia; aberto -> o próprio instante; feriado é pulado', () => {
  assert.equal(L.proximaAbertura(em('2026-12-11', 17, 31), H), em('2026-12-14', 8, 0));
  assert.equal(L.proximaAbertura(em('2026-12-07', 7, 0), H), em('2026-12-07', 8, 0));
  assert.equal(L.proximaAbertura(em('2026-12-09', 12, 0), H), em('2026-12-09', 12, 0));
  assert.equal(L.proximaAbertura(em('2026-12-12', 9, 0), H), em('2026-12-14', 8, 0), 'sábado -> segunda');
  const seg14Feriado = L.lerHorario({ FERIADOS: '2026-12-14' });
  assert.equal(L.proximaAbertura(em('2026-12-11', 18, 0), seg14Feriado), em('2026-12-15', 8, 0));
  assert.equal(L.chaveJanelaFechada(em('2026-12-11', 20, 0), H), L.chaveJanelaFechada(em('2026-12-13', 9, 0), H), 'o fim de semana inteiro é UMA janela');
});
test('configuração do horário: valores inválidos voltam ao padrão', () => {
  const x = L.lerHorario({ HORARIO_INICIO: 'abc', HORARIO_FIM: '07:00', HORARIO_DIAS: '' });
  assert.equal(x.ini, 8 * 60); assert.equal(x.fim, 17 * 60 + 30); assert.deepEqual(x.dias, [1, 2, 3, 4, 5]);
  const y = L.lerHorario({ HORARIO_INICIO: '09:15', HORARIO_FIM: '18:00', HORARIO_DIAS: '1,2,3,4,5,6' });
  assert.equal(y.ini, 555); assert.equal(y.fim, 1080); assert.ok(y.dias.includes(6));
});

test('telefone a partir do JID: só conversa individual; contato "LID" usa o telefone alternativo; grupo, status e canal são ignorados', () => {
  assert.equal(L.telefoneDoJid('5511992842509@s.whatsapp.net'), '5511992842509');
  assert.equal(L.telefoneDoJid('5511992842509:12@s.whatsapp.net'), '5511992842509');
  assert.equal(L.telefoneDoJid('123456789@lid'), '');
  assert.equal(L.telefoneDaChave({ remoteJid: '987654321@lid', remoteJidAlt: '5511900000001@s.whatsapp.net' }), '5511900000001');
  assert.equal(L.telefoneDaChave({ remoteJid: '5511900000002@s.whatsapp.net' }), '5511900000002');
  assert.equal(L.telefoneDaChave({ remoteJid: '987654321@lid' }), '');
  assert.ok(L.ehConversaIndividual('5511900000001@s.whatsapp.net')); assert.ok(L.ehConversaIndividual('1@lid'));
  for (const j of ['120363000000000000@g.us', 'status@broadcast', '1203630@newsletter', '', undefined]) assert.equal(L.ehConversaIndividual(j), false, String(j));
});
test('leitura da mensagem: texto, legenda, nome do arquivo (PV_370142.pdf), mensagem temporária; reação e protocolo são ignorados', () => {
  assert.deepEqual(L.lerMensagem({ conversation: 'como está o 123456?' }), { tipo: 'text', texto: 'como está o 123456?' });
  assert.deepEqual(L.lerMensagem({ extendedTextMessage: { text: 'oi' } }), { tipo: 'text', texto: 'oi' });
  assert.deepEqual(L.lerMensagem({ imageMessage: { caption: 'pedido 400001' } }), { tipo: 'image', texto: 'pedido 400001' });
  assert.deepEqual(L.lerMensagem({ documentMessage: { fileName: 'PV_370142.pdf', caption: '' } }), { tipo: 'document', texto: 'PV_370142.pdf' });
  assert.deepEqual(L.lerMensagem({ documentWithCaptionMessage: { message: { documentMessage: { fileName: 'PV_1.pdf', caption: 'urgente' } } } }), { tipo: 'document', texto: 'urgente PV_1.pdf' });
  assert.deepEqual(L.lerMensagem({ ephemeralMessage: { message: { conversation: 'temporária' } } }), { tipo: 'text', texto: 'temporária' });
  assert.deepEqual(L.lerMensagem({ audioMessage: { ptt: true } }), { tipo: 'audio', texto: '' });
  assert.equal(L.lerMensagem({ reactionMessage: { text: '👍' } }), null);
  assert.equal(L.lerMensagem({ protocolMessage: { type: 0 } }), null);
  assert.equal(L.lerMensagem(null), null);
  assert.equal(L.lerMensagem({ conversation: 'x'.repeat(9000) }).texto.length, L.MAX_TEXTO);
  assert.equal(L.segundosDaMensagem({ toNumber: () => 1700000000 }), 1700000000); assert.equal(L.segundosDaMensagem('1700000001'), 1700000001); assert.equal(L.segundosDaMensagem(undefined), 0);
});

test('ritmo humano: esperas dentro dos limites e proporcionais ao texto', () => {
  assert.equal(L.atrasoAntesDeResponder(() => 0), 2500); assert.equal(L.atrasoAntesDeResponder(() => 1), 7500);
  assert.equal(L.atrasoDigitando('oi', () => 0), 1800, 'mínimo');
  assert.ok(L.atrasoDigitando('x'.repeat(100), () => 0) > L.atrasoDigitando('x'.repeat(20), () => 0));
  assert.equal(L.atrasoDigitando('x'.repeat(5000), () => 1), 10000, 'teto');
  assert.ok(L.intervaloEntreEnvios(() => 0) >= 6000); assert.ok(L.intervaloEntreEnvios(() => 1) <= 12000);
});
test('tetos de envio: total por dia e por contato; novo dia zera', () => {
  const lim = { porDia: 3, porContatoDia: 2 };
  let e = L.estadoNovo('2026-12-09');
  assert.ok(L.podeEnviar(e, 'a', '2026-12-09', lim).ok);
  e = L.contarEnvio(e, 'a', '2026-12-09'); e = L.contarEnvio(e, 'a', '2026-12-09');
  assert.equal(L.podeEnviar(e, 'a', '2026-12-09', lim).ok, false, 'contato');
  assert.ok(L.podeEnviar(e, 'b', '2026-12-09', lim).ok);
  e = L.contarEnvio(e, 'b', '2026-12-09');
  assert.equal(L.podeEnviar(e, 'c', '2026-12-09', lim).ok, false, 'total');
  assert.ok(L.podeEnviar(e, 'a', '2026-12-10', lim).ok, 'dia seguinte');
  assert.deepEqual(L.lerLimites({ LIMITE_ENVIOS_DIA: '-5', LIMITE_ENVIOS_CONTATO_DIA: 'x' }), { porDia: 250, porContatoDia: 15, idadeMaximaH: 72, proativoContatoDia: 6, janelaProativoH: 24 });
});
test('reconexão: PARA quando o WhatsApp desconecta o aparelho (401), recusa (403), outra instância (440) ou versão incompatível (411); o resto tem espera crescente e limite', () => {
  const meio = () => 0.5;
  for (const c of [401, 403, 411, 440, 500]) { const d = L.decidirReconexao(c, 0, meio); assert.equal(d.acao, 'parar', String(c)); assert.ok(d.motivo.length > 20); }
  assert.equal(L.decidirReconexao(515, 0, meio).acao, 'reconectar'); assert.equal(L.decidirReconexao(515, 0, meio).esperaMs, 3000); assert.equal(L.decidirReconexao(515, 3, meio).acao, 'parar', 'laço de 515');
  assert.equal(L.decidirReconexao(428, 0, meio).esperaMs, 5000); assert.equal(L.decidirReconexao(428, 1, meio).esperaMs, 10000); assert.equal(L.decidirReconexao(428, 8, meio).esperaMs, 300000);
  assert.equal(L.decidirReconexao(408, 12, meio).acao, 'parar', 'muitas falhas seguidas');
  const j = L.decidirReconexao(428, 0, () => 0).esperaMs, k = L.decidirReconexao(428, 0, () => 0.999).esperaMs; assert.ok(j >= 4000 && k <= 6000 && j < k, 'jitter de ±20%');
});
test('anti-ban: aviso sozinho só dentro de 24 h da última fala dela, teto de avisos por contato, fila não enche com estranho, espera na abertura', () => {
  const lim = L.lerLimites({}), t = Date.parse('2026-12-14T12:00:00Z');
  assert.ok(L.dentroDaJanela(t - 3600e3, t, lim)); assert.equal(L.dentroDaJanela(t - 25 * 3600e3, t, lim), false); assert.equal(L.dentroDaJanela(undefined, t, lim), false);
  let e = L.estadoNovo('d'); for (let i = 0; i < 6; i++) e = L.contarEnvio(e, 'a', 'd', true);
  assert.equal(L.podeEnviar(e, 'a', 'd', lim, true).ok, false, '6 avisos sozinhos no dia'); assert.ok(L.podeEnviar(e, 'a', 'd', lim, false).ok, 'resposta a ela continua livre');
  let f = []; for (let i = 0; i < 3; i++) f = L.enfileirar(f, { id: 'x' + i, telefone: '5511900000000' });
  assert.equal(L.filaCheia(f, '5511900000000', false), true); assert.equal(L.filaCheia(f, '5511900000000', true), false); assert.equal(L.filaCheia(f, '5511911111111', false), false);
  assert.ok(L.esperaAbertura(() => 0) === 180000 && L.esperaAbertura(() => 1) === 720000);
});
test('fila: sem duplicar, ordem de chegada, teto de mensagens', () => {
  let f = []; f = L.enfileirar(f, { id: 'a' }); f = L.enfileirar(f, { id: 'b' }); f = L.enfileirar(f, { id: 'a' });
  assert.deepEqual(f.map((x) => x.id), ['a', 'b']); assert.deepEqual(L.retirar(f, 'a').map((x) => x.id), ['b']);
  let g = []; for (let i = 0; i < L.MAX_FILA + 20; i++) g = L.enfileirar(g, { id: 'm' + i });
  assert.equal(g.length, L.MAX_FILA); assert.equal(g[g.length - 1].id, 'm' + (L.MAX_FILA + 19));
});

/* ---------- orquestração com WhatsApp e SC9 de mentira ---------- */
function montar(opc = {}) {
  const memoria = opc.memoria || new Map();
  const mundo = { t: opc.inicio || em('2026-12-09', 10, 0), enviados: [], presencas: [], chamadas: [], ingest: opc.ingest || (async () => ({ ok: true, status: 200, dados: { autorizada: true, duplicada: false, respostaSugerida: 'Oi! O pedido está em separação.', item: { id: 'it-1' } } })), logs: [] };
  const cfg = Object.assign({ modo: 'responde', horario: H, limites: Object.assign({}, L.LIMITES_PADRAO), ausenciaAtiva: true, ausenciaTexto: L.TEXTO_AUSENCIA_PADRAO, ausenciaParaTodos: false, responderDesconhecidos: false }, opc.cfg || {});
  const o = criarOrquestrador({
    cfg, agora: () => mundo.t, rnd: () => 0.5, log: (n, t) => mundo.logs.push(n + ': ' + t),
    esperar: async (ms) => { mundo.t += ms; if (mundo.aoEsperar) { const f = mundo.aoEsperar; mundo.aoEsperar = null; await f(); } },
    armazem: { ler: async (n) => (memoria.has(n) ? JSON.parse(memoria.get(n)) : null), gravar: async (n, v) => { memoria.set(n, JSON.stringify(v)); } },
    sc9: { ingest: async (c) => { mundo.chamadas.push(c); if (c.acao === 'respondida') return { ok: true, status: 200, dados: { ok: true } }; return mundo.ingest(c); }, respondida: async (c) => { mundo.chamadas.push(c); return { ok: true, status: 200, dados: { ok: true } }; } },
    enviar: async (jid, texto) => { mundo.enviados.push({ jid, texto, em: mundo.t }); },
    presenca: { digitando: async (j) => { mundo.presencas.push('digitando:' + j); }, parou: async (j) => { mundo.presencas.push('parou:' + j); } },
  });
  const msg = (id, texto, extra) => Object.assign({ id, jid: '5511900000001@s.whatsapp.net', telefone: '5511900000001', nome: 'Vera', tipo: 'text', texto: texto || 'cadê o 400001?', hora: mundo.t }, extra || {});
  return { o, mundo, msg, memoria, cfg };
}

test('dentro do horário, modo responde: entrega ao SC9, espera, "digita", envia a resposta do motor e avisa que o item foi respondido', async () => {
  const { o, mundo, msg } = montar();
  assert.equal(await o.receber(msg('m1')), 'processada');
  assert.equal(mundo.enviados.length, 1); assert.equal(mundo.enviados[0].texto, 'Oi! O pedido está em separação.'); assert.equal(mundo.enviados[0].jid, '5511900000001@s.whatsapp.net');
  assert.deepEqual(mundo.presencas, ['digitando:5511900000001@s.whatsapp.net', 'parou:5511900000001@s.whatsapp.net']);
  assert.ok(mundo.enviados[0].em - em('2026-12-09', 10, 0) >= 2500 + 1800, 'esperou antes de responder e "digitou"');
  const ing = mundo.chamadas[0]; assert.equal(ing.telefone, '+5511900000001'); assert.equal(ing.id, 'm1'); assert.equal(ing.tipo, 'text'); assert.match(ing.hora, /^2026-12-09T13:00:00/);
  assert.deepEqual(mundo.chamadas[1], { acao: 'respondida', id: 'm1', item: 'it-1' });
  assert.equal(o.estado().enviosHoje, 1);
});
test('MODO SOMBRA (padrão do conector): entrega ao SC9 e NÃO envia nada ao WhatsApp, nem presença', async () => {
  const { o, mundo, msg } = montar({ cfg: { modo: 'sombra' } });
  assert.equal(await o.receber(msg('s1')), 'processada');
  assert.equal(mundo.chamadas.length, 1); assert.equal(mundo.enviados.length, 0); assert.equal(mundo.presencas.length, 0);
  assert.ok(mundo.logs.some((l) => /SOMBRA/.test(l)));
});
test('quem o SC9 não reconhece não recebe resposta (a menos que RESPONDER_DESCONHECIDOS=1); resposta vazia e duplicada não enviam', async () => {
  const desconhecido = async () => ({ ok: true, status: 200, dados: { autorizada: false, respostaSugerida: 'Oi! Este número ainda não está liberado.' } });
  let a = montar({ ingest: desconhecido }); await a.o.receber(a.msg('d1')); assert.equal(a.mundo.enviados.length, 0);
  let b = montar({ ingest: desconhecido, cfg: { responderDesconhecidos: true } }); await b.o.receber(b.msg('d2')); assert.equal(b.mundo.enviados.length, 1);
  let c = montar({ ingest: async () => ({ ok: true, status: 200, dados: { autorizada: true, respostaSugerida: '' } }) }); await c.o.receber(c.msg('d3')); assert.equal(c.mundo.enviados.length, 0);
  let e = montar({ ingest: async () => ({ ok: true, status: 200, dados: { autorizada: true, duplicada: true, respostaSugerida: 'x' } }) }); await e.o.receber(e.msg('d4')); assert.equal(e.mundo.enviados.length, 0);
});
test('mensagem repetida (mesmo id) é ignorada; mensagem antiga demais também', async () => {
  const { o, mundo, msg } = montar();
  await o.receber(msg('r1')); assert.equal(await o.receber(msg('r1')), 'repetida'); assert.equal(mundo.enviados.length, 1);
  assert.equal(await o.receber(msg('velha', 'oi', { hora: mundo.t - 80 * 3600e3 })), 'antiga'); assert.equal(mundo.enviados.length, 1);
});
test('intervalo mínimo entre envios: nunca duas mensagens com menos de 6 s', async () => {
  const { o, mundo, msg } = montar();
  await o.receber(msg('i1')); await o.receber(msg('i2', 'e o 400002?', { jid: '5511900000002@s.whatsapp.net', telefone: '5511900000002' }));
  assert.equal(mundo.enviados.length, 2); assert.ok(mundo.enviados[1].em - mundo.enviados[0].em >= 6000);
});
test('teto diário: estourou, para de responder e a mensagem fica na fila para o dia seguinte', async () => {
  const { o, mundo, msg, memoria } = montar({ cfg: { limites: { porDia: 2, porContatoDia: 40, idadeMaximaH: 72 } } });
  await o.receber(msg('t1')); await o.receber(msg('t2')); assert.equal(mundo.enviados.length, 2);
  assert.equal(await o.receber(msg('t3')), 'adiada'); assert.equal(mundo.enviados.length, 2);
  assert.equal(JSON.parse(memoria.get('fila.json')).length, 1);
});
test('SC9 fora do ar ou recusando o token: a mensagem não se perde; volta na próxima rodada', async () => {
  let ligado = false;
  const { o, mundo, msg } = montar({ ingest: async () => { if (!ligado) throw new Error('rede'); return { ok: true, status: 200, dados: { autorizada: true, respostaSugerida: 'Oi! Em separação.', item: { id: 'it-9' } } }; } });
  assert.equal(await o.receber(msg('f1')), 'adiada'); assert.equal(o.estado().fila, 1); assert.equal(mundo.enviados.length, 0);
  ligado = true; const r = await o.tick(); assert.equal(r.processadas, 1); assert.equal(o.estado().fila, 0); assert.equal(mundo.enviados.length, 1);
  const tok = montar({ ingest: async () => ({ ok: false, status: 401, dados: { error: 'token inválido' } }) });
  assert.equal(await tok.o.receber(tok.msg('f2')), 'adiada'); assert.ok(tok.mundo.logs.some((l) => /WHATSAPP_INGEST_TOKEN/.test(l)));
});
test('fora do horário: guarda na fila (sem chamar o SC9), manda UMA ausência por contato por janela (só a quem já é conhecido) e responde tudo ao abrir', async () => {
  const memoria = new Map();
  // 1) em horário, o contato é reconhecido como cadastrado
  let m = montar({ memoria, inicio: em('2026-12-11', 16, 0) });
  await m.o.receber(m.msg('c1')); assert.equal(m.mundo.enviados.length, 1);
  // 2) sexta 20:00 (fechado): duas mensagens do conhecido e uma de número nunca visto
  m.mundo.t = em('2026-12-11', 20, 0); m.mundo.chamadas.length = 0; m.mundo.enviados.length = 0;
  assert.equal(await m.o.receber(m.msg('n1', 'cadê o 400005?', { hora: m.mundo.t })), 'enfileirada');
  assert.equal(await m.o.receber(m.msg('n2', 'e o 400006?', { hora: m.mundo.t })), 'enfileirada');
  assert.equal(await m.o.receber(m.msg('n3', 'oi', { jid: '5511911112222@s.whatsapp.net', telefone: '5511911112222', hora: m.mundo.t })), 'enfileirada');
  assert.equal(m.mundo.chamadas.length, 0, 'fechado: nada vai ao SC9');
  assert.equal(m.mundo.enviados.length, 1, 'uma ausência só, e só para o conhecido (o número novo não recebe nada)');
  assert.equal(m.mundo.enviados[0].texto, L.TEXTO_AUSENCIA_PADRAO); assert.ok(!/atras/i.test(m.mundo.enviados[0].texto), 'a ausência nunca fala em atraso');
  // sábado de manhã: mesma janela, nenhuma nova ausência
  m.mundo.t = em('2026-12-12', 9, 0); m.mundo.enviados.length = 0;
  await m.o.receber(m.msg('n4', 'bom dia', { hora: m.mundo.t })); assert.equal(m.mundo.enviados.length, 0);
  assert.equal(m.o.estado().fila, 4); assert.deepEqual((await m.o.tick()), { processadas: 0, restantes: 4 }, 'ainda fechado: tick não processa');
  // reinício do programa no meio da noite: a fila está em disco
  const novo = montar({ memoria, inicio: em('2026-12-14', 8, 1) });
  const r = await novo.o.tick(); assert.equal(r.processadas, 4); assert.equal(r.restantes, 0);
  assert.deepEqual(novo.mundo.chamadas.filter((c) => !c.acao).map((c) => c.id), ['n1', 'n2', 'n3', 'n4'], 'na ordem em que chegaram');
  assert.equal(novo.mundo.enviados.length, 4, 'o SC9 de mentira reconhece as 4: cada uma recebe a resposta do motor, uma a uma, com o ritmo normal');
  assert.ok(novo.mundo.enviados.every((x, i, v) => i === 0 || x.em - v[i - 1].em >= 6000), 'e sem rajada: 6 s ou mais entre elas');
});
test('ausência desligada (AUSENCIA_ATIVA=0) ou modo sombra: não envia ausência', async () => {
  const a = montar({ cfg: { ausenciaAtiva: false, ausenciaParaTodos: true }, inicio: em('2026-12-12', 10, 0) });
  await a.o.receber(a.msg('x1')); assert.equal(a.mundo.enviados.length, 0);
  const b = montar({ cfg: { modo: 'sombra', ausenciaParaTodos: true }, inicio: em('2026-12-12', 10, 0) });
  await b.o.receber(b.msg('x2')); assert.equal(b.mundo.enviados.length, 0); assert.ok(b.mundo.logs.some((l) => /SOMBRA: mandaria a mensagem de ausência/.test(l)));
  const c = montar({ cfg: { ausenciaParaTodos: true }, inicio: em('2026-12-12', 10, 0) });
  await c.o.receber(c.msg('x3')); assert.equal(c.mundo.enviados.length, 1, 'AUSENCIA_PARA_TODOS=1 também avisa quem ainda não foi reconhecido');
});
test('envio que falha (WhatsApp desconectado): a mensagem volta para a fila e nada é contado como enviado', async () => {
  const memoria = new Map();
  const m = montar({ memoria }); m.mundo.enviar = null;
  const o2 = criarOrquestrador({ cfg: m.cfg, agora: () => m.mundo.t, rnd: () => 0.5, log: () => {}, esperar: async (ms) => { m.mundo.t += ms; }, armazem: { ler: async (n) => (memoria.has(n) ? JSON.parse(memoria.get(n)) : null), gravar: async (n, v) => { memoria.set(n, JSON.stringify(v)); } },
    sc9: { ingest: async () => ({ ok: true, status: 200, dados: { autorizada: true, respostaSugerida: 'Oi!', item: { id: 'i' } } }), respondida: async () => ({ ok: true, status: 200, dados: {} }) },
    enviar: async () => { throw new Error('sem conexão com o WhatsApp'); }, presenca: { digitando: async () => {}, parou: async () => {} } });
  assert.equal(await o2.receber(m.msg('e1')), 'adiada'); assert.equal(o2.estado().fila, 1); assert.equal(o2.estado().enviosHoje, 0);
});

test('avisos internos (Retira/Expedição): vão depois da resposta, só para números liberados, no mesmo ritmo; sombra não envia', async () => {
  const ingest = async () => ({ ok: true, status: 200, dados: { autorizada: true, respostaSugerida: 'Encaminhei para o pessoal da retirada.', item: { id: 'it-9' }, encaminhar: [{ para: '+5511966119549', texto: 'Oi, retirada! pedido 400001' }, { para: '+5511999999999', texto: 'fora da lista' }] } });
  const a = montar({ ingest, cfg: { encaminharPermitidos: ['5511966119549'] } });
  await a.o.receber(a.msg('av1'));
  assert.equal(a.mundo.enviados.length, 2, 'resposta + um aviso (o número fora da lista é recusado)');
  assert.equal(a.mundo.enviados[0].jid, '5511900000001@s.whatsapp.net');
  assert.equal(a.mundo.enviados[1].jid, '5511966119549@s.whatsapp.net'); assert.match(a.mundo.enviados[1].texto, /pedido 400001/);
  assert.ok(a.mundo.enviados[1].em - a.mundo.enviados[0].em >= 6000, 'nunca duas mensagens com menos de 6 s');
  assert.ok(a.mundo.logs.some((l) => /fora de ENCAMINHAR_PERMITIDOS/.test(l)));
  const b = montar({ ingest, cfg: { modo: 'sombra', encaminharPermitidos: ['5511966119549'] } });
  await b.o.receber(b.msg('av2')); assert.equal(b.mundo.enviados.length, 0, 'sombra não envia nada');
  const c = montar({ ingest }); await c.o.receber(c.msg('av3')); assert.equal(c.mundo.enviados.length, 1, 'sem lista liberada, nenhum aviso sai');
});

test('humano entrou na conversa: o bot não responde por 1 h (a mensagem ainda vai para a Central), depois volta; fala antiga não pausa; outro contato não é afetado', async () => {
  const b = montar();
  const t0 = b.mundo.t;
  assert.equal(await b.o.humanoEntrou({ telefone: '5511900000001', hora: t0 }), true);
  assert.equal(await b.o.receber(b.msg('h1')), 'processada');
  assert.equal(b.mundo.enviados.length, 0, 'durante a pausa não responde');
  assert.equal(b.mundo.chamadas[0].id, 'h1', 'mas a mensagem foi entregue ao SC9 (pedido fixado e item na Central)');
  assert.ok(b.mundo.logs.some((l) => /Humano na conversa|já foi respondida por um humano/.test(l)));
  assert.equal(await b.o.receber(b.msg('h2', 'x', { jid: '5511900000002@s.whatsapp.net', telefone: '5511900000002' })), 'processada');
  assert.equal(b.mundo.enviados.length, 1, 'outro contato é respondido normalmente');
  b.mundo.t = t0 + 61 * 60e3;
  assert.equal(await b.o.receber(b.msg('h3', 'cadê o 400001?', { hora: b.mundo.t })), 'processada');
  assert.equal(b.mundo.enviados.length, 2, 'passou 1 h da fala do humano: volta a responder');
  assert.equal(await b.o.humanoEntrou({ telefone: '5511900000003', hora: t0 - 2 * 3600e3 }), false, 'fala de 2 h atrás não pausa');
});

test('humano falando de novo estende a pausa (1 h depois da ÚLTIMA fala); a pausa vale também para ausência e persiste', async () => {
  const memoria = new Map();
  const b = montar({ memoria });
  const t0 = b.mundo.t;
  await b.o.humanoEntrou({ telefone: '5511900000001', hora: t0 });
  b.mundo.t = t0 + 40 * 60e3;
  assert.equal(await b.o.humanoEntrou({ telefone: '5511900000001', hora: b.mundo.t }), true);
  b.mundo.t = t0 + 90 * 60e3;
  await b.o.receber(b.msg('h4', 'oi', { hora: b.mundo.t })); assert.equal(b.mundo.enviados.length, 0, 'ainda dentro de 1 h da última fala');
  const o2 = criarOrquestrador({ cfg: b.cfg, agora: () => b.mundo.t, rnd: () => 0.5, log: () => {}, esperar: async (ms) => { b.mundo.t += ms; }, armazem: { ler: async (n) => (memoria.has(n) ? JSON.parse(memoria.get(n)) : null), gravar: async (n, v) => { memoria.set(n, JSON.stringify(v)); } }, sc9: { ingest: async (c) => b.mundo.ingest(c), respondida: async () => ({ ok: true }) }, enviar: async (j, t) => { b.mundo.enviados.push({ j, t }); }, presenca: { digitando: async () => {}, parou: async () => {} } });
  await o2.receber(b.msg('h5', 'oi', { hora: b.mundo.t })); assert.equal(b.mundo.enviados.length, 0, 'depois de reiniciar o conector a pausa continua');
});

test('reconferência: em horário comercial pede ao SC9 os pedidos que apareceram e avisa só números liberados; fora do horário e em sombra não pergunta/envia', async () => {
  const ingest = async (c) => (c.acao === 'reverificar' ? { ok: true, status: 200, dados: { ok: true, encaminhar: [{ para: '+5511966119549', pedido: '400020', texto: 'Oi, retirada! pedido 400020' }, { para: '+5511999999999', pedido: '400020', texto: 'fora da lista' }] } } : { ok: true, status: 200, dados: {} });
  const a = montar({ ingest, cfg: { encaminharPermitidos: ['5511966119549'] } });
  assert.equal(await a.o.reverificar(), 2);
  assert.equal(a.mundo.enviados.length, 1); assert.equal(a.mundo.enviados[0].jid, '5511966119549@s.whatsapp.net'); assert.match(a.mundo.enviados[0].texto, /pedido 400020/);
  assert.equal(await a.o.reverificar(), 2); assert.equal(a.mundo.enviados.length, 1, 'o mesmo aviso não sai duas vezes em 3 h');
  const b = montar({ ingest, cfg: { modo: 'sombra', encaminharPermitidos: ['5511966119549'] } });
  assert.equal(await b.o.reverificar(), 0); assert.equal(b.mundo.chamadas.length, 0);
  const c = montar({ ingest, inicio: em('2026-12-09', 20, 0), cfg: { encaminharPermitidos: ['5511966119549'] } });
  assert.equal(await c.o.reverificar(), 0); assert.equal(c.mundo.chamadas.length, 0, 'fora do horário nem pergunta');
});

test('avisos internos saem mesmo com humano na conversa (o servidor já marcou como decidido e não repete em 3 h)', async () => {
  const ingest = async () => ({ ok: true, status: 200, dados: { autorizada: true, respostaSugerida: 'Encaminhei para o pessoal da retirada.', encaminhar: [{ para: '+5511966119549', pedido: '400001', texto: 'Oi, retirada! pedido 400001' }] } });
  const a = montar({ ingest, cfg: { encaminharPermitidos: ['5511966119549'] } });
  await a.o.humanoEntrou({ telefone: '5511900000001', hora: a.mundo.t });
  await a.o.receber(a.msg('hp1'));
  assert.equal(a.mundo.enviados.length, 1, 'só o aviso interno; a vendedora não recebe resposta do bot');
  assert.equal(a.mundo.enviados[0].jid, '5511966119549@s.whatsapp.net');
});

test('humano responde enquanto o bot espera para enviar: o bot desiste e não fala por cima', async () => {
  const b = montar(); b.mundo.enviados.length = 0;
  b.mundo.aoEsperar = async () => { await b.o.humanoEntrou({ telefone: '5511900000001', hora: b.mundo.t }); };
  await b.o.receber(b.msg('hx1'));
  assert.equal(b.mundo.enviados.length, 0, 'nada enviado');
  assert.ok(b.mundo.logs.some((l) => /enquanto eu esperava/.test(l)));
});

test('mensagem da véspera: guardada fora do horário, respondida na abertura com "Vi sua mensagem de ontem"; se um humano já respondeu depois dela, o bot não responde', async () => {
  const b2 = montar({ inicio: em('2026-12-09', 19, 0) });
  await b2.o.receber(b2.msg('v2', 'cadê o 400001?', { jid: '5511900000007@s.whatsapp.net', telefone: '5511900000007' }));
  const antes = b2.mundo.enviados.length;
  b2.mundo.t = em('2026-12-10', 8, 5);
  await b2.o.tick();
  const novas = b2.mundo.enviados.slice(antes);
  assert.equal(novas.length, 1); assert.match(novas[0].texto, /^Bom dia! Vi sua mensagem de ontem\. Oi! O pedido está em separação\.$/);
  const b3 = montar({ inicio: em('2026-12-09', 19, 0) });
  await b3.o.receber(b3.msg('v3', 'cadê o 400001?', { jid: '5511900000008@s.whatsapp.net', telefone: '5511900000008' }));
  await b3.o.humanoEntrou({ telefone: '5511900000008', hora: em('2026-12-09', 19, 30) });
  const antes3 = b3.mundo.enviados.length; b3.mundo.t = em('2026-12-10', 8, 5); await b3.o.tick();
  assert.equal(b3.mundo.enviados.length, antes3, 'humano já respondeu à noite: bot não repete');
  assert.ok(b3.mundo.logs.some((l) => /já foi respondida por um humano/.test(l)));
});

test('avisos proativos (etapa do pedido, resposta da equipe) só em dia útil e dentro do horário: sábado não sai nada; segunda sai', async () => {
  const aviso = { tel: '+5511900000001', texto: 'Oi, Vera! Boa notícia: o pedido 400001 já foi despachado.' };
  const mk = (inicio) => montar({ inicio, ingest: async (c) => (c.acao === 'acompanhar' ? { ok: true, status: 200, dados: { ok: true, avisos: [aviso] } } : { ok: true, status: 200, dados: { autorizada: true, duplicada: false, respostaSugerida: 'Oi!' } }) });
  const sab = mk(em('2026-12-12', 10, 0)); await sab.o.receber(sab.msg('p0')); sab.mundo.enviados.length = 0; await sab.o.acompanhar();
  assert.equal(sab.mundo.enviados.length, 0, 'sábado: nenhum aviso proativo');
  const seg = mk(em('2026-12-14', 10, 0)); await seg.o.receber(seg.msg('p1')); seg.mundo.enviados.length = 0; await seg.o.acompanhar();
  assert.equal(seg.mundo.enviados.length, 1); assert.match(seg.mundo.enviados[0].texto, /já foi despachado/);
});

test('anti-ban: aviso sozinho espera se ela não fala com o bot há mais de 24 h e sai assim que ela escreve; teto de 6 avisos por dia; modo quieto após reconectar', async () => {
  const aviso = (n) => ({ tel: '+5511900000001', texto: 'Oi, Vera! Andamento: o pedido 40000' + n + ' já foi despachado.' });
  let lote = [aviso(1)];
  const ingest = async (c) => (c.acao === 'acompanhar' ? { ok: true, status: 200, dados: { ok: true, avisos: lote.splice(0) } } : { ok: true, status: 200, dados: { autorizada: true, duplicada: false, respostaSugerida: 'Oi!' } });
  const { o, mundo, msg } = montar({ inicio: em('2026-12-14', 10, 0), ingest });
  await o.receber(msg('q1')); mundo.enviados.length = 0; // ela falou agora: conhecida e dentro de 24 h
  mundo.t = em('2026-12-15', 11, 0); await o.acompanhar(); // 25 h depois
  assert.equal(mundo.enviados.length, 0, 'fora da janela de 24 h: fica esperando');
  assert.ok(mundo.logs.some((l) => /há mais de 24 h/.test(l)));
  await o.receber(msg('q2', 'oi', { hora: mundo.t })); mundo.enviados.length = 0; // ela voltou a falar
  await o.acompanhar(); assert.equal(mundo.enviados.length, 1); assert.match(mundo.enviados[0].texto, /já foi despachado/);
  mundo.enviados.length = 0; lote = [1, 2, 3, 4, 5, 6, 7, 8].map(aviso); await o.acompanhar();
  assert.equal(mundo.enviados.length, 5, 'teto de 6 avisos sozinhos por contato/dia (1 já saiu)');
  o.reconectou(); mundo.enviados.length = 0; lote = [aviso(9)]; await o.acompanhar();
  assert.equal(mundo.enviados.length, 0, 'logo depois de reconectar não envia aviso sozinho');
});
test('anti-ban: estranho não enche a fila fora do horário e a fila só começa a esvaziar alguns minutos depois de abrir', async () => {
  const { o, mundo, msg } = montar({ inicio: em('2026-12-09', 19, 0), ingest: async () => ({ ok: true, status: 200, dados: { autorizada: true, duplicada: false, respostaSugerida: 'Oi!' } }) });
  const r = []; for (let i = 0; i < 5; i++) r.push(await o.receber(msg('z' + i, 'oi ' + i, { telefone: '5511977770000', jid: '5511977770000@s.whatsapp.net' })));
  assert.deepEqual(r, ['enfileirada', 'enfileirada', 'enfileirada', 'ignorada', 'ignorada']);
  await o.tick(); mundo.t = em('2026-12-10', 8, 0); await o.tick(); assert.equal(mundo.enviados.length, 0, 'abriu às 08:00: ainda espera (3 a 12 min)');
  mundo.t = em('2026-12-10', 8, 15); const x = await o.tick(); assert.equal(x.processadas, 3);
});
