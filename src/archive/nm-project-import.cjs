'use strict';
// Taking notes and files into a project and out of it (docs/NM-FORMAT-v2.md section 8.2, "Notes in and out"): entries are copied as
// raw bytes (compressed data and CRC-32 are reused, only names and headers are written again), a note whose id is not a lowercase
// UUID or is already taken gets a new one, and `notemind:` links inside one imported set follow the replaced ids.
const fs=require('./nm-seal.cjs').fs,fsp=require('./nm-seal.cjs').fsp,os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const zip=require('./nm-zip.cjs'),nmproject=require('./nm-project.cjs');
const isMarkdown=file=>/\.(md|markdown)$/i.test(file),isNoteFile=file=>/\.(nm|wm)$/i.test(file);
// A file name as the one path segment of a `files/` entry: letters, digits, `_ . space -`, at most 200 bytes, never `.` or `..`.
function safeSegment(name){
 let segment=String(name||'').normalize('NFC').replace(/[^\w. -]/g,'_').replace(/^\.+$/,'_').trim()||'file';
 while(Buffer.byteLength(segment)>200)segment=segment.slice(0,-1);
 return segment==='.'||segment==='..'?'_':segment;
}
// `[x](notemind:<old>)` becomes `[x](notemind:<new>)` for the ids in `map`; fenced code and code spans are never changed.
function rewriteLinks(text,map){
 if(!map.size)return text;
 const lines=text.split(/(\r?\n)/);let fence=null;
 for(let i=0;i<lines.length;i+=2){
  const line=lines[i],open=/^ {0,3}(`{3,}|~{3,})/.exec(line);
  if(fence){if(open&&open[1][0]===fence[0]&&open[1].length>=fence.length&&/^ {0,3}[`~]+\s*$/.test(line))fence=null;continue;}
  if(open){fence=open[1];continue;}
  // outside code spans only
  lines[i]=line.split(/(`+[^`]*`+)/).map((part,at)=>at%2?part:part.replace(/(\]\(\s*<?notemind:)([^)\s>]+)/g,(whole,head,id)=>map.has(id)?head+map.get(id):whole)).join('');
 }
 return lines.join('');
}
// A readable `.nm` source: a version 2 file as it is; a version 1 file, a Markdown file or a legacy `.wm` document converted into a
// temporary version 2 file. {file, cleanup, left}. `left`: what of it does not come along, [{path, reason}]. Rejects anything that is not a note.
async function prepareNote(file,{tempRoot=os.tmpdir()}={}){
 const nmdoc=require('./nm-document.cjs');
 if(isMarkdown(file)){
  const doc=await require('./markdown-files.cjs').noteFromMarkdown(file),left=await leftPictures(file,doc);
  return {...await convert(doc,tempRoot),left};
 }
 const kind=await nmdoc.kind(file);
 if(kind==='v2')return {file,cleanup:async()=>{}};
 if(kind==='v1'||isNoteFile(file)){
  const codec=require('./archive-codec.cjs'),inspected=await codec.inspectFile(file,{files:false});
  if(inspected.hasWorkspace)throw Error(path.basename(file)+' is a project, not a note.');
  return convert(inspected.doc,tempRoot);
 }
 throw Error(path.basename(file)+' is not a NoteMind note.');
}
// The pictures a Markdown file shows from this computer that its note does not have. One that is not there any more is none.
async function leftPictures(file,doc){
 const left=[],base=path.dirname(file),name=path.basename(file),has=url=>Object.hasOwn(doc.assets||{},url);
 for(const url of require('./nm-compat.cjs').pictureTargets(doc.text||'')){
  let at=url;try{at=/^file:/i.test(url)?require('node:url').fileURLToPath(url):decodeURIComponent(url);}catch{}
  if(!url||has(url)||has(at)||/^[\\/]{2}/.test(at)||/^[a-z][a-z0-9+.-]+:/i.test(at))continue;   // on the web: the link stays
  const target=path.resolve(base,at);let size=null;
  try{size=(await fsp.stat(target)).size;}catch(error){if(['ENOENT','ENOTDIR'].includes(error.code))continue;}
  const inside=!path.relative(base,target).startsWith('..')&&!path.isAbsolute(path.relative(base,target));
  left.push({path:target,reason:'a picture of "'+name+'" '+(size>zip.LIMITS.asset?'that is larger than 50 MiB':inside?'that could not be read, or is one too many':'from outside its folder')});
 }
 return left;
}
// What does not come along, one line each, for the question before anything is written.
const listLeft=(left,most=20)=>left.slice(0,most).map(item=>path.basename(item.path)+': '+item.reason).join('\n')+(left.length>most?'\nand '+(left.length-most)+' more':'');
const leftOut=left=>Object.assign(Error('Nothing was imported, for this would be left out:\n'+listLeft(left)),{code:'LEFT_OUT',left});
async function convert(doc,tempRoot){
 const dir=await fsp.mkdtemp(path.join(tempRoot,'notemind-import-')),target=path.join(dir,'note.nm');
 try{await require('./nm-document.cjs').write(doc,target,{workRoot:path.join(dir,'open'),backupRoot:path.join(dir,'originals')});}
 catch(error){await fsp.rm(dir,{recursive:true,force:true}).catch(()=>{});throw error;}
 return {file:target,cleanup:()=>fsp.rm(dir,{recursive:true,force:true}).catch(()=>{})};
}
// The identity each note source gets in the project: its own id when that is a lowercase UUID not taken yet, else a new one.
// [{path, manifest, oldId, id, replaced}] in source order; `taken` is the set of note ids the project already has.
async function assignIds(sources,{taken=new Set()}={}){
 const used=new Set(taken),result=[];
 for(const source of sources){
  const archive=await zip.openArchive(source,{legacy:false});
  try{
   if(archive.profile!=='nm'||!archive.byName.has('manifest.json'))throw Error('Only a version 2 NoteMind file can be imported.');
   const manifest=JSON.parse((await zip.readEntry(archive,archive.byName.get('manifest.json'))).toString('utf8'));
   if(manifest.version!==2)throw Error('Only a version 2 NoteMind file can be imported.');
   const oldId=String(manifest.id??''),keep=nmproject.isUuid(oldId)&&!used.has(oldId),id=keep?oldId:randomUUID();
   used.add(id);result.push({path:source,manifest,oldId,id,replaced:!keep});
  }finally{await archive.close();}
 }
 return result;
}
// `notemind:` links between the imported notes that point at a replaced id follow it (links to notes already in the project stay).
const linkMap=assigned=>new Map(assigned.filter(item=>item.replaced&&item.oldId).map(item=>[item.oldId,item.id]));
// One source's entries under `notes/<id>/`: {raw:Map(name -> {method,crc,csize,size,read()}), data:Map(name -> Buffer)}. The source
// is read again, entry by entry, only when its bytes are written.
// `notes/<uuid>/` adds 43 bytes to a name and an entry name may be 255 bytes: an inner name over 212 bytes is renamed when document.md
// names it (assets/ and img/ only), and the references follow. A name that cannot be shortened that way makes the note unfit.
const INNER_MAX=255-43;
const shortName=(name,taken)=>{
 const slash=name.indexOf('/'),dir=name.slice(0,slash+1),base=name.slice(slash+1),dot=base.lastIndexOf('.'),ext=dot>0&&Buffer.byteLength(base.slice(dot))<=16?base.slice(dot):'';
 const digest=require('node:crypto').createHash('sha1').update(name).digest('hex').slice(0,10);
 let stem=base.slice(0,dot>0&&ext?dot:base.length);
 while(Buffer.byteLength(dir+stem+'-'+digest+ext)>INNER_MAX-8)stem=stem.slice(0,-1);
 let candidate=dir+stem+'-'+digest+ext;for(let n=2;taken.has(candidate);n++)candidate=dir+stem+'-'+digest+n+ext;
 return candidate;
};
async function planRenames(archive,text){
 const renames=new Map(),taken=new Set(archive.entries.map(entry=>entry.name)),unfit=[];
 for(const entry of archive.entries){
  if(Buffer.byteLength(entry.name)<=INNER_MAX)continue;
  const named=/^(assets|img)\//.test(entry.name)&&text&&(text.includes(entry.name)||text.includes(encodeURI(entry.name)));
  if(!named){unfit.push(entry.name);continue;}
  const next=shortName(entry.name,taken);taken.add(next);renames.set(entry.name,next);
 }
 return {renames,unfit};
}
const applyRenames=(text,renames)=>{for(const [from,to] of renames)text=text.split(from).join(to).split(encodeURI(from)).join(encodeURI(to));return text;};
// Whether a `.nm` can live in a project (every entry name fits, after renaming long asset names).
async function fits(file){
 const archive=await zip.openArchive(file,{legacy:false});
 try{
  if(!archive.entries.some(entry=>Buffer.byteLength(entry.name)>INNER_MAX))return true;
  const doc=archive.byName.get('document.md'),text=doc?(await zip.readEntry(archive,doc)).toString('utf8'):'';
  return (await planRenames(archive,text)).unfit.length===0;
 }finally{await archive.close();}
}
async function entriesFor(item,map){
 const prefix='notes/'+item.id+'/',raw=new Map(),data=new Map(),archive=await zip.openArchive(item.path,{legacy:false});
 try{
  const docEntry=archive.byName.get('document.md'),docText=docEntry?(await zip.readEntry(archive,docEntry)).toString('utf8'):'';
  const {renames,unfit}=await planRenames(archive,docText);
  if(unfit.length)throw Object.assign(Error('A name inside this note is too long for a project: '+unfit[0].slice(0,60)+'…'),{code:'NAME_TOO_LONG'});
  for(const entry of archive.entries){
   const name=prefix+(renames.get(entry.name)||entry.name);
   if(entry.name==='manifest.json'&&(item.replaced||renames.size&&item.manifest.unplaced)){data.set(name,Buffer.from(applyRenames(JSON.stringify({...item.manifest,id:item.id}),renames)));continue;}
   if(entry.name==='document.md'&&(map.size||renames.size)){
    const text=docText,next=applyRenames(map.size?rewriteLinks(text,map):text,renames);
    if(next!==text){data.set(name,Buffer.from(next,'utf8'));continue;}
   }
   const source=entry.name;
   raw.set(name,{method:entry.method,crc:entry.crc,csize:entry.csize,size:entry.size,read:async()=>{const again=await zip.openArchive(item.path,{legacy:false});try{const found=again.byName.get(source);if(!found||found.crc!==entry.crc)throw Error('The note changed while it was being imported.');return await zip.readRaw(again,found);}finally{await again.close();}}});
  }
  return {raw,data};
 }finally{await archive.close();}
}
async function noteEntries(sources,{taken=new Set()}={}){
 const assigned=await assignIds(sources,{taken}),map=linkMap(assigned),items=[];
 for(const item of assigned)items.push({...item,...await entriesFor(item,map)});
 return {items,close:async()=>{}};
}
// A single-generation `.nm` of a project note: the entries of `notes/<id>/` with the prefix removed, as raw bytes, id kept.
async function exportNoteBytes(archive,id){
 const prefix='notes/'+id+'/',entries=archive.entries.filter(entry=>entry.name.startsWith(prefix));
 if(!entries.some(entry=>entry.name===prefix+'document.md'))throw Error('That note is not in the project.');
 const order=entries.map(entry=>({name:entry.name.slice(prefix.length),entry})).sort(zip.byRank),parts=[],directory=[];let at=0;
 for(const {name,entry} of order){
  const encoded=zip.encodeRawEntry(name,entry,await zip.readRaw(archive,entry));encoded.offset=at;at+=encoded.length;parts.push(...encoded.parts);
  directory.push({name,method:encoded.method,crc:encoded.crc,csize:encoded.csize,size:encoded.size,offset:encoded.offset});
 }
 const dir=zip.encodeDirectory(directory);
 return Buffer.concat([...parts,...dir.parts,zip.encodeEocd(directory.length,dir.size,at)]);
}
// Write `bytes` to `target` through a temporary file in the same folder (flushed, then renamed); an existing target is not replaced.
// Replace (or create) `target` atomically: the bytes go to a temporary file beside it, which is renamed over it. The old file stays
// whole if anything fails before the rename.
async function writeReplacing(target,bytes){
 const temp=require('./short-names.cjs').beside(target,'.'+randomUUID().slice(0,8)+'.tmp','.');
 await fsp.mkdir(path.dirname(target),{recursive:true});
 try{
  const handle=await fsp.open(temp,'wx');try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
  await require('./nm-working.cjs').renameWithRetry(temp,target);
 }finally{await fsp.rm(temp,{force:true}).catch(()=>{});}
}
async function writeNew(target,bytes){
 const temp=require('./short-names.cjs').beside(target,'.'+randomUUID().slice(0,8)+'.tmp','.');
 await fsp.mkdir(path.dirname(target),{recursive:true});
 try{
  const handle=await fsp.open(temp,'wx');try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}
  const taken=()=>Object.assign(Error('A file named '+path.basename(target)+' already exists.'),{code:'EEXIST'});
  try{await fsp.link(temp,target);}catch(error){if(error.code==='EEXIST')throw taken();
   if(!['EISDIR','ENOTSUP','EOPNOTSUPP','EPERM','EXDEV','ENOSYS','EBUSY','EACCES'].includes(error.code))throw error;
   await require('./nm-working.cjs').renameWithRetry(temp,target,{before:async()=>{if(fs.existsSync(target))throw taken();}});}
 }finally{await fsp.rm(temp,{force:true}).catch(()=>{});}
}
// Files to take in, from paths (files and folders): [{path, groups:[folder names], note:boolean}] with folders walked in name order.
// Hidden items, links, what is not a file and what cannot be read are not taken: `skipped` gets them, [{path, reason}]. Only what the system
// itself puts into a folder goes unsaid. `hidden`: only its name keeps it out. `plain`: a settings file of another program, not worth a question.
const JUNK=/^(?:\.DS_Store|\.localized|\._.*|\.Spotlight-V100|\.Trashes|\.fseventsd|\.directory|Icon\r|(?:eh)?thumbs\.db|desktop\.ini)$/i;
const PLAIN=/^\.(?:[\w-]*ignore|gitattributes|gitmodules|gitkeep|keep|nojekyll|editorconfig)$/i,worthAsking=left=>left.some(item=>!item.plain);
async function collect(paths,{excluded=()=>false,order=()=>null,skipped=[]}={}){
 const plan=[],skip=(at,reason,more)=>skipped.push({path:at,reason,...more});
 async function walk(dir,groups){
  let items;try{items=await fsp.readdir(dir,{withFileTypes:true});}catch{skip(dir,'the folder could not be read');return;}
  items.sort((a,b)=>a.name.localeCompare(b.name,undefined,{numeric:true,sensitivity:'base'}));
  const kept=order(dir);if(kept)items=require('../renderer/sidebar-order.js').sortItems(items.map(item=>({item,path:path.join(dir,item.name)})),kept).map(entry=>entry.item);
  for(const item of items){
   if(JUNK.test(item.name))continue;
   const full=path.join(dir,item.name);if(excluded(full))continue;
   if(item.name.startsWith('.')){skip(full,item.isDirectory()?'a hidden folder':'a hidden file',{hidden:true,...(item.isFile()&&PLAIN.test(item.name)?{plain:true}:{})});continue;}
   if(item.isSymbolicLink()){skip(full,'a link to another place');continue;}
   if(item.isDirectory())await walk(full,[...groups,item.name]);
   else if(item.isFile())plan.push({path:full,groups,note:isMarkdown(full)||isNoteFile(full)});
   else skip(full,'not a file');
  }
 }
 for(const given of paths){
  let stat;try{stat=await fsp.lstat(given);}catch{skip(given,'it could not be found');continue;}
  if(stat.isSymbolicLink()){skip(given,'a link to another place');continue;}
  if(stat.isDirectory())await walk(given,[path.basename(given)]);
  else if(stat.isFile())plan.push({path:given,groups:[],note:isMarkdown(given)||isNoteFile(given)});
  else skip(given,'not a file');
 }
 return plan;
}
module.exports={worthAsking,leftPictures,listLeft,leftOut,fits,writeReplacing,safeSegment,rewriteLinks,prepareNote,assignIds,linkMap,entriesFor,noteEntries,exportNoteBytes,writeNew,collect,isMarkdown,isNoteFile};
