'use strict';
// The name of a password protected project (docs/NM-FORMAT-v2.md sections 8.2 and 11): the real one is project.json "name", inside
// the encryption, and the file has a neutral one. For the password window (protect.cjs) and Rename and Save As (projects.cjs).
const fs=require('node:fs/promises'),path=require('node:path');
const nmproject=require('../archive/nm-project.cjs'),working=require('../archive/nm-working.cjs'),{look,alike,settleFile}=require('../archive/replace-file.cjs');
const NEUTRAL=nmproject.NEUTRAL;
const stemOf=file=>path.basename(file,path.extname(file));
const sameName=(a,b)=>a.normalize('NFC').toLowerCase()===b.normalize('NFC').toLowerCase();
const isNeutral=stem=>/^Protected Project( \d+)?$/i.test(stem);
// Whether the file still shows its project's name: it has no name inside yet, or its own name is that name.
const shows=(file,inner)=>!isNeutral(stemOf(file))&&(!inner||sameName(stemOf(file),inner));

// The rule for a project's name in New Project and Rename Project.
function checkName(value){
 const name=String(value||'').trim();
 if(!name||/[\\/:*?"<>|]/.test(name)||name==='.'||name==='..')throw Error('Choose a name without slashes or other special characters.');
 if(name.length>200)throw Error('Use a name of at most 200 characters.');
 return name;
}
// The file name (without extension) that a name from inside a project gets back: no special characters, at most 200 bytes.
function stemFor(name,fallback){
 let stem='';
 for(const char of String(name||'').replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').trim()){if(Buffer.byteLength(stem+char)>200)break;stem+=char;}
 stem=stem.replace(/[. ]+$/,'');
 return stem||fallback;
}
// The name inside an unprotected or unlocked project, or null.
async function innerName(file){
 const {archive,project}=await nmproject.readContainer(file);await archive.close();
 return typeof project.name==='string'&&project.name?project.name:null;
}
// Write (or with null remove) the name inside `file` through its working copy. The session that is open here is used and kept.
async function writeName(sessions,file,name){
 const held=sessions.get(file),session=held||await sessions.open(file);
 const put=value=>session.edit(project=>{if(value===null||value===undefined)delete project.name;else project.name=value;});
 try{
  const before=session.project.name;
  await put(name);
  try{if((await session.pack({reason:'save',interactive:true,overwrite:false}))?.discarded)throw Error('The project could not be written. Nothing was changed.');}
  catch(error){await put(before).catch(()=>{});throw error;}
 }catch(error){if(!held)await session.close({discard:true}).catch(()=>{});throw error;}
 if(held)return;
 const result=await session.close({interactive:true});
 if(result?.kept||result?.discarded)throw Error('The project could not be written. Nothing was changed.');
}
const candidate=(folder,stem,n)=>path.join(folder,(n===1?stem:stem+' '+n)+'.nmpr');
const isFree=file=>fs.lstat(file).then(()=>false,error=>{if(error.code==='ENOENT')return true;throw error;});
// The first free file name `stem`, `stem 2`, ... in `folder`.
async function freeFile(folder,stem=NEUTRAL){
 for(let n=1;;n++){const file=candidate(folder,stem,n);if(await isFree(file))return file;}
}
// Move the project file to the first free of `stem`, `stem 2`, ... beside it and return where it is. The rename takes
// only a free name, so nothing is ever replaced, and is one step: there is one project file at any time.
// `before(target)` runs before each name is taken.
// A rename can fail after it took effect (a network share that loses the reply).
async function moveFree(file,stem,before){
 // Pictures listed from the project are read at its new place, as after a rename (move-entry.cjs).
 const moved=target=>{require('../archive/lazy-assets.cjs').rememberMove(file,target);settleFile(file);return target;};   // no record keeps the old name
 for(let n=1;;n++){
  const target=candidate(path.dirname(file),stem,n);
  if(sameName(target,file))return file;
  if(!await isFree(target))continue;
  await before?.(target);
  const made=look(file);
  try{await working.renameWithRetry(file,target,{free:true});}
  catch(error){
   if(!look(file)&&alike(look(target),made))return moved(target);
   if(error.code==='EEXIST')continue;
   throw error;
  }
  return moved(target);
 }
}
module.exports={NEUTRAL,sameName,stemOf,isNeutral,shows,checkName,stemFor,innerName,writeName,freeFile,moveFree};
