// The real open, save, rename, trash and undo code of main.cjs, cut from its source and run in Node on a temporary library with a stubbed
// Recycle Bin and dialogs. Used by test/library-fixes-*.test.cjs.
const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const main=require.resolve('../src/main/main.cjs'),relative=require('node:module').createRequire(main);
const cut=(source,from,to)=>{const start=source.indexOf(from),end=source.indexOf(to,start+from.length);if(start<0||end<0)throw Error('main.cjs no longer has "'+(start<0?from:to)+'".');return source.slice(start,end);};
async function library(t){
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-library-fixes-'))),before=process.env.NOTEMIND_DATA;
 process.env.NOTEMIND_DATA=path.join(root,'data');
 const {NotesStore,digest,resolveTitleOf}=relative('./notes-store.cjs'),nmFiles=relative('../archive/nm-open-files.cjs'),revisions=relative('./file-revision-cache.cjs').shared;
 const sessions=nmFiles.configure({sessions:{workRoot:path.join(root,'data','open'),tempDirectory:root}});revisions.setResolver((file,expected)=>sessions.revisionCheck(file,expected));
 const notes=path.join(root,'Notes'),bin=path.join(root,'bin'),dialogs=[],answers=[];await fs.mkdir(notes);await fs.mkdir(bin);
 const store=new NotesStore(path.join(root,'data','notes-library'),path.join(root,'data','note-recovery'),()=>notes);
 const projectService=relative('./projects.cjs')(path.join(root,'data'),path.join(root,'data','workspaces')),handlers=new Map(),ipcMain={handle:(name,run)=>handlers.set(name,run)};
 const dialog={showMessageBox:async(...args)=>{const options=args.at(-1);dialogs.push(options);const answer=answers.shift();return {response:answer===undefined?options.cancelId??0:typeof answer==='number'?answer:options.buttons.indexOf(answer)};},showOpenDialog:async()=>({canceled:false,filePaths:[dialog.picked]}),showSaveDialog:async()=>({canceled:false,filePath:dialog.picked})};
 let trashed=0;const shell={trashItem:async file=>{const to=path.join(bin,(trashed++)+'-'+path.basename(file));await fs.rename(file,to);shell.last={file,to};}};
 // The file is put back from the system Recycle Bin, behind NoteMind's back.
 shell.putBack=async({file,to}=shell.last)=>{await fs.mkdir(path.dirname(file),{recursive:true});await fs.rename(to,file);return file;};
 const context=vm.createContext({fs,path,process,Buffer,console,structuredClone,setTimeout,clearTimeout,digest,resolveTitleOf,...relative('./path-key.cjs'),notesStore:store,nmFiles,projectService,ipcMain,dialog,shell,win:null,notice(){},notesIPC:{send(){}},fileOperationRequests:{run:job=>job()},app:{getPath:()=>path.join(root,'data')},projectHome:path.join(root,'data'),require:relative});
 const source=await fs.readFile(main,'utf8');
 vm.runInContext([
  cut(source,'const trashNotepad=','const fileOperationRequests='),
  cut(source,"const MISSING_FILE_REVISION=","ipcMain.handle('open',"),
  cut(source,"ipcMain.handle('choose-folder',","ipcMain.handle('list-folder',"),
  cut(source,'const virtualNote=','const projectContainsPath='),
  cut(source,"ipcMain.handle('create-folder',",'const projectContainsPath='),
  cut(source,"ipcMain.handle('rename-entry',",'const ownsPadEvent='),
  cut(source,"ipcMain.handle('file-history',","ipcMain.handle('reveal-path',"),
  cut(source,'const documentWrites=',"ipcMain.handle('save',"),
  'globalThis.exported={openPath,saveDocument,fileActions,trashNotepad};',
 ].join('\n'),context);
 const {openPath,saveDocument,fileActions,trashNotepad}=context.exported;
 relative('./project-ipc.cjs')({ipcMain,dialog,getWin:()=>null,nmFiles,projectService,notesStore:store});
 t.after(async()=>{for(const group of [nmFiles.projectSessions(),nmFiles.sessions()])for(const session of group.list())await session.close({discard:true}).catch(()=>{});nmFiles.configure();revisions.setResolver(null);revisions.clear();if(before===undefined)delete process.env.NOTEMIND_DATA;else process.env.NOTEMIND_DATA=before;await fs.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});});
 const h={root,notes,store,nmFiles,projectService,dialogs,answers,shell,dialog,fileActions,trashNotepad,open:openPath,save:saveDocument,run:(name,...args)=>handlers.get(name)(null,...args)};
 // A new .nm in the notes folder (or at an absolute path), as the app saves it.
 h.note=async(name,text)=>{const file=path.resolve(notes,name);await fs.mkdir(path.dirname(file),{recursive:true});dialog.picked=file;return saveDocument({text,assets:{},meta:{}},true);};
 h.edit=(doc,text,options={})=>saveDocument({...doc,text},false,!!options.automatic);
 h.close=async file=>{const inside=relative('../archive/nm-project.cjs').parseNotePath(file);await (inside?nmFiles.projectSessions().get(inside.file)?.notes?.get(inside.id):nmFiles.sessions().get(file))?.close();};
 h.text=async file=>(await relative('../archive/nm-document.cjs').read(file,{assets:'inline'})).text;
 h.exists=file=>fs.stat(file).then(()=>true,()=>false);
 // A container project holding one note with `versions` saved versions; its note is closed again.
 h.project=async(name,texts)=>{const project=await projectService.create(path.join(notes,name)),made=await h.run('project-new-note',project.file,[],'Plan');let doc=await openPath(made.path);for(const text of texts)doc=await h.edit(doc,text);await h.close(made.path);return {project,...made,doc};};
 h.history=async id=>{const list=await store.versions(id),texts=[];for(const version of list)texts.push((await store.versionDoc(id,version.id)).text);return texts;};
 return h;
}
module.exports={library,cut};
