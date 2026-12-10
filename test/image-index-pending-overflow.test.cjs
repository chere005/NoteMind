const {test}=require('node:test'),assert=require('node:assert/strict'),{createHash}=require('node:crypto'),{createIndexer}=require('../src/ocr/index-images.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(maxPending){const reads=[];const index=createIndexer({storage:{},maxPending,activityMs:0,prepare:async doc=>({rows:Object.entries(doc.assets).map(([name,data])=>({name,hash:createHash('sha256').update(data).digest('hex'),source:{file:data},type:'image/png'})),cleanup:async()=>{}}),store:{ocrCache:async()=>({}),indexText:async()=>{}},documentIO:{convertImageFile:async data=>({data:Buffer.from(data,'base64')}),reader:{read:(bytes,options)=>new Promise((resolve,reject)=>{reads.push({resolve});options.signal.addEventListener('abort',()=>reject(Object.assign(Error('cancelled'),{name:'AbortError'})),{once:true})})}},send(){}});return{index,reads};}
const doc=id=>({id,assets:{'assets/a.png':'AAAA'}});
async function until(test){for(let i=0;i<200&&!test();i++)await tick();assert.ok(test());}
test('searches beyond the pending limit wait for a slot instead of failing',async()=>{
 const {index,reads}=setup(2),a=index(null,doc('A'),{background:true}),b=index(null,doc('B'),{background:true}),c=index(null,doc('C'),{background:true});
 let settled=false;c.then(()=>settled=true,()=>settled=true);await until(()=>reads.length===1);await tick();assert.equal(settled,false);
 reads[0].resolve({text:'one'});await a;await until(()=>reads.length===2);reads[1].resolve({text:'two'});await b;await until(()=>reads.length===3);reads[2].resolve({text:'three'});const result=await c;assert.deepEqual(result.errors,[]);assert.equal(result.count,1);
 await index.dispose();
});
test('a parked search can be cancelled and the latest request per document wins',async()=>{
 const {index,reads}=setup(1),a=index(null,doc('A'),{background:true}),controller=new AbortController(),b=index(null,doc('B'),{background:true,signal:controller.signal});controller.abort();await assert.rejects(b,{name:'AbortError'});
 const c1=index(null,doc('C'),{background:true}),c2=index(null,doc('C'),{background:true});assert.deepEqual(await c1,{count:0,errors:[],deferred:true});
 await until(()=>reads.length===1);reads[0].resolve({text:'x'});await a;await until(()=>reads.length===2);reads[1].resolve({text:'y'});assert.equal((await c2).count,1);await index.dispose();
});
test('a transient raw-capacity busy while reading one image is not reported as an image-search error',async()=>{
 const index=createIndexer({storage:{},activityMs:0,prepare:async doc=>({rows:Object.entries(doc.assets).map(([name,data])=>({name,hash:createHash('sha256').update(data).digest('hex'),source:{file:data},type:'image/png'})),cleanup:async()=>{}}),store:{ocrCache:async()=>({}),indexText:async()=>{}},documentIO:{convertImageFile:async()=>{throw Object.assign(Error('Archive raw asset capacity is busy. The current document remains open.'),{code:'ARCHIVE_RAW_BUSY'})},reader:{}},send(){}});
 const result=await index(null,doc('A'),{background:true});assert.deepEqual(result.errors,[]);await index.dispose();
});
