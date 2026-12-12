'use strict';
const fs=require('node:fs/promises'),path=require('node:path');
// Which of these files are gone for good, and which sit on a volume that is not mounted right now.
// gone: stat said ENOENT/ENOTDIR on a mounted volume. offline: the drive or share itself is missing; those files are
// hidden but never forgotten. Anything else (EACCES, EPERM, a timeout) says nothing about the file and is left alone.
const volumeOf=file=>{
 if(/^(?:[a-z]:[\\/]|\\\\)/i.test(file))return path.win32.parse(file).root;
 const match=/^(\/Volumes\/[^/]+)(?:\/|$)/.exec(file);return match?match[1]:null;
};
const absent=error=>!!error&&(error.code==='ENOENT'||error.code==='ENOTDIR');
async function presence(files,{stat=fs.stat}={}){
 const gone=[],offline=[],volumes=new Map();
 const mounted=volume=>{if(!volumes.has(volume))volumes.set(volume,stat(volume).then(()=>true,error=>!absent(error)));return volumes.get(volume);};
 for(const file of (Array.isArray(files)?files:[]).slice(0,500)){
  if(typeof file!=='string'||!path.isAbsolute(file))continue;
  try{await stat(file);}
  catch(error){
   if(!absent(error))continue;
   const volume=volumeOf(file);
   if(volume&&!(await mounted(volume)))offline.push(file);else gone.push(file);
  }
 }
 return {gone,offline};
}
module.exports={presence,volumeOf};
