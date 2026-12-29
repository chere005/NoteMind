'use strict';
// Moving a file or folder, also to another drive. There the system cannot rename: the item is copied to a temporary name beside the
// target, flushed, compared with the original and given its name, and only then is the original removed. When a step fails, the copy
// is removed and the original stays as it was.
const fs=require('node:fs/promises'),path=require('node:path'),{createHash,randomUUID}=require('node:crypto');
const {renameWithRetry}=require('./nm-working.cjs');
const hidden=file=>path.join(path.dirname(file),'.'+randomUUID()+'.tmp');   // the library and the sidebar skip this name
async function free(target){try{await fs.lstat(target);}catch(error){if(error.code==='ENOENT')return;throw error;}throw Object.assign(Error('An item already exists at '+target),{code:'EEXIST'});}
// On exFAT and FAT32 macOS keeps a file's attributes (tags, comments) in ._name beside it. They are not moved, and a copy there has
// some of its own. Only a file with the system's header counts: any other ._name is the user's.
async function attributes(file){
 let handle;
 try{if(!(await fs.lstat(file)).isFile())return false;handle=await fs.open(file,'r');const head=Buffer.alloc(4);await handle.read(head,0,4,0);return head.readUInt32BE(0)===0x00051607;}
 catch{return false;}finally{await handle?.close();}
}
// The names in `folder` that are moved: all but, on a Mac, the attributes of a name that is there too. Elsewhere every file is one.
async function children(folder){
 const all=await fs.readdir(folder);if(process.platform!=='darwin')return all;
 const there=new Set(all.map(name=>name.normalize('NFC'))),kept=[];
 for(const name of all)if(!(name.startsWith('._')&&there.has(name.slice(2).normalize('NFC'))&&await attributes(path.join(folder,name))))kept.push(name);
 return kept;
}
// exFAT and HFS+ list accented names decomposed, so names are compared composed. Two that are then alike both stay in the list.
const order=(a,b)=>{const x=a.normalize('NFC'),y=b.normalize('NFC');return x<y?-1:x>y?1:a<b?-1:a>b?1:0;};
// exFAT and FAT32 find a name they list only in its other Unicode form for some calls (exFAT: unlink, rmdir; FAT32: rename). While
// the name as given is there but `act` does not find it, `act` gets the other forms.
async function byName(file,act){
 try{return await act(file);}catch(error){
  const name=path.basename(file),others=new Set([name.normalize('NFC'),name.normalize('NFD')]);others.delete(name);
  if(error.code!=='ENOENT'||!others.size||!await fs.lstat(file).then(()=>true,()=>false))throw error;
  for(const other of others)try{return await act(path.join(path.dirname(file),other));}catch(again){if(again.code!=='ENOENT')throw again;}
  throw error;
 }
}
// Every name below `root` with `fact(file, stat)` for its files, as one text to compare.
async function describe(root,fact){
 const lines=[];
 const look=async(name,shown)=>{
  const file=path.join(root,name),stat=await fs.lstat(file,{bigint:true});
  if(stat.isDirectory()){lines.push(shown+'\0folder');for(const child of (await children(file)).sort(order))await look(path.join(name,child),shown+'/'+child.normalize('NFC'));}
  else lines.push(shown+'\0'+(stat.isSymbolicLink()?'link '+await fs.readlink(file):await fact(file,stat)));
 };
 await look('','');return lines.join('\n');
}
const stamps=root=>describe(root,(_,stat)=>stat.size+' '+stat.mtimeNs);
const contents=root=>describe(root,async file=>{
 const handle=await fs.open(file,'r'),hash=createHash('sha256'),piece=Buffer.allocUnsafe(1024*1024);
 try{for(;;){const {bytesRead}=await handle.read(piece,0,piece.length,null);if(!bytesRead)return hash.digest('hex');hash.update(piece.subarray(0,bytesRead));}}finally{await handle.close();}
});
const flush=root=>describe(root,async file=>{let handle;try{handle=await fs.open(file,'r+');await handle.sync();}catch(error){if(!['EPERM','EACCES'].includes(error.code))throw error;}finally{await handle?.close();}});   // a read-only file cannot be flushed
// fs.rm passes over a name it cannot find in the listed form, and then fails on the folder that still holds it. A tree with such
// names is emptied name by name first; what is left, and any error, is fs.rm's.
async function empty(file){
 try{
  if((await fs.lstat(file)).isDirectory()){for(const child of await fs.readdir(file))await empty(path.join(file,child));await byName(file,name=>fs.rmdir(name));}
  else await byName(file,name=>fs.unlink(name));
 }catch{}
}
// Before a tree is deleted: its folders are made the user's to change (`changed` keeps what they allowed), and whether a name in it
// is decomposed. Never through a link: links to folders can lead back into the tree without end.
async function prepare(file,changed){
 let decomposed=path.basename(file)!==path.basename(file).normalize('NFC');
 const stat=await fs.lstat(file);if(!stat.isDirectory())return decomposed;
 const mode=stat.mode&0o7777;if((mode&0o700)!==0o700){await fs.chmod(file,mode|0o700);changed.push([file,mode]);}
 for(const child of await fs.readdir(file))if(await prepare(path.join(file,child),changed))decomposed=true;
 return decomposed;
}
async function remove(file){
 const changed=[];
 try{
  if(await prepare(file,changed).catch(()=>false))await empty(file);
  // The whole call is repeated for about a second: the retries of fs.rm itself (maxRetries) multiply with every folder level.
  for(let attempt=0;;attempt++)try{await fs.rm(file,{recursive:true,force:true});break;}catch(error){if(process.platform!=='win32'||attempt>=10||!['EPERM','EBUSY','EACCES','ENOTEMPTY'].includes(error.code))throw error;await new Promise(resolve=>setTimeout(resolve,20*(attempt+1)));}
 }catch(error){for(const [folder,mode] of changed.reverse())await fs.chmod(folder,mode).catch(()=>{});throw error;}   // what stays allows what it did
}
// What only this module still names, and another program holds a part of: tried again for some minutes. Never the user's own names.
function later(file,left=20){setTimeout(()=>{remove(file).catch(()=>{if(left>1)later(file,left-1);});},later.every).unref?.();}
later.every=30000;
// A link to a folder, made again as the junction it was: Windows lets everybody make those, but not symbolic links.
async function junction(from,to){
 if(process.platform!=='win32'||!(await fs.lstat(from)).isSymbolicLink())return false;
 const link=await fs.readlink(from);
 if(!/^[a-z]:[\\/]/i.test(link)||await fs.stat(from).then(stat=>!stat.isDirectory(),()=>false))return false;
 await fs.symlink(link,to,'junction');return true;
}
// Copy to a hidden name that only this call knows, and compare. Nothing is left of a copy that fails.
async function copyHidden(source,temp){
 const before=await stamps(source),listed=new Map();
 const filter=async(from,to)=>{
  if(await junction(from,to))return false;
  if(path.resolve(from)===path.resolve(source)||!path.basename(from).startsWith('._'))return true;
  const folder=path.dirname(from);if(!listed.has(folder))listed.set(folder,new Set(await children(folder)));
  return listed.get(folder).has(path.basename(from));
 };
 try{
  await fs.cp(source,temp,{recursive:true,force:false,errorOnExist:true,preserveTimestamps:true,verbatimSymlinks:true,filter});
  await flush(temp);
  if(await contents(temp)!==await contents(source)||await stamps(source)!==before)throw Error('The item changed while it was being moved. Try again.');
 }catch(error){await remove(temp).catch(cleanup=>{error.moveCleanupError=cleanup.message;later(temp);});throw error;}
 return before;
}
// Passing readers (a virus scanner, a sync program) hold a folder that was just made longer than one that is in use.
const fresh={attempts:35};
// The same to a name that is free. What is there already is never merged into or removed.
async function copyChecked(source,target){
 await free(target);
 const temp=hidden(target),before=await copyHidden(source,temp);
 try{await renameWithRetry(temp,target,{...fresh,before:()=>free(target),free:true});}catch(error){await remove(temp).catch(cleanup=>{error.moveCleanupError=cleanup.message;later(temp);});throw error;}
 return before;
}
// Take an item that has been copied out of the way in one step: Windows refuses while anything in it is open, before a file is gone.
// Resolves to {drop, back}: remove it, or give it its name back.
async function setAside(source,before){
 // The name as the drive stores it, so that giving it back does not change its form.
 const real=await fs.realpath(source).then(x=>path.basename(x),()=>''),stored=real.normalize('NFC')===path.basename(source).normalize('NFC')?path.join(path.dirname(source),real):source;
 const aside=hidden(source),back=()=>renameWithRetry(aside,stored,{free:true});
 await byName(stored,from=>renameWithRetry(from,aside));
 const same=()=>stamps(aside).then(now=>now===before,()=>false);
 if(!await same()){await back();throw Error('The item changed while it was being moved. Try again.');}
 return {aside,back,drop:async()=>{try{await remove(aside);}catch(error){if(await same())throw error;later(aside);}}};   // once a part is gone, the copy is the item
}
// Pictures listed from a moved file are read at its new place (lazy-assets.cjs).
async function moveEntry(source,target){await move(source,target);require('./lazy-assets.cjs').rememberMove(source,target);}
async function move(source,target){
 try{await byName(source,from=>renameWithRetry(from,target,{before:()=>free(target),free:true}));return;}catch(error){if(error.code!=='EXDEV')throw error;}
 const temp=hidden(target),before=await copyHidden(source,temp);let published=null,original=null;
 try{
  const copy=await stamps(temp);
  await renameWithRetry(temp,target,{...fresh,before:()=>free(target),free:true});published=copy;
  original=await setAside(source,before);
  // Whole, but it cannot be deleted: it gets its name back. Where that fails too, the copy is the item, and the rest goes later.
  try{await original.drop();}catch(error){const {aside,back}=original;original=null;try{await back();}catch{later(aside);return;}throw error;}
 }catch(error){
  // The copy goes only while the original is in its place and nobody has changed the copy.
  try{await original?.back();if(!published)await remove(temp).catch(cleanup=>{later(temp);throw cleanup;});else if(await stamps(source)!==before)throw Error('The original is not as it was, so its copy stays.');else if(await stamps(target)===published)await remove(target);}
  catch(cleanup){error.moveCleanupError=cleanup.message;}
  throw error;
 }
}
module.exports={stamps,contents,moveEntry,copyChecked,setAside,remove,byName,later};
