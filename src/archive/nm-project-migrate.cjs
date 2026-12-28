'use strict';
// Converting a version 1-2 JSON project (docs/NM-FORMAT-v2.md §8.2, "Migration"; `.nmpr`, older `.wmpr`, or the `.nmpr` written beside a workspace `.wm`) into the
// container of docs/NM-FORMAT-v2.md section 8.2, "Migration": one full rewrite after the original has been put into version history.
//   1. every linked file and every file under a linked folder, except excluded ones, is copied in; originals are untouched
//   2. a `.nm` or `.wm` becomes a note (a version 1 file is converted), Markdown becomes a note, anything else goes to files/
//   3. folders become groups, the sidebar order becomes the item order
//   4. above 500 MiB or 5,000 files the user chooses which links to take in; links left out are recorded in `external`
const fs=require('./nm-seal.cjs').fs,fsp=require('./nm-seal.cjs').fsp,os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const zip=require('./nm-zip.cjs'),working=require('./nm-working.cjs'),pack=require('./nm-pack.cjs'),nmproject=require('./nm-project.cjs'),imports=require('./nm-project-import.cjs'),projectfile=require('../main/projectfile.cjs');
const ASK_BYTES=500*1024*1024,ASK_FILES=5000,MAX_BYTES=zip.PROJECT_LIMITS.contents,MAX_ENTRIES=zip.PROJECT_LIMITS.entries;
const fold=value=>process.platform==='win32'||process.platform==='darwin'?value.toLowerCase():value;
const inside=(file,base)=>{const f=fold(path.resolve(file)),b=fold(path.resolve(base));return f===b||f.startsWith(b.endsWith(path.sep)?b:b+path.sep);};
class MigrationError extends Error{constructor(message,code='MIGRATION_REFUSED',details={}){super(message);this.name='MigrationError';this.code=code;Object.assign(this,details);}}
// What converting `project` would copy, per link: [{path, written, kind:'file'|'folder'|'missing', entries:[{path,groups,note,size}], bytes, count}].
async function plan(project){
 const excluded=(project.excluded||[]),skip=file=>excluded.some(base=>inside(file,base)),orders=Object.entries(project.order||{});
 const order=dir=>{const found=orders.find(([folder])=>fold(path.resolve(folder))===fold(path.resolve(dir)));return found?found[1]:null;};
 const links=[];
 for(const [kind,list] of [['file',project.files||[]],['folder',project.folders||[]]]){
  for(const link of list){
   const written=projectfile.writtenPath(link,project.file);
   if(skip(link)&&kind==='file'){continue;}
   let stat=null;try{stat=await fsp.stat(link);}catch{}
   if(!stat||(kind==='folder'&&!stat.isDirectory())||(kind==='file'&&!stat.isFile())){links.push({path:link,written,kind:'missing',entries:[],skipped:[],bytes:0,count:0});continue;}
   const skipped=[],entries=await imports.collect([link],{excluded:skip,order,skipped});let bytes=0;
   for(const entry of entries){try{entry.size=(await fsp.stat(entry.path)).size;}catch{entry.size=0;}bytes+=entry.size;}
   links.push({path:link,written,kind,entries,skipped,bytes,count:entries.length});
  }
 }
 return links;
}
const totals=links=>links.reduce((sum,link)=>({bytes:sum.bytes+link.bytes,count:sum.count+link.count,entries:sum.entries+link.entries.reduce((n,entry)=>n+(entry.note?4:1),0)}),{bytes:0,count:0,entries:0});
const tooBig=sum=>sum.bytes>MAX_BYTES||sum.entries>MAX_ENTRIES-2;
const needsAsk=sum=>sum.bytes>ASK_BYTES||sum.count>ASK_FILES;
// Convert `project` (a JSON project value: file, folders, files, excluded, order) in place. Options:
//   choose(links) -> array of link paths to take in, or null to cancel (called above 500 MiB or 5,000 files, or over the hard limits)
//   confirm(left) -> whether to go on without these, [{path,reason}], asked before anything is written; without it such a project is not converted
//   backupRoot: where the original goes first; hooks: pack hooks (tests)
// Returns {file, id, notes, files, external, skipped:[{path,reason}], links}.
async function convertProject(project,{choose=null,confirm=null,backupRoot=require('./nm-document.cjs').defaultBackupRoot(),tempRoot=os.tmpdir(),hooks={}}={}){
 const file=project.file;
 if(!file||project.readOnly||(project.version||2)>2)throw new MigrationError('This project cannot be converted.','MIGRATION_READ_ONLY');
 let links=await plan(project),taken=links;
 const external=links.filter(link=>link.kind==='missing').map(link=>link.written);
 let sum=totals(links);
 if(needsAsk(sum)||tooBig(sum)){
  if(!choose)throw new MigrationError('This project holds '+Math.round(sum.bytes/1048576)+' MiB in '+sum.count+' files. Choose which links to take in.','MIGRATION_ASK',{bytes:sum.bytes,count:sum.count});
  const chosen=await choose(links.filter(link=>link.kind!=='missing').map(link=>({path:link.path,written:link.written,kind:link.kind,bytes:link.bytes,count:link.count})));
  if(!chosen)throw new MigrationError('The project was not converted.','MIGRATION_CANCELLED');
  const keep=new Set(chosen.map(fold));
  taken=links.filter(link=>link.kind!=='missing'&&keep.has(fold(link.path)));
  for(const link of links)if(link.kind!=='missing'&&!keep.has(fold(link.path)))external.push(link.written);
  sum=totals(taken);
  if(tooBig(sum))throw new MigrationError('What was chosen is still too large for a project (1.5 GiB or 65,535 entries). Choose fewer links.','MIGRATION_TOO_LARGE',{bytes:sum.bytes,count:sum.count});
 }
 const folder=path.join(tempRoot,'notemind-convert-'+randomUUID().slice(0,8)),id=randomUUID(),skipped=[],cleanups=[],made=nmproject.newProject({id});
 try{
  await fsp.mkdir(folder,{recursive:true});
  // notes first: ids, then entries (links between the notes follow replaced ids)
  const noteEntries=[],otherEntries=[],left=[];
  for(const link of taken)for(const item of link.skipped){skipped.push(item);if(!item.hidden)external.push(projectfile.writtenPath(item.path,file));}   // a hidden item was no link of this project
  for(const link of taken)for(const entry of link.entries){
   if(entry.size>zip.PROJECT_LIMITS.asset){skipped.push({path:entry.path,reason:'larger than 50 MiB'});external.push(projectfile.writtenPath(entry.path,file));continue;}
   (entry.note?noteEntries:otherEntries).push({link,entry});
  }
  const prepared=[];
  for(const item of noteEntries){
   try{
    const ready=await imports.prepareNote(item.entry.path,{tempRoot,project:file});cleanups.push(ready.cleanup);
    // a note whose entry names cannot fit in a project is left out (and listed in external); the conversion goes on
    if(!await imports.fits(ready.file)){skipped.push({path:item.entry.path,reason:'a name inside the note is too long for a project'});external.push(projectfile.writtenPath(item.entry.path,file));continue;}
    left.push(...ready.left||[]);prepared.push({...item,file:ready.file});
   }
   catch(error){skipped.push({path:item.entry.path,reason:error.message});external.push(projectfile.writtenPath(item.entry.path,file));}
  }
  const assigned=await imports.assignIds(prepared.map(item=>item.file)),map=imports.linkMap(assigned),raw=new Map(),placed=new Map();
  for(let at=0;at<prepared.length;at++){
   const built=await imports.entriesFor(assigned[at],map);
   for(const [name,value] of built.raw)raw.set(name,value);
   for(const [name,data] of built.data){const target=path.join(folder,...name.split('/'));await fsp.mkdir(path.dirname(target),{recursive:true});await fsp.writeFile(target,data);}
   placed.set(prepared[at].entry.path,assigned[at].id);
  }
  // the tree, in the order of the links and of the sidebar
  const stem=entry=>path.basename(entry.path).replace(/\.(nm|wm|md|markdown)$/i,'');
  for(const link of taken)for(const entry of link.entries){
   const noteId=placed.get(entry.path),parent=nmproject.ensureGroups(made,[],entry.groups);
   if(noteId){nmproject.addNote(made,noteId,{name:stem(entry),parent});continue;}
   if(entry.note||skipped.some(item=>item.path===entry.path))continue;
   const fileId=randomUUID(),segment=imports.safeSegment(path.basename(entry.path)),dir=path.join(folder,'files',fileId);
   try{await fsp.mkdir(dir,{recursive:true});await fsp.copyFile(entry.path,path.join(dir,segment));}
   catch(error){skipped.push({path:entry.path,reason:error.message});external.push(projectfile.writtenPath(entry.path,file));await fsp.rm(dir,{recursive:true,force:true}).catch(()=>{});continue;}
   nmproject.addFile(made,fileId+'/'+segment,path.basename(entry.path),{parent});
  }
  left.unshift(...skipped);
  const ask=imports.worthAsking(left);if(ask&&!confirm)throw new MigrationError('The project was not converted, for this would be left out:\n'+imports.listLeft(left),'MIGRATION_LEFT_OUT',{left});
  if(ask&&!await confirm(left))throw new MigrationError('The project was not converted.','MIGRATION_CANCELLED');
  if(external.length)made.external=[...new Set(external)];
  for(const key of Object.keys(project.extra||{}))if(!(key in made))made[key]=project.extra[key];   // unknown members of the old file are kept
  await fsp.writeFile(path.join(folder,'project.json'),nmproject.printProject(made));
  await working.writeState(folder,{...working.newState({id,source:{path:file,size:null,mtimeMs:null,directory:null}}),profile:'project',changed:new Date().toISOString(),removed:[]});
  const nmdoc=require('./nm-document.cjs'),given=hooks;
  await pack.pack({folder,target:file,profile:'project',overwrite:true,raw,hooks:{...given,beforeConvert:async target=>{await nmdoc.backupOriginal(target,{root:backupRoot});await given.beforeConvert?.(target);}}});
  return {file,id,moved:[...placed].map(([original,noteId])=>[original,noteId]),notes:placed.size,files:made.items?nmproject.references(made.items).files.length:0,external:made.external||[],skipped,links:taken.length};
 }finally{
  for(const done of cleanups)await done();
  await fsp.rm(folder,{recursive:true,force:true}).catch(()=>{});
 }
}
module.exports={convertProject,plan,totals,MigrationError,ASK_BYTES,ASK_FILES};
