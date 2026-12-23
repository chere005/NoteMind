'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
// Which of these files are gone for good, and which sit on a volume that is not mounted right now.
// gone: stat said ENOENT/ENOTDIR on a mounted volume. offline: the drive or share itself is missing; those files are
// hidden but never forgotten. Anything else (EACCES, EPERM, a timeout) says nothing about the file and is left alone.
const volumeOf=file=>{
 if(/^(?:[a-z]:[\\/]|\\\\)/i.test(file))return path.win32.parse(file).root;
 // macOS; then Linux: a drive the desktop mounts for its user (the folder goes when the drive does), or a share opened in the file manager.
 const match=/^(\/Volumes\/[^/]+)(?:\/|$)/.exec(file)||/^((?:\/run)?\/media\/[^/]+\/[^/]+|\/run\/user\/\d+\/gvfs\/[^/]+)\//.exec(file);return match?match[1]:null;
};
const absent=error=>!!error&&(error.code==='ENOENT'||error.code==='ENOTDIR');
// Cache root checks for one scan only. A missing sync folder can sit on a mounted volume.
function fileProbe({stat=fs.stat,documents=null}={}){
 const volumes=new Map();
 const mounted=volume=>{if(!volumes.has(volume))volumes.set(volume,stat(volume).then(()=>true,error=>!absent(error)));return volumes.get(volume);};
 const roots=documents?[documents,require('./path-key.cjs').physicalPath(documents)]:[];
 return async file=>{
  try{await stat(file);return;}
  catch(error){if(!absent(error))return;}
  const volume=volumeOf(file);
  if(volume&&!(await mounted(volume)))return 'offline';
  for(const root of roots){
   const rel=path.relative(root,file);
   if(rel!=='..'&&!rel.startsWith('..'+path.sep)&&!path.isAbsolute(rel)&&!(await mounted(root)))return 'offline';
  }
  return 'gone';
 };
}
async function presence(files,options){
 const result={gone:[],offline:[]},probe=fileProbe(options);
 for(const file of (Array.isArray(files)?files:[]).slice(0,500)){
  if(typeof file!=='string'||!path.isAbsolute(file))continue;
  const status=await probe(file);
  if(status)result[status].push(file);
 }
 return result;
}
// For a list of recent files: whether one can be opened now, and if not, whether only its drive or share is away.
const isAway=async(file,options)=>await fileProbe(options)(file)==='offline';
const recentState=async file=>{const exists=await fs.access(file).then(()=>true,()=>false);return {exists,...(!exists&&await isAway(file)?{away:true}:{})};};
const awayText=file=>'"'+path.basename(file)+'" is on a drive that is not connected.';
module.exports={presence,volumeOf,fileProbe,isAway,recentState,awayText};
