'use strict';
// Password protection in the window (docs/NM-FORMAT-v2.md section 11): the two Password commands, and closing what is shown of
// a file when its eight hours end.
(()=>{
 const notes=()=>window.NoteMindNotes,say=text=>{$('status').textContent=text;};
 const containerOf=file=>/^(.*\.nmpr)[\\/]notes[\\/]/i.exec(file)?.[1]||file;
 const low=file=>String(file).replace(/\\/g,'/').toLowerCase();
 const tabsOf=files=>{const wanted=new Set(files.map(low));return tabs.filter(tab=>tab.doc.path&&wanted.has(low(containerOf(tab.doc.path))));};
 const refresh=()=>window.dispatchEvent(new Event('notemind-protection'));

 // Everything open from the file is written into it first; afterwards the open tabs are read again from the new file.
 async function manage(file){
  await notes().flush();
  const open=tabsOf([file]);
  for(const tab of open)if(tab.dirty)await notes().saveTab(tab);
  if(open.some(tab=>tab.dirty))return say('Save the open changes first.');
  const result=await window.notemind.protection.manage(file);
  if(!result)return;
  for(const tab of open)if(tabs.includes(tab))await notes().reloadFromDisk(tab,tab.doc.path);
  refresh();
  say({set:'Password set',change:'Password changed',remove:'Password removed'}[result.action]);
 }
 async function note(){
  const file=activeTab?.doc.path;
  if(file&&NoteMindNames.isProjectNote(file))return say('A note in a project uses the project’s password (Projects menu).');
  if(!file||!/\.(nm|wm)$/i.test(file))return say('Save this Notepad as a .nm file to set a password.');
  await manage(file);
 }
 async function project(current){
  if(!current?.file||!current.container)return say('Save this project once before setting a password.');
  await manage(current.file);
 }
 window.NoteMindProtect={project:current=>project(current).catch(error=>say(error.message))};
 window.addEventListener('notemind-command',event=>{if(event.detail==='notePassword')void note().catch(error=>say(error.message));});

 window.notemind.protection?.onLock(async({id,files})=>{
  try{
   const open=tabsOf(files);
   if(open.length){
    for(const tab of open)if(tab.dirty)await notes().saveTab(tab).catch(()=>{});   // the working copy keeps what a failed save leaves
    window.dispatchEvent(new CustomEvent('notemind-lock',{detail:{tabIds:open.map(tab=>tab.id)}}));
    removeTrashedTabs(open.filter(tab=>tabs.includes(tab)));
    await notes().session();
    say('Password protected Notepads were locked.');
   }
  }finally{await window.notemind.protection.locked(id);}
 });
 window.notemind.protection?.onLocked(refresh);
})();
