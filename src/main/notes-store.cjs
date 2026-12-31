const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID, createHash} = require('node:crypto');
const archiveCodec = require('../archive/archive-codec.cjs');
const {keyPath,pathText,physicalPath}=require('./path-key.cjs');
const seal=require('../archive/nm-seal.cjs');
const {sureSealed}=require('./sealed-files.cjs');
const projects=()=>require('../archive/nm-project.cjs');
const PERMANENT='permanently-deleted';
const WHOLE_VERSION='Before saving as another kind of file';   // all of a Notepad, in the history of the file that could not hold it (main.cjs)
const refusedNow=process.platform==='win32'?/^(EBUSY|EPERM|EACCES|EMFILE|ENFILE)$/:/^(EBUSY|EMFILE|ENFILE)$/;   // elsewhere the other two are about the rights to a file, and stay
const held=error=>refusedNow.test(error?.code||'')||/^Archive (?:tools are closing|tools could not stop|work timed out|worker )/.test(error?.message||'')||require('../archive/busy-retry.cjs').isBusy(error);   // for a moment, by another program or by other work here, or NoteMind is quitting: not damaged
const validId=id=>typeof id==='string'&&/^[\w-]{1,80}$/.test(id);
const notePurge=(record,...roots)=>({
 roots:[...new Set([...roots,record?.recoveryRoot].filter(Boolean))],
 versions:(record?.versions||[]).map(({id,storage})=>({id,storage})),
});
// Whether a draft was saved over one of these records' files. The path alone does not say: another file can have had it since. An earlier version did not
// write down the record (`earlierDrafts`).
const savedInto=(draft,records)=>!draft.path&&!draft.deleted&&!!draft.savedOver&&records.some(record=>draft.savedOverId===record.id);
const sameWords=(a,b)=>String(a||'').replace(/\r\n?/g,'\n').trim()===String(b||'').replace(/\r\n?/g,'\n').trim();
// The strokes of a drawing by content, however they are written: JSON, or the bytes read from a version 2 file.
const strokesKey=async data=>{const g=require('../shared/graphics-pane.js'),{crc32}=require('node:zlib');let bytes=data;try{bytes=Buffer.from(g.encodeBytes(g.decode(data)));}catch{}return crc32(bytes)+'|'+bytes.length;};
// Whether `all` has every word and picture of `part` (contents).
const within=(part,all)=>{const keys=new Set(all.assets.map(asset=>asset.key));return all.text.includes(part.text.trim())&&part.assets.every(asset=>keys.has(asset.key));};
const deletedNoteMessage=action=>`This Notepad is in Recently Deleted. Restore it before ${action}.`;
// Where a path lands when `from` has become `to`; null when it is neither `from` nor inside it. Records hold real paths while a
// caller may spell the folder through a link, so a path that does not read the same is compared, and cut, by its real spelling.
const mover=(from,to)=>{
 const base=physicalPath(from),key=keyPath(from),real=physicalPath(to);
 return file=>{
  if(file===from||file.startsWith(from+path.sep))return to+file.slice(from.length);
  const inside=keyPath(file);
  return inside===key||inside.startsWith(key+path.sep)?real+physicalPath(file).slice(base.length):null;
 };
};
const digest = data => createHash('sha256').update(data).digest('hex');
const {letters,findText} = require('../renderer/notes-title.js');
const titleOf = text => String(text || '').split(/\r?\n/).map(s => letters(s.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ x]\]\s*)?)/i, '').replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/<br\s*\/?>/gi, ' ').replace(/[*_`=]/g, '')).trim()).find(Boolean)?.slice(0, 100) || 'Untitled';
const resolveTitleOf=async text=>(await require('../renderer/notes-title.js').resolveAutomaticTitleInfo(text)).title;
const metadata = value => ({tags: require('../archive/markdown-metadata.cjs').normalizeTags(value?.tags), pinned: !!value?.pinned, collapsed: Array.isArray(value?.collapsed) ? value.collapsed.filter(x => typeof x === 'string').slice(0, 1000) : [], attachments: value?.attachments && typeof value.attachments==='object' ? value.attachments : {}, graphicsPanes: Object.fromEntries(Object.entries(value?.graphicsPanes||{}).filter(([,pane])=>pane?.version===1).map(([name,pane])=>[name,{version:1,...(typeof pane.ink==='string'&&/^[0-9a-f-]{36}$/i.test(pane.ink)?{ink:pane.ink}:{}),...(pane.inkOnly===true?{inkOnly:true}:{}),...(typeof pane.docked==='boolean'?{docked:pane.docked}:{})}]))});
const tagCatalogOf=index=>Array.isArray(index.tagCatalog)?index.tagCatalog:['Priority'];
const validTagColor=color=>typeof color==='string'&&/^#[0-9a-f]{6}$/i.test(color);
function tagColorsOf(index) {
 const colors=index.tagColors;
 if(!colors||typeof colors!=='object'||Array.isArray(colors))return {};
 return Object.fromEntries(Object.entries(colors).filter(([,color])=>validTagColor(color)));
}
const PACK_MINUTES=[1,2,3,5,10,15,30,60],packMinutesOf=index=>PACK_MINUTES.includes(index.packMinutes)?index.packMinutes:5;
const librarySettings=index=>({packMinutes:packMinutesOf(index),sort:index.sort,smartFolders:index.smartFolders,tagCatalog:tagCatalogOf(index),tagColors:tagColorsOf(index)});
function editTagCatalog(index,{name,previous}) {
 const catalog=tagCatalogOf(index);
 const label=typeof name==='string'?name.trim().replace(/^#/,'').trim():'';
 if(!label||/[\r\n]/.test(label)||label.length>60)throw Error('Enter a tag name of 1 to 60 characters.');
 const at=previous===undefined?catalog.length:catalog.indexOf(previous);
 if(at<0)throw Error('That tag has already changed. Open the tag menu again.');
 const key=label.toLowerCase();
 if(catalog.some((tag,index)=>index!==at&&tag.toLowerCase()===key))throw Error('That tag is already in the list.');
 if(at===catalog.length&&catalog.length>=100)throw Error('The tag list can hold up to 100 tags.');
 const updated=catalog.slice();
 updated[at]=label;
 index.tagCatalog=updated;
 const previousKey=previous?.toLowerCase();
 if(previousKey!==undefined&&previousKey!==key){
  const colors=tagColorsOf(index);
  if(Object.hasOwn(colors,previousKey)){
   const color=colors[previousKey];
   const assigned=Object.values(index.records).some(record=>record?.deleted!==PERMANENT
    &&Array.isArray(record?.meta?.tags)
    &&record.meta.tags.some(tag=>typeof tag==='string'&&tag.toLowerCase()===previousKey));
   if(!assigned)delete colors[previousKey];
   index.tagColors=Object.hasOwn(colors,key)?colors:{...colors,[key]:color};
  }
 }
}
function editTagColor(index,{name,color}) {
 if(typeof name!=='string'||!name.trim()||name.length>60)throw Error('Enter a tag name of 1 to 60 characters.');
 if(color!==null&&!validTagColor(color))throw Error('Choose a valid tag color.');
 const colors=tagColorsOf(index),key=name.toLowerCase();
 if(color===null){
  delete colors[key];
  index.tagColors=colors;
 }else index.tagColors={...colors,[key]:color.toLowerCase()};
}
async function atomic(file, data, {valid}={}) {
 const directory=path.dirname(file),created=await fs.mkdir(directory, {recursive:true}),temp=file+'.'+randomUUID()+'.tmp';let handle,published=false;
 try {if(valid&&!valid())return false;handle=await fs.open(temp,'wx');await handle.writeFile(data);await handle.sync();await handle.close();handle=null;if(valid&&!valid())return false;await require('../archive/nm-working.cjs').renameWithRetry(temp,file);published=true;await require('./snapshot-store.cjs').syncHierarchy(created||directory,directory);}
 catch(error){if(published)error.notemindFileCommitted=true;throw error;}
 finally {await handle?.close();await fs.unlink(temp).catch(() => {});}
}
async function atomicEncoded(file,bytes){try{return await atomic(file,bytes);}finally{require('../archive/archive-input-ownership.cjs').discardPrivateArchiveBytes(bytes);}}
async function atomicArchive(file,doc,options){
 if(typeof archiveCodec.encodeFile!=='function')return atomicEncoded(file,await archiveCodec.encode(doc,options));
 const expected=await require('./source-file-revision.cjs').sourceFileRevision(file),prepared=await require('../archive/prepared-archive-file.cjs').prepareArchiveFile(file,doc,options);let committed=false,failure;
 try{const receipt=await require('../archive/prepared-archive-file.cjs').publishPreparedArchive(file,prepared,expected,{own:true});committed=receipt.committed;if(receipt.warnings.length)throw Object.assign(Error(receipt.warnings.join('; ')),{notemindFileCommitted:true});}
 catch(error){failure=error;throw error;}
 finally{try{await prepared.cleanup();}catch(error){if(failure)failure.archiveCleanupError=error.message;else{if(committed)error.notemindFileCommitted=true;throw error;}}}
}
// Records hold real paths, so the text tells which one stands for a file. Only when none does is each looked up on disk (another spelling of
// the path): that asks the system once for every note in the library.
const recordAt=(records,key)=>records.find(r=>pathText(r.path)===key)||records.find(r=>keyPath(r.path)===key);
const sorter=sort=>(a,b)=>Number(!!b.meta?.pinned)-Number(!!a.meta?.pinned) || (sort==='title'?a.title.localeCompare(b.title):sort==='created'?b.created.localeCompare(a.created):b.modified.localeCompare(a.modified));
class NotesStore {
 constructor(root, recoveryRoot = path.join(root, 'recovery'), documentsFolder = null) { this.documentsFolder = documentsFolder; this.root = root; this.recoveryRoot = recoveryRoot; this.pending = Promise.resolve(); this.snapshotObjects = new Map(); this.entered = new Set(); this.versionPending = new Map(); this.restoredKeys = new Set(); this.ahead = new Map(); this.written = new Map(); this.unfinished = new Map(); this.inHistory = new Set(); this.unshown = []; this.leftAfterMs = 60*60*1000; }   // ahead: records a draft took to a project's new path before `rename` did
 async readIndexState() {
  let encoded;try{encoded=await fs.readFile(path.join(this.root,'index.json'));}catch(error){if(error.code!=='ENOENT')throw error;return{index:{records:Object.create(null),smartFolders:[],deleted:[],sort:'manual'},encoded:null};}
  try{const index=await archiveCodec.runOutsideRawScope(()=>archiveCodec.parseJson(encoded));if(!index||typeof index!=='object'||Array.isArray(index)||!index.records||typeof index.records!=='object'||Array.isArray(index.records))throw Error('The Notepad library index is damaged.');Object.setPrototypeOf(index.records,null);return{index,encoded};}catch(error){require('../archive/archive-input-ownership.cjs').discardPrivateArchiveBytes(encoded);throw error;}
 }
 async readIndex() {const state=await this.readIndexState();try{return state.index;}finally{require('../archive/archive-input-ownership.cjs').discardPrivateArchiveBytes(state.encoded);}}

 async transaction(fn,{valid}={}) {
  const run = () => require('../archive/native-file-lock.cjs').runWithNativeLock(path.join(this.root,'index.json'),async () => {
   await fs.mkdir(this.root, {recursive:true});
   const release=await require('../archive/lock-owner.cjs').claimLock(path.join(this.root,'.lock'),{io:fs,wait:40,busy:'The Notepad library is busy. Try again.'});
   try{
    const {index,encoded}=await this.readIndexState();let next;
    // The index is gone and begins again: a copy that never took its place may be all that is left of it, and is kept under a name nothing cleans up.
    if(encoded===null)for(const name of await this.indexCopies())await fs.rename(path.join(this.root,name),path.join(this.root,name.replace(/^index\.json\.(.*)\.tmp$/,'index-kept.$1.json'))).catch(()=>{});
    try{if(valid&&!valid())return false;const result=await fn(index);if(valid&&!valid())return false;next=await archiveCodec.stringifyJson(index);if(valid&&!valid())return false;if(encoded===null||!encoded.equals(next)){if(await atomic(path.join(this.root,'index.json'),next,{valid})===false)return false;}return result;}finally{const {discardPrivateArchiveBytes}=require('../archive/archive-input-ownership.cjs');discardPrivateArchiveBytes(next);discardPrivateArchiveBytes(encoded);}
   }finally{await release();}
  },{maxWaitMs:10000});
  const result = this.pending.catch(()=>{}).then(run); this.pending=result; return result;
 }
 async registerInIndex(index, doc, options={}) {
   const adopted=options.adoptDraft===true&&doc.id&&index.records[doc.id];
   if(adopted?.deleted)throw Error(adopted.deleted===PERMANENT?'This draft was permanently deleted.':deletedNoteMessage('editing'));
   const key=doc.path&&keyPath(doc.path);
   const named=key?Object.values(index.records).filter(record=>record.path&&!record.replaced):[];
   let existing=recordAt(named.filter(record=>!record.deleted),key)||recordAt(named.filter(record=>record.deleted),key);
   // A note in Recently Deleted does not keep its name taken. What is saved there now is another note; a file found there is the deleted
   // one put back from the Recycle Bin (its record returns with it) or a different one. The entry in Recently Deleted stays either way.
   if(existing?.deleted&&(options.adoptDraft===true||await this.present(doc.path))){
    if(options.adoptDraft!==true&&(doc.id===existing.id||doc.text===existing.text)){delete existing.deleted;options.onReturned?.(existing.id);}
    else{existing.replaced=true;existing=undefined;}
   }
   let id=existing?.id || doc.id || randomUUID();
   if(!/^[\w-]{1,80}$/.test(id)) id=randomUUID();
   const other=index.records[id];let origin=null;
   if(other?.deleted){
    if(doc.path&&!existing&&options.adoptDraft!==true){id=randomUUID();origin=other;}
    else throw Error(other.deleted===PERMANENT?'This draft was permanently deleted.':deletedNoteMessage('editing'));
   }else if(other&&doc.path&&!other.path&&options.adoptDraft!==true)id=randomUUID();
   else if(other?.path && doc.path && keyPath(other.path)!==keyPath(doc.path) && await this.present(other.path)){id=randomUUID();origin=other;}
   const previous=index.records[id] || {}, now=new Date().toISOString();
   // A password protected file is listed by its file name alone: no text, title, tags or attachment names are stored.
   if(this.keptSealed(doc)){
    // A scan lists the file before its own id is known; the id takes over when it is first opened.
    if(existing?.stub&&doc.id&&doc.id!==id&&/^[\w-]{1,80}$/.test(doc.id)&&!index.records[doc.id]){delete index.records[id];id=doc.id;}
    const file=seal.containerOf(doc.path),entry={...(doc.id?{}:existing?existing.stub?{stub:true}:{}:{stub:true}),id,path:doc.path,title:path.basename(file,path.extname(file)),text:'',meta:metadata({pinned:previous.meta?.pinned}),created:previous.created||now,modified:options.modified||previous.modified||now,attachments:[],sealed:true,...(previous.fileMtime?{fileMtime:previous.fileMtime}:{}),...(previous.id&&(!previous.sealed||previous.versions)?{versions:previous.versions||[],...(previous.sealed&&previous.noPictures?{noPictures:true}:{})}:{})};   // `versions`: what the library kept of the text still has to go; `noPictures`: but the small copies of its pictures went (seal)
    index.records[id]=entry;if(entry.versions)options.onKept?.();
    return {...doc,id,sealed:true,title:doc.title||(doc.text?await resolveTitleOf(doc.text):entry.title),meta:require('../archive/markdown-metadata.cjs').withDefaults({...(options.meta??doc.meta??{})}),created:doc.created||entry.created};
   }
   const meta=metadata(options.meta ?? doc.meta ?? previous.meta),title=doc.title || await resolveTitleOf(/\.(md|markdown)$/i.test(doc.path||'')?doc.text.slice(require('../shared/markdown-mode-model.cjs').layout(doc.text).bodyStart):doc.text);
   const {sealed:_sealed,stub:_stub,noPictures:_noPictures,savedOver:_savedOver,savedOverId:_savedOverId,from:_from,...kept}=previous;if(!doc.path&&_from)kept.from=_from;
   const entry={...kept, id, path:doc.path || null, title, text:doc.text, meta, created:previous.created || doc.created || now, modified:options.modified || (previous.text===doc.text && previous.title===title && JSON.stringify(previous.meta)===JSON.stringify(meta) ? previous.modified || now : now), attachments:Object.keys(doc.assets || {}).filter(n=>!n.endsWith('.json'))};
   // A copy of a project (Save Project As) holds the same note ids. The copy's note starts with the history so far, but in files of its own: what is done to one side never reaches the other.
   if(origin?.path&&projects().parseNotePath(origin.path)&&options.history!==false)entry.versions=await this.copyVersions(origin.versions||[]);
   if(!doc.path)entry.recoveryRoot=this.recoveryRoot;index.records[id]=entry;
   // The library keeps a summary; the open document keeps every value (picture widths, drawing panes, front matter).
   const full=require('../archive/markdown-metadata.cjs').withDefaults({...(options.meta ?? doc.meta ?? previous.meta ?? {}),tags:meta.tags,pinned:meta.pinned,collapsed:meta.collapsed,attachments:meta.attachments});
   // Its password was taken off outside NoteMind: it has a draft and a history again. Or it is saved as a kind of file that has none (.md, .txt), which may not be there yet.
   const bare=typeof doc.path==='string'&&!/\.(nm|wm|nmpr)$/i.test(seal.containerOf(doc.path));
   return {...doc, id, title:entry.title, meta:full, created:entry.created,...(doc.sealed&&(bare||this.readsPlain(doc.path))?{sealed:false}:{})};
 }
 // Whether the file behind a record's path is still there. A project's note has no file of its own: its project stands for it, also while its drive is away.
 async present(file) {
  const note=projects().parseNotePath(file);
  return note?await require('./file-presence.cjs').fileProbe({documents:this.documentsFolder?.()})(note.file)!=='gone':!!await fs.stat(file).catch(()=>null);
 }
 // Save Project As: each note of the copy at `to` starts with a record of its own and the history its note at `from` has now, whichever
 // project its id was first listed for. A note nobody opened here has no record in either project: the copy's gets an empty one, or whichever
 // is opened first would be taken for the one the other was copied from.
 // `place` puts the copy in its place, once the history is there. Versions that cannot be copied are named to `confirm([{title,failed,versions}])` first:
 // without its yes nothing is copied, and null is returned (an error says so where there is nobody to ask).
 async copyProject(from,to,place=async()=>{},{confirm=null}={}) {
  const salt=await seal.sealedId(from);if(salt){await this.whileSealing(to,place,salt);return this.seal(to);}   // the copy it replaces may have had no password: what was kept of that one goes
  const moved=mover(from,to),{records}=await this.readIndex(),live=Object.values(records).filter(r=>projects().parseNotePath(r.path)&&!r.deleted&&!r.replaced),taken=new Set(live.map(r=>keyPath(r.path))),made=[],lost=[];
  const undo=async()=>{for(const record of made)await this.purgeNoteFiles(record.id,{...notePurge(record),roots:[]}).catch(()=>{});};
  for(const {recoveryRoot,...record} of live){
   const target=!record.sealed&&moved(record.path);if(!target||taken.has(keyPath(target)))continue;
   const failed=[],versions=await this.copyVersions(record.versions||[],{failed});if(failed.length)lost.push({title:record.title||'Untitled',failed:failed.length,versions:record.versions.length});made.push({...record,id:randomUUID(),path:target,versions});
  }
  if(lost.length&&confirm){let go=false;try{go=await confirm(lost);}finally{if(!go)await undo();}if(!go)return null;}
  else if(lost.length){await undo();throw Error('The version history of '+lost.slice(0,3).map(({title})=>'"'+title+'"').join(', ')+(lost.length>3?' and '+(lost.length-3)+' more':'')+' could not be copied, so the project was not copied.');}
  try{await place();}catch(error){await undo();throw error;}
  const own=new Set([...taken,...made.map(r=>keyPath(r.path))]),notes=await this.knownProjects?.notes(to).catch(()=>null);
  // The project that was there before is gone, and with it the place of what closed tabs of its notes had not saved.
  if(notes)await this.dropRecords(live.filter(r=>keyPath(seal.containerOf(r.path))===keyPath(to)&&!notes.has(projects().parseNotePath(r.path).id)).map(({id,path:at})=>({id,path:at})),{spareOpen:true,unsavedOnly:true}).catch(()=>{});
  for(const id of notes?.keys()||[]){
   const target=projects().notePath(to,id);
   if(!records[id]&&!own.has(keyPath(target)))made.push({id:randomUUID(),path:target,title:'',text:'',meta:metadata({}),created:'',modified:'',attachments:[]});
  }
  if(!made.length)return;
  try{await this.transaction(index=>{for(const record of made)index.records[record.id]=record;});}
  catch(error){await undo();throw error;}
 }
 // The same versions under new ids. Version files are never written again, so a second name for each is enough. One whose file is gone is no version
 // any more; `failed` gets each other one that cannot be had. It stays with the first note.
 async copyVersions(versions,{failed=[]}={}) {
  const copies=[],file=({id,storage})=>path.join(this.root,'versions',id+(storage==='snapshot-v1'?'.snapshot.json':'.wm'));
  for(let at=0;at<versions.length;at+=24)copies.push(...await Promise.all(versions.slice(at,at+24).map(async version=>{
   if(!validId(version.id))return null;
   const copy={...version,id:randomUUID()};
   return fs.link(file(version),file(copy)).catch(()=>fs.copyFile(file(version),file(copy),1)).then(()=>copy,async error=>{if(error.code!=='ENOENT'||await fs.stat(file(version)).then(()=>true,gone=>gone.code!=='ENOENT'))failed.push(version);return null;});
  })));
  return copies.filter(Boolean);
 }
 // Drop library records whose file is gone, or that sit where the library never indexes (backups, bundles, app state).
 // Stats run in small batches so a large library never blocks; `keep(file)` spares files that are open right now.
 async pruneStale({keep=()=>false,only=null,batch=24}={}) {
  const {excludedPath}=require('./app-state.cjs'),index=await this.readIndex(),candidates=[];
  for(const record of Object.values(index.records))if(record.path&&!record.deleted&&!record.replaced&&(!only||keyPath(record.path)===keyPath(only)))candidates.push({id:record.id,path:record.path});
  const gone=[],probe=require('./file-presence.cjs').fileProbe({documents:this.documentsFolder?.()});
  for(let at=0;at<candidates.length;at+=batch){
   await Promise.all(candidates.slice(at,at+batch).map(async item=>{
    if(keep(item.path))return;
    // A note of a container project has a virtual path (no file at it): its record is present as long as its project file is.
    const projectNote=require('../archive/nm-project.cjs').parseNotePath(item.path),file=projectNote?projectNote.file:item.path;
    if(excludedPath(file)){gone.push(item);return;}
    if(await probe(file)==='gone')gone.push(item);
   }));
   await new Promise(resolve=>setImmediate(resolve));
  }
  const lost=only?[]:await this.listLost().catch(()=>[]);
  if(!gone.length)return lost;
  const marks=await this.marks();   // first: without them nothing is dropped
  // A project on its way to another name takes its records along when the library is free (projects.cjs).
  const leaving=new Set((await this.leaving?.()||[]).map(file=>keyPath(file)));
  return [...lost,...await this.dropRecords(gone.filter(item=>!leaving.has(keyPath(seal.containerOf(item.path)))),{spareOpen:true,marks})];
 }
 // The folders where windows keep recovery copies: `first`, this window's, the others'.
 async copyFolders(first=null,{sure=false}={}) {
  const found=new Map(),others=Promise.resolve(this.recoveryFolders?.());for(const folder of [first,this.recoveryRoot,...await (sure?others:others.catch(()=>[]))||[]])if(folder&&!found.has(keyPath(folder)))found.set(keyPath(folder),folder);
  return [...found.values()];
 }
 // The notes in a tab of any window, or in one when that window opens again. A project window whose project is gone does not.
 // `sure`: for what is deleted because no tab has it. A list that cannot be read is an error, and with a damaged one, which no later try can read either, it is
 // null: that cannot be told. Such a window counts too, and a tab of a protected file does not: it reads nothing but its file.
 async openTabs(folders,{sure=false}={}) {
  const open=new Set(),read=file=>fs.readFile(file,'utf8').then(JSON.parse);
  for(const folder of folders)try{
   const file=path.join(folder,'session.json'),{owner,tabs}=await read(file);
   if(!sure&&keyPath(folder)!==keyPath(this.recoveryRoot)&&!(owner&&require('../archive/lock-owner.cjs').ownerRunning(owner,(await fs.stat(file)).mtimeMs))){
    const at=(await read(path.join(path.dirname(folder),'workspace.json')).catch(()=>null))?.file;if(at&&!await fs.stat(at).then(()=>true,error=>error.code!=='ENOENT'))continue;
   }
   for(const tab of tabs)if(tab?.id&&!(sure&&tab.sealed))open.add(tab.id);
  }catch(error){if(sure&&(error instanceof SyntaxError||error instanceof TypeError))return null;if(sure&&!/^(ENOENT|ENOTDIR)$/.test(error.code||''))throw error;}
  return open;
 }
 // A recovery copy with text or pictures that were never saved into a file, else null. One that cannot be read is an error, not nothing.
 async unsavedCopy(folder,id) {
  const copy=path.join(folder,id),state=await this.copyState(copy);if(!state||state.dirty===false)return null;
  const words=await this.copyContents(copy+'.wm');return words.text.trim()||words.assets.length?{folder,id,state,...words}:null;
 }
 // The unsaved text of a note whose file is gone becomes an unsaved Notepad: its record goes on without a path and keeps its history. A second copy, from
 // another window and with something of its own, becomes one more. Its name says which file it came from (`from`).
 // `apart`: the record itself goes on elsewhere.
 async asDraft(index,record,copies,{apart=false}={}) {
  const {path:at,sealed:_sealed,stub:_stub,savedOver:_over,savedOverId:_overId,replaced:_replaced,fileMtime:_mtime,...kept}=record,now=new Date().toISOString();
  for(const [n,copy] of copies.entries()){
   if(n&&within(copy,copies[0]))continue;
   const fresh=n||apart,id=fresh?randomUUID():copy.id,from=copy.state.path===null?record.from||null:at||copy.state.path||null,note=from&&projects().parseNotePath(from),base=file=>path.basename(file,path.extname(file));
   const title=!from?copy.state.title||await resolveTitleOf(copy.text):'Unsaved changes to '+(note?'"'+(record.title||await resolveTitleOf(copy.text))+'" in "'+base(note.file)+'"':'"'+path.basename(from)+'"');
   if(fresh)for(const ext of ['.wm','.json'])await fs.rename(path.join(copy.folder,copy.id+ext),path.join(copy.folder,id+ext)).catch(error=>{if(ext==='.wm'||error.code!=='ENOENT')throw error;});
   const {pendingCommit:_commit,unloadedAssets:_unloaded,inHistory:_kept,...state}=copy.state;
   await atomic(path.join(copy.folder,id+'.json'),JSON.stringify({...state,path:null,revision:null,pendingCommit:null,unloadedAssets:null,dirty:true,...(from?{title,manualTitle:true,initialFolder:state.initialFolder||path.dirname(note?.file||from)}:{})}));
   index.records[id]={...(fresh?{meta:kept.meta}:kept),id,path:null,...(from?{from}:{}),title,text:copy.text,meta:kept.meta||metadata({}),created:kept.created||now,modified:(await fs.stat(path.join(copy.folder,id+'.wm'))).mtime.toISOString(),attachments:copy.assets.map(asset=>asset.name).filter(name=>!name.endsWith('.json')),recoveryRoot:copy.folder};
  }
 }
 // Earlier versions dropped the record of such a note and left its recovery copy where nothing listed it. Once in a run those are listed again. What its
 // file or another Notepad has is not, and a copy that cannot be read stays where it is.
 async listLost() {
  if(this.lostListed)return [];this.lostListed=true;
  const {records}=await this.readIndex(),folders=await this.copyFolders(),open=await this.openTabs(folders),lost=new Map(),unread=[];
  for(const folder of folders)for(const name of await fs.readdir(folder).catch(()=>[])){
   const id=/^([\w-]{1,80})\.wm$/.exec(name)?.[1];if(!id||records[id]||open.has(id))continue;
   try{const copy=await this.unsavedCopy(folder,id);if(copy&&!await this.savedAnywhere(copy,records))lost.set(id,[...(lost.get(id)||[]),copy]);}
   catch(error){
    const file=path.join(folder,id),state=await fs.readFile(file+'.json','utf8').then(JSON.parse).catch(()=>null);
    if(!/^(ENOENT|EBUSY|EMFILE|ENFILE)$/.test(error.code||'')&&state?.dirty!==false)unread.push(file);   // one that is only held now is read at the next start
   }
  }
  await this.tellUnread(unread);
  if(!lost.size)return [];
  return this.transaction(async index=>{const listed=[];for(const [id,copies] of lost)if(!index.records[id])try{await this.asDraft(index,{id},copies);listed.push({id,path:null});}catch{}return listed;});
 }
 // Recovery copies (without their ending) that cannot be read: told once for each, which stays where it is.
 async tellUnread(files) {
  const unread=[];for(const file of files){const state=await fs.readFile(file+'.json','utf8').then(JSON.parse).catch(()=>null);if(!state?.told)unread.push({file,state});}
  if(unread.length&&this.onUnreadable?.(unread.map(({file,state})=>'NoteMind kept unsaved text of '+(state?.path?'"'+path.basename(projects().parseNotePath(state.path)?.file||state.path)+'"':'a Notepad')+' that it cannot read. The copy is '+file+'.wm').join(' · ')))
   for(const {file,state} of unread)await atomic(file+'.json',JSON.stringify({...state,told:true})).catch(()=>{});
 }
 // Whether all of a recovery copy is in the file it belongs to, or (words alone) in another note of the library.
 async savedAnywhere(copy,records) {
  const same=sameWords;
  if(!copy.assets.length&&Object.values(records).some(record=>!record.deleted&&!record.sealed&&same(record.text,copy.text)))return true;
  const file=copy.state.path,note=file&&projects().parseNotePath(file),container=note?.file||file;if(!container||!await fs.stat(container).catch(()=>null))return false;
  try{
   if(/\.(nm|wm|nmpr)$/i.test(container))return within(copy,await this.savedContents(container,note?.id));
   const files=require('../archive/markdown-files.cjs'),bytes=await fs.readFile(file),{doc}=await archiveCodec.inspectFile(path.join(copy.folder,copy.id+'.wm'),{files:'metadata'});if(!same(bytes.toString('utf8'),files.restored(doc).text))return false;
   if(!copy.assets.length)return true;if(!files.markdown(file))return false;
   const held=await files.read(file,bytes.toString('utf8')),{crc32}=require('node:zlib'),keys=new Set(await Promise.all(Object.values(held.assets||{}).map(async value=>{const data=await this.assetBytes(value);return crc32(data)+'|'+data.length;})));
   return copy.assets.every(asset=>keys.has(asset.key));
  }catch{return false;}
 }
 // Remove library records ({id,path}) with their version files. Returns the ones removed. Text that was never saved into the file is not dropped with it:
 // that record becomes an unsaved Notepad (asDraft). `spareOpen`: not one that a tab has, which goes on with it. `discard`: the person deleted the note, so all of it goes.
 // `unsavedOnly`: nothing is dropped, only what was never saved is taken out. `marks`: as read by the caller, else by this.
 async dropRecords(gone,{spareOpen=false,discard=false,unsavedOnly=false,marks=null}={}) {
  if(!gone.length)return [];
  marks||=await this.marks().catch(()=>[]);
  const removed=[],kept=await this.heldElsewhere(gone),folders=await this.copyFolders(),open=spareOpen?await this.openTabs(folders):new Set();let rest=[];
  const purges=await this.transaction(async current=>{
   const found=[],notes=[];removed.length=0;rest=[];
   for(const item of gone){
    const record=current.records[item.id];
    if(!record||record.deleted||!record.path||keyPath(record.path)!==keyPath(item.path))continue;
    const other=kept.get(item.id),secret=this.leftOf(record,marks),own=validId(item.id)?record.recoveryRoot?await this.copyFolders(record.recoveryRoot):folders:[];
    const copies=[],moves=other&&!Object.values(current.records).some(r=>r.path&&!r.replaced&&keyPath(r.path)===keyPath(other));
    if(!discard)try{
     for(const folder of own){const copy=await this.unsavedCopy(folder,item.id);if(copy&&!(moves&&copy.state.path&&keyPath(copy.state.path)===keyPath(other)))copies.push(copy);}
     if(moves&&copies.length&&!open.has(item.id))await this.asDraft(current,record,copies,{apart:true});   // its history goes on with the note in the other project
     if(moves){record.path=other;continue;}
     if(copies.length){
      if(!open.has(item.id)){
       // Of a protected note only the unsaved words go on.
       await this.asDraft(current,secret?{id:record.id,path:record.path,meta:metadata({pinned:record.meta?.pinned}),created:record.created}:record,copies);removed.push(item);
       if(secret)notes.push({id:item.id,roots:[],versions:notePurge(record).versions,secret});
      }
      continue;
     }
    }catch{continue;}   // whether something is only there cannot be told now: it stays listed
    if(moves){record.path=other;continue;}
    if(unsavedOnly)continue;
    // What the library still kept of a protected note is written down before the record goes, which is all that names it.
    if(secret)notes.push({id:item.id,roots:[],cleanRoots:discard?[]:own,versions:notePurge(record).versions,secret});
    found.push({id:item.id,...notePurge(record),...(secret?{versions:[]}:{})});removed.push(item);delete current.records[item.id];
   }
   if(notes.length)(current.deletedPurges||=[]).push(...rest=[{id:randomUUID(),notes}]);
   return found;
  });
  if(discard)for(const {id} of purges||[])await this.purgeNoteFiles(id,{roots:folders,versions:[]}).catch(()=>{});
  for(const purge of purges||[])for(const version of purge.versions)if(validId(version.id))await fs.rm(path.join(this.root,'versions',version.id+(version.storage==='snapshot-v1'?'.snapshot.json':'.wm')),{force:true}).catch(()=>{});
  if(rest.length)await this.finishDeletedPurges(rest).catch(()=>{});   // else at the next start (sealLeftovers)
  if(marks.length)await this.settleMarks().catch(()=>{});
  return removed;
 }
 // NoteMind 3.3.0 let the copy of a project take over the one record both had for a note. Such a record is not dropped with one side while
 // another project still has the note (or cannot be read just now): it goes back there. id -> the note's path in that project.
 async heldElsewhere(gone) {
  const found=new Map(),notes=new Map();let files;
  for(const item of gone){
   const note=projects().parseNotePath(item.path);if(!note||note.id!==item.id)continue;
   for(const file of files||=await this.knownProjects?.files()||[]){
    if(keyPath(file)===keyPath(note.file))continue;
    if(!notes.has(file))notes.set(file,await this.knownProjects.notes(file).catch(error=>/^(ENOENT|ENOTDIR|SEAL_.*)$/.test(error.code)?new Map():null));   // gone, or protected since and so without history
    if(notes.get(file)?.has(note.id)??true){found.set(item.id,projects().notePath(file,note.id));break;}
   }
  }
  return found;
 }
 // The records at these paths go (a deleted project note's record and versions).
 async dropPaths(paths) {
  const keys=new Set((paths||[]).map(file=>keyPath(file))),index=await this.readIndex();
  return this.dropRecords(Object.values(index.records).filter(r=>r.path&&!r.deleted&&!r.replaced&&keys.has(keyPath(r.path))).map(r=>({id:r.id,path:r.path})),{discard:true});
 }
 async register(doc, options={}) {
  let returned=null,held=false;const opened=await this.transaction(index=>{held=false;return this.registerInIndex(index,doc,{...options,onReturned:id=>{returned=id;},onKept:()=>{held=true;}});});
  // The note went to the Recycle Bin with typing that was never saved: the file opens as it is, the typing joins its version history.
  const kept=returned&&!opened.sealed?await this.loadDraft(returned).catch(()=>null):null;
  if(kept?.dirty)await this.version(kept,'Unsaved changes before deletion');
  if(opened.sealed&&seal.coverOf(seal.containerOf(opened.path)))this.entered.add(keyPath(seal.containerOf(opened.path)));
  if(!opened.sealed)await this.unmark(opened.path).catch(()=>{});
  if(held)await this.seal(seal.containerOf(opened.path)).catch(()=>{});   // the library was busy when the file got its password (protect.cjs), or the app ended before
  return opened;
 }
 // The document as `register` would return it, with nothing written: the library may not have the text before its file does. `listed`: its file has a record.
 async preview(doc, options={}) {
  const index=await this.readIndex(),had=new Set(Object.values(index.records).filter(record=>record.path&&!record.deleted&&!record.replaced&&keyPath(record.path)===keyPath(doc.path)).map(record=>record.id)),shown=await this.registerInIndex(index,doc,{...options,history:false});
  return {doc:shown,listed:had.has(shown.id)};
 }
 // What the library says now of `file` and of the note `id`. The function it resolves to puts that back, after a save that wrote no file.
 async listing(file,id) {
  const key=keyPath(file),about=record=>record.id===id||record.path&&keyPath(record.path)===key,before=Object.values((await this.readIndex()).records).filter(about);
  return ()=>this.transaction(index=>{
   for(const record of Object.values(index.records))if(about(record)&&!before.some(old=>old.id===record.id)&&!record.versions?.length)delete index.records[record.id];
   for(const old of before){const versions=index.records[old.id]?.versions;index.records[old.id]={...old,...(versions?{versions}:{})};}
  });
 }
 // The library's entry for one file, or nothing.
 async at(file) {
  const index=await this.readIndex(),key=keyPath(file),live=Object.values(index.records).filter(r=>r.path&&!r.deleted),found=recordAt(live,key);
  if(!found)return found;
  const same=live.filter(r=>r.path===found.path||pathText(r.path)===key);   // two at one path: the first as `list` sorts them
  return same.length>1?same.sort(sorter(index.sort))[0]:found;
 }
 async list(filter={}) {
  const index=await this.readIndex(); let list=Object.values(index.records).filter(r=>!r.deleted);
  // Records of project notes are private to their project: only an explicit request (or their exact path) lists them.
  const projectNote=require('../archive/nm-project.cjs').parseNotePath,wanted=(filter.paths||[]).map(p=>keyPath(p));
  list=list.filter(r=>!r.path||!projectNote(r.path)||filter.projectNotes===true||wanted.includes(keyPath(r.path)));
  if(filter.paths) list=list.filter(r=>{if(!r.path)return true;const key=keyPath(r.path);return wanted.some(p=>key===p||key.startsWith(p+path.sep));});
  const rule=filter.smartId ? index.smartFolders.find(f=>f.id===filter.smartId) || {} : filter;
  if(rule.pinned) list=list.filter(r=>r.meta?.pinned);
  if(rule.tags?.length) list=list.filter(r=>rule.tags.every(t=>r.meta?.tags.some(v=>v.toLowerCase()===t.toLowerCase())));
  if(rule.attachments) list=list.filter(r=>r.attachments?.length);
  if(rule.days) list=list.filter(r=>Date.parse(r.modified)>=Date.now()-Number(rule.days)*86400000);
  if(rule.checklists) list=list.filter(r=>/^\s*[-*+]\s+\[[ x]\]/im.test(r.text));
  // What is typed looks inside a smart folder, whose own text rule still holds.
  for(const query of new Set([rule.query,filter.query].map(value=>String(value || '').trim().toLowerCase()).filter(Boolean))) list=list.flatMap(r=>{const {text,at}=findText(r.text || '',query,{whole:body=>[r.title,body,(r.meta?.tags || []).join(' '),r.imageText || ''].join('\n')});return at<0 ? [] : [{...r,excerpt:text.slice(Math.max(0,at-55),at+query.length+100).replace(/\s+/g,' ')}];});
  const sort=filter.sort || index.sort;
  list.sort(sorter(sort));
  // `blank`: a draft nobody wrote in, named, tagged or put a picture in. Once its tab is closed the sidebar has no row for it.
  const blank=r=>!r.path&&!String(r.text||'').trim()&&!r.attachments?.length&&(!r.title||r.title==='Untitled')&&!r.meta?.tags?.length&&!r.meta?.pinned;
  const elsewhere=await this.openElsewhere(list);
  // The version history and what was read in pictures stay here: they grow with every autosave, and the window asks for a history by itself.
  return list.map(({text,imageText,versions,ocr,...r})=>({...r,...(blank({...r,text})?{blank:true}:{}),...(!r.path&&elsewhere.has(r.id)?{openElsewhere:true}:{})}));
 }
 async settings(patch) {
  if(!patch)return librarySettings(await this.readIndex());
  return this.transaction(index=>{if(patch.packMinutes!==undefined){if(!PACK_MINUTES.includes(patch.packMinutes))throw Error('Choose 1, 2, 3, 5, 10, 15, 30 or 60 minutes.');index.packMinutes=patch.packMinutes;}if(patch.sort && ['manual','title','modified','created'].includes(patch.sort)) index.sort=patch.sort; if(patch.folder){const f=patch.folder;if(typeof f.name!=='string'||!f.name.trim()) throw Error('Give the smart folder a name.'); const entry={id:f.id || randomUUID(),name:f.name.trim().slice(0,80),tags:metadata({tags:f.tags}).tags,query:String(f.query || '').slice(0,200),pinned:!!f.pinned,attachments:!!f.attachments,checklists:!!f.checklists,days:[0,1,7,30,90].includes(+f.days)?+f.days:0};index.smartFolders=index.smartFolders.filter(x=>x.id!==entry.id).concat(entry);} if(patch.remove) index.smartFolders=index.smartFolders.filter(f=>f.id!==patch.remove);
   if(patch.tag)editTagCatalog(index,patch.tag);
   if(patch.tagColor)editTagColor(index,patch.tagColor);
   return librarySettings(index);
 }); }
 async patch(id, meta) { return this.transaction(index=>{const r=index.records[id]; if(!r)throw Error('This Notepad is no longer in the library.'); r.meta=metadata({...r.meta,...(r.sealed?{pinned:meta?.pinned??r.meta?.pinned}:meta)});return r;}); }
 async record(id) { const r=(await this.readIndex()).records[id]; if(!r || r.deleted) throw Error(r?.deleted===PERMANENT?'This draft was permanently deleted.':'This Notepad could not be found. Restore it from Recently Deleted if needed.'); return r; }
 // A note takes a name that was free. A record still there is of a file renamed or deleted behind NoteMind's back, which the next clean-up
 // would drop: it goes now, or its version history would be shown as this note's. `own` picks the records that are the note's.
 async takeName(file,own=()=>false) {
  const base=keyPath(file),at=record=>pathText(record.path);
  return this.dropRecords(Object.values((await this.readIndex()).records).filter(r=>r.path&&!r.deleted&&!r.replaced&&(at(r)===base||at(r).startsWith(base+path.sep))&&!own(r)).map(r=>({id:r.id,path:r.path})));
 }
 // A note in Recently Deleted keeps the path it is restored to. `move` renames the file itself while the library is held, so a clean-up never finds the old path gone with the records still on it.
 // `late`: the project moved a while ago and may have been used at `to` since (projects.cjs), so of the records there only one in the place of a record that still comes is dropped.
 async rename(from,to,{move,late=false}={}) { const moved=mover(from,to),coming=late?new Set(Object.values((await this.readIndex()).records).filter(r=>r.path&&!r.deleted&&moved(r.path)).map(r=>keyPath(moved(r.path)))):null;await this.takeName(to,record=>!!moved(record.path)||this.ahead.get(record.id)===keyPath(record.path)||!!coming&&!coming.has(keyPath(record.path)));let open=false;await this.transaction(async index=>{open=false;await move?.();const moved=mover(from,to);for(const r of Object.values(index.records)){if(!r.path&&r.savedOver)r.savedOver=moved(r.savedOver)||r.savedOver;const next=r.path&&!r.deleted&&moved(r.path);if(!next)continue;
   if(/\.(md|markdown)$/i.test(next)&&keyPath(r.path)===keyPath(from))delete r.fileMtime;   // it keeps its date, but the links in it can be new: it is read again
   r.path=next;if(r.sealed){const file=seal.containerOf(r.path);r.title=path.basename(file,path.extname(file));}else open=true;}
   // Nor does a deleted Markdown file's place change, but its pictures are in the folder that moved: it is remembered where.
   for(const item of index.deleted)if(/\.(md|markdown)$/i.test(item.path||'')){const at=item.beside||item.path,next=moved(at);if(!next||keyPath(at)===keyPath(from))continue;if(keyPath(next)===keyPath(item.path))delete item.beside;else item.beside=next;}
   for(const key of [...this.entered]){const next=moved(key);if(next){this.entered.delete(key);this.entered.add(keyPath(next));}}});this.ahead.clear();   // its password was entered here, wherever it is now
  if(open&&/\.(nm|wm|nmpr)$/i.test(to)&&await seal.sealedId(to))await this.seal(to); }   // a protected file is listed by its file name, so its title follows, and nothing of its text is kept
 async preflightDraft(doc,{signal}={}) {
  const check=()=>{if(signal?.aborted)throw Object.assign(Error('Import validation cancelled.'),{name:'AbortError'});};check();
  const index=await this.readIndex(),projected={...index,records:Object.assign(Object.create(null),index.records)},registered=await this.registerInIndex(projected,doc,{meta:doc.meta,history:false});check();
  const state={recoveryId:'00000000-0000-0000-0000-000000000000',path:registered.path,visual:doc.visual!==false,dirty:!!doc.dirty,revision:doc.revision,initialFolder:doc.initialFolder,manualTitle:!!doc.manualTitle},canonical=await require('../archive/markdown-files.cjs').storable(registered);check();
  const result=await archiveCodec.validateNotepad(canonical,{extra:{'recovery.json':state},signal});check();return result;
 }
 // The document with its path where its project is by now (main.cjs): a password change can move it while a draft waits for the library.
 placed(doc) { return doc; }
 // The copy a draft is about to replace can hold unsaved text the document does not come from: a tab was closed with it, and its file is read again or
 // replaced by Save As. It goes into the note's history first, or becomes an unsaved Notepad where there is none. So does what another window kept of a tab
 // it closed; that copy stays there, marked.
 async keepReplaced(doc) {
  const id=doc.id,known=doc.recoveryId||this.unfinished.get(id);if(!validId(id)||known&&this.written.get(id)===known)return;   // `unfinished`: its window got an error, not the name
  const record=(await this.readIndex()).records[id];if(record?.deleted||record?.sealed)return;
  const folders=await this.copyFolders();let open=null;
  for(const folder of folders){
   const own=folder===folders[0],copy=path.join(folder,id);
   try{
    const state=await this.copyState(copy);if(!state||state.dirty===false||state.inHistory||state.recoveryId&&(state.recoveryId===doc.recoveryId||this.inHistory.has(state.recoveryId)))continue;
    if(!own&&(open||=await this.openTabs(folders.slice(1))).has(id))continue;
    const held=await this.unsavedCopy(folder,id);if(!held||!held.assets.length&&held.text.trim()===String(doc.text||'').trim())continue;
    let kept=false;
    if(record){await archiveCodec.runOutsideRawScope(async()=>this.version({...await this.loadDraft(id,folder),path:record.path},'Unsaved changes that were replaced'));kept=!!state.recoveryId&&this.inHistory.has(state.recoveryId);}
    if(!kept)await this.standAlone(folder,id,state,held);
    if(!own)await atomic(copy+'.json',JSON.stringify({...state,inHistory:true}));
   }catch{
    if(!own)continue;   // nothing is written over it, and its own window still has it
    // It cannot be read or kept like that now. It steps aside under a name of its own, where the next start finds and lists it (listLost).
    const aside=path.join(folder,randomUUID());
    for(const ext of ['.wm','.json'])await fs.rename(copy+ext,aside+ext).catch(error=>{if(error.code!=='ENOENT')throw error;});
   }
  }
 }
 async draft(doc) {
  if(doc.id)this.offered=this.offered?.filter(tab=>tab.id!==doc.id);await this.keepReplaced(doc);
  // A clean note's pictures are still only in its file. In any other draft a picture is left out only when it cannot be read any more, and the copy
  // written before does not hold it either: the words are kept without it. Left out because its file cannot be read just now, the words are kept too,
  // but that is no whole draft: it is an error, and the next one tries again.
  const lazyAssets=require('../archive/lazy-assets.cjs'),listed=Object.entries(doc.assets||{}).filter(([,value])=>lazyAssets.isLazy(value)),left=new Set(listed.map(([name])=>name)),read={},gone=[],away=new Map(),unread=new Map();
  if(doc.dirty!==false||!doc.path)for(const [name,value] of listed)try{if(away.has(value.file))throw away.get(value.file);read[name]=(await lazyAssets.readAll(value)).toString('base64');}catch(error){gone.push([name,value]);if(!lazyAssets.isGone(error,value.file))unread.set(name,error);if(error.syscall)away.set(value.file,error);}
  if(doc.sealed&&!doc.path)doc={...doc,sealed:false};   // an unsaved Notepad has no file, and so no password
  let held=false,failed=null;const result=await this.transaction(async index=>{held=false;const given=doc.path;doc=this.placed(doc);const from=index.records[doc.id]?.path,listed=!!index.records[doc.id]?.sealed,registered=await this.registerInIndex(index,doc,{meta:doc.meta,adoptDraft:true,onKept:()=>{held=true;}});
  if(given!==doc.path&&from&&keyPath(from)===keyPath(given))this.ahead.set(registered.id,keyPath(doc.path));
  // The unsaved changes of a protected file are kept in its own encrypted working copy. A file that got its password elsewhere while it was open
  // here has none until that password is entered: its text, typed before it was protected, stays in the recovery copy so long.
  if(!registered.sealed&&doc.path)this.entered.delete(keyPath(seal.containerOf(doc.path)));
  const outside=registered.sealed&&this.lockedElsewhere(doc);if(outside&&listed)held=false;
  // A copy from before the password was known here stays until its text is saved: the window tells when it cannot be (notes-core.js).
  if(registered.sealed&&!outside){
   const waiting=doc.dirty!==false&&await this.copyState(path.join(this.recoveryRoot,registered.id)).then(state=>!!state&&state.dirty!==false,()=>true);
   if(!waiting)await this.removeRecovery(registered.id);return {...registered,recoveryId:randomUUID()};
  }
  const before={...read,...(gone.length?await this.draftPictures(registered.id,gone):{})},missed=[...unread].filter(([name])=>!Object.hasOwn(before,name));failed=missed.length?missed:null;
  const state={recoveryId:failed&&doc.recoveryId||randomUUID(),path:registered.path,visual:doc.visual!==false,dirty:!!doc.dirty,revision:doc.revision,initialFolder:doc.initialFolder,manualTitle:!!doc.manualTitle};
  const stored=left.size?{...registered,assets:Object.fromEntries(Object.entries(registered.assets).filter(([name])=>!left.has(name)||Object.hasOwn(before,name)).map(([name,value])=>[name,before[name]??value]))}:registered;
  // ... and the draft says which: without its file it is never taken for the whole note (loadDraft, nm-session.cjs withUnloaded).
  const unloaded=[...new Set([...(doc.unloadedAssets||[]),...Object.keys(registered.assets||{})])].filter(name=>!Object.hasOwn(stored.assets||{},name));if(unloaded.length)state.unloadedAssets=unloaded;
  await atomicArchive(path.join(this.recoveryRoot, registered.id+'.wm'), await require('../archive/markdown-files.cjs').storable(stored),{extra:{'recovery.json':state}}); await atomic(path.join(this.recoveryRoot, registered.id+'.json'),JSON.stringify(state));const record=index.records[registered.id];if(outside){record.versions||=[];return {...registered,sealed:false,recoveryId:state.recoveryId};}
  record.recoveryRoot=this.recoveryRoot;return {...registered,recoveryId:state.recoveryId};});
  if(held)await this.seal(seal.containerOf(result.path)).catch(()=>{});
  if(!result.sealed)await this.unmark(result.path).catch(()=>{});
  this.written.set(result.id,result.recoveryId);if(failed&&!doc.recoveryId)this.unfinished.set(result.id,result.recoveryId);else this.unfinished.delete(result.id);
  if(failed){const [name,error]=failed[0];throw Object.assign(Error('"'+path.basename(name)+'" could not be read or written: '+error.message.replace(/\.$/,'')+'. The recovery copy has the words without it.'),{code:error.code,syscall:error.syscall,id:result.id,kept:result,notRead:this.notRead(doc,failed)});}
  return result; }
 // What a window is told of pictures that are not in the recovery copy because they cannot be read just now (notes-ipc.cjs): their names, without those
 // that are in the document's own file, and why, of the first.
 notRead(doc,failed) {
  const own=doc.path&&keyPath(seal.containerOf(doc.path)),others=failed.filter(([name])=>keyPath(doc.assets[name].file)!==own);if(!others.length)return {names:[],why:''};
  const [name,error]=others[0],file=doc.assets[name].file,quoted='"'+path.basename(file)+'"',{unplugged}=require('../archive/replace-file.cjs');
  return {names:others.map(([name])=>path.basename(name)),why:unplugged(error.path||file)?quoted+' is on a drive that is not connected.':['EBUSY','EPERM','EACCES'].includes(error.code)?quoted+' cannot be opened: another program is using it, or access is denied.':quoted+' could not be read: '+error.message.replace(/\.$/,'')+'.'};
 }
 // Whether nothing of a document's text may be kept in the clear. Its file is protected; or the document was opened from it with its password, and the
 // file cannot be seen without one now: its drive is away, it is held, and the key may be forgotten by then (the eight hours ended on an unsaved tab).
 keptSealed(doc) {
  if(seal.isProtected(doc.path))return true;
  if(!doc.sealed||typeof doc.path!=='string')return false;
  return this.entered.has(keyPath(seal.containerOf(doc.path)))&&!this.readsPlain(doc.path);
 }
 // Whether the file can be read now and has no password.
 readsPlain(file) {
  if(typeof file!=='string'||seal.isProtected(file))return false;
  const nodeFs=require('node:fs');let fd;try{fd=nodeFs.openSync(seal.containerOf(file),'r');nodeFs.readSync(fd,Buffer.alloc(8),0,8,0);return true;}catch{return false;}finally{if(fd!==undefined)nodeFs.closeSync(fd);}
 }
 // Whether the file behind an open document got a password outside this window that was never entered here. One that was protected here before,
 // and is only locked now, never counts: nothing of it is written in the clear.
 lockedElsewhere(doc) {
  const file=seal.containerOf(doc.path),key=keyPath(file);
  if(seal.coverOf(file))this.entered.add(key);
  return doc.dirty!==false&&!this.entered.has(key);
 }
 // Those of the listed pictures that this window's recovery copy of the note holds, as base64: {name:value}.
 async draftPictures(id,listed) {
  const zip=require('../archive/nm-zip.cjs'),found={};let archive;
  try{archive=await zip.openArchive(path.join(this.recoveryRoot,id+'.wm'),{legacy:true,patience:1100});}catch(error){if(error.syscall&&error.code!=='ENOENT')throw error;return found;}
  try{
   for(const [name,asset] of listed){const entry=archive.entries.find(entry=>entry.crc===asset.crc&&entry.size===asset.bytes);if(entry)try{found[name]=(await zip.readEntry(archive,entry)).toString('base64');}catch(error){if(error.syscall)throw error;}}
  }finally{await archive.close();}
  return found;
 }
 async recordCommitIntent(doc,file,revision) {
  if(seal.isProtected(file))return {path:file,revision,recoveryId:doc.recoveryId||randomUUID()};
  if(!doc||typeof doc.id!=='string'||!/^[\w-]{1,80}$/.test(doc.id)||typeof file!=='string'||!path.isAbsolute(file)||typeof revision!=='string'||!/^[a-f0-9]{64}$/.test(revision))throw Error('Invalid document commit intent.');
  const id=doc.id,stateFile=path.join(this.recoveryRoot,id+'.json'),archive=path.join(this.recoveryRoot,id+'.wm');let needsDraft=!doc.recoveryId,expectedRecoveryId=doc.recoveryId;
  try{const state=JSON.parse(await fs.readFile(stateFile,'utf8'));if(expectedRecoveryId&&state.recoveryId!==expectedRecoveryId)throw Error('The recovery draft changed before its file could be committed.');needsDraft ||= typeof state.recoveryId!=='string';await fs.access(archive);}
  catch(error){if(error.code==='ENOENT')needsDraft=true;else throw error;}
  // Do not recursively acquire the library transaction. Legacy/missing recovery is upgraded before the short receipt write.
  if(needsDraft)expectedRecoveryId=(await this.draft({...doc,path:file,dirty:true})).recoveryId;
  return this.transaction(async index=>{
   // A new file is listed before it is on disk, so a library clean-up in that gap drops its entry or makes it an unsaved Notepad: it is listed again.
   if(!index.records[id]||!index.records[id].path&&!index.records[id].deleted)await this.registerInIndex(index,{...doc,path:file},{meta:doc.meta,adoptDraft:true});
   const record=index.records[id];if(!record||record.deleted||!record.path||keyPath(record.path)!==keyPath(file))throw Error('The Notepad changed before its file could be committed.');
   await fs.access(archive);const state=JSON.parse(await fs.readFile(stateFile,'utf8'));if(typeof state.recoveryId!=='string'||state.recoveryId!==expectedRecoveryId)throw Error('The recovery state changed before its file could be committed.');
   const pendingCommit={path:file,revision};await atomic(stateFile,JSON.stringify({...state,pendingCommit}));return {...pendingCommit,recoveryId:expectedRecoveryId};
  });
 }
 // Where the recovery copy of a note is. Every window has a recovery folder of its own but they share the library: a draft is where it was written
 // last, which its record says; this window may still hold the copy from before another one went on with it.
 async recoveryFolder(id,record) {
  const last=record?.recoveryRoot,own=this.recoveryRoot;
  for(const folder of last&&!record.path?[last,own]:[own])try{await fs.access(path.join(folder,id+'.wm'));return folder;}catch{}
  return last||own;
 }
 // The drafts in the tabs of other windows, by the session each keeps in its recovery folder.
 async openElsewhere(records) {
  const own=keyPath(this.recoveryRoot),roots=new Map(records.filter(r=>!r.path&&r.recoveryRoot&&keyPath(r.recoveryRoot)!==own).map(r=>[keyPath(r.recoveryRoot),r.recoveryRoot])),open=new Set();
  for(const root of roots.values())try{for(const tab of JSON.parse(await fs.readFile(path.join(root,'session.json'),'utf8')).tabs)if(tab?.id)open.add(tab.id);}catch{}
  return open;
 }
 // Whether a window that is running now has this draft in a tab (`owner` in its session). Opened here as well, each of the two would write its text over the other's.
 async openInRunningWindow(id) {
  const record=validId(id)?(await this.readIndex()).records[id]:null,last=record&&!record.path&&!record.deleted&&record.recoveryRoot;if(!last||keyPath(last)===keyPath(this.recoveryRoot))return false;
  try{const file=path.join(last,'session.json'),{owner,tabs}=JSON.parse(await fs.readFile(file,'utf8'));return Number.isSafeInteger(owner?.pid)&&owner.pid>0&&owner.pid!==process.pid&&tabs.some(tab=>tab?.id===id)&&require('../archive/lock-owner.cjs').ownerRunning(owner,(await fs.stat(file)).mtimeMs);}catch{return false;}
 }
 async recoveryState(id) {
  if(!/^[\w-]{1,80}$/.test(id))throw Error('Invalid Notepad identity.');const record=(await this.readIndex()).records[id];if(record?.sealed)return {id,path:record.path,dirty:false};if(record?.deleted)throw Error(record.deleted===PERMANENT?'This draft was permanently deleted.':deletedNoteMessage('opening'));
  const folder=await this.recoveryFolder(id,record),file=path.join(folder,id+'.wm');
  for(let attempt=0;attempt<3;attempt++)try{
   const probe=await archiveCodec.readRecoveryState(file);let state=probe.state||{};if(probe.state&&(!state||typeof state!=='object'||Array.isArray(state)||typeof state.recoveryId!=='string'))throw Error('Invalid recovery metadata.');
   try{const companion=JSON.parse((await require('./read-limited.cjs').readLimited(path.join(folder,id+'.json'),1024*1024,'Recovery metadata is too large.')).toString('utf8'));if(!probe.state||companion.recoveryId===state.recoveryId)state={...state,...companion};}catch{}
   const current=await fs.stat(file,{bigint:true});if(!probe.sourceIdentity||['dev','ino','size','mtimeNs','ctimeNs'].some(key=>String(current[key])!==String(probe.sourceIdentity[key])))continue;
   const result={...state,id,path:record?.path??state.path,dirty:!!state.dirty},receipt=state.pendingCommit;
   if(receipt?.path&&result.path&&keyPath(receipt.path)===keyPath(result.path)&&/^[a-f0-9]{64}$/.test(receipt.revision)){
    try{const committed=await require('../archive/nm-revision.cjs').fileRevision(receipt.path);if(committed?.sha256===receipt.revision)return {...result,dirty:false};}catch{}
   }
   return result;
  }catch(error){if(error.code==='ENOENT')return null;return {id,path:record?.path,dirty:true,unknown:true};}
  return {id,path:record?.path,dirty:true,unknown:true};
 }
 // Where a draft's note is: where the library last saw it. The notes in a copy of a project (Save Project As, Finder) have the same
 // ids, so a window keeps to its own project while that file is there.
 async draftPath(own,record) {
  const {parseNotePath}=require('../archive/nm-project.cjs'),mine=own&&record.path&&parseNotePath(record.path)&&parseNotePath(own);
  return mine&&await fs.access(mine.file).then(()=>true,()=>false)?own:record.path;
 }
 async loadDraft(id,from=null) { if(!/^[\w-]{1,80}$/.test(id))throw Error('Invalid Notepad identity.');const record=(await this.readIndex()).records[id];if(record?.deleted)throw Error(record.deleted===PERMANENT?'This draft was permanently deleted.':deletedNoteMessage('opening'));if(record?.sealed&&!seal.coverOf(seal.containerOf(record.path)))throw Error('"'+record.title+'" is password protected. Open its file.');const folder=from||await this.recoveryFolder(id,record);let parsed;if(typeof archiveCodec.inspectFile==='function')parsed=(await archiveCodec.inspectFile(path.join(folder,id+'.wm'),{files:'metadata'})).doc;else{const input=await fs.readFile(path.join(folder,id+'.wm'));parsed=await archiveCodec.decodeOwned(input.byteOffset===0&&input.byteLength===input.buffer.byteLength?input:Uint8Array.from(input),{files:'metadata'});} const {files,kind,...doc}=parsed; let state={};if(files['recovery.json']){state=JSON.parse(files['recovery.json'].toString('utf8'));if(!state||typeof state!=='object'||typeof state.recoveryId!=='string')throw Error('Invalid recovered Notepad state.');}try{const companion=JSON.parse((await require('./read-limited.cjs').readLimited(path.join(folder,id+'.json'),1024*1024,'Recovery metadata is too large.')).toString('utf8'));if(!files['recovery.json']||companion.recoveryId===state.recoveryId)state={...state,...companion};}catch{} const recovered={...require('../archive/markdown-files.cjs').restored(doc),...state,id,...(record?{path:await this.draftPath(state.path,record)}:{} )},receipt=state.pendingCommit;
  // A clean draft written before it said what it leaves out: the library still lists the note's pictures and attachments. (The copy of a Markdown file holds its pictures, under other names.)
  if(!recovered.dirty&&/\.(nm|wm)$/i.test(recovered.path||'')&&!recovered.unloadedAssets){const unloaded=(record?.attachments||[]).filter(name=>!Object.hasOwn(recovered.assets||{},name));if(unloaded.length)recovered.unloadedAssets=unloaded;}
  if(receipt?.path&&recovered.path&&keyPath(receipt.path)===keyPath(recovered.path)&&/^[a-f0-9]{64}$/.test(receipt.revision)){
   try{const committed=await archiveCodec.readCommitted(receipt.path,receipt.revision);if(committed){const clean={...recovered,...committed,id,path:recovered.path,revision:receipt.revision,dirty:false};delete clean.pendingCommit;delete clean.unloadedAssets;return clean;}}catch{}
  }
  return recovered; }
 async session(value) { if(value) {if(!Array.isArray(value.tabs)||value.tabs.length>500)throw Error('Too many open Notepads.');value={...value,owner:require('../archive/lock-owner.cjs').ownerRecord(),tabs:[...await this.notRestored(value.tabs),...value.tabs].map(tab=>seal.isProtected(tab?.path)?{id:tab.id,path:tab.path,visual:tab.visual,sealed:true}:tab)};await atomic(path.join(this.recoveryRoot,'session.json'),JSON.stringify(value));return;}try{return JSON.parse(await fs.readFile(path.join(this.recoveryRoot,'session.json'),'utf8'))}catch(e){if(e.code==='ENOENT')return null;throw e;} }
 // The tabs of the last session that could not be shown at this start (a full disk, say) stay in the list, so the next start brings them back. The first list
 // a window writes after a start has every tab that could be; one that is opened later leaves here. One whose copy and file are both gone has nothing to bring back.
 async notRestored(tabs) {
  const ids=new Set(tabs.map(tab=>tab?.id)),paths=new Set(tabs.map(tab=>tab?.path&&keyPath(tab.path))),missing=tab=>!ids.has(tab.id)&&!(tab.path&&paths.has(keyPath(tab.path)));
  if(this.offered){
   const {records}=await this.readIndex(),there=file=>fs.stat(file).then(()=>true,error=>error.code!=='ENOENT'&&error.code!=='ENOTDIR');this.unshown=[];
   for(const tab of this.offered)if(missing(tab)&&(await there(path.join(await this.recoveryFolder(tab.id,records[tab.id]),tab.id+'.wm'))||tab.path&&await there(seal.containerOf(tab.path))))this.unshown.push(tab);
   this.offered=null;
  }
  else this.unshown=this.unshown.filter(missing);
  if(this.unshown.length){const {records}=await this.readIndex();this.unshown=this.unshown.filter(tab=>!records[tab.id]?.deleted);}
  return this.unshown;
 }
 // A draft that two windows had open: the library lists the copy written last. Words or pictures that only this window's own copy has become a
 // draft of their own, whose id is returned; else the next autosave here would write the other window's text over them.
 async splitDraft(id,record) {
  const own=this.recoveryRoot,last=record&&!record.path&&record.recoveryRoot;if(!last||keyPath(last)===keyPath(own)||!validId(id))return null;
  const read=folder=>this.contents(path.join(folder,id+'.wm'));
  let mine,theirs;try{mine=await read(own);}catch{return null;}
  try{theirs=await read(last);}catch(error){if(error.code==='ENOENT')return null;theirs={text:'',assets:[]};}
  if(within(mine,theirs))return null;
  const next=randomUUID(),copy=(from,to)=>Promise.all(['.wm','.json'].map(ext=>fs.copyFile(path.join(own,from+ext),path.join(own,to+ext)).catch(error=>{if(ext==='.wm'||error.code!=='ENOENT')throw error;})));
  await copy(id,next);const {pendingCommit:_commit,inHistory:_kept,...state}=await this.copyState(path.join(own,next));await atomic(path.join(own,next+'.json'),JSON.stringify({...state,path:null,dirty:true}));
  await this.register({id:next,path:null,text:mine.text,meta:record.meta,assets:Object.fromEntries(mine.assets.map(asset=>[asset.name,'']))},{meta:record.meta});
  await this.removeRecovery(id);   // it is in its own draft now, so another start does not make a second one
  return next;
 }
 // Unsaved text of a project's note that is in this window's recovery copy and not in the project (`doc`, just read from it): a crash came
 // before the project took it, or the project could not. On the version it was typed into it is that note, unsaved; else a Notepad of its own.
 async unsavedNote(doc) {
  const record=await this.at(doc.path);if(!record||record.sealed&&!seal.coverOf(seal.containerOf(doc.path)))return null;
  const copy=path.join(this.recoveryRoot,record.id),state=await this.copyState(copy);
  if(!state||state.dirty===false||!state.path||keyPath(state.path)!==keyPath(doc.path))return null;
  const words=await this.contents(copy+'.wm'),plain=await this.copyContents(copy+'.wm'),same=state.revision&&state.revision===doc.revision;let pictures=words.assets.every(asset=>Object.hasOwn(doc.assets||{},asset.name));
  // A drawing keeps its name while strokes are added to it.
  for(const {name,key} of pictures?plain.assets.filter(asset=>/\.json$/i.test(asset.name)):[]){const held=doc.assets[name];if(await this.assetBytes(held).then(strokesKey).catch(()=>null)!==key)pictures=false;}
  if(pictures&&(same?doc.text.trim()===words.text.trim():doc.text.includes(plain.text.trim())))return null;
  if(same){const kept=await this.loadDraft(record.id);return {text:kept.text,meta:kept.meta,assets:{...doc.assets,...kept.assets},visual:kept.visual,recoveryId:kept.recoveryId,dirty:true};}
  await this.standAlone(this.recoveryRoot,record.id,state,words);await this.removeRecovery(record.id);return null;
 }
 // What a recovery copy holds, or a saved file: its words, and its pictures by their content. `id` is the note's in a project.
 async contents(file,id=null) {
  const zip=require('../archive/nm-zip.cjs'),prefix=id?'notes/'+id+'/':'',archive=await zip.openArchive(file,{legacy:true});
  try{
   const text=archive.byName.get(prefix+'document.md');if(!text)throw Error('This file holds no text.');
   return {text:(await zip.readEntry(archive,text)).toString('utf8'),assets:archive.entries.filter(entry=>entry.name.startsWith(prefix+'assets/')).map(entry=>({name:entry.name.slice(prefix.length),key:entry.crc+'|'+entry.size}))};
  }finally{await archive.close();}
 }
 // The same of a saved version 2 file (`id`: of a note in a project), with its text and names as the app has them.
 async savedContents(file,id=null) {
  const zip=require('../archive/nm-zip.cjs'),nmdoc=require('../archive/nm-document.cjs'),{crc32}=require('node:zlib'),prefix=id?'notes/'+id+'/':'';
  if(!id&&await nmdoc.kind(file)!=='v2')return this.contents(file);
  const opened=await zip.openArchive(file,{legacy:false}),archive=prefix?zip.prefixView(opened,prefix):opened;
  try{
   if(!archive.byName.get('document.md'))throw Error('This file holds no text.');
   const read=await nmdoc.read(file,{assets:'lazy',archive});
   return {text:read.text,assets:[...Object.entries(read.lazy).map(([name,{entry}])=>{const at=archive.byName.get(entry);return {name,key:at.crc+'|'+at.size};}),...await Promise.all([...read.sidecars].map(async([name,data])=>({name,key:await strokesKey(data)})))]};
  }finally{await opened.close();}
 }
 async assetBytes(held) {return Buffer.from(typeof held==='string'?held:await require('../archive/lazy-assets.cjs').readAll(held),'base64');}
 // A recovery copy with its text as the app has it (without front matter), its pictures by content.
 // A window's save hands its pictures over as descriptors of its own (archive-codec.cjs); the copy is read by itself, not as part of that.
 async copyContents(file) {
  return archiveCodec.runOutsideRawScope(async()=>{
   const words=await this.contents(file),{doc}=await archiveCodec.inspectFile(file,{files:'metadata'}),assets=[];
   for(const asset of words.assets){const held=/\.json$/i.test(asset.name)&&doc.assets?.[asset.name];assets.push(held?{name:asset.name,key:await strokesKey(await this.assetBytes(held))}:asset);}
   return {text:doc.text,assets};
  });
 }
 // Unsaved text of a protected note that only a recovery copy has (`folder`) becomes an unsaved Notepad of its own in this window: the note
 // itself is not opened from there any more. It takes the copy's own id, so that one which could not be removed does not make a second.
 async standAlone(folder,id,state,words) {
  const next=validId(state.recoveryId)?state.recoveryId:randomUUID(),own=this.recoveryRoot;
  if(!(await this.readIndex()).records[next]){
   await fs.mkdir(own,{recursive:true});await fs.copyFile(path.join(folder,id+'.wm'),path.join(own,next+'.wm'));
   const {pendingCommit,unloadedAssets,inHistory,...rest}=state;await atomic(path.join(own,next+'.json'),JSON.stringify({...rest,recoveryId:state.recoveryId,path:null,revision:null,pendingCommit:null,unloadedAssets:null,dirty:true}));
   await this.register({id:next,path:null,text:words.text,meta:{},assets:Object.fromEntries(words.assets.map(asset=>[asset.name,'']))},{meta:{}});
  }
  return next;
 }
 // The recovery copies of a protected note go, in this window's folder and in the others' (projects.cjs). One with unsaved words or pictures
 // that its file lacks becomes a Notepad of its own first; its id joins `freed`. Resolves to whether nothing is left.
 async clearCopies({id,path:file},freed) {
  if(!validId(id))return true;
  const own=keyPath(this.recoveryRoot),folders=[this.recoveryRoot,...(await this.recoveryFolders?.()||[]).filter(folder=>keyPath(folder)!==own)],container=seal.containerOf(file);
  let clear=true,saved=null,open=null;
  for(const folder of folders){
   const mine=keyPath(folder)===own,copy=path.join(folder,id);let state=null,words=null;
   try{state=await this.copyState(copy);if(state&&state.dirty!==false)words=await this.copyContents(copy+'.wm');}
   catch(error){if(held(error))throw error;await this.tellUnread([copy]);continue;}   // whether it has unsaved words cannot be told: it stays, is said once, and is not waited for (freeCopies looks again)
   if(words){
    if(!seal.coverOf(container)){clear=false;continue;}   // locked: whether its file has the text cannot be told before the password is entered
    try{saved||=await this.savedContents(container,projects().parseNotePath(file)?.id);}
    catch(error){if(held(error))throw error;if(error.code==='ENOENT'){clear=false;continue;}saved={text:'',assets:[]};}   // on its way to another name; or without this note
    if(!within(words,saved)){
     // Another window that runs and has the file open has the text in its tab, and writes the copy again.
     if(!mine&&require('../archive/nm-working.cjs').listWorking(path.join(path.dirname(folder),'open')).some(({state,lock})=>state&&lock?.live&&!lock.self&&keyPath(state.source.path)===keyPath(container))){clear=false;continue;}
     open||=new Set(((await this.session().catch(()=>null))?.tabs||[]).map(tab=>tab?.id));
     if(mine&&open.has(id)){clear=false;continue;}   // its tab has the text and keeps it from now on (draft), or the next start offers it (recover)
     freed.push(await this.standAlone(folder,id,state,words));
    }
   }else if(!state&&!mine)continue;
   for(const extension of ['.wm','.json'])await fs.rm(copy+extension,{force:true});
  }
  return clear;
 }
 // What a recovery copy says about itself: written before the file beside it, which counts only when it belongs to the same copy. Null: no copy.
 async copyState(copy) {
  let own;try{own=(await archiveCodec.readRecoveryState(copy+'.wm')).state;}catch(error){if(error.code==='ENOENT'||error.code==='ENOTDIR')return null;throw error;}
  const beside=await fs.readFile(copy+'.json','utf8').then(JSON.parse).catch(()=>null);
  return beside&&(!own||beside.recoveryId===own.recoveryId)?{...own,...beside}:own||{};
 }
 // At the start: unsaved text of a note that got its password meanwhile, still in this window's recovery folder. note id -> its Notepad's id.
 async freeCopies(records) {
  const found=new Map();
  for(const name of await fs.readdir(this.recoveryRoot).catch(()=>[])){
   const id=/^([\w-]{1,80})\.wm$/.exec(name)?.[1],record=id&&Object.hasOwn(records,id)&&records[id];if(!record||!record.sealed||record.deleted||!record.path)continue;
   try{
    const copy=path.join(this.recoveryRoot,id),state=await this.copyState(copy);if(!state)continue;
    if(state.dirty!==false){
     const words=await this.copyContents(copy+'.wm'),container=seal.containerOf(record.path);
     const saved=seal.coverOf(container)?await this.savedContents(container,projects().parseNotePath(record.path)?.id).catch(()=>null):null;
     if(!saved||!within(words,saved))found.set(id,await this.standAlone(this.recoveryRoot,id,state,words));
    }
    await this.removeRecovery(id);
   }catch{}   // held or damaged: it stays for the next start
  }
  return found;
 }
 // The tabs to show at a start. `compact` is what a window asks for (document-bridge.js): the list alone, each draft in it is then read by itself.
 async recover({compact=false}={}) {
  const session=await this.session();if(!session)return null;
  const listed=tabs=>tabs.filter(tab=>validId(tab?.id)).map(({id,path,visual,scroll})=>({id,path,visual,scroll}));this.unshown=[];this.offered=listed(session.tabs);
  const freed=await this.freeCopies((await this.readIndex()).records),index=await this.readIndex(),entries=[];let active=session.active;
  for(const [id,next] of freed)if(!session.tabs.some(t=>t.id===id))entries.push({id:next,path:null});
  for(const t of session.tabs){
   if(freed.has(t.id))entries.push({id:freed.get(t.id),path:null,visual:t.visual,scroll:t.scroll});if(index.records[t.id]?.deleted)continue;
   const split=await this.splitDraft(t.id,index.records[t.id]).catch(()=>null);
   if(split){entries.push({id:split,path:null,visual:t.visual,scroll:t.scroll});if(session.active===t.id)active=split;}
   entries.push(index.records[t.id]?.sealed?{id:t.id,path:index.records[t.id].path,visual:t.visual,sealed:true}:t);
  }
  this.offered=listed(entries);if(compact)return {...session,active,tabs:entries.map(tab=>tab.sealed?tab:{...tab,recoveryPending:true})};
  const tabs=[];for(const tab of entries)if(tab.sealed)tabs.push(tab);else try{tabs.push({...await this.loadDraft(tab.id),visual:tab.visual,scroll:tab.scroll});}catch(error){tabs.push({recoveryError:error.message,id:tab.id,path:tab.path});}
  return {...session,active,tabs};
 }
 async deleteDraft(id) {return this.transaction(async index=>{const record=index.records[id];if(!record||record.deleted)throw Error('This draft is no longer available.');if(record.path)throw Error('Use Move to Trash for a saved Notepad.');const item={id:randomUUID(),kind:'draft',noteId:id,path:null,name:record.title,deletedAt:new Date().toISOString(),recoveryRoot:record.recoveryRoot||this.recoveryRoot};item.saved=path.join(this.root,'deleted',item.id);await fs.mkdir(item.saved,{recursive:true});for(const ext of ['.wm','.json'])await fs.copyFile(path.join(item.recoveryRoot,id+ext),path.join(item.saved,id+ext));index.deleted.push(item);record.deleted=item.id;return item.id;});}
 // A draft saved over a file the library already lists: the file's own record goes on and the draft's stays behind. Search and All Notepads
 // still find it, but the sidebar does not list it beside the file it became (`savedOver`), until it is opened again.
 async draftSaved(id,file) {
  if(!validId(id)||typeof file!=='string'||!file)return false;
  const marked=await this.transaction(index=>{const record=index.records[id];if(!record||record.path||record.deleted)return false;record.savedOver=file;const over=recordAt(Object.values(index.records).filter(record=>record.path&&!record.deleted&&!record.replaced),keyPath(file));if(over)record.savedOverId=over.id;else delete record.savedOverId;return true;});
  if(marked&&await seal.sealedId(file))await this.seal(seal.containerOf(file),{draft:id});   // the file has a password: the draft with the same words goes, as when a password is set
  return marked;
 }
 // Versions before 3.5.0 did not write down which draft had been saved over a file the library already listed (`savedOver`). Once: a closed draft
 // with exactly the title and text of a listed file is taken for one. Resolves to how many there were.
 async markSavedOver() {
  const before=await this.readIndex();if(before.savedOverMarked)return 0;
  const open=await this.openElsewhere(Object.values(before.records));for(const tab of (await this.session())?.tabs||[])open.add(tab?.id);
  return this.transaction(index=>{
   const same=record=>JSON.stringify([record.title,record.text]),files=new Map();let count=0;
   for(const record of Object.values(index.records))if(record.path&&!record.deleted&&!record.replaced&&!record.sealed)files.set(same(record),record);
   for(const record of Object.values(index.records))if(!record.path&&!record.deleted&&!record.savedOver&&!open.has(record.id)&&String(record.text||'').trim()&&files.has(same(record))){const over=files.get(same(record));record.savedOver=over.path;record.savedOverId=over.id;count++;}
   index.savedOverMarked=true;return count;
  });
 }
 async purgeDraft(id) {
  if(!validId(id))throw Error('Invalid Notepad identity.');
  // Commit a content-free tombstone before removing files so a late autosave cannot resurrect the draft.
  const cleanup=await this.transaction(index=>{
   const record=index.records[id];
   if(record?.path)throw Error('Use Move to Trash for a saved Notepad.');
   if(record?.deleted&&record.deleted!==PERMANENT)throw Error('This draft is no longer available.');
   index.records[id]={id,path:null,deleted:PERMANENT,purge:record?.purge||notePurge(record,this.recoveryRoot)};
   return index.records[id].purge;
  });
  await this.purgeNoteFiles(id,cleanup);
  await this.transaction(index=>{const record=index.records[id];if(record?.deleted===PERMANENT)delete record.purge;});
  return true;
 }
 async purgeNoteFiles(id,{roots,versions}) {
  if(!validId(id))throw Error('Invalid Notepad identity.');
  for(const root of roots)for(const ext of ['.wm','.json'])await fs.rm(path.join(root,id+ext),{force:true});
  for(const version of versions){
   if(!validId(version.id))continue;
   const ext=version.storage==='snapshot-v1'?'.snapshot.json':'.wm';
   await fs.rm(path.join(this.root,'versions',version.id+ext),{force:true});
  }
 }
 async version(doc, label='Saved') {
  if(!doc.id||this.keptSealed(doc))return;const captured={...doc,assets:{...(doc.assets||{})},meta:structuredClone(doc.meta||{})};let canonical;
  const made=await this.queueVersion(doc.id,label,async options=>{canonical ||=await require('../archive/markdown-files.cjs').storable(captured);return archiveCodec.publishVersion(canonical,options);});
  if(captured.recoveryId){const record=made||(await this.readIndex()).records[doc.id];if(record&&!record.sealed&&record.deleted!==PERMANENT)this.inHistory.add(captured.recoveryId);}return made;
 }
 async versionFromFile(file,doc,expectedRevision,label='Before save') {
  if(!doc?.id||seal.isProtected(file))return;
  const noteId=doc.id,titleFallback=doc.title||'',expected=structuredClone(expectedRevision);
  const publish=/\.(md|markdown)$/i.test(file)?'publishMarkdownVersionFromFile':'publishVersionFromFile';
  return this.queueVersion(noteId,label,options=>archiveCodec[publish](file,{...options,noteId,titleFallback,expectedRevision:expected}));
 }
 // A version made for a save that did not happen.
 async dropVersion(noteId,id) {
  const dropped=await this.transaction(index=>{const record=index.records[noteId],left=record?.versions?.filter(version=>version.id!==id);if(!left||left.length===record.versions.length)return false;if(left.length)record.versions=left;else delete record.versions;return true;});
  if(dropped)await fs.rm(require('./snapshot-store.cjs').manifestFile(this.root,id),{force:true});
 }
 async queueVersion(noteId,label,publishVersion) {
  // Keep calls for one note ordered, without holding the whole-library lock during hashing and asset I/O.
  const run=async()=>{
   const record=(await this.readIndex()).records[noteId];if(!record||record.deleted===PERMANENT||record.sealed)return;const last=(record.versions||[]).at(-1);
   if(last?.storage==='snapshot-v1'&&last.objectCount&&this.snapshotObjects.size===0){
    // This is an optimization hint only; publication still validates objects before committing a reference.
    try{const info=await archiveCodec.readSnapshot(this.root,last.id,{referencesOnly:true});for(const hash of info.knownHashes){this.snapshotObjects.set(hash,null);while(this.snapshotObjects.size>2048)this.snapshotObjects.delete(this.snapshotObjects.keys().next().value);}}catch{}
   }
   let id;
   // A picture that is here already can go while this is at work (dropObjects, in any process): then once more, under a new id.
   const publish=async options=>{for(let tries=3;;tries--){id=randomUUID();try{return await publishVersion({root:this.root,id,knownHashes:[...this.snapshotObjects.keys()],...options});}catch(error){if(!tries||!/^(ENOENT|SNAPSHOT_OBJECT_MISSING)$/.test(error.code||''))throw error;this.snapshotObjects.clear();}}};
   let prepared=await publish({previousHash:last?.hash||null,existingVersionId:last?.storage==='snapshot-v1'?last.id:undefined}),verifiedLegacyID=null;
   if(prepared.unchanged&&prepared.legacyHash&&!last?.storage){
    let sameMetadata=false;try{const old=await archiveCodec.decode(await fs.readFile(path.join(this.root,'versions',last.id+'.wm')),{files:false}),current=prepared.documentMetadata;sameMetadata=(old.title||'')===current.title&&(old.id??null)===(current.id??null)&&(old.created??null)===(current.created??null);}catch{}
    if(sameMetadata)verifiedLegacyID=last.id;else prepared=await publish({});
   }
   const matches=entry=>entry&&(entry.hash===prepared.contentHash||(verifiedLegacyID===entry.id&&prepared.legacyHash&&entry.hash===prepared.legacyHash));
   if(prepared.unchanged){
    const needed=await this.transaction(index=>{const current=index.records[noteId];return !!current&&current.deleted!==PERMANENT&&!matches((current.versions||[]).at(-1));});
    if(!needed)return;const legacyHash=prepared.legacyHash;prepared=await publish({});prepared.legacyHash=legacyHash;
   }
   for(const hash of prepared.objectHashes){this.snapshotObjects.set(hash,null);while(this.snapshotObjects.size>2048)this.snapshotObjects.delete(this.snapshotObjects.keys().next().value);}
   let installed;
   for(let tries=3;;tries--){
    installed=await this.transaction(async index=>{const r=index.records[noteId];if(!r)return;if(r.deleted===PERMANENT)return false;const history=r.versions||[];if(matches(history.at(-1)))return;if(!await this.hasObjects(prepared.objectHashes))return null;const created=new Date().toISOString();r.versions=history.concat({id,created,label,hash:prepared.contentHash,storage:'snapshot-v1',objectCount:prepared.objectCount});return id;});
    if(installed!==null)break;
    await fs.rm(require('./snapshot-store.cjs').manifestFile(this.root,id),{force:true});if(!tries)throw Error('The pictures of this version could not be kept.');
    const legacyHash=prepared.legacyHash;this.snapshotObjects.clear();prepared=await publish({});prepared.legacyHash=legacyHash;
   }
   if(installed===false)await fs.rm(require('./snapshot-store.cjs').manifestFile(this.root,id),{force:true});
   return installed||undefined;
  };
  const next=(this.versionPending.get(noteId)||Promise.resolve()).catch(()=>{}).then(run);this.versionPending.set(noteId,next);
  try{return await next;}finally{if(this.versionPending.get(noteId)===next)this.versionPending.delete(noteId);}
 }
 async versions(id) { return (await this.readIndex()).records[id]?.versions || []; }
 // A version of a .md comes back as its file had it (`mode`). One from before it was saved as Markdown (WHOLE_VERSION) is a whole Notepad.
 async versionDoc(id, version) {
  const record=(await this.readIndex()).records[id],entry=(record?.versions||[]).find(v=>v.id===version),doc=await this.storedVersion(entry,version),files=require('../archive/markdown-files.cjs');
  // `restoredVersion`: a picture it shows that was deleted since comes back with it (markdown-files.cjs prepareMode).
  if(doc.meta?.markdown)return {...files.restored(doc),restoredVersion:true};
  const file=record.path||record.from;return file&&files.markdown(file)&&entry.label!==WHOLE_VERSION?{...await files.restoredOlder(doc,file,{lifted:entry.label==='Before save'}),restoredVersion:true}:doc;
 }
 async storedVersion(entry,version) {if(!entry)throw Error('This version is unavailable.');if(entry.storage==='snapshot-v1')return archiveCodec.readSnapshot(this.root,version);if(entry.storage)throw Error('This version format is not supported.');if(!/^[\w-]{1,80}$/.test(version))throw Error('Invalid version identity.');const {files,kind,...doc}=await archiveCodec.decode(await fs.readFile(path.join(this.root,'versions',version+'.wm')),{files:false});return doc;}
 async indexText(id, values, {valid}={}) { return this.transaction(index=>{const r=index.records[id];if(!r||r.deleted||r.sealed)return false;r.imageText=Object.values(values).map(x=>x.text || '').join('\n');r.ocr=values;return true;},{valid}); }
 async ocrCache(id) { return (await this.readIndex()).records[id]?.ocr || {}; }
 async removeRecovery(id) { if(!validId(id))return;for(const ext of ['.wm','.json'])await fs.rm(path.join(this.recoveryRoot,id+ext),{force:true}); }
 // ----- what the library keeps of a file that gets a password -----
 // `run` puts a password on `file`. A small file says before it that this is under way, and after it that it is done, without waiting for the library, which
 // can be held for longer than NoteMind runs: whatever becomes of the file, the records it names are of a protected one until they are sealed. It names them
 // by id alone, not by path: another file can have that later. `salt`: of the password, which tells the file from another protected one. Where no mark can be
 // written it is done when the file is listed or opened (register).
 async whileSealing(file,run,salt) {
  const mark=await this.mark(file,salt).catch(()=>null);let done=false;
  try{const result=await run();done=true;return result;}
  finally{
   // After an error the file may have been replaced all the same. Where that cannot be told the mark says nothing, and the file is looked at again.
   if(mark)try{if(done||await seal.sealedId(file,{sure:true})===salt)await atomic(mark.file,JSON.stringify({ids:mark.ids,sealed:true}));else await fs.rm(mark.file,{force:true});}catch{}
  }
 }
 async mark(file,salt) {
  const key=keyPath(file);let records;
  for(let tries=5;;tries--)try{records=Object.values((await this.readIndex()).records);break;}catch(error){if(!tries||!held(error))throw error;await new Promise(resolve=>setTimeout(resolve,50));}
  const own=records.filter(record=>record.path&&!record.deleted&&!record.replaced&&(!record.sealed||record.versions)&&keyPath(seal.containerOf(record.path))===key),earlier=await this.earlierDrafts(records,own);
  const ids=[...own,...records.filter(record=>savedInto(record,own)||earlier.get(record.id)?.has)].map(({id})=>id);
  if(!ids.length)return null;
  const at=path.join(this.root,'sealing',randomUUID()+'.json');await atomic(at,JSON.stringify({ids,sealed:false,salt,owner:require('../archive/lock-owner.cjs').ownerRecord()}));return {file:at,ids};
 }
 // Drafts that an earlier version saved over the file of one of these records, without writing down which record that was: id -> {text, has, error}. `has`: the
 // words are in the file, by the text of its record or by a version of it, or a mark says so (`named`). `error`: that cannot be told just now.
 async earlierDrafts(records,own,named=new Set()) {
  const found=new Map();
  for(const draft of records)if(!draft.path&&!draft.deleted&&draft.savedOver&&!draft.savedOverId){
   const at=keyPath(draft.savedOver),over=own.filter(record=>keyPath(record.path)===at),entry={text:draft.text,has:named.has(draft.id)||over.some(record=>!record.sealed&&sameWords(record.text,draft.text)),error:null};if(!over.length)continue;
   for(const version of entry.has?[]:over.flatMap(record=>record.versions||[]).reverse())if(validId(version.id))try{
    const text=version.storage==='snapshot-v1'?JSON.parse(await fs.readFile(require('./snapshot-store.cjs').manifestFile(this.root,version.id),'utf8')).document.text:(await this.storedVersion(version,version.id)).text;
    if(sameWords(text,draft.text)){entry.has=true;break;}
   }catch(error){if(held(error))entry.error=error;}
   found.set(draft.id,entry);
  }
  return found;
 }
 // [{file, ids, sealed, salt, live}]. `live`: the password is being set now. One that cannot be read just now is an error, not nothing.
 async marks() {
  const folder=path.join(this.root,'sealing'),found=[];
  for(const name of await fs.readdir(folder).catch(error=>{if(error.code==='ENOENT')return [];throw error;}))if(/^[0-9a-f-]{36}\.json$/.test(name))try{
   const file=path.join(folder,name),{ids,sealed,salt,owner}=JSON.parse(await fs.readFile(file,'utf8'));
   found.push({file,ids:new Set(ids),sealed:sealed===true,salt,live:sealed!==true&&!!owner&&require('../archive/lock-owner.cjs').ownerRunning(owner,(await fs.stat(file)).mtimeMs)});
  }catch(error){if(error.code!=='ENOENT'&&!(error instanceof SyntaxError||error instanceof TypeError))throw error;}
  return found;
 }
 // Whether something is left here of the text of a protected file, wherever that is now. Its record says so once it is sealed, a mark until then.
 leftOf(record,marks) {return record.sealed?!!record.versions:marks.some(mark=>mark.sealed&&mark.ids.has(record.id));}
 // The marks whose records are all sealed or gone have done their work. A draft that was saved over another file since is not waited for.
 async settleMarks() {
  // What is left of one that NoteMind was killed while writing.
  const folder=path.join(this.root,'sealing');for(const name of await fs.readdir(folder).catch(()=>[]))if(name.endsWith('.tmp')){const at=path.join(folder,name),stat=await fs.stat(at).catch(()=>null);if(stat&&Date.now()-stat.mtimeMs>=this.leftAfterMs)await fs.rm(at,{force:true});}
  const marks=await this.marks();if(!marks.length)return;
  const {index:{records},encoded}=await this.readIndexState(),waits=(record,{ids})=>!!record&&(record.path?!record.sealed:!record.deleted&&!!record.savedOver&&(!record.savedOverId||ids.has(record.savedOverId)));if(!encoded)return;
  for(const mark of marks)if(!mark.live&&![...mark.ids].some(id=>waits(records[id],mark)))await fs.rm(mark.file,{force:true});
 }
 // The file has no password (any more): what the library keeps of it stays, and is not taken for that of a protected one later.
 async unmark(file) {
  const container=file&&seal.containerOf(file),marks=container&&/\.(nm|wm|nmpr)$/i.test(container)?(await this.marks()).filter(mark=>mark.sealed):[];if(!marks.length||!this.readsPlain(container))return;
  const key=keyPath(container),{records}=await this.readIndex(),own=Object.values(records).filter(record=>record.path&&!record.deleted&&!record.replaced&&keyPath(seal.containerOf(record.path))===key);
  for(const mark of marks)if(own.some(({id})=>mark.ids.has(id)))await fs.rm(mark.file,{force:true});
 }
 // A file that has just been protected: everything the library kept of what is inside it goes (recovery drafts, version history
 // and the pictures only that history held). `file` is the .nm or .nmpr. The record names its versions until their files are deleted, so
 // that a call after one that failed or never ended (protect.cjs, register) goes on with them. Resolves to the titles of the unsaved Notepads
 // that text from a recovery copy became, because its file does not have it.
 // A draft that an earlier version saved over the file, and whose words neither the file's record nor its history has, is listed like any other from now on and
 // is among those titles.
 // `still`: for a clean-up at another time than when the password was set. The file has to have its password yet when the library is free, and only records go
 // that are sealed or that a mark names: another file can have had the place before. With nothing to do null is returned. `deleted`: the entry in Recently
 // Deleted that has the file. `draft`: one that was saved over the file just now.
 async seal(file,{still=null,deleted=null,draft=null}={}) {
  const salt=still&&await seal.sealedId(still,{sure:true}),marks=await this.marks(),tied=record=>!still||record.sealed||marks.some(mark=>mark.ids.has(record.id)&&(mark.sealed||mark.salt===salt));if(still&&!salt)return null;
  const key=keyPath(file),inside=record=>record.path&&tied(record)&&(deleted?record.deleted===deleted:!record.deleted&&!record.replaced)&&keyPath(seal.containerOf(record.path))===key;
  const before=Object.values((await this.readIndex()).records),listed=before.filter(inside),noted=new Set(marks.filter(mark=>listed.some(({id})=>mark.ids.has(id))).flatMap(mark=>[...mark.ids])),freed=[];let failed=null,open=new Set();
  // Drafts that were saved over the file hold the same words. One in a tab stays, and all do while that cannot be told.
  if(before.some(record=>record.savedOver&&!record.deleted))try{open=await this.openTabs(await this.copyFolders(null,{sure:true}),{sure:true});}catch(error){failed=error;open=null;}
  const earlier=await this.earlierDrafts(before,listed,noted);for(const {error} of earlier.values())failed||=error;
  const gone=await this.transaction(async index=>{
   if(still&&await seal.sealedId(still,{sure:true})!==salt)return null;
   const found=[],drafts=[],records=Object.values(index.records),own=records.filter(inside);if(still&&!own.length)return null;
   const old=record=>{const entry=!record.savedOverId&&earlier.get(record.id);return entry&&entry.text===record.text?entry:null;};
   // They are withdrawn here and go with those that were deleted for good (finishDeletedPurges). A draft whose deletion never ended goes along.
   for(const record of records)if(!record.path&&(record.deleted?record.deleted===PERMANENT&&record.purge:record.savedOver&&(record.id===draft||open&&!open.has(record.id)&&(savedInto(record,own)||old(record)?.has))))drafts.push(this.withdraw(index,record));
   for(const record of records)if(open&&!open.has(record.id)&&record.savedOver&&!record.deleted&&index.records[record.id]===record){const entry=old(record);if(entry&&!entry.has&&!entry.error){delete record.savedOver;freed.push(record.id);}}
   if(drafts.length)(index.deletedPurges||=[]).push({id:randomUUID(),notes:drafts});
   for(const record of own){
    const versions=record.versions||[],noPictures=!!record.sealed&&(!record.versions||!!record.noPictures);found.push({id:record.id,path:record.path,versions,noPictures});
    index.records[record.id]={id:record.id,path:record.path,title:path.basename(file,path.extname(file)),text:'',meta:metadata({pinned:record.meta?.pinned}),created:record.created,modified:record.modified,attachments:[],sealed:true,versions,...(noPictures?{noPictures}:{}),...(record.deleted?{deleted:record.deleted,...(record.replaced?{replaced:true}:{})}:{})};
   }
   return found;
  });
  if(!gone)return null;
  if(marks.length)await this.settleMarks().catch(()=>{});   // the records say it from here on
  const dropped=new Set(),removed=new Set(),waiting=new Set();let noPictures=true;
  // The small copies of its pictures (protect.cjs). Once is enough, however often the rest is tried.
  if(gone.some(item=>!item.noPictures))await this.dropPictures?.().catch(error=>{failed||=error;noPictures=false;});
  for(const {versions} of gone)for(const version of versions)for(const hash of await this.references(version))dropped.add(hash);
  for(const item of gone)try{if(!await this.clearCopies(item,freed))waiting.add(item.id);}catch(error){failed||=error;waiting.add(item.id);}
  let named=false;await this.dropObjects(dropped).catch(error=>{failed||=error;named=true;});
  // The files that name those objects go last, one by one: another program may hold one of them for a moment.
  if(!named)for(const {versions} of gone)for(const version of versions){
   if(validId(version.id))try{await fs.rm(path.join(this.root,'versions',version.id+(version.storage==='snapshot-v1'?'.snapshot.json':'.wm')),{force:true});}catch(error){failed||=error;continue;}
   removed.add(version.id);
  }
  try{await this.dropLeftCopies(file,gone.map(({id})=>id));}catch(error){failed||=error;for(const {id} of gone)waiting.add(id);}
  this.snapshotObjects.clear();
  // `versions` stays, also when it is empty, while something of the text is still here: the next call goes on with it.
  if(gone.length)await this.transaction(index=>{for(const {id} of gone){const record=index.records[id];if(!record?.sealed||!record.versions)continue;const left=record.versions.filter(version=>!removed.has(version.id));if(noPictures)record.noPictures=true;if(left.length||waiting.has(id)||!noPictures)record.versions=left;else{delete record.versions;delete record.noPictures;}}});
  const titles=async()=>{const {records}=await this.readIndex();return freed.map(id=>records[id]?.title||'Untitled');};
  if(failed)throw Object.assign(failed,{freed:freed.length?await titles().catch(()=>[]):[]});
  return titles();
 }
 // A draft goes for good; its files with what is returned for `deletedPurges`.
 withdraw(index,record) {index.records[record.id]={id:record.id,path:null,deleted:PERMANENT};return {id:record.id,...(record.purge||notePurge(record,this.recoveryRoot)),secret:true};}
 // Drafts that were saved over a protected file that is gone (or whose record is), by the mark that names both. One in a tab stays, and all do while that
 // cannot be told. One of which an earlier version did not write down the record is listed like any other instead.
 async dropDrafts(drafts) {
  const open=drafts.length?await this.openTabs(await this.copyFolders(null,{sure:true}),{sure:true}):null;if(!open)return;
  await this.transaction(index=>{
   const notes=[];
   for(const {id,over} of drafts){const record=index.records[id];if(!record||record.path||record.deleted||!record.savedOver||record.savedOverId!==over||open.has(id))continue;if(over)notes.push(this.withdraw(index,record));else delete record.savedOver;}
   if(notes.length)(index.deletedPurges||=[]).push({id:randomUUID(),notes});
  });
 }
 // What is still here in the clear of files that have a password by now: the library was held when it was set and NoteMind ended before the next try
 // (protect.cjs). Only of records that are sealed already or that a mark names: that a protected file is at the path of any other does not say that the record
 // is of that file. It keeps all it has until the file is listed or opened (register). A file at its place, or in Recently Deleted, is asked itself; of each only
 // the first bytes are read. One that is away, or only in the cloud, says nothing. `marked`: only what a password was just set for.
 // `keep(file)` spares files that are open right now. Resolves to {sealed, freed, error}: how many files were sealed, the titles of the unsaved Notepads that came of it, and why another pass is needed, if it is.
 async sealLeftovers({stopped=()=>false,marked=false,keep=()=>false}={}) {
  const result={sealed:0,freed:[],error:null},failed=error=>{result.error||=error;};
  if((await this.readIndexState()).encoded===null)return result;   // no library, or none just now
  if(!marked)await this.markSavedOver();   // it goes by the text of the records that are sealed here
  const {records,deleted}=await this.readIndex(),marks=await this.marks(),left=new Map(),leaving=new Set((await this.leaving?.()||[]).map(file=>pathText(file)));
  for(const record of Object.values(records)){
   // A mark says nothing of a draft that was saved over another file since.
   const named=marks.filter(mark=>mark.ids.has(record.id)&&(record.path||!record.savedOverId||mark.ids.has(record.savedOverId))),over=!record.path&&!record.deleted&&record.savedOver&&(named.length||!marked&&records[record.savedOverId]?.sealed&&!records[record.savedOverId].deleted);
   const item=record.path&&record.deleted&&deleted.find(item=>item.id===record.deleted&&item.saved&&item.path),secret=!!record.path&&(!!named.length||this.leftOf(record,marks));
   if(!(record.path?secret&&(item||!record.deleted&&!record.replaced):over))continue;
   const container=seal.containerOf(record.path||record.savedOver),at=item?mover(item.path,item.saved)(container):container;
   if(!at||!path.isAbsolute(container)||!/\.(nm|wm|nmpr)$/i.test(container))continue;
   const key=(item?item.id+'|':'')+pathText(container),entry=left.get(key)||{file:container,at,deleted:item?.id,marks:new Set(),notes:[],drafts:[]};left.set(key,entry);
   for(const mark of named)if(record.path||record.savedOverId)entry.marks.add(mark);if(!item&&record.path&&this.leftOf(record,marks))entry.notes.push({id:record.id,path:record.path});
   if(over&&named.some(mark=>mark.sealed))entry.drafts.push({id:record.id,over:record.savedOverId});
  }
  // A drive is asked once: each file on a share that is away could take the system a long time.
  const {volumeOf,fileProbe}=require('./file-presence.cjs'),volumes=new Map(),probe=fileProbe({documents:this.documentsFolder?.()}),gone=[],over=[];
  const there=file=>{const volume=volumeOf(file);if(volume&&!volumes.has(volume))volumes.set(volume,fs.stat(volume).then(()=>true,()=>false));return !volume||volumes.get(volume);};
  for(const {file,at,deleted,marks,notes,drafts} of left.values()){
   if(stopped())return result;
   // A project on its way to another name is sealed there, when its records have followed (projects.cjs).
   if(leaving.has(pathText(file))){failed(Error('A project is still on its way to another name.'));continue;}
   try{
    if(!await there(at))continue;
    const sealed=await sureSealed(at);if(stopped())return result;
    if(sealed){const titles=await this.seal(file,{still:at,deleted});if(titles){result.freed.push(...titles);result.sealed++;}over.push(...drafts);}
    else if(sealed===false){for(const mark of marks)if(!mark.live)await fs.rm(mark.file,{force:true});}   // the password was never set, or is off again
    else if((notes.length||drafts.length)&&!keep(file)&&await probe(file)==='gone'){gone.push(...notes);over.push(...drafts);}
   }
   catch(error){
    failed(error);result.freed.push(...error.freed||[]);
    if(error.code==='NOTEMIND_LOCK_BUSY'||/library is busy/.test(error.message))return result;   // the next ones would wait as long, and what the windows save waits behind them
   }
  }
  for(const next of [()=>this.dropRecords(gone,{spareOpen:true,marks}),()=>this.dropDrafts(over),async()=>this.finishDeletedPurges((await this.readIndex()).deletedPurges||[]),()=>marked||this.dropIndexCopies(),()=>this.settleMarks()]){if(stopped())break;try{await next();}catch(error){failed(error);}}
  return result;
 }
 // Copies of the index that never took its place: NoteMind was killed between writing one and putting it there. Only a holder of the library writes one.
 async indexCopies() {return (await fs.readdir(this.root).catch(()=>[])).filter(name=>/^index\.json\.[0-9a-f-]{36}\.tmp$/.test(name));}
 // They have the words of every note, and go while the index is there. One that alone names versions that are still here stays: the index was lost and begun again.
 async dropIndexCopies() {
  if(!(await this.indexCopies()).length)return;
  await this.transaction(async index=>{
   if(!await fs.stat(path.join(this.root,'index.json')).catch(()=>null))return;
   const ids=text=>new Set([...text.matchAll(/"id"\s*:\s*"([\w-]{1,80})"/g)].map(([,id])=>id)),known=ids(JSON.stringify(index)),versions=new Set((await fs.readdir(path.join(this.root,'versions')).catch(error=>{if(error.code==='ENOENT')return [];throw error;})).map(name=>name.replace(/(\.snapshot\.json|\.wm)$/,'')));
   for(const name of await this.indexCopies()){const file=path.join(this.root,name);if(![...ids(await fs.readFile(file,'utf8'))].some(id=>versions.has(id)&&!known.has(id)))await fs.rm(file,{force:true});}
  });
 }
 // The picture files a version names. Only one that is gone or damaged names none. Any other that cannot be read is an error: another note may still need them.
 async references(version) {
  if(version.storage!=='snapshot-v1'||version.objectCount===0||!validId(version.id))return [];
  try{return (await archiveCodec.readSnapshot(this.root,version.id,{referencesOnly:true})).knownHashes;}
  catch(error){if(error.code==='ENOENT'||!error.code&&(error.name==='SyntaxError'||/^(?:Invalid version (?:snapshot|asset reference)|Version (?:snapshot|metadata) is )/.test(error.message)))return [];throw error;}
 }
 // Version objects are shared by content: of these, only those no remaining version refers to are removed. That is told and done while the library is held,
 // so a version is listed either before, and counts, or after, and then its pictures are looked at again (queueVersion). Most is read before that.
 async dropObjects(hashes) {
  if(!hashes.size)return;let failed=null;const seen=new Set();
  const spare=async records=>{for(const record of Object.values(records))if(!record.sealed)for(const version of record.versions||record.purge?.versions||[])if(!seen.has(version.id)){for(const hash of await this.references(version))hashes.delete(hash);seen.add(version.id);}};
  const {index,encoded}=await this.readIndexState();if(encoded===null)throw Error('The Notepad library index is not there.');
  await spare(index.records);if(!hashes.size)return;
  await this.transaction(async({records})=>{await spare(records);for(const hash of hashes)if(/^[a-f0-9]{64}$/.test(hash))await fs.rm(require('./snapshot-store.cjs').objectFile(this.root,hash),{force:true}).catch(error=>{failed||=error;});});
  this.snapshotObjects.clear();if(failed)throw failed;
 }
 async hasObjects(hashes) {
  for(let at=0;at<hashes.length;at+=64)if((await Promise.all(hashes.slice(at,at+64).map(hash=>fs.lstat(require('./snapshot-store.cjs').objectFile(this.root,hash)).then(()=>true,error=>error.code!=='ENOENT')))).includes(false))return false;
  return true;
 }
 async captureDeleted(source) { const id=randomUUID(),saved=path.join(this.root,'deleted',id);await fs.mkdir(path.dirname(saved),{recursive:true});const files=require('../archive/markdown-files.cjs');await files.capture(source,saved);try{await files.keepPictures(source,saved);}catch(error){await fs.rm(saved,{recursive:true,force:true}).catch(()=>{});await fs.rm(saved+'.notemind',{recursive:true,force:true}).catch(()=>{});throw error;}return {id,path:source,name:path.basename(source),deletedAt:new Date().toISOString(),saved}; }
 async finishDeleted(item) {return this.transaction(index=>{index.deleted.push(item);for(const r of Object.values(index.records))if(!r.deleted&&r.path&&(keyPath(r.path)===keyPath(item.path)||keyPath(r.path).startsWith(keyPath(item.path)+path.sep)))r.deleted=item.id;});}
 async deleted() {return (await this.readIndex()).deleted.map(({saved,...r})=>r);}
 // The Markdown files among them, each with its copy here. A move asks for them before it takes a pictures folder away.
 async deletedMarkdown() {return (await this.readIndex()).deleted.filter(item=>/\.(md|markdown)$/i.test(item.path||'')).map(item=>({path:item.beside||item.path,saved:item.saved}));}
 async deletedForSync() {
  const index=await this.readIndex();
  return [...index.deleted,...(index.clearedDeletions||[])].filter(item=>item.path).map(({path,deletedAt})=>({path,deletedAt}));
 }
 async deletedPaths() {
  const paths=[...new Set((await this.deletedForSync()).map(item=>item.path))];
  // Copies can reuse a deleted name while its ancestor still has a recovery marker.
  const missing=await Promise.all(paths.map(file=>fs.lstat(file).then(()=>false,error=>error.code==='ENOENT'||error.code==='ENOTDIR')));
  return paths.filter((_,index)=>missing[index]);
 }
 async clearDeleted(id,onRetired) {
  if(id!==undefined&&!validId(id))throw Error('Invalid deleted item identity.');
  return this.retireDeleted(item=>id===undefined||item.id===id,{onRetired});
 }
 async replaceDeletedAtPath(file,onRetired) {
  const replacement=keyPath(file);await this.takeName(file);
  return this.retireDeleted(item=>item.path&&keyPath(item.path)===replacement,{replacement,onRetired});
 }
 async retireDeleted(select,{replacement,onRetired}) {
  const marks=await this.marks().catch(()=>[]);
  // Withdraw recoveries and suppress old note IDs before touching their files.
  const {ids,purges}=await this.transaction(index=>{
   const items=index.deleted.filter(select);
   if(items.some(item=>!validId(item.id)))throw Error('Invalid deleted item identity.');
   const retired=new Map(items.map(item=>[item.id,{id:item.id,notes:[]}]));
   const byId=new Map(items.map(item=>[item.id,item]));
   for(const [id,record] of Object.entries(index.records)){
    const item=byId.get(record.deleted);
    if(item){
     if(!validId(id))throw Error('Invalid Notepad identity.');
     retired.get(item.id).notes.push({id,...notePurge(record,this.recoveryRoot,item.recoveryRoot),...(this.leftOf(record,marks)?{secret:true}:{})});
     index.records[id]={id,path:null,deleted:PERMANENT};
    }else if(replacement&&record.deleted&&record.path&&keyPath(record.path)===replacement){
     // A different copy can occupy one path while a whole deleted folder still has its recovery.
     record.replaced=true;
    }
   }
   for(const item of items)if(item.kind==='draft'&&!index.records[item.noteId]){
    if(!validId(item.noteId))throw Error('Invalid Notepad identity.');
    retired.get(item.id).notes.push({id:item.noteId,...notePurge(null,this.recoveryRoot,item.recoveryRoot)});
    index.records[item.noteId]={id:item.noteId,path:null,deleted:PERMANENT};
   }
   const markers=new Map((index.clearedDeletions||[]).map(item=>[keyPath(item.path),item]));
   if(replacement)markers.delete(replacement);
   else for(const {path:file,deletedAt} of items)if(file){
    const key=keyPath(file),previous=markers.get(key);
    if(!previous||previous.deletedAt<deletedAt)markers.set(key,{path:file,deletedAt});
   }
   if(markers.size)index.clearedDeletions=[...markers.values()];else delete index.clearedDeletions;
   index.deleted=index.deleted.filter(item=>!retired.has(item.id));
   const purges=[...(index.deletedPurges||[]),...retired.values()];
   if(purges.length)index.deletedPurges=purges;
   return {ids:[...retired.keys()],purges};
  });
  const results=await Promise.allSettled([Promise.resolve().then(()=>onRetired?.(ids)),this.finishDeletedPurges(purges)]);
  const errors=results.filter(result=>result.status==='rejected').map(result=>result.reason);
  if(errors.length){
   const error=errors.length===1?errors[0]:new AggregateError(errors,'Deleted Notepad cleanup could not finish.');
   error.notemindRecoveryRetired=true;
   throw error;
  }
  return ids;
 }
 // `secret`: of a protected file, so the pictures only its versions had go too, first, while the versions still name them. `cleanRoots`: only clean copies there
 // (dropCleanCopies). They are not in `roots`, where 3.10.0 and before delete every copy without looking. What cannot be finished stays listed for the next time.
 async finishDeletedPurges(purges) {
  if(!purges.length)return;
  const completed=new Set(),begun=new Set();let failed=null;
  if(purges.some(({notes})=>notes.some(note=>note.secret&&!note.noPictures)))await this.dropPictures?.().catch(error=>{failed=error;});
  const noPictures=!failed;
  for(const {id,notes} of purges)try{
   if(!validId(id))throw Error('Invalid deleted item identity.');
   const saved=path.join(this.root,'deleted',id),hashes=new Set();let done=true;
   for(const note of notes)if(note.secret){done&&=noPictures;for(const version of note.versions)for(const hash of await this.references(version))hashes.add(hash);}
   await this.dropObjects(hashes);
   await fs.rm(saved,{recursive:true,force:true});
   await fs.rm(saved+'.notemind',{recursive:true,force:true});
   for(const note of notes){await this.purgeNoteFiles(note.id,note);if(!await this.dropCleanCopies(note.id,note.cleanRoots||[]))done=false;}
   (done?completed:begun).add(id);
  }catch(error){failed||=error;}
  if(completed.size||begun.size)await this.transaction(index=>{
   const pending=(index.deletedPurges||[]).filter(item=>!completed.has(item.id));
   for(const item of pending)if(begun.has(item.id))item.notes=item.notes.map(note=>note.secret?{...note,versions:[],...(noPictures?{noPictures}:{})}:note);
   if(pending.length)index.deletedPurges=pending;else delete index.deletedPurges;
  });
  if(failed)throw failed;
 }
 // The recovery copies of a protected note whose record is gone. One with unsaved words, or that cannot be read, stays, and so do those of a note that is
 // listed again. Resolves to false while a tab has the note, which goes on with its copy, or that cannot be told.
 async dropCleanCopies(id,roots) {
  if(!roots.length||!validId(id))return true;
  return this.transaction(async index=>{
   if(index.records[id])return true;
   const open=await this.openTabs([...await this.copyFolders(null,{sure:true}),...roots],{sure:true});if(!open||open.has(id))return false;
   for(const root of roots){
    const copy=path.join(root,id);let state;try{state=await this.copyState(copy);}catch(error){if(held(error))throw error;continue;}
    if(!state||state.dirty===false)for(const ext of ['.wm','.json'])await fs.rm(copy+ext,{force:true}).catch(error=>{if(error.code!=='ENOTDIR')throw error;});
   }
   return true;
  });
 }
 // The ids of a note, or of a project and its notes, as the file itself has them.
 async idsIn(file) {
  const zip=require('../archive/nm-zip.cjs'),archive=await zip.openArchive(file);
  try{return [JSON.parse((await zip.readEntry(archive,archive.byName.get(archive.profile==='project'?'project.json':'manifest.json'))).toString('utf8')).id,...new Set(archive.entries.map(entry=>zip.noteOf(entry.name)))].filter(Boolean);}finally{await archive.close();}
 }
 // Up to 3.5.0 the copy of a deleted note stayed after it was restored. No entry names it, so nothing can show or restore it, and it would keep the
 // words of a note that has a password now in the clear. A copy that is not an hour old may belong to a delete another window has not written down yet.
 async dropLeftCopies(file,known) {
  const index=await this.readIndex(),root=path.join(this.root,'deleted');await this.finishDeletedPurges(index.deletedPurges||[]);
  const named=new Set(index.deleted.flatMap(item=>[item.id,path.basename(item.saved||'')])),names=await fs.readdir(root).catch(error=>{if(error.code==='ENOENT')return [];throw error;});
  const ids=async at=>this.idsIn(at).catch(error=>{if(held(error))throw error;return [];}),own=new Set([...known,...seal.coverOf(file)?await ids(file):[]]);
  for(const name of names)if(/^[0-9a-f-]{36}$/i.test(name)&&!named.has(name)){
   const at=path.join(root,name),stat=await fs.stat(at).catch(()=>null);if(!stat||Date.now()-Math.max(stat.birthtimeMs,stat.ctimeMs,stat.mtimeMs)<this.leftAfterMs)continue;
   for(const copy of stat.isDirectory()?(await fs.readdir(at,{recursive:true})).filter(inside=>/\.(nm|wm|nmpr)$/i.test(inside)).map(inside=>path.join(at,inside)):[at]){
    if(!(await ids(copy)).some(id=>own.has(id)))continue;
    await fs.rm(copy,{force:true});if(copy===at)await fs.rm(at+'.notemind',{recursive:true,force:true});
    else if(own.has(path.basename(copy,'.wm')))await fs.rm(copy.slice(0,-3)+'.json',{force:true});   // a draft and its state
   }
  }
 }
 // `length`: the size of a Markdown file whose links had to change (markdown-files.cjs restore).
 // All of the item has to be at `target`, each file with its full size, before its entry goes and its copy with it.
 async restoredWhole({saved,name},target,length) {
  const size=file=>fs.stat(file).then(stat=>stat.size,()=>-1),files=(await fs.stat(saved)).isDirectory()?await fs.readdir(saved,{recursive:true}):[''];
  for(const file of files)if((await fs.lstat(path.join(saved,file))).isFile()&&await size(path.join(target,file))!==(length??await size(path.join(saved,file))))throw Error('"'+(name||'Untitled')+'" could not be restored completely. It is still in Recently Deleted.');
 }
 // The library's own copy goes once the item is back and the index says so: it is in the clear, also when the file gets a password later. It is queued
 // in that same write, so one that is in use now goes the next time (finishDeletedPurges).
 async restoreDeleted(id, alternate) {
  let queued=false;const restored=await this.transaction(async index=>{
   queued=false;const item=index.deleted.find(x=>x.id===id),back=await this.restoreItem(index,id,alternate);
   if(validId(id)&&!index.deleted.some(other=>other.saved&&keyPath(other.saved)===keyPath(item.saved))){(index.deletedPurges||=[]).push({id,notes:[]});queued=true;}
   return back;
  });
  if(queued)await this.finishDeletedPurges([{id,notes:[]}]).catch(()=>{});
  return restored;
 }
 async restoreItem(index, id, alternate) {
  const item=index.deleted.find(x=>x.id===id);if(!item)throw Object.assign(Error('This deleted item is unavailable.'),{code:'NOTEMIND_DELETED_UNAVAILABLE'});
  if(item.kind==='draft'){
   if(alternate)throw Error('Restore this draft, then use Save As to choose a file.');
   await fs.mkdir(item.recoveryRoot,{recursive:true});
   for(const ext of ['.wm','.json'])await fs.copyFile(path.join(item.saved,item.noteId+ext),path.join(item.recoveryRoot,item.noteId+ext));
   await this.restoredWhole(item,item.recoveryRoot);delete index.records[item.noteId].deleted;index.deleted=index.deleted.filter(x=>x.id!==id);return {draft:item.noteId};
  }
  const target=alternate || item.path;try{await fs.lstat(target);throw Error('An item already exists at '+target);}catch(e){if(e.code!=='ENOENT')throw e;}
  await fs.mkdir(path.dirname(target),{recursive:true});const length=await require('../archive/markdown-files.cjs').restore(item.saved,target,item.beside||item.path);await this.restoredWhole(item,target,length);index.deleted=index.deleted.filter(x=>x.id!==id);
  for(const r of Object.values(index.records))if(r.deleted===id){
   const before=r.path;delete r.deleted;delete r.replaced;r.path=await this.restoredPath(r.path,item.path,target);let revision;
   // As after a rename: its password was entered here, and a tab that follows it there goes on with it.
   if(r.sealed){
    const file=seal.containerOf(r.path);r.title=path.basename(file,path.extname(file));
    if(this.entered.has(keyPath(seal.containerOf(before))))this.entered.add(keyPath(file));
    await seal.adopt(file).catch(()=>{});
   }
   // The files are back, so a draft that cannot be brought along must not turn the restore into an error. Its revision is the one its
   // file is judged by (nm-revision.cjs); a project's note is judged by the project, and has no file to read.
   for(const folder of new Set([this.recoveryRoot,r.recoveryRoot].filter(Boolean)))try{
    const file=path.join(folder,r.id+'.json'),state=JSON.parse(await fs.readFile(file,'utf8'));
    if(!projects().parseNotePath(r.path))revision??=(await require('../archive/nm-revision.cjs').fileRevision(r.path)).sha256;
    await atomic(file,JSON.stringify({...state,path:r.path,...(revision?{revision}:{})}));
   }catch{}
  }this.restoredKeys.add(keyPath(target));return target;
 }
 // Where a record belongs once its item is back at `target`. In 3.3.0 a rename of the old folder also changed the paths of notes in
 // Recently Deleted: such a path is no longer inside the item, and is found again by its end.
 async restoredPath(file,from,target) {
  const inside=mover(from,target)(file);if(inside)return inside;
  const note=projects().parseNotePath(file),parts=(note?.file||file).split(/[\\/]/),isFile=at=>fs.stat(at).then(stat=>stat.isFile(),()=>false),found=at=>note?projects().notePath(at,note.id):at;
  if(await isFile(target))return found(target);
  for(let n=1;n<parts.length;n++){const at=path.join(target,...parts.slice(n));if(await isFile(at))return found(at);}
  return file;
 }
 // For a file restored without the library. What restoreDeleted brought back is settled already: another entry with that path is an older note.
 async reconcileDeleted(restored) {if(restored&&this.restoredKeys.delete(keyPath(restored)))return;return this.transaction(async index=>{for(const item of [...index.deleted])if(item.path&&restored&&keyPath(item.path)===keyPath(restored)){index.deleted=index.deleted.filter(x=>x.id!==item.id);for(const r of Object.values(index.records))if(r.deleted===item.id){delete r.deleted;delete r.replaced;}}});}
}
module.exports={NotesStore,WHOLE_VERSION,titleOf,resolveTitleOf,metadata,atomic,digest};
