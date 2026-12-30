'use strict';
// Lazy pictures and attachments of an open .nm (docs/NM-FORMAT-v2.md section 7.1(2)): opening a note lists its assets
// ({name, size, type, picture size}) and reads none of them. An asset is a small frozen descriptor of where its bytes are in the
// file (entry name, CRC-32, size); its bytes are streamed from the archive only when something needs them (an image near the
// viewport, an export, a save that must write them). Every reader checks the entry still has the CRC-32 and size it was listed with.
const {imageSize}=require('image-size');
const zip=require('./nm-zip.cjs'),zlib=require('node:zlib');
const HEAD_BYTES=256*1024,FIRST_HEAD_BYTES=4*1024,CHUNK=196608,WHOLE_READ=2*1024*1024;   // a few round trips for a large photo, and a read left behind by scrolling holds a pool thread only briefly
const MIME={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',avif:'image/avif',svg:'image/svg+xml'};
const RASTER=/\.(jpe?g|png|webp|gif|bmp|avif)$/i;
// How a note opened from a file lists its pictures (nm-v1-lazy.cjs, nm-session.cjs): the sizes of the first SIZED_FIRST pictures
// in the text (the first screens) are read before the text is shown, the rest from the sizes kept between sessions, or right after
// the note is shown (FILL_DELAY_MS, after its first screen of pictures has been asked for), FILL_AT_ONCE at a time, in the order of
// the text, and sent to the open note (onLearnedSizes) FILL_BATCH at a time, so every picture has its own height before the scroll
// bar can be dragged far: a height that changes while the thumb is dragged moves the thumb or the page under the pointer.
const SIZED_FIRST=24,FILL_DELAY_MS=400,FILL_AT_ONCE=4,FILL_BATCH=64;
let learned=null;
// The app sends learned sizes to its windows (picture-sizes.cjs); `list` is [{sha256, width, height}], sha256 being the lazy
// asset reference's (document-asset-references.cjs registerLazy), so a window matches them to the pictures it lists.
function onLearnedSizes(fn){learned=typeof fn==='function'?fn:null;}
// The digest a display copy of this picture is kept under (picture-cache.cjs): its content (CRC-32, size, type), not its place, so a
// note converted by a save (assets/x renamed to img/x) or the same picture in another file keeps its copies.
const copyDigest=asset=>require('node:crypto').createHash('sha256').update('notemind-picture-copy:'+asset.crc+':'+asset.bytes+':'+(asset.mime||'')).digest('hex');
const referenceHash=asset=>require('node:crypto').createHash('sha256').update('notemind-lazy-asset:'+asset.key).digest('hex');
// The asset names in the order the text first mentions them, then the rest.
function textOrder(text,names){const wanted=new Set(names),order=[];for(const match of String(text).matchAll(/(?:\(|\s|^|")((?:assets|img)\/[^)\s"<>]+)/g)){let name=match[1];try{name=decodeURI(name);}catch{}if(wanted.has(name)){order.push(name);wanted.delete(name);}}return [...order,...wanted];}
// Which of `names` (in text order) to probe now: the first SIZED_FIRST.
const probeNow=(text,names)=>new Set(textOrder(text,names).slice(0,SIZED_FIRST));
// The running (or waiting) fills: file -> prefix -> {timer, control}. A fill for the same file and prefix replaces the old one,
// and cancelFill(file, prefix?) stops the fills of a file, or of one note of a project file (its note was closed), so a closed note's pictures are not probed on.
const fills=new Map();
function cancelFill(file,prefix){const byPrefix=fills.get(file);if(!byPrefix)return;for(const [at,fill] of [...byPrefix])if(prefix==null||at===prefix){clearTimeout(fill.timer);fill.control.abort();byPrefix.delete(at);}if(!byPrefix.size)fills.delete(file);}
// Learns the sizes of pictures listed without one, in the background: for the open note now, and for the next open.
// Stops between batches and before each picture once cancelled (cancelFill, or a newer fill of the same file and prefix).
function fillSizes({file,prefix='',entries,sizes,text=null}){
 if(!sizes||!entries.length)return;
 if(text!=null){const rank=new Map(textOrder(text,entries.map(item=>item.name)).map((name,index)=>[name,index]));entries=[...entries].sort((a,b)=>rank.get(a.name)-rank.get(b.name));}
 let byPrefix=fills.get(file);if(!byPrefix)fills.set(file,byPrefix=new Map());
 const old=byPrefix.get(prefix);if(old){clearTimeout(old.timer);old.control.abort();}
 const control=new AbortController(),{signal}=control,fill={control,timer:null};byPrefix.set(prefix,fill);
 const timer=fill.timer=setTimeout(async()=>{let archive,batch=[];const send=()=>{if(batch.length&&learned&&!signal.aborted)try{learned(batch);}catch{}batch=[];};
  try{archive=await zip.openArchiveCached(file,{legacy:false});for(let at=0;at<entries.length&&!signal.aborted;at+=FILL_AT_ONCE){const found=await Promise.all(entries.slice(at,at+FILL_AT_ONCE).map(({name,entryName})=>signal.aborted?null:describe({file,prefix,archive,name,entryName,sizes}).catch(()=>null)));if(signal.aborted)break;for(const asset of found)if(asset?.width&&asset.height)batch.push({sha256:referenceHash(asset),width:asset.width,height:asset.height});if(batch.length>=FILL_BATCH)send();}}catch{}finally{send();await archive?.close().catch(()=>{});if(byPrefix.get(prefix)===fill){byPrefix.delete(prefix);if(!byPrefix.size&&fills.get(file)===byPrefix)fills.delete(file);}}},FILL_DELAY_MS);timer.unref?.();
}
const isLazy=value=>!!value&&typeof value==='object'&&value.lazyAsset===1&&typeof value.entry==='string'&&Number.isSafeInteger(value.bytes)&&value.bytes>=0&&typeof value.key==='string';
const key=(file,prefix,entry,crc,bytes)=>file+'|'+prefix+entry+'|'+crc+'|'+bytes;
const changed=asset=>Object.assign(Error('"'+String(asset.name||asset.entry).split('/').pop()+'" could not be read from "'+require('node:path').basename(asset.file)+'": the file changed since this asset was listed.'),{code:'LAZY_ASSET_CHANGED'});
// The first bytes of an entry (inflated when the entry is deflated), enough for an image header.
async function head(archive,entry,limit=HEAD_BYTES){
 const size=Math.min(limit,entry.size);if(!size)return Buffer.alloc(0);
 if(entry.method===0){const {head:first}=await zip.locate(archive,entry,{prefetch:size});return first.length>=size?first:archive.source.read(entry.dataStart,size);}
 const parts=[];let count=0;
 for await(const piece of zip.streamEntry(archive,entry,{chunk:64*1024})){parts.push(piece);count+=piece.length;if(count>=size)break;}
 return Buffer.concat(parts).subarray(0,size);
}
function picture(name,prefixBytes){
 const type=MIME[String(name).split('.').pop().toLowerCase()]||'';
 const facts={mime:type,binaryGraphics:prefixBytes.length>=8&&prefixBytes.subarray(0,8).toString('ascii')==='NMGFX2\r\n'};
 if(!type)return facts;
 try{const found=imageSize(prefixBytes),flip=found.orientation>=5&&found.orientation<=8;const width=flip?found.height:found.width,height=flip?found.width:found.height;if(width>0&&height>0&&width<=1000000&&height<=1000000)Object.assign(facts,{width,height});}catch{}
 return facts;
}
// {lazyAsset, entry (archive entry name), name (memory name), bytes, chars, crc, mime, width?, height?, binaryGraphics, file, prefix, key}
// `sizes` (optional, picture-sizes.cjs): facts already learned for an entry of this CRC-32 and size, so a note opened again reads
// nothing of its pictures; facts read now are added to it.
// `probe:false` (a photo far down a note opened from a slow drive): its size is not read now; the picture is laid out at its
// natural size when it loads, and fillSizes learns its size for the next time the note is opened.
async function describe({file,prefix='',archive,name,entryName,sizes=null,probe=true}){
 const entry=archive.byName.get(entryName)||archive.byName.get(prefix+entryName);   // a project note is read through a view without its prefix
 if(!entry)throw Error('Asset '+entryName+' is not in the file.');
 // Most pictures say their size in their first two kilobytes (every photo of the real notes measured did); one whose header is
 // longer (a large EXIF block) reads more. The first bytes come in the same read as the entry's local header.
 const kept=sizes?.get(entry.crc,entry.size,name);
 if(!kept&&!probe&&RASTER.test(name))return Object.freeze({lazyAsset:1,entry:entryName,name,bytes:entry.size,chars:4*Math.ceil(entry.size/3),crc:entry.crc,file,prefix,key:key(file,prefix,entryName,entry.crc,entry.size),mime:MIME[String(name).split('.').pop().toLowerCase()],binaryGraphics:false});
 let facts=kept||picture(name,await head(archive,entry,FIRST_HEAD_BYTES));
 if(facts.mime&&!facts.width&&entry.size>FIRST_HEAD_BYTES)facts=picture(name,await head(archive,entry,64*1024));
 if(facts.mime&&!facts.width&&entry.size>64*1024)facts=picture(name,await head(archive,entry));
 if(!kept&&facts.width)sizes?.set(entry.crc,entry.size,name,facts);
 return Object.freeze({lazyAsset:1,entry:entryName,name,bytes:entry.size,chars:4*Math.ceil(entry.size/3),crc:entry.crc,file,prefix,key:key(file,prefix,entryName,entry.crc,entry.size),...facts});
}
// The entry holding the asset's bytes: its listed name, or, when a save has since renamed it (a version 1 note's assets/x.png is
// written as img/x.png when it converts, section 6), the one entry under the same prefix with the listed CRC-32 and size.
function located(archive,asset){
 const named=archive.byName.get(asset.prefix+asset.entry);if(named&&named.crc===asset.crc&&named.size===asset.bytes)return named;
 const base=asset.entry.split('/').pop();let found=null,same=0;
 for(const [name,entry] of archive.byName){if(entry.crc!==asset.crc||entry.size!==asset.bytes||!name.startsWith(asset.prefix))continue;if(name.split('/').pop()===base)return entry;found||=entry;same++;}
 return same===1?found:null;
}
// Where NoteMind moved files and folders while notes from them were open (move-entry.cjs), in order: [old path, new path]. An asset
// keeps the path it was listed at; when that file is gone, or holds something else by now, the asset is read where its file went.
// A name can be used again (every project with a password is called Protected Project), so every place a file of that name went to is
// tried: only the entry with the listed CRC-32 and size is taken.
const moves=[];
function rememberMove(from,to){const {physicalPath}=require('../main/path-key.cjs');moves.push([physicalPath(from),physicalPath(to)]);}
function placesOf(file){
 if(!moves.length)return [file];
 const path=require('node:path'),low=value=>process.platform==='win32'?value.toLowerCase():value,places=new Map(),add=at=>{if(!places.has(low(at)))places.set(low(at),at);};
 add(file);add(require('../main/path-key.cjs').physicalPath(file));
 for(const [from,to] of moves)for(const at of [...places.values()])if(low(at)===low(from)||low(at).startsWith(low(from+path.sep)))add(to+at.slice(from.length));
 return [...places.values()];
}
// A version 1 note converted by a save is first copied to <userData>/originals (nm-document.cjs backupOriginal). An asset listed
// from it that the conversion did not keep (a picture replaced before the save, which Undo can bring back) is read from that copy.
const originals=new Map();   // converted file -> its backup copies, newest first
function rememberOriginal(file,copy){const list=originals.get(file)||[];list.unshift(copy);originals.set(file,list.slice(0,8));}
async function fromOriginal(asset){
 const path=require('node:path'),fsp=require('./nm-seal.cjs').fsp,copies=[];
 for(const file of placesOf(asset.file)){
  const found=[...(originals.get(file)||[])];
  try{const root=require('./nm-document.cjs').defaultBackupRoot(),stem=path.basename(file).replace(/[^\w .()-]/g,'_').slice(0,120)+'.';
   for(const name of (await fsp.readdir(root)).filter(name=>name.startsWith(stem)&&name.endsWith('.original')).sort().reverse())if(!found.includes(path.join(root,name)))found.push(path.join(root,name));}catch{}
  copies.push(...found.slice(0,4));
 }
 let failure=null;
 for(const copy of new Set(copies)){
  let archive;try{archive=await zip.openArchiveCached(copy,{legacy:false});}catch(error){if(!isGone(error,copy))failure||=error;continue;}
  const entry=archive.byName.get(asset.prefix+asset.entry);if(entry&&entry.crc===asset.crc&&entry.size===asset.bytes)return {archive,entry};
  await archive.close();
 }
 if(failure)throw failure;return null;
}
// What a save took out of a note that is still open, which Undo or a paste can bring back: copies kept by nm-session.cjs.
const removed=new Map();   // CRC-32 and size -> the copies
function rememberRemoved({crc,size},copy){const at=crc+'|'+size;removed.set(at,(removed.get(at)||new Set()).add(copy));}
async function fromRemoved(asset){
 const copies=removed.get(asset.crc+'|'+asset.bytes);
 for(const copy of copies||[])try{const bytes=await require('./nm-seal.cjs').fsp.readFile(copy);if(bytes.length===asset.bytes&&zip.crc32(bytes)===asset.crc)return bytes;}catch(error){if(error.code==='ENOENT')copies.delete(copy);else if(error.syscall)throw error;}
 return null;
}
// Whether that says for certain that the file does not have it any more: it is not there, is no archive, or holds something else. Every other error
// (the file is busy, access is denied, the drive is away) says nothing about it. The error can be of another place it was moved to (placesOf).
const isGone=(error,file)=>!error?.syscall&&error?.code!=='MOVED_ON'||require('./replace-file.cjs').absent(error,error.path||file);
// The open archive that holds the asset, and its entry there; null when its file no longer has it. Throws when no file could be opened, or one that
// may have it could not.
async function fromFile(asset){
 let failure=null,unsure=null,opened=false;
 for(const file of placesOf(asset.file)){
  let archive;try{archive=await zip.openArchiveCached(file,{legacy:false});}catch(error){if(isGone(error,file))failure||=error;else unsure||=error;continue;}
  opened=true;const entry=located(archive,asset);if(entry)return {archive,entry};
  await archive.close();
 }
 if(unsure||!opened)throw unsure||failure;return null;
}
// The asset's bytes in order, in pieces of at most 192 KiB, from a fresh read of the file. The archive is open only while the
// generator runs, so a compaction's rename never meets a handle held for display (section 7.1).
async function* stream(asset,{signal,offset=0,length=asset.bytes-offset}={}){
 if(!isLazy(asset))throw Error('Not a lazy asset.');
 const end=offset+length;let at=0,failure=null,found=await fromFile(asset).catch(error=>{failure=error;return null;});
 if(!found){const bytes=await fromRemoved(asset).catch(error=>{failure||=error;return null;});if(bytes){for(at=offset;at<end;at+=CHUNK){signal?.throwIfAborted();yield Uint8Array.from(bytes.subarray(at,Math.min(end,at+CHUNK)));}return;}}
 if(!found){found=await fromOriginal(asset).catch(error=>{failure||=error;return null;});if(!found)throw failure||changed(asset);}
 const {archive,entry}=found;
 try{
  // A whole stored entry is checked against its CRC-32 before its last piece is given out (a deflated one is checked by inflating).
  // The bytes are read in as few reads as possible (reads of up to WHOLE_READ; the local header comes with the first) and
  // given out in pieces of CHUNK: on a network drive each read costs a round trip.
  if(entry.method===0){const whole=offset===0&&end===entry.size&&typeof zlib.crc32==='function';let crc=0;const first=offset===0?(await zip.locate(archive,entry,{prefetch:Math.min(WHOLE_READ,end)})).head:(await zip.locate(archive,entry),null);let block=first,blockAt=0;for(let position=offset;position<end;){signal?.throwIfAborted();if(!block||position>=blockAt+block.length){block=await archive.source.read(entry.dataStart+position,Math.min(WHOLE_READ,end-position));blockAt=position;}const piece=block.subarray(position-blockAt,Math.min(block.length,position-blockAt+CHUNK,end-blockAt));if(!piece.length)throw changed(asset);position+=piece.length;if(whole){crc=zlib.crc32(piece,crc);if(position>=end&&(crc>>>0)!==entry.crc)throw changed(asset);}yield new Uint8Array(piece.buffer.slice(piece.byteOffset,piece.byteOffset+piece.length));}return;}
  for await(const piece of zip.streamEntry(archive,entry,{chunk:CHUNK})){
   signal?.throwIfAborted();const from=Math.max(0,offset-at),to=Math.min(piece.length,end-at);
   if(to>from){const part=piece.subarray(from,to);for(let i=0;i<part.length;i+=CHUNK)yield Uint8Array.from(part.subarray(i,Math.min(part.length,i+CHUNK)));}
   // A complete read must advance the ZIP iterator past its last yield:
   // that is where it checks both the total size and CRC of deflated data.
   at+=piece.length;if(at>=end&&end<entry.size)return;
  }
 }finally{await archive.close();}
}
// The ones among `assets` whose bytes cannot be had: taken out of their file, damaged, or in a file that cannot be opened (which is tried once).
async function unreadable(assets){
 const found=new Set(),away=new Set();
 for(const asset of assets)if(away.has(asset.file))found.add(asset);else try{for await(const piece of stream(asset))void piece;}catch(error){found.add(asset);if(error.syscall)away.add(asset.file);}
 return found;
}
const readAll=asset=>require('./replace-file.cjs').afresh(async()=>{const parts=[];for await(const piece of stream(asset))parts.push(Buffer.from(piece));return Buffer.concat(parts);},{patience:0});
module.exports={isGone,isLazy,describe,textOrder,probeNow,fillSizes,cancelFill,FILL_AT_ONCE,onLearnedSizes,referenceHash,copyDigest,SIZED_FIRST,stream,unreadable,readAll,head,picture,key,located,rememberOriginal,rememberRemoved,rememberMove,HEAD_BYTES,CHUNK};
