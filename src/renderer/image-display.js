// Display-size copies of large pictures (image-previews.js): a 12-megapixel photo shown 640 pixels wide is decoded, scaled
// and re-encoded once in a worker, so the note view holds and decodes a few hundred kilobytes instead of the whole photo.
// At most maxJobs pictures are read and made at a time, the one with the lowest rank (distance from the view) first; the
// worker is ended after idleMs without work, which frees its memory.
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports={create:factory};else root.NoteMindPictureDisplay={create:options=>factory({WorkerClass:root.Worker,...options})};})(typeof window==='undefined'?this:window,function({WorkerClass,workerURL='image-display-worker.js',maxJobs=2,maxQueue=256,idleMs=4000,timeoutMs=30000,schedule=(fn,ms)=>setTimeout(fn,ms),cancel=timer=>clearTimeout(timer)}={}){
 if(typeof WorkerClass!=='function')throw Error('Picture display workers are unavailable.');
 const queue=[],pending=new Map(),working=new Map(),totals={made:0,failed:0,aborted:0,workers:0,inputBytes:0,outputBytes:0,busyMs:0,slowestMs:0};
 let worker=null,next=0,running=0,idleTimer=null,disposed=false;
 const abortError=()=>Object.assign(Error('Picture display copy cancelled.'),{name:'AbortError'});
 function stop(reason){const current=worker;worker=null;try{current?.terminate();}catch{}for(const settle of [...pending.values()])settle({error:reason});}
 // A worker stuck on one picture is ended for that picture alone: the others it had go to a new worker with their whole time again.
 function release(id){const others=[...working].filter(([other])=>other!==id).map(([,again])=>again),current=worker;worker=null;try{current?.terminate();}catch{}return()=>{for(const again of others)again();};}
 function startWorker(){
  if(worker)return worker;const current=new WorkerClass(workerURL);worker=current;totals.workers++;
  current.onmessage=event=>pending.get(event.data?.id)?.(event.data);
  current.onerror=current.onmessageerror=()=>{if(worker===current)stop('The picture display worker stopped.');};
  return current;
 }
 function idle(){cancel(idleTimer);idleTimer=null;if(!running&&!queue.length&&worker)idleTimer=schedule(()=>{idleTimer=null;if(!running&&!queue.length)stop('The picture display worker was idle.');},idleMs);}
 function pump(){while(!disposed&&running<maxJobs&&queue.length){let best=0;for(let at=1;at<queue.length;at++)if(queue[at].rank()<queue[best].rank())best=at;const [job]=queue.splice(best,1);job.detach();if(job.signal?.aborted){totals.aborted++;job.reject(abortError());continue;}run(job);}idle();}
 async function run(job){
  running++;cancel(idleTimer);idleTimer=null;const id=++next,started=Date.now();let timer=null,done=false;
  const finish=answer=>{
   if(done)return;done=true;pending.delete(id);working.delete(id);cancel(timer);const took=Date.now()-started;totals.busyMs+=took;totals.slowestMs=Math.max(totals.slowestMs,took);job.signal?.removeEventListener('abort',aborted);running--;
   if(answer.aborted){totals.aborted++;job.reject(abortError());}
   else if(answer.error||!(answer.buffer instanceof ArrayBuffer)||!answer.buffer.byteLength||typeof answer.type!=='string'||!answer.type.startsWith('image/')){totals.failed++;job.reject(Error(answer.error||'The display copy of the picture is invalid.'));}
   else{totals.made++;totals.outputBytes+=answer.buffer.byteLength;job.resolve({bytes:new Uint8Array(answer.buffer),type:answer.type});}
   pump();
  };
  // A cancelled copy keeps its slot until the worker answers, so the worker never holds more than maxJobs source pictures.
  const aborted=()=>{job.cancelled=true;};
  pending.set(id,answer=>finish(job.cancelled&&!answer.error?{aborted:true}:answer));job.signal?.addEventListener('abort',aborted,{once:true});
  const limit=()=>{cancel(timer);timer=schedule(()=>{if(done)return;const resume=working.has(id)?release(id):null;finish({error:'The picture display copy timed out.'});resume?.();},timeoutMs);};limit();
  // The source (a Blob, or a function that reads one) is read only now, so no more than maxJobs originals are held at once.
  let blob;try{blob=typeof job.source==='function'?await job.source(job.signal):job.source;if(job.cancelled||job.signal?.aborted)throw abortError();}catch(error){finish(error?.name==='AbortError'?{aborted:true}:{error:String(error?.message||error)});return;}
  if(done)return;
  totals.inputBytes+=blob.size||0;
  const post=()=>{try{startWorker().postMessage({id,blob,width:job.width,height:job.height,type:job.type,output:job.output,quality:job.quality});}catch(error){finish({error:String(error?.message||error)});}};
  working.set(id,()=>{if(done)return;if(job.cancelled){finish({aborted:true});return;}limit();post();});post();
 }
 function make(source,{width,height,type,output,quality},{signal,rank=()=>0}={}){
  if(disposed)return Promise.reject(Error('Picture display copies are closing.'));
  if(signal?.aborted)return Promise.reject(abortError());
  if(queue.length>=maxQueue)return Promise.reject(Error('Too many pictures are waiting for a display copy.'));
  return new Promise((resolve,reject)=>{
   const job={source,width,height,type,output,quality,signal,rank,resolve,reject,cancelled:false,detach(){signal?.removeEventListener('abort',drop);}};
   const drop=()=>{const at=queue.indexOf(job);if(at<0)return;queue.splice(at,1);job.detach();totals.aborted++;reject(abortError());idle();};
   signal?.addEventListener('abort',drop,{once:true});queue.push(job);pump();
  });
 }
 function dispose(){disposed=true;for(const job of queue.splice(0)){job.detach();job.reject(Error('Picture display copies are closing.'));}cancel(idleTimer);stop('Picture display copies are closing.');}
 return{make,dispose,stats:()=>({...totals,running,queued:queue.length,worker:!!worker})};
});
