'use strict';
// Opening a version 1 notepad (.nm/.wm whose manifest says version 1) the way a version 2 note opens (docs/NM-FORMAT-v2.md
// section 7.1(2)): only manifest.json and document.md are read; every picture and attachment is listed as a lazy asset
// (lazy-assets.cjs) whose bytes are read from the file when something needs them. The file is not changed; a save still
// converts it with one full rewrite (section 6).
//
// Before this, opening such a note read, hashed and copied every picture twice (into the archive worker's store and then into
// the window's source files) before its text could be shown: 4 to 5 seconds for an 84 MB note of 220 photos.
//
// Only a plain notepad is opened this way: a drawing or workspace archive, an archive with any entry other than manifest.json,
// document.md and assets/..., or anything this reader cannot vouch for (a damaged entry, a file changing while it is read) returns
// null, and the caller uses the full reader, which reports the problem as it always has.
const {ArchiveSource}=require('./archive-version-source.cjs');
const zip=require('./nm-zip.cjs'),lazyAssets=require('./lazy-assets.cjs');
const assetName=name=>/^assets\/[\w./ -]+$/.test(name)&&!name.split('/').some(part=>part==='..'||part==='.'||!part);
// Assets read at open, as base64, rather than listed: ink and drawing sidecars (read synchronously when a note is saved) and
// anything small enough that reading it now costs less than a later round trip.
const EAGER_BYTES=16*1024,DESCRIBE_AT_ONCE=8;
const eager=(name,bytes)=>name.endsWith('.json')||bytes<=EAGER_BYTES;
// {doc:{text,assets,id,title,meta,created}, revision, bytes} or null when the file is not a plain version 1 notepad.
async function openLazy(file){
 let source;try{source=await ArchiveSource.open(file,{maxBytes:200*1024*1024});}catch{return null;}
 const held={archive:null};
 try{return await list(file,source,held);}catch{return null;}
 finally{await held.archive?.close().catch(()=>{});await source.close().catch(()=>{});}
}
async function list(file,source,held){
 const manifest=await source.manifest();
 if(!manifest||manifest.kind!=='notepad')return null;
 const names=[...source.files.keys()];
 if(source.entries.length!==names.length||!names.every(name=>name==='manifest.json'||name==='document.md'||assetName(name)))return null;
 const archive=held.archive=await zip.openArchiveCached(file,{legacy:false});
 // The revision of a version 1 file is the digest of all its bytes (nm-revision.cjs fileRevision): one sequential read, made
 // while the text and the pictures' headers are read.
 const hashing=source.revision();hashing.catch(()=>{});
 const textEntry=source.files.get('document.md'),read=await source.read(textEntry);source.verifyEntry(textEntry,read,manifest);
 const text=read.bytes.toString('utf8'),assets={},pictures=names.filter(name=>name.startsWith('assets/'));
 for(const name of pictures){const entry=source.files.get(name),inZip=archive.byName.get(name);if(!inZip||inZip.crc!==entry.crc||inZip.size!==entry.original)return null;}
 for(let at=0;at<pictures.length;at+=DESCRIBE_AT_ONCE)await Promise.all(pictures.slice(at,at+DESCRIBE_AT_ONCE).map(async name=>{
  const entry=source.files.get(name);
  if(eager(name,entry.original)){const result=await source.read(entry);source.verifyEntry(entry,result,manifest);assets[name]=result.bytes.toString('base64');return;}
  assets[name]=await lazyAssets.describe({file,archive,name,entryName:name});
 }));
 const revision=await hashing;   // it checks the file is unchanged before and after: the listed places are the file's
 const ordered=Object.fromEntries(pictures.map(name=>[name,assets[name]]));
 const parsed=require('./notepad-format.cjs').fromArchive(text,manifest,ordered);
 return {doc:{text:parsed.text,assets:ordered,id:manifest.id??parsed.id,title:manifest.title,meta:parsed.meta,created:manifest.created},revision:revision.sha256,bytes:revision.bytes};
}
module.exports={openLazy,EAGER_BYTES};
