'use strict';
// Read meter for benches (never loaded by the app): counts every read of a file under NOTEMIND_READ_ROOT in this process, and
// with NOTEMIND_SLOW_FS set delays each one the way a slow file system would (a cloud drive such as Google Drive for desktop).
//
// Each open and each read are appended to NOTEMIND_READ_LOG as one line: `epochMs bytes kind position thread file`, so a bench can
// add up the bytes and operations read between two moments (a click and the text painted). Loaded with --require in a worker
// thread too (install() patches worker_threads.Worker so each worker the app starts loads this file first).
//
// NOTEMIND_SLOW_FS="<MB per second>,<ms per open or seek>" (default 40,15): an open costs the latency; a read costs the latency
// unless it continues where the previous read of that handle ended, plus its bytes at the given rate. Latencies overlap (several
// reads in flight wait at the same time, as requests to a network drive do); the bandwidth is shared by the process.
// NOTEMIND_SLOW_FS="40,15,serial": seeks wait one after another instead (a drive that serves one request at a time), the worst case.
const fs=require('node:fs'),path=require('node:path');
const ROOT=process.env.NOTEMIND_READ_ROOT?path.resolve(process.env.NOTEMIND_READ_ROOT).toLowerCase():null;
const LOG=process.env.NOTEMIND_READ_LOG||null;
const [rate,latency]=(process.env.NOTEMIND_SLOW_FS||'').split(',').map(Number),SERIAL=/,serial$/.test(process.env.NOTEMIND_SLOW_FS||'');
const SLOW=!!process.env.NOTEMIND_SLOW_FS,BYTES_PER_MS=(rate>0?rate:40)*1048576/1000,LATENCY=Number.isFinite(latency)&&latency>=0?latency:15;
const thread=(()=>{try{return require('node:worker_threads').threadId;}catch{return 0;}})();
const original={open:fs.open,openSync:fs.openSync,read:fs.read,readSync:fs.readSync,readFile:fs.readFile,readFileSync:fs.readFileSync,appendFileSync:fs.appendFileSync,promisesOpen:fs.promises.open,promisesReadFile:fs.promises.readFile};
const watched=file=>{if(!ROOT||file==null)return false;try{const full=path.resolve(String(file instanceof URL?file.pathname:file)).toLowerCase();return full===ROOT||full.startsWith(ROOT+path.sep);}catch{return false;}};
const fds=new Map();   // fd -> {file, next}
let bandwidthFree=0,seekFree=0;
function log(kind,bytes,position,file){if(!LOG)return;try{original.appendFileSync(LOG,Date.now()+' '+bytes+' '+kind+' '+position+' '+process.pid+'.'+thread+' '+JSON.stringify(path.basename(String(file)))+'\n');}catch{}}
function cost(bytes,seek){const now=performance.now();bandwidthFree=Math.max(bandwidthFree,now)+bytes/BYTES_PER_MS;if(seek&&SERIAL)seekFree=Math.max(seekFree,now)+LATENCY;return Math.max(seek?SERIAL?seekFree-now:LATENCY:0,bandwidthFree-now);}
const sleep=ms=>ms>0?new Promise(resolve=>setTimeout(resolve,ms)):Promise.resolve();
const block=new Int32Array(new SharedArrayBuffer(4));
const sleepSync=ms=>{if(ms>0)Atomics.wait(block,0,0,ms);};
function track(fd,file){if(watched(file)){fds.set(fd,{file:String(file),next:-1});log('open',0,0,file);return true;}return false;}
function before(state,bytes,position){const seek=position==null||position<0?false:position!==state.next;return SLOW?cost(bytes,seek):0;}
function after(state,bytes,position){if(position!=null&&position>=0)state.next=position+bytes;log('read',bytes,position??-1,state.file);}
function install(){
 if(global.__notemindReadMeter)return;global.__notemindReadMeter=true;
 fs.openSync=function(file,...rest){const fd=original.openSync.call(fs,file,...rest);if(track(fd,file))sleepSync(SLOW?LATENCY:0);return fd;};
 fs.open=function(file,...rest){const done=rest.pop();return original.open.call(fs,file,...rest,(error,fd)=>{if(error||!track(fd,file))return done(error,fd);setTimeout(()=>done(null,fd),SLOW?LATENCY:0);});};
 fs.readSync=function(fd,buffer,...rest){const state=fds.get(fd);if(!state)return original.readSync.call(fs,fd,buffer,...rest);const options=typeof rest[0]==='object'&&rest[0]?rest[0]:null,length=options?options.length??buffer.byteLength:rest[1]??buffer.byteLength,position=options?options.position:rest[2];sleepSync(before(state,length,position));const read=original.readSync.call(fs,fd,buffer,...rest);after(state,read,position);return read;};
 fs.read=function(fd,...rest){const state=fds.get(fd);if(!state)return original.read.call(fs,fd,...rest);const done=rest.pop(),buffer=rest[0],options=rest.length===2&&typeof rest[1]==='object'?rest[1]:rest.length===1&&!ArrayBuffer.isView(buffer)?buffer:null,length=options?options.length??(options.buffer||buffer)?.byteLength:rest[2],position=options?options.position:rest[3];setTimeout(()=>original.read.call(fs,fd,...rest,(error,read,out)=>{if(!error)after(state,read,position);done(error,read,out);}),before(state,length??0,position));};
 fs.readFileSync=function(file,...rest){const result=original.readFileSync.call(fs,file,...rest);if(watched(file)){const bytes=Buffer.byteLength(result);sleepSync(SLOW?LATENCY+bytes/BYTES_PER_MS:0);log('readFile',bytes,0,file);}return result;};
 fs.readFile=function(file,...rest){const done=rest.pop();return original.readFile.call(fs,file,...rest,(error,result)=>{if(error||!watched(file))return done(error,result);const bytes=Buffer.byteLength(result);log('readFile',bytes,0,file);setTimeout(()=>done(null,result),SLOW?cost(bytes,true):0);});};
 fs.promises.readFile=async function(file,...rest){const result=await original.promisesReadFile.call(fs.promises,file,...rest);if(watched(typeof file==='object'&&file?.fd?fds.get(file.fd)?.file:file)){const bytes=Buffer.byteLength(result);log('readFile',bytes,0,file);await sleep(SLOW?cost(bytes,true):0);}return result;};
 fs.promises.open=async function(file,...rest){
  const handle=await original.promisesOpen.call(fs.promises,file,...rest);
  if(track(handle.fd,file)){
   await sleep(SLOW?LATENCY:0);const state=fds.get(handle.fd),read=handle.read,close=handle.close,readFile=handle.readFile;
   handle.read=async function(buffer,...args){const options=buffer&&!ArrayBuffer.isView(buffer)?buffer:typeof args[0]==='object'&&args[0]?args[0]:null,target=ArrayBuffer.isView(buffer)?buffer:options?.buffer,length=options?options.length??target?.byteLength??16384:args[1]??target?.byteLength,position=options?options.position:args[2];await sleep(before(state,length??0,position));const result=await read.call(this,buffer,...args);after(state,result.bytesRead,position);return result;};
   handle.readFile=async function(...args){const result=await readFile.apply(this,args);const bytes=Buffer.byteLength(result);log('readFile',bytes,0,state.file);await sleep(SLOW?cost(bytes,true):0);return result;};
   handle.close=function(...args){fds.delete(this.fd);return close.apply(this,args);};
  }
  return handle;
 };
 // Workers the app starts load this file first, so their reads are counted and slowed too.
 try{const threads=require('node:worker_threads'),Base=threads.Worker,self=__filename;threads.Worker=class extends Base{constructor(file,options={}){super(file,{...options,execArgv:[...(options.execArgv||[]),'--require',self]});}};}catch{}
}
// Lines of the log written at or after `since` (epoch ms): {bytes, reads, opens, byFile} up to each of the given moments.
function totals(logFile,since,moments){
 let lines=[];try{lines=fs.readFileSync(logFile,'utf8').split('\n').filter(Boolean).map(line=>{const [at,bytes,kind]=line.split(' ');return{at:Number(at),bytes:Number(bytes),kind};}).filter(entry=>entry.at>=since);}catch{}
 const out={};for(const [name,until] of Object.entries(moments)){if(!Number.isFinite(until))continue;const part=lines.filter(entry=>entry.at<=until);out[name]={bytes:part.reduce((sum,entry)=>sum+entry.bytes,0),reads:part.filter(entry=>entry.kind!=='open').length,opens:part.filter(entry=>entry.kind==='open').length};}
 return out;
}
install();
module.exports={SERIAL,install,totals,SLOW,BYTES_PER_MS,LATENCY};
