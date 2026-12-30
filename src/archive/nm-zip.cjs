'use strict';
// ZIP primitives for NoteMind version 2 archives (docs/NM-FORMAT-v2.md sections 2.1 to 2.7): locating the authoritative
// central directory (also after an interrupted append), reading verified entries, and writing local headers, central
// directories and EOCD records for both full rewrites and appends.
const fs=require('./nm-seal.cjs').fs,fsp=require('./nm-seal.cjs').fsp,zlib=require('node:zlib'),{createHash}=require('node:crypto'),{afresh,afreshSync,lostTo,movedOn}=require('./replace-file.cjs');
const SIG_LOCAL=0x04034b50,SIG_CENTRAL=0x02014b50,SIG_EOCD=0x06054b50;
const LIMITS={entries:9999,document:50*1024*1024,asset:50*1024*1024,strokes:150*1024*1024,contents:199*1024*1024,file:400*1024*1024,manifest:64*1024};
const PROJECT_LIMITS={entries:65535,project:4*1024*1024,asset:50*1024*1024,contents:1536*1024*1024,file:3*1024*1024*1024};
const INK_ID=/^[A-Za-z0-9_-]{1,64}$/,UUID_V4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const NOTE_PREFIX=/^notes\/([^/]+)\/(.+)$/,FILE_ENTRY=/^files\/([^/]+)\/([^/]+)$/;
class NmZipError extends Error{constructor(message,code='ARCHIVE_INVALID'){super(message);this.name='NmZipError';this.code=code;}}
const bad=(message,code)=>new NmZipError(message,code);
const TAIL_BYTES=128*1024;
// ---------- names ----------
const segmentOk=segment=>/^[\w. -]+$/.test(segment)&&segment!=='.'&&segment!=='..';
function folderName(name){
 const match=/^(img|assets)\/(.+)$/.exec(name);if(!match)return false;
 return match[2].split('/').every(segmentOk);
}
// Names a version 2 archive may contain; `legacy` also allows the extra entries a version 1 archive carried.
function nameAllowed(name,{legacy=false,project=false}={}){
 if(typeof name!=='string'||!name||Buffer.byteLength(name)>255)return false;
 if(project){   // docs/NM-FORMAT-v2.md section 8.2: project-entry
  if(name==='project.json')return true;
  let match=NOTE_PREFIX.exec(name);if(match)return UUID_V4.test(match[1])&&nameAllowed(match[2]);
  match=FILE_ENTRY.exec(name);return !!match&&UUID_V4.test(match[1])&&segmentOk(match[2]);
 }
 if(name==='manifest.json'||name==='document.md')return true;
 const stroke=/^strokes\/([^/]+)\.sqlite$/.exec(name);if(stroke)return INK_ID.test(stroke[1]);
 if(folderName(name))return true;
 return legacy&&['drawing.json','workspace.json','recovery.json'].includes(name);
}
// The part of a project entry's name that a .nm would have: notes/<id>/document.md -> document.md.
const innerName=name=>{const match=NOTE_PREFIX.exec(name);return match?match[2]:name;};
const noteOf=name=>{const match=NOTE_PREFIX.exec(name);return match?match[1]:null;};
const limitFor=name=>{name=innerName(name);return name==='project.json'?PROJECT_LIMITS.project:name==='document.md'?LIMITS.document:name==='manifest.json'?LIMITS.manifest:name.startsWith('strokes/')||/^assets\/.*\.json$/i.test(name)?LIMITS.strokes:LIMITS.asset;};   // a drawing in a version 1 archive or a recovery copy is assets/<name>.json (archive-limits.cjs)
// ---------- reading ----------
class FileSource{
 constructor(handle,size,file,ino){Object.assign(this,{handle,size,file,ino});}
 static open(file,options){return afresh(async()=>{const handle=await fsp.open(file,'r');try{const stat=await handle.stat({bigint:true}),source=new FileSource(handle,Number(stat.size),file,stat.ino);source.identity=identityOf(stat);return source;}catch(error){await handle.close();throw error;}},options);}
 // Another file has the name now, and the drive ended this one: never the error of a file that is missing or damaged.
 async part(buffer,at,length,position){try{return await this.handle.read(buffer,at,length,position);}catch(error){throw this.file&&lostTo(error,this.file,this.ino)?movedOn({path:this.file,syscall:error.syscall}):error;}}
 async read(start,length){
  if(start<0||length<0||start+length>this.size)throw bad('The archive range is outside the file.');
  const tail=this.tail;if(tail&&start>=this.size-tail.length)return Buffer.from(tail.subarray(start-(this.size-tail.length),start-(this.size-tail.length)+length));
  const buffer=Buffer.allocUnsafe(length);let at=0;
  while(at<length){const part=await this.part(buffer,at,length-at,start+at);if(!part.bytesRead)throw bad('The archive is shorter than it says.');at+=part.bytesRead;}
  return buffer;
 }
 // The last `length` bytes in one read (the end record and, for a note, its whole central directory), kept for the reads that follow.
 async readTail(length=TAIL_BYTES){const size=Math.min(length,this.size);this.tail=null;this.tail=await this.read(this.size-size,size);return this.tail;}
 close(){this.tail=null;return this.handle.close();}
}
class BufferSource{constructor(buffer){this.buffer=buffer;this.size=buffer.length;}async read(start,length){if(start<0||length<0||start+length>this.size)throw bad('The archive range is outside the file.');return this.buffer.subarray(start,start+length);}close(){}}
// Parse the central directory that an EOCD at `position` describes; null when anything about the candidate is invalid (section 2.7).
async function candidate(source,position,{legacy=true,profile='auto',lazyLocal=false}={}){
  if(position<0||position+22>source.size)return null;
  const eocd=await source.read(position,22);
  if(eocd.readUInt32LE(0)!==SIG_EOCD||eocd.readUInt16LE(4)!==0||eocd.readUInt16LE(6)!==0||eocd.readUInt16LE(20)!==0)return null;
  const count=eocd.readUInt16LE(8),total=eocd.readUInt16LE(10),size=eocd.readUInt32LE(12),offset=eocd.readUInt32LE(16);
  if(count!==total||count>PROJECT_LIMITS.entries||offset+size!==position||size<count*46)return null;
  const directory=await source.read(offset,size),entries=[],names=new Set(),lower=new Set();let at=0;
  const parsed=[];
  for(let i=0;i<count;i++){
   if(at+46>size||directory.readUInt32LE(at)!==SIG_CENTRAL)return null;
   const flags=directory.readUInt16LE(at+8),method=directory.readUInt16LE(at+10),crc=directory.readUInt32LE(at+16),csize=directory.readUInt32LE(at+20),usize=directory.readUInt32LE(at+24),nl=directory.readUInt16LE(at+28),el=directory.readUInt16LE(at+30),cl=directory.readUInt16LE(at+32),disk=directory.readUInt16LE(at+34),local=directory.readUInt32LE(at+42);
   if(at+46+nl+el+cl>size||disk!==0)return null;
   const name=directory.toString('utf8',at+46,at+46+nl);at+=46+nl+el+cl;
   if(flags&1||(method!==0&&method!==8)||csize===0xffffffff||usize===0xffffffff)return null;
   if(!nl||name.endsWith('/')&&usize===0)continue;   // a zero-length directory entry is ignored
   parsed.push({name,method,crc,csize,size:usize,offset:local,flags});
  }
  if(at!==size)return null;
  // A project (section 8.2) is recognised by its project.json; anything else is a .nm.
  const kind=profile==='auto'?(parsed.some(entry=>entry.name==='project.json')?'project':'nm'):profile,project=kind==='project';
  if(parsed.length>(project?PROJECT_LIMITS.entries:LIMITS.entries+1))return null;
  for(const entry of parsed){
   if(!nameAllowed(entry.name,{legacy:legacy&&!project,project})||names.has(entry.name)||lower.has(entry.name.toLowerCase()))return null;
   names.add(entry.name);lower.add(entry.name.toLowerCase());entries.push(entry);
  }
  if(!names.has(project?'project.json':'document.md'))return null;
  // Local headers: signature and name agree, the entry lies wholly before the directory, and no two overlap. With `lazyLocal`
  // each entry is checked the same way when it is first read (locate), against the next entry's start: a note on a slow drive is
  // then listed from its directory alone, without one read per entry spread over the whole file.
  if(lazyLocal){
   const sorted=[...entries].sort((a,b)=>a.offset-b.offset);
   for(let i=0;i<sorted.length;i++){const entry=sorted[i];if(entry.offset+30>offset||i&&entry.offset===sorted[i-1].offset)return null;entry.nextOffset=sorted[i+1]?.offset??offset;entry.lazyLocal=true;}
   return {entries,profile:kind,validEnd:position+22,cdOffset:offset,cdSize:size,cdHash:createHash('sha256').update(directory).digest('hex'),eocd:position};
  }
  const ranges=[];
  for(const entry of entries){
   if(entry.offset+30>offset)return null;
   const header=await source.read(entry.offset,30);
   if(header.readUInt32LE(0)!==SIG_LOCAL)return null;
   const nl=header.readUInt16LE(26),el=header.readUInt16LE(28);
   if(entry.offset+30+nl>offset||(await source.read(entry.offset+30,nl)).toString('utf8')!==entry.name)return null;
   entry.dataStart=entry.offset+30+nl+el;entry.end=entry.dataStart+entry.csize;entry.localFlags=header.readUInt16LE(6);
   if(entry.end>offset)return null;ranges.push(entry);
  }
  ranges.sort((a,b)=>a.offset-b.offset);
  for(let i=1;i<ranges.length;i++)if(ranges[i].offset<ranges[i-1].end)return null;
  return {entries,profile:kind,validEnd:position+22,cdOffset:offset,cdSize:size,cdHash:createHash('sha256').update(directory).digest('hex'),eocd:position};
}
// Section 2.7: the last 22 bytes first, then every EOCD signature from the end back to offset 0, nearest the end first.
async function locateDirectory(source,options){
 let found=await candidate(source,source.size-22,options);
 if(found)return {...found,scanned:false};
 const BLOCK=1024*1024,signature=Buffer.from([0x50,0x4b,0x05,0x06]);
 let end=source.size;
 while(end>0){
  const start=Math.max(0,end-BLOCK-3),block=await source.read(start,end-start);
  for(let at=block.length-4;at>=0;at--){
   if(block[at]!==0x50||!block.subarray(at,at+4).equals(signature))continue;
   const position=start+at;if(position===source.size-22)continue;
   found=await candidate(source,position,options);
   if(found)return {...found,scanned:true};
  }
  if(start===0)break;end=start+3;
 }
 throw bad('The file is not a readable NoteMind archive.');
}
function enforceLimits(entries,profile='nm'){
 const project=profile==='project';
 if(entries.length>(project?PROJECT_LIMITS.entries:LIMITS.entries))throw bad('The archive has too many entries.');
 let total=0;const notes=new Map();
 for(const entry of entries){
  if(entry.size>limitFor(entry.name)||entry.csize>limitFor(entry.name)+(entry.method===8?entry.size/8+1024:0))throw bad('The archive entry '+entry.name+' is too large.');
  total+=entry.size;
  const note=project?noteOf(entry.name):null;
  if(note){const held=notes.get(note)||{count:0,total:0};held.count++;held.total+=entry.size;notes.set(note,held);if(held.count>LIMITS.entries||held.total>LIMITS.contents)throw bad('A note in the project is too large.');}
 }
 if(total>(project?PROJECT_LIMITS.contents:LIMITS.contents))throw bad('The archive contents are too large.');
}
// Open an archive source (file path or Buffer): its authoritative directory, with limits enforced. `profile` is 'nm', 'project'
// or 'auto' (a project when the directory lists project.json). `patience`: how long one that somebody holds is waited for (afresh).
const openArchive=(input,options)=>typeof input==='string'?afresh(()=>openNow(input,options),options):openNow(input,options);
async function openNow(input,{legacy=true,profile='auto',lazyLocal=false,tail=null}={}){
 const source=Buffer.isBuffer(input)?new BufferSource(input):await FileSource.open(input,{attempts:1,patience:0});
 try{
  if(source.size<22||source.size>PROJECT_LIMITS.file)throw bad('The file is not a readable NoteMind archive.');
  if(lazyLocal&&source.readTail){if(tail&&tail.identity===source.identity)source.tail=tail.tail;else await source.readTail();}
  const directory=await locateDirectory(source,{legacy,profile,lazyLocal});
  if(source.tail){directory.tail=source.tail;source.tail=null;}
  if(source.size>(directory.profile==='project'?PROJECT_LIMITS.file:LIMITS.file))throw bad('The file is not a readable NoteMind archive.');
  enforceLimits(directory.entries,directory.profile);
  return {source,...directory,byName:new Map(directory.entries.map(entry=>[entry.name,entry])),close:()=>source.close()};
 }catch(error){await source.close();throw error;}
}
// openArchive for a file read again and again (a note's pictures, one at a time, as they come into view), listed from its
// central directory alone (one read at the end of the file; each entry's local header is checked when the entry is first read,
// see locate). The parsed directory is kept, keyed by the file's identity (device, inode, size, modification and change times, to the nanosecond), so each read
// is one open and one stat instead of a fresh walk of every local header (8-12 ms for a note of 220 pictures). Any change to
// the file changes its identity and the directory is read again. Only the last few files are kept.
const DIRECTORY_CACHE=8,directories=new Map(),tails=new Map();
const identityOf=stat=>[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
const openArchiveCached=(file,options)=>typeof file==='string'?afresh(()=>openCached(file,options),options):openArchive(file,options);
async function openCached(file,{legacy=true,profile='auto'}={}){
 const key=file+'\0'+legacy+'\0'+profile,handle=await fsp.open(file,'r');let identity;
 try{
  const stat=await handle.stat({bigint:true});identity=identityOf(stat);let known=directories.get(key);
  // The same directory read with the other `legacy` setting: `legacy` only admits more names, so a directory read without it
  // serves a legacy read when it is the file's last end record (a scanned one may sit before a later directory only legacy
  // accepts), and a legacy one serves a read without it when none of its names is one only legacy admits (a version 1 note is
  // first sniffed with legacy, then listed without: its directory is parsed once).
  if(!(known&&known.identity===identity)){const other=directories.get(file+'\0'+!legacy+'\0'+profile);if(other&&other.identity===identity&&(legacy?other.directory.scanned===false:other.directory.entries.every(entry=>nameAllowed(entry.name,{legacy:false,project:other.directory.profile==='project'}))))known=other;}
  if(known&&known.identity===identity){
   directories.delete(key);directories.set(key,known);
   const source=new FileSource(handle,Number(stat.size),file,stat.ino);
   return {...known.directory,source,byName:known.byName,close:()=>source.close()};
  }
 }catch(error){await handle.close();throw error;}
 await handle.close();
 // The end of the file, read for another reading of it (other options), is used again: it is read once. Not when it has grown since `stat`.
 const known=tails.get(file),archive=await openArchive(file,{legacy,profile,patience:0,lazyLocal:true,tail:known});
 try{
  // Kept only if the file is still what it was before its directory was read: a save that appended in between must not leave
  // the old directory cached under the new identity.
  const stat=await archive.source.handle.stat({bigint:true});
  const {source,byName,close,tail,...directory}=archive;delete archive.tail;
  if(identityOf(stat)!==identity)directories.delete(key);
  else{directories.delete(key);directories.set(key,{identity,directory,byName});if(tail){tails.delete(file);tails.set(file,{identity,tail});while(tails.size>DIRECTORY_CACHE)tails.delete(tails.keys().next().value);}}
  while(directories.size>DIRECTORY_CACHE)directories.delete(directories.keys().next().value);
 }catch{}
 return archive;
}
// The entries of one note of a project archive as if they were a .nm: names without `notes/<id>/`, the same offsets. readEntry,
// streamEntry and readEntrySync work on its entries. Closing it closes the project archive when `close` is set.
function prefixView(archive,prefix,{close=false}={}){
 const entries=archive.entries.filter(entry=>entry.name.startsWith(prefix)).map(entry=>({...entry,localName:entry.localName??entry.name,name:entry.name.slice(prefix.length)}));
 return {source:archive.source,entries,byName:new Map(entries.map(entry=>[entry.name,entry])),scanned:archive.scanned,validEnd:archive.validEnd,cdHash:archive.cdHash,profile:'nm',close:()=>close?archive.close():undefined};
}
// Forget what was read of `file` (a protected file that is locked again).
function dropCached(file){
 const wanted=String(file).toLowerCase();
 for(const map of [directories,tails])for(const key of [...map.keys()])if(key.split('\0')[0].toLowerCase()===wanted)map.delete(key);
}
const crc32=(bytes,seed=0)=>zlib.crc32(bytes,seed)>>>0;
// One entry's bytes, size and CRC-32 verified; never more than the entry's limit is expanded.
// An entry listed without its local header (lazyLocal): its local header is read and checked as openArchive checks every one
// (signature, the same name, its data wholly before the next entry), together with the first `prefetch` bytes of its data in the
// same read. Returns {head} (those bytes, possibly fewer); the entry keeps its dataStart for later reads.
const LOCAL_SLACK=256;
async function locate(archive,entry,{prefetch=0}={}){
 if(!entry.lazyLocal||entry.dataStart!==undefined){if(!prefetch||entry.dataStart===undefined)return {head:Buffer.alloc(0)};return {head:await archive.source.read(entry.dataStart,Math.min(prefetch,entry.csize))};}
 const fullName=entry.localName??entry.name,nameBytes=Buffer.byteLength(fullName),want=Math.min(entry.nextOffset-entry.offset,30+nameBytes+LOCAL_SLACK+Math.min(prefetch,entry.csize));
 if(want<30+nameBytes)throw bad('The archive entry '+entry.name+' is damaged.');
 const bytes=await archive.source.read(entry.offset,want);
 if(bytes.readUInt32LE(0)!==SIG_LOCAL)throw bad('The archive entry '+entry.name+' is damaged.');
 const nl=bytes.readUInt16LE(26),el=bytes.readUInt16LE(28);
 if(nl!==nameBytes||bytes.toString('utf8',30,30+nl)!==fullName)throw bad('The archive entry '+entry.name+' is damaged.');
 const dataStart=entry.offset+30+nl+el,end=dataStart+entry.csize;
 if(end>entry.nextOffset)throw bad('The archive entry '+entry.name+' is damaged.');
 entry.localFlags=bytes.readUInt16LE(6);entry.end=end;entry.dataStart=dataStart;
 const from=30+nl+el;return {head:from<bytes.length?bytes.subarray(from,Math.min(bytes.length,from+Math.min(prefetch,entry.csize))):Buffer.alloc(0)};
}
const SMALL_ENTRY=256*1024;
async function readEntry(archive,entry){
 let raw;const limit=limitFor(entry.name);
 if(entry.lazyLocal){const {head}=await locate(archive,entry,{prefetch:entry.csize<=SMALL_ENTRY?entry.csize:0});raw=head.length===entry.csize?head:await archive.source.read(entry.dataStart,entry.csize);}
 else{const header=await archive.source.read(entry.offset,30);if(header.readUInt32LE(0)!==SIG_LOCAL)throw bad('The archive entry '+entry.name+' is damaged.');raw=await archive.source.read(entry.dataStart,entry.csize);}
 let data;
 if(entry.method===0){if(entry.csize!==entry.size)throw bad('The archive entry '+entry.name+' is damaged.');data=raw;}
 else{try{data=zlib.inflateRawSync(raw,{maxOutputLength:Math.min(limit,entry.size)+1});}catch{throw bad('The archive entry '+entry.name+' is damaged.');}}
 if(data.length!==entry.size||data.length>limit||crc32(data)!==entry.crc)throw bad('The archive entry '+entry.name+' is damaged.');
 return data;
}
// The same verified read, synchronously from a file path (used where the in-memory model needs a few entries at once).
function readEntrySync(file,entry){
 const fd=afreshSync(()=>fs.openSync(file,'r'));
 try{
  const fill=(length,position)=>{const buffer=Buffer.allocUnsafe(length);let at=0;while(at<length){const n=fs.readSync(fd,buffer,at,length-at,position+at);if(!n)throw bad('The archive is shorter than it says.');at+=n;}return buffer;};
  const header=fill(30,entry.offset);if(header.readUInt32LE(0)!==SIG_LOCAL)throw bad('The archive entry '+entry.name+' is damaged.');
  if(entry.lazyLocal&&entry.dataStart===undefined){const nl=header.readUInt16LE(26),el=header.readUInt16LE(28),dataStart=entry.offset+30+nl+el;if(nl!==Buffer.byteLength(entry.localName??entry.name)||fill(nl,entry.offset+30).toString('utf8')!==(entry.localName??entry.name)||dataStart+entry.csize>entry.nextOffset)throw bad('The archive entry '+entry.name+' is damaged.');entry.localFlags=header.readUInt16LE(6);entry.end=dataStart+entry.csize;entry.dataStart=dataStart;}
  const limit=limitFor(entry.name),raw=fill(entry.csize,entry.dataStart);let data;
  if(entry.method===0){if(entry.csize!==entry.size)throw bad('The archive entry '+entry.name+' is damaged.');data=raw;}
  else{try{data=zlib.inflateRawSync(raw,{maxOutputLength:Math.min(limit,entry.size)+1});}catch{throw bad('The archive entry '+entry.name+' is damaged.');}}
  if(data.length!==entry.size||data.length>limit||crc32(data)!==entry.crc)throw bad('The archive entry '+entry.name+' is damaged.');
  return data;
 }finally{fs.closeSync(fd);}
}
// A byte range of an entry, in order and in bounded pieces: a stored entry is read by offset, a deflated one is inflated as a
// stream. Size and CRC-32 are verified when the last piece has been produced; nothing larger than `chunk` is held at a time.
async function* streamEntry(archive,entry,{chunk=256*1024}={}){
 // A lazily listed entry: its local header is checked with the first piece of data in one read.
 let first=null;
 if(entry.lazyLocal)first=(await locate(archive,entry,{prefetch:Math.min(chunk,entry.csize)})).head;
 else{const header=await archive.source.read(entry.offset,30);if(header.readUInt32LE(0)!==SIG_LOCAL)throw bad('The archive entry '+entry.name+' is damaged.');}
 let total=0,crc=0;const limit=limitFor(entry.name);const start=first?.length||0;
 const emit=piece=>{total+=piece.length;if(total>limit||total>entry.size)throw bad('The archive entry '+entry.name+' is damaged.');crc=zlib.crc32(piece,crc)>>>0;return piece;};
 if(entry.method===0){
  if(start)yield emit(first);
  for(let at=start;at<entry.csize;at+=chunk)yield emit(await archive.source.read(entry.dataStart+at,Math.min(chunk,entry.csize-at)));
 }else{
  const inflate=zlib.createInflateRaw({chunkSize:chunk}),pending=[];let failure=null,ended=false,wake=null,stopped=false;
  const notify=()=>{if(wake){const w=wake;wake=null;w();}};
  inflate.on('data',piece=>{pending.push(piece);notify();});inflate.on('end',()=>{ended=true;notify();});inflate.on('error',error=>{failure=error;notify();});
  // A reader that stops early (a picture's header, an abandoned read) stops the feed too: nothing more is read or inflated.
  const drained=()=>new Promise(resolve=>{const done=()=>{inflate.off('drain',done);inflate.off('close',done);resolve();};inflate.once('drain',done);inflate.once('close',done);});
  const feed=(async()=>{try{if(start&&!stopped&&!inflate.write(first))await drained();for(let at=start;at<entry.csize&&!stopped;at+=chunk){const piece=await archive.source.read(entry.dataStart+at,Math.min(chunk,entry.csize-at));if(stopped)return;if(!inflate.write(piece))await drained();}if(!stopped)inflate.end();}catch(error){if(!stopped){failure=error;inflate.destroy();notify();}}})();
  try{
   while(true){
    while(pending.length)yield emit(pending.shift());
    if(failure)throw bad('The archive entry '+entry.name+' is damaged.');
    if(ended)break;
    await new Promise(resolve=>{wake=resolve;if(pending.length||ended||failure)notify();});
   }
   await feed;
  }finally{if(!ended||failure){stopped=true;inflate.destroy();pending.length=0;await feed.catch(()=>{});}}
 }
 if(total!==entry.size||crc!==entry.crc)throw bad('The archive entry '+entry.name+' is damaged.');
}
// ---------- writing ----------
const ALREADY_COMPRESSED=data=>
 (data[0]===0xff&&data[1]===0xd8&&data[2]===0xff)||data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||['GIF87a','GIF89a'].includes(data.subarray(0,6).toString('latin1'))||
 (data.subarray(0,4).toString('latin1')==='RIFF'&&data.subarray(8,12).toString('latin1')==='WEBP')||data.subarray(0,5).toString('latin1')==='%PDF-'||(data[0]===0x50&&data[1]===0x4b&&[3,5,7].includes(data[2]))||(data[0]===0x1f&&data[1]===0x8b)||(data[0]===0x28&&data[1]===0xb5&&data[2]===0x2f&&data[3]===0xfd)||data.subarray(4,8).toString('latin1')==='ftyp';
// Section 2.1 (2): strokes/ and img/ stored; manifest and document deflated; assets stored when already compressed.
function methodFor(name,data){
 name=innerName(name);
 if(name==='manifest.json'||name==='document.md'||name==='project.json')return 8;
 if(name.startsWith('strokes/')||name.startsWith('img/'))return 0;
 return ALREADY_COMPRESSED(data)?0:8;
}
// A local header plus data for one entry. Deterministic: no clock in the file.
function encodeEntry(name,data){
 if(!nameAllowed(name)&&!nameAllowed(name,{project:true}))throw bad('Invalid entry name: '+name);
 if(data.length>limitFor(name))throw bad('The entry '+name+' is too large.');
 const method=methodFor(name,data),body=method===8?zlib.deflateRawSync(data):data,crc=crc32(data),nameBytes=Buffer.from(name,'utf8'),header=Buffer.alloc(30);
 header.writeUInt32LE(SIG_LOCAL,0);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt16LE(method,8);header.writeUInt16LE(0,10);header.writeUInt16LE(0x21,12);
 header.writeUInt32LE(crc,14);header.writeUInt32LE(body.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(nameBytes.length,26);
 return {name,method,crc,csize:body.length,size:data.length,parts:[header,nameBytes,body],length:30+nameBytes.length+body.length,headerLength:30+nameBytes.length};
}
const rankOf=name=>name==='manifest.json'?0:name==='document.md'?1:name.startsWith('strokes/')?2:name.startsWith('img/')?3:4;
// Section 2.1 (5) and 8.2: project.json first, then each note's entries together in that order, then files.
const rank=name=>name==='project.json'?-1:rankOf(innerName(name));
const group=name=>name==='project.json'?0:name.startsWith('notes/')?1:name.startsWith('files/')?2:0;
const byRank=(a,b)=>group(a.name)-group(b.name)||((noteOf(a.name)||'')<(noteOf(b.name)||'')?-1:(noteOf(a.name)||'')>(noteOf(b.name)||'')?1:0)||rank(a.name)-rank(b.name)||(a.name<b.name?-1:a.name>b.name?1:0);
// A central directory plus its EOCD for `entries` ({name,method,crc,csize,size,offset}), ready to follow entry data at `position`.
function encodeDirectory(entries){
 const sorted=[...entries].sort(byRank),parts=[];let size=0;
 for(const entry of sorted){
  const nameBytes=Buffer.from(entry.name,'utf8'),header=Buffer.alloc(46);
  header.writeUInt32LE(SIG_CENTRAL,0);header.writeUInt16LE(20,4);header.writeUInt16LE(20,6);header.writeUInt16LE(0x800,8);header.writeUInt16LE(entry.method,10);header.writeUInt16LE(0,12);header.writeUInt16LE(0x21,14);
  header.writeUInt32LE(entry.crc,16);header.writeUInt32LE(entry.csize,20);header.writeUInt32LE(entry.size,24);header.writeUInt16LE(nameBytes.length,28);header.writeUInt32LE(entry.offset,42);
  parts.push(header,nameBytes);size+=46+nameBytes.length;
 }
 return {parts,size,count:sorted.length};
}
function encodeEocd(count,directorySize,directoryOffset){
 const eocd=Buffer.alloc(22);eocd.writeUInt32LE(SIG_EOCD,0);eocd.writeUInt16LE(count,8);eocd.writeUInt16LE(count,10);eocd.writeUInt32LE(directorySize,12);eocd.writeUInt32LE(directoryOffset,16);return eocd;
}
// Bytes of live entries (local header and data) and the dead space of a file of `length` bytes with these live entries.
const liveBytes=entries=>entries.reduce((total,entry)=>total+30+Buffer.byteLength(entry.name)+entry.csize,0);
const candidateAt=(source,position)=>candidate(source,position);
// A local header and the raw (still compressed) bytes of an existing entry under its own or another name: nothing is inflated.
function encodeRawEntry(name,source,raw){
 const nameBytes=Buffer.from(name,'utf8'),header=Buffer.alloc(30);
 header.writeUInt32LE(SIG_LOCAL,0);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt16LE(source.method,8);header.writeUInt16LE(0,10);header.writeUInt16LE(0x21,12);
 header.writeUInt32LE(source.crc,14);header.writeUInt32LE(source.csize,18);header.writeUInt32LE(source.size,22);header.writeUInt16LE(nameBytes.length,26);
 // `raw` null: the length is known from the source, the data is added with withRaw() when the entry is written.
 return {name,method:source.method,crc:source.crc,csize:source.csize,size:source.size,parts:raw?[header,nameBytes,raw]:[header,nameBytes],length:30+nameBytes.length+source.csize,headerLength:30+nameBytes.length};
}
const readRaw=async(archive,entry)=>{await locate(archive,entry);return archive.source.read(entry.dataStart,entry.csize);};
module.exports={dropCached,locate,encodeRawEntry,readRaw,prefixView,innerName,noteOf,UUID_V4,PROJECT_LIMITS,candidateAt,LIMITS,NmZipError,nameAllowed,limitFor,openArchive,openArchiveCached,readEntry,readEntrySync,streamEntry,locateDirectory,enforceLimits,encodeEntry,encodeDirectory,encodeEocd,methodFor,rank,byRank,liveBytes,crc32,FileSource,BufferSource,INK_ID};
