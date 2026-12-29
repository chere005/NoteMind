const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const projects=require('./projectfile.cjs'),nmproject=require('../archive/nm-project.cjs'),seal=require('../archive/nm-seal.cjs');
const {keyPath,pathText,physicalPath:physicalSpelling}=require('./path-key.cjs'),{isNeutral,stemOf}=require('./protected-project.cjs');
const revisionOf=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const freshProjects=new WeakSet();
const conflict=()=>Error('The project changed outside this window. Reopen it before saving your project changes.');
async function physicalPath(file){const absolute=path.resolve(file);try{return await fs.realpath(absolute);}catch(error){if(error.code!=='ENOENT')throw error;try{return path.join(await fs.realpath(path.dirname(absolute)),path.basename(absolute));}catch{return absolute;}}}
const localAbsolute=file=>path.isAbsolute(file)&&!(process.platform==='win32'&&/^\/(?!\/)/.test(file));
// A written link keeps its on-disk spelling; Windows keys are lower-cased, so they are only compared, never written.
const physicalReference=file=>localAbsolute(file)?physicalSpelling(file):file,referenceKey=file=>localAbsolute(file)?keyPath(file):file;

function valid(workspace){return workspace && /^[a-zA-Z0-9-]+$/.test(workspace.id) && typeof workspace.name==='string' && Array.isArray(workspace.folders) && workspace.folders.every(x=>typeof x==='string') && (!workspace.files || (Array.isArray(workspace.files)&&workspace.files.every(x=>typeof x==='string')));}

const folded=keyPath;
// The one upgrade for an older project: `<stem>.wmpr` is renamed to `<stem>.nmpr` beside it before it is read. The path to use comes
// back: the `.nmpr` after a rename, or when it already holds identical bytes (nothing is deleted); the `.wmpr` itself when the
// `.nmpr` differs or the rename fails, and it is then read and saved in place as JSON.
async function upgradeFile(file){
 if(typeof file!=='string'||!/\.wmpr$/i.test(file))return file;
 const target=file.slice(0,-5)+'.nmpr';
 let old;try{old=await fs.lstat(file);}catch(error){if(error.code!=='ENOENT')return file;try{await fs.lstat(target);return target;}catch{return file;}}
 if(!old.isFile())return file;
 let existing=true;try{await fs.lstat(target);}catch(error){if(error.code==='ENOENT')existing=false;else return file;}
 if(existing){try{const [a,b]=await Promise.all([fs.readFile(file),fs.readFile(target)]);return a.equals(b)?target:file;}catch{return file;}}
 try{await fs.rename(file,target);return target;}catch{return file;}
}
// Registry entries that pointed at `from` follow the file to `to`, keeping their id and order.
function follow(items,from,to){
 let changed=false;
 const moved=items.map(item=>{if(!item.file||!sameFile(item.file,from))return item;changed=true;const next={...item,file:to};if(item.fileRevision)next.fileRevision={...item.fileRevision,path:keyPath(to)};return next;});
 if(!changed)return items;
 const kept=moved.find(item=>item.file===to);
 return moved.filter(item=>item===kept||!item.file||!sameFile(item.file,to));
}
const sameFile=(a,b)=>!!a&&!!b&&folded(a)===folded(b);
// A project file keeps its registry entry (and so its window profile) however it is renamed; a new one gets an id from its path.
const idFor=file=>crypto.createHash('sha1').update(folded(file)).digest('hex').slice(0,32);
// The same for a path as the registry has it, whether its drive is there or not.
const markOf=file=>crypto.createHash('sha1').update(pathText(file)).digest('hex');

// `defaultFile`: where the Default Workspace saves itself (absolute paths only, since that file never moves).
function store(root,defaultFile,migrationDir){
 const legacyDefault=/\.nmpr$/i.test(defaultFile)?defaultFile.slice(0,-5)+'.wmpr':null;
 // Run with the registry lock held: upgrade `file` (and the older default project) and move the entries that named it.
 const adopt=async(items,file)=>{
  if(legacyDefault&&(!file||sameFile(file,defaultFile)))await upgradeFile(legacyDefault);
  if(!file)return {file,items};
  const to=await upgradeFile(file);
  return to===file?{file,items}:{file:to,items:follow(items,file,to),moved:true};
 };

 let pending=Promise.resolve();const revisions=new Map(),adoptedLinks=new WeakMap();

 const registry=path.join(root,'index.json');

 const lock=async()=>{let refused;for(let i=0;i<100;i++){try{return await fs.open(registry+'.lock','wx');}catch(e){refused=e.code==='EEXIST'?null:e;if(refused&&!['EBUSY','EPERM','EACCES'].includes(e.code))throw e;if(!refused)try{const stat=await fs.stat(registry+'.lock');if(Date.now()-stat.mtimeMs>30000)await fs.unlink(registry+'.lock');}catch{}await new Promise(r=>setTimeout(r,30));}}throw refused||Error('Workspace is busy; try again.');};

 const list=async()=>{try{return JSON.parse(await fs.readFile(registry,'utf8')).filter(valid);}catch(e){if(e.code==='ENOENT')return [];throw e;}};
 const publish=async items=>{const temp=registry+'.'+crypto.randomUUID()+'.tmp';try{await fs.writeFile(temp,JSON.stringify(items),{flag:'wx'});await require('../archive/nm-working.cjs').renameWithRetry(temp,registry,{io:fs});}finally{await fs.unlink(temp).catch(()=>{});}};
 const modify=run=>{const task=pending.catch(()=>{}).then(async()=>{
  await fs.mkdir(root,{recursive:true});const guard=await lock();
  try{return await run(await list());}finally{await guard.close();await fs.unlink(registry+'.lock').catch(()=>{});}
 });pending=task;return task;};

 // `replace`: the file is newly written, so an entry another id still has for this path is of a file that is gone from it.
 const put=(workspace,remove=false,{owner,added,replace=false}={})=>{if(!valid(workspace))return Promise.reject(Error('Invalid workspace'));return modify(async previous=>{
   if(workspace.id==='default')await adopt(previous,null);
   const known=previous.find(x=>x.id===workspace.id);if(!workspace.file&&known?.file&&known.migratedRegistry)workspace={...workspace,file:known.file,migratedRegistry:true};
   const items=previous.filter(x=>x.id!==workspace.id&&!(replace&&sameFile(x.file,workspace.file)));
   if(!remove){
    items.push(workspace);const target=workspace.id==='default'?defaultFile:workspace.file;
    // A container project (docs/NM-FORMAT-v2.md section 8.2) is written by its working copy, never by the registry.
    if(target&&!workspace.readOnly&&!workspace.container){
     const key=keyPath(target),given=workspace.fileRevision?.path===key?workspace.fileRevision.hash:null,own=revisions.get(key);let expectedRevision;
     // A renderer can send another edit before receiving the prior save's new revision. Only this store's own
     // successful saves form that lineage; changes from another window or an external editor still conflict.
     const sameLineage=!freshProjects.has(workspace)&&own?.owner===owner&&own?.accepted.has(given);
     if(sameLineage)expectedRevision=own.current;
     else if(given)expectedRevision=given;
     else if(known){
      if(known.fileRevision?.path===key)expectedRevision=known.fileRevision.hash;
      else{
       let bytes;try{bytes=await fs.readFile(target);}catch(error){if(error.code!=='ENOENT')throw error;}
       if(bytes){let unchanged=false;try{const onDisk=await readProject(target);unchanged=projects.write(onDisk)===projects.write({...known,file:target});}catch{}if(!unchanged)throw conflict();expectedRevision=revisionOf(bytes);}else expectedRevision=null;
      }
     }
     // A save that only added links (linkDefault: the Default Workspace takes the Welcome note's link from any window) is marked in
     // the registry with the revision it started from. A window that expected exactly that revision is not overtaken by an outside
     // change: the added links go into its save and back to it; any other change since still conflicts.
     const adopted={files:[],folders:[]},addition=known?.fileRevision?.addition;
     if(expectedRevision!==undefined&&addition&&known.fileRevision.path===key&&addition.base===expectedRevision){
      let bytes;try{bytes=await fs.readFile(target);}catch(error){if(error.code!=='ENOENT')throw error;}
      if(bytes&&revisionOf(bytes)===known.fileRevision.hash){
       const has=(list,item)=>(list||[]).some(entry=>sameFile(entry,item));
       for(const kind of ['files','folders'])for(const item of addition[kind]||[])
        if(!has(workspace[kind],item)&&!has(workspace.excluded,item)){workspace[kind]=[...(workspace[kind]||[]),item];adopted[kind].push(item);}
       expectedRevision=known.fileRevision.hash;
      }
     }
     const writing=workspace.id==='default'?{...workspace,file:null}:workspace;
     const changed=await save(target,writing,{target,expectedRevision});workspace.fileRevision=writing.fileRevision;
     if(added&&changed){
      // Consecutive additions keep the first base, so a window that saw none of them still recognises them all.
      const chained=addition&&known.fileRevision.path===key&&known.fileRevision.hash===expectedRevision,merge=kind=>[...new Set([...(chained?addition[kind]||[]:[]),...(added[kind]||[])])];
      workspace.fileRevision={...workspace.fileRevision,addition:{base:chained?addition.base:expectedRevision??null,files:merge('files'),folders:merge('folders')}};
     }
     if(changed||sameLineage||own?.current!==workspace.fileRevision.hash){
      const accepted=new Set(sameLineage?own.accepted:[]);if(changed)accepted.add(given);accepted.add(workspace.fileRevision.hash);
      revisions.set(key,{current:workspace.fileRevision.hash,accepted,owner});
     }
     if(adopted.files.length||adopted.folders.length)adoptedLinks.set(workspace,adopted);
     freshProjects.delete(workspace);
    }
   }
   await publish(items);
   // The links taken from another window's save go back to this window only; they are not stored.
   return items.map(item=>adoptedLinks.has(item)?{...item,adoptedLinks:adoptedLinks.get(item)}:item);
 });};

 // Opening refreshes the shared index from disk without issuing a project save.
 const open=(file,fallback)=>modify(async previous=>{
  const adopted=await adopt(previous,file),items=adopted.items;file=adopted.file;
  if(adopted.moved)await publish(items);
  const known=items.find(x=>sameFile(x.file||(x.id==='default'?defaultFile:null),file));
  const project=await readProject(file,known||fallback);
  // The entry of this project that took a neutral name here while its file was away (projects.cjs retire), now that the file is back:
  // the one that was at this path, else one whose own file is missing. That is not the one of another copy of the project which is back as well:
  // a file at its path is that copy unless it can be seen to be another project.
  let own=null;
  if(!known&&!fallback&&project.projectId){
   const away=items.filter(item=>item.projectId===project.projectId&&item.file&&isNeutral(stemOf(item.file))&&sameFile(path.dirname(item.file),path.dirname(project.file)));
   const folder=path.dirname(project.file),wasAt=(item,file)=>item.was?item.was===markOf(file):item.id===idFor(file);
   own=away.find(item=>wasAt(item,project.file));
   const here=away.length&&!own?(await fs.readdir(folder)).filter(name=>/\.nmpr$/i.test(name)).map(name=>path.join(folder,name)):[];
   const copy=file=>readProject(file).then(found=>!!found.sealed||found.projectId===project.projectId,()=>true);
   for(const item of away)if(!own){
    const back=here.find(file=>wasAt(item,file));if(back&&await copy(back))continue;
    if(await fs.lstat(item.file).then(()=>false,error=>error.code==='ENOENT'))own=item;
   }
  }
  if(own)for(const key of ['id','order','topOrder'])if(own[key])project[key]=own[key];
  // The id from this path may be that of a project that was here before and has been renamed.
  if(!known&&!own&&items.some(x=>x.id===project.id&&x.file&&!sameFile(x.file,file)))project.id=crypto.randomBytes(16).toString('hex');
  if(known?.migratedRegistry)project.migratedRegistry=true;
  if(JSON.stringify(project)!==JSON.stringify(known))await publish([...items.filter(item=>item.id!==project.id),project]);
  return project;
 });

 // Migrate registry-only projects while holding the same lock used for ordinary saves.
 const migrate=()=>{const task=pending.catch(()=>{}).then(async()=>{
  if(!migrationDir)return list();
  await fs.mkdir(root,{recursive:true});const guard=await lock();
  try{
   let items=await list(),changed=false;
   await adopt(items,null);
   // Every registered `.wmpr` becomes its `.nmpr` now, not only when its window next opens.
   for(const project of [...items])if(project.file&&/\.wmpr$/i.test(project.file)){const result=await adopt(items,project.file);if(result.moved){items=result.items;changed=true;}}
   for(const project of items){
    if(project.id==='default'||project.file)continue;
    await fs.mkdir(migrationDir,{recursive:true});
    const stem=project.name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'-').trim().replace(/[. ]+$/,'')||'Project';
    for(let n=1;;n++){
     const folder=path.join(migrationDir,stem+' ('+project.id+(n===1?'':'-'+n)+')');await fs.mkdir(folder,{recursive:true});const file=path.join(folder,stem+'.nmpr');
     const next={...project,file};const data=projects.write(next);
     try{await fs.writeFile(file,data,{flag:'wx'});project.file=file;project.migratedRegistry=true;changed=true;break;}
     catch(e){if(e.code!=='EEXIST')throw e;if(await fs.readFile(file,'utf8')===data){project.file=file;project.migratedRegistry=true;changed=true;break;}}
    }
   }
   if(changed)await publish(items);
   return items;
  }finally{await guard.close();await fs.unlink(registry+'.lock').catch(()=>{});}
 });pending=task;return task;};

 // The project file at `from` is now at `to`: its entry keeps its id and sidebar order and is read again from there.
 const move=(from,to)=>modify(async previous=>{
  const known=previous.find(x=>sameFile(x.file,from));if(!known)return;
  const project=await readProject(to,{...known,file:to});
  await publish([...previous.filter(x=>x.id!==project.id&&!sameFile(x.file,from)&&!sameFile(x.file,to)),project]);
 });

 // `change(item,items)` for every saved project, under the lock: null forgets the entry, a value replaces it, undefined leaves it.
 // Resolves to [entry, replacement] of those that changed. The ids of forgotten ones are kept for the windows (shell.js).
 const gone=path.join(root,'forgotten.json');
 const forgotten=async()=>{try{const ids=JSON.parse(await fs.readFile(gone,'utf8'));return Array.isArray(ids)?ids:[];}catch{return [];}};
 const retire=change=>modify(async previous=>{
  const changed=[];let items=previous;
  for(const item of previous){
   if(item.id==='default'||!item.file||!/\.nmpr$/i.test(item.file))continue;
   const next=await change(item,items);if(next===undefined)continue;
   items=next?items.map(x=>x===item?next:x):items.filter(x=>x!==item);changed.push([item,next]);
  }
  if(!changed.length)return changed;
  const ids=changed.filter(([,next])=>!next).map(([item])=>item.id);
  if(ids.length)await fs.writeFile(gone,JSON.stringify([...new Set([...await forgotten(),...ids])].slice(-500)));
  await publish(items);
  return changed;
 });

 // A new project's id: from its path, unless a project renamed away from that path still has it.
 const newId=async file=>{const id=idFor(file);return (await list()).some(x=>x.id===id&&x.file&&!sameFile(x.file,file))?crypto.randomBytes(16).toString('hex'):id;};

 // Rename admission shares this window's accepted save lineage without writing
 // anything; the returned source check is repeated immediately before mutation.
 const prepareRename=(workspace,{owner}={})=>{if(!valid(workspace)||!workspace.file||workspace.id==='default')return Promise.reject(Error('This project cannot be renamed.'));const task=pending.catch(()=>{}).then(async()=>{
  await fs.mkdir(root,{recursive:true});const guard=await lock();
  try{
   const known=(await list()).find(item=>item.id===workspace.id),file=await physicalPath(workspace.file),key=keyPath(file),given=workspace.fileRevision?.path===key?workspace.fileRevision.hash:null,own=revisions.get(key),current=await readProject(file,known);
   if(workspace.readOnly||current.readOnly)throw Error('This project uses a newer format and cannot be renamed.');
   const expected=!freshProjects.has(workspace)&&own?.owner===owner&&own?.accepted.has(given)?own.current:given||(known?.fileRevision?.path===key?known.fileRevision.hash:null);
   if(expected?current.fileRevision.hash!==expected:projects.write(current)!==projects.write({...(known||workspace),file}))throw conflict();
   const stat=await fs.lstat(file,{bigint:true}),revision=current.fileRevision;
   const check=async()=>{const actual=await require('./source-file-revision.cjs').sourceFileRevision(file),named=await fs.lstat(file,{bigint:true});if(!actual||actual.sha256!==revision.hash||!named.isFile()||named.isSymbolicLink()||['dev','ino','size','mtimeNs'].some(key=>named[key]!==stat[key]))throw conflict();};
   await check();return{file,revision,stat,check,project:current};
  }finally{await guard.close();await fs.unlink(registry+'.lock').catch(()=>{});}
 });pending=task;return task;};
 const byFile=async file=>(await list()).find(x=>sameFile(x.file||(x.id==='default'?defaultFile:null),file));

 return {list,put,open,byFile,move,retire,forgotten,newId,migrate,prepareRename};

}

function encode(workspace){if(!valid(workspace))throw Error('Invalid workspace');return require('../archive/notepad-format.cjs').encode({text:'# '+workspace.name+'\n\nWorkspace folders and files are linked from their current locations.\n',assets:{}},{kind:'workspace',extra:{'workspace.json':workspace}});}

function decode(buffer){const files=require('../archive/notepad-format.cjs').decode(buffer).files;if(!files['workspace.json'])throw Error('This Notepad does not contain a workspace.');const workspace=JSON.parse(files['workspace.json'].toString('utf8'));if(!valid(workspace))throw Error('Invalid workspace');delete workspace.file;return workspace;}

// A project is a `.nmpr` (an older `.wmpr` is read and saved in place the same way); an older NoteMind workspace file (`.wm`) is still written as it was until it is converted.
async function save(file,workspace,{target=file,expectedRevision}={}){
 file=await physicalPath(file);target=await physicalPath(target);
 const extension=path.extname(target).toLowerCase();
 if(extension!=='.nmpr'&&extension!=='.wmpr'&&extension!=='.wm'&&extension!=='.nm')throw Error('Choose a .nmpr project file.');
 const writing={...workspace,file:workspace.file===null?null:file,folders:workspace.folders.map(physicalReference),files:(workspace.files||[]).map(physicalReference),excluded:(workspace.excluded||[]).map(physicalReference)};
 const data=extension==='.nmpr'||extension==='.wmpr'?projects.write(writing):encode(workspace);
 let previous;try{previous=await fs.readFile(target);}catch(error){if(error.code!=='ENOENT')throw error;}
 const before=previous?revisionOf(previous):null;
 if(previous&&previous.length>1&&previous[0]===0x50&&previous[1]===0x4b&&(extension==='.nmpr'||extension==='.wmpr'))throw Error('This project is a container file; it is not written as a link list.');
 const revision=revisionOf(data);
 if(before===revision&&expectedRevision!==null){workspace.fileRevision={path:keyPath(target),hash:revision};if(workspace.file)workspace.file=file;return false;}
 if(expectedRevision===undefined&&workspace.fileRevision?.path===keyPath(target))expectedRevision=workspace.fileRevision.hash;
 if(expectedRevision!==undefined&&before!==expectedRevision)throw conflict();
 const temp=require('../archive/short-names.cjs').beside(target,'.'+crypto.randomUUID()+'.tmp');
 try{await fs.writeFile(temp,data,{flag:'wx'});await require('../archive/replace-file.cjs').replaceFile(temp,target,{verify:async()=>{let current;try{current=await fs.readFile(target);}catch(error){if(error.code!=='ENOENT')throw error;}if((current?revisionOf(current):null)!==before)throw conflict();}});}finally{await fs.unlink(temp).catch(()=>{});}
 workspace.fileRevision={path:keyPath(target),hash:revision};
 if(workspace.file)workspace.file=file;
 return true;
}

// A password protected project: its name and place only. What it holds is read by its working copy, after the password.
async function readSealedProject(file,known){
 const stat=await fs.stat(file);
 const project={id:known?.id||idFor(file),name:projects.projectName(file),folders:[],files:[],excluded:[],file,version:3,container:true,sealed:true,extra:{},readOnly:false,fileRevision:{path:keyPath(file),hash:revisionOf(Buffer.from(stat.size+':'+Math.floor(stat.mtimeMs)))}};
 if(known?.order)project.order=known.order;if(known?.topOrder)project.topOrder=known.topOrder;
 return project;
}
// The project in a `.nmpr`; `known` is the registry entry for the same file, which keeps its id and the hand-kept sidebar order.
// The registry's value for a container project: the file's own name, no links (its notes live in the file), and the members of
// project.json this app does not know, so a converted workspace is still recognised.
async function readContainerProject(file,known){
 const container=await nmproject.readContainer(file),stat=await fs.stat(file);
 try{
  // `name` is a protected project's real name (section 8.2): it never leaves the encryption, and an unprotected project ignores it.
  const {format,version,id,created,items,external,name,...extra}=container.project;
  const project={id:known?.id||idFor(file),name:projects.projectName(file),folders:[],files:[],excluded:[],file,version:container.project.version,container:true,projectId:id,extra,readOnly:container.readOnly};
  project.fileRevision={path:keyPath(file),hash:revisionOf(Buffer.from(container.archive.cdHash+':'+stat.size))};
  if(known?.order)project.order=known.order;if(known?.topOrder)project.topOrder=known.topOrder;
  return project;
 }finally{await container.archive.close();}
}
async function readProject(file,known){
 file=await physicalPath(file);
 if(/\.nmpr$/i.test(file)&&await seal.sealedId(file))return readSealedProject(file,known);
 if(await nmproject.sniff(file)==='container')return readContainerProject(file,known);
 const bytes=await fs.readFile(file),project=projects.read(bytes.toString('utf8'),path.resolve(file),known?.id||idFor(file));
 project.fileRevision={path:keyPath(file),hash:revisionOf(bytes)};freshProjects.add(project);
 if(known?.order)project.order=known.order;if(known?.topOrder)project.topOrder=known.topOrder;
 return project;
}

// Opening an older `.wm` workspace converts it: `<stem>.nmpr` is written beside it and the old file is left as it was.
async function convertLegacy(file,buffer){
 const old=decode(buffer),stem=path.join(path.dirname(path.resolve(file)),path.basename(file,path.extname(file)));
 const sameLinks=project=>['folders','files','excluded'].every(key=>{const links=value=>[...new Set(projects.resolvePaths(value[key]||[],project.file).map(referenceKey))].sort();return JSON.stringify(links(project))===JSON.stringify(links(old));});
 let target=stem+'.nmpr';
 for(let n=2;;n++){
  let found=false;
  // An earlier conversion may have been written (or not yet upgraded) as `.wmpr`; it counts as the same candidate.
  for(const candidate of [target,target.slice(0,-5)+'.wmpr']){
   try{if(await nmproject.sniff(candidate)==='container'){found=true;const existing=await readProject(candidate);if(existing.extra?.notemindLegacy?.id===old.id)return {...existing,id:old.id};continue;}const text=await fs.readFile(candidate,'utf8');found=true;if(projects.parse(text)){const existing=await readProject(candidate);if(existing.extra?.notemindLegacy?.id===old.id||sameLinks(existing))return {...existing,id:old.id};}}catch(e){if(e.code!=='ENOENT')throw e;}
  }
  if(!found)break;
  target=stem+' '+n+'.nmpr';
 }
 const converted={...old,name:path.basename(target,'.nmpr'),file:target,extra:{...old.extra,notemindLegacy:{id:old.id}}};
 await save(target,converted);
 return converted;
}
module.exports={upgradeFile,store,valid,encode,decode,save,readProject,convertLegacy,idFor,markOf,sameFile};
