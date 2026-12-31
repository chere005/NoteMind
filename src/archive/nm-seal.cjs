'use strict';
// Password protection of .nm and .nmpr files (docs/NM-FORMAT-v2.md section 11). A protected file is the ordinary ZIP inside one
// encrypted envelope, so entry names, counts, sizes, ids, dates and the project tree are all hidden. The archive modules use the
// `fs` and `fsp` exported here: a path that is "covered" by an unlocked key (the file itself, its temporary siblings, its working
// folder) is encrypted when written and decrypted when read, so no plaintext copy is made by the archive layer. Every other path
// goes straight to node:fs. Keys live only in this process's memory.
const nodeFs=require('node:fs'),nodeFsp=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto'),{promisify}=require('node:util'),{beside,shortName}=require('./short-names.cjs');
const MAGIC=Buffer.from([0x4e,0x4d,0x53,0x45,0x41,0x4c,0,1]);   // "NMSEAL" 0 1
const HEADER=48,BLOCK=64*1024,TAG=16,KDF=Object.freeze({logN:17,r:8,p:1}),TTL_MS=8*60*60*1000;
const scrypt=promisify(crypto.scrypt),{afresh,afreshSync,ended}=require('./replace-file.cjs');
class SealError extends Error{constructor(message,code){super(message);this.name='SealError';this.code=code;}}
const locked=()=>new SealError('This file is password protected. Open it and enter its password first.','SEAL_LOCKED');
const damaged=()=>new SealError('The protected file is damaged.','SEAL_DAMAGED');

// ---------- keys and covered paths ----------
const keys=new Map();    // salt (hex) -> {master, salt, logN, r, p, expires}
const covers=new Map();  // normalised path -> salt (hex)
const norm=file=>{const resolved=path.resolve(file);return process.platform==='win32'||process.platform==='darwin'?resolved.toLowerCase():resolved;};
const TEMP_TAIL=/^\.[0-9a-f-]{8,36}\.(tmp|part)$/,SHORT=/^\.nm-[0-9a-f]{32}\.[0-9a-f-]{8,36}\.(tmp|part)$/,SHOWN=/[\\/]files[\\/][^\\/]+[\\/]open[\\/]/;
// The salt of the key that covers `file`, or null. A project's copy of a file for another application (files/<id>/open/) is plain.
function coverOf(file){
 if(!covers.size||typeof file!=='string')return null;
 const wanted=norm(file);
 const exact=covers.get(wanted);if(exact)return exact;
 for(const [base,salt] of covers){
  if(wanted.startsWith(base+path.sep))return SHOWN.test(wanted.slice(base.length))?null:salt;
  if(wanted.startsWith(base)){const rest=wanted.slice(base.length);if(TEMP_TAIL.test(rest)||rest.startsWith('.aside-'))return salt;continue;}
  if(path.dirname(wanted)===path.dirname(base)){const name=path.basename(wanted),held='.'+path.basename(base);if(name.startsWith(held)&&TEMP_TAIL.test(name.slice(held.length)))return salt;if(SHORT.test(name)&&name.startsWith(shortName(path.basename(base))))return salt;}
 }
 return null;
}
const cover=(file,salt)=>{if(!keys.has(salt))throw locked();covers.set(norm(file),salt);};
const uncover=file=>{covers.delete(norm(file));};
// Cover `target` with the key of `source`, when `source` is covered.
const coverLike=(target,source)=>{const salt=coverOf(source);if(salt)covers.set(norm(target),salt);return !!salt;};
const pathsOf=salt=>[...covers].filter(([,held])=>held===salt).map(([file])=>file);
const expired=(now=Date.now())=>[...keys].filter(([,entry])=>entry.expires<=now).map(([salt])=>salt);
const expiresAt=salt=>keys.get(salt)?.expires??null;
const anyKeys=()=>keys.size>0;
function forget(salt){
 const entry=keys.get(salt);if(!entry)return;
 entry.master.fill(0);keys.delete(salt);
 for(const [file,held] of covers)if(held===salt)covers.delete(file);
}
const forgetAll=()=>{for(const salt of [...keys.keys()])forget(salt);};
// For the pack worker thread.
const exportState=()=>({keys:[...keys].map(([id,e])=>[id,{...e,master:Uint8Array.from(e.master)}]),covers:[...covers]});
const importState=state=>{for(const [id,e] of state?.keys||[])keys.set(id,{...e,master:Buffer.from(e.master),salt:Buffer.from(e.salt)});for(const [file,salt] of state?.covers||[])covers.set(file,salt);};

async function derive(password,{salt,logN,r,p}){
 if(typeof password!=='string'||!password)throw new SealError('Enter a password.','SEAL_PASSWORD');
 return scrypt(password.normalize('NFC'),salt,32,{N:2**logN,r,p,maxmem:2**logN*r*256});
}
// A new key for a new password; returns its salt (hex).
async function create(password,{now=Date.now(),kdf=KDF}={}){
 const salt=crypto.randomBytes(16),master=await derive(password,{salt,...kdf});
 const id=salt.toString('hex');keys.set(id,{master,salt,...kdf,expires:now+TTL_MS});return id;
}

// ---------- the envelope ----------
function parseHeader(bytes){
 if(bytes.length<HEADER||!bytes.subarray(0,8).equals(MAGIC))return null;
 const [kdf,logN,r,p]=bytes.subarray(8,12),block=bytes.readUInt32LE(44);
 if(kdf!==1||logN<10||logN>20||!r||r>16||!p||p>4||block!==BLOCK)throw new SealError('This protected file needs a newer NoteMind.','SEAL_UNSUPPORTED');
 return {raw:Buffer.from(bytes.subarray(0,HEADER)),logN,r,p,salt:Buffer.from(bytes.subarray(12,28)),fileId:Buffer.from(bytes.subarray(28,44)),id:bytes.subarray(12,28).toString('hex')};
}
function makeHeader(entry){
 const header=Buffer.alloc(HEADER);MAGIC.copy(header);header.set([1,entry.logN,entry.r,entry.p],8);entry.salt.copy(header,12);crypto.randomBytes(16).copy(header,28);header.writeUInt32LE(BLOCK,44);return header;
}
const fileKey=(master,header)=>Buffer.from(crypto.hkdfSync('sha256',master,header.subarray(28,44),'notemind-seal-block',32));
const nonce=index=>{const iv=Buffer.alloc(12);iv.writeBigUInt64LE(BigInt(index),4);return iv;};
const aad=(header,last)=>Buffer.concat([header,Buffer.from([last?1:0])]);
function encryptBlock(key,header,index,plain,last){
 const cipher=crypto.createCipheriv('aes-256-gcm',key,nonce(index));cipher.setAAD(aad(header,last));
 return Buffer.concat([cipher.update(plain),cipher.final(),cipher.getAuthTag()]);
}
function decryptBlock(key,header,index,sealed,last){
 if(sealed.length<TAG)throw damaged();
 const cipher=crypto.createDecipheriv('aes-256-gcm',key,nonce(index));cipher.setAAD(aad(header,last));cipher.setAuthTag(sealed.subarray(sealed.length-TAG));
 try{return Buffer.concat([cipher.update(sealed.subarray(0,sealed.length-TAG)),cipher.final()]);}catch{throw damaged();}
}
// Padmé: the stored length tells no more than about the size's order of magnitude plus a few bits.
function padded(length){
 if(length<=BLOCK/16)return BLOCK/16;
 const e=Math.floor(Math.log2(length)),s=Math.floor(Math.log2(e))+1,unit=2**(e-s);
 return Math.ceil(length/unit)*unit;
}
function layout(size){
 const blocks=Math.ceil((size-HEADER)/(BLOCK+TAG)),total=size-HEADER-blocks*TAG;
 if(blocks<1||total<8||total>blocks*BLOCK||total<=(blocks-1)*BLOCK)throw damaged();
 return {blocks,total};
}
const spanOf=(size,index)=>{const at=HEADER+index*(BLOCK+TAG);return {at,length:Math.min(BLOCK+TAG,size-at)};};

// Random access to the plaintext. `fetch(at,length)` returns the stored bytes, synchronously or as a promise.
class Plain{
 constructor(header,key,size){this.header=header;this.key=key;this.size=size;Object.assign(this,layout(size));this.cache=new Map();this.length=null;this.cursor=0;}
 keep(index,sealed){
  if(sealed.length!==spanOf(this.size,index).length)throw damaged();
  const plain=decryptBlock(this.key,this.header,index,sealed,index===this.blocks-1);
  this.cache.set(index,plain);while(this.cache.size>8)this.cache.delete(this.cache.keys().next().value);
  return plain;
 }
 *walk(position,length){   // yields block numbers it needs, receives their plaintext, returns the bytes
  const out=Buffer.allocUnsafe(length);let done=0;
  while(done<length){const at=position+done,index=Math.floor(at/BLOCK),plain=this.cache.get(index)||(yield index),from=at-index*BLOCK,n=Math.min(length-done,plain.length-from);if(n<=0)throw damaged();plain.copy(out,done,from,from+n);done+=n;}
  return out;
 }
 *measure(){
  if(this.length===null){const tail=yield* this.walk(this.total-8,8),length=Number(tail.readBigUInt64LE(0));if(length>this.total-8)throw damaged();this.length=length;}
  return this.length;
 }
 runSync(steps,fetch){let step=steps.next();while(!step.done){const span=spanOf(this.size,step.value);step=steps.next(this.keep(step.value,fetch(span.at,span.length)));}return step.value;}
 async run(steps,fetch){let step=steps.next();while(!step.done){const span=spanOf(this.size,step.value);step=steps.next(this.keep(step.value,await fetch(span.at,span.length)));}return step.value;}
 *slice(position,length){const total=yield* this.measure(),n=Math.max(0,Math.min(length,total-position));return n?yield* this.walk(position,n):Buffer.alloc(0);}
}
const readFully=async(handle,at,length)=>{const buffer=Buffer.allocUnsafe(length);let done=0;while(done<length){const {bytesRead}=await handle.read(buffer,done,length-done,at+done);if(!bytesRead)break;done+=bytesRead;}return buffer.subarray(0,done);};
const readFullySync=(fd,at,length)=>{const buffer=Buffer.allocUnsafe(length);let done=0;while(done<length){const n=nodeFs.readSync(fd,buffer,done,length-done,at+done);if(!n)break;done+=n;}return buffer.subarray(0,done);};
function plainFor(headBytes,size){
 const header=parseHeader(headBytes);if(!header)return null;
 const entry=keys.get(header.id);if(!entry)throw locked();
 return new Plain(header.raw,fileKey(entry.master,header.raw),size);
}
const sized=(stat,length)=>Object.assign(Object.create(Object.getPrototypeOf(stat)),stat,{size:typeof stat.size==='bigint'?BigInt(length):length});

class SealReader{
 constructor(handle,plain){this.handle=handle;this.plain=plain;this.fetch=(at,length)=>readFully(handle,at,length);}
 async read(buffer,offset=0,length=buffer.length-offset,position=null){
  const at=position??this.plain.cursor,bytes=await this.plain.run(this.plain.slice(at,length),this.fetch);
  bytes.copy(buffer,offset);if(position===null||position===undefined)this.plain.cursor=at+bytes.length;
  return {bytesRead:bytes.length,buffer};
 }
 async readFile(){const length=await this.plain.run(this.plain.measure(),this.fetch);return this.plain.run(this.plain.slice(0,length),this.fetch);}
 async stat(options){return sized(await this.handle.stat(options),await this.plain.run(this.plain.measure(),this.fetch));}
 close(){this.plain.cache.clear();return this.handle.close();}
}
// Sequential writing: blocks are encrypted as they fill; the padding and the real length are written when the file is finished.
class SealWriter{
 constructor(handle,header,key){this.handle=handle;this.header=header;this.key=key;this.held=[];this.heldBytes=0;this.length=0;this.index=0;this.at=HEADER;this.finished=false;this.started=false;}
 async put(bytes,position){let done=0;while(done<bytes.length){const {bytesWritten}=await this.handle.write(bytes,done,bytes.length-done,position+done);if(!bytesWritten)throw Error('The file write stopped.');done+=bytesWritten;}}
 async emit(plain,last){
  if(!this.started){await this.put(this.header,0);this.started=true;}
  const sealed=encryptBlock(this.key,this.header,this.index++,plain,last);await this.put(sealed,this.at);this.at+=sealed.length;
 }
 async take(bytes){
  if(!bytes.length)return;
  this.held.push(Buffer.from(bytes));this.heldBytes+=bytes.length;
  if(this.heldBytes<=BLOCK)return;
  const all=Buffer.concat(this.held);let at=0;
  while(all.length-at>BLOCK){await this.emit(all.subarray(at,at+BLOCK),false);at+=BLOCK;}
  this.held=[Buffer.from(all.subarray(at))];this.heldBytes=all.length-at;
 }
 async write(buffer,offset=0,length=buffer.length-offset,position=null){
  if(this.finished||position!==null&&position!==undefined&&position!==this.length)throw Error('A protected file is written from start to end.');
  await this.take(buffer.subarray(offset,offset+length));this.length+=length;return {bytesWritten:length,buffer};
 }
 async writeFile(data){const bytes=typeof data==='string'?Buffer.from(data):Buffer.from(data.buffer,data.byteOffset,data.byteLength);await this.write(bytes,0,bytes.length,null);}
 async finish(){
  if(this.finished)return;this.finished=true;
  let zeros=padded(this.length+8)-this.length-8;const blank=Buffer.alloc(Math.min(zeros,BLOCK));
  while(zeros>0){const n=Math.min(zeros,blank.length);await this.take(blank.subarray(0,n));zeros-=n;}
  const tail=Buffer.alloc(8);tail.writeBigUInt64LE(BigInt(this.length));await this.take(tail);
  await this.emit(Buffer.concat(this.held),true);this.held=[];
 }
 async sync(){await this.finish();await this.handle.sync();}
 async stat(options){return this.handle.stat(options);}
 async close(){try{await this.finish();}finally{await this.handle.close();}}
}

// ---------- the file system the archive modules use ----------
async function openSealed(file,flags,mode){
 const salt=coverOf(file);
 if(!salt)return nodeFsp.open(file,flags,mode);
 if(flags==='w'||flags==='wx'){
  const entry=keys.get(salt),header=makeHeader(entry),handle=await nodeFsp.open(file,flags,0o600);
  return new SealWriter(handle,header,fileKey(entry.master,header));
 }
 const handle=await nodeFsp.open(file,flags,mode);
 if(flags!==undefined&&flags!=='r')return handle;   // 'r+' is only used to flush
 try{const {size}=await handle.stat(),plain=plainFor(await readFully(handle,0,Math.min(HEADER,size)),size);return plain?new SealReader(handle,plain):handle;}
 catch(error){await handle.close();throw error;}
}
const encodingOf=options=>typeof options==='string'?options:options?.encoding;
const readFileSealed=(file,options)=>typeof file==='string'?afresh(()=>readWhole(file,options)):readWhole(file,options);
async function readWhole(file,options){
 if(!coverOf(file))return nodeFsp.readFile(file,options);
 const handle=await openSealed(file,'r');
 try{const bytes=await handle.readFile(),encoding=encodingOf(options);return encoding?bytes.toString(encoding):bytes;}finally{await handle.close();}
}
async function writeFileSealed(file,data,options){
 if(!coverOf(file))return nodeFsp.writeFile(file,data,options);
 const handle=await openSealed(file,options?.flag==='wx'?'wx':'w');
 try{await handle.writeFile(data);}finally{await handle.close();}
}
const statSealed=(file,options)=>afresh(()=>statNow(file,options));
async function statNow(file,options){
 const stat=await nodeFsp.stat(file,options);
 if(!coverOf(file)||!stat.isFile())return stat;
 const handle=await openSealed(file,'r');
 try{return handle instanceof SealReader?await handle.stat(options):stat;}finally{await handle.close();}
}
async function copyFileSealed(from,to,mode){
 if(!coverOf(from)&&!coverOf(to))return nodeFsp.copyFile(from,to,mode);
 await writeFileSealed(to,await readFileSealed(from),mode&nodeFs.constants.COPYFILE_EXCL?{flag:'wx'}:undefined);
}
const fsp=Object.assign(Object.create(nodeFsp),{open:openSealed,readFile:readFileSealed,writeFile:writeFileSealed,stat:statSealed,copyFile:copyFileSealed});

const syncReaders=new Map();let syncSerial=-2;
function openSync(file,flags,mode){
 if(!coverOf(file)||flags!=='r')return nodeFs.openSync(file,flags,mode);
 const fd=nodeFs.openSync(file,'r');
 try{const {size}=nodeFs.fstatSync(fd),plain=plainFor(readFullySync(fd,0,Math.min(HEADER,size)),size);if(!plain)return fd;const token=syncSerial--;syncReaders.set(token,{fd,plain});return token;}
 catch(error){nodeFs.closeSync(fd);throw error;}
}
const plainReadSync=(reader,position,length)=>reader.plain.runSync(reader.plain.slice(position,length),(at,n)=>readFullySync(reader.fd,at,n));
function readSync(fd,buffer,offset,length,position){
 const reader=syncReaders.get(fd);if(!reader)return nodeFs.readSync(fd,buffer,offset,length,position);
 const bytes=plainReadSync(reader,position??reader.plain.cursor,length);bytes.copy(buffer,offset);
 if(position===null||position===undefined)reader.plain.cursor+=bytes.length;
 return bytes.length;
}
function closeSync(fd){const reader=syncReaders.get(fd);if(!reader)return nodeFs.closeSync(fd);syncReaders.delete(fd);nodeFs.closeSync(reader.fd);}
function withReaderSync(file,use){
 const fd=openSync(file,'r');try{const reader=syncReaders.get(fd);return reader?use(reader):null;}finally{closeSync(fd);}
}
function readFileSync(file,options){
 if(coverOf(file)){
  const bytes=withReaderSync(file,reader=>plainReadSync(reader,0,reader.plain.runSync(reader.plain.measure(),(at,n)=>readFullySync(reader.fd,at,n))));
  if(bytes){const encoding=encodingOf(options);return encoding?bytes.toString(encoding):bytes;}
 }
 return nodeFs.readFileSync(file,options);
}
function statSync(file,options){
 const stat=nodeFs.statSync(file,options);
 if(!stat||!coverOf(file)||!stat.isFile())return stat;
 const length=withReaderSync(file,reader=>reader.plain.runSync(reader.plain.measure(),(at,n)=>readFullySync(reader.fd,at,n)));
 return length===null?stat:sized(stat,length);
}
const fs=Object.assign(Object.create(nodeFs),{openSync,readSync,closeSync,readFileSync,statSync});

// ---------- whole files ----------
// The salt (hex) of a protected file, or null for any other or missing file. One that cannot be read now, because another program holds it,
// is what it was when it was last read: its password is not forgotten, and nothing is written beside or over it in the clear. With `sure` that is an error:
// for what is deleted because of the answer.
async function sealedId(file,{sure=false}={}){
 let head;
 // Replaced while it was read: the answer is about the file that is there now.
 try{head=await afresh(async()=>{const handle=await nodeFsp.open(file,'r');try{return await readFully(handle,0,HEADER);}finally{await handle.close().catch(()=>{});}});}
 catch(error){if(['ENOENT','ENOTDIR'].includes(error.code)&&!ended(error))return null;if(sure)throw error;return coverOf(file);}
 return head.subarray(0,8).equals(MAGIC)?parseHeader(head)?.id??null:null;
}
// What tells a file from another one at the same path: the salt of its password (each save writes a protected file anew), else the
// file itself. Null when it is not there.
function identity(file){
 let fd;try{fd=afreshSync(()=>nodeFs.openSync(file,'r'));const {dev,ino}=nodeFs.fstatSync(fd,{bigint:true});return parseHeader(readFullySync(fd,0,HEADER))?.id||dev+':'+ino;}
 catch{return null;}finally{if(fd!==undefined)nodeFs.closeSync(fd);}
}
const isUnlocked=(salt,now=Date.now())=>!!keys.get(salt)&&keys.get(salt).expires>now;
// Check a password against a protected file. On success the key is held for 8 hours from now and the file is covered.
async function unlock(file,password,{now=Date.now()}={}){
 const handle=await nodeFsp.open(file,'r');
 try{
  const {size}=await handle.stat(),header=parseHeader(await readFully(handle,0,Math.min(HEADER,size)));
  if(!header)throw new SealError('This file is not password protected.','SEAL_PLAIN');
  const master=await derive(password,header),{blocks}=layout(size),span=spanOf(size,0);
  try{decryptBlock(fileKey(master,header.raw),header.raw,0,await readFully(handle,span.at,span.length),blocks===1);}
  catch(error){if(error.code!=='SEAL_DAMAGED')throw error;master.fill(0);return false;}
  keys.set(header.id,{master,salt:header.salt,logN:header.logN,r:header.r,p:header.p,expires:now+TTL_MS});
  covers.set(norm(file),header.id);
  return true;
 }finally{await handle.close();}
}
// Rewrite `file` through a temporary sibling: decrypted with its cover when it has one, encrypted with `salt` when given.
// The original is replaced only after the new file is complete and on disk, and only if nobody changed it meanwhile. Resolves to nothing.
async function rewrite(file,salt){
 const facts=async()=>{const {size,mtimeNs}=await nodeFsp.stat(file,{bigint:true});return size+':'+mtimeNs;},before=await facts();
 // The new file takes the place of the old one, and would not be read only any more.
 if(await require('./nm-working.cjs').readOnlyFile(file))throw Object.assign(Error('"'+path.basename(file)+'" is read only, so its password was not changed.'),{code:'FILE_READ_ONLY'});
 const temp=beside(file,'.'+crypto.randomBytes(4).toString('hex')+'.tmp');
 let source,target;
 // A protected file whose key is gone would be copied as it is stored: encrypted twice, or "removed" while still protected.
 const held=await sealedId(file);if(held&&(!coverOf(file)||!keys.has(held)))throw locked();
 try{
  source=await openSealed(file,'r');
  if(salt){const entry=keys.get(salt);if(!entry)throw locked();const header=makeHeader(entry);target=new SealWriter(await nodeFsp.open(temp,'wx',0o600),header,fileKey(entry.master,header));}
  else target=await nodeFsp.open(temp,'wx');
  const piece=Buffer.allocUnsafe(1024*1024);
  for(let at=0;;){const {bytesRead}=await source.read(piece,0,piece.length,at);if(!bytesRead)break;let done=0;while(done<bytesRead){const {bytesWritten}=await target.write(piece,done,bytesRead-done,at+done);done+=bytesWritten;}at+=bytesRead;}
  await target.sync();await target.close();target=null;await source.close();source=null;
  const {replaceFile,settleFile}=require('./replace-file.cjs');
  await replaceFile(temp,file,{verify:async()=>{if(await facts()!==before)throw Error('"'+path.basename(file)+'" was changed by something else. Its password was not changed. Try again.');}});
  settleFile(file);   // no unprotected copy waits anywhere
  if(salt)covers.set(norm(file),salt);else covers.delete(norm(file));
 }finally{await source?.close().catch(()=>{});await target?.close().catch(()=>{});await nodeFsp.rm(temp,{force:true}).catch(()=>{});}
}
// The project file a note's virtual path (<project.nmpr>/notes/<id>.nm) belongs to; any other path is itself.
const containerOf=file=>/^(.*\.nmpr)[\\/]notes[\\/]/i.exec(file)?.[1]||file;
// Whether a note's or project's content must stay out of app caches (synchronous; a project note counts by its project).
function isProtected(file){
 if(typeof file!=='string'||!/\.(nm|wm|nmpr)$/i.test(file))return false;
 const target=containerOf(file);if(coverOf(target))return true;
 let fd;try{fd=afreshSync(()=>nodeFs.openSync(target,'r'));return readFullySync(fd,0,8).equals(MAGIC);}catch{return false;}finally{if(fd!==undefined)nodeFs.closeSync(fd);}
}
// Bring the cover of `file` in line with what is on disk: 'plain' (not protected), 'unlocked' (a key in memory opens it, so it is
// covered; a renamed or copied file keeps its salt) or 'locked'.
async function adopt(file,now=Date.now()){
 const salt=await sealedId(file);
 if(!salt){if(await nodeFsp.stat(file).then(()=>true,()=>false))uncover(file);return 'plain';}
 if(!isUnlocked(salt,now))return 'locked';
 cover(file,salt);return 'unlocked';
}
// Another document takes the name `file`. The cover of a protected file outlives it there (deleted, renamed, moved), for text that is still
// open from it; the new document does not get that password.
async function vacate(file){if(!await sealedId(file))uncover(file);}
// Before a working copy of `file` is made: a protected file is covered while its password holds, and refused otherwise. A cover
// already set on a file that is still plain stays (the file is about to be written protected).
async function requireKey(file,now=Date.now()){
 const salt=await sealedId(file);if(!salt)return;
 if(!isUnlocked(salt,now))throw locked();
 cover(file,salt);
}
module.exports={require:requireKey,containerOf,isProtected,identity,adopt,vacate,fs,fsp,SealError,MAGIC,TTL_MS,BLOCK,create,unlock,isUnlocked,sealedId,rewrite,cover,uncover,coverLike,coverOf,pathsOf,expired,expiresAt,anyKeys,forget,forgetAll,exportState,importState,padded};
