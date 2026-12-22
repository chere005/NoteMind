'use strict';
// Moving a file or folder, also to another drive. There the system cannot rename: the item is copied to a temporary name beside the
// target, flushed, compared with the original and given its name, and only then is the original removed. When a step fails, the copy
// is removed and the original stays as it was.
const fs=require('node:fs/promises'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const {renameWithRetry}=require('./nm-working.cjs');
const hidden=file=>path.join(path.dirname(file),'.'+randomUUID()+'.tmp');   // the library and the sidebar skip this name
async function free(target){try{await fs.lstat(target);}catch(error){if(error.code==='ENOENT')return;throw error;}throw Object.assign(Error('An item already exists at '+target),{code:'EEXIST'});}
// Every name below `root` with `fact(file, stat)` for its files, as one text to compare.
async function describe(root,fact){
 const lines=[];
 const look=async name=>{
  const file=path.join(root,name),stat=await fs.lstat(file,{bigint:true});
  if(stat.isDirectory()){lines.push(name+'\0folder');for(const child of (await fs.readdir(file)).sort())await look(path.join(name,child));}
  else lines.push(name+'\0'+(stat.isSymbolicLink()?'link '+await fs.readlink(file):await fact(file,stat)));
 };
 await look('');return lines.join('\n');
}
const stamps=root=>describe(root,(_,stat)=>stat.size+' '+stat.mtimeNs);
const contents=root=>describe(root,async file=>{
 const handle=await fs.open(file,'r'),hash=createHash('sha256'),piece=Buffer.allocUnsafe(1024*1024);
 try{for(;;){const {bytesRead}=await handle.read(piece,0,piece.length,null);if(!bytesRead)return hash.digest('hex');hash.update(piece.subarray(0,bytesRead));}}finally{await handle.close();}
});
const flush=root=>describe(root,async file=>{let handle;try{handle=await fs.open(file,'r+');await handle.sync();}catch(error){if(!['EPERM','EACCES'].includes(error.code))throw error;}finally{await handle?.close();}});   // a read-only file cannot be flushed
const remove=file=>fs.rm(file,{recursive:true,force:true,maxRetries:5,retryDelay:50});
// Copy to a name that is free, and compare. Nothing is left of a copy that fails.
async function copyChecked(source,target){
 const before=await stamps(source);
 try{
  await fs.cp(source,target,{recursive:true,force:false,errorOnExist:true,preserveTimestamps:true,verbatimSymlinks:true});
  await flush(target);
  if(await contents(target)!==await contents(source)||await stamps(source)!==before)throw Error('The item changed while it was being moved. Try again.');
 }catch(error){if(error.code!=='ERR_FS_CP_EEXIST')await remove(target).catch(cleanup=>{error.moveCleanupError=cleanup.message;});throw error;}
 return before;
}
// Take an item that has been copied out of the way in one step: Windows refuses while anything in it is open, before a file is gone.
// Resolves to {drop, back}: remove it, or give it its name back.
async function setAside(source,before){
 const aside=hidden(source),back=()=>renameWithRetry(aside,source);
 await renameWithRetry(source,aside);
 const same=()=>stamps(aside).then(now=>now===before,()=>false);
 if(!await same()){await back();throw Error('The item changed while it was being moved. Try again.');}
 return {back,drop:async()=>{try{await remove(aside);}catch(error){if(await same())throw error;}}};   // once a part is gone, the copy is the item
}
// Pictures listed from a moved file are read at its new place (lazy-assets.cjs).
async function moveEntry(source,target){await move(source,target);require('./lazy-assets.cjs').rememberMove(source,target);}
async function move(source,target){
 try{await renameWithRetry(source,target,{before:()=>free(target)});return;}catch(error){if(error.code!=='EXDEV')throw error;}
 const temp=hidden(target),before=await copyChecked(source,temp);let published=null,original=null;
 try{
  const copy=await stamps(temp);
  await renameWithRetry(temp,target,{before:()=>free(target)});published=copy;
  original=await setAside(source,before);await original.drop();
 }catch(error){
  // The copy goes only while the original is in its place and nobody has changed the copy.
  try{await original?.back();if(!published)await remove(temp);else{await fs.lstat(source);if(await stamps(target)===published)await remove(target);}}
  catch(cleanup){error.moveCleanupError=cleanup.message;}
  throw error;
 }
}
module.exports={moveEntry,copyChecked,setAside,remove};
