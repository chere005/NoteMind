'use strict';
// Worker thread that runs one pack (docs/NM-FORMAT-v2.md section 7.3) so reading, deflating, CRC-32 and writing never block the
// main process's event loop. The main process keeps the lock and the session; hooks it was given run THERE: each hook call is a
// message and the pack waits for the answer, so crash-simulating hooks and the version 1 backup still sit at the same points.
const {parentPort,workerData}=require('node:worker_threads');
const pack=require('./nm-pack.cjs'),replacing=require('./replace-file.cjs');
const waiting=new Map();let serial=0;
parentPort.on('message',message=>{if(message?.type!=='hook-result')return;const wait=waiting.get(message.id);if(!wait)return;waiting.delete(message.id);if(message.error)wait.reject(Object.assign(Error(message.error.message),{code:message.error.code,hookError:true}));else wait.resolve();});
const call=(name,argument)=>new Promise((resolve,reject)=>{const id=++serial;waiting.set(id,{resolve,reject});parentPort.postMessage({type:'hook',id,name,argument});});
const {hookNames,seal,volumes,staying,...rest}=workerData.options,learned=()=>({volumes:[...pack.volumes],staying:[...replacing.staying]});for(const [volume,how] of volumes)pack.volumes.set(volume,how);for(const [file,open] of staying)replacing.staying.set(file,open);
if(seal)require('./nm-seal.cjs').importState(seal);
const hooks={};for(const name of hookNames)hooks[name]=argument=>call(name,argument);
const options={...rest,dirty:new Set(rest.dirty||[]),removedNames:new Set(rest.removedNames||[]),hooks};
if(hooks.before)hooks.before=()=>call('before',[...options.dirty]);
pack.pack(options).then(result=>parentPort.postMessage({type:'done',result,...learned()}),error=>parentPort.postMessage({type:'error',...learned(),error:{message:error.message,name:error.name,code:error.code,details:{reason:error.reason,syscall:error.syscall,seen:error.seen},stack:error.stack}}));
