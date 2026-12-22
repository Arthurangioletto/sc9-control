'use strict';
// A leitura leve da planilha de Entrega (entrega-leve.js) tem de dar EXATAMENTE os mesmos pedidos que o ExcelJS + parseDelivery, sem carregar a planilha inteira.
const test = require('node:test'), assert = require('node:assert/strict');
const ExcelJS = require('../vendor-exceljs.js'), JSZip = require('../vendor-jszip.js');
const { lerPedidosDaEntrega } = require('../entrega-leve.js');
const { loadDeliveryWorkbook } = require('../sharepoint-delivery.js');
const { parseDelivery } = require('../experiments/sharepoint-local/delivery.cjs');

async function xlsx(montar) { const book = new ExcelJS.Workbook(); montar(book); return Buffer.from(await book.xlsx.writeBuffer()); }
async function iguais(bytes, aba = 'Entrega') {
  const leve = await lerPedidosDaEntrega(bytes, aba), cheio = parseDelivery(await loadDeliveryWorkbook(bytes), aba);
  assert.deepEqual(leve.pedidos, [...cheio.orders.keys()]);
  assert.equal(leve.ignored, cheio.ignored); assert.equal(leve.rows, cheio.rows);
  return leve;
}

test('mesmos pedidos que o ExcelJS: textos, números, vários por célula, linhas inválidas e vazias, cabeçalho fora da 1ª linha', async () => {
  const bytes = await xlsx((book) => {
    book.addWorksheet('Resumo').addRows([['Pedido', 'x'], ['999', 'não deve entrar']]);
    const s = book.addWorksheet('Entrega');
    s.addRows([['Relatório de entrega'], [], ['Cliente', 'Número do Pedido', 'Nota Fiscal'],
      ['A', '000123', 1], ['B', 456, 2], ['C', '7 / 8', 3], ['D', 'abc', 4], ['E', '', 5], ['F', '9, 10; 11 + 12', 6], ['G', '000123', 7], ['H', '1 / x', 8], ['I', 'R&D <1> "2" \'3\'', 9], ['J', 0, 10]]);
  });
  const r = await iguais(bytes);
  assert.deepEqual(r.pedidos, ['123', '456', '7', '8', '9', '10', '11', '12']);
  assert.equal(r.columns.pedido, 2);
});

test('texto embutido, resultado de fórmula, entidades XML e linhas sem número de linha', async () => {
  const base = await xlsx((book) => { book.addWorksheet('Entrega').addRows([['Pedidos'], ['1'], ['2'], ['3']]); });
  const zip = await JSZip.loadAsync(base), caminho = 'xl/worksheets/sheet1.xml';
  const xml = await zip.file(caminho).async('string');
  const novo = xml.replace(/<sheetData>[\s\S]*<\/sheetData>/, '<sheetData>'
    + '<row r="1"><c r="A1" t="inlineStr"><is><t>Pedidos</t></is></c></row>'
    + '<row r="2"><c r="A2" t="inlineStr"><is><r><t>10</t></r><r><t> / 11</t></r></is></c></row>'
    + '<row r="3"><c r="A3" t="str"><f>B3&amp;""</f><v>12</v></c></row>'
    + '<row r="4"><c r="A4"><f>1+12</f><v>13</v></c></row>'
    + '<row r="5"><c r="A5" t="inlineStr"><is><t>14</t></is></c></row>'
    + '<row r="7"/><row r="8"><c r="B8"><v>99</v></c><c r="A8" t="b"><v>1</v></c></row>'
    + '<row r="9"><c r="A9" t="e"><v>#N/A</v></c></row>'
    + '</sheetData>');
  zip.file(caminho, novo);
  const bytes = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const r = await iguais(bytes);
  assert.deepEqual(r.pedidos, ['10', '11', '12', '13', '14']);
});

test('planilha grande atravessa vários pedaços do fluxo sem perder nem repetir pedido', async () => {
  const bytes = await xlsx((book) => {
    const s = book.addWorksheet('Entrega'); s.addRow(['Cliente', 'Pedido', 'Obs']);
    for (let i = 0; i < 6000; i++) s.addRow(['CLIENTE ' + (i % 50) + ' &amp; CIA', i % 7 === 0 ? String(1000 + i) + ' / ' + (900000 + i) : String(1000 + i), 'obs <' + i + '>']);
  });
  const r = await iguais(bytes); assert.ok(r.pedidos.length > 6000);
});

test('erros claros: aba inexistente, sem coluna Pedidos, sem número válido', async () => {
  const sem = await xlsx((b) => b.addWorksheet('Entrega').addRows([['Nome'], ['X']]));
  await assert.rejects(lerPedidosDaEntrega(sem, 'Outra'), /aba de entrega configurada não existe/);
  await assert.rejects(lerPedidosDaEntrega(sem, 'Entrega'), /coluna Pedidos/);
  const vazia = await xlsx((b) => b.addWorksheet('Entrega').addRows([['Pedidos'], ['abc'], [''], ['x y']]));
  await assert.rejects(lerPedidosDaEntrega(vazia, 'Entrega'), /nenhum número de pedido válido/);
  await assert.rejects(lerPedidosDaEntrega(Buffer.from('isto não é um xlsx'), 'Entrega'), /xlsx inválido/);
});

test('tabela com filtro inconsistente: lê os pedidos sem precisar remover a tabela', async () => {
  const book = new ExcelJS.Workbook(), sheet = book.addWorksheet('Entrega');
  sheet.addTable({ name: 'Entrega', ref: 'A1', headerRow: true, columns: [{ name: 'Pedidos', filterButton: true }], rows: [['000001'], ['2']] });
  const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
  const t = Object.keys(zip.files).find((n) => /^xl\/tables\/.*\.xml$/.test(n)); zip.file(t, (await zip.file(t).async('string')).replace('</autoFilter>', '<filterColumn colId="1" hiddenButton="0"/></autoFilter>'));
  const r = await lerPedidosDaEntrega(await zip.generateAsync({ type: 'nodebuffer' }), 'Entrega');
  assert.deepEqual(r.pedidos, ['1', '2']);
});
