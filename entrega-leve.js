'use strict';
/* Leitura LEVE da planilha de Entrega (xlsx): só a coluna de pedidos da aba configurada, em fluxo (streaming).
 * Por quê: o ExcelJS carrega TODAS as abas como objetos (uma Cell, uma Row e estilos por célula): um xlsx de 2,6 MB (30 mil linhas x 10 colunas)
 * levava +176 MB de RSS por ~5 s a cada leitura (e a leitura se repete sempre que a planilha muda no SharePoint) — no plano de 512 MB isso derrubava o servidor.
 * Aqui o zip é lido pelo diretório central, só o XML da aba é descompactado (zlib em fluxo) e só as células da coluna "Pedido" (e do cabeçalho) são interpretadas:
 * memória ~ alguns MB, independente do tamanho da planilha. Regras iguais às de experiments/sharepoint-local/delivery.cjs (parseDelivery): cabeçalho nas 15
 * primeiras linhas, aliases de "Pedido", vários pedidos por célula separados por , ; espaço + /, linha com algum número inválido é ignorada. */
const zlib = require('node:zlib');
const { StringDecoder } = require('node:string_decoder');

const orderCode = (value) => {
  const text = String(value ?? '').trim();
  return /^\d{1,12}$/.test(text) && Number(text) > 0 ? text.replace(/^0+(?=\d)/, '') : '';
};
const label = (value) => String(value ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const ALIASES_PEDIDO = ['pedido', 'pedidos', 'numerodopedido', 'numeropedido'];

function entidades(s) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(amp|lt|gt|quot|apos));/gi, (_, hex, dec, nome) => {
    if (nome) return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[nome.toLowerCase()];
    const n = hex ? parseInt(hex, 16) : Number(dec);
    try { return String.fromCodePoint(n); } catch { return ''; }
  });
}
const colunaDe = (ref) => { let n = 0; for (let i = 0; i < ref.length; i++) { const c = ref.charCodeAt(i) & 0xdf; if (c < 65 || c > 90) break; n = n * 26 + (c - 64); } return n; };
const reAtributo = new Map();
const atributo = (tag, nome) => { let re = reAtributo.get(nome); if (!re) { re = new RegExp('(?:^|\\s)' + nome + '="([^"]*)"'); reAtributo.set(nome, re); } const m = re.exec(tag); return m ? entidades(m[1]) : null; };
const textosDe = (xml) => { let t = ''; const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g; let m; const limpo = xml.replace(/<rPh[\s\S]*?<\/rPh>/g, ''); while ((m = re.exec(limpo))) t += entidades(m[1]); return t; };

/* ---------- zip: diretório central + entrada em fluxo ---------- */
function indiceDoZip(buf) {
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw new Error('Arquivo xlsx inválido (sem diretório central).');
  const total = buf.readUInt16LE(fim + 10); let pos = buf.readUInt32LE(fim + 16);
  const entradas = new Map();
  for (let k = 0; k < total; k++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error('Arquivo xlsx inválido (diretório central).');
    const metodo = buf.readUInt16LE(pos + 10), tamC = buf.readUInt32LE(pos + 20), nome = buf.toString('utf8', pos + 46, pos + 46 + buf.readUInt16LE(pos + 28));
    entradas.set(nome, { metodo, tamC, offset: buf.readUInt32LE(pos + 42) });
    pos += 46 + buf.readUInt16LE(pos + 28) + buf.readUInt16LE(pos + 30) + buf.readUInt16LE(pos + 32);
  }
  return entradas;
}
function fluxoDaEntrada(buf, e) {
  if (buf.readUInt32LE(e.offset) !== 0x04034b50) throw new Error('Arquivo xlsx inválido (cabeçalho local).');
  const ini = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28), dados = buf.subarray(ini, ini + e.tamC);
  if (e.metodo === 0) return (async function* () { yield dados; })();
  if (e.metodo !== 8) throw new Error('Arquivo xlsx com compressão não suportada.');
  const inf = zlib.createInflateRaw(); inf.end(dados);
  return inf;
}
// percorre o XML em pedaços, chamando aoAchar(trecho) para cada elemento <nome ...>...</nome> (ou <nome .../>) completo; para quando aoAchar devolver true
async function varrer(fluxo, nomeTag, aoAchar) {
  const dec = new StringDecoder('utf8'), abre = new RegExp('<' + nomeTag + '(?=[\\s/>])', 'g');
  let resto = '';
  const processar = (fim) => {
    abre.lastIndex = 0; let consumido = 0, incompleto = -1, m;
    while ((m = abre.exec(resto))) {
      const ini = m.index, gt = resto.indexOf('>', ini);
      if (gt < 0) { incompleto = ini; break; }
      let fimTag;
      if (resto[gt - 1] === '/') fimTag = gt + 1;
      else { const c = resto.indexOf('</' + nomeTag + '>', gt); if (c < 0) { incompleto = ini; break; } fimTag = c + nomeTag.length + 3; }
      consumido = fimTag; abre.lastIndex = fimTag;
      if (aoAchar(resto.slice(ini, fimTag)) === true) return true;
    }
    if (incompleto >= 0) resto = resto.slice(incompleto);
    else { const ult = resto.lastIndexOf('<'); resto = fim ? '' : resto.slice(ult > consumido ? ult : consumido); }
    return false;
  };
  for await (const c of fluxo) { resto += dec.write(c); if (processar(false)) { fluxo.destroy && fluxo.destroy(); return true; } }
  resto += dec.end(); return processar(true);
}
async function textoDaEntrada(buf, entradas, nome) {
  const e = entradas.get(nome); if (!e) return null;
  const partes = []; for await (const c of fluxoDaEntrada(buf, e)) partes.push(c);
  return Buffer.concat(partes).toString('utf8');
}

/* Valor (texto) de uma célula <c>: mesmo resultado de text(cell.value) do parseDelivery para texto, número, texto em fórmula e texto embutido. */
function valorDaCelula(xml, compartilhadas) {
  const tag = xml.slice(0, xml.indexOf('>') + 1), tipo = atributo(tag, 't');
  if (tipo === 'inlineStr') { const m = /<is>([\s\S]*?)<\/is>/.exec(xml); return m ? textosDe(m[1]).trim() : ''; }
  const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(xml); if (!v) return '';
  const bruto = entidades(v[1]);
  if (tipo === 's') return compartilhadas ? String(compartilhadas.get(Number(bruto)) ?? '').trim() : '';
  if (tipo === 'str') return bruto.trim();
  if (tipo === 'b') return bruto.trim() === '1' ? 'true' : 'false';
  if (tipo === 'e' || tipo === 'd') return '';
  const n = Number(bruto);
  return Number.isFinite(n) ? String(n).trim() : bruto.trim();
}
async function abaDoNome(buf, entradas, nomeAba) {
  const wb = await textoDaEntrada(buf, entradas, 'xl/workbook.xml'), rels = await textoDaEntrada(buf, entradas, 'xl/_rels/workbook.xml.rels');
  if (!wb || !rels) throw new Error('Arquivo xlsx inválido (sem workbook).');
  const abas = [...wb.matchAll(/<sheet\b[^>]*>/g)].map((m) => ({ nome: atributo(m[0], 'name'), rid: atributo(m[0], 'r:id') }));
  const alvo = abas.find((a) => a.nome === nomeAba) || abas.find((a) => a.nome && a.nome.toLowerCase() === String(nomeAba).toLowerCase());
  if (!alvo) throw new Error('A aba de entrega configurada não existe na planilha.');
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) if (atributo(m[0], 'Id') === alvo.rid) { const t = atributo(m[0], 'Target') || ''; return t.startsWith('/') ? t.slice(1) : 'xl/' + t.replace(/^\.\//, ''); }
  throw new Error('A aba de entrega configurada não existe na planilha.');
}

/* buf: xlsx inteiro; devolve { pedidos: [código...] (sem repetição, na ordem em que aparecem), rows, ignored, columns:{pedido} } */
async function lerPedidosDaEntrega(buf, nomeAba) {
  const entradas = indiceDoZip(buf), caminho = await abaDoNome(buf, entradas, nomeAba), aba = entradas.get(caminho);
  if (!aba) throw new Error('A aba de entrega configurada não existe na planilha.');
  // passo 1: cabeçalho (15 primeiras linhas) e quais textos compartilhados interessam
  let colPedido = 0, linhaCab = 0, ultimaLinha = 0; const querem = new Set(); const candidatos = [];
  const celulas = (xmlLinha, fn) => { for (const m of xmlLinha.matchAll(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)) fn(m[0]); };
  const lerLinha = (xml) => {
    const tag = xml.slice(0, xml.indexOf('>') + 1), r = Number(atributo(tag, 'r')) || (ultimaLinha + 1); ultimaLinha = r;
    const cels = []; let ultCol = 0;
    celulas(xml, (c) => { const ctag = c.slice(0, c.indexOf('>') + 1), ref = atributo(ctag, 'r'), col = ref ? colunaDe(ref) : ultCol + 1; ultCol = col; cels.push({ col, xml: c, t: atributo(ctag, 't') }); });
    return { r, cels };
  };
  await varrer(fluxoDaEntrada(buf, aba), 'row', (xml) => {
    const { r, cels } = lerLinha(xml);
    if (r > 15) return true; // o cabeçalho tem de estar nas 15 primeiras linhas
    if (!colPedido) { candidatos.push({ r, cels }); for (const c of cels) if (c.t === 's') { const v = /<v>(\d+)<\/v>/.exec(c.xml); if (v) querem.add(Number(v[1])); } }
    return false;
  });
  // textos compartilhados dos cabeçalhos: lê só os índices necessários
  const compartilhadas = new Map();
  const precisa = async (indices) => {
    const falta = new Set([...indices].filter((i) => !compartilhadas.has(i)));
    if (!falta.size || !entradas.has('xl/sharedStrings.xml')) return;
    let i = 0, maior = Math.max(...falta);
    await varrer(fluxoDaEntrada(buf, entradas.get('xl/sharedStrings.xml')), 'si', (xml) => { if (falta.has(i)) compartilhadas.set(i, textosDe(xml)); i++; return i > maior; });
  };
  await precisa(querem);
  for (const { r, cels } of candidatos) {
    const hs = []; for (const c of cels) hs[c.col] = label(valorDaCelula(c.xml, compartilhadas));
    const p = hs.findIndex((v) => ALIASES_PEDIDO.includes(v));
    if (p >= 1) { colPedido = p; linhaCab = r; break; }
  }
  if (!colPedido) throw new Error('Não encontrei a coluna Pedidos na aba de entrega.');
  // passo 2: só a coluna de pedidos, abaixo do cabeçalho (os textos compartilhados dela são buscados em lote para não guardar a tabela inteira)
  const brutos = []; // [linha, valor|índice compartilhado]
  let rows = 0;
  ultimaLinha = 0;
  await varrer(fluxoDaEntrada(buf, aba), 'row', (xml) => {
    const tag = xml.slice(0, xml.indexOf('>') + 1), r = Number(atributo(tag, 'r')) || (ultimaLinha + 1); ultimaLinha = r;
    if (r <= linhaCab) return false;
    rows = Math.max(rows, r - linhaCab);
    let ultCol = 0;
    for (const m of xml.matchAll(/<c\b[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g)) {
      const c = m[0], ctag = c.slice(0, c.indexOf('>') + 1), ref = atributo(ctag, 'r'), col = ref ? colunaDe(ref) : ultCol + 1; ultCol = col;
      if (col !== colPedido) continue;
      if (atributo(ctag, 't') === 's') { const v = /<v>(\d+)<\/v>/.exec(c); if (v) { querem.add(Number(v[1])); brutos.push([r, Number(v[1]), true]); } } else brutos.push([r, valorDaCelula(c, null), false]);
      break;
    }
    return false;
  });
  await precisa(querem);
  const pedidos = new Set(); let ignored = 0;
  for (const [, valor, compart] of brutos) {
    const raw = compart ? String(compartilhadas.get(valor) ?? '').trim() : valor;
    if (!raw) continue;
    const numeros = raw.split(/[,;\s+/]+/).map(orderCode);
    if (!numeros.length || numeros.some((n) => !n)) { ignored++; continue; }
    for (const n of numeros) pedidos.add(n);
  }
  if (!pedidos.size) throw new Error('A aba foi lida, mas nenhum número de pedido válido foi identificado.');
  return { pedidos: [...pedidos], rows, ignored, columns: { pedido: colPedido } };
}
module.exports = { lerPedidosDaEntrega, orderCode };
