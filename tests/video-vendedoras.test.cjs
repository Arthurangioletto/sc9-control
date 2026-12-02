// Vídeo "Veja como usar o aplicativo" das vendedoras: lista de capítulos válida, servidor (tipo, Range, só o que está na lista), cartão no Início e sem HTML cru.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const vm = require('node:vm');
const { intervalo } = require('../videos-servidor.js');

const RAIZ = path.join(__dirname, '..');
const ler = (f) => fs.readFileSync(path.join(RAIZ, f), 'utf8');
const manifesto = JSON.parse(ler('videos/capitulos.json'));

test('capitulos.json: campos, nomes seguros, ids únicos, arquivos existem, MP4 com índice no começo e total até 6 MB', () => {
  assert.ok(manifesto.capitulos.length >= 5);
  assert.match(manifesto.poster, /^[a-z0-9-]+\.jpg$/);
  assert.equal(fs.readFileSync(path.join(RAIZ, 'videos', manifesto.poster)).subarray(0, 2).toString('hex'), 'ffd8');
  let bytes = fs.statSync(path.join(RAIZ, 'videos', manifesto.poster)).size;
  assert.equal(new Set(manifesto.capitulos.map((c) => c.id)).size, manifesto.capitulos.length);
  for (const c of manifesto.capitulos) {
    assert.ok(c.id && c.titulo, JSON.stringify(c));
    assert.match(c.arquivo, /^[a-z0-9-]+\.mp4$/);
    assert.ok(c.duracao > 0); assert.match(c.data, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(Array.isArray(c.texto) && c.texto.length && c.texto.every((t) => typeof t === 'string' && t.trim()), 'transcrição de ' + c.id);
    const b = fs.readFileSync(path.join(RAIZ, 'videos', c.arquivo));
    bytes += b.length;
    assert.equal(b.subarray(4, 8).toString(), 'ftyp');
    assert.ok(b.indexOf('moov') > 0 && b.indexOf('moov') < b.indexOf('mdat'), 'faststart: ' + c.arquivo);
  }
  assert.ok(bytes <= 6 * 1024 * 1024, 'total ' + bytes);
});

test('versão 5 (#173, só a saída prova): "Acompanhar um pedido", "Pedir ajuda" e "Retirada e prazo" dizem o que a tela mostra agora, e a lista bate com o roteiro', () => {
  const roteiro = JSON.parse(ler('videos/fonte/roteiro.json')), porId = Object.fromEntries(manifesto.capitulos.map((c) => [c.id, c]));
  assert.equal(manifesto.capitulos.length, 9);
  for (const r of roteiro) { assert.equal(r.versao, 5, r.id); assert.deepEqual(porId[r.id].texto, r.cenas.map((c) => c.texto), 'transcrição = legenda de ' + r.id); assert.match(porId[r.id].arquivo, /-v5\.mp4$/); }
  const a = porId.acompanhar.texto.join(' '), r = porId['retirada-e-prazo'].texto.join(' '), aj = porId['o-que-voce-precisa'].texto.join(' ');
  assert.ok(!/oito etapas/.test(a), 'a tela tem 8 ou 9 etapas');
  for (const t of ['número do pedido', 'em destaque', 'em ordem', 'verde', 'azul', 'cinza', 'O que significa cada etapa', 'fechamento do mês', 'a nota', 'Recebido', 'separado, conferido e levado para a expedição', 'ainda não desceu para a expedição', 'Pronto para despacho', 'só a etapa Na expedição quer dizer que o pedido está pronto', 'Última atualização', 'Atualizar acompanhamento']) assert.ok(a.includes(t), t);
  for (const t of ['Pronto para despacho', 'coleta da transportadora', '18h', 'já desceu para a expedição', 'falta conferir e descer para a expedição']) assert.ok(r.includes(t), t);
  assert.ok(aj.includes('separação já foi registrada') && aj.includes('A logística vai avaliar'), 'Pedir ajuda: aviso de separação registrada');
  // só a saída prova: nenhuma legenda afirma pronto/despachar sem a saída (a nota sozinha não prova nada)
  for (const c of manifesto.capitulos) for (const t of c.texto) assert.ok(!/separado, conferido e despachado|já está pronto\./.test(t), t);
  assert.ok(!/está separado, conferido e na expedição/.test(r) || /já desceu para a expedição/.test(r));
  // os nomes ditos no vídeo existem na tela
  const tela = ler('vendedoras.js') + ler('rastreio.js');
  for (const t of ['Andamento do pedido', 'O que significa cada etapa', 'Última atualização', 'Atualizar acompanhamento', 'Nota fiscal emitida', 'Pronto para despacho', 'Na expedição', 'ainda não desceu para a expedição', 'Há separação registrada']) assert.ok(tela.includes(t) || ler('solicitacoes-store.js').includes(t) || ler('risco-hoje.js').includes(t) || ler('vendedoras-inicio.js').includes(t), t);
  assert.match(ler('rastreio.js'), /A nota foi emitida ' \+ quandoFoi/);
});

test('Range: intervalos válidos, sufixo, fora do arquivo e cabeçalho estranho', () => {
  assert.deepEqual(intervalo('bytes=0-1', 100), { de: 0, ate: 1 });
  assert.deepEqual(intervalo('bytes=10-', 100), { de: 10, ate: 99 });
  assert.deepEqual(intervalo('bytes=-5', 100), { de: 95, ate: 99 });
  assert.deepEqual(intervalo('bytes=-500', 100), { de: 0, ate: 99 });
  assert.deepEqual(intervalo('bytes=90-999', 100), { de: 90, ate: 99 });
  assert.equal(intervalo('bytes=100-', 100), false);
  assert.equal(intervalo('bytes=-0', 100), false);
  for (const x of ['', undefined, 'bytes=-', 'bytes=5-1', 'bytes=0-1,5-9', 'items=0-1', 'bytes=a-b']) assert.equal(intervalo(x, 100), null, String(x));
});

test('cartão: no fim das telas de entrada, vídeo sem pré-carregar, escolha guardada com try/catch, transcrição e nada de HTML cru', () => {
  const js = ler('vendedoras-video.js');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/.test(js));
  assert.match(js, /controls: true, preload: 'none', playsinline: true, poster:/);
  assert.match(js, /try \{ return root\.localStorage\.getItem/); assert.match(js, /try \{ root\.localStorage\.setItem/);
  assert.match(js, /Ler o vídeo em texto/);
  assert.match(ler('vendedoras-inicio.js'), /root\.VendVideo \? root\.VendVideo\.cartao\(\) : null\];/, 'o vídeo fica no fim do Início (a primeira ação não some atrás dele)');
  assert.match(ler('vendedoras.js'), /outrosAssuntos\(\), faixaProcesso\('rastrear'\), root\.VendVideo \? root\.VendVideo\.cartao\(\) : null/);
  const html = ler('vendedoras.html');
  assert.ok(html.indexOf('/vendedoras-video.js') > html.indexOf('/central-ui.js') && html.indexOf('/vendedoras-video.js') < html.indexOf('/vendedoras.js"'));
  const win = { Central: { h: () => ({}), icone: () => ({}) } }; win.window = win;
  vm.runInNewContext(js, win);
  const { validos, duracaoTxt } = win.VendVideo._teste;
  const lista = validos({ capitulos: [{ titulo: 'a', arquivo: 'a-v1.mp4' }, { titulo: 'b', arquivo: 'https://fora/x.mp4' }, { titulo: 'c', arquivo: '../server.mp4' }, null] });
  assert.deepEqual(Array.from(lista, (c) => c.titulo), ['a']);
  assert.equal(duracaoTxt(90.2).replace(/ /g, ' '), '1 min 30 s'); assert.equal(duracaoTxt(0), '');
});

test('servidor: tipo certo, Range 206/416, HEAD e 304; só o que está na lista; CSP libera mídia só do próprio servidor', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sc9-video-'));
  for (const f of fs.readdirSync(RAIZ)) if (/\.(js|html|css|json)$/.test(f)) fs.copyFileSync(path.join(RAIZ, f), path.join(dir, f));
  fs.cpSync(path.join(RAIZ, 'videos'), path.join(dir, 'videos'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'videos', 'fora-da-lista.mp4'), 'x');
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_KEY; delete process.env.RENDER;
  process.env.PORT = '0'; process.env.APP_PASSWORD = crypto.randomUUID(); process.env.SESSION_SECRET = crypto.randomUUID(); process.env.NODE_ENV = 'test';
  const server = require(path.join(dir, 'server.js'));
  if (!server.listening) await new Promise((r) => server.once('listening', r));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    const nome = manifesto.capitulos[0].arquivo, url = base + '/videos/' + nome, bytes = fs.readFileSync(path.join(RAIZ, 'videos', nome));
    const tudo = await fetch(url);
    assert.equal(tudo.status, 200); assert.equal(tudo.headers.get('content-type'), 'video/mp4'); assert.equal(tudo.headers.get('accept-ranges'), 'bytes');
    assert.equal(tudo.headers.get('x-content-type-options'), 'nosniff'); assert.equal(tudo.headers.get('content-encoding'), null);
    assert.ok(Buffer.from(await tudo.arrayBuffer()).equals(bytes));
    const parte = await fetch(url, { headers: { Range: 'bytes=100-299' } });
    assert.equal(parte.status, 206); assert.equal(parte.headers.get('content-range'), 'bytes 100-299/' + bytes.length); assert.equal(parte.headers.get('content-length'), '200');
    assert.ok(Buffer.from(await parte.arrayBuffer()).equals(bytes.subarray(100, 300)));
    const fora = await fetch(url, { headers: { Range: 'bytes=' + bytes.length + '-' } });
    assert.equal(fora.status, 416); assert.equal(fora.headers.get('content-range'), 'bytes */' + bytes.length);
    const velho = await fetch(url, { headers: { Range: 'bytes=0-1', 'If-Range': '"outro"' } });
    assert.equal(velho.status, 200); await velho.arrayBuffer();
    const cabeca = await fetch(url, { method: 'HEAD' });
    assert.equal(cabeca.status, 200); assert.equal(cabeca.headers.get('content-length'), String(bytes.length));
    assert.equal((await fetch(url, { headers: { 'If-None-Match': tudo.headers.get('etag') } })).status, 304);
    assert.equal((await fetch(url, { method: 'POST' })).status, 405);
    const capa = await fetch(base + '/videos/' + manifesto.poster);
    assert.equal(capa.headers.get('content-type'), 'image/jpeg');
    // nomes com versão (-vN): cache de um ano e imutável (pouca saída de dados); a lista sempre é conferida
    assert.equal(tudo.headers.get('cache-control'), 'public, max-age=31536000, immutable'); assert.equal(capa.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    const lista = await fetch(base + '/videos/capitulos.json');
    assert.match(lista.headers.get('content-type'), /application\/json/); assert.equal(lista.headers.get('cache-control'), 'no-cache');
    for (const x of ['', 'fora-da-lista.mp4', 'fonte/gravar.cjs', 'fonte/roteiro.json', '..%2Fserver.js', '%2e%2e/server.js', 'nao-existe.mp4']) {
      const r = await fetch(base + '/videos/' + x);
      const corpo = await r.text();
      assert.ok(!corpo.includes('createServer'), x);
      if (r.url.includes('/videos/')) assert.equal(r.status, 404, x);
    }
    assert.match((await fetch(base + '/vendedoras.html')).headers.get('content-security-policy'), /media-src 'self'(;|$)/);
    assert.ok(!/media-src/.test((await fetch(base + '/prioridades.html')).headers.get('content-security-policy')));
    assert.match((await fetch(base + '/vendedoras-video.js')).headers.get('content-type'), /javascript/);
  } finally { await new Promise((r) => server.close(r)); }
});

test('roteiro × capitulos.json: mesma ordem e mesma legenda da fala; cadastro primeiro; sem algarismos nem siglas na fala; arquivos com versão', () => {
  const roteiro = JSON.parse(ler('videos/fonte/roteiro.json'));
  assert.equal(manifesto.capitulos[0].id, 'cadastro', 'o cadastro é o primeiro capítulo');
  assert.ok(manifesto.capitulos.length <= 12, 'a capa comporta até uns 12 capítulos');
  assert.deepEqual(manifesto.capitulos.map((c) => c.id), roteiro.map((c) => c.id), 'mesma ordem do roteiro');
  for (const r of roteiro) {
    const c = manifesto.capitulos.find((x) => x.id === r.id);
    assert.ok(c.arquivo.endsWith('-v' + r.versao + '.mp4'), r.id + ': o arquivo é da versão do roteiro');
    assert.deepEqual(c.texto, r.cenas.map((x) => x.texto), r.id + ': a legenda é a do roteiro');
    for (const x of r.cenas) {
      const fala = x.fala || x.texto;
      assert.ok(!/\d/.test(fala), 'número por extenso na fala: ' + fala);
      assert.ok(x.texto.length <= 115, 'legenda longa demais (cabe em 3 linhas): ' + x.texto);
      assert.ok(/[.?!]$/.test(fala.trim()), 'a pontuação final conduz a pausa da voz: ' + fala);
      assert.ok(!/\b(SC9|NF|DF|PDF)\b/.test(fala), 'sigla difícil na fala (escreva como se lê): ' + fala);
    }
  }
  assert.match(manifesto.poster, /-v\d+\.jpg$/);
  for (const c of manifesto.capitulos) assert.match(c.arquivo, /-v\d+\.mp4$/);
});

test('vídeo × bloqueados: nenhum capítulo cita a lista, o atalho "Pedidos bloqueados" nem "Ver todos os bloqueados" (a vendedora só vê o bloqueio ao digitar o pedido)', () => {
  const roteiro = JSON.parse(ler('videos/fonte/roteiro.json'));
  assert.ok(!manifesto.capitulos.some((c) => /bloqueados/.test(c.id)), 'sem capítulo da lista de bloqueados');
  const falas = roteiro.flatMap((c) => [c.titulo].concat(c.cenas.map((x) => x.texto + ' ' + (x.fala || ''))))
    .concat(manifesto.capitulos.flatMap((c) => [c.titulo].concat(c.texto)));
  for (const t of falas) assert.ok(!/pedidos bloqueados|ver todos|lista de (pedidos )?bloquead/i.test(t), 'cita a lista de bloqueados: ' + t);
  const consulta = manifesto.capitulos.find((c) => c.id === 'consultar-bloqueado');
  assert.ok(consulta, 'o capítulo de consultar um pedido bloqueado continua');
  const txt = consulta.texto.join(' ');
  for (const p of ['digita o número do pedido', 'selo Bloqueado', 'Linhas bloqueadas', 'Código do bloqueio']) assert.ok(txt.includes(p), 'falta: ' + p);
  const ult = manifesto.capitulos.map((c) => c.arquivo);
  assert.ok(!ult.some((a) => /pedidos-bloqueados/.test(a)), 'o MP4 da lista não está mais em uso');
  const n = manifesto.capitulos.length;
  assert.equal(n, roteiro.length);
});
