'use strict';
// Display copies of pictures kept on disk between sessions (image-previews.js, image-display.js). A note's view shows a large
// picture from a smaller copy made in the display worker; this keeps each copy, so the next time the note is opened (in this
// session or a later one) the copy is read from here instead of reading the original from the note and scaling it again.
//
// Nothing is written into notes: the copies live in <userData>/Picture Cache. A copy is named by its source's identity (the
// asset reference's digest: the hash of a picture's bytes, or of its place in a .nm file, which names the file, the entry, its
// CRC-32 and its size, so a changed picture never meets an old copy), the copy's size and its encoding. Originals are never
// stored or replaced here; every reader of a picture's own bytes still reads the note.
//
// The folder is kept under MAX_BYTES (oldest copies removed first), checked at start and after every PRUNE_EVERY writes.
const fsp=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
const seal=require('../archive/nm-seal.cjs');
const MAX_BYTES=2*1024*1024*1024,MAX_COPY_BYTES=16*1024*1024,PRUNE_EVERY=200;
const KEY=/^[a-f0-9]{64}-\d{1,5}x\d{1,5}-(jpeg|webp)-q\d{1,3}-(p3|srgb)$/;
const TYPES={jpeg:'image/jpeg',webp:'image/webp'};
function createPictureCache(root,{maxBytes=MAX_BYTES}={}){
 let writes=0,pruning=null;const touched=new Set();
 const file=key=>path.join(root,key.slice(0,2),key+'.'+(key.includes('-webp-')?'webp':'jpg'));
 const valid=key=>typeof key==='string'&&KEY.test(key);
 // A cheap check that a kept copy is whole: a JPEG starts FF D8 FF and ends FF D9; a WebP is RIFF, a size that matches the file, WEBP.
 function intact(key,b){
  if(key.includes('-webp-'))return b.length>=12&&b.toString('latin1',0,4)==='RIFF'&&b.readUInt32LE(4)+8===b.length&&b.toString('latin1',8,12)==='WEBP';
  return b.length>=5&&b[0]===0xff&&b[1]===0xd8&&b[2]===0xff&&b[b.length-2]===0xff&&b[b.length-1]===0xd9;
 }
 async function drop(key){if(!valid(key))return false;touched.delete(key);await fsp.rm(file(key),{force:true}).catch(()=>{});return true;}
 async function get(key){
  if(!valid(key))return null;
  try{
   const target=file(key),bytes=await fsp.readFile(target);
   if(!bytes.length||bytes.length>MAX_COPY_BYTES)return null;
   if(!intact(key,bytes)){await drop(key);return null;}   // a torn or damaged copy is removed, so it is made again
   // Recently used copies are the last to go: a hit marks the copy once per session.
   if(!touched.has(key)){touched.add(key);const now=new Date();void fsp.utimes(target,now,now).catch(()=>{});}
   return {bytes:new Uint8Array(bytes.buffer,bytes.byteOffset,bytes.byteLength),type:TYPES[/-(jpeg|webp)-/.exec(key)[1]]};
  }catch{return null;}
 }
 async function put(key,bytes){
  if(!valid(key)||!(bytes instanceof Uint8Array)||!bytes.byteLength||bytes.byteLength>MAX_COPY_BYTES)return false;
  const target=file(key),temp=target+'.'+randomUUID().slice(0,8)+'.part';
  try{await fsp.mkdir(path.dirname(target),{recursive:true});const handle=await fsp.open(temp,'wx');try{await handle.writeFile(bytes);await handle.sync();}finally{await handle.close();}await fsp.rename(temp,target);}
  catch{await fsp.rm(temp,{force:true}).catch(()=>{});return false;}
  if(++writes%PRUNE_EVERY===0)void prune();
  return true;
 }
 function prune(){
  if(pruning)return pruning;
  pruning=(async()=>{
   const found=[];let total=0;
   for(const folder of await fsp.readdir(root).catch(()=>[])){
    const dir=path.join(root,folder);
    for(const name of await fsp.readdir(dir).catch(()=>[])){
     const at=path.join(dir,name);try{const stat=await fsp.stat(at);if(!stat.isFile())continue;if(name.endsWith('.part')&&Date.now()-stat.mtimeMs>3600000){await fsp.rm(at,{force:true});continue;}found.push({at,size:stat.size,used:stat.mtimeMs});total+=stat.size;}catch{}
    }
   }
   if(total<=maxBytes)return;
   found.sort((a,b)=>a.used-b.used);
   for(const item of found){if(total<=maxBytes*0.9)break;await fsp.rm(item.at,{force:true}).catch(()=>{});total-=item.size;}
  })().finally(()=>{pruning=null;});
  return pruning;
 }
 return {get,put,drop,prune,file,valid};
}
function registerPictureCache(ipcMain,root){
 const cache=createPictureCache(root);
 // While a protected file is unlocked no display copy is kept: it would be a plain picture from inside it.
 ipcMain.handle('picture-cache-get',(_,key)=>seal.anyKeys()?null:cache.get(key));
 ipcMain.handle('picture-cache-put',(_,key,bytes)=>seal.anyKeys()?false:cache.put(key,bytes instanceof Uint8Array?bytes:null));
 ipcMain.handle('picture-cache-drop',(_,key)=>cache.drop(key));
 setTimeout(()=>void cache.prune().catch(()=>{}),30000).unref?.();
 return cache;
}
module.exports={createPictureCache,registerPictureCache,MAX_BYTES,KEY};
