// The NoteMind folder as Sync with iCloud (src/icloud-sync.cjs) sees it: every Notepad (.nm, .wm, .md, .txt, .py) in
// Documents/NoteMind and its folders, a Markdown Notepad with the files of its picture folders. A Notepad's name is its place in the
// folder ('/'-separated) and its key is that name as this computer compares names (Mac and Windows ignore case). It changes files
// the way NoteMind's iCloud Drive copy does: whole files written beside and renamed into place, under the same per-file lock saving
// takes, never over unsaved edits; a deletion that arrives goes through NoteMind's own delete (Recently Deleted, then the Recycle
// Bin / Trash).
'use strict';
const fs=require('node:fs/promises'),fsSync=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),os=require('node:os');
const {cleanName}=require('./icloud-sync.cjs');

const NOTE=/\.(nm|wm|md|txt|py)$/i;
/** NoteMind's own working folders inside the NoteMind folder (the same list as src/icloud-copy.cjs): never Notepads. */
const WORKING_FOLDERS=new Set(['asset sources','backups','devices','image search work','installation backups','pdf markup']);
const VISIT_LIMIT=20000,DEPTH_LIMIT=10,COMPANION_FILES=1000;
const markdownFolders=file=>{const {sidecarFolder,legacyFolder}=require('./markdown-files.cjs');return [sidecarFolder(file),legacyFolder(file)];};
const localError=(message,code)=>Object.assign(Error(message),{code});
const LINK_TEXT_BYTES=8*1024*1024;
/** Ask iCloud to bring an evicted file back to this Mac (best effort; Windows downloads on access). */
function requestDownload(file,platform){
 if(platform!=='darwin')return;
 try{const child=require('node:child_process').spawn('brctl',['download',file],{stdio:'ignore'});child.on('error',()=>{});child.unref();}catch{}
}
/** The picture folders beside a Markdown Notepad its writing links to ("Trip-1a2b.assets/x.png"), as folder names. */
function linkedFolders(text){
 const out=new Set();
 let links=[];try{links=require('./markdown-files.cjs').references(text);}catch{return [];}
 for(const url of links){
  if(typeof url!=='string'||/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(url))continue;
  let decoded;try{decoded=decodeURIComponent(url.split(/[?#]/)[0]);}catch{continue;}
  const parts=decoded.replace(/^(?:\.\/)+/,'').split('/');
  if(parts.length>1&&/\.assets$/i.test(parts[0])&&!parts[0].startsWith('.')&&!/[\\:]/.test(parts[0]))out.add(parts[0]);
 }
 return [...out];
}

/**
 * `lock(file, job)` runs job under the per-file lock saving takes; `openState(file)` is 'dirty' (unsaved edits), 'clean' or null;
 * `trash(file)` deletes a Notepad the way NoteMind does (Recently Deleted, Recycle Bin / Trash); `discard(file)` moves a picture a
 * revision no longer has to the Recycle Bin / Trash (without it, the file is removed); `download(file)` asks iCloud Drive for an
 * evicted picture; `deletedItems()` lists Recently
 * Deleted ({path, deletedAt}); `readFacts(file)` gives a Notepad's {text, meta, id, kind} for the web reader's list; `onPulled(file)`
 * is told when a Notepad open without edits was rewritten (its tab reloads); `onNotify(what)` after a pass changed Notepads here.
 */
function createSyncHost({notesFolder,platform=process.platform,lock=(file,job)=>job(),openState=()=>null,trash=null,discard=null,download=requestDownload,deletedItems=async()=>[],readFacts=null,onPulled=()=>{},onNotify=()=>{},log=()=>{}}){
 if(!notesFolder)throw Error('iCloud sync needs the NoteMind folder.');
 const fold=platform==='darwin'||platform==='win32'?name=>String(name).normalize('NFC').toLowerCase():name=>String(name);
 const names=new Map();   // key → name, from the last list and every change since
 const abs=name=>path.join(notesFolder,...name.split('/'));
 const nameOf=key=>{const name=names.get(key);if(!name)throw localError('This Notepad is not in the NoteMind folder.','GONE');return name;};
 const exists=file=>fsSync.existsSync(file);
 /** The Notepad a picture folder's notemind.json names (sourceName), or undefined. */
 async function sourceNameOf(folder){
  try{const meta=path.join(folder,'notemind.json'),stat=await fs.stat(meta);if(stat.isFile()&&stat.size<=1024*1024){const value=JSON.parse(await fs.readFile(meta,'utf8'));if(value&&typeof value.sourceName==='string'&&value.sourceName)return value.sourceName;}}catch{}
  return undefined;
 }
 /**
  * A Markdown Notepad's own picture folders, as names beside it: the sidecar folder (named with a hash of its file name) always;
  * the old-layout folder ("A-B.assets") only when it is not another Notepad's. Two names can share that folder ("A B.md" and
  * "A-B.md"): then it is this Notepad's only when its notemind.json names it (sourceName), and otherwise no one's here; sync never
  * removes, moves or sends it as this Notepad's (src/markdown-files.cjs and markdown-version-source.cjs read it the same way).
  */
 async function ownFolders(file){
  if(!/\.md$/i.test(file))return [];
  const [sidecar,legacy]=markdownFolders(file),dir=path.dirname(file),me=fold(path.basename(file));
  if(fold(sidecar)===fold(legacy))return [sidecar];
  const sourceName=await sourceNameOf(path.join(dir,legacy));
  if(sourceName!==undefined)return fold(sourceName)===me?[sidecar,legacy]:[sidecar];
  let entries;try{entries=await fs.readdir(dir);}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return [sidecar,legacy];throw error;}
  const {legacyFolder}=require('./markdown-files.cjs');
  // A sibling iCloud Drive moved off this Mac (".A-B.md.icloud") is still a Notepad here: it shares the folder all the same.
  for(const entry of entries){const sibling=/^\.(.+)\.icloud$/.exec(entry)?.[1]??entry;if(fold(sibling)!==me&&/\.md$/i.test(sibling)&&fold(legacyFolder(sibling))===fold(legacy))return [sidecar];}
  return [sidecar,legacy];
 }
 /**
  * Picture folders beside a Markdown Notepad that its writing links to and no other Notepad here can own: left under the old name
  * by a rename in Finder or Explorer, or its old-layout folder shared by name with a sibling. A folder named for another Notepad here (its sidecar or old-layout name, evicted siblings
  * included) or whose notemind.json names another Notepad here is that Notepad's, never this one's.
  */
 async function strayFolders(file,text,own){
  if(text==null||!/\.md$/i.test(file))return [];
  const linked=linkedFolders(text).filter(folder=>!own.has(fold(folder)));
  if(!linked.length)return [];
  const dir=path.dirname(file),me=fold(path.basename(file)),claimed=new Set(),siblings=new Set();
  let entries;try{entries=await fs.readdir(dir);}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return [];throw error;}
  for(const entry of entries){
   const sibling=/^\.(.+)\.icloud$/.exec(entry)?.[1]??entry;
   if(fold(sibling)===me||!/\.md$/i.test(sibling))continue;
   siblings.add(fold(sibling));for(const folder of markdownFolders(path.join(dir,sibling)))claimed.add(fold(folder));
  }
  // Its own old-layout name shared with a sibling ("A B.md", "A-B.md") is no one's by name alone: the one whose writing links it
  // sends it (sending writes nothing anywhere but its own folder), unless its notemind.json names the other.
  const legacy=fold(markdownFolders(file)[1]),out=[];
  for(const folder of linked){
   if(claimed.has(fold(folder))&&fold(folder)!==legacy)continue;
   try{if(!(await fs.stat(path.join(dir,folder))).isDirectory())continue;}catch{continue;}
   const source=await sourceNameOf(path.join(dir,folder));
   if(source!==undefined&&fold(source)!==me&&siblings.has(fold(source)))continue;
   out.push(folder);
  }
  return out;
 }
 const drop=file=>discard?Promise.resolve(discard(file)).catch(error=>{if(exists(file))throw error;}):fs.rm(file,{force:true});

 /** A name this folder can hold and lists again: no hidden parts, no picture folder, not one of NoteMind's working folders. */
 function localName(name){
  const parts=cleanName(name).split('/').map(part=>part.replace(/^\.+/,'_'));
  for(let i=0;i<parts.length-1;i++)if(/\.assets$/i.test(parts[i]))parts[i]+=' folder';
  if(parts.length>1&&WORKING_FOLDERS.has(parts[0].toLowerCase()))parts[0]+=' (synced)';
  return parts.join('/');
 }
 /** This name, or "Name (2).ext" and on when another file has it here. */
 function freeName(name,except=null){
  const dot=name.lastIndexOf('.'),stem=name.slice(0,dot),ext=name.slice(dot);
  for(let n=1;n<1000;n++){
   const candidate=n>1?stem+' ('+n+')'+ext:name,key=fold(candidate);
   // A Markdown name whose picture folder is already here (left by a Notepad renamed in Finder, whose writing may still link it)
   // is taken too: a Notepad arriving under it would write into that folder.
   if(key===except||!exists(abs(candidate))&&!names.has(key)&&!(/\.md$/i.test(candidate)&&exists(path.join(path.dirname(abs(candidate)),markdownFolders(abs(candidate))[0]))))return candidate;
  }
  throw Error('No free name for '+name);
 }

 /** Every file in one picture folder, as {rel (beside the Notepad), file}; pictures iCloud Drive moved off this Mac in `evicted`. */
 async function folderFiles(dir,folder,evicted=null){
  const out=[];
  const walk=async(at,rel,depth)=>{
   let entries;try{entries=await fs.readdir(at,{withFileTypes:true});}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return;throw error;}
   for(const entry of entries){
    const placeholder=/^\.(.+)\.icloud$/.exec(entry.name);
    if(placeholder&&!entry.isDirectory()){if(evicted&&!exists(path.join(at,placeholder[1])))evicted.push(path.join(at,placeholder[1]));continue;}
    if(entry.name.startsWith('.')||/\.tmp$/i.test(entry.name))continue;
    const full=path.join(at,entry.name),inner=rel+'/'+entry.name;
    if(entry.isDirectory()){if(depth<DEPTH_LIMIT)await walk(full,inner,depth+1);}
    else if(entry.isFile()){out.push({rel:inner,file:full});if(out.length>COMPANION_FILES)throw Error(folder+' has too many pictures to sync.');}
   }
  };
  await walk(path.join(dir,folder),folder,0);
  return out;
 }
 /**
  * The files a Markdown Notepad sends with it, as {rel (beside the Notepad), file}: only those in its own picture folders (its
  * sidecar, its old-layout folder when that is its own, and a folder a rename in Finder or Explorer left under its old name that no
  * other Notepad here owns), each as "<own folder>/<path inside>". A folder it merely links that is another Notepad's never goes
  * with it. A picture iCloud Drive's Optimize Storage moved off this Mac (".x.png.icloud") makes the whole Notepad unavailable
  * until it downloads, so a revision never goes up without it.
  */
 async function companionFiles(name,text=null){
  if(!/\.md$/i.test(name))return [];
  const file=abs(name),dir=path.dirname(file),out=[],evicted=[];
  if(text==null)try{const stat=await fs.stat(file);if(stat.size<=LINK_TEXT_BYTES)text=await fs.readFile(file,'utf8');}catch(error){if(error.code!=='ENOENT')throw error;}
  const own=await ownFolders(file),folders=new Map();
  for(const folder of [...own,...await strayFolders(file,text,new Set(own.map(fold)))])if(!folders.has(fold(folder)))folders.set(fold(folder),folder);
  for(const folder of folders.values()){out.push(...await folderFiles(dir,folder,evicted));if(out.length>COMPANION_FILES)throw Error(name+' has too many pictures to sync.');}
  if(evicted.length){
   for(const picture of evicted)try{download(picture,platform);}catch{}
   throw localError('Pictures of '+name+' are not downloaded from iCloud Drive yet.','UNAVAILABLE');
  }
  return out.sort((a,b)=>a.rel<b.rel?-1:a.rel>b.rel?1:0);
 }

 async function fingerprint(key){
  const name=nameOf(key),stat=await fs.stat(abs(name));
  const parts=[stat.size+':'+stat.mtimeMs];
  for(const {rel,file} of await companionFiles(name)){const s=await fs.stat(file);parts.push(rel+':'+s.size+':'+s.mtimeMs);}
  return parts.length===1?parts[0]:crypto.createHash('sha256').update(parts.join('\n')).digest('hex');
 }
 async function read(key){
  const name=nameOf(key);
  const bytes=new Uint8Array(await fs.readFile(abs(name)));
  const companions=[];
  const text=/\.md$/i.test(name)&&bytes.length<=LINK_TEXT_BYTES?Buffer.from(bytes).toString('utf8'):null;
  for(const {rel,file} of await companionFiles(name,text))companions.push({rel,bytes:new Uint8Array(await fs.readFile(file))});
  return {bytes,companions};
 }

 /** Write a file whole: beside it first, then renamed into place (keeping a hidden temporary out of every listing). */
 async function writeWhole(file,bytes){
  await fs.mkdir(path.dirname(file),{recursive:true});
  const temp=path.join(path.dirname(file),'.'+path.basename(file)+'.'+crypto.randomUUID()+'.tmp');
  try{await fs.writeFile(temp,bytes);await fs.rename(temp,file);}finally{await fs.rm(temp,{force:true});}
 }
 const SAFE_PART=/^[^\u0000-\u001f\u007f\\:*?"<>|]+$/;
 const validRel=rel=>{const parts=String(rel).split('/');return parts.length>1&&/\.assets$/i.test(parts[0])&&parts.every(part=>part&&part!=='.'&&part!=='..'&&SAFE_PART.test(part));};
 const numbered=(inner,n)=>{const at=inner.lastIndexOf('/'),dir=inner.slice(0,at+1),base=inner.slice(at+1),dot=base.lastIndexOf('.');return dot>0?dir+base.slice(0,dot)+' ('+n+')'+base.slice(dot):dir+base+' ('+n+')';};
 const textOf=bytes=>{const buffer=Buffer.from(bytes);if(buffer.length>LINK_TEXT_BYTES)return null;const text=buffer.toString('utf8');return Buffer.from(text,'utf8').equals(buffer)?text:null;};
 /**
  * A Notepad's incoming pictures placed here, by one rule: every picture goes into the sidecar folder of the name it has HERE
  * (`target`), whatever folder the sending computer kept it in, and its writing's links and its notemind.json (sourceName, the
  * attachments its meta names) are pointed at that folder with the rewrite NoteMind's own save uses (src/markdown-files.cjs).
  * A picture never lands in a folder named for another Notepad here. Payloads from 1.7 builds before this rule
  * (`layout` other than 2) listed folders the Notepad merely linked: only the sending Notepad's own folders, by its name
  * (`payload.from`), are taken from them; the rest are left out, never written. Returns {bytes, files: [{rel, bytes}], rewritten}.
  */
 function placeCompanions(target,payload,sender){
  const bytes=payload.bytes;
  if(!/\.md$/i.test(target))return {bytes,files:[],rewritten:false};
  const markdown=require('./markdown-files.cjs');
  const own=markdown.sidecarFolder(abs(target)),from=String(payload.from||sender||target).split('/').pop();
  const senderSide=fold(markdown.sidecarFolder(from)),senderOwn=new Set([senderSide,fold(markdown.legacyFolder(from))]);
  let list=(payload.companions||[]).filter(c=>c&&typeof c.rel==='string'&&c.bytes&&validRel(c.rel));
  if(payload.layout!==2)list=list.filter(c=>senderOwn.has(fold(c.rel.split('/')[0])));
  // The sender's sidecar first, so its files keep their names here and its notemind.json is the one kept.
  const rank=c=>fold(c.rel.split('/')[0])===senderSide?0:1;
  list=[...list].sort((a,b)=>rank(a)-rank(b)||(a.rel<b.rel?-1:a.rel>b.rel?1:0));
  const taken=new Set(['notemind.json']),places=new Map(),folders=new Set(),files=[];let meta=null,rewritten=false;
  for(const c of list){
   const parts=c.rel.split('/'),inner=parts.slice(1).join('/');
   folders.add(fold(parts[0]));
   if(fold(inner)==='notemind.json'){meta??=c;continue;}
   let place=inner;for(let n=2;taken.has(fold(place));n++)place=numbered(inner,n);
   taken.add(fold(place));places.set(fold(c.rel),place);
   files.push({rel:own+'/'+place,bytes:c.bytes});
   if(own+'/'+place!==c.rel)rewritten=true;
  }
  const mapping=Object.create(null);
  for(const c of list){const place=places.get(fold(c.rel));if(place!==undefined&&own+'/'+place!==c.rel)mapping[c.rel]=own+'/'+place;}
  let out=bytes;
  const text=folders.size?textOf(bytes):null;
  if(text!=null){
   const links=Object.create(null);
   for(const url of markdown.references(text)){
    if(typeof url!=='string'||/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(url))continue;
    const cut=url.search(/[?#]/),body=cut<0?url:url.slice(0,cut),tail=cut<0?'':url.slice(cut);
    let decoded;try{decoded=decodeURIComponent(body);}catch{continue;}
    const lead=/^(?:\.\/)+/.exec(body)?.[0]??'',raw=body.slice(lead.length).split('/'),parts=decoded.replace(/^(?:\.\/)+/,'').split('/');
    if(parts.length<2||raw.length!==parts.length||!folders.has(fold(parts[0])))continue;
    const inner=parts.slice(1).join('/'),place=places.get(fold(parts.join('/')))??inner;
    const next=own+'/'+(place===inner?raw.slice(1).join('/'):place.split('/').map(encodeURIComponent).join('/'))+tail;
    if(next!==url){links[url]=next;mapping[url]=next;}
   }
   if(Object.keys(links).length){const next=markdown.rewriteAll(text,links);if(next!==text){out=Buffer.from(next,'utf8');rewritten=true;}}
  }
  if(meta){
   const name=path.basename(abs(target));
   try{
    const value=JSON.parse(Buffer.from(meta.bytes).toString('utf8'));
    if(value&&typeof value==='object'&&!Array.isArray(value)){
     const mapped=item=>typeof item==='string'&&Object.hasOwn(mapping,item)?mapping[item]:item;
     if(value.sourceName!==name||Object.keys(mapping).length||meta.rel!==own+'/notemind.json'){
      value.sourceName=name;
      if(value.meta&&typeof value.meta==='object')value.meta=markdown.remapMeta(value.meta,mapping);
      if(Array.isArray(value.extraAssets))value.extraAssets=value.extraAssets.map(mapped);
      files.push({rel:own+'/notemind.json',bytes:Buffer.from(JSON.stringify(value))});rewritten=true;
     }else files.push({rel:own+'/notemind.json',bytes:meta.bytes});
    }
   }catch{}   // metadata that does not read is left out: NoteMind rebuilds it on save
  }
  return {bytes:out,files,rewritten};
 }
 /**
  * A Notepad's sidecar folder as the payload has it: its files written, any other file in it to the Recycle Bin / Trash. Only that
  * one folder, named for this Notepad's name here: never an old-layout folder, a folder its writing links, or another Notepad's.
  */
 async function writeCompanions(name,files){
  if(!/\.md$/i.test(name))return;
  const dir=path.dirname(abs(name)),own=markdownFolders(abs(name))[0],keep=new Set();
  for(const {rel,bytes} of files){
   const parts=rel.split('/');
   if(fold(parts[0])!==fold(own)||!validRel(rel))continue;
   keep.add(fold(rel));
   await writeWhole(path.join(dir,...parts),bytes);
  }
  for(const {rel,file} of await folderFiles(dir,own))if(!keep.has(fold(rel)))await drop(file);
 }

 async function list(){
  if(!exists(notesFolder))throw localError('The NoteMind folder is not here.','UNAVAILABLE');
  const out=[];let visited=0;
  names.clear();
  const walk=async(dir,rel,depth)=>{
   const entries=await fs.readdir(dir,{withFileTypes:true});   // a folder that cannot be read stops the pass: nothing reads as deleted
   for(const entry of entries){
    if(++visited>VISIT_LIMIT)throw localError('There are too many files in the NoteMind folder to sync.','UNAVAILABLE');
    const inner=rel?rel+'/'+entry.name:entry.name;
    if(entry.isDirectory()){
     if(entry.name.startsWith('.')||/\.assets$/i.test(entry.name)||!rel&&WORKING_FOLDERS.has(entry.name.toLowerCase()))continue;
     if(depth<DEPTH_LIMIT)await walk(path.join(dir,entry.name),inner,depth+1);
     continue;
    }
    // A Notepad iCloud Drive's Optimize Storage moved out of the Documents folder (".Name.md.icloud"): unavailable, never deleted.
    const evicted=/^\.(.+)\.icloud$/.exec(entry.name);
    if(evicted&&NOTE.test(evicted[1])){const name=rel?rel+'/'+evicted[1]:evicted[1];if(!exists(path.join(dir,evicted[1]))){out.push({key:fold(name),name,unavailable:true});names.set(fold(name),name);}continue;}
    if(entry.name.startsWith('.')||/\.tmp$/i.test(entry.name)||!entry.isFile()||!NOTE.test(entry.name))continue;
    out.push({key:fold(inner),name:inner});names.set(fold(inner),inner);
   }
  };
  await walk(notesFolder,'',0);
  // Deleted in NoteMind (Recently Deleted): a deliberate deletion, sent to iCloud however many there are.
  let deleted=[];try{deleted=await deletedItems();}catch(error){log('Recently Deleted could not be read: '+(error?.message??error));}
  for(const item of Array.isArray(deleted)?deleted:[]){
   if(typeof item?.path!=='string')continue;
   const rel=path.relative(notesFolder,item.path);
   if(!rel||rel.startsWith('..')||path.isAbsolute(rel))continue;
   const name=rel.split(path.sep).join('/');
   out.push({key:fold(name),name,deleted:true,deletedAt:item.deletedAt,folder:!NOTE.test(name)});
  }
  return out;
 }

 async function create({name,payload}){
  const target=freeName(localName(name)),key=fold(target),file=abs(target),placed=placeCompanions(target,payload,name);
  await lock(file,async()=>{
   if(exists(file))throw localError('A file appeared at '+target+'.','LOCAL_CHANGED');
   await writeCompanions(target,placed.files);
   await writeWhole(file,placed.bytes);
  });
  names.set(key,target);
  return {key,name:target,rewritten:placed.rewritten};
 }

 async function replace(key,{payload,name},{fingerprint:expected=null}={}){
  const from=nameOf(key),file=abs(from);
  const wanted=name&&name!==from?localName(name):from;
  const target=fold(wanted)===key?wanted:freeName(wanted);
  if(target!==from&&openState(file))throw localError(from+' is open.','BUSY');
  const placed=placeCompanions(target,payload,name||from);
  await lock(file,async()=>{
   if(!exists(file))throw localError(from+' is not here any more.','LOCAL_CHANGED');
   if(openState(file)==='dirty')throw localError(from+' has unsaved edits.','BUSY');   // waits: once saved, it is a change here
   if(expected!=null&&await fingerprint(key)!==expected)throw localError(from+' changed here.','LOCAL_CHANGED');
   if(target===from){await writeCompanions(from,placed.files);await writeWhole(file,placed.bytes);return;}
   // Renamed and rewritten elsewhere: the new version goes in at its new place with its pictures in its own folder there, then the
   // old file goes, and the old name's own picture folders (decided before the move) unless the new writing still links one.
   // Never a folder the old text merely linked: that may be another Notepad's.
   const ownList=await ownFolders(file);
   if(fold(target)===key){await writeWhole(file,placed.bytes);await fs.rename(file,abs(target));}
   else{await writeWhole(abs(target),placed.bytes);await fs.rm(file,{force:true});}
   await writeCompanions(target,placed.files);
   const text=textOf(placed.bytes),linked=new Set((text==null?[]:linkedFolders(text)).map(fold)),mine=fold(markdownFolders(abs(target))[0]);
   for(const folder of new Set(ownList)){
    if(fold(folder)===mine||linked.has(fold(folder)))continue;
    for(const {file:picture} of await folderFiles(path.dirname(file),folder))await drop(picture);
    await removeEmpty(path.join(path.dirname(file),folder));
   }
  });
  names.delete(key);names.set(fold(target),target);
  if(target===from)try{onPulled(file);}catch{}
  return {key:fold(target),name:target,rewritten:placed.rewritten};
 }
 /** A folder and the folders inside it, when nothing is left in them (a hidden file or a stray keeps them). */
 async function removeEmpty(folder){
  let entries;try{entries=await fs.readdir(folder,{withFileTypes:true});}catch{return;}
  for(const entry of entries)if(entry.isDirectory())await removeEmpty(path.join(folder,entry.name));
  await fs.rmdir(folder).catch(()=>{});
 }

 async function rename(key,name){
  const from=nameOf(key),wanted=localName(name);
  if(wanted===from)return {key,name:from};
  const file=abs(from);
  if(openState(file))throw localError(from+' is open.','BUSY');
  const caseOnly=fold(wanted)===key,target=caseOnly?wanted:freeName(wanted);
  await lock(file,async()=>{
   if(!exists(file))throw localError(from+' is not here any more.','LOCAL_CHANGED');
   const to=abs(target);
   await fs.mkdir(path.dirname(to),{recursive:true});
   // Its picture folders follow it, except one its writing links to by name (renamed in Finder or Explorer elsewhere): moving
   // that one would break the links.
   let linked=new Set();
   if(/\.md$/i.test(from))try{const stat=await fs.stat(file);if(stat.size<=LINK_TEXT_BYTES)linked=new Set(linkedFolders(await fs.readFile(file,'utf8')).map(fold));}catch{}
   // Only folders that are its own go, and only to a name that is free for it: an old-layout folder another Notepad shares
   // ("A B.md" and "A-B.md") stays where it is, and one is never moved onto a name another Notepad there would claim.
   const mine=new Set((await ownFolders(file)).map(fold));
   const folders=/\.md$/i.test(from)?markdownFolders(file).map((folder,i)=>[folder,path.join(path.dirname(file),folder),path.join(path.dirname(to),markdownFolders(to)[i])]).filter(([folder])=>mine.has(fold(folder))&&!linked.has(fold(folder))).map(([,a,b])=>[a,b]):[];
   await fs.rename(file,to);
   const theirs=new Set((await ownFolders(to)).map(fold));
   for(const [a,b] of folders)if(theirs.has(fold(path.basename(b)))&&exists(a)&&(!exists(b)||fold(a)===fold(b)&&a!==b))await fs.rename(a,b).catch(error=>log('picture folder of '+target+': '+error.message));
  });
  names.delete(key);names.set(fold(target),target);
  return {key:fold(target),name:target};
 }

 async function remove(key,{fingerprint:expected=null}={}){
  const name=nameOf(key),file=abs(name);
  if(!trash)throw Error('Deleting is not available here.');
  if(openState(file))throw localError(name+' is open.','BUSY');
  let folders=[];
  await lock(file,async()=>{
   folders=(await ownFolders(file)).map(folder=>path.join(path.dirname(file),folder));
   if(!exists(file))return;
   if(expected!=null&&await fingerprint(key)!==expected)throw localError(name+' changed here.','LOCAL_CHANGED');
  });
  await trash(file);
  for(const folder of new Set(folders))if(exists(folder))await trash(folder).catch(error=>log('picture folder of '+name+': '+error.message));
  names.delete(key);
 }

 async function facts(key,payload){
  const name=nameOf(key);
  if(readFacts)return readFacts(abs(name));
  return {text:/\.(md|txt|py)$/i.test(name)?Buffer.from(payload.bytes).toString('utf8'):'',meta:{kind:name.slice(name.lastIndexOf('.')+1).toLowerCase()}};
 }

 return {list,fingerprint,read,create,replace,rename,remove,facts,notify:what=>onNotify(what),fileOf:abs,fold,localName};
}

const digest=async bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

/** The sync's memory of what it last agreed with iCloud, kept with the app's own files. */
function jsonStore(file){
 return {
  async load(){try{return JSON.parse(await fs.readFile(file,'utf8'));}catch{return null;}},
  async save(value){
   await fs.mkdir(path.dirname(file),{recursive:true});
   const temporary=file+'.'+crypto.randomUUID()+'.tmp';
   await fs.writeFile(temporary,JSON.stringify(value)+'\n');
   await fs.rename(temporary,file);
  },
 };
}

/** This computer's name, as the other computers' conflict copies call it. */
const deviceName=()=>{
 const name=os.hostname().replace(/\.local$/i,'').replace(/[-_]+/g,' ').trim();
 return (name||(process.platform==='win32'?'Windows PC':'Mac')).slice(0,32);
};

module.exports={createSyncHost,digest,jsonStore,deviceName,WORKING_FOLDERS};
