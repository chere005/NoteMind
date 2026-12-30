'use strict';
// The same API as nm-pack.pack(options), run on a worker thread (section 7.3: a timed pack must not block input). Options that
// cannot cross to a worker (a snapshot function, raw entries copied from another archive) keep the in-process pack.
const path=require('node:path'),{Worker}=require('node:worker_threads');
const pack=require('./nm-pack.cjs'),seal=require('./nm-seal.cjs'),replacing=require('./replace-file.cjs');
const HOOKS=['before','after','beforeConvert'];
const inProcess=options=>typeof options.snapshot==='function'||(options.raw&&options.raw.size)||typeof options.now==='function';
function packInWorker(options){
 if(inProcess(options)||options.useWorker===false)return pack.pack(options);
 const hooks=options.hooks||{},hookNames=HOOKS.filter(name=>typeof hooks[name]==='function');
 const {hooks:_h,dirty,removedNames,raw,snapshot,now,...plain}=options;
 const data={...plain,dirty:[...(dirty||[])],removedNames:[...(removedNames||[])],hookNames,volumes:[...pack.volumes],staying:[...replacing.staying]};replacing.root();   // for the worker
 if(seal.coverOf(options.target)||seal.coverOf(options.folder))data.seal=seal.exportState();
 return new Promise((resolve,reject)=>{
  let finished=false,hookFailure=null;const worker=new Worker(path.join(__dirname,'nm-pack-worker.cjs'),{workerData:{options:data}});
  const end=(fn,value)=>{if(finished)return;finished=true;worker.terminate().catch(()=>{});fn(value);};
  worker.on('message',async message=>{
   for(const [volume,how] of message.volumes||[])pack.volumes.set(volume,how);for(const [file,open] of message.staying||[])replacing.staying.set(file,open);
   if(message.type==='hook'){
    try{const argument=message.name==='before'?new Set(message.argument):message.argument;await hooks[message.name](argument);worker.postMessage({type:'hook-result',id:message.id});}
    catch(error){hookFailure=error;worker.postMessage({type:'hook-result',id:message.id,error:{message:error?.message||String(error),code:error?.code}});}
   }else if(message.type==='done')end(resolve,message.result);
   else if(message.type==='error'){
    const info=message.error;let error;
    if(hookFailure&&info.message===hookFailure.message)error=hookFailure;
    else if(info.code==='TARGET_CHANGED')error=new pack.PackConflict(info.message,info.details||{});
    else{error=Error(info.message);error.name=info.name||'Error';if(info.code)error.code=info.code;if(info.details?.reason)error.reason=info.details.reason;if(info.details?.syscall)error.syscall=info.details.syscall;}
    end(reject,error);
   }
  });
  worker.on('error',error=>end(reject,error));
  worker.on('exit',code=>{if(!finished)end(reject,Error('The pack worker stopped (exit '+code+').'));});
 });
}
module.exports={packInWorker};
