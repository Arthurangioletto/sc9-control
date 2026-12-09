const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// O export do SC9 traz título e uma linha em branco acima do cabeçalho (cabeçalho na linha 3). O mapa de colunas (Us) só olhava a 1ª linha,
// então caía no layout posicional do export de 102 colunas; num export mais curto (75 colunas) isso lia Armazém/Bloqueio nas colunas erradas
// e o painel respondia "Nenhum pedido válido". Agora o cabeçalho é procurado nas 10 primeiras linhas, só quando a 1ª não o tem.
function mapaDoBundle() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'bundle.js'), 'utf8');
  const h0 = src.indexOf('Hs={pedido:["PEDIDO"]'), h1 = src.indexOf('function Us(t,a){', h0), u1 = src.indexOf('var Yl=', h1);
  assert.ok(h0 > 0 && h1 > h0 && u1 > h1, 'achou Hs/Ge/Us no bundle');
  const fonte = 'let ' + src.slice(h0, h1) + src.slice(h1, u1);
  const Qe = { utils: { decode_range: (ref) => ({ s: { r: 0, c: 0 }, e: { r: ref.linhas - 1, c: ref.colunas - 1 } }) } };
  const Y = (t, r, c) => (t.rows[r] && t.rows[r][c] !== undefined ? t.rows[r][c] : null);
  return new Function('Qe', 'Y', fonte + '; return {Us};')(Qe, Y);
}
const planilha = (rows, colunas) => ({ '!ref': { linhas: rows.length, colunas }, rows });
const POSICIONAL = { pedido: 2, produto: 8, qt: 9, dt: 10, nf: 16, bc: 18, be: 27, arm: 33, sep: 79, conf: 80 };

test('cabeçalho na linha 3 num export curto (75 colunas): colunas pelo NOME, não pela posição do layout antigo', () => {
  const { Us } = (() => { const m = mapaDoBundle(); return { Us: m.Us }; })();
  const cab = []; ['Ok', 'Filial', 'Pedido', 'Item', 'Vendedor', 'Nome Vend.', 'Cod.Atendent', 'Atendente', 'Produto', 'Qt Liberada', 'DT Liberacao', 'Sequencia', 'Cliente', 'Loja', 'Nome Cliente', 'Nota Fiscal', 'Serie NF', 'Bloq.Credito', 'Grupo', 'Sub-Lote', 'Num de Serie', 'Prc Venda', 'Item Remito', 'Agreg.liber.', 'Bloq.Estoque', 'Lote', 'N§ do Remito', 'Armazem'].forEach((x, i) => { cab[i] = x; });
  cab[52] = 'Separador(a)'; cab[53] = 'Conferente'; cab[49] = 'Dt Fim Pick'; cab[50] = 'Hr Fim Pick';
  const t = planilha([['SC9'], [], cab, [null, 1, 354502]], 75);
  const m = Us(t, { pedido: 2, produto: 8, qt: 9, dt: 10, nf: 16, bc: 18, be: 27, arm: 33, sep: 79, conf: 80 });
  assert.deepEqual([m.pedido, m.produto, m.qt, m.dt, m.nf, m.bc, m.be, m.arm, m.sep, m.conf, m.dtFimPick, m.hrFimPick], [2, 8, 9, 10, 15, 17, 24, 27, 52, 53, 49, 50]);
});

test('export de 102 colunas (cabeçalho também na linha 3): o mapa fica igual ao layout posicional de sempre', () => {
  const { Us } = mapaDoBundle();
  const cab = new Array(102).fill(null);
  Object.entries({ Pedido: 2, Item: 3, Produto: 8, 'Qt Liberada': 9, 'DT Liberacao': 10, Cliente: 12, 'Nome Cliente': 14, 'Nota Fiscal': 16, 'Bloq.Credito': 18, 'Bloq.Estoque': 27, Armazem: 33, 'Separador(a)': 79, Conferente: 80, 'Romaneio Imp': 73, 'Dt Ini Separ': 74, 'Hora Ini Sep': 75, 'Dt Fim Pick': 76, 'Hr Fim Pick': 77, 'Hora Liberac': 72 }).forEach(([n, i]) => { cab[i] = n; });
  const t = planilha([['SC9'], [], cab, [null, 1, 354502]], 102);
  const m = Us(t, { ...POSICIONAL, item: 3, cliente: 12, nome: 14, romaneio: 73, dtIniSep: 74, horaIniSep: 75, dtFimPick: 76, hrFimPick: 77, horaLiberacao: 72 });
  for (const [k, v] of Object.entries({ ...POSICIONAL, item: 3, cliente: 12, nome: 14, romaneio: 73, dtIniSep: 74, horaIniSep: 75, dtFimPick: 76, hrFimPick: 77, horaLiberacao: 72 })) assert.equal(m[k], v, k);
});

test('cabeçalho na 1ª linha continua valendo (nada de procurar mais abaixo) e sem cabeçalho em lugar nenhum cai no layout posicional', () => {
  const { Us } = mapaDoBundle();
  const a = Us(planilha([['Produto', 'Pedido'], ['x', 1]], 2), { pedido: 2 });
  assert.equal(a.pedido, 1); assert.equal(a.produto, 0);
  const b = Us(planilha([['SC9'], [], ['a', 'b'], [1, 2]], 2), { pedido: 2, produto: 8 });
  assert.deepEqual([b.pedido, b.produto], [2, 8]);
  const c = Us(planilha([['SC9'], [], ['Pedido', 'x', 'y'], [1, 2, 3]], 3), { pedido: 2, produto: 8 });
  assert.deepEqual([c.pedido, c.produto], [2, 8], 'sem Produto no cabeçalho não troca o mapa (só aceita cabeçalho com Pedido e Produto)');
});
