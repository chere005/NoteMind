'use strict';
// Password protection in the window (docs/NM-FORMAT-v2.md section 11): the two Password commands, locking a protected Notepad
// in place when it loses focus, and closing what is shown of a file when its eight hours end.
(()=>{
 const notes=()=>window.NoteMindNotes,say=text=>{$('status').textContent=text;};
 const containerOf=file=>/^(.*\.nmpr)[\\/]notes[\\/]/i.exec(file)?.[1]||file;
 const low=file=>String(file).replace(/\\/g,'/').toLowerCase();
 const tabsOf=files=>{const wanted=new Set(files.map(low));return tabs.filter(tab=>tab.doc.path&&wanted.has(low(containerOf(tab.doc.path))));};
 const refresh=()=>window.dispatchEvent(new Event('notemind-protection'));
 // The names of locked projects leave the window at once; an unlocked one's comes back with its next listing.
 const retitle=()=>window.dispatchEvent(new Event('notemind-project-titles'));

 // Everything open from the file is written into it first; afterwards the open tabs are read again from the new file, and one
 // that took text meanwhile is saved into it instead.
 async function manage(file){
  await notes().flush();
  const open=tabsOf([file]);
  for(const tab of open)if(tab.dirty)await notes().saveTab(tab);
  if(open.some(tab=>tab.dirty))return say('Save the open changes first.');
  const result=await window.notemind.protection.manage(file);
  if(!result)return;
  // A project whose password was set or removed may have another file name now.
  if(result.file)window.dispatchEvent(new CustomEvent('notemind-project-moved',{detail:{from:file,to:result.file}}));
  for(const tab of open)if(tabs.includes(tab)){
   if(result.revision)tab.doc.revision=result.revision;
   if(result.action)tab.doc.sealed=result.action!=='remove';
   if(!tab.dirty&&(result.action||result.file||result.recovered))await notes().reloadFromDisk(tab,tab.doc.path);
  }
  // Also what came while they were read again. The message below says when it is not saved.
  for(const tab of open)if(tab.dirty&&tabs.includes(tab))await notes().saveTab(tab).catch(()=>{});
  await notes().session();
  refresh();
  // The library records now say whether the file is protected: the locks beside its name follow at once.
  await window.NoteMindLibrary?.refresh?.().catch(()=>{});
  if(!result.action)return;
  const unsaved=open.some(tab=>tabs.includes(tab)&&tab.dirty);
  say({set:'Password set',change:'Password changed',remove:'Password removed'}[result.action]+(result.warning?'. '+result.warning:'')+(unsaved?(result.warning?' ':'. ')+'The open changes are not saved yet.':''));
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
 // ----- locking in place -----
 // A protected Notepad locks when it loses focus: another Notepad from a different file is shown, its tab closes, or the window
 // loses focus. Its tab stays open behind a cover and its password is asked again when it is shown. The text and unsaved changes
 // stay as they are (the working copy keeps being written), so nothing is lost; the eight-hour lock above still closes it.
 // The lock belongs to the tab, so a rename or move of its file keeps it; main is told too, and asks before the same content opens
 // anywhere else (the file again, a copy, another note of the project).
 const left=new Set(),asking=new Map(),editorWrap=rich.parentElement;
 const keyOf=tab=>tab?.doc?.sealed&&tab.doc.path?low(containerOf(tab.doc.path)):null;
 const isLocked=tab=>!!tab&&left.has(tab)&&tabs.includes(tab);
 // Lock every open tab of these tabs' files; `gone` are tabs already closed, whose files main still has to hear about.
 function lockTabs(locked,gone=[]){
  const keys=new Set([...locked,...gone].map(keyOf).filter(Boolean));if(!keys.size)return;
  for(const tab of tabs)if(keys.has(keyOf(tab)))left.add(tab);
  const files=[...new Set([...locked,...gone,...tabs].filter(tab=>keys.has(keyOf(tab))).map(tab=>tab.doc.path))];
  void window.notemind.protection.leave?.(files)?.catch?.(()=>{});
 }
 function release(keys){for(const tab of [...left])if(!tabs.includes(tab)||keys.has(keyOf(tab)))left.delete(tab);}
 const cover=document.createElement('div'),coverText=document.createElement('p'),unlock=document.createElement('button');
 cover.id='protectCover';cover.hidden=true;cover.setAttribute('role','region');cover.setAttribute('aria-label','Locked Notepad');
 unlock.type='button';unlock.textContent='Unlock…';unlock.title='Enter the password to show this Notepad';
 cover.append(coverText,unlock);document.body.append(cover);
 const place=()=>{const r=editorWrap.getBoundingClientRect();Object.assign(cover.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});};
 new ResizeObserver(()=>{if(!cover.hidden)place();}).observe(editorWrap);
 let shownTab=null,coverOn=false,askOnFocus=false;
 function apply(){
  const on=isLocked(activeTab);
  if(on)coverText.textContent='“'+NoteMindNames.name(activeTab.doc)+'” is locked.';
  if(on===coverOn)return;coverOn=on;
  document.body.classList.toggle('protect-locked',on);
  for(const element of [editorWrap,$('toolbar'),$('pane'),$('output')])if(element)element.inert=on||element===$('toolbar')&&!!activeTab?.unavailable;   // a Notepad that could not be opened has no tools either
  cover.hidden=!on;if(on){place();if(document.hasFocus())unlock.focus({preventScroll:true});}
 }
 async function ask(tab){
  if(!isLocked(tab))return true;
  // Main is asked also about a tab that is not `sealed` any more (its file lost its password outside NoteMind, notes-core.js adoptDraft): it says whether one is needed.
  const key=tab.doc.path?low(containerOf(tab.doc.path)):'';
  if(key&&!asking.has(key))asking.set(key,(async()=>{
   try{if(await window.notemind.protection.verify(tab.doc.path)){release(new Set([keyOf(tab)||key]));return true;}return false;}
   catch(error){say(error.message);return false;}
   finally{asking.delete(key);}
  })());
  const ok=!key||await asking.get(key);
  if(ok)left.delete(tab);
  apply();
  if(ok&&tab===activeTab&&tabs.includes(tab))(visual?rich:source).focus({preventScroll:true});
  return ok;
 }
 // Called by activateTab after every switch.
 function activated(){
  const previous=shownTab;shownTab=activeTab;
  if(previous&&previous!==activeTab){const key=keyOf(previous);if(key&&key!==keyOf(activeTab))lockTabs(tabs.includes(previous)?[previous]:[],tabs.includes(previous)?[]:[previous]);}
  apply();
  if(isLocked(activeTab)){const tab=activeTab;setTimeout(()=>{if(tab===activeTab)void ask(tab);},0);}
 }
 unlock.addEventListener('click',()=>void ask(activeTab));
 // The window lost focus to another app or window (main/protect.cjs leaves out the password window and file dialogs).
 window.notemind.protection?.onBlur?.(()=>{
  lockTabs(tabs.filter(keyOf));
  askOnFocus=isLocked(activeTab);apply();
 });
 window.addEventListener('focus',()=>{if(!askOnFocus)return;askOnFocus=false;if(isLocked(activeTab))void ask(activeTab);});
 // While the shown Notepad is locked only commands that do not touch its text run.
 const ALLOWED=new Set(['new','open','save','closeTab','moveTabLeft','moveTabRight','chooseFolder','importDocument','importMarkdown','projectAddFiles','projectDefault','projectNew','projectOpen','projectPassword','projectRename','projectSaveAs','pythonSetup','quickNote','quickReference','shortcuts','sidebarToggle','welcome','welcomeNote','workspaceWindow','searchNotepads','zoomIn','zoomOut','zoomReset','notePassword','paneToggle']);
 window.addEventListener('notemind-command',event=>{if(isLocked(activeTab)&&!ALLOWED.has(String(event.detail))){event.preventDefault();event.stopImmediatePropagation();say('Unlock this Notepad first.');}},true);
 window.NoteMindProtect={project:current=>project(current).catch(error=>say(error.message)),activated,isLocked,unlock:()=>ask(activeTab),allowed:id=>ALLOWED.has(String(id))};
 window.addEventListener('notemind-command',event=>{if(event.detail==='notePassword')void note().catch(error=>say(error.message));});

 window.notemind.protection?.onLock(async({id,files})=>{
  let unsaved=[];
  try{
   for(const file of files)NoteMindNames.setProject(file,null);
   retitle();
   const locking=new Set(files.map(low));
   for(const dialog of document.querySelectorAll('dialog[data-project]'))if(locking.has(low(dialog.dataset.project)))dialog.close();
   const open=tabsOf(files);
   if(open.length){
    // Nobody may be there: the text leaves the screen first, and nothing is asked. The working copy takes it, and main packs that.
    for(const tab of open)left.add(tab);apply();
    for(const tab of open)if(tab.dirty)await notes().saveSealed(tab).catch(()=>{});
    unsaved=open.filter(tab=>tab.dirty&&tabs.includes(tab));   // a tab that could not be saved stays, locked in place: its text is nowhere else
    window.dispatchEvent(new CustomEvent('notemind-lock',{detail:{tabIds:open.map(tab=>tab.id)}}));
    removeTrashedTabs(open.filter(tab=>tabs.includes(tab)&&!unsaved.includes(tab)));
    await notes().session();
    say('Password protected Notepads were locked.');
   }
  }finally{
   // Their password is forgotten now and asked for again at the next open, so they are not also locked in place.
   release(new Set(files.map(low)));for(const tab of unsaved)if(tabs.includes(tab))left.add(tab);apply();
   await window.notemind.protection.locked(id);
  }
 });
 window.notemind.protection?.onLocked(()=>{NoteMindNames.forgetProjects();retitle();refresh();});
 // The password was given again where the same content opened (main/protect.cjs): its tabs here show again too.
 window.notemind.protection?.onShown?.(files=>{if(!Array.isArray(files))return;release(new Set(files.map(file=>low(containerOf(file)))));apply();});
})();
