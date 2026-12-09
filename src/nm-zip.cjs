'use strict';
// ZIP primitives for NoteMind version 2 archives (docs/NM-FORMAT-v2.md sections 2.1 to 2.7): locating the authoritative
// central directory (also after an interrupted append), reading verified entries, and writing local headers, central
// directories and EOCD records for both full rewrites and appends.
const fs=require('node:fs'),fsp=require('node:fs/promises'),zlib=require('node:zlib'),{createHash}=require('node:crypto');
const SIG_LOCAL=0x04034b50,SIG_CENTRAL=0x02014b50,SIG_EOCD=0x06054b50;
const LIMITS={entries:9999,document:50*1024*1024,asset:50*1024*1024,strokes:150*1024*1024,contents:199*1024*1024,file:400*1024*1024,manifest:64*1024};
const INK_ID=/^[A-Za-z0-9_-]{1,64}$/;
class NmZipError extends Error{constructor(message,code='ARCHIVE_INVALID'){super(message);this.name='NmZipError';this.code=code;}}
const bad=(message,code)=>new NmZipError(message,code);
// ---------- names ----------
const segmentOk=segment=>/^[\w. -]+$/.test(segment)&&segment!=='.'&&segment!=='..';
function folderName(name){
 const match=/^(img|assets)\/(.+)$/.exec(name);if(!match)return false;
 return match[2].split('/').every(segmentOk);
}
// Names a version 2 archive may contain; `legacy` also allows the extra entries a version 1 archive carried.
function nameAllowed(name,{legacy=false}={}){
 if(typeof name!=='string'||!name||Buffer.byteLength(name)>255)return false;
 if(name==='manifest.json'||name==='document.md')return true;
 const stroke=/^strokes\/([^/]+)\.sqlite$/.exec(name);if(stroke)return INK_ID.test(stroke[1]);
 if(folderName(name))return true;
 return legacy&&['drawing.json','workspace.json','recovery.json'].includes(name);
}
const limitFor=name=>name==='document.md'?LIMITS.document:name==='manifest.json'?LIMITS.manifest:name.startsWith('strokes/')?LIMITS.strokes:LIMITS.asset;
// ---------- reading ----------
class FileSource{
 constructor(handle,size){this.handle=handle;this.size=size;}
 static async open(file){const handle=await fsp.open(file,'r'),{size}=await handle.stat();return new FileSource(handle,size);}
 async read(start,length){
  if(start<0||length<0||start+length>this.size)throw bad('The archive range is outside the file.');
  const buffer=Buffer.allocUnsafe(length);let at=0;
  while(at<length){const part=await this.handle.read(buffer,at,length-at,start+at);if(!part.bytesRead)throw bad('The archive is shorter than it says.');at+=part.bytesRead;}
  return buffer;
 }
 close(){return this.handle.close();}
}
class BufferSource{constructor(buffer){this.buffer=buffer;this.size=buffer.length;}async read(start,length){if(start<0||length<0||start+length>this.size)throw bad('The archive range is outside the file.');return this.buffer.subarray(start,start+length);}close(){}}
// Parse the central directory that an EOCD at `position` describes; null when anything about the candidate is invalid (section 2.7).
async function candidate(source,position,{legacy=true}={}){
  if(position<0||position+22>source.size)return null;
  const eocd=await source.read(position,22);
  if(eocd.readUInt32LE(0)!==SIG_EOCD||eocd.readUInt16LE(4)!==0||eocd.readUInt16LE(6)!==0||eocd.readUInt16LE(20)!==0)return null;
  const count=eocd.readUInt16LE(8),total=eocd.readUInt16LE(10),size=eocd.readUInt32LE(12),offset=eocd.readUInt32LE(16);
  if(count!==total||count>LIMITS.entries+1||offset+size!==position||size<count*46)return null;
  const directory=await source.read(offset,size),entries=[],names=new Set(),lower=new Set();let at=0;
  for(let i=0;i<count;i++){
   if(at+46>size||directory.readUInt32LE(at)!==SIG_CENTRAL)return null;
   const flags=directory.readUInt16LE(at+8),method=directory.readUInt16LE(at+10),crc=directory.readUInt32LE(at+16),csize=directory.readUInt32LE(at+20),usize=directory.readUInt32LE(at+24),nl=directory.readUInt16LE(at+28),el=directory.readUInt16LE(at+30),cl=directory.readUInt16LE(at+32),disk=directory.readUInt16LE(at+34),local=directory.readUInt32LE(at+42);
   if(at+46+nl+el+cl>size||disk!==0)return null;
   const name=directory.toString('utf8',at+46,at+46+nl);at+=46+nl+el+cl;
   if(flags&1||(method!==0&&method!==8)||csize===0xffffffff||usize===0xffffffff)return null;
   if(!nl||name.endsWith('/')&&usize===0)continue;   // a zero-length directory entry is ignored
   if(!nameAllowed(name,{legacy})||names.has(name)||lower.has(name.toLowerCase()))return null;
   names.add(name);lower.add(name.toLowerCase());
   entries.push({name,method,crc,csize,size:usize,offset:local,flags});
  }
  if(at!==size||!names.has('document.md'))return null;
  // Local headers: signature and name agree, the entry lies wholly before the directory, and no two overlap.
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
  return {entries,validEnd:position+22,cdOffset:offset,cdSize:size,cdHash:createHash('sha256').update(directory).digest('hex'),eocd:position};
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
function enforceLimits(entries){
 if(entries.length>LIMITS.entries)throw bad('The archive has too many entries.');
 let total=0;
 for(const entry of entries){
  if(entry.size>limitFor(entry.name)||entry.csize>limitFor(entry.name)+(entry.method===8?entry.size/8+1024:0))throw bad('The archive entry '+entry.name+' is too large.');
  total+=entry.size;
 }
 if(total>LIMITS.contents)throw bad('The archive contents are too large.');
}
// Open an archive source (file path or Buffer): its authoritative directory, with limits enforced.
async function openArchive(input,{legacy=true}={}){
 const source=Buffer.isBuffer(input)?new BufferSource(input):await FileSource.open(input);
 try{
  if(source.size<22||source.size>LIMITS.file)throw bad('The file is not a readable NoteMind archive.');
  const directory=await locateDirectory(source,{legacy});enforceLimits(directory.entries);
  return {source,...directory,byName:new Map(directory.entries.map(entry=>[entry.name,entry])),close:()=>source.close()};
 }catch(error){await source.close();throw error;}
}
const crc32=(bytes,seed=0)=>zlib.crc32(bytes,seed)>>>0;
// One entry's bytes, size and CRC-32 verified; never more than the entry's limit is expanded.
async function readEntry(archive,entry){
 const header=await archive.source.read(entry.offset,30);
 if(header.readUInt32LE(0)!==SIG_LOCAL)throw bad('The archive entry '+entry.name+' is damaged.');
 const limit=limitFor(entry.name),raw=await archive.source.read(entry.dataStart,entry.csize);
 let data;
 if(entry.method===0){if(entry.csize!==entry.size)throw bad('The archive entry '+entry.name+' is damaged.');data=raw;}
 else{try{data=zlib.inflateRawSync(raw,{maxOutputLength:Math.min(limit,entry.size)+1});}catch{throw bad('The archive entry '+entry.name+' is damaged.');}}
 if(data.length!==entry.size||data.length>limit||crc32(data)!==entry.crc)throw bad('The archive entry '+entry.name+' is damaged.');
 return data;
}
// The same verified read, synchronously from a file path (used where the in-memory model needs a few entries at once).
function readEntrySync(file,entry){
 const fd=fs.openSync(file,'r');
 try{
  const fill=(length,position)=>{const buffer=Buffer.allocUnsafe(length);let at=0;while(at<length){const n=fs.readSync(fd,buffer,at,length-at,position+at);if(!n)throw bad('The archive is shorter than it says.');at+=n;}return buffer;};
  const header=fill(30,entry.offset);if(header.readUInt32LE(0)!==SIG_LOCAL)throw bad('The archive entry '+entry.name+' is damaged.');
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
 const header=await archive.source.read(entry.offset,30);
 if(header.readUInt32LE(0)!==SIG_LOCAL)throw bad('The archive entry '+entry.name+' is damaged.');
 let total=0,crc=0;const limit=limitFor(entry.name);
 const emit=piece=>{total+=piece.length;if(total>limit||total>entry.size)throw bad('The archive entry '+entry.name+' is damaged.');crc=zlib.crc32(piece,crc)>>>0;return piece;};
 if(entry.method===0){
  for(let at=0;at<entry.csize;at+=chunk)yield emit(await archive.source.read(entry.dataStart+at,Math.min(chunk,entry.csize-at)));
 }else{
  const inflate=zlib.createInflateRaw({chunkSize:chunk}),pending=[];let failure=null,ended=false,wake=null;
  const notify=()=>{if(wake){const w=wake;wake=null;w();}};
  inflate.on('data',piece=>{pending.push(piece);notify();});inflate.on('end',()=>{ended=true;notify();});inflate.on('error',error=>{failure=error;notify();});
  const feed=(async()=>{try{for(let at=0;at<entry.csize;at+=chunk){const piece=await archive.source.read(entry.dataStart+at,Math.min(chunk,entry.csize-at));if(!inflate.write(piece))await new Promise(resolve=>inflate.once('drain',resolve));}inflate.end();}catch(error){failure=error;inflate.destroy();notify();}})();
  while(true){
   while(pending.length)yield emit(pending.shift());
   if(failure)throw bad('The archive entry '+entry.name+' is damaged.');
   if(ended)break;
   await new Promise(resolve=>{wake=resolve;if(pending.length||ended||failure)notify();});
  }
  await feed;
 }
 if(total!==entry.size||crc!==entry.crc)throw bad('The archive entry '+entry.name+' is damaged.');
}
// ---------- writing ----------
const ALREADY_COMPRESSED=data=>
 (data[0]===0xff&&data[1]===0xd8&&data[2]===0xff)||data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))||['GIF87a','GIF89a'].includes(data.subarray(0,6).toString('latin1'))||
 (data.subarray(0,4).toString('latin1')==='RIFF'&&data.subarray(8,12).toString('latin1')==='WEBP')||data.subarray(0,5).toString('latin1')==='%PDF-'||(data[0]===0x50&&data[1]===0x4b&&[3,5,7].includes(data[2]))||(data[0]===0x1f&&data[1]===0x8b)||(data[0]===0x28&&data[1]===0xb5&&data[2]===0x2f&&data[3]===0xfd)||data.subarray(4,8).toString('latin1')==='ftyp';
// Section 2.1 (2): strokes/ and img/ stored; manifest and document deflated; assets stored when already compressed.
function methodFor(name,data){
 if(name==='manifest.json'||name==='document.md')return 8;
 if(name.startsWith('strokes/')||name.startsWith('img/'))return 0;
 return ALREADY_COMPRESSED(data)?0:8;
}
// A local header plus data for one entry. Deterministic: no clock in the file.
function encodeEntry(name,data){
 if(!nameAllowed(name))throw bad('Invalid entry name: '+name);
 if(data.length>limitFor(name))throw bad('The entry '+name+' is too large.');
 const method=methodFor(name,data),body=method===8?zlib.deflateRawSync(data):data,crc=crc32(data),nameBytes=Buffer.from(name,'utf8'),header=Buffer.alloc(30);
 header.writeUInt32LE(SIG_LOCAL,0);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt16LE(method,8);header.writeUInt16LE(0,10);header.writeUInt16LE(0x21,12);
 header.writeUInt32LE(crc,14);header.writeUInt32LE(body.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(nameBytes.length,26);
 return {name,method,crc,csize:body.length,size:data.length,parts:[header,nameBytes,body],length:30+nameBytes.length+body.length,headerLength:30+nameBytes.length};
}
const rank=name=>name==='manifest.json'?0:name==='document.md'?1:name.startsWith('strokes/')?2:name.startsWith('img/')?3:4;
const byRank=(a,b)=>rank(a.name)-rank(b.name)||(a.name<b.name?-1:a.name>b.name?1:0);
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
module.exports={candidateAt,LIMITS,NmZipError,nameAllowed,limitFor,openArchive,readEntry,readEntrySync,streamEntry,locateDirectory,enforceLimits,encodeEntry,encodeDirectory,encodeEocd,methodFor,rank,byRank,liveBytes,crc32,FileSource,BufferSource,INK_ID};
