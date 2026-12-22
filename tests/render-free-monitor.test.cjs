const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
const match = source.match(/\/\/ BEGIN MONITOR CACHE\n([\s\S]*?)\/\/ END MONITOR CACHE/);
assert.ok(match);
const createMonitorCache = vm.runInNewContext(match[1] + '\ncreateMonitorCache', { Date, Map, Promise });
const defer = () => { let resolve, reject; const promise = new Promise((a,b)=>{resolve=a;reject=b;}); return {promise, resolve, reject}; };
test('monitor shares computation and expires without crossing warehouses', async () => {
  let count=0, now=0;
  const cache=createMonitorCache({now:()=>now,ttlMs:15000});
  const calc=()=>++count;
  const values=await Promise.all(Array.from({length:20},()=>cache.get('Cambuci',calc)));
  assert.deepEqual(values, Array(20).fill(1)); assert.equal(count,1);
  assert.equal(await cache.get('Tambore',calc),2);
  now=14999; assert.equal(await cache.get('Cambuci',calc),1);
  now=15000; assert.equal(await cache.get('Cambuci',calc),3);
});
test('invalidate during computation never repopulates obsolete cache',async()=>{
  const cache=createMonitorCache(), old=defer();
  const before=cache.get('Cambuci',()=>old.promise);
  cache.invalidate('Cambuci');
  const after=cache.get('Cambuci',()=>2);
  old.resolve(1);
  assert.equal(await before,1); assert.equal(await after,2);
  assert.equal(await cache.get('Cambuci',()=>3),2);
});
test('rejected computation is not cached',async()=>{
  const cache=createMonitorCache();
  await assert.rejects(cache.get('Cambuci',()=>{throw Error('502');}),/502/);
  assert.equal(await cache.get('Cambuci',()=>42),42);
});
function harness(){
  const pending=[], timers=new Map(), events={}; let seq=0;
  const banner={style:{display:'none'},textContent:'',setAttribute(){}};
  const document={hidden:false,createElement(){return banner},body:{prepend(){}},addEventListener(name,cb){events[name]=cb}};
  const fetch=()=>{const p=defer(); pending.push(p); return p.promise};
  const setTimeout=(cb,ms)=>{const id=++seq; timers.set(id,{cb,ms}); return id};
  const clearTimeout=id=>timers.delete(id);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','portal-status.js'),'utf8'),{document,fetch,setTimeout,clearTimeout,AbortSignal,Date});
  const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve()};
  const finish=async(r)=>{pending.at(-1).resolve(r); await flush()};
  const fire=()=>{const [id,t]=timers.entries().next().value; timers.delete(id); t.cb(); return t.ms};
  return {banner,document,events,pending,timers,finish,fire};
}
const ok=()=>({ok:true,status:200,json:async()=>({configured:true,connected:true,lidoEm:new Date().toISOString(),stale:false,tambore:{connected:false}})});
test('status pauses hidden tabs, single-flight, backoff, preserves time and recovers',async()=>{
  const h=harness();
  assert.equal(h.pending.length,1); assert.equal(h.timers.size,0);
  h.events.visibilitychange(); assert.equal(h.pending.length,1);
  await h.finish(ok()); assert.equal(h.timers.size,1);
  assert.match(h.banner.textContent,/Cambuci: coleta ativa/);
  h.document.hidden=true; h.events.visibilitychange(); assert.equal(h.timers.size,0);
  h.document.hidden=false; h.events.visibilitychange(); assert.equal(h.pending.length,2);
  await h.finish({ok:false,status:502}); assert.match(h.banner.textContent,/Último estado confirmado.*Cambuci: coleta ativa/);
  assert.equal(h.fire(),30000); await h.finish({ok:false,status:502});
  assert.equal(h.fire(),60000); await h.finish(ok());
  assert.match(h.banner.textContent,/^Portal/); assert.equal(h.fire(),60000);
  await h.finish({ok:false,status:401}); assert.equal(h.banner.style.display,'none');
});

