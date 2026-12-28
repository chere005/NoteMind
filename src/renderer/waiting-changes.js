'use strict';
// Changes from before that were not in the file when it was opened, and were answered with Later (archive/nm-recovery.cjs): the tab shows the file without
// them. It says so for as long as they wait, and offers them again.
(()=>{
 const files=new Set(),inside=(file,key)=>{const at=notePathKey(file);return at===key||at.startsWith(key+'/')||at.startsWith(key+'\\');},waits=tab=>!!tab?.doc.path&&[...files].some(key=>inside(tab.doc.path,key));
 let notice=null;
 async function recover(tab){
  const notes=window.NoteMindNotes,file=tab.doc.path;await notes.flush();
  if(!await window.notemind.askWaiting(file))return;
  // Every tab of that file (a project has several) reads it again.
  const key=[...files].find(key=>inside(file,key))||notePathKey(file);for(const other of tabs.filter(other=>other.doc.path&&inside(other.doc.path,key)))await notes.reloadFromDisk(other,other.doc.path);
  shown();
 }
 function shown(){
  const on=waits(activeTab)&&!activeTab.unavailable;if(!on){if(notice)notice.style.display='none';return;}
  if(!notice){
   const box=notice=document.createElement('div'),text=document.createElement('span'),button=document.createElement('button');
   text.textContent='Newer changes to this Notepad are not in its file and are not shown here. NoteMind kept them.';text.style.flex='1';button.type='button';button.textContent='Recover…';button.title='Decide what happens to the changes that were kept';
   button.onclick=async()=>{button.disabled=true;try{await recover(activeTab);}catch(error){$('status').textContent=error.message;}finally{button.disabled=false;}};
   box.id='waitingNotice';box.setAttribute('role','status');Object.assign(box.style,{alignItems:'center',gap:'8px',padding:'8px 12px',background:'var(--wm-chrome)',color:'var(--wm-text)',borderBottom:'1px solid var(--wm-rule)',font:'13px/1.4 system-ui,-apple-system,sans-serif'});
   box.append(text,button);rich.parentElement.before(box);
  }
  notice.style.display='flex';
 }
 window.notemind.onRecoveryWaiting?.(({file,waiting}={})=>{if(typeof file!=='string')return;if(waiting)files.add(notePathKey(file));else files.delete(notePathKey(file));shown();});
 window.addEventListener('notemind-keep-file',shown);
 window.NoteMindWaiting={shown,waits};
})();
