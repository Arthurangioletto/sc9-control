const fs=require('fs'),path=require('path'),assert=require('assert/strict'),crypto=require('crypto');
const root=path.resolve(__dirname,'..'),dir=fs.mkdtempSync(path.join(require('os').tmpdir(),'sc9-integration-'));fs.mkdirSync(dir,{recursive:true});for(const file of ['stock-position.js','stock-import.js','inventory-integrity.js','server.js','index.html','bundle.js','navigation.js','navigation.css','lot-filters.js','lot-records.js','expiry-panel.js','operation-overview.js','operation-flow.js','operation-shipping.js','operation-handoff.js','operation-transfers.js','inventory-presentation.js','operation-live.js','ui-workspaces.js','operation-productivity.js','expedicao-vinculo.js','fechamento-dia.js','transportadoras.js','volume-padrao.js'])fs.copyFileSync(path.join(root,file),path.join(dir,file));
delete process.env.SUPABASE_URL;delete process.env.SUPABASE_SERVICE_KEY;process.env.PORT='0';process.env.APP_PASSWORD='audit-'+crypto.randomUUID();process.env.SESSION_SECRET=crypto.randomBytes(32).toString('hex');process.env.NODE_ENV='test';
const password=process.env.APP_PASSWORD,server=require(path.join(dir,'server.js')),tests=[];let base,admin,operator;
async function req(url,{body,cookie,header=true,method}={}){const headers={};if(body!==undefined){headers['Content-Type']='application/json';if(header)headers['X-Sc9-App']='1';}if(cookie)headers.Cookie=cookie;const r=await fetch(base+url,{method:method||(body!==undefined?'POST':'GET'),headers,body:body!==undefined?JSON.stringify(body):undefined});const text=await r.text();let data;try{data=JSON.parse(text);}catch{data=text;}return{etag:r.headers.get('etag'),encoding:r.headers.get('content-encoding'),length:r.headers.get('content-length'),status:r.status,data,cookie:r.headers.get('set-cookie')?.split(';')[0],type:r.headers.get('content-type')};}
async function check(name,fn){try{const detail=await fn();tests.push({name,ok:true,detail});}catch(e){tests.push({name,ok:false,error:e.message});}}
(async()=>{if(!server.listening)await new Promise(resolve=>server.once('listening',resolve));base='http://127.0.0.1:'+server.address().port;
await check('APIs protegidas sem sessão',async()=>{for(const p of ['/api/load','/api/usuarios','/api/cadastro-achados','/api/cadastro-lembretes','/api/controle','/api/dashboard'])assert.equal((await req(p)).status,401);});
await check('Cabeçalho contra CSRF e login',async()=>{assert.equal((await req('/api/login',{body:{password},header:false})).status,403);const r=await req('/api/login',{body:{password}});assert.equal(r.status,200);assert(r.cookie);admin=r.cookie;});
await check('Arquivos do front e MIME',async()=>{for(const p of ['inventory-integrity.js','navigation.js','lot-filters.js','lot-records.js','expiry-panel.js','operation-overview.js','operation-flow.js','operation-shipping.js','operation-handoff.js','operation-transfers.js','inventory-presentation.js','operation-live.js','ui-workspaces.js','operation-productivity.js','bundle.js']){const r=await req('/'+p);assert.equal(r.status,200);assert.match(r.type,/javascript/);}assert.match((await req('/navigation.css')).type,/text\/css/);assert.doesNotMatch(String((await req('/server.js')).data),/const APP_PASSWORD/);});
const now=new Date().toISOString();const payload={orders:[{pedido:'00001234',armazem:'Cambuci',nome:'Cliente fictício',cliente:'TESTE',qt:5,status:'Pendente',dt:now,nf:'NF123',separador:'Equipe',conferente:'Equipe'}],items:[{pedido:'00001234',produto:'P1',lote:'L1',qt:5,armazem:'Cambuci'}],itemNames:[['P1','Produto de teste']],warehousesPresent:['Cambuci'],cutoff:now.slice(0,10),saldoPorLote:[['L1',{saldo01:5,saldo02:3}]]};
await check('Snapshot salva/carrega sem perder campos',async()=>{assert.equal((await req('/api/save',{cookie:admin,body:payload})).status,200);const r=await req('/api/load',{cookie:admin});assert.equal(r.status,200);assert.deepEqual(r.data.items,payload.items);});
await check('Snapshot SC9 revalida sem retransmitir e atualiza depois de salvar',async()=>{const first=await req('/api/load',{cookie:admin});assert(first.etag);const headers={Cookie:admin,'If-None-Match':first.etag};assert.equal((await fetch(base+'/api/load',{headers})).status,304);const changed={...payload,itemNames:[['P1','Descrição nova para teste']]};assert.equal((await req('/api/save',{cookie:admin,body:changed})).status,200);const response=await fetch(base+'/api/load',{headers});assert.equal(response.status,200);assert.notEqual(response.headers.get('etag'),first.etag);assert.deepEqual((await response.json()).itemNames,changed.itemNames);assert.equal((await fetch(base+'/api/load',{headers:{'If-None-Match':first.etag}})).status,401);});
await check('Pedido com zeros mantém o vínculo com itens/lotes',async()=>{const r=await req('/api/pedido-info?pedido=00001234',{cookie:admin});assert.equal(r.status,200);assert.equal(r.data.info.itens.length,1);assert.equal(r.data.info.itens[0].qt,5);});
await check('Índice padrão preserva itens e quantidades',async()=>{const standard={...payload,orders:payload.orders.map(o=>({...o,pedido:'1234'})),items:payload.items.map(i=>({...i,pedido:'1234'}))};assert.equal((await req('/api/save',{cookie:admin,body:standard})).status,200);const result=await req('/api/pedido-info?pedido=1234',{cookie:admin});assert.equal(result.data.info.itens.length,1);assert.equal(result.data.info.itens[0].qt,5);});
await check('Saída -> recebimento relaciona o mesmo pedido',async()=>{const r=await req('/api/saida/bipar',{cookie:admin,body:{pedido:'1234'}});assert.equal(r.status,200);assert.equal((await req('/api/saida/bipar',{cookie:admin,body:{pedido:'1234'}})).status,409);const rx=await req('/api/recebimento/bipar',{cookie:admin,body:{pedido:'1234'}});assert.equal(rx.status,200);assert.equal(rx.data.entry.pedido,'1234');return{desceu:rx.data.desceu};});
await check('Cadastro de usuário e autenticação por perfil',async()=>{const r=await req('/api/usuarios',{cookie:admin,body:{acao:'criar',usuario:'audit-control',nome:'Teste local',senha:'audit-local-123',perfis:['controle0201']}});assert.equal(r.status,200);const login=await req('/api/login',{body:{usuario:'audit-control',password:'audit-local-123'}});assert.equal(login.status,200);operator=login.cookie;assert.equal((await req('/api/load',{cookie:operator})).status,403);assert.equal((await req('/api/usuarios',{cookie:operator})).status,403);assert.equal((await req('/api/cadastro-achados',{cookie:operator})).status,403);});
await check('Operador apenas controle não acessa dashboard/pedidos',async()=>{assert.equal((await req('/api/dashboard',{cookie:operator})).status,403);});
await check('Operador apenas controle não consulta detalhes de pedidos',async()=>{assert.equal((await req('/api/pedido-info?pedido=1234',{cookie:operator})).status,403);});
await check('Controle registra e não desconfirma recebimento por cópia antiga',async()=>{const entry={id:'test-1',lote:'L1',qtdEnviada:3,qtdRecebida:null};assert.equal((await req('/api/controle',{cookie:operator,body:{upserts:[entry]}})).status,200);assert.equal((await req('/api/controle',{cookie:operator,body:{reset:true}})).status,403);await req('/api/controle',{cookie:admin,body:{upserts:[{...entry,qtdRecebida:3,status:'ok'}]}});await req('/api/controle',{cookie:admin,body:{upserts:[entry]}});assert.equal((await req('/api/controle',{cookie:admin})).data.entries[0].qtdRecebida,3);});
await check('Conferência física: patches de dois campos são preservados',async()=>{for(const fisicoPatch of [{'1|P1|1|2020-01-01':{fab:'2026-01-01'}},{'1|P1|1|2020-01-01':{anvisa:'TESTE'}}])assert.equal((await req('/api/cadastro-lembretes',{cookie:admin,body:{acao:'salvar',chave:'L1',tipo:'duplicado',fisicoPatch}})).status,200);const data=(await req('/api/cadastro-lembretes',{cookie:admin})).data;assert.deepEqual(data.lembretes[0].fisico['1|P1|1|2020-01-01'],{fab:'2026-01-01',anvisa:'TESTE'});});
await check('Achados de vencimento preservam o mesmo lote/produto em duas filiais',async()=>{const achados=['1','3'].map(filial=>({tipo:'vencimento',chave:'L1|P1',dados:{filial,armazem:'1',lote:'L1',produto:'P1',saldo:5,dtValidade:'2020-01-01'},saldoPorProduto:{P1:5}}));assert.equal((await req('/api/cadastro-achados',{cookie:admin,body:{acao:'sincronizar',achados}})).status,200);const result=(await req('/api/cadastro-achados',{cookie:admin})).data.achados;assert.equal(result.length,2);});
await check('Cache dos achados revalida, protege sessão e invalida após salvar',async()=>{const first=await req('/api/cadastro-achados',{cookie:admin});assert(first.etag);const headers={Cookie:admin,'If-None-Match':first.etag,'Accept-Encoding':'gzip'};const unchanged=await fetch(base+'/api/cadastro-achados',{headers});assert.equal(unchanged.status,304);assert.equal(await unchanged.text(),'');assert.equal((await fetch(base+'/api/cadastro-achados',{headers:{'If-None-Match':first.etag}})).status,401);assert.equal((await fetch(base+'/api/cadastro-achados',{headers:{Cookie:operator,'If-None-Match':first.etag}})).status,403);await req('/api/cadastro-achados',{cookie:admin,body:{acao:'sincronizar',achados:[{tipo:'duplicado',chave:'CACHE',dados:{lote:'CACHE',registros:[{filial:'1',armazem:'1',produto:'A',lote:'CACHE',saldo:2},{filial:'3',armazem:'59',produto:'B',lote:'CACHE',saldo:4}]},saldoPorProduto:{A:2,B:4}}]}});const changed=await fetch(base+'/api/cadastro-achados',{headers});assert.equal(changed.status,200);assert.notEqual(changed.headers.get('etag'),first.etag);const data=await changed.json();assert(data.achados.some(f=>f.chave==='CACHE'));assert.equal(changed.headers.get('content-encoding'),'gzip');const again=await req('/api/cadastro-achados',{cookie:admin});assert.deepEqual(again.data,data);assert.equal(again.etag,changed.headers.get('etag'));});
await check('Achados agrupados mantêm todos os armazéns após sincronização parcial',async()=>{const record=armazem=>({filial:'1',armazem,lote:'MIX',produto:'P'+armazem,saldo:5});const save=records=>req('/api/cadastro-achados',{cookie:admin,body:{acao:'sincronizar',achados:[{tipo:'duplicado',chave:'MIX',dados:{lote:'MIX',registros:records},saldoPorProduto:{P1:5,P2:5}}]}});await save([record('1'),record('2')]);await save([record('1')]);const rows=(await req('/api/cadastro-achados',{cookie:admin})).data.achados.find(a=>a.chave==='MIX').dados.registros;assert.equal(rows.length,2);});
await check('Permissões mantêm os perfis operacionais legítimos',async()=>{for(const profile of ['geral','saida','alteracoes','recebimento','despacho','cadastro']){const usuario='audit-'+profile;assert.equal((await req('/api/usuarios',{cookie:admin,body:{acao:'criar',usuario,nome:'Teste '+profile,senha:'audit-local-123',perfis:[profile]}})).status,200);const login=await req('/api/login',{body:{usuario,password:'audit-local-123'}});assert.equal(login.status,200);assert.equal((await req('/api/pedido-info?pedido=1234',{cookie:login.cookie})).status,profile==='cadastro'?403:200);assert.equal((await req('/api/dashboard',{cookie:login.cookie})).status,profile==='geral'?200:403);}});
await check('Notas antigas ambíguas não são copiadas para as filiais',async()=>{await req('/api/cadastro-lembretes',{cookie:admin,body:{acao:'salvar',tipo:'vencimento',chave:'L1|P1',nota:'Antiga',status:'resolvido'}});const notes=(await req('/api/cadastro-lembretes',{cookie:admin})).data.lembretes;const note=notes.find(n=>n.chave==='L1|P1');assert.equal(note.legacyUnscoped,true);assert.equal(note.status,'resolvido');assert.equal(notes.filter(n=>n.tipo==='vencimento'&&n.chave.startsWith('v2:')).length,0);});
await check('Notas específicas são independentes entre as filiais',async()=>{const findings=(await req('/api/cadastro-achados',{cookie:admin})).data.achados.filter(a=>a.tipo==='vencimento');for(const found of findings)await req('/api/cadastro-lembretes',{cookie:admin,body:{acao:'salvar',tipo:found.tipo,chave:found.chave,nota:'Filial '+found.dados.filial}});const notes=(await req('/api/cadastro-lembretes',{cookie:admin})).data.lembretes.filter(n=>n.tipo==='vencimento'&&n.chave.startsWith('v2:'));assert.equal(notes.length,2);assert.equal(new Set(notes.map(n=>n.nota)).size,2);});
await check('Saída e SB8 não permitem apagar todos os achados',async()=>{const usuario='audit-adriano';assert.equal((await req('/api/usuarios',{cookie:admin,body:{acao:'criar',usuario,nome:'Teste Saída e SB8',senha:'audit-local-123',perfis:['saida','cadastro']}})).status,200);const login=await req('/api/login',{body:{usuario,password:'audit-local-123'}});assert.equal(login.status,200);const cookie=login.cookie;const before=(await req('/api/cadastro-achados',{cookie}));assert.equal(before.status,200);assert.equal((await req('/api/cadastro-achados',{cookie,body:{acao:'apagarTudo'}})).status,403);assert.deepEqual((await req('/api/cadastro-achados',{cookie})).data,before.data);assert.equal((await req('/api/alteracao-separacao',{cookie,body:{acao:'confirmar',id:'test'}})).status,403);assert.equal((await req('/api/pedido-info?pedido=1234',{cookie})).status,200);});
await check('Completar filiais preserva revisões, gera backup e altera somente os pendentes',async()=>{
 const row=(lote,produto)=>({filial:'',armazem:'1',produto,lote,saldo:5,dtValidade:'2030-01-01',descricao:'Manter texto'});
 const pending={tipo:'duplicado',chave:'BRANCH_PENDING',dados:{lote:'BRANCH_PENDING',registros:[row('BRANCH_PENDING','BP')]}};
 const done={tipo:'duplicado',chave:'BRANCH_DONE',dados:{lote:'BRANCH_DONE',registros:[row('BRANCH_DONE','BD')]}};
 const negative={tipo:'saldoNegativo',chave:'BRANCH_NEG|BN',dados:{...row('BRANCH_NEG','BN'),saldo:-3}};
 assert.equal((await req('/api/cadastro-achados',{cookie:admin,body:{acao:'sincronizar',achados:[pending,done,negative]}})).status,200);
 await req('/api/cadastro-lembretes',{cookie:admin,body:{acao:'salvar',tipo:'duplicado',chave:'BRANCH_DONE',status:'resolvido',nota:'Já conferido',correto:'|BD|1|2030-01-01',fisicoPatch:{'|BD|1|2030-01-01':{anvisa:'123'}}}});
 const initial=(await req('/api/cadastro-achados',{cookie:admin})).data.achados;
 const negativeKey=initial.find(item=>item.dados?.lote==='BRANCH_NEG').chave;
 await req('/api/cadastro-lembretes',{cookie:admin,body:{acao:'salvar',tipo:'saldoNegativo',chave:negativeKey,cor:'vermelho'}});
 const body={acao:'completarFiliais',entries:[['BP','BRANCH_PENDING','01','1'],['BD','BRANCH_DONE','01','2'],['BN','BRANCH_NEG','01','3']],source:{name:'teste'}};
 const before=(await req('/api/cadastro-achados',{cookie:admin})).data.achados;
 const notesPath=path.join(dir,'data','cadastro-lembretes.json'),notesBefore=fs.readFileSync(notesPath,'utf8');
 const preview=await req('/api/cadastro-achados',{cookie:admin,body:{...body,preview:true}});
 assert.equal(preview.status,200);assert.equal(preview.data.updatedRows,1);
 assert.deepEqual((await req('/api/cadastro-achados',{cookie:admin})).data.achados,before);
 const operatorLogin=await req('/api/login',{body:{usuario:'audit-cadastro',password:'audit-local-123'}});
 assert.equal((await req('/api/cadastro-achados',{cookie:operatorLogin.cookie,body})).status,403);
 const result=await req('/api/cadastro-achados',{cookie:admin,body});
 assert.equal(result.status,200);assert.equal(result.data.updatedRows,1);assert(result.data.protectedFindings>=2);
 const after=(await req('/api/cadastro-achados',{cookie:admin})).data.achados;
 assert.equal(after.length,before.length);
 for(let i=0;i<before.length;i++){
  if(before[i].chave==='BRANCH_PENDING')assert.deepEqual(after[i],{...before[i],dados:{...before[i].dados,registros:before[i].dados.registros.map(r=>({...r,filial:'1'}))}});
  else assert.deepEqual(after[i],before[i]);
 }
 assert.equal(fs.readFileSync(notesPath,'utf8'),notesBefore);
 const backup=JSON.parse(fs.readFileSync(path.join(dir,'data',result.data.backup),'utf8'));assert.deepEqual(backup.achados,before);assert.equal(backup.source.name,'teste');
 const noOp=await req('/api/cadastro-achados',{cookie:admin,body});assert.equal(noOp.data.updatedRows,0);assert.equal(noOp.data.backup,undefined);
});

await check('Saldo atual: prévia, commit atômico, isolamento de histórico, backup e conflitos',async()=>{
 assert.equal((await req('/api/cadastro-saldos')).status,401);
 assert.equal((await req('/api/cadastro-saldos',{cookie:operator,body:{acao:'iniciar',mode:'present'}})).status,403);
 const initial=(await req('/api/cadastro-saldos',{cookie:admin})).data;assert.equal(initial.rows,null);
 const findings=(await req('/api/cadastro-achados',{cookie:admin})).data;
 const notesFile=path.join(dir,'data','cadastro-lembretes.json'),notes=fs.readFileSync(notesFile,'utf8');
 async function stage(saldo){
  const begin=await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'iniciar',mode:'present',name:'teste.xlsx'}});assert.equal(begin.status,200);const id=begin.data.id;
  const rows=[{filial:'01',armazem:'RJ',produto:'STOCK',lote:'STOCK-LOT',saldo,dtValidade:'2026-01-01'}];
  assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'lote',id,sequence:1,rows}})).status,400);
  assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'lote',id,sequence:0,rows}})).status,200);
  assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'aplicar',id}})).status,400);
  const preview=await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'prever',id}});assert.equal(preview.status,200);
  return id;
 }
 const id=await stage(12),stale=await stage(4);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin})).data.rows,null);
 const legacyAgain='cadastro-saldos-backup-'+crypto.randomUUID()+'.json';fs.writeFileSync(path.join(dir,'data',legacyAgain),JSON.stringify({position:(await req('/api/cadastro-saldos',{cookie:admin})).data,savedAt:new Date().toISOString()}));assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'preverRestauracao',backup:legacyAgain}})).data.legacy,true);
 const result=await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'aplicar',id}});assert.equal(result.status,200);assert(result.data.backup);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'aplicar',id:stale}})).status,400);
 const snapshot=(await req('/api/cadastro-saldos',{cookie:admin})).data;assert.equal(snapshot.rows.find(r=>r.produto==='STOCK').saldo,12);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'aplicar',id}})).status,409);
 const zero=await stage(0);const applied=await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'aplicar',id:zero}});assert.equal(applied.status,200);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin})).data.rows.find(r=>r.produto==='STOCK').saldo,0);
 assert.deepEqual((await req('/api/cadastro-achados',{cookie:admin})).data,findings);assert.equal(fs.readFileSync(notesFile,'utf8'),notes);
 const backup=JSON.parse(fs.readFileSync(path.join(dir,'data',applied.data.backup),'utf8'));assert.equal(backup.position.rows.find(r=>r.produto==='STOCK').saldo,12);
 assert.doesNotMatch(String((await req('/'+applied.data.backup,{cookie:admin})).data),/STOCK-LOT/);
});
await check('Importação SB8 exige perfil Cadastro e não amplia os demais acessos',async()=>{
 for(const usuario of ['audit-control','audit-geral','audit-saida','audit-recebimento','audit-despacho','audit-alteracoes']){
  const login=await req('/api/login',{body:{usuario,password:'audit-local-123'}});assert.equal(login.status,200);
  assert.equal((await req('/api/cadastro-saldos',{cookie:login.cookie})).status,403);
  assert.equal((await req('/api/cadastro-saldos',{cookie:login.cookie,body:{acao:'iniciar',mode:'present'}})).status,403);
 }
 for(const usuario of ['audit-cadastro','audit-adriano']){
  const login=await req('/api/login',{body:{usuario,password:'audit-local-123'}});assert.equal(login.status,200);
  assert.equal((await req('/api/cadastro-saldos',{cookie:login.cookie})).status,200);
  assert.equal((await req('/api/usuarios',{cookie:login.cookie})).status,403);
  assert.equal((await req('/api/cadastro-achados',{cookie:login.cookie,body:{acao:'apagarTudo'}})).status,403);
  assert.equal((await req('/api/cadastro-achados',{cookie:login.cookie,body:{acao:'completarFiliais',preview:true,entries:[]}})).status,403);
 }
});
await check('Cadastro e Saída com Cadastro importam SB8 com prévia, backup e isolamento por usuário',async()=>{
 const cookies=[];for(const usuario of ['audit-cadastro','audit-adriano'])cookies.push((await req('/api/login',{body:{usuario,password:'audit-local-123'}})).cookie);
 const findings=(await req('/api/cadastro-achados',{cookie:admin})).data,notesFile=path.join(dir,'data','cadastro-lembretes.json'),notes=fs.readFileSync(notesFile,'utf8');
 for(let index=0;index<cookies.length;index++){
  const cookie=cookies[index],other=cookies[1-index],produto='IMPORTADOR-'+index;
  const begin=await req('/api/cadastro-saldos',{cookie,body:{acao:'iniciar',mode:'present',name:'SB8-operador.xlsx'}});assert.equal(begin.status,200);const id=begin.data.id;
  for(const outsider of [other,admin])for(const acao of ['lote','prever','aplicar','cancelar'])assert.equal((await req('/api/cadastro-saldos',{cookie:outsider,body:{acao,id,sequence:0,rows:[{}]}})).status,409);
  assert.equal((await req('/api/cadastro-saldos',{cookie,body:{acao:'lote',id,sequence:0,rows:[{filial:'01',armazem:'RJ',produto,lote:'LOTE-'+index,saldo:2.125,dtValidade:'2027-01-01'}]}})).status,200);
  assert.equal((await req('/api/cadastro-saldos',{cookie,body:{acao:'aplicar',id}})).status,400);
  assert.equal((await req('/api/cadastro-saldos',{cookie,body:{acao:'prever',id}})).status,200);
  assert(!(await req('/api/cadastro-saldos',{cookie:other})).data.rows.some(row=>row.produto===produto));
  const applied=await req('/api/cadastro-saldos',{cookie,body:{acao:'aplicar',id}});assert.equal(applied.status,200);assert(applied.data.backup);assert(fs.existsSync(path.join(dir,'data',applied.data.backup)));
  assert.equal((await req('/api/cadastro-saldos',{cookie:other})).data.rows.find(row=>row.produto===produto).saldo,2.125);
 }
 assert.deepEqual((await req('/api/cadastro-achados',{cookie:admin})).data,findings);assert.equal(fs.readFileSync(notesFile,'utf8'),notes);
});
await check('SB8 bloqueia substituição total e preserva ausentes mesmo após atualização parcial',async()=>{
 for(const mode of ['complete','scopes',undefined])assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'iniciar',mode}})).status,400);
 const before=(await req('/api/cadastro-saldos',{cookie:admin})).data;
 const begin=await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'iniciar',mode:'present'}}),id=begin.data.id;
 await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'lote',id,sequence:0,rows:[{filial:'01',armazem:'RJ',produto:'NOVO',lote:'NOVO',saldo:1}]}});
 const preview=await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'prever',id}});assert.equal(preview.data.stats.zeroed,0);assert.equal(preview.data.stats.retained,before.rows.length);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'aplicar',id}})).status,200);
 const after=(await req('/api/cadastro-saldos',{cookie:admin})).data;for(const row of before.rows)assert.deepEqual(after.rows.find(r=>require(path.join(dir,'stock-position.js')).key(r)===require(path.join(dir,'stock-position.js')).key(row)),row);
});
await check('Restauração SB8 recupera backup exato, protege histórico e rejeita conflito ou acesso indevido',async()=>{
 const cadastro=(await req('/api/login',{body:{usuario:'audit-cadastro',password:'audit-local-123'}})).cookie;
 const findings=(await req('/api/cadastro-achados',{cookie:admin})).data,notes=fs.readFileSync(path.join(dir,'data','cadastro-lembretes.json'),'utf8');
 const list=await req('/api/cadastro-saldos/backups',{cookie:admin});assert.equal(list.status,200);assert(list.data.backups.length>0);
 assert.equal((await req('/api/cadastro-saldos/backups')).status,401);assert.equal((await req('/api/cadastro-saldos/backups',{cookie:cadastro})).status,403);
 const backup=list.data.backups.find(item=>JSON.parse(fs.readFileSync(path.join(dir,'data',item.name))).position?.rows?.some(r=>r.saldo>0)).name;
 assert.equal((await req('/api/cadastro-saldos',{cookie:cadastro,body:{acao:'preverRestauracao',backup}})).status,403);
 assert.equal((await req('/api/cadastro-saldos',{cookie:cadastro,body:{acao:'restaurar',backup}})).status,403);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'preverRestauracao',backup:'../usuarios-controle.json'}})).status,400);
 const preview=await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'preverRestauracao',backup}});assert.equal(preview.status,200);assert(preview.data.positive>0);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'restaurar',backup,version:'desatualizada'}})).status,400);
 const before=(await req('/api/cadastro-saldos',{cookie:admin})).data;
 const restored=await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'restaurar',backup,version:preview.data.version}});assert.equal(restored.status,200);
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir,'data',restored.data.backup))).position,before);
 assert.deepEqual((await req('/api/cadastro-saldos',{cookie:cadastro})).data.rows,JSON.parse(fs.readFileSync(path.join(dir,'data',backup))).position.rows);
 const legacy=list.data.backups.find(item=>JSON.parse(fs.readFileSync(path.join(dir,'data',item.name))).position===null).name;
 const legacyPreview=(await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'preverRestauracao',backup:legacy}})).data;assert.equal(legacyPreview.legacy,true);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'restaurar',backup:legacy,version:legacyPreview.version}})).status,200);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin})).data.rows,null);
 const start=(await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'iniciar',mode:'present'}})).data;
 await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'lote',id:start.id,sequence:0,rows:[{filial:'01',armazem:'RJ',produto:'APOS-RESTAURO',lote:'N',saldo:2}]}});
 const next=await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'prever',id:start.id}});assert(next.data.stats.retained>0);
 assert.equal((await req('/api/cadastro-saldos',{cookie:admin,body:{acao:'aplicar',id:start.id}})).status,200);
 assert.deepEqual((await req('/api/cadastro-achados',{cookie:admin})).data,findings);assert.equal(fs.readFileSync(path.join(dir,'data','cadastro-lembretes.json'),'utf8'),notes);
});
await check('Administrador pode apagar todos os achados',async()=>{assert.equal((await req('/api/cadastro-achados',{cookie:admin,body:{acao:'apagarTudo'}})).status,200);assert.deepEqual((await req('/api/cadastro-achados',{cookie:admin})).data.achados,[]);});
await check('Sessão é revogada ao desativar o operador',async()=>{assert.equal((await req('/api/usuarios',{cookie:admin,body:{acao:'desativar',usuario:'audit-control'}})).status,200);assert.equal((await req('/api/controle',{cookie:operator})).status,401);});
tests.forEach(result=>console.log((result.ok?'PASS ':'FAIL ')+result.name+(result.error?' '+result.error:'')));const failed=tests.filter(result=>!result.ok);await new Promise(resolve=>server.close(resolve));process.exit(failed.length?1:0);
})().catch(e=>{console.error(e);server.close();process.exit(1);});
