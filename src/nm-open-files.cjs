'use strict';
// The one NmSessions of this process (open .nm files as working copies, docs/NM-FORMAT-v2.md section 7) and the one recovery
// helper that goes with it. main.cjs configures them with its dialogs; tests and the plain save path use the defaults.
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
module.exports={releaseAfterSaveAs,sessions,projectSessions,recoverer,configure,setPackMinutes};
