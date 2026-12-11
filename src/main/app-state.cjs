const fs=require('node:fs/promises'),path=require('node:path');
// Where NoteMind keeps its own work and state: under userData, never in the visible Documents/NoteMind folder.
// Older versions wrote these folders into Documents/NoteMind; migrate() moves them once, at startup.
const WORK_FOLDERS=['Asset Sources','Image Search Work','PDF Markup','OCR Work','Thumbnail Work'];
const workRoot=userData=>path.join(userData,'work');
const workFolder=(userData,name)=>path.join(workRoot(userData),name);
const padOwnerFile=userData=>path.join(userData,'devices','pad-owner.json');
// Where the library never indexes and the sidebar never shows content from: the exact legacy folders older versions created in
// <documents>/NoteMind (a user folder with one of these names anywhere else is an ordinary folder), app bundles, node_modules and dot-folders.
const LEGACY_NAMES=new Set([...WORK_FOLDERS,'Devices','Backups','Installation Backups'].map(name=>name.toLowerCase()));
const foldCase=process.platform==='darwin'||process.platform==='win32';
const keyOf=value=>{const text=path.resolve(String(value)).replace(/[\\/]+$/,'');return foldCase?text.toLowerCase():text;};
let legacyRoots=[];
// roots: the folders that held the legacy names (<documents>/NoteMind, or the NOTEMIND_HOME override).
const configure=({roots=[]}={})=>{legacyRoots=roots.filter(Boolean).map(keyOf);};
// Dot-folders are skipped where folders are listed and scanned; a dot-folder above a project (a checkout under ~/.config, say) hides nothing.
const bundleName=name=>{const lower=String(name).toLowerCase();return lower==='node_modules'||/\.app$/.test(lower);};
const genericHidden=name=>String(name).startsWith('.')||bundleName(name);
const legacyFolder=(parent,name)=>LEGACY_NAMES.has(String(name).toLowerCase())&&legacyRoots.includes(keyOf(parent));
// The sidebar and scans ask with the folder's parent and name.
const hiddenFolder=(parent,name)=>genericHidden(name)||legacyFolder(parent,name);
const hiddenFolderName=genericHidden;
const stateName=name=>LEGACY_NAMES.has(String(name).toLowerCase());
const strayTemp=name=>/\.tmp$/i.test(name)||/^recovered\b.*\.tmp$/i.test(name);
// A file the library may index: a NoteMind document type that is not inside a copy, a bundle or app state.
const DOCUMENT_TYPE=/\.(nm|wm|md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs)$/i;
// True when any folder on the way to the file is hidden.
function inHiddenFolder(file){
 let dir=path.dirname(String(file));
 for(;;){
  const name=path.basename(dir),up=path.dirname(dir);
  if(!name)return false;
  if(bundleName(name)||legacyFolder(up,name))return true;
  if(up===dir)return false;
  dir=up;
 }
}
function indexable(file){
 if(typeof file!=='string'||!DOCUMENT_TYPE.test(file))return false;
 const name=path.basename(file);
 if(!name||name.startsWith('.')||strayTemp(name))return false;
 return !inHiddenFolder(file);
}
// Where a library record must not live, whatever its type: a copy, a bundle, app state or a leftover temp file.
function excludedPath(file){
 return strayTemp(path.basename(String(file)))||inHiddenFolder(file);
}
const exists=async file=>{try{await fs.lstat(file);return true;}catch(error){return error.code!=='ENOENT'&&error.code!=='ENOTDIR';}};
async function move(from,to){
 try{await fs.rename(from,to);}
 catch(error){if(error.code!=='EXDEV')throw error;await fs.copyFile(from,to);await fs.rm(from,{force:true});}
}
// Merge one folder into another: a file moves unless the target already holds a newer (or equal) copy; empty folders are removed.
async function mergeFolder(from,to,moved){
 await fs.mkdir(to,{recursive:true});
 for(const entry of await fs.readdir(from,{withFileTypes:true})){
  const source=path.join(from,entry.name),target=path.join(to,entry.name);
  if(entry.isSymbolicLink()){await fs.rm(source,{force:true});continue;}
  if(entry.isDirectory()){await mergeFolder(source,target,moved);continue;}
  const have=await fs.lstat(target).catch(()=>null);
  if(have){
   const mine=await fs.stat(source);
   if(have.mtimeMs>=mine.mtimeMs){await fs.rm(source,{force:true});continue;}
   await fs.rm(target,{force:true});
  }
  await move(source,target);moved.count++;
 }
 await fs.rmdir(from).catch(()=>{});
}
// Move the app-state folders out of <documents>/NoteMind into userData. Backups and Installation Backups stay where they are.
async function migrate({documentsFolder,userData,log=()=>{}}){
 const moved={count:0};
 if(!documentsFolder||!await exists(documentsFolder))return moved;
 const jobs=[...WORK_FOLDERS.map(name=>[name,workFolder(userData,name)]),['Devices',path.join(userData,'devices')]];
 for(const [name,target] of jobs){
  const source=path.join(documentsFolder,name);
  try{if((await fs.lstat(source)).isDirectory())await mergeFolder(source,target,moved);}
  catch(error){if(error.code!=='ENOENT')log('state migration '+name+' failed: '+error.message);}
 }
 try{
  for(const entry of await fs.readdir(documentsFolder,{withFileTypes:true})){
   if(!entry.isFile()||!/^recovered\b.*\.tmp$/i.test(entry.name))continue;
   const target=path.join(userData,'stray-recovered');await fs.mkdir(target,{recursive:true});
   await move(path.join(documentsFolder,entry.name),path.join(target,entry.name));moved.count++;
  }
 }catch(error){if(error.code!=='ENOENT')log('state migration of stray files failed: '+error.message);}
 if(moved.count)log('moved '+moved.count+' app-state files out of '+documentsFolder);
 return moved;
}
module.exports={WORK_FOLDERS,workRoot,workFolder,padOwnerFile,configure,hiddenFolder,indexable,excludedPath,hiddenFolderName,stateName,strayTemp,migrate,exists};
