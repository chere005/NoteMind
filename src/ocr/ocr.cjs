const {Worker}=require('node:worker_threads');
const {existsSync}=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {isMarkedAsUntransferable}=require('node:worker_threads');
const folder=path.join(__dirname,'..','helpers','text-ocr');
const {OCR_VERSION,nativeRuntime}=require('./ocr-config.cjs');
// onnxruntime-node reports its use to Microsoft from macOS unless told not to. NoteMind sends nothing about what it reads, and a reply
// to such a report that arrived while the app was quitting ended it with a crash. The library looks at the real environment, which
// only the main thread can change, so this is set here and not in the worker.
process.env.ORT_DISABLE_TELEMETRY='1';
// Where the native text is verified (ocr-config.cjs NATIVE_PLATFORMS) the worker runs onnxruntime-node and falls back to the
// bundled wasm runtime (ort/) where the native binding cannot load (macOS 13); everywhere else it runs the wasm runtime only.
const files=['worker.mjs','ort/ort-wasm-simd-threaded.mjs','ort/ort-wasm-simd-threaded.wasm','models/ch_PP-OCRv5_det_mobile.onnx','models/en_PP-OCRv5_rec_mobile.onnx','models/ch_PP-OCRv5_rec_mobile.onnx'];
const available=()=>files.every(f=>existsSync(path.join(folder,f)));
const aborted=()=>Object.assign(Error('Reading cancelled.'),{name:'AbortError'});
// onnxruntime-node aborts the whole process when a worker is terminated inside a
// native model call. Stopping therefore asks the worker first; it answers once
// no model call is running (it starts no new one), and only then is it ended.
// A worker that does not answer within the grace period is ended anyway; if a
// native model call were still running then (one takes about a second, so a
// 30 s overrun means the worker is stuck), that end could still abort the app.
const STOP_GRACE_MS=30000;
class OcrWorker extends Worker{
 terminate(){
  this.stopRequest??=new Promise(resolve=>{let done=false,timer;const finish=()=>{if(done)return;done=true;clearTimeout(timer);this.off('message',answer);this.off('exit',finish);resolve();},answer=message=>{if(message?.kind==='notemind-ocr-stop-ready')finish();};timer=setTimeout(finish,STOP_GRACE_MS);timer.unref?.();this.on('message',answer);this.once('exit',finish);try{this.postMessage({kind:'notemind-ocr-stop'});}catch{finish();}}).then(()=>super.terminate());
  return this.stopRequest;
 }
}

class TextReader {
 constructor({workerFactory=(file,options)=>new OcrWorker(file,options),threads=Math.max(1,Math.min(2,require('node:os').availableParallelism()-1)),maxPending=64,maxBytes=128*1024*1024,idleMs=15000,maxCacheBytes=8*1024*1024,runtime}={}){
  if(!Number.isSafeInteger(maxCacheBytes)||maxCacheBytes<0)throw Error('Invalid OCR cache budget.');this.formats=new Set();this.maxCacheBytes=maxCacheBytes;this.cacheBytes=0;this.cachePending=null;this.cacheCounting=false;this.queue=[];this.workers=new Set();this.jobs=new Map();this.cache=new Map();this.next=0;this.wireSequence=0;this.bytes=0;this.workerFactory=workerFactory;this.runtime=runtime==='native'||runtime==='wasm'?runtime:nativeRuntime()?undefined:'wasm';this.threads=Math.max(1,Math.min(2,threads));this.maxPending=maxPending;this.maxBytes=maxBytes;this.idleMs=Math.max(0,idleMs);this.records=new Map();this.idleWorker=null;this.idleTimer=null;this.idleGeneration=0;this.stopFailure=null;
 }
 read(bytes,{id=String(++this.next),language='auto',signal,priority='foreground',textOnly=false,onProgress=()=>{},retireOnCompletion=false,takeOwnership=false,onDecoded}={}){
  if(this.disposed)return Promise.reject(Error('The text reader is closing.'));
  if(this.stopFailure)return Promise.reject(Error('The text reader is still stopping.'));
  if(signal?.aborted)return Promise.reject(aborted());
  if(!available())return Promise.reject(Error('The text reader files are missing.'));
  if(typeof takeOwnership!=='boolean')return Promise.reject(Error('Invalid PNG ownership.'));
  if(takeOwnership&&(!(bytes instanceof Uint8Array)||!(bytes.buffer instanceof ArrayBuffer)||bytes.byteOffset||bytes.byteLength!==bytes.buffer.byteLength||isMarkedAsUntransferable(bytes.buffer)||priority==='background'))return Promise.reject(Error('Private PNG reading requires exclusive foreground ownership.'));
  if(!Buffer.isBuffer(bytes))bytes=takeOwnership?Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength):Buffer.from(bytes);
  if(bytes.length>40*1024*1024||!bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return Promise.reject(Error('The text reader needs a PNG image of up to 40 MB.'));
  const key=createHash('sha256').update(bytes).update(language).update('\0ocr-v'+OCR_VERSION).digest('hex');
  if(onDecoded!==undefined&&(!takeOwnership||typeof onDecoded!=='function'))return Promise.reject(Error('PNG phase admission requires private ownership.'));
  return this.enqueue({bytes,key,inputBytes:bytes.length,...(takeOwnership?{ownedPNG:true,onDecoded}:{})},{id,language,signal,priority,textOnly,onProgress,retireOnCompletion});
 }
 readPixels(pixels,{id=String(++this.next),language='auto',signal,priority='foreground',textOnly=false,onProgress=()=>{},takeOwnership=false,onPreempt,retireOnCompletion=false}={}){
  if(this.disposed)return Promise.reject(Error('The text reader is closing.'));
  if(this.stopFailure)return Promise.reject(Error('The text reader is still stopping.'));
  if(signal?.aborted)return Promise.reject(aborted());
  if(!available())return Promise.reject(Error('The text reader files are missing.'));
  let value;try{if(takeOwnership!==true)throw Error('Private pixel reading requires explicit ownership.');value=require('./ocr-pixels.cjs').validatePixels(pixels,{owned:true});if(priority==='background'&&(typeof onPreempt!=='function'||!signal))throw Error('Background pixel reading requires its cancellable source owner.');}catch(error){return Promise.reject(error);}
  return this.enqueue({pixels:value,key:require('./ocr-pixels.cjs').pixelKey(value,language),inputBytes:value.data.byteLength,onPreempt},{id,language,signal,priority,textOnly,onProgress,retireOnCompletion});
 }
 enqueue(input,{id,language,signal,priority,textOnly,onProgress,retireOnCompletion=false}){
  if(typeof retireOnCompletion!=='boolean')return Promise.reject(Error('Invalid text reader ownership.'));
  const {key,inputBytes}=input;
  if(this.cache.has(key)){if(input.pixels)input.pixels.data.buffer.transfer(0);if(input.ownedPNG)input.bytes.buffer.transfer(0);return Promise.resolve(this.publicResult(this.cache.get(key).value,textOnly));}
  if(this.jobs.has(id))return Promise.reject(Error('This reading is already running.'));
  const background=priority==='background',jobLimit=background?Math.max(1,this.maxPending-1):this.maxPending,byteLimit=background?this.maxBytes-Math.min(40*1024*1024,this.maxBytes/2):this.maxBytes;
  if(this.jobs.size>=jobLimit||this.bytes+inputBytes>byteLimit)return Promise.reject(Error('Too many images are waiting for text recognition. Try again after the current readings finish.'));
  return new Promise((resolve,reject)=>{const job={...input,id,key,language,retireOnCompletion,priority:background?'background':'foreground',textOnly,onProgress,resolve,reject,worker:null};if(input.pixels)job.pixels={width:input.pixels.width,height:input.pixels.height,data:new Uint8Array(input.pixels.data.buffer.transfer())};if(input.ownedPNG)job.bytes=new Uint8Array(input.bytes.buffer.transfer());this.jobs.set(id,job);this.bytes+=inputBytes;this.queue.push(job);this.progress(job,'Queued');if(signal){job.abort=()=>this.cancel(id);signal.addEventListener('abort',job.abort,{once:true});job.cleanup=()=>signal.removeEventListener('abort',job.abort);if(signal.aborted){this.cancel(id);return;}}if(job.priority==='foreground')this.preemptBackground();this.pump();});
 }
 progress(job,phase){try{job.onProgress(phase);}catch{}}
 clearIdleTimer(){this.idleGeneration++;clearTimeout(this.idleTimer);this.idleTimer=null;}
 retire(worker){
  const record=this.records.get(worker);if(!record||!record.exited)return;
  if(this.idleWorker===worker){this.idleWorker=null;this.clearIdleTimer();}
  if(this.stopFailure?.worker===worker)this.stopFailure=null;
  worker.removeListener('message',record.message);worker.removeListener('error',record.error);worker.removeListener('exit',record.exit);this.records.delete(worker);this.workers.delete(worker);record.resolveExit();this.pump();
 }
 release(worker,{retry=false}={}){
  const record=this.records.get(worker);if(!record||record.exited||record.stopping&&(!retry||!record.stopFailed))return;record.stopping=true;record.stopFailed=false;record.job=null;
  if(this.idleWorker===worker){this.idleWorker=null;this.clearIdleTimer();}
  const failed=error=>{
   if(!this.records.has(worker)||record.exited)return;record.stopFailed=true;
   // Do not launch a second model engine until termination or exit is confirmed.
   this.stopFailure={worker,error};for(const job of [...this.jobs.values()])if(!job.worker)this.complete(job,Error('The text reader could not stop its previous reading.'));
  };
  try{Promise.resolve(worker.terminate()).catch(failed);}catch(error){failed(error);}
 }
 attach(worker){
  let resolveExit;const record={job:null,stopping:false,exited:false,exitPromise:new Promise(resolve=>resolveExit=resolve),resolveExit};this.records.set(worker,record);this.workers.add(worker);
  record.message=result=>{const job=record.job;if(!job||job.worker!==worker||result?.id!==job.wireId)return;if(result.phase==='decoded'&&job.ownedPNG&&job.onDecoded){if(job.admitting)return this.complete(job,Error('Duplicate PNG phase admission.'));job.admitting=true;void Promise.resolve().then(()=>{if(result.encodedReleased!==true)throw Error('The text reader did not confirm PNG retirement.');return job.onDecoded({width:result.width,height:result.height});}).then(()=>{if(this.jobs.get(job.id)===job&&record.job===job&&!record.stopping)worker.postMessage({id:job.wireId,admit:true});},error=>this.complete(job,error)).catch(error=>this.complete(job,error));return;}this.complete(job,job.pixels&&result.pixelsReleased!==true?Error('The text reader did not confirm pixel retirement.'):job.ownedPNG&&result.encodedReleased!==true?Error('The text reader did not confirm PNG retirement.'):result.error?Error(result.error):null,result);};
  record.error=error=>{const job=record.job;if(job&&job.worker===worker)this.complete(job,error);else this.release(worker);};
  record.exit=code=>{record.exited=true;const job=record.job;if(job&&job.worker===worker)this.complete(job,Error('Text reader stopped ('+code+').'));this.retire(worker);};
  worker.on('message',record.message);worker.once('error',record.error);worker.once('exit',record.exit);
 }
 park(worker){
  if(this.disposed||!this.idleMs){this.release(worker);return;}
  this.idleWorker=worker;this.clearIdleTimer();const generation=this.idleGeneration;
  this.idleTimer=setTimeout(()=>{if(this.idleWorker===worker&&generation===this.idleGeneration)this.release(worker);},this.idleMs);this.idleTimer.unref?.();
 }
 preemptBackground(){for(const job of this.jobs.values())if(job.worker&&job.priority==='background'){if(job.pixels){try{job.onPreempt()}catch{}if(this.jobs.get(job.id)===job)this.complete(job,aborted());continue;}const worker=job.worker;job.worker=null;clearTimeout(job.timer);this.queue.push(job);this.progress(job,'Queued');this.release(worker);}}
 complete(job,error,result){
  if(this.jobs.get(job.id)!==job)return;if(error){job.formatController?.abort();return this.finish(job,error);}
  if(job.formatting)return;if(!Array.isArray(result?.lines))return this.finish(job,Error('The text reader returned an invalid result.'));
  job.formatting=true;const controller=job.formatController=new AbortController(),pending=require('./ocr-reading-order.cjs').readingOrder(result.lines,{signal:controller.signal});this.formats.add(pending);
  void pending.then(text=>{this.formats.delete(pending);if(this.jobs.get(job.id)===job)this.finish(job,null,{...result,text});else this.pump();},failure=>{this.formats.delete(pending);if(this.jobs.get(job.id)===job)this.finish(job,failure);else this.pump();});
 }
 finish(job,error,result){
  if(this.jobs.get(job.id)!==job)return;this.jobs.delete(job.id);this.bytes-=job.inputBytes;if(job.pixels?.data.byteLength)job.pixels.data.buffer.transfer(0);if(job.ownedPNG&&job.bytes?.byteLength)job.bytes.buffer.transfer(0);job.bytes=null;job.pixels=null;job.cleanup?.();clearTimeout(job.timer);const worker=job.worker;job.worker=null;const record=worker&&this.records.get(worker);if(record)record.job=null;
  let value;if(!error)try{value={text:result.text,lines:result.lines,language:job.language,timing:result.timing};this.rememberResult(job.key,value);}catch(failure){error=failure;}
  if(worker){if(error||job.retireOnCompletion)this.release(worker);else this.park(worker);}
  if(error)job.reject(error);else job.resolve(this.publicResult(value,job.textOnly));this.pump();
 }

 publicResult(value,textOnly){return textOnly?{text:value.text,language:value.language,timing:structuredClone(value.timing)}:structuredClone(value);}
 rememberResult(key,value){if(this.disposed||this.cacheCounting)return;const admit=bytes=>{if(this.disposed||!Number.isFinite(bytes)||bytes>this.maxCacheBytes)return;const prior=this.cache.get(key);if(prior){this.cache.delete(key);this.cacheBytes-=prior.bytes;}while(this.cache.size&&(this.cache.size>=32||this.cacheBytes+bytes>this.maxCacheBytes)){const first=this.cache.keys().next().value;this.cacheBytes-=this.cache.get(first).bytes;this.cache.delete(first);}this.cache.set(key,{value,bytes});this.cacheBytes+=bytes;},bytes=require('./ocr-cache-bytes.cjs').resultBytes(value,this.maxCacheBytes,{cancelled:()=>this.disposed});if(bytes?.then){this.cacheCounting=true;const pending=bytes.then(admit).finally(()=>{this.cacheCounting=false;if(this.cachePending===pending)this.cachePending=null;});this.cachePending=pending;}else admit(bytes);}
 pump(){
  if(this.disposed||this.stopFailure||this.formats.size||(this.workers.size&&!this.idleWorker)||!this.queue.length)return;
  const next=this.queue.findIndex(job=>job.priority==='foreground'),job=this.queue.splice(next<0?0:next,1)[0];if(this.jobs.get(job.id)!==job){this.pump();return;}
  let worker=this.idleWorker;if(worker){this.idleWorker=null;this.clearIdleTimer();}
  else try{worker=this.workerFactory(path.join(folder,'worker.mjs'),{workerData:{folder,threads:this.threads,...(this.runtime?{runtime:this.runtime}:{})}});this.attach(worker);}catch(error){this.complete(job,error);return;}
  job.worker=worker;job.wireId=++this.wireSequence;this.records.get(worker).job=job;this.progress(job,'Reading text');
  job.timer=setTimeout(()=>{if(job.worker===worker)this.complete(job,Error('Text reading timed out. Try a smaller image.'));},120000);
  try{if(job.pixels)worker.postMessage({id:job.wireId,requestId:job.id,pixels:job.pixels,ownedPixels:true,japanese:job.language!=='en'},[job.pixels.data.buffer]);else worker.postMessage({id:job.wireId,requestId:job.id,bytes:job.bytes,japanese:job.language!=='en',...(job.ownedPNG?{ownedPNG:true,phaseAdmission:!!job.onDecoded}:{})},job.ownedPNG?[job.bytes.buffer]:undefined);}catch(error){this.complete(job,error);}
 }
 cancel(id){const job=this.jobs.get(id);if(!job)return;this.queue=this.queue.filter(value=>value!==job);this.complete(job,aborted());}
 retireIdle(){if(this.idleWorker)this.release(this.idleWorker);return this.awaitStopped();}
 awaitStopped(){return Promise.allSettled([...this.records.values()].filter(record=>record.stopping).map(record=>record.exitPromise).concat([...this.formats])).then(()=>{});}
 dispose(){this.disposed=true;for(const[worker,record]of this.records)if(record.stopping&&record.stopFailed)this.release(worker,{retry:true});if(this.disposing)return this.disposing;this.cache.clear();this.cacheBytes=0;this.clearIdleTimer();for(const id of [...this.jobs.keys()])this.cancel(id);if(this.idleWorker)this.release(this.idleWorker);return this.disposing=Promise.allSettled([this.awaitStopped(),this.cachePending]).then(()=>{});}
}
module.exports={OcrWorker,TextReader,available};
