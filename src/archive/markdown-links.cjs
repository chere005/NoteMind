'use strict';
// Where a link in a Markdown text leads on this disk. The text can be anyone's, so what a link means (decoded) is judged before the disk is
// touched: a network path, a device and a place on another drive are never looked at because a text names them.
const path=require('node:path'),fs=require('node:fs/promises');
const decoded=url=>{try{return decodeURIComponent(url);}catch{return url;}};
// Names Windows takes for a device in any folder, with any ending.
const DEVICE=/^(?:con|prn|aux|nul|conin\$|conout\$|clock\$|(?:com|lpt)[0-9\u00b9\u00b2\u00b3]) *(?:$|[.:])/i;
// The folders of a Mac or Linux that are no disk: what is below them is a device, or the name of another computer.
const zone=file=>/^\/(?:(?:dev|proc|sys)(?=\/|$)|(?:net|network)(?:\/[^/]*)?)/i.exec(file)?.[0].toLowerCase();
const within=(folder,file,p=path)=>{const way=p.relative(folder,file);return way!=='..'&&!way.startsWith('..'+p.sep)&&!p.isAbsolute(way);};
// The path `text` for something in the folder `dir`: {file, absolute, never}. `never`: it must not be touched.
function judge(text,dir,p=path){
 if(p.sep!=='\\'){const file=p.resolve(dir,text),apart=zone(file);return {file,absolute:text.startsWith('/'),never:!!apart&&apart!==zone(p.resolve(dir))};}
 text=text.replace(/\//g,'\\');const drive=/^[a-z]:/i.test(text),rest=drive?text.slice(2):text,absolute=drive||text.startsWith('\\');
 if(/^\\(?:\\|\?\?\\)/.test(text)||drive&&!rest.startsWith('\\'))return {file:text,absolute:true,never:true};   // \\computer\share, \\.\device, C:name
 if(rest.includes(':')||rest.split('\\').some(name=>DEVICE.test(name)))return {file:absolute?text:p.join(dir,text),absolute,never:true};
 const file=p.resolve(dir,text);return {file,absolute,never:p.parse(file).root.toLowerCase()!==p.parse(p.resolve(dir)).root.toLowerCase()};
}
// The same for a link. null: an address, or a place in the text itself; {dead: true}: no file can have that name.
function place(url,dir,p=path){
 const win=p.sep==='\\';if(typeof url!=='string'||!url||/^[#?]|^\/\//.test(url))return null;
 if(/^file:/i.test(url)){
  let at;try{at=new URL(url);}catch{return {dead:true};}const text=decoded(at.pathname);if(text.includes('\0'))return {dead:true};
  if(at.host&&at.host!=='localhost')return {file:(win?'\\\\':'//')+at.host+(win?text.replace(/\//g,'\\'):text),absolute:true,never:true};
  return {...judge(win?text.replace(/^\/(?=[a-z]:)/i,''):text,dir,p),absolute:true};
 }
 if(/^[a-z][a-z0-9+.-]+:/i.test(url)||!win&&/^[a-z]:/i.test(url))return null;
 const text=decoded(url);return text.includes('\0')?{dead:true}:judge(text,dir,p);
}
const GONE=['ENOENT','ENOTDIR','ENAMETOOLONG','EINVAL','ELOOP'];
// What is at `file`, a place judge() lets through: {real, stat}, `stat` null when nothing is there. Every link of the file system on the way below what it
// has in common with `dir` is judged like one in a text before it is followed; {never: true} when one must not be.
async function reach(file,dir,{p=path,disk=fs}={}){
 let base=p.resolve(dir);while(!within(base,file,p))base=p.dirname(base);
 let at=base,rest=p.relative(base,file).split(p.sep).filter(Boolean),stat=null;
 try{
  at=await disk.realpath(base);if(!rest.length)stat=await disk.lstat(at);
  for(let links=0;rest.length;){
   const next=p.join(at,rest[0]);stat=null;const found=await disk.lstat(next);
   if(!found.isSymbolicLink()){at=next;stat=found;rest.shift();continue;}
   if(++links>40)break;
   const to=judge(await disk.readlink(next),at,p);if(to.never)return {never:true};
   const root=p.parse(to.file).root;rest=[...to.file.slice(root.length).split(p.sep).filter(Boolean),...rest.slice(1)];at=root;if(!rest.length)stat=await disk.lstat(at);
  }
 }catch(error){if(!GONE.includes(error.code))throw error;stat=null;}
 at=await disk.realpath(at).catch(()=>at);return {real:p.join(at,...rest),stat:rest.length?null:stat};   // as the disk spells it
}
// What the link `url` in a file in `dir` leads to: {file, real, stat, suffix, absolute, inside}. `inside`: it really is in that folder or below. null: an
// address or a dead link. {file, suffix, absolute, never: true}: a place that is not touched.
async function follow(url,dir,{p=path,disk=fs}={}){
 if(typeof url!=='string')return null;
 const bare=url.replace(/[?#].*$/,'');let held=null;
 for(const part of new Set(/^file:/i.test(url)?[bare]:[url,bare])){
  const at=place(part,dir,p);if(!at)return null;if(at.dead)continue;
  const suffix=url.slice(part.length),found=at.never?at:await reach(at.file,dir,{p,disk});
  if(found.never)held={file:at.file,absolute:at.absolute,suffix,never:true};
  else if(found.stat)return {file:at.file,absolute:at.absolute,suffix,real:found.real,stat:found.stat,inside:await disk.realpath(dir).then(home=>within(home,found.real,p),()=>false)};
 }
 return held;
}
module.exports={place,judge,reach,follow,within};
