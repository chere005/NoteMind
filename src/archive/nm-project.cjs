'use strict';
// A NoteMind project, `.nmpr`, as the container of docs/NM-FORMAT-v2.md section 8.2: sniffing, reading only the central directory
// and project.json, the item tree and the pure edits of it, and the listing a sidebar shows (names from project.json, titles and
// previews read straight from the container through the central directory, never from an unpacked copy).
const fs=require('./nm-seal.cjs').fs,fsp=require('./nm-seal.cjs').fsp,path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const zip=require('./nm-zip.cjs');
const FORMAT='notemind-project',VERSION=3;
const isUuid=value=>typeof value==='string'&&zip.UUID_V4.test(value);
const isRecord=value=>typeof value==='object'&&value!==null&&!Array.isArray(value);
// ---------- sniffing (section 8.2, first paragraph) ----------
// 'container' (first bytes PK 03 04), 'json' (first non-whitespace byte after an optional BOM is `{`), null (not a project, or not there).
const sniff=file=>require('./replace-file.cjs').afresh(()=>sniffNow(file));
async function sniffNow(file){
 let handle;try{handle=await fsp.open(file,'r');}catch(error){if(error.code!=='EISDIR'&&error.syscall&&!require('./replace-file.cjs').absent(error,file))throw error;return null;}
 try{
  const buffer=Buffer.alloc(256),{bytesRead}=await handle.read(buffer,0,256,0),head=buffer.subarray(0,bytesRead);
  if(head.length>=4&&head[0]===0x50&&head[1]===0x4b&&head[2]===3&&head[3]===4)return 'container';
  let at=head.length>=3&&head[0]===0xef&&head[1]===0xbb&&head[2]===0xbf?3:0;
  while(at<head.length&&[0x20,0x09,0x0a,0x0d].includes(head[at]))at++;
  return head[at]===0x7b?'json':null;
 }finally{await handle.close();}
}
// ---------- project.json ----------
class ProjectError extends Error{constructor(message,code='PROJECT_INVALID'){super(message);this.name='ProjectError';this.code=code;}}
function parseProject(bytes){
 let json;try{json=JSON.parse(Buffer.from(bytes).toString('utf8'));}catch{throw new ProjectError('project.json is not valid JSON.');}
 if(!isRecord(json)||json.format!==FORMAT)throw new ProjectError('This is not a NoteMind project.');
 if(!Number.isInteger(json.version)||json.version<VERSION)throw new ProjectError('This project has an unsupported version.');
 if(typeof json.id!=='string'||!json.id||json.id.length>1000)throw new ProjectError('The project has no valid id.');
 if(!Array.isArray(json.items))throw new ProjectError('The project has no item list.');
 return json;
}
const newProject=({id=randomUUID(),created=new Date().toISOString()}={})=>({format:FORMAT,version:VERSION,id,created,items:[]});
const printProject=project=>Buffer.from(JSON.stringify(project,null,2),'utf8');
// A file reference is <uuid>/<segment>: one level, never . or .. , no separators.
const isFileRef=value=>typeof value==='string'&&/^[^/\\]+\/[^/\\]+$/.test(value)&&isUuid(value.split('/')[0])&&!['.','..'].includes(value.split('/')[1]);
// An item's kind: exactly one of note, file, group (anything else is not shown and is kept as it is).
function kindOf(item){
 if(!isRecord(item))return null;
 const kinds=['note','file','group'].filter(key=>key in item);
 if(kinds.length!==1)return null;
 const kind=kinds[0],value=item[kind];
 if(kind==='note')return isUuid(value)?'note':null;
 if(kind==='file')return typeof value==='string'&&/^[^/]+\/[^/]+$/.test(value)&&isUuid(value.split('/')[0])?'file':null;
 return typeof value==='string'&&Array.isArray(item.items)?'group':null;
}
// Every note id and file reference an item tree names, once each (the first occurrence wins), in display order.
function references(items,found={notes:[],files:[]},seen=new Set()){
 for(const item of items||[]){
  const kind=kindOf(item);if(!kind)continue;
  if(kind==='group'){references(item.items,found,seen);continue;}
  const key=kind+':'+item[kind];if(seen.has(key))continue;seen.add(key);(kind==='note'?found.notes:found.files).push(item[kind]);
 }
 return found;
}
// ---------- addresses and pure edits ----------
// An address is an array of indices into the raw `items` arrays: [2] is the third root item, [2,0] its first child.
function locate(project,addr){
 let list=project.items,item=null;
 for(let depth=0;depth<addr.length;depth++){
  const index=addr[depth];if(!Number.isInteger(index)||index<0||index>=list.length)throw new ProjectError('That item no longer exists.','ITEM_MISSING');
  item=list[index];
  if(depth<addr.length-1){if(kindOf(item)!=='group')throw new ProjectError('That item no longer exists.','ITEM_MISSING');list=item.items;}
 }
 return {list,index:addr[addr.length-1],item};
}
const listAt=(project,addr)=>addr.length?(()=>{const {item}=locate(project,addr);if(kindOf(item)!=='group')throw new ProjectError('That item is not a group.','ITEM_MISSING');return item.items;})():project.items;
function addItem(project,item,parent=[],index=null){
 const list=listAt(project,parent),at=index===null||index>list.length?list.length:Math.max(0,index);
 list.splice(at,0,item);return [...parent,at];
}
const addNote=(project,id,{name,parent=[],index=null}={})=>addItem(project,name?{note:id,name}:{note:id},parent,index);
const addFile=(project,file,name,{parent=[],index=null}={})=>addItem(project,{file,name},parent,index);
function addGroup(project,name,{parent=[],index=null}={}){
 name=String(name||'').trim();if(!name)throw new ProjectError('Choose a name.');
 return addItem(project,{group:name,collapsed:false,items:[]},parent,index);
}
function renameItem(project,addr,name){
 name=String(name||'').trim();if(!name)throw new ProjectError('Choose a name.');
 const {item}=locate(project,addr),kind=kindOf(item);
 if(kind==='group')item.group=name;else if(kind)item.name=name;else throw new ProjectError('That item cannot be renamed.');
}
// Take an item out of the tree; returns what it held: {notes:[ids], files:[refs]} (a group holds its whole subtree).
function removeItem(project,addr){
 const {list,index,item}=locate(project,addr);list.splice(index,1);
 return references([item]);
}
function setFlag(project,addr,key,value,kinds){
 const {item}=locate(project,addr),kind=kindOf(item);if(!kind||(kinds&&!kinds.includes(kind)))throw new ProjectError('That item cannot be changed.');
 if(value)item[key]=true;else if(key==='hidden')delete item[key];else item[key]=false;
}
const setCollapsed=(project,addr,value)=>setFlag(project,addr,'collapsed',!!value,['group']);
const setHidden=(project,addr,value)=>setFlag(project,addr,'hidden',!!value);
const sameAddr=(a,b)=>a.length===b.length&&a.every((value,at)=>value===b[at]);
const isInside=(addr,ancestor)=>addr.length>ancestor.length&&ancestor.every((value,at)=>addr[at]===value);
// Move an item into `parent` (a group address, [] for the root) at `index`. Returns its new address.
function moveItem(project,addr,parent=[],index=null){
 if(sameAddr(addr,parent)||isInside(parent,addr))throw new ProjectError('A group cannot be moved into itself.');
 const {list,index:from,item}=locate(project,addr),target=listAt(project,parent);
 // Resolve the target list before removing: removing shifts indices when both lists are the same array.
 list.splice(from,1);
 let at=index===null||index>target.length?target.length:Math.max(0,index);
 if(list===target&&index!==null&&from<index)at=Math.max(0,index-1);
 target.splice(at,0,item);
 return addressOf(project.items,item)||[];
}
function addressOf(items,wanted,prefix=[]){
 for(let index=0;index<items.length;index++){
  if(items[index]===wanted)return [...prefix,index];
  if(kindOf(items[index])==='group'){const found=addressOf(items[index].items,wanted,[...prefix,index]);if(found)return found;}
 }
 return null;
}
// The group for a path of folder names under `parent` (an address, [] for the root), created when it is not there; returns its address.
function ensureGroups(project,parent,names){
 let address=parent;
 for(const name of names){
  const list=address.length?locate(project,address).item.items:project.items;
  const index=list.findIndex(item=>kindOf(item)==='group'&&item.group===name);
  address=index<0?addGroup(project,name,{parent:address}):[...address,index];
 }
 return address;
}
// A note or file that has entries but no item gets an item at the end of the root (next pack). `present` = {notes,files}.
function adoptOrphans(project,{notes=[],files=[]},{names={}}={}){
 const held=references(project.items),have=new Set([...held.notes.map(id=>'n:'+id),...held.files.map(file=>'f:'+file)]);let changed=false;
 for(const id of notes)if(!have.has('n:'+id)){project.items.push({note:id});changed=true;}
 for(const file of files)if(!have.has('f:'+file)){project.items.push({file,name:names[file]||file.split('/')[1]});changed=true;}
 return changed;
}
// ---------- the container ----------
const NOTE_FIRST=id=>'notes/'+id+'/';
// Entries grouped by note and file as the central directory lists them: {notes:Map(id -> Map(name -> entry)), files:Map(ref -> entry)}.
function catalog(entries){
 const notes=new Map(),files=new Map();
 for(const entry of entries){
  const note=zip.noteOf(entry.name);
  if(note){let held=notes.get(note);if(!held)notes.set(note,held=new Map());held.set(zip.innerName(entry.name),entry);}
  else if(entry.name.startsWith('files/'))files.set(entry.name.slice(6),entry);
 }
 return {notes,files};
}
// Open a container `.nmpr`: only the central directory and project.json are read. Returns {archive, project, readOnly, catalog}.
async function readContainer(file){
 const archive=await zip.openArchive(file,{legacy:false});
 try{
  if(archive.profile!=='project')throw new ProjectError('This is not a NoteMind project container.');
  const entry=archive.byName.get('project.json'),project=parseProject(await zip.readEntry(archive,entry));
  return {archive,project,readOnly:project.version>VERSION,catalog:catalog(archive.entries)};
 }catch(error){await archive.close();throw error;}
}
// ---------- titles, previews and search ----------
const titleOf=text=>require('../main/notes-store.cjs').titleOf(text),{letters,findText}=require('../renderer/notes-title.js');
function stripFrontMatter(text){
 const match=/^﻿?---[ \t]*\r?\n(?:[^]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
 return match?text.slice(match[0].length):text;
}
function summarize(text){
 const body=stripFrontMatter(String(text||'')),title=titleOf(body);
 const lines=body.split(/\r?\n/).map(line=>letters(line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ x]\]\s*)?)/i,'').replace(/!\[[^\]]*\]\([^)]*\)/g,'').replace(/[*_`=]/g,'')).trim()).filter(Boolean);
 let tags=[];try{const found=require('./markdown-metadata.cjs').read(String(text||''),{}).meta?.tags;if(Array.isArray(found))tags=found.filter(tag=>typeof tag==='string').slice(0,100);}catch{}
 return {title,excerpt:(lines.slice(1,3).join(' ')||'').slice(0,140),tags};
}
const HEAD_BYTES=16*1024,cache=new Map();
// The first part of a note's text. `overlay` (name -> file path or null) lets a note that is open and edited show its working copy.
async function readHead(archive,entry,{limit=HEAD_BYTES}={}){
 const parts=[];let total=0;
 for await(const piece of zip.streamEntry(archive,entry,{chunk:Math.min(limit,64*1024)})){parts.push(piece);total+=piece.length;if(total>=limit)break;}
 return Buffer.concat(parts).subarray(0,limit).toString('utf8');
}
async function noteSummary(projectId,archive,held,id,overlay){
 const local=overlay?.('notes/'+id+'/document.md');
 if(local){try{return summarize((await fsp.readFile(local,'utf8')).slice(0,HEAD_BYTES));}catch{}}
 const entry=held?.get('document.md');if(!entry)return null;
 const key=projectId+'|'+id+'|'+entry.crc+'|'+entry.size,known=cache.get(key);if(known)return known;
 let value;try{value=summarize(await readHead(archive,entry));}catch{return {title:'Unreadable note',excerpt:'',damaged:true};}
 if(cache.size>5000)cache.clear();cache.set(key,value);return value;
}
const fileLabel=ref=>ref.split('/')[1]||ref;
// The tree a sidebar shows. Row: {type:'note'|'file'|'group', addr, name, hidden, collapsed, missing, id|file, title, excerpt,
// children}; orphans (entries no item names) come last. Items that are not valid are left out and kept in the file.
async function listing({archive,project,catalog:held,overlay,extra={}}){
 const rows=[],pendingNames={};
 const seen=new Set();
 async function build(items,prefix){
  const out=[];
  for(let index=0;index<items.length;index++){
   const item=items[index],kind=kindOf(item),addr=[...prefix,index];
   if(!kind)continue;
   if(kind==='group'){out.push({type:'group',addr,name:item.group,collapsed:item.collapsed===true,hidden:item.hidden===true,children:await build(item.items,addr)});continue;}
   const key=kind+':'+item[kind];if(seen.has(key))continue;seen.add(key);
   if(kind==='note'){
    const id=item.note,entries=held.notes.get(id),isNew=extra.newNotes?.has(id),summary=await noteSummary(project.id,archive,entries,id,overlay);
    out.push({type:'note',addr,id,name:item.name||summary?.title||'Untitled',named:typeof item.name==='string',hidden:item.hidden===true,missing:!summary&&!isNew&&!(entries&&entries.has('document.md')),title:summary?.title||'Untitled',excerpt:summary?.excerpt||'',tags:summary?.tags||[]});
   }else{
    const ref=item.file,entry=held.files.get(ref);
    out.push({type:'file',addr,file:ref,name:item.name||fileLabel(ref),hidden:item.hidden===true,missing:!entry&&!extra.newFiles?.has(ref),size:entry?.size??null});
   }
  }
  return out;
 }
 rows.push(...await build(project.items,[]));
 const orphans=[];
 for(const [id,entries] of held.notes){
  if(seen.has('note:'+id)||!entries.has('document.md'))continue;
  const summary=await noteSummary(project.id,archive,entries,id,overlay);
  orphans.push({type:'note',addr:null,id,name:summary?.title||'Untitled',named:false,hidden:false,missing:false,orphan:true,title:summary?.title||'Untitled',excerpt:summary?.excerpt||''});
 }
 for(const [ref] of held.files){if(seen.has('file:'+ref)||!isUuid(ref.split('/')[0]))continue;orphans.push({type:'file',addr:null,file:ref,name:fileLabel(ref),hidden:false,missing:false,orphan:true});}
 return {rows:[...rows,...orphans],orphans:orphans.length};
}
const flatten=rows=>rows.flatMap(row=>row.type==='group'?flatten(row.children):[row]);
// Search by name, title and text; every document is read from the container (or its working copy) through the directory.
async function search({archive,project,catalog:held,overlay,query}){
 const needle=String(query||'').trim().toLowerCase();if(!needle)return [];
 const {rows}=await listing({archive,project,catalog:held,overlay}),hits=[];
 for(const row of flatten(rows)){
  if(row.type!=='note'||row.missing)continue;
  let text='';const local=overlay?.('notes/'+row.id+'/document.md');
  try{text=local?await fsp.readFile(local,'utf8'):(()=>{const entry=held.notes.get(row.id)?.get('document.md');return entry?null:'';})();if(text===null)text=(await zip.readEntry(archive,held.notes.get(row.id).get('document.md'))).toString('utf8');}catch{text='';}
  const {text:shown,at}=findText(text,needle),inName=row.name.toLowerCase().includes(needle);
  if(at<0&&!inName)continue;
  const start=Math.max(0,at-40);hits.push({...row,snippet:at<0?row.excerpt:shown.slice(start,at+needle.length+80).replace(/\s+/g,' ').trim()});
 }
 return hits;
}
// ---------- note addresses ----------
// A note of a container project is opened by the path `<project>.nmpr/notes/<note-id>.nm`. The path names no file on disk; the
// editor treats it as the note's identity and the main process maps it back to the project's working copy.
const PATH=/^(.*\.nmpr)[\\/]notes[\\/]([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.nm$/i;
const notePath=(file,id)=>path.join(file,'notes',id+'.nm');
function parseNotePath(value){const match=typeof value==='string'?PATH.exec(value):null;return match?{file:match[1],id:match[2].toLowerCase()}:null;}
// ---------- a new container ----------
// A single-generation container holding only project.json.
function containerBytes(project){
 const entry=zip.encodeEntry('project.json',printProject(project)),directory=zip.encodeDirectory([{name:entry.name,method:entry.method,crc:entry.crc,csize:entry.csize,size:entry.size,offset:0}]);
 return Buffer.concat([...entry.parts,...directory.parts,zip.encodeEocd(1,directory.size,entry.length)]);
}
const tempFor=file=>require('./short-names.cjs').beside(file,'.'+randomUUID().slice(0,8)+'.tmp');
const exists=file=>Object.assign(Error('A project named '+path.basename(file)+' already exists there.'),{code:'EEXIST'});
// Give the finished `temp` the name `file` without replacing anything: a hard link, else (exFAT, some network shares; Windows
// cloud drives report EISDIR) the file is created exclusively and `bytes`, the content of `temp`, written in place through `io`.
async function place(temp,file,bytes,io){
 try{await io.link(temp,file);}
 catch(error){
  if(error.code==='EEXIST')throw exists(file);
  if(!['EISDIR','ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EXDEV','EBUSY','EACCES','EINVAL'].includes(error.code))throw error;
  let handle;try{handle=await require('./nm-working.cjs').briefly(()=>io.open(file,'wx'));}catch(open){throw open.code==='EEXIST'?exists(file):open;}
  try{await handle.writeFile(bytes);await handle.sync();}catch(write){await handle.close().catch(()=>{});handle=null;await fsp.rm(file,{force:true}).catch(()=>{});throw write;}finally{await handle?.close().catch(()=>{});}
 }
}
async function writeTemp(temp,bytes){const handle=await fsp.open(temp,'wx');try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}}
// A new, empty project at `file`, which must not exist.
async function writeNew(file,project=newProject()){
 const bytes=containerBytes(project),temp=tempFor(file);
 await fsp.mkdir(path.dirname(file),{recursive:true});await require('./nm-seal.cjs').vacate(file);
 try{await writeTemp(temp,bytes);await place(temp,file,bytes,fsp);}finally{await fsp.rm(temp,{force:true}).catch(()=>{});}
 return project;
}
// The neutral file name of a password protected project (section 11), and its numbered forms.
const NEUTRAL='Protected Project';
const numbered=(stem,n)=>(n===1?stem:stem+' '+n)+'.nmpr';
// A new protected project in `folder`, encrypted with the key `salt` (nm-seal create) from its first byte: the temporary file is
// covered by the key before it is written, and only its encrypted bytes are given the final name. Takes the first free neutral
// name and returns the file.
async function writeNewProtected(folder,project,salt){
 const seal=require('./nm-seal.cjs'),raw=require('node:fs/promises'),temp=tempFor(path.join(folder,numbered(NEUTRAL,1)));
 await fsp.mkdir(folder,{recursive:true});
 seal.cover(temp,salt);
 try{
  await writeTemp(temp,containerBytes(project));
  const sealed=await raw.readFile(temp);
  if(!sealed.subarray(0,seal.MAGIC.length).equals(seal.MAGIC))throw new ProjectError('The protected project could not be written.');
  for(let n=1;;n++){
   const file=path.join(folder,numbered(NEUTRAL,n));
   // Not through `fsp`: a key still covering this name would encrypt the sealed bytes a second time.
   try{await place(temp,file,sealed,raw);return file;}catch(error){if(error.code!=='EEXIST')throw error;}
  }
 }finally{await raw.rm(temp,{force:true}).catch(()=>{});seal.uncover(temp);}
}
module.exports={isFileRef,FORMAT,VERSION,ProjectError,isUuid,sniff,parseProject,newProject,printProject,kindOf,references,locate,addNote,addFile,addGroup,renameItem,removeItem,setCollapsed,setHidden,moveItem,addressOf,ensureGroups,adoptOrphans,catalog,readContainer,summarize,stripFrontMatter,listing,search,flatten,notePath,parseNotePath,writeNew,writeNewProtected,NEUTRAL,sameAddr};
