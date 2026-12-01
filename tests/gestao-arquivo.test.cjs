const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');

// Revisão do PR #168: ETag/304 estável entre minutos, arquivamento mensal sem perda, perfil gestao_setor, reabertura, vazamento ao reforço, paginação.
const iso = (h) => new Date(Date.now() - h * 3600000).toISOString();
const ordem = (pedido, extra) => Object.assign({ pedido, armazem: 'Cambuci', nf: '', nome: 'CLIENTE ' + pedido, cliente: '001', dt: '2026-11-18', dtLiberacaoHora: '2026-11-18T12:10:00.000Z', qt: 5, itens: 2, status: 'Liberado', separador: '', conferente: '' }, extra || {});
const PEDIDOS = [ordem('400001'), ordem('400003', { pickStart: iso(3), pickEnd: iso(2) })];

async function subir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-gest-'));
  for (const f of fs.readdirSync(path.join(__dirname, '..'))) if (/\.(js|html|css)$/.test(f)) fs.copyFileSync(path.join(__dirname, '..', f), path.join(dir, f));
  const data = path.join(dir, 'data'); fs.mkdirSync(data);
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, { cookie, token, headers } = {}) => {
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}), ...(token ? { 'X-Vend-Token': token } : {}), ...(headers || {}) }, body: body ? JSON.stringify(body) : undefined });
    const texto = await r.text(); let json = {}; try { json = JSON.parse(texto); } catch (e) { /* vazio (304) */ }
    return { status: r.status, data: json, texto, headers: r.headers };
  };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  const admin = await login({ password: process.env.APP_PASSWORD });
  assert.equal((await call('/api/save', { orders: PEDIDOS, items: [], itemNames: [], saldoPorLote: [], warehousesPresent: ['Cambuci'], cutoff: '2026-11-24', faturamento: [], entregaInfo: [], valores: [] }, { cookie: admin })).status, 200);
  const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, { cookie: admin })).data.token;
  const U = (rota) => '/api/vendedoras/' + rota + (rota.includes('?') ? '&' : '?') + 'k=' + encodeURIComponent(k);
  const novaConta = async (nome, lg) => (await call(U('conta'), { acao: 'criar', nome, login: lg, email: lg + '@implacil.com.br', codigo: 'codigo-' + lg + '-9' })).data.token;
  const equipe = async (usuario, perfis) => { const r = await call('/api/usuarios', { acao: 'criar', usuario, nome: 'Pessoa ' + usuario, senha: 'senha-' + usuario + '-xyz', perfis }, { cookie: admin }); assert.equal(r.status, 200, 'criar ' + usuario); return login({ usuario, password: 'senha-' + usuario + '-xyz' }); };
  return { server, call, admin, k, U, dir, data, novaConta, equipe, fechar: () => new Promise((r) => server.close(r)) };
}
const CORPO = (extra) => Object.assign({ pedido: '400001', nivel: 'alta', motivo: 'cliente_aguardando', observacao: 'cliente espera na porta', pedidoPor: 'Ana Souza' }, extra);
const CRIAR = (extra) => Object.assign({ acao: 'criar' }, CORPO(extra));
const P = require('../prioridades-store.js'), G = require('../gestao-core.js');
const agoraIso = () => new Date().toISOString();
const linhaFim = (i, extra) => Object.assign({ id: 'fim-' + i, pedido: String(500000 + i), protocolo: 'PRI-20261101-' + String(i).padStart(3, '0'), nivel: 'normal', motivo: 'outro', observacao: 'x', pedidoPor: 'Ana', status: i % 7 === 0 ? 'nao_aprovada' : 'concluida', resposta: 'ok', criadoEm: new Date(Date.now() - (5 + (i % 40)) * 864e5 - i * 1000).toISOString(), atualizadoEm: new Date(Date.now() - (4 + (i % 40)) * 864e5 - i * 1000).toISOString(), historico: [{ em: new Date(Date.now() - 6 * 864e5).toISOString(), acao: 'criado', por: 'Ana', texto: 'x', status: 'recebida' }] }, extra || {});
const mesDe = (iso) => iso.slice(0, 7);

test('ETag/304: o que muda com o relógio (há quanto tempo, decorrido) não entra no corpo; a resposta é a mesma minutos depois', async () => {
  const { call, data, admin, equipe, fechar } = await subir();
  const real = Date.now;
  try {
    const arq = path.join(data, 'prioridades-vendedoras.json');
    const ls = [0, 1].map((i) => linhaFim(i, { id: 'a' + i, status: i ? 'em_atendimento' : 'recebida', pedido: i ? '400003' : '400001', criadoEm: new Date(real() - 3 * 3600000).toISOString(), atualizadoEm: new Date(real() - 3 * 3600000).toISOString(), historico: [{ em: new Date(real() - 3 * 3600000).toISOString(), acao: 'criado', por: 'Ana', texto: 'x', status: 'recebida' }] }));
    ls[1].gestao = { setor: 'separacao', encaminhadoEm: ls[1].criadoEm, aceiteEm: ls[1].criadoEm, aceitoPor: 'sep.ana', responsavelSetor: 'sep.ana' };
    fs.writeFileSync(arq, JSON.stringify({ linhas: ls }));
    const lider = await equipe('lider.e', ['ocorrencias']), sep = await equipe('sep.ana', ['controle0201']);
    assert.equal((await call('/api/gestao/config', { prazos: { analise: { alta: 100 }, atendimento: { separacao: { alta: 100 } } }, responsaveis: { separacao: ['sep.ana'] } }, { cookie: admin })).status, 200); // prazos longe: nada vira atrasado nos minutos do teste
    const rotas = [['/api/gestao/resumo', lider], ['/api/gestao/setor', sep], ['/api/gestao/tempos', lider], ['/api/prioridades', lider], ['/api/gestao/config', lider]];
    const etags = [];
    for (const [rota, ck] of rotas) { const r = await call(rota, null, { cookie: ck }); assert.equal(r.status, 200, rota); etags.push(r.headers.get('etag')); assert.ok(etags[etags.length - 1], rota); }
    const corpo0 = (await call('/api/gestao/resumo', null, { cookie: lider })).texto;
    assert.ok(!/decorrido|maisAntigaMin/.test(corpo0), 'nada de "minutos parado" no corpo do resumo'); assert.match(corpo0, /maisAntigaEm/);
    const lista0 = (await call('/api/prioridades', null, { cookie: lider })).texto; assert.ok(!/decorridoHoras/.test(lista0));
    Date.now = () => real() + 11 * 60000; // 11 minutos depois, sem nenhuma mudança real
    for (let i = 0; i < rotas.length; i++) {
      const [rota, ck] = rotas[i];
      const r = await call(rota, null, { cookie: ck, headers: { 'If-None-Match': etags[i] } });
      assert.equal(r.status, 304, rota + ': mesmo ETag minutos depois, sem mudança real');
    }
    Date.now = real;
    // e muda de verdade quando algo muda: uma observação do setor
    assert.equal((await call('/api/gestao/acao', { acao: 'observacao', id: 'a1', texto: 'conferindo' }, { cookie: sep })).status, 200);
    assert.equal((await call('/api/gestao/resumo', null, { cookie: lider, headers: { 'If-None-Match': etags[0] } })).status, 200, 'mudou: o cartão do setor ganha nova hora');
  } finally { Date.now = real; await fechar(); }
});

test('calculo: sem decorrido no resultado; "atrasada" só vira verdadeira quando passa do prazo configurado; sem prazo nunca atrasa', () => {
  const l = { status: 'recebida', nivel: 'alta', criadoEm: '2026-11-20T10:00:00.000Z', historico: [{ em: '2026-11-20T10:00:00.000Z', acao: 'criado' }] };
  const cfg = G.normalizarConfig({ prazos: { analise: { alta: 2 } } }), t = Date.parse('2026-11-20T10:00:00.000Z');
  const a = G.calculo(l, cfg, t + 3600000), b = G.calculo(l, cfg, t + 3900000);
  assert.deepEqual(a, b, 'mesma resposta dentro do prazo');
  assert.ok(!('decorridoHoras' in a)); assert.equal(a.atrasada, false); assert.equal(G.calculo(l, cfg, t + 3 * 3600000).atrasada, true);
  assert.equal(G.calculo(l, G.normalizarConfig({}), t + 999 * 3600000).atrasada, false, 'sem configuração, sem atraso');
  assert.equal(Math.round(G.decorridoHoras(a, t + 5400000) * 10) / 10, 1.5);
});

test('arquivamento com 5.000 solicitações: passou de 4.000, as finalizadas mais antigas vão para o arquivo mensal; ativas ficam; nada se perde', () => {
  const ls = []; for (let i = 0; i < 5000; i++) ls.push(i < 700 ? linhaFim(i, { status: 'em_atendimento', id: 'at-' + i }) : linhaFim(i));
  const lista = P.normalizarLista({ linhas: ls }); assert.equal(lista.length, 5000, 'a leitura não corta o que já está gravado');
  const sai = P.paraArquivo(lista);
  assert.ok(sai.linhas.length <= 3000 + 1 && sai.linhas.length >= 2900, 'volta para ~3.000: ' + sai.linhas.length);
  assert.equal(sai.linhas.length + sai.arquivar.length, 5000);
  assert.ok(sai.arquivar.every((l) => !P.ATIVOS.includes(l.status)), 'nunca arquiva ativa');
  assert.equal(sai.linhas.filter((l) => P.ATIVOS.includes(l.status)).length, 700);
  const velho = Math.max(...sai.arquivar.map((l) => Date.parse(l.atualizadoEm))), novo = Math.min(...sai.linhas.filter((l) => !P.ATIVOS.includes(l.status)).map((l) => Date.parse(l.atualizadoEm)));
  assert.ok(velho <= novo, 'as mais antigas é que saem');
  assert.equal(new Set(sai.linhas.concat(sai.arquivar).map((l) => l.id)).size, 5000, 'união = tudo, sem repetir');
  // com 4.000 ou menos não mexe; ativas nunca saem nem se tudo for ativo
  assert.equal(P.paraArquivo(lista.slice(0, 4000)).arquivar.length, 0);
  const todasAtivas = P.normalizarLista({ linhas: ls.map((l) => Object.assign({}, l, { status: 'recebida' })) });
  assert.equal(P.paraArquivo(todasAtivas).arquivar.length, 0);
  // finalizada há mais de 60 dias (sem encaminhamento) deixa de ser apagada: vai para o arquivo
  const velhas = P.normalizarLista({ linhas: [linhaFim(1, { atualizadoEm: '2025-01-01T00:00:00.000Z' })] });
  const r = P.aplicar(velhas, CRIAR({ pedido: '777777' }), 'Ana', Date.now()); assert.equal(r.linhas.length, 1);
  const s2 = P.paraArquivo(r.linhas); assert.deepEqual(s2.arquivar.map((l) => l.id), ['fim-1']);
});

test('arquivamento pelo servidor: grava prioridades-arquivo-AAAA-MM.json (append, nunca sobrescreve) e os tempos/consulta leem o arquivo', async () => {
  const { call, data, admin, equipe, k, U, fechar } = await subir();
  try {
    const arq = path.join(data, 'prioridades-vendedoras.json');
    const ls = []; for (let i = 0; i < 4100; i++) ls.push(linhaFim(i));
    fs.writeFileSync(arq, JSON.stringify({ linhas: ls }));
    const lider = await equipe('lider.a', ['ocorrencias']);
    // uma ação qualquer da vendedora dispara o arquivamento junto da gravação
    assert.equal((await call(U('prioridade'), CORPO({ pedido: '400001' }))).status, 200);
    const depois = JSON.parse(fs.readFileSync(arq, 'utf8')).linhas;
    assert.ok(depois.length <= 3001 && depois.length > 2900, 'lista voltou para ~3.000: ' + depois.length);
    const arqs = fs.readdirSync(data).filter((f) => /^prioridades-arquivo-\d{4}-\d{2}\.json$/.test(f));
    assert.ok(arqs.length >= 1, 'arquivo mensal criado');
    const noArquivo = arqs.flatMap((f) => JSON.parse(fs.readFileSync(path.join(data, f), 'utf8')).linhas);
    assert.equal(depois.length + noArquivo.length, 4101, 'nada se perdeu: lista + arquivo = tudo');
    assert.equal(new Set(depois.concat(noArquivo).map((l) => l.id)).size, 4101);
    for (const f of arqs) { const o = JSON.parse(fs.readFileSync(path.join(data, f), 'utf8')); assert.equal(o.mes, f.slice(20, 27)); assert.ok(o.linhas.every((l) => mesDe(l.atualizadoEm) === o.mes), 'cada linha no mês da última atualização'); }
    // append: um segundo arquivamento não apaga o que já estava lá
    const antesQtd = noArquivo.length;
    const mais = JSON.parse(fs.readFileSync(arq, 'utf8')).linhas; for (let i = 5000; i < 6200; i++) mais.push(linhaFim(i));
    fs.writeFileSync(arq, JSON.stringify({ linhas: mais }));
    assert.equal((await call(U('prioridade'), CORPO({ pedido: '400003', pedidoPor: 'Bia Souza' }))).status, 200);
    const noArquivo2 = fs.readdirSync(data).filter((f) => /^prioridades-arquivo-/.test(f)).flatMap((f) => JSON.parse(fs.readFileSync(path.join(data, f), 'utf8')).linhas);
    assert.ok(noArquivo2.length > antesQtd); assert.ok(new Set(noArquivo.map((l) => l.id)).size === antesQtd && noArquivo.every((l) => noArquivo2.some((x) => x.id === l.id)), 'o que já estava arquivado continua lá');
    // tempos com o período todo conta lista + arquivo; consulta do arquivo por mês e por solicitação
    const t = await call('/api/gestao/tempos?dias=180', null, { cookie: lider });
    assert.ok(t.data.solicitacoes >= 4100 + 1200, 'o relatório lê o arquivo: ' + t.data.solicitacoes);
    const mes = arqs[0].slice(20, 27), lista = await call('/api/gestao/arquivo?mes=' + mes, null, { cookie: lider });
    assert.equal(lista.status, 200); assert.ok(lista.data.total > 0 && lista.data.itens.length <= 100 && lista.data.paginas >= 1);
    const um = await call('/api/gestao/arquivo?mes=' + mes + '&id=' + lista.data.itens[0].id, null, { cookie: lider });
    assert.equal(um.status, 200); assert.ok(um.data.linha.historico.length >= 1);
    assert.equal((await call('/api/gestao/arquivo?mes=2026-13', null, { cookie: lider })).status, 400);
    assert.equal((await call('/api/gestao/arquivo?mes=' + mes, null, { cookie: await equipe('sem.papel', ['controle0201']) })).status, 403);
    assert.equal((await call('/api/gestao/arquivo?mes=' + mes)).status, 401);
    // o resumo continua do que está na lista (ativas nunca saem)
    assert.ok((await call('/api/gestao/resumo', null, { cookie: admin })).data.contagens.novas >= 1);
  } finally { await fechar(); }
});

test('histórico nunca perde evento: passou de 400, os antigos vão para o arquivo e fica um marcador; o "criado" permanece', async () => {
  // modelo
  let r = P.aplicar([], CRIAR(), 'Ana', Date.now()); const id = r.resultado.id; let ls = r.linhas; const arquivados = [];
  for (let i = 0; i < 450; i++) {
    r = P.aplicar(ls, { acao: 'interno', id, texto: 'nota ' + i }, 'lider', Date.now() + i + 1); assert.ok(!r.erro);
    const sai = P.paraArquivo(r.linhas); ls = sai.linhas; for (const e of sai.eventos) arquivados.push(...e.eventos); // cada gravação leva os eventos que saíram ao arquivo
    assert.ok(!('paraArquivo' in ls[0]), 'campo transitório não vai para a lista');
  }
  const l = ls[0]; assert.ok(l.historico.length <= P.MAX_HISTORICO, 'teto respeitado: ' + l.historico.length);
  assert.equal(l.historico[0].acao, 'criado'); assert.equal(l.historico[1].acao, 'arquivo'); assert.match(l.historico[1].texto, /^\d+ eventos antigos arquivados$/);
  assert.equal(arquivados.length + l.historico.filter((h) => h.acao !== 'arquivo').length, 451, 'criado + 450 notas = tudo está em algum lugar');
  assert.equal(l.eventosArquivados, arquivados.length);
  assert.equal(new Set(arquivados.map((e) => e.texto)).size, arquivados.length, 'nenhum evento arquivado duas vezes');
  // a vendedora não vê o marcador; o setor não confunde
  assert.ok(!JSON.stringify(P.visaoMeu(l, true)).includes('arquivad'));
  // servidor: linha com 400 eventos + 1 nova ação → eventos antigos no arquivo do mês
  const { call, data, admin, fechar } = await subir();
  try {
    const hist = [{ em: new Date(Date.now() - 864e5).toISOString(), acao: 'criado', por: 'Ana', texto: 'x', status: 'recebida' }];
    for (let i = 1; i < 400; i++) hist.push({ em: new Date(Date.now() - 864e5 + i * 1000).toISOString(), acao: 'interno', por: 'lider', texto: 'n' + i, status: '' });
    const ln = linhaFim(1, { id: 'cheia', status: 'em_analise', historico: hist, pedido: '400001' });
    fs.writeFileSync(path.join(data, 'prioridades-vendedoras.json'), JSON.stringify({ linhas: [ln] }));
    assert.equal((await call('/api/prioridades', { acao: 'interno', id: 'cheia', texto: 'a gota' }, { cookie: admin })).status, 200);
    const guardada = JSON.parse(fs.readFileSync(path.join(data, 'prioridades-vendedoras.json'), 'utf8')).linhas[0];
    assert.ok(guardada.historico.length <= 400); assert.equal(guardada.historico[0].acao, 'criado'); assert.ok(guardada.eventosArquivados > 0);
    const f = fs.readdirSync(data).find((x) => /^prioridades-arquivo-/.test(x)); const a = JSON.parse(fs.readFileSync(path.join(data, f), 'utf8'));
    assert.equal(a.eventos[0].id, 'cheia'); assert.equal(a.eventos[0].eventos.length, guardada.eventosArquivados);
    assert.equal(a.eventos[0].eventos.length + guardada.historico.filter((h) => h.acao !== 'arquivo').length, 401);
  } finally { await fechar(); }
});

test('retenção: nenhuma linha some sem passar pelo arquivo (60 dias, tamanho e histórico usam o mesmo caminho)', () => {
  const velhas = P.normalizarLista({ linhas: [linhaFim(1, { atualizadoEm: '2025-02-01T00:00:00.000Z', criadoEm: '2025-02-01T00:00:00.000Z' }), linhaFim(2, { status: 'recebida' })] });
  const div = P.dividirIdade(velhas, Date.now()); assert.equal(div.mantidas.length + div.arquivar.length, 2); assert.equal(div.arquivar[0].id, 'fim-1');
  assert.equal(P.limpar(velhas, Date.now()).length, 1, 'limpar() segue igual para quem só quer a lista');
  const enc = P.normalizarLista({ linhas: [linhaFim(3, { atualizadoEm: '2025-02-01T00:00:00.000Z', gestao: { encaminhadoEm: '2025-02-01T00:00:00.000Z', setor: 'separacao' } })] });
  assert.equal(P.dividirIdade(enc, Date.now()).arquivar.length, 0, 'encaminhadas ficam até a regra de tamanho');
});

test('vazamento: quem só reforçou o pedido de outra pessoa não recebe a pergunta, o "aguarda você" nem o texto da conclusão', () => {
  let r = P.aplicar([], CRIAR({ conta: 'vera' }), 'Vera', Date.now()); const id = r.resultado.id;
  r = P.aplicar(r.linhas, { acao: 'status', id, status: 'aprovada' }, 'lider', Date.now() + 1);
  r = P.aplicar(r.linhas, { acao: 'pedir_retorno', id, texto: 'Qual a filial de retirada?' }, 'lider', Date.now() + 2);
  const l = r.linhas[0];
  const dona = P.visaoMeu(l, true), reforco = P.visaoMeu(l, false, (x) => 'r-' + x);
  assert.equal(dona.retorno.pergunta, 'Qual a filial de retirada?'); assert.equal(dona.retorno.aguardaVoce, true);
  assert.equal(reforco.retorno.pergunta, ''); assert.equal(reforco.retorno.aguardaVoce, false);
  assert.ok(!JSON.stringify(reforco).includes('filial de retirada'), 'a pergunta não aparece em lugar nenhum');
  r = P.aplicar(r.linhas, { acao: 'resposta_vendedora', id, texto: 'Cambuci' }, 'Vera', Date.now() + 3, { papel: 'vendedora' });
  r = P.aplicar(r.linhas, { acao: 'status', id, status: 'concluida', confirmar: true, motivo: 'Retirada liberada no balcão 3' }, 'lider', Date.now() + 4);
  const fim = r.linhas[0], d2 = P.visaoMeu(fim, true), r2 = P.visaoMeu(fim, false, (x) => 'r-' + x);
  assert.equal(d2.retorno.conclusao.texto, 'Retirada liberada no balcão 3'); assert.equal(r2.retorno.conclusao.texto, '');
  assert.ok(!r2.historico.some((h) => /balcão 3|Cambuci/.test(h.texto || '')), 'nem a conclusão nem a resposta dela no histórico do reforço');
});

test('reabrir uma concluída que passou por um setor: volta ao líder, sai da fila do setor e o histórico registra', () => {
  let r = P.aplicar([], CRIAR(), 'Ana', Date.now()); const id = r.resultado.id; const lider = { papel: 'lider', login: 'lider', config: { responsaveis: { separacao: ['sep.ana'] } } }, setor = { papel: 'setor', setores: ['separacao'], login: 'sep.ana' };
  r = P.aplicar(r.linhas, { acao: 'encaminhar', id, setor: 'separacao', aprovar: true }, 'lider', Date.now() + 1, lider);
  r = P.aplicar(r.linhas, { acao: 'aceitar', id }, 'Sep Ana', Date.now() + 2, setor);
  r = P.aplicar(r.linhas, { acao: 'finalizar', id, confirmar: true, motivo: 'feito' }, 'Sep Ana', Date.now() + 3, setor);
  assert.equal(r.linhas[0].status, 'concluida'); assert.equal(P.visaoDoSetor(r.linhas[0], ['separacao']), true);
  r = P.aplicar(r.linhas, { acao: 'status', id, status: 'em_analise' }, 'lider', Date.now() + 4);
  const l = r.linhas[0]; assert.equal(l.status, 'em_analise'); assert.equal(l.gestao.setor, ''); assert.equal(l.gestao.setorAnterior, 'separacao');
  assert.equal(P.visaoDoSetor(l, ['separacao']), false, 'a fila do setor não lista mais');
  assert.ok(l.historico.some((h) => h.acao === 'sistema' && /voltou para o líder/.test(h.texto)), 'registrado no histórico');
  assert.equal(P.aplicar(r.linhas, { acao: 'aceitar', id }, 'Sep Ana', Date.now() + 5, setor).erro, 'Pedido de prioridade não encontrado.', 'o setor não mexe mais nela');
  assert.ok(G.sugerirSetor('nao_separado'));
});

test('perfil gestao_setor: o servidor concede ao indicar o responsável; "limitar" deixa SÓ a central; /api/controle e /api/saldo ficam fechados', async () => {
  const { call, admin, equipe, fechar } = await subir();
  try {
    const sep = await equipe('sep.ana', ['controle0201']), so = await equipe('so.central', ['gaveta']);
    let c = await call('/api/gestao/config', { prazos: {}, responsaveis: { separacao: ['sep.ana'], conferencia: ['so.central'] } }, { cookie: admin });
    assert.equal(c.status, 200);
    const us = (await call('/api/usuarios', null, { cookie: admin })).data.usuarios;
    assert.ok(us.find((u) => u.usuario === 'sep.ana').perfis.includes('gestao_setor'), 'ganhou o perfil da central'); assert.ok(us.find((u) => u.usuario === 'sep.ana').perfis.includes('controle0201'), 'sem limitar, os outros ficam');
    const ana = c.data.usuarios.find((u) => u.usuario === 'sep.ana'); assert.deepEqual(ana.perfisSC9, ['controle0201']); assert.equal(ana.soCentral, false, 'o painel avisa: ainda tem dados do SC9');
    // limitar só a Ana
    c = await call('/api/gestao/config', { prazos: {}, responsaveis: { separacao: ['sep.ana'], conferencia: ['so.central'] }, limitar: ['sep.ana', 'ninguem.fora'] }, { cookie: admin });
    assert.equal(c.status, 200); assert.equal(c.data.usuarios.find((u) => u.usuario === 'sep.ana').soCentral, true); assert.ok(c.data.alteracoes[0].texto.includes('limitado'));
    const us2 = (await call('/api/usuarios', null, { cookie: admin })).data.usuarios;
    assert.deepEqual(us2.find((u) => u.usuario === 'sep.ana').perfis, ['gestao_setor']); assert.equal(us2.find((u) => u.usuario === 'ninguem.fora'), undefined);
    // a Ana (só a central) entra na fila do setor e em mais nada do SC9
    assert.equal((await call('/api/gestao/eu', null, { cookie: sep })).data.papel, 'setor');
    assert.equal((await call('/api/gestao/setor', null, { cookie: sep })).status, 200);
    for (const rota of ['/api/controle', '/api/saldo', '/api/usuarios', '/api/prioridades', '/api/gestao/config', '/api/gestao/tempos']) { const s = (await call(rota, null, { cookie: sep })).status; assert.ok([401, 403, 404].includes(s), rota + ' deveria estar fechada para quem só tem a central (veio ' + s + ')'); }
    // editar as telas da pessoa pela tela de Acessos (que não conhece o perfil) não tira o perfil da central
    assert.equal((await call('/api/usuarios', { acao: 'perfis', usuario: 'so.central', perfis: ['gaveta'] }, { cookie: admin })).status, 200);
    assert.ok((await call('/api/usuarios', null, { cookie: admin })).data.usuarios.find((u) => u.usuario === 'so.central').perfis.includes('gestao_setor'));
    // quem não é admin não limita; não é possível se auto-promover pela configuração
    const lider = await equipe('lider.p', ['ocorrencias']);
    assert.equal((await call('/api/gestao/config', { prazos: {}, responsaveis: { separacao: ['lider.p'] }, limitar: ['lider.p'] }, { cookie: lider })).status, 403);
    assert.ok((await call('/api/usuarios', null, { cookie: admin })).data.usuarios.find((u) => u.usuario === 'lider.p').perfis.includes('ocorrencias'));
  } finally { await fechar(); }
});

test('"Concluídas" não abre só 300 em silêncio: a lista diz o total e o "Mostrar mais" pede mais, sem baixar tudo de uma vez', async () => {
  const { call, data, admin, fechar } = await subir();
  try {
    const ls = []; for (let i = 0; i < 350; i++) ls.push(linhaFim(i, { status: 'concluida' }));
    fs.writeFileSync(path.join(data, 'prioridades-vendedoras.json'), JSON.stringify({ linhas: ls }));
    const a = await call('/api/prioridades', null, { cookie: admin }); assert.equal(a.data.demais.length, 300); assert.equal(a.data.totalDemais, 350);
    const b = await call('/api/prioridades?demais=600', null, { cookie: admin }); assert.equal(b.data.demais.length, 350); assert.equal(b.data.totalDemais, 350);
    assert.notEqual(a.headers.get('etag'), b.headers.get('etag'));
    assert.equal((await call('/api/prioridades?demais=600', null, { cookie: admin, headers: { 'If-None-Match': b.headers.get('etag') } })).status, 304);
    assert.equal((await call('/api/prioridades?demais=999999', null, { cookie: admin })).data.demais.length, 350, 'teto de segurança, nunca tudo sem limite');
    assert.equal((await call('/api/gestao/resumo', null, { cookie: admin })).data.contagens.concluidas, 350, 'o indicador conta todas');
    const js = fs.readFileSync(path.join(__dirname, '..', 'prioridades.js'), 'utf8');
    assert.match(js, /Mostrar mais 300/); assert.match(js, /Mostrando ' \+ d\.demais\.length \+ ' de ' \+ d\.totalDemais/);
  } finally { await fechar(); }
});
