// Onda 3: conversa dentro da solicitação, "aguardando você", reabrir e anexos (tipo pelos bytes, fora do JSON, só equipe e dona, retenção e cotas).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const S = require('../solicitacoes-store.js');
const A = require('../solicitacoes-anexos.js');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const t0 = Date.parse('2026-11-24T12:00:00.000Z');
const nova = (linhas, extra, em) => { const r = S.aplicar(linhas || [], Object.assign({ acao: 'criar', tipo: 'outro', texto: 'preciso de ajuda aqui', pedidoPor: 'Gi QA' }, extra), '', em || t0); assert.ok(!r.erro, r.erro); return r; };
const agir = (linhas, corpo, quem, em) => S.aplicar(linhas, corpo, quem || '', em || t0 + 1000);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF').toString('base64');
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(40)]).toString('base64');

test('conversa: pedir resposta vira "aguardando você", a resposta dela devolve; limites; ela não vê nomes da equipe', () => {
  let r = nova(); const id = r.resultado.id;
  r = agir(r.linhas, { acao: 'mensagem', id, texto: 'Qual o endereço?', pedirResposta: true }, 'maria.logistica');
  let l = r.linhas[0];
  assert.equal(l.status, 'aguardando_vendedora'); assert.ok(l.primeiraRespostaEm); assert.equal(l.mensagens[0].autor, 'maria.logistica');
  const visao = S.visaoMeu(l);
  assert.equal(visao.mensagens[0].autor, 'Logística'); assert.ok(!JSON.stringify(visao).includes('maria.logistica'), 'nome da equipe não sai');
  r = agir(r.linhas, { acao: 'mensagem_vendedora', id, texto: 'Rua A, 10' }, '', t0 + 2000); l = r.linhas[0];
  assert.deepEqual([l.status, l.mensagens.length, l.mensagens[1].autor], ['em_andamento', 2, 'Gi QA']);
  assert.match(agir(r.linhas, { acao: 'mensagem_vendedora', id, texto: '   ' }).erro, /Escreva/);
  assert.match(agir(r.linhas, { acao: 'mensagem_vendedora', id, texto: 'x'.repeat(501) }).erro, /500/);
  for (let i = 0; i < S.MAX_MENSAGENS_VENDEDORA - 1; i++) { r = agir(r.linhas, { acao: 'mensagem_vendedora', id, texto: 'msg ' + i }, '', t0 + 3000 + i); assert.ok(!r.erro, r.erro); }
  assert.match(agir(r.linhas, { acao: 'mensagem_vendedora', id, texto: 'mais uma' }).erro, /limite|hoje/);
  assert.ok(!agir(r.linhas, { acao: 'mensagem', id, texto: 'a equipe ainda consegue' }, 'm').erro);
});

test('aguardando aprovação continua depois da pergunta e da resposta', () => {
  let r = nova([], { tipo: 'saida_especial', pedido: '355386', dados: { modo: 'motoboy' } }); const id = r.resultado.id;
  r = agir(r.linhas, { acao: 'mensagem', id, texto: 'Qual o prazo?', pedirResposta: true }, 'm');
  r = agir(r.linhas, { acao: 'mensagem_vendedora', id, texto: 'hoje até 16h' });
  assert.equal(r.linhas[0].status, 'aguardando_aprovacao');
});

test('reabrir: só encerrada, com motivo, até 7 dias e no máximo 2 vezes', () => {
  let r = nova(); const id = r.resultado.id;
  assert.match(agir(r.linhas, { acao: 'reabrir', id, texto: 'não resolveu' }).erro, /ainda está aberta/);
  for (let i = 0; i < 2; i++) {
    r = agir(r.linhas, { acao: 'status', id, status: 'concluida', resposta: 'feito' }, 'm', t0 + 1000);
    assert.match(agir(r.linhas, { acao: 'mensagem_vendedora', id, texto: 'oi' }).erro, /Reabrir/);
    assert.match(agir(r.linhas, { acao: 'reabrir', id, texto: 'abc' }).erro, /mínimo 5/);
    assert.match(agir(r.linhas, { acao: 'reabrir', id, texto: 'não resolveu' }, '', t0 + 9 * 864e5).erro, /Não dá mais/);
    r = agir(r.linhas, { acao: 'reabrir', id, texto: 'não resolveu' }, '', t0 + 2000);
    assert.deepEqual([r.linhas[0].status, r.linhas[0].concluidaEm, r.linhas[0].reaberturas], ['recebida', '', i + 1]);
  }
  r = agir(r.linhas, { acao: 'status', id, status: 'concluida', resposta: 'feito' }, 'm');
  assert.match(agir(r.linhas, { acao: 'reabrir', id, texto: 'não resolveu' }).erro, /Não dá mais/);
  assert.match(S.historicoPublico(r.linhas[0]).map((h) => h.texto).join('|'), /Reaberta: não resolveu/);
});

test('dona: com login só o login; sem login só quem tem o id; id novo é aleatório; releitura do arquivo preserva tudo', () => {
  assert.equal(S.podeAcessar({ id: 'a', conta: 'gi' }, new Set(['a']), ''), false);
  assert.equal(S.podeAcessar({ id: 'a', conta: 'gi' }, new Set(), 'gi'), true);
  assert.equal(S.podeAcessar({ id: 'a', conta: '' }, new Set(['a']), ''), true);
  assert.equal(S.podeAcessar({ id: 'a', conta: '' }, new Set(), 'gi'), false);
  const r = nova(); assert.match(r.resultado.id, /[0-9a-f]{16}$/);
  const com = agir(r.linhas, { acao: 'mensagem', id: r.resultado.id, texto: 'oi' }, 'm').linhas;
  assert.deepEqual(S.normalizarLista({ linhas: JSON.parse(JSON.stringify(com)) }), com);
});

test('anexos (regras puras): tipo pelos primeiros bytes, tamanho, nome só como texto, download sempre como anexo e retenção de 90 dias', () => {
  assert.equal(A.validar(PDF).tipo, 'pdf'); assert.equal(A.validar(PNG).tipo, 'png'); assert.equal(A.validar(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]).toString('base64')).tipo, 'jpg');
  assert.match(A.validar(Buffer.from('<html><script>alert(1)</script>').toString('base64')).erro, /PDF, JPG ou PNG/);
  assert.match(A.validar('data:application/pdf;base64,' + PDF).erro, /ler/);
  assert.match(A.validar(Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(A.MAX_PDF)]).toString('base64')).erro, /5 MB/);
  assert.equal(A.nomeLimpo('a\r\nb"‮fdp.exe'), 'a b" fdp.exe');
  const anexo = { id: 'a'.repeat(32), nome: '"; filename="x.html', tipo: 'pdf' }, cab = A.cabecalhos({ protocolo: 'S-261124-001', anexos: [anexo] }, anexo, 10);
  assert.equal(cab['Content-Disposition'], 'attachment; filename="anexo-S-261124-001-1.pdf"'); assert.equal(cab['X-Content-Type-Options'], 'nosniff');
  assert.throws(() => A.nomeDoObjeto('../latest'));
  const linhas = [{ anexos: [{ id: 'x', em: new Date(t0 - 91 * 864e5).toISOString(), tamanho: 5 }, { id: 'y', em: new Date(t0 - 89 * 864e5).toISOString(), tamanho: 7 }] }];
  assert.deepEqual(A.vencidos(linhas, t0), ['x']);
  A.marcarRemovidos(linhas, ['x'], t0); assert.deepEqual(A.vencidos(linhas, t0), []); assert.equal(A.totalGuardado(linhas), 7);
});

async function subir({ comAtraso } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-onda3-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY; delete process.env.RENDER;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  if (comAtraso) { // imita a demora do Supabase na leitura das solicitações (o disco local responde na hora e esconde a corrida)
    const arq = path.join(dir, 'server.js'), fonte = fs.readFileSync(arq, 'utf8'), alvo = 'async function objLoad(name, { fresh = false } = {}) {';
    assert.ok(fonte.includes(alvo));
    fs.writeFileSync(arq, fonte.replace(alvo, alvo + ' if (global.__atrasoLeitura && name === "solicitacoes-vendedoras.json") await new Promise((r) => setTimeout(r, global.__atrasoLeitura));'));
  }
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (url, body, { cookie, token, headers } = {}) => {
    if (body && /solicitacao\/anexo\?/.test(url)) headers = Object.assign({ 'X-Sc9-Solic': body.id }, headers);
    const r = await fetch(base + url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', ...(cookie ? { Cookie: cookie } : {}), ...(token ? { 'X-Vend-Token': token } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
    const buf = Buffer.from(await r.arrayBuffer()); let data = {}; try { data = JSON.parse(buf.toString()); } catch (e) { /* arquivo */ }
    return { status: r.status, data, buf, headers: r.headers };
  };
  const login = async (corpo) => { const r = await fetch(base + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1' }, body: JSON.stringify(corpo) }); return (r.headers.get('set-cookie') || '').split(';')[0]; };
  const admin = await login({ password: process.env.APP_PASSWORD });
  const k = (await call('/api/vendedoras-link', { acao: 'gerar' }, { cookie: admin })).data.token;
  const U = (rota) => '/api/vendedoras/' + rota + (rota.includes('?') ? '&' : '?') + 'k=' + encodeURIComponent(k);
  return { call, login, admin, U, base, data: path.join(dir, 'data'), fechar: () => new Promise((r) => server.close(r)) };
}

test('servidor: conversa e anexo de ponta a ponta; só a dona e a equipe; fora do JSON; limite de 3; limpeza aos 90 dias', async () => {
  const { call, login, admin, U, data, fechar } = await subir();
  try {
    const cria = await call(U('solicitacao'), { tipo: 'outro', texto: 'preciso de ajuda aqui', pedidoPor: 'Gi QA' });
    assert.equal(cria.status, 200, JSON.stringify(cria.data));
    const id = cria.data.linha.id, dela = { id, ids: [id] };
    // sem o id no aparelho: não confirma nem que existe
    for (const rota of ['solicitacao/conversa', 'solicitacao/anexo', 'solicitacao/anexo-baixar']) assert.equal((await call(U(rota), { id, ids: [], acao: 'mensagem', texto: 'oi', base64: PDF }, {})).status, 404, rota);
    assert.equal((await call('/api/vendedoras/solicitacao/anexo?k=errado', Object.assign({ base64: PDF }, dela))).status, 401);
    assert.equal((await call(U('solicitacao/conversa'), Object.assign({ acao: 'status', texto: 'x', status: 'concluida' }, dela))).status, 400, 'ela não escolhe a ação');
    assert.equal((await call(U('solicitacao/conversa'), Object.assign({ acao: 'mensagem', texto: 'Oi, alguma novidade?' }, dela))).status, 200);
    assert.equal((await call(U('solicitacao/anexo'), Object.assign({ nome: 'x.pdf', base64: Buffer.from('<svg onload=alert(1)>').toString('base64') }, dela))).status, 400);
    const env = await call(U('solicitacao/anexo'), Object.assign({ nome: '<img src=x>.exe', base64: PDF }, dela));
    assert.equal(env.status, 200, JSON.stringify(env.data));
    const anexo = env.data.linha.anexos[0];
    assert.deepEqual([anexo.tipo, anexo.nome], ['pdf', '<img src=x>.exe']);
    const json = fs.readFileSync(path.join(data, 'solicitacoes-vendedoras.json'), 'utf8');
    assert.ok(!json.includes(PDF), 'o conteúdo fica fora do JSON'); assert.ok(fs.existsSync(path.join(data, 'solic-anexo-' + anexo.id + '.json')));
    const baixou = await call(U('solicitacao/anexo-baixar'), Object.assign({ anexo: anexo.id }, dela));
    assert.equal(baixou.status, 200); assert.equal(baixou.buf.toString('base64'), PDF);
    assert.match(baixou.headers.get('content-disposition'), /^attachment; filename="anexo-S-[\d-]+-1\.pdf"$/); assert.equal(baixou.headers.get('x-content-type-options'), 'nosniff');
    // equipe: precisa de sessão com o perfil
    const rota = '/api/solicitacoes/anexo?id=' + id + '&anexo=' + anexo.id;
    assert.equal((await call(rota)).status, 401);
    assert.equal((await call('/api/usuarios', { acao: 'criar', usuario: 'qa_sem', nome: 'QA', senha: 'senha-qa-sem-xyz', perfis: ['transferencia'] }, { cookie: admin })).status, 200);
    assert.equal((await call(rota, null, { cookie: await login({ usuario: 'qa_sem', password: 'senha-qa-sem-xyz' }) })).status, 403);
    const eq = await call(rota, null, { cookie: admin });
    assert.equal(eq.status, 200); assert.match(eq.headers.get('content-disposition'), /^attachment/);
    // outra solicitação não dá acesso ao anexo desta
    const outra = (await call(U('solicitacao'), { tipo: 'outro', texto: 'outro assunto qualquer', pedidoPor: 'Bia QA' })).data.linha.id;
    assert.equal((await call(U('solicitacao/anexo-baixar'), { id: outra, ids: [outra], anexo: anexo.id })).status, 404);
    // equipe pergunta; ela vê "aguardando" sem o nome de quem perguntou
    const perg = await call('/api/solicitacoes', { acao: 'mensagem', id, texto: 'Pode confirmar?', pedirResposta: true }, { cookie: admin });
    assert.equal(perg.status, 200);
    for (const acao of ['mensagem_vendedora', 'reabrir', 'anexar']) assert.equal((await call('/api/solicitacoes', { acao, id, texto: 'forjado' }, { cookie: admin })).status, 400, acao);
    const minhas = (await call(U('solicitacoes?ids=' + id))).data;
    assert.equal(minhas.ativas[0].status, 'aguardando_vendedora'); assert.equal(minhas.anexosAtivos, true);
    // no máximo 3
    for (let i = 0; i < 2; i++) assert.equal((await call(U('solicitacao/anexo'), Object.assign({ nome: 'f.png', base64: PNG }, dela))).status, 200);
    assert.match((await call(U('solicitacao/anexo'), Object.assign({ nome: 'f.png', base64: PNG }, dela))).data.error, /No máximo 3/);
    assert.equal(fs.readdirSync(data).filter((f) => f.startsWith('solic-anexo-')).length, 3, 'recusado não deixa arquivo para trás');
  } finally { await fechar(); }
});

test('servidor: com login, o id sozinho não basta; anexo velho é apagado e responde 410', async () => {
  const { call, admin, U, data, fechar } = await subir();
  try {
    const conta = (await call(U('conta'), { acao: 'criar', nome: 'Gi QA', login: 'gi.qa', email: 'gi.qa@implacil.com.br', codigo: 'codigo-gi-qa-9' })).data.token;
    const id = (await call(U('solicitacao'), { tipo: 'outro', texto: 'preciso de ajuda aqui' }, { token: conta })).data.linha.id;
    assert.equal((await call(U('solicitacao/conversa'), { id, ids: [id], acao: 'mensagem', texto: 'sem login' })).status, 404);
    const env = await call(U('solicitacao/anexo'), { id, nome: 'a.pdf', base64: PDF }, { token: conta });
    assert.equal(env.status, 200, JSON.stringify(env.data));
    const anexo = env.data.linha.anexos[0].id, arq = path.join(data, 'solicitacoes-vendedoras.json');
    const j = JSON.parse(fs.readFileSync(arq, 'utf8')); j.linhas.find((l) => l.id === id).anexos[0].em = new Date(Date.now() - 91 * 864e5).toISOString(); fs.writeFileSync(arq, JSON.stringify(j));
    assert.equal((await call('/api/solicitacoes', null, { cookie: admin })).status, 200); // a lista da equipe dispara a limpeza
    assert.ok(!fs.existsSync(path.join(data, 'solic-anexo-' + anexo + '.json')), 'conteúdo apagado');
    assert.equal((await call('/api/solicitacoes/anexo?id=' + id + '&anexo=' + anexo, null, { cookie: admin })).status, 410);
  } finally { await fechar(); }
});

test('servidor: envio abandonado ou sem dona não prende vaga; anexos não gastam a cota dos avisos; sem login não vê conversa; equipe apaga anexo', async () => {
  const { call, admin, U, base, data, fechar } = await subir();
  try {
    const id = (await call(U('solicitacao'), { tipo: 'outro', texto: 'preciso de ajuda aqui', pedidoPor: 'Gi QA' })).data.linha.id;
    const url = new URL(base + U('solicitacao/anexo'));
    // abandona o envio em momentos diferentes (antes e no meio do corpo), mais vezes do que há vagas
    for (let i = 0; i < 5; i++) await new Promise((ok) => {
      const r = require('node:http').request(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Sc9-App': '1', 'X-Sc9-Solic': id, 'Content-Length': 5000 } });
      r.on('error', () => {}); r.write('{"id":"'); setTimeout(() => { r.destroy(); setTimeout(ok, 60); }, i % 2 ? 0 : 40);
    });
    const depois = await call(U('solicitacao/anexo'), { id, ids: [id], nome: 'a.pdf', base64: PDF });
    assert.equal(depois.status, 200, JSON.stringify(depois.data));
    assert.equal((await call(U('solicitacao/anexo'), { id, ids: [id], base64: PDF }, { headers: { 'X-Sc9-Solic': 'outro' } })).status, 404);
    for (let i = 0; i < 10; i++) await call(U('solicitacao/anexo'), { id, ids: [id], base64: 'x' });
    const aviso = await call(U('aviso'), { pedido: '355386', tipo: 'endereco', texto: 'mudou o endereço de entrega', pedidoPor: 'Gi QA' });
    assert.notEqual(aviso.status, 429, 'anexos não podem travar os avisos');
    // equipe apaga o anexo: o conteúdo some e a vendedora vê que foi apagado
    const anexo = depois.data.linha.anexos[0].id;
    const ap = await call('/api/solicitacoes', { acao: 'apagar_anexo', id, anexo }, { cookie: admin });
    assert.equal(ap.status, 200, JSON.stringify(ap.data)); assert.ok(!fs.existsSync(path.join(data, 'solic-anexo-' + anexo + '.json')));
    // solicitação com login vista só pelo id
    const conta = (await call(U('conta'), { acao: 'criar', nome: 'Bia QA', login: 'bia.qa', email: 'bia.qa@implacil.com.br', codigo: 'codigo-bia-qa-9' })).data.token;
    const idB = (await call(U('solicitacao'), { tipo: 'outro', texto: 'assunto com login' }, { token: conta })).data.linha.id;
    await call(U('solicitacao/conversa'), { id: idB, acao: 'mensagem', texto: 'segredo da conversa' }, { token: conta });
    const semToken = (await call(U('solicitacoes?ids=' + idB))).data;
    assert.equal(semToken.ativas[0].precisaEntrar, true); assert.ok(!JSON.stringify(semToken).includes('segredo da conversa'));
    assert.ok(JSON.stringify((await call(U('solicitacoes'), null, { token: conta })).data).includes('segredo da conversa'));
  } finally { await fechar(); }
});

test('servidor: com leitura lenta, desistir com o corpo já enviado ou no meio do download não prende vaga', async () => {
  const { call, U, base, fechar } = await subir({ comAtraso: true });
  const http = require('node:http');
  // manda o pedido inteiro e desconecta enquanto o servidor ainda está lendo o armazenamento
  const desistir = (rota, corpo, cab) => new Promise((ok) => {
    const txt = JSON.stringify(corpo);
    const r = http.request(new URL(base + U(rota)), { method: 'POST', agent: false, headers: Object.assign({ 'Content-Type': 'application/json', 'X-Sc9-App': '1', 'Content-Length': Buffer.byteLength(txt) }, cab) });
    r.on('error', () => {}); r.end(txt); setTimeout(() => { r.destroy(); setTimeout(ok, 30); }, 80);
  });
  try {
    const ids = [];
    for (let i = 0; i < 4; i++) ids.push((await call(U('solicitacao'), { tipo: 'outro', texto: 'preciso de ajuda aqui ' + i, pedidoPor: 'Gi QA' })).data.linha.id);
    const primeiro = await call(U('solicitacao/anexo'), { id: ids[3], ids, nome: 'a.pdf', base64: PDF });
    assert.equal(primeiro.status, 200, JSON.stringify(primeiro.data));
    global.__atrasoLeitura = 300;
    for (let i = 0; i < 3; i++) await desistir('solicitacao/anexo', {}, { 'X-Sc9-Solic': ids[i] });
    for (let i = 0; i < 6; i++) await desistir('solicitacao/anexo-baixar', { id: ids[3], ids, anexo: primeiro.data.linha.anexos[0].id }, {});
    await new Promise((r) => setTimeout(r, 900));
    global.__atrasoLeitura = 0;
    for (const id of [ids[0], ids[3]]) { const r = await call(U('solicitacao/anexo'), { id, ids, nome: 'b.pdf', base64: PDF }); assert.equal(r.status, 200, JSON.stringify(r.data)); }
    assert.equal((await call(U('solicitacao/anexo-baixar'), { id: ids[3], ids, anexo: primeiro.data.linha.anexos[0].id })).status, 200);
  } finally { global.__atrasoLeitura = 0; await fechar(); }
});

test('teto geral de mensagens não impede responder quando a logística espera; o erro não culpa a vendedora', () => {
  let r = nova([], { pedidoPor: 'Bia QA' }); const id = r.resultado.id;
  let cheio = r;
  for (let n = 0; n < 15; n++) { // 15 vendedoras com 40 mensagens cada = 600 no dia
    cheio = nova(cheio.linhas, { pedidoPor: 'Outra ' + n });
    cheio.linhas.find((l) => l.id === cheio.resultado.id).mensagens = Array.from({ length: 40 }, (_, i) => ({ id: 'm' + n + '-' + i, em: new Date(t0).toISOString(), de: 'vendedora', autor: 'Outra ' + n, texto: 'x' }));
  }
  assert.match(agir(cheio.linhas, { acao: 'mensagem_vendedora', id, texto: 'oi' }).erro, /mensagens demais hoje/);
  r = agir(cheio.linhas, { acao: 'mensagem', id, texto: 'Qual a nota?', pedirResposta: true }, 'm');
  assert.ok(!agir(r.linhas, { acao: 'mensagem_vendedora', id, texto: 'é a 123' }).erro);
});

test('cota geral de anexos: teto diário em bytes e teto somando todos os nomes sem login', () => {
  const em = new Date(t0).toISOString(), muitos = [{ conta: '', anexos: Array.from({ length: A.MAX_SEM_LOGIN_DIA }, () => ({ em, tamanho: 10 })) }];
  assert.match(A.erroDeCotaGeral(muitos, { conta: '' }, 10, t0), /sem login/); assert.equal(A.erroDeCotaGeral(muitos, { conta: 'gi' }, 10, t0), '');
  assert.match(A.erroDeCotaGeral([{ conta: 'x', anexos: [{ em, tamanho: A.MAX_BYTES_DIA }] }], { conta: 'gi' }, 1, t0), /hoje/);
});

test('telas: conversa e anexos nos dois lados, aviso de documento sensível e nada de HTML cru', () => {
  const v = ler('solicitacoes-vend.js'), u = ler('solicitacoes-ui.js');
  assert.match(v, /Não envie documento pessoal sensível/); assert.match(v, /Reabrir/); assert.match(v, /Aguardando você/);
  assert.match(u, /acao: 'mensagem'/); assert.match(u, /\/api\/solicitacoes\/anexo\?/); assert.match(ler('prioridades.js'), /async function baixarDoServidor[\s\S]{0,300}if \(!r\.ok\)/);
  for (const f of ['solicitacoes-comum.js', 'solicitacoes-vend.js', 'solicitacoes-ui.js']) assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(ler(f)), f);
});
