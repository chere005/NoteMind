'use strict';
// Putting a finished temporary file in the place of a person's file (docs/NM-FORMAT-v2.md section 7.5). No file system replaces a file only if
// it is still the one that was checked, so another program's version can arrive in between. What was replaced is therefore taken out whole and
// looked at: macOS and Linux swap the two files in one step; elsewhere, and on a drive that cannot, the old file gets a second name first.
// Another program's version goes back to its place, and the caller checks again. Written to later, by a program that still had it open, it
// becomes a file beside, and the person is told. The target is never missing.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),{randomUUID,createHash}=require('node:crypto'),{isMainThread,threadId,BroadcastChannel,setEnvironmentData,getEnvironmentData}=require('node:worker_threads'),shortNames=require('./short-names.cjs');
const TRANSIENT=new Set(['EPERM','EBUSY','EACCES']),CANNOT=new Set(['EINVAL','ENOTSUP','EOPNOTSUPP','ENOSYS','EXDEV','EPERM','ENOTTY']),TRIES=5,LOOKS=10,PATIENCE=200;
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// What tests put other things into: `step(name,{temp,file})` runs between two steps, `native` null is a drive that cannot swap, and `io` (node:fs/promises)
// does the rename or removal alone, for tests of what the callers do when it is refused or takes long. `hold` and `write` are those of windows(), null
// where there is none.
const seams={fs,platform:process.platform,native:undefined,hold:undefined,write:undefined,alone:undefined,step:null,io:null,lookMs:3000};
// ---------- the system calls Node does not have ----------
let bound;
const native=()=>seams.native!==undefined?seams.native:system();
function system(){
 if(bound!==undefined)return bound;
 bound=null;
 try{
  if(process.platform==='win32')return bound=windows();
  if(!['darwin','linux'].includes(process.platform))return bound;
  const koffi=require('koffi'),mac=process.platform==='darwin',lib=koffi.load(mac?'/usr/lib/libSystem.B.dylib':'libc.so.6');
  const call=lib.func('int '+(mac?'renameatx_np':'renameat2')+'(int fromfd, const char* from, int tofd, const char* to, unsigned int flags)'),names=new Map(Object.entries(koffi.os.errno).map(([name,number])=>[number,name])),cwd=mac?-2:-100;
  // Null when it is done, else the name of the error.
  const run=flags=>(from,to)=>{if(call(cwd,path.resolve(from),cwd,path.resolve(to),flags)===0)return null;const number=koffi.errno();return names.get(number)||'E'+number;};
  bound={swap:run(2),exclusive:run(mac?4:1)};
 }catch{}
 return bound;
}
// What a thread has open past Node's own list (windows()). Node closes the rest when it ends a worker in the middle of its work; these stand in a
// table all threads share, and the main thread closes them: rows of thread + 1, kind, number.
const DESCRIPTOR=1,HANDLE=2,ROWS=64,TABLE='notemind-open';
let table=null;
if(process.platform==='win32'){
 table=isMainThread?new Int32Array(new SharedArrayBuffer(ROWS*12)):getEnvironmentData(TABLE)||null;
 if(isMainThread){setEnvironmentData(TABLE,table);process.on('worker',worker=>{const {threadId}=worker;worker.once('exit',()=>abandoned(threadId));});}
}
function remember(kind,number){
 for(let row=0;table&&row<table.length;row+=3)if(Atomics.compareExchange(table,row,0,-1)===0){table[row+1]=kind;table[row+2]=number;Atomics.store(table,row,threadId+1);return row;}
 return -1;
}
const forget=row=>{if(row>=0)Atomics.store(table,row,0);};
function abandoned(thread){for(let row=0;row<table.length;row+=3)if(Atomics.load(table,row)===thread+1){const kind=table[row+1],number=table[row+2];forget(row);quietly(()=>system().shut[kind](number));}}
// Windows renames in one step too, and a program that watches the folder sees one rename (a sync program would else take the file for a new one).
// That the name must be free is only certain on this computer's own drives: seen on a network share, the same call replaces the file there.
function windows(){
 const koffi=require('koffi'),lib=koffi.load('kernel32.dll'),names={2:'ENOENT',3:'ENOENT',5:'EPERM',17:'EXDEV',32:'EBUSY',33:'EBUSY',80:'EEXIST',183:'EEXIST'};
 const move=lib.func('int __stdcall MoveFileExW(const char16_t* from, const char16_t* to, uint32_t flags)'),error=lib.func('uint32_t __stdcall GetLastError()');
 const rootOf=lib.func('int __stdcall GetVolumePathNameW(const char16_t* file, void* root, uint32_t length)'),type=lib.func('uint32_t __stdcall GetDriveTypeW(const void* root)');
 const about=lib.func('int __stdcall GetVolumeInformationW(const void* root, void* name, uint32_t length, void* serial, void* longest, void* flags, void* system, uint32_t size)'),full=file=>path.toNamespacedPath(path.resolve(file));
 const open=lib.func('intptr_t __stdcall CreateFileW(const char16_t* file, uint32_t access, uint32_t share, void* security, uint32_t how, uint32_t flags, intptr_t model)'),close=lib.func('int __stdcall CloseHandle(intptr_t handle)');
 // libuv is in Node and Electron themselves. Node keeps a list of what a worker opened, and warns of a close of anything else: closed past it.
 const uv=quietly(()=>{const self=koffi.load(null);return {open:self.func('int uv_open_osfhandle(intptr_t handle)'),close:self.func('int uv_fs_close(void* loop, void* request, int fd, void* done)'),clean:self.func('void uv_fs_req_cleanup(void* request)'),room:self.func('size_t uv_req_size(int type)')};});
 const shut={[DESCRIPTOR](fd){const request=Buffer.alloc(Number(uv.room(6)));uv.close(null,request,fd,null);uv.clean(request);},[HANDLE](handle){close(handle);}};
 // Returns what closes it, once.
 const owned=(kind,number)=>{const row=remember(kind,number);let done=false;return ()=>{if(done)return;done=true;forget(row);shut[kind](number);};};
 return {swap:null,shut,
  // Open, and as long as it is, nobody can open the file to write into it (FILE_SHARE_READ and FILE_SHARE_DELETE only), nor another NoteMind hold it to
  // replace it at the same moment: for that it is open to write too, where it may be. Returns what closes it, 'EBUSY' while somebody has the file open
  // to write, null when it cannot be held.
  hold(file){let handle=open(full(file),0xC0000000,5,null,3,0,0);if(Number(handle)===-1&&error()===5)handle=open(full(file),0x80000000,5,null,3,0,0);if(Number(handle)===-1)return error()===32?'EBUSY':null;return owned(HANDLE,Number(handle));},
  // Open to read and write, and as long as it is, others read the file, before and after, but nobody else can open it to write or delete it
  // (FILE_SHARE_READ only). {fd, sync, close}; 'EBUSY' while somebody has it open to write, null when it cannot be opened like this.
  write(file){
   if(!uv)return null;
   const handle=open(full(file),0xC0000000,1,null,3,0,0);if(Number(handle)===-1)return error()===32?'EBUSY':null;
   const fd=uv.open(handle);if(fd<0){close(handle);return null;}
   const end=owned(DESCRIPTOR,fd);return {fd,sync:()=>new Promise((resolve,reject)=>fs.fsync(fd,error=>error?reject(error):resolve())),close:async()=>end()};
  },
  exclusive:(from,to)=>move(full(from),full(to),0)?null:names[error()]||'ENOTSUP',sure(file){
  const root=Buffer.alloc(2048),system=Buffer.alloc(64);
  return !!rootOf(full(file),root,1024)&&[2,3].includes(type(root))&&!!about(root,null,0,null,null,null,system,32)&&/^(NTFS|ReFS)\0/.test(system.toString('utf16le'));
 }};
}
const failed=(code,call,from,to)=>Object.assign(Error(code+': '+call+" '"+from+"' -> '"+to+"'"),{code,syscall:call,path:from,dest:to});
// A drive that refuses our own rename while the file is held (NTFS, a network share), twice in a row: not held there again while NoteMind runs.
const stiff=new Map(),driveOf=(file,before)=>before.dev+'|'+path.parse(path.resolve(file)).root.toLowerCase();
function hold(file,before){
 const take=seams.hold!==undefined?seams.hold:system()?.hold;
 const got=take&&!(stiff.get(driveOf(file,before))>=2)?quietly(()=>take(file)):null;if(got&&got!=='EBUSY')nobody(file);return got;
}
// Whether nobody else may write the file while it is written in place: on Windows, everywhere but on the computer's own drives. There an append is one
// step; a cloud drive has been seen to write two programs' appends over each other, and a network share refuses them.
const alone=file=>seams.alone!==undefined?seams.alone:process.platform==='win32'&&quietly(()=>system()?.sure(file))===false;
// Who has the file open to write is waited for, 200 ms at most and once for as long as that lasts (`staying`, which the workers that pack are told).
const staying=new Map(),keyOf=file=>path.resolve(file).toLowerCase(),nobody=file=>{if(staying.has(keyOf(file)))staying.set(keyOf(file),false);};
async function patiently(file,run){
 for(const since=Date.now();;){
  const got=await run();if(got!=='EBUSY'){nobody(file);return got;}
  if(Date.now()-since>=PATIENCE||staying.get(keyOf(file))){staying.set(keyOf(file),true);return got;}
  await sleep(20);
 }
}
// The file open to write in place while others can only read it (windows().write); null where that cannot be.
async function beside(file){
 const open=seams.write!==undefined?seams.write:system()?.write;if(!open||!alone(file))return null;
 const got=await patiently(file,()=>quietly(()=>open(file)));return got==='EBUSY'?null:got||null;
}
// ---------- which file it is ----------
// Never the time of its last status change: a second name or a move changes that.
const factsOf=stat=>({dev:String(stat.dev),ino:String(stat.ino),size:String(stat.size),mtimeNs:String(stat.mtimeNs),...(stat.isSymbolicLink()?{link:true}:{})});
function look(file){try{return factsOf(seams.fs.lstatSync(file,{bigint:true}));}catch(error){if(['ENOENT','ENOTDIR'].includes(error.code))return null;throw error;}}
const node=(a,b)=>a.dev===b.dev&&a.ino===b.ino,alike=(a,b)=>!!a&&!!b&&a.size===b.size&&a.mtimeNs===b.mtimeNs;
const same=(a,b)=>a===null||b===null?a===b:alike(a,b)&&node(a,b);
// Whether what is at a path is the file we put there: some drives number a file anew at its new name, others correct its time later.
const landed=(own,now)=>!!now&&own.size===now.size&&(own.mtimeNs===now.mtimeNs||node(own,now));
// ---------- an open file whose name another one has taken ----------
// Some drives end it (seen on a cloud drive: ENOENT or UNKNOWN when it is read or written, EINVAL when it is asked about; ESTALE on network drives).
const ENDED=new Set(['ENOENT','EINVAL','EBADF','EPERM','UNKNOWN','ESTALE']),ON_OPEN=new Set(['read','fstat','write','close','fsync','fdatasync','ftruncate']);
const ended=error=>ENDED.has(error?.code)&&ON_OPEN.has(error.syscall);
// Whether that is why: the path leads to another file than number `ino`, or to none in a folder that is there. Windows may number the drive
// differently for an open file.
function lostTo(error,file,ino){if(ino===undefined||!ended(error))return false;const now=quietly(()=>look(file));return now===null?!away(file):!!now&&now.ino!==String(ino);}
// While a file is written: it is only taken for deleted while its folder is there. Without that the folder's error, else null.
function away(file){try{seams.fs.statSync(path.dirname(path.resolve(file)));return null;}catch(error){return error;}}
// Whether the drive itself is away: the error of the place it is at, else null. A folder that somebody deleted or renamed is no drive that went away.
const MOUNTED=/^\/(?:Volumes|mnt|media|run\/media\/[^/]+)\/[^/]+/;
function unplugged(file){
 const full=path.resolve(file),at=process.platform==='win32'?path.parse(full).root:MOUNTED.exec(full)?.[0];
 if(at)try{seams.fs.statSync(at);}catch(error){return error;}
 return null;
}
// Whether `error` says that `file` is not there, alone or with its folder: nothing else that keeps it from being read does.
const absent=(error,file)=>['ENOENT','ENOTDIR'].includes(error?.code)&&!unplugged(file);
const movedOn=more=>Object.assign(Error('The file changed while it was being opened. Open it again to load the newer version.'),{code:'MOVED_ON',...more});
// Reading that starts again from the path, with the file that is there now. Windows: one that somebody holds just then is waited for, `patience` ms.
const heldNow=error=>seams.platform==='win32'&&error?.syscall==='open'&&TRANSIENT.has(error.code);
async function afresh(run,{attempts=4,patience=PATIENCE}={}){
 for(let n=1,since=Date.now();;)try{return await run();}catch(error){
  if(heldNow(error)&&Date.now()-since<patience){await sleep(20);continue;}
  if(n++>=attempts||error?.code!=='MOVED_ON'&&!ended(error))throw error;
 }
}
function afreshSync(run){for(const since=Date.now();;)try{return run();}catch(error){if(!heldNow(error)||Date.now()-since>=PATIENCE)throw error;Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,20);}}
// What is in a file, to tell a corrected time from another version. All of it: a program can write into an archive and leave its directory as it was.
// Null for a long one: then a time alone counts as another version.
const WHOLE=64*1024*1024;
async function contentOf(file){
 const handle=await fs.promises.open(file,'r'),hash=createHash('sha256'),piece=Buffer.allocUnsafe(1024*1024);
 try{if((await handle.stat()).size>WHOLE)return null;for(;;){const {bytesRead}=await handle.read(piece,0,piece.length,null);if(!bytesRead)return {sha256:hash.digest('hex')};hash.update(piece.subarray(0,bytesRead));}}finally{await handle.close();}
}
const holdsKnown=(file,known)=>!!known?.sha256&&!!quietly(()=>createHash('sha256').update(fs.readFileSync(file)).digest('hex')===known.sha256);
// `place` has the file that was checked: by its facts or, where only its time is another one, by its content.
function unchanged(place,before,known,now=look(place)){return alike(now,before)||!!now&&!!before&&now.size===before.size&&holdsKnown(place,known)&&alike(look(place),now);}
// ---------- the files taken out ----------
// A worker thread (a pack, an export) replaces files too, and ends directly afterwards: the main thread tells it the folder and takes over the rest.
let folder=null,channel=null;const NAME='notemind-replaced';
function root(){
 if(!isMainThread)return folder||=getEnvironmentData(NAME)||require('./nm-document.cjs').defaultReplacedRoot();
 if(!folder){folder=require('./nm-document.cjs').defaultReplacedRoot();setEnvironmentData(NAME,folder);}
 if(!channel){channel=new BroadcastChannel(NAME);channel.onmessage=event=>later(event.data);channel.unref();}
 return folder;
}
const useFolder=value=>{folder=value||null;if(isMainThread)setEnvironmentData(NAME,folder??undefined);};
const quietly=run=>{try{return run();}catch{return undefined;}};
// The name tells what it is without a record too (no room for one on NoteMind's own disk, a power cut). Several sync programs leave out names that
// start with .~ or end in .tmp.
const BESIDE=/^\.~?(.+)\.[0-9a-f]{8}-([0-9a-z]+)-([0-9a-z]+)\.tmp$/,besideName=({file,id,before})=>shortNames.beside(file,'.'+id.slice(0,8)+'-'+BigInt(before.size).toString(36)+'-'+BigInt(before.mtimeNs).toString(36)+'.tmp','.~');
// Flushed (2 to 5 ms): after a power cut an empty record would tell nothing.
const note=record=>quietly(()=>{seams.fs.writeFileSync(record.journal,JSON.stringify(record),{flush:true});return true;});
const recordOf=(file,before,more)=>{const id=randomUUID();return {id,file:path.resolve(file),before,known:null,pid:process.pid,host:os.hostname(),started:new Date().toISOString(),journal:path.join(root(),id+'.json'),...more};};
// A file of which there is another one by now, and that cannot be removed at the moment: later, or at the next start.
const surplusRecord=(file,hold,before)=>{const record=recordOf(file,before,{temp:hold,hold,own:before});quietly(()=>seams.fs.mkdirSync(root(),{recursive:true,mode:0o700}));note(record);return record;};
const surplus=(file,hold,before)=>later(surplusRecord(file,hold,before));
// Written before the step, so that a start after a crash finds what was in the middle of it. A full disk is no reason not to save.
function begin(temp,file,before,own,known){
 const dir=root(),record=recordOf(file,before,{temp:path.resolve(temp),own,known:known||null});
 const near=quietly(()=>{seams.fs.mkdirSync(dir,{recursive:true,mode:0o700});return String(seams.fs.statSync(dir,{bigint:true}).dev)===own.dev;});
 // In our own folder where that is on the same drive and the record is there, else hidden beside the file.
 const beside=besideName(record);record.hold=near?path.join(dir,path.basename(beside)):beside;if(!note(record))record.hold=beside;
 return record;
}
const end=record=>{if(record)quietly(()=>seams.fs.unlinkSync(record.journal));};
function take(record){
 const {fs}=seams,moved=to=>quietly(()=>{fs.renameSync(record.temp,to);return true;});
 if(moved(record.hold))return record;
 // Never left under the temporary name: whoever made that removes it.
 const near=besideName(record);record.hold=moved(near)?near:record.temp;
 note(record);return record;
}
// ---------- one try ----------
// Everything here is synchronous: from the last comparison to the step there is no other work. {done, own, held}, or {done:false} when the file is
// not `before` (any more): the caller checks again. `superseded`: ours was in place and another version already took that. `exposed`: ours was in
// place for an instant, where another program may have opened it. In both, what NoteMind has is not in the file (`unsaved`).
// `held`: hold the file (hold above) from the last comparison to the rename, where there will be nothing to look at afterwards.
function commit(temp,file,before,known,held=false){
 const {fs}=seams,step=name=>seams.step?.(name,{temp,file}),own=look(temp);if(!own)throw failed('ENOENT','rename',temp,file);
 if(!before){const placed=placeNew(temp,file,()=>step('compared'));if(placed)step('replaced');return {done:placed,own,held:null};}
 const record=before.link?null:begin(temp,file,before,own,known),no=more=>{end(record);return {done:false,...more};};
 const here=()=>{const now=look(file);return same(now,before)||!!now&&node(now,before)&&unchanged(file,before,known,now);};
 try{
  const swap=record&&native()?.swap;
  if(swap){
   if(!here())return no();
   step('compared');
   const code=swap(temp,file);
   if(code===null){
    step('replaced');
    // The temporary name now has their file: from here on nothing may fail and leave it to be cleaned up.
    const at=place=>quietly(()=>look(place));const now=at(temp);if(now&&node(now,before)&&quietly(()=>unchanged(temp,before,known,now)))return {done:true,own,held:take(record)};
    if(landed(own,at(file))&&swap(temp,file)===null){if(landed(own,at(temp)))return {done:false,exposed:take({...record,before:own,known:null,unsaved:true})};}   // theirs is back in its place
    // A third version took the place of ours meanwhile. The one it did not see is kept.
    return {done:false,superseded:true,held:take({...record,unsaved:true})};
   }
   if(code==='ENOENT')return no();
   if(!CANNOT.has(code))throw failed(code,'rename',temp,file);
  }
  let linked=false,release=null;
  if(record)try{fs.linkSync(file,record.hold);linked=true;}catch(error){if(error.code==='ENOENT')return no();}   // no second names on this drive: the rest is done
  // A second name that cannot be removed now keeps its record, and is removed later.
  let stuck=false;const drop=()=>{if(linked)try{fs.unlinkSync(record.hold);}catch{stuck=true;later(record);}};
  if(record&&!linked&&held){release=hold(file,before);if(release==='EBUSY')throw Object.assign(failed('EBUSY','open',file,file),{writing:true});}
  try{
   if(linked&&!unchanged(record.hold,before,known)||!here()){drop();return stuck?{done:false}:no();}
   step('compared');
   try{fs.renameSync(temp,file);if(release)stiff.delete(driveOf(file,before));}
   catch(error){
    if(!release||!TRANSIENT.has(error.code)){drop();if(stuck)error.stuck=true;throw error;}
    // Perhaps because it is held: without that, compared again.
    stiff.set(driveOf(file,before),(stiff.get(driveOf(file,before))||0)+1);release();release=null;
    if(!here())return no();
    try{fs.renameSync(temp,file);}catch(again){throw Object.assign(again,{held:true});}
   }
  }finally{release?.();}
  step('replaced');
  if(!linked){end(record);return {done:true,own,held:null};}
  if(!quietly(()=>unchanged(record.hold,before,known))&&landed(own,quietly(()=>look(file))))try{
   fs.linkSync(file,temp);fs.renameSync(record.hold,file);
   return landed(own,quietly(()=>look(temp)))?{done:false,exposed:take({...record,before:own,known:null,unsaved:true})}:{done:false,superseded:true,held:take({...record,unsaved:true})};   // ours was written into while it was there: that is kept
  }catch{quietly(()=>node(look(temp),look(file))&&fs.unlinkSync(temp));}   // held open there (Windows): it is kept instead
  return {done:true,own,held:record};
 }catch(error){if(!error.stuck)end(record);throw error;}
}
// Give `from` the free name `to`: false when there is something (by now).
function placeNew(from,to,between){
 const {fs}=seams,taken=()=>{const there=look(to);if(!there)return false;const own=look(from);return !own||!node(own,there);};
 if(taken())return false;
 between?.();
 const {exclusive,sure=()=>true}=native()||{},certain=!!exclusive&&!!quietly(()=>sure(to));
 if(certain){const code=exclusive(from,to);if(code===null)return true;if(code==='EEXIST'){if(taken())return false;}else if(!CANNOT.has(code)||code==='EXDEV')throw failed(code,'rename',from,to);}
 if(!look(to)&&quietly(()=>fs.lstatSync(from).isFile())){
  let linked=false;try{fs.linkSync(from,to);linked=true;}catch(error){if(error.code==='EEXIST')return false;}   // no second names on this drive
  if(linked){
   // The new name goes again only while the file is at its old one too.
   try{fs.unlinkSync(from);}catch(error){const there=quietly(()=>look(from));if(!there||!node(there,quietly(()=>look(to))||{}))return true;quietly(()=>fs.unlinkSync(to));throw error;}
   return true;
  }
 }
 if(taken())return false;
 // Not certain, but never worse than a rename that replaces.
 if(exclusive&&!certain){const code=exclusive(from,to);if(code===null)return true;if(code==='EEXIST'&&taken())return false;if(!CANNOT.has(code)&&code!=='EEXIST'||code==='EXDEV')throw failed(code,'rename',from,to);}
 fs.renameSync(from,to);return true;
}
// ---------- the whole thing ----------
const changed=file=>Object.assign(Error('"'+path.basename(file)+'" was changed by another program at the same moment, so it was not replaced. Try again.'),{code:'FILE_CHANGED'});
// `verify(attempt)` throws unless the file is the one that may be replaced; without it that is the file as it is now, or as `seen` (look) says.
// `fence` is the last thing before the step, and synchronous. `known` ({sha256}) tells the replaced content from another one.
// Resolves to {own, landed}: what the new file is, and whether it is (still) what the path leads to.
async function replaceFile(temp,file,{verify=null,fence=null,known=null,seen,attempts=10}={}){
 const {platform}=seams,given=known;let refused=0,waited=0,held=true,tries=0,exposed=null,read=null,checked=null;
 if(!verify&&seen===undefined)seen=look(file);
 for(;;){
  let result,before;
  try{
   before=look(file);
   // Read before the check, so that it is the content that was checked.
   if(!given&&before&&!before.link&&!same(read,before)){known=await contentOf(file).catch(()=>null);read=same(look(file),before)?before:null;if(!read)known=null;}
   if(verify)await verify(tries+refused+waited);else if(same(before,seen))checked=known;else if(!before||!seen||!node(before,seen)||!unchanged(file,seen,checked,before))throw changed(file);
   await seams.step?.('checked',{temp,file});
   if(exposed){seams.fs.copyFileSync(exposed.hold,temp,fs.constants.COPYFILE_FICLONE);exposed=null;}
   fence?.();
   result=seams.io?await simply(temp,file,before):commit(temp,file,before,known,held);
  }catch(error){
   if(before&&(lostTo(error,file,before.ino)||error.code==='MOVED_ON')){if(++tries>=TRIES)throw changed(file);continue;}
   // Another program is writing. After that time it is done as where nothing can be held.
   if(error.writing){if(++waited>3||await patiently(file,()=>{const got=hold(file,before);if(typeof got==='function')got();return got;})==='EBUSY')held=false;continue;}
   if(error.held)held=false;
   // Windows: antivirus and indexers hold files briefly, for the check as well as for the step.
   if(platform!=='win32'||!TRANSIENT.has(error.code)||refused>=attempts)throw error;
   if(quietly(()=>seams.fs.statSync(file).isDirectory()))throw Object.assign(Error('EISDIR: illegal operation on a directory, rename'),{code:'EISDIR'});
   await sleep(20*++refused);continue;
  }
  if(result.held)later(result.held);
  if(result.exposed)later(exposed=result.exposed);
  if(result.done){const now=look(file);seams.step?.('done',{temp,file});return {own:result.own,landed:landed(result.own,now)};}
  if(result.superseded||++tries>=TRIES){await verify?.(tries+refused+waited);throw changed(file);}
 }
}
async function simply(temp,file,before){const own=look(temp);if(!before&&look(file))return {done:false};await seams.io.rename(temp,file);return {done:true,own,held:null};}
// Rename to a name that is free, at the moment of the rename too.
function moveNew(from,to){
 const taken=()=>Object.assign(Error('An item already exists at '+to),{code:'EEXIST'}),there=seams.io&&look(to);
 if(there&&!node(there,look(from)||{}))throw taken();
 if(seams.io)return seams.io.rename(from,to);
 if(!placeNew(from,to))throw taken();
}
// Remove a file only if it is `expected` (look): it is taken away first and looked at then. False when it is another one, which is back in its place.
// Once it has been taken away the file is gone for the caller, who has a copy: a removal that is refused (a scanner looks at the new name) comes later.
function removeOwned(file,expected){
 const {fs}=seams;if(!seams.io&&(!expected||!same(look(file),expected)))return false;
 const aside=besideName({file,id:randomUUID(),before:expected});
 if(seams.io)return seams.io.unlink(file).then(()=>true);
 // Written down first: ended in the middle of this, NoteMind finds at the next start what was taken away, and whether it was the expected one.
 const record=surplusRecord(file,aside,expected);
 seams.step?.('compared',{file});
 try{fs.renameSync(file,aside);}catch(error){end(record);throw error;}
 seams.step?.('aside',{file});
 if(alike(quietly(()=>look(aside)),expected)){try{fs.unlinkSync(aside);}catch{later(record);return true;}end(record);return true;}
 try{if(placeNew(aside,file)){end(record);return false;}}catch{
  // Held by the program that wrote it: a copy gets the name.
  const now=quietly(()=>look(aside));try{fs.copyFileSync(aside,file,fs.constants.COPYFILE_EXCL);if(now)surplus(file,aside,now);end(record);return false;}catch{}
 }
 if(keep({file,hold:aside,unsaved:true}))end(record);return false;   // a newer one is there already
}
// ---------- the second look ----------
const held=new Map(),kept=[];let onKept=null,watching=false;
const setOnKept=run=>{onKept=run;for(const item of run?kept.splice(0):[])run(item);};
const told=item=>{if(onKept)onKept(item);else kept.push(item);};
// A program can have had the file open since before, and write into it now.
function later(record){
 if(!isMainThread){channel||=new BroadcastChannel(NAME);channel.unref();channel.postMessage(record);return;}
 held.set(record.id,record);if(!watching){watching=true;process.on('exit',settleAll);}
 record.looks=0;record.last=record.before;if(atOnce.has(record.file))return settle(record);arm(record);
 const dir=path.dirname(record.hold);if(dir!==root()&&BESIDE.test(path.basename(record.hold))&&!searched.has(dir)){searched.add(dir);settleBeside(dir);}
}
const searched=new Set(),atOnce=new Set();
// A file that gets a password, or a project whose name is hidden: neither its old content nor a record with its name may wait here. Looked at now,
// and so is what a worker hands over a moment later.
function settleFile(file){
 file=path.resolve(file);atOnce.add(file);setTimeout(()=>atOnce.delete(file),seams.lookMs).unref?.();
 for(const record of [...held.values()])if(record.file===file)settle(record);
}
function arm(record){record.timer=setTimeout(()=>settle(record),seams.lookMs);record.timer.unref?.();}
function settle(record,{wait=true}={}){
 clearTimeout(record.timer);
 const finish=()=>{held.delete(record.id);end(record);},now=quietly(()=>look(record.hold));
 if(!now)return finish();
 const live=quietly(()=>look(record.file)),again=()=>wait&&record.looks++<LOOKS;
 // A scanner can hold it (Windows). What cannot be removed now is found by its record at the next start.
 const drop=()=>{try{seams.fs.unlinkSync(record.hold);}catch{if(again())return arm(record);held.delete(record.id);return;}finish();};
 // Only its time was corrected late (Windows does that when a file is closed): it is the content that was checked.
 if(live&&node(live,now)||quietly(()=>unchanged(record.hold,record.before,record.known,now)))return drop();
 if(!alike(now,record.last)&&again()){record.last=now;return arm(record);}   // still being written
 held.delete(record.id);if(keep(record))end(record);
}
// The process ends: what is unchanged goes now, the rest is found at the next start, when the person can be told.
function settleAll(){for(const record of [...held.values()]){clearTimeout(record.timer);const now=quietly(()=>look(record.hold));if(!now||alike(now,record.before)&&quietly(()=>{fs.unlinkSync(record.hold);return true;}))end(record);}held.clear();}
// Another program's version gets a name of its own beside the file, byte for byte. Where that cannot be made it stays, and the person is told where.
function keep({file,hold,unsaved=false}){
 const item=more=>({file,...more,...(unsaved&&{unsaved})});
 const ext=path.extname(file),{fs}=seams;let stem=path.basename(file,ext);while(Buffer.byteLength(stem+ext)>220)stem=[...stem].slice(0,-1).join('');   // room for the rest of the name
 try{
  for(let n=1;;n++){
   const copy=path.join(path.dirname(file),stem+' (from another program'+(n>1?' '+n:'')+')'+ext);
   try{if(placeNew(hold,copy)){told(item({copy}));return true;}continue;}catch(error){if(!['EXDEV','EPERM','EACCES','EBUSY'].includes(error.code))throw error;}
   const now=quietly(()=>look(hold));try{fs.copyFileSync(hold,copy,fs.constants.COPYFILE_EXCL);}catch(error){if(error.code==='EEXIST')continue;throw error;}
   told(item({copy}));try{fs.unlinkSync(hold);}catch{if(now)surplus(file,hold,now);}return true;
  }
 }catch(error){if(!quietly(()=>look(hold)))return true;told(item({copy:hold,error}));return false;}
}
// What a NoteMind that was ended left in the middle of a step: a file of ours that never got its name goes, an old file is judged like above.
function settleLeft({running=require('./lock-owner.cjs').ownerRunning}={}){
 const dir=root();let all;try{all=fs.readdirSync(dir);}catch{return 0;}
 const names=all.filter(name=>/^[0-9a-f-]{36}\.json$/.test(name)),recorded=new Set([...held.values()].map(record=>record.hold));let done=0;
 for(const name of names){
  const journal=path.join(dir,name),record=quietly(()=>JSON.parse(fs.readFileSync(journal,'utf8')));
  if(!record?.id||record.id+'.json'!==name||typeof record.file!=='string'||!record.own||!record.before){if(record===undefined&&Date.now()-(quietly(()=>fs.statSync(journal).mtimeMs)??Date.now())>60000)quietly(()=>fs.unlinkSync(journal));continue;}
  recorded.add(record.hold);
  if(held.has(record.id)||record.pid===process.pid&&record.host===os.hostname()&&Date.parse(record.started)>Date.now()-process.uptime()*1000||running(record,Date.parse(record.started)))continue;
  let left=false;
  for(const at of new Set([record.hold,record.temp])){
   const now=quietly(()=>look(at));if(!now)continue;
   const live=quietly(()=>look(record.file));
   if(at===record.temp&&same(now,record.own)||live&&node(live,now)||quietly(()=>unchanged(at,record.before,record.known,now))){if(!quietly(()=>{fs.unlinkSync(at);return true;}))left=true;continue;}
   if(!keep({file:record.file,hold:at,unsaved:!landed(record.own,live)}))left=true;
  }
  if(!left)quietly(()=>fs.unlinkSync(journal));done++;
 }
 // Without a record nobody knows which folder it came from: the old file goes, another version stays and the person is told where, once in a run.
 for(const name of all){
  const hold=path.join(dir,name),waiting=recorded.has(hold)?null:forgotten(dir,name);if(!waiting)continue;
  if(waiting.old)quietly(()=>fs.unlinkSync(hold));
  else if(!reported.has(hold)){reported.add(hold);told({file:path.join(dir,waiting.stem),copy:hold,unsaved:true,error:Error('There is no record of its folder.')});}
 }
 return done;
}
const reported=new Set();
// What a name says of a file that waits: {stem, old, now}. A minute after it got that name nobody looks at it any more.
function forgotten(dir,name){
 const [match,stem,size,time]=BESIDE.exec(name)||[],hold=path.join(dir,name),now=match&&quietly(()=>look(hold));if(!now||now.link||!(Date.now()-quietly(()=>fs.lstatSync(hold).ctimeMs)>=60000))return null;
 return {stem,now,old:BigInt(now.size).toString(36)===size&&BigInt(now.mtimeNs).toString(36)===time};
}
// The same for what waits beside the files of a folder.
function settleBeside(dir){
 let all;try{all=fs.readdirSync(dir);}catch{return;}
 const mine=new Set([...held.values()].map(record=>record.hold));
 for(const name of all){
  const hold=path.join(dir,name),waiting=mine.has(hold)?null:forgotten(dir,name);if(!waiting)continue;
  const file=path.join(dir,all.find(other=>shortNames.shortName(other)==='.'+waiting.stem)||waiting.stem),live=quietly(()=>look(file));
  if(waiting.old||live&&node(live,waiting.now))quietly(()=>fs.unlinkSync(hold));
  else keep({file,hold,unsaved:true});
 }
}
module.exports={windowsHold:file=>system()?.hold(file),alone,beside,staying,away,unplugged,absent,afresh,afreshSync,ended,lostTo,movedOn,stiff,settleFile,settleBeside,replaceFile,moveNew,removeOwned,look,same,alike,node,landed,changed,settle,settleAll,settleLeft,setOnKept,useFolder,root,seams,held};
