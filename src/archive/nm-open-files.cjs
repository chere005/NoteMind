'use strict';
// The one NmSessions of this process (open .nm files as working copies, docs/NM-FORMAT-v2.md section 7) and the one recovery
// helper that goes with it. main.cjs configures them with its dialogs; tests and the plain save path use the defaults.
const seal=require('./nm-seal.cjs'),fs=seal.fs,path=require('node:path');
const {NmSessions,keyOf}=require('./nm-session.cjs'),{ProjectSessions}=require('./nm-project-session.cjs'),{createRecovery}=require('./nm-recovery.cjs'),nmdoc=require('./nm-document.cjs'),working=require('./nm-working.cjs'),replacing=require('./replace-file.cjs');
let shared=null,projects=null,recovery=null,packMinutes=5,options={};
const configure=(next={})=>{options=next;replacing.setOnKept(next.dialog?.showMessageBox?onKept:null);shared=null;projects=null;recovery=null;return sessions();};
// Ink this version cannot show stays in the file and goes along with every copy; the person is told, or a drawing would seem to be empty.
const onUnreadInk=({file,problems,attachments})=>{
 const {dialog,getWindow}=options;if(!dialog?.showMessageBox)return;
 const lines=problems.map(({key,page,reason})=>{const name=attachments[key]?.title||String(key||'').split('/').pop();return (page?'Page '+page+' of "'+name+'"':'"'+name+'"')+': '+reason;});
 const box={type:'warning',title:'Ink Not Shown',message:'Some ink in "'+path.basename(file,path.extname(file))+'" cannot be shown.',detail:lines.slice(0,8).join('\n')+(lines.length>8?'\n…':'')+'\n\nIt stays in the file as it is, and goes along when you save the Notepad as another .nm file.',buttons:['OK'],noLink:true},win=getWindow?.();
 void Promise.resolve(win&&!win.isDestroyed?.()?dialog.showMessageBox(win,box):dialog.showMessageBox(box)).catch(()=>{});
};
// Another program wrote to a file while it was being replaced. Both versions are there, and the person is told which is which (replace-file.cjs).
const onKept=({file,copy,error,unsaved})=>{
 const {dialog,getWindow,log}=options,name=path.basename(file);log?.('Changed during a save: '+file+' -> '+copy+(error?' '+error.message:''));
 const box={type:'warning',title:'File Changed Outside NoteMind',message:'Another program wrote to "'+name+'" while NoteMind was saving it.',detail:(unsaved?'"'+name+'" stays as it is now. Another version of it':'What NoteMind saved is in "'+name+'". What the other program wrote')+' is '+(error?'here, because it could not be put beside it:\n'+copy:'in "'+path.basename(copy)+'" in the same folder.'),buttons:['OK'],noLink:true},win=getWindow?.();
 void Promise.resolve(win&&!win.isDestroyed?.()?dialog.showMessageBox(win,box):dialog.showMessageBox(box)).catch(()=>{});
};
const sessions=()=>shared||=new NmSessions({workRoot:nmdoc.defaultWorkRoot(),packMinutes:()=>packMinutes,onUnreadInk,...options.sessions});
// `run(file,box)` makes what was left for a file under the password it had before readable again (main/protect.cjs, which can ask for one).
// `left(box)` offers at a start what was left for protected files that are gone.
let earlier=null,gone=null;const onEarlier=(run,left)=>{earlier=run;gone=left;};
const recoverer=()=>recovery||=withBeside(createRecovery({workRoot:sessions().workRoot,dialog:options.dialog,getWindow:options.getWindow,log:options.log,alive:options.alive,earlier:(...args)=>earlier?.(...args),gone:box=>gone?.(box),onWaiting}));
// What a save beside the file left there is settled with the rest. Answered with Later, it is not asked about again until the person asks.
const withBeside=made=>{
 const later=new Set(),act=async(entry,again)=>{if(later.has(entry.folder)&&!again)return {action:'later'};const result=await made.act(entry);if(result.action==='later')later.add(entry.folder);return result;};
 return {...made,beforeOpen:async(file,{again=false}={})=>{
  replacing.settleLeft();replacing.settleBeside(require('node:path').dirname(file));
  const results=await made.beforeOpen(file,{again}),beside=await require('./nm-save-beside.cjs').clearLeft(file,{ask:entry=>act(entry,again)});
  if(beside.some(result=>result.action==='later'))onWaiting(file,true);return [...results,...beside];
 }};
};
// Unsaved changes that were answered with Later: the tab shows the file without them, and says so (renderer/waiting-changes.js).
const onWaiting=(file,waiting)=>{const win=options.getWindow?.();if(win&&!win.isDestroyed?.())win.webContents?.send('recovery:waiting',{file,waiting});};
// The person asks for them. What the tab has goes into the file first; it reads the file again afterwards. False: they still wait.
const askWaiting=async file=>{
 const note=require('./nm-project.cjs').parseNotePath(file),at=note?.file||file,settled=await settleOpenCopies(at,{reopen:true});
 try{return !(await recoverer().beforeOpen(at,{again:true})).some(result=>result.action==='later');}finally{await reopenMoved(settled,at,at);}
};
// The open projects (docs/NM-FORMAT-v2.md section 8.2) share the document sessions' options, timers and dialogs.
const projectSessions=()=>projects||=new ProjectSessions({workRoot:nmdoc.defaultWorkRoot(),packMinutes:()=>packMinutes,onUnreadInk,beforeOpen:file=>recoverer().beforeOpen(file),...options.sessions});
// Where a copy finds ink it was not given: the documents and projects that are open.
nmdoc.inkSource.find=async(id,options)=>{for(const manager of [shared,projects]){const found=await manager?.findInk(id,options);if(found)return found;}return null;};
nmdoc.inkSource.dangling=id=>[shared,projects].some(manager=>manager?.isDangling(id));
const setPackMinutes=minutes=>{if(Number.isFinite(minutes)&&minutes>=1)packMinutes=minutes;};
// After a successful Save As to another path the old path's working copy is closed without packing (its changes are in the new file).
// The bytes of `doc` as a .nm without a password. They are made below a folder that is encrypted with a key nobody else has, so none of the text is
// on disk in the clear, whatever happens here.
const unprotectedBytes=async(doc,options)=>{
 const nodeFsp=require('node:fs/promises'),root=await nodeFsp.realpath(await nodeFsp.mkdtemp(path.join(require('node:os').tmpdir(),'notemind-save-'))),salt=await seal.create(require('node:crypto').randomUUID());
 try{
  seal.cover(root,salt);const file=path.join(root,'copy.nm'),own=new NmSessions({workRoot:path.join(root,'open'),tempDirectory:root,setTimer:()=>null,clearTimer(){}});
  const {session}=await own.save(doc,file,{...options,pack:true,replaceAll:true,interactive:false});await session.close({interactive:false});return await seal.fsp.readFile(file);
 }finally{seal.uncover(root);seal.forget(salt);await nodeFsp.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:50}).catch(()=>{});}
};
const releaseAfterSaveAs=async(oldPath,newPath)=>{
 if(typeof oldPath!=='string'||!oldPath||keyOf(oldPath)===keyOf(newPath))return false;
 const old=sessions().get(oldPath);if(!old)return false;
 await sessions().get(newPath)?.takeKept(old.folder);await old.close({discard:true});return true;
};
// Before a file or folder is renamed, moved, trashed or copied over: every live working copy at that path or under that folder, a note's
// or a project's, gets its final pack (no questions asked) and is closed, so the file on disk holds everything typed and no session stays
// keyed to a path that is about to disappear. Nothing is closed unless every pack succeeded; a failure names the file and nothing moves.
// `leaveMissing`: a working copy whose file is already gone is left alone (recovery offers it at the next start). `reopen`: reopenMoved
// follows, so the pictures Undo can bring back wait for it, and a project with files open in other programs is packed but stays open: those
// programs go on saving into its working folder. Returns the files settled that a window has open.
const waiting=new Map();   // settled file -> the folder that stepped aside
const openCopies=source=>{
 const base=keyOf(source),inside=file=>{const key=keyOf(file);return key===base||key.startsWith(base+path.sep);};
 return [...sessions().list(),...projectSessions().list()].filter(session=>inside(session.file));
};
// Before a file or folder is duplicated: every open note and project there is packed, so the copy holds everything typed. They stay open.
// One whose file is gone is no part of the copy; its text stays in its tab.
const packOpenCopies=async source=>{
 for(const session of openCopies(source))if(!session.readOnly&&(!session.exists||fs.existsSync(session.file)))try{await session.pack({reason:'save',interactive:false});}
 catch(error){throw Error('"'+path.basename(session.file)+'" could not be saved before this change: '+String(error?.message||error).replace(/\.$/,'')+'. Nothing was duplicated.');}
};
const settleOpenCopies=async(source,{leaveMissing=false,reopen=false}={})=>{
 if(typeof source!=='string'||!source)return [];
 let live=openCopies(source);
 if(leaveMissing)live=live.filter(session=>fs.existsSync(session.file));
 // A program that has one of a project's files open goes on writing into the working folder, which is deleted unless the project stays open.
 for(const session of live)for(const {shown} of session.openFiles?.values()||[])if(await working.inUse(shown,{remove:!reopen}))throw Error('"'+path.basename(shown)+'" from the project "'+path.basename(session.file,path.extname(session.file))+'" is open in another program. Close it there first. Nothing was moved.');
 for(const session of live){
  if(session.readOnly)continue;
  try{await session.pack({reason:'save',interactive:false});}
  catch(error){throw Error('"'+path.basename(session.file)+'" could not be saved before this change: '+(error?.message||error)+'. Nothing was moved.');}
 }
 const settled=[];
 for(const session of live){
  if(reopen&&!session.readOnly&&session.openFiles?.size){settled.push(session.file);continue;}
  const open=!session.listing;
  try{const {aside=null}=await session.close({interactive:false,handOver:reopen&&open});if(reopen&&open)waiting.set(keyOf(session.file),aside);}
  catch(error){await reopenMoved(settled,source,source);throw Error('"'+path.basename(session.file)+'" could not be saved before this change: '+(error?.message||error)+'. Nothing was moved.');}
  if(open)settled.push(session.file);
 }
 return settled;
};
// After a rename or move the settled files that were open are opened again at their new place, or where they still are when it failed, so
// that the next save needs no revision check. Best effort: a tab that cannot reopen simply opens its file again at the next use.
const reopenMoved=async(settled,source,target)=>{
 const from=path.resolve(source);
 for(const file of settled||[]){
  const relative=path.relative(from,path.resolve(file)),moved=relative?path.join(target,relative):target,aside=waiting.get(keyOf(file));waiting.delete(keyOf(file));
  try{
   await seal.adopt(moved);await projectSessions().get(file)?.movedTo(moved);   // it stayed open
   const session=await (/\.nmpr$/i.test(moved)?projectSessions():sessions()).open(moved);
   if(aside)await session.takeKept(aside);
  }catch{}
  if(aside)await working.removeFolder(aside);
 }
};
// Changes that could not go into their file when a tab closed or NoteMind quit are offered as a new document there and then.
const offerKept=kept=>recoverer().kept(kept);
const sessionOf=file=>{const note=require('./nm-project.cjs').parseNotePath(file);return {note,session:note?projectSessions().get(note.file):sessions().get(file)};};
const behind=async file=>await sessionOf(file).session?.behind()||null;
// What a closing does about `file`, whose changes got no further than its working copy: {why, offer}. `why`: Session.behind. `offer`: 'asks' (another
// question comes, with Save As…: offerKept when NoteMind `ends`, main.cjs document-closed and the pack for a closed `tab`), 'written' (nothing is behind
// any more), or null: the window has to name it. `clean`: the page knows of nothing behind, so a file that can be written is left to the closing itself.
const closingOffer=async(file,{tab=false,ends=true,clean=false}={})=>{
 const {note,session}=sessionOf(file);if(!session)return {why:null,offer:null};
 const why=await session.behind(),asks=error=>recoverer().offers({file:session.file,folder:session.folder,code:error.code,failed:true});
 if(why==='changed'||why==='missing'){
  if(tab?session.manager.resolveConflict:ends&&await asks({code:'TARGET_CHANGED'}))return {why,offer:'asks'};
  session.told=why;return {why,offer:null};
 }
 if(!why&&clean)return {why,offer:null};
 if(!ends&&!tab){if(!why)session.schedule();return {why,offer:why?null:'written'};}
 if(tab&&note)return {why,offer:null};
 try{
  await session.pack({reason:'save',interactive:false});const state=working.readState(session.folder);
  return {why,offer:!session.readOnly&&state&&!working.later(state.changed,state.packed)&&fs.existsSync(session.file)?'written':null};
 }catch(error){return {why,offer:(!tab||error.code==='FILE_READ_ONLY')&&await asks(error)?'asks':null};}
};
module.exports={behind,closingOffer,askWaiting,onEarlier,offerKept,packOpenCopies,unprotectedBytes,settleOpenCopies,reopenMoved,releaseAfterSaveAs,sessions,projectSessions,recoverer,configure,setPackMinutes};
