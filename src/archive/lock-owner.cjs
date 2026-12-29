'use strict';
// Lock files: taking one, letting go of it, and telling whether the process that wrote it is still running. A process number alone
// cannot say that: after a crash or a restart the system gives the number to another program, and the lock would count as held until
// that program ends. So a lock also names when its process started (`born`, as the system reports it).
const {readFileSync}=require('node:fs'),path=require('node:path'),os=require('node:os'),{randomUUID}=require('node:crypto');
const BUSY=new Set(['EBUSY','EPERM','EACCES']),NO_LINKS=new Set(['EISDIR','ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EXDEV','EINVAL']);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let koffi,query,size=512*1024,own;
// From the system's own process list, which also covers processes this user may not open: creation time (100 ns since 1601) and name.
function windowsProcess(pid){
 query||=(koffi=require('koffi')).load('ntdll.dll').func('int32_t __stdcall NtQuerySystemInformation(int kind, void* out, uint32_t size, void* used)');
 for(let attempt=0;attempt<5;attempt++){
  const list=Buffer.allocUnsafeSlow(size),used=Buffer.alloc(4),status=query(5,list,size,used)>>>0;
  if(status===0xC0000004){size=used.readUInt32LE(0)+64*1024;continue;}   // the list has grown
  if(status)return null;
  for(let at=0;;){
   if(list.readBigUInt64LE(at+80)===BigInt(pid)){const time=list.readBigUInt64LE(at+32),from=Number(list.readBigUInt64LE(at+64)-BigInt(koffi.address(list)));return time?{id:String(time),at:Number(time/10000n)-11644473600000,name:list.toString('utf16le',from,from+list.readUInt16LE(at+56))}:null;}
   const next=list.readUInt32LE(at);if(!next)return null;at+=next;
  }
 }
 return null;
}
// {id, at, name}: `id` is the same text every time for one process, `at` its start in ms where the system tells it. null: unknown.
function processOf(pid){
 try{
  if(process.platform==='win32')return windowsProcess(pid);
  if(process.platform==='linux'){const stat=readFileSync('/proc/'+pid+'/stat','latin1'),end=stat.lastIndexOf(')');return {id:readFileSync('/proc/sys/kernel/random/boot_id','latin1').trim()+':'+stat.slice(end+2).split(' ')[19],at:NaN,name:stat.slice(stat.indexOf('(')+1,end)};}
  const [,day,name]=/^(\S+\s+\S+\s+\d+\s+[\d:]+\s+\d+)\s+(.*)$/.exec(require('node:child_process').execFileSync('/bin/ps',['-o','lstart=,comm=','-p',String(pid)],{encoding:'utf8',env:{LC_ALL:'C',TZ:'UTC'},timeout:2000,stdio:['ignore','pipe','ignore']}).trim()),id=day.replace(/\s+/g,' ');
  return {id,at:Date.parse(id+' UTC'),name:path.basename(name)};
 }catch{return null;}
}
const self=()=>{if(own===undefined)own=processOf(process.pid);return own;};
// The owner fields of a lock this process writes. Older versions read `pid` and `host` and ignore the rest.
const ownerRecord=()=>({pid:process.pid,host:os.hostname(),...(self()?{born:self().id}:{})});
const EARLIER_MS=60*1000,ELSEWHERE_MS=2*60*1000,NOTEMIND=/note\s?mind|electron/i;
let answered={key:null,at:0};
// `lock` is the parsed lock file, `written` when it was written if it does not say. What cannot be told apart counts as running: a real
// second NoteMind is never pushed aside.
function ownerRunning(lock,written=NaN,now=Date.now()){
 // Another computer's numbers and times mean nothing here. Its lock counts until it is older than any save takes.
 if(typeof lock.host==='string'&&lock.host!==os.hostname())return !(now-written>ELSEWHERE_MS);
 try{process.kill(lock.pid,0);}catch(error){if(error.code==='ESRCH')return false;}
 const mine=lock.pid===process.pid,since=Date.parse(lock.started)||(mine?NaN:written);
 if(typeof lock.born!=='string'&&!Number.isFinite(since))return true;
 const key=lock.pid+' '+(lock.born??since);if(key===answered.key&&Date.now()-answered.at<1000)return true;   // asked again while waiting
 const found=mine?self():processOf(lock.pid);
 // A lock from 3.3 or earlier does not say `born`: a program with another name that started well after that lock did not write it.
 const running=!found||(typeof lock.born==='string'?found.id===lock.born:!(since+EARLIER_MS<found.at&&(mine||!NOTEMIND.test(found.name))));
 if(running)answered={key,at:Date.now()};
 return running;
}
// Remove `lock` while it is still the file this caller made or judged (`stat`, `contents`; without them, whatever it is). Windows: a
// scanner can hold it for a moment, so up to `tries` times.
async function removeLock(lock,{stat,contents,io,tries=10}){
 for(let n=1;;n++)try{
  if(stat){const current=await io.lstat(lock,{bigint:true});if(!current.isFile()||current.ino!==stat.ino||current.dev!==stat.dev)return;}
  // Virtual drives can reuse file IDs, so the contents must match too.
  if(contents!==undefined&&await io.readFile(lock,'utf8')!==contents)return;
  await io.unlink(lock);return;
 }catch(error){if(!BUSY.has(error.code)||n>=tries)return;await sleep(20*n);}
}
// Take `lock` for this process and resolve to the function that lets go of it. While another process holds it, or the system refuses for
// a moment (a scanner, a sync client, a lock that is just being deleted), try again every `wait` ms, 250 times.
async function claimLock(lock,{io,wait=20,busy}){
 const owner=JSON.stringify({...ownerRecord(),token:randomUUID()}),candidate=path.join(path.dirname(lock),'.'+randomUUID()+'.tmp');
 let exclusive=false,refused=null;
 try{
  // A complete owner record is published in one step, also when the app ends during it.
  await io.writeFile(candidate,owner,{flag:'wx'});
  const made=await io.stat(candidate,{bigint:true}),ahead=Number(made.mtimeMs)-Date.now();   // a shared drive has a clock of its own: a lock's age is told by that one
  for(let n=0;n<250;n++){
   let handle,stat;
   try{
    // Some drives have no hard links (Windows cloud drives report EISDIR). There the lock is made in place, never over another one.
    if(!exclusive)try{await io.link(candidate,lock);return ()=>removeLock(lock,{stat:made,contents:owner,io});}catch(error){if(!NO_LINKS.has(error.code))throw error;exclusive=true;}
    handle=await io.open(lock,'wx');
   }catch(error){
    if(BUSY.has(error.code))refused=error;
    else if(error.code!=='EEXIST')throw error;
    else{
     refused=null;stat=await io.lstat(lock,{bigint:true}).catch(()=>null);
     if(stat&&!stat.isFile())throw error;
     const contents=stat&&await io.readFile(lock,'utf8').catch(()=>null);
     if(contents!=null){
      let running;
      try{const record=JSON.parse(contents);if(!Number.isInteger(record.pid)||record.pid<=0)throw Error('Invalid owner');running=ownerRunning(record,Number(stat.mtimeMs),Date.now()+ahead);}
      catch{running=Date.now()+ahead-Number(stat.mtimeMs)<=1000;}
      if(!running)await removeLock(lock,{stat,contents,io,tries:1});
     }
    }
    await sleep(wait);continue;
   }
   // Without hard links (exFAT, FAT32) macOS numbers an empty file only for now: the number to let go by is read after the write.
   // A write that failed may or may not have changed it, so it is asked of the handle, which is still this file.
   try{
    try{stat=await handle.stat({bigint:true});await handle.writeFile(owner);stat=await handle.stat({bigint:true});}
    catch(error){if(stat)stat=await handle.stat({bigint:true}).catch(()=>stat);throw error;}
    finally{await handle.close();}
   }catch(error){
    // What is removed must hold nothing but a beginning of this record: somebody else's lock stays.
    const left=stat&&await io.readFile(lock,'utf8').catch(()=>undefined);
    if(stat&&(left===undefined||owner.startsWith(left)))await removeLock(lock,{stat,contents:left,io});
    throw error;
   }
   return ()=>removeLock(lock,{stat,contents:owner,io});
  }
  throw refused||Error(busy);
 }finally{await removeLock(candidate,{io});}
}
module.exports={ownerRunning,ownerRecord,processOf,claimLock};
