const { test } = require('node:test');
const assert = require('node:assert/strict');
const P = require('../prioridades-store.js');
const G = require('../gestao-core.js');

// Central de gestão de prioridades: regras puras do modelo (transições, permissões, tempos, prazos, retrocompatibilidade).
const T0 = Date.parse('2026-12-01T12:00:00.000Z');
const em = (min) => T0 + min * 60000;
const CFG = { responsaveis: { separacao: ['ana.sep', 'bia.sep'], conferencia: ['carla.conf'] } };
const nova = (extra) => P.aplicar([], Object.assign({ acao: 'criar', pedido: '123456', nivel: 'alta', motivo: 'cliente_aguardando', pedidoPor: 'Vera', observacao: 'cliente espera', etapaInicial: 'Agora: em separação.' }, extra), '', T0);
const ap = (linhas, corpo, quem, min, ctx) => P.aplicar(linhas, corpo, quem, em(min), ctx);
const setor = (ids, login) => ({ papel: 'setor', setores: ids, login, config: CFG });
const lider = (extra) => Object.assign({ papel: 'lider', config: CFG }, extra);

function ate(estagio) { // caminho feliz até o estágio pedido
  let r = nova(); let id = r.linhas[0].id; let ls = r.linhas;
  if (estagio === 'recebida') return { ls, id };
  ls = ap(ls, { acao: 'assumir', id }, 'lider', 5).linhas; if (estagio === 'em_analise') return { ls, id };
  ls = ap(ls, { acao: 'status', id, status: 'aprovada', resposta: 'ok' }, 'lider', 10).linhas; if (estagio === 'aprovada') return { ls, id };
  ls = ap(ls, { acao: 'encaminhar', id, setor: 'separacao' }, 'lider', 15, lider({ sugestao: 'separacao' })).linhas; if (estagio === 'encaminhada') return { ls, id };
  ls = ap(ls, { acao: 'aceitar', id }, 'ana.sep', 25, setor(['separacao'], 'ana.sep')).linhas; return { ls, id };
}
const lin = (ls, id) => ls.find((l) => l.id === id);

test('fluxo completo: marcos de tempo reais, quem fez cada passo e histórico só cresce', () => {
  let { ls, id } = ate('em_atendimento');
  let l = lin(ls, id);
  assert.equal(l.status, 'em_atendimento'); assert.equal(l.gestao.setor, 'separacao'); assert.equal(l.gestao.aceitoPor, 'ana.sep');
  ls = ap(ls, { acao: 'observacao', id, texto: 'separando agora' }, 'ana.sep', 30, setor(['separacao'], 'ana.sep')).linhas;
  ls = ap(ls, { acao: 'pendencia', id, texto: 'falta 1 item no endereço A-12' }, 'ana.sep', 35, setor(['separacao'], 'ana.sep')).linhas;
  assert.equal(lin(ls, id).status, 'com_pendencia');
  ls = ap(ls, { acao: 'andamento', id, texto: 'item encontrado' }, 'bia.sep', 40, setor(['separacao'], 'bia.sep')).linhas;
  assert.equal(lin(ls, id).status, 'em_atendimento'); assert.equal(lin(ls, id).gestao.pendencia, '');
  const antes = lin(ls, id).historico.length;
  const fim = ap(ls, { acao: 'finalizar', id, motivo: 'Separado e conferido, saiu no malote das 16h', confirmar: true }, 'ana.sep', 60, setor(['separacao'], 'ana.sep'));
  assert.ok(!fim.erro, fim.erro); l = lin(fim.linhas, id);
  assert.equal(l.status, 'concluida'); assert.equal(l.gestao.concluidaPor, 'ana.sep'); assert.equal(l.resposta, 'Separado e conferido, saiu no malote das 16h');
  assert.ok(l.historico.length > antes, 'o histórico só cresce');
  const t = G.tempos(l);
  assert.deepEqual(t, { ateAnalise: 5, aprovacaoAteEncaminhamento: 5, aguardandoAceite: 10, atendimento: 35, total: 60 });
  // todo movimento tem autor e data
  for (const h of l.historico.filter((x) => x.acao !== 'criado')) { assert.ok(h.em && h.por, JSON.stringify(h)); }
});

test('prioridade passa por aprovação: não encaminha sem aprovar; aprovar+encaminhar registra os dois passos', () => {
  const { ls, id } = ate('recebida');
  const sem = ap(ls, { acao: 'encaminhar', id, setor: 'separacao' }, 'lider', 5, lider());
  assert.match(sem.erro, /aprove antes/i);
  const ok = ap(ls, { acao: 'encaminhar', id, setor: 'separacao', aprovar: true }, 'lider', 5, lider());
  assert.ok(!ok.erro); const l = lin(ok.linhas, id);
  assert.equal(l.status, 'encaminhada'); assert.equal(l.gestao.aprovadoPor, 'lider'); assert.equal(l.gestao.encaminhadoPor, 'lider');
  assert.deepEqual(l.historico.map((h) => h.acao), ['criado', 'status', 'encaminhar']);
  assert.equal(l.historico[1].status, 'aprovada');
});

test('encaminhar valida setor e responsável; com responsável nomeado fica aguardando aceite e só ele aceita', () => {
  const { ls, id } = ate('aprovada');
  assert.match(ap(ls, { acao: 'encaminhar', id, setor: 'padaria' }, 'lider', 6, lider()).erro, /setor/i);
  assert.match(ap(ls, { acao: 'encaminhar', id, setor: 'separacao', responsavel: 'fulano' }, 'lider', 6, lider()).erro, /lista de responsáveis/);
  const r = ap(ls, { acao: 'encaminhar', id, setor: 'separacao', responsavel: 'ana.sep' }, 'lider', 6, lider());
  assert.equal(lin(r.linhas, id).status, 'aguardando_aceite');
  assert.match(ap(r.linhas, { acao: 'aceitar', id }, 'bia.sep', 7, setor(['separacao'], 'bia.sep')).erro, /outro responsável/);
  assert.ok(!ap(r.linhas, { acao: 'aceitar', id }, 'ana.sep', 7, setor(['separacao'], 'ana.sep')).erro);
});

test('setor A não vê nem altera solicitação do setor B; setor não usa ações do líder', () => {
  const { ls, id } = ate('encaminhada');
  const outro = setor(['conferencia'], 'carla.conf');
  for (const acao of ['aceitar', 'observacao', 'pendencia', 'devolver', 'mensagem', 'pedir_retorno']) {
    const r = ap(ls, { acao, id, texto: 'xxxxx' }, 'carla.conf', 20, outro);
    assert.match(r.erro, /não encontrado/, acao);
  }
  for (const acao of ['encaminhar', 'redistribuir', 'status', 'assumir', 'interno']) assert.match(ap(ls, { acao, id, setor: 'conferencia', status: 'concluida', texto: 'xxxxx' }, 'carla.conf', 20, outro).erro, /não permite/, acao);
  assert.equal(P.visaoDoSetor(lin(ls, id), ['conferencia']), false);
  assert.equal(P.visaoDoSetor(lin(ls, id), ['separacao']), true);
});

test('conclusão só com confirmação e justificativa; por status legado em linha com setor também', () => {
  const { ls, id } = ate('em_atendimento');
  const ctx = setor(['separacao'], 'ana.sep');
  assert.match(ap(ls, { acao: 'finalizar', id, motivo: 'feito' }, 'ana.sep', 50, ctx).erro, /confirm/i);
  assert.match(ap(ls, { acao: 'finalizar', id, confirmar: true }, 'ana.sep', 50, ctx).erro, /como a solicitação foi concluída/);
  assert.match(ap(ls, { acao: 'status', id, status: 'concluida' }, 'lider', 50).erro, /Confirme/);
  const ok = ap(ls, { acao: 'status', id, status: 'concluida', confirmar: true, motivo: 'tudo certo' }, 'lider', 50);
  assert.ok(!ok.erro); assert.equal(lin(ok.linhas, id).gestao.motivoConclusao, 'tudo certo');
  // linha SEM setor: concluir direto continua valendo, agora também com confirmação + texto
  const l2 = ate('aprovada'); assert.match(ap(l2.ls, { acao: 'status', id: l2.id, status: 'concluida' }, 'lider', 50).erro, /Confirme/, 'sem setor também exige confirmação');
  assert.match(ap(l2.ls, { acao: 'status', id: l2.id, status: 'concluida', confirmar: true }, 'lider', 50).erro, /Escreva como/, 'e o texto da conclusão');
  assert.ok(!ap(l2.ls, { acao: 'status', id: l2.id, status: 'concluida', confirmar: true, motivo: 'feito' }, 'lider', 50).erro);
  // setor não finaliza sem ter aceitado
  const l3 = ate('encaminhada'); assert.match(ap(l3.ls, { acao: 'finalizar', id: l3.id, motivo: 'feito', confirmar: true }, 'ana.sep', 50, ctx).erro, /Aceite/);
});

test('transições inválidas são recusadas e status do fluxo não entra pelo "status" antigo', () => {
  const { ls, id } = ate('recebida');
  assert.match(ap(ls, { acao: 'status', id, status: 'encaminhada' }, 'lider', 5).erro, /fluxo de encaminhamento/);
  assert.match(ap(ls, { acao: 'aceitar', id }, 'lider', 5, lider()).erro, /aguardando aceite/);
  assert.match(ap(ls, { acao: 'pendencia', id, texto: 'xxxxx' }, 'lider', 5, lider()).erro, /aceitar/);
  assert.match(ap(ls, { acao: 'redistribuir', id, setor: 'expedicao', texto: 'motivo' }, 'lider', 5, lider()).erro, /já está com um setor/);
  const e = ate('em_atendimento');
  assert.match(ap(e.ls, { acao: 'status', id: e.id, status: 'aprovada' }, 'lider', 50).erro, /já está com o setor/);
  assert.match(ap(e.ls, { acao: 'encaminhar', id: e.id, setor: 'expedicao' }, 'lider', 50, lider()).erro, /Use Redistribuir/);
  assert.match(ap(e.ls, { acao: 'resposta_vendedora', id: e.id, texto: 'oi' }, 'x', 50, lider()).erro, /inválida/);
  assert.match(ap(e.ls, { acao: 'apagar', id: e.id }, 'lider', 50, lider()).erro, /inválida/);
});

test('redistribuir exige motivo, grava passagem e o setor antigo deixa de ver; devolver volta ao líder', () => {
  const { ls, id } = ate('em_atendimento');
  assert.match(ap(ls, { acao: 'redistribuir', id, setor: 'conferencia' }, 'lider', 50, lider()).erro, /motivo/);
  const r = ap(ls, { acao: 'redistribuir', id, setor: 'conferencia', texto: 'já separado, precisa conferir' }, 'lider', 50, lider());
  const l = lin(r.linhas, id);
  assert.equal(l.status, 'encaminhada'); assert.equal(l.gestao.setor, 'conferencia'); assert.deepEqual(l.gestao.passou, ['separacao']); assert.equal(l.gestao.aceiteEm, '');
  assert.equal(P.visaoDoSetor(l, ['separacao']), false);
  const v = P.visaoSetor(l, null);
  assert.ok(!v.historico.some((h) => h.setor === 'separacao'), 'conferência não vê eventos da separação');
  const d = ap(r.linhas, { acao: 'devolver', id, texto: 'não é conosco' }, 'carla.conf', 60, setor(['conferencia'], 'carla.conf'));
  assert.equal(lin(d.linhas, id).status, 'aguardando_encaminhamento'); assert.equal(lin(d.linhas, id).gestao.setor, '');
  assert.match(ap(ls, { acao: 'devolver', id }, 'ana.sep', 50, setor(['separacao'], 'ana.sep')).erro, /Explique/);
});

test('retorno da vendedora: pedir retorno para o relógio; resposta dela volta ao status anterior; sem nome nem observação interna', () => {
  let { ls, id } = ate('em_atendimento');
  ls = ap(ls, { acao: 'observacao', id, texto: 'SEGREDO do setor' }, 'ana.sep', 30, setor(['separacao'], 'ana.sep')).linhas;
  ls = ap(ls, { acao: 'interno', id, texto: 'SEGREDO do lider' }, 'lider', 31).linhas;
  ls = ap(ls, { acao: 'pendencia', id, texto: 'SEGREDO pendencia' }, 'ana.sep', 32, setor(['separacao'], 'ana.sep')).linhas;
  ls = ap(ls, { acao: 'pedir_retorno', id, texto: 'O cliente confirma a filial de retirada?' }, 'lider', 33, lider()).linhas;
  assert.equal(lin(ls, id).status, 'aguardando_retorno');
  const c = G.calculo(lin(ls, id), { prazos: { analise: {}, encaminhamento: {}, aceite: {}, atendimento: { separacao: { alta: 0.1 } } } }, em(500));
  assert.equal(c.atrasada, false, 'aguardando retorno: o relógio para');
  const publico = P.visaoMeu(lin(ls, id), true);
  assert.equal(publico.status, 'aguardando_retorno'); assert.equal(publico.retorno.aguardaVoce, true); assert.equal(publico.retorno.setor, 'Separação');
  const json = JSON.stringify(publico);
  for (const proibido of ['SEGREDO', 'ana.sep', 'lider']) assert.ok(!json.includes(proibido), proibido + ' vazou');
  const r = ap(ls, { acao: 'resposta_vendedora', id, texto: 'Sim, retira na Cambuci' }, 'Vera', 40, { papel: 'vendedora' });
  assert.equal(lin(r.linhas, id).status, 'com_pendencia', 'volta para onde estava antes de pedir o retorno');
  assert.ok(P.visaoMeu(lin(r.linhas, id), true).historico.some((h) => h.de === 'voce' && /Cambuci/.test(h.texto)));
  assert.match(ap(r.linhas, { acao: 'encaminhar', id, setor: 'expedicao' }, 'Vera', 41, { papel: 'vendedora' }).erro, /não permite/);
});

test('retorno da vendedora completo: recebida, aprovada/recusada, setor, situação simples, justificativa e conclusão', () => {
  const rec = nova().linhas[0];
  assert.equal(P.visaoMeu(rec, true).retorno.decisao, ''); assert.equal(P.visaoMeu(rec, true).retorno.recebidaEm, rec.criadoEm);
  const { ls, id } = ate('encaminhada');
  const r1 = P.visaoMeu(lin(ls, id), true).retorno;
  assert.equal(r1.decisao, 'aprovada'); assert.equal(r1.setor, 'Separação'); assert.match(r1.situacao, /encaminhada ao setor responsável/); assert.equal(r1.conclusao, null);
  const n = nova(); const nid = n.linhas[0].id;
  assert.match(ap(n.linhas, { acao: 'status', id: nid, status: 'nao_aprovada' }, 'lider', 5).erro, /motivo/);
  const rr = ap(n.linhas, { acao: 'status', id: nid, status: 'nao_aprovada', resposta: 'Já está na rota de hoje' }, 'lider', 5);
  const v = P.visaoMeu(lin(rr.linhas, nid), true).retorno; assert.equal(v.decisao, 'recusada'); assert.equal(v.justificativa, 'Já está na rota de hoje');
  const done = ate('em_atendimento'); const f = ap(done.ls, { acao: 'finalizar', id: done.id, motivo: 'Saiu hoje', confirmar: true }, 'ana.sep', 70, setor(['separacao'], 'ana.sep'));
  const c = P.visaoMeu(lin(f.linhas, done.id), true).retorno; assert.equal(c.conclusao.texto, 'Saiu hoje'); assert.ok(c.conclusao.em);
  // quem só reforçou (dono === false) não recebe mensagens
  const refor = P.visaoMeu(lin(f.linhas, done.id), false, (x) => 'r' + x);
  assert.equal(refor.observacao, ''); assert.ok(!refor.historico.some((h) => h.de));
});

test('mensagens: canais, setor só escreve no canal do setor e vendedora vê só o canal dela', () => {
  let { ls, id } = ate('em_atendimento');
  ls = ap(ls, { acao: 'mensagem', id, texto: 'Pessoal, é para hoje', canal: 'setor' }, 'lider', 30, lider()).linhas;
  ls = ap(ls, { acao: 'mensagem', id, texto: 'Aprovada e encaminhada para Separação.', canal: 'vendedora' }, 'lider', 31, lider()).linhas;
  ls = ap(ls, { acao: 'mensagem', id, texto: 'em andamento', canal: 'vendedora' }, 'ana.sep', 32, setor(['separacao'], 'ana.sep')).linhas; // setor é forçado para o canal do setor
  const h = lin(ls, id).historico.filter((x) => x.acao === 'mensagem');
  assert.deepEqual(h.map((x) => x.canal), ['setor', 'vendedora', 'setor']);
  const pub = P.visaoMeu(lin(ls, id), true).historico.filter((x) => x.de === 'logistica').map((x) => x.texto);
  assert.deepEqual(pub, ['Aprovada e encaminhada para Separação.']);
  const s = P.visaoSetor(lin(ls, id)); assert.ok(s.historico.some((x) => x.texto === 'Pessoal, é para hoje'));
  const n2 = nova(); assert.match(ap(n2.linhas, { acao: 'mensagem', id: n2.linhas[0].id, texto: 'oi', canal: 'setor' }, 'lider', 5, lider()).erro, /ainda não está com um setor/);
});

test('o setor não vê comentário interno do líder nem mensagem de outro setor', () => {
  let { ls, id } = ate('em_atendimento');
  ls = ap(ls, { acao: 'interno', id, texto: 'só o líder lê isto' }, 'lider', 30).linhas;
  const v = JSON.stringify(P.visaoSetor(lin(ls, id)));
  assert.ok(!v.includes('só o líder lê isto'));
  assert.ok(v.includes('Vera') && v.includes('cliente espera'), 'o setor vê quem pediu e a justificativa');
});

test('histórico imutável: nenhuma ação apaga; limpar() mantém o que foi encaminhado e continua limpando o resto', () => {
  const { ls, id } = ate('em_atendimento');
  const fim = ap(ls, { acao: 'finalizar', id, motivo: 'feito ok', confirmar: true }, 'ana.sep', 99, setor(['separacao'], 'ana.sep')).linhas;
  const longe = T0 + 400 * 864e5;
  assert.equal(P.limpar(fim, longe).length, 1, 'encaminhada: permanece');
  const antiga = nova().linhas; antiga[0].status = 'concluida';
  assert.equal(P.limpar(antiga, longe).length, 0, 'sem encaminhamento: regra antiga de 60 dias');
  assert.match(ap(fim, { acao: 'observacao', id, texto: 'tarde demais' }, 'ana.sep', 100, setor(['separacao'], 'ana.sep')).erro, /finalizada/);
  const l = lin(fim, id), n = l.historico.length;
  const reler = P.normalizarLista({ linhas: JSON.parse(JSON.stringify(fim)) });
  assert.equal(lin(reler, id).historico.length, n, 'releitura mantém tudo (o corte agora é 400)');
});

test('retrocompatibilidade: linha antiga (sem gestao) é lida, vira visão pública e os marcos saem do histórico real', () => {
  const antiga = { id: 'p1', pedido: '654321', protocolo: 'PRI-20260101-001', nivel: 'alta', motivo: 'retirada', status: 'concluida', pedidoPor: 'Ana', resposta: 'ok', criadoEm: '2026-01-01T10:00:00.000Z', atualizadoEm: '2026-01-01T12:00:00.000Z',
    historico: [{ em: '2026-01-01T10:00:00.000Z', acao: 'criado', por: 'Ana', texto: 'x', status: 'recebida' }, { em: '2026-01-01T10:30:00.000Z', acao: 'assumir', por: 'joao', status: 'em_analise' }, { em: '2026-01-01T10:40:00.000Z', acao: 'status', por: 'joao', status: 'aprovada' }, { em: '2026-01-01T12:00:00.000Z', acao: 'status', por: 'joao', status: 'concluida', texto: 'ok' }] };
  const [l] = P.normalizarLista({ linhas: [antiga] });
  assert.equal(l.gestao, undefined); assert.equal(l.status, 'concluida');
  assert.deepEqual(G.tempos(l), { ateAnalise: 30, aprovacaoAteEncaminhamento: null, aguardandoAceite: null, atendimento: null, total: 120 });
  const v = P.visaoMeu(l, true); assert.equal(v.status, 'concluida'); assert.equal(v.retorno.decisao, 'aprovada'); assert.equal(v.retorno.setor, '');
  const ativa = P.normalizarLista({ linhas: [Object.assign({}, antiga, { id: 'p2', status: 'em_atendimento' })] })[0];
  assert.equal(P.ATIVOS.includes(ativa.status), true);
  assert.equal(G.contagens([ativa], G.configVazia(), T0).atendimento, 1);
});

test('prazos: sem configuração não existe atraso; com prazo, atrasa só na etapa e prioridade configuradas', () => {
  const { ls, id } = ate('encaminhada'); const l = lin(ls, id), tarde = em(15 + 600);
  assert.equal(G.temPrazo(G.configVazia()), false);
  assert.equal(G.calculo(l, G.configVazia(), tarde).atrasada, false); assert.equal(G.calculo(l, G.configVazia(), tarde).comPrazo, false);
  assert.equal(G.contagens(ls, G.configVazia(), tarde).atrasadas, 0);
  const cfg = G.normalizarConfig({ prazos: { aceite: { separacao: { alta: 2 } }, analise: { normal: 1 } } });
  assert.equal(G.temPrazo(cfg), true);
  assert.equal(G.calculo(l, cfg, em(15 + 60)).atrasada, false, '1 h de espera, prazo de 2 h');
  assert.equal(G.calculo(l, cfg, tarde).atrasada, true);
  assert.equal(G.contagens(ls, cfg, tarde).atrasadas, 1);
  const baixa = Object.assign({}, l, { nivel: 'normal' }); assert.equal(G.calculo(baixa, cfg, tarde).atrasada, false, 'outra prioridade não tem prazo');
  const ana = G.normalizarConfig({ prazos: { aceite: { separacao: { alta: -5, urgente: 'abc', media: 9999 } } } });
  assert.equal(G.temPrazo(ana), false, 'valor inválido é ignorado, não vira prazo');
});

test('sugestão de setor pela etapa do pedido (só sugestão) e contagens batem com as listas', () => {
  const casos = { nao_separado: 'separacao', em_separacao: 'separacao', separado: 'conferencia', conferido: 'faturamento', faturado: 'expedicao', despachado: 'coordenacao', bloqueado: 'coordenacao', nao_achado: '' };
  for (const [etapa, setorEsperado] of Object.entries(casos)) assert.equal(G.sugerirSetor(etapa).setor, setorEsperado, etapa);
  assert.equal(G.sugerirSetor('inexistente').setor, '');
  const { ls } = ate('encaminhada'); const mais = ate('recebida').ls.concat(ate('aprovada').ls, ate('em_atendimento').ls);
  const todas = ls.concat(mais); const cfg = G.configVazia();
  const c = G.contagens(todas, cfg, T0);
  for (const g of G.GRUPOS) assert.equal(todas.filter((l) => G.pertence(g.id, l, G.calculo(l, cfg, T0))).length, c[g.id], g.id);
  assert.equal(c.novas, 1); assert.equal(c.analise, 1); assert.equal(c.encaminhar, 1); assert.equal(c.encaminhadas, 1); assert.equal(c.atendimento, 1);
});

test('despachado: linha com setor não é concluída sozinha (só avisa); linha sem setor conclui como sempre', () => {
  const e = ate('em_atendimento'), s = ate('aprovada');
  const r = P.fecharDespachados(e.ls.concat(s.ls.map((l) => Object.assign({}, l, { id: 'outro', pedido: '999999' }))), new Set(['123456', '999999']), em(100));
  const com = lin(r.linhas, e.id), sem = lin(r.linhas, 'outro');
  assert.equal(com.status, 'em_atendimento'); assert.ok(com.historico.some((h) => h.acao === 'sistema')); assert.equal(sem.status, 'concluida');
  const de = P.fecharDespachados(r.linhas, new Set(['123456']), em(200)); assert.equal(lin(de.linhas, e.id).historico.filter((h) => h.acao === 'sistema').length, 1, 'avisa uma vez só');
});
