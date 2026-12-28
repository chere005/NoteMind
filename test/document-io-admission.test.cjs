const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {skipWithoutDirectorySync}=require('./helpers/directory-sync.cjs');
const {skipWithoutSymlinks}=require('./helpers/symlinks.cjs');
const source=fs.readFileSync(require.resolve('../src/document/document-io.cjs'),'utf8'),tick=()=>new Promise(resolve=>setImmediate(resolve)),deferred=()=>{let resolve;const promise=new Promise(yes=>resolve=yes);return{promise,resolve};};
function fixture({writeGate,writeStarted,prepareGate,stageGate,stageStarted,guard,renderGate,renderStarted,renderStep='print',pathKey,saveChoice,onWarning}={}){
 const handlers=new Map(),calls=[],app={on(){},getPath:()=>'/virtual-owned'},output={};let publicCreates=0,publicReads=0;
 class Window{
  constructor(){calls.push('window');this.webContents={executeJavaScript:()=>this.wait('decode'),printToPDF:async()=>{await this.wait('print');return Buffer.from('pdf')}};}
  async wait(step){if(step===renderStep){renderStarted?.resolve();await renderGate?.promise;}}
  loadFile(){return this.wait('load');}
  isDestroyed(){return!!this.destroyed;}
  destroy(){calls.push('destroy');this.destroyed=true;}
 }
 const fileSystem={writeFile:async file=>{calls.push('write:'+file);if(file.endsWith('.tmp')){writeStarted?.resolve();await writeGate?.promise;}},rename:async()=>{calls.push('committed');},unlink:async()=>{calls.push('unlink');}};
 const requireMock=name=>{
  if(name==='electron')return{app,BrowserWindow:Window,ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},dialog:{showSaveDialog:async()=>{calls.push('save-dialog');return saveChoice||{canceled:true};},showOpenDialog:async()=>{calls.push('open-dialog');return{canceled:true};},showMessageBox:async(_owner,options)=>{calls.push('warning:'+options.message);await onWarning?.(options);return{response:0};}},shell:{openPath:async()=>{calls.push('open-path');}}};
  if(name==='node:fs/promises')return fileSystem;
  if(name==='../main/path-key.cjs')return pathKey||{physicalPath:file=>file};
  if(name==='../main/guarded-write.cjs'){
   const target=guard||{fingerprintFile:async()=>null,replaceIfUnchanged:async(file,bytes,_expected,{beforeCommit}={})=>{beforeCommit?.();const temporary=file+'.fixture.tmp';await fileSystem.writeFile(temporary,bytes);await fileSystem.rename(temporary,file);await fileSystem.unlink(temporary);}};
   return {...target,fingerprintFile:async file=>{
    const expected=await target.fingerprintFile(file);
    if(prepareGate){calls.push('target-checked');await prepareGate.promise;}
    return expected;
   }};
  }
  if(name==='../ocr/ocr.cjs')return{TextReader:class{dispose(){return Promise.resolve();}},available:()=>true};
  if(name==='../main/documents.cjs')return{importWord(){},printHtml:()=>'<meta charset="utf-8">'};
  if(name==='./document-renderer.cjs')return{mime:()=>null,render(){},imageDimensions(){}};
  if(name==='./document-worker-bytes.cjs')return{executeBytes(){throw Error('Unexpected converter work');},withInput(){throw Error('Unexpected input work');},base64(){}};
  if(name==='./document-asset-sessions.cjs')return{isRawAsset:()=>false};
  if(name==='../archive/archive-codec.cjs')return{};
  if(name==='../print/print-file-leases.cjs')return{PrintFileLeases:class{open(){calls.push('print-stage');return Promise.resolve({token:'token',url:()=>''});}release(){return Promise.resolve();}dispose(){return Promise.resolve();}}};
  if(name==='../print/print-images.cjs')return{preparePrint:async doc=>doc};
  if(name==='../print/print-asset-files.cjs')return{withPrintFiles:async(_doc,run,options)=>{
   calls.push('file-stage');
   try{
    stageStarted?.resolve(options);await stageGate?.promise;
    return await run({file:'/virtual-owned/document.html',markup:'<body></body>',url:()=>''});
   }finally{calls.push('file-release');}
  }};
  if(name==='../pdf/pdf-options.cjs'||name==='../print/page-layout.js')return require(path.join(__dirname,'../src/document',name));
  if(name==='../ocr/ocr-public.cjs')return{PublicOCR:class{constructor(){publicCreates++;}begin(){return'created';}ready(){return'created';}read(_owner,request){publicReads++;request.data=null;return this.closed?Promise.reject(Object.assign(Error('Reading cancelled.'),{name:'AbortError'})):'created';}dispose(){this.closed=true;return Promise.resolve();}}};
  if(name==='../word/word-preview-ipc.cjs')return{registerWordPreviewIPC:()=>({dispose:()=>Promise.resolve()})};
  if(name==='../word/word-export-jobs.cjs')return{installWordShutdown(){}};
  if(name.startsWith('node:'))return require(name);
  if(name==='./left-out.cjs')return require('../src/document/left-out.cjs');
  throw Error('Unexpected dependency admission: '+name);
 };
 const context=vm.createContext({require:requireMock,module:output,exports:{},__dirname:path.resolve(__dirname,'../src'),Buffer,structuredClone,AbortController,setTimeout,clearTimeout,setInterval,clearInterval,console,Promise,performance});vm.runInContext(source,context);return{api:output.exports,handlers,calls,get publicCreates(){return publicCreates;},get publicReads(){return publicReads;}};
}
test('disposed document services reject export, print, import, preview and public OCR before external work',async()=>{
 const value=fixture();value.api.register(()=>null);await value.api.dispose();const doc={text:'',assets:{},meta:{}},owner={once(){},removeListener(){},isDestroyed:()=>false};
 await assert.rejects(value.api.exportDocument(doc,'pdf',{},owner),/closing/);await assert.rejects(value.api.printDocument(doc,{},owner),/closing/);await assert.rejects(value.api.exportFile(doc,'/virtual-owned/late.pdf'),/closing/);await assert.rejects(value.api.importFile('/virtual-owned/late.pdf'),/closing/);await assert.rejects(value.api.previewFile('/virtual-owned/late.pdf'),/closing/);await assert.rejects(value.handlers.get('document-import')({sender:owner},{}),/closing/);
 await assert.rejects(value.api.convertImage(Buffer.from('private'),'image/png'),/closing/);await assert.rejects(value.api.convertImageFile('/virtual-owned/late.png','image/png'),/closing/);await assert.rejects(value.api.convertIndexImageFile('/virtual-owned/late.png','image/png'),/closing/);assert.throws(()=>value.api.previewImages(doc,{}),/closing/);
 for(const name of ['ocr-begin','ocr-ready','ocr-read'])assert.throws(()=>value.handlers.get(name)({sender:owner},{}),/closing/);assert.equal(value.publicCreates,0);assert.deepEqual(value.calls,[]);
});
test('closing the owner or quitting stops a hung PDF renderer before releasing its files',async()=>{
 for(const renderStep of ['load','decode','print']){
  const owner=new(require('node:events').EventEmitter)(),renderGate=deferred(),renderStarted=deferred();
  const value=fixture({renderStep,renderGate,renderStarted,saveChoice:{canceled:false,filePath:'/virtual-owned/output.PDF'}});
  const pending=value.api.exportDocument({text:'',assets:{}},'pdf',{},owner),rejected=assert.rejects(pending,{name:'AbortError'});
  await renderStarted.promise;
  if(renderStep==='decode')void value.api.dispose();
  else owner.emit('destroyed');
  try{
   await tick();
   assert.deepEqual(value.calls.slice(-2),['destroy','file-release'],renderStep);
   await Promise.all([rejected,value.api.dispose()]);
   assert.equal(owner.listenerCount('destroyed'),0);
  }finally{renderGate.resolve();await Promise.allSettled([rejected,value.api.dispose()]);}
  assert.equal(value.calls.includes('committed'),false);
 }
});
test('a mismatched Save dialog extension cannot switch the requested export format',async()=>{
 for(const [format,filePath]of [['pdf','/virtual-owned/output.docx'],['docx','/virtual-owned/output.pdf']]){
  const value=fixture({saveChoice:{canceled:false,filePath}});
  await assert.rejects(value.api.exportDocument({text:'',assets:{}},format),error=>error.message.includes('.'+format));
  assert.deepEqual(value.calls,['save-dialog']);
  await value.api.dispose();
 }
});
test('PDF target inspection cannot start file-backed print staging after cancellation or final disposal',async()=>{
 const prepareGate=deferred(),value=fixture({prepareGate}),controller=new AbortController(),pending=value.api.exportFile({text:'',assets:{}},'/virtual-owned/cancelled.pdf',{signal:controller.signal}),rejected=assert.rejects(pending,/cancel|closing/);await tick();assert.deepEqual(value.calls,['target-checked']);controller.abort();const closing=value.api.dispose();prepareGate.resolve();await Promise.all([rejected,closing]);assert.equal(value.calls.includes('file-stage'),false);assert.equal(value.calls.some(call=>call.startsWith('write:')),false);
});
test('shutdown during background removal retires staged pictures without opening a print window',async()=>{
 const stageGate=deferred(),stageStarted=deferred(),value=fixture({stageGate,stageStarted});
 const pending=value.api.exportFile({text:'',assets:{}},'/virtual-owned/clean.pdf',{clean:true});
 const rejected=assert.rejects(pending,/closing/);
 const options=await stageStarted.promise;
 assert.equal(typeof options.cleanImage,'function');
 const closing=value.api.dispose();
 stageGate.resolve();
 await Promise.all([rejected,closing]);
 assert.equal(value.calls.includes('window'),false);
 assert.equal(value.calls.includes('committed'),false);
 assert.equal(value.calls.at(-1),'file-release');
});
test('final disposal joins an already-writing export through its final output and cleanup receipt',async()=>{
 const writeGate=deferred(),writeStarted=deferred(),value=fixture({writeGate,writeStarted}),pending=value.api.exportFile({text:'',assets:{}},'/virtual-owned/output.pdf');await writeStarted.promise;let closed=false;const closing=value.api.dispose().then(()=>{closed=true;});
 try{await tick();assert.equal(closed,false,'the output write is still pending');writeGate.resolve();assert.equal(await pending,'/virtual-owned/output.pdf');await closing;assert.equal(closed,true);assert.equal(value.calls.filter(call=>call==='committed').length,1);assert.equal(value.calls.at(-1),'unlink');}finally{writeGate.resolve();await Promise.allSettled([pending,closing]);}
});
test('a late OCR packet still reaches its existing cleanup owner after disposal without reopening admission',async()=>{
 const value=fixture(),owner={};value.api.register(()=>null);assert.equal(value.handlers.get('ocr-begin')({sender:owner},{}),'created');await value.api.dispose();const arrived={data:'already serialized PNG source'};
 await assert.rejects(value.handlers.get('ocr-read')({sender:owner},arrived),{name:'AbortError'});assert.equal(arrived.data,null);assert.equal(value.publicReads,1);assert.equal(value.publicCreates,1);
 const unused=fixture();unused.api.register(()=>null);await unused.api.dispose();const unclaimed={data:'late unclaimed source'};assert.throws(()=>unused.handlers.get('ocr-read')({sender:owner},unclaimed),/closing/);assert.equal(unclaimed.data,null);assert.equal(unused.publicCreates,0);
});
test('PDF export preserves a target edited while asynchronous preparation is pending',async t=>{
 const io=require('node:fs/promises'),folder=await io.mkdtemp(path.join(require('node:os').tmpdir(),'notemind-pdf-export-conflict-'));t.after(()=>io.rm(folder,{recursive:true,force:true}));const file=path.join(folder,'output.pdf');await io.writeFile(file,'original');const prepareGate=deferred(),value=fixture({prepareGate,guard:require('../src/main/guarded-write.cjs')}),pending=value.api.exportFile({text:'',assets:{}},file),rejected=assert.rejects(pending,/changed while/);
 // Bounded by time, not a tick count: Windows file I/O takes about 60 ticks to reach preparation.
 for(const end=Date.now()+5000;Date.now()<end&&!value.calls.includes('target-checked');)await tick();assert.ok(value.calls.includes('target-checked'));await io.writeFile(file,'external edit');prepareGate.resolve();await rejected;assert.equal(await io.readFile(file,'utf8'),'external edit');assert.deepEqual(await io.readdir(folder),['output.pdf']);await value.api.dispose();
});
test('PDF export follows the selected physical alias and preserves the link itself',{skip:skipWithoutSymlinks()},async t=>{
 const io=require('node:fs/promises'),folder=await io.mkdtemp(path.join(require('node:os').tmpdir(),'notemind-pdf-export-alias-'));t.after(()=>io.rm(folder,{recursive:true,force:true}));const file=path.join(folder,'output.pdf'),alias=path.join(folder,'alias.pdf');await io.writeFile(file,'original');await io.symlink(file,alias);const value=fixture({guard:require('../src/main/guarded-write.cjs'),pathKey:require('../src/main/path-key.cjs')});assert.equal(await value.api.exportFile({text:'',assets:{}},alias),alias);assert.equal(await io.readFile(file,'utf8'),'pdf');assert.equal((await io.lstat(alias)).isSymbolicLink(),true);await value.api.dispose();
});
test('cancelling while PDF rendering finishes cannot publish over the original target',async t=>{
 const io=require('node:fs/promises'),folder=await io.mkdtemp(path.join(require('node:os').tmpdir(),'notemind-pdf-export-cancel-'));t.after(()=>io.rm(folder,{recursive:true,force:true}));const file=path.join(folder,'output.pdf');await io.writeFile(file,'original');const renderGate=deferred(),renderStarted=deferred(),controller=new AbortController(),value=fixture({renderGate,renderStarted,guard:require('../src/main/guarded-write.cjs')}),pending=value.api.exportFile({text:'',assets:{}},file,{signal:controller.signal}),rejected=assert.rejects(pending,{name:'AbortError'});await renderStarted.promise;controller.abort();renderGate.resolve();await rejected;assert.equal(await io.readFile(file,'utf8'),'original');assert.deepEqual(await io.readdir(folder),['output.pdf']);await value.api.dispose();
});
test('public PDF export keeps its committed filepath when final directory sync or its warning observer fails',{skip:skipWithoutDirectorySync()},async t=>{
 const io=require('node:fs/promises'),folder=await io.mkdtemp(path.join(require('node:os').tmpdir(),'notemind-pdf-export-committed-'));t.after(()=>io.rm(folder,{recursive:true,force:true}));const file=path.join(folder,'output.pdf'),open=io.open;t.mock.method(io,'open',async(target,...args)=>{const handle=await open(target,...args);if(target===folder)handle.sync=async()=>{throw Object.assign(Error('PDF directory sync EIO'),{code:'EIO'});};return handle;});
 for(const observerFails of[false,true]){
  await io.writeFile(file,'original');const warnings=[],value=fixture({guard:require('../src/main/guarded-write.cjs'),saveChoice:{canceled:false,filePath:file},onWarning:async options=>{warnings.push(options);if(observerFails)throw Error('warning owner closed');}}),owner={once(){},removeListener(){},isDestroyed:()=>false};let result,failure;try{result=await value.api.exportDocument({text:'',assets:{}},'pdf',{},owner);}catch(error){failure=error;}assert.equal(await io.readFile(file,'utf8'),'pdf','publication already committed before its directory sync failed');assert.equal(failure,undefined,'a committed PDF must not become an ordinary export failure');assert.equal(result,file);assert.equal(value.calls.filter(call=>call==='warning:The PDF was saved').length,1);assert.equal(warnings.length,1);assert.equal(warnings[0].message,'The PDF was saved');assert.match(warnings[0].detail,/PDF directory sync EIO/);await value.api.dispose();
 }
});
test('direct PDF export without a warning observer retains its committed error receipt',{skip:skipWithoutDirectorySync()},async t=>{
 const io=require('node:fs/promises'),folder=await io.mkdtemp(path.join(require('node:os').tmpdir(),'notemind-pdf-export-direct-'));t.after(()=>io.rm(folder,{recursive:true,force:true}));const file=path.join(folder,'output.pdf');await io.writeFile(file,'original');const open=io.open;t.mock.method(io,'open',async(target,...args)=>{const handle=await open(target,...args);if(target===folder)handle.sync=async()=>{throw Object.assign(Error('PDF directory sync EIO'),{code:'EIO'});};return handle;});const value=fixture({guard:require('../src/main/guarded-write.cjs')});await assert.rejects(value.api.exportFile({text:'',assets:{}},file),error=>error.code==='EIO'&&error.notemindFileCommitted===true);assert.equal(await io.readFile(file,'utf8'),'pdf');await value.api.dispose();
});
test('public PDF precommit file sync failure rejects without a saved-file warning or target replacement',async t=>{
 const io=require('node:fs/promises'),folder=await io.mkdtemp(path.join(require('node:os').tmpdir(),'notemind-pdf-export-uncommitted-'));t.after(()=>io.rm(folder,{recursive:true,force:true}));const file=path.join(folder,'output.pdf');await io.writeFile(file,'original');const open=io.open;t.mock.method(io,'open',async(target,...args)=>{const handle=await open(target,...args);if(String(target).endsWith('.tmp'))handle.sync=async()=>{throw Object.assign(Error('PDF file sync EIO'),{code:'EIO'});};return handle;});const value=fixture({guard:require('../src/main/guarded-write.cjs'),saveChoice:{canceled:false,filePath:file}}),owner={once(){},removeListener(){},isDestroyed:()=>false};await assert.rejects(value.api.exportDocument({text:'',assets:{}},'pdf',{},owner),error=>error.code==='EIO'&&!error.notemindFileCommitted);assert.equal(await io.readFile(file,'utf8'),'original');assert.equal(value.calls.some(call=>call.startsWith('warning:')),false);await value.api.dispose();
});
