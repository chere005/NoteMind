// The NoteMind folder as Sync with iCloud (src/icloud-sync.cjs) sees it: every Notepad (.nm, .wm, .md, .txt, .py) in
// Documents/NoteMind and its folders, a Markdown Notepad with the files of its picture folders. A Notepad's name is its place in the
// folder ('/'-separated) and its key is that name as this computer compares names (Mac and Windows ignore case). It changes files
// the way NoteMind's iCloud Drive copy does: whole files written beside and renamed into place, under the same per-file lock saving
// takes, never over unsaved edits; a deletion that arrives goes through NoteMind's own delete (Recently Deleted, then the Recycle
// Bin / Trash) of the Notepad file alone. Sync never deletes, trashes or moves a picture, attachment or picture folder: receiving
// only adds files to (or rewrites them in) the Notepad's own sidecar folder, and a rename or move copies its folders to the new place.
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
/** The pictures in folders beside a Markdown Notepad its writing links to, as paths beside it ("Trip-1a2b.assets/x.png"). */
function linkedFiles(text){
 const out=new Set();
 let links=[];try{links=require('./markdown-files.cjs').references(text);}catch{return [];}
 for(const url of links){
  if(typeof url!=='string'||/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(url))continue;
  let decoded;try{decoded=decodeURIComponent(url.split(/[?#]/)[0]);}catch{continue;}
  const parts=decoded.replace(/^(?:\.\/)+/,'').split('/');
  if(parts.length>1&&/\.assets$/i.test(parts[0])&&!parts[0].startsWith('.')&&!/[\\:]/.test(parts[0]))out.add(parts.join('/'));
 }
 return [...out];
}
/** The picture folders beside a Markdown Notepad its writing links to, as folder names. */
const linkedFolders=text=>[...new Set(linkedFiles(text).map(rel=>rel.split('/')[0]))];

/**
 * `lock(file, job)` runs job under the per-file lock saving takes; `openState(file)` is 'dirty' (unsaved edits), 'clean' or null;
 * `trash(file)` deletes a Notepad file the way NoteMind does (Recently Deleted, Recycle Bin / Trash); `download(file)` asks iCloud
 * Drive for an evicted picture; `deletedItems()` lists Recently Deleted ({path, deletedAt}); `readFacts(file)` gives a Notepad's {text, meta, id, kind} for the web reader's list; `onPulled(file)`
 * is told when a Notepad open without edits was rewritten (its tab reloads); `onNotify(what)` after a pass changed Notepads here.
 */
function createSyncHost({notesFolder,platform=process.platform,lock=(file,job)=>job(),openState=()=>null,trash=null,download=requestDownload,deletedItems=async()=>[],readFacts=null,onPulled=()=>{},onNotify=()=>{},log=()=>{}}){
 if(!notesFolder)throw Error('iCloud sync needs the NoteMind folder.');
 const fold=platform==='darwin'||platform==='win32'?name=>String(name).normalize('NFC').toLowerCase():name=>String(name);
 const names=new Map();   // key → name, from the last list and every change since
 const abs=name=>path.join(notesFolder,...name.split('/'));
 const nameOf=key=>{const name=names.get(key);if(!name)throw localError('This Notepad is not in the NoteMind folder.','GONE');return name;};
 const exists=file=>fsSync.existsSync(file);
 const isFolder=file=>{try{return fsSync.statSync(file).isDirectory();}catch{return false;}};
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
  let entries;try{entries=await fs.readdir(dir);}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return [sidecar,legacy];throw error;}
  // One another Notepad's writing links (left by a rename in Finder or Explorer) is that Notepad's, whatever its name or a stale
  // notemind.json says: never removed, moved or sent as this one's.
  if(await linkedByOther(dir,me,legacy,entries,sourceName===undefined||fold(sourceName)!==me))return [sidecar];
  if(sourceName!==undefined)return fold(sourceName)===me?[sidecar,legacy]:[sidecar];
  const {legacyFolder}=require('./markdown-files.cjs');
  // A sibling iCloud Drive moved off this Mac (".A-B.md.icloud") is still a Notepad here: it shares the folder all the same.
  for(const entry of entries){const sibling=/^\.(.+)\.icloud$/.exec(entry)?.[1]??entry;if(fold(sibling)!==me&&/\.md$/i.test(sibling)&&fold(legacyFolder(sibling))===fold(legacy))return [sidecar];}
  return [sidecar,legacy];
 }
 /**
  * Whether another Markdown Notepad beside this one (`me`) links `folder` (when it is there). One whose writing cannot be read
  * here (moved off this Mac by iCloud Drive, or too large) might, unless `unsure` is false.
  */
 async function linkedByOther(dir,me,folder,entries,unsure=true){
  try{if(!(await fs.stat(path.join(dir,folder))).isDirectory())return false;}catch{return false;}
  for(const entry of entries){
   const evicted=/^\.(.+)\.icloud$/.exec(entry)?.[1],sibling=evicted??entry;
   if(fold(sibling)===me||!/\.md$/i.test(sibling))continue;
   if(evicted){if(unsure&&!exists(path.join(dir,evicted)))return true;continue;}
   try{
    const file=path.join(dir,entry),stat=await fs.stat(file);
    if(!stat.isFile())continue;
    if(stat.size>LINK_TEXT_BYTES){if(unsure)return true;continue;}
    if(linkedFolders(await fs.readFile(file,'utf8')).some(linked=>fold(linked)===fold(folder)))return true;
   }catch{}
  }
  return false;
 }
 /** The folders a Markdown Notepad here owns or its writing links to (folded): never "taken" for it by another name. */
 async function foldersOf(file){
  const out=new Set();
  if(!/\.md$/i.test(file))return out;
  for(const folder of await ownFolders(file))out.add(fold(folder));
  const text=await textAt(file);
  if(text!=null)for(const folder of linkedFolders(text))out.add(fold(folder));
  return out;
 }
 async function textAt(file){try{const stat=await fs.stat(file);if(stat.isFile()&&stat.size<=LINK_TEXT_BYTES)return await fs.readFile(file,'utf8');}catch{}return null;}
 /**
  * Picture folders beside a Markdown Notepad that its writing links to and no other Notepad here can own: left under the old name
  * by a rename in Finder or Explorer, or its old-layout folder shared by name with a sibling. A folder named for another Notepad here (its sidecar or old-layout name, evicted siblings
  * included) or whose notemind.json names another Notepad here is that Notepad's, never this one's.
  */
 async function strayFolders(file,text,own){
  if(text==null||!/\.md$/i.test(file))return [];
  const linked=linkedFolders(text).filter(folder=>!own.has(fold(folder)));
  if(!linked.length)return [];
  const dir=path.dirname(file),me=fold(path.basename(file)),sidecars=new Set(),legacies=new Map(),siblings=new Map();
  let entries;try{entries=await fs.readdir(dir);}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return [];throw error;}
  for(const entry of entries){
   const sibling=/^\.(.+)\.icloud$/.exec(entry)?.[1]??entry;
   if(fold(sibling)===me||!/\.md$/i.test(sibling))continue;
   siblings.set(fold(sibling),path.join(dir,sibling));
   const [sidecar,old]=markdownFolders(path.join(dir,sibling));
   sidecars.add(fold(sidecar));if(!legacies.has(fold(old)))legacies.set(fold(old),[]);legacies.get(fold(old)).push(path.join(dir,sibling));
  }
  // Its own old-layout name shared with a sibling ("A B.md", "A-B.md") is no one's by name alone: the one whose writing links it
  // sends it (sending writes nothing anywhere but its own folder), unless its notemind.json names the other. Another Notepad's
  // old-layout name or notemind.json claims a folder only when that folder is its own (a Notepad that arrived under the name a rename in Finder
  // left behind does not take the folder the renamed one links).
  const legacy=fold(markdownFolders(file)[1]),out=[],owns=async(sibling,folder)=>(await ownFolders(sibling)).some(own=>fold(own)===fold(folder));
  for(const folder of linked){
   if(sidecars.has(fold(folder)))continue;
   if(fold(folder)!==legacy&&legacies.has(fold(folder))){
    let theirs=false;
    for(const sibling of legacies.get(fold(folder)))if(await owns(sibling,folder)){theirs=true;break;}
    if(theirs)continue;
   }
   try{if(!(await fs.stat(path.join(dir,folder))).isDirectory())continue;}catch{continue;}
   const source=await sourceNameOf(path.join(dir,folder));
   if(source!==undefined&&fold(source)!==me&&siblings.has(fold(source))&&await owns(siblings.get(fold(source)),folder))continue;
   out.push(folder);
  }
  return out;
 }

 /** A name this folder can hold and lists again: no hidden parts, no picture folder, not one of NoteMind's working folders. */
 function localName(name){
  const parts=cleanName(name).split('/').map(part=>part.replace(/^\.+/,'_'));
  for(let i=0;i<parts.length-1;i++)if(/\.assets$/i.test(parts[i]))parts[i]+=' folder';
  if(parts.length>1&&WORKING_FOLDERS.has(parts[0].toLowerCase()))parts[0]+=' (synced)';
  return parts.join('/');
 }
 /**
  * This name, or "Name (2).ext" and on when another file has it here. A Markdown name whose picture folder (sidecar or old layout)
  * is already here is taken too (left by a Notepad renamed in Finder, whose writing may still link it): a Notepad arriving under it
  * would write into that folder or count it as its own. Except a folder in `mine`, the moving Notepad's own or linked folders (a
  * rename there and back finds its own folder waiting).
  */
 function freeName(name,mine=new Set()){
  const dot=name.lastIndexOf('.'),stem=name.slice(0,dot),ext=name.slice(dot);
  const folderTaken=candidate=>/\.md$/i.test(candidate)&&markdownFolders(abs(candidate)).some(folder=>!mine.has(fold(folder))&&exists(path.join(path.dirname(abs(candidate)),folder)));
  for(let n=1;n<1000;n++){
   const candidate=n>1?stem+' ('+n+')'+ext:name,key=fold(candidate);
   if(!exists(abs(candidate))&&!names.has(key)&&!folderTaken(candidate))return candidate;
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
  let own=await ownFolders(file);
  // Once its sidecar is here, its old-layout folder goes only while its writing links into it (as a stray folder does): pictures
  // already moved into the sidecar are never sent twice.
  const sidecar=markdownFolders(file)[0];
  if(own.length>1&&text!=null&&isFolder(path.join(dir,sidecar))){const linked=new Set(linkedFolders(text).map(fold));own=own.filter(folder=>fold(folder)===fold(sidecar)||linked.has(fold(folder)));}
  const folders=new Map();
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
  const taken=new Map([['notemind.json',null]]),places=new Map(),folders=new Set(),files=[];let meta=null,rewritten=false;
  for(const c of list){
   const parts=c.rel.split('/'),inner=parts.slice(1).join('/');
   folders.add(fold(parts[0]));
   if(fold(inner)==='notemind.json'){meta??=c;continue;}
   // A name already placed takes the next " (n)", unless it holds these same bytes: then this is that picture (the same one sent
   // from an old-layout folder and the sidecar), placed once.
   let place=inner,same=false;
   for(let n=2;taken.has(fold(place));n++){const prior=taken.get(fold(place));if(prior&&Buffer.from(prior).equals(Buffer.from(c.bytes))){same=true;break;}place=numbered(inner,n);}
   places.set(fold(c.rel),place);
   if(own+'/'+place!==c.rel)rewritten=true;
   if(same)continue;
   taken.set(fold(place),c.bytes);
   files.push({rel:own+'/'+place,bytes:c.bytes});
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
   // PDF ink pages and drawing strokes are named inside {…} attributes (FORMAT.md), which link rewriting does not reach.
   if(Object.keys(mapping).length){const next=markdown.remapAttributes(textOf(out),mapping);if(next!==null){out=Buffer.from(next,'utf8');rewritten=true;}}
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
  * A revision's pictures written into its Notepad's sidecar folder (named for its name here): only that one folder, never an
  * old-layout folder, a folder its writing links, or another Notepad's. A file already holding the same bytes is left as it is; any
  * file the revision does not list stays (a stray is harmless, a lost picture is not).
  */
 async function writeCompanions(name,files){
  if(!/\.md$/i.test(name))return;
  const dir=path.dirname(abs(name)),own=markdownFolders(abs(name))[0];
  for(const {rel,bytes} of files){
   const parts=rel.split('/');
   if(fold(parts[0])!==fold(own)||!validRel(rel))continue;
   const file=path.join(dir,...parts);
   try{const have=await fs.readFile(file);if(have.equals(Buffer.from(bytes)))continue;}catch{}
   await writeWhole(file,bytes);
  }
 }
 /**
  * A Notepad moved or renamed (by sync, or found renamed in Finder or Explorer): its picture folders are COPIED to its new place,
  * never moved, so its links resolve there and nothing is lost here. Its old sidecar goes to the new sidecar's name (its
  * notemind.json then names the new file); on a move to another folder, each folder its writing links goes too. Only to a place
  * that has none: nothing there already is touched. `own` is its own folders (ownFolders) at the old name.
  */
 async function carry(fromFile,toFile,text,own=[]){
  if(!/\.md$/i.test(fromFile)||!/\.md$/i.test(toFile))return;
  const fromDir=path.dirname(fromFile),toDir=path.dirname(toFile),[fromSide,fromOld]=markdownFolders(fromFile),[toSide,toOld]=markdownFolders(toFile);
  const pairs=[[fromSide,toSide,true]];
  // Its old-layout folder, when that is its own (not shared by name with another Notepad, not linked by one): to the new name's.
  if(fold(fromOld)!==fold(fromSide)&&own.some(folder=>fold(folder)===fold(fromOld)))pairs.push([fromOld,toOld,true]);
  if(fromDir!==toDir&&text!=null)for(const folder of linkedFolders(text))pairs.push([folder,folder,false]);
  const fromName=path.basename(fromFile),toName=path.basename(toFile);
  for(const [a,b,sidecar] of pairs){
   const source=path.join(fromDir,a),target=path.join(toDir,b);
   if(source===target||!isFolder(source)||exists(target))continue;
   for(const {rel,file} of await folderFiles(fromDir,a)){
    const inner=rel.split('/').slice(1),to=path.join(target,...inner);
    if(exists(to))continue;
    let bytes=await fs.readFile(file);
    if(sidecar&&inner.length===1&&inner[0].toLowerCase()==='notemind.json'&&fromName!==toName){
     try{const value=JSON.parse(bytes.toString('utf8'));if(value&&typeof value==='object'&&value.sourceName===fromName){value.sourceName=toName;bytes=Buffer.from(JSON.stringify(value));}}catch{}
    }
    await writeWhole(to,bytes);
   }
  }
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

 /** A name as it is spelled on disk now: on Mac and Windows a rename in case only can change the file's case but not its folders'
  * ("Work/a.md" to "work/a.md" leaves the folder "Work"), and a file made in "work/" lands in an existing "Work/". */
 function onDisk(name){
  if(fold('A')!==fold('a'))return name;
  let dir=notesFolder;const out=[];
  for(const part of String(name).split('/')){
   let found=part;
   try{const entries=fsSync.readdirSync(dir);if(!entries.includes(part))found=entries.find(entry=>fold(entry)===fold(part))??part;}catch{}
   out.push(found);dir=path.join(dir,found);
  }
  return out.join('/');
 }

 async function create({name,payload}){
  const target=freeName(localName(name)),key=fold(target),file=abs(target),placed=placeCompanions(target,payload,name);
  await lock(file,async()=>{
   if(exists(file))throw localError('A file appeared at '+target+'.','LOCAL_CHANGED');
   await writeCompanions(target,placed.files);
   await writeWhole(file,placed.bytes);
  });
  const spelled=onDisk(target);names.set(key,spelled);
  return {key,name:spelled,rewritten:placed.rewritten};
 }

 async function replace(key,{payload,name},{fingerprint:expected=null}={}){
  const from=nameOf(key),file=abs(from);
  const wanted=name&&name!==from?localName(name):from;
  const target=fold(wanted)===key?wanted:freeName(wanted,await foldersOf(file));
  if(target!==from&&openState(file))throw localError(from+' is open.','BUSY');
  const placed=placeCompanions(target,payload,name||from);
  await lock(file,async()=>{
   if(!exists(file))throw localError(from+' is not here any more.','LOCAL_CHANGED');
   if(openState(file)==='dirty')throw localError(from+' has unsaved edits.','BUSY');   // waits: once saved, it is a change here
   if(expected!=null&&await fingerprint(key)!==expected)throw localError(from+' changed here.','LOCAL_CHANGED');
   if(target===from){
    await writeCompanions(from,placed.files);
    await writeWhole(file,placed.bytes);
    return;
   }
   // Renamed and rewritten elsewhere: the new version goes in at its new place, its folders copied there (what it had here stays
   // where it was), then its pictures from the revision into its own sidecar there, and the old file goes.
   const own=await ownFolders(file);
   if(fold(target)===key){await writeWhole(file,placed.bytes);await fs.rename(file,abs(target));}
   else{await writeWhole(abs(target),placed.bytes);await fs.rm(file,{force:true});}
   await carry(file,abs(target),textOf(placed.bytes),own).catch(error=>log('picture folder of '+target+': '+error.message));
   await writeCompanions(target,placed.files);
  });
  const spelled=onDisk(target);names.delete(key);names.set(fold(target),spelled);
  if(target===from)try{onPulled(file);}catch{}
  return {key:fold(target),name:spelled,rewritten:placed.rewritten};
 }

 async function rename(key,name){
  const from=nameOf(key),wanted=localName(name);
  if(wanted===from)return {key,name:from};
  const file=abs(from);
  if(openState(file))throw localError(from+' is open.','BUSY');
  const caseOnly=fold(wanted)===key,target=caseOnly?wanted:freeName(wanted,await foldersOf(file));
  await lock(file,async()=>{
   if(!exists(file))throw localError(from+' is not here any more.','LOCAL_CHANGED');
   const to=abs(target),text=await textAt(file),own=await ownFolders(file);
   await fs.mkdir(path.dirname(to),{recursive:true});
   await fs.rename(file,to);
   // Its folders are copied to the new place (never moved): links resolve there, and what was here stays.
   await carry(file,to,text,own).catch(error=>log('picture folder of '+target+': '+error.message));
  });
  // Recorded as it is spelled on disk, not as asked: else the next pass reads the folder's old case as a rename here.
  const spelled=onDisk(target);names.delete(key);names.set(fold(target),spelled);
  return {key:fold(target),name:spelled};
 }
 /**
  * A Notepad this computer found renamed or moved (in Finder or Explorer) from `oldName`: its folders are carried to the new place as
  * a rename from another computer carries them, once no Notepad has the old name, so its notemind.json and attachments go with it.
  */
 async function renamed(key,oldName){
  const name=nameOf(key),file=abs(name),from=abs(String(oldName));
  if(!/\.md$/i.test(name)||!/\.md$/i.test(from)||exists(from))return;
  await lock(file,async()=>{
   const text=await textAt(file),old=markdownFolders(from)[0];
   // Its writing still links the old sidecar beside it: that folder already goes with it as its own (strayFolders).
   if(path.dirname(from)===path.dirname(file)&&text!=null&&linkedFolders(text).some(folder=>fold(folder)===fold(old)))return;
   await carry(from,file,text,await ownFolders(from));
  });
 }

 /**
  * NoteMind's own id for the Markdown Notepad of this name: the `id` in its sidecar folder's notemind.json when that names this
  * file (sourceName). The folder stays when NoteMind moves the Notepad (markdown-files.cjs copy with move), so the old name still
  * answers after the file is gone, and the new name answers with the same id. Null for any other Notepad.
  */
 async function identity(name){
  if(!/\.md$/i.test(name))return null;
  const file=abs(name),meta=path.join(path.dirname(file),markdownFolders(file)[0],'notemind.json');
  try{
   const stat=await fs.stat(meta);if(!stat.isFile()||stat.size>1024*1024)return null;
   const value=JSON.parse(await fs.readFile(meta,'utf8'));
   if(!value||typeof value!=='object'||typeof value.id!=='string'||!value.id||value.sourceName!==path.basename(file))return null;
   return value.id;
  }catch{return null;}
 }

 /** A deletion from another computer: the Notepad file goes through NoteMind's own delete; its folders stay where they are. */
 async function remove(key,{fingerprint:expected=null}={}){
  const name=nameOf(key),file=abs(name);
  if(!trash)throw Error('Deleting is not available here.');
  if(openState(file))throw localError(name+' is open.','BUSY');
  await lock(file,async()=>{
   if(!exists(file))return;
   if(expected!=null&&await fingerprint(key)!==expected)throw localError(name+' changed here.','LOCAL_CHANGED');
  });
  await trash(file);
  names.delete(key);
 }

 async function facts(key,payload){
  const name=nameOf(key);
  if(readFacts)return readFacts(abs(name));
  const kind=name.slice(name.lastIndexOf('.')+1).toLowerCase(),text=/\.(md|txt|py)$/i.test(name)?Buffer.from(payload.bytes).toString('utf8'):'';
  if(kind==='md'){const parsed=require('./markdown-metadata.cjs').parse(text);return {text:parsed.text,meta:{...parsed.meta,id:parsed.id,kind}};}
  return {text,meta:{kind}};
 }

 return {list,fingerprint,read,create,replace,rename,renamed,identity,remove,facts,notify:what=>onNotify(what),fileOf:abs,fold,localName};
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
