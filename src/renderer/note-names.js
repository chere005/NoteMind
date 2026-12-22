// One place that names an open document for the user: tab text, tooltips, aria labels, window title, confirms and status lines.
// A file is named by its file name; a project note (a note inside a container .nmpr, addressed by the virtual path
// <Project>.nmpr/notes/<uuid>.nm) by the name its project shows for it. No label is ever built from a project note's path.
(function(){
 // The renderer twin of parseNotePath in src/archive/nm-project.cjs: same test, both path separators.
 const noteRule=/^(.+\.nmpr)[\\/]notes[\\/]([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.nm$/i;
 function isProjectNote(path){
  const match=typeof path==='string'?noteRule.exec(path):null;
  return match?{file:match[1],id:match[2].toLowerCase()}:null;
 }
 const windows=()=>window.notemind?.platform==='win32'||/Win/i.test(window.navigator?.platform||'');
 const keyOf=path=>{const value=windows()?String(path).replace(/\\/g,'/').toLowerCase():String(path);return value.replace(/\/$/,'');};
 const registry=new Map();
 const projectOf=file=>String(file||'').split(/[\\/]/).pop().replace(/\.nmpr$/i,'');
 // The names inside the protected projects this window has unlocked, by project file. Held here only, never stored.
 const titles=new Map();
 // `name` null or empty goes back to the file's name. Returns true when it changed (the caller redraws).
 function setProject(file,name){
  if(!file)return false;
  const key=keyOf(file),old=titles.get(key)||null,next=name||null;
  if(next)titles.set(key,next);else titles.delete(key);
  return old!==next;
 }
 const projectName=file=>file&&titles.get(keyOf(file))||null;
 const forgetProjects=()=>titles.clear();
 // Remember what a project calls a note. Returns true when the name or project changed (the caller redraws open tabs).
 function set(path,info){
  if(!isProjectNote(path)||!info)return false;
  const key=keyOf(path),old=registry.get(key),next={name:String(info.name||'').trim()||(old?.name||''),project:info.project||old?.project||projectOf(isProjectNote(path).file)};
  registry.set(key,next);
  return !old||old.name!==next.name||old.project!==next.project;
 }
 const entry=doc=>{
  const kept=doc?.path?registry.get(keyOf(doc.path)):null,own=doc?.projectNote;
  const file=isProjectNote(doc?.path)?.file;
  return {name:kept?.name||own?.name||doc?.title||'Untitled',project:projectName(file)||kept?.project||own?.project||projectOf(file)};
 };
 const fileLabel=path=>String(path).split(/[\\/]/).pop().replace(/\.(nm|wm)$/i,'');
 function name(doc){
  if(!doc)return 'Untitled';
  if(!doc.path)return doc.title||'Untitled';
  return isProjectNote(doc.path)?entry(doc).name:fileLabel(doc.path);
 }
 function tooltip(doc){
  if(!doc?.path)return 'Untitled';
  if(!isProjectNote(doc.path))return doc.path;
  const info=entry(doc);
  return (info.project?info.project+' › ':'')+info.name;
 }
 function windowTitle(doc,dirty){
  const label=name(doc)+(dirty?' •':'');
  return isProjectNote(doc?.path)?label+' — '+(entry(doc).project||'Project')+' — NoteMind':label+' — NoteMind';
 }
 // The name of a file or project note given only its path (status lines, confirms): a project note we know by name, else "this note".
 function pathName(path){
  if(!path)return 'Untitled';
  if(!isProjectNote(path))return String(path).split(/[\\/]/).pop();
  return registry.get(keyOf(path))?.name||'this note';
 }
 window.NoteMindNames={isProjectNote,set,setProject,projectName,forgetProjects,name,tooltip,windowTitle,pathName,has:path=>registry.has(keyOf(path))};
})();
