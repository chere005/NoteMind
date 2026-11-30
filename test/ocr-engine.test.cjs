// The ONNX Runtime side of NoteMind's OCR (src/ocr/engine.ts, src/ocr/worker.ts)
// with a fake runtime: verified models, lazy recognisers, the memory it frees,
// and the worker's choice of onnxruntime-node with the wasm fallback.
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto'),{buildSync}=require('esbuild');
const {makePNG}=require('./helpers/ocr-png-fixture.cjs');
const compile=entry=>buildSync({entryPoints:[entry],bundle:true,platform:'node',format:'cjs',write:false,external:['onnxruntime-web','onnxruntime-node']}).outputFiles[0].text;
const engineCode=compile('src/ocr/engine.ts'),pipelineCode=compile('src/ocr/pipeline.ts'),workerCode=compile('src/ocr/worker.ts');
const realModels=path.resolve(__dirname,'../src/helpers/text-ocr/models');
const wire=n=>{const bytes=[];do{const part=n%128;n=Math.floor(n/128);bytes.push(part|(n?128:0))}while(n);return Buffer.from(bytes)},field=(n,value)=>{value=Buffer.from(value);return Buffer.concat([wire(n*8+2),wire(value.length),value])},model=alphabet=>field(14,Buffer.concat([field(1,'character'),field(2,alphabet)]));
const load=(code,extra={})=>{const module={exports:{}};vm.runInNewContext(code,{module,exports:module.exports,require:extra.require||require,Buffer,URL,TextDecoder,TextEncoder,Float32Array,Uint8Array,Uint8ClampedArray,Int32Array,ArrayBuffer,DataView,performance,console,setImmediate});return module.exports;};
const plain=value=>JSON.parse(JSON.stringify(value)),deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return{promise,resolve,reject}};

// Disposable fake models: a tiny detector and two recognisers whose metadata carries an alphabet.
function fakeModels({japanese=true}={}){
 const folder=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-ocr-engine-')),bytes={det:Buffer.from([8,1]),rec:model('A\nB'),recMulti:model('あ\nい')},files={det:'det.onnx',rec:'en.onnx',recMulti:'multi.onnx'};
 const models={};for(const name of Object.keys(bytes)){if(name==='recMulti'&&!japanese)continue;fs.writeFileSync(path.join(folder,files[name]),bytes[name]);}
 for(const name of Object.keys(bytes))models[name]={file:files[name],bytes:bytes[name].length,sha256:createHash('sha256').update(bytes[name]).digest('hex')};
 return{folder,bytes,models};
}
// A fake ORT: the detector marks `boxes` rows; recognisers emit one known character per row.
function fakeOrt(kinds,{boxes=0,holdCreate,failCreate}={}){
 const creates=[],runs=[],options=[],modelBytes=[],inputs=[],outputs=[],released=[];
 class Tensor{constructor(type,data,dims){assert.equal(type,'float32');this.data=data;this.dims=dims;this.location='cpu';inputs.push(data)}}
 const ort={env:{},Tensor,InferenceSession:{create:async(bytes,settings)=>{const kind=Object.keys(kinds).find(key=>Buffer.from(bytes).equals(kinds[key]));assert.ok(kind,'a known model');modelBytes.push(bytes);options.push(settings);creates.push(kind);await holdCreate?.(kind);if(failCreate?.(kind))throw Error('model create failed');
  return{inputNames:['in-'+kind],outputNames:['out-'+kind],release:async()=>{released.push(kind)},run:async feeds=>{assert.deepEqual(Object.keys(feeds),['in-'+kind]);runs.push(kind);const input=feeds['in-'+kind];let data,dims;
   if(kind==='det'){const[, ,h,w]=input.dims;data=new Float32Array(h*w);for(let b=0;b<boxes;b++)for(let y=5+b*15;y<9+b*15;y++)for(let x=4;x<w-4;x++)data[y*w+x]=1;dims=[1,1,h,w];}
   else{const steps=4,classes=4;data=new Float32Array(steps*classes);data[1]=1;data[4]=1;data[8]=1;data[12]=1;dims=[1,steps,classes];}
   outputs.push(data);return{['out-'+kind]:{data,dims}};}};}}};
 return{ort,creates,runs,options,modelBytes,inputs,outputs,released};
}
const image=()=>({width:32,height:32,data:new Uint8Array(32*32*4).fill(255)});
const config=(core,models)=>({...core.OCR_CONFIG,models,det:{...core.OCR_CONFIG.det,minSide:32,maxSide:32}});
const core=load(compile('src/ocr/ppocr-core.ts'));

test('models are verified by size and sha256 before a session is made from them',async()=>{
 const m=fakeModels(),f=fakeOrt(m.bytes),{loadEngine}=load(engineCode);
 await assert.rejects(loadEngine(f.ort,m.folder,{runtime:'native',config:{...core.OCR_CONFIG,models:{...m.models,det:{...m.models.det,sha256:'0'.repeat(64)}}}}),/failed verification/);
 assert.deepEqual(f.creates,[]);
 const engine=await loadEngine(f.ort,m.folder,{runtime:'native',threads:3,config:config(core,m.models)});
 assert.deepEqual(f.creates,['det']);assert.equal(engine.runtime,'native');assert.equal(engine.japanese,true);
 assert.deepEqual(plain(f.options[0]),{executionProviders:['cpu'],graphOptimizationLevel:'all',executionMode:'sequential',intraOpNumThreads:3,interOpNumThreads:1,enableCpuMemArena:false,enableMemPattern:false});
 assert.ok(f.modelBytes.every(bytes=>bytes.byteLength===0),'model file bytes are freed once the session holds the model');
});

test('the wasm fallback uses the same models with its own thread and file settings',async()=>{
 const m=fakeModels(),f=fakeOrt(m.bytes),{loadEngine}=load(engineCode);
 await loadEngine(f.ort,m.folder,{runtime:'wasm',threads:2,wasmFolder:'/owned/ort',config:config(core,m.models)});
 assert.equal(f.ort.env.wasm.numThreads,2);assert.equal(f.ort.env.wasm.wasmPaths.wasm,require('node:url').pathToFileURL('/owned/ort/ort-wasm-simd-threaded.wasm').href);// file:///owned/... (Windows adds the current drive)
 assert.deepEqual(plain(f.options[0]),{executionProviders:['wasm'],graphOptimizationLevel:'all'});
});

test('a picture without text loads no recogniser; English-only never loads the multilingual one',async()=>{
 const m=fakeModels(),{loadEngine}=load(engineCode),{readPicture}=load(pipelineCode,{require:name=>name==='./engine'?{}:require(name)});
 const empty=fakeOrt(m.bytes),engine=await loadEngine(empty.ort,m.folder,{runtime:'native',config:config(core,m.models)});
 for(let i=0;i<3;i++)assert.equal((await readPicture(engine,image(),{config:config(core,m.models)})).lines.length,0);
 assert.deepEqual(empty.creates,['det']);assert.deepEqual(empty.runs,['det','det','det']);
 const two=fakeOrt(m.bytes,{boxes:2}),english=await loadEngine(two.ort,m.folder,{runtime:'native',config:config(core,m.models)});
 const read=await readPicture(english,image(),{japanese:false,config:config(core,m.models)});
 assert.equal(read.lines.length,2);assert.deepEqual(two.creates,['det','rec']);assert.ok(!two.runs.includes('recMulti'));
 const both=fakeOrt(m.bytes,{boxes:2}),auto=await loadEngine(both.ort,m.folder,{runtime:'native',config:config(core,m.models)});
 await readPicture(auto,image(),{config:config(core,m.models)});assert.deepEqual(both.creates,['det','rec','recMulti']);
});

test('concurrent first uses share one recogniser session; a failed load is retried, not cached',async()=>{
 const m=fakeModels(),entered=deferred(),gate=deferred();let fail=true;
 const f=fakeOrt(m.bytes,{holdCreate:kind=>{if(kind==='rec'){entered.resolve();return gate.promise}},failCreate:kind=>kind==='recMulti'&&fail&&!(fail=false)}),{loadEngine}=load(engineCode);
 const engine=await loadEngine(f.ort,m.folder,{runtime:'native',config:config(core,m.models)}),a=engine.alphabets.rec(),b=engine.alphabets.rec();
 await entered.promise;gate.resolve();const[x,y]=await Promise.all([a,b]);assert.equal(x,y);assert.deepEqual([...x],['','A','B',' ']);
 assert.equal(f.creates.filter(kind=>kind==='rec').length,1);
 await assert.rejects(engine.alphabets.recMulti(),/model create failed/);assert.deepEqual([...await engine.alphabets.recMulti()],['','あ','い',' ']);
 await engine.dispose();assert.deepEqual(f.released.sort(),['det','rec','recMulti']);
});

test('every tensor the read builds or receives is freed after use; the caller keeps its pixels',async()=>{
 const m=fakeModels(),f=fakeOrt(m.bytes,{boxes:2}),{loadEngine}=load(engineCode),{readPicture}=load(pipelineCode,{require:name=>name==='./engine'?{}:require(name)});
 const engine=await loadEngine(f.ort,m.folder,{runtime:'native',config:config(core,m.models)}),picture=image();
 for(let n=0;n<20;n++){const read=await readPicture(engine,picture,{config:config(core,m.models)});assert.equal(read.lines.length,2);}
 assert.ok(f.inputs.length>=20*5);assert.ok(f.inputs.every(data=>data.byteLength===0),'inputs freed');assert.ok(f.outputs.every(data=>data.byteLength===0),'outputs freed');
 assert.equal(picture.data.byteLength,32*32*4);assert.ok(picture.data.every(v=>v===255));
});

// The worker with fake runtimes, the real bundled models and a real PNG.
function worker({nativeFails=false,runtime,createRequire:realRequire}={}){
 const replies=[],used=[];let receive;
 const fakeRuntime=name=>{const kinds={};for(const kind of['det','rec','recMulti'])kinds[kind]=fs.readFileSync(path.join(realModels,core.OCR_CONFIG.models[kind].file));const f=fakeOrt(kinds);const create=f.ort.InferenceSession.create;f.ort.InferenceSession.create=async(bytes,settings)=>{used.push(name);return create(bytes,settings)};return f.ort;};
 const native=fakeRuntime('native'),web=fakeRuntime('wasm');
 const parentPort={on(_event,fn){receive=fn},postMessage(packet){replies.push(packet)}};
 const fakeRequire=name=>name==='node:worker_threads'?{...require(name),parentPort,workerData:{folder:path.dirname(realModels),threads:2,...(runtime?{runtime}:{})}}
  :name==='node:module'?{...require(name),createRequire:()=>realRequire||(id=>{assert.equal(id,'onnxruntime-node');if(nativeFails)throw Error('dlopen failed: needs macOS 14');return native})}
  :name==='onnxruntime-web'?web:require(name);
 load(workerCode,{require:fakeRequire});
 return{replies,used,send:job=>receive(job)};
}

test('the worker reads with onnxruntime-node, and with the wasm runtime only when the native binding cannot load',{timeout:60000},async()=>{
 const png=makePNG({width:8,height:8}).bytes;
 for(const [options,want] of [[{},'native'],[{nativeFails:true},'wasm'],[{runtime:'wasm'},'wasm']]){
  const w=worker(options);await w.send({id:1,bytes:Uint8Array.from(png),japanese:false});
  assert.equal(w.replies[0].error,undefined,JSON.stringify(options));assert.equal(w.replies[0].timing.runtime,want);assert.equal(w.replies[0].timing.config,core.OCR_CONFIG.version);assert.equal(w.replies[0].japanese,true);assert.ok(w.used.every(name=>name===want));
 }
 const strict=worker({nativeFails:true,runtime:'native'});await strict.send({id:2,bytes:Uint8Array.from(png)});assert.match(strict.replies[0].error,/macOS 14/);
});

test('the worker retires an owned PNG and its decoder scratch before asking for model admission',{timeout:60000},async()=>{
 const w=worker(),source=Uint8Array.from(makePNG({width:1,height:1}).bytes),pending=w.send({id:71,bytes:source,ownedPNG:true,phaseAdmission:true,japanese:false});
 for(let i=0;i<50&&!w.replies.length;i++)await new Promise(setImmediate);
 assert.equal(w.replies[0].phase,'decoded');assert.equal(w.replies[0].encodedReleased,true);assert.equal(source.byteLength,0);assert.deepEqual(w.used,[]);
 await w.send({id:71,admit:true});await pending;assert.deepEqual(w.used,['native']);assert.deepEqual(Array.from(w.replies.at(-1).lines),[]);assert.equal(w.replies.at(-1).encodedReleased,true);assert.equal(w.replies.at(-1).error,undefined);
});

test('a session whose create() settles after dispose() is released, not kept',async()=>{
 const m=fakeModels(),entered=deferred(),gate=deferred();
 const f=fakeOrt(m.bytes,{holdCreate:kind=>{if(kind==='rec'){entered.resolve();return gate.promise}}}),{loadEngine}=load(engineCode);
 const engine=await loadEngine(f.ort,m.folder,{runtime:'native',config:config(core,m.models)}),pending=engine.alphabets.rec();
 await entered.promise;await engine.dispose();assert.deepEqual(f.released,['det']);
 gate.resolve();await assert.rejects(pending,/released/);assert.deepEqual(f.released.sort(),['det','rec']);
});

test('the fallback reports why the native binding did not load; a real dlopen failure is a catchable require error',{timeout:60000},async()=>{
 const png=makePNG({width:8,height:8}).bytes,w=worker({nativeFails:true});await w.send({id:3,bytes:Uint8Array.from(png),japanese:false});
 assert.equal(w.replies[0].timing.runtime,'wasm');assert.match(w.replies[0].timing.nativeError,/macOS 14/);
 const ok=worker();await ok.send({id:4,bytes:Uint8Array.from(png),japanese:false});assert.equal(ok.replies[0].timing.nativeError,undefined);
 // A package whose binding is not a loadable library, as dyld refuses a binary built for a newer macOS.
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-bad-binding-')),pkg=path.join(dir,'node_modules/onnxruntime-node');
 try{fs.mkdirSync(pkg,{recursive:true});fs.writeFileSync(path.join(pkg,'package.json'),'{"name":"onnxruntime-node","main":"index.js"}');fs.writeFileSync(path.join(pkg,'index.js'),"module.exports=require('./binding.node')");fs.writeFileSync(path.join(pkg,'binding.node'),Buffer.alloc(64,7));
  const real=worker({createRequire:require('node:module').createRequire(path.join(dir,'worker.mjs'))});await real.send({id:5,bytes:Uint8Array.from(png),japanese:false});
  assert.equal(real.replies[0].error,undefined);assert.equal(real.replies[0].timing.runtime,'wasm');assert.ok(real.replies[0].timing.nativeError.length>0);assert.doesNotMatch(real.replies[0].timing.nativeError,/Cannot find module/);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
