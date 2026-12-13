'use strict';
// Lazy pictures and attachments of an open .nm (docs/NM-FORMAT-v2.md section 7.1(2)): opening a note lists its assets
// ({name, size, type, picture size}) and reads none of them. An asset is a small frozen descriptor of where its bytes are in the
// file (entry name, CRC-32, size); its bytes are streamed from the archive only when something needs them (an image near the
// viewport, an export, a save that must write them). Every reader checks the entry still has the CRC-32 and size it was listed with.
const {imageSize}=require('image-size');
const zip=require('./nm-zip.cjs'),zlib=require('node:zlib');
const HEAD_BYTES=256*1024,FIRST_HEAD_BYTES=64*1024,CHUNK=196608;
const MIME={png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',bmp:'image/bmp',avif:'image/avif',svg:'image/svg+xml'};
const isLazy=value=>!!value&&typeof value==='object'&&value.lazyAsset===1&&typeof value.entry==='string'&&Number.isSafeInteger(value.bytes)&&value.bytes>=0&&typeof value.key==='string';
const key=(file,prefix,entry,crc,bytes)=>file+'|'+prefix+entry+'|'+crc+'|'+bytes;
const changed=()=>Object.assign(Error('The file changed since this asset was listed.'),{code:'LAZY_ASSET_CHANGED'});
// The first bytes of an entry (inflated when the entry is deflated), enough for an image header.
async function head(archive,entry,limit=HEAD_BYTES){
 const size=Math.min(limit,entry.size);if(!size)return Buffer.alloc(0);
 if(entry.method===0)return archive.source.read(entry.dataStart,size);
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
async function describe({file,prefix='',archive,name,entryName}){
 const entry=archive.byName.get(entryName)||archive.byName.get(prefix+entryName);   // a project note is read through a view without its prefix
 if(!entry)throw Error('Asset '+entryName+' is not in the file.');
 // Most pictures say their size in their first few kilobytes; only one whose header is longer (a large EXIF block) reads more.
 let facts=picture(name,await head(archive,entry,FIRST_HEAD_BYTES));
 if(facts.mime&&!facts.width&&entry.size>FIRST_HEAD_BYTES)facts=picture(name,await head(archive,entry));
 return Object.freeze({lazyAsset:1,entry:entryName,name,bytes:entry.size,chars:4*Math.ceil(entry.size/3),crc:entry.crc,file,prefix,key:key(file,prefix,entryName,entry.crc,entry.size),...facts});
}
// The asset's bytes in order, in pieces of at most 192 KiB, from a fresh read of the file. The archive is open only while the
// generator runs, so a compaction's rename never meets a handle held for display (section 7.1).
async function* stream(asset,{signal,offset=0,length=asset.bytes-offset}={}){
 if(!isLazy(asset))throw Error('Not a lazy asset.');
 const archive=await zip.openArchiveCached(asset.file,{legacy:false});
 try{
  const entry=archive.byName.get(asset.prefix+asset.entry);if(!entry||entry.crc!==asset.crc||entry.size!==asset.bytes)throw changed();
  const end=offset+length;let at=0;
  // A whole stored entry is checked against its CRC-32 before its last piece is given out (a deflated one is checked by inflating).
  if(entry.method===0){const whole=offset===0&&end===entry.size&&typeof zlib.crc32==='function';let crc=0;for(let position=offset;position<end;){signal?.throwIfAborted();const piece=await archive.source.read(entry.dataStart+position,Math.min(CHUNK,end-position));if(!piece.length)throw changed();position+=piece.length;if(whole){crc=zlib.crc32(piece,crc);if(position>=end&&(crc>>>0)!==entry.crc)throw changed();}yield new Uint8Array(piece.buffer.slice(piece.byteOffset,piece.byteOffset+piece.length));}return;}
  for await(const piece of zip.streamEntry(archive,entry,{chunk:CHUNK})){
   signal?.throwIfAborted();const from=Math.max(0,offset-at),to=Math.min(piece.length,end-at);
   if(to>from){const part=piece.subarray(from,to);for(let i=0;i<part.length;i+=CHUNK)yield Uint8Array.from(part.subarray(i,Math.min(part.length,i+CHUNK)));}
   at+=piece.length;if(at>=end)return;
  }
 }finally{await archive.close();}
}
async function readAll(asset){const parts=[];for await(const piece of stream(asset))parts.push(Buffer.from(piece));return Buffer.concat(parts);}
module.exports={isLazy,describe,stream,readAll,head,picture,key,HEAD_BYTES,CHUNK};
