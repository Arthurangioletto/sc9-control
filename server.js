// Servidor HTTP em Node; a conexão opcional com a entrega utiliza o MSAL da Microsoft.
const Inventory = require("./inventory-integrity.js");
const Stock = require("./stock-position.js");
// carregado só quando a rota da gaveta é usada (os outros testes copiam só alguns arquivos do servidor)
const Gaveta = new Proxy({}, { get: (_, nome) => require("./gaveta-core.js")[nome] });
const http = require("http");
const zlib = require("zlib");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const util = require("util");

const PORT = process.env.PORT || 3000;
const APP_PASSWORD = process.env.APP_PASSWORD || "";
// SEGURANÇA: sem APP_PASSWORD o sistema ficava ABERTO (todo mundo virava administrador). Em produção
// (Render define RENDER; NODE_ENV=production também conta) agora ele FECHA em vez de abrir: ninguém
// entra até a variável ser configurada. Pra testar localmente sem senha, basta não estar em produção;
// pra forçar o modo aberto de propósito: ALLOW_NO_PASSWORD=1.
const EM_PRODUCAO = process.env.NODE_ENV === "production" || Boolean(process.env.RENDER);
const SEM_SENHA_ABERTO = !APP_PASSWORD && (!EM_PRODUCAO || process.env.ALLOW_NO_PASSWORD === "1");
const LEGACY_AUTH = process.env.LEGACY_AUTH !== "0"; // aceita o cabeçalho x-app-password / cookie antigo (LEGACY_AUTH=0 desliga)
const TRUST_PROXY_HOPS = Math.max(0, Number(process.env.TRUST_PROXY_HOPS) || 0); // 0 = comportamento antigo; N = usa o N-ésimo IP contado do FIM do X-Forwarded-For
const COOKIE_NAME = "sc9_auth";
const PUBLIC_DIR = __dirname; // tudo solto na raiz do projeto agora — sem pasta "public"
// só estes dois arquivos podem ser servidos por HTTP — evita expor server.js/storage.js
// (que não têm segredo nenhum dentro, mas não custa não servir código-fonte à toa)
const SERVABLE = new Set(["portal-status.js", "monitor-kpis.js", "delivery-live.js", "index.html", "bundle.js", "navigation.js", "navigation.css", "lot-filters.js", "lot-records.js", "expiry-panel.js", "operation-overview.js", "operation-flow.js", "operation-shipping.js", "operation-handoff.js", "operation-transfers.js", "inventory-presentation.js", "operation-live.js", "operation-productivity.js", "separador-dia.js", "inventory-integrity.js", "stock-position.js", "stock-import.js", "entradas-tdc.js", "entradas-tdc-ui.js", "entradas-tdc-relatorio.js"]);
// ---- Armazenamento AUTOSSUFICIENTE (não depende do storage.js) ----
// Arquivos próprios, separados do snapshot do SC9, pra atualizar o SC9 todo dia
// nunca apagar nada disso:
//   controle-0201.json   -> registros do Controle 02->01
//   usuarios-controle.json -> acessos (operadores) criados pelo administrador
//   saldo-lotes.json     -> só o saldo por lote (é o que o operador precisa pra
//                           conferir; ele NUNCA recebe pedidos/itens do SC9)
// Usa o mesmo Supabase do resto (mesmas variáveis de ambiente); sem Supabase,
// cai num arquivo local.
const SB_URL = process.env.SUPABASE_URL;
const SB_KEY = process.env.SUPABASE_SERVICE_KEY;
const SB_BUCKET = process.env.SUPABASE_BUCKET || "sc9-data";
const LOCAL_DIR = path.join(__dirname, "data");
// A entrega online é separada do snapshot SC9 e só projeta confirmações no Resumo.
let sharepointDeliveryMod = null;
function sharepointDelivery() {
  if (sharepointDeliveryMod) return sharepointDeliveryMod;
  const file = process.env.SHAREPOINT_DELIVERY_CONFIG || path.join(LOCAL_DIR, "sharepoint-delivery-config.json");
  let config = null, key = process.env.SHAREPOINT_DELIVERY_KEY || "";
  if (process.env.SHAREPOINT_DELIVERY_CONFIG_JSON) {
    try { config = JSON.parse(process.env.SHAREPOINT_DELIVERY_CONFIG_JSON); } catch { config = {}; }
  } else if (fs.existsSync(file)) {
    try { config = JSON.parse(fs.readFileSync(file, "utf8")); } catch { config = {}; }
  }
  if (config && !key && !EM_PRODUCAO) {
    fs.mkdirSync(LOCAL_DIR, { recursive: true });
    const keyFile = path.join(LOCAL_DIR, "sharepoint-delivery-key.txt");
    if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString("base64"), { mode: 0o600, flag: "wx" });
    key = fs.readFileSync(keyFile, "utf8").trim();
  }
  return sharepointDeliveryMod = require("./sharepoint-delivery.js").createService({ config, key, load: objLoad, save: objSave });
}
// Painel do portal do estoque (Cambuci, filial 01): o coletor roda num computador autorizado e envia a leitura para /api/portal/ingest.
// Sem PORTAL_INGEST_TOKEN (32+ caracteres) a integração fica desligada e nada muda no Monitor ao vivo.
let portalIntegrationMod; // criado só quando alguém usa (como a entrega online); sem o módulo no disco, a integração fica desligada
function portalIntegration() {
  if (portalIntegrationMod !== undefined) return portalIntegrationMod;
  if (process.env.PORTAL_DESLIGADO === "1") { portalIntegrationMod = null; return null; } // chave de emergência: desliga a integração sem apagar o token
  try {
    portalIntegrationMod = require("./portal-integration").createIntegration({ load: (k) => objLoadLeitura(k), save: (k, v) => objSave(k, v), token: process.env.PORTAL_INGEST_TOKEN || "" });
  } catch (e) { portalIntegrationMod = null; }
  return portalIntegrationMod;
}
const CONTROLE_OBJ = "controle-0201.json";
const USUARIOS_OBJ = "usuarios-controle.json";
const SALDO_OBJ = "saldo-lotes.json";
const MOV_ANALISE_OBJ = "movimentacao-analise.json"; // cópia COMPACTA da movimentação (só linhas com lote) pra análise de alteração
const TDC_SD1_OBJ = "entradas-tdc-sd1.json"; // NF de entrada (SD1) do TDC no armazém 59, acumulada entre uploads
const TDC_FICHAS_OBJ = "entradas-tdc-fichas.json"; // revisões do estoque (confirmar/descartar) e fichas manuais
const TDC_NOTAS_OBJ = "entradas-tdc-notas.json"; // notas que o estoque está conferindo (número digitado pela pessoa)
const TDC_FOTO_PREFIX = "entradas-tdc-foto-"; // uma foto por objeto: entradas-tdc-foto-<id>.json
const CONTROLE_SD3_OBJ = "controle-sd3.json"; // { coberturaAte, desde, semRegistro, atualizadoEm, atualizadoPor }
const TRANSFERENCIA_OBJ = "transferencia-documentos.json";
const RETEM_DOC_OBJ = "retem-documentos.json";
const transferenciaTextFields = ["id", "itemId", "loteId", "loteProduto", "descricao", "ean", "validade", "unidade",
  "endereco", "enderecoDestino", "fornecedor", "nf", "doca", "placa", "chegada"];
const transferenciaRecordsValid = records => Array.isArray(records) && records.every(row =>
  row && ["sku", "lote", "filial"].every(field => typeof row[field] === "string" && row[field].trim()) &&
  (row.arm === undefined || typeof row.arm === "string") &&
  transferenciaTextFields.every(field => row[field] === undefined || typeof row[field] === "string") &&
  Number.isFinite(row.conferido) && row.conferido >= 0 && Number.isFinite(row.avaria) && row.avaria >= 0 &&
  Number.isFinite(row.esperado) && row.esperado > 0);
const transferenciaBaseValid = base => base && typeof base.arquivo === "string" && transferenciaRecordsValid(base.items);
const usingSupabase = Boolean(SB_URL && SB_KEY);
// Snapshot do SC9 (o objeto mais pesado): fica na memória até o próximo /api/save (a gravação já o deixa pronto) e só é conferido de novo
// a cada SNAPSHOT_TTL_MS (5 min, por segurança) com GET condicional — se o ETag é o mesmo, o Supabase responde 304 e nada é baixado.
// Antes era relido por inteiro a cada 30 s enquanto alguém consultasse (≈120 downloads de MBs por hora).
const SNAPSHOT_TTL_MS = Number(process.env.SNAPSHOT_TTL_MS) || 5 * 60 * 1000;
let snapshotCache = null, snapshotRead = null, snapshotGeneration = 0, snapshotEtag = null;
// Bytes (gzip) do snapshot EXATAMENTE como estão no armazenamento, ligados ao objeto já lido: o GET /api/load os entrega direto, sem refazer JSON.stringify (dezenas de MB) + sha256 + gzip
const snapshotGzPor = new WeakMap();
const objUltimoCorpo = new Map(); // só latest.json: corpo (gzip) da última gravação
const saveSnapshot = async data => comFila('snapshot-sc9', async () => {
  // Arquiva os meses da carga anterior ANTES de latest.json ser substituído.
  // Falha na preservação interrompe a troca da base, em vez de perder histórico.
  const historicoGeral = require('./atraso-geral-store.js').criar({objLoad, objLoadParaGravar, objSave, comFila});
  const anterior = await loadSnapshot();
  if (anterior) await historicoGeral.guardar(anterior);
  await historicoGeral.guardar(data);
  const info = await objSave("latest.json", data);
  const corpoGravado = objUltimoCorpo.get("latest.json"); objUltimoCorpo.delete("latest.json");
  if (corpoGravado && OBJ_CACHE_ON) snapshotGzPor.set(data, corpoGravado);
  snapshotGeneration++;
  snapshotEtag = null; // o ETag do que acabou de ser gravado só é conhecido na próxima leitura completa
  snapshotCache = OBJ_CACHE_ON ? { data, at: Date.now() } : null;
  return info;
});
const loadSnapshot = async () => {
  if (!OBJ_CACHE_ON) return (await objLoadCondicional("latest.json", null)).dado; // OBJ_CACHE=0: cada pedido lê do armazenamento, como antes
  if (snapshotCache && Date.now() - snapshotCache.at < SNAPSHOT_TTL_MS) return snapshotCache.data;
  if (!snapshotRead) {
    const generation = snapshotGeneration, etag = snapshotCache && snapshotEtag;
    snapshotRead = objLoadCondicional("latest.json", etag, Boolean(snapshotCache)).then(r => {
      if (generation === snapshotGeneration) {
        if (r.igual && snapshotCache) { snapshotCache.at = Date.now(); if (r.etag && !snapshotEtag) snapshotEtag = r.etag; }
        else { snapshotCache = { data: internarSnapshot(r.dado), at: Date.now() }; snapshotEtag = r.etag || null; if (r.corpo) snapshotGzPor.set(snapshotCache.data, r.corpo); }
      }
      return snapshotCache && generation === snapshotGeneration ? snapshotCache.data : r.dado;
    }).finally(() => { snapshotRead = null; });
  }
  return snapshotRead;
};
const objUrl = (name) => `${SB_URL.replace(/\/$/, "")}/storage/v1/object/${SB_BUCKET}/${name}`;

// A Render cobra a banda que SAI do servidor — e cada gravação no Supabase é o arquivo
// INTEIRO (a cada bipe, o dia todo de bipes: ~113 KB por bipe com 500 no dia, mais de
// 55 MB por dia só nisso). Comprime antes de enviar (JSON encolhe ~10-15x). Na leitura,
// aceita os dois formatos (gzip novo e JSON puro antigo, pelo cabeçalho "1f 8b"), então
// os arquivos que já estão no Supabase continuam funcionando sem migração.
// SUPABASE_GZIP=0 volta a gravar JSON puro (a leitura continua aceitando os dois).
const SB_GZIP = process.env.SUPABASE_GZIP !== "0";
const gzipAsync = util.promisify(zlib.gzip), gunzipAsync = util.promisify(zlib.gunzip);
async function empacotarObj(obj, texto) {
  const raw = Buffer.from(texto !== undefined ? texto : JSON.stringify(obj), "utf8");
  if (!SB_GZIP || raw.length < 1024) return raw;
  try { const gz = await gzipAsync(raw, { level: 6 }); return gz.length < raw.length ? gz : raw; } catch { return raw; }
}
// Objeto GRANDE (SC9: dezenas de MB): JSON.stringify do objeto inteiro + Buffer + gzip deixavam 3 cópias (~200 MB) vivas ao mesmo tempo no pico do
// /api/save. Aqui cada propriedade que é uma lista grande é serializada em lotes direto para o gzip (o texto inteiro nunca existe); o resultado
// é byte a byte o JSON.stringify(obj) comprimido. Devolve { gz, texto } — texto só se o objeto for pequeno o bastante para a cópia em memória.
const LISTA_GRANDE = 2000, LOTE_LISTA = 1000;
const ehMapaSimples = (v) => v !== null && typeof v === "object" && !Array.isArray(v) && typeof v.toJSON !== "function" && Object.getPrototypeOf(v) === Object.prototype;
const ehGrande = (v) => (Array.isArray(v) && v.length >= LISTA_GRANDE) || (ehMapaSimples(v) && Object.keys(v).length >= LISTA_GRANDE);
const temListaGrande = (obj) => ehMapaSimples(obj) && Object.keys(obj).some((k) => ehGrande(obj[k]));
async function empacotarObjEmPartes(obj) {
  const gz = zlib.createGzip({ level: 6 }), saida = [];
  gz.on("data", (c) => saida.push(c));
  const fim = new Promise((ok, falha) => { gz.on("end", ok); gz.on("error", falha); });
  fim.catch(() => {});
  let chars = 0, texto = [], guardaTexto = true;
  const escrever = async (str) => {
    chars += str.length;
    if (guardaTexto) { if (chars <= OBJ_CACHE_MAX_OBJ) texto.push(str); else { guardaTexto = false; texto = null; } }
    if (!gz.write(str)) await new Promise((r) => gz.once("drain", r));
  };
  await escrever("{");
  let primeiro = true;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (v === undefined || typeof v === "function" || typeof v === "symbol") continue; // igual ao JSON.stringify: propriedade omitida
    await escrever((primeiro ? "" : ",") + JSON.stringify(k) + ":"); primeiro = false;
    if (ehMapaSimples(v) && ehGrande(v)) { // mapa grande (ex.: índice de pedidos): propriedade por propriedade, em lotes
      const chaves = Object.keys(v);
      await escrever("{"); let abriu = false;
      for (let i = 0; i < chaves.length; i += LOTE_LISTA) {
        const partes = [];
        for (let j = i; j < Math.min(chaves.length, i + LOTE_LISTA); j++) { const t = JSON.stringify(v[chaves[j]]); if (t !== undefined) partes.push(JSON.stringify(chaves[j]) + ":" + t); }
        if (partes.length) { await escrever((abriu ? "," : "") + partes.join(",")); abriu = true; }
        await new Promise((r) => setImmediate(r));
      }
      await escrever("}");
    } else if (Array.isArray(v) && v.length >= LISTA_GRANDE) {
      await escrever("[");
      for (let i = 0; i < v.length; i += LOTE_LISTA) {
        const partes = [];
        for (let j = i; j < Math.min(v.length, i + LOTE_LISTA); j++) { const t = JSON.stringify(v[j]); partes.push(t === undefined ? "null" : t); }
        await escrever((i ? "," : "") + partes.join(","));
        await new Promise((r) => setImmediate(r)); // deixa as outras requisições andarem entre um lote e outro
      }
      await escrever("]");
    } else await escrever(JSON.stringify(v));
  }
  await escrever("}");
  gz.end(); await fim;
  return { gz: Buffer.concat(saida), texto: texto ? texto.join("") : null };
}
async function desempacotarObj(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const ehGzip = b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
  return JSON.parse((ehGzip ? await gunzipAsync(b) : b).toString("utf8"));
}

// ---- Cache de leitura do armazenamento: uma ida ao Supabase por VERSÃO do objeto, não por requisição/pessoa ----
// O app roda em UMA instância só (plano gratuito do Render não escala; e as caches de saída, recebimento, gaveta etc. já assumem
// isso) e TODA gravação passa por objSave/objDelete aqui. Então: leitura vem da memória; gravação bem-sucedida atualiza a cópia
// (write-through); gravação que falha ou apagar descarta a cópia. Por segurança, a cada OBJ_CACHE_TTL_MS (5 min) a cópia é
// conferida de novo (GET condicional com If-None-Match: se o Supabase responde 304, não baixa nada) — cobre alguém mexendo no
// bucket por fora. A cópia guarda o TEXTO do JSON e cada leitura faz JSON.parse: quem lê recebe um objeto só seu (pode alterar à vontade).
// OBJ_CACHE=0 desliga tudo: esta cópia, a do SC9 (latest.json) e a do índice de pedidos (volta a ler do Supabase a cada pedido, como antes).
const OBJ_CACHE_ON = process.env.OBJ_CACHE !== "0";
const OBJ_CACHE_TTL_MS = Number(process.env.OBJ_CACHE_TTL_MS) || 5 * 60 * 1000;
const OBJ_CACHE_MAX_OBJ = 3 * 1024 * 1024; // objeto maior que isso (ex.: snapshot do SC9) tem cache próprio já parseado, não duplica aqui
const OBJ_CACHE_MAX_TOTAL = 60 * 1024 * 1024;
const objCache = new Map(); // nome -> { texto (null = objeto não existe), etag, at }
const objGen = new Map();   // nome -> contador: muda a cada gravação/exclusão; leitura iniciada antes não pode sobrescrever a cópia
const INICIO_EM = new Date().toISOString();
const objGrande = new Set(); // objetos que passaram do limite de cópia
const objEmVoo = new Map(); // "nome|gen" -> promessa: leituras iguais ao mesmo tempo dividem UMA ida ao Supabase
let objCacheBytes = 0;
const objStats = new Map(); // nome -> { lidos, bytesLidos, acertos, validados, gravados, bytesGravados }
const objStat = (n) => { let e = objStats.get(n); if (!e) { e = { lidos: 0, bytesLidos: 0, acertos: 0, validados: 0, gravados: 0, bytesGravados: 0 }; objStats.set(n, e); } return e; };
const objGenDe = (n) => objGen.get(n) || 0;
function objCacheSoltar(name) { const c = objCache.get(name); if (c) { objCacheBytes -= c.texto ? c.texto.length : 0; objCache.delete(name); } }
function objCachePor(name, texto, etag) {
  objCacheSoltar(name);
  if (!OBJ_CACHE_ON || (texto && texto.length > OBJ_CACHE_MAX_OBJ)) return;
  if (objCacheBytes + (texto ? texto.length : 0) > OBJ_CACHE_MAX_TOTAL) { for (const k of objCache.keys()) { objCacheSoltar(k); if (objCacheBytes < OBJ_CACHE_MAX_TOTAL / 2) break; } }
  objCache.set(name, { texto, etag: etag || null, at: Date.now() });
  objCacheBytes += texto ? texto.length : 0;
}
const objCacheLimpar = () => { objCache.clear(); objCacheBytes = 0; objLeituraCache.clear(); }; // só para testes
// Objetos que já têm cópia PARSEADA própria em memória (um dia da Saída): não guardam também o texto em objCache.
const objSemTexto = (name) => name.startsWith("saida-pv-") || name.startsWith("recebimento-exp-") || /^erros-separacao-\d{4}-/.test(name); // dias da Saída, do Recebimento e da Conferência de erros: cada módulo guarda o dia já parseado; o texto repetido aqui dobrava a memória
// Baixa do Supabase e devolve { texto } (cópia compartilhável) ou { dado } (objeto grande, já lido, sem cópia). Sempre com cacheNonce
// (ignora o cache de borda do Supabase, como o "fresh" fazia) e, se já temos a versão antiga, com If-None-Match: 304 = nada a baixar.
async function objBaixar(name, antigo) {
  const gen = objGenDe(name), st = objStat(name);
  const headers = { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY };
  if (antigo && antigo.etag) headers["If-None-Match"] = antigo.etag;
  const res = await fetch(objUrl(name) + "?cacheNonce=" + crypto.randomUUID(), { headers });
  if (res.status === 304 && antigo) { // não mudou: nada foi baixado
    st.validados++;
    if (objGenDe(name) === gen && objCache.get(name) === antigo) antigo.at = Date.now();
    return { texto: antigo.texto };
  }
  if (res.ok) {
    const b = Buffer.from(await res.arrayBuffer());
    st.lidos++; st.bytesLidos += b.length;
    const ehGzip = b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
    const texto = (ehGzip ? await gunzipAsync(b) : b).toString("utf8");
    const dado = JSON.parse(texto); // JSON quebrado sobe como erro (nunca vira cópia)
    if (OBJ_CACHE_ON && objSemTexto(name)) return { dado }; // quem lê já guarda o objeto parseado (saidaCache): guardar o texto também dobrava a memória
    if (!OBJ_CACHE_ON || texto.length > OBJ_CACHE_MAX_OBJ) { objGrande.add(name); return { dado }; }
    objGrande.delete(name);
    if (objGenDe(name) === gen) objCachePor(name, texto, res.headers.get("etag")); // houve gravação no meio: a cópia dessa leitura já nasceu velha
    return { texto };
  }
  const txt = await res.text().catch(() => "");
  let code = "";
  try { code = String(JSON.parse(txt).statusCode || ""); } catch { /* corpo não é JSON */ }
  // objeto ainda não existe (o Supabase responde 404, ou 400 com statusCode 404 no corpo). Qualquer outro erro SOBE: antes um 502 com
  // "not found" no texto virava "arquivo vazio" e a gravação seguinte apagava o que já estava lá.
  if (res.status === 404 || code === "404") { st.lidos++; if (OBJ_CACHE_ON && objGenDe(name) === gen) objCachePor(name, null, null); return { texto: null }; }
  throw new Error(`Supabase Storage (leitura de ${name}) falhou (${res.status}): ${txt}`);
}
// Texto JSON do objeto (cópia compartilhada, conferida a cada OBJ_CACHE_TTL_MS) SEM parsear: { texto, versao } — versao muda quando o conteúdo muda (gravação aqui ou mudança por fora).
// Objeto sem cópia de texto (grande, fora de OBJ_CACHE, local) devolve { texto: undefined }: use objLoad.
async function objTexto(name) {
  if (!(SB_URL && SB_KEY) || !OBJ_CACHE_ON) return { texto: undefined, versao: "" };
  let c = objCache.get(name);
  if (!(c && Date.now() - c.at < OBJ_CACHE_TTL_MS)) {
    const chave = objGrande.has(name) ? null : name + "|" + objGenDe(name) + "|" + (c ? "v" : "n");
    let p = chave && objEmVoo.get(chave);
    if (!p) { p = objBaixar(name, c || null); if (chave) { p = p.finally(() => objEmVoo.delete(chave)); objEmVoo.set(chave, p); p.catch(() => {}); } }
    const r = await p;
    if (r.dado !== undefined) return { texto: undefined, versao: "" };
    c = objCache.get(name);
    return { texto: r.texto, versao: objGenDe(name) + "|" + (c && c.etag || "") + "|" + (r.texto ? r.texto.length : -1) };
  }
  objStat(name).acertos++;
  return { texto: c.texto, versao: objGenDe(name) + "|" + (c.etag || "") + "|" + (c.texto ? c.texto.length : -1) };
}
async function objLoad(name, { fresh = false } = {}) {
  if (SB_URL && SB_KEY) {
    const c = OBJ_CACHE_ON ? objCache.get(name) : null;
    if (c && Date.now() - c.at < OBJ_CACHE_TTL_MS) { objStat(name).acertos++; return c.texto === null ? null : JSON.parse(c.texto); }
    // leituras iguais ao mesmo tempo (e sem gravação no meio) dividem UMA ida ao Supabase
    const chave = !OBJ_CACHE_ON || objGrande.has(name) ? null : name + "|" + objGenDe(name) + "|" + (c ? "v" : "n"); // objeto grande: cada leitor recebe o seu (sem cópia a dividir)
    let p = chave && objEmVoo.get(chave);
    if (!p) { p = objBaixar(name, c || null); if (chave) { p = p.finally(() => objEmVoo.delete(chave)); objEmVoo.set(chave, p); p.catch(() => {}); } }
    const r = await p;
    if (r.dado !== undefined) return r.dado;
    return r.texto === null ? null : JSON.parse(r.texto);
  }
  const file = path.join(LOCAL_DIR, name);
  if (!fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

// Para objetos grandes com cópia própria já parseada (snapshot, índice): confere com If-None-Match; { igual: true } = nada baixado.
async function objLoadCondicional(name, etag, temCopia = false) {
  if (!(SB_URL && SB_KEY) || !OBJ_CACHE_ON) return { dado: await objLoad(name, { fresh: true }) };
  const headers = { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY };
  if (etag) headers["If-None-Match"] = etag;
  const gen = objGenDe(name), st = objStat(name);
  const res = await fetch(objUrl(name) + "?cacheNonce=" + crypto.randomUUID(), { headers });
  if (res.status === 304 && etag) { st.validados++; return { igual: true, etag }; }
  if (res.ok) {
    const b = Buffer.from(await res.arrayBuffer());
    st.lidos++; st.bytesLidos += b.length;
    // o que veio é EXATAMENTE o que este servidor gravou por último (mesmos bytes): a cópia em memória já é esse conteúdo — não descompacta
    // nem parseia de novo (era +100-200 MB de pico a cada 5 min depois de cada /api/save) e passa a conhecer o ETag
    if (temCopia && !etag && objGenDe(name) === gen && objUltimaGravacao.get(name) === crypto.createHash("sha256").update(b).digest("hex")) return { igual: true, etag: res.headers.get("etag") };
    const ehGzip = b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
    return { dado: JSON.parse((ehGzip ? await gunzipAsync(b) : b).toString("utf8")), etag: objGenDe(name) === gen ? res.headers.get("etag") : null, corpo: ehGzip ? b : null };
  }
  const txt = await res.text().catch(() => "");
  let code = ""; try { code = String(JSON.parse(txt).statusCode || ""); } catch { /* corpo não é JSON */ }
  if (res.status === 404 || code === "404") { st.lidos++; return { dado: null, etag: null }; }
  throw new Error(`Supabase Storage (leitura de ${name}) falhou (${res.status}): ${txt}`);
}

// Leitura COMPARTILHADA e SOMENTE-LEITURA de objetos grandes lidos o tempo todo (polling): guarda o objeto já PARSEADO (um só, em vez de
// guardar o texto e refazer JSON.parse a cada leitura) e, passado o TTL, confere com If-None-Match (304 = nada baixado, nada parseado).
// Quem usa NÃO pode alterar o que recebe (as cópias de objLoad são de quem leu; esta é de todos). Funciona também para objetos acima de
// OBJ_CACHE_MAX_OBJ, que objLoad relê inteiros do Supabase a CADA chamada. Gravação (objSave/objDelete) invalida; objetos registrados em
// objLeituraNomes já ficam prontos na memória depois de gravados (sem baixar de novo o que o próprio servidor acabou de gravar).
const objLeituraNomes = new Set();
const objUltimaGravacao = new Map(); // só dos objetos grandes com cópia própria (snapshot do SC9, índice de pedidos): nome -> sha256 dos bytes gravados
const objLeituraCache = new Map(); // nome -> { data, texto (gravado e ainda não parseado), etag, at, gen, gravado }
const objLeituraEmVoo = new Map();
function objLeituraGravado(name, texto) {
  if (!OBJ_CACHE_ON) return;
  objLeituraCache.set(name, { data: undefined, texto, etag: null, at: Date.now(), gen: objGenDe(name), gravado: true });
}
async function objLoadLeitura(name) {
  if (!(SB_URL && SB_KEY) || !OBJ_CACHE_ON) return objLoad(name);
  const gen = objGenDe(name);
  let c = objLeituraCache.get(name);
  if (c && c.gen !== gen) { objLeituraCache.delete(name); c = null; }
  // gravado por este servidor (única instância): vale até a próxima gravação; baixado: confere a cada TTL
  if (c && (c.gravado || Date.now() - c.at < OBJ_CACHE_TTL_MS)) {
    if (c.data === undefined) { c.data = JSON.parse(c.texto); c.texto = null; }
    objStat(name).acertos++;
    return c.data;
  }
  const chave = name + "|" + gen;
  let p = objLeituraEmVoo.get(chave);
  if (!p) {
    p = (async () => {
      const r = await objLoadCondicional(name, c && c.etag ? c.etag : null);
      if (r.igual && c) { c.at = Date.now(); return c.data; }
      if (objGenDe(name) === gen) objLeituraCache.set(name, { data: r.dado, texto: null, etag: r.etag || null, at: Date.now(), gen, gravado: false });
      return r.dado;
    })().finally(() => objLeituraEmVoo.delete(chave));
    objLeituraEmVoo.set(chave, p); p.catch(() => {});
  }
  return p;
}

// Leitura de quem vai GRAVAR em seguida: se a leitura falhar (queda do Supabase, JSON quebrado) o erro sobe e nada é gravado.
// Com ".catch(() => null)" a falha virava "arquivo vazio" e a gravação seguinte apagava tudo o que já estava lá.
// Também CONFERE com o Supabase antes de devolver (If-None-Match com o ETag da cópia: 304 = usa a cópia, quase sem custo; 200 = atualiza a cópia),
// para nunca gravar por cima de algo escrito fora do app. Só as leituras comuns usam a cópia sem conferir.
async function objLoadParaGravar(name) {
  if (!(SB_URL && SB_KEY)) return objLoad(name);
  const r = await objBaixar(name, OBJ_CACHE_ON ? objCache.get(name) || null : null);
  if (r.dado !== undefined) return r.dado;
  return r.texto === null ? null : JSON.parse(r.texto);
}
async function objSave(name, obj) {
  if (SB_URL && SB_KEY) {
    let texto, body;
    if (SB_GZIP && temListaGrande(obj)) ({ gz: body, texto } = await empacotarObjEmPartes(obj)); // texto = null quando é grande demais para ter cópia
    else { texto = JSON.stringify(obj); body = await empacotarObj(obj, texto); }
    objGen.set(name, objGenDe(name) + 1); // a partir daqui leituras já em andamento não podem virar cópia
    let res;
    try {
      res = await fetch(objUrl(name) + "?upsert=true", {
        method: "POST",
        headers: { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY, "Content-Type": "application/json", "x-upsert": "true" },
        body,
      });
    } catch (e) { objCacheSoltar(name); objGen.set(name, objGenDe(name) + 1); throw e; }
    if (!res.ok) {
      objCacheSoltar(name); objGen.set(name, objGenDe(name) + 1); // não sabemos o que ficou lá: a próxima leitura confere no Supabase
      const txt = await res.text().catch(() => "");
      throw new Error(`Supabase Storage (gravação de ${name}) falhou (${res.status}): ${txt}`);
    }
    const st = objStat(name); st.gravados++; st.bytesGravados += body.length;
    objGen.set(name, objGenDe(name) + 1);
    if (objSemTexto(name) || texto === null) objCacheSoltar(name); else objCachePor(name, texto, null); // write-through: quem ler agora já recebe o que foi gravado, sem ir ao Supabase
    if (objLeituraNomes.has(name) && texto !== null) objLeituraGravado(name, texto);
    if (name === "latest.json" || name === INDICE_OBJ) objUltimaGravacao.set(name, crypto.createHash("sha256").update(body).digest("hex")); else objUltimaGravacao.delete(name);
    if (name === "latest.json") objUltimoCorpo.set(name, body);
    return;
  }
  fs.mkdirSync(LOCAL_DIR, { recursive: true });
  fs.writeFileSync(path.join(LOCAL_DIR, name), JSON.stringify(obj), "utf8");
}
const loadControle = () => objLoad(CONTROLE_OBJ);
const saveControle = (o) => objSave(CONTROLE_OBJ, o);

// Coleta de lixo COMPLETA sob demanda: só nos pontos do /api/save em que acabaram de ficar soltos dezenas de MB (corpo descompactado, texto, cópias
// intermediárias). Sem isso o RSS fica no pico até o V8 resolver coletar. O Render não liga --expose-gc: ligamos em tempo de execução (e, se não der, não faz nada).
let gcCompleto = global.gc || null;
try { if (!gcCompleto) { require("v8").setFlagsFromString("--expose-gc"); gcCompleto = require("vm").runInNewContext("gc"); } } catch { gcCompleto = null; }
const liberarMemoria = () => { try { if (gcCompleto) gcCompleto(); } catch { /* sem gc: segue */ } };

// O JSON.parse cria uma cópia de cada texto repetido (armazém, datas de separação/conferência, separador, produto...): num SC9 grande são
// centenas de milhares de cópias idênticas. Troca por UMA instância de cada (mesmos valores, só menos memória: ~30% do snapshot em memória).
function internarSnapshot(snap) {
  if (!snap || typeof snap !== "object") return snap;
  const pool = new Map();
  for (const lista of [snap.items, snap.orders]) {
    if (!Array.isArray(lista)) continue;
    for (const o of lista) {
      if (!o || typeof o !== "object") continue;
      for (const k in o) { const v = o[k]; if (typeof v === "string" && v.length <= 40) { const c = pool.get(v); if (c === undefined) pool.set(v, v); else o[k] = c; } }
    }
  }
  return snap;
}

const MAX_BODY_BYTES = 20 * 1024 * 1024; // 20MB — dá folga pro JSON de um mês inteiro de pedidos

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".ico": "image/x-icon" };

function timingSafeEqualStr(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const v = part.slice(idx + 1).trim();
    // cookie com "%" inválido não pode derrubar a requisição com erro 500
    let dec = v; try { dec = decodeURIComponent(v); } catch { /* mantém o valor cru; não vai bater com nenhuma assinatura */ }
    out[part.slice(0, idx).trim()] = dec;
  }
  return out;
}

// ---------------------------------------------------------------------------
// ACESSOS: "admin" (senha APP_PASSWORD, vê tudo) e "operador" (login+senha
// criados pelo admin; só usa o Controle 02->01). A permissão é aplicada AQUI no
// servidor — esconder aba no navegador não protegeria nada.
// A sessão é um token assinado (HMAC) no cookie; o navegador não consegue
// forjar nem trocar de pessoa.
// ---------------------------------------------------------------------------
const SESSION_COOKIE = "sc9_sess";
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString("hex");
if (!process.env.SESSION_SECRET) {
  console.warn("AVISO DE SEGURANÇA: SESSION_SECRET não configurada — usando uma chave gerada agora, que muda a cada reinício " +
    "(derruba sessões abertas). Configure SESSION_SECRET no Render (Environment) com um valor aleatório fixo pra evitar isso " +
    "e pra não depender de nada derivado da senha do administrador.");
}
const TTL_ADMIN_S = Math.round((Number(process.env.SESSION_TTL_ADMIN_H) || 24 * 30) * 3600); // padrão 30 dias (TV/painel fixo); reduza com SESSION_TTL_ADMIN_H
const TTL_OPERADOR_S = 60 * 60 * 24 * 7;
// perfis = quais telas o operador pode usar. Acessos criados antes disso só tinham o controle 02->01.
const PERFIS = ["geral", "controle0201", "saida", "alteracoes", "cadastro", "recebimento", "despacho", "transferencia", "gaveta", "ocorrencias", "exp_bipar", "exp_planilha", "exp_pod", "gestao_setor", "conferencia_erros", "distribuicao"]; // gestao_setor: só a central de prioridades (concedido pelo servidor ao indicar o responsável do setor; o bundle.js não o conhece). conferencia_erros: aba "Conferência de erros" (concedido pelo administrador nessa própria aba; idem) distribuicao: aba Distribuição de pedidos por separador (concedido pelo administrador em /api/distribuicao/acesso; o bundle.js não o conhece). gestao_setor: só a central de prioridades (concedido pelo servidor ao indicar o responsável do setor; o bundle.js não o conhece)
const perfisDe = (u) => { const p = Array.isArray(u.perfis) ? u.perfis.filter((x) => PERFIS.includes(x)) : []; return p.length ? p : ["controle0201"]; };
const ADMIN = () => ({ usuario: "admin", nome: "Administrador", role: "admin", perfis: PERFIS });

// Impressão digital da senha do administrador dentro do token: trocar APP_PASSWORD derruba as sessões de admin.
const SENHA_FP = crypto.createHmac("sha256", SESSION_SECRET).update("fp|" + APP_PASSWORD).digest("hex").slice(0, 16);
// Sessões encerradas (logout) — o token é sem estado, então a lista de "revogados" fica aqui (em memória).
const tokensRevogados = new Map(); // jti -> exp (segundos)
setInterval(() => { const agora = Date.now() / 1000; for (const [j, e] of tokensRevogados) if (e < agora) tokensRevogados.delete(j); }, 10 * 60 * 1000).unref();
function assinarToken(payload) {
  const b = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_SECRET).update(b).digest("base64url");
  return `${b}.${sig}`;
}
function verificarToken(token) {
  const [b, sig] = String(token || "").split(".");
  if (!b || !sig) return null;
  const esperado = crypto.createHmac("sha256", SESSION_SECRET).update(b).digest("base64url");
  if (!timingSafeEqualStr(sig, esperado)) return null;
  try {
    const p = JSON.parse(Buffer.from(b, "base64url").toString("utf8"));
    if (!p || typeof p.exp !== "number" || p.exp * 1000 < Date.now()) return null;
    if (typeof p.jti !== "string" || tokensRevogados.has(p.jti)) return null; // sem id (token antigo) ou já encerrado
    if (p.r === "admin" && p.fp !== SENHA_FP) return null; // senha do administrador mudou
    return p;
  } catch { return null; }
}

// ---- usuários (operadores) ----
const scrypt = util.promisify(crypto.scrypt);
async function hashSenha(senha, saltHex) {
  const buf = await scrypt(String(senha), Buffer.from(saltHex, "hex"), 32);
  return buf.toString("hex");
}
async function verificaSenha(senha, u) {
  return timingSafeEqualStr(await hashSenha(senha, u.salt), u.hash);
}
const filas = new Map();
function comFila(chave, fn) {
  const anterior = filas.get(chave) || Promise.resolve();
  const run = anterior.then(fn, fn);
  filas.set(chave, run.catch(() => {}));
  return run;
}
async function dashboardCarregar() {
  if (dashboardCache && Date.now() - dashboardCache.at < 15000) return dashboardCache.data;
  try { dashboardCache = { at: Date.now(), data: await objLoad(DASHBOARD_OBJ) }; }
  catch (e) { if (dashboardCache) return dashboardCache.data; throw e; }
  return dashboardCache.data;
}
let usuariosCache = { at: 0, lista: null };
async function carregarUsuarios(force) {
  if (!force && usuariosCache.lista && Date.now() - usuariosCache.at < 10000) return usuariosCache.lista;
  try {
    const data = await objLoad(USUARIOS_OBJ);
    usuariosCache = { at: Date.now(), lista: data && Array.isArray(data.users) ? data.users : [] };
  } catch (e) {
    if (usuariosCache.lista) return usuariosCache.lista; // storage oscilou: usa a última lista conhecida
    throw e;
  }
  return usuariosCache.lista;
}
async function achaUsuario(login) {
  try { return (await carregarUsuarios(false)).find((u) => u.usuario === login) || null; } catch { return null; }
}
function alterarUsuarios(fn) {
  return comFila("usuarios", async () => {
    const atual = await carregarUsuarios(true);
    const nova = await fn(JSON.parse(JSON.stringify(atual)));
    await objSave(USUARIOS_OBJ, { users: nova, savedAt: new Date().toISOString() });
    usuariosCache = { at: Date.now(), lista: nova };
    return nova;
  });
}
const usuarioPublico = (u) => ({ usuario: u.usuario, nome: u.nome, ativo: u.ativo !== false, criadoEm: u.criadoEm || null, perfis: perfisDe(u) });
class ErroHttp extends Error { constructor(status, msg) { super(msg); this.status = status; } }

async function getSession(req) {
  if (!APP_PASSWORD) return SEM_SENHA_ABERTO ? ADMIN() : null; // sem senha: só abre fora de produção (ou com ALLOW_NO_PASSWORD=1)
  const cookies = parseCookies(req.headers.cookie);
  const p = verificarToken(cookies[SESSION_COOKIE]);
  if (p) {
    if (p.r === "admin") return ADMIN();
    const u = await achaUsuario(p.u);
    // desativar o acesso ou trocar a senha (sv) derruba a sessão na hora
    if (u && u.ativo !== false && (u.sv || 0) === (p.sv || 0)) return { usuario: u.usuario, nome: u.nome, role: "operador", perfis: perfisDe(u), contaCriadaEm: u.criadoEm ?? null };
    return null;
  }
  // compatibilidade: cookie antigo (senha do administrador) e cabeçalho x-app-password.
  // Agora com TRAVA: depois de 30 chutes errados em 10 min por esse caminho, ele fica fechado por 10 min
  // (antes dava pra tentar senhas sem limite). LEGACY_AUTH=0 desliga de vez.
  if (!LEGACY_AUTH) return null;
  for (const [chave, valor] of [["legado-c", cookies["sc9_auth"]], ["legado-h", req.headers["x-app-password"]]]) {
    if (!valor) continue;
    if (bloqueadoN(chave, 30)) return null;
    if (timingSafeEqualStr(valor, APP_PASSWORD)) return ADMIN();
    registraFalha(chave);
  }
  return null;
}
async function exigir(req, res, papeis, perfil) {
  const sess = await getSession(req);
  if (!sess) { sendJson(res, 401, { error: "não autenticado" }); return null; }
  if (papeis && !papeis.includes(sess.role)) { sendJson(res, 403, { error: "seu acesso não permite isso" }); return null; }
  if (perfil && sess.role !== "admin" && !(sess.perfis || []).includes(perfil)) { sendJson(res, 403, { error: "seu acesso não permite isso" }); return null; }
  return sess;
}
// operador precisa ter PELO MENOS UM dos perfis da lista (admin sempre passa) — usado onde várias telas compartilham a mesma rota
async function exigirPerfis(req, res, perfis) {
  const sess = await getSession(req);
  if (!sess) { sendJson(res, 401, { error: "não autenticado" }); return null; }
  if (sess.role !== "admin" && !(sess.perfis || []).some((p) => perfis.includes(p))) { sendJson(res, 403, { error: "seu acesso não permite isso" }); return null; }
  return sess;
}
// mesmas telas que o painel já mostra a aba "Alteração de Pedido" (geral, saída, controle 02→01, revisão de alterações)
const PERFIS_ALTERACAO = ["geral", "saida", "controle0201", "alteracoes"];
function colocarCookie(req, res, sess, sv) {
  const https = req.headers["x-forwarded-proto"] === "https" || process.env.NODE_ENV === "production" || req.socket.encrypted;
  const secure = https ? "; Secure" : "";
  const ttl = sess.role === "admin" ? TTL_ADMIN_S : TTL_OPERADOR_S;
  const token = assinarToken({ u: sess.usuario, r: sess.role, sv: sv || 0, jti: crypto.randomBytes(12).toString("hex"), fp: sess.role === "admin" ? SENHA_FP : undefined, exp: Math.floor(Date.now() / 1000) + ttl });
  res.setHeader("Set-Cookie", [
    `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Lax; Max-Age=${ttl}${secure}; Path=/`,
    `sc9_auth=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/`, // apaga o cookie antigo que guardava a senha
  ]);
}
// trava de tentativas erradas (por IP + usuário)
const falhas = new Map();
// IP do cliente. Por padrão, o comportamento antigo (1º do X-Forwarded-For). Esse cabeçalho pode ser FALSIFICADO por
// quem faz a requisição, então nada de segurança depende só dele: o bloqueio por conta (abaixo) vale sem IP.
// Quando souber quantos proxies a Render coloca na frente, configure TRUST_PROXY_HOPS (ex.: 1) pra usar o IP
// que o PROXY anotou (contado do fim da lista), que o cliente não consegue forjar.
const ipDe = (req) => {
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!xff.length) return String(req.socket.remoteAddress || "");
  if (TRUST_PROXY_HOPS > 0) return xff[Math.max(0, xff.length - TRUST_PROXY_HOPS)];
  return xff[0];
};
const bloqueadoN = (k, max) => { const f = falhas.get(k); return Boolean(f && f.n >= max && Date.now() - f.t < 10 * 60 * 1000); };
const bloqueado = (k) => bloqueadoN(k, 8);
setInterval(() => { const agora = Date.now(); for (const [k, f] of falhas) if (agora - f.t > 15 * 60 * 1000) falhas.delete(k); }, 5 * 60 * 1000).unref();
const registraFalha = (k) => { const f = falhas.get(k); const agora = Date.now(); falhas.set(k, !f || agora - f.t > 10 * 60 * 1000 ? { n: 1, t: agora } : { n: f.n + 1, t: f.t }); };

// Limite do corpo POR ROTA (em bytes, medido na rede — comprimido ou não). Só os envios de planilha/snapshot
// precisam de corpo grande; todo o resto (login, bipe, alteração...) cabe em 256 KB. O corpo DESCOMPRIMIDO
// tem teto de 8x o limite da rota — antes não havia teto nenhum (uma "bomba gzip" de poucos KB virava GBs na memória).
const LIMITE_CORPO_PADRAO = 1024 * 1024;
const LIMITES_CORPO = {
  "/api/save": MAX_BODY_BYTES, "/api/atraso-geral/recuperar": MAX_BODY_BYTES, "/api/cadastro-achados": MAX_BODY_BYTES, "/api/movimentacao-analise": MAX_BODY_BYTES,
  "/api/recebimento/entrega": 10 * 1024 * 1024, "/api/controle": 8 * 1024 * 1024, "/api/controle-sd3": 4 * 1024 * 1024, "/api/cadastro-saldos": 8 * 1024 * 1024,
  "/api/entradas-tdc/sd1": MAX_BODY_BYTES, "/api/indicador-i09": MAX_BODY_BYTES, "/api/atraso-historico": 8 * 1024 * 1024, // planilhas/fotos do dia (só admin/estoque)
  // Entradas TDC: conferência física (até 10.000 linhas) e lista de fichas (até 100.000 ids) passam de 1 MB em dias grandes
  "/api/entradas-tdc/notas": 8 * 1024 * 1024, "/api/entradas-tdc/fichas": 8 * 1024 * 1024,
  // Transferência e Retém: o documento grava a base e os registros juntos; acima de ~1.200 itens passava de 1 MB e o servidor recusava (413) sem salvar
  "/api/gaveta/carga": MAX_BODY_BYTES, // cargas SB8/ZZ2/SB1 da Gaveta (milhares de linhas; já passava de 1 MB com ~15 mil)
  "/api/separacao/enderecos": 4 * 1024 * 1024, // planilha de endereços do Pedido: blocos de até 5.000 linhas passam de 1 MB
  "/api/transferencia-documentos": 10 * 1024 * 1024, "/api/retem-documentos": 10 * 1024 * 1024,
  "/api/entradas-tdc/fotos": 2 * 1024 * 1024, // foto já reduzida (a rota barra > 900 KB; em base64 ≈ 1,2 MB)
  "/api/portal/ingest": 4 * 1024 * 1024, // leitura do painel do portal (coletor local do estoque), uma por ciclo
  "/api/whatsapp/ingest": 2.5 * 1024 * 1024, // uma mensagem por chamada (até uma imagem de 1,5 MB em base64, para a leitura por IA)
  "/api/whatsapp/webhook": 512 * 1024, // webhook da Meta (WhatsApp): mensagens de texto são pequenas; a Meta pode agrupar atualizações
  "/api/vendedoras/solicitacao/anexo": 7 * 1024 * 1024, // anexo da Central: PDF até 5 MB (≈ 6,7 MB em base64); só com o link válido
};
const limiteDaRota = (pathname) => LIMITES_CORPO[pathname] || LIMITE_CORPO_PADRAO;
function readJsonBody(req) {
  const limite = req.limiteCorpo || LIMITE_CORPO_PADRAO;
  return new Promise((resolve, reject) => {
    let size = 0, estourou = false;
    const chunks = [];
    // quem desiste (antes ou durante o envio) tem de encerrar a leitura: sem isto a promessa ficava pendurada para sempre
    // vale também quando o corpo chegou inteiro mas ninguém o leu (readableEnded falso)
    const desistiu = () => { if (!req.readableEnded) { estourou = true; chunks.length = 0; reject(new Error("envio interrompido")); } };
    if (req.aborted || (req.destroyed && !req.readableEnded)) return desistiu();
    req.on("aborted", desistiu);
    req.on("close", desistiu);
    req.on("data", (chunk) => {
      if (estourou) return;
      size += chunk.length;
      // o limite vale sobre o tamanho recebido pela rede (comprimido, se vier em gzip)
      if (size > limite) { estourou = true; chunks.length = 0; reject(new Error("corpo da requisição excede o limite")); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (estourou) return;
      if (!chunks.length) return resolve(null);
      let buf = Buffer.concat(chunks); chunks.length = 0;
      const ehGzip = (req.headers["content-encoding"] || "").toLowerCase().includes("gzip");
      let texto;
      try { texto = ehGzip ? zlib.gunzipSync(buf, { maxOutputLength: limite * 8 }).toString("utf8") : buf.toString("utf8"); }
      catch (e) { return reject(new Error(e && e.code === "ERR_BUFFER_TOO_LARGE" ? "corpo da requisição excede o limite (descomprimido)" : "não consegui descomprimir o corpo da requisição")); }
      buf = null;
      try { resolve(JSON.parse(texto)); } catch { reject(new Error("JSON inválido no corpo da requisição")); }
    });
    req.on("error", reject);
  });
}

// Fila simples: dois salvamentos do controle ao mesmo tempo não se atropelam
// (cada um lê, junta e grava um de cada vez).
let movAnaliseCache = null; // { savedAt, total, por, json, gz }
let controleFila = Promise.resolve();
function comFilaControle(fn) {
  const run = controleFila.then(fn, fn);
  controleFila = run.catch(() => {});
  return run;
}

function erroPublico(e, mensagemGenerica) {
  console.error(mensagemGenerica + ":", e); // detalhe completo só no log do servidor
  return { error: mensagemGenerica };
}
// Respostas da API saem comprimidas (gzip) quando o navegador aceita — JSON comprime
// ~15x (a lista da Saída com 500 bipes vai de 225 KB pra ~13 KB). A Render cobra a banda
// de SAÍDA, e antes de comprimir isso era o que mais pesava. Respostas pequenas não
// compensam o custo de comprimir, então saem como sempre.
const GZIP_MIN_BYTES = 1024;
function aceitaGzip(req) { return Boolean(req) && /\bgzip\b/i.test(String(req.headers["accept-encoding"] || "")); }
// CSP/Permissions-Policy só valem para documentos HTML; numa resposta JSON eram ~700 bytes inúteis em CADA requisição (e o app faz
// milhares por hora). Ficam nas páginas; o JSON mantém nosniff, HSTS e as demais.
const CABECALHOS_SO_DE_PAGINA = ["Content-Security-Policy", "Content-Security-Policy-Report-Only", "Permissions-Policy"];
function enxugarCabecalhosJson(res) { for (const h of CABECALHOS_SO_DE_PAGINA) res.removeHeader(h); }
function sendJson(res, status, obj) {
  enxugarCabecalhosJson(res);
  const body = Buffer.from(JSON.stringify(obj), "utf8");
  const cabecalhos = { "Content-Type": "application/json; charset=utf-8", "Vary": "Accept-Encoding" };
  if (body.length >= GZIP_MIN_BYTES && aceitaGzip(res.req)) {
    return zlib.gzip(body, { level: 6 }, (err, gz) => {
      if (res.writableEnded || res.destroyed) return; // o cliente já foi embora
      if (err) { res.writeHead(status, { ...cabecalhos, "Content-Length": body.length }); return res.end(body); }
      res.writeHead(status, { ...cabecalhos, "Content-Encoding": "gzip", "Content-Length": gz.length });
      res.end(gz);
    });
  }
  res.writeHead(status, { ...cabecalhos, "Content-Length": body.length });
  res.end(body);
}

// Resposta JSON PRONTA (já comprimida) guardada por chave e "versão" do dado de origem: quem consulta o mesmo dado de dez em dez segundos
// não refaz JSON.parse + JSON.stringify + gzip a cada pedido. versao === "" (sem cópia em memória) = não guarda. No máximo RESP_CACHE_MAX respostas.
const respCache = new Map(); const RESP_CACHE_MAX = 24;
async function sendJsonPronto(res, status, chave, versao, montar) {
  enxugarCabecalhosJson(res);
  const e0 = versao ? respCache.get(chave) : null;
  if (e0 && e0.versao === versao) return enviarPronto(res, status, e0, null);
  const body = Buffer.from(JSON.stringify(await montar()), "utf8");
  const gz = body.length >= GZIP_MIN_BYTES ? await gzipAsync(body, { level: 6 }).catch(() => null) : null;
  const e = { versao, gz, body: gz ? null : body };
  if (versao) { respCache.delete(chave); respCache.set(chave, e); for (const k of respCache.keys()) { if (respCache.size <= RESP_CACHE_MAX) break; respCache.delete(k); } }
  return enviarPronto(res, status, e, body);
}
function enviarPronto(res, status, e, cru) {
  if (res.writableEnded || res.destroyed) return;
  const cab = { "Content-Type": "application/json; charset=utf-8", "Vary": "Accept-Encoding" };
  if (e.gz && aceitaGzip(res.req)) { res.writeHead(status, { ...cab, "Content-Encoding": "gzip", "Content-Length": e.gz.length }); return res.end(e.gz); }
  const b = cru || e.body || (e.gz ? zlib.gunzipSync(e.gz) : Buffer.alloc(0));
  res.writeHead(status, { ...cab, "Content-Length": b.length }); res.end(b);
}

// Cache by immutable snapshot identity; a successful save replaces the object.
// Guarda só o ETag e a versão COMPACTADA (gzip, ~10x menor): o JSON inteiro (dezenas de MB no SC9 grande) era mantido na memória
// enquanto o snapshot existisse — só para responder um GET que o administrador faz de vez em quando.
const snapshotHttpCache = new WeakMap();
async function sendCachedSnapshot(req, res, dados) {
  enxugarCabecalhosJson(res);
  let promessa = snapshotHttpCache.get(dados);
  if (!promessa) {
    promessa = (async () => {
      const guardado = snapshotGzPor.get(dados); // já temos os bytes gzip do armazenamento: nada de stringify/gzip de novo
      if (guardado && guardado.length > 2 && guardado[0] === 0x1f && guardado[1] === 0x8b) return { etag: 'W/"' + crypto.createHash('sha256').update(guardado).digest('hex') + '"', gz: guardado, pequeno: null };
      const body = Buffer.from(JSON.stringify(dados), 'utf8');
      const etag = 'W/"' + crypto.createHash('sha256').update(body).digest('hex') + '"';
      const gz = body.length >= GZIP_MIN_BYTES ? await gzipAsync(body, { level: 6 }).catch(() => null) : null;
      return { etag, gz, pequeno: gz ? null : body };
    })();
    snapshotHttpCache.set(dados, promessa);
    promessa.catch(() => snapshotHttpCache.delete(dados));
  }
  const cached = await promessa;
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-cache', 'Vary': 'Accept-Encoding', ETag: cached.etag };
  if (String(req.headers['if-none-match'] || '').split(',').map(s => s.trim()).some(tag => tag === cached.etag || tag === '*')) {
    res.writeHead(304, headers);return res.end();
  }
  let body = cached.pequeno;
  if (cached.gz && aceitaGzip(req)) { body = cached.gz; headers['Content-Encoding'] = 'gzip'; }
  else if (!body) body = Buffer.from(JSON.stringify(dados), 'utf8'); // cliente sem gzip (raro): refaz na hora, sem guardar
  if (res.writableEnded || res.destroyed) return;
  res.writeHead(200, { ...headers, 'Content-Length': body.length });
  res.end(body);
}

// index.html e bundle.js: antes saíam inteiros (384 KB o bundle), sem compressão e com
// "no-store", a CADA abertura de página. Agora: comprimidos uma vez só (guardados em
// memória), com ETag — se o arquivo não mudou, o navegador recebe um "304 não mudou"
// de poucos bytes em vez do arquivo de novo. Continua sempre atualizado: depois de um
// deploy o ETag muda e todo mundo recebe o bundle novo na próxima abertura.
const estaticoCache = new Map(); // nome -> { mtimeMs, size, buf, gz, etag }
function carregarEstatico(name, cb) {
  const arquivo = path.join(PUBLIC_DIR, name);
  fs.stat(arquivo, (errStat, st) => {
    if (errStat) return cb(errStat);
    const c = estaticoCache.get(name);
    if (c && c.mtimeMs === st.mtimeMs && c.size === st.size) return cb(null, c);
    fs.readFile(arquivo, (err, buf) => {
      if (err) return cb(err);
      zlib.gzip(buf, { level: 9 }, (errGz, gz) => {
        const novo = { mtimeMs: st.mtimeMs, size: st.size, buf, gz: errGz || gz.length >= buf.length ? null : gz, br: null, etag: `"${crypto.createHash("sha1").update(buf).digest("hex").slice(0, 20)}"` };
        // brotli (15-20% menor que o gzip) só para o que o app abre sempre; as bibliotecas pesadas (vendor-*) ficam em gzip
        if (buf.length > 4096 && buf.length < 700000 && !name.startsWith("vendor-")) {
          return zlib.brotliCompress(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }, (errBr, br) => {
            if (!errBr && br.length < (novo.gz ? novo.gz.length : buf.length)) novo.br = br;
            estaticoCache.set(name, novo);
            cb(null, novo);
          });
        }
        estaticoCache.set(name, novo);
        cb(null, novo);
      });
    });
  });
}

SERVABLE.add("ui-workspaces.js");
SERVABLE.add("receiving-control.js");
SERVABLE.add("receiving-ui.js");
SERVABLE.add("operation-retem.js");
SERVABLE.add("conferencia-de-lotes.html");
SERVABLE.add("retem-inventory.js");
SERVABLE.add("retem-document-storage.js");
SERVABLE.add("operation-transferencia.js");
SERVABLE.add("transferencia-de-lotes.html");
SERVABLE.add("transferencia-inventory.js");
SERVABLE.add("transferencia-document-storage.js");
SERVABLE.add("operational-documents-ui.js");
SERVABLE.add("export-workbook.js");
SERVABLE.add("gaveta-core.js");
SERVABLE.add("gaveta-ui.js");
SERVABLE.add("consolidado.js");
SERVABLE.add("consolidado-ui.js");
SERVABLE.add("consolidado-xlsx.js");
SERVABLE.add("relatorio-geral-xlsx.js");
SERVABLE.add("atraso-historico-xlsx.js");
SERVABLE.add("atraso-historico-ui.js");
SERVABLE.add("recuperar-historico.html");
SERVABLE.add("pedidos-fixados.js");
SERVABLE.add("ocorrencias.js");
SERVABLE.add("ocorrencias-ui.js");
SERVABLE.add("central.css");
SERVABLE.add("central-ui.js");
SERVABLE.add("vendedoras.html");
SERVABLE.add("vendedoras.js");
SERVABLE.add("prioridades.html");
SERVABLE.add("prioridades.js");
SERVABLE.add("fechamento-dia.html");
SERVABLE.add("fechamento-dia-ui.js");
SERVABLE.add("expedicao.html");
SERVABLE.add("expedicao-ui.js");
SERVABLE.add("expedicao.css");
SERVABLE.add("expedicao-xlsx.js");
SERVABLE.add("expedicao-lista.js");
SERVABLE.add("transportadoras.js");
SERVABLE.add("volume-padrao.js");
SERVABLE.add("recebimento-expedicao-frame.js");
SERVABLE.add("historico-atraso.html");
SERVABLE.add("historico-atraso.js");
SERVABLE.add("atraso-painel.js");
SERVABLE.add("atraso-painel-ui.js");
SERVABLE.add("vendor-exceljs.js");
SERVABLE.add("vendor-jszip.js");
SERVABLE.add("vendor-zxing.js");
SERVABLE.add("vendor-html2pdf.js");
SERVABLE.add("gaveta.css");
SERVABLE.add("indicador-i09.js");
SERVABLE.add("indicador-i09-ui.js");
SERVABLE.add("solicitacoes-ui.js");
SERVABLE.add("solicitacoes-comum.js");
SERVABLE.add("solicitacoes-vend.js");
SERVABLE.add("armazens-ui.js");
SERVABLE.add("bloqueados.js");
SERVABLE.add("bloqueados-ui.js");
SERVABLE.add("painel-extras-ui.js");
SERVABLE.add("vendedoras-inicio.js");
SERVABLE.add("vendedoras-auto.js");
SERVABLE.add("solicitacoes.css");
SERVABLE.add("vendedoras-video.js");
SERVABLE.add("gestao-core.js");
SERVABLE.add("gestao-ui.js");
SERVABLE.add("conferencia-erros.html");
SERVABLE.add("erros-core.js");
SERVABLE.add("erros-ui.js");
SERVABLE.add("erros.css");
SERVABLE.add("distribuicao.html");
SERVABLE.add("distribuicao-ui.js");
SERVABLE.add("distribuicao-core.js");
SERVABLE.add("distribuicao.css");
SERVABLE.add("whatsapp-bot.html");
SERVABLE.add("whatsapp-bot-ui.js");
SERVABLE.add("whatsapp-bot.css");
SERVABLE.add("acessos-qualidade-ui.js");
SERVABLE.add("desempenho-ui.js");
SERVABLE.add("abas-extras.js");
SERVABLE.add("abas-extras.css");
SERVABLE.add("despacho-avisos.js");
SERVABLE.add("pedido.html");
SERVABLE.add("pedido-ui.js");
SERVABLE.add("pedido-barcode.js");
SERVABLE.add("pedido.css");

function serveStatic(req, res, urlPath) {
  // qualquer coisa fora da lista (inclusive rotas de navegação tipo /alguma-coisa)
  // cai no index.html — é o comportamento normal de uma SPA
  const pedido = urlPath === "/" ? "index.html" : urlPath.replace(/^\//, "");
  const name = SERVABLE.has(pedido) ? pedido : "index.html";
  carregarEstatico(name, (err, e) => {
    if (err) { res.writeHead(404); return res.end("não encontrado"); }
    const cabecalhos = { "Content-Type": MIME[path.extname(name)] || "application/octet-stream", "Cache-Control": "no-cache", "ETag": e.etag, "Vary": "Accept-Encoding" };
    if (name === "vendedoras.html" || name === "prioridades.html" || name === "fechamento-dia.html" || name === "expedicao.html" || name === "conferencia-erros.html" || name === "distribuicao.html" || name === "pedido.html" || name === "whatsapp-bot.html") {
      // páginas sem React e sem scripts de terceiros: só o próprio servidor
      cabecalhos["Content-Security-Policy"] = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
      cabecalhos["Referrer-Policy"] = "no-referrer"; cabecalhos["X-Content-Type-Options"] = "nosniff"; cabecalhos["X-Robots-Tag"] = "noindex, nofollow";
    }
    // o vídeo "como usar" (pasta videos/, ver videos-servidor.js) só toca na página das vendedoras
    if (name === "vendedoras.html") cabecalhos["Content-Security-Policy"] += "; media-src 'self'";
    if (name === "expedicao.html" || name === "conferencia-erros.html" || name === "pedido.html") {
      // o Painel da Expedição (aba Recebimento Expedição) e a aba Conferência de erros (Operação) abrem DENTRO do SC9, numa moldura da mesma origem: só 'self', nada externo. A Distribuição continua na página própria (não é embutida)
      if (!FRAMING_OK) cabecalhos["X-Frame-Options"] = "SAMEORIGIN";
      cabecalhos["Content-Security-Policy"] = cabecalhos["Content-Security-Policy"].replace("frame-ancestors 'none'", "frame-ancestors 'self'");
      cabecalhos["Content-Security-Policy-Report-Only"] = cabecalhos["Content-Security-Policy"]; // o relatório global dizia frame-ancestors 'none' e acusava violação a cada abertura embutida
    }
    if (name === "conferencia-de-lotes.html" || name === "transferencia-de-lotes.html") {
      // essas duas páginas abrem DENTRO do SC9 (moldura da mesma origem): o X-Frame-Options DENY global as bloqueava ("recusou a se conectar")
      if (!FRAMING_OK) cabecalhos["X-Frame-Options"] = "SAMEORIGIN";
      cabecalhos["Content-Security-Policy"] = "sandbox allow-scripts allow-downloads allow-forms; form-action 'none'; frame-ancestors 'self'; default-src 'none'; script-src 'unsafe-inline' 'self' https://cdn.sheetjs.com; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com";
    }
    if (String(req.headers["if-none-match"] || "").split(",").map((x) => x.trim()).includes(e.etag)) {
      // o 304 também leva o CSP/X-Frame-Options da página: sem isso valiam os globais (frame-ancestors 'none') e a moldura da Transferência/Retem era bloqueada na 2ª abertura
      const { "Content-Type": _tipo, ...cab304 } = cabecalhos;
      res.writeHead(304, cab304);
      return res.end();
    }
    if (e.br && /\bbr\b/i.test(String(req.headers["accept-encoding"] || ""))) { res.writeHead(200, { ...cabecalhos, "Content-Encoding": "br", "Content-Length": e.br.length }); return res.end(e.br); }
    if (e.gz && aceitaGzip(req)) { res.writeHead(200, { ...cabecalhos, "Content-Encoding": "gzip", "Content-Length": e.gz.length }); return res.end(e.gz); }
    res.writeHead(200, { ...cabecalhos, "Content-Length": e.buf.length });
    res.end(e.buf);
  });
}

// ---------------------------------------------------------------------------
// SAÍDA PARA EXPEDIÇÃO: o conferente BIPA o número do pedido; o servidor devolve
// as informações completas do pedido e, no mesmo passo, registra ele como
// "na expedição". Tudo acontece numa fila única no servidor, então 4 pessoas
// bipando ao mesmo tempo não se atropelam, e o mesmo pedido nunca entra 2 vezes
// sem querer (o 2º recebe "já bipado por Fulano às hh:mm").
// ---------------------------------------------------------------------------
const INDICE_OBJ = "pedidos-indice.json";
const DASHBOARD_OBJ = "dashboard-live.json";      // cache leve, recalculado sob demanda — não é mais a fonte de verdade
const DASHBOARD_ORDERS_OBJ = "dashboard-orders.json"; // só os pedidos do Cambuci (fonte de verdade pro dashboard)
const DASHBOARD_HIST_OBJ = "dashboard-historico.json"; // {dias: {"AAAA-MM-DD": {pedidosHoje, pecasHoje, atualizacoes}}}
const DASHBOARD_ORDERS_TAMBORE_OBJ = "dashboard-orders-tambore.json"; // idem, só do Tamboré (Monitor ao vivo separado)
const DASHBOARD_HIST_TAMBORE_OBJ = "dashboard-historico-tambore.json";
const DASH_ARMAZENS = { Cambuci: { orders: DASHBOARD_ORDERS_OBJ, hist: DASHBOARD_HIST_OBJ }, Tambore: { orders: DASHBOARD_ORDERS_TAMBORE_OBJ, hist: DASHBOARD_HIST_TAMBORE_OBJ } };
// lidos o tempo todo pelo Monitor ao vivo / pedidos fixados e só consultados (nunca alterados por quem lê): ver objLoadLeitura
for (const n of [DASHBOARD_ORDERS_OBJ, DASHBOARD_ORDERS_TAMBORE_OBJ, "atraso-saidas.json", "pedidos-fixados.json", "portal-estoque.json", "portal-estoque-tambore.json"]) objLeituraNomes.add(n);
const MonitorKpis = () => require("./monitor-kpis-core.js");
const dashArm = (a) => (a === "Tambore" ? "Tambore" : "Cambuci");
const armSemAcento = (a) => String(a || "").normalize("NFD").replace(/[\u0300-\u036f]/g, ""); // "Tamboré" e "Tambore" são o mesmo armazém
const META_FATURAMENTO_OBJ = "meta-faturamento.json"; // {valor, mes: "AAAA-MM", atualizadoEm, atualizadoPor}
// Alteração do TIPO 2 — na separação, ANTES da conferência (não existe NF
// ainda, não precisa de pedido de complemento, é só troca de lote/item). Fica
// numa estrutura própria, nada a ver com os bipes da Saída p/ Expedição —
// o pedido nem chegou lá ainda nesse ponto do processo.
const ALTERACAO_SEPARACAO_OBJ = "alteracoes-separacao.json"; // { registros: [...] }
const MOTIVOS_ALTERACAO = ["Peça não encontrada", "Erro sistêmico", "Lote vencido/bloqueado", "Divergência de estoque", "Outro"];
let alteracaoSeparacaoCache = null;
async function alteracaoSeparacaoCarregar() {
  if (alteracaoSeparacaoCache) return alteracaoSeparacaoCache;
  const dados = await objLoad(ALTERACAO_SEPARACAO_OBJ);
  if (dados && !Array.isArray(dados.registros)) throw new Error("Histórico de separação inválido");
  alteracaoSeparacaoCache = { registros: dados?.registros || [] };
  return alteracaoSeparacaoCache;
}
async function alteracaoSeparacaoSalvar(dados) { await objSave(ALTERACAO_SEPARACAO_OBJ, dados); alteracaoSeparacaoCache = dados; }

// Cadastro de Lotes (SB8) — o arquivo SB8 (pesado, pode ter todo o histórico
// desde a implantação) é processado só no navegador e NUNCA chega aqui. Só
// fica salvo um lembrete pequeno por achado (lote duplicado ou validade
// vencida) — uma nota/status que a pessoa deixa pra lembrar o que já tratou,
// já que o arquivo gigante não fica guardado entre uma sessão e outra.
const CADASTRO_LEMBRETES_OBJ = "cadastro-lembretes.json"; // { lembretes: [...] }
let cadastroLembretesCache = null;
async function cadastroLembretesCarregar() {
  if (cadastroLembretesCache) return cadastroLembretesCache;
  const d = await objLoad(CADASTRO_LEMBRETES_OBJ);
  cadastroLembretesCache = { lembretes: Array.isArray(d && d.lembretes) ? d.lembretes : [] };
  return cadastroLembretesCache;
}
async function cadastroLembretesSalvar(dados) { await objSave(CADASTRO_LEMBRETES_OBJ, dados); cadastroLembretesCache = dados; }

// Achados do Cadastro SB8 (duplicidade/validade/vencimento) persistidos até a
// pessoa apagar — o arquivo SB8 em si nunca é salvo, só o resultado já
// identificado. Cada achado também guarda um pequeno histórico de saldo por
// produto (snapshot a cada vez que o arquivo é recarregado), pra responder
// "esse lote tinha saldo e zerou — saiu do produto certo?".
const CADASTRO_ACHADOS_OBJ = "cadastro-achados.json"; // { achados: [...] }
const HISTORICO_SALDO_MAX = 60; // snapshots guardados por achado (uns 2 meses se recarregar 1x/dia)
const STOCK_OBJ = 'cadastro-sb8-atual.json';
const stockUploads = new Map();
const RECEIVING_OBJ='controle-recebimentos.json',receivingUploads=new Map();
let receivingCache,receivingResultCache;
async function receivingLoad(){return receivingCache===undefined?(receivingCache=(await objLoad(RECEIVING_OBJ))||{revision:null,entries:[],sd3:{rows:[],coverage:[]}}):receivingCache;}
async function receivingSave(data){
  if(SB_URL&&SB_KEY)await objSave(RECEIVING_OBJ,data);
  else{fs.mkdirSync(LOCAL_DIR,{recursive:true});const temporary=path.join(LOCAL_DIR,RECEIVING_OBJ+'.'+crypto.randomUUID()+'.tmp');try{fs.writeFileSync(temporary,JSON.stringify(data),'utf8');fs.renameSync(temporary,path.join(LOCAL_DIR,RECEIVING_OBJ));}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}}
  receivingCache=data;
}
let stockPositionCache,stockGeneration=0;
const stockBackupName=name=>/^cadastro-saldos-backup-[0-9a-f-]{36}\.json$/.test(String(name||''));
async function stockBackupsList(){
  if(SB_URL&&SB_KEY){
    const response=await fetch(`${SB_URL.replace(/\/$/,'')}/storage/v1/object/list/${SB_BUCKET}`,{method:'POST',headers:{Authorization:`Bearer ${SB_KEY}`,apikey:SB_KEY,'Content-Type':'application/json'},body:JSON.stringify({prefix:'',search:'cadastro-saldos-backup-',limit:100,offset:0,sortBy:{column:'created_at',order:'desc'}})});
    if(!response.ok)throw Error('Não foi possível consultar os backups do SB8.');
    return (await response.json()).filter(item=>stockBackupName(item.name)).map(item=>({name:item.name,savedAt:item.created_at}));
  }
  if(!fs.existsSync(LOCAL_DIR))return [];
  return fs.readdirSync(LOCAL_DIR).filter(stockBackupName).map(name=>({name,savedAt:fs.statSync(path.join(LOCAL_DIR,name)).mtime.toISOString()})).sort((a,b)=>b.savedAt.localeCompare(a.savedAt)).slice(0,100);
}
function stockBackupPosition(backup){
  if(!backup||!Object.hasOwn(backup,'position'))throw Error('Backup inválido ou não encontrado.');
  if(backup.position===null)return {rows:null};
  if(backup.position?.rows===null)return backup.position;
  if(!backup.position||!Array.isArray(backup.position.rows))throw Error('Posição do backup inválida.');
  backup.position.rows.forEach(Stock.normalize);
  return backup.position;
}
async function stockPositionLoad(){if(stockPositionCache===undefined){const generation=stockGeneration,data=(await objLoad(STOCK_OBJ))||{rows:null,updatedAt:null};if(generation===stockGeneration)stockPositionCache=data;}return stockPositionCache;}
async function stockPositionSave(position){
  if(SB_URL&&SB_KEY)return objSave(STOCK_OBJ,position);
  fs.mkdirSync(LOCAL_DIR,{recursive:true});const temporary=path.join(LOCAL_DIR,STOCK_OBJ+'.'+crypto.randomUUID()+'.tmp');
  try{fs.writeFileSync(temporary,JSON.stringify(position),'utf8');fs.renameSync(temporary,path.join(LOCAL_DIR,STOCK_OBJ));}finally{if(fs.existsSync(temporary))fs.unlinkSync(temporary);}
}
let cadastroAchadosCache = null, cadastroAchadosLoading = null;
async function cadastroAchadosCarregar() {
  if (cadastroAchadosCache) return cadastroAchadosCache;
  // Notes and findings load together: share the storage read and normalization.
  if (!cadastroAchadosLoading) cadastroAchadosLoading = (async () => {
    const d = await objLoad(CADASTRO_ACHADOS_OBJ);
    if (!cadastroAchadosCache) cadastroAchadosCache = { achados: Inventory.canonicalizeFindings(Array.isArray(d && d.achados) ? d.achados : []) };
    return cadastroAchadosCache;
  })().finally(() => { cadastroAchadosLoading = null; });
  return cadastroAchadosLoading;
}
async function cadastroAchadosSalvar(dados) { await objSave(CADASTRO_ACHADOS_OBJ, dados); cadastroAchadosCache = dados; }
// ---------------------------------------------------------------------------
// ANÁLISE DE GAVETA — o administrador carrega SB8, SB1 e ZZ2; quem tem o perfil
// "gaveta" confere cada gaveta (endereço do ZZ2) no celular ou tablet.
//  - o SB8 do dia vale 24h: passou disso sem atualizar, ele é apagado e some;
//  - ZZ2 e SB1 (endereços e descrições) ficam até serem substituídos;
//  - as análises feitas NUNCA são apagadas: é o histórico do que já foi conferido.
// ---------------------------------------------------------------------------
const GAVETA_OBJ = { sb8: "gaveta-sb8.json", zz2: "gaveta-zz2.json", sb1: "gaveta-sb1.json", analises: "gaveta-analises.json" };
const gavetaCache = { sb8: undefined, zz2: undefined, sb1: undefined, analises: undefined, ctx: null, ctxKey: "" };
async function gavetaObj(kind) {
  if (gavetaCache[kind] === undefined) gavetaCache[kind] = (await objLoad(GAVETA_OBJ[kind])) || null;
  return gavetaCache[kind];
}
async function gavetaSb8() {
  const base = await gavetaObj("sb8");
  if (base && Gaveta.baseState(base).expirada) {
    try { await objDelete(GAVETA_OBJ.sb8); gavetaCache.sb8 = null; } catch (e) { console.error("Falha ao apagar o SB8 vencido da gaveta:", e); }
    return null;
  }
  return base;
}
async function gavetaContexto() {
  const [sb8, zz2, sb1] = [await gavetaSb8(), await gavetaObj("zz2"), await gavetaObj("sb1")];
  const key = [sb8?.updatedAt, zz2?.updatedAt, sb1?.updatedAt].join("|");
  if (!gavetaCache.ctx || gavetaCache.ctxKey !== key) {
    gavetaCache.ctx = Gaveta.makeContext(zz2?.rows || [], sb1?.map || {}, sb8?.rows || []);
    gavetaCache.ctxKey = key;
  }
  return { ctx: gavetaCache.ctx, sb8, zz2, sb1 };
}
const gavetaMeta = (obj, extra = {}) => obj ? { updatedAt: obj.updatedAt, nome: obj.nome || "", por: obj.por || "", ...extra } : null;
const VALOR_GERAL_OBJ = "valor-faturado-geral.json"; // valor faturado do mês, TODOS os armazéns (não só Cambuci)
// armazéns reconhecidos pra essa conta geral — o mesmo conjunto que o painel
// já usa (ES nunca entra em lugar nenhum, nem chega a existir como opção).
const ARMAZENS_GERAL = new Set(["Cambuci", "Tambore", "DF", "RJ", "BH", "CE"]);
// mês corrente no fuso de São Paulo, no formato "AAAA-MM"
const mesSP = (d = new Date()) => diaSP(d).slice(0, 7);

async function metaFaturamentoCarregar() {
  try { return (await objLoad(META_FATURAMENTO_OBJ)) || { valor: null, mes: null }; }
  catch { return { valor: null, mes: null }; }
}
async function metaFaturamentoSalvar(valor, usuario, mes) {
  const registro = { valor, mes: mes || mesSP(), atualizadoEm: new Date().toISOString(), atualizadoPor: usuario };
  await objSave(META_FATURAMENTO_OBJ, registro);
  return registro;
}

async function valorGeralCarregar() {
  try { return await objLoad(VALOR_GERAL_OBJ); } catch { return null; }
}

async function dashboardHistCarregar(arm) {
  // quem lê aqui logo GRAVA: se a leitura falhar o erro sobe (antes virava {} e os 14 dias de tendência eram regravados só com hoje)
  const d = await objLoadParaGravar(DASH_ARMAZENS[dashArm(arm)].hist);
  return d && d.dias ? d.dias : {};
}
// Atualiza os NÚMEROS do dia (pedidosHoje/pecasHoje/pecasExpedidasHoje) com o
// que acabou de ser calculado. Roda a cada consulta ao dashboard — é assim
// que a produtividade do dia fica sempre atual sem depender de subir o SC9 de
// novo. NÃO mexe no contador de sincronizações (isso é outra coisa, ver
// dashboardRegistrarSincronizacao).
async function dashboardHistAtualizar(dash, arm) {
  const calcular = (dias) => {
    const hoje = diaSP();
    const antes = dias[hoje], atualizacoes = (antes && antes.atualizacoes) || 0;
    dias[hoje] = { pedidosHoje: dash.pedidosHoje, pecasHoje: dash.pecasHoje, pecasExpedidasHoje: dash.pecasExpedidasHoje, atualizacoes, ultimaEm: dash.atualizadoEm };
    // acumulado por hora (peças e pedidos de separadas/conferidas/expedidas): só hoje e ontem guardam (~0,5 KB cada); é o que permite "ontem até a mesma hora" mesmo quando a leitura do portal já não traz os pedidos de ontem
    if (dash._kpiAc) dias[hoje].k = MonitorKpis().paraHistorico(dash._kpiAc);
    const chaves = Object.keys(dias).sort();
    let podou = chaves.length > 14;
    for (const k of chaves.slice(0, Math.max(0, chaves.length - 14))) delete dias[k];
    const ontemK = diaAnterior(hoje, 1);
    for (const k of Object.keys(dias)) if (dias[k].k && k !== hoje && k !== ontemK) { const { k: _descartado, ...resto } = dias[k]; dias[k] = resto; podou = true; } // não mexe no objeto compartilhado em memória: troca por cópia sem o "k"
    // só grava quando algum número do dia mudou (ou a cada 5 min, para "ultimaEm" não ficar velha): antes cada consulta ao painel
    // (a cada 4-6 s, por tela aberta) regravava o arquivo inteiro só para atualizar a hora
    const igual = antes && antes.k && antes.pedidosHoje === dash.pedidosHoje && antes.pecasHoje === dash.pecasHoje && antes.pecasExpedidasHoje === dash.pecasExpedidasHoje;
    if (igual && !podou && antes.ultimaEm && Date.parse(dash.atualizadoEm) - Date.parse(antes.ultimaEm) < 5 * 60 * 1000) { dias[hoje] = antes; return { dias, gravar: false }; }
    return { dias, gravar: true };
  };
  // 1ª passada na cópia em memória (sem ir ao Supabase): na maioria das consultas nada mudou e não há o que gravar. Só quem VAI gravar confere no armazenamento.
  const lido = await objLoad(DASH_ARMAZENS[dashArm(arm)].hist).catch(() => null);
  if (lido && lido.dias) { const r = calcular({ ...lido.dias }); if (!r.gravar) return r.dias; }
  const r = calcular(await dashboardHistCarregar(arm));
  if (r.gravar) await objSave(DASH_ARMAZENS[dashArm(arm)].hist, { dias: r.dias });
  return r.dias;
}
// Essa sim conta "quantas vezes sincronizamos o SC9 hoje" — chamada só no
// /api/save, nunca no recálculo automático do dashboard.
async function dashboardRegistrarSincronizacao(arm) {
  const dias = await dashboardHistCarregar(arm);
  const hoje = diaSP();
  const atual = dias[hoje] || { pedidosHoje: 0, pecasHoje: 0, pecasExpedidasHoje: 0 };
  dias[hoje] = { ...atual, atualizacoes: (atual.atualizacoes || 0) + 1 };
  await objSave(DASH_ARMAZENS[dashArm(arm)].hist, { dias });
}
const TRANSP_NOMES = { "2": "Brasil", "4": "Retira 01", "5": "Retira 02", "6": "Retira 03", "7": "Retira 04", "10057": "Emergência", "10023": "São Paulo", "10085": "TCS" };
// Nome da transportadora (código, nome solto ou "RETIRA 2" -> "Retira 02"): a regra e a ordem ficam em transportadoras.js (carregado só quando alguém usa, como o Exp);
// se o arquivo não estiver junto, cai na tabela acima e o código desconhecido vira "Transportadora N" (sem zeros à esquerda). tests/transportadoras.test.cjs confere que as tabelas não divergem.
let transpMod = null;
const Transportadoras = { nome: (v) => {
  try { return (transpMod || (transpMod = require("./transportadoras.js"))).nome(v); } catch (e) {
    if (!e || e.code !== "MODULE_NOT_FOUND") throw e;
    const c = String(v == null ? "" : v).trim().replace(/\.0+$/, "").replace(/^0+(?=\d)/, "");
    const leg = /^c[oó]d(?:igo)?\.?\s*:?\s*0*(\d+)$/i.exec(c), n = leg ? leg[1] : c; // "Código 000007" (índice antigo) também vira o nome
    return !n || n === "0" ? "" : TRANSP_NOMES[n] || (/^\d+$/.test(n) ? `Transportadora ${n}` : c);
  }
},
// LEITURA/renderização: cópia do registro guardado (Recebimento ou Saída) com a transportadora em NOME, em todo lugar onde ela aparece (info, saiuEntrega, trocas, impressões).
// Dado antigo guardado com o código ("5", "005", "10085", "5.0", "Código 5") continua como está no arquivo: só a resposta/impressão sai com o nome. Nunca regrava.
entrada: (e) => {
  try { return (transpMod || (transpMod = require("./transportadoras.js"))).entradaComNome(e); } catch (err) {
    if (!err || err.code !== "MODULE_NOT_FOUND") throw err;
    return e;
  }
},
info: (i) => (i && typeof i === "object" && i.transportadora ? { ...i, transportadora: Transportadoras.nome(i.transportadora) || i.transportadora } : i),
};
const DESFAZER_MS = Number(process.env.SAIDA_DESFAZER_MS) || 5 * 60 * 1000;
const SAIDA_RETENCAO_DIAS = Number(process.env.SAIDA_RETENCAO_DIAS) || 30; // passou disso: o administrador exporta e apaga
const SAIDA_AVISO_DIAS = 5; // o administrador é avisado quando faltam até 5 dias pra completar 30
// SLA do galpão: quantas horas um pedido pode ficar esperando pra separar, e depois pra conferir,
// antes de contar como estourado no dashboard. Ajustável por variável de ambiente sem precisar mexer no código.
const SLA_SEPARAR_H = Number(process.env.SLA_SEPARAR_HORAS) || 4;
const SLA_CONFERIR_H = Number(process.env.SLA_CONFERIR_HORAS) || 2;
const SLA_EXPEDICAO_H = Number(process.env.SLA_EXPEDICAO_HORAS) || 1;
const SLA_FATURAR_H = Number(process.env.SLA_FATURAR_HORAS) || 3;

// Só o que o conferente precisa pra conferir o bipe. Pedidos/itens completos do SC9
// continuam só com o administrador.
// MESMA normalização usada ao bipar (remove tudo que não é dígito e zeros à
// esquerda) — assim, um pedido do SC9 guardado com zero à esquerda como texto
// ("0099999") ou com espaço bate certinho com o que o leitor bipa.
function montarIndicePedidos(p) {
  const nomes = new Map((p.itemNames || []).map(([k, v]) => [String(k), String(v)]));
  const sc5 = new Map((p.sc5PorPedido || []).map(([k, v]) => [normalizarPedido(k), String(v).replace(/\.0$/, "")]).filter(([k]) => k));
  // agrupa por produto+lote (não só produto) — um pedido pode ter o mesmo
  // item vindo de lotes diferentes (atendimento parcial), e pra travar a
  // alteração "com nota" pelo lote de verdade, precisa saber QUAL lote tem
  // QUAL quantidade, não só o total do produto somado.
  const itensPorPed = new Map(), fimConf = new Map();
  for (const it of p.items || []) {
    const k = normalizarPedido(it.pedido);
    if (!k) continue;
    if (!itensPorPed.has(k)) itensPorPed.set(k, new Map());
    const m = itensPorPed.get(k);
    const lote = it.lote ? String(it.lote).trim() : "";
    const chave = String(it.produto) + "|" + lote;
    if (!m.has(chave)) m.set(chave, { produto: String(it.produto), lote, qt: 0 });
    m.get(chave).qt += Math.max(0, Number(it.qt) || 0);
    if (it.confEnd && (!fimConf.has(k) || it.confEnd > fimConf.get(k))) fimConf.set(k, it.confEnd);
  }
  const pedidos = {}, usados = new Set();
  const limpo = (v) => (v === null || v === undefined || String(v).trim() === "0" ? "" : String(v).trim());
  let semChaveValida = 0;
  for (const o of p.orders || []) {
    const k = normalizarPedido(o.pedido);
    if (!k) { semChaveValida++; continue; } // pedido sem número reconhecível (não deveria acontecer, mas não trava o índice)
    const itens = Array.from((itensPorPed.get(k) || new Map()).values());
    itens.forEach((i) => usados.add(i.produto));
    const cod = sc5.get(k);
    pedidos[k] = {
      a: o.armazem, c: limpo(o.nome), cc: limpo(o.cliente), dt: o.dt || null, l: o.itens || itens.length, q: o.qt || 0,
      cf: limpo(o.conferente), sp: limpo(o.separador), fc: fimConf.get(k) || null, nf: limpo(o.nf),
      tr: cod ? Transportadoras.nome(cod) : Transportadoras.nome(limpo(o.transportadora)), it: itens, // sempre o NOME (código fora da tabela vira "Transportadora N")
    };
  }
  const nomesUsados = {};
  for (const pr of usados) if (nomes.has(pr)) nomesUsados[pr] = nomes.get(pr);
  if (semChaveValida) console.warn(`Índice de pedidos: ${semChaveValida} pedido(s) do SC9 com código não reconhecível, ficaram fora do índice.`);
  return { savedAt: p.savedAt, pedidos, nomes: nomesUsados, totalOrders: (p.orders || []).length };
}
// Dashboard ao vivo: só contadores e agregados (por armazém, por transportadora,
// por hora, pedidos parados). NUNCA leva nome de separador/conferente — é isso
// que todo mundo com o perfil "geral" enxerga, sem virar ranking de pessoas.
// As 6 etapas são construídas só com dado que o SC9 realmente entrega (nunca
// inventado): liberação, fim de separação, fim de conferência, NF, o próprio
// bipe da Saída p/ Expedição (que é o "entrou na expedição, aguardando
// faturar" que o usuário descreveu) e a confirmação na aba Entrega.
// Hoje o dashboard ao vivo olha SÓ o Cambuci — é onde a separação/conferência/
// expedição acontece de fato; as filiais ficam de fora daqui por enquanto.
const ETAPA_ORDEM = ["a_separar", "em_separacao", "a_conferir", "aguardando_expedicao", "aguardando_faturamento", "aguardando_coleta", "expedido"];
const ETAPA_LABEL = {
  a_separar: "A separar", em_separacao: "Em separação", a_conferir: "A conferir", aguardando_expedicao: "Conferido, aguardando ir p/ expedição",
  aguardando_faturamento: "Na expedição, aguardando faturar", aguardando_coleta: "Faturado, aguardando coleta", expedido: "Expedido",
};

function classificarEtapa(o, bipadoEm) {
  if (o.portal) { // leitura do portal: etapa pelos marcos explícitos
    if (o.portalEtapa === "aguardando_expedicao" && bipadoEm) return "aguardando_faturamento";
    return o.portalEtapa;
  }
  // a Entrega (ou NF confirmada, nas filiais) é a confirmação DEFINITIVA de
  // que saiu — vale mesmo sem ter passado pelo bipe do app (pedido antigo, de
  // antes dessa função existir, ou bipado por outra pessoa/sistema).
  if (o.status === "Enviado") return "expedido";
  if (!o.pickEnd) return o.pickStart ? "em_separacao" : "a_separar";
  if (!o.confEnd) return "a_conferir";
  // ter Nota Fiscal já PROVA que passou pela expedição e foi faturado — não dá
  // pra faturar sem isso. Não pode depender só do bipe do app pra reconhecer
  // isso, senão todo pedido de ANTES da função de bipar existir (ou faturado
  // sem passar pelo app) fica preso pra sempre em "aguardando expedição",
  // mesmo já tendo NF há semanas.
  if (o.nf) return "aguardando_coleta";
  if (!bipadoEm) return "aguardando_expedicao";
  return "aguardando_faturamento"; // bipado, ainda sem NF
}

// Mesma conta de valorFaturadoHoje/valorFaturadoTotal de montarDashboardLive (a base importada completa), sem classificar etapas, listas nem SLA.
function valorFaturadoDaBase(p) {
  const hojeStr = diaSP();
  let valorFaturadoHoje = 0, valorFaturadoTotal = 0, pedidosComValor = 0;
  const valoresPorNF = new Map((p.valoresPorNF || []).map(([k, v]) => [String(k), v]));
  const faturamentoPorNF = new Map((p.faturamentoPorNF || []).map(([k, v]) => [String(k), v]));
  for (const o of p.orders || []) {
    if (!o.nf && !o.portalNfEm) continue;
    const v = valoresPorNF.get(String(o.nf));
    const valor = v ? (v.fatura ?? v.mercad) : null;
    if (typeof valor === "number" && !isNaN(valor)) {
      valorFaturadoTotal += valor; pedidosComValor++;
      const emissao = faturamentoPorNF.get(String(o.nf));
      if (emissao && diaSP(new Date(emissao)) === hojeStr) valorFaturadoHoje += valor;
    }
  }
  return { valorFaturadoHoje: pedidosComValor > 0 ? valorFaturadoHoje : null, valorFaturadoTotal: pedidosComValor > 0 ? valorFaturadoTotal : null };
}
function montarDashboardLive(p, bipadosHoje, arm) {
  const agora = Date.now();
  const hojeStr = diaSP();
  // KPIs de topo (Separadas/Conferidas/Expedidas, funil, ritmo por hora): acumulados NESTE mesmo laço, em horário de SP (ver monitor-kpis-core.js)
  const MK = require("./monitor-kpis-core.js"), kpiAc = MK.criar(hojeStr, agora);
  const porTransp = {}, porHora = {}, porHoraPecas = {}, porHoraLiberados = {}, porHoraExpedidos = {};
  const porTurno = { manha: { pedidos: 0, pecas: 0 }, tarde: { pedidos: 0, pecas: 0 }, noite: { pedidos: 0, pecas: 0 } };
  const porEtapa = {}; for (const e of ETAPA_ORDEM) porEtapa[e] = 0;
  // ATENÇÃO: totalPedidos é o histórico BRUTO do que veio no SC9 (pode incluir
  // semanas de pedidos já concluídos há muito tempo) — nunca mostrar isso como
  // "pedidos de hoje". O que importa pra operação são os três de baixo:
  //   emProcesso        = ainda não expedido, de QUALQUER dia (a fila real de trabalho)
  //   liberadosHoje     = chegaram hoje (novos, independente de já terem andado ou não)
  //   pendenciasAntigas = ainda não expedido E liberado ANTES de hoje (fila acumulada)
  //   concluidosHoje    = terminaram (conferência ou expedição) hoje
  let totalPedidos = 0, emProcesso = 0, liberadosHoje = 0, pendenciasAntigas = 0, concluidosHoje = 0;
  let semNf = 0, atrasados = 0, pecasHoje = 0, pedidosHoje = 0, pecasExpedidasHoje = 0;
  let valorFaturadoHoje = 0, valorFaturadoTotal = 0, pedidosComValor = 0;
  const sc5 = new Map((p.sc5PorPedido || []).map(([k, v]) => [String(k), String(v).replace(/\.0$/, "")]));
  // valor e data de emissão de cada Nota Fiscal, vindos da aba SF2 do SC9 —
  // sem isso (arquivo sem SF2), o valor simplesmente fica de fora, sem inventar nada.
  const valoresPorNF = new Map((p.valoresPorNF || []).map(([k, v]) => [String(k), v]));
  const faturamentoPorNF = new Map((p.faturamentoPorNF || []).map(([k, v]) => [String(k), v]));
  const paradosSeparar = [], paradosConferir = [], paradosExpedicao = [], paradosFaturamento = [];
  const listaAtrasados = [];
  const slaSepEstourado = [], slaConfEstourado = [], slaExpEstourado = [], slaFatEstourado = [];
  const turnoDe = (h) => (h < 6 ? "noite" : h < 14 ? "manha" : h < 22 ? "tarde" : "noite");
  const ordersCambuci = p.orders || []; // já vem só com o armazém pedido (filtrado na hora de salvar)
  const novoTransp = () => ({ total: 0, liberadosHoje: 0, aSeparar: 0, emSeparacaoOuConferencia: 0, aguardandoFaturamento: 0, aguardandoColeta: 0, expedidoHoje: 0, atrasados: 0, pecasPendentes: 0, pecasExpedidas: 0, etapas: {} });
  for (const o of ordersCambuci) {
    totalPedidos++;
    const bipe = o.portalExpedidoEm || (bipadosHoje ? (bipadosHoje.get(o.pedido) || bipadosHoje.get(String(o.pedido).replace(/^0+(?=\d)/, "")) || null) : null);
    const etapa = classificarEtapa(o, bipe);
    const cod = sc5.get(String(o.pedido));
    const tr = Transportadoras.nome(cod || o.transportadora) || "Sem transportadora definida";
    const cliente = o.nome || "";
    const dtLib = o.dt ? new Date(o.dt) : null;
    const ehDeHoje = dtLib && diaSP(dtLib) === hojeStr;
    const naoExpedido = etapa !== "expedido";
    if (naoExpedido) { emProcesso++; if (!ehDeHoje) pendenciasAntigas++; }
    if (ehDeHoje) liberadosHoje++;
    porEtapa[etapa]++;
    {
      const qtK = o.qt || 0;
      if (o.pickEnd) MK.marcar(kpiAc, MK.SEPARADAS, o.pickEnd, qtK);
      if (o.confEnd) MK.marcar(kpiAc, MK.CONFERIDAS, o.confEnd, qtK);
      let expMs = NaN;
      if (etapa === "expedido" && bipe) { expMs = typeof bipe === "number" ? bipe : Date.parse(bipe); MK.marcar(kpiAc, MK.EXPEDIDAS, expMs, qtK); }
      MK.funil(kpiAc, etapa, qtK, expMs >= kpiAc.iniHoje && expMs < kpiAc.fimHoje);
    }
    if (o.dtLiberacaoHora) { const hl = new Date(o.dtLiberacaoHora); if (diaSP(hl) === hojeStr) porHoraLiberados[hl.getHours()] = (porHoraLiberados[hl.getHours()] || 0) + 1; }
    if (etapa === "expedido" && bipe) { const he = new Date(bipe); if (diaSP(he) === hojeStr) { porHoraExpedidos[he.getHours()] = (porHoraExpedidos[he.getHours()] || 0) + 1; concluidosHoje++; } }
    if (etapa === "a_separar" && o.dtLiberacaoHora) {
      const ms = agora - new Date(o.dtLiberacaoHora).getTime();
      paradosSeparar.push(ms);
      if (ms > SLA_SEPARAR_H * 3600000) slaSepEstourado.push({ pedido: o.pedido, cliente, transportadora: tr, horasParado: r1(ms), liberadoEm: o.dtLiberacaoHora, etapa });
    } else if (etapa === "em_separacao" && o.pickStart) {
      const ms = agora - new Date(o.pickStart).getTime();
      paradosSeparar.push(ms);
      if (ms > SLA_SEPARAR_H * 3600000) slaSepEstourado.push({ pedido: o.pedido, cliente, transportadora: tr, horasParado: r1(ms), liberadoEm: o.pickStart, etapa });
    } else if (etapa === "a_conferir" && o.pickEnd) {
      const ms = agora - new Date(o.pickEnd).getTime();
      paradosConferir.push(ms);
      if (ms > SLA_CONFERIR_H * 3600000) slaConfEstourado.push({ pedido: o.pedido, cliente, transportadora: tr, horasParado: r1(ms), separadoEm: o.pickEnd, etapa });
    } else if (etapa === "aguardando_expedicao" && o.confEnd) {
      const ms = agora - new Date(o.confEnd).getTime();
      paradosExpedicao.push(ms);
      if (ms > SLA_EXPEDICAO_H * 3600000) slaExpEstourado.push({ pedido: o.pedido, cliente, transportadora: tr, horasParado: r1(ms), conferidoEm: o.confEnd, etapa });
    } else if (etapa === "aguardando_faturamento" && bipe) {
      // "espera" desde que ENTROU na expedição (bipe) — o SC9 não diz quando a
      // NF foi emitida, só SE ela existe; então isso mede "tempo na fila de
      // faturamento", não a duração do faturamento em si.
      const ms = agora - new Date(bipe).getTime();
      paradosFaturamento.push(ms);
      if (ms > SLA_FATURAR_H * 3600000) slaFatEstourado.push({ pedido: o.pedido, cliente, transportadora: tr, horasParado: r1(ms), entrouExpedicaoEm: bipe, etapa });
    }
    if (!o.nf && !o.portalNfEm) semNf++;
    else {
      const v = valoresPorNF.get(String(o.nf));
      const valor = v ? (v.fatura ?? v.mercad) : null;
      if (typeof valor === "number" && !isNaN(valor)) {
        valorFaturadoTotal += valor; pedidosComValor++;
        const emissao = faturamentoPorNF.get(String(o.nf));
        if (emissao && diaSP(new Date(emissao)) === hojeStr) valorFaturadoHoje += valor;
      }
    }
    const estaAtrasado = o.status === "Atrasado" && naoExpedido;
    if (estaAtrasado) {
      atrasados++;
      // esse é o "atrasado" que já vinha do próprio SC9 (regra de NF/Entrega/corte),
      // diferente do "estourou o tempo na etapa" acima — critério diferente, então
      // precisa da sua PRÓPRIA lista, senão o número do KPI nunca bate com o que
      // aparece na tela de "pedidos parados"/Modo TV.
      const idadeMs = o.dt ? agora - new Date(o.dt).getTime() : null;
      listaAtrasados.push({ pedido: o.pedido, cliente, transportadora: tr, horasParado: idadeMs !== null ? r1(idadeMs) : null, etapa, atrasoSC9: true });
    }
    porTransp[tr] = porTransp[tr] || novoTransp();
    const pt = porTransp[tr];
    pt.total++;
    pt.etapas[etapa] = (pt.etapas[etapa] || 0) + 1;
    if (ehDeHoje) pt.liberadosHoje++;
    if (estaAtrasado) pt.atrasados++;
    if (etapa === "a_separar") pt.aSeparar++;
    else if (etapa === "em_separacao" || etapa === "a_conferir") pt.emSeparacaoOuConferencia++;
    else if (etapa === "aguardando_expedicao" || etapa === "aguardando_faturamento") pt.aguardandoFaturamento++;
    else if (etapa === "aguardando_coleta") pt.aguardandoColeta++;
    if (naoExpedido) pt.pecasPendentes += o.qt || 0;
    if (etapa === "expedido" && bipe && diaSP(new Date(bipe)) === hojeStr) { pt.expedidoHoje++; pt.pecasExpedidas += o.qt || 0; }
    if (o.confEnd) {
      const h = new Date(o.confEnd);
      if (diaSP(h) === hojeStr) {
        const hh = h.getHours(), pc = o.qt || 0;
        porHora[hh] = (porHora[hh] || 0) + 1; porHoraPecas[hh] = (porHoraPecas[hh] || 0) + pc;
        pecasHoje += pc; pedidosHoje++;
        const t = porTurno[turnoDe(hh)]; t.pedidos++; t.pecas += pc;
      }
    }
    if (etapa === "expedido" && bipe && diaSP(new Date(bipe)) === hojeStr) pecasExpedidasHoje += o.qt || 0;
  }
  const maiorEspera = (arr) => (arr.length ? Math.max(...arr) : null);
  const medianaEspera = (arr) => { if (!arr.length) return null; const s = [...arr].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const ordenaPior = (arr) => arr.sort((a, b) => b.horasParado - a.horasParado).slice(0, 30);
  const rankingEtapas = [
    { etapa: "a_separar", label: ETAPA_LABEL.a_separar, medioMs: medianaEspera(paradosSeparar), pedidos: porEtapa.a_separar + porEtapa.em_separacao },
    { etapa: "a_conferir", label: ETAPA_LABEL.a_conferir, medioMs: medianaEspera(paradosConferir), pedidos: porEtapa.a_conferir },
    { etapa: "aguardando_expedicao", label: ETAPA_LABEL.aguardando_expedicao, medioMs: medianaEspera(paradosExpedicao), pedidos: porEtapa.aguardando_expedicao },
    { etapa: "aguardando_faturamento", label: ETAPA_LABEL.aguardando_faturamento, medioMs: medianaEspera(paradosFaturamento), pedidos: porEtapa.aguardando_faturamento },
  ].filter((x) => x.medioMs !== null).sort((a, b) => b.medioMs - a.medioMs);
  // transportadoras ordenadas por prioridade operacional: quem tem mais atraso primeiro, depois maior fila pendente
  const transpOrdenado = Object.entries(porTransp)
    .map(([nome, v]) => ({ nome, ...v, pendentes: v.total - (v.etapas.expedido || 0) }))
    .sort((a, b) => b.atrasados - a.atrasados || b.pendentes - a.pendentes);
  const dashLive = {
    savedAt: p.savedAt, atualizadoEm: new Date().toISOString(), armazem: dashArm(arm), topItens: p.topItens || [],
    totalPedidos, emProcesso, liberadosHoje, pendenciasAntigas, concluidosHoje,
    porEtapa, etapaOrdem: ETAPA_ORDEM, etapaLabel: ETAPA_LABEL,
    semNf, atrasados, pecasHoje, pedidosHoje, pecasExpedidasHoje,
    valorFaturadoHoje: pedidosComValor > 0 ? valorFaturadoHoje : null, valorFaturadoTotal: pedidosComValor > 0 ? valorFaturadoTotal : null,
    kpis: MK.resultado(kpiAc, null),
    porTransp: transpOrdenado, porHora, porHoraPecas, porHoraLiberados, porHoraExpedidos, porTurno,
    maiorEsperaSeparar: maiorEspera(paradosSeparar), maiorEsperaConferir: maiorEspera(paradosConferir),
    maiorEsperaExpedicao: maiorEspera(paradosExpedicao), maiorEsperaFaturamento: maiorEspera(paradosFaturamento),
    rankingEtapas,
    sla: {
      separarHoras: SLA_SEPARAR_H, conferirHoras: SLA_CONFERIR_H, expedicaoHoras: SLA_EXPEDICAO_H, faturarHoras: SLA_FATURAR_H,
      separarEstourado: slaSepEstourado.length, conferirEstourado: slaConfEstourado.length, expedicaoEstourado: slaExpEstourado.length, faturarEstourado: slaFatEstourado.length,
      listaSeparar: ordenaPior(slaSepEstourado), listaConferir: ordenaPior(slaConfEstourado), listaExpedicao: ordenaPior(slaExpEstourado), listaFaturar: ordenaPior(slaFatEstourado),
      listaAtrasados: ordenaPior(listaAtrasados),
    },
  };
  Object.defineProperty(dashLive, "_kpiAc", { value: kpiAc, enumerable: false }); // acumulador: não vai no JSON; calcularDashboardAoVivo completa o "ontem" com o histórico
  return dashLive;
}
function r1(ms) { return Math.round(ms / 3600000 * 10) / 10; }

let dashboardCache = null; // cache legado de dashboardCarregar
// BEGIN MONITOR CACHE
// Cache curto por armazém; chamadas concorrentes compartilham uma promessa.
// Invalidação impede que um cálculo anterior à nova coleta volte ao cache.
function createMonitorCache({ ttlMs = 15000, now = Date.now } = {}) {
  const states = new Map();
  function state(key) {
    if (!states.has(key)) states.set(key, { generation: 0, value: undefined, at: 0, pending: null });
    return states.get(key);
  }
  function invalidate(key) {
    const s = state(key);
    s.generation++;
    s.value = undefined;
    s.at = 0;
  }
  async function get(key, compute) {
    const s = state(key);
    if (s.value !== undefined && now() - s.at < ttlMs) return s.value;
    if (s.pending) {
      const { generation, promise } = s.pending;
      // Não iniciar outro cálculo pesado enquanto um anterior roda.
      if (generation !== s.generation) {
        await promise.catch(() => {});
        return get(key, compute);
      }
      return promise;
    }
    const generation = s.generation;
    const promise = Promise.resolve().then(compute).then(value => {
      if (s.generation === generation) { s.value = value; s.at = now(); }
      return value;
    }).finally(() => {
      if (s.pending?.promise === promise) s.pending = null;
    });
    s.pending = { generation, promise };
    return promise; // a leitura já iniciada pode terminar, mas nunca repovoa o cache invalidado.
  }
  return { get, invalidate };
}
// END MONITOR CACHE
const liveMonitorCache = createMonitorCache();
function invalidarMonitor(arm) { liveMonitorCache.invalidate(dashArm(arm)); }
let dashboardOrdersCache = null, dashboardOrdersCacheTb = null;
const dashboardOrdersGeneration = { Cambuci: 0, Tambore: 0 };
async function dashboardOrdersCarregar(arm) {
  const local = dashArm(arm), tb = local === "Tambore";
  const generation = dashboardOrdersGeneration[local];
  const c = tb ? dashboardOrdersCacheTb : dashboardOrdersCache;
  // a base só muda no /api/save (que zera este cache); reler e reparsear o JSON grande a cada 5 s por poll enchia a memória (OOM no plano de 512 MB)
  if (c && Date.now() - c.at < SNAPSHOT_TTL_MS) return c.data;
  let novo;
  try { novo = { at: Date.now(), data: await objLoadLeitura(DASH_ARMAZENS[dashArm(arm)].orders) }; } // objeto parseado compartilhado (só leitura)
  catch (e) { if (c) return c.data; throw e; }
  if (generation === dashboardOrdersGeneration[local]) { if (tb) dashboardOrdersCacheTb = novo; else dashboardOrdersCache = novo; }
  return novo.data;
}
// Monta o dashboard NA HORA, cruzando o último SC9 salvo com os bipes de HOJE
// (lidos ao vivo — não um retrato do momento do save). Cacheado por poucos
// segundos só pra não bater no storage a cada poll de cada usuário; qualquer
// bipe novo aparece pra todo mundo em, no máximo, esses poucos segundos —
// sem precisar subir um SC9 de novo.
async function dashboardAoVivo(armIn) {
  const arm = dashArm(armIn);
  return liveMonitorCache.get(arm, () => calcularDashboardAoVivo(arm));
}
async function calcularDashboardAoVivo(arm) {
  const importada = await dashboardOrdersCarregar(arm);
  // Cambuci: se o coletor do portal estiver ativo, a leitura do portal alimenta o Monitor (o resto do SC9 continua da base importada)
  const pi = portalIntegration(); // Cambuci (01/01) e Tamboré (03/01): cada um com a sua leitura do portal
  const portal = pi ? await pi.read(arm) : null;
  const base = portal ? pi.merge(importada, portal.snapshot) : importada;
  if (!base) return null;
  let bipadosHoje = new Map();
  try {
    // "bipadosHoje" é o nome histórico, mas pra CLASSIFICAR a etapa certo, um
    // pedido bipado há dias/semanas continua contando como "já foi pra
    // expedição" — só as métricas de HOJE (concluidosHoje, porHoraExpedidos)
    // é que filtram por data depois, dentro de montarDashboardLive.
    bipadosHoje = (await saidaIndices()).bipes; // compartilhado (só leitura) entre os dois armazéns e as telas
  } catch { /* segue sem cruzar, só com o que o SC9 já mostra */ }
  const dash = montarDashboardLive(base, bipadosHoje, arm);
  if (portal) {
    dash.portalIntegration = portal.status;
    if (portal.snapshot) {
      dash.atualizadoEm = portal.snapshot.lidoEm;
      // faturamento e produtos continuam pertencendo à base importada completa
      const financeiro = importada ? valorFaturadoDaBase(importada) : null; // só os dois valores: não monta o painel inteiro de novo
      dash.valorFaturadoHoje = financeiro ? financeiro.valorFaturadoHoje : null;
      dash.valorFaturadoTotal = financeiro ? financeiro.valorFaturadoTotal : null;
    }
  }
  try {
    // leitura do portal desatualizada não mexe no histórico do dia
    const dias = portal && portal.snapshot && portal.status.stale ? await dashboardHistCarregar(arm) : await dashboardHistAtualizar(dash, arm);
    const ontemReg = dias[diaAnterior(diaSP(), 1)] || null;
    if (dash._kpiAc) dash.kpis = MonitorKpis().resultado(dash._kpiAc, ontemReg); // "ontem até a mesma hora": pedidos x acumulado por hora gravado ontem
    dash.historico = semAcumuladoPorHora(dias); // o por-hora já vai em kpis; não repetir no histórico enviado ao navegador
    dash.ontem = ontemReg ? semAcumuladoPorHora({ x: ontemReg }).x : null;
    // mesma coisa, mas em lista ordenada por data — pronta pra virar gráfico
    // de tendência diária, sem o front precisar reordenar chave de objeto.
    dash.tendenciaDiaria = Object.entries(dias).sort(([a], [b]) => a.localeCompare(b))
      .map(([dia, v]) => ({ dia, pedidos: v.pedidosHoje || 0, pecas: v.pecasHoje || 0 }));
  } catch (e) { console.error("Erro ao atualizar o histórico do dashboard:", e); dash.historico = {}; dash.ontem = null; dash.tendenciaDiaria = []; }
  return dash;
}
// cópia rasa do histórico sem o campo "k" (acumulado por hora); sem nenhum "k" devolve o próprio objeto (sem alocar)
function semAcumuladoPorHora(dias) {
  let temK = false; for (const v of Object.values(dias)) if (v && v.k) { temK = true; break; }
  if (!temK) return dias;
  const out = {}; for (const [d, v] of Object.entries(dias)) { if (v && v.k) { const { k: _k, ...resto } = v; out[d] = resto; } else out[d] = v; }
  return out;
}
let indiceCache = null, indiceEtag = null;
// índice de pedidos (quem bipa consulta a cada bipe): o /api/save já o deixa pronto na memória; só é conferido de novo a cada 5 min (condicional)
let indiceGeneration = 0; // muda a cada gravação do índice: leitura que começou antes não pode sobrescrever a cópia mais nova
function indicePor(data) { indiceGeneration++; indiceEtag = null; indiceCache = OBJ_CACHE_ON ? { at: Date.now(), data } : null; }
async function indiceCarregar() {
  if (!OBJ_CACHE_ON) return (await objLoadCondicional(INDICE_OBJ, null)).dado; // OBJ_CACHE=0: sem cópia
  if (indiceCache && Date.now() - indiceCache.at < SNAPSHOT_TTL_MS) return indiceCache.data;
  const geracao = indiceGeneration, etag = indiceCache && indiceEtag;
  try {
    const r = await objLoadCondicional(INDICE_OBJ, etag, Boolean(indiceCache));
    if (geracao !== indiceGeneration) return indiceCache ? indiceCache.data : r.dado; // houve /api/save no meio: vale o índice novo
    if (r.igual && indiceCache) { indiceCache.at = Date.now(); if (r.etag && !indiceEtag) indiceEtag = r.etag; } else { indiceCache = { at: Date.now(), data: r.dado }; indiceEtag = r.etag || null; }
  }
  catch (e) { if (indiceCache) return indiceCache.data; throw e; }
  return indiceCache.data;
}
function infoDoPedido(indice, ped) {
  const r = indice && indice.pedidos ? indice.pedidos[ped] : null;
  if (!r) return null;
  return {
    pedido: ped, armazem: r.a, cliente: r.c, codCliente: r.cc, liberadoEm: r.dt, linhas: r.l, pecas: r.q, conferente: r.cf, separador: r.sp,
    fimConferencia: r.fc, nf: r.nf, transportadora: Transportadoras.nome(r.tr), // índice antigo pode ter o código: sempre o NOME
    itens: (r.it || []).map((i) => ({ produto: i.produto, nome: (indice.nomes && indice.nomes[i.produto]) || "", qt: i.qt, lote: i.lote || "" })),
  };
}
// NÃO inclui "itens" aqui de propósito — isso é guardado em TODO bipe (um
// pedido normal pode ter vários itens, cada um com produto/nome/quantidade),
// e cada bipe REGRAVA o arquivo do dia inteiro. Num dia movimentado, com
// centenas de bipes, isso engordava o arquivo rapidamente e pesava a cada
// gravação. Quem precisa dos itens (a tela de marcar alteração) busca sob
// demanda via /api/pedido-info, só pro pedido específico, na hora que precisa.
const resumoInfo = (i) => (i ? { armazem: i.armazem, cliente: i.cliente, transportadora: Transportadoras.nome(i.transportadora), linhas: i.linhas, pecas: i.pecas, conferente: i.conferente, nf: i.nf, liberadoEm: i.liberadoEm, fimConferencia: i.fimConferencia } : null);
function normalizarPedido(x) {
  const d = String(x === null || x === undefined ? "" : x).replace(/\D/g, "").replace(/^0+/, "");
  return d.length >= 4 && d.length <= 10 ? d : null;
}

// um arquivo por dia (fica pequeno e rápido); o dia é o do Brasil, não o do servidor
// Criar um Intl.DateTimeFormat novo a cada chamada é caro (~60x mais lento que
// reaproveitar) — com milhares de pedidos processados por salvamento, isso
// sozinho já somava segundos e contribuía pros 502 (tempo esgotado no Render).
const FORMATADOR_DIA_SP = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo" });
let diaSPAgora = { seg: 0, v: "" }; // chamado milhares de vezes por minuto sem argumento (hoje): o formatador Intl custa; vale 1 s
const diaSP = (d) => { if (d !== undefined) return FORMATADOR_DIA_SP.format(d); const seg = Math.floor(Date.now() / 1000); if (diaSPAgora.seg !== seg) diaSPAgora = { seg, v: FORMATADOR_DIA_SP.format(new Date()) }; return diaSPAgora.v; };
const diaAnterior = (dia, n) => { const d = new Date(`${dia}T12:00:00-03:00`); d.setUTCDate(d.getUTCDate() - n); return diaSP(d); };
const saidaObj = (dia) => `saida-pv-${dia}.json`;
const saidaCache = new Map();
let saidaVersao = 0; // muda a cada vez que o conteúdo de algum dia muda na memória (leitura, bipe, exclusão): invalida saidaIndices
const saidaLendo = new Map(); // leituras do mesmo dia em andamento: quem chega junto espera a mesma, em vez de baixar de novo
async function saidaCarregar(dia) {
  if (saidaCache.has(dia)) return saidaCache.get(dia);
  if (saidaLendo.has(dia)) return saidaLendo.get(dia);
  const p = (async () => {
    const data = await objLoad(saidaObj(dia));
    if (saidaCache.has(dia)) return saidaCache.get(dia); // uma gravação terminou enquanto esta leitura esperava: vale a gravada
    const v = data && Array.isArray(data.entries) ? data : { dia, versao: 0, entries: [], removidos: [] };
    if (!Array.isArray(v.removidos)) v.removidos = [];
    saidaCache.set(dia, v); saidaVersao++;
    return v;
  })().finally(() => saidaLendo.delete(dia));
  saidaLendo.set(dia, p);
  return p;
}
// um pedido "pendente" é aquele que a reconciliação ainda pode precisar tocar
// (ainda sem info do SC9, ou já tem info mas ainda sem NF — pode ganhar NF a
// qualquer momento). Uma vez com NF, o pedido nunca mais muda.
const entradaPendente = (e) => e.semDadoSC9 || !(e.info && e.info.nf);
// grava numa cópia; só troca a memória DEPOIS de gravar (se falhar, nada fica pela metade)
async function saidaGravar(dia, novo) {
  novo.versao = (novo.versao || 0) + 1;
  await objSave(saidaObj(dia), novo);
  saidaCache.set(dia, novo); saidaVersao++;
  // O cache curto do monitor expira em até 15 s; não recalcular a cada bipe.
  // marca no ÍNDICE COMPARTILHADO (arquivo pequeno) se esse dia ainda tem
  // pendente — é essa marca que deixa a reconciliação pular um dia inteiro
  // SEM BAIXAR NADA do Supabase, em vez de precisar abrir o dia só pra
  // descobrir que já está tudo resolvido.
  try {
    const idx = await saidaIdxCarregar();
    const temPendente = novo.entries.some(entradaPendente);
    // atenção: "undefined" (nunca verificado) e "false" (já resolvido) são
    // ESTADOS DIFERENTES, mesmo os dois sendo "falsy" — por isso a comparação
    // é direta (!==), não via Boolean(), senão a primeira marcação nunca era
    // gravada de verdade e todo dia continuava sendo baixado pra sempre.
    if (idx.pendentes[dia] !== temPendente) {
      const pendentes = { ...idx.pendentes, [dia]: temPendente };
      await saidaIdxSalvar({ ...idx, pendentes });
    }
  } catch (e) { console.error(`Erro ao atualizar o índice de pendentes (dia ${dia}):`, e); }
}

async function objDelete(name) {
  objLeituraCache.delete(name); objUltimaGravacao.delete(name);
  if (SB_URL && SB_KEY) {
    objCacheSoltar(name); objGen.set(name, objGenDe(name) + 1);
    let res;
    try { res = await fetch(objUrl(name), { method: "DELETE", headers: { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY } }); }
    finally { objCacheSoltar(name); objGen.set(name, objGenDe(name) + 1); } // leitura iniciada durante o DELETE pode ter pego o conteúdo antigo: não vira cópia
    if (!res.ok && res.status !== 404 && res.status !== 400) {
      const txt = await res.text().catch(() => "");
      throw new Error(`Supabase Storage (apagar ${name}) falhou (${res.status}): ${txt}`);
    }
    return;
  }
  const file = path.join(LOCAL_DIR, name);
  if (fs.existsSync(file)) fs.unlinkSync(file);
}

// Arquivo com JSON quebrado: guarda uma cópia ".bak" (nada se perde) e libera o nome para recomeçar. Hoje só o registro das cargas (servidor-pesquisa.js) usa.
async function objMoverParaBak(name) {
  if (SB_URL && SB_KEY) {
    const lido = await fetch(objUrl(name) + "?cacheNonce=" + crypto.randomUUID(), { headers: { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY } });
    if (lido.ok) {
      const up = await fetch(objUrl(name + ".bak") + "?upsert=true", { method: "POST", headers: { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY, "Content-Type": "application/json", "x-upsert": "true" }, body: Buffer.from(await lido.arrayBuffer()) });
      if (!up.ok) throw new Error(`Supabase Storage (cópia .bak de ${name}) falhou (${up.status})`);
    }
    return objDelete(name);
  }
  const file = path.join(LOCAL_DIR, name);
  if (fs.existsSync(file)) fs.renameSync(file, file + ".bak");
}

// Índice dos dias que têm bipe guardado (a gente mesmo mantém) + quais já foram EXPORTADOS.
// Regra combinada: passou de 30 dias -> o administrador EXPORTA e só então APAGA. Nada é apagado sozinho,
// e o servidor só apaga um dia que já foi exportado (e que não mudou depois da exportação).
const SAIDA_DIAS_OBJ = "saida-dias.json";
let saidaIdx = null; // { dias: [...], exportados: { "AAAA-MM-DD": { em, por, versao, pedidos } } }
async function saidaIdxCarregar() {
  if (saidaIdx) return saidaIdx;
  const d = await objLoad(SAIDA_DIAS_OBJ);
  saidaIdx = {
    dias: Array.isArray(d && d.dias) ? d.dias.slice() : [],
    exportados: d && d.exportados && typeof d.exportados === "object" ? { ...d.exportados } : {},
    pendentes: d && d.pendentes && typeof d.pendentes === "object" ? { ...d.pendentes } : {},
  };
  return saidaIdx;
}
async function saidaIdxSalvar(novo) { await objSave(SAIDA_DIAS_OBJ, novo); saidaIdx = novo; }
const saidaDiasCarregar = async () => (await saidaIdxCarregar()).dias;
async function saidaDiasAdicionar(dia) {
  const i = await saidaIdxCarregar();
  if (i.dias.includes(dia)) return;
  await saidaIdxSalvar({ ...i, dias: [...i.dias, dia].sort() });
}
// Dois mapas sobre TODOS os dias guardados, montados uma vez por versão do conteúdo (e não a cada consulta do painel / de cada tela):
//   bipes   = pedido (como gravado) -> registradoEm do 1º registro achado (dias do mais antigo ao mais novo; no dia, o mais novo primeiro) — Monitor ao vivo
//   primeiro = pedido normalizado -> MENOR registradoEm — pedidos fixados / atraso
let saidaIndicesCache = null, saidaIndicesEmVoo = null;
async function saidaIndices() {
  const idx = await saidaIdxCarregar(), chave = saidaVersao + "|" + idx.dias.length;
  if (saidaIndicesCache && saidaIndicesCache.chave === chave) return saidaIndicesCache;
  if (saidaIndicesEmVoo && saidaIndicesEmVoo.chave === chave) return saidaIndicesEmVoo.p;
  const p = (async () => {
    const dias = idx.dias.slice(), dados = [];
    for (const dia of dias) dados.push(await saidaCarregar(dia));
    const bipes = new Map(), primeiro = new Map();
    for (const d of dados) for (const e of d.entries) {
      if (!bipes.has(e.pedido)) bipes.set(e.pedido, e.registradoEm);
      const n = normalizarPedido(e && e.pedido);
      if (n && e.registradoEm && (!primeiro.has(n) || e.registradoEm < primeiro.get(n))) primeiro.set(n, e.registradoEm);
    }
    const r = { chave: saidaVersao + "|" + dias.length, bipes, primeiro };
    if (r.chave === chave) saidaIndicesCache = r; // houve bipe no meio: não guarda (a próxima consulta refaz)
    return r;
  })().finally(() => { if (saidaIndicesEmVoo && saidaIndicesEmVoo.chave === chave) saidaIndicesEmVoo = null; });
  saidaIndicesEmVoo = { chave, p };
  return p;
}
const diasRecentesPrimeiro = async (hoje) => [...new Set([hoje, ...[...(await saidaDiasCarregar())].sort().reverse()])];

// exporta (e, se pedido, MARCA como exportado) — o que vai pro Excel é exatamente o que ficou marcado
async function saidaExportar(de, ate, marcar, sess) {
  return comFila("saida", async () => {
    const idx = await saidaIdxCarregar();
    const lista = idx.dias.slice().sort().filter((d) => d >= de && d <= ate);
    const dias = [], exportados = { ...idx.exportados };
    for (const dia of lista) {
      const d = await saidaCarregar(dia);
      dias.push({ dia, entries: d.entries.map(Transportadoras.entrada) }); // o arquivo guardado não muda; a exportação sai com o NOME da transportadora
      if (marcar) exportados[dia] = { em: new Date().toISOString(), por: sess.usuario, versao: d.versao || 0, pedidos: d.entries.length };
    }
    if (marcar && lista.length) await saidaIdxSalvar({ ...idx, exportados });
    return dias;
  });
}
// apaga os dias pedidos — tudo ou nada: se algum não foi exportado (ou mudou depois), não apaga NENHUM
async function saidaApagar(diasPedidos) {
  return comFila("saida", async () => {
    const idx = await saidaIdxCarregar();
    const hoje = diaSP();
    const pendentes = [];
    for (const dia of diasPedidos) {
      if (dia === hoje) { pendentes.push({ dia, motivo: "hoje" }); continue; }
      if (!idx.dias.includes(dia)) { pendentes.push({ dia, motivo: "nao_existe" }); continue; }
      const mk = idx.exportados[dia];
      if (!mk) { pendentes.push({ dia, motivo: "nao_exportado" }); continue; }
      const d = await saidaCarregar(dia);
      if ((d.versao || 0) !== mk.versao) pendentes.push({ dia, motivo: "mudou_depois" });
    }
    if (pendentes.length) return { pendentes };
    let pedidos = 0;
    for (const dia of diasPedidos) {
      pedidos += (await saidaCarregar(dia)).entries.length;
      await objDelete(saidaObj(dia));
      saidaCache.delete(dia); saidaVersao++;
      invalidarMonitor("Cambuci"); invalidarMonitor("Tambore");
    }
    const restantes = idx.dias.filter((d) => !diasPedidos.includes(d));
    const exportados = { ...idx.exportados };
    for (const dia of diasPedidos) delete exportados[dia];
    await saidaIdxSalvar({ dias: restantes, exportados });
    console.log(`Saída: administrador apagou ${diasPedidos.length} dia(s) já exportado(s): ${diasPedidos.join(", ")}`);
    return { apagados: diasPedidos, pedidos };
  });
}

// Quando o administrador sobe um SC9 novo: rever TODOS os bipes guardados com o que o SC9 mostra agora.
// Pedido que "não existia no SC9" e agora existe é resolvido; NF, conferente e fim da conferência
// que apareceram depois também são atualizados. Bipe cujo pedido não está no SC9 novo fica como estava.
async function saidaReconciliar(indice) {
  return comFila("saida", async () => {
    const idx = await saidaIdxCarregar();
    // só baixa do Supabase os dias marcados como pendentes — os já resolvidos
    // (NF emitida) nunca mais mudam, então nem precisam ser abertos de novo.
    // Dia sem marca ainda (`undefined`, de antes dessa otimização existir, ou
    // recém criado) é tratado como pendente por segurança — só até a primeira
    // verificação, que já deixa ele marcado certinho daí pra frente.
    const paraChecar = idx.dias.filter((dia) => idx.pendentes[dia] !== false);
    let resolvidos = 0, atualizados = 0;
    for (const dia of paraChecar) {
      const atual = await saidaCarregar(dia);
      const novo = JSON.parse(JSON.stringify(atual));
      let mudou = false;
      for (const e of novo.entries) {
        if (!entradaPendente(e)) continue; // já resolvido, não muda mais
        const info = infoDoPedido(indice, e.pedido);
        if (!info) continue;
        const resumo = resumoInfo(info);
        if (JSON.stringify(resumo) === JSON.stringify(e.info)) continue;
        if (e.semDadoSC9) { e.semDadoSC9 = false; e.resolvidoEm = new Date().toISOString(); resolvidos++; } else atualizados++;
        e.info = resumo; e.infoAtualizadaEm = indice.savedAt || null; mudou = true;
      }
      // só grava se mudou algo de verdade, OU se esse dia acabou de ficar 100%
      // resolvido agora (pra marcar como tal e nunca mais precisar baixá-lo) —
      // nunca grava (nem sobe a versão) à toa, senão atrapalha a regra de
      // "só apaga o que já foi exportado e não mudou depois".
      const aindaPendente = novo.entries.some(entradaPendente);
      if (mudou || (idx.pendentes[dia] !== false && !aindaPendente)) await saidaGravar(dia, novo);
    }
    return { resolvidos, atualizados };
  });
}


// ---------------------------------------------------------------------------
// Recebimento na expedição: a expedição BIPA o pedido que "desceu" do estoque.
// Cada bipe é conferido com a aba "Saída p/ Expedição" (o que o estoque disse que
// desceu). Também guarda volumes, o motivo de um pedido não sair hoje e, quando
// o usuário de despacho sobe a planilha de Entrega do SC9, quais saíram de fato.
// Guardado por dia (igual à Saída); a leitura de rotina vem da memória, sem
// baixar nada do Supabase a cada atualização da tela.
// ---------------------------------------------------------------------------
const RECEB_DIAS_DUP = 3;      // um pedido já recebido nesses últimos dias não entra de novo
const RECEB_DIAS_ENTREGA = 10; // a planilha de Entrega confirma recebimentos desses últimos dias
// Só o BIPE cria entrada no Recebimento (bipe do recebimento no início e coleta/saída). A planilha de Entrega carregada na base é CONTROLE do SC9:
// ela continua completando o que já foi bipado (nota, transportadora, volume vindo da base, saiu/data de entrega), mas NÃO introduz pedido no Recebimento.
// ENTREGA_ALIMENTA_RECEBIMENTO=1 (variável de ambiente) volta ao comportamento antigo: a Entrega também CRIA entradas (origem "entrega") ao carregar o SC9 e no botão "Trazer da planilha de Entrega". Padrão: desligado.
const entregaFlag = (v) => /^(1|true|sim|on|ligado)$/i.test(String(v === undefined || v === null ? "" : v).trim());
const ENTREGA_ALIMENTA_RECEBIMENTO = entregaFlag(process.env.ENTREGA_ALIMENTA_RECEBIMENTO);
// Entradas que a importação ANTIGA já criou (origem "entrega") ficam gravadas (nada é apagado), mas somem da leitura do Recebimento. RECEB_MOSTRAR_IMPORTADOS=1 as mostra de novo; com ENTREGA_ALIMENTA_RECEBIMENTO ligado elas também aparecem.
const RECEB_MOSTRAR_IMPORTADOS = entregaFlag(process.env.RECEB_MOSTRAR_IMPORTADOS);
const recebMostraImportados = () => ENTREGA_ALIMENTA_RECEBIMENTO || RECEB_MOSTRAR_IMPORTADOS;
const recebImportada = (e) => Boolean(e) && e.origem === "entrega";
const recebVisiveis = (entries) => (recebMostraImportados() || !Array.isArray(entries) ? entries : entries.filter((e) => !recebImportada(e))); // SÓ para leitura: quem grava de volta usa a lista completa
const RECEB_MOTIVOS = ["Sem transportadora/coleta hoje", "Aguardando liberação ou pagamento do cliente", "Pedido incompleto (falta item)", "Alteração de pedido pendente", "Problema de endereço ou cadastro", "Cliente pediu para segurar", "Pedido cancelado ou retirado", "Outro"];
const RECEB_PESQ_DIAS = 30;      // a pesquisa olha até 30 dias para trás
const RECEB_PESQ_MAX = 200;      // máximo de recebimentos devolvidos de uma vez
const RECEB_PESQ_MAX_SC9 = 40;   // máximo de "ainda não chegou / só no SC9"
const semAcento = (s) => String(s === null || s === undefined ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
// palavras da busca (sem acento, minúsculas); número solto com menos de 3 dígitos é ignorado (casaria com tudo)
const recebPalavras = (q) => semAcento(q).split(/[\s,;]+/).filter((p) => p && !(/^\d+$/.test(p) && p.length < 3)).slice(0, 6);
const recebPalheiro = (pedido, info, quem) => semAcento([pedido, info && info.nf, info && info.cliente, info && info.codCliente, info && info.transportadora, quem].filter((x) => x !== null && x !== undefined).join(" "));
const recebObj = (dia) => `recebimento-exp-${dia}.json`;
const recebCache = new Map();
const recebLendo = new Map(); // leituras do mesmo dia em andamento (painel + lista + exportação juntos não repetem a leitura)
async function recebCarregar(dia) {
  if (recebCache.has(dia)) return recebCache.get(dia);
  if (recebLendo.has(dia)) return recebLendo.get(dia);
  const p = (async () => {
    const data = await objLoad(recebObj(dia));
    if (recebCache.has(dia)) return recebCache.get(dia); // uma gravação terminou enquanto esta leitura esperava: vale a gravada, não a lida
    const v = data && Array.isArray(data.entries) ? data : { dia, versao: 0, entries: [], removidos: [] };
    if (!Array.isArray(v.removidos)) v.removidos = [];
    recebCache.set(dia, v);
    return v;
  })().finally(() => recebLendo.delete(dia));
  recebLendo.set(dia, p);
  return p;
}
async function recebGravar(dia, novo) {
  novo.versao = (novo.versao || 0) + 1;
  await objSave(recebObj(dia), novo);
  recebCache.set(dia, novo);
}
// Configuração do recebimento (compartilhada): depois de quantas horas um pedido que "desceu" e não chegou vira alerta
const RECEB_CONFIG_OBJ = "recebimento-config.json";
const RECEB_ALERTA_PADRAO_H = 2;
let recebConfig = null;
async function recebConfigCarregar() {
  if (recebConfig) return recebConfig;
  let d = null, leu = true; try { d = await objLoad(RECEB_CONFIG_OBJ); } catch { leu = false; /* usa o padrão, mas não guarda: tenta ler de novo na próxima */ }
  const h = d && Number.isFinite(Number(d.alertaHoras)) ? Number(d.alertaHoras) : RECEB_ALERTA_PADRAO_H;
  const cfg = { alertaHoras: h, por: (d && d.por) || null, em: (d && d.em) || null };
  if (leu) recebConfig = cfg;
  return cfg;
}
const RECEB_ENTREGAS_OBJ = "recebimento-entregas.json";
let recebEntregas = null;
async function recebEntregasCarregar() {
  if (recebEntregas) return recebEntregas;
  const d = await objLoad(RECEB_ENTREGAS_OBJ);
  recebEntregas = { uploads: Array.isArray(d && d.uploads) ? d.uploads : [], bases: Array.isArray(d && d.bases) ? d.bases : [] }; // bases: quantos pedidos a Entrega tinha em cada SC9 carregado
  return recebEntregas;
}
const recebDiasJanela = (hoje, n) => Array.from({ length: n }, (_, i) => diaAnterior(hoje, i));
// pedido -> { entry, dia } entre as saídas dos últimos dias (a mais nova vale)
async function saidaMapaRecente(hoje, n) {
  const mapa = new Map(); const versoes = [];
  for (const dia of recebDiasJanela(hoje, n)) {
    const d = await saidaCarregar(dia);
    versoes.push(d.versao || 0);
    for (const e of d.entries) if (!mapa.has(e.pedido)) mapa.set(e.pedido, { entry: e, dia });
  }
  return { mapa, versoes };
}
const descerResumo = (achado) => (achado
  ? { status: "ok", saidaEm: achado.entry.registradoEm, saidaPor: achado.entry.registradoPorNome || achado.entry.registradoPorUsuario, saidaDia: achado.dia, emAlteracao: Boolean(achado.entry.alteracao && achado.entry.alteracao.status === "pendente") }
  : { status: "sem_saida" });
// Quem pode o quê na expedição (ver expedicao-vinculo.acessoDe): recebimento = bipar + planilha; despacho = planilha + importar da Entrega; exp_bipar / exp_planilha / exp_pod; administrador = tudo.
// Fica aqui (e não no módulo) porque o módulo é carregado só na primeira vez que alguém usa a expedição.
function expAcesso(sess) {
  const admin = sess.role === "admin", p = sess.perfis || [], tem = (x) => p.includes(x);
  return {
    admin,
    bipar: admin || tem("recebimento") || tem("exp_bipar"),
    planilha: admin || tem("recebimento") || tem("despacho") || tem("exp_planilha"),
    pod: admin || tem("exp_pod"),
    importar: admin || tem("despacho"),
  };
}
// Modos: padrão = bipar (escrita do bipe); leitura = bipar|planilha|pod; planilha = ver/escrever a planilha; pod = conferir entregas; despacho = importar da Entrega.
async function exigirRecebimento(req, res, { despacho = false, leitura = false, planilha = false, pod = false } = {}) {
  const sess = await getSession(req);
  if (!sess) { sendJson(res, 401, { error: "não autenticado" }); return null; }
  if (sess.role !== "admin" && sess.role !== "operador") { sendJson(res, 403, { error: "seu acesso não permite isso" }); return null; }
  const a = expAcesso(sess);
  const pode = a.admin || (despacho ? a.importar : pod ? a.pod : planilha ? a.planilha : leitura ? (a.bipar || a.planilha || a.pod) : a.bipar);
  if (!pode) { sendJson(res, 403, { error: despacho ? "só o usuário de despacho pode confirmar a saída com a planilha de Entrega" : "seu acesso não permite isso" }); return null; }
  return sess;
}
// Quem só tem "exp_bipar" não lê a planilha nem o POD: vê só o que ele mesmo bipou e sem os campos internos.
const expSoBipar = (a) => !a.admin && !a.planilha && !a.pod;
const EXP_CAMPOS_INTERNOS = ["pod", "podHistorico", "observacoes", "trocas", "transportadoraSaiu", "impressoes", "rastreio", "transportadoraOriginal", "trocada"];
const expSemInternos = (e) => { if (!e || typeof e !== "object") return e; const r = { ...e }; for (const k of EXP_CAMPOS_INTERNOS) delete r[k]; return r; };

// ---------------------------------------------------------------------------
// Vínculo Entrega <-> Recebimento <-> Saída (painel da expedição). A lógica de casar/classificar fica em expedicao-vinculo.js (pura);
// aqui ficam só a leitura dos caches, as filas de gravação e as rotas. Leitura de rotina = memória (recebCarregar/saidaCarregar,
// último SC9 e índice que o próprio servidor guarda ao salvar) — nada de baixar tudo do Supabase a cada chamada.
// ---------------------------------------------------------------------------
let expMod = null; // carregado só na primeira vez que alguém usa (a lógica pura fica em expedicao-vinculo.js)
const Exp = new Proxy({}, { get: (_, k) => (expMod || (expMod = require("./expedicao-vinculo.js")))[k] });
const expDisponivel = () => { try { return Boolean(Exp.DIAS_DUP); } catch (e) { if (e && e.code === "MODULE_NOT_FOUND") return false; throw e; } };
const EXP_DEPOIS = 5;                       // dias depois do período em que ainda se procura o recebimento de um pedido que desceu
const EXP_CACHE_MEM_MS = 10 * 60 * 1000;    // o SC9/índice em memória vale até 10 min sem reler do armazenamento (o save atualiza na hora)
const EXP_SAIDA_ANTES = 10;                 // a saída do estoque pode ser dias antes do recebimento
const EXP_RASTREIO_DIAS = 366;
async function expEmLotes(itens, n, fn) { const r = []; for (let i = 0; i < itens.length; i += n) r.push(...await Promise.all(itens.slice(i, i + n).map(fn))); return r; }
async function expIndice() {
  if (indiceCache && indiceCache.data && Date.now() - indiceCache.at < EXP_CACHE_MEM_MS) return indiceCache.data;
  return indiceCarregar();
}
async function expSnapshot() {
  if (snapshotCache && snapshotCache.data && Date.now() - snapshotCache.at < EXP_CACHE_MEM_MS) return snapshotCache.data;
  return loadSnapshot();
}
const expPorSnapshot = new WeakMap();
const expEntregaDe = (snap) => { let c = expPorSnapshot.get(snap); if (!c) { c = { entrega: Exp.normalizarEntrega(snap.entregaInfo), indice: null }; expPorSnapshot.set(snap, c); } return c; };
const expIndiceDoSnapshot = (snap) => { const c = expEntregaDe(snap); if (!c.indice) c.indice = montarIndicePedidos(snap); return c.indice; };
// versão leve (sem a lista de itens) do que o índice sabe de um pedido
function expInfoLeve(indice, ped) {
  const r = indice && indice.pedidos ? indice.pedidos[ped] : null;
  return r ? { armazem: r.a, cliente: r.c, transportadora: Transportadoras.nome(r.tr), linhas: r.l, pecas: r.q, conferente: r.cf, nf: r.nf, liberadoEm: r.dt, fimConferencia: r.fc } : null;
}
let expAtrasoCache = null;
async function expAtrasoSaidas() { // 1ª saída de cada pedido guardada pelo histórico de atraso (cobre dias já exportados/apagados da Saída); só leitura
  if (expAtrasoCache && Date.now() - expAtrasoCache.at < 60000) return expAtrasoCache.mapa;
  let mapa = new Map();
  try { const d = await objLoad("atraso-saidas.json"); mapa = new Map(Object.entries((d && d.pedidos) || {})); } catch { /* sem o cache, só vale a Saída guardada */ }
  expAtrasoCache = { at: Date.now(), mapa };
  return mapa;
}
async function expRecebDias(de, ate, { todos = false } = {}) { // todos: lista COMPLETA (inclui as importadas antigas, escondidas na leitura); só para quem vai gravar de volta
  const dias = Exp.diasEntre(de, ate);
  const lista = await expEmLotes(dias, 8, (d) => recebCarregar(d));
  const porDia = {}, removidosPorDia = {}, versoes = [];
  dias.forEach((d, i) => { porDia[d] = todos ? lista[i].entries : recebVisiveis(lista[i].entries); removidosPorDia[d] = lista[i].removidos || []; versoes.push(d.slice(5) + ":" + (lista[i].versao || 0)); });
  return { porDia, removidosPorDia, versoes };
}
async function expSaidasJanela(de, ate, hoje) {
  const dias = [...new Set([...(await saidaDiasCarregar()), hoje])].filter((d) => d >= de && d <= ate).sort();
  const lista = await expEmLotes(dias, 8, (d) => saidaCarregar(d));
  const porDia = {}, versoes = [];
  dias.forEach((d, i) => { porDia[d] = lista[i].entries; versoes.push(d.slice(5) + ":" + (lista[i].versao || 0)); });
  return { porDia, versoes };
}
const expMemo = new Map();
// registros do período (uma linha por pedido/situação). Guardado por poucos segundos enquanto nada mudou (mesmas versões, mesmo SC9).
async function expRegistros(de, ate) {
  const hoje = diaSP();
  const recebFim = Exp.addDias(ate, EXP_DEPOIS) > hoje ? hoje : Exp.addDias(ate, EXP_DEPOIS);
  const receb = await expRecebDias(Exp.addDias(de, -RECEB_DIAS_ENTREGA), recebFim < ate ? ate : recebFim);
  const saida = await expSaidasJanela(Exp.addDias(de, -EXP_SAIDA_ANTES), ate, hoje);
  let snap = null; try { snap = await expSnapshot(); } catch { /* sem SC9: só Saída e Recebimento */ }
  let indice = null; try { indice = await expIndice(); } catch { /* sem índice */ }
  const atraso = await expAtrasoSaidas();
  const entregaI = snap ? expEntregaDe(snap) : { entrega: new Map() };
  const sig = [hoje, receb.versoes.join(","), saida.versoes.join(","), snap ? snap.savedAt : "", indice ? indice.savedAt : "", atraso.size].join("|");
  const chave = de + "|" + ate, c = expMemo.get(chave);
  if (c && c.sig === sig && Date.now() - c.at < 30000) return c.r;
  const m = Exp.montarRegistros({ de, ate, hoje, agora: new Date(), recebPorDia: receb.porDia, saidaPorDia: saida.porDia, entrega: entregaI.entrega, resolver: (p) => expInfoLeve(indice, p), fallbackSaida: atraso });
  const r = { m, hoje, snap, pedidosNaEntrega: snap && Array.isArray(snap.entregaInfo) ? entregaI.entrega.size : null, baseEntregaEm: snap ? snap.savedAt || null : null };
  expMemo.set(chave, { sig, at: Date.now(), r });
  if (expMemo.size > 12) expMemo.delete(expMemo.keys().next().value);
  return r;
}
// Completa as entradas do período com o que o SC9 sabe agora (gravando) e cria/confirma as da Entrega. Chamado DENTRO da fila "recebimento".
async function expExecutarPlano({ de, ate, hoje, entrega, resolver, sess, arquivo, nome, simular }) {
  const agora = new Date();
  const receb = await expRecebDias(Exp.addDias(de, -RECEB_DIAS_ENTREGA), hoje); // até hoje: pedido já recebido DEPOIS da data da Entrega não pode ser duplicado
  const saida = await expSaidasJanela(Exp.addDias(de, -EXP_SAIDA_ANTES), ate, hoje);
  const plano = Exp.planejarImportacao({
    de, ate, agora, entrega, recebPorDia: receb.porDia, removidosPorDia: receb.removidosPorDia, saidaPorDia: saida.porDia, fallbackSaida: await expAtrasoSaidas(), resolver, criarEntradas: ENTREGA_ALIMENTA_RECEBIMENTO,
    por: sess ? sess.usuario : "sistema", nome, arquivo, gerarId: (ped) => `rx_${ped}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
  });
  if (simular) return { plano, gravados: null, porDia: receb.porDia };
  let diasGravados = 0;
  for (const a of plano.alteracoes) {
    const atual = await recebCarregar(a.dia);
    await recebGravar(a.dia, { ...atual, entries: Exp.aplicarAlteracao(atual.entries, a) });
    diasGravados++;
  }
  return { plano, gravados: { dias: diasGravados, novos: plano.novos, confirmados: plano.confirmados, volumesPreenchidos: plano.volumesPreenchidos }, porDia: receb.porDia };
}
// Ao salvar o SC9: nota/cliente/transportadora que faltavam entram nas entradas JÁ BIPADAS dos últimos 10 dias, os recebidos são marcados como saídos pela Entrega
// (e ganham o volume da base, se vier) e, SOMENTE com ENTREGA_ALIMENTA_RECEBIMENTO ligado, os pedidos da Entrega sem recebimento viram entradas (origem "entrega"). Idempotente. Roda na fila do Recebimento.
async function expSincronizarAoSalvar(payload, indice) {
  return comFila("recebimento", async () => {
    const hoje = diaSP(), agoraIso = new Date().toISOString();
    const de = diaAnterior(hoje, RECEB_DIAS_ENTREGA - 1);
    const resolver = (p) => expInfoLeve(indice, p);
    const entrega = Exp.normalizarEntrega(payload.entregaInfo);
    const receb = await expRecebDias(Exp.addDias(de, -RECEB_DIAS_ENTREGA), hoje, { todos: true }); // completa: o que for gravado de volta não pode perder as importadas antigas escondidas
    const alterados = new Map();
    let preenchidos = 0;
    for (const dia of Exp.diasEntre(de, hoje)) {
      const r = Exp.reconciliarInfo(receb.porDia[dia] || [], resolver, agoraIso, (indice && indice.savedAt) || payload.savedAt || null);
      if (r.mudou) { alterados.set(dia, r.entries); receb.porDia[dia] = r.entries; preenchidos += r.preenchidos; }
    }
    let criados = 0, confirmados = 0;
    if (entrega.size) {
      const saida = await expSaidasJanela(Exp.addDias(de, -EXP_SAIDA_ANTES), hoje, hoje);
      const visiveisPorDia = {}; for (const dia of Object.keys(receb.porDia)) visiveisPorDia[dia] = recebVisiveis(receb.porDia[dia]); // o plano só enxerga o que o Recebimento mostra
      const plano = Exp.planejarImportacao({
        de, ate: hoje, agora: new Date(), entrega, recebPorDia: visiveisPorDia, removidosPorDia: receb.removidosPorDia, saidaPorDia: saida.porDia, fallbackSaida: await expAtrasoSaidas(), resolver, criarEntradas: ENTREGA_ALIMENTA_RECEBIMENTO,
        por: "sistema", nome: "SC9 carregado", arquivo: "SC9 carregado", gerarId: (ped) => `rx_${ped}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`,
      });
      for (const a of plano.alteracoes) alterados.set(a.dia, Exp.aplicarAlteracao(alterados.get(a.dia) || receb.porDia[a.dia] || [], a));
      criados = plano.novos; confirmados = plano.confirmados;
    }
    for (const [dia, entries] of alterados) { const atual = await recebCarregar(dia); await recebGravar(dia, { ...atual, entries }); }
    if (Array.isArray(payload.entregaInfo)) { // quantos pedidos a Entrega tinha em cada SC9: serve para denunciar planilha cortada
      const log = await recebEntregasCarregar();
      const ult = log.bases[log.bases.length - 1];
      if (!ult || ult.em !== payload.savedAt) {
        const novoLog = { ...log, bases: [...log.bases, { em: payload.savedAt, pedidosNaEntrega: entrega.size }].slice(-30) };
        await objSave(RECEB_ENTREGAS_OBJ, novoLog);
        recebEntregas = novoLog;
      }
    }
    return { preenchidos, criados, confirmados };
  });
}
// o que o bipe devolve de uma vez: tudo do pedido, sem a pessoa digitar nada
function expResumoBipe(ped, info, entry, desceu, achadoLongo) {
  const i = info || {}, e = entry || {};
  const semAchado = !desceu || desceu.status !== "ok";
  const larga = semAchado && achadoLongo ? descerResumo(achadoLongo) : null;
  const d = larga && larga.status === "ok" ? larga : desceu || { status: "sem_saida" };
  return {
    pedido: ped, cliente: i.cliente || "", armazem: i.armazem || "", transportadora: Transportadoras.nome(i.transportadora || (e.saiuEntrega && e.saiuEntrega.transportadora)), linhas: i.linhas || 0, pecas: i.pecas || 0,
    conferente: i.conferente || "", liberadoEm: i.liberadoEm || null, nf: i.nf || "", aguardandoNota: !i.nf,
    desceu: d.status === "ok", desceuEm: d.saidaEm || null, desceuPor: d.saidaPor || null, desceuDia: d.saidaDia || null, emAlteracao: Boolean(d.emAlteracao),
    saiuEntrega: e.saiuEntrega ? Transportadoras.entrada({ saiuEntrega: e.saiuEntrega }).saiuEntrega : null, origem: e.origem === "entrega" ? "entrega" : "bipe", semDadoSC9: !info,
    tempos: expTempos(d.status === "ok" ? d.saidaEm : null, e.horaEstimada === true ? null : e.recebidoEm),
  };
}
// quanto o pedido ficou "lá embaixo" entre o estoque descer e a expedição receber (só com hora real; null se não há saída do estoque)
function expTempos(desceuEm, recebidoEm) {
  const a = desceuEm ? new Date(desceuEm).getTime() : NaN, b = recebidoEm ? new Date(recebidoEm).getTime() : NaN;
  return { desceuEm: desceuEm || null, minutosDesceuAteReceber: Number.isFinite(a) && Number.isFinite(b) && b >= a ? Math.round((b - a) / 60000) : null };
}
const EXP_CTRL = /[\u0000-\u001f\u007f]/;
// id + dia de uma entrada do Recebimento (corpo das rotas de escrita): devolve { id, dia } ou { erro }
function expAlvo(o, hoje) {
  const id = o && typeof o.id === "string" ? o.id.trim() : "";
  if (!Exp.idValido(id)) return { erro: "Registro inválido." };
  const erro = expErroDia(o.dia, hoje); if (erro) return { erro };
  return { id, dia: o.dia };
}
function expErroDia(dia, hoje) {
  if (typeof dia !== "string" || !Exp.diaValido(dia)) return "Dia inválido: use o formato AAAA-MM-DD.";
  if (dia > hoje) return "O dia não pode ser no futuro.";
  if (dia < diaAnterior(hoje, EXP_RASTREIO_DIAS)) return "Dia muito antigo.";
  return "";
}
// busca (q) e transportadora de texto livre, já validadas
function expTextoBusca(v) {
  const t = v == null ? "" : String(v);
  if (t.length > 80 || EXP_CTRL.test(t)) return { erro: "Busca inválida: use até 80 caracteres." };
  if (t.trim() && !Exp.palavrasDaBusca(t).length) return { erro: "Digite pelo menos 3 números ou uma palavra." };
  return { q: t.trim() };
}
// planilha de UM dia: entradas do Recebimento + o que o SC9 mais novo sabe (nota/cliente/transportadora), com a transportadora EFETIVA
async function expPlanilhaDoDia(dia, hoje, filtros, entriesDoDia) {
  const d = { entries: recebVisiveis(entriesDoDia || (await recebCarregar(dia)).entries) };
  let indice = null; try { indice = await expIndice(); } catch { /* sem índice: mostra o que a entrada já tem */ }
  let snap = null; try { snap = await expSnapshot(); } catch { /* sem SC9 */ }
  return Exp.planilhaDoDia({ dia, hoje, entries: d.entries, resolver: (p) => expInfoLeve(indice, p), filtros: filtros || {}, geradoEm: new Date().toISOString(), baseEntregaEm: snap ? snap.savedAt || null : null });
}
// parâmetros comuns das rotas de leitura: devolve { erro } ou os valores já validados
function expParametros(q, hoje) {
  const g = (k) => { const v = q.get(k); return v === null ? "" : v; };
  const iv = Exp.intervalo(g("de"), g("ate"), hoje);
  if (iv.erro) return { erro: iv.erro };
  const transportadora = g("transportadora"), busca = g("q"), situacao = g("situacao");
  if (transportadora.length > 60 || EXP_CTRL.test(transportadora)) return { erro: "Transportadora inválida." };
  if (busca.length > 80 || EXP_CTRL.test(busca)) return { erro: "Busca inválida: use até 80 caracteres." };
  if (busca.trim() && !Exp.palavrasDaBusca(busca).length) return { erro: "Digite pelo menos 3 números ou uma palavra." };
  if (situacao && !Exp.SITUACOES.includes(situacao)) return { erro: "Situação inválida." };
  const pg = g("pagina") || "1", lim = g("limite") || "100";
  if (!/^\d{1,6}$/.test(pg) || Number(pg) < 1) return { erro: "Página inválida." };
  if (!/^\d{1,4}$/.test(lim) || Number(lim) < 1 || Number(lim) > 500) return { erro: "Limite inválido: use de 1 a 500." };
  const sp = g("somentePendentes");
  if (sp !== "" && sp !== "0" && sp !== "1") return { erro: "somentePendentes deve ser 0 ou 1." };
  return { de: iv.de, ate: iv.ate, transportadora: transportadora.trim(), q: busca.trim(), situacao, pagina: Number(pg), limite: Number(lim), somentePendentes: sp === "1" };
}

const LOGIN_RE = /^[a-z0-9._-]{3,30}$/;
const SD3_STATUS_VALIDOS = ["ok", "atencao", "divergente", "sem_dado"];
const SD3_TRANSF_VALIDOS = ["completa", "so_saida", "destino_diferente"];
const sd3Txt = (v, max) => String(v === null || v === undefined ? "" : v).slice(0, max);
const sd3Iso = (v) => { if (!v) return null; const t = new Date(v); return isNaN(t.getTime()) ? null : t.toISOString(); };
const sd3Num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
function sanitizarConferenciaSD3(c) {
  if (!c || typeof c !== "object" || Array.isArray(c)) return null;
  return {
    verificadoEm: sd3Iso(c.verificadoEm), coberturaAte: sd3Iso(c.coberturaAte),
    status: SD3_STATUS_VALIDOS.includes(c.status) ? c.status : "sem_dado",
    totalEntrada: sd3Num(c.totalEntrada),
    docs: (Array.isArray(c.docs) ? c.docs : []).slice(0, 8).map((d) => ({
      doc: sd3Txt(d && d.doc, 40), dt: sd3Iso(d && d.dt), qtd: sd3Num(d && d.qtd), usuario: sd3Txt(d && d.usuario, 60),
      status: SD3_TRANSF_VALIDOS.includes(d && d.status) ? d.status : "completa",
    })),
    flags: (Array.isArray(c.flags) ? c.flags : []).slice(0, 8).map((f) => ({
      nivel: ["erro", "aviso", "info"].includes(f && f.nivel) ? f.nivel : "aviso", titulo: sd3Txt(f && f.titulo, 300),
      hipoteses: (Array.isArray(f && f.hipoteses) ? f.hipoteses : []).slice(0, 5).map((h) => sd3Txt(h, 200)),
    })),
  };
}
function sanitizarExtraSD3(x) {
  x = x && typeof x === "object" ? x : {};
  return {
    coberturaAte: sd3Iso(x.coberturaAte), desde: sd3Iso(x.desde),
    semRegistro: (Array.isArray(x.semRegistro) ? x.semRegistro : []).slice(0, 200).map((t) => ({
      doc: sd3Txt(t && t.doc, 40), lote: sd3Txt(t && t.lote, 60), produto: sd3Txt(t && t.produto, 60), qtd: sd3Num(t && t.qtd),
      dt: sd3Iso(t && t.dt), usuario: sd3Txt(t && t.usuario, 60),
      status: SD3_TRANSF_VALIDOS.includes(t && t.status) ? t.status : "completa",
      armazemEntradaErrado: t && t.armazemEntradaErrado ? sd3Txt(t.armazemEntradaErrado, 10) : null,
    })),
  };
}
const CAMPOS_IDENTIDADE = ["criadoPorUsuario", "criadoPorNome", "criadoEm", "confirmadoPorUsuario", "confirmadoPorNome", "confirmadoEm"];

// Rate limit geral: além do bloqueio específico do login (mais rígido), toda a
// API tem um teto por IP — evita um script (ou uma conta comprometida) martelar
// o servidor sem limite. Generoso o bastante pra uso normal (vários navegadores
// no mesmo IP da empresa, polling do dashboard a cada poucos segundos).
const RATE_LIMIT_JANELA_MS = 60 * 1000;
const RATE_LIMIT_MAX = 1200; // por IP, por minuto — a empresa inteira costuma sair por um IP só e as telas consultam o servidor a cada poucos segundos
const rateLimitPorIp = new Map();
// Limites mais duros para a área das vendedoras (link com código, sem login): por IP e no total. Devolve true se passou do limite.
const limitesVendedoras = new Map();
// Registro das consultas de pedido feitas por vendedoras COM acesso (login): quem consultou qual pedido e quando, em vendedoras-consultas.json.
// As consultas vão para uma fila na memória e são gravadas juntas a cada poucos segundos (não pesa o armazenamento a cada busca).
// Sem login não há registro (não dá para saber quem é). Guarda 90 dias e no máximo 5000 linhas.
const consultasPendentes = [], ultimaConsultaPorConta = new Map();
let gravandoConsultasEm = null;
function registrarConsultaVendedora(conta, r) {
  const chave = conta.login + "|" + (r && r.pedido), agora = Date.now();
  if (agora - (ultimaConsultaPorConta.get(chave) || 0) < 10 * 60 * 1000) return; // o mesmo pedido em 10 min conta uma vez
  ultimaConsultaPorConta.set(chave, agora);
  if (ultimaConsultaPorConta.size > 5000) for (const [k, t] of ultimaConsultaPorConta) if (agora - t > 10 * 60 * 1000) ultimaConsultaPorConta.delete(k);
  const d = (r && r.detalhes) || {}, txt = (v, n) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, n);
  consultasPendentes.push({ conta: conta.login, nome: txt(conta.nome, 60), pedido: txt(r && r.pedido, 12), achado: Boolean(r && r.achado), situacao: r && r.achado && r.resumo ? txt(r.resumo.texto, 200) : "não achado na base", nivel: r && r.achado && r.resumo ? txt(r.resumo.nivel, 12) : "", filial: txt(d.armazem, 40), cliente: txt(d.cliente, 60), em: new Date(agora).toISOString() });
  if (!gravandoConsultasEm) { gravandoConsultasEm = setTimeout(() => { gravandoConsultasEm = null; gravarConsultasVendedoras().catch((e) => console.error("Erro ao gravar consultas das vendedoras:", e)); }, 4000); if (gravandoConsultasEm.unref) gravandoConsultasEm.unref(); }
}
async function gravarConsultasVendedoras() {
  if (!consultasPendentes.length) return;
  const lote = consultasPendentes.splice(0);
  try {
    await comFila("vendedoras-consultas", async () => {
      const dado = await objLoadParaGravar("vendedoras-consultas.json");
      const corte = Date.now() - 90 * 864e5;
      const antigas = (dado && Array.isArray(dado.linhas) ? dado.linhas : []).filter((l) => l && Date.parse(l.em) >= corte);
      await objSave("vendedoras-consultas.json", { linhas: antigas.concat(lote).slice(-5000) });
    });
  } catch (e) {
    consultasPendentes.unshift(...lote.slice(-2000)); // volta para a fila: tenta de novo na próxima gravação
    throw e;
  }
}
// Lê o registro (já com o que ainda estava na fila), da mais nova para a mais antiga; filtra por login se vier.
async function consultasVendedoras(login, max) {
  await gravarConsultasVendedoras();
  const dado = await objLoad("vendedoras-consultas.json", { fresh: true });
  return (dado && Array.isArray(dado.linhas) ? dado.linhas : []).filter((l) => l && (!login || l.conta === login)).reverse().slice(0, max || 500);
}
// Cache curto (20 s) só para o RASTREIO das vendedoras (leitura): sem ele cada consulta baixava do Supabase a lista de
// ocorrências e a de saídas e varria os dias da expedição — e a tela atualiza sozinha a cada minuto. O handleApi é refeito
// a cada requisição, por isso o cache fica aqui, fora dele. As gravações de ocorrência limpam o cache na hora.
const RASTREIO_TTL_MS = 20000;
const rastreioCache = { ocorrencias: null, saidas: new Map() };
// Índice em memória para a busca de produtos das vendedoras (solicitacoes-produtos.js). Só é reconstruído quando o snapshot do SC9 muda
// (savedAt): o saldo por lote é gravado junto com ele. Chamadas seguidas dividem a mesma construção e nunca vão ao disco/Supabase por digitação.
const produtosIdx = { indice: null, savedAt: null, construindo: null, checadoEm: 0 };
const PRODUTOS_CHECAR_MS = 60 * 1000;
async function indiceProdutos() {
  const agora = Date.now();
  if (produtosIdx.indice && agora - produtosIdx.checadoEm < PRODUTOS_CHECAR_MS) return produtosIdx.indice;
  if (produtosIdx.construindo) return produtosIdx.construindo;
  produtosIdx.construindo = (async () => {
    try {
      const snap = await loadSnapshot().catch(() => null); // já tem cache próprio (30 s)
      if (!snap && produtosIdx.indice) { produtosIdx.checadoEm = Date.now() - PRODUTOS_CHECAR_MS + 10000; return produtosIdx.indice; } // sem snapshot agora: mantém o índice bom que já existe
      const marcaSnap = snap && snap.savedAt ? String(snap.savedAt) : snap ? "sem-data" : "sem-snapshot";
      if (produtosIdx.indice && produtosIdx.savedAt === marcaSnap) { produtosIdx.checadoEm = Date.now(); return produtosIdx.indice; }
      const P = require("./solicitacoes-produtos.js");
      let saldo = null, posicao = null;
      let saldoFalhou = false;
      try { saldo = await objLoad(SALDO_OBJ); } catch (e) { saldoFalhou = true; console.error("Busca de produtos: erro ao ler o saldo por lote:", e.message); }
      if (!saldo || !Array.isArray(saldo.saldoPorLote) || !saldo.saldoPorLote.length) { try { posicao = await stockPositionLoad(); } catch (e) { posicao = null; } }
      const indice = P.montarIndice({ itemNames: snap && snap.itemNames, saldoPorLote: saldo && saldo.saldoPorLote, posicao });
      produtosIdx.indice = indice;
      if (saldoFalhou) { produtosIdx.savedAt = ""; produtosIdx.checadoEm = Date.now() - PRODUTOS_CHECAR_MS + 10000; } // saldo não veio: não "trava" o índice sem saldo; tenta de novo em 10 s
      else { produtosIdx.savedAt = marcaSnap; produtosIdx.checadoEm = Date.now(); }
      return indice;
    } catch (e) {
      console.error("Busca de produtos: erro ao montar o índice:", e);
      produtosIdx.checadoEm = Date.now() - PRODUTOS_CHECAR_MS + 10000; // falhou: tenta de novo em 10 s, sem martelar o storage
      return produtosIdx.indice; // mantém o índice anterior, se houver
    } finally { produtosIdx.construindo = null; }
  })();
  return produtosIdx.construindo;
}
// Lista de armazéns que a vendedora pode pedir (armazens-vendedoras.js), mantida pela logística em armazens-vendedoras.json. Fica em memória (60 s): a busca
// de produtos e a validação da transferência a consultam sem ir ao disco/Supabase a cada digitação; a gravação limpa o cache na hora.
const ARMAZENS_OBJ = "armazens-vendedoras.json";
const armazensCache = { efetiva: null, em: 0, carregando: null };
const ARMAZENS_TTL_MS = 60 * 1000;
// Anexos das solicitações (solicitacoes-anexos.js). No Render sem Supabase o disco some a cada publicação: aí o envio fica desligado.
const anexosAtivos = () => usingSupabase || !process.env.RENDER;
const MAX_ENVIOS_DE_ANEXO_JUNTOS = 3; // cada envio ocupa vários MB de memória; no máximo 1 por solicitação
const PRAZO_DO_ENVIO_MS = 90 * 1000; // download de anexo lento não segura a vaga (o ENVIO usa prazo proporcional ao tamanho: A.prazoDoEnvioMs)
const ROTA_ENVIO_DE_ANEXO = "/api/vendedoras/solicitacao/anexo";
const PRAZO_CORPO_PADRAO_MS = 180 * 1000; // corpo de qualquer outra rota: o de sempre (o Node só corta aos 300 s, por causa do envio de anexo)
const MAX_DOWNLOADS_DE_ANEXO_JUNTOS = 4;
const enviosDeAnexo = new Map(); // solicitação -> ficha do envio que ocupa a vaga
const enviosDeAnexoPorIp = new Map(); // IP -> quantos envios ele tem em andamento (A.MAX_ENVIOS_POR_IP): 3 conexões de um IP não esgotam as vagas de todos
let downloadsDeAnexo = 0, anexosLimposEm = 0;
async function limparAnexosVencidos(forcar) {
  if (!forcar && Date.now() - anexosLimposEm < 60 * 60 * 1000) return 0;
  anexosLimposEm = Date.now();
  const A = require("./solicitacoes-anexos.js"), SS = require("./solicitacoes-store.js");
  return comFila("solicitacoes-vendedoras", async () => {
    const linhas = SS.normalizarLista(await objLoadParaGravar("solicitacoes-vendedoras.json"));
    const apagados = [];
    for (const id of A.vencidos(linhas).slice(0, 200)) {
      try { await objDelete(A.nomeDoObjeto(id)); apagados.push(id); } catch (e) { console.error("Limpeza de anexo:", e.message); } // fica para a próxima vez
    }
    if (apagados.length) await objSave("solicitacoes-vendedoras.json", { linhas: A.marcarRemovidos(linhas, apagados) });
    return apagados.length;
  });
}
const limparAnexosEmSilencio = () => limparAnexosVencidos().catch((e) => console.error("Limpeza de anexos:", e.message));
setInterval(limparAnexosEmSilencio, 6 * 60 * 60 * 1000).unref();
setTimeout(limparAnexosEmSilencio, 2 * 60 * 1000).unref();
async function armazensVendedoras() {
  const A = require("./armazens-vendedoras.js");
  if (armazensCache.efetiva && Date.now() - armazensCache.em < ARMAZENS_TTL_MS) return armazensCache.efetiva;
  if (armazensCache.carregando) return armazensCache.carregando;
  armazensCache.carregando = (async () => {
    try {
      armazensCache.efetiva = A.efetiva(await objLoad(ARMAZENS_OBJ, { fresh: true }));
      armazensCache.em = Date.now();
    } catch (e) {
      console.error("Armazéns das vendedoras: erro ao ler a lista:", e.message);
      if (!armazensCache.efetiva) armazensCache.efetiva = A.efetiva(null); // sem lista salva e sem conseguir ler: usa o padrão conservador
      armazensCache.em = Date.now() - ARMAZENS_TTL_MS + 10000; // tenta de novo em 10 s
    } finally { armazensCache.carregando = null; }
    return armazensCache.efetiva;
  })();
  return armazensCache.carregando;
}
let ultimoFechamentoPrioridades = 0; // última vez que concluímos sozinhos os pedidos de prioridade já despachados (no máx. 1x por minuto)
const idReforco = (id) => "r" + crypto.createHmac("sha256", SESSION_SECRET).update("reforco|" + id).digest("base64url").slice(0, 20); // ver prioridades-store.visaoMeu
function limiteVendedoras(chave, max, janelaMs) {
  const agora = Date.now(), reg = limitesVendedoras.get(chave);
  if (!reg || agora - reg.inicio > janelaMs) { limitesVendedoras.set(chave, { inicio: agora, n: 1, janelaMs }); return false; }
  reg.n++;
  return reg.n > max;
}
setInterval(() => { const agora = Date.now(); for (const [k, r] of limitesVendedoras) if (agora - r.inicio > r.janelaMs * 2) limitesVendedoras.delete(k); }, 5 * 60 * 1000).unref();
function rateLimitExcedido(ip) {
  const agora = Date.now();
  const reg = rateLimitPorIp.get(ip);
  if (!reg || agora - reg.inicio > RATE_LIMIT_JANELA_MS) { rateLimitPorIp.set(ip, { inicio: agora, n: 1 }); return false; }
  reg.n++;
  return reg.n > RATE_LIMIT_MAX;
}
setInterval(() => { // limpeza periódica, senão o mapa cresce pra sempre
  const agora = Date.now();
  for (const [ip, reg] of rateLimitPorIp) if (agora - reg.inicio > RATE_LIMIT_JANELA_MS * 2) rateLimitPorIp.delete(ip);
}, 5 * 60 * 1000).unref();

// Funções da pesquisa (em risco hoje, saúde das cargas, bloqueios que mudaram, cumprimento do sair hoje): a lógica fica em módulos próprios (servidor-pesquisa.js).
let pesquisaMod = null;
const ROTAS_PESQUISA = new Set(["/api/risco-hoje", "/api/saude-cargas", "/api/bloqueados/mudancas"]);
const pesquisa = () => pesquisaMod || (pesquisaMod = (() => {
  try { return require("./servidor-pesquisa.js")({ exigir, exigirPerfis, sendJson, erroPublico, loadSnapshot, objLoad, objSave, objLoadParaGravar, comFila, objMoverParaBak, dashboardOrdersCarregar, saidaDiasCarregar, saidaCarregar, TRANSP_NOMES, limite: limiteVendedoras, SLA: { separarH: SLA_SEPARAR_H, conferirH: SLA_CONFERIR_H, expedicaoH: SLA_EXPEDICAO_H } }); }
  catch (e) { console.error("Funções da pesquisa indisponíveis (arquivo ausente?):", e.message); return { tratar: async () => false, capturar: async () => null, aoSalvar: async () => {}, sairHoje: async () => null }; } // o resto do servidor segue funcionando
})());

// Central de gestão de prioridades (rotas /api/gestao/*, configuração de prazos e responsáveis por setor): módulo próprio (gestao-servidor.js).
let gestaoMod = null;
// Responsável de setor: ganha o perfil "gestao_setor" (só a central). `limitar` = logins que ficam SÓ com ele (o administrador escolhe na aba "Prazos e setores").
const concederPerfilSetor = async (logins, limitar) => {
  let mudou = false;
  await alterarUsuarios(async (users) => {
    for (const u of users) {
      if (!logins.includes(u.usuario)) continue;
      const antes = JSON.stringify(u.perfis || []);
      if (limitar.includes(u.usuario)) u.perfis = ["gestao_setor"]; else if (!(u.perfis || []).includes("gestao_setor")) u.perfis = (u.perfis || []).concat("gestao_setor");
      if (JSON.stringify(u.perfis) !== antes) mudou = true;
    }
    return users;
  });
  return mudou;
};
// Medição de erros de separação (rotas /api/erros/*, arquivo por dia erros-separacao-AAAA-MM-DD.json): módulo próprio (erros-servidor.js). Nada aqui escreve no SC9 nem na Saída p/ Expedição.
let errosMod = null;
async function saidaDoPedido(ped) { // registro da Saída p/ Expedição (só leitura; os dias já ficam em memória), até 45 dias para trás
  for (const dia of (await diasRecentesPrimeiro(diaSP())).slice(0, 45)) { const dd = await saidaCarregar(dia); const e = dd.entries.find((x) => x.pedido === ped); if (e) return e; }
  return null;
}
async function saidasDoPeriodo(de, ate) { // Saída p/ Expedição no período: pedido -> primeira saída (ISO). Só leitura, dias em memória. Prova de que o pedido foi conferido e desceu quando o SC9 ainda não reflete.
  const achadas = new Map(), dias = (await saidaDiasCarregar()).filter((x) => x >= de && x <= ate).sort();
  for (const dia of dias) for (const e of (await saidaCarregar(dia)).entries) { const p = normalizarPedido(e && e.pedido); if (p && e.registradoEm && (!achadas.has(p) || e.registradoEm < achadas.get(p))) achadas.set(p, e.registradoEm); }
  return achadas;
}
const erros = () => errosMod || (errosMod = require("./erros-servidor.js")({ alterarPerfilQualidade: (a) => acessosQualidade().alterarPerfil(a), getSession, sendJson, erroPublico, loadSnapshot, objLoad, objSave, objLoadParaGravar, comFila, readJsonBody, limite: limiteVendedoras, carregarUsuarios, alterarUsuarios, saidaDoPedido, saidasDoPeriodo, saidaDiasCarregar }));
// Aba "Pedido" (romaneio de separação, rotas /api/separacao/*): módulo próprio (separacao-pedido.js). Login só com o nome (cookie próprio sc9_sep, nunca vale como operador/admin).
let separacaoMod = null;
const separacao = () => separacaoMod || (separacaoMod = require("./separacao-pedido.js")({
  getSession, verificarToken, assinarToken, parseCookies, gerarJti: () => crypto.randomBytes(12).toString("hex"), ipDe, limite: limiteVendedoras, readJsonBody, sendJson, erroPublico,
  objLoad, objLoadParaGravar, objSave, comFila, indiceCarregar, infoDoPedido, normalizarPedido, diaSP,
  fixadoDoPedido: async (ped) => { const Fixados = require("./pedidos-fixados-store.js"); return Fixados.normalizarLista(await objLoad("pedidos-fixados.json")).find((x) => normalizarPedido(x && x.pedido) === ped) || null; },
}));
// Distribuição de pedidos por separador (rotas /api/distribuicao/*): módulo próprio (distribuicao-servidor.js), carregado só quando alguém usa. Perfil "distribuicao" (ou administrador).
let distribuicaoMod = null;
const distribuicao = () => distribuicaoMod || (distribuicaoMod = require("./distribuicao-servidor.js")({
  alterarPerfilQualidade: (a) => acessosQualidade().alterarPerfil(a),
  exigir, sendJson, erroPublico, loadSnapshot, objLoad, objLoadLeitura, objSave, objLoadParaGravar, comFila, readJsonBody, limite: limiteVendedoras, carregarUsuarios, alterarUsuarios, diaSP,
  nomeTransportadora: (cod) => { try { return require("./consolidado.js").nomeTransportadora(cod); } catch { return TRANSP_NOMES[String(cod)] || String(cod); } },
  // primeira saída para a expedição registrada do pedido (últimos dias), só para o histórico de UM pedido consultado
  saidaDoPedido: async (ped) => {
    const dias = (await saidaDiasCarregar()).slice().sort().reverse().slice(0, 10);
    let achada = "";
    for (const dia of dias) for (const e of (await saidaCarregar(dia)).entries) if (normalizarPedido(e && e.pedido) === ped && e.registradoEm && (!achada || e.registradoEm < achada)) achada = e.registradoEm;
    return achada;
  },
  // Andamento do dia: primeira saída para a expedição de VÁRIOS pedidos de uma vez (últimos 10 dias com saída; leitura de memória, sem ir ao armazenamento) e uma assinatura barata da saída de hoje para o ETag.
  saidasDosPedidos: async (pedidos) => {
    const querem = new Set(pedidos), achadas = new Map();
    if (!querem.size) return achadas;
    for (const dia of (await saidaDiasCarregar()).slice().sort().reverse().slice(0, 10)) for (const e of (await saidaCarregar(dia)).entries) { const p = normalizarPedido(e && e.pedido); if (p && querem.has(p) && e.registradoEm && (!achadas.has(p) || e.registradoEm < achadas.get(p))) achadas.set(p, e.registradoEm); }
    return achadas;
  },
  saidaAssinatura: async () => { const dd = await saidaCarregar(diaSP()); return String(dd.versao || 0) + ":" + dd.entries.length; },
}));
// Bot de WhatsApp das vendedoras (rotas /api/whatsapp/*): módulo próprio (whatsapp-bot-servidor.js), DESLIGADO por padrão (BOT_WHATSAPP_ATIVO=1 liga o webhook). Telas e simulador: só administrador.
let whatsappBotMod = null;
// Diário das conversas do bot (sem telefone nem nome): uma linha por mensagem de vendedora cadastrada, na tabela bot_diario do Supabase; o que passa de 7 dias é apagado (no máximo 1 vez por hora). Serve à análise semanal; falha nunca atrapalha o atendimento.
let diarioPurgaEm = 0;
const diarioGravar = async (linha) => {
  if (!(SB_URL && SB_KEY)) return;
  const h = { Authorization: `Bearer ${SB_KEY}`, apikey: SB_KEY, "Content-Type": "application/json", Prefer: "return=minimal" };
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 5000);
  try {
    await fetch(`${SB_URL}/rest/v1/bot_diario`, { method: "POST", headers: h, body: JSON.stringify(linha), signal: ctl.signal });
    if (Date.now() - diarioPurgaEm > 3600e3) {
      diarioPurgaEm = Date.now();
      await fetch(`${SB_URL}/rest/v1/bot_diario?em=lt.${encodeURIComponent(new Date(Date.now() - 7 * 864e5).toISOString())}`, { method: "DELETE", headers: h, signal: ctl.signal });
    }
  } catch (e) { /* sem o diário o bot segue igual */ } finally { clearTimeout(t); }
};
const whatsappBot = () => whatsappBotMod || (whatsappBotMod = require("./whatsapp-bot-servidor.js")({ exigir, sendJson, erroPublico, objLoad, objSave, objLoadParaGravar, comFila, readJsonBody, loadSnapshot, diarioGravar }));
// Painel único "Acessos de Distribuição e Conferência" (rota /api/acessos-qualidade, só administrador) + auditoria de concessões e retiradas: módulo próprio (acessos-qualidade.js).
let acessosQualidadeMod = null;
const acessosQualidade = () => acessosQualidadeMod || (acessosQualidadeMod = require("./acessos-qualidade.js")({ exigir, sendJson, erroPublico, objLoad, objSave, objLoadParaGravar, comFila, readJsonBody, limite: limiteVendedoras, carregarUsuarios, alterarUsuarios }));
// "Desempenho por separador" (rota /api/desempenho/*, SÓ administrador): cálculo da produção por pessoa e por dia a partir do SC9 + índice de desempenho com a taxa de erro da medição (desempenho-servidor.js).
let desempenhoMod = null;
const desempenho = () => desempenhoMod || (desempenhoMod = require("./desempenho-servidor.js")({ exigir, sendJson, erroPublico, loadSnapshot, limite: limiteVendedoras, qualidade: (de, ate) => erros().qualidade(de, ate) }));
const gestao = () => gestaoMod || (gestaoMod = require("./gestao-servidor.js")({ getSession, sendJson, erroPublico, loadSnapshot, objLoad, objSave, objLoadParaGravar, comFila, readJsonBody, limite: limiteVendedoras, carregarUsuarios, concederPerfilSetor }));

async function handleApi(req, res, pathname) {
  const method = req.method;
  res.setHeader("Cache-Control", "no-store"); // nada da API pode ficar guardado em cache do navegador/proxy
  req.limiteCorpo = limiteDaRota(pathname);
  if (pathname !== ROTA_ENVIO_DE_ANEXO && method !== "GET" && method !== "HEAD") { // só o envio de anexo pode levar mais de 180 s para chegar
    const corte = setTimeout(() => { if (!req.readableEnded) req.destroy(); }, PRAZO_CORPO_PADRAO_MS);
    corte.unref(); // um corte pendente não segura o processo aberto (testes, desligamento)
    req.once("end", () => clearTimeout(corte)); req.once("close", () => clearTimeout(corte)); res.once("finish", () => clearTimeout(corte)); // resposta já saída: o corte não derruba a conexão
  }

  if (pathname !== "/api/health" && rateLimitExcedido(ipDe(req))) {
    return sendJson(res, 429, { error: "Muitas requisições em pouco tempo. Aguarde um instante." });
  }

  // corpo declarado maior que o limite da rota: recusa SEM ler (e sem login — vale pra todas as rotas)
  if (method === "POST" && Number(req.headers["content-length"]) > req.limiteCorpo) {
    res.setHeader("Connection", "close");
    return sendJson(res, 413, { error: "corpo da requisição excede o limite" });
  }

  if (method === "POST" && pathname !== "/api/whatsapp/webhook" && !(pathname === "/api/whatsapp/ingest" && (req.headers["x-ingest-token"] || /^Bearer\s/i.test(String(req.headers.authorization || "")))) && req.headers["x-sc9-app"] !== "1") { // o webhook do WhatsApp vem da Meta (vale a assinatura X-Hub-Signature-256) e o /ingest de um conector vale pelo token próprio; a colagem do administrador continua exigindo o cabeçalho
    // reforço contra CSRF: um <form> ou <img> de outro site não consegue
    // mandar esse cabeçalho customizado, e um fetch() de outra origem cairia
    // no bloqueio de CORS antes mesmo de chegar aqui (o servidor não libera
    // Access-Control-Allow-Origin pra ninguém). Cookie SameSite=Lax já ajuda
    // bastante; isso é uma segunda camada.
    return sendJson(res, 403, { error: "requisição rejeitada (cabeçalho esperado ausente)" });
  }

  if (pathname === "/api/health" && method === "GET") {
    return sendJson(res, 200, { ok: true, time: new Date().toISOString() }); // público: só "está no ar" (sem detalhes de infraestrutura)
  }

  // Coletor do portal do estoque: entra só com a chave (PORTAL_INGEST_TOKEN), sem sessão de usuário
  if (pathname === "/api/portal/ingest" && method === "POST") {
    const pi = portalIntegration();
    if (!pi || !pi.authorized(req)) return sendJson(res, 401, { error: "coletor não autorizado" });
    if (String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase() !== "application/json" || req.headers["content-encoding"]) return sendJson(res, 415, { error: "envie JSON sem compressão" });
    try {
      const body = await readJsonBody(req);
      if (!body) return sendJson(res, 400, { error: "JSON inválido" });
      const result = await pi.receive(body);
      invalidarMonitor(result && result.local === "Tambore" ? "Tambore" : "Cambuci");
      return sendJson(res, 200, result);
    } catch (error) { console.error("Falha ao receber coleta do portal:", error.message); return sendJson(res, 400, { error: "Painel inválido, local incorreto ou leitura fora de ordem" }); }
  }
  if (pathname === "/api/portal/status" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"], "geral"); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    const pi = portalIntegration();
    if (!pi) return sendJson(res, 200, { configured: false, connected: false, stale: true });
    const [cb, tb] = [await pi.read("Cambuci"), await pi.read("Tambore")];
    return sendJson(res, 200, { ...cb.status, tambore: tb.status }); // campos do topo = Cambuci (como antes)
  }

  if (pathname === "/api/entrega-online" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"], "geral"); if (!sess) return;
    const service = sharepointDelivery();
    const since = new URL(req.url, "http://localhost").searchParams.get("since") || "";
    const result = await service.state({ canManage: sess.role === "admin", since });
    void service.synchronize().catch(() => {});
    return sendJson(res, 200, result);
  }
  if (["/api/entrega-online/conectar", "/api/entrega-online/atualizar", "/api/entrega-online/callback"].includes(pathname)) {
    if (method !== (pathname.endsWith("/callback") ? "GET" : "POST")) return sendJson(res, 405, { error: "método não permitido" });
    const sess = await exigir(req, res, ["admin"]); if (!sess) return;
    const service = sharepointDelivery();
    const binding = crypto.createHash("sha256").update(req.headers.cookie || sess.usuario || "local-admin").digest("hex");
    try {
      if (pathname.endsWith("/conectar")) return sendJson(res, 200, { url: await service.connect(binding) });
      if (pathname.endsWith("/callback")) {
        await service.callback(new URL(req.url, "http://localhost").searchParams, binding);
        res.writeHead(303, { Location: "/" }); res.end(); return;
      }
      await service.synchronize({ manual: true });
      return sendJson(res, 200, await service.state({ canManage: true }));
    } catch (error) { return sendJson(res, 400, { error: error.publicMessage || "Não foi possível atualizar a conexão com a entrega." }); }
  }

  // Consumo do armazenamento desde que o servidor subiu (só administrador): quantas leituras reais ao Supabase (download = egress),
  // quantas foram atendidas pela memória, quantas conferências deram 304 (nada baixado) e as gravações (upload = banda que SAI do Render).
  if (pathname === "/api/consumo" && method === "GET") {
    if (!(await exigir(req, res, ["admin"]))) return;
    const objetos = [...objStats.entries()].map(([nome, e]) => ({ nome, ...e })).sort((x, y) => (y.bytesLidos + y.bytesGravados) - (x.bytesLidos + x.bytesGravados));
    const soma = (c) => objetos.reduce((t, o) => t + o[c], 0);
    return sendJson(res, 200, { desde: INICIO_EM, cache: { ligado: OBJ_CACHE_ON, ttlMs: OBJ_CACHE_TTL_MS, objetos: objCache.size, bytes: objCacheBytes }, total: { lidos: soma("lidos"), bytesLidos: soma("bytesLidos"), acertosDaMemoria: soma("acertos"), conferencias304: soma("validados"), gravados: soma("gravados"), bytesGravados: soma("bytesGravados") }, objetos: objetos.slice(0, 40) });
  }

  const transferencia = pathname.match(/^\/api\/(transferencia|retem)-documentos(?:\/((?:TRF|DOC)-\d+)\/base)?$/);
  if (transferencia && ["GET", "POST"].includes(method)) {
    res.setHeader("Cache-Control", "private, no-store");
    const retem = transferencia[1] === "retem";
    const baseId = transferencia[2];
    const object = retem ? RETEM_DOC_OBJ : TRANSFERENCIA_OBJ;
    const prefix = retem ? "DOC-" : "TRF-";
    const basePrefix = retem ? "retem-base-" : "transferencia-base-";
    const sess = await exigir(req, res, ["admin", "operador"], retem ? "controle0201" : "transferencia");
    if (!sess) return;
    const load = async () => (await objLoad(object, { fresh: true })) || { ultimoNumero: 0, documentos: [] };
    const is59 = row => /^0*59$/.test(row.arm || "");
    const owns = doc => doc.autor === sess.usuario && doc.contaCriadaEm === (sess.contaCriadaEm ?? null);
    const canRead = doc => sess.role === "admin" || owns(doc);
    const publicDoc = doc => {
      const { baseObject, contaCriadaEm, legacyKey, ...visible } = doc;
      return { ...visible, editavel: owns(doc) };
    };
    try {
      if (method === "GET") {
        if (baseId) {
          const base = await comFila(object, async () => {
            const current = await load();
            const doc = current.documentos.find(row => row.id === baseId && canRead(row)); // o administrador também lê a base (só leitura), para recuperar documentos
            if (!doc) throw new ErroHttp(404, "Documento indisponível.");
            const data = doc.baseObject ? await objLoad(doc.baseObject) : null;
            if (doc.baseObject && !data) throw new ErroHttp(503, "A base salva da transferência está indisponível.");
            return data;
          });
          return sendJson(res, 200, { base });
        }
        const state = await load();
        return sendJson(res, 200, {
          documentos: state.documentos.filter(canRead).map(publicDoc),
          administrador: sess.role === "admin", usuario: sess.nome
        });
      }
      if (baseId) throw new ErroHttp(405, "Método inválido.");
      const body = await readJsonBody(req);
      if (body?.acao === "consolidar") {
        if (sess.role !== "admin") throw new ErroHttp(403, "Somente o administrador pode aglutinar documentos.");
        if (!Array.isArray(body.ids) || new Set(body.ids).size !== body.ids.length || body.ids.length < 2 ||
            body.ids.some(id => typeof id !== "string" || !id.startsWith(prefix) || !/^\d+$/.test(id.slice(4)))) {
          throw new ErroHttp(400, "Selecione pelo menos dois documentos diferentes desta aba.");
        }
        const state = await load();
        const selected = new Set(body.ids);
        const docs = state.documentos.filter(doc => selected.has(doc.id));
        if (docs.length !== selected.size || docs.some(doc => doc.status !== "finalizado")) {
          throw new ErroHttp(400, "Selecione somente documentos finalizados e disponíveis.");
        }
        const normalize = value => String(value ?? "").trim().toUpperCase().replace(/^0+(?=\d+$)/, "");
        const rows = docs.flatMap(doc => doc.registros.map(row => ({ ...row, documentoOrigem: doc.id })));
        if (!retem && rows.some(row => row.conferido > 0 && !is59(row))) {
          throw new ErroHttp(400, "Selecione documentos com origem somente no armazém 59.");
        }
        const filiais = new Set(rows.filter(row => row.conferido > 0).map(row => normalize(row.filial)));
        const destinations = new Set(docs.map(doc => normalize(doc.armazens?.destino)));
        const origins = new Set(docs.map(doc => normalize(doc.armazens?.origem)));
        if (filiais.size !== 1 || filiais.has("") || destinations.size !== 1 || destinations.has("") ||
            (retem && (origins.size !== 1 || origins.has("")))) {
          throw new ErroHttp(400, retem
            ? "Escolha documentos da mesma filial e com a mesma origem e destino."
            : "Escolha documentos da mesma filial e com o mesmo armazém de destino.");
        }
        const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
        return sendJson(res, 200, { documento: {
          id: prefix + "Consolidado-" + timestamp, consolidado: true, registros: rows, armazens: docs[0].armazens
        } });
      }
      const updated = await comFila(object, async () => {
        const state = await load();
        const now = new Date().toISOString();
        if (["criar", "importarLegado"].includes(body?.acao)) {
          const legacy = body.acao === "importarLegado" ? body.documento : null;
          if (body.acao === "importarLegado") {
            if (sess.role !== "admin") throw new ErroHttp(403, "Somente o administrador pode importar documentos antigos.");
            if (typeof legacy?.id !== "string" || !legacy.id.startsWith(prefix) || !/^\d+$/.test(legacy.id.slice(4)) ||
                !/^base:[a-f0-9-]{36}$/i.test(legacy?.baseKey || "") ||
                !["andamento", "pausado", "finalizado"].includes(legacy.status) || !transferenciaRecordsValid(legacy.registros) ||
                !Number.isFinite(Date.parse(legacy.criadoEm)) ||
                (legacy.status === "finalizado" && (!Number.isFinite(Date.parse(legacy.finalizadoEm)) ||
                  !legacy.registros.some(row => row.conferido > 0) || !/^[A-Z0-9]{1,8}$/i.test(legacy.armazens?.destino || ""))) ||
                (body.base && !transferenciaBaseValid(body.base))) {
              throw new ErroHttp(400, "Documento antigo inválido.");
            }
            const imported = state.documentos.find(row => row.legacyKey === legacy.baseKey);
            if (imported) return publicDoc(imported);
          }
          const numero = ++state.ultimoNumero;
          const doc = { id: prefix + String(numero).padStart(6, "0"), numero, versao: 1,
            status: "andamento", criadoEm: now, atualizadoEm: now, autor: sess.usuario,
            operador: sess.nome, contaCriadaEm: sess.contaCriadaEm ?? null, registros: [] };
          if (legacy) {
            Object.assign(doc, { idLegado: legacy.id, legacyKey: legacy.baseKey, criadoEm: legacy.criadoEm,
              status: legacy.status === "finalizado" ? "finalizado" : "pausado", operador: "Legado · autor não identificado", registros: legacy.registros });
            if (doc.status === "finalizado") {
              doc.finalizadoEm = legacy.finalizadoEm;
              doc.armazens = { origem: retem ? String(legacy.armazens.origem || "26") : "SB8", destino: legacy.armazens.destino };
            }
            if (body.base) {
              doc.baseObject = basePrefix + crypto.randomUUID() + ".json";
              await objSave(doc.baseObject, body.base);
            }
          }
          state.documentos.unshift(doc);
          await objSave(object, state);
          return publicDoc(doc);
        }
        if (!["atualizar", "excluir"].includes(body?.acao)) throw new ErroHttp(400, "Ação inválida.");
        const doc = state.documentos.find(row => row.id === body.id && owns(row));
        if (!doc) throw new ErroHttp(404, "Documento indisponível.");
        if (doc.versao !== body.versao) throw new ErroHttp(409, "O documento mudou em outra aba. Reabra a Transferência para atualizar.");
        const oldBase = doc.baseObject;
        if (body.acao === "excluir") {
          state.documentos = state.documentos.filter(row => row !== doc);
        } else {
          if (doc.status === "finalizado") throw new ErroHttp(409, "Documento já finalizado.");
          if (!["andamento", "pausado", "finalizado"].includes(body.status) || !transferenciaRecordsValid(body.registros)) {
            throw new ErroHttp(400, "Registros da transferência inválidos.");
          }
          if (!retem && doc.registros.some(row => !is59(row))) {
            throw new ErroHttp(409, "Este documento contém lançamentos de outra origem. Gere um novo documento para conferir o armazém 59.");
          }
          if (!retem && body.registros.some(row => !is59(row))) {
            throw new ErroHttp(400, "A origem da Transferência deve ser o armazém 59.");
          }
          if (body.status === "finalizado") {
            const counted = body.registros.filter(row => row.conferido > 0);
            const destino = String(body.armazens?.destino || "").trim().toUpperCase();
            const origem = retem ? String(body.armazens?.origem || "26").trim().toUpperCase() : "SB8";
            const scope = value => value.toUpperCase().replace(/^0+(?=\d+$)/, "");
            if (!/^[A-Z0-9]{1,8}$/.test(destino) || !/^[A-Z0-9]{1,8}$/.test(origem) || !counted.length ||
                new Set(counted.map(row => scope(row.filial))).size !== 1 ||
                counted.some(row => !row.filial || !retem && !row.arm || scope(retem ? origem : row.arm) === scope(destino))) {
              throw new ErroHttp(400, "Informe um destino distinto da origem, uma única filial e itens conferidos.");
            }
            doc.finalizadoEm = now;
            doc.armazens = { origem, destino };
          }
          if (body.base !== undefined) {
            if (!transferenciaBaseValid(body.base) || !retem && body.base.items.some(row => !is59(row))) {
              throw new ErroHttp(400, "Base de transferência inválida.");
            }
            doc.baseObject = basePrefix + crypto.randomUUID() + ".json";
            await objSave(doc.baseObject, body.base);
          }
          Object.assign(doc, { status: body.status, registros: body.registros, atualizadoEm: now, versao: doc.versao + 1 });
        }
        await objSave(object, state);
        if (oldBase && (body.acao === "excluir" || oldBase !== doc.baseObject)) {
          await objDelete(oldBase).catch(error => console.error("Limpeza de base de transferência:", error.message));
        }
        return body.acao === "excluir" ? null : publicDoc(doc);
      });
      return sendJson(res, 200, { documento: updated });
    } catch (error) {
      if (error instanceof ErroHttp) return sendJson(res, error.status, { error: error.message });
      console.error("Documentos de transferência:", error.message);
      return sendJson(res, 500, { error: "Não foi possível acessar os documentos da Transferência." });
    }
  }

  // DIAGNÓSTICO TEMPORÁRIO: mostra exatamente o que está guardado no servidor
  // pra um pedido específico, em cada etapa do caminho — só administrador.
  const DEBUG_ON = process.env.ENABLE_DEBUG === "1"; // diagnósticos ficam DESLIGADOS por padrão (ENABLE_DEBUG=1 liga)
  if (pathname === "/api/debug-pedido" && method === "GET" && DEBUG_ON) {
    if (!(await exigir(req, res, ["admin"]))) return;
    const ped = new URL(req.url, "http://localhost").searchParams.get("pedido");
    if (!ped) return sendJson(res, 400, { error: "informe ?pedido=NUMERO" });
    try {
      const base = await dashboardOrdersCarregar();
      const noBanco = base ? (base.orders || []).find((o) => String(o.pedido) === String(ped)) : null;
      const idx = await indiceCarregar().catch(() => null);
      const noIndice = idx && idx.pedidos ? idx.pedidos[String(ped).replace(/\D/g, "").replace(/^0+/, "")] : null;
      return sendJson(res, 200, {
        pedidoBuscado: ped,
        baseTemDados: Boolean(base), baseSavedAt: base ? base.savedAt : null, totalPedidosNaBase: base ? (base.orders || []).length : 0,
        encontradoNaBaseDoDashboard: Boolean(noBanco), noBanco,
        encontradoNoIndiceDeBipar: Boolean(noIndice), noIndice,
      });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro no diagnóstico")); }
  }

  if (pathname === "/api/debug-fs" && method === "GET" && DEBUG_ON) {
    if (!(await exigir(req, res, ["admin"]))) return;
    let listing = [];
    try { listing = fs.readdirSync(PUBLIC_DIR); } catch (e) { listing = ["ERRO ao listar: " + e.message]; }
    return sendJson(res, 200, { __dirname, PUBLIC_DIR, arquivosEncontrados: listing, indexExiste: fs.existsSync(path.join(PUBLIC_DIR, "index.html")), bundleExiste: fs.existsSync(path.join(PUBLIC_DIR, "bundle.js")), cwd: process.cwd() });
  }

  if (pathname === "/api/session" && method === "GET") {
    const s = await getSession(req);
    return sendJson(res, 200, { needsPassword: !SEM_SENHA_ABERTO, authed: Boolean(s), role: s ? s.role : null, usuario: s ? s.usuario : "", nome: s ? s.nome : "", perfis: s ? (s.perfis || []) : [] });
  }

  if (pathname === "/api/login" && method === "POST") {
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { ok: false, error: e.message }); }
    if (!APP_PASSWORD) {
      if (SEM_SENHA_ABERTO) return sendJson(res, 200, { ok: true, role: "admin", usuario: "admin", nome: "Administrador", note: "sem senha configurada" });
      return sendJson(res, 503, { ok: false, error: "Servidor sem senha de administrador (APP_PASSWORD) configurada. Configure no Render e reinicie." });
    }
    const usuario = String((body && body.usuario) || "").trim().toLowerCase().slice(0, 60);
    const password = String((body && body.password) || "").slice(0, 200);
    const chave = `${ipDe(req)}|${usuario || "admin"}`;
    const chaveConta = `conta|${usuario || "admin"}`; // vale POR CONTA, de qualquer IP: girar o IP não escapa dele
    const logUsuario = (usuario || "admin").replace(/[^a-z0-9._-]/g, "?");
    if (bloqueado(chave) || bloqueadoN(chaveConta, 30)) { console.warn(`[login] BLOQUEADO usuario=${logUsuario} ip=${ipDe(req)}`); return sendJson(res, 429, { ok: false, error: "Muitas tentativas erradas. Aguarde alguns minutos e tente de novo." }); }
    let sess = null, sv = 0;
    if (password) {
      if (!usuario || usuario === "admin") {
        if (timingSafeEqualStr(password, APP_PASSWORD)) sess = ADMIN();
      } else {
        const u = await achaUsuario(usuario);
        if (u && u.ativo !== false) { if (await verificaSenha(password, u)) { sess = { usuario: u.usuario, nome: u.nome, role: "operador", perfis: perfisDe(u) }; sv = u.sv || 0; } }
        else await hashSenha(password, "00".repeat(16)); // gasta o mesmo tempo, não revela se o usuário existe
      }
    }
    if (!sess) { registraFalha(chave); registraFalha(chaveConta); console.warn(`[login] falha usuario=${logUsuario} ip=${ipDe(req)}`); return sendJson(res, 401, { ok: false, error: "Usuário ou senha incorretos." }); }
    falhas.delete(chave); falhas.delete(chaveConta);
    console.log(`[login] ok usuario=${logUsuario} ip=${ipDe(req)}`);
    colocarCookie(req, res, sess, sv);
    return sendJson(res, 200, { ok: true, role: sess.role, usuario: sess.usuario, nome: sess.nome, perfis: sess.perfis || [] });
  }

  if (pathname === "/api/logout" && method === "POST") {
    try { const tk = verificarToken(parseCookies(req.headers.cookie)[SESSION_COOKIE]); if (tk) tokensRevogados.set(tk.jti, tk.exp); } catch { /* sem token válido: nada a revogar */ }
    res.setHeader("Set-Cookie", [`${SESSION_COOKIE}=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/`, `sc9_auth=; HttpOnly; SameSite=Lax; Max-Age=0; Path=/`]);
    return sendJson(res, 200, { ok: true });
  }

  // ---- gestão de acessos (só administrador) ----
  if (pathname === "/api/usuarios" && method === "GET") {
    if (!(await exigir(req, res, ["admin"]))) return;
    try { return sendJson(res, 200, { usuarios: (await carregarUsuarios(false)).map(usuarioPublico) }); } // cópia de até 10 s (a gravação atualiza na hora): sem reler/parsear o arquivo a cada consulta
    catch (e) { return sendJson(res, 500, erroPublico(e, "erro interno")); }
  }
  if (pathname === "/api/usuarios" && method === "POST") {
    const sess = await exigir(req, res, ["admin"]); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    body = body || {};
    const login = String(body.usuario || "").trim().toLowerCase();
    const senha = String(body.senha || "");
    try {
      const lista = await alterarUsuarios(async (users) => {
        const idx = users.findIndex((u) => u.usuario === login);
        const novaSenha = async (u) => {
          if (senha.length < 8 || senha.length > 100) throw new ErroHttp(400, "A senha precisa ter pelo menos 8 caracteres.");
          if (/^(.)\1+$/.test(senha) || senha.toLowerCase() === login || ["12345678", "123456789", "1234567890", "password", "senha123", "senha1234", "qwertyui", "abcd1234", "11111111"].includes(senha.toLowerCase())) throw new ErroHttp(400, "Escolha uma senha menos óbvia (não use sequências, repetições ou o próprio usuário).");
          u.salt = crypto.randomBytes(16).toString("hex");
          u.hash = await hashSenha(senha, u.salt);
          u.sv = (u.sv || 0) + 1; // derruba sessões abertas com a senha antiga
        };
        if (body.acao === "criar") {
          if (!LOGIN_RE.test(login) || login === "admin") throw new ErroHttp(400, "Usuário inválido: use de 3 a 30 letras minúsculas, números, ponto, traço ou _ (e não pode ser \"admin\").");
          const nome = String(body.nome || "").trim();
          if (nome.length < 2 || nome.length > 60) throw new ErroHttp(400, "Informe o nome da pessoa (2 a 60 letras).");
          if (idx >= 0) throw new ErroHttp(409, "Já existe um acesso com esse usuário.");
          const perfis = Array.isArray(body.perfis) ? body.perfis.filter((x) => PERFIS.includes(x)) : ["controle0201"];
          if (!perfis.length) throw new ErroHttp(400, "Escolha pelo menos uma tela para essa pessoa usar.");
          const u = { usuario: login, nome, perfis, ativo: true, sv: 0, criadoEm: new Date().toISOString() };
          await novaSenha(u); u.sv = 0;
          users.push(u);
          return users;
        }
        if (idx < 0) throw new ErroHttp(404, "Usuário não encontrado.");
        if (body.acao === "senha") { await novaSenha(users[idx]); return users; }
        if (body.acao === "perfis") {
          const perfis = Array.isArray(body.perfis) ? body.perfis.filter((x) => PERFIS.includes(x)) : [];
          if ((users[idx].perfis || []).includes("distribuicao") && !perfis.includes("distribuicao")) perfis.push("distribuicao"); // idem: a tela de Acessos não conhece o perfil da Distribuição (quem concede e tira é /api/distribuicao/acesso)
          if ((users[idx].perfis || []).includes("gestao_setor") && !perfis.includes("gestao_setor")) perfis.push("gestao_setor"); // a tela de Acessos não conhece este perfil: editar as outras telas não pode tirá-lo (quem tira é a configuração da central)
          if ((users[idx].perfis || []).includes("conferencia_erros") && !perfis.includes("conferencia_erros")) perfis.push("conferencia_erros"); // idem: quem tira é a aba "Conferência de erros" (Configuração e acessos)
          if (!perfis.length) throw new ErroHttp(400, "Escolha pelo menos uma tela para essa pessoa usar.");
          users[idx].perfis = perfis; return users;
        }
        if (body.acao === "desativar") { users[idx].ativo = false; users[idx].sv = (users[idx].sv || 0) + 1; return users; }
        if (body.acao === "ativar") { users[idx].ativo = true; return users; }
        if (body.acao === "apagar") { users.splice(idx, 1); return users; }
        throw new ErroHttp(400, "Ação inválida.");
      });
      return sendJson(res, 200, { ok: true, usuarios: lista.map(usuarioPublico) });
    } catch (e) {
      if (e instanceof ErroHttp) return sendJson(res, e.status, { error: e.message });
      console.error("Erro em /api/usuarios:", e);
      return sendJson(res, 500, erroPublico(e, "erro ao salvar usuários"));
    }
  }

  // ---- snapshot do SC9 (só administrador) ----
  if (pathname === "/api/save" && method === "POST") {
    if (!(await exigir(req, res, ["admin"]))) return;
    let payload;
    try { payload = await readJsonBody(req); liberarMemoria(); internarSnapshot(payload); liberarMemoria(); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    if (!payload || !Array.isArray(payload.orders)) {
      return sendJson(res, 400, { error: "payload inválido — esperado { orders, items, itemNames, warehousesPresent, cutoff }" });
    }
    payload.savedAt = new Date().toISOString();
    try {
      const avisosSave = []; // o que não foi gravado entra na resposta (antes só ia para o log e a resposta dizia ok)
      const antesDoSave = await pesquisa().capturar(); // carga que estava salva (ponto de partida da comparação de bloqueios, só na 1ª vez)
      const info = await saveSnapshot(payload); liberarMemoria();
      await pesquisa().aoSalvar(payload, antesDoSave); // hora de cada base e pedidos bloqueados da carga (cargas-meta.json); nunca derruba o salvamento
      produtosIdx.checadoEm = 0; // novo snapshot/saldo: a busca de produtos das vendedoras confere o índice na próxima consulta
      // guarda À PARTE só o saldo por lote: é tudo que o operador do controle recebe
      if (Array.isArray(payload.saldoPorLote)) {
        try { await objSave(SALDO_OBJ, { saldoPorLote: payload.saldoPorLote, savedAt: payload.savedAt }); }
        catch (e) { console.error("Erro ao salvar saldo por lote:", e); avisosSave.push("saldo por lote não foi gravado"); }
        produtosIdx.savedAt = ""; produtosIdx.checadoEm = 0; // o saldo acabou de mudar: o índice de produtos precisa ser refeito
      }
      let saida = null, indiceSave = null, expedicao = null;
      try { // índice de pedidos (é o que o conferente consulta ao bipar)
        const idx = montarIndicePedidos(payload);
        indiceSave = idx;
        await objSave(INDICE_OBJ, idx); liberarMemoria();
        indicePor(idx); saida = await saidaReconciliar(idx); // e revê os bipes já guardados com o SC9 novo
      } catch (e) { console.error("Erro ao montar índice / reconciliar a saída:", e); avisosSave.push("índice de pedidos não foi atualizado"); }
      try { // faturados por dia (pedidos com nota fiscal, no dia da emissão) saem da própria base: o histórico não depende mais de exportar
        const AH = require("./atraso-historico.js");
        const fat = AH.faturadosDaBase(payload.orders, payload.faturamento, (iso) => { const d = iso ? new Date(iso) : null; return d && !isNaN(d) ? diaSP(d) : ""; }, ARMAZENS_GERAL);
        if (Object.keys(fat).length) await guardarDespacho(AH, {}, fat);
      } catch (e) { console.error("Erro ao gravar os faturados por dia:", e); avisosSave.push("faturados por dia não foram atualizados"); }
      if (expDisponivel()) try { // Recebimento da expedição acompanha o SC9: nota/cliente/transportadora que faltavam, pedidos da Entrega sem recebimento e saída confirmada
        expedicao = await expSincronizarAoSalvar(payload, indiceSave || montarIndicePedidos(payload));
      } catch (e) { console.error("Erro ao sincronizar o recebimento da expedição com a Entrega:", e); avisosSave.push("recebimento da expedição não foi sincronizado com a Entrega"); }
      try {
        // Só os pedidos do Cambuci, com o que o dashboard precisa (liberação,
        // pickEnd, confEnd, nf, status, transportadora, peças). Guardado à
        // parte do resto — é a base que o /api/dashboard usa, recalculando NA
        // HORA a cada consulta (não só quando alguém sobe um SC9 novo). Assim,
        // quem bipa um pedido na Saída p/ Expedição vê o dashboard reagir
        // na hora, mesmo sem um SC9 novo — sobe o SC9 de novo só quando o
        // pedido em si mudar de verdade (separou, conferiu, saiu NF).
        // "IMPLACIL" no nome do cliente é transferência interna entre unidades
        // da própria empresa, não venda de verdade — mesma regra já usada nos
        // consolidados em Excel. Fica de fora de todo o dashboard/TV.
        const ehTransferenciaInterna = (nome) => /IMPLACIL/i.test(String(nome || ""));
        const gravarDashArmazem = async (arm) => {
        const pedidosExcluidos = new Set(
          (payload.orders || []).filter((o) => armSemAcento(o.armazem) === arm && ehTransferenciaInterna(o.nome)).map((o) => String(o.pedido))
        );
        // pedido já expedido (status "Enviado") e liberado há mais de 7 dias
        // nunca mais muda e não aparece em NADA do dashboard ao vivo (nem
        // pendência, nem "hoje", nem gargalo) — só pesa a chamada de rede pro
        // Supabase à toa, carregando/salvando o mesmo histórico morto a cada
        // SC9 novo. Um SC9 real acumula meses de pedidos já resolvidos; sem
        // esse corte, o objeto salvo cresce sem parar.
        const SETE_DIAS_MS = 7 * 86400000;
        const corteAntigo = Date.now() - SETE_DIAS_MS;
        const relevante = (o) => o.status !== "Enviado" || !o.dt || new Date(o.dt).getTime() >= corteAntigo;
        const ordersCambuci = (payload.orders || [])
          .filter((o) => armSemAcento(o.armazem) === arm && !ehTransferenciaInterna(o.nome) && relevante(o))
          .map((o) => ({ pedido: o.pedido, dt: o.dt, dtLiberacaoHora: o.dtLiberacaoHora, pickStart: o.pickStart, pickEnd: o.pickEnd, confEnd: o.confEnd, nf: o.nf, status: o.status, qt: (typeof o.qt === "number" && !isNaN(o.qt) && o.qt > 0) ? o.qt : 0, transportadora: o.transportadora, nome: o.nome }));
        // top itens do Cambuci por quantidade liberada — só o suficiente pro
        // ranking (top 10, guarda uma folga além do top 5 mostrado na tela),
        // não a lista de itens inteira (isso pesaria o payload à toa).
        const qtdPorProduto = new Map();
        for (const it of payload.items || []) {
          if (armSemAcento(it.armazem) !== arm || pedidosExcluidos.has(String(it.pedido))) continue;
          qtdPorProduto.set(it.produto, (qtdPorProduto.get(it.produto) || 0) + Math.max(0, Number(it.qt) || 0));
        }
        const nomesItem = new Map((payload.itemNames || []).map(([k, v]) => [String(k), String(v)]));
        const topItens = [...qtdPorProduto.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10)
          .map(([produto, qtd]) => ({ produto, nome: nomesItem.get(String(produto)) || "", qtd }));
        // só os valores/datas de NF dos pedidos que sobraram acima — guardar
        // o histórico inteiro de notas (que pode ter milhares) à toa, pra
        // pedidos que nem aparecem mais no dashboard, só pesava o objeto salvo.
        const nfsRelevantes = new Set(ordersCambuci.filter((o) => o.nf).map((o) => String(o.nf)));
        const valoresPorNFSlim = (payload.valores || []).filter(([k]) => nfsRelevantes.has(String(k)));
        const faturamentoPorNFSlim = (payload.faturamento || []).filter(([k]) => nfsRelevantes.has(String(k)));
        await objSave(DASH_ARMAZENS[arm].orders, { savedAt: payload.savedAt, sc5PorPedido: payload.sc5PorPedido || [], orders: ordersCambuci, topItens, valoresPorNF: valoresPorNFSlim, faturamentoPorNF: faturamentoPorNFSlim });
        dashboardOrdersGeneration[arm]++; if (arm === "Tambore") dashboardOrdersCacheTb = null; else dashboardOrdersCache = null; invalidarMonitor(arm); // força reler/recalcular com a base nova
        await dashboardRegistrarSincronizacao(arm);
      };
        await gravarDashArmazem("Cambuci");
        try {
          // Monitor ao vivo do Tamboré: mesma base, só com os pedidos do Tamboré (separada da do Cambuci, que não muda)
          await gravarDashArmazem("Tambore");
        } catch (e) { console.error("Erro ao salvar a base do dashboard do Tamboré:", e); avisosSave.push("base do monitor do Tamboré não foi gravada"); }
      } catch (e) { console.error("Erro ao salvar a base do dashboard:", e); avisosSave.push("base do dashboard não foi gravada"); }
      try {
        // Valor faturado GERAL do mês — TODOS os armazéns juntos (Cambuci,
        // Tamboré, BH, RJ, DF, CE), não só Cambuci, e não só hoje: é o mês
        // inteiro, pra comparar com a meta mensal. Mesma exclusão da
        // transferência interna (Implacil) aplicada aqui também.
        const valoresPorNF = new Map((payload.valores || []).map(([k, v]) => [String(k), v]));
        const faturamentoPorNF = new Map((payload.faturamento || []).map(([k, v]) => [String(k), v]));
        // mês de REFERÊNCIA: o mês com mais notas emitidas nesse SC9, não
        // necessariamente o mês do calendário de hoje. Sem isso, no primeiro
        // dia de um mês novo — antes do primeiro SC9 daquele mês ser subido —
        // o valor faturado ficava vazio mesmo tendo dado real e válido do mês
        // anterior, só porque "hoje" já virou a página do calendário.
        const contagemPorMes = new Map();
        for (const ts of faturamentoPorNF.values()) {
          const mes = mesSP(new Date(ts));
          contagemPorMes.set(mes, (contagemPorMes.get(mes) || 0) + 1);
        }
        let mesReferencia = mesSP();
        let maiorContagem = 0;
        for (const [mes, n] of contagemPorMes) if (n > maiorContagem) { maiorContagem = n; mesReferencia = mes; }
        let valorMes = 0, pedidosComValorMes = 0;
        const vistos = new Set(); // uma NF só conta uma vez, mesmo com várias linhas/itens do mesmo pedido
        for (const o of payload.orders || []) {
          if (!ARMAZENS_GERAL.has(o.armazem)) continue;
          if (/IMPLACIL/i.test(String(o.nome || ""))) continue;
          if (!o.nf || vistos.has(String(o.nf))) continue;
          const emissao = faturamentoPorNF.get(String(o.nf));
          if (!emissao || mesSP(new Date(emissao)) !== mesReferencia) continue;
          const v = valoresPorNF.get(String(o.nf));
          const valor = v ? (v.fatura ?? v.mercad) : null;
          if (typeof valor !== "number" || isNaN(valor)) continue;
          vistos.add(String(o.nf));
          valorMes += valor; pedidosComValorMes++;
        }
        await objSave(VALOR_GERAL_OBJ, { mes: mesReferencia, valorMes: pedidosComValorMes > 0 ? valorMes : null, notasContadas: pedidosComValorMes, atualizadoEm: new Date().toISOString() });
      } catch (e) { console.error("Erro ao calcular o valor faturado geral:", e); avisosSave.push("valor faturado do mês não foi gravado"); }
      return sendJson(res, 200, { ok: true, ...info, orders: payload.orders.length, saida, ...(expedicao && (expedicao.preenchidos || expedicao.criados || expedicao.confirmados) ? { expedicao } : {}), ...(avisosSave.length ? { avisos: avisosSave } : {}) });
    } catch (e) {
      console.error("Erro ao salvar snapshot:", e);
      return sendJson(res, 500, erroPublico(e, "erro ao salvar"));
    }
  }
  if (pathname === "/api/load" && method === "GET") {
    if (!(await exigir(req, res, ["admin"]))) return;
    try {
      const data = await loadSnapshot();
      if (!data) return sendJson(res, 404, { error: "nenhum snapshot salvo ainda" });
      return await sendCachedSnapshot(req, res, data);
    } catch (e) {
      console.error("Erro ao carregar snapshot:", e);
      return sendJson(res, 500, erroPublico(e, "erro ao carregar"));
    }
  }

  // Link do Histórico de Atraso para ver sem senha: um código longo e aleatório (guardado em atraso-link.json) vai no endereço
  // (/historico-atraso.html?k=CÓDIGO). Só dá leitura. O administrador gera, troca (o antigo para de valer) ou desativa.
  async function linkAtrasoValido(req) {
    const k = String(new URL(req.url, "http://x").searchParams.get("k") || "");
    if (!k) return false;
    // (o código tem 192 bits: adivinhar é inviável, e o limite de requisições por IP já vale para tudo)
    const dado = await objLoad("atraso-link.json", { fresh: true }).catch(() => null);
    return Boolean(dado && dado.token && k.length === String(dado.token).length && timingSafeEqualStr(k, String(dado.token)));
  }

  // Despacho por dia para a página do histórico: pedidos e peças da planilha de Entrega, enviados junto da foto quando o atraso é
  // exportado no SC9. Ficam em atraso-expedicao-AAAA-MM.json; a página só muda quando o atraso é exportado.
  const expedicaoDoMes = async (mes) => {
    const dado = await objLoad("atraso-expedicao-" + mes + ".json", { fresh: true });
    return (dado && dado.dias) || {};
  };
  // Pedidos faturados por dia (data de emissão da nota na aba SF2): mesmo arquivo do mês, campo "faturados".
  const faturadosDoMes = async (mes) => {
    const dado = await objLoad("atraso-expedicao-" + mes + ".json", { fresh: true });
    return (dado && dado.faturados) || {};
  };
  // Onde cada pedido das fotos aparece na Saída p/ Expedição (1º registro): { pedido: ISO }. Fica guardado em atraso-saidas.json
  // para não se perder quando o administrador exporta e apaga dias antigos da saída.
  // Ocorrências da expedição (lista compartilhada). Na primeira leitura entram as 3 linhas que a expedição já tinha.
  async function ocorrenciasLinhas() {
    const Oc = require("./ocorrencias-store.js");
    let dado = await objLoadParaGravar("ocorrencias-expedicao.json");
    if (!dado) {
      await comFila("ocorrencias", async () => {
        dado = await objLoadParaGravar("ocorrencias-expedicao.json");
        if (!dado) { dado = { linhas: Oc.linhasIniciais(Date.now()) }; await objSave("ocorrencias-expedicao.json", dado); }
      });
    }
    return Oc.normalizarLista(dado);
  }
  const ocorrenciasParaRastreio = async () => {
    const c = rastreioCache.ocorrencias;
    if (c && Date.now() - c.at < RASTREIO_TTL_MS) return c.linhas;
    const linhas = await ocorrenciasLinhas();
    rastreioCache.ocorrencias = { at: Date.now(), linhas };
    return linhas;
  };
  // Versão enxuta para a página do histórico de atraso (cruza pela nota fiscal do pedido).
  const ocorrenciasParaPagina = async () => (await ocorrenciasLinhas()).map((l) => ({ nf: l.nf, pedido: l.pedido || "", dataOcorrencia: l.dataOcorrencia, tipo: l.tipo || "", detalhes: l.detalhes, responsavel: l.responsavel, solucao: l.solucao, dataSolucao: l.dataSolucao, id: l.id, atualizadoEm: l.atualizadoEm }));
  // Onde cada pedido procurado aparece pela 1ª vez na Saída (guardado em atraso-saidas.json, que sobrevive à exportação/exclusão de dias antigos).
  // Antes, CADA consulta (pedidos fixados: 1 por minuto por tela aberta) copiava o arquivo inteiro (até ~100 mil pedidos), varria todos os bipes de
  // todos os dias e reparseava o arquivo (se passasse de 3 MB, baixava de novo do Supabase). Agora: cópia compartilhada do arquivo (objLoadLeitura),
  // mapa pronto dos bipes (saidaIndices) e só os pedidos procurados são consultados; o arquivo só é regravado quando algo muda de verdade.
  let atrasoSaidasPodadoEm = 0;
  async function saidasDosPedidos(meses) {
    const procurados = new Set();
    for (const m of Object.values(meses)) for (const r of Object.values(m.dias || {})) for (const it of r.itens || []) { const n = normalizarPedido(it[0]); if (n) procurados.add(n); }
    if (!procurados.size) return {};
    return comFila("atraso-saidas", async () => {
      const { primeiro } = await saidaIndices();
      const limite = new Date(Date.now() - 120 * 24 * 3600 * 1000).toISOString();
      // só poda o que ninguém está procurando: senão o pedido antigo era reincluído e podado de novo a cada consulta (e a saída sumia da resposta)
      const analisar = (dado, podar) => {
        const base = (dado && dado.pedidos) || {};
        const novos = {}; let mudou = false;
        for (const n of procurados) {
          const c = primeiro.get(n), g = base[n];
          if (c && (!g || c < g)) { novos[n] = c; mudou = true; }
        }
        let podados = [];
        if (podar) { for (const k of Object.keys(base)) if (base[k] < limite && !procurados.has(k)) podados.push(k); if (podados.length) mudou = true; }
        return { base, novos, podados, mudou };
      };
      // consulta comum: lê da cópia compartilhada; a poda (varre o arquivo todo) roda no máximo a cada 10 min; só quem vai GRAVAR confere com o armazenamento antes (não sobrescreve escrita feita fora do app)
      const podar = Date.now() - atrasoSaidasPodadoEm > 10 * 60 * 1000;
      let r = analisar(await objLoadLeitura("atraso-saidas.json"), podar);
      if (podar) atrasoSaidasPodadoEm = Date.now();
      let guardado = r.base;
      if (r.mudou) {
        const atual = await objLoadParaGravar("atraso-saidas.json");
        const r2 = analisar(atual, true);
        guardado = Object.assign({}, r2.base, r2.novos);
        for (const k of r2.podados) delete guardado[k];
        if (r2.mudou) await objSave("atraso-saidas.json", { pedidos: guardado });
      }
      const saida = {};
      for (const n of procurados) { const c = primeiro.get(n), g = guardado[n]; const v = c && (!g || c < g) ? c : g; if (v) saida[n] = v; }
      return saida;
    });
  }
  async function guardarDespacho(AtrasoHistorico, despachados, faturados) {
    const porMes = {}, fatPorMes = {};
    for (const [dia, v] of Object.entries(despachados)) (porMes[dia.slice(0, 7)] = porMes[dia.slice(0, 7)] || {})[dia] = v;
    for (const [dia, v] of Object.entries(faturados || {})) (fatPorMes[dia.slice(0, 7)] = fatPorMes[dia.slice(0, 7)] || {})[dia] = v;
    for (const mes of new Set([...Object.keys(porMes), ...Object.keys(fatPorMes)])) {
      const nome = "atraso-expedicao-" + mes + ".json";
      await comFila(nome, async () => {
        const atual = await objLoadParaGravar(nome);
        const novo = { mes, dias: AtrasoHistorico.mesclarDespachados(atual && atual.dias, porMes[mes]) };
        const fat = AtrasoHistorico.mesclarDespachados(atual && atual.faturados, fatPorMes[mes]);
        if (Object.keys(fat).length) novo.faturados = fat;
        await objSave(nome, novo);
      });
    }
  }

  // ---------- Área das vendedoras: rastreio do pedido + pedidos de prioridade (link à parte: /vendedoras.html?k=CÓDIGO) ----------
  // O código é só das vendedoras (arquivo próprio, vendedoras-link.json): o link do histórico de atraso não abre isto, nem o contrário.
  // Só devolve o que a vendedora pode ver (sem valor, sem nomes de separador/conferente, sem itens) e tem limites duros por IP.
  async function linkVendedorasValido(req) {
    const k = String(new URL(req.url, "http://x").searchParams.get("k") || "");
    if (!k) return false;
    const dado = await objLoad("vendedoras-link.json", { fresh: true }).catch(() => null);
    return Boolean(dado && dado.token && k.length === String(dado.token).length && timingSafeEqualStr(k, String(dado.token)));
  }
  const prioridadesLinhas = async () => require("./prioridades-store.js").normalizarLista(await objLoad("prioridades-vendedoras.json", { fresh: true }));
  // Pedido de prioridade de um pedido que já foi despachado não faz mais sentido: conclui sozinho (no máximo 1x por minuto).
  const fecharPrioridadesDespachadas = async () => {
    if (Date.now() - ultimoFechamentoPrioridades < 60000) return;
    ultimoFechamentoPrioridades = Date.now();
    try {
      const P = require("./prioridades-store.js");
      const ativos = (await prioridadesLinhas()).filter((l) => P.ATIVOS.includes(l.status));
      if (!ativos.length) return;
      const Rastreio = require("./rastreio.js");
      const snap = await loadSnapshot().catch(() => null);
      const saidas = await saidasDosPedidos({ p: { dias: { hoje: { itens: ativos.map((l) => [l.pedido]) } } } }).catch(() => ({}));
      const despachados = new Set(ativos.filter((l) => { const r = Rastreio.montarRastreio(snap, l.pedido, { saidaIso: saidas[l.pedido] || "", ocorrencias: [], agora: new Date() }); return r.achado && r.resumo.nivel === "concluido"; }).map((l) => l.pedido));
      if (!despachados.size) return;
      await comFila("prioridades-vendedoras", async () => {
        const atual = await objLoadParaGravar("prioridades-vendedoras.json");
        const feito = P.fecharDespachados(P.normalizarLista(atual), despachados, Date.now());
        if (feito.mudou) await gestao().salvarPrioridades(feito.linhas, Date.now());
      });
    } catch (e) { console.error("Erro ao concluir prioridades despachadas:", e); }
  };
  // Saída de vários pedidos de uma vez, com cache de 20 s por pedido (inclusive "ainda não saiu"). Em erro devolve {} e não guarda nada.
  const saidasEmCache = async (pedidos) => {
    const agora = Date.now(), saida = {}, faltam = [];
    for (const p of pedidos) {
      const c = rastreioCache.saidas.get(p);
      if (c && agora - c.at < RASTREIO_TTL_MS) { if (c.iso) saida[p] = c.iso; } else faltam.push(p);
    }
    if (faltam.length) {
      const novo = await saidasDosPedidos({ r: { dias: { hoje: { itens: faltam.map((p) => [p]) } } } }).catch(() => null);
      if (novo) {
        if (rastreioCache.saidas.size > 3000) for (const [k, v] of rastreioCache.saidas) if (agora - v.at >= RASTREIO_TTL_MS) rastreioCache.saidas.delete(k);
        for (const p of faltam) { rastreioCache.saidas.set(p, { at: agora, iso: novo[p] || "" }); if (novo[p]) saida[p] = novo[p]; }
      }
    }
    return saida;
  };
  const rastrearPedido = async (pedidoDigitado, linhasOcorrencias) => {
    const Rastreio = require("./rastreio.js");
    const snap = await loadSnapshot().catch(() => null);
    const pedido = Rastreio.normalizarPedido(pedidoDigitado);
    let nomeTransp = null;
    try { nomeTransp = require("./consolidado.js").nomeTransportadora; } catch (e) { nomeTransp = null; }
    const saidas = pedido ? await saidasEmCache([pedido]) : {};
    const r = Rastreio.montarRastreio(snap, pedido, { saidaIso: saidas[pedido] || "", ocorrencias: linhasOcorrencias || [], agora: new Date(), nomeTransportadora: nomeTransp });
    try { // a expedição bipou o pedido: é a confirmação de que ela já está com ele (mesma base do painel da expedição); só a data/hora, sem nome de quem bipou
      const hojeR = diaSP();
      for (const dia of recebDiasJanela(hojeR, RECEB_DIAS_DUP)) {
        const ex = recebVisiveis((await recebCarregar(dia)).entries).find((e) => e.pedido === pedido && e.origem !== "entrega" && e.recebidoEm);
        if (ex) { r.expedicaoRecebeu = { em: ex.recebidoEm }; break; }
      }
    } catch (e) { /* sem a confirmação da expedição: o resto do rastreio continua valendo */ }
    r.espera = null; // "onde mais demorou" não vai para a vendedora: a etapa mais lenta nem sempre é onde está o problema
    return r;
  };

  // Etapa do pedido (nao_separado ... despachado, nao_achado) e o aviso de "ainda dá tempo / já andou" para o cancelar/segurar: só acrescentados ao rastreio, que não muda.
  const entregarAnexo = async (resposta, linha, anexo, daEquipe) => {
    const A = require("./solicitacoes-anexos.js");
    if (resposta.destroyed || resposta.req.socket.destroyed) return; // quem desistiu não ocupa vaga (o "close" já passou)
    // a equipe tem 2 vagas a mais: leitores lentos pelo link não deixam a logística sem baixar
    if (downloadsDeAnexo >= MAX_DOWNLOADS_DE_ANEXO_JUNTOS + (daEquipe ? 2 : 0)) return sendJson(resposta, 429, { error: "Há muitos arquivos sendo baixados agora. Tente de novo em instantes." });
    downloadsDeAnexo++;
    let solta = false, prazo = null;
    const soltar = () => { if (!solta) { solta = true; downloadsDeAnexo--; clearTimeout(prazo); } };
    prazo = setTimeout(() => { soltar(); resposta.destroy(); }, PRAZO_DO_ENVIO_MS);
    resposta.once("close", soltar);
    const guardado = anexo.removidoEm ? null : await objLoad(A.nomeDoObjeto(anexo.id));
    if (!guardado || !guardado.b64) return sendJson(resposta, 410, { error: "Este anexo não está mais guardado (os arquivos ficam " + A.DIAS_RETENCAO + " dias)." });
    const bytes = Buffer.from(guardado.b64, "base64");
    resposta.writeHead(200, A.cabecalhos(linha, anexo, bytes.length));
    return resposta.end(bytes);
  };
  // Ligações do bot de WhatsApp com o resto do sistema: a MESMA consulta da Central das vendedoras e a MESMA lista de solicitações (item "via WhatsApp" em nome da vendedora cadastrada).
  const whatsappCtx = () => ({
    rastrear: async (p, oc) => comEtapa(await rastrearPedido(p, oc)),
    ocorrencias: () => ocorrenciasParaRastreio(),
    solicitacoesLer: () => solicLinhas(),
    solicitacoes: async (corpo) => {
      const SS = require("./solicitacoes-store.js");
      let r;
      await comFila("solicitacoes-vendedoras", async () => {
        const atual = await objLoadParaGravar(SOLIC_OBJ);
        const feito = SS.aplicar(SS.normalizarLista(atual), corpo, "Bot de WhatsApp", Date.now());
        if (feito.erro) { r = { erro: feito.erro, limite: Boolean(feito.limite) }; return; }
        r = feito.resultado;
        await objSave(SOLIC_OBJ, { linhas: feito.linhas });
      });
      return r;
    }
  });
  const comEtapa = (r) => { const SS = require("./solicitacoes-store.js"), etapa = SS.etapaDoRastreio(r); return Object.assign({}, r, { etapa, avisoEtapa: SS.avisoDaEtapa(etapa) }); };
  // Acesso opcional das vendedoras (login + código, vendedoras-contas.js): a sessão vem no cabeçalho X-Vend-Token.
  const contasLinhas = async () => require("./vendedoras-contas.js").normalizarLista(await objLoad("vendedoras-contas.json", { fresh: true }));
  const contasLinhasParaGravar = async () => require("./vendedoras-contas.js").normalizarLista(await objLoadParaGravar("vendedoras-contas.json"));
  const loginsAtivos = async () => new Set((await contasLinhas()).filter((c) => c.ativo).map((c) => c.login)); // só conta existente e ativa conta como "com login" nas cotas
  const contaDoToken = async (req) => {
    const V = require("./vendedoras-contas.js");
    const sessao = V.lerSessao(SESSION_SECRET, req.headers["x-vend-token"]);
    return sessao ? V.contaDaSessao(await contasLinhas(), sessao) : null;
  };
  const nomeLimpo = (v) => String(v == null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
  // Liga à conta as solicitações que a vendedora já tinha feito neste aparelho (mesmo nome, ainda sem conta).
  const vincularAvisos = async (ids, conta) => {
    if (!Array.isArray(ids) || !ids.length) return;
    try {
      const A = require("./avisos-store.js");
      await comFila("avisos-vendedoras", async () => {
        const feito = A.vincularConta(A.normalizarLista(await objLoadParaGravar("avisos-vendedoras.json")), ids, conta.nome, conta.login);
        if (feito.mudou) await objSave("avisos-vendedoras.json", { linhas: feito.linhas });
      });
    } catch (e) { console.error("Erro ao ligar avisos à conta:", e); }
  };
  const vincularSolicitacoes = async (ids, conta) => {
    if (!Array.isArray(ids) || !ids.length) return;
    try {
      const P = require("./prioridades-store.js");
      await comFila("prioridades-vendedoras", async () => {
        const feito = P.vincularConta(P.normalizarLista(await objLoadParaGravar("prioridades-vendedoras.json")), ids, conta.nome, conta.login);
        if (feito.mudou) await objSave("prioridades-vendedoras.json", { linhas: feito.linhas });
      });
    } catch (e) { console.error("Erro ao ligar solicitações à conta:", e); }
  };
  // Central de solicitações (solicitacoes-store.js): arquivo próprio, separado das prioridades e dos avisos.
  const SOLIC_OBJ = "solicitacoes-vendedoras.json";
  const solicLinhas = async () => require("./solicitacoes-store.js").normalizarLista(await objLoad(SOLIC_OBJ, { fresh: true }));
  const vincularSolic = async (ids, conta) => {
    if (!Array.isArray(ids) || !ids.length) return;
    try {
      const SS = require("./solicitacoes-store.js");
      await comFila("solicitacoes-vendedoras", async () => {
        const feito = SS.vincularConta(SS.normalizarLista(await objLoadParaGravar(SOLIC_OBJ)), ids, conta.nome, conta.login);
        if (feito.mudou) await objSave(SOLIC_OBJ, { linhas: feito.linhas });
      });
    } catch (e) { console.error("Erro ao ligar solicitações da central à conta:", e); }
  };

  // Pedidos com linha bloqueada (crédito/estoque) no SC9: só leitura do snapshot; as linhas bloqueadas continuam fora de todas as contas.
  const listaBloqueados = async (consulta) => {
    const snap = await loadSnapshot(); // erro de leitura vira 500: nunca "carregue o SC9 de novo" por falha passageira
    const B = require("./bloqueados.js"), m = String(consulta.get("motivo") || "");
    return B.listar(snap, { agora: new Date(), motivo: ["credito", "estoque", "ambos"].includes(m) ? m : "", filial: String(consulta.get("filial") || "").slice(0, 20), busca: consulta.get("busca") || "", soContagem: consulta.get("contar") === "1" }); // contar=1: só o total, para o cartão do Início
  };
  if (pathname.startsWith("/api/whatsapp/") && await whatsappBot().tratar(req, res, pathname, method, whatsappCtx())) return; // bot de WhatsApp: mesma consulta da Central das vendedoras (whatsapp-bot-servidor.js)
  if (pathname.startsWith("/api/erros/") && await erros().tratar(req, res, pathname, method)) return; // aba "Conferência de erros" e painel "Qualidade da separação" (erros-servidor.js)
  if (ROTAS_PESQUISA.has(pathname) && await pesquisa().tratar(req, res, pathname, method)) return; // /api/risco-hoje, /api/saude-cargas, /api/bloqueados/mudancas (servidor-pesquisa.js)
  if (pathname.startsWith("/api/vendedoras/")) {
    const ip = ipDe(req);
    if (bloqueado("vend|" + ip)) return sendJson(res, 429, { error: "Muitas tentativas com código errado. Aguarde alguns minutos." });
    if (!(await linkVendedorasValido(req))) {
      registraFalha("vend|" + ip);
      return sendJson(res, 401, { error: "Este link não vale mais. Peça um link novo ao administrador do SC9." });
    }
    res.setHeader("Cache-Control", "no-store");
    const consulta = new URL(req.url, "http://x").searchParams;
    try {
      if (pathname === "/api/vendedoras/bloqueados" && method === "GET") {
        if (process.env.VENDEDORAS_LISTA_BLOQUEADOS !== "1") return sendJson(res, 404, { error: "Não encontrado." }); // a lista não é para as vendedoras: o bloqueio aparece só na consulta do pedido que elas digitam
        if (limiteVendedoras("vb|" + ip, 60, 60 * 1000)) return sendJson(res, 429, { error: "Muitas consultas seguidas. Aguarde um instante." });
        return sendJson(res, 200, await listaBloqueados(consulta));
      }
      if (pathname === "/api/vendedoras/pedido" && method === "GET") {
        if (limiteVendedoras("vc|" + ip, 120, 60 * 1000)) return sendJson(res, 429, { error: "Muitas consultas seguidas. Aguarde um instante." });
        const Rastreio = require("./rastreio.js");
        if (!Rastreio.normalizarPedido(consulta.get("pedido"))) return sendJson(res, 400, { error: "Digite o número do pedido (só números)." });
        const r = await rastrearPedido(consulta.get("pedido"), await ocorrenciasParaRastreio().catch(() => []));
        if (req.headers["x-vend-token"] && consulta.get("auto") !== "1") { const contaConsulta = await contaDoToken(req); if (contaConsulta) registrarConsultaVendedora(contaConsulta, r); } // só com acesso; a atualização automática não conta
        if (!r.achado && !r.bloqueio && limiteVendedoras("vn|" + ip, 40, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Muitas buscas sem resultado. Confira os números e tente de novo em alguns minutos." });
        // Resposta condicional (ETag do corpo): a atualização automática manda If-None-Match e, se nada mudou, recebe 304 sem corpo (quase zero de banda).
        const objPedido = comEtapa(r), corpoPedido = Buffer.from(JSON.stringify(objPedido), "utf8");
        const etagPedido = 'W/"' + crypto.createHash("sha256").update(corpoPedido).digest("hex").slice(0, 32) + '"';
        if (String(req.headers["if-none-match"] || "").split(",").map((x) => x.trim()).includes(etagPedido)) { enxugarCabecalhosJson(res); res.writeHead(304, { "ETag": etagPedido, "Cache-Control": "no-store", "Vary": "Accept-Encoding" }); return res.end(); }
        res.setHeader("ETag", etagPedido);
        return sendJson(res, 200, objPedido);
      }
      if (pathname === "/api/vendedoras/pedidos" && method === "GET") {
        // vários pedidos numa chamada só (a lista "Pedidos que você acompanha"): uma leitura de cada base, em vez de uma por pedido
        if (limiteVendedoras("vc|" + ip, 120, 60 * 1000)) return sendJson(res, 429, { error: "Muitas consultas seguidas. Aguarde um instante." });
        const Rastreio = require("./rastreio.js");
        const lista = [...new Set(String(consulta.get("pedidos") || "").split(",").map((x) => Rastreio.normalizarPedido(x)).filter(Boolean))].slice(0, 30);
        if (!lista.length) return sendJson(res, 400, { error: "Informe os números dos pedidos (só números)." });
        const ocorr = await ocorrenciasParaRastreio().catch(() => []);
        await saidasEmCache(lista); // aquece o cache de uma vez só; o rastreio de cada pedido lê dele
        const pedidos = [];
        for (const p of lista) pedidos.push(comEtapa(await rastrearPedido(p, ocorr)));
        return sendJson(res, 200, { pedidos });
      }
      if (pathname === "/api/vendedoras/conta") {
        const V = require("./vendedoras-contas.js");
        if (method === "GET") { const c = await contaDoToken(req); return sendJson(res, 200, { conta: c ? V.visaoPublica(c) : null }); }
        if (method !== "POST") return sendJson(res, 404, { error: "não encontrado" });
        let corpo;
        try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
        const acao = corpo && corpo.acao;
        const ids = Array.isArray(corpo && corpo.ids) ? corpo.ids.map(String).slice(0, 100) : [];
        const idsAvisos = Array.isArray(corpo && corpo.idsAvisos) ? corpo.idsAvisos.map(String).slice(0, 100) : [];
        const idsSolic = Array.isArray(corpo && corpo.idsSolic) ? corpo.idsSolic.map(String).slice(0, 100) : [];
        if (acao === "criar") {
          const login = V.normalizarLogin(corpo.login), nome = nomeLimpo(corpo.nome);
          if (!login) return sendJson(res, 400, { error: "Login: de 3 a 24 caracteres, só letras, números, ponto, hífen ou sublinhado." });
          if (nome.length < 2) return sendJson(res, 400, { error: "Diga seu nome para a equipe saber quem pediu." });
          const erroEmail = V.validarEmailCorporativo(corpo.email);
          if (erroEmail) return sendJson(res, 400, { error: erroEmail });
          const email = V.normalizarEmail(corpo.email);
          const erroCodigo = V.validarCodigo(corpo.codigo, login);
          if (erroCodigo) return sendJson(res, 400, { error: erroCodigo });
          if (limiteVendedoras("vcc|" + ip, 10, 60 * 60 * 1000) || limiteVendedoras("vcc-total", 60, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Muitos acessos criados em pouco tempo. Aguarde um pouco ou fale com a expedição." });
          const cred = await V.criarHash(corpo.codigo);
          let resultado;
          await comFila("vendedoras-contas", async () => {
            const contas = await contasLinhasParaGravar();
            if (contas.some((c) => c.login === login)) { resultado = { erro: "Esse login já existe. Escolha outro, ou entre se ele é seu.", status: 409 }; return; }
            if (contas.some((c) => c.email && c.email === email)) { resultado = { erro: "Já existe um acesso com esse e-mail. Entre com o seu login, ou fale com a expedição se esqueceu o código.", status: 409 }; return; }
            if (contas.length >= V.MAX_CONTAS) { resultado = { erro: "Limite de acessos atingido. Fale com a expedição.", status: 400 }; return; }
            const agora = new Date().toISOString();
            const conta = { id: "c" + crypto.randomBytes(8).toString("hex"), login, nome, salt: cred.salt, hash: cred.hash, sv: 0, ativo: true, email, criadoEm: agora, ultimoAcesso: agora };
            await objSave("vendedoras-contas.json", { contas: contas.concat([conta]) });
            resultado = { conta };
          });
          if (resultado.erro) return sendJson(res, resultado.status, { error: resultado.erro });
          await vincularSolicitacoes(ids, resultado.conta); await vincularAvisos(idsAvisos, resultado.conta); await vincularSolic(idsSolic, resultado.conta);
          return sendJson(res, 200, { ok: true, token: V.emitirSessao(SESSION_SECRET, resultado.conta), conta: V.visaoPublica(resultado.conta) });
        }
        if (acao === "entrar" || acao === "trocar-codigo") {
          if (limiteVendedoras("vl|" + ip, 60, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Muitas tentativas. Aguarde alguns minutos." });
          const logado = acao === "trocar-codigo" ? await contaDoToken(req) : null;
          if (acao === "trocar-codigo" && !logado) return sendJson(res, 401, { error: "Sua sessão acabou. Entre de novo." });
          const login = logado ? logado.login : V.normalizarLogin(corpo.login), chave = "vlogin|" + (login || "?");
          if (bloqueadoN(chave, 8)) return sendJson(res, 429, { error: "Muitas tentativas neste login. Aguarde 10 minutos." });
          const atual = logado || (await contasLinhas()).find((c) => c.login === login);
          const certo = await V.conferirCodigo(atual, acao === "entrar" ? corpo.codigo : corpo.codigoAtual);
          if (!atual || !atual.ativo || !certo) { registraFalha(chave); return sendJson(res, 401, { error: acao === "entrar" ? "Login ou código incorreto." : "O código atual está incorreto." }); }
          let conta = atual;
          if (acao === "trocar-codigo") {
            const erroCodigo = V.validarCodigo(corpo.codigoNovo, atual.login);
            if (erroCodigo) return sendJson(res, 400, { error: erroCodigo });
            const cred = await V.criarHash(corpo.codigoNovo);
            await comFila("vendedoras-contas", async () => {
              const contas = await contasLinhasParaGravar(), i = contas.findIndex((c) => c.id === atual.id);
              if (i < 0) return;
              contas[i] = Object.assign({}, contas[i], { salt: cred.salt, hash: cred.hash, sv: contas[i].sv + 1 });
              conta = contas[i];
              await objSave("vendedoras-contas.json", { contas });
            });
          } else {
            await comFila("vendedoras-contas", async () => {
              const contas = await contasLinhasParaGravar(), i = contas.findIndex((c) => c.id === atual.id);
              if (i < 0) return;
              contas[i] = Object.assign({}, contas[i], { ultimoAcesso: new Date().toISOString() });
              conta = contas[i];
              await objSave("vendedoras-contas.json", { contas });
            });
            await vincularSolicitacoes(ids, conta); await vincularAvisos(idsAvisos, conta); await vincularSolic(idsSolic, conta);
          }
          return sendJson(res, 200, { ok: true, token: V.emitirSessao(SESSION_SECRET, conta), conta: V.visaoPublica(conta) });
        }
        return sendJson(res, 400, { error: "ação inválida" });
      }
      if (pathname === "/api/vendedoras/consultas" && method === "GET") {
        if (limiteVendedoras("vc|" + ip, 120, 60 * 1000)) return sendJson(res, 429, { error: "Muitas consultas seguidas. Aguarde um instante." });
        const conta = await contaDoToken(req);
        if (!conta) return sendJson(res, 200, { conta: null, consultas: [] });
        const consultas = (await consultasVendedoras(conta.login, 500)).map((l) => ({ pedido: l.pedido, em: l.em, achado: l.achado, situacao: l.situacao, filial: l.filial, cliente: l.cliente }));
        return sendJson(res, 200, { conta: { login: conta.login, nome: conta.nome }, consultas });
      }
      if (pathname === "/api/vendedoras/aviso" && method === "POST") {
        // Com login o limite é por vendedora (várias dividem o mesmo IP da empresa); sem login, por IP.
        const quemLimite = req.headers["x-vend-token"] ? await contaDoToken(req) : null;
        if (limiteVendedoras(quemLimite ? "va|c|" + quemLimite.login : "va|" + ip, quemLimite ? 10 : 8, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Muitos avisos em pouco tempo. Aguarde alguns minutos ou fale com a expedição." });
        let corpo;
        try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
        const A = require("./avisos-store.js"), P = require("./prioridades-store.js");
        const pedido = P.numeroDoPedido(corpo && corpo.pedido);
        if (!pedido) return sendJson(res, 400, { error: "Número do pedido inválido (só números, de 4 a 10 dígitos)." });
        // a cota geral só conta pedido válido: requisição inválida não gasta a cota das outras vendedoras
        if (limiteVendedoras("va-total", 60, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Muitos avisos em pouco tempo. Aguarde alguns minutos ou fale com a expedição." });
        const r = await rastrearPedido(pedido, []);
        const contaAviso = await contaDoToken(req); // com acesso, o nome e o login vêm da conta
        let resultado, linhas;
        await comFila("avisos-vendedoras", async () => {
          const atual = await objLoadParaGravar("avisos-vendedoras.json");
          const feito = A.aplicar(A.normalizarLista(atual), { acao: "criar", pedido, tipo: corpo.tipo, texto: corpo.texto, pedidoPor: contaAviso ? contaAviso.nome : corpo.pedidoPor, conta: contaAviso ? contaAviso.login : "", filial: r.achado && r.detalhes ? r.detalhes.armazem : "", naoAchado: !r.achado && !r.bloqueio }, "", Date.now());
          if (feito.erro) { resultado = { erro: feito.erro }; return; }
          resultado = feito.resultado; linhas = feito.linhas;
          await objSave("avisos-vendedoras.json", { linhas });
        });
        if (resultado.erro) return sendJson(res, 400, { error: resultado.erro });
        return sendJson(res, 200, { ok: true, naoAchado: !r.achado && !r.bloqueio, linha: Object.assign(A.visaoMeu(linhas.find((l) => l.id === resultado.id)), { foraDoSc9: !r.achado && !r.bloqueio }) });
      }
      if (pathname === "/api/vendedoras/avisos" && method === "GET") {
        if (limiteVendedoras("vc|" + ip, 120, 60 * 1000)) return sendJson(res, 429, { error: "Muitas consultas seguidas. Aguarde um instante." });
        const A = require("./avisos-store.js"), V = require("./vendedoras-contas.js"), Rastreio = require("./rastreio.js");
        const conta = await contaDoToken(req), snap = await loadSnapshot().catch(() => null);
        const meus = new Set(String(consulta.get("ids") || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 100));
        const linhas = A.normalizarLista(await objLoad("avisos-vendedoras.json", { fresh: true }));
        // cada vendedora só recebe os avisos que ela mesma enviou
        return sendJson(res, 200, {
          meus: linhas.filter((l) => meus.has(l.id) || A.ehDela(l, conta && conta.login)).map((l) => Object.assign(A.visaoMeu(l), { foraDoSc9: A.ATIVOS.includes(l.status) && !Rastreio.montarRastreio(snap, l.pedido, { agora: new Date() }).achado })),
          conta: conta ? V.visaoPublica(conta) : null, agora: new Date().toISOString()
        });
      }
      if (pathname === "/api/vendedoras/solicitacao" && method === "POST") {
        // Com login o limite é por vendedora (várias dividem o mesmo IP da empresa); sem login, por IP.
        const quemLimite = req.headers["x-vend-token"] ? await contaDoToken(req) : null;
        if (limiteVendedoras(quemLimite ? "vs|c|" + quemLimite.login : "vs|" + ip, quemLimite ? 12 : 8, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Muitas solicitações em pouco tempo. Aguarde alguns minutos ou fale com a logística." });
        let corpo;
        try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
        const SS = require("./solicitacoes-store.js"), P = require("./prioridades-store.js"), AV = require("./armazens-vendedoras.js"), PQV = require("./para-quando.js");
        if (!corpo || !SS.TIPOS[corpo.tipo] || SS.TIPOS[corpo.tipo].interno) return sendJson(res, 400, { error: "Escolha o tipo de solicitação." });
        const def = SS.TIPOS[corpo.tipo], informou = corpo.pedido != null && String(corpo.pedido).trim() !== "";
        const listaP = SS.listaDePedidos(corpo, def); // um pedido (como sempre) ou um lote de até 20 (pedidos[]), normalizado e sem repetidos
        if (listaP.erro) return sendJson(res, 400, { error: listaP.erro });
        const pedido = listaP.lote ? listaP.lista[0] || "" : P.numeroDoPedido(corpo.pedido) || "";
        if ((def.pedido || informou) && !pedido) return sendJson(res, 400, { error: "Número do pedido inválido (só números, de 4 a 10 dígitos)." });
        const efArm = corpo.tipo === "transferencia_peca" ? await armazensVendedoras() : null; // armazém fora da lista da logística é recusado aqui
        const ctxArm = efArm ? { armazemPermitido: (f, a, papel) => AV.erroDoArmazem(efArm.lista, f, a, papel) } : {};
        const prevDados = SS.dadosDoTipo(corpo.tipo, corpo.dados, true, Date.now(), ctxArm);
        if (prevDados.erro) return sendJson(res, 400, { error: prevDados.erro });
        const prevPq = PQV.validar(corpo.paraQuando, Date.now());
        if (prevPq.erro) return sendJson(res, 400, { error: prevPq.erro });
        // a cota geral só conta solicitação válida: requisição inválida não gasta a cota das outras vendedoras
        if (limiteVendedoras("vs-total", 80, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Muitas solicitações em pouco tempo. Aguarde alguns minutos ou fale com a logística." });
        // onde cada pedido está agora (cancelamento esperto, etapa de cada pedido do lote) e a filial dele
        if (listaP.lista.length > 1) await saidasEmCache(listaP.lista);
        const pedidosInfo = [], rs = [];
        for (const p of listaP.lista) { const rr = await rastrearPedido(p, []); rs.push(rr); pedidosInfo.push({ pedido: p, etapa: SS.etapaDoRastreio(rr), naoAchado: !rr.achado && !rr.bloqueio }); }
        const r = rs[0] || null, rFilial = rs.find((x) => x.achado) || r;
        const naoAchado = listaP.lote ? pedidosInfo.some((x) => x.naoAchado) : Boolean(r && !r.achado && !r.bloqueio);
        const contaSol = await contaDoToken(req); // com acesso, o nome e o login vêm da conta
        const cancela = corpo.tipo === "cancelar_pedido" || corpo.tipo === "segurar_pedido";
        const indice = corpo.tipo === "transferencia_peca" || corpo.tipo === "falta_item" ? await indiceProdutos() : null; // descrição e saldo na origem vêm do servidor, não do aparelho
        const ctxProd = Object.assign({ produto: (codigo, onde) => require("./solicitacoes-produtos.js").consultarProduto(indice, codigo, onde) }, ctxArm);
        let resultado, linhas;
        await comFila("solicitacoes-vendedoras", async () => {
          const atual = await objLoadParaGravar(SOLIC_OBJ);
          const feito = SS.aplicar(SS.normalizarLista(atual), { acao: "criar", tipo: corpo.tipo, pedido, pedidos: listaP.lote ? listaP.lista : undefined, pedidosInfo, paraQuando: corpo.paraQuando, texto: corpo.texto, dados: corpo.dados, pedidoPor: contaSol ? contaSol.nome : corpo.pedidoPor, conta: contaSol ? contaSol.login : "", filial: rFilial && rFilial.achado && rFilial.detalhes ? rFilial.detalhes.armazem : "", etapa: cancela && r && !listaP.lote ? SS.etapaDoRastreio(r) : "", naoAchado }, "", Date.now(), ctxProd);
          if (feito.erro) { resultado = { erro: feito.erro }; return; }
          resultado = feito.resultado; linhas = feito.linhas;
          await objSave(SOLIC_OBJ, { linhas });
        });
        if (resultado.erro) return sendJson(res, 400, { error: resultado.erro });
        const criada = SS.visaoMeu(linhas.find((l) => l.id === resultado.id));
        return sendJson(res, 200, { ok: true, naoAchado, etapa: criada.etapa, aviso: criada.aviso, linha: Object.assign(criada, { foraDoSc9: naoAchado }) });
      }
      // Conversa, reabertura e anexos de UMA solicitação. Só a dona: o login da solicitação ou, sem login, o id guardado no aparelho dela.
      // Qualquer outro caso responde "não encontrada" (não confirma que a solicitação existe). Os ids vão no corpo, não na URL.
      const rotaDaDona = method === "POST" && ["/api/vendedoras/solicitacao/conversa", "/api/vendedoras/solicitacao/anexo", "/api/vendedoras/solicitacao/anexo-baixar"].includes(pathname) ? pathname.split("/").pop() : "";
      if (rotaDaDona) {
        const SS = require("./solicitacoes-store.js"), A = require("./solicitacoes-anexos.js");
        const enviando = rotaDaDona === "anexo";
        let parado = null;
        if (limiteVendedoras((enviando ? "vanx|" : rotaDaDona === "conversa" ? "vconv|" : "vbaixa|") + ip, enviando ? 12 : rotaDaDona === "conversa" ? 30 : 40, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Muitas tentativas em pouco tempo. Aguarde alguns minutos." });
        const naoAchada = () => sendJson(res, 404, { error: "Solicitação não encontrada neste aparelho. Se ela é do seu login, entre com o seu acesso." });
        let vaga = "", prazo = null;
        const ficha = {};
        const soltarVaga = () => {
          if (!vaga || enviosDeAnexo.get(vaga) !== ficha) return; // idempotente: só a primeira chamada solta
          enviosDeAnexo.delete(vaga);
          const n = (enviosDeAnexoPorIp.get(ip) || 1) - 1; if (n > 0) enviosDeAnexoPorIp.set(ip, n); else enviosDeAnexoPorIp.delete(ip);
        };
        if (enviando) {
          if (!anexosAtivos()) return sendJson(res, 503, { error: "O envio de anexos está desligado neste servidor. Mande o arquivo direto para a logística." });
          if (req.headers["content-encoding"]) return sendJson(res, 415, { error: "Envie o arquivo sem compressão." });
          // a dona é conferida ANTES de ler o arquivo (o código vem no cabeçalho): quem não tem uma solicitação não ocupa vaga
          const doCabecalho = String(req.headers["x-sc9-solic"] || "").slice(0, 40), contaAntes = await contaDoToken(req);
          if (!(await solicLinhas()).some((l) => l.id === doCabecalho && SS.podeAcessar(l, new Set([doCabecalho]), contaAntes && contaAntes.login))) return naoAchada();
          if (enviosDeAnexo.has(doCabecalho) || enviosDeAnexo.size >= MAX_ENVIOS_DE_ANEXO_JUNTOS) return sendJson(res, 429, { error: "Há outros arquivos sendo enviados agora. Tente de novo em instantes." });
          if ((enviosDeAnexoPorIp.get(ip) || 0) >= A.MAX_ENVIOS_POR_IP) return sendJson(res, 429, { error: "Você já tem arquivos sendo enviados. Espere terminarem e tente de novo." });
          vaga = doCabecalho; enviosDeAnexo.set(vaga, ficha); enviosDeAnexoPorIp.set(ip, (enviosDeAnexoPorIp.get(ip) || 0) + 1);
        }
        try {
          let corpo;
          if (enviando) {
            // prazo proporcional ao tamanho declarado (piso 90 s + ~0,3 Mbps, teto 5 min) e corte de quem fica parado: a vaga não depende só de um evento
            // além do silêncio, a VAZÃO mínima: depois de A.GRACA_VAZAO_MS o recebido tem de acompanhar A.VAZAO_MINIMA_BYTES_S (quem goteja 1 byte de vez em quando é cortado)
            const inicio = Date.now(); let ultimoByte = inicio, recebido = 0;
            req.on("data", (pedaco) => { ultimoByte = Date.now(); recebido += pedaco.length; });
            prazo = setTimeout(() => { soltarVaga(); req.destroy(); }, A.prazoDoEnvioMs(req.headers["content-length"]));
            parado = setInterval(() => { const agora = Date.now(); if (agora - ultimoByte > A.PARADO_MAX_MS || A.vazaoInsuficiente(recebido, agora - inicio)) { soltarVaga(); req.destroy(); } }, Math.max(100, Math.min(2000, Math.floor(Math.min(A.PARADO_MAX_MS, A.GRACA_VAZAO_MS) / 3))));
          }
          try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); } finally { if (prazo) clearTimeout(prazo); if (parado) clearInterval(parado); }
          const id = String((corpo && corpo.id) || "").slice(0, 40);
          const ids = new Set((Array.isArray(corpo && corpo.ids) ? corpo.ids : []).slice(0, 100).map((x) => String(x).slice(0, 40)));
          const conta = await contaDoToken(req);
          const dela = (linhas) => linhas.find((l) => l.id === id && SS.podeAcessar(l, ids, conta && conta.login));
          if (enviando && id !== vaga) return naoAchada();
          const antes = await solicLinhas(), linha = dela(antes);
          if (!linha) return naoAchada();
          const gravar = async (acao, conferir) => {
            let feito;
            const ativos = await loginsAtivos();
            await comFila("solicitacoes-vendedoras", async () => {
              const atuais = SS.normalizarLista(await objLoadParaGravar(SOLIC_OBJ));
              if (!dela(atuais)) { feito = { erro: "Solicitação não encontrada." }; return; }
              // as cotas de bytes/espaço são conferidas DE NOVO aqui, dentro da fila, com a lista atual: dois envios ao mesmo tempo não passam juntos pela mesma folga
              const barrado = conferir ? conferir(atuais, atuais.find((l) => l.id === id), ativos) : null;
              if (barrado) { feito = barrado; return; }
              feito = SS.aplicar(atuais, Object.assign({ id }, acao), "", Date.now(), { loginsAtivos: ativos });
              if (!feito.erro) await objSave(SOLIC_OBJ, { linhas: feito.linhas });
            });
            return feito;
          };
          const responder = (linhas) => sendJson(res, 200, { ok: true, linha: SS.visaoMeu(linhas.find((l) => l.id === id)) });
          if (rotaDaDona === "conversa") {
            const acao = corpo.acao === "reabrir" ? "reabrir" : corpo.acao === "mensagem" ? "mensagem_vendedora" : "";
            if (!acao) return sendJson(res, 400, { error: "ação inválida" });
            const feito = await gravar({ acao, texto: corpo.texto });
            return feito.erro ? sendJson(res, 400, { error: feito.erro }) : responder(feito.linhas);
          }
          if (rotaDaDona === "anexo-baixar") {
            const anexo = linha.anexos.find((a) => a.id === String(corpo.anexo || ""));
            if (!anexo) return sendJson(res, 404, { error: "Anexo não encontrado." });
            return entregarAnexo(res, linha, anexo);
          }
          const arquivo = A.validar(corpo.base64);
          if (arquivo.erro) return sendJson(res, 400, { error: arquivo.erro });
          const impedimento = SS.erroParaAnexar(antes, linha, Date.now());
          if (impedimento) return sendJson(res, 400, { error: impedimento });
          const ativosAgora = await loginsAtivos();
          const cotasDoArquivo = (linhas, l, ativos) => {
            const semEspaco = A.erroDeEspaco(linhas, l, arquivo.bytes.length, ativos);
            if (semEspaco) return { erro: semEspaco, status: 507 };
            const cotaGeral = A.erroDeCotaGeral(linhas, l, arquivo.bytes.length, Date.now(), ativos);
            return cotaGeral ? { erro: cotaGeral, status: 429 } : null;
          };
          const barrada = cotasDoArquivo(antes, linha, ativosAgora);
          if (barrada) return sendJson(res, barrada.status, { error: barrada.erro });
          if (!A.comLogin(linha, ativosAgora) && limiteVendedoras("vanx-total-sl", A.MAX_ENVIOS_SEM_LOGIN_HORA, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Muitos anexos sem login em pouco tempo. Crie seu acesso para anexar, ou tente de novo mais tarde." });
          if (limiteVendedoras("vanx-total", 60, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Muitos anexos em pouco tempo. Tente de novo mais tarde." });
          const anexoId = A.novoId(), objeto = A.nomeDoObjeto(anexoId);
          await objSave(objeto, { v: 1, tipo: arquivo.tipo, b64: corpo.base64, em: new Date().toISOString() });
          let feito;
          try { feito = await gravar({ acao: "anexar", anexo: { id: anexoId, nome: A.nomeLimpo(corpo.nome), tipo: arquivo.tipo, tamanho: arquivo.bytes.length } }, cotasDoArquivo); }
          catch (e) {
            // a gravação pode ter dado certo com a resposta perdida: só apaga o arquivo se o JSON, relido, não apontar para ele
            const relido = await solicLinhas().catch(() => null);
            if (relido && !relido.some((l) => l.anexos.some((a) => a.id === anexoId))) await objDelete(objeto).catch((x) => console.error("Anexo sem referência não apagado:", objeto, x.message));
            throw e;
          }
          if (feito.erro) { await objDelete(objeto).catch(() => {}); return sendJson(res, feito.status || 400, { error: feito.erro }); }
          return responder(feito.linhas);
        } finally { soltarVaga(); }
      }
      if (pathname === "/api/vendedoras/produtos" && method === "GET") {
        // busca a cada digitação (o aparelho espera ~250 ms): limite generoso por IP; a resposta sai do índice em memória, sem ler disco
        if (limiteVendedoras("vp|" + ip, 60, 60 * 1000)) return sendJson(res, 429, { error: "Muitas buscas seguidas. Aguarde um instante." });
        res.setHeader("Cache-Control", "no-store");
        const PR = require("./solicitacoes-produtos.js");
        const q = String(consulta.get("q") || "");
        if (q.trim().length < PR.MIN_BUSCA) return sendJson(res, 200, { produtos: [], q: q.trim().slice(0, 60), minimo: PR.MIN_BUSCA });
        const indice = await indiceProdutos();
        const AVp = require("./armazens-vendedoras.js"), efArmP = await armazensVendedoras(); // só armazém vendável entra no total; 59/26 vêm à parte (saldoSeparado)
        const produtos = PR.buscar(indice, q, { filial: consulta.get("filial") || "", armazem: consulta.get("armazem") || "", vendavel: (f, a) => AVp.vendavel(efArmP.lista, f, a) });
        return sendJson(res, 200, { produtos, q: q.trim().slice(0, 60), catalogoVazio: !indice || !indice.lista.length, saldoEm: indice && indice.fonte !== "nenhuma" ? indice.fonte : null });
      }
      if (pathname === "/api/vendedoras/armazens" && method === "GET") {
        // armazéns que ela pode escolher na transferência, por filial, cruzados com o que realmente tem saldo (lista mantida pela logística)
        if (limiteVendedoras("vc|" + ip, 120, 60 * 1000)) return sendJson(res, 429, { error: "Muitas consultas seguidas. Aguarde um instante." });
        const AV = require("./armazens-vendedoras.js"), ef = await armazensVendedoras();
        return sendJson(res, 200, { filiais: AV.visaoVendedora(ef.lista, await indiceProdutos()), atualizadoEm: ef.atualizadoEm || null });
      }
      if (pathname === "/api/vendedoras/solicitacoes" && method === "GET") {
        if (limiteVendedoras("vc|" + ip, 120, 60 * 1000)) return sendJson(res, 429, { error: "Muitas consultas seguidas. Aguarde um instante." });
        const SS = require("./solicitacoes-store.js"), V = require("./vendedoras-contas.js"), Rastreio = require("./rastreio.js");
        const conta = await contaDoToken(req), snap = await loadSnapshot().catch(() => null);
        const meus = new Set(String(consulta.get("ids") || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 100));
        // cada vendedora só recebe o que ela mesma enviou
        const minhas = (await solicLinhas()).filter((l) => meus.has(l.id) || SS.ehDela(l, conta && conta.login))
          .map((l) => Object.assign(SS.podeAcessar(l, meus, conta && conta.login) ? SS.visaoMeu(l) : SS.visaoSemLogin(l), { foraDoSc9: SS.ATIVOS.includes(l.status) && Boolean(l.pedido) && (l.pedidos.length ? l.pedidos.some((x) => x.naoAchado && !x.concluido && !Rastreio.montarRastreio(snap, x.pedido, { agora: new Date() }).achado) : !Rastreio.montarRastreio(snap, l.pedido, { agora: new Date() }).achado) }));
        const recentes = (a, b) => String(b.atualizadoEm).localeCompare(String(a.atualizadoEm));
        return sendJson(res, 200, {
          ativas: minhas.filter((l) => SS.ATIVOS.includes(l.status)).sort(recentes), recentes: minhas.filter((l) => !SS.ATIVOS.includes(l.status)).sort(recentes).slice(0, 30),
          conta: conta ? V.visaoPublica(conta) : null, sessaoRecusada: Boolean(req.headers["x-vend-token"] && !conta), anexosAtivos: anexosAtivos(), agora: new Date().toISOString()
        });
      }
      if (pathname === "/api/vendedoras/modelos" && (method === "GET" || method === "POST")) {
        // modelos rápidos da vendedora com acesso (login): um formulário salvo para preencher de novo. Sem login ficam só no aparelho (front).
        if (limiteVendedoras("vm|" + ip, 60, 60 * 1000)) return sendJson(res, 429, { error: "Muitas requisições seguidas. Aguarde um instante." });
        const VM = require("./vendedoras-modelos.js"), conta = await contaDoToken(req);
        if (!conta) return sendJson(res, 401, { error: "Entre com o seu acesso para guardar modelos em qualquer aparelho. Sem acesso, eles ficam só neste aparelho." });
        res.setHeader("Cache-Control", "no-store");
        try {
          if (method === "GET") return sendJson(res, 200, { modelos: VM.doLogin(VM.normalizarArquivo(await objLoad("vendedoras-modelos.json", { fresh: true })), conta.login) });
          let corpo;
          try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
          if (!corpo || !["salvar", "apagar"].includes(corpo.acao)) return sendJson(res, 400, { error: "ação inválida" });
          let resposta = null;
          await comFila("vendedoras-modelos", async () => {
            const arq = VM.normalizarArquivo(await objLoadParaGravar("vendedoras-modelos.json"));
            if (corpo.acao === "apagar") { const novo = VM.apagar(arq, conta.login, corpo.id); await objSave("vendedoras-modelos.json", novo); resposta = { modelos: VM.doLogin(novo, conta.login) }; return; }
            const feito = VM.salvar(arq, conta.login, corpo.modelo, Date.now());
            if (feito.erro) { resposta = { erro: feito.erro }; return; }
            await objSave("vendedoras-modelos.json", feito.arquivo); resposta = { modelo: feito.modelo, modelos: VM.doLogin(feito.arquivo, conta.login) };
          });
          return resposta.erro ? sendJson(res, 400, { error: resposta.erro }) : sendJson(res, 200, resposta);
        } catch (e) {
          console.error("Erro nos modelos das vendedoras:", e);
          return sendJson(res, 500, erroPublico(e, "erro nos modelos das vendedoras"));
        }
      }
      // A vendedora responde dentro do pedido de prioridade dela (quando a logística pede retorno, ou para complementar). Só a dona.
      if (pathname === "/api/vendedoras/prioridade/resposta" && method === "POST") {
        const quemLim = req.headers["x-vend-token"] ? await contaDoToken(req) : null;
        if (limiteVendedoras(quemLim ? "vr|c|" + quemLim.login : "vr|" + ip, 20, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Muitas mensagens em pouco tempo. Aguarde alguns minutos." });
        let corpo;
        try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
        const Pr = require("./prioridades-store.js"), conta = await contaDoToken(req);
        const feito = await gestao().responderVendedora({ id: String((corpo && corpo.id) || "").slice(0, 40), ids: new Set((Array.isArray(corpo && corpo.ids) ? corpo.ids : []).slice(0, 100).map((x) => String(x).slice(0, 40))), texto: corpo && corpo.texto, conta, nome: String((corpo && corpo.nome) || "") });
        if (feito.erro) return sendJson(res, feito.status || 400, { error: feito.erro });
        return sendJson(res, 200, { ok: true, linha: Pr.visaoMeu(feito.linha, true, idReforco) });
      }
      if (pathname === "/api/vendedoras/prioridades" && method === "GET") {
        if (limiteVendedoras("vc|" + ip, 120, 60 * 1000)) return sendJson(res, 429, { error: "Muitas consultas seguidas. Aguarde um instante." });
        const P = require("./prioridades-store.js"), V = require("./vendedoras-contas.js");
        await fecharPrioridadesDespachadas();
        const linhas = await prioridadesLinhas();
        const conta = await contaDoToken(req);
        const idsPedidos = String(consulta.get("ids") || "").split(",").map((x) => x.trim()).filter(Boolean).slice(0, 100);
        // o id de quem só reforçou o pedido de outra pessoa é outro (idReforco): com ele nunca sai observação nem nome do dono
        const meus = new Set(idsPedidos), reforcos = new Set(linhas.filter((l) => meus.has(idReforco(l.id))).map((l) => l.id));
        const snap = await loadSnapshot().catch(() => null);
        const quem = { login: conta && conta.login, nome: conta ? conta.nome : String(consulta.get("nome") || "") };
        const Rastreio = require("./rastreio.js");
        const foraDoSc9 = (l) => P.ATIVOS.includes(l.status) && !Rastreio.montarRastreio(snap, l.pedido, { agora: new Date() }).achado; // pedido ainda não chegou na carga do SC9
        // Cada vendedora só recebe o que é dela (o que criou ou reforçou); não existe mais lista geral para elas.
        return sendJson(res, 200, {
          meus: linhas.filter((l) => meus.has(l.id) || reforcos.has(l.id) || P.ehDela(l, conta && conta.login)).map((l) => Object.assign(P.visaoMeu(l, reforcos.has(l.id) && !meus.has(l.id) ? false : P.ehDono(l, quem), idReforco), { foraDoSc9: foraDoSc9(l) })),
          conta: conta ? V.visaoPublica(conta) : null, sessaoRecusada: Boolean(req.headers["x-vend-token"] && !conta),
          baseEm: snap && snap.savedAt ? new Date(snap.savedAt).toISOString() : null,
          agora: new Date().toISOString()
        });
      }
      if (pathname === "/api/vendedoras/prioridade" && method === "POST") {
        const quemLimite = req.headers["x-vend-token"] ? await contaDoToken(req) : null; // com login o limite é por vendedora (várias dividem o IP da empresa)
        if (limiteVendedoras(quemLimite ? "vp|c|" + quemLimite.login : "vp|" + ip, quemLimite ? 10 : 8, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Muitos pedidos de prioridade em pouco tempo. Aguarde alguns minutos ou fale com a expedição." });
        let corpo;
        try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
        const P = require("./prioridades-store.js");
        const pedido = P.numeroDoPedido(corpo && corpo.pedido);
        if (!pedido) return sendJson(res, 400, { error: "Número do pedido inválido (só números, de 4 a 10 dígitos)." });
        if (limiteVendedoras("vp-total", 60, 60 * 60 * 1000)) return sendJson(res, 429, { error: "Muitos pedidos de prioridade em pouco tempo. Aguarde alguns minutos ou fale com a expedição." });
        const r = await rastrearPedido(pedido, []);
        if (r.achado && r.resumo.nivel === "concluido") return sendJson(res, 400, { error: "Este pedido já foi despachado. " + r.resumo.texto });
        const contaPedido = await contaDoToken(req); // com acesso, o nome e o login vêm da conta (não do que foi digitado)
        let resultado, linhas;
        await comFila("prioridades-vendedoras", async () => {
          const atual = await objLoadParaGravar("prioridades-vendedoras.json");
          const feito = P.aplicar(P.normalizarLista(atual), { acao: "criar", pedido, nivel: corpo.nivel, observacao: corpo.observacao, pedidoPor: contaPedido ? contaPedido.nome : corpo.pedidoPor, conta: contaPedido ? contaPedido.login : "", motivo: corpo.motivo, paraQuando: corpo.paraQuando, filial: r.achado && r.detalhes ? r.detalhes.armazem : "", naoAchado: !r.achado && !r.bloqueio, etapaInicial: r.achado ? (((r.etapas || []).find((e) => e.estado === "atual") || {}).titulo || r.resumo.texto) : r.bloqueio ? "Pedido bloqueado no SC9 (crédito ou estoque)." : "Pedido ainda não está na carga do SC9." }, corpo && corpo.pedidoPor, Date.now());
          if (feito.erro) { resultado = { erro: feito.erro }; return; }
          resultado = feito.resultado; linhas = await gestao().salvarPrioridades(feito.linhas, Date.now()); // o que sai da lista vai para o arquivo mensal
        });
        if (resultado.erro) return sendJson(res, 400, { error: resultado.erro });
        const linha = linhas.find((l) => l.id === resultado.id);
        const quemPediu = { login: contaPedido && contaPedido.login, nome: contaPedido ? contaPedido.nome : corpo.pedidoPor };
        return sendJson(res, 200, { ok: true, duplicado: resultado.duplicado, naoAchado: !r.achado && !r.bloqueio, linha: Object.assign(P.visaoMeu(linha, P.ehDono(linha, quemPediu), idReforco), { foraDoSc9: !r.achado && !r.bloqueio }) });
      }
      return sendJson(res, 404, { error: "não encontrado" });
    } catch (e) {
      console.error("Erro na área das vendedoras:", e);
      return sendJson(res, 500, erroPublico(e, "erro na área das vendedoras"));
    }
  }

  // Administrador: ver / gerar / desativar o link das vendedoras.
  if (pathname === "/api/vendedoras-link" && (method === "GET" || method === "POST")) {
    const sess = await exigir(req, res, ["admin"]); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    try {
      if (method === "GET") {
        const dado = await objLoad("vendedoras-link.json", { fresh: true }).catch(() => null);
        return sendJson(res, 200, { token: (dado && dado.token) || null, criadoEm: (dado && dado.criadoEm) || null });
      }
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      const acao = corpo && corpo.acao;
      if (acao !== "gerar" && acao !== "desativar") return sendJson(res, 400, { error: "ação inválida" });
      const novo = acao === "gerar" ? { token: crypto.randomBytes(24).toString("base64url"), criadoEm: new Date().toISOString(), criadoPor: sess.usuario } : { token: null, criadoEm: null, desativadoEm: new Date().toISOString(), desativadoPor: sess.usuario };
      await comFila("vendedoras-link", async () => { await objSave("vendedoras-link.json", novo); });
      return sendJson(res, 200, { token: novo.token, criadoEm: novo.criadoEm });
    } catch (e) {
      console.error("Erro no link das vendedoras:", e);
      return sendJson(res, 500, erroPublico(e, "erro no link das vendedoras"));
    }
  }

  // Administrador: ver os acessos (login + código) que as vendedoras criaram, redefinir um código esquecido e ativar/desativar.
  // O código nunca é guardado nem mostrado; a redefinição gera um código temporário que aparece UMA vez e derruba as sessões dela.
  if (pathname === "/api/vendedoras-contas" && (method === "GET" || method === "POST")) {
    const sess = await exigir(req, res, ["admin"]); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    const V = require("./vendedoras-contas.js");
    const lista = async () => {
      const linhas = await prioridadesLinhas();
      const consultas = await consultasVendedoras("", 5000);
      return { contas: (await contasLinhas()).map((c) => Object.assign(V.visaoAdmin(c), { solicitacoes: linhas.filter((l) => l.conta === c.login).length, consultas: consultas.filter((x) => x.conta === c.login).length })) };
    };
    try {
      if (method === "GET") return sendJson(res, 200, await lista());
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      const acao = corpo && corpo.acao, id = String((corpo && corpo.id) || "");
      if (!["redefinir", "ativar", "desativar"].includes(acao)) return sendJson(res, 400, { error: "ação inválida" });
      const temp = acao === "redefinir" ? V.codigoTemporario() : "";
      const cred = temp ? await V.criarHash(temp) : null;
      let achou = false;
      await comFila("vendedoras-contas", async () => {
        const contas = await contasLinhasParaGravar(), i = contas.findIndex((c) => c.id === id);
        if (i < 0) return;
        achou = true;
        contas[i] = acao === "redefinir" ? Object.assign({}, contas[i], { salt: cred.salt, hash: cred.hash, sv: contas[i].sv + 1, ativo: true }) : Object.assign({}, contas[i], { ativo: acao === "ativar", sv: contas[i].sv + (acao === "desativar" ? 1 : 0) });
        await objSave("vendedoras-contas.json", { contas });
      });
      if (!achou) return sendJson(res, 404, { error: "Acesso não encontrado." });
      console.log("[vendedoras] " + acao + " acesso id=" + id + " por=" + sess.usuario);
      return sendJson(res, 200, Object.assign(await lista(), temp ? { codigoTemporario: temp } : {}));
    } catch (e) {
      console.error("Erro nos acessos das vendedoras:", e);
      return sendJson(res, 500, erroPublico(e, "erro nos acessos das vendedoras"));
    }
  }

  // Equipe (logada, perfil "ocorrencias" ou administrador): avisos que as vendedoras mandaram para a expedição; assume, responde e resolve.
  if (pathname === "/api/avisos" && (method === "GET" || method === "POST")) {
    const sess = await exigir(req, res, ["admin", "operador"], "ocorrencias"); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    const A = require("./avisos-store.js");
    try {
      const responder = async (linhas) => {
        const Rastreio = require("./rastreio.js"), snap = await loadSnapshot().catch(() => null);
        const ordem = { recebido: 0, em_andamento: 1 };
        const ativos = linhas.filter((l) => A.ATIVOS.includes(l.status)).sort((a, b) => (ordem[a.status] - ordem[b.status]) || String(a.criadoEm).localeCompare(String(b.criadoEm)));
        const demais = linhas.filter((l) => !A.ATIVOS.includes(l.status)).sort((a, b) => String(b.atualizadoEm).localeCompare(String(a.atualizadoEm))).slice(0, 300);
        const situacao = (l) => { const r = Rastreio.montarRastreio(snap, l.pedido, { agora: new Date() }); return r.achado ? { texto: r.resumo.texto, nivel: r.resumo.nivel, cliente: r.detalhes.cliente, armazem: r.detalhes.armazem } : null; };
        return sendJson(res, 200, { ativos: ativos.map((l) => Object.assign({}, l, { situacao: situacao(l) })), demais, baseEm: snap && snap.savedAt ? new Date(snap.savedAt).toISOString() : null, agora: new Date().toISOString() });
      };
      if (method === "GET") return responder(A.normalizarLista(await objLoad("avisos-vendedoras.json", { fresh: true })));
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      let resultado, linhas;
      await comFila("avisos-vendedoras", async () => {
        const atual = await objLoadParaGravar("avisos-vendedoras.json");
        const feito = A.aplicar(A.normalizarLista(atual), Object.assign({}, corpo, { acao: ["status", "assumir", "interno"].includes(corpo && corpo.acao) ? corpo.acao : "status" }), sess.usuario, Date.now());
        if (feito.erro) { resultado = { erro: feito.erro }; return; }
        linhas = feito.linhas; resultado = feito.resultado;
        await objSave("avisos-vendedoras.json", { linhas });
      });
      if (resultado.erro) return sendJson(res, resultado.erro.includes("não encontrado") ? 404 : 400, { error: resultado.erro });
      return responder(linhas);
    } catch (e) {
      console.error("Erro nos avisos das vendedoras:", e);
      return sendJson(res, 500, erroPublico(e, "erro nos avisos"));
    }
  }

  // Equipe (mesma permissão da Central): lista de armazéns que as vendedoras podem pedir em transferência. GET lê; POST { acao:"salvar", armazens:[...] } grava
  // a lista inteira (validada) e { acao:"restaurar" } volta ao padrão provisório. Cada gravação fica no histórico (quem, quando, o que mudou).
  if (pathname === "/api/bloqueados" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"], "ocorrencias"); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    if (limiteVendedoras("blq|" + sess.usuario, 120, 60 * 1000)) return sendJson(res, 429, { error: "Muitas requisições em pouco tempo. Aguarde um instante." });
    try { return sendJson(res, 200, await listaBloqueados(new URL(req.url, "http://x").searchParams)); } catch (e) { console.error("Erro nos pedidos bloqueados:", e); return sendJson(res, 500, { error: "Não consegui montar a lista de pedidos bloqueados." }); }
  }
  if (pathname === "/api/armazens-vendedoras" && (method === "GET" || method === "POST")) {
    const sess = await exigir(req, res, ["admin", "operador"], "ocorrencias"); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    if (limiteVendedoras("arm|" + (method === "POST" ? "w|" : "r|") + sess.usuario, method === "POST" ? 20 : 120, 60 * 1000)) return sendJson(res, 429, { error: "Muitas requisições em pouco tempo. Aguarde um instante." });
    const AV = require("./armazens-vendedoras.js"), SS = require("./solicitacoes-store.js");
    try {
      const responder = async () => {
        const arq = await objLoad(ARMAZENS_OBJ, { fresh: true }), ef = AV.efetiva(arq);
        return sendJson(res, 200, Object.assign(AV.visaoEquipe(ef, await indiceProdutos()), { filiais: SS.FILIAIS_INFO.map((f) => ({ chave: f.chave, nome: f.nome, codigo: f.codigo })), historico: AV.limparHistorico(arq && arq.historico).slice().reverse() }));
      };
      if (method === "GET") return responder();
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      if (!corpo || !["salvar", "restaurar"].includes(corpo.acao)) return sendJson(res, 400, { error: "ação inválida" });
      const feito = corpo.acao === "restaurar" ? { lista: AV.PADRAO.map((x) => Object.assign({}, x)) } : AV.normalizar(corpo.armazens, true);
      if (feito.erro) return sendJson(res, 400, { error: feito.erro });
      await comFila("armazens-vendedoras", async () => {
        const atual = await objLoadParaGravar(ARMAZENS_OBJ), quando = new Date().toISOString();
        const historico = AV.limparHistorico(atual && atual.historico).slice(-(AV.MAX_HISTORICO - 1)).concat([{ em: quando, por: String(sess.usuario || "").slice(0, 60), resumo: (corpo.acao === "restaurar" ? "Voltou ao padrão. " : "") + AV.resumoMudanca(AV.efetiva(atual).lista, feito.lista) }]);
        await objSave(ARMAZENS_OBJ, { armazens: feito.lista, provisoria: corpo.acao === "restaurar", atualizadoEm: quando, atualizadoPor: String(sess.usuario || "").slice(0, 60), historico });
      });
      armazensCache.efetiva = null; armazensCache.em = 0; // a vendedora já enxerga a lista nova
      return responder();
    } catch (e) {
      console.error("Erro nos armazéns das vendedoras:", e);
      return sendJson(res, 500, erroPublico(e, "erro nos armazéns das vendedoras"));
    }
  }

  // Equipe (logada, perfil "ocorrencias" ou administrador): central de solicitações das vendedoras (solicitacoes-store.js).
  // GET lista (com filtros), POST age (status | assumir | interno | prioridade | area), /dashboard e /exportar só leem.
  if ((pathname === "/api/solicitacoes" && (method === "GET" || method === "POST")) || (method === "GET" && (pathname === "/api/solicitacoes/dashboard" || pathname === "/api/solicitacoes/anexo" || pathname === "/api/solicitacoes/exportar"))) {
    const sess = await exigir(req, res, ["admin", "operador"], "ocorrencias"); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    if (limiteVendedoras("sol|" + (method === "POST" ? "w|" : "r|") + sess.usuario, method === "POST" ? 60 : 240, 60 * 1000)) return sendJson(res, 429, { error: "Muitas requisições em pouco tempo. Aguarde um instante." });
    const SS = require("./solicitacoes-store.js"), consultaEq = new URL(req.url, "http://x").searchParams;
    try {
      if (pathname === "/api/solicitacoes/dashboard") {
        const D = require("./solicitacoes-dashboard.js"), AV = require("./avisos-store.js");
        const dias = Math.min(D.DIAS_MAX, Math.max(1, Math.floor(Number(consultaEq.get("dias"))) || D.DIAS_PADRAO));
        const solicDash = await solicLinhas();
        return sendJson(res, 200, Object.assign(D.montarDashboard({ solicitacoes: solicDash, prioridades: await prioridadesLinhas(), avisos: AV.normalizarLista(await objLoad("avisos-vendedoras.json", { fresh: true })), agora: Date.now(), dias }), { sairHoje: await pesquisa().sairHoje(solicDash, dias) }));
      }
      if (pathname === "/api/solicitacoes/anexo") {
        const linha = (await solicLinhas()).find((l) => l.id === String(consultaEq.get("id") || ""));
        const anexo = linha && linha.anexos.find((a) => a.id === String(consultaEq.get("anexo") || ""));
        if (!anexo) return sendJson(res, 404, { error: "Anexo não encontrado." });
        return await entregarAnexo(res, linha, anexo, true);
      }
      if (pathname === "/api/solicitacoes/exportar") {
        const csv = SS.paraCsv(SS.ordenarFila(await solicLinhas()).sort((a, b) => String(b.criadoEm).localeCompare(String(a.criadoEm))));
        res.writeHead(200, { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="solicitacoes-' + SS.diaSP(Date.now()) + '.csv"', "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
        return res.end(csv);
      }
      const filtros = { status: consultaEq.get("status"), tipo: consultaEq.get("tipo"), area: consultaEq.get("area"), origem: consultaEq.get("origem"), de: consultaEq.get("de"), ate: consultaEq.get("ate"), q: consultaEq.get("q") };
      const responder = async (todas) => {
        const Rastreio = require("./rastreio.js"), snap = await loadSnapshot().catch(() => null), agora = Date.now();
        const lista = SS.filtrar(todas, filtros);
        const situacao = (l) => { if (!l.pedido) return null; const r = Rastreio.montarRastreio(snap, l.pedido, { agora: new Date(agora) }); return r.achado ? { texto: r.resumo.texto, nivel: r.resumo.nivel, cliente: r.detalhes.cliente, armazem: r.detalhes.armazem } : null; };
        const ativos = SS.ordenarFila(lista.filter((l) => SS.ATIVOS.includes(l.status))).map((l) => Object.assign({}, l, SS.slaDe(l, agora), { situacao: situacao(l) }));
        // itens que vieram do WhatsApp: resposta sugerida refeita agora, com a situação atual do pedido (nunca nome de separador/conferente; bloqueio só do pedido citado)
        let sugeridas = 0;
        for (const l of ativos) if (l.origem === "whatsapp" && sugeridas++ < 40) l.respostaSugerida = await whatsappBot().respostaSugerida(l, whatsappCtx()).catch(() => "");
        const demais = lista.filter((l) => !SS.ATIVOS.includes(l.status)).sort((a, b) => String(b.atualizadoEm).localeCompare(String(a.atualizadoEm))).slice(0, 300).map((l) => Object.assign({}, l, SS.slaDe(l, agora)));
        const tipos = {}; for (const k of SS.TIPOS_IDS) tipos[k] = { rotulo: SS.TIPOS[k].rotulo, pedido: SS.TIPOS[k].pedido, lote: Boolean(SS.TIPOS[k].lote), area: SS.TIPOS[k].area, sla: SS.TIPOS[k].sla };
        return sendJson(res, 200, { ativos, demais, tipos, areas: SS.AREAS_ROTULO, filiais: SS.FILIAIS_ROTULO, baseEm: snap && snap.savedAt ? new Date(snap.savedAt).toISOString() : null, agora: new Date(agora).toISOString() });
      };
      if (method === "GET") { await limparAnexosEmSilencio(); return responder(await solicLinhas()); }
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      if (!["status", "assumir", "interno", "prioridade", "area", "concluir_pedido", "mensagem", "apagar_anexo"].includes(corpo && corpo.acao)) return sendJson(res, 400, { error: "ação inválida" });
      let resultado, linhas;
      await comFila("solicitacoes-vendedoras", async () => {
        const atual = await objLoadParaGravar(SOLIC_OBJ);
        const feito = SS.aplicar(SS.normalizarLista(atual), corpo, sess.usuario, Date.now());
        if (feito.erro) { resultado = { erro: feito.erro }; return; }
        // o conteúdo é apagado antes de marcar: se falhar, nada muda e dá para tentar de novo
        if (feito.resultado.apagar) await objDelete(require("./solicitacoes-anexos.js").nomeDoObjeto(feito.resultado.apagar));
        linhas = feito.linhas; resultado = feito.resultado;
        await objSave(SOLIC_OBJ, { linhas });
      });
      if (resultado.erro) return sendJson(res, resultado.erro.includes("não encontrada") ? 404 : 400, { error: resultado.erro });
      return responder(linhas);
    } catch (e) {
      console.error("Erro na central de solicitações:", e);
      return sendJson(res, 500, erroPublico(e, "erro na central de solicitações"));
    }
  }

  // Administrador: quem (login) consultou qual pedido e quando — só das vendedoras com acesso. ?login=... filtra; ?max=N (até 5000).
  if (pathname === "/api/vendedoras-consultas" && method === "GET") {
    const sess = await exigir(req, res, ["admin"]); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    try {
      const q = new URL(req.url, "http://x").searchParams;
      const V = require("./vendedoras-contas.js"), login = V.normalizarLogin(q.get("login"));
      const max = Math.min(5000, Math.max(1, Math.round(Number(q.get("max"))) || 200));
      return sendJson(res, 200, { consultas: await consultasVendedoras(q.get("login") ? login || "(login inválido)" : "", max) });
    } catch (e) {
      console.error("Erro nas consultas das vendedoras:", e);
      return sendJson(res, 500, erroPublico(e, "erro nas consultas das vendedoras"));
    }
  }

  // Equipe (logada, perfil "ocorrencias" ou administrador): vê os pedidos de prioridade das vendedoras, com a situação atual do pedido, e responde.
  // Central de gestão: situação ao vivo dos pedidos (a mesma da lista de prioridades) para a fila do setor.
  const situacoesDePrioridades = async (linhas) => {
    const snap = await loadSnapshot().catch(() => null);
    let nomeTransp = null;
    try { nomeTransp = require("./consolidado.js").nomeTransportadora; } catch (e) { nomeTransp = null; }
    const saidas = await saidasDosPedidos({ p: { dias: { hoje: { itens: linhas.map((l) => [l.pedido]) } } } }).catch(() => ({}));
    const ocs = await ocorrenciasLinhas().catch(() => []), Rast = require("./rastreio.js"), mapa = new Map();
    for (const l of linhas) { const r = Rast.montarRastreio(snap, l.pedido, { saidaIso: saidas[l.pedido] || "", ocorrencias: ocs, agora: new Date(), nomeTransportadora: nomeTransp }); mapa.set(l.id, r.achado ? { texto: r.resumo.texto, nivel: r.resumo.nivel, cliente: r.detalhes.cliente, armazem: r.detalhes.armazem, transportadora: r.detalhes.transportadora } : null); }
    return mapa;
  };
  if (pathname.startsWith("/api/separacao/") && await separacao().tratar(req, res, pathname, method)) return;
  if (pathname.startsWith("/api/distribuicao/") && await distribuicao().tratar(req, res, pathname, method)) return;
  if (pathname.startsWith("/api/despacho/") && await distribuicao().tratarDespacho(req, res, pathname, method)) return; // aviso do Despacho: pedidos distribuídos que ficaram prontos (admin e perfil despacho)
  if (pathname === "/api/acessos-qualidade" && await acessosQualidade().tratar(req, res, pathname, method)) return;
  if (pathname.startsWith("/api/desempenho/") && await desempenho().tratar(req, res, pathname, method)) return;
  if (pathname.startsWith("/api/gestao/") && await gestao().tratar(req, res, pathname, method, { prioridadesLinhas: async () => { await fecharPrioridadesDespachadas(); return prioridadesLinhas(); }, situacoes: situacoesDePrioridades })) return;

  if (pathname === "/api/prioridades" && (method === "GET" || method === "POST")) {
    const sess = await exigir(req, res, ["admin", "operador"], "ocorrencias"); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    const P = require("./prioridades-store.js");
    try {
      const responder = async (linhas) => {
        const Rastreio = require("./rastreio.js");
        const snap = await loadSnapshot().catch(() => null);
        let nomeTransp = null;
        try { nomeTransp = require("./consolidado.js").nomeTransportadora; } catch (e) { nomeTransp = null; }
        const ativos = P.ordenarFila(linhas.filter((l) => P.ATIVOS.includes(l.status)));
        const limDemais = Math.min(3000, Math.max(300, Math.floor(Number(new URL(req.url, "http://x").searchParams.get("demais"))) || 300)); // "Mostrar mais" pede 600, 900... (nunca tudo de uma vez)
        const todasDemais = linhas.filter((l) => !P.ATIVOS.includes(l.status)).sort((a, b) => String(b.atualizadoEm).localeCompare(String(a.atualizadoEm))), demais = todasDemais.slice(0, limDemais);
        const saidas = await saidasDosPedidos({ p: { dias: { hoje: { itens: ativos.map((l) => [l.pedido]) } } } }).catch(() => ({}));
        const ocs = await ocorrenciasLinhas().catch(() => []);
        const situacao = (l) => { const r = Rastreio.montarRastreio(snap, l.pedido, { saidaIso: saidas[l.pedido] || "", ocorrencias: ocs, agora: new Date(), nomeTransportadora: nomeTransp }); return r.achado ? { texto: r.resumo.texto, nivel: r.resumo.nivel, cliente: r.detalhes.cliente, armazem: r.detalhes.armazem, transportadora: r.detalhes.transportadora, dias: r.detalhes.diasDesdeLiberacao, ocorrencia: r.ocorrencia ? r.ocorrencia.status : "" } : null; };
        const G = gestao(), cfgG = await G.config(), extrasG = await G.extras(ativos, cfgG, Date.now()); // prazo/atraso e sugestão de setor (só leitura; nada gravado)
        const saidaPrio = { ativos: ativos.map((l) => Object.assign({}, l, { situacao: situacao(l) }, extrasG.get(l.id))), demais, totalDemais: todasDemais.length, baseEm: snap && snap.savedAt ? new Date(snap.savedAt).toISOString() : null, agora: new Date().toISOString() };
        return method === "GET" ? G.jsonComEtag(req, res, saidaPrio) : sendJson(res, 200, saidaPrio); // GET: ETag/304 quando nada mudou (o painel pergunta de tempos em tempos)
      };
      if (method === "GET") { await fecharPrioridadesDespachadas(); return responder(await prioridadesLinhas()); }
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      let resultado, linhas;
      await comFila("prioridades-vendedoras", async () => {
        const atual = await objLoadParaGravar("prioridades-vendedoras.json");
        const feito = await gestao().aplicarLider(atual, Object.assign({}, corpo, { acao: ["status", "assumir", "interno", ...P.ACOES_GESTAO.filter((a) => a !== "resposta_vendedora")].includes(corpo && corpo.acao) ? corpo.acao : "status" }), sess, Date.now());
        if (feito.erro) { resultado = { erro: feito.erro }; return; }
        resultado = feito.resultado; linhas = await gestao().salvarPrioridades(feito.linhas, Date.now()); // o que sai da lista vai para o arquivo mensal
      });
      if (resultado.erro) return sendJson(res, resultado.erro.includes("não encontrado") ? 404 : 400, { error: resultado.erro });
      return responder(linhas);
    } catch (e) {
      console.error("Erro nas prioridades das vendedoras:", e);
      return sendJson(res, 500, erroPublico(e, "erro nas prioridades"));
    }
  }

  // Pedidos fixados (acompanhamento no painel inicial): lista compartilhada pela equipe (administrador e perfil "geral") +
  // onde cada um aparece na Saída p/ Expedição. A Saída reaproveita o cache de atraso-saidas.json (primeiro registro do pedido).
  if (pathname === "/api/pedidos-fixados" && (method === "GET" || method === "POST")) {
    const sess = await exigir(req, res, ["admin", "operador"], "geral"); if (!sess) return;
    const Fixados = require("./pedidos-fixados-store.js");
    res.setHeader("Cache-Control", "no-store");
    try {
      const responder = async (itens) => {
        const meses = { fixados: { dias: { hoje: { itens: itens.map((x) => [x.pedido]) } } } };
        const saidas = itens.length ? await saidasDosPedidos(meses).catch(() => ({})) : {};
        return sendJson(res, 200, { itens, saidas, agora: new Date().toISOString() });
      };
      if (method === "GET") {
        const dado = await objLoadLeitura("pedidos-fixados.json"); // cópia compartilhada (só leitura): normalizarLista monta objetos novos
        return responder(Fixados.normalizarLista(dado));
      }
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      let resultado;
      await comFila("pedidos-fixados", async () => {
        const dado = await objLoadParaGravar("pedidos-fixados.json");
        resultado = Fixados.aplicar(Fixados.normalizarLista(dado), corpo, sess.usuario, Date.now());
        if (!resultado.erro) await objSave("pedidos-fixados.json", { itens: resultado.itens });
      });
      if (resultado.erro) return sendJson(res, 400, { error: resultado.erro });
      return responder(resultado.itens);
    } catch (e) {
      console.error("Erro nos pedidos fixados:", e);
      return sendJson(res, 500, erroPublico(e, "erro nos pedidos fixados"));
    }
  }

  // Ocorrências da expedição (por nota fiscal): lista compartilhada (administrador e perfil "ocorrencias") + o que o SC9 sabe de cada nota
  // (cliente, pedido, despacho, Saída p/ Expedição). Na primeira abertura entram as 3 linhas que a expedição já tinha na planilha.
  if (pathname === "/api/ocorrencias" && (method === "GET" || method === "POST")) {
    // ler: quem tem acesso, ou o link sem senha do Histórico de Atraso (?k=); registrar/apagar/importar: sempre usuário e senha
    // Gravar (só "salvar": registrar ou editar) também vale com o link do histórico, para quem recebeu o link (ex.: a Erica) poder
    // justificar atrasos sem usuário e senha. Apagar e importar do Excel continuam exigindo usuário e senha. Fica registrado como "Link do histórico".
    let sess = null, viaLink = false, semValor = false;
    // quem tem uma sessão de operador SEM o acesso "Ocorrências" (ex.: logada na Saída no mesmo navegador) usa o link como qualquer outra pessoa
    const sessaoOc = method === "POST" ? await getSession(req) : null;
    const sessaoTemOc = Boolean(sessaoOc && (sessaoOc.role === "admin" || (Array.isArray(sessaoOc.perfis) && sessaoOc.perfis.includes("ocorrencias"))));
    if (method === "GET" && (await linkAtrasoValido(req))) { semValor = true; /* leitura liberada pelo link com código */ }
    else if (method === "POST" && !sessaoTemOc && (await linkAtrasoValido(req))) {
      viaLink = true; semValor = true;
      if (limiteVendedoras("oc-link|" + ipDe(req), 60, 10 * 60 * 1000)) return sendJson(res, 429, { error: "Muitas alterações em pouco tempo. Aguarde alguns minutos." });
    } else { sess = await exigir(req, res, ["admin", "operador"], "ocorrencias"); if (!sess) return; }
    const Oc = require("./ocorrencias-store.js");
    const Lookup = require("./ocorrencias-lookup.js");
    res.setHeader("Cache-Control", "no-store");
    try {
      const responder = async (linhas, extra) => {
        const notas = {}, saidas = {}, porPedido = {};
        try {
          const nfs = Array.from(new Set(linhas.map((l) => l.nf).filter(Boolean)));
          const soPedido = Array.from(new Set(linhas.map((l) => l.pedido).filter(Boolean)));
          let nomeTransp = null;
          try { nomeTransp = require("./consolidado.js").nomeTransportadora; } catch (e) { nomeTransp = null; }
          const snap = await loadSnapshot().catch(() => null);
          Object.assign(notas, Lookup.procurarNotas(snap, nfs, nomeTransp));
          Object.assign(porPedido, Lookup.procurarPedidos(snap, soPedido, nomeTransp));
          const pedidos = Object.values(notas).concat(Object.values(porPedido)).map((n) => [n.pedido]);
          if (pedidos.length) Object.assign(saidas, await saidasDosPedidos({ ocorrencias: { dias: { hoje: { itens: pedidos } } } }).catch(() => ({})));
        } catch (e) { console.error("Erro ao cruzar as ocorrências com o SC9:", e); }
        // pelo link (sem usuário e senha) não sai o valor em R$ da nota: a página do histórico não usa, e o link serviria para consultar qualquer nota
        if (semValor) for (const o of Object.values(notas).concat(Object.values(porPedido))) if (o && typeof o === "object") delete o.valor;
        return sendJson(res, 200, Object.assign({ linhas, notas, pedidos: porPedido, saidas, agora: new Date().toISOString() }, extra || {}));
      };
      if (method === "GET") {
        return responder(await ocorrenciasLinhas());
      }
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      if (viaLink && !(corpo && corpo.acao === "salvar")) return sendJson(res, 403, { error: "Com o link só dá para registrar e editar. Para apagar ou importar, entre com usuário e senha." });
      let resultado;
      await comFila("ocorrencias", async () => {
        const dado = await objLoadParaGravar("ocorrencias-expedicao.json");
        resultado = Oc.aplicar(Oc.normalizarLista(dado), corpo, sess ? sess.usuario : "Link do histórico", Date.now());
        if (!resultado.erro) { await objSave("ocorrencias-expedicao.json", { linhas: resultado.linhas }); rastreioCache.ocorrencias = null; }
      });
      if (resultado.erro) return sendJson(res, resultado.conflito ? 409 : resultado.erro.startsWith("Linha não encontrada") ? 404 : 400, { error: resultado.erro });
      return responder(resultado.linhas, { resultado: resultado.resultado || null });
    } catch (e) {
      console.error("Erro nas ocorrências:", e);
      return sendJson(res, 500, erroPublico(e, "erro nas ocorrências"));
    }
  }

  // Administrador: ver / gerar / desativar o link sem senha da página do histórico.
  if (pathname === "/api/atraso-historico-link" && (method === "GET" || method === "POST")) {
    const sess = await exigir(req, res, ["admin"]); if (!sess) return;
    res.setHeader("Cache-Control", "no-store");
    try {
      if (method === "GET") {
        const dado = await objLoad("atraso-link.json", { fresh: true }).catch(() => null);
        return sendJson(res, 200, { token: (dado && dado.token) || null, criadoEm: (dado && dado.criadoEm) || null });
      }
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      const acao = corpo && corpo.acao;
      if (acao !== "gerar" && acao !== "desativar") return sendJson(res, 400, { error: "ação inválida" });
      const novo = acao === "gerar" ? { token: crypto.randomBytes(24).toString("base64url"), criadoEm: new Date().toISOString(), criadoPor: sess.usuario } : { token: null, criadoEm: null, desativadoEm: new Date().toISOString(), desativadoPor: sess.usuario };
      await comFila("atraso-link", async () => { await objSave("atraso-link.json", novo); });
      return sendJson(res, 200, { token: novo.token, criadoEm: novo.criadoEm });
    } catch (e) {
      console.error("Erro no link do histórico de atraso:", e);
      return sendJson(res, 500, erroPublico(e, "erro no link do histórico de atraso"));
    }
  }

  // Histórico de atraso do Relatório Geral: uma foto por dia, guardada por mês (arquivos atraso-historico-AAAA-MM.json).
  // Gravar um dia troca só aquele dia. GET devolve os últimos N meses (padrão 6) para o Excel montar uma aba por mês.
  // Geral lançado × feito (Histórico de Atraso): pedidos e peças lançados no SC9 num período contra o que foi feito (Enviado). Só leitura.
  if (pathname === '/api/atraso-geral/recuperar' && method === 'POST') {
    if (!(await exigir(req, res, ['admin']))) return;
    try {
      const corpo = await readJsonBody(req);
      if (!corpo || !Array.isArray(corpo.items) || !corpo.items.length || corpo.items.length > 200000) return sendJson(res,400,{error:'Base preservada inválida.'});
      const G = require('./atraso-geral.js');
      if (corpo.items.some(it => !it || !it.pedido || !G.intervaloDaBase({items:[it]}).de || !Number.isFinite(it.qt) || it.qt < 0)) return sendJson(res,400,{error:'Há linhas com pedido, data, armazém ou quantidade inválidos.'});
      const base = {items:corpo.items,entregaCounts:Array.isArray(corpo.entregaCounts)?corpo.entregaCounts:[],sc5PorPedido:Array.isArray(corpo.sc5PorPedido)?corpo.sc5PorPedido:[],savedAt:new Date().toISOString()};
      const store = require('./atraso-geral-store.js');
      await store.criar({objLoad,objLoadParaGravar,objSave,comFila}).guardar(base);
      return sendJson(res,200,{ok:true,meses:Object.keys(store.separar(base)).sort(),linhas:base.items.length});
    } catch(e) { return sendJson(res,500,erroPublico(e,'Erro ao recuperar o histórico mensal.')); }
  }
  if (pathname === "/api/atraso-geral" && method === "GET") {
    if (!(await linkAtrasoValido(req)) && !(await exigir(req, res, ["admin", "operador"], "geral"))) return;
    res.setHeader("Cache-Control", "no-store");
    try {
      const q = new URL(req.url, "http://x").searchParams;
      const op = { de: String(q.get("de") || "").slice(0, 10), ate: String(q.get("ate") || "").slice(0, 10), arm: String(q.get("arm") || "").slice(0, 20), tr: String(q.get("tr") || "").slice(0, 40) };
      const snap = await loadSnapshot();
      const baseHistorica = await require('./atraso-geral-store.js').criar({objLoad, objLoadParaGravar, objSave, comFila}).carregar(snap, op.de, op.ate);
      const versao = baseHistorica.savedAt ? String(baseHistorica.savedAt) : "";
      // A versão de um mês recuperado pode mudar sem alterar latest.json.
      const r = require("./atraso-geral.js").montarGeral(baseHistorica, op);
      return sendJson(res, 200, Object.assign({ baseEm: versao ? new Date(versao).toISOString() : null }, r));
    } catch (e) {
      console.error("Erro no geral lançado x feito:", e);
      return sendJson(res, 500, erroPublico(e, "erro ao montar o geral"));
    }
  }
  if (pathname === "/api/atraso-historico" && (method === "GET" || method === "POST")) {
    // gravar a foto do dia: só o administrador. Ler (a página /historico-atraso.html): administrador, perfil "geral" ou quem tem o
    // link com código (?k=...), que só consegue LER (nada de gravar).
    if (method === "GET" && (await linkAtrasoValido(req))) { /* leitura liberada pelo link com código */ }
    else if (!(await (method === "GET" ? exigir(req, res, ["admin", "operador"], "geral") : exigir(req, res, ["admin"])))) return;
    const AtrasoHistorico = require("./atraso-historico.js");
    res.setHeader("Cache-Control", "no-store");
    try {
      if (method === "GET") {
        const consulta = new URL(req.url, "http://x").searchParams;
        const n = Math.min(24, Math.max(1, Math.round(Number(consulta.get("meses"))) || 6));
        const meses = {}, expedicao = {}, faturados = {};
        if (consulta.get("so") === "saidas") {
          // atualização em tempo real da página: só o cruzamento com a Saída p/ Expedição (barato; não mexe nas fotos)
          const listaMesesSaidas = AtrasoHistorico.ultimosMeses(mesSP(), n);
          const lidosSaidas = await Promise.all(listaMesesSaidas.map((mes) => objLoad(AtrasoHistorico.nomeDoMes(mes), { fresh: true })));
          listaMesesSaidas.forEach((mes, i) => { const dado = lidosSaidas[i]; if (dado && dado.dias && Object.keys(dado.dias).length) meses[mes] = dado; });
          return sendJson(res, 200, { saidas: await saidasDosPedidos(meses).catch(() => ({})), ocorrencias: await ocorrenciasParaPagina() });
        }
        // cada mês: a foto e o arquivo de despacho (lido UMA vez; dele saem os despachados e os faturados). Os meses são lidos em paralelo.
        const listaMeses = AtrasoHistorico.ultimosMeses(mesSP(), n);
        const lidos = await Promise.all(listaMeses.map(async (mes) => ({
          dado: await objLoad(AtrasoHistorico.nomeDoMes(mes), { fresh: true }),
          desp: await objLoad("atraso-expedicao-" + mes + ".json", { fresh: true })
        })));
        listaMeses.forEach((mes, i) => {
          const { dado, desp } = lidos[i];
          if (dado && dado.dias && Object.keys(dado.dias).length) meses[mes] = dado;
          const exp = (desp && desp.dias) || {};
          if (Object.keys(exp).length) expedicao[mes] = exp;
          const fat = (desp && desp.faturados) || {};
          if (Object.keys(fat).length) faturados[mes] = fat;
        });
        const dadoEntregues = await objLoad("atraso-entregues.json", { fresh: true });
        const saidas = await saidasDosPedidos(meses).catch(() => ({}));
        return sendJson(res, 200, { meses, expedicao, faturados, entregues: (dadoEntregues && dadoEntregues.pedidos) || {}, saidas, ocorrencias: await ocorrenciasParaPagina() });
      }
      let corpo;
      try { corpo = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      let registro;
      try { registro = AtrasoHistorico.normalizarRegistro(corpo); } catch (e) { return sendJson(res, 400, { error: e.message }); }
      const amanha = diaSP(new Date(Date.now() + 24 * 3600 * 1000));
      if (registro.dia > amanha) return sendJson(res, 400, { error: "Dia no futuro." });
      const mes = AtrasoHistorico.mesDoDia(registro.dia);
      let recusada = null;
      await comFila("atraso-historico-" + mes, async () => {
        const atual = await objLoadParaGravar(AtrasoHistorico.nomeDoMes(mes));
        // dia que já passou não deve ser trocado por uma foto muito menor (arquivo errado, exportação incompleta); com "forcar" vale
        const antes = atual && atual.dias && atual.dias[registro.dia];
        if (!corpo.forcar && registro.dia < diaSP() && antes && Array.isArray(antes.itens) && antes.itens.length >= 10 && registro.itens.length < antes.itens.length / 2) {
          recusada = antes.itens.length; return;
        }
        await objSave(AtrasoHistorico.nomeDoMes(mes), AtrasoHistorico.mesclarDia(atual, registro));
      });
      if (recusada !== null) return sendJson(res, 409, { error: "A foto de " + registro.dia + " já tinha " + recusada + " pedidos e a nova tem " + registro.itens.length + ". Parece uma exportação incompleta, então nada foi trocado. Se está certo, envie de novo com forcar." });
      const despachados = AtrasoHistorico.normalizarDespachados(corpo.despachados);
      await guardarDespacho(AtrasoHistorico, despachados, AtrasoHistorico.normalizarDespachados(corpo.faturados));
      const entregues = AtrasoHistorico.normalizarEntregues(corpo.entregues);
      if (Object.keys(entregues).length) {
        await comFila("atraso-entregues", async () => {
          const atual = await objLoadParaGravar("atraso-entregues.json");
          await objSave("atraso-entregues.json", { pedidos: AtrasoHistorico.mesclarEntregues(atual && atual.pedidos, entregues, diaSP()) });
        });
      }
      return sendJson(res, 200, { ok: true, dia: registro.dia, pedidos: registro.itens.length, diasDespacho: Object.keys(despachados).length });
    } catch (e) {
      console.error("Erro no histórico de atraso:", e);
      return sendJson(res, 500, erroPublico(e, "erro no histórico de atraso"));
    }
  }

  // Recebimento físico direto. O histórico do fluxo antigo fica em seu arquivo original.
  if(pathname==='/api/controle-recebimentos'&&['GET','POST'].includes(method)){
    const sess=await exigir(req,res,['admin','operador'],'controle0201');if(!sess)return;
    const Receiving=require('./receiving-control.js');
    const view=data=>{if(receivingResultCache?.revision===data.revision)return receivingResultCache;const result=Receiving.reconcile(data.entries,data.sd3);return receivingResultCache={revision:data.revision,...result,excess:result.excess.slice(0,200),excessTotal:result.excess.length,sd3:{updatedAt:data.sd3.updatedAt||null,source:data.sd3.source||'',coverage:(data.sd3.coverage||[]).slice(-40)}};};
    res.setHeader('Cache-Control','no-store');
    try{
      if(method==='GET')return await comFila('controle-recebimentos',async()=>sendJson(res,200,view(await receivingLoad())));
      const body=await readJsonBody(req),owner=String(sess.usuario||sess.user||'admin'),now=new Date().toISOString();
      if(['receber','resolverProduto','cancelarRecebimento'].includes(body.acao))return await comFila('controle-recebimentos',async()=>{
        const current=await receivingLoad(),entries=current.entries||[];
        if(body.acao==='receber'){
          if(!/^[0-9a-f-]{36}$/i.test(String(body.id||'')))throw new ErroHttp(400,'Identificador inválido. Atualize a página e tente novamente.');
          const lote=String(body.lote||'').trim(),quantidade=Number(body.quantidade),filial=Receiving.code(body.filial);
          if(!lote||lote.length>100||!filial||filial.length>10||!Number.isFinite(quantidade)||quantidade<.000001||quantidade>1e9)throw new ErroHttp(400,'Informe lote e quantidade recebida positiva e válida.');
          const existing=entries.find(e=>e.id===body.id);
          if(existing){if(existing.createdBy!==owner||existing.lote!==lote||existing.quantidade!==quantidade||existing.filial!==filial)throw new ErroHttp(400,'Identificador já utilizado por outro recebimento.');return sendJson(res,200,{ok:true,alreadySaved:true,...view(current)});}
          const entry={id:body.id,sequence:entries.length,filial,lote,quantidade,createdAt:now,createdBy:owner,createdByName:sess.nome||owner};
          const next={...current,revision:crypto.randomUUID(),entries:[...entries,entry]};await receivingSave(next);return sendJson(res,200,{ok:true,...view(next)});
        }
        const entry=entries.find(e=>e.id===body.id);if(!entry)throw new ErroHttp(400,'Recebimento não encontrado.');
        if(sess.role!=='admin'&&entry.createdBy!==owner)return sendJson(res,403,{error:'Somente quem registrou ou um administrador pode corrigir este recebimento.'});
        if(entry.cancelledAt)throw new ErroHttp(400,'Este registro já foi cancelado.');
        let patch;
        if(body.acao==='resolverProduto'){
          const row=Receiving.reconcile([entry],current.sd3).rows[0],produto=String(body.produto||'').trim();if(!row.candidates.includes(produto))throw new ErroHttp(400,'Escolha um dos produtos encontrados para este lote no SD3.');
          patch={produto,productResolvedAt:now,productResolvedBy:owner};
        }else{const reason=String(body.motivo||'').trim();if(!reason||reason.length>1000)throw new ErroHttp(400,'Informe o motivo do cancelamento (até 1.000 caracteres).');patch={cancelledAt:now,cancelledBy:owner,cancelReason:reason};}
        const next={...current,revision:crypto.randomUUID(),entries:entries.map(e=>e.id===entry.id?{...e,...patch}:e)};await receivingSave(next);return sendJson(res,200,{ok:true,...view(next)});
      });
      // O perfil controle0201 já foi exigido na entrada; cada importação pertence ao usuário que a iniciou.
      for(const [id,u]of receivingUploads)if(Date.now()-u.created>30*60*1000)receivingUploads.delete(id);
      if(body.acao==='iniciarSD3')return await comFila('controle-recebimentos',async()=>{
        if(receivingUploads.size>=3)throw new ErroHttp(400,'Há importações em andamento. Aguarde ou cancele a anterior.');
        const current=await receivingLoad(),id=crypto.randomUUID();receivingUploads.set(id,{owner,created:Date.now(),rows:[],next:0,revision:current.revision,name:String(body.name||'SD3').slice(0,200)});return sendJson(res,200,{id});
      });
      const upload=receivingUploads.get(body.id);if(!upload||upload.owner!==owner)return sendJson(res,409,{error:'Importação expirada. Carregue o arquivo novamente.'});
      if(body.acao==='cancelarSD3'){receivingUploads.delete(body.id);return sendJson(res,200,{ok:true});}
      if(body.acao==='loteSD3'){
        if(body.sequence!==upload.next||!Array.isArray(body.rows)||!body.rows.length||body.rows.length>2000||upload.rows.length+body.rows.length>500000)throw new ErroHttp(400,'Lote de importação inválido ou fora de sequência.');
        const rows=body.rows.map(Receiving.normalizeMovement).filter(Boolean);upload.rows.push(...rows);upload.next++;upload.preview=null;return sendJson(res,200,{received:upload.rows.length});
      }
      if(!['preverSD3','aplicarSD3'].includes(body.acao))throw new ErroHttp(400,'Ação inválida.');
      return await comFila('controle-recebimentos',async()=>{
        const current=await receivingLoad();if(upload.revision!==current.revision)throw new ErroHttp(400,'Os recebimentos ou o SD3 mudaram. Carregue o arquivo e confira a prévia novamente.');
        const options=body.acao==='preverSD3'?{filial:Receiving.code(body.filial),desde:Receiving.date(body.desde),ate:Receiving.date(body.ate),extractedAt:body.extractedAt??null}:upload.preview;
        if(!options)throw new ErroHttp(400,'Confira a prévia antes de aplicar.');
        if(options.ate>Receiving.spDay(now))throw new ErroHttp(400,'A cobertura do SD3 não pode terminar em uma data futura.');
        const result=Receiving.replacePeriod(current.sd3,upload.rows,{...options,now,name:upload.name,importedBy:owner}),next={...current,revision:crypto.randomUUID(),sd3:result.sd3},analysis=Receiving.reconcile(next.entries,next.sd3);
                if(body.acao==='preverSD3'){
          const before=new Map(view(current).rows.filter(row=>row.filial===options.filial).map(row=>[row.id,row.status]));
          const stats={conferido:0,saldo_parcial:0,aguardando_sd3:0,divergente:0,produto_ambiguo:0};
          const changes={conferido:0,aguardando_sd3:0,divergente:0,other:0};
          for(const row of analysis.rows){
            if(row.filial!==options.filial||row.status==='cancelado')continue;
            stats[row.status]++;
            if(before.get(row.id)!==row.status)changes[Object.hasOwn(changes,row.status)?row.status:'other']++;
          }
          upload.preview=options;
          return sendJson(res,200,{ok:true,...result.stats,stats,changes,filial:options.filial,desde:options.desde,ate:options.ate});
        }
        const backup='controle-recebimentos-backup-'+crypto.randomUUID()+'.json';await objSave(backup,{data:current,savedAt:now});await receivingSave(next);receivingUploads.delete(body.id);return sendJson(res,200,{ok:true,backup,...view(next)});
      });
    }catch(e){if(e instanceof Receiving.ValidationError)return sendJson(res,400,{error:e.message});return sendJson(res,e.status||500,erroPublico(e,'Erro no recebimento ou na conferência do SD3.'));}
  }

  // ---- Conferência do Controle 02->01 com o SD3 (Protheus) ----
  // O arquivo do SD3 NUNCA fica salvo aqui. O administrador carrega no navegador, o
  // navegador cruza com o controle e manda só o RESULTADO de cada entrega (compacto).
  // Assim o operador também vê a conferência, sem a movimentação inteira ir pro servidor.
  // Endpoint próprio (e não o upsert do controle) pra gravar SÓ esse campo: um upsert
  // substitui a entrega inteira e poderia desfazer um recebimento que o operador
  // acabou de confirmar.
  if (pathname === "/api/controle-sd3" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "controle0201"))) return;
    try {
      const data = await objLoad(CONTROLE_SD3_OBJ);
      res.setHeader("Cache-Control", "no-store");
      return sendJson(res, 200, { extra: data || null });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar a conferência com o SD3")); }
  }
  if (pathname === "/api/controle-sd3" && method === "POST") {
    const sess = await exigir(req, res, ["admin"]); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    body = body || {};
    const resultados = Array.isArray(body.resultados) ? body.resultados : [];
    if (resultados.length > 3000) return sendJson(res, 400, { error: "resultados demais de uma vez (máximo 3000)" });
    try {
      const mapa = new Map();
      for (const r of resultados) {
        if (!r || typeof r.id !== "string") continue;
        const c = sanitizarConferenciaSD3(r.conferenciaSD3);
        if (c) mapa.set(r.id, c);
      }
      const extra = sanitizarExtraSD3(body.extra);
      const saida = await comFilaControle(async () => {
        const atual = await loadControle();
        const lista = (atual && Array.isArray(atual.entries)) ? atual.entries : [];
        let atualizados = 0;
        const nova = lista.map((e) => { const c = mapa.get(e.id); if (!c) return e; atualizados++; return { ...e, conferenciaSD3: c }; });
        const agora = new Date().toISOString();
        if (atualizados) await saveControle({ ...(atual || {}), entries: nova, savedAt: agora });
        await objSave(CONTROLE_SD3_OBJ, { ...extra, atualizadoEm: agora, atualizadoPor: sess.nome || sess.usuario || "administrador" });
        return { ok: true, atualizados, semRegistro: extra.semRegistro.length };
      });
      return sendJson(res, 200, saida);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao salvar a conferência com o SD3")); }
  }

  // ---- saldo por lote (administrador e operador) ----
  if (pathname === "/api/saldo" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "controle0201"))) return;
    try {
      const data = await objLoad(SALDO_OBJ);
      res.setHeader("Cache-Control", "no-store");
      return sendJson(res, 200, { saldoPorLote: data ? data.saldoPorLote : null, savedAt: data ? data.savedAt || null : null });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar saldo")); }
  }

  // ---- Controle 02->01 (administrador e operador) ----
  // GUARDADO À PARTE do snapshot do SC9. O POST recebe só a diferença e junta com o
  // que já existe: { upserts, removeIds, reset, seedIfEmpty }. Quem fez cada coisa
  // é carimbado AQUI, a partir da sessão (o navegador não consegue assinar por outro).
  if (pathname === "/api/controle" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "controle0201"))) return;
    try {
      res.setHeader("Cache-Control", "no-store");
      const t = await objTexto(CONTROLE_OBJ); // sem JSON.parse/stringify/gzip a cada consulta: a resposta pronta vale enquanto o arquivo não muda
      return await sendJsonPronto(res, 200, "controle", t.texto === undefined ? "" : t.versao, async () => { const data = t.texto === undefined ? await loadControle() : t.texto === null ? null : JSON.parse(t.texto); return { entries: (data && Array.isArray(data.entries)) ? data.entries : [], savedAt: data ? data.savedAt || null : null }; });
    } catch (e) {
      console.error("Erro ao carregar controle:", e);
      return sendJson(res, 500, erroPublico(e, "erro ao carregar controle"));
    }
  }

  if (pathname === "/api/controle" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"], "controle0201"); if (!sess) return;
    const ehAdmin = sess.role === "admin";
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    body = body || {};
    if (!ehAdmin && (body.reset === true || (Array.isArray(body.removeIds) && body.removeIds.length) || Array.isArray(body.seedIfEmpty))) {
      return sendJson(res, 403, { error: "Seu acesso não permite apagar nem limpar registros." });
    }
    try {
      let ignorados = 0;
      const entries = await comFilaControle(async () => {
        const atual = await loadControle();
        let lista = (atual && Array.isArray(atual.entries)) ? atual.entries : [];
        const agora = new Date().toISOString();
        if (!lista.length && Array.isArray(body.seedIfEmpty)) lista = body.seedIfEmpty.slice(0, 20000).filter((x) => x && typeof x.id === "string" && JSON.stringify(x).length <= 20000);
        if (body.reset === true) lista = [];
        if (Array.isArray(body.removeIds) && body.removeIds.length) {
          const rm = new Set(body.removeIds);
          lista = lista.filter((x) => !rm.has(x.id));
        }
        if (Array.isArray(body.upserts)) {
          const novos = [];
          for (const u0 of body.upserts.slice(0, ehAdmin ? 20000 : 2000)) {
            if (!u0 || typeof u0.id !== "string" || u0.id.length > 120) continue;
            if (JSON.stringify(u0).length > 20000) { ignorados++; continue; } // um registro de verdade tem poucos KB
            
            const i = lista.findIndex((x) => x.id === u0.id);
            const existente = i >= 0 ? lista[i] : null;
            const existenteConfirmado = Boolean(existente) && existente.qtdRecebida !== null && existente.qtdRecebida !== undefined;
            // operador não mexe no que já foi confirmado
            if (!ehAdmin && existenteConfirmado) { ignorados++; continue; }
            // uma cópia velha (de um navegador que ficou sem salvar) nunca "desconfirma" uma entrega já confirmada
            if (existenteConfirmado && (u0.qtdRecebida === null || u0.qtdRecebida === undefined)) { ignorados++; continue; }
            const u = { ...u0 };
            for (const k of CAMPOS_IDENTIDADE) delete u[k]; // identidade nunca vem do navegador
            delete u.conferenciaSD3; // resultado do SD3 só entra por /api/controle-sd3 (admin) — nunca por aqui
            if (existente) {
              for (const k of CAMPOS_IDENTIDADE) if (existente[k] !== undefined) u[k] = existente[k];
              if (existente.conferenciaSD3 !== undefined) u.conferenciaSD3 = existente.conferenciaSD3; // reenviar uma entrega antiga não apaga a conferência
            } else {
              u.criadoPorUsuario = sess.usuario; u.criadoPorNome = sess.nome; u.criadoEm = agora;
              if (!ehAdmin) { // operador só cria registro "aguardando", em nome dele
                u.entreguePor = sess.nome; u.status = "aguardando"; u.qtdRecebida = null;
                u.confirmadoPor = null; u.dataConfirmacao = null; u.validacao = null;
              }
            }
            const confirmando = u.qtdRecebida !== null && u.qtdRecebida !== undefined;
            if (confirmando && !existenteConfirmado && !u.confirmadoPorUsuario) {
              u.confirmadoPorUsuario = sess.usuario; u.confirmadoPorNome = sess.nome; u.confirmadoEm = agora;
              if (!ehAdmin) u.confirmadoPor = sess.nome;
            }
            if (existente) lista[i] = u; else novos.push(u);
          }
          lista = [...novos, ...lista]; // mais novo na frente
        }
        await saveControle({ entries: lista, savedAt: agora });
        return lista;
      });
      return sendJson(res, 200, { ok: true, entries, ignorados });
    } catch (e) {
      console.error("Erro ao salvar controle:", e);
      return sendJson(res, 500, erroPublico(e, "erro ao salvar controle"));
    }
  }

  // ---- Saída para expedição (administrador e operador com o perfil "saida") ----
  if (pathname === "/api/saida/bipar" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"], "saida"); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    body = body || {};
    const ped = normalizarPedido(body.pedido);
    if (!ped) return sendJson(res, 400, { error: "Código inválido: leia só o número do pedido." });
    let indice = null;
    try { indice = await indiceCarregar(); } catch { /* sem índice: registra mesmo assim, sinalizado */ }
    const info = infoDoPedido(indice, ped);
    const hoje = diaSP();
    try {
      const r = await comFila("saida", async () => {
        let existente = null;
        for (const dia of await diasRecentesPrimeiro(hoje)) {
          const d = await saidaCarregar(dia);
          existente = d.entries.find((e) => e.pedido === ped) || null; // mais novo primeiro
          if (existente) break;
        }
        if (existente && body.reenvio !== true) return { duplicado: existente };
        const atual = await saidaCarregar(hoje);
        // cópia RASA (não JSON.parse(JSON.stringify(...)) do dia inteiro) — só
        // estamos adicionando 1 registro no topo, não precisamos clonar em
        // profundidade os que já existem. Com vários bipes seguidos, a
        // clonagem funda do dia inteiro pesava memória à toa.
        const novo = { ...atual, entries: [...atual.entries], removidos: atual.removidos };
        const entry = {
          id: `sp_${ped}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`, pedido: ped,
          registradoPorUsuario: sess.usuario, registradoPorNome: sess.nome, registradoEm: new Date().toISOString(),
          semDadoSC9: !info, baseSavedAt: indice ? indice.savedAt || null : null,
          reenvio: Boolean(existente), reenvioDe: existente ? existente.id : null, info: resumoInfo(info),
        };
        novo.entries.unshift(entry);
        await saidaDiasAdicionar(hoje);
        await saidaGravar(hoje, novo);
        return { entry, total: novo.entries.length };
      });
      if (r.duplicado) return sendJson(res, 409, { error: "duplicado", duplicado: Transportadoras.entrada(r.duplicado), info });
      return sendJson(res, 200, { ok: true, entry: Transportadoras.entrada(r.entry), info, totalHoje: r.total, baseSavedAt: indice ? indice.savedAt || null : null });
    } catch (e) {
      console.error("Erro ao bipar:", e);
      return sendJson(res, 500, erroPublico(e, "erro ao registrar o pedido"));
    }
  }

  if (pathname === "/api/saida" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"], "saida"); if (!sess) return;
    const q = new URL(req.url, "http://localhost").searchParams;
    const hoje = diaSP();
    const dia = q.get("dia") || hoje;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return sendJson(res, 400, { error: "dia inválido" });
    if (sess.role !== "admin" && dia !== hoje && dia !== diaAnterior(hoje, 1)) return sendJson(res, 403, { error: "seu acesso só mostra hoje e ontem" });
    try {
      const d = await saidaCarregar(dia);
      res.setHeader("Cache-Control", "no-store");
      if (q.get("v") !== null && Number(q.get("v")) === (d.versao || 0)) return sendJson(res, 200, { igual: true, versao: d.versao || 0, hoje });
      let baseSavedAt = null;
      try { const ix = await indiceCarregar(); baseSavedAt = ix ? ix.savedAt || null : null; } catch { /* sem índice */ }
      let retencao = null;
      if (sess.role === "admin") {
        const idx = await saidaIdxCarregar();
        const corte = diaAnterior(hoje, SAIDA_RETENCAO_DIAS), limite = diaAnterior(hoje, SAIDA_RETENCAO_DIAS - SAIDA_AVISO_DIAS);
        const lista = idx.dias.slice().sort();
        retencao = {
          dias: SAIDA_RETENCAO_DIAS, diasGuardados: lista.length,
          vencidos: lista.filter((x) => x < corte), venceEmBreve: lista.filter((x) => x >= corte && x <= limite),
          exportados: Object.fromEntries(Object.entries(idx.exportados).map(([k, v]) => [k, { em: v.em, pedidos: v.pedidos }])),
        };
      }
      return sendJson(res, 200, { dia, hoje, versao: d.versao || 0, entries: d.entries.map(Transportadoras.entrada), removidos: sess.role === "admin" ? d.removidos : d.removidos.length, baseSavedAt, retencao });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar a saída")); }
  }

  if (pathname === "/api/saida/desfazer" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"], "saida"); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const id = body && typeof body.id === "string" ? body.id : "";
    const hoje = diaSP();
    try {
      const r = await comFila("saida", async () => {
        const diasBusca = sess.role === "admin" ? await diasRecentesPrimeiro(hoje) : [hoje, diaAnterior(hoje, 1)];
        for (const dia of diasBusca) {
          const atual = await saidaCarregar(dia);
          const e = atual.entries.find((x) => x.id === id);
          if (!e) continue;
          if (sess.role !== "admin") {
            if (e.registradoPorUsuario !== sess.usuario) return { erro: 403, msg: "Só quem bipou consegue desfazer o próprio bipe." };
            if (Date.now() - new Date(e.registradoEm).getTime() > DESFAZER_MS) return { erro: 403, msg: "O prazo pra desfazer acabou. Fale com o administrador." };
          }
          const novo = JSON.parse(JSON.stringify(atual));
          novo.entries = novo.entries.filter((x) => x.id !== id);
          novo.removidos.push({ id: e.id, pedido: e.pedido, removidoPorUsuario: sess.usuario, removidoPorNome: sess.nome, removidoEm: new Date().toISOString(), registradoPorUsuario: e.registradoPorUsuario, registradoEm: e.registradoEm });
          await saidaGravar(dia, novo);
          return { ok: true, versao: novo.versao };
        }
        return { erro: 404, msg: "Registro não encontrado (talvez já tenha sido desfeito)." };
      });
      if (r.erro) return sendJson(res, r.erro, { error: r.msg });
      return sendJson(res, 200, r);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao desfazer")); }
  }

  // Pedido de ALTERAÇÃO: no fechamento, quando falta lote/produto no pedido
  // principal, a diferença sai num "pedido de complemento" à parte. Marcar um
  // bipe como alteração tira ele da lista normal (fica pendente, à espera do
  // número do complemento); confirmar com os dados do complemento devolve ele
  // pra lista normal, já vinculado. Segue o MESMO padrão seguro do desfazer:
  // localiza o registro exato por id, clona só aquele dia, muta só aquele
  // registro — nunca mexe em nenhum outro bipe, de nenhum outro dia.
  if (pathname === "/api/saida/alteracao" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"]); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const id = body && typeof body.id === "string" ? body.id : "";
    const acao = body && body.acao;
    if (!id) return sendJson(res, 400, { error: "informe o id do registro" });
    if (!["marcar", "confirmar", "cancelar"].includes(acao)) return sendJson(res, 400, { error: "ação inválida (use marcar, confirmar ou cancelar)" });
    const perfis = sess.perfis || [];
    if (sess.role !== "admin" && !perfis.includes("saida") && (acao === "marcar" || !perfis.includes("alteracoes"))) {
      return sendJson(res, 403, { error: "seu acesso não permite isso" });
    }
    const hoje = diaSP();
    try {
      const r = await comFila("saida", async () => {
        const dias = await diasRecentesPrimeiro(hoje);
        for (const dia of dias) {
          const atual = await saidaCarregar(dia);
          const idx = atual.entries.findIndex((x) => x.id === id);
          if (idx === -1) continue;
          // clona TUDO antes de mudar qualquer coisa — se der erro de
          // validação no meio (ex.: campo faltando), nada foi salvo ainda.
          const novo = JSON.parse(JSON.stringify(atual));
          const e = novo.entries[idx];
          if (acao === "marcar" ? e.alteracao : e.alteracao?.status !== "pendente") {
            return { erro: 409, msg: "a situação da alteração mudou. Atualize a revisão antes de continuar." };
          }
          if (acao === "marcar") {
            // quem bipa só avisa "isso precisa de alteração" — um clique, sem
            // preencher nada. Item, quantidade, lote e o pedido de complemento
            // ficam todos pra quem for de fato tratar a alteração depois
            // (normalmente é essa pessoa quem cria o pedido de complemento,
            // então só ela sabe o número dele).
            e.alteracao = { status: "pendente", marcadoEm: new Date().toISOString(), marcadoPorUsuario: sess.usuario, marcadoPorNome: sess.nome };
          } else if (acao === "cancelar") {
            e.alteracao = null;
          } else {
            const pedidoComplemento = normalizarPedido(body.pedidoComplemento || "");
            const motivo = String(body.motivo || "").trim();
            // aceita tanto a lista nova (itens: [...]) quanto o formato antigo
            // de item único, convertendo pro novo formato — um pedido pode
            // precisar alterar mais de um item/lote de uma vez.
            const itensEntrada = Array.isArray(body.itens) ? body.itens : (body.item ? [{ item: body.item, quantidade: body.quantidade, lote: body.lote }] : []);
            if (!pedidoComplemento) return { erro: 400, msg: "informe o número do pedido de complemento" };
            if (pedidoComplemento === normalizarPedido(e.pedido)) return { erro: 400, msg: "o pedido de complemento deve ser diferente do pedido original" };
            if (!motivo) return { erro: 400, msg: "informe o motivo da alteração" };
            if (!itensEntrada.length) return { erro: 400, msg: "informe ao menos um item alterado" };
            for (const it of itensEntrada) {
              if (!it || !String(it.item || "").trim()) return { erro: 400, msg: "cada item precisa de um produto/código" };
              if (!Number.isFinite(Number(it.quantidade)) || Number(it.quantidade) <= 0) return { erro: 400, msg: "cada item precisa de uma quantidade válida (maior que zero)" };
              if (!String(it.lote || "").trim()) return { erro: 400, msg: "cada item precisa de um lote" };
            }
            const itens = itensEntrada.map((it) => ({ item: String(it.item).trim(), quantidade: Number(it.quantidade), lote: String(it.lote).trim() }));
            // O lote se refere ao pedido ORIGINAL. Ausência de lote no export
            // não é divergência: nesse caso guardamos a informação manual e
            // identificamos no histórico que não houve conferência automática.
            const indiceAgora = await indiceCarregar().catch(() => null);
            const infoReal = infoDoPedido(indiceAgora, e.pedido);
            for (const it of itens) {
              const produtos = (infoReal?.itens || []).filter(i => String(i.produto).trim() === it.item);
              if (infoReal?.itens?.length && !produtos.length) return { erro: 400, msg: `o produto "${it.item}" não está no pedido original, segundo o SC9 carregado` };
              const lotes = new Set(produtos.map(i => String(i.lote || '').trim()).filter(Boolean));
              if (lotes.size) {
                if (!lotes.has(it.lote)) {
                  return { erro: 400, msg: `o produto "${it.item}" com o lote "${it.lote}" não está nesse pedido, segundo o SC9 carregado — confira o lote certo antes de confirmar` };
                }
                it.validacaoLote = 'conferido_sc9';
              } else it.validacaoLote = produtos.length ? 'manual_sem_lote_sc9' : 'manual_sem_pedido_sc9';
            }
            e.alteracao = {
              status: "confirmada",
              marcadoEm: (e.alteracao && e.alteracao.marcadoEm) || new Date().toISOString(),
              marcadoPorUsuario: (e.alteracao && e.alteracao.marcadoPorUsuario) || sess.usuario,
              marcadoPorNome: (e.alteracao && e.alteracao.marcadoPorNome) || sess.nome,
              pedidoComplemento, itens, motivo,
              confirmadoEm: new Date().toISOString(), confirmadoPorUsuario: sess.usuario, confirmadoPorNome: sess.nome,
            };
          }
          await saidaGravar(dia, novo);
          return { ok: true, entry: Transportadoras.entrada(e), dia };
        }
        return { erro: 404, msg: "registro não encontrado (talvez tenha saído da retenção)" };
      });
      if (r.erro) return sendJson(res, r.erro, { error: r.msg });
      return sendJson(res, 200, r);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao atualizar a alteração")); }
  }

  // lista, de TODOS os dias guardados, os bipes marcados "de alteração" ainda
  // pendentes (esperando o número do pedido de complemento) — pra montar a
  // aba separada, sem precisar o operador adivinhar em qual dia foi bipado.
  if (pathname === "/api/saida/alteracoes" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"]); if (!sess) return;
    if (sess.role !== "admin" && !(sess.perfis || []).some(perfil => perfil === "saida" || perfil === "alteracoes")) {
      return sendJson(res, 403, { error: "seu acesso não permite isso" });
    }
    try {
      const somenteConfirmadas = new URL(req.url, "http://localhost").searchParams.get("confirmadas") === "1";
      const dias = await diasRecentesPrimeiro(diaSP());
      const resultado = [];
      for (const dia of dias) {
        const d = await saidaCarregar(dia);
        for (const e of d.entries) {
          if (!e.alteracao) continue;
          if (somenteConfirmadas ? e.alteracao.status === "confirmada" : e.alteracao.status === "pendente") {
            resultado.push({ dia, ...Transportadoras.entrada(e) });
          }
        }
      }
      return sendJson(res, 200, { itens: resultado });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao listar alterações")); }
  }

  if (pathname === "/api/revisao-alteracoes" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "alteracoes"))) return;
    res.setHeader("Cache-Control", "no-store");
    const consulta = (new URL(req.url, "http://localhost").searchParams.get("pedido") || "").trim();
    const pedido = /^\d+$/.test(consulta) ? normalizarPedido(consulta) : null;
    if (!pedido) return sendJson(res, 400, { error: "Informe um número de pedido válido." });
    try {
      const resumo = (registro, alteracao, tipo) => ({
        id: registro.id,
        tipo,
        pedido: registro.pedido,
        complemento: alteracao.pedidoComplemento || "",
        status: alteracao.status,
        motivo: alteracao.motivo || "",
        data: alteracao.confirmadoEm || alteracao.canceladoEm || alteracao.marcadoEm || "",
        responsavel: alteracao.confirmadoPorNome || alteracao.canceladoPorNome || alteracao.marcadoPorNome || ""
      });
      const { registros } = await alteracaoSeparacaoCarregar();
      const itens = registros.filter(registro => normalizarPedido(registro.pedido) === pedido)
        .map(registro => resumo(registro, registro, "separacao"));
      for (const dia of await diasRecentesPrimeiro(diaSP())) {
        const { entries } = await saidaCarregar(dia);
        for (const registro of entries) {
          const alteracao = registro.alteracao;
          if (alteracao && [registro.pedido, alteracao.pedidoComplemento].some(numero => normalizarPedido(numero) === pedido)) {
            itens.push(resumo(registro, alteracao, "nota"));
          }
        }
      }
      itens.sort((a, b) => b.data.localeCompare(a.data));
      return sendJson(res, 200, { pedido, itens });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao buscar alterações do pedido")); }
  }

  // Alteração do TIPO 2 — na separação, antes da conferência. O separador só
  // avisa "esse pedido precisa de alteração" (pedido + 1 clique, sem detalhe
  // nenhum); quem tem o perfil "alteracoes" é quem vê, analisa e preenche o
  // resto (itens, lotes, quantidades e o motivo). Não tem nada a ver com os
  // bipes da Saída p/ Expedição — o pedido nem chegou lá ainda.
  if (pathname === "/api/alteracao-separacao" && method === "POST") {
    const sess = await exigirPerfis(req, res, PERFIS_ALTERACAO); if (!sess) return; // quem usa a tela de alteração pode avisar
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const acao = body && body.acao;
    if (!["marcar", "confirmar", "cancelar"].includes(acao)) return sendJson(res, 400, { error: "ação inválida (use marcar, confirmar ou cancelar)" });

    if (acao === "marcar") {
      const pedido = normalizarPedido(body.pedido || "");
      if (!pedido) return sendJson(res, 400, { error: "informe o número do pedido" });
      try {
        const registro = await comFila("alteracao-separacao", async () => {
          const dados = await alteracaoSeparacaoCarregar();
          const r = {
            id: `altsep_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            pedido, status: "pendente",
            marcadoEm: new Date().toISOString(), marcadoPorUsuario: sess.usuario, marcadoPorNome: sess.nome,
          };
          await alteracaoSeparacaoSalvar({ registros: [r, ...dados.registros] });
          return r;
        });
        return sendJson(res, 200, { ok: true, registro });
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao marcar a alteração")); }
    }

    // confirmar/cancelar: só quem tem o perfil "alteracoes" (ou admin) pode
    // tratar — é a pessoa específica que faz essa análise.
    if (sess.role !== "admin" && !(sess.perfis || []).includes("alteracoes")) return sendJson(res, 403, { error: "seu acesso não permite isso" });
    const id = body && typeof body.id === "string" ? body.id : "";
    if (!id) return sendJson(res, 400, { error: "informe o id do registro" });
    try {
      const resultado = await comFila("alteracao-separacao", async () => {
        const dados = await alteracaoSeparacaoCarregar();
        const idx = dados.registros.findIndex((r) => r.id === id);
        if (idx === -1) return { erro: 404, msg: "registro não encontrado" };
        const registros = dados.registros.map((r) => ({ ...r })); // cópia rasa: só o registro mutado abaixo troca de referência
        const r = registros[idx];
        if (r.status !== "pendente") return { erro: 409, msg: "esse registro não está pendente de revisão" };
        if (acao === "cancelar") {
          registros[idx] = { ...r, status: "cancelada", canceladoEm: new Date().toISOString(), canceladoPorUsuario: sess.usuario, canceladoPorNome: sess.nome };
        } else {
          const motivo = String(body.motivo || "").trim();
          const itens = Array.isArray(body.itens) ? body.itens : [];
          if (!motivo) return { erro: 400, msg: "informe o motivo da alteração" };
          if (!itens.length) return { erro: 400, msg: "informe ao menos um item alterado" };
          for (const it of itens) {
            if (!it || !String(it.item || "").trim()) return { erro: 400, msg: "cada item precisa de um produto/código" };
            if (!Number.isFinite(Number(it.quantidade)) || Number(it.quantidade) <= 0) return { erro: 400, msg: "cada item precisa de uma quantidade válida (maior que zero)" };
            if (!String(it.lote || "").trim()) return { erro: 400, msg: "cada item precisa de um lote" };
          }
          // achadoMovimentacao é opcional: um texto curto (gerado no navegador,
          // a partir da movimentação que SÓ existe ali) com a hipótese
          // encontrada pra esse lote. A movimentação inteira nunca chega até
          // aqui — só esse resumo, quando existir.
          const itensLimpos = itens.map((it) => ({ item: String(it.item).trim(), quantidade: Number(it.quantidade), lote: String(it.lote).trim(), achadoMovimentacao: it.achadoMovimentacao ? String(it.achadoMovimentacao).slice(0, 2000) : null }));
          registros[idx] = { ...r, status: "confirmada", motivo, itens: itensLimpos, confirmadoEm: new Date().toISOString(), confirmadoPorUsuario: sess.usuario, confirmadoPorNome: sess.nome };
        }
        await alteracaoSeparacaoSalvar({ registros });
        return { ok: true, registro: registros[idx] };
      });
      if (resultado.erro) return sendJson(res, resultado.erro, { error: resultado.msg });
      return sendJson(res, 200, resultado);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao atualizar a alteração")); }
  }

  // ---- Análise de gaveta ----
  if (pathname.startsWith("/api/gaveta/")) {
    res.setHeader("Cache-Control", "private, no-store");
    const rota = pathname.slice("/api/gaveta/".length);
    const params = new URL(req.url, "http://localhost").searchParams;
    try {
      if (rota === "carga" && method === "POST") {
        const sess = await exigir(req, res, ["admin"]); if (!sess) return;
        let body;
        try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
        const tipo = String(body.tipo || "");
        if (!["sb8", "zz2", "sb1"].includes(tipo)) return sendJson(res, 400, { error: "tipo inválido (use sb8, zz2 ou sb1)" });
        const guardado = { updatedAt: new Date().toISOString(), nome: String(body.nome || tipo.toUpperCase()).slice(0, 200), por: sess.usuario };
        try {
          if (tipo === "sb8") guardado.rows = Gaveta.cleanSb8(body.rows);
          else if (tipo === "zz2") guardado.rows = Gaveta.cleanZz2(body.rows);
          else guardado.map = Gaveta.cleanSb1(body.rows);
        } catch (e) { return sendJson(res, 400, { error: e.message }); }
        await comFila("gaveta", async () => { await objSave(GAVETA_OBJ[tipo], guardado); gavetaCache[tipo] = guardado; });
        const { ctx } = await gavetaContexto();
        return sendJson(res, 200, { ok: true, tipo, updatedAt: guardado.updatedAt, linhas: (guardado.rows || Object.keys(guardado.map)).length, gavetas: ctx.gavetas.size });
      }

      const sess = await exigir(req, res, ["admin", "operador"], "gaveta"); if (!sess) return;

      if (rota === "resumo" && method === "GET") {
        const { ctx, sb8, zz2, sb1 } = await gavetaContexto();
        const registros = (await gavetaObj("analises"))?.registros || [];
        const gavetas = [...ctx.gavetas.values()];
        const painel = Gaveta.dashboard(gavetas, registros, diaSP());
        const { ultimas, ...painelPublico } = painel;
        const lista = gavetas.map((g) => ({ id: g.id, codigo: g.codigo, arm: g.arm, filial: g.filial, armario: g.armario, itens: g.itens.size, ultima: ultimas[g.id] || null }))
          .sort((a, b) => a.codigo.localeCompare(b.codigo, "pt-BR", { numeric: true }));
        return sendJson(res, 200, {
          hoje: diaSP(), agora: new Date().toISOString(), baseValidaHoras: Gaveta.BASE_VALID_HOURS,
          bases: {
            sb8: { ...Gaveta.baseState(sb8), ...gavetaMeta(sb8, { linhas: sb8?.rows.length || 0 }) },
            zz2: gavetaMeta(zz2, { linhas: zz2?.rows.length || 0, gavetas: gavetas.length }),
            sb1: gavetaMeta(sb1, { linhas: sb1 ? Object.keys(sb1.map).length : 0 })
          },
          painel: painelPublico, gavetas: lista
        });
      }

      if (rota === "detalhe" && method === "GET") {
        const { ctx, sb8 } = await gavetaContexto();
        if (!sb8) return sendJson(res, 409, { error: "O SB8 de hoje não está carregado. Peça ao administrador para carregar o SB8." });
        const detalhe = Gaveta.detail(ctx, String(params.get("id") || ""));
        if (!detalhe) return sendJson(res, 404, { error: "Gaveta não encontrada no ZZ2 atual." });
        return sendJson(res, 200, { detalhe, sb8AtualizadoEm: sb8.updatedAt });
      }

      if (rota === "lote" && method === "GET") {
        const { ctx, sb8 } = await gavetaContexto();
        if (!sb8) return sendJson(res, 409, { error: "O SB8 de hoje não está carregado." });
        return sendJson(res, 200, { resultados: Gaveta.findLote(ctx, params.get("q") || ""), produtos: Gaveta.findProdutos(ctx, params.get("q") || "") });
      }

      if (rota === "analises" && method === "GET") {
        if (sess.role !== "admin") return sendJson(res, 403, { error: "seu acesso não permite isso" });
        return sendJson(res, 200, { registros: (await gavetaObj("analises"))?.registros || [] });
      }

      if (rota === "analise" && method === "POST") {
        let body;
        try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
        const { ctx, sb8 } = await gavetaContexto();
        if (!sb8) return sendJson(res, 409, { error: "O SB8 de hoje não está carregado. A análise não foi salva." });
        const gaveta = ctx.gavetas.get(String(body.id || ""));
        if (!gaveta) return sendJson(res, 404, { error: "Gaveta não encontrada no ZZ2 atual." });
        let limpa;
        try { limpa = Gaveta.cleanAnalysis(body, gaveta); } catch (e) { return sendJson(res, 400, { error: e.message }); }
        const clientId = /^[a-f0-9-]{8,64}$/i.test(String(body.clientId || "")) ? String(body.clientId) : "";
        const agora = new Date(), inicio = Date.parse(body.inicio);
        const resultado = await comFila("gaveta-analises", async () => {
          const atual = (await objLoad(GAVETA_OBJ.analises, { fresh: true })) || { registros: [] };
          if (!Array.isArray(atual.registros)) throw new Error("Histórico de gavetas inválido");
          const repetido = clientId && atual.registros.find((r) => r.clientId === clientId);
          if (repetido) return { ok: true, id: repetido.id, repetido: true };
          const itens = limpa.itens.map((item) => ({ ...item, descricao: (ctx.sb1[item.produto] || [])[0] || "" }));
          const registro = {
            id: crypto.randomUUID(), clientId, gaveta: { id: gaveta.id, codigo: gaveta.codigo, filial: gaveta.filial, arm: gaveta.arm, armario: gaveta.armario },
            em: agora.toISOString(), dia: diaSP(agora), por: sess.usuario, nome: sess.nome || sess.usuario,
            duracaoSeg: Number.isFinite(Number(body.duracaoSeg)) ? Math.min(6 * 3600, Math.max(0, Math.round(Number(body.duracaoSeg)))) : Number.isFinite(inicio) ? Math.min(6 * 3600, Math.max(0, Math.round((agora.getTime() - inicio) / 1000))) : 0,
            resumo: Gaveta.summarize(itens, diaSP(agora)), itens, extras: limpa.extras, obs: limpa.obs, sb8AtualizadoEm: sb8.updatedAt
          };
          const novo = { registros: [...atual.registros, registro] };
          await objSave(GAVETA_OBJ.analises, novo);
          gavetaCache.analises = novo;
          return { ok: true, id: registro.id, resumo: registro.resumo };
        });
        return sendJson(res, 200, resultado);
      }
      return sendJson(res, 404, { error: "rota não encontrada" });
    } catch (e) { return sendJson(res, 400, erroPublico(e, "Erro na análise de gaveta.")); }
  }

  // Lembretes do Cadastro de Lotes (SB8) — anotação curta por achado
  // (lote duplicado entre produtos, ou validade vencida). O arquivo SB8 em
  // si nunca passa por aqui.
  if (pathname === "/api/cadastro-lembretes" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"], "cadastro"); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const acao = body && body.acao;
    if (!["salvar", "remover"].includes(acao)) return sendJson(res, 400, { error: "ação inválida (use salvar ou remover)" });
    try {
      const resultado = await comFila("cadastro-lembretes", async () => {
        const source = await cadastroLembretesCarregar();
        const achados = await cadastroAchadosCarregar();
        const dados = { lembretes: Inventory.migrateNotes(source.lembretes, achados.achados) };
        if (acao === "remover") {
          const id = body && typeof body.id === "string" ? body.id : "";
          if (!id) return { erro: 400, msg: "informe o id do lembrete" };
          const lembretes = dados.lembretes.filter((l) => l.id !== id);
          await cadastroLembretesSalvar({ lembretes });
          return { ok: true };
        }
        const chave = String(body.chave || "").trim();
        const tipo = String(body.tipo || "").trim();
        const nota = String(body.nota || "").trim();
        const status = String(body.status || "pendente").trim();
        const CORES_VALIDAS = ["vermelho", "amarelo", "verde", "azul", ""];
        const idxPrev = dados.lembretes.findIndex((l) => l.chave === chave && l.tipo === tipo);
        const anterior = idxPrev === -1 ? null : dados.lembretes[idxPrev];
        // cor: se o navegador não mandou o campo, mantém a que já estava (não apaga a marcação sem querer)
        const cor = body.cor === undefined ? ((anterior && anterior.cor) || "") : (CORES_VALIDAS.includes(String(body.cor || "").trim()) ? String(body.cor || "").trim() : "");
        // lote correto (só duplicados): identidade do registro marcado (filial|produto|armazém|validade). Ausente = mantém.
        const correto = body.correto === undefined ? ((anterior && anterior.correto) || "") : String(body.correto || "").trim().slice(0, 300);
        // conferência física (por registro): { fab, val (AAAA-MM-DD, só quando diferente do sistema), anvisa }.
        // Chega como PATCH (só o que mudou; null apaga) e é mesclado aqui, pra duas pessoas editando registros
        // diferentes do mesmo lote não apagarem uma a outra. Ausente = mantém.
        let fisico = (anterior && anterior.fisico && typeof anterior.fisico === "object") ? { ...anterior.fisico } : {};
        const patch = body.fisicoPatch && typeof body.fisicoPatch === "object" && !Array.isArray(body.fisicoPatch) ? body.fisicoPatch : null;
        if (patch) {
          for (const [k, pv] of Object.entries(patch).slice(0, 50)) {
            const key = String(k).slice(0, 300); if (!key || !pv || typeof pv !== "object") continue;
            const cur = { ...(fisico[key] || {}) };
            for (const campo of ["fab", "val", "anvisa"]) {
              if (!(campo in pv)) continue;
              const raw = pv[campo];
              if (raw === null || raw === undefined || String(raw).trim() === "") { delete cur[campo]; continue; }
              const sv = String(raw).trim();
              if (campo === "anvisa") cur.anvisa = sv.slice(0, 40);
              else if (/^\d{4}-\d{2}-\d{2}$/.test(sv)) cur[campo] = sv;
            }
            if (Object.keys(cur).length) fisico[key] = cur; else delete fisico[key];
          }
          if (Object.keys(fisico).length > 300) return { erro: 400, msg: "registros demais na conferência física deste lote" };
        }
        if (!chave) return { erro: 400, msg: "informe a chave do achado (lote/produto)" };
        if (!tipo) return { erro: 400, msg: "informe o tipo (duplicado ou validade)" };
        const idx = dados.lembretes.findIndex((l) => l.chave === chave && l.tipo === tipo);
        const lembretes = dados.lembretes.map((l) => ({ ...l }));
        const agora = new Date().toISOString();
        // "finalizado" = status resolvido: guarda QUANDO foi finalizado (não muda em edições seguintes; some se reabrir)
        const finalizadoEm = status === "resolvido" ? ((idx !== -1 && lembretes[idx].status === "resolvido" && lembretes[idx].finalizadoEm) || agora) : null;
        if (idx === -1) {
          const novo = { id: `lemb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, chave, tipo, nota, status, cor, correto, fisico, finalizadoEm, criadoEm: agora, criadoPorUsuario: sess.usuario, criadoPorNome: sess.nome, atualizadoEm: agora };
          lembretes.push(novo);
        } else {
          lembretes[idx] = { ...lembretes[idx], nota, status, cor, correto, fisico, finalizadoEm, atualizadoEm: agora };
        }
        await cadastroLembretesSalvar({ lembretes });
        return { ok: true, lembrete: lembretes.find((l) => l.chave === chave && l.tipo === tipo) };
      });
      if (resultado.erro) return sendJson(res, resultado.erro, { error: resultado.msg });
      return sendJson(res, 200, resultado);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao salvar o lembrete")); }
  }

  if (pathname === "/api/cadastro-lembretes" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"], "cadastro"); if (!sess) return;
    try {
      const dados = await cadastroLembretesCarregar();
      const achados = await cadastroAchadosCarregar();
      return sendJson(res, 200, { lembretes: Inventory.migrateNotes(dados.lembretes, achados.achados) });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao listar lembretes")); }
  }

  if(pathname==='/api/cadastro-saldos/backups'&&method==='GET'){
    const sess=await exigir(req,res,['admin']);if(!sess)return;
    try{return sendJson(res,200,{backups:await stockBackupsList()});}catch(e){return sendJson(res,400,erroPublico(e,'Erro ao consultar backups.'));}
  }
  // Staging never changes live balances. Missing records are always retained.
  if (pathname === '/api/cadastro-saldos' && ['GET','POST'].includes(method)) {
    const sess=await exigir(req,res,['admin','operador'],'cadastro');if(!sess)return;
    try {
      if(method==='GET')return await sendCachedSnapshot(req,res,await stockPositionLoad());
      const body=await readJsonBody(req),owner=String(sess.usuario||sess.user||'admin');
      if(['preverRestauracao','restaurar'].includes(body.acao)){
        if(sess.role!=='admin')return sendJson(res,403,{error:'A restauração exige administrador.'});
        if(!stockBackupName(body.backup))throw Error('Nome de backup inválido.');
        return await comFila('cadastro-saldos',async()=>{
          const current=await objLoad(STOCK_OBJ),backup=await objLoad(body.backup),previous=stockBackupPosition(backup);
          const version=current?.updatedAt||null;
          const rows=previous.rows===null?Stock.seed((await cadastroAchadosCarregar()).achados).rows:previous.rows;
          const summary={records:rows.length,positive:rows.filter(row=>Number(row.saldo)>0).length,units:rows.filter(row=>Number(row.saldo)>0).reduce((sum,row)=>sum+Number(row.saldo),0),legacy:previous.rows===null};
          if(body.acao==='preverRestauracao')return sendJson(res,200,{ok:true,backup:body.backup,savedAt:backup.savedAt,version,...summary});
          if(!Object.hasOwn(body,'version')||body.version!==version)throw Error('Os saldos mudaram. Confira novamente a prévia de restauração.');
          const safety='cadastro-saldos-backup-'+crypto.randomUUID()+'.json';
          await objSave(safety,{position:current,savedAt:new Date().toISOString(),reason:'antes da restauração'});
          const restored={...previous,importedAt:Stock.importTimestamp(previous),updatedAt:new Date().toISOString(),source:{name:'Restauração do backup',backup:body.backup},restoredBy:owner};
          await stockPositionSave(restored);stockGeneration++;stockPositionCache=restored;stockUploads.clear();
          return sendJson(res,200,{ok:true,...summary,backup:safety,updatedAt:restored.updatedAt});
        });
      }
      for(const [id,upload]of stockUploads)if(Date.now()-upload.created>30*60*1000)stockUploads.delete(id);
      if(body.acao==='iniciar'){
        if(stockUploads.size>=3)return sendJson(res,409,{error:'Há importações em andamento. Aguarde ou cancele a anterior.'});
        if(body.mode!=='present')return sendJson(res,400,{error:'Substituição total desativada. Atualize somente os registros presentes no arquivo.'});
        const current=await objLoad(STOCK_OBJ),id=crypto.randomUUID();
        stockUploads.set(id,{owner,created:Date.now(),rows:[],next:0,mode:body.mode,source:{name:String(body.name||'SB8').slice(0,200)},version:current?.updatedAt||null});
        return sendJson(res,200,{id});
      }
      const upload=stockUploads.get(body.id);
      if(!upload||upload.owner!==owner)return sendJson(res,409,{error:'Importação expirada. Carregue o arquivo novamente.'});
      if(body.acao==='cancelar'){stockUploads.delete(body.id);return sendJson(res,200,{ok:true});}
      if(body.acao==='lote'){
        if(body.sequence!==upload.next||!Array.isArray(body.rows)||!body.rows.length||body.rows.length>2000||upload.rows.length+body.rows.length>500000)return sendJson(res,400,{error:'Lote inválido ou fora de sequência.'});
        const rows=body.rows.map(Stock.normalize);upload.rows.push(...rows);upload.next++;upload.previewed=false;
        return sendJson(res,200,{received:upload.rows.length});
      }
      if(!['prever','aplicar'].includes(body.acao))return sendJson(res,400,{error:'Ação inválida.'});
      const result=await comFila('cadastro-saldos',async()=>{
        const current=await objLoad(STOCK_OBJ);
        if((current?.updatedAt||null)!==upload.version)throw Error('Outra importação atualizou os saldos. Refaça a prévia com o arquivo.');
        if(body.acao==='aplicar'&&!upload.previewed)throw Error('Confira a prévia antes de aplicar.');
        const baseline=current||upload.baseline;
        const seed=Array.isArray(baseline?.rows)?null:Stock.seed((await cadastroAchadosCarregar()).achados);
        const previous=seed?{...baseline,rows:seed.rows,baselineAmbiguous:seed.ambiguous}:baseline;
        const result=Stock.update(previous,upload.rows,{mode:upload.mode,source:upload.source});
        if(body.acao==='prever'){upload.previewed=true;upload.baseline=previous;return {ok:true,stats:result.stats,baselineAmbiguous:previous.baselineAmbiguous||0};}
        const backup='cadastro-saldos-backup-'+crypto.randomUUID()+'.json';
        await objSave(backup,{position:current,savedAt:new Date().toISOString()});
        // Historical findings, physical checks and notes are deliberately not written.
        await stockPositionSave(result.position);stockGeneration++;stockPositionCache=result.position;stockUploads.delete(body.id);
        return {ok:true,stats:result.stats,backup,updatedAt:result.position.updatedAt};
      });
      return sendJson(res,200,result);
    }catch(e){return sendJson(res,400,erroPublico(e,'Erro ao atualizar saldo SB8.'));}
  }

  // Achados do Cadastro SB8 — persistem até a pessoa apagar. Cada vez que o
  // arquivo é recarregado, o navegador manda só os achados (compactos, sem o
  // arquivo inteiro); aqui a gente funde com o que já tinha, atualizando o
  // histórico de saldo quando o valor mudou desde a última vez.
  if (pathname === "/api/cadastro-achados" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"], "cadastro"); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const acao = body && body.acao;
    if (acao === "completarFiliais") {
      if (sess.role !== "admin") return sendJson(res,403,{error:"apenas o administrador pode completar as filiais"});
      try {
        const resultado=await comFila("cadastro-lembretes",()=>comFila("cadastro-achados",async()=>{
          const atual=await cadastroAchadosCarregar(), notas=await cadastroLembretesCarregar();
          const result=Inventory.enrichBranches(atual.achados,notas.lembretes||[],body.entries);
          if(body.preview===true||!result.stats.updatedRows)return {ok:true,...result.stats,preview:body.preview===true};
          const backup="cadastro-filiais-backup-"+new Date().toISOString().replace(/[:.]/g,"-")+".json";
          await objSave(backup,{achados:atual.achados,lembretes:notas.lembretes||[],source:body.source||{},savedAt:new Date().toISOString()});
          await cadastroAchadosSalvar({achados:result.achados});
          return {ok:true,...result.stats,backup};
        }));
        return sendJson(res,200,resultado);
      } catch(e) { return sendJson(res,400,erroPublico(e,"erro ao completar as filiais")); }
    }
    if (!["sincronizar", "apagarTudo", "apagarUm"].includes(acao)) return sendJson(res, 400, { error: "ação inválida (use sincronizar, apagarUm ou apagarTudo)" });

    if (acao === "apagarTudo") {
      if (sess.role !== "admin") return sendJson(res, 403, { error: "apenas o administrador pode apagar todos os achados" });
      try { await comFila("cadastro-achados", async () => { await cadastroAchadosSalvar({ achados: [] }); }); return sendJson(res, 200, { ok: true }); }
      catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao apagar os achados")); }
    }

    if (acao === "apagarUm") {
      const chave = String(body.chave || "").trim(), tipo = String(body.tipo || "").trim();
      if (!chave || !tipo) return sendJson(res, 400, { error: "informe chave e tipo" });
      try {
        await comFila("cadastro-achados", async () => {
          const dados = await cadastroAchadosCarregar();
          await cadastroAchadosSalvar({ achados: dados.achados.filter((a) => !(a.chave === chave && a.tipo === tipo)) });
        });
        return sendJson(res, 200, { ok: true });
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao apagar o achado")); }
    }

    // sincronizar: recebe uma LISTA compacta de achados vistos agora (cada um
    // com {chave, tipo, dados, saldoPorProduto}) e funde com o que já existe.
    const entrada = Array.isArray(body.achados) ? body.achados : [];
    if (!entrada.length) return sendJson(res, 400, { error: "informe ao menos um achado pra sincronizar" });
    if (entrada.length > 5000) return sendJson(res, 400, { error: "muitos achados de uma vez (máximo 5000 por sincronização)" });
    try {
      const resultado = await comFila("cadastro-achados", async () => {
        const atual = await cadastroAchadosCarregar();
        const porChaveTipo = new Map(atual.achados.map((a) => [`${a.chave}|${a.tipo}`, a]));
        const agora = new Date().toISOString();
        for (const nova of entrada) {
          const tipo = String(nova.tipo || "").trim();
          const chave = Inventory.individual(tipo) && nova.dados?.produto && nova.dados?.lote ? Inventory.findingKey(tipo, nova.dados) : String(nova.chave || "").trim();
          if (!chave || !tipo) continue;
          const k = `${chave}|${tipo}`;
          const existente = porChaveTipo.get(k);
          const tam = (o) => { if (o === undefined || o === null) return 0; try { return JSON.stringify(o).length; } catch { return Infinity; } };
          if (chave.length > 300 || tipo.length > 60 || tam(nova.dados) > 20000 || tam(nova.saldoPorProduto) > 20000) continue; // achado de verdade é pequeno
          const saldoPorProduto = nova.saldoPorProduto && typeof nova.saldoPorProduto === "object" ? nova.saldoPorProduto : {};
          let historicoSaldo = (existente && existente.historicoSaldo) || [];
          const ultimoSnapshot = historicoSaldo[historicoSaldo.length - 1];
          const mudou = !ultimoSnapshot || JSON.stringify(ultimoSnapshot.porProduto) !== JSON.stringify(saldoPorProduto);
          if (mudou) {
            historicoSaldo = [...historicoSaldo, { data: agora, porProduto: saldoPorProduto }].slice(-HISTORICO_SALDO_MAX);
          }
          porChaveTipo.set(k, {
            chave, tipo, dados: Inventory.mergeFinding(existente, { dados: nova.dados || (existente && existente.dados) || {} }, body.completeGroups === true).dados,
            historicoSaldo,
            primeiraVezEm: (existente && existente.primeiraVezEm) || agora,
            ultimaVezEm: agora,
          });
        }
        const achados = Array.from(porChaveTipo.values());
        await cadastroAchadosSalvar({ achados });
        return { ok: true, total: achados.length };
      });
      return sendJson(res, 200, resultado);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao sincronizar achados")); }
  }

  if (pathname === "/api/cadastro-achados" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"], "cadastro"); if (!sess) return;
    try {
      const dados = await cadastroAchadosCarregar();
      return await sendCachedSnapshot(req, res, dados);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao listar achados")); }
  }

  // info de um pedido direto do índice do SC9 (cliente, itens/lotes/quantidade)
  // — usado na tela de alteração na separação, ANTES do pedido ser bipado
  // (por isso não dá pra usar a busca da Saída, que só olha bipe já feito).
  if (pathname === "/api/pedido-info" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"]); if (!sess) return;
    if (sess.role !== "admin" && !["geral", "saida", "alteracoes", "recebimento", "despacho"].some(perfil => (sess.perfis || []).includes(perfil))) return sendJson(res, 403, { error: "seu acesso não permite consultar pedidos" });
    const ped = normalizarPedido(new URL(req.url, "http://localhost").searchParams.get("pedido"));
    if (!ped) return sendJson(res, 400, { error: "informe o número do pedido" });
    try {
      const indice = await indiceCarregar().catch(() => null);
      const info = infoDoPedido(indice, ped);
      // acréscimo (só equipe interna: administrador, "geral" e Distribuição): com quem o pedido está vinculado hoje; nunca falha a consulta
      let distribuido = null;
      if (sess.role === "admin" || ["geral", "distribuicao"].some((p) => (sess.perfis || []).includes(p))) {
        try { const v = (await distribuicao().vinculoDoPedido(ped)).vinculo; if (v) distribuido = { separador: v.sep.nome, em: v.em, por: v.porNome || v.por }; } catch { distribuido = null; }
      }
      // aqui SIM inclui os itens — essa rota é consultada sob demanda, um
      // pedido de cada vez, nunca guardada em massa (diferente do resumo que
      // vai dentro de cada bipe, que fica salvo pra sempre no arquivo do dia).
      return sendJson(res, 200, distribuido ? { pedido: ped, info: info ? { ...resumoInfo(info), itens: info.itens || [] } : null, separadorDesignado: distribuido } : { pedido: ped, info: info ? { ...resumoInfo(info), itens: info.itens || [] } : null });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao buscar o pedido")); }
  }

  // ---- Movimentação (SD3) compacta para a análise automática da Alteração ----
  // A movimentação bruta continua fora do servidor (pode ter 100 mil+ linhas). Aqui fica só o
  // necessário pra análise por lote: apenas as linhas COM lote, em formato compacto (sem custos,
  // sem descrição). O admin envia ao subir a planilha; o revisor (perfil "alteracoes") baixa
  // ao abrir a tela — com ETag, então só baixa de novo quando o admin subir outra.
  if (pathname === "/api/movimentacao-analise" && method === "POST") {
    // admin OU quem tem o perfil "alteracoes" (o mesmo que usa a tela de Entradas TDC e a análise de alteração)
    if (!(await exigir(req, res, ["admin", "operador"], "alteracoes"))) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    if (!body || !Array.isArray(body.rows) || !Array.isArray(body.usuarios) || !Array.isArray(body.cfs)) return sendJson(res, 400, { error: "payload inválido — esperado { rows, usuarios, cfs }" });
    if (body.rows.length > 600000) return sendJson(res, 400, { error: "movimentação grande demais" });
    const rowsOk = body.rows.every((r) => Array.isArray(r) && r.length >= 11 && Number.isFinite(Number(r[0])));
    if (!rowsOk) return sendJson(res, 400, { error: "linhas inválidas na movimentação" });
    try {
      const sess = await getSession(req);
      const obj = { v: 1, savedAt: new Date().toISOString(), por: (sess && sess.usuario) || "admin", total: body.rows.length, totalOriginal: Number(body.totalOriginal) || body.rows.length, usuarios: body.usuarios.map(String), cfs: body.cfs.map(String), rows: body.rows };
      await objSave(MOV_ANALISE_OBJ, obj);
      movAnaliseCache = null;
      return sendJson(res, 200, { ok: true, savedAt: obj.savedAt, total: obj.total });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao salvar a movimentação")); }
  }
  if (pathname === "/api/movimentacao-analise" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"]); if (!sess) return;
    if (sess.role !== "admin" && !(sess.perfis || []).includes("alteracoes")) return sendJson(res, 403, { error: "seu acesso não permite isso" });
    try {
      if (!movAnaliseCache) {
        const d = await objLoad(MOV_ANALISE_OBJ);
        if (!d) return sendJson(res, 404, { error: "nenhuma movimentação salva ainda" });
        const json = Buffer.from(JSON.stringify(d), "utf8");
        movAnaliseCache = { savedAt: d.savedAt, total: d.total, por: d.por, json, gz: await gzipAsync(json, { level: 6 }) };
      }
      const c = movAnaliseCache; const etag = `"${c.savedAt}"`;
      const meta = new URL(req.url, "http://localhost").searchParams.get("meta");
      if (meta) return sendJson(res, 200, { savedAt: c.savedAt, total: c.total, por: c.por });
      const base = { "Content-Type": "application/json; charset=utf-8", "Vary": "Accept-Encoding", "ETag": etag, "Cache-Control": "private, no-cache" };
      if (String(req.headers["if-none-match"] || "") === etag) { res.writeHead(304, base); return res.end(); }
      if (aceitaGzip(req)) { res.writeHead(200, { ...base, "Content-Encoding": "gzip", "Content-Length": c.gz.length }); return res.end(c.gz); }
      res.writeHead(200, { ...base, "Content-Length": c.json.length }); return res.end(c.json);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar a movimentação")); }
  }

  // ---- Entradas do TDC no armazém 59: SD1 (nota de entrada) + fichário de revisões ----
  // Admin ou perfil "alteracoes". O cruzamento SD1 x SD3 é feito no navegador; aqui só guarda.
  if (pathname === "/api/entradas-tdc/sd1" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "alteracoes"))) return;
    try {
      const d = await objLoad(TDC_SD1_OBJ);
      if (!d) return sendJson(res, 404, { error: "nenhum SD1 enviado ainda" });
      return sendJson(res, 200, d);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar o SD1")); }
  }
  if (pathname === "/api/entradas-tdc/sd1" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"], "alteracoes"); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    if (!body || !Array.isArray(body.rows) || !Array.isArray(body.usuarios)) return sendJson(res, 400, { error: "payload inválido — esperado { rows, usuarios }" });
    if (!body.rows.length) return sendJson(res, 400, { error: "o SD1 enviado não tem linhas" });
    if (body.rows.length > 200000 || body.usuarios.length > 5000) return sendJson(res, 400, { error: "SD1 grande demais" });
    const rowsOk = body.rows.every((r) => Array.isArray(r) && r.length >= 12 && r[0] !== "" && r[3] !== "" && Number.isFinite(Number(r[5])));
    if (!rowsOk) return sendJson(res, 400, { error: "linhas inválidas no SD1" });
    const txt = (v, n) => String(v == null ? "" : v).slice(0, n);
    try {
      const resp = await comFila("tdc-sd1", async () => {
        const atual = body.substituir === true ? null : await objLoad(TDC_SD1_OBJ);
        const usuarios = atual && Array.isArray(atual.usuarios) ? atual.usuarios.slice() : [];
        const ix = new Map(usuarios.map((u, i) => [u, i]));
        const uIdx = (nome) => { const n = txt(nome, 60).toLowerCase(); if (!ix.has(n)) { ix.set(n, usuarios.length); usuarios.push(n); } return ix.get(n); };
        const antigas = atual && Array.isArray(atual.rows) ? atual.rows : [];
        const chaveNota = (r) => String(r[0]).replace(/^0+(?=\d)/, "") + "|" + String(r[1] || "");
        const existentes = new Set(antigas.map(chaveNota));
        // o SD1 é reenviado todo dia com peças novas: cada nota que vier na planilha SUBSTITUI a versão guardada
        // (se foi corrigida, vale a nova); notas que não vieram na planilha continuam como estavam.
        const incoming = [];
        for (const r of body.rows) incoming.push([txt(r[0], 30), txt(r[1], 10), txt(r[2], 80), txt(r[3], 40), txt(r[4], 40), Number(r[5]), txt(r[6], 10), txt(r[7], 10), txt(r[8], 5), uIdx(body.usuarios[Number(r[9])]), txt(r[10], 10), txt(r[11], 10), txt(r[12], 10), txt(r[13], 10)]);
        const vindas = new Set(incoming.map(chaveNota));
        const rows = antigas.filter((r) => !vindas.has(chaveNota(r))).concat(incoming);
        const notasNovas = [...vindas].filter((k) => !existentes.has(k)).length;
        const novas = incoming.filter((r) => !existentes.has(chaveNota(r))).length;
        if (rows.length > 400000) throw new Error("SD1 acumulado grande demais");
        const obj = { v: 1, savedAt: new Date().toISOString(), por: sess.usuario || "admin", arquivo: txt(body.arquivo, 120), total: rows.length, usuarios, rows };
        await objSave(TDC_SD1_OBJ, obj);
        return { ok: true, savedAt: obj.savedAt, total: obj.total, novas, notasNovas, notasAtualizadas: vindas.size - notasNovas, recebidas: body.rows.length };
      });
      return sendJson(res, 200, resp);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao salvar o SD1")); }
  }
  if (pathname === "/api/entradas-tdc/fichas" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "alteracoes"))) return;
    try {
      const d = await objLoad(TDC_FICHAS_OBJ);
      return sendJson(res, 200, d || { v: 1, fichas: {} });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar o fichário")); }
  }
  if (pathname === "/api/entradas-tdc/fichas" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"], "alteracoes"); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    if (body?.acao === "zerar") {
      if (sess.role !== "admin") return sendJson(res, 403, { error: "Somente o administrador pode zerar o fichário." });
      const ids = body.ids;
      if (!Array.isArray(ids) || ids.length > 100000 || ids.some(id => typeof id !== "string" || !id || id.length > 300 || id.startsWith("MANUAL|"))) {
        return sendJson(res, 400, { error: "Lista de fichas inválida." });
      }
      try {
        return await comFila("tdc-fichas", async () => {
          const atual = await objLoad(TDC_FICHAS_OBJ);
          if (body.versao !== (atual?.atualizadoEm || null)) return sendJson(res, 409, { error: "O fichário mudou. Reabra o painel e confira antes de zerar." });
          const anteriores = Object.keys(atual?.fichas || {}).filter(id => !id.startsWith("MANUAL|"));
          const novo = { v: 1, fichas: {}, encerradas: [...new Set([...(atual?.encerradas || []), ...anteriores, ...ids])], ciclo: crypto.randomUUID(), atualizadoEm: new Date().toISOString() };
          await objSave(TDC_FICHAS_OBJ, novo);
          return sendJson(res, 200, novo);
        });
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao zerar o fichário")); }
    }
    if (body?.remover) return sendJson(res, 400, { error: "Use Zerar fichário para começar um novo ciclo." });
    const id = String((body && body.id) || "");
    if (!id || id.length > 300) return sendJson(res, 400, { error: "id da ficha inválido" });
    const f = (body && body.ficha) || {};
    const txt = (v, n) => String(v == null ? "" : v).slice(0, n);
    const status = ["confirmado", "descartado", "pendente"].includes(f.status) ? f.status : null;
    if (!status) return sendJson(res, 400, { error: "status inválido" });
    try {
      const resp = await comFila("tdc-fichas", async () => {
        const d = (await objLoad(TDC_FICHAS_OBJ)) || { v: 1, fichas: {} };
        d.fichas = d.fichas || {};
        if ((body.ciclo || null) !== (d.ciclo || null)) throw Object.assign(new Error("Um novo ciclo foi iniciado. Reabra o Fichário."), { http: 409 });
        if (d.encerradas?.includes(id)) throw Object.assign(new Error("Esta ficha pertence a um ciclo encerrado."), { http: 409 });
        {
          if (!d.fichas[id] && Object.keys(d.fichas).length >= 20000) throw Object.assign(new Error("fichário cheio"), { http: 400 });
          const notaDivergente = f.tipo === "nota_divergente";
          const notaErrada = txt(f.notaErrada ?? d.fichas[id]?.notaErrada, 30).trim();
          const notaCorreta = txt(f.notaCorreta ?? d.fichas[id]?.notaCorreta, 30).trim();
          if (notaDivergente) {
            const comparar = nota => /^\d+$/.test(nota) ? nota.replace(/^0+(?=\d)/, "") : nota.toUpperCase();
            if (!id.startsWith("MANUAL|") || !notaErrada || !notaCorreta || comparar(notaErrada) === comparar(notaCorreta)) {
              throw Object.assign(new Error("Informe a nota errada e a nota correta com números diferentes em uma ficha manual."), { http: 400 });
            }
          }
          const fisico = f.fisicoQtd === "" || f.fisicoQtd == null ? "" : Number(f.fisicoQtd);
          d.fichas[id] = {
            status, tipo: txt(f.tipo, 30), obs: txt(f.obs, 1000), fisicoQtd: Number.isFinite(fisico) ? fisico : "", fisicoLote: txt(f.fisicoLote, 40),
            // fotos do pacote (ids devolvidos por /api/entradas-tdc/fotos) e o que o Protheus mostrava na hora do relato
            fotos: (Array.isArray(f.fotos) ? f.fotos : []).map(String).filter((x) => /^[a-f0-9]{24}$/.test(x)).slice(0, 4), protheus: txt(f.protheus, 800),
            // ficha manual: guarda os campos da própria ficha
            ...(id.startsWith("MANUAL|") ? { nota: notaDivergente ? notaCorreta : txt(f.nota, 30), notaErrada, notaCorreta, serie: txt(f.serie, 10), fornecedor: txt(f.fornecedor, 80), produto: txt(f.produto, 40), lote: txt(f.lote, 40), loteFisico: txt(f.loteFisico, 40), qtdNota: notaDivergente && (f.qtdNota === "" || f.qtdNota == null) ? "" : Number(f.qtdNota) || 0, qtdFisica: f.qtdFisica === "" || f.qtdFisica == null ? "" : Number(f.qtdFisica) || 0, dtEntrada: txt(f.dtEntrada, 10), usuarioTDC: txt(f.usuarioTDC, 60) } : {}),
            por: sess.usuario || "admin", em: new Date().toISOString(),
            ...(id.startsWith("MANUAL|") ? { criadoEm: d.fichas[id]?.criadoEm || d.fichas[id]?.em || new Date().toISOString() } : {}),
            ...(!id.startsWith("MANUAL|") && (d.fichas[id]?.origem || f.origem) ? {
              origem: d.fichas[id]?.origem || {
                id, tipo: txt(f.origem.tipo, 30), confianca: f.origem.confianca === "suspeita" ? "suspeita" : "forte",
                ...Object.fromEntries(["nota", "serie", "fornecedor", "produto", "lote", "loteFisico", "dtEntrada", "usuarioTDC", "descricao"].map(k => [k, txt(f.origem[k], k === "descricao" ? 800 : 100)])),
                qtdNota: Number(f.origem.qtdNota) || 0, qtdFisica: f.origem.qtdFisica == null ? null : Number(f.origem.qtdFisica) || 0, diferenca: Number(f.origem.diferenca) || 0
              }
            } : {}),
          };
        }
        d.atualizadoEm = new Date().toISOString();
        await objSave(TDC_FICHAS_OBJ, d);
        return { ok: true, ficha: d.fichas[id] || null, atualizadoEm: d.atualizadoEm };
      });
      return sendJson(res, 200, resp);
    } catch (e) { return e && [400, 409].includes(e.http) ? sendJson(res, e.http, { error: e.message }) : sendJson(res, 500, erroPublico(e, "erro ao salvar a ficha")); }
  }

  // Foto do pacote como prova do erro. O navegador já reduz a imagem (JPEG ~1400px); aqui só valida e guarda.
  if (pathname === "/api/entradas-tdc/fotos" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"], "alteracoes"); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String((body && body.dataUrl) || ""));
    if (!m) return sendJson(res, 400, { error: "envie uma imagem JPEG, PNG ou WebP" });
    const bin = Buffer.from(m[2], "base64");
    if (bin.length > 900 * 1024) return sendJson(res, 400, { error: "foto grande demais (máx. 900 KB depois de reduzida)" });
    const ok = (m[1] === "image/jpeg" && bin[0] === 0xff && bin[1] === 0xd8) || (m[1] === "image/png" && bin.slice(0, 4).toString("hex") === "89504e47") || (m[1] === "image/webp" && bin.slice(0, 4).toString() === "RIFF");
    if (!ok) return sendJson(res, 400, { error: "o arquivo não parece ser uma imagem válida" });
    try {
      const id = crypto.randomBytes(12).toString("hex");
      await objSave(TDC_FOTO_PREFIX + id + ".json", { v: 1, mime: m[1], b64: m[2], por: sess.usuario || "admin", em: new Date().toISOString() });
      return sendJson(res, 200, { ok: true, id });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao salvar a foto")); }
  }
  if (pathname === "/api/entradas-tdc/fotos" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "alteracoes"))) return;
    const id = String(new URL(req.url, "http://localhost").searchParams.get("id") || "");
    if (!/^[a-f0-9]{24}$/.test(id)) return sendJson(res, 400, { error: "id da foto inválido" });
    try {
      const d = await objLoad(TDC_FOTO_PREFIX + id + ".json");
      if (!d || !d.b64) return sendJson(res, 404, { error: "foto não encontrada" });
      const bin = Buffer.from(d.b64, "base64");
      res.writeHead(200, { "Content-Type": d.mime, "Content-Length": bin.length, "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; img-src 'self' data:; sandbox" });
      return res.end(bin);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar a foto")); }
  }
  if (pathname === "/api/entradas-tdc/notas" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "alteracoes"))) return;
    try { return sendJson(res, 200, (await objLoad(TDC_NOTAS_OBJ, { fresh: true })) || { v: 1, notas: {} }); }
    catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar as notas")); }
  }
  if (pathname === "/api/entradas-tdc/notas" && method === "POST") {
    const sess = await exigir(req, res, ["admin", "operador"], "alteracoes"); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const txt = (v, n) => String(v == null ? "" : v).trim().slice(0, n);
    const nota = txt(body && body.nota, 30), serie = txt(body && body.serie, 10);
    if (!nota || !/^[0-9A-Za-z._-]+$/.test(nota)) return sendJson(res, 400, { error: "informe o número da nota" });
    const fisico = body.conferenciaFisica;
    if (fisico !== undefined && (!Array.isArray(fisico) || !fisico.length || fisico.length > 10000 || fisico.some(row =>
      !row || typeof row.produto !== "string" || typeof row.lote !== "string" ||
      row.produto.length > 100 || row.lote.length > 100 || !Number.isFinite(row.quantidade) ||
      row.quantidade < 0 || row.quantidade > 1e9 ||
      row.quantidade > 0 && (!row.produto.trim() || !row.lote.trim() || /[;\r\n]/.test(row.produto+row.lote))
    ))) return sendJson(res, 400, { error: "informe quantidades físicas válidas para os itens da nota" });
    const chave = (/^\d+$/.test(nota) ? nota.replace(/^0+(?=\d)/, "") : nota.toUpperCase()) + "|" + serie;
    try {
      const resp = await comFila("tdc-notas", async () => {
        const d = (await objLoad(TDC_NOTAS_OBJ, { fresh: true })) || { v: 1, notas: {} };
        d.notas = d.notas || {};
        if (body.remover === true) delete d.notas[chave];
        else {
          if (!d.notas[chave] && Object.keys(d.notas).length >= 5000) throw Object.assign(new Error("limite de notas em conferência atingido"), { http: 400 });
          if (!d.notas[chave]) d.notas[chave] = { nota, serie, por: sess.usuario || "admin", em: new Date().toISOString() };
          if (fisico !== undefined) {
            d.notas[chave].conferenciaFisica = fisico.map(({produto,lote,quantidade}) => ({produto,lote,quantidade}));
            d.notas[chave].conferidaPor = sess.usuario || "admin";
            d.notas[chave].conferidaEm = new Date().toISOString();
          }
        }
        await objSave(TDC_NOTAS_OBJ, d);
        return { ok: true, notas: d.notas };
      });
      return sendJson(res, 200, resp);
    } catch (e) { return e && e.http === 400 ? sendJson(res, 400, { error: e.message }) : sendJson(res, 500, erroPublico(e, "erro ao salvar a nota")); }
  }

  if (pathname === "/api/alteracao-separacao" && method === "GET") {
    const sess = await exigirPerfis(req, res, PERFIS_ALTERACAO); if (!sess) return;
    const podeVerTudo = sess.role === "admin" || (sess.perfis || []).includes("alteracoes");
    try {
      const dados = await alteracaoSeparacaoCarregar();
      // quem não é da equipe de alteração só vê o que ELA MESMA marcou (pra
      // acompanhar o próprio pedido), nunca a fila inteira de todo mundo.
      const registros = podeVerTudo ? dados.registros : dados.registros.filter((r) => r.marcadoPorUsuario === sess.usuario);
      return sendJson(res, 200, { registros, motivos: MOTIVOS_ALTERACAO });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao listar alterações de separação")); }
  }

  // ---- Recebimento na expedição (perfil "recebimento"; planilha de Entrega só com o perfil "despacho") ----
  if (pathname === "/api/recebimento" && method === "GET") {
    const sess = await exigirRecebimento(req, res, { leitura: true }); if (!sess) return;
    const q = new URL(req.url, "http://localhost").searchParams;
    const hoje = diaSP();
    const dia = q.get("dia") || hoje;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return sendJson(res, 400, { error: "dia inválido" });
    if (sess.role !== "admin" && dia !== hoje && dia !== diaAnterior(hoje, 1)) return sendJson(res, 403, { error: "seu acesso só mostra hoje e ontem" });
    if (expSoBipar(expAcesso(sess)) && dia !== hoje) return sendJson(res, 403, { error: "seu acesso só mostra o que você bipou hoje" });
    try {
      res.setHeader("Cache-Control", "no-store");
      const d = await recebCarregar(dia);
      const { mapa, versoes } = await saidaMapaRecente(hoje, RECEB_DIAS_DUP);
      const log = await recebEntregasCarregar();
      const ultima = log.uploads.length ? log.uploads[log.uploads.length - 1] : null;
      const cfg = await recebConfigCarregar();
      let indiceExp = null; try { indiceExp = await expIndice(); } catch { /* sem índice: mostra o que a entrada já tem */ }
      const ver = [dia, d.versao || 0, ...versoes, log.uploads.length, ultima ? ultima.em : "", cfg.alertaHoras, indiceExp ? indiceExp.savedAt || "" : ""].join("|");
      if (q.get("v") !== null && q.get("v") === ver) return sendJson(res, 200, { igual: true, versao: ver, hoje });
      const acesso = expAcesso(sess), soBipar = expSoBipar(acesso);
      let entries = recebVisiveis(d.entries).map((e) => ({ ...Exp.visaoEntrada(e, expInfoLeve(indiceExp, e.pedido)), desceu: descerResumo(mapa.get(e.pedido)) })); // a nota (e cliente/transportadora) vem do SC9 mais novo, nunca fica congelada
      if (soBipar) entries = entries.filter((e) => e.recebidoPorUsuario === sess.usuario).map(expSemInternos); // só o que ELE bipou hoje
      // "desceu" (Saída) nos últimos 2 dias que ainda NÃO foi recebido (em nenhum dos últimos dias)
      let faltando = [];
      if (dia === hoje && !soBipar) {
        const recebidos = new Set();
        for (const dd of recebDiasJanela(hoje, RECEB_DIAS_DUP)) for (const e of recebVisiveis((await recebCarregar(dd)).entries)) recebidos.add(e.pedido);
        for (const [ped, a] of mapa) {
          if (a.dia !== hoje && a.dia !== diaAnterior(hoje, 1)) continue;
          if (recebidos.has(ped)) continue;
          faltando.push({ pedido: ped, saidaEm: a.entry.registradoEm, saidaPor: a.entry.registradoPorNome || a.entry.registradoPorUsuario, saidaDia: a.dia, info: Transportadoras.info(Exp.mesclarInfo(a.entry.info, expInfoLeve(indiceExp, ped)).info), emAlteracao: Boolean(a.entry.alteracao && a.entry.alteracao.status === "pendente") });
        }
        faltando.sort((x, y) => String(x.saidaEm).localeCompare(String(y.saidaEm)));
      }
      const perfis = sess.perfis || [];
      return sendJson(res, 200, {
        dia, hoje, versao: ver, entries, faltando, motivos: RECEB_MOTIVOS,
        podeReceber: acesso.bipar, podeDespacho: sess.role === "admin" || perfis.includes("despacho"),
        ultimaEntrega: soBipar ? null : ultima, usuario: sess.usuario, alertaHoras: cfg.alertaHoras, acesso,
      });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar o recebimento")); }
  }

  // Pesquisa em todos os dias guardados: "quando esse pedido foi bipado, por quem, de qual cliente/transportadora, já saiu?"
  // Aceita pedido (parte do número), NF, cliente, transportadora ou quem bipou — várias palavras juntas (todas precisam bater).
  // Fechamento do dia da expedição, por transportadora (quem lê o Recebimento: perfil "recebimento", "despacho" ou administrador)
  if (pathname === "/api/recebimento/fechamento" && method === "GET") {
    const sess = await exigirRecebimento(req, res, { planilha: true }); if (!sess) return;
    const hoje = diaSP();
    const dia = new URL(req.url, "http://localhost").searchParams.get("dia") || hoje;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) return sendJson(res, 400, { error: "dia inválido" });
    if (sess.role !== "admin" && dia !== hoje && dia !== diaAnterior(hoje, 1)) return sendJson(res, 403, { error: "seu acesso só mostra hoje e ontem" });
    try {
      res.setHeader("Cache-Control", "no-store");
      const d = await recebCarregar(dia);
      const log = await recebEntregasCarregar();
      const ultima = log.uploads.length ? log.uploads[log.uploads.length - 1] : null;
      let indiceF = null; try { indiceF = await expIndice(); } catch { /* sem índice */ }
      return sendJson(res, 200, { ...require("./fechamento-dia.js").montarFechamento(recebVisiveis(d.entries).map((e) => Exp.visaoEntrada(e, expInfoLeve(indiceF, e.pedido))), { dia }), hoje, entregaEnviadaEm: ultima ? ultima.em : null });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao montar o fechamento do dia")); }
  }

  if (pathname === "/api/recebimento/pesquisar" && method === "GET") {
    const sess = await exigirRecebimento(req, res, { planilha: true }); if (!sess) return;
    const q = new URL(req.url, "http://localhost").searchParams;
    const hoje = diaSP();
    const diaValido = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? v : null);
    const maisAntigo = diaAnterior(hoje, RECEB_PESQ_DIAS - 1);
    let ate = diaValido(q.get("ate")) || hoje, de = diaValido(q.get("de")) || maisAntigo;
    if (ate > hoje) ate = hoje;
    if (de < maisAntigo) de = maisAntigo;
    if (de > ate) return sendJson(res, 400, { error: "a data inicial é depois da final" });
    const textoQ = String(q.get("q") || "").slice(0, 120);
    const palavras = recebPalavras(textoQ);
    if (textoQ.trim() && !palavras.length) return sendJson(res, 400, { error: "Digite pelo menos 3 números ou uma palavra." });
    const transp = semAcento(q.get("transp") || "").trim();
    const status = ["sem_saida", "nao_sai", "sem_confirmar", "saiu"].includes(q.get("status")) ? q.get("status") : "";
    try {
      res.setHeader("Cache-Control", "no-store");
      const dias = []; for (let d = ate; d >= de; d = diaAnterior(d, 1)) dias.push(d);
      // Saída desde 1 dia antes do período (o pedido pode ter descido na véspera do recebimento)
      const mapa = new Map();
      for (const d of [...dias, diaAnterior(de, 1)]) for (const e of (await saidaCarregar(d)).entries) if (!mapa.has(e.pedido)) mapa.set(e.pedido, { entry: e, dia: d });
      const casa = (txt) => palavras.every((p) => txt.includes(p));
      const resultados = []; const recebidos = new Set(); let total = 0;
      let indiceP = null; try { indiceP = await expIndice(); } catch { /* sem índice */ }
      for (const d of dias) {
        const lista = recebVisiveis((await recebCarregar(d)).entries);
        for (const e0 of lista) { // já vem da mais nova para a mais antiga
          const e = Exp.visaoEntrada(e0, expInfoLeve(indiceP, e0.pedido));
          recebidos.add(e.pedido);
          const info = e.info || {};
          if (transp && !semAcento(Transportadoras.nome(info.transportadora) || "").includes(transp)) continue;
          if (!casa(recebPalheiro(e.pedido, info, `${e.recebidoPorNome || ""} ${e.recebidoPorUsuario || ""}`))) continue;
          const desceu = descerResumo(mapa.get(e.pedido));
          const sit = e.saiuEntrega ? "saiu" : e.naoSaiHoje ? "nao_sai" : "sem_confirmar";
          if (status === "sem_saida" ? desceu.status === "ok" : (status && sit !== status)) continue;
          total++;
          if (resultados.length < RECEB_PESQ_MAX) resultados.push({ dia: d, entry: { ...e, desceu } });
        }
      }
      // pedidos que desceram (Saída) no período e ainda não foram recebidos; e, se pesquisou algo, pedidos só do SC9
      const naoRecebidos = [];
      if (!status && (palavras.length || transp)) {
        for (const [ped, a] of mapa) {
          if (a.dia < de || a.dia > ate || recebidos.has(ped)) continue;
          const info = a.entry.info || {};
          if (transp && !semAcento(Transportadoras.nome(info.transportadora) || "").includes(transp)) continue;
          if (!casa(recebPalheiro(ped, info, `${a.entry.registradoPorNome || ""} ${a.entry.registradoPorUsuario || ""}`))) continue;
          naoRecebidos.push({ tipo: "desceu_nao_recebido", pedido: ped, info: Transportadoras.info(a.entry.info) || null, saidaEm: a.entry.registradoEm, saidaPor: a.entry.registradoPorNome || a.entry.registradoPorUsuario, saidaDia: a.dia, emAlteracao: Boolean(a.entry.alteracao && a.entry.alteracao.status === "pendente") });
        }
        naoRecebidos.sort((x, y) => String(y.saidaEm).localeCompare(String(x.saidaEm)));
        naoRecebidos.length = Math.min(naoRecebidos.length, RECEB_PESQ_MAX_SC9);
        if (palavras.length && naoRecebidos.length < RECEB_PESQ_MAX_SC9) {
          try {
            const indice = await indiceCarregar();
            for (const [ped, r] of Object.entries((indice && indice.pedidos) || {})) {
              if (recebidos.has(ped) || mapa.has(ped)) continue;
              if (transp && !semAcento(Transportadoras.nome(r.tr) || "").includes(transp)) continue;
              if (!casa(recebPalheiro(ped, { nf: r.nf, cliente: r.c, transportadora: Transportadoras.nome(r.tr), codCliente: r.cc }, ""))) continue;
              naoRecebidos.push({ tipo: "so_sc9", pedido: ped, info: { armazem: r.a, cliente: r.c, transportadora: Transportadoras.nome(r.tr), nf: r.nf, pecas: r.q, linhas: r.l, liberadoEm: r.dt, fimConferencia: r.fc } });
              if (naoRecebidos.length >= RECEB_PESQ_MAX_SC9 * 2) break;
            }
          } catch { /* sem o índice do SC9, mostra só o que a Saída e o recebimento têm */ }
        }
      }
      return sendJson(res, 200, { q: textoQ, de, ate, diasPesquisados: dias.length, total, resultados, truncado: total > resultados.length, naoRecebidos, retencaoDias: RECEB_PESQ_DIAS });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao pesquisar")); }
  }

  if (pathname === "/api/recebimento/bipar" && method === "POST") {
    const sess = await exigirRecebimento(req, res); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const ped = normalizarPedido(body && body.pedido);
    if (!ped) return sendJson(res, 400, { error: "Código inválido: leia só o número do pedido." });
    let indice = null;
    try { indice = await indiceCarregar(); } catch { /* sem índice: registra mesmo assim, sinalizado */ }
    let info = infoDoPedido(indice, ped);
    if (!info) { // o índice pode não ter o pedido (SC9 mais novo, índice antigo): procura no último SC9 salvo
      try { const snap = await expSnapshot(); if (snap) info = infoDoPedido(expIndiceDoSnapshot(snap), ped); } catch { /* segue sem dado do SC9 */ }
    }
    const hoje = diaSP();
    try {
      const r = await comFila("recebimento", async () => {
        let achado = null;
        for (const dia of recebDiasJanela(hoje, RECEB_DIAS_DUP)) {
          const ex = recebVisiveis((await recebCarregar(dia)).entries).find((e) => e.pedido === ped); // entrada importada antiga (escondida) não conta: o bipe cria a entrada de verdade e a antiga fica guardada
          if (ex) { achado = { dia, ex }; break; }
        }
        if (achado && achado.ex.origem !== "entrega") return { duplicado: achado.ex };
        const { mapa } = await saidaMapaRecente(hoje, RECEB_DIAS_DUP);
        const desceu = descerResumo(mapa.get(ped));
        const larga = desceu.status === "ok" ? null : (await saidaMapaRecente(hoje, 10)).mapa.get(ped); // desceu há mais de 3 dias: só para mostrar quando/quem
        if (achado && achado.dia !== hoje) return { entregaAnterior: achado.ex, dataEntrega: (achado.ex.saiuEntrega && achado.ex.saiuEntrega.dataEntrega) || achado.dia }; // saiu em outro dia: não mexe em nada
        if (achado) { // veio da planilha de Entrega e agora a expedição bipou: vira bipe de verdade (hora e pessoa reais), mantendo a saída confirmada
          const agoraIso = new Date().toISOString();
          const { horaEstimada: _h, ...resto } = achado.ex;
          const m = Exp.mesclarInfo(achado.ex.info, resumoInfo(info));
          const promovida = { ...resto, origem: "bipe", recebidoPorUsuario: sess.usuario, recebidoPorNome: sess.nome, recebidoEm: agoraIso, desceuNaHora: desceu.status, info: m.info, semDadoSC9: !m.info && !info,
            promovidoDe: { recebidoPorNome: achado.ex.recebidoPorNome, recebidoEm: achado.ex.recebidoEm, em: agoraIso } };
          const atualDia = await recebCarregar(achado.dia);
          const novoDia = { ...atualDia, entries: atualDia.entries.map((x) => (x.id === achado.ex.id ? promovida : x)), removidos: atualDia.removidos };
          await recebGravar(achado.dia, novoDia);
          return { entry: { ...promovida, desceu }, total: recebVisiveis((await recebCarregar(hoje)).entries).length, desceu, promovido: true, larga, base: promovida };
        }
        const atual = await recebCarregar(hoje);
        const novo = { ...atual, entries: [...atual.entries], removidos: atual.removidos };
        const entry = {
          id: `rx_${ped}_${Date.now().toString(36)}_${crypto.randomBytes(3).toString("hex")}`, pedido: ped,
          recebidoPorUsuario: sess.usuario, recebidoPorNome: sess.nome, recebidoEm: new Date().toISOString(),
          semDadoSC9: !info, info: resumoInfo(info), desceuNaHora: desceu.status,
          volumes: 1, volumeAuto: true, naoSaiHoje: null, saiuEntrega: null, // sem volume anotado vale 1 (padrão); a marca sai quando alguém anota o volume
        };
        novo.entries.unshift(entry);
        await recebGravar(hoje, novo);
        return { entry: { ...entry, desceu }, total: recebVisiveis(novo.entries).length, desceu, larga, base: entry };
      });
      const limpa = expSoBipar(expAcesso(sess)) ? (x) => expSemInternos(Exp.entradaComVolume(Transportadoras.entrada(x))) : (x) => Exp.entradaComVolume(Transportadoras.entrada(x)); // sempre com o NOME da transportadora
      if (r.entregaAnterior) {
        const [a, m, d] = String(r.dataEntrega).split("-");
        return sendJson(res, 409, { error: "duplicado", mensagem: `Esse pedido já consta como saído na planilha de Entrega em ${d}/${m}. Não precisa receber de novo.`, duplicado: limpa(r.entregaAnterior), info, saiuEntrega: r.entregaAnterior.saiuEntrega || null });
      }
      if (r.duplicado) {
        let desceuDup = { status: "sem_saida" }, largaDup = null;
        try { desceuDup = descerResumo((await saidaMapaRecente(hoje, RECEB_DIAS_DUP)).mapa.get(ped)); if (desceuDup.status !== "ok") largaDup = (await saidaMapaRecente(hoje, 10)).mapa.get(ped); } catch { /* o aviso de duplicado sai mesmo assim */ }
        return sendJson(res, 409, { error: "duplicado", duplicado: limpa(r.duplicado), info, resumo: expResumoBipe(ped, Exp.mesclarInfo(r.duplicado.info, resumoInfo(info)).info, r.duplicado, desceuDup, largaDup) });
      }
      const resumo = expResumoBipe(ped, Exp.mesclarInfo(r.base.info, resumoInfo(info)).info, r.base, r.desceu, r.larga);
      return sendJson(res, 200, { ok: true, entry: limpa(r.entry), desceu: r.desceu, info, totalHoje: r.total, ...(r.promovido ? { promovido: true } : {}), resumo, tempos: resumo.tempos });
    } catch (e) {
      console.error("Erro ao receber na expedição:", e);
      return sendJson(res, 500, erroPublico(e, "erro ao registrar o recebimento"));
    }
  }

  // volumes e/ou motivo de "não sai hoje" de um pedido já recebido
  // depois de quantas horas "desceu e não chegou" vira alerta (0 = desligado). Só despacho/administrador mexe; vale para todo mundo.
  if (pathname === "/api/recebimento/config" && method === "POST") {
    const sess = await exigirRecebimento(req, res, { despacho: true }); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const bruto = body ? body.alertaHoras : null;
    const h = (typeof bruto === "number" || (typeof bruto === "string" && bruto.trim() !== "")) ? Number(bruto) : NaN;
    if (!Number.isFinite(h) || h < 0 || h > 72) return sendJson(res, 400, { error: "Informe as horas entre 0 (desligado) e 72." });
    try {
      const nova = await comFila("recebimento-config", async () => {
        const c = { alertaHoras: Math.round(h * 4) / 4, por: sess.nome || sess.usuario, em: new Date().toISOString() };
        await objSave(RECEB_CONFIG_OBJ, c); recebConfig = c; return c;
      });
      return sendJson(res, 200, { ok: true, ...nova });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao salvar o alerta")); }
  }

  if (pathname === "/api/recebimento/atualizar" && method === "POST") {
    const sess = await exigirRecebimento(req, res); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const id = body && typeof body.id === "string" ? body.id : "";
    if (!id) return sendJson(res, 400, { error: "informe o id do registro" });
    const temVol = body && Object.prototype.hasOwnProperty.call(body, "volumes");
    const temMot = body && Object.prototype.hasOwnProperty.call(body, "naoSaiHoje");
    if (!temVol && !temMot) return sendJson(res, 400, { error: "nada pra atualizar" });
    if (temMot && body.naoSaiHoje && expSoBipar(expAcesso(sess))) return sendJson(res, 403, { error: "Quem só bipa não marca que o pedido não sai hoje. Fale com quem cuida da planilha." });
    let volumes = null; // null = não preenchido: vale 1 (padrão); 0 digitado de propósito conta como não preenchido
    if (temVol && body.volumes !== null && body.volumes !== "") {
      volumes = Number(body.volumes);
      if (!Number.isInteger(volumes) || volumes < 0 || volumes > 999) return sendJson(res, 400, { error: "Volumes: digite um número inteiro de 1 a 999 (vazio ou 0 = 1 volume, o padrão)." });
      if (volumes === 0) volumes = null;
    }
    let mot = null;
    if (temMot && body.naoSaiHoje) {
      const m = String(body.naoSaiHoje.motivo || "").trim().slice(0, 80);
      const obs = String(body.naoSaiHoje.obs || "").trim().slice(0, 200);
      if (!m) return sendJson(res, 400, { error: "Escolha o motivo." });
      if (m === "Outro" && !obs) return sendJson(res, 400, { error: "Em \"Outro\", escreva qual é o motivo." });
      mot = { motivo: m, obs };
    }
    const hoje = diaSP();
    try {
      const r = await comFila("recebimento", async () => {
        const dias = sess.role === "admin" ? recebDiasJanela(hoje, 30) : [hoje, diaAnterior(hoje, 1)];
        for (const dia of dias) {
          const atual = await recebCarregar(dia);
          const e = atual.entries.find((x) => x.id === id);
          if (!e) continue;
          if (expSoBipar(expAcesso(sess)) && e.recebidoPorUsuario !== sess.usuario) return { erro: 403, msg: "Só quem bipou consegue mexer no próprio bipe." };
          if (e.saiuEntrega && temMot && mot) return { erro: 409, msg: "Esse pedido já saiu para entrega — não dá mais pra marcar que não sai hoje." };
          const agora = new Date().toISOString();
          const novo = { ...atual, entries: atual.entries.map((x) => {
            if (x.id !== id) return x;
            const y = { ...x };
            if (temVol) { y.volumes = volumes === null ? 1 : volumes; if (volumes === null) y.volumeAuto = true; else delete y.volumeAuto; }
            if (temMot) y.naoSaiHoje = mot ? { ...mot, por: sess.usuario, nome: sess.nome, em: agora } : null;
            y.atualizadoPorUsuario = sess.usuario; y.atualizadoEm = agora;
            return y;
          }) };
          await recebGravar(dia, novo);
          return { ok: true, entry: Exp.entradaComVolume(Transportadoras.entrada(novo.entries.find((x) => x.id === id))) };
        }
        return { erro: 404, msg: "Registro não encontrado." };
      });
      if (r.erro) return sendJson(res, r.erro, { error: r.msg });
      return sendJson(res, 200, r);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao atualizar o recebimento")); }
  }

  if (pathname === "/api/recebimento/desfazer" && method === "POST") {
    const sess = await exigirRecebimento(req, res); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const id = body && typeof body.id === "string" ? body.id : "";
    const hoje = diaSP();
    try {
      const r = await comFila("recebimento", async () => {
        const dias = sess.role === "admin" ? recebDiasJanela(hoje, 30) : [hoje, diaAnterior(hoje, 1)];
        for (const dia of dias) {
          const atual = await recebCarregar(dia);
          const e = atual.entries.find((x) => x.id === id);
          if (!e) continue;
          if (sess.role !== "admin") {
            if (e.recebidoPorUsuario !== sess.usuario) return { erro: 403, msg: "Só quem bipou consegue desfazer o próprio bipe." };
            if (Date.now() - new Date(e.recebidoEm).getTime() > DESFAZER_MS) return { erro: 403, msg: "O prazo pra desfazer acabou. Fale com o administrador." };
          }
          const temDadosNovos = (e.observacoes && e.observacoes.length) || (e.trocas && e.trocas.length) || (e.impressoes && e.impressoes.length) || e.pod || (e.podHistorico && e.podHistorico.length);
          if (temDadosNovos && sess.role !== "admin") return { erro: 409, msg: "Esse pedido já tem observação, troca de transportadora, lista impressa ou entrega registrada. Fale com o administrador." }; // nunca apaga o que foi registrado depois do bipe
          if (e.saiuEntrega && !(sess.role === "admin" && e.origem === "entrega")) return { erro: 409, msg: "Esse pedido já foi confirmado como saído para entrega." }; // o administrador pode tirar uma entrada que veio da planilha (ela não volta sozinha)
          const novo = { ...atual, entries: atual.entries.filter((x) => x.id !== id), removidos: [...atual.removidos, { id: e.id, pedido: e.pedido, origem: e.origem || "bipe", removidoPorUsuario: sess.usuario, removidoPorNome: sess.nome, removidoEm: new Date().toISOString(), recebidoPorUsuario: e.recebidoPorUsuario, recebidoEm: e.recebidoEm, ...(temDadosNovos ? { entradaCompleta: e } : {}) }] };
          await recebGravar(dia, novo);
          return { ok: true };
        }
        return { erro: 404, msg: "Registro não encontrado (talvez já tenha sido desfeito)." };
      });
      if (r.erro) return sendJson(res, r.erro, { error: r.msg });
      return sendJson(res, 200, r);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao desfazer")); }
  }

  // A planilha de Entrega (aba do SC9) CONFIRMA que o que foi recebido saiu para entrega.
  // Só o usuário com o perfil "despacho" (ou o administrador).
  if (pathname === "/api/recebimento/entrega" && method === "POST") {
    const sess = await exigirRecebimento(req, res, { despacho: true }); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const linhas = body && Array.isArray(body.linhas) ? body.linhas : null;
    if (!linhas || !linhas.length) return sendJson(res, 400, { error: "A planilha de Entrega veio vazia ou sem a coluna de pedidos." });
    if (linhas.length > 100000) return sendJson(res, 400, { error: "Planilha grande demais." });
    const doArquivo = new Map();
    for (const l of linhas) {
      if (!Array.isArray(l)) continue;
      const ped = normalizarPedido(l[0]); if (!ped) continue;
      const data = typeof l[1] === "string" && /^\d{4}-\d{2}-\d{2}$/.test(l[1]) ? l[1] : null;
      const transp = l[2] ? String(l[2]).trim().slice(0, 60) : null;
      const ant = doArquivo.get(ped);
      if (!ant || (data && (!ant.data || data > ant.data))) doArquivo.set(ped, { data, transp });
    }
    if (!doArquivo.size) return sendJson(res, 400, { error: "Não achei nenhum número de pedido válido na planilha." });
    const nomeArq = String((body && body.nome) || "").slice(0, 120);
    const hoje = diaSP();
    try {
      const r = await comFila("recebimento", async () => {
        const agora = new Date().toISOString();
        let confirmados = 0, jaConfirmados = 0, anteriores = 0; const naoSairam = [];
        for (const dia of recebDiasJanela(hoje, RECEB_DIAS_ENTREGA)) {
          const atual = await recebCarregar(dia);
          let mudou = false;
          const novos = atual.entries.map((e) => {
            const f = doArquivo.get(e.pedido);
            if (e.saiuEntrega) { if (f) jaConfirmados++; return e; }
            if (!f) { if (dia >= diaAnterior(hoje, RECEB_DIAS_DUP - 1)) naoSairam.push({ pedido: e.pedido, dia, cliente: e.info && e.info.cliente, transportadora: Transportadoras.nome(e.info && e.info.transportadora), motivo: e.naoSaiHoje ? e.naoSaiHoje.motivo : null }); return e; }
            if (f.data && f.data < dia) { // consta com saída ANTES de ter sido recebido: não confirma, só avisa
              anteriores++;
              naoSairam.push({ pedido: e.pedido, dia, cliente: e.info && e.info.cliente, transportadora: Transportadoras.nome(e.info && e.info.transportadora), motivo: e.naoSaiHoje ? e.naoSaiHoje.motivo : null, aviso: `consta na Entrega com data ${f.data}, antes de ser recebido (${dia})` });
              return e;
            }
            confirmados++; mudou = true;
            return { ...e, saiuEntrega: { em: agora, por: sess.usuario, nome: sess.nome, dataEntrega: f.data, transportadora: f.transp, arquivo: nomeArq } };
          });
          if (mudou) await recebGravar(dia, { ...atual, entries: novos });
        }
        const log = await recebEntregasCarregar();
        const registro = { em: agora, por: sess.usuario, nome: sess.nome, arquivo: nomeArq, pedidosNoArquivo: doArquivo.size, confirmados, jaConfirmados, anteriores };
        const novoLog = { ...log, uploads: [...log.uploads, registro].slice(-30) };
        await objSave(RECEB_ENTREGAS_OBJ, novoLog);
        recebEntregas = novoLog;
        return { ok: true, ...registro, naoSairam: naoSairam.slice(0, 500), totalNaoSairam: naoSairam.length };
      });
      return sendJson(res, 200, r);
    } catch (e) {
      console.error("Erro ao confirmar a Entrega:", e);
      return sendJson(res, 500, erroPublico(e, "erro ao confirmar a saída com a planilha de Entrega"));
    }
  }

  // ---- Vínculo Entrega <-> Recebimento <-> Saída: painel, lista, importação, rastreio e exportação (leitura: admin/recebimento/despacho) ----
  if (pathname.startsWith("/api/expedicao/")) {
    const rota = pathname.slice("/api/expedicao/".length);
    // [método, quem pode]: "planilha" (recebimento, despacho, exp_planilha), "pod" (exp_pod), "despacho" (importar), "login" (qualquer pessoa logada); o administrador pode tudo
    const dono = {
      "painel": ["GET", "planilha"], "pedidos": ["GET", "planilha"], "exportar": ["GET", "planilha"], "importar-entrega": ["POST", "despacho"], "rastreio": ["POST", "planilha"],
      "acesso": ["GET", "login"], "planilha": ["GET", "planilha"], "observacao": ["POST", "planilha"], "transportadora": ["POST", "planilha"], "lista": ["POST", "planilha"],
      "entregas": ["GET", "pod"], "pod": ["POST", "pod"], "importados-entrega": ["GET", "planilha"],
    }[rota];
    if (!dono || dono[0] !== method) return sendJson(res, dono ? 405 : 404, { error: dono ? "método não permitido" : "não encontrado" });
    let sess;
    if (dono[1] === "login") {
      sess = await getSession(req);
      if (!sess) return sendJson(res, 401, { error: "não autenticado" });
    } else {
      sess = await exigirRecebimento(req, res, dono[1] === "despacho" ? { despacho: true } : dono[1] === "pod" ? { pod: true } : { planilha: true }); if (!sess) return;
    }
    const LIMITE_POR_MIN = { "painel": 60, "pedidos": 60, "exportar": 20, "importar-entrega": 10, "rastreio": 60, "acesso": 120, "planilha": 90, "observacao": 60, "transportadora": 40, "lista": 60, "entregas": 60, "pod": 120, "importados-entrega": 10 };
    if (limiteVendedoras("exp|" + rota + "|" + sess.usuario, LIMITE_POR_MIN[rota], 60000)) return sendJson(res, 429, { error: "Muitas requisições em pouco tempo. Aguarde um instante." });
    res.setHeader("Cache-Control", "no-store");
    const hoje = diaSP();
    const acessoExp = expAcesso(sess);
    const podeImportar = acessoExp.importar && ENTREGA_ALIMENTA_RECEBIMENTO; // o botão "Trazer da planilha de Entrega" só existe se a Entrega puder criar entradas

    // Só o administrador: o que a importação antiga da Entrega deixou no Recebimento (somente leitura; nada é apagado nem alterado)
    if (rota === "importados-entrega") {
      if (sess.role !== "admin") return sendJson(res, 403, { error: "só o administrador" });
      try {
        const q = new URL(req.url, "http://localhost").searchParams;
        const iv = Exp.intervalo(q.get("de") || "", q.get("ate") || "", hoje); if (iv.erro) return sendJson(res, 400, { error: iv.erro });
        const receb = await expRecebDias(iv.de, iv.ate, { todos: true });
        return sendJson(res, 200, { de: iv.de, ate: iv.ate, entregaAlimentaRecebimento: ENTREGA_ALIMENTA_RECEBIMENTO, mostrandoImportados: recebMostraImportados(), ...Exp.resumoImportadas(receb.porDia) });
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao contar as entradas importadas")); }
    }

    if (rota === "acesso") {
      return sendJson(res, 200, { admin: acessoExp.admin, abas: { bipar: acessoExp.bipar, planilha: acessoExp.planilha, pod: acessoExp.pod, visaoGeral: acessoExp.planilha || acessoExp.admin }, usuario: sess.usuario, nome: sess.nome });
    }

    if (rota === "planilha") {
      const q = new URL(req.url, "http://localhost").searchParams;
      const dia = q.get("dia") || hoje;
      const erroDia = expErroDia(dia, hoje); if (erroDia) return sendJson(res, 400, { error: erroDia });
      const nomes = q.getAll("transportadoras").join(",").split(",").map((x) => x.trim()).filter(Boolean);
      if (nomes.length > 30 || nomes.some((n) => n.length > 60 || EXP_CTRL.test(n))) return sendJson(res, 400, { error: "Transportadoras inválidas." });
      const b = expTextoBusca(q.get("q")); if (b.erro) return sendJson(res, 400, { error: b.erro });
      const situacao = q.get("situacao") || "";
      if (situacao && !Exp.SITUACOES_PLANILHA.includes(situacao)) return sendJson(res, 400, { error: "Situação inválida." });
      try { return sendJson(res, 200, await expPlanilhaDoDia(dia, hoje, { transportadoras: nomes, q: b.q, situacao })); }
      catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao montar a planilha de entrega")); }
    }

    if (rota === "entregas") {
      const q = new URL(req.url, "http://localhost").searchParams, g = (k) => (q.get(k) === null ? "" : q.get(k));
      const iv = Exp.intervaloEntregas(g("de"), g("ate"), hoje); if (iv.erro) return sendJson(res, 400, { error: iv.erro });
      const transportadora = g("transportadora").trim(), status = g("status");
      if (transportadora.length > 60 || EXP_CTRL.test(transportadora)) return sendJson(res, 400, { error: "Transportadora inválida." });
      if (status && !Exp.POD_STATUS.includes(status)) return sendJson(res, 400, { error: "Status inválido." });
      const b = expTextoBusca(g("q")); if (b.erro) return sendJson(res, 400, { error: b.erro });
      const pg = g("pagina") || "1", lim = g("limite") || "100";
      if (!/^\d{1,6}$/.test(pg) || Number(pg) < 1) return sendJson(res, 400, { error: "Página inválida." });
      if (!/^\d{1,4}$/.test(lim) || Number(lim) < 1 || Number(lim) > 500) return sendJson(res, 400, { error: "Limite inválido: use de 1 a 500." });
      try {
        const receb = await expRecebDias(iv.de, iv.ate);
        let indice = null; try { indice = await expIndice(); } catch { /* sem índice */ }
        return sendJson(res, 200, Exp.entregasPod({ de: iv.de, ate: iv.ate, recebPorDia: receb.porDia, resolver: (p) => expInfoLeve(indice, p), filtros: { transportadora, status, q: b.q }, pagina: Number(pg), limite: Number(lim) }));
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao listar as entregas")); }
    }

    if (rota === "painel" || rota === "pedidos" || rota === "exportar") {
      const p = expParametros(new URL(req.url, "http://localhost").searchParams, hoje);
      if (p.erro) return sendJson(res, 400, { error: p.erro });
      try {
        const r = await expRegistros(p.de, p.ate);
        if (rota === "pedidos") return sendJson(res, 200, { de: p.de, ate: p.ate, ...Exp.paginar(Exp.filtrar(r.m.registros, p), p.pagina, p.limite) });
        if (rota === "exportar") return sendJson(res, 200, { geradoEm: new Date().toISOString(), de: p.de, ate: p.ate, ...Exp.linhasExportacao(r.m.registros, p) });
        const log = await recebEntregasCarregar().catch(() => ({ uploads: [], bases: [] }));
        const anteriores = log.bases.filter((b) => b.em !== r.baseEntregaEm), ant = anteriores[anteriores.length - 1] || null;
        return sendJson(res, 200, Exp.montarPainel(r.m, { de: p.de, ate: p.ate, hoje, geradoEm: new Date().toISOString(), extras: {
          baseEntregaEm: r.baseEntregaEm, pedidosNaEntrega: r.pedidosNaEntrega, pedidosNaEntregaAnterior: ant ? ant.pedidosNaEntrega : null, entregaAnteriorEm: ant ? ant.em : null, podeImportar,
        } }));
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao montar o painel da expedição")); }
    }

    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    if (body !== null && (typeof body !== "object" || Array.isArray(body))) return sendJson(res, 400, { error: "corpo inválido" });
    body = body || {};

    if (rota === "importar-entrega") {
      if (body.simular !== undefined && typeof body.simular !== "boolean") return sendJson(res, 400, { error: "simular deve ser verdadeiro ou falso." });
      for (const k of ["de", "ate"]) if (body[k] !== undefined && body[k] !== null && typeof body[k] !== "string") return sendJson(res, 400, { error: "Data inválida: use o formato AAAA-MM-DD." });
      const simular = body.simular !== false; // sem dizer nada, só simula: gravar exige simular:false
      const iv = Exp.intervalo(body.de, body.ate, hoje);
      if (iv.erro) return sendJson(res, 400, { error: iv.erro });
      try {
        const snap = await expSnapshot();
        if (!snap) return sendJson(res, 404, { error: "Ainda não há um SC9 carregado. Carregue o SC9 e tente de novo." });
        if (!Array.isArray(snap.entregaInfo)) return sendJson(res, 404, { error: "O último SC9 carregado não trouxe a aba Entrega." });
        const c = expEntregaDe(snap);
        let indiceSalvo = null; try { indiceSalvo = await expIndice(); } catch { /* usa só o SC9 */ }
        const indiceSnap = expIndiceDoSnapshot(snap);
        const resolver = (ped) => expInfoLeve(indiceSnap, ped) || expInfoLeve(indiceSalvo, ped);
        const r = await comFila("recebimento", async () => {
          const exec = await expExecutarPlano({ de: iv.de, ate: iv.ate, hoje, entrega: c.entrega, resolver, sess, nome: sess.nome || sess.usuario, arquivo: Exp.ORIGEM_IMPORTACAO, simular });
          const p = exec.plano;
          if (!simular && (p.novos || p.confirmados || p.volumesPreenchidos)) {
            const log = await recebEntregasCarregar();
            const registro = { em: new Date().toISOString(), por: sess.usuario, nome: sess.nome, arquivo: Exp.ORIGEM_IMPORTACAO, origem: Exp.ORIGEM_IMPORTACAO, de: iv.de, ate: iv.ate, pedidosNoArquivo: c.entrega.size, confirmados: p.confirmados, jaConfirmados: Math.max(0, p.jaExistiam - p.confirmados - p.anteriores), anteriores: p.anteriores, novos: p.novos };
            const novoLog = { ...log, uploads: [...log.uploads, registro].slice(-30) };
            await objSave(RECEB_ENTREGAS_OBJ, novoLog);
            recebEntregas = novoLog;
          }
          return exec;
        });
        const p = r.plano;
        const log = await recebEntregasCarregar().catch(() => ({ bases: [] }));
        const anteriores = log.bases.filter((b) => b.em !== snap.savedAt), ant = anteriores[anteriores.length - 1] || null;
        return sendJson(res, 200, {
          simulacao: simular, de: iv.de, ate: iv.ate, baseEntregaEm: snap.savedAt || null, pedidosNaEntrega: c.entrega.size, pedidosNaEntregaAnterior: ant ? ant.pedidosNaEntrega : null,
          criaEntradas: ENTREGA_ALIMENTA_RECEBIMENTO, naoBipados: p.naoBipados, volumesPreenchidos: p.volumesPreenchidos,
          candidatos: p.candidatos, novos: p.novos, jaExistiam: p.jaExistiam, confirmados: p.confirmados, anteriores: p.anteriores, removidosIgnorados: p.removidosIgnorados, semInfoSC9: p.semInfoSC9, porDia: p.porDia, porTransportadora: p.porTransportadora,
          ...(r.gravados ? { gravados: r.gravados } : {}),
        });
      } catch (e) { console.error("Erro ao importar a Entrega:", e); return sendJson(res, 500, erroPublico(e, "erro ao trazer a planilha de Entrega")); }
    }

    if (rota === "observacao") {
      const alvo = expAlvo(body, hoje); if (alvo.erro) return sendJson(res, 400, { error: alvo.erro });
      const v = Exp.validarObservacao(body.texto); if (v.erro) return sendJson(res, 400, { error: v.erro });
      try {
        const r = await comFila("recebimento", async () => {
          const atual = await recebCarregar(alvo.dia);
          const e = atual.entries.find((x) => x.id === alvo.id);
          if (!e) return { erro: 404, msg: "Registro não encontrado." };
          const ap = Exp.aplicarObservacao(e, v.texto, sess.usuario, sess.nome || sess.usuario, new Date().toISOString());
          if (ap.erro) return { erro: 400, msg: ap.erro };
          if (!ap.semMudanca) await recebGravar(alvo.dia, { ...atual, entries: atual.entries.map((x) => (x.id === alvo.id ? ap.entry : x)) });
          const lista = ap.entry.observacoes || [];
          return { ok: true, id: alvo.id, dia: alvo.dia, observacao: lista.length ? lista[lista.length - 1].texto : "", observacoes: lista, ...(ap.semMudanca ? { semMudanca: true } : {}) };
        });
        if (r.erro) return sendJson(res, r.erro, { error: r.msg });
        return sendJson(res, 200, r);
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao guardar a observação")); }
    }

    if (rota === "transportadora") {
      const lote = body.ids !== undefined;
      if (lote && (body.id !== undefined || body.dia !== undefined)) return sendJson(res, 400, { error: "Informe um pedido (id e dia) OU vários (ids), não os dois." });
      let alvos;
      if (lote) {
        if (!Array.isArray(body.ids) || !body.ids.length) return sendJson(res, 400, { error: "Marque pelo menos um pedido." });
        if (body.ids.length > Exp.MAX_TROCA_LOTE) return sendJson(res, 400, { error: "Pedidos demais de uma vez (máximo " + Exp.MAX_TROCA_LOTE + ")." });
        alvos = [];
        const vistos = new Set();
        for (const it of body.ids) {
          const a = it && typeof it === "object" && !Array.isArray(it) ? expAlvo(it, hoje) : { erro: "Registro inválido." };
          if (a.erro) return sendJson(res, 400, { error: a.erro });
          if (!vistos.has(a.dia + "|" + a.id)) { vistos.add(a.dia + "|" + a.id); alvos.push(a); }
        }
      } else {
        const a = expAlvo(body, hoje); if (a.erro) return sendJson(res, 400, { error: a.erro });
        alvos = [a];
      }
      const v = Exp.validarTroca(body.para, body.motivo); if (v.erro) return sendJson(res, 400, { error: v.erro });
      let indice = null; try { indice = await expIndice(); } catch { /* sem índice */ }
      try {
        const r = await comFila("recebimento", async () => {
          const dias = [...new Set(alvos.map((a) => a.dia))].sort();
          const porDia = new Map();
          for (const dia of dias) porDia.set(dia, await recebCarregar(dia));
          const faltam = alvos.filter((a) => !porDia.get(a.dia).entries.some((x) => x.id === a.id));
          if (faltam.length) return { erro: 404, msg: "Registro não encontrado.", naoEncontrados: faltam };
          const agora = new Date().toISOString();
          const novos = new Map(); // dia -> Map(id -> entrada nova)
          const itens = []; let alterados = 0, semMudanca = 0;
          for (const a of alvos) {
            const e = porDia.get(a.dia).entries.find((x) => x.id === a.id);
            const antes = Exp.visaoEntrada(e, expInfoLeve(indice, e.pedido));
            const ap = Exp.aplicarTroca(e, antes.info && antes.info.transportadora, v, sess.usuario, sess.nome || sess.usuario, agora);
            if (ap.semMudanca) semMudanca++; else { alterados++; if (!novos.has(a.dia)) novos.set(a.dia, new Map()); novos.get(a.dia).set(a.id, ap.entry); }
            const dep = Exp.visaoEntrada(ap.entry, expInfoLeve(indice, e.pedido));
            itens.push({ id: a.id, dia: a.dia, pedido: e.pedido, transportadora: dep.info && dep.info.transportadora || "", transportadoraOriginal: dep.trocada ? dep.transportadoraOriginal : (dep.info && dep.info.transportadora) || "", troca: ap.entry.transportadoraSaiu || null, ...(ap.semMudanca ? { semMudanca: true } : {}) });
          }
          for (const [dia, mapa] of novos) { const atual = porDia.get(dia); await recebGravar(dia, { ...atual, entries: atual.entries.map((x) => mapa.get(x.id) || x) }); }
          return { ok: true, alterados, semMudanca, itens, ...(lote ? {} : { id: itens[0].id, dia: itens[0].dia, transportadora: itens[0].transportadora, transportadoraOriginal: itens[0].transportadoraOriginal, troca: itens[0].troca }) };
        });
        if (r.erro) return sendJson(res, r.erro, { error: r.msg, ...(r.naoEncontrados ? { naoEncontrados: r.naoEncontrados } : {}) });
        return sendJson(res, 200, r);
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao trocar a transportadora")); }
    }

    if (rota === "lista") {
      const erroDia = expErroDia(body.dia, hoje); if (erroDia) return sendJson(res, 400, { error: erroDia });
      try {
        const r = await comFila("recebimento", async () => {
          const atual = await recebCarregar(body.dia);
          const planilha = await expPlanilhaDoDia(body.dia, hoje, {}, atual.entries);
          const agora = new Date();
          const m = Exp.montarLista({ dia: body.dia, linhas: planilha.linhas, ids: body.ids, transportadoras: body.transportadoras, ordem: body.ordem, totalDia: planilha.totalDia, agora, geradoPor: sess.nome || sess.usuario, sufixo: crypto.randomBytes(2).toString("hex") });
          if (m.erro) return { erro: 400, msg: m.erro };
          const porId = new Map(m.selecionadas.map((x) => [x.id, x]));
          const em = agora.toISOString();
          await recebGravar(body.dia, { ...atual, entries: atual.entries.map((x) => (porId.has(x.id) ? Exp.aplicarImpressao(x, { listaId: m.lista.listaId, em, por: sess.usuario, nome: sess.nome || sess.usuario, transportadora: porId.get(x.id).transportadora }) : x)) });
          return m.lista;
        });
        if (r.erro) return sendJson(res, r.erro, { error: r.msg });
        return sendJson(res, 200, r);
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao montar a lista de saída")); }
    }

    if (rota === "pod") {
      const alvo = expAlvo(body, hoje); if (alvo.erro) return sendJson(res, 400, { error: alvo.erro });
      const v = Exp.validarPod(body); if (v.erro) return sendJson(res, 400, { error: v.erro });
      try {
        const r = await comFila("recebimento", async () => {
          const atual = await recebCarregar(alvo.dia);
          const e = atual.entries.find((x) => x.id === alvo.id);
          if (!e) return { erro: 404, msg: "Registro não encontrado." };
          const ap = Exp.aplicarPod(e, v, sess.usuario, sess.nome || sess.usuario, new Date().toISOString());
          if (!ap.semMudanca) await recebGravar(alvo.dia, { ...atual, entries: atual.entries.map((x) => (x.id === alvo.id ? ap.entry : x)) });
          return { ok: true, id: alvo.id, dia: alvo.dia, pod: ap.entry.pod, podHistorico: ap.entry.podHistorico || [], ...(ap.semMudanca ? { semMudanca: true } : {}) };
        });
        if (r.erro) return sendJson(res, r.erro, { error: r.msg });
        return sendJson(res, 200, r);
      } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao guardar a conferência da entrega")); }
    }

    // rastreio: código e/ou link que a transportadora devolve para acompanhar a entrega
    const id = typeof body.id === "string" ? body.id.trim() : "";
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(id)) return sendJson(res, 400, { error: "Registro inválido." });
    if (typeof body.dia !== "string" || !Exp.diaValido(body.dia) || body.dia > hoje || body.dia < diaAnterior(hoje, EXP_RASTREIO_DIAS)) return sendJson(res, 400, { error: "Dia inválido." });
    const v = Exp.validarRastreio(body.codigo, body.link);
    if (v.erro) return sendJson(res, 400, { error: v.erro });
    try {
      const r = await comFila("recebimento", async () => {
        const atual = await recebCarregar(body.dia);
        const e = atual.entries.find((x) => x.id === id);
        if (!e) return { erro: 404, msg: "Registro não encontrado." };
        const novo = Exp.aplicarRastreio(e, v, sess.usuario, new Date().toISOString());
        await recebGravar(body.dia, { ...atual, entries: atual.entries.map((x) => (x.id === id ? novo : x)) });
        return { ok: true, id, dia: body.dia, rastreio: novo.rastreio };
      });
      if (r.erro) return sendJson(res, r.erro, { error: r.msg });
      return sendJson(res, 200, r);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao guardar o rastreio")); }
  }

  // buscar um pedido em todos os dias guardados: "esse pedido já saiu? quem bipou e quando?"
  if (pathname === "/api/saida/buscar" && method === "GET") {
    const sess = await exigir(req, res, ["admin", "operador"], "saida"); if (!sess) return;
    const ped = normalizarPedido(new URL(req.url, "http://localhost").searchParams.get("pedido"));
    if (!ped) return sendJson(res, 400, { error: "Digite só o número do pedido." });
    try {
      const dias = await diasRecentesPrimeiro(diaSP());
      const resultados = [];
      for (const dia of dias) {
        const d = await saidaCarregar(dia);
        for (const e of d.entries) if (e.pedido === ped) resultados.push({ dia, entry: Transportadoras.entrada(e) });
      }
      return sendJson(res, 200, { pedido: ped, resultados, diasPesquisados: dias.length, retencaoDias: SAIDA_RETENCAO_DIAS });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao buscar")); }
  }

  // exportar vários dias (só administrador). Com marcar=1 o servidor anota que esses dias foram exportados.
  if (pathname === "/api/saida/periodo" && method === "GET") {
    const sess = await exigir(req, res, ["admin"]); if (!sess) return;
    const q = new URL(req.url, "http://localhost").searchParams;
    try { return sendJson(res, 200, { dias: await saidaExportar(q.get("de") || "0000-00-00", q.get("ate") || "9999-99-99", q.get("marcar") === "1", sess) }); }
    catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao exportar")); }
  }

  // apagar dias JÁ EXPORTADOS (só administrador)
  if (pathname === "/api/saida/apagar" && method === "POST") {
    if (!(await exigir(req, res, ["admin"]))) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    const dias = Array.isArray(body && body.dias) ? [...new Set(body.dias.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d))))] : [];
    if (!dias.length) return sendJson(res, 400, { error: "Nenhum dia informado." });
    try {
      const r = await saidaApagar(dias);
      if (r.pendentes) {
        const msg = r.pendentes.some((p) => p.motivo === "hoje") ? "Não dá pra apagar o dia de hoje."
          : r.pendentes.some((p) => p.motivo === "mudou_depois") ? "Esse dia mudou depois de exportado: exporte de novo antes de apagar."
          : "Exporte antes de apagar: o servidor só apaga o que já foi exportado.";
        return sendJson(res, r.pendentes.some((p) => p.motivo === "hoje") ? 400 : 409, { error: msg, pendentes: r.pendentes });
      }
      return sendJson(res, 200, { ok: true, ...r });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao apagar")); }
  }

  // ---- Indicador BSC I 09 (ordens atendidas no almoxarifado: OM e OS): base guardada mês a mês ----
  // Ler: admin ou perfil "geral". Gravar (substituir um mês, configuração, importar, apagar): só administrador.
  // O cálculo é feito no navegador; aqui só guarda as linhas da SC2 de cada mês e a configuração
  // (metas de OM e OS, feriados, tipo de cada produto e lista "Não considera").
  const I09_OBJ = "indicador-i09.json", I09_CFG_OBJ = "indicador-i09-config.json";
  const i09CfgPadrao = () => ({ v: 2, metas: { om: {}, os: {} }, feriados: [], tipos: {}, naoConsidera: [] });
  if (pathname === "/api/indicador-i09" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "geral"))) return;
    try {
      const [t1, t2] = await Promise.all([objTexto(I09_OBJ), objTexto(I09_CFG_OBJ)]);
      return await sendJsonPronto(res, 200, "i09", t1.texto === undefined || t2.texto === undefined ? "" : t1.versao + "#" + t2.versao, async () => {
        const [base, config] = await Promise.all([t1.texto === undefined ? objLoad(I09_OBJ) : t1.texto === null ? null : JSON.parse(t1.texto), t2.texto === undefined ? objLoad(I09_CFG_OBJ) : t2.texto === null ? null : JSON.parse(t2.texto)]);
        const b = base && base.v === 2 ? base : { v: 2, meses: {} };
        const c = Object.assign(i09CfgPadrao(), config && config.v === 2 ? config : {});
        return { base: b, config: c };
      });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar o indicador I 09")); }
  }
  if (pathname === "/api/indicador-i09" && method === "POST") {
    const sess = await exigir(req, res, ["admin"]); if (!sess) return;
    let body;
    try { body = await readJsonBody(req); } catch (e) { return sendJson(res, 400, { error: e.message }); }
    if (!body || typeof body !== "object") return sendJson(res, 400, { error: "payload inválido" });
    const M = require("./indicador-i09.js");
    const t = (v, n) => String(v == null ? "" : v).slice(0, n);
    const limpaLinhas = (rows) => rows.map((r) => [t(r[0], 20), t(r[1], 10), t(r[2], 40), t(r[3], 80), t(r[4], 60), t(r[5], 10), t(r[6], 10), Number(r[7]), Number(r[8]), Number(r[9]), t(r[10], 6)]);
    const metasOk = (m) => m && typeof m === "object" && Object.entries(m).every(([k, v]) => /^\d{4}-\d{2}$/.test(k) && Number.isFinite(Number(v)) && Number(v) >= 0);
    const validaCfg = (c) => {
      if (!c || typeof c !== "object") return "configuração inválida";
      if (c.metas != null && (typeof c.metas !== "object" || (c.metas.om != null && !metasOk(c.metas.om)) || (c.metas.os != null && !metasOk(c.metas.os)))) return "metas inválidas";
      if (c.feriados != null && (!Array.isArray(c.feriados) || c.feriados.length > 400 || c.feriados.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(String(d))))) return "feriados inválidos";
      if (c.tipos != null && (typeof c.tipos !== "object" || Object.keys(c.tipos).length > 60000 || Object.values(c.tipos).some((v) => typeof v !== "string" || v.length > 40))) return "tipos de produto inválidos";
      if (c.naoConsidera != null && (!Array.isArray(c.naoConsidera) || c.naoConsidera.length > 5000 || c.naoConsidera.some((v) => !String(v).trim() || String(v).length > 40))) return "lista Não considera inválida";
      return "";
    };
    const aplicaCfg = (atual, c, substituir) => {
      const out = { v: 2, metas: { om: Object.assign({}, atual.metas.om), os: Object.assign({}, atual.metas.os) }, feriados: atual.feriados.slice(), tipos: Object.assign({}, atual.tipos), naoConsidera: atual.naoConsidera.slice() };
      for (const k of ["om", "os"]) if (c.metas && c.metas[k]) for (const [m, v] of Object.entries(c.metas[k])) { if (Number(v) > 0) out.metas[k][m] = Number(v); else delete out.metas[k][m]; }
      if (Array.isArray(c.feriados)) out.feriados = [...new Set(c.feriados.map(String))].sort();
      if (c.tipos) { if (substituir) out.tipos = {}; for (const [k, v] of Object.entries(c.tipos)) out.tipos[t(k, 40)] = v; }
      if (Array.isArray(c.naoConsidera)) out.naoConsidera = [...new Set(c.naoConsidera.map((v) => String(v).trim()))];
      out.savedAt = new Date().toISOString(); out.por = sess.usuario || "admin";
      return out;
    };
    const mergeCfg = (a) => Object.assign(i09CfgPadrao(), a && a.v === 2 ? a : {});
    try {
      const resp = await comFila("indicador-i09", async () => {
        const salvo = await objLoad(I09_OBJ);
        const atual = salvo && salvo.v === 2 ? salvo : { v: 2, meses: {} };
        const cfgAtual = mergeCfg(await objLoad(I09_CFG_OBJ));
        const agora = new Date().toISOString();
        if (body.acao === "mes") {
          const erro = M.validarLinhas(body.mes, body.rows);
          if (erro) return { status: 400, body: { error: erro } };
          if (body.rows.length > 20000) return { status: 400, body: { error: "mês grande demais" } };
          const ate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.ate || "")) ? String(body.ate) : "";
          const novo = M.substituirMeses(atual, { [body.mes]: limpaLinhas(body.rows) }, { savedAt: agora, por: sess.usuario || "admin", arquivo: t(body.arquivo, 120), ate });
          await objSave(I09_OBJ, novo);
          return { status: 200, body: { ok: true, mes: body.mes, linhas: body.rows.length, savedAt: agora, meses: Object.keys(novo.meses).sort() } };
        }
        if (body.acao === "config") {
          const erro = validaCfg(body.config); if (erro) return { status: 400, body: { error: erro } };
          const nova = aplicaCfg(cfgAtual, body.config, body.substituirTipos === true);
          await objSave(I09_CFG_OBJ, nova);
          return { status: 200, body: { ok: true, savedAt: nova.savedAt, feriados: nova.feriados.length, tipos: Object.keys(nova.tipos).length, naoConsidera: nova.naoConsidera.length } };
        }
        if (body.acao === "apagar") {
          if (!/^\d{4}-\d{2}$/.test(String(body.mes)) || !atual.meses[body.mes]) return { status: 404, body: { error: "mês não encontrado" } };
          const meses = Object.assign({}, atual.meses); delete meses[body.mes];
          await objSave(I09_OBJ, { v: 2, savedAt: agora, meses });
          return { status: 200, body: { ok: true, meses: Object.keys(meses).sort() } };
        }
        if (body.acao === "importar") { // restaura uma base completa (cópia de segurança ou carga inicial): { base: { meses }, config }
          const b = body.base, c = body.config;
          if (!b || typeof b.meses !== "object") return { status: 400, body: { error: "base inválida" } };
          const meses = {};
          for (const [m, v] of Object.entries(b.meses)) {
            const erro = v && Array.isArray(v.rows) ? M.validarLinhas(m, v.rows) : "mês inválido";
            if (erro) return { status: 400, body: { error: m + ": " + erro } };
            if (v.rows.length > 20000) return { status: 400, body: { error: m + ": mês grande demais" } };
            meses[m] = { rows: limpaLinhas(v.rows), savedAt: agora, por: sess.usuario || "admin", arquivo: t(v.arquivo, 120), ate: /^\d{4}-\d{2}-\d{2}$/.test(String(v.ate || "")) ? String(v.ate) : "" };
          }
          if (c) { const erro = validaCfg(c); if (erro) return { status: 400, body: { error: erro } }; }
          await objSave(I09_OBJ, { v: 2, savedAt: agora, meses });
          if (c) await objSave(I09_CFG_OBJ, aplicaCfg(i09CfgPadrao(), c, true));
          return { status: 200, body: { ok: true, meses: Object.keys(meses).sort() } };
        }
        return { status: 400, body: { error: "ação desconhecida" } };
      });
      return sendJson(res, resp.status, resp.body);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao salvar o indicador I 09")); }
  }

  // Dashboard ao vivo: exige o perfil "geral" (sem separador/conferente)
  if (pathname === "/api/dashboard" && method === "GET") {
    if (!(await exigir(req, res, ["admin", "operador"], "geral"))) return;
    try {
      const armDash = dashArm(new URL(req.url, "http://x").searchParams.get("armazem"));
      const d = await dashboardAoVivo(armDash);
      const base = d ? { ...d } : { totalPedidos: 0, emProcesso: 0, liberadosHoje: 0, pendenciasAntigas: 0, concluidosHoje: 0, valorFaturadoHoje: null, valorFaturadoTotal: null, kpis: null, armazem: armDash, topItens: [], porEtapa: {}, etapaOrdem: ETAPA_ORDEM, etapaLabel: ETAPA_LABEL, porTransp: [], porHora: {}, porHoraPecas: {}, porHoraLiberados: {}, porHoraExpedidos: {}, porTurno: {}, rankingEtapas: [], sla: null, historico: {}, tendenciaDiaria: [], ontem: null, savedAt: null };
      // meta mensal de faturamento — geral, somando todos os armazéns (não é
      // por armazém). Só vale pro mês corrente; se o mês virou, a meta antiga
      // não se aplica mais (fica null até alguém definir a do mês novo).
      const [meta, geral] = await Promise.all([metaFaturamentoCarregar(), valorGeralCarregar()]);
      // "mesReferencia" é o mês predominante nos dados REAIS do último SC9
      // salvo (calculado no /api/save) — não necessariamente o mês do
      // calendário de hoje. Isso evita o painel ficar vazio logo no início de
      // um mês novo, antes do primeiro SC9 daquele mês ser subido: continua
      // mostrando o último mês com dado de verdade, com a data deixada clara.
      const mesReferencia = geral ? geral.mes : null;
      const metaValida = meta && mesReferencia && meta.mes === mesReferencia ? meta.valor : null;
      const valorMesGeral = geral ? geral.valorMes : null;
      base.mesReferenciaFaturamento = mesReferencia;
      base.metaFaturamentoMensal = metaValida;
      base.valorFaturadoMesGeral = valorMesGeral;
      base.faltaFaturar = (metaValida !== null && valorMesGeral !== null) ? Math.max(0, metaValida - valorMesGeral) : null;
      base.pctMeta = (metaValida !== null && metaValida > 0 && valorMesGeral !== null) ? Math.min(100, Math.round((valorMesGeral / metaValida) * 100)) : null;
      res.setHeader("Cache-Control", "no-store");
      return sendJson(res, 200, base);
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao carregar o dashboard")); }
  }

  if (pathname === "/api/meta-faturamento" && method === "POST") {
    const sess = await exigir(req, res, ["admin"]);
    if (!sess) return;
    try {
      const body = await readJsonBody(req);
      const valor = Number(body && body.valor);
      if (!body || !Number.isFinite(valor) || valor < 0) return sendJson(res, 400, { error: "informe um valor de meta válido (número, maior ou igual a zero)" });
      // a meta vale pro mesmo mês de referência que os dados reais mostram —
      // não "hoje" fixo, pelo mesmo motivo do cálculo do valor (ver /api/save).
      const geralAtual = await valorGeralCarregar();
      const registro = await metaFaturamentoSalvar(valor, sess.usuario || "admin", geralAtual ? geralAtual.mes : mesSP());
      invalidarMonitor("Cambuci"); invalidarMonitor("Tambore"); // reflete a meta nova na próxima consulta
      return sendJson(res, 200, { ok: true, meta: registro });
    } catch (e) { return sendJson(res, 500, erroPublico(e, "erro ao salvar a meta")); }
  }

  return sendJson(res, 404, { error: "rota não encontrada" });
}

// Rede de segurança: sem isso, QUALQUER exceção não tratada em qualquer lugar
// (um bug meu, uma resposta inesperada do Supabase, o que for) derruba o
// processo Node inteiro — tirando o site do ar pra TODO MUNDO até o Render
// reiniciar sozinho. É exatamente o "fica caindo, tem que apertar F5" quando
// várias pessoas usam ao mesmo tempo (mais chance de bater numa borda rara).
// Agora: loga o erro e o servidor continua de pé pras outras pessoas.
process.on("uncaughtException", (err) => {
  console.error("ERRO NÃO TRATADO (o servidor continua no ar):", err);
});
process.on("unhandledRejection", (err) => {
  console.error("PROMISE REJEITADA SEM CATCH (o servidor continua no ar):", err);
});

// Cabeçalhos de segurança em TODA resposta (página e API).
//  - X-Content-Type-Options / Referrer-Policy / Permissions-Policy / HSTS: sem efeito colateral.
//  - Anti-clickjacking: X-Frame-Options + CSP frame-ancestors 'none' (ALLOW_FRAMING=1 libera, se o painel for
//    embutido em outro site, p.ex. um totem de TV que usa iframe).
//  - CSP completa: por padrão em modo RELATÓRIO (Content-Security-Policy-Report-Only) — não bloqueia nada, só
//    avisa no Console do navegador (F12) o que bloquearia. Com CSP_ENFORCE=1 passa a bloquear de verdade.
const FRAMING_OK = process.env.ALLOW_FRAMING === "1";
const CSP_BASE = "base-uri 'self'; object-src 'none'; form-action 'self'" + (FRAMING_OK ? "" : "; frame-ancestors 'none'");
const CSP_COMPLETA = "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://unpkg.com https://cdn.sheetjs.com; " +
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; " +
  "connect-src 'self'; worker-src 'self' blob:; " + CSP_BASE;
function cabecalhosDeSeguranca(req, res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(self), microphone=(), geolocation=(), payment=(), usb=()"); // a aba Gaveta lê código de barras pela câmera
  if (!FRAMING_OK) res.setHeader("X-Frame-Options", "DENY");
  if (req.headers["x-forwarded-proto"] === "https" || req.socket.encrypted || EM_PRODUCAO) res.setHeader("Strict-Transport-Security", "max-age=15552000");
  if (process.env.CSP_ENFORCE === "1") res.setHeader("Content-Security-Policy", CSP_COMPLETA);
  else { res.setHeader("Content-Security-Policy", CSP_BASE); res.setHeader("Content-Security-Policy-Report-Only", CSP_COMPLETA); }
}

// diagnóstico de memória: se a memória passar de 330 MB, registra (a cada 10 s) quais rotas estavam em andamento — sem dado de usuário
const memEmVoo = new Set(), memRecentes = [];
setInterval(() => {
  const m = process.memoryUsage();
  if (m.rss > 330 * 1048576) console.warn(`[mem] rss=${Math.round(m.rss / 1048576)}MB heap=${Math.round(m.heapUsed / 1048576)}MB ext=${Math.round(m.external / 1048576)}MB buf=${Math.round(m.arrayBuffers / 1048576)}MB emVoo=${[...memEmVoo].slice(0, 8).join(",") || "-"} recentes=${memRecentes.join(" | ")}`);
}, 10000).unref();
// Rotas de consulta "pesadas" (cada uma parseia/monta/comprime dezenas de KB a MB): no máximo VAGAS_PESADAS ao mesmo tempo; as outras esperam (até 45 s).
// Depois de um reinício todas as telas recarregam ~14 chamadas juntas; com ~0,1 vCPU, rodar todas ao mesmo tempo só acumula buffers/objetos vivos (RSS) e deixa TODAS lentas.
const ROTAS_PESADAS = new Set(["/api/despacho/finalizados", "/api/erros/eu", "/api/indicador-i09", "/api/controle", "/api/usuarios", "/api/entrega-online", "/api/load", "/api/pedidos-fixados", "/api/portal/status"]);
const VAGAS_PESADAS = Math.max(1, Number(process.env.VAGAS_PESADAS) || 2), FILA_PESADAS_MAX = 80, ESPERA_PESADAS_MS = 45000;
const vagasPesadas = { ativas: 0, fila: [] };
function vagaPesada(res) {
  return new Promise((ok) => {
    const entrar = () => { vagasPesadas.ativas++; let solta = false; const soltar = () => { if (solta) return; solta = true; vagasPesadas.ativas--; chamarProxima(); }; res.once("close", soltar); res.once("finish", () => setImmediate(soltar)); ok(true); };
    if (vagasPesadas.ativas < VAGAS_PESADAS) return entrar();
    if (vagasPesadas.fila.length >= FILA_PESADAS_MAX) return ok(false);
    const item = { entrar, res, t: setTimeout(() => { const i = vagasPesadas.fila.indexOf(item); if (i >= 0) vagasPesadas.fila.splice(i, 1); ok(false); }, ESPERA_PESADAS_MS) };
    res.once("close", () => { const i = vagasPesadas.fila.indexOf(item); if (i >= 0) { vagasPesadas.fila.splice(i, 1); clearTimeout(item.t); } });
    vagasPesadas.fila.push(item);
  });
}
function chamarProxima() { while (vagasPesadas.ativas < VAGAS_PESADAS && vagasPesadas.fila.length) { const it = vagasPesadas.fila.shift(); clearTimeout(it.t); if (it.res.destroyed) continue; it.entrar(); } }
const server = http.createServer((req, res) => {
  cabecalhosDeSeguranca(req, res);
  let url;
  try {
    url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  } catch {
    res.writeHead(400); res.end("URL inválida"); return;
  }
  if (url.pathname.startsWith("/api/") || url.pathname === "/auth/callback") {
    memEmVoo.add(url.pathname); const t0 = Date.now(); res.on("close", () => { memEmVoo.delete(url.pathname); memRecentes.push(`${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - t0}ms`); if (memRecentes.length > 14) memRecentes.shift(); });
    const rodar = () => handleApi(req, res, url.pathname === "/auth/callback" ? "/api/entrega-online/callback" : url.pathname).catch((e) => {
      console.error("Erro inesperado:", e);
      sendJson(res, 500, { error: "erro interno" });
    });
    if (req.method === "GET" && ROTAS_PESADAS.has(url.pathname)) vagaPesada(res).then((ok) => { if (ok) rodar(); else { res.setHeader("Retry-After", "3"); sendJson(res, 503, { error: "servidor ocupado, tente de novo em instantes" }); } });
    else rodar();
    return;
  }
  if (url.pathname.startsWith("/videos/")) { require("./videos-servidor.js").servirVideo(req, res, url.pathname, PUBLIC_DIR); return; }
  serveStatic(req, res, url.pathname);
});

server.requestTimeout = 300000; // um envio lento (ou um cliente que "pinga" bytes) não segura a conexão pra sempre; 5 min é o teto do envio de anexo, as demais rotas têm 180 s (handleApi)
server.headersTimeout = 30000;
if (!APP_PASSWORD) {
  console.error(SEM_SENHA_ABERTO
    ? "AVISO DE SEGURANÇA: APP_PASSWORD não configurada — o painel está ABERTO (todo mundo é administrador). Só use assim em teste local."
    : "ERRO DE CONFIGURAÇÃO: APP_PASSWORD não configurada em produção — o servidor está FECHADO (ninguém consegue entrar) até você definir a variável no Render.");
}
server.listen(PORT, () => {
  console.log(`SC9 Control rodando na porta ${PORT} | storage: ${usingSupabase ? "Supabase" : "arquivo local"} | senha: ${APP_PASSWORD ? "ativada" : "DESATIVADA"}`);
});

// na subida: já carrega os dias guardados na memória (NADA é apagado sozinho — quem apaga é o administrador, depois de exportar)
saidaDiasCarregar().then(async (l) => { for (const d of l) await saidaCarregar(d); }).catch(() => {});
// aquece o Recebimento do mês corrente (e os 10 dias antes, que o painel também olha) sem segurar a subida; qualquer erro é ignorado e a tela lê de novo na hora
setTimeout(async () => {
  try { const hoje = diaSP(); await expEmLotes(Exp.diasEntre(Exp.addDias(hoje.slice(0, 8) + "01", -RECEB_DIAS_ENTREGA), hoje), 4, (d) => recebCarregar(d).catch(() => null)); }
  catch { /* sem aquecer: tudo continua funcionando, só a 1ª consulta do painel é mais lenta */ }
}, 0).unref();

module.exports = server;

