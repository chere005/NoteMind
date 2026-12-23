const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {keyPath}=require('./path-key.cjs');
const LIMIT=12;
const same=(a,b)=>keyPath(a)===keyPath(b);
const rows=list=>(Array.isArray(list)?list:[]).filter(x=>x&&typeof x.path==='string').map(x=>({path:x.path,at:Number(x.at)||0}));
// Recent files and recent projects, most recent first, twelve of each: `{version:1, files:[{path,at}], projects:[…]}`.
// An older list (one array of `{path,name,kind}`) is read once and split.
function recents(file){
 let serial=Promise.resolve();const listeners=[];
 const lock=file+'.lock';
 async function acquire(){
  await fs.mkdir(path.dirname(file),{recursive:true});
  return require('../archive/lock-owner.cjs').claimLock(lock,{io:fs,busy:'Recent files are busy. Try again.'});
 }
 const read=async({change=false}={})=>{
  try{
   const value=JSON.parse(await require('../archive/nm-working.cjs').briefly(()=>fs.readFile(file,'utf8')));
   if(Array.isArray(value))return {version:1,files:rows(value.filter(x=>x?.kind!=='project')).slice(0,LIMIT),projects:rows(value.filter(x=>x?.kind==='project')).slice(0,LIMIT)};
   return {version:1,files:rows(value.files).slice(0,LIMIT),projects:rows(value.projects).slice(0,LIMIT)};
  }catch(error){if(change&&error.code&&error.code!=='ENOENT')throw error;return {version:1,files:[],projects:[]};}   // a list that could not be read is never replaced
 };
 const update=fn=>{serial=serial.catch(()=>{}).then(async()=>{const release=await acquire();let next;try{next=fn(await read({change:true}));const temp=file+'.'+randomUUID()+'.tmp';try{await fs.writeFile(temp,JSON.stringify(next),{flag:'wx'});await require('../archive/nm-working.cjs').renameWithRetry(temp,file,{io:fs});}finally{await fs.unlink(temp).catch(()=>{});}}finally{await release();}for(const listener of listeners)try{listener(next);}catch{}return next;});return serial;};
 const key=kind=>kind==='project'?'projects':'files';
 const remember=(target,kind='file')=>update(all=>{const k=key(kind);all[k]=[{path:target,at:Date.now()},...all[k].filter(x=>!same(x.path,target))].slice(0,LIMIT);return all;});
 const forget=target=>update(all=>({...all,files:all.files.filter(x=>!same(x.path,target)),projects:all.projects.filter(x=>!same(x.path,target))}));
 // Entries whose file is gone are dropped. One on a drive or share that is not attached right now stays, as in the library
 // (file-presence.cjs): it can be opened again when the drive is back.
 const pruneMissing=async()=>{
  const all=await read(),gone=new Set(),probe=require('./file-presence.cjs').fileProbe();
  for(const item of [...all.files,...all.projects])if(await probe(item.path)==='gone')gone.add(item.path);
  if(!gone.size)return 0;
  await update(current=>({...current,files:current.files.filter(x=>!gone.has(x.path)),projects:current.projects.filter(x=>!gone.has(x.path))}));
  return gone.size;
 };
 // A file or project that was renamed or moved keeps its place in the list, and so does a file inside a renamed or moved folder.
 // Another entry that had the new name goes: its file is gone from there.
 const moved=(from,to)=>update(all=>{const inside=keyPath(from)+path.sep,follow=list=>list.filter(x=>same(x.path,from)||!same(x.path,to)||!list.some(y=>same(y.path,from))).map(x=>same(x.path,from)?{...x,path:to}:keyPath(x.path).startsWith(inside)?{...x,path:to+x.path.slice(from.length)}:x);return {...all,files:follow(all.files),projects:follow(all.projects)};});
 const clear=()=>update(()=>({version:1,files:[],projects:[]}));
 return {read,remember,forget,moved,clear,pruneMissing,onChange:fn=>listeners.push(fn),LIMIT};
}
module.exports=recents;
