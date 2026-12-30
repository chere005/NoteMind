(() => {
 const N=window.NoteMindNotes,api=N.api;let records=[],settings={smartFolders:[],sort:'manual',tagCatalog:['Priority'],tagColors:{}},refreshTimer,loaded=false;
 const escape=s=>escapeHtml(String(s));
 function publishLibrary(){window.dispatchEvent(new CustomEvent('notes-library',{detail:{records,settings}}));}
 // A draft that was just deleted or saved as a file leaves the list at once: the sidebar would show it as a closed draft until the next refresh.
 function forgetDraft(id){const left=records.filter(record=>record.path||record.id!==id);if(left.length===records.length)return;records=left;publishLibrary();}
 async function refresh(){records=await api.list({});settings=await api.settings();loaded=true;publishLibrary();return records;}
 const showError=error=>{$('status').textContent=error.message;};
 api.onChanged(()=>{clearTimeout(refreshTimer);refreshTimer=setTimeout(()=>refresh().catch(showError),300);});window.addEventListener('notes-ready',()=>void refresh());
 window.addEventListener('focus',()=>{void api.settings().then(latest=>{
  const colorsChanged=JSON.stringify(settings.tagColors||{})!==JSON.stringify(latest.tagColors||{});
  settings=latest;
  if(colorsChanged&&loaded)publishLibrary();   // before the first list there is nothing to show, and an empty one would be taken for the library
 }).catch(showError);});
 const matchesNote=(note,target)=>target.path?note.path&&notePathKey(note.path)===notePathKey(target.path):note.id===target.id;
 const liveTab=target=>tabs.find(tab=>!tab.placeholder&&!tab.unavailable&&matchesNote(tab.doc,target));   // an unavailable tab holds less than its file
 const tagKey=tag=>tag.toLowerCase();
 async function changeTag(target,tag,assign){
  const sync=window.NoteMindDocumentSync;
  let tab=liveTab(target),loaded,saved;
  try{
   if(!tab){
    if(target.path){const opened=await window.notemind.openPath(target.path);loaded=sync?await sync.hydrate(opened):opened;}
    else loaded=await api.openDraft(target.id);
    tab=liveTab(target);
   }
   const note=tab?.doc||loaded;
   if(!note?.id)throw Error('The Notepad could not be found.');
   const assigned=note.meta?.tags||[],key=tagKey(tag),remaining=assigned.filter(name=>tagKey(name)!==key);
   const alreadyAssigned=remaining.length!==assigned.length;
   if(assign===alreadyAssigned)return;
   if(assign&&assigned.length>=100)throw Error('A Notepad can hold up to 100 tags.');
   const meta={...note.meta,tags:assign?[...assigned,tag]:remaining};
   if(/\.(txt|py|c|h|cc|cpp|cxx|hpp|hh|rs)$/i.test(note.path||'')){
    await api.meta(note.id,{tags:meta.tags});
    if(tab?.doc===note)note.meta=meta;
   }else if(tab){
    note.meta=meta;
    tab.dirty=true;
    if(tab===activeTab)dirty=true;
    N.changed(tab,{scheduleSave:false});
    await N.flushTarget({tab},{requireDurable:true});
    if(tab.saveError&&tab!==activeTab)$('status').textContent=tab.saveError;
   }else {saved=note.path?await api.autosave({...note,meta}):await api.draft({...note,meta});if(!note.path)N.wholeDraft(saved);}
   await refresh();
  }finally{if(saved)sync?.releaseDocument(saved);if(loaded)sync?.releaseDocument(loaded);}
 }
 async function editCatalogTag(previous){
  const name=await window.notemindPrompt(previous===undefined?'Add Tag to List':'Rename Tag in List',previous);
  if(!name)return;
  settings=await api.settings({tag:{name,previous}});
  await refresh();
 }
 function tagChoices(tags,catalog=settings.tagCatalog||[]){
  const choices=new Map(catalog.map(tag=>[tagKey(tag),tag]));
  for(const tag of tags)if(!choices.has(tagKey(tag)))choices.set(tagKey(tag),tag);
  return choices;
 }
 function editTagColor(choices,preferredTag){
  let saving=false;
  async function save(color){
   if(saving)return;
   saving=true;
   try{
    settings=await api.settings({tagColor:{name:tagSelect.value,color}});
    publishLibrary();
    dialog.close();
   }finally{saving=false;}
  }
  const dialog=N.dialog('Tag Color',
   '<label>Tag<select data-tag-color-name autofocus></select></label><label>Color<input type="color" data-tag-color-value></label>',
   [{label:'Save',run:()=>save(colorInput.value)},{label:'Clear Color',run:()=>save(null)}]);
  dialog.classList.add('tag-color-dialog');
  const tagSelect=dialog.querySelector('[data-tag-color-name]');
  const colorInput=dialog.querySelector('[data-tag-color-value]');
  const clearButton=dialog.querySelector('button[title="Clear Color"]');
  for(const name of choices.values())tagSelect.add(new Option(name,name));
  tagSelect.value=choices.get(tagKey(preferredTag||''))||tagSelect.options[0].value;
  function showColor(){
   const colors=settings.tagColors||{},name=tagSelect.value,key=tagKey(name);
   const color=Object.hasOwn(colors,key)?colors[key]:null;
   tagSelect.title=name;
   colorInput.value=color||'#3478d4';
   clearButton.disabled=!color;
  }
  tagSelect.addEventListener('change',showColor);
  showColor();
  return dialog;
 }
 function tagColorItem(tags=[],preferredTag){
  const choices=tagChoices(tags);
  return {label:'Tag Color…',disabled:!choices.size,run:()=>editTagColor(choices,preferredTag)};
 }
 function tagItems(target){
  const note=liveTab(target)?.doc||records.find(record=>matchesNote(record,target))||target;
  const tags=note.meta?.tags||[];
  const assigned=new Set(tags.map(tagKey));
  const catalog=settings.tagCatalog||[];
  const choices=tagChoices(tags,catalog);
  return [
   ...Array.from(choices,([key,label])=>({label,checked:assigned.has(key),run:()=>changeTag(target,label,!assigned.has(key))})),
   ...(choices.size?['-']:[]),
   {label:'Add Tag…',run:()=>editCatalogTag()},
   tagColorItem(tags,tags[0]),
   ...(catalog.length?[{label:'Rename Tag in List',submenu:catalog.map(tag=>({label:tag,run:()=>editCatalogTag(tag)}))}]:[])
  ];
 }
 // The tags in a field that lists them with commas. A tag in use that holds a comma itself stays one tag.
 function fieldTags(value,assigned=[]){
  const plain=parts=>parts.map(part=>part.trim()).join(',').toLowerCase(),parts=value.split(',').map(part=>part.trim()),found=[];
  const whole=new Map([...records.flatMap(record=>record.meta?.tags||[]),...(settings.tagCatalog||[]),...assigned].filter(tag=>tag.includes(',')).map(tag=>[plain(tag.split(',')),tag]));
  for(let at=0,end;at<parts.length;at=end){
   for(end=parts.length;end>at+1&&!whole.has(plain(parts.slice(at,end)));)end--;
   found.push(end>at+1?whole.get(plain(parts.slice(at,end))):parts[at]);
  }
  return found.filter(Boolean);
 }
 async function info(target=activeTab.doc){await N.flush();let record=records.find(r=>r.id===target.id||target.path&&r.path&&notePathKey(r.path)===notePathKey(target.path));if(!record&&target.path){const opened=await window.notemind.openPath(target.path);record={...opened};}record ||= target;const meta=record.meta||{};
  const d=N.dialog('Notepad Details','<p class="notes-muted">'+escape(NoteMindNames.isProjectNote(record.path||target.path)?NoteMindNames.name({path:record.path||target.path,title:record.title,projectNote:record.projectNote||target.projectNote}):(record.title||record.path||'Untitled'))+'</p><label><input data-pin type="checkbox"'+(meta.pinned?' checked':'')+'> Pin Notepad</label>'+(window.NoteMindMode?.of(target)?'':'<label>Tags, separated by commas<input data-tags value="'+escape((meta.tags||[]).join(', '))+'" placeholder="work, ideas"></label>')+'',[{label:'Apply',run:async()=>{const patch={pinned:d.querySelector('[data-pin]').checked,...(d.querySelector('[data-tags]')?{tags:fieldTags(d.querySelector('[data-tags]').value,meta.tags)}:{})};await api.meta(record.id,patch);const tab=tabs.find(t=>t.doc.id===record.id&&!t.unavailable);if(tab){tab.doc.meta={...tab.doc.meta,...patch};if(tab===activeTab)markDirty();else{tab.dirty=true;N.changed(tab);}await N.flush();}else if(record.path){const opened=await window.notemind.openPath(record.path);await api.autosave({...opened,meta:{...opened.meta,...patch}});}else{const draft=await api.openDraft(record.id);await api.draft({...draft,meta:{...draft.meta,...patch}});}d.close();await refresh();}}]);
 }
 function insertNoteLink(dialog,insertion,record){
  const label=record.title.replace(/[\\\[\]*_~`<>^=]/g,'\\$&');
  // The native modal makes the editor inert until it closes.
  dialog.close();
  N.insertMarkdownFor(insertion,`[${label}](notemind:${record.id})`,{inline:true});
  if(insertion.tab===activeTab&&!visual)source.focus({preventScroll:true});
 }
 async function library(options={}){const insertion=options.link?(options.insertion||N.captureInsertion()):null;await N.flush();await refresh();const d=N.dialog(options.link?'Link to Notepad':'Notepads','<div class="notes-filter"><input data-query type="search" placeholder="Search titles, text, tags, and image text" aria-label="Search library"><select data-filter aria-label="Filter"><option value="">All Notepads</option><option value="pinned">Pinned</option><option value="attachments">With Attachments</option><option value="checklists">Checklists</option></select><select data-sort aria-label="Sort"><option value="modified">Recently Edited</option><option value="created">Recently Created</option><option value="title">Title</option></select></div><div class="notes-records"></div>');d.querySelector('[data-sort]').value=settings.sort==='manual'?'modified':settings.sort;
  for(const f of settings.smartFolders){const o=document.createElement('option');o.value='smart:'+f.id;o.textContent=f.name;d.querySelector('[data-filter]').append(o);}const tags=[...new Set(records.flatMap(r=>r.meta?.tags||[]))].sort();for(const tag of tags){const o=document.createElement('option');o.value='tag:'+tag;o.textContent='#'+tag;d.querySelector('[data-filter]').append(o);}
  let generation=0;
  const draw=async()=>{
   const current=++generation,value=d.querySelector('[data-filter]').value,query=d.querySelector('[data-query]').value,sort=d.querySelector('[data-sort]').value,filter={query,sort,...(value.startsWith('smart:')?{smartId:value.slice(6)}:value.startsWith('tag:')?{tags:[value.slice(4)]}:{[value]:true})};
   const list=await api.list(filter);
   if(current!==generation||!d.open)return;
   const box=d.querySelector('.notes-records');box.replaceChildren();
   for(const r of list){
    if(insertion&&(r.id===insertion.tab.doc.id||matchesNote(insertion.tab.doc,r)))continue;
    const row=document.createElement('div');row.className='notes-record';
    const button=document.createElement('button');button.type='button';button.className='notes-record-open';
    button.innerHTML='<strong>'+escape((r.meta?.pinned?'📌 ':'')+r.title)+'</strong><small>'+escape((r.meta?.tags||[]).map(t=>'#'+t).join(' ')+(r.path?' · '+r.path:' · Draft'))+'</small>'+(r.excerpt?'<small>'+escape(r.excerpt)+'</small>':'');if(r.sealed)window.NoteMindLock?.mark(button.querySelector('strong'),true);
    button.onclick=()=>action(async()=>{if(!d.open)return;if(insertion)insertNoteLink(d,insertion,r);else{await N.openRecord(r);d.close();}});
    row.append(button);
    if(!insertion){const more=document.createElement('button');more.textContent='⋯';more.title='Notepad details';more.onclick=()=>action(()=>info(r));row.append(more);}
    box.append(row);
   }
   if(!box.children.length)box.textContent='No matching Notepads.';
  };
  d.querySelectorAll('input,select').forEach(el=>el.oninput=()=>void draw().catch(showError));
  d.querySelector('[data-sort]').onchange=async()=>{await api.settings({sort:d.querySelector('[data-sort]').value});await draw();};await draw();return d;
 }
 async function smartFolder(existing={}){const d=N.dialog(existing.id?'Edit Smart Folder':'New Smart Folder','<label>Name<input data-name value="'+escape(existing.name||'')+'"></label><label>All of these tags<input data-tags value="'+escape((existing.tags||[]).join(', '))+'" placeholder="work, ideas"></label><label>Containing text<input data-query value="'+escape(existing.query||'')+'"></label><label>Edited within<select data-days><option value="0">Any time</option><option value="1">Today</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option></select></label>'+[['pinned','Pinned only'],['attachments','Has attachments'],['checklists','Has checklists']].map(([key,label])=>'<label><input type="checkbox" data-'+key+(existing[key]?' checked':'')+'> '+label+'</label>').join(''),[{label:'Save',run:async()=>{await api.settings({folder:{id:existing.id,name:d.querySelector('[data-name]').value,tags:fieldTags(d.querySelector('[data-tags]').value,existing.tags),query:d.querySelector('[data-query]').value,days:+d.querySelector('[data-days]').value,pinned:d.querySelector('[data-pinned]').checked,attachments:d.querySelector('[data-attachments]').checked,checklists:d.querySelector('[data-checklists]').checked}});d.close();await refresh();}}]);d.querySelector('[data-days]').value=String(existing.days||0);return d;}
 async function smartFolders(){await refresh();const d=N.dialog('Smart Folders','<p class="notes-muted">A saved filter that updates as your Notepads change. All selected rules must match.</p><div class="notes-records"></div>',[{label:'New Smart Folder',run:()=>smartFolder()}]);for(const f of settings.smartFolders){const row=document.createElement('div');row.className='notes-record';const name=document.createElement('button');name.textContent=f.name;name.onclick=()=>action(()=>smartFolder(f));const remove=document.createElement('button');remove.textContent='Remove';remove.onclick=async()=>{await api.settings({remove:f.id});row.remove();await refresh();};row.append(name,remove);d.querySelector('.notes-records').append(row);}return d;}
 // How often a document being edited is written back to its file while changes keep coming (docs/NM-FORMAT-v2.md, section 7.3).
 async function saveInterval(){await refresh();const d=N.dialog('Save Interval','<p class="notes-muted">NoteMind writes your changes to the file shortly after you stop, and at least this often while you keep working.</p><label>Every <select data-pack></select></label>');const select=d.querySelector('[data-pack]');for(const minutes of [1,2,3,5,10,15,30,60]){const o=document.createElement('option');o.value=String(minutes);o.textContent=minutes===1?'1 minute':minutes+' minutes';select.append(o);}select.value=String(settings.packMinutes||5);select.onchange=async()=>{settings=await api.settings({packMinutes:Number(select.value)});publishLibrary();};return d;}
 async function versions(){
  const target=activeTab;await N.flush();const list=await api.versions(target.doc.id),d=N.dialog('Version History','<div class="versions-layout"><div class="version-list"></div><article class="version-preview"></article></div>'),preview=d.querySelector('.version-preview'),images=window.NoteMindImagePreviews?.create?.({lazy:true});
  let generation=0,restoring=false,shown=null;
  const release=value=>window.NoteMindDocumentSync?.releaseDocument?.(value);
  const clear=()=>{try{images?.clear();}finally{const previous=shown;shown=null;release(previous);}};
  d.addEventListener('close',()=>{generation++;clear();});
  for(const version of list.slice().reverse()){
   const button=document.createElement('button');button.textContent=new Date(version.created).toLocaleString()+' · '+version.label;
   button.onclick=async()=>{
    if(restoring)return;const currentRun=++generation;clear();preview.textContent='Loading version…';let old;
    try{
     old=await api.version(target.doc.id,version.id);if(currentRun!==generation||!d.isConnected)return;shown=old;
     preview.innerHTML=NoteMindDocument.render(old.text,old.assets,old.meta,images?.url,images?.size,old.mode==='markdown'?{markdownMode:true}:undefined);images?.retainMany([old.assets]);images?.mount(preview,()=>shown?.assets||{});
     const restore=document.createElement('button');const whole=old.mode!=='markdown'&&!!window.NoteMindMode?.of?.(target.doc);   // a Markdown file cannot hold a whole Notepad: that one opens beside it
     restore.textContent=whole?'Open as Notepad':'Restore This Version';restore.className='restore-version';restore.title=whole?'Open this version as a new Notepad, with everything in it':'Restore this saved version to the original Notepad';
     restore.onclick=()=>action(async()=>{
      if(restoring||currentRun!==generation||!d.isConnected)return;const held=window.NoteMindDocumentSync?.capture(old)||old;restoring=true;restore.disabled=true;d.querySelectorAll('.version-list button').forEach(button=>button.disabled=true);
      try{
       if(whole){await addTab({...held,assets:window.NoteMindDocumentSync?.copyAssets(held.assets)||{...held.assets},id:crypto.randomUUID(),path:null,revision:undefined,created:undefined,recoveryId:undefined});markDirty();d.close();return;}
       await N.flush();if(!d.isConnected)return;if(!tabs.includes(target))throw Error('The original Notepad is no longer open.');const before=N.snapshot(target),edit=target.editVersion||0,receipt=await api.snapshot(before,'Before version restoration');release(receipt);
       if(!d.isConnected)return;if(!tabs.includes(target))throw Error('The original Notepad is no longer open.');if(edit!==(target.editVersion||0))throw Error('The Notepad changed while restoring. Try again.');
       const current=target.doc;target.doc={...held,...(held.mode==='markdown'?{meta:current.meta}:{}),id:current.id,path:current.path,revision:current.revision,created:current.created};target.dirty=true;if(activeTab===target)activeTab=null;activateTab(target);markDirty();await api.meta(target.doc.id,target.doc.meta||{});await N.flush();d.close();$('status').textContent='Version restored';
      }finally{if(held!==old)release(held);restoring=false;restore.disabled=false;d.querySelectorAll('.version-list button').forEach(button=>button.disabled=false);}
     });preview.prepend(restore);
    }catch(error){if(shown===old)clear();if(currentRun===generation&&d.isConnected)d.querySelector('.notes-message').textContent=error.message;}
    finally{if(old&&shown!==old)release(old);}
   };d.querySelector('.version-list').append(button);
  }
  if(!list.length)preview.textContent='Versions appear after this Notepad has been saved.';else d.querySelector('.version-list button').click();return d;
 }

 async function deleted(){
  const d=N.dialog('Recently Deleted','<p class="notes-muted">Items moved to Trash in NoteMind can be restored here, including after a restart.</p><div class="notes-records"></div>');
  d.classList.add('recently-deleted');
  const list=d.querySelector('.notes-records'),status=d.querySelector('.notes-message'),footer=d.querySelector('.dialog-actions');
  const close=footer.querySelector('button'),bulk=document.createElement('button');
  bulk.type='button';bulk.textContent='Clear Recently Deleted';bulk.dataset.clearDeletedAll='';bulk.disabled=true;
  footer.prepend(bulk);
  let entries=[],busy=false;

  function updateButtons(){
   bulk.disabled=busy||!entries.length;
   for(const button of Array.from(list.querySelectorAll('button')))button.disabled=busy;
  }
  function draw(){
   list.replaceChildren();
   for(const item of entries){
    const row=document.createElement('div'),label=document.createElement('div'),actions=document.createElement('div');
    row.className='notes-record';actions.className='deleted-row-actions';
    const title=document.createElement('strong'),detail=document.createElement('small');
    title.textContent=item.name;
    detail.textContent=(item.path||'Unsaved Notepad')+' · '+new Date(item.deletedAt).toLocaleString();
    label.append(title,detail);row.append(label,actions);
    for(const choose of item.kind==='draft'?[false]:[false,true]){
     const button=document.createElement('button');
     button.type='button';button.textContent=choose?'Restore To…':'Restore';
     button.onclick=()=>perform(button,()=>restore(item,choose),item.path&&!choose?' Use Restore To to choose a new name.':'');
     actions.append(button);
    }
    const clear=document.createElement('button');
    clear.type='button';clear.textContent='Clear';clear.dataset.clearDeleted='';
    clear.setAttribute('aria-label',`Clear ${item.name} from Recently Deleted`);
    clear.onclick=()=>clearItems(clear,item);
    actions.append(clear);list.append(row);
   }
   if(!entries.length)list.textContent='No deleted items.';
   updateButtons();
  }
  function remove(item){
   entries=item?entries.filter(entry=>entry.id!==item.id):[];
   if(d.open)draw();
  }
  // Whether no file has this name now.
  const vacant=async file=>{const {gone,offline}=await api.filesPresence([file]);return gone.includes(file)||offline.includes(file);};
  async function restore(item,choose){
   const file=await api.restoreDeleted(item.id,choose);
   if(!file)return;
   remove(item);
   if(file.draft)await N.openRecord({id:file.draft});
   // The links and tabs of the old name follow the file, unless another file has that name by now: then they are that file's.
   else if(file!==item.path&&(notePathKey(file)===notePathKey(item.path)||await vacant(item.path)))window.dispatchEvent(new CustomEvent('notemind-path-renamed',{detail:{from:item.path,to:file}}));
   window.dispatchEvent(new Event('notes-files-changed'));
   await refresh();
   $('status').textContent=file.draft?'Draft restored':'Restored '+file;
  }
  async function perform(button,run,hint=''){
   if(busy||!d.open)return;
   const focus=document.activeElement===button;
   busy=true;updateButtons();status.textContent='';
   try{await run();}
   catch(error){
    status.textContent=error.message+hint;
    try{await reload();}catch{}
   }finally{
    busy=false;updateButtons();
    if(focus&&d.open&&(document.activeElement===document.body||document.activeElement===d)){
     (button.isConnected&&!button.disabled?button:close).focus({preventScroll:true});
    }
   }
  }
  function clearItems(button,item){
   if(busy||!d.open||!entries.length)return;
   const question=item?`Clear “${item.name}” from Recently Deleted?`:'Clear Recently Deleted?';
   const effect=item?'This permanently removes its recovery copy from NoteMind.':'This permanently removes all recovery copies in Recently Deleted from NoteMind.';
   const systemTrash=(item?item.path:entries.some(entry=>entry.path))?' Saved files may still be recoverable from your system Trash.':'';
   if(!window.confirm(question+'\n\n'+effect+systemTrash))return;
   return perform(button,async()=>{
    const count=item?await api.clearDeleted(item.id):await api.clearDeleted();
    remove(item);
    status.textContent=count===0?(item?'This item is already gone.':'No deleted items to clear.'):`Cleared ${count} ${count===1?'item':'items'}.`;
   });
  }
  async function reload(){
   const data=await api.deleted();
   if(d.open){entries=data.slice().reverse();draw();}
  }
  bulk.onclick=()=>clearItems(bulk);
  status.textContent='Loading deleted items…';
  try{await reload();status.textContent='';}
  catch(error){status.textContent='Could not load Recently Deleted. '+error.message;}
  return d;
 }
 const linkMessages={missing:'That file was not found.',['needs-save']:'Save this Notepad first to open links relative to it.',blocked:'That link type is not opened.',cancelled:''};
 rich.addEventListener('click',e=>{const a=e.target.closest('a[href]');if(!a||e.button!==0||a.dataset.attachment)return;const href=a.getAttribute('href'),force=e.metaKey||e.ctrlKey;if(!force&&(e.shiftKey||e.altKey||!getSelection().isCollapsed))return;const attached=[href,href.replace(/#.*$/,'')].find(name=>name&&doc.assets[name]);if(attached){e.preventDefault();action(()=>window.NoteMindAttachments.preview(attached));return;}if(/^notemind:|^#/i.test(href))return;e.preventDefault();action(async()=>{const result=await window.notemind.openLinkPath(href,doc.path||null);if(result?.status==='notepad')window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:result.path}));else if(result?.status==='failed')$('status').textContent='Could not open the link: '+result.message;else if(result&&linkMessages[result.status])$('status').textContent=linkMessages[result.status];});});
 // Import › Markdown as Notepad: the main process reads the file as Convert to NoteMind note does, with every file it links to, into an unsaved Notepad.
 window.addEventListener('notemind-command',e=>{if(e.detail!=='importMarkdown'||!window.notemind.importMarkdown)return;e.stopImmediatePropagation();action(async()=>{const id=await window.notemind.importMarkdown();if(id)await N.openRecord({id});});},true);
 rich.addEventListener('click',e=>{const a=e.target.closest('a[href^="notemind:"]');if(!a)return;e.preventDefault();action(()=>N.openRecord({id:a.getAttribute('href').slice(9)}));});
 window.addEventListener('notemind-command',e=>{const tasks={noteInfo:info,library,smartFolders,versions,recentlyDeleted:deleted,insertNoteLink:()=>library({link:true})};if(tasks[e.detail])action(tasks[e.detail]);});
 window.addEventListener('notes-details',e=>action(()=>info(e.detail)));
 window.NoteMindLibrary={refresh,forgetDraft,info,tagItems,tagColorItem,library,smartFolder,smartFolders,saveInterval,versions,deleted,get records(){return records;},get settings(){return settings;}};
})();
