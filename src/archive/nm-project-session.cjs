'use strict';
// An open project (docs/NM-FORMAT-v2.md section 8.2, "Working copy"): one working folder `<userData>/open/<project id>/` for the whole
// `.nmpr`, holding only the notes and files that are open now (and project.json while it has unpacked changes), one lock, one
// working.json and one pack for everything. It reuses the machinery of a single .nm: Session (timers, packing, conflicts, close),
// NoteSession (a Session whose entries live under `notes/<id>/`), nm-pack and nm-zip.
const fs=require('./nm-seal.cjs').fs,fsp=require('./nm-seal.cjs').fsp,path=require('node:path'),{randomUUID}=require('node:crypto');
const seal=require('./nm-seal.cjs'),zip=require('./nm-zip.cjs'),working=require('./nm-working.cjs'),pack=require('./nm-pack.cjs'),nmproject=require('./nm-project.cjs'),imports=require('./nm-project-import.cjs');
const {Session,NmSessions,keyOf}=require('./nm-session.cjs');
const rmQuiet=target=>fsp.rm(target,{recursive:true,force:true}).catch(()=>{});
const inFolder=(folder,name)=>path.join(folder,...name.split('/'));
// ---------- a note of the project ----------
class NoteSession extends Session{
 constructor(owner,id,{manifest,exists}){
  super(owner.manager,{file:owner.file,folder:path.join(owner.folder,'notes',id),lock:null,manifest,readOnly:owner.readOnly,exists});
  this.owner=owner;this.noteId=id;this.prefix='notes/'+id+'/';
 }
 get state(){return this.owner.state;}
 enqueue(run){return this.owner.enqueue(run);}
 markChanged(){return this.owner.markChanged();}
 schedule(){}
 clearTimers(){}
 pack(options){return this.owner.pack(options);}
 close(options){return this.owner.closeNote(this,options);}
 async discardNow(){this.closed=true;this.owner.forgetNote(this);if(!this.readOnly)await rmQuiet(this.folder);}
 // A project that cannot be written (another window owns it, or a newer format) shows its notes straight from the container.
 async readText(){
  if(!this.readOnly||fs.existsSync(path.join(this.folder,'document.md')))return super.readText();
  const archive=await zip.openArchive(this.file,{legacy:false});
  try{const entry=archive.byName.get(this.prefix+'document.md');return entry?(await zip.readEntry(archive,entry)).toString('utf8'):'';}finally{await archive.close();}
 }
 // The identity of a note is its folder name; a document model carrying another id is saved under this one.
 applyNow(doc,options){return super.applyNow({...doc,id:this.manifest.id},options);}
 async releaseUnpacked(){for(const dir of ['strokes','img','assets'])await rmQuiet(path.join(this.folder,dir));}
}
// ---------- the project ----------
class ProjectSession extends Session{
 constructor(manager,{file,folder,lock,project,readOnly,newer=false}){
  super(manager,{file,folder,lock,manifest:{id:project.id},readOnly,exists:true});
  this.project=project;this.newer=newer;this.notes=new Map();this.openFiles=new Map();this.pendingRaw=null;this.kind='project';
 }
 get isProject(){return true;}
 inkHolders(){return [...this.notes.values()];}
 get projectId(){return this.project.id;}
 // ----- reading -----
 overlay(name){const file=inFolder(this.folder,name);return !this.readOnly&&fs.existsSync(file)?file:null;}
 async withContainer(run){
  const container=await nmproject.readContainer(this.file);
  try{return await run(container);}finally{await container.archive.close();}
 }
 // The tree for the sidebar, from this window's project.json and the container's directory. `query` searches names and text.
 // Read between packs: a pack moves a note from the working folder into the container, and a listing that straddled it
 // would find it in neither and show it as missing.
 async listing(options){return this.enqueue(()=>this.listingNow(options));}
 async listingNow({query=''}={}){
  return this.withContainer(async container=>{
   const gone=this.allRemoved(),entries=gone.size?container.archive.entries.filter(entry=>!gone.has(entry.name)):container.archive.entries;
   const project=this.readOnly&&!this.newer?container.project:this.project,args={archive:container.archive,project,catalog:nmproject.catalog(entries),overlay:name=>this.overlay(name)};
   if(this.readOnly&&!this.newer)this.project=container.project;
   const base={id:project.id,name:path.basename(this.file,path.extname(this.file)),file:this.file,readOnly:this.readOnly,newer:this.newer,external:project.external||[]};
   // A protected project's real name is inside it (section 8.2); it goes to the window that asked, next to the file's name.
   if(seal.coverOf(this.file)&&typeof project.name==='string'&&project.name)base.title=project.name;
   if(String(query).trim())return {...base,hits:(await nmproject.search({...args,query})).map(row=>({...row,path:nmproject.notePath(this.file,row.id)}))};
   const {rows,orphans}=await nmproject.listing(args);
   const decorate=list=>list.map(row=>row.type==='group'?{...row,children:decorate(row.children)}:row.type==='note'?{...row,path:nmproject.notePath(this.file,row.id),open:this.notes.has(row.id)}:row);
   return {...base,rows:decorate(rows),orphans};
  });
 }
 // ----- editing the tree -----
 assertWritable(){
  if(this.closed)throw Error('This project is closed.');
  if(this.newer)throw Error('This project was written by a newer NoteMind and is read only.');
  if(this.readOnly)throw Error('This project is open in another NoteMind window.');
 }
 async commit(){
  await working.atomicWrite(path.join(this.folder,'project.json'),nmproject.printProject(this.project));
  this.dirty.add('project.json');await this.markChanged();
 }
 // Run `change(project)` on a copy that replaces the project only when it and its write succeed.
 edit(change){
  return this.enqueue(async()=>{
   this.assertWritable();const before=this.project;this.project=structuredClone(before);
   try{const result=await change(this.project);await this.commit();return result;}catch(error){this.project=before;throw error;}
  });
 }
 async markChanged(){
  const state=this.state;if(!state)throw Error('The working copy is unreadable.');
  let at=this.manager.now();if(state.packed&&!(at.getTime()>Date.parse(state.packed)))at=new Date(Date.parse(state.packed)+1);
  await working.writeState(this.folder,{...state,id:this.manifest.id,profile:'project',changed:at.toISOString(),removed:[...this.allRemoved()]});
  this.schedule();
 }
 allRemoved(){const names=new Set(this.removed);for(const note of this.notes.values())for(const name of note.removed)names.add(note.prefix+name);return names;}
 // The container's entries by note and file, without the ones this working copy has removed (they go at the next pack).
 async catalogNow(){return this.withContainer(container=>{const gone=this.allRemoved();return gone.size?nmproject.catalog(container.archive.entries.filter(entry=>!gone.has(entry.name))):container.catalog;});}
 async createNote({name,parent=[],index=null,text=''}={}){
  return this.edit(async project=>{
   const id=randomUUID(),dir=path.join(this.folder,'notes',id);
   await fsp.mkdir(dir,{recursive:true});
   const manifest={format:'notemind',version:2,id,created:this.manager.now().toISOString()};
   await fsp.writeFile(path.join(dir,'manifest.json'),JSON.stringify(manifest));await fsp.writeFile(path.join(dir,'document.md'),text);
   try{nmproject.addNote(project,id,{name:name?String(name).trim():undefined,parent,index});}catch(error){await rmQuiet(dir);throw error;}
   this.dirty.add('notes/'+id+'/manifest.json');this.dirty.add('notes/'+id+'/document.md');
   return id;
  });
 }
 newGroup(name,{parent=[],index=null}={}){return this.edit(project=>nmproject.addGroup(project,name,{parent,index}));}
 renameItem(addr,name){return this.edit(project=>nmproject.renameItem(project,addr,name));}
 setCollapsed(addr,value){return this.edit(project=>nmproject.setCollapsed(project,addr,value));}
 setHidden(addr,value){return this.edit(project=>nmproject.setHidden(project,addr,value));}
 moveItem(addr,parent=[],index=null){return this.edit(project=>nmproject.moveItem(project,addr,parent,index));}
 // An orphan (entries without an item) is brought into the tree.
 adopt(kind,key){return this.edit(project=>nmproject.adoptOrphans(project,kind==='note'?{notes:[key]}:{files:[key]}));}
 // Delete an item (a group deletes everything in it): the items and the entries of its notes and files are gone from the next directory.
 deleteItem(addr){
  return this.enqueue(async()=>{
   this.assertWritable();const before=this.project;this.project=structuredClone(before);
   try{
    const held=nmproject.removeItem(this.project,addr),catalog=await this.catalogNow(),gone=[];
    for(const id of held.notes){
     const note=this.notes.get(id);if(note){note.closed=true;this.notes.delete(id);}
     await rmQuiet(path.join(this.folder,'notes',id));
     for(const name of catalog.notes.get(id)?.keys()||[])gone.push('notes/'+id+'/'+name);
    }
    for(const ref of held.files){this.openFiles.delete(ref);await rmQuiet(path.join(this.folder,'files',ref.split('/')[0]));gone.push('files/'+ref);}
    await this.commit();for(const name of gone)this.removed.add(name);await this.markChanged();
    return held;
   }catch(error){this.project=before;throw error;}
  });
 }
 // ----- notes -----
 forgetNote(note){if(this.notes.get(note.noteId)===note)this.notes.delete(note.noteId);}
 // Open (or join) a note: only its manifest.json and document.md are unpacked into <folder>/notes/<id>/.
 openNote(id){
  id=String(id).toLowerCase();
  const known=this.notes.get(id);if(known&&!known.closed)return Promise.resolve(known);
  return this.enqueue(async()=>{
   const again=this.notes.get(id);if(again&&!again.closed)return again;
   if(this.closed)throw Error('This project is closed.');
   const catalog=await this.catalogNow(),entries=catalog.notes.get(id),dir=path.join(this.folder,'notes',id),local=fs.existsSync(path.join(dir,'document.md'));
   const exists=!!entries?.has('document.md');
   if(!exists&&!local)throw Object.assign(Error('That note is missing from the project.'),{code:'NOTE_MISSING'});
   let manifest=null,changed=false;
   if(exists&&!this.readOnly){for(const name of ['manifest.json','document.md'])if(entries.has(name))await pack.materialize(this.file,this.folder,'notes/'+id+'/'+name);}
   try{manifest=JSON.parse(await this.readNoteFile(id,'manifest.json',entries));}catch(error){if(error.syscall)throw error;manifest=null;}
   if(!manifest||manifest.version!==2||manifest.format!=='notemind'||manifest.id!==id){manifest={...(manifest&&typeof manifest==='object'?manifest:{}),format:'notemind',version:2,id,created:manifest?.created||this.manager.now().toISOString()};changed=true;}
   const note=new NoteSession(this,id,{manifest,exists});
   if(changed&&!this.readOnly){await fsp.mkdir(dir,{recursive:true});await working.atomicWrite(path.join(dir,'manifest.json'),JSON.stringify(manifest));note.dirty.add('manifest.json');if(!fs.existsSync(path.join(dir,'document.md')))await fsp.writeFile(path.join(dir,'document.md'),'');await this.markChanged();}
   this.notes.set(id,note);
   return note;
  });
 }
 async readNoteFile(id,name,entries){
  const local=path.join(this.folder,'notes',id,name);
  if(fs.existsSync(local)&&!this.readOnly)return fs.readFileSync(local,'utf8');
  const archive=await zip.openArchive(this.file,{legacy:false});
  try{const entry=archive.byName.get('notes/'+id+'/'+name);if(!entry)throw Error('missing');return (await zip.readEntry(archive,entry)).toString('utf8');}finally{await archive.close();}
 }
 // Closing a note packs the project's changes and, on success, deletes the note's folder at once; a pack that fails keeps the folder.
 closeNote(note,{interactive=true,discard=false}={}){
  return this.enqueue(async()=>{
   if(note.closed)return {closed:true};
   if(!this.readOnly&&!discard){
    try{const result=await this.packNow({reason:'note',interactive,overwrite:false});if(result?.discarded){note.closed=true;this.forgetNote(note);return {closed:true,...result};}}
    catch(error){throw error;}
   }
   note.closed=true;this.forgetNote(note);
   if(!this.readOnly)await rmQuiet(note.folder);
   return {closed:true};
  });
 }
 // ----- files -----
 // A file of the project, extracted into the working folder under its item's name (a folder per file, section 8.2 working copy 2).
 // Returns the path the file can be opened from. Changes made to it are packed with the project.
 openFile(ref){
  return this.enqueue(async()=>{
   this.assertWritableOrOpen();
   if(!nmproject.isFileRef(ref))throw Error('That is not a file of this project.');
   // Already open: the copy the user may have edited is read back first and kept, never copied over.
   const held=this.openFiles.get(ref);if(held){await this.refreshOpenFiles();return held.shown;}
   const [id,segment]=ref.split('/'),dir=path.join(this.folder,'files',id),file=path.join(dir,segment),name=this.nameOfFile(ref);
   const shown=path.join(dir,'open',name);
   if(!fs.existsSync(file)){await pack.materialize(this.file,this.folder,'files/'+ref);}
   await fsp.mkdir(path.dirname(shown),{recursive:true});await fsp.copyFile(file,shown);
   const stat=await fsp.stat(shown);this.openFiles.set(ref,{file,shown,size:stat.size,mtimeMs:Math.floor(stat.mtimeMs)});
   await this.recordOpenFiles();
   return shown;
  });
 }
 // open.json in the working folder names the open files, so recovery and export can fold their edits back in.
 recordOpenFiles(){const map={};for(const [ref,held] of this.openFiles)map[ref]=path.basename(held.shown);return working.writeOpenFiles(this.folder,map);}
 assertWritableOrOpen(){if(this.closed)throw Error('This project is closed.');}
 nameOfFile(ref){
  const find=items=>{for(const item of items||[]){if(nmproject.kindOf(item)==='group'){const found=find(item.items);if(found)return found;}else if(item.file===ref&&typeof item.name==='string')return item.name;}return null;};
  return imports.safeSegment(find(this.project.items)||ref.split('/')[1]);
 }
 // A file edited in another application: its copy under the item's name is read back before a pack.
 async refreshOpenFiles(){
  if(this.readOnly)return;
  for(const [ref,held] of this.openFiles){
   let stat;try{stat=await fsp.stat(held.shown);}catch{continue;}
   if(stat.size===held.size&&Math.floor(stat.mtimeMs)===held.mtimeMs)continue;
   await fsp.copyFile(held.shown,held.file);held.size=stat.size;held.mtimeMs=Math.floor(stat.mtimeMs);this.dirty.add('files/'+ref);await this.markChanged();
  }
 }
 closeFile(ref){
  return this.enqueue(async()=>{
   if(!nmproject.isFileRef(ref)||!this.openFiles.has(ref))return {closed:true};
   await this.packNow({reason:'file',interactive:true,overwrite:false});
   this.openFiles.delete(ref);await this.recordOpenFiles();
   const dir=path.join(this.folder,'files',ref.split('/')[0]);if(path.dirname(dir)===path.join(this.folder,'files'))await rmQuiet(dir);
   return {closed:true};
  });
 }
 // ----- packing -----
 async packNow(options){await this.refreshOpenFiles();return super.packNow(options);}
 async keepRemoved(){for(const note of this.notes.values())await note.keepRemoved();}
 async adoptOrphans(){
  const catalog=await this.catalogNow(),held=nmproject.references(this.project.items);
  const notes=[...catalog.notes].filter(([id,entries])=>entries.has('document.md')&&!held.notes.includes(id)).map(([id])=>id);
  const files=[...catalog.files.keys()].filter(ref=>zip.UUID_V4.test(ref.split('/')[0])&&!held.files.includes(ref));
  if(!notes.length&&!files.length)return;
  const names={};for(const ref of files)names[ref]=ref.split('/')[1];
  if(nmproject.adoptOrphans(this.project,{notes,files},{names}))await this.commit();
 }
 async packOptions(){
  await this.adoptOrphans();
  const dirty=new Set(this.dirty);for(const note of this.notes.values())for(const name of note.dirty)dirty.add(note.prefix+name);
  const options={removedNames:this.allRemoved(),dirty,profile:'project'};
  if(this.pendingRaw)options.raw=this.pendingRaw;
  return options;
 }
 async afterPacked(){
  for(const note of this.notes.values()){note.removed=new Set();note.dirty=new Set();note.exists=true;}
  this.pendingRaw=null;await super.afterPacked();
 }
 // Everything the pack took in leaves the folder except the notes and files that are open now (working copy 2).
 async releaseUnpacked(){
  const keep=new Set();
  for(const note of this.notes.values())for(const name of ['manifest.json','document.md'])keep.add(note.prefix+name);
  for(const held of this.openFiles.keys())keep.add('files/'+held);
  await rmQuiet(path.join(this.folder,'project.json'));
  for(const top of ['notes','files']){
   let names=[];try{names=await fsp.readdir(path.join(this.folder,top));}catch{continue;}
   for(const name of names){
    const open=top==='notes'?this.notes.has(name):[...this.openFiles.keys()].some(ref=>ref.startsWith(name+'/'));
    if(!open)await rmQuiet(path.join(this.folder,top,name));
   }
  }
  for(const note of this.notes.values())await note.releaseUnpacked();
  try{const index=pack.readIndex(this.folder);for(const name of Object.keys(index))if(!keep.has(name))delete index[name];await pack.writeIndex(this.folder,index);}catch{}
 }
 // ----- notes in and out -----
 // Take notes (`.nm`, `.wm`, Markdown) and other files into the project in one pack. `entries` = [{path, groups:[...], note}], at
 // `parent` (a group address). Returns {notes:[ids], files:[refs], replaced:n, left}. `left`: what does not come along. Before anything is
 // written `confirm(left)` is asked; without it such an import is refused. null: the person cancelled.
 importEntries(entries,{parent=[],left=[],confirm=null}={}){
  let dropped=null;
  return this.enqueue(async()=>{
   this.assertWritable();
   const prepared=[],notes=entries.filter(entry=>entry.note),others=entries.filter(entry=>!entry.note);
   let sources=null,committed=false;const before=this.project;this.project=structuredClone(before);const made=[];
   try{
    for(const entry of entries)if(await seal.sealedId(entry.path))throw Error(path.basename(entry.path)+' is password protected. Remove its password before adding it to a project.');
    for(const entry of notes)prepared.push({entry,...await imports.prepareNote(entry.path,{tempRoot:this.manager.tempDirectory,project:this.file})});
    left=[...left,...prepared.flatMap(item=>item.left||[])];
    const ask=imports.worthAsking(left);if(ask&&!confirm)throw imports.leftOut(left);
    if(ask&&!await confirm(left)){this.project=before;return null;}
    const catalog=await this.catalogNow(),taken=new Set([...catalog.notes.keys(),...nmproject.references(this.project.items).notes,...this.notes.keys()]);
    sources=await imports.noteEntries(prepared.map(item=>item.file),{taken});
    const raw=new Map(),ids=[],refs=[];
    sources.items.forEach((item,at)=>{
     const entry=prepared[at].entry;for(const [name,value] of item.raw)raw.set(name,value);
     made.push(...item.data.keys());
     ids.push({id:item.id,entry,item});
    });
    // data entries (a replaced id or a rewritten link) are written into the working folder; the rest is copied as raw bytes
    for(const {item} of ids)for(const [name,data] of item.data){const target=inFolder(this.folder,name);await fsp.mkdir(path.dirname(target),{recursive:true});await fsp.writeFile(target,data);this.dirty.add(name);}
    const placeIn=entry=>nmproject.ensureGroups(this.project,parent,entry.groups);
    for(const {id,entry} of ids)nmproject.addNote(this.project,id,{parent:placeIn(entry)});
    for(const entry of others){
     const stat=await fsp.stat(entry.path);if(stat.size>zip.PROJECT_LIMITS.asset)throw Error(path.basename(entry.path)+' is larger than 50 MiB.');
     const fileId=randomUUID(),segment=imports.safeSegment(path.basename(entry.path)),dir=path.join(this.folder,'files',fileId);
     await fsp.mkdir(dir,{recursive:true});await fsp.copyFile(entry.path,path.join(dir,segment));
     const ref=fileId+'/'+segment;refs.push(ref);made.push('files/'+ref);this.dirty.add('files/'+ref);
     nmproject.addFile(this.project,ref,path.basename(entry.path),{parent:placeIn(entry)});
    }
    this.pendingRaw=raw;
    await this.commit();committed=true;
    // Discarded with the working copy when the person answered the conflict that way: there is nothing left to roll back.
    dropped=await this.packNow({reason:'import',interactive:true,overwrite:false});if(dropped?.discarded)return null;
    return {notes:ids.map(item=>item.id),files:refs,replaced:sources.items.filter(item=>item.replaced).length,left};
   }catch(error){
    this.project=before;this.pendingRaw=null;
    for(const name of made){this.dirty.delete(name);await rmQuiet(inFolder(this.folder,name));}
    // project.json on disk follows the restored tree when it had already been rewritten
    if(committed)try{await this.commit();}catch{}
    for(const item of sources?.items||[])await rmQuiet(path.join(this.folder,'notes',item.id));
    throw error;
   }finally{await sources?.close();for(const item of prepared)await item.cleanup();}
  }).then(result=>{this.assertAdded(dropped);return result;});
 }
 // What was to be added went with a working copy that was given up: another program had changed the project, and the person answered
 // Discard Mine or Save As Another File.
 assertAdded(packed){
  if(packed?.discarded)throw Error('Nothing was added: "'+path.basename(this.file,path.extname(this.file))+'" was changed outside NoteMind'+(packed.file?', so your version was saved as "'+path.basename(packed.file)+'"':' and your unsaved changes were discarded')+'. Add it again to put it into the project.');
 }
 async importPaths(paths,options={}){
  const skipped=[],entries=await imports.collect(paths,{skipped});
  if(!entries.length)throw skipped.length?imports.leftOut(skipped):Error('There is nothing to import.');
  return this.importEntries(entries,{...options,left:[...options.left||[],...skipped]});
 }
 // Export a note as a `.nm` (single generation, id kept). The project is packed first so the note is as the editor has it.
 async exportNote(id,target){
  id=String(id).toLowerCase();
  if(!this.readOnly){await this.enqueue(()=>this.packNow({reason:'export',interactive:true,overwrite:false}));}
  const bytes=await this.withContainer(container=>imports.exportNoteBytes(container.archive,id));
  // A note exported from a protected project keeps the project's password.
  if(!seal.coverLike(target,this.file))seal.uncover(target);
  await imports.writeReplacing(target,bytes);return target;
 }
 // A file of the project as it is under its item's name, to `target`.
 async exportFile(ref,target){
  if(!nmproject.isFileRef(ref))throw Error('That is not a file of this project.');
  if(!this.readOnly)await this.enqueue(()=>this.packNow({reason:'export',interactive:true,overwrite:false}));
  const data=await this.withContainer(async container=>{const entry=container.archive.byName.get('files/'+ref);if(!entry)throw Error('That file is not in the project.');return zip.readEntry(container.archive,entry);});
  await imports.writeReplacing(target,data);return target;
 }
 // The project file has a new name or place. The working folder stays as it is: programs that have files of the project open go on saving there.
 movedTo(file){
  return this.enqueue(async()=>{
   file=path.resolve(file);const {manager}=this,key=keyOf(file);if(this.closed||file===this.file)return;
   const other=manager.get(file);if(other&&other!==this)await other.close({interactive:false}).catch(()=>{});   // left from a file that was there before
   manager.forget(this);Object.assign(this,{file,key});for(const note of this.notes.values())Object.assign(note,{file,key});
   manager.sessions.set(key,this);manager.ids.set(this.manifest.id,{key,file});
   const state=this.state;
   await working.writeState(this.folder,{...state,source:{...state.source,path:file}});
   this.noteRevision();
  });
 }
 // ----- closing -----
 close(options){
  for(const note of this.notes.values())note.closed=true;
  return super.close(options).then(result=>{this.notes.clear();return result;});
 }
 async discardNow(){for(const note of this.notes.values())note.closed=true;this.notes.clear();return super.discardNow();}
}
// ---------- the open projects of this process ----------
class ProjectSessions extends NmSessions{
 // `beforeOpen(file)` settles what an earlier run left behind for this file (the recovery dialogs, as for a .nm).
 constructor({beforeOpen=null,...options}={}){super(options);this.beforeOpen=beforeOpen;}
 // Open (or join) a project's working copy. A project that another process owns, or that was written by a newer NoteMind, is
 // read only: it is listed and its notes are shown, nothing is written.
 async openNow(file,{fresh=false,again=0}={}){
  file=path.resolve(file);const key=keyOf(file),existing=this.sessions.get(key);
  if(existing&&!existing.closed){if(!fresh)return await this.rekeyed(existing)||existing;await existing.close({discard:true});}
  await require('./nm-seal.cjs').require(file);
  if(this.beforeOpen){try{await this.beforeOpen(file);}catch(error){this.onReport?.({kind:'recovery',file,error});}}   // a project another process owns stays open read only
  const container=await nmproject.readContainer(file);let project=container.project;const newer=container.readOnly,read=container.archive.cdHash;await container.archive.close();
  // Section 2.3: a copy of a project made outside NoteMind keeps its id; the copy opened later gets a new one at its next pack.
  const first=this.ids.get(project.id);let renewed=false;
  if(first&&first.key!==key&&fs.existsSync(first.file)){project={...project,id:randomUUID()};renewed=true;}
  // A folder left behind that another program still has a file of open can be neither deleted nor set aside: it waits for the next start.
  const taken=new Set();let folder,isFresh;
  for(;;){
   ({folder,fresh:isFresh}=working.allocateFolder(this.workRoot,project.id,file,{not:taken}));if(isFresh)break;
   if(working.lockOwner(folder)?.live||!Object.keys(await working.openElsewhere(folder)).length)try{await this.settleLeftover(folder,file);break;}catch(error){if(!working.TRANSIENT.has(error.code))throw error;}
   taken.add(folder);
  }
  if(newer){const session=new ProjectSession(this,{file,folder,lock:null,project,readOnly:true,newer:true});this.sessions.set(key,session);return session;}
  const lock=working.acquireLock(folder);
  if(!lock.acquired){const session=new ProjectSession(this,{file,folder,lock:null,project,readOnly:true});this.sessions.set(key,session);return session;}
  try{
   await fsp.mkdir(folder,{recursive:true});
   const source=await working.takeStamp(file);if(source.directory!==read)throw working.movedOn();
   await working.writeState(folder,{...working.newState({id:project.id,source,now:this.now()}),profile:'project',removed:[]});
   if(renewed)await working.atomicWrite(path.join(folder,'project.json'),nmproject.printProject(project));
  }catch(error){working.releaseLock(folder,lock.record);await rmQuiet(folder);if(error.code==='MOVED_ON'&&again<4)return this.openNow(file,{fresh,again:again+1});throw error;}
  const session=new ProjectSession(this,{file,folder,lock,project,readOnly:false});
  if(renewed){session.dirty.add('project.json');await session.markChanged();}
  this.sessions.set(key,session);this.ids.set(project.id,{key,file});
  session.noteRevision();
  return session;
 }
}
module.exports={ProjectSession,ProjectSessions,NoteSession};
