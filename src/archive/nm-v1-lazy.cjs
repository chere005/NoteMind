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
//
// Nothing whole-file is read (a note on a cloud drive reads every byte over the network): the end of the file (its central
// directory), manifest.json and document.md, each in one read, and the first two kilobytes of the first pictures for their size
// (lazy-assets SIZED_FIRST; the others' sizes come from the sizes kept between sessions or are learned after the note shows). The
// revision is the file's stamp (nm-revision.cjs: size, modification time, digest of the central directory), as for version 2.
const fsp=require('./nm-seal.cjs').fsp,{createHash}=require('node:crypto');
const zip=require('./nm-zip.cjs'),lazyAssets=require('./lazy-assets.cjs'),{revisionOfStamp}=require('./nm-revision.cjs');
const HASH=/^[a-f0-9]{64}$/,DESCRIBE_AT_ONCE=32;
const assetName=name=>/^assets\/[\w./ -]+$/.test(name)&&!name.split('/').some(part=>part==='..'||part==='.'||!part);
// Assets read at open, as base64, rather than listed: ink and drawing sidecars (read synchronously when a note is saved) and
// anything small enough that reading it now costs less than a later round trip.
const EAGER_BYTES=16*1024;
const eager=(name,bytes)=>name.endsWith('.json')||bytes<=EAGER_BYTES;
// {doc:{text,assets,id,title,meta,created}, revision, bytes} or null when the file is not a plain version 1 notepad.
async function openLazy(file,{sizes=null}={}){
 const held={archive:null};
 try{return await list(file,held,sizes);}catch{return null;}
 finally{await held.archive?.close().catch(()=>{});}
}
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
async function list(file,held,sizes){
 const before=await fsp.stat(file);
 const archive=held.archive=await zip.openArchiveCached(file,{legacy:false});
 const names=archive.entries.map(entry=>entry.name);
 if(!archive.byName.has('manifest.json')||!names.every(name=>name==='manifest.json'||name==='document.md'||assetName(name)))return null;
 // manifest.json and document.md: each one read (local header and data together), at the same time.
 const [manifestBytes,textBytes]=await Promise.all([zip.readEntry(archive,archive.byName.get('manifest.json')),zip.readEntry(archive,archive.byName.get('document.md'))]);
 const manifest=JSON.parse(manifestBytes.toString('utf8'));
 // The checks of the full reader (archive-version-source.cjs manifest and verifyEntry) that need no other entry's bytes.
 if(manifest?.format!=='notemind'||manifest.version!==1||manifest.kind!=='notepad'||manifest.content!=='document.md'||!manifest.files||typeof manifest.files!=='object'||Array.isArray(manifest.files))return null;
 for(const [name,info] of Object.entries(manifest.files)){const entry=archive.byName.get(name);if(!entry||!info||info.bytes!==entry.size||!HASH.test(info.sha256))return null;}
 for(const name of names)if(name!=='manifest.json'&&!Object.hasOwn(manifest.files,name))return null;
 if(manifest.files['manifest.json']&&(manifest.files['manifest.json'].sha256!==sha256(manifestBytes)||manifest.files['manifest.json'].bytes!==manifestBytes.length))return null;
 const textInfo=manifest.files['document.md'];if(!textInfo||textInfo.sha256!==sha256(textBytes)||textInfo.bytes!==textBytes.length)return null;
 const text=textBytes.toString('utf8'),assets={},pictures=names.filter(name=>name.startsWith('assets/'));
 // Each picture's size: from the sizes kept between sessions (by the entry's CRC-32 and size), or from its first bytes for the
 // first pictures of the text (many reads in flight at once); the rest are learned after the note is shown (lazy-assets fillSizes).
 const now=lazyAssets.probeNow(text,pictures),later=[];
 for(let at=0;at<pictures.length;at+=DESCRIBE_AT_ONCE)await Promise.all(pictures.slice(at,at+DESCRIBE_AT_ONCE).map(async name=>{
  const entry=archive.byName.get(name);
  if(eager(name,entry.size)){const bytes=await zip.readEntry(archive,entry);if(manifest.files[name].sha256!==sha256(bytes))throw Error('The Notepad attachment is damaged: '+name);assets[name]=bytes.toString('base64');return;}
  const asset=assets[name]=await lazyAssets.describe({file,archive,name,entryName:name,sizes,probe:!sizes||now.has(name)});
  if(!asset.width&&!now.has(name))later.push({name,entryName:name});
 }));
 lazyAssets.fillSizes({file,entries:later,sizes,text});
 const after=await fsp.stat(file);
 if(after.size!==before.size||after.mtimeMs!==before.mtimeMs)return null;
 const ordered=Object.fromEntries(pictures.map(name=>[name,assets[name]]));
 const parsed=require('./notepad-format.cjs').fromArchive(text,manifest,ordered);
 return {doc:{text:parsed.text,assets:ordered,id:manifest.id??parsed.id,title:manifest.title,meta:parsed.meta,created:manifest.created},revision:revisionOfStamp({size:after.size,mtimeMs:Math.floor(after.mtimeMs),directory:archive.cdHash}),bytes:after.size};
}
module.exports={openLazy,EAGER_BYTES};
