const {test}=require('node:test'),assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{EventEmitter}=require('node:events'),{DocumentAssetSessions}=require('../src/document/document-asset-sessions.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve)),sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const busy=()=>Object.assign(Error('Archive raw asset capacity is busy. The current document remains open.'),{code:'ARCHIVE_RAW_BUSY'});
function fixture(options={},{failRelease=0}={}){
 const owner=Object.assign(new EventEmitter(),{isDestroyed:()=>false}),descriptor={rawAssetToken:randomUUID(),bytes:300,chars:400,epoch:1},state={released:0,failRelease};
 const raw={async preflightRawAssets(){return{run:fn=>fn(),release:async()=>{if(state.failRelease>0){state.failRelease--;throw Error('release failed')}state.released++}}},async readRawAsset(){return new Uint8Array(0)},async releaseRawAssets(){}};
 const server=new DocumentAssetSessions({raw,...options}),load=()=>server.load(owner,async()=>({id:'doc',text:'x',assets:{'assets/a.jpg':descriptor}}));
 return{owner,raw,server,load,state};
}
test('a reader left behind by an earlier import is reaped so the next admission cannot wait for its 5 minute idle timer',async t=>{
 const f=fixture({staleReaderMs:40,pollMs:10,admissionMs:5000});t.after(()=>f.server.dispose());
 const first=await f.load();assert.ok(first.__notemindAssetTokens.transfer,'a reader owns the output');
 const started=Date.now(),second=await f.load();assert.ok(Date.now()-started<2000);assert.ok(second.__notemindAssetTokens.transfer);
});
test('a reader whose cleanup failed stays retryable but no longer blocks admission',async t=>{
 const f=fixture({admissionMs:2000},{failRelease:1});t.after(()=>f.server.dispose().catch(()=>{}));
 const first=await f.load();await assert.rejects(f.server.releaseRead(f.owner,first.__notemindAssetTokens.transfer),/release failed/);
 assert.equal(f.server.readers.size,1);const second=await f.load();assert.ok(second.__notemindAssetTokens.transfer);
});
test('admission never waits forever: it times out with a clear message and honours cancellation',async t=>{
 const f=fixture({admissionMs:60,pollMs:10,staleReaderMs:1e9});t.after(()=>f.server.dispose());
 let finish;const blocker=f.server.load(f.owner,()=>new Promise(resolve=>finish=resolve));await tick();
 await assert.rejects(f.load(),error=>error.code==='DOCUMENT_WAIT_TIMEOUT'&&/Try again shortly/.test(error.message));
 const controller=new AbortController(),waiting=f.server.load(f.owner,async()=>({id:'x',text:'',assets:{}}),{signal:controller.signal});await tick();controller.abort();await assert.rejects(waiting,{name:'AbortError'});
 finish({id:'doc',text:'',assets:{}});await blocker;assert.equal(f.server.waiters.length,0);
});
test('adoption waits for raw capacity instead of failing busy, and gives up with the busy error after the bound',async t=>{
 const f=fixture({busyWaitMs:2000,pollMs:10});t.after(()=>f.server.dispose());let attempts=0;const working=()=>{};
 f.raw.acquireScopedRawWorking=async()=>{if(++attempts<3)throw busy();return working};
 const pending=f.server.acquireAdoptWorking(f.owner,f.raw,10,()=>{});await tick();assert.equal(attempts,1);f.server.notify();await sleep(5);f.server.notify();assert.equal(await pending,working);assert.equal(attempts,3);
 const g=fixture({busyWaitMs:40,pollMs:10});t.after(()=>g.server.dispose());g.raw.acquireScopedRawWorking=async()=>{throw busy()};
 await assert.rejects(g.server.acquireAdoptWorking(g.owner,g.raw,10,()=>{}),{code:'ARCHIVE_RAW_BUSY'});
});
test('a transient image-cache overflow while packing output waits for room before degrading to the saved-but-unloaded notice',async t=>{
 const f=fixture({busyWaitMs:2000,pollMs:10});t.after(()=>f.server.dispose());let calls=0;const value={kind:'document'};
 f.server.pack=()=>{if(++calls<3)throw Object.assign(Error('Document images are busy. Try again shortly.'),{code:'DOCUMENT_ASSETS_BUSY'});return value};
 const pending=f.server.packWhenRoom(f.owner,{},null);await tick();f.server.notify();await sleep(5);f.server.notify();assert.equal(await pending,value);
 const g=fixture({busyWaitMs:30,pollMs:10});t.after(()=>g.server.dispose());g.server.pack=()=>{throw Object.assign(Error('Document images are busy. Try again shortly.'),{code:'DOCUMENT_ASSETS_BUSY'})};
 await assert.rejects(g.server.packWhenRoom(g.owner,{},null),{code:'DOCUMENT_ASSETS_BUSY'});
});

test('a draft never admits an unrelated document, a write or a PDF needing new inputs',async t=>{
 const {server,owner}=fixture();
 t.after(()=>server.dispose());
 const path='/fixture/field-notes.nm';
 const packet={version:1,operation:'draft',document:{path,text:'notes',dirty:false},assets:{},added:{},args:[]};
 const pdf={...packet,operation:'exportDocument',args:['pdf',{}]};
 const cases=[
  [packet,{...pdf,document:{...pdf.document,path:'/fixture/other.nm'}}],
  [packet,{...pdf,operation:'save'}],
  [packet,{...pdf,args:['docx',{}]}],
  [packet,{...pdf,assets:{'assets/photo.png':randomUUID()}}],
  [{...packet,document:{...packet.document,dirty:true}},pdf],
 ];
 for(const [draft,next] of cases){
  let finish,entered;
  const busy=new Promise(resolve=>finish=resolve),started=new Promise(resolve=>entered=resolve);
  const pending=server.run(owner,draft,async()=>{entered();await busy;return 'draft';});
  await started;
  const request=server.run(owner,next,async()=>null);
  try{await tick();assert.equal(server.waiters.length,1);}
  finally{finish();await Promise.all([pending,request]);}
 }
});
