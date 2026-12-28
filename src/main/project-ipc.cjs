'use strict';
// The main process side of a container project (docs/NM-FORMAT-v2.md section 8.2): the sidebar tree, the edits of the tree, importing and
// exporting notes, and the first-save conversion of an older linking project. Everything goes through the project's one working copy
// (nm-project-session.cjs); the renderer only ever sees listings and virtual note paths (<project.nmpr>/notes/<id>.nm).
const fs=require('node:fs/promises'),path=require('node:path');
const nmproject=require('../archive/nm-project.cjs'),migrate=require('../archive/nm-project-migrate.cjs'),seal=require('../archive/nm-seal.cjs'),working=require('../archive/nm-working.cjs');
const {listLeft}=require('../archive/nm-project-import.cjs'),{keyPath}=require('./path-key.cjs');

module.exports=function installProjectIpc({ipcMain,dialog,getWin,nmFiles,projectService,notesStore=null,protect=null,run=job=>job()}){
 const sessions=()=>nmFiles.projectSessions();
 // The projects the library may ask which notes they hold: an open one as it is now, not as last packed. Sealed ones keep no history.
 if(notesStore&&projectService?.registry)notesStore.knownProjects={
  files:async()=>(await projectService.registry.list()).filter(item=>item.container&&!item.sealed&&item.file).map(item=>item.file),
  notes:async file=>{const held=sessions().get(file);if(held)return (await held.catalogNow()).notes;const {archive,catalog}=await nmproject.readContainer(file);await archive.close();return catalog.notes;}
 };
 if(notesStore)projectService?.onRename?.((from,to,move)=>notesStore.rename(from,to,{move}));   // the notes' records and version history follow their project
 if(notesStore)projectService?.onCopy?.((from,to,place)=>notesStore.copyProject(from,to,place,{confirm:withoutHistory}));   // ... and Save Project As gives the copy its own
 const checked=file=>{if(typeof file!=='string'||!path.isAbsolute(file))throw Error('Invalid project.');return file;};
 const address=value=>{if(!Array.isArray(value)||!value.every(n=>Number.isSafeInteger(n)&&n>=0))throw Error('Invalid address.');return value;};
 const host=()=>{const window=getWin?.();return window&&!window.isDestroyed?.()?window:null;};
 const ask=options=>{const window=host();return window?dialog.showMessageBox(window,options):dialog.showMessageBox(options);};
 const withoutHistory=async lost=>(await ask({type:'warning',title:'Save Project As',message:'Some earlier versions cannot be copied.',detail:lost.slice(0,20).map(({title,failed,versions})=>'"'+title+'": '+failed+' of '+versions+(versions===1?' version':' versions')).join('\n')+(lost.length>20?'\nand '+(lost.length-20)+' more Notepads':'')+'\n\nEvery Notepad is copied as it is now. The original project keeps its version history.',buttons:['Copy Without Them','Cancel'],defaultId:1,cancelId:1,noLink:true})).response===0;
 // A password change that is running is waited for, and the project opened where it is then.
 const open=async file=>{checked(file);const at=await protect?.idle?.(file)??file;await protect?.open(at,{ask:false,held:true});return sessions().open(at);};
 const handle=(name,job)=>ipcMain.handle(name,(event,...args)=>run(()=>job(event,...args)));

 // A locked project asks for its password the first time it is listed; after that the sidebar offers Unlock.
 // A listing made while the password window is open waits for its answer, so the newest listing shows the unlocked project.
 // (The window is outside `run`, so an unanswered password never holds up Quit.)
 const unlock=async file=>{try{await protect.open(checked(file));return true;}catch(error){if(error.code==='SEAL_LOCKED')return false;throw error;}};
 ipcMain.handle('project-unlock',(_,file)=>unlock(file));
 // A path a password change moved the project from lists nothing: the window lists the new one right after (project-tree.js).
 ipcMain.handle('project-tree',async(_,file,query)=>{
  checked(file);
  const movedAway=async()=>(await protect?.idle?.(file)??file)!==file,quiet={moved:true,readOnly:true,rows:[],orphans:[],hits:[]};
  if(await movedAway())return quiet;
  if(protect&&await protect.isLocked(file)){
   if(protect.wasAsked(file)&&!protect.isAsking?.(file)||!await unlock(file))return {locked:true,readOnly:true,rows:[],orphans:[]};
  }
  const listing=await run(async()=>(await open(file)).listing({query:typeof query==='string'?query:''}));
  if(await movedAway())return quiet;
  // An open protected project is covered by its key (nm-seal.cjs): the sidebar shows its lock without reading the file again.
  return listing&&seal.coverOf(file)?{...listing,sealed:true}:listing;
 });
 handle('project-new-note',async(_,file,parent=[],name)=>{
  const project=await open(file),id=await project.createNote({parent:address(parent),name:typeof name==='string'&&name.trim()?name.trim():undefined});
  project.assertAdded(await project.pack({reason:'new',interactive:true,overwrite:false}));
  return {id,path:nmproject.notePath(project.file,id)};
 });
 handle('project-new-group',async(_,file,name,parent=[])=>(await open(file)).newGroup(String(name||'New Group'),{parent:address(parent)}));
 handle('project-rename-item',async(_,file,addr,name)=>(await open(file)).renameItem(address(addr),String(name||'')));
 handle('project-collapse',async(_,file,addr,value)=>(await open(file)).setCollapsed(address(addr),!!value));
 handle('project-hide',async(_,file,addr,value)=>(await open(file)).setHidden(address(addr),!!value));
 handle('project-move',async(_,file,addr,parent=[],index=null)=>(await open(file)).moveItem(address(addr),address(parent),Number.isSafeInteger(index)?index:null));
 handle('project-adopt',async(_,file,kind,key)=>{
  const project=await open(file),note=kind==='note';key=String(key);
  if(note?!nmproject.isUuid(key):!nmproject.isFileRef(key))throw Error('That is not an item of this project.');
  const catalog=await project.catalogNow();
  if(note?!catalog.notes.has(key):!catalog.files.has(key))throw Error('That is not an item of this project.');
  return project.adopt(note?'note':'file',key);
 });
 handle('project-delete-item',async(_,file,addr,label)=>{
  const choice=await ask({type:'warning',title:'Delete from Project',message:'Delete '+(label?'"'+String(label)+'"':'this item')+' from the project?',detail:'The item and its content are removed from the project file the next time it is saved. This cannot be undone.',buttons:['Delete','Cancel'],defaultId:1,cancelId:1,noLink:true});
  if(choice.response!==0)return null;
  const project=await open(file),held=await project.deleteItem(address(addr));
  // The deleted notes' library records and version history go with them.
  if(notesStore&&held?.notes?.length)await notesStore.dropPaths([...held.notes].map(id=>nmproject.notePath(project.file,id))).catch(()=>{});
  return held;
 });
 // Import: notes (.nm, version 1 .nm, Markdown) become notes, folders become groups, anything else goes to files/<id>/<name>.
 // Whether another window (a process of its own) has the project open: its working copy would find the file changed behind its back.
 const inAnotherWindow=async file=>{
  const key=keyPath(file),salt=await seal.sealedId(file);
  for(const root of await projectService?.workFolders?.()||[])for(const {folder,state,lock} of working.listWorking(root)){
   if(!lock?.live||lock.self)continue;
   // A protected project's working copy is encrypted with the project's password, and so says which project it is of.
   if(state?keyPath(state.source.path)===key:!!salt&&await seal.sealedId(path.join(folder,working.STATE_NAME))===salt)return true;
  }
  return false;
 };
 const importNow=async(file,paths,parent)=>{
  if(!Array.isArray(paths)||!paths.length||!paths.every(item=>typeof item==='string'&&path.isAbsolute(item)))throw Error('Choose files to import.');
  // Open notes among them go in with the edits that are not in their files yet. One that cannot be saved now (another program changed its file)
  // goes in as its file is, if the person says so: the tab keeps its text and saves again later.
  const behind=[],chosen=paths.map(item=>keyPath(item)),inside=session=>chosen.some(at=>{const key=keyPath(session.file);return key===at||key.startsWith(at+path.sep);});
  for(const session of nmFiles.sessions().list())if(!session.readOnly&&inside(session))try{await session.pack({reason:'save',interactive:false});}catch{behind.push({path:session.file,reason:'the changes in its tab could not be saved, so it goes in as it is on disk'});session.schedule();}
  // Add to Project of another window: that project is open here for the import only. A working copy kept from now on would miss what its own
  // window writes later, and the next import would be made from it.
  const visiting=!sessions().get(checked(file)),name='"'+path.basename(file,path.extname(file))+'"';
  if(visiting&&!await fs.stat(file).then(()=>true,error=>error.code!=='ENOENT'))throw Error(name+' could not be found.');
  if(visiting&&await inAnotherWindow(file))throw Error(name+' is open in another window. Drag the Notepad there, or close that window first.');
  const project=await open(file);
  try{
   const result=await project.importPaths(paths,{parent:address(parent||[]),left:behind,confirm:leaveOut('Import','Import Anyway')});if(!result)return null;
   await project.pack({reason:'import',interactive:true,overwrite:false});
   return result;
  }finally{if(visiting&&!project.notes.size&&!project.openFiles.size)await project.close({interactive:false}).catch(()=>{});}
 };
 // What of an import or a conversion does not come along is named before anything is written.
 const leaveOut=(title,button)=>async left=>(await ask({type:'warning',title,message:'Not everything goes into the project.',detail:listLeft(left)+'\n\nThe originals stay where they are.',buttons:[button,'Cancel'],defaultId:1,cancelId:1,noLink:true})).response===0;
 // One after the other, so that none is made in a working copy another one is closing.
 let importing=Promise.resolve();
 const importPaths=(...args)=>importing=importing.catch(()=>{}).then(()=>importNow(...args));
 handle('project-import-paths',(_,file,paths,parent)=>importPaths(file,paths,parent));
 handle('project-import',async(_,file,parent,folders)=>{
  const picked=await dialog.showOpenDialog(host()||undefined,{title:folders?'Import Folder':'Import Files',properties:folders?['openDirectory','multiSelections']:['openFile','multiSelections']});
  if(picked.canceled||!picked.filePaths.length)return null;
  return importPaths(file,picked.filePaths,parent);
 });
 // What a tab says is waiting (renderer/waiting-changes.js) is asked about again.
 handle('recovery-ask',async(_,file)=>{if(typeof file!=='string'||!path.isAbsolute(file))throw Error('Invalid file');return nmFiles.askWaiting(file);});
 handle('project-export-note',async(_,file,id,name)=>{
  const picked=await dialog.showSaveDialog(host()||undefined,{title:'Export Note',defaultPath:String(name||'Note').replace(/[\\/:*?"<>|]/g,'-')+'.nm',filters:[{name:'NoteMind note',extensions:['nm']}]});
  if(picked.canceled||!picked.filePath)return null;
  const target=picked.filePath.toLowerCase().endsWith('.nm')?picked.filePath:picked.filePath+'.nm';
  return (await open(file)).exportNote(String(id),target);
 });
 handle('project-open-file',async(_,file,ref)=>{
  const project=await open(file);ref=String(ref);
  if(!nmproject.isFileRef(ref)||!(await project.catalogNow()).files.has(ref))throw Error('That is not a file of this project.');
  return project.openFile(ref);
 });
 handle('project-export-file',async(_,file,ref,name)=>{
  const picked=await dialog.showSaveDialog(host()||undefined,{title:'Export File',defaultPath:String(name||'File')});
  if(picked.canceled||!picked.filePath)return null;
  return (await open(file)).exportFile(String(ref),picked.filePath);
 });

 // The first save of a linking project (JSON, version 1-2) is one full rewrite into the container. Returns the registry value of the
 // converted project, or null when the file is not a linking project (or the user chose not to convert).
 async function convert(workspace){
  // Only the id and file path of the renderer's value are used, and the project is read again from disk: what is converted is
  // the file's own content, never links a renderer supplied.
  const file=workspace?.file;
  if(typeof file!=='string'||!path.isAbsolute(file)||!/\.(nmpr|wmpr)$/i.test(file)||workspace.id==='default'||workspace.readOnly||workspace.container)return null;
  if(await nmproject.sniff(file)!=='json')return null;
  const workspaces=require('./workspaces.cjs');
  let disk;try{disk=await workspaces.readProject(file,{id:workspace.id});}catch{return null;}
  if(disk.container||disk.readOnly)return null;
  workspace=disk;
  // Open documents that are linked into the project: their working copies are packed so the copy taken in is what the user sees.
  // One that cannot be saved stops the conversion: its text would stay behind.
  const linked=[...workspace.files||[],...workspace.folders||[]].map(keyPath),out=(workspace.excluded||[]).map(keyPath),under=(key,list)=>list.some(at=>key===at||key.startsWith(at+path.sep)||key.startsWith(at+'/'));
  for(const session of nmFiles.sessions().list()){
   if(session.readOnly)continue;
   try{await session.pack({reason:'convert',interactive:true});}catch(error){const key=keyPath(session.file);if(under(key,linked)&&!under(key,out))throw Object.assign(Error('"'+path.basename(session.file)+'" could not be saved, so its project was not converted: '+error.message),{cause:error});}
  }
  const choose=async links=>{
   const lines=links.map((link,n)=>(n+1)+'. '+link.written+'  ('+Math.round(link.bytes/1048576)+' MiB, '+link.count+' files)');
   const choice=await ask({type:'question',title:'Large Project',message:'This project is large. Take in all linked files and folders?',detail:'Linked files and folders are copied into the project file.\n\n'+lines.slice(0,12).join('\n')+(lines.length>12?'\n…':'')+'\n\nLinks you leave out stay where they are and are kept in the project as external links.',buttons:['Take In All','Leave Out Links Over 500 MiB','Cancel'],defaultId:0,cancelId:2,noLink:true});
   if(choice.response===0)return links.map(link=>link.path);
   if(choice.response===1){let rest=0;const kept=[];for(const link of links){if(rest+link.bytes<=500*1024*1024&&kept.length+link.count<=5000){kept.push(link.path);rest+=link.bytes;}}return kept;}
   return null;
  };
  let summary;
  try{summary=await migrate.convertProject({...workspace,file},{choose,confirm:leaveOut('Convert Project','Convert Anyway')});}
  catch(error){if(error.code==='MIGRATION_CANCELLED')return null;throw error;}
  const converted=await workspaces.readProject(file,workspace);
  // The linked notes now live in the container: their open tabs follow (the renderer moves them to the project notes), so the original
  // files are packed and closed here and nothing keeps editing a file that is no longer part of the project.
  const convertedNotes=[];
  for(const [original,noteId] of summary.moved||[]){
   const session=nmFiles.sessions().get(original);
   if(session){try{await session.pack({reason:'convert',interactive:false});await session.close({interactive:false});}catch{}}
   convertedNotes.push([original,nmproject.notePath(file,noteId)]);
  }
  if(convertedNotes.length){try{const held=await nmFiles.projectSessions().open(file);for(const [,virtual] of convertedNotes)await held.openNote(nmproject.parseNotePath(virtual).id);}catch{}}
  const moved=summary.notes+summary.files;
  if(moved||workspace.folders?.length||workspace.files?.length){
   host()?.webContents.send('status:say','Project converted: its notes and files are now held in the project file.');
  }
  return convertedNotes.length?{...converted,convertedNotes}:converted;
 }
 // A save from a window that still holds the linking value of a project whose file is a container by now (a conversion already happened):
 // the registry gets the container's own value, and nothing is written over it.
 async function asContainer(workspace){
  const file=workspace?.file;
  if(typeof file!=='string'||!path.isAbsolute(file)||workspace.id==='default'||workspace.container||!/\.(nmpr|wmpr)$/i.test(file))return null;
  if(await nmproject.sniff(file)!=='container')return null;
  return require('./workspaces.cjs').readProject(file,{id:workspace.id});
 }
 // A note in a project, found by its id (the id inside a notemind:<id> link), for links that should resolve inside the project first.
 async function resolveNote(id){
  if(typeof id!=='string'||!nmproject.isUuid(id))return null;
  for(const session of sessions().list()){
   if(session.closed)continue;
   try{const catalog=await session.catalogNow();if(catalog.notes.has(id.toLowerCase())||session.notes?.has(id.toLowerCase()))return nmproject.notePath(session.file,id.toLowerCase());}catch{}
  }
  return null;
 }
 return {convert,asContainer,resolveNote};
};
