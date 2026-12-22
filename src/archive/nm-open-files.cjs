'use strict';
// The one NmSessions of this process (open .nm files as working copies, docs/NM-FORMAT-v2.md section 7) and the one recovery
// helper that goes with it. main.cjs configures them with its dialogs; tests and the plain save path use the defaults.
const seal=require('./nm-seal.cjs'),fs=seal.fs,path=require('node:path');
const {NmSessions,keyOf}=require('./nm-session.cjs'),{ProjectSessions}=require('./nm-project-session.cjs'),{createRecovery}=require('./nm-recovery.cjs'),nmdoc=require('./nm-document.cjs');
let shared=null,projects=null,recovery=null,packMinutes=5,options={};
const configure=(next={})=>{options=next;shared=null;projects=null;recovery=null;return sessions();};
const sessions=()=>shared||=new NmSessions({workRoot:nmdoc.defaultWorkRoot(),packMinutes:()=>packMinutes,...options.sessions});
const recoverer=()=>recovery||=createRecovery({workRoot:sessions().workRoot,dialog:options.dialog,getWindow:options.getWindow,log:options.log,alive:options.alive});
// The open projects (docs/NM-FORMAT-v2.md section 8.2) share the document sessions' options, timers and dialogs.
const projectSessions=()=>projects||=new ProjectSessions({workRoot:nmdoc.defaultWorkRoot(),packMinutes:()=>packMinutes,beforeOpen:file=>recoverer().beforeOpen(file),...options.sessions});
const setPackMinutes=minutes=>{if(Number.isFinite(minutes)&&minutes>=1)packMinutes=minutes;};
// After a successful Save As to another path the old path's working copy is closed without packing (its changes are in the new file).
const releaseAfterSaveAs=async(oldPath,newPath)=>{if(typeof oldPath!=='string'||!oldPath||keyOf(oldPath)===keyOf(newPath))return false;const old=sessions().get(oldPath);if(!old)return false;await old.close({discard:true});return true;};
// Before a file or folder is renamed, moved, trashed or copied over: every live working copy at that path or under that folder gets its
// final pack (no questions asked) and is closed, so the file on disk holds everything typed and no session stays keyed to a path that is
// about to disappear. Nothing is closed unless every pack succeeded; a failure names the file and nothing moves.
// `leaveMissing`: a working copy whose file is already gone is left alone (recovery offers it at the next start). Returns the files settled.
const settleOpenCopies=async(source,{leaveMissing=false}={})=>{
 if(typeof source!=='string'||!source)return [];
 const base=keyOf(source),inside=file=>{const key=keyOf(file);return key===base||key.startsWith(base+path.sep);};
 let live=sessions().list().filter(session=>inside(session.file));
 if(leaveMissing)live=live.filter(session=>fs.existsSync(session.file));
 for(const session of live){
  if(session.readOnly)continue;
  try{await session.pack({reason:'save',interactive:false});}
  catch(error){throw Error('"'+path.basename(session.file)+'" could not be saved before this change: '+(error?.message||error)+'. Nothing was moved.');}
 }
 const settled=[];
 for(const session of live){
  try{await session.close({interactive:false});}
  catch(error){throw Error('"'+path.basename(session.file)+'" could not be saved before this change: '+(error?.message||error)+'. Nothing was moved.');}
  settled.push(session.file);
 }
 return settled;
};
// After a rename or move the settled files that were open are opened again at their new place, so lazy pictures keep loading and the
// next save needs no revision check. Best effort: a tab that cannot reopen simply opens its file again at the next use.
const reopenMoved=async(settled,source,target)=>{
 const from=path.resolve(source);
 for(const file of settled||[]){
  const relative=path.relative(from,path.resolve(file)),moved=relative?path.join(target,relative):target;
  try{await seal.adopt(moved);await sessions().open(moved);}catch{}
 }
};
// Changes that could not go into their file when a tab closed or NoteMind quit are offered as a new document there and then.
const offerKept=kept=>recoverer().kept(kept);
module.exports={offerKept,settleOpenCopies,reopenMoved,releaseAfterSaveAs,sessions,projectSessions,recoverer,configure,setPackMinutes};
