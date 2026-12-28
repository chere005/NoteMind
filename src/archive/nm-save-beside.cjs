'use strict';
// A .nm is saved through its working copy in NoteMind's data folder. When that disk is full, one save makes the working copy beside the file instead:
// the file may be on a disk with room. The same sessions write it, so what they carry over and refuse is the same.
const path=require('node:path'),fsp=require('node:fs/promises'),{randomUUID}=require('node:crypto');
async function hasRoom(folder){
 const file=path.join(folder,'.room-'+randomUUID());
 try{await fsp.mkdir(folder,{recursive:true});await fsp.writeFile(file,Buffer.alloc(1024*1024));return true;}catch{return false;}finally{await fsp.rm(file,{force:true}).catch(()=>{});}
}
// Resolves to {revision, packed}. The open working copy of the file, older than `doc`, is let go.
async function saveBeside(doc,file,{sessions,readRaw,replaceAll=false}){
 const {NmSessions}=require('./nm-session.cjs'),shared=sessions.get(file);
 if(shared&&!replaceAll&&await fsp.access(file).then(()=>true,()=>false)&&!await sessions.revisionCheck(file,doc.revision))throw Error('The file changed outside this window. Your draft is safe. Reload it or use Save As to keep both.');
 const root=await fsp.realpath(await fsp.mkdtemp(path.join(path.dirname(file),'.notemind-save-')));
 try{
  const own=new NmSessions({workRoot:path.join(root,'open'),tempDirectory:root,setTimer:()=>null,clearTimer(){}});
  const {session,packed}=await own.save(doc,file,{pack:true,replaceAll,readRaw,interactive:false}),revision=session.revision;
  await session.close({interactive:false});if(shared)await shared.close({discard:true});
  return {revision,packed};
 }finally{await fsp.rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:50});}
}
module.exports={hasRoom,saveBeside};
