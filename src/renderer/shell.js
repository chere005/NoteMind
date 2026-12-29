(() => {

  const byId = id => document.getElementById(id);
  const iconPaths = {"search": "<circle cx=\"7\" cy=\"7\" r=\"4.25\"/><path d=\"m10.5 10.5 3.5 3.5\"/>", "plus": "<path d=\"M8 3.5v9M3.5 8h9\"/>", "folder": "<path d=\"M1.75 4.5A1.5 1.5 0 0 1 3.25 3h3l1.5 1.5h5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 1-1.5 1.5h-9.5a1.5 1.5 0 0 1-1.5-1.5z\"/>", "doc": "<path d=\"M4 1.75h5.5L13 5.25v9H4z\"/><path d=\"M9.5 1.75v3.5H13\"/>", "chev": "<path d=\"M4.5 6.5 8 10l3.5-3.5\"/>", "chevr": "<path d=\"M6.5 4.5 10 8l-3.5 3.5\"/>", "more": "<circle cx=\"3.5\" cy=\"8\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"8\" cy=\"8\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/><circle cx=\"12.5\" cy=\"8\" r=\"1.1\" fill=\"currentColor\" stroke=\"none\"/>", "dup": "<rect x=\"5.25\" y=\"5.25\" width=\"8\" height=\"8\" rx=\"1.5\"/><path d=\"M10.75 2.75h-6a2 2 0 0 0-2 2v6\"/>", "trash": "<path d=\"M2.75 4.25h10.5M6 4.25V2.75h4v1.5\"/><path d=\"m4 4.25.6 9h6.8l.6-9M6.75 6.75v4.25M9.25 6.75v4.25\"/>", "close": "<path d=\"m4 4 8 8M12 4l-8 8\"/>"};
  const iconMarkup = (name,size=16,classes="") => `<svg class="wm-icon ${classes}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${iconPaths[name]||""}</svg>`;
  const iconElement = (name,size,classes="") => { const box=document.createElement("span");box.innerHTML=iconMarkup(name,size,classes);return box.firstElementChild; };


  const tree = byId('sidebarTree'), sidebar = byId('sidebar'), pane = byId('pane'),rowActionProviders=new WeakMap();

  function titleLine(row) {
    const title=row.querySelector('.title');
    if(title.parentNode.classList.contains('note-title-line'))return title.parentNode;
    const line=document.createElement('div');
    line.className='note-title-line';
    title.replaceWith(line);
    line.append(title);
    return line;
  }

  const folderKey = 'notemind.openFolders', expanded = new Set(), contents = new Map();

  let roots = [], activePath = null, search = '', generation = 0, searchResults = [], menu = null, dragging = null, renderAfterDrag = false;
  const notepadDragType='application/x-notemind-notepad';

  let deletedPaths=[],hiddenFiles=new Set();let searchIndex=-1;let openDrafts=[],drafts=[],activeId=null,activeNoteId=null;let editing=false;window.addEventListener('sidebar-edit',e=>{editing=e.detail;render()});
  let registryReady=false,draftsKnown=false,libraryKnown=false,projectFolder=null;
  let documentProjects=[],projectBoundaries=[],unavailableRoots=[],sectionCounts=new Map();
  let libraryRecords=[],librarySettings={sort:'manual',smartFolders:[]},libraryFilter=null,libraryHits=[],scanTimer,libraryFilterRun=0;
  let noteAliases=new Map(),scanRun=0;
  const recordsById=new Map(),recordsByPath=new Map();
  const physicalNotePath=file=>noteAliases.get(file)||file;
  // The unsaved Notepads of the sidebar: the open ones, then those whose tab was closed with Keep Draft, the last edited first. The library can
  // be a moment behind a tab (a draft just saved as a file), so an open Notepad is never taken from it. A draft open in another window is not closed.
  function listDrafts(){
    const open=new Set([...openDrafts.map(draft=>draft.noteId),...(typeof tabs==='undefined'?[]:tabs.map(tab=>tab.doc?.id))]);
    drafts=[...openDrafts,...libraryRecords.filter(record=>!record.path&&!record.blank&&!record.savedOver&&!record.openElsewhere&&!open.has(record.id)).map(record=>({noteId:record.id,title:record.title||'Untitled'}))];
  }
  window.addEventListener('notes-library',e=>{
    libraryRecords=e.detail.records;libraryKnown=true;
    librarySettings=e.detail.settings;
    recordsById.clear();
    recordsByPath.clear();
    for(const record of libraryRecords){
      if(record.path)recordsByPath.set(notePathKey(record.path),record);
      else recordsById.set(record.id,record);
    }
    listDrafts();
    if(search)byId('sidebarSearch').dispatchEvent(new Event('input'));
    else if(libraryFilter)void applyLibraryFilter(libraryFilter);
    else render();
  });
  window.NoteMindTagDots=(row,tags)=>paintTagDots(row,tags);
  function paintTagDots(row,tags) {
    if(!tags?.length)return;
    const names=[...new Map(tags.map(tag=>[tag.toLowerCase(),tag])).values()];
    const tagColors=librarySettings.tagColors||{};
    const colors=[...new Set(names.map(tag=>tagColors[tag.toLowerCase()]).filter(color=>typeof color==='string'&&/^#[a-f0-9]{6}$/i.test(color)))].slice(0,3);
    const dots=document.createElement('span');
    dots.className='note-tag-dots';
    dots.title='Tags: '+names.join(', ');
    dots.setAttribute('role','img');
    dots.setAttribute('aria-label',dots.title);
    for(const color of colors.length?colors:[null]){
      const dot=document.createElement('span');
      dot.className='note-tag-dot';
      if(color)dot.style.setProperty('--tag-color',color);
      dots.append(dot);
    }
    titleLine(row).append(dots);
  }
  // A password protected file shows a lock after its name. The library record says so (main/notes-store.cjs lists a protected
  // file by name with `sealed`), and so does an open tab's document, which is current the moment a password is set.
  const openSealed=file=>!!file&&typeof tabs!=='undefined'&&tabs.some(tab=>tab.doc?.sealed&&tab.doc.path&&samePath(tab.doc.path,file));
  function paintLock(row,on){if(on)window.NoteMindLock?.mark(titleLine(row),true);}
  window.addEventListener('notes-files-changed',()=>void refresh());
  async function applyLibraryFilter(filter){const current=++libraryFilterRun;libraryFilter=filter;const hits=await window.notemind.notes.list(filter);if(current!==libraryFilterRun||libraryFilter!==filter)return;libraryHits=hits;render();}
  function draftActions(record){return [
    {label:'Open',run:()=>window.NoteMindNotes.openRecord(record)},
    {label:'Save As…',run:()=>window.NoteMindNotes.saveDraft(record)},
    {label:'Rename…',run:()=>window.NoteMindNotes.renameDraft(record)},
    {label:'Duplicate',run:()=>window.NoteMindNotes.duplicateDraft(record)},
    {label:'Tags',submenu:window.NoteMindLibrary?.tagItems(record)||[]},
    {label:'Notepad Details…',run:()=>window.NoteMindLibrary.info(record)},'-',
    {label:'Delete Draft…',danger:true,run:()=>window.NoteMindNotes.trash(record),quickRun:()=>window.NoteMindNotes.trash(record,false)}
  ];}
  function rowControls(button,name,actions){
    rowActionProviders.set(button,actions);
    const run=entry=>Promise.resolve().then(entry).catch(error=>byId('status').textContent=error.message);
    button.addEventListener('contextmenu',event=>{event.preventDefault();event.stopPropagation();showMenu(actions(),event.clientX,event.clientY,{label:'Options for '+name});});
    button.addEventListener('keydown',event=>{if(event.target!==button)return;const list=actions(),remove=list.find(entry=>entry?.danger);if(event.key==='Delete'||event.key==='Backspace'&&(event.metaKey||event.ctrlKey)){if(remove){event.preventDefault();event.stopPropagation();disarmTrash();run(remove.run);}}else if(event.key==='ContextMenu'||event.key==='F10'&&event.shiftKey){event.preventDefault();const r=button.getBoundingClientRect();showMenu(list,r.left+24,r.bottom-4,{trigger:button,label:'Options for '+name});}});
    const list=editing?actions():[],remove=list.find(entry=>entry?.danger);
    if(editing&&remove){
      const controls=document.createElement('span');controls.className='row-buttons';
      const copy=list.find(entry=>entry?.label==='Duplicate');
      if(copy){const duplicate=document.createElement('button');duplicate.className='row-button';duplicate.title='Duplicate';duplicate.setAttribute('aria-label','Duplicate '+name);duplicate.innerHTML=iconMarkup('dup',14);duplicate.onclick=event=>{event.stopPropagation();run(copy.run);};controls.append(duplicate);}
      const trash=document.createElement('button');trash.className='row-button trash';trash.title='Delete (click twice)';trash.setAttribute('aria-label','Delete '+name);trash.setAttribute('aria-pressed','false');trash.innerHTML=iconMarkup('trash',14);let expiry;
      trash.onclick=event=>{event.stopPropagation();clearTimeout(expiry);if(trash.classList.contains('armed')){trash.classList.remove('armed');trash.setAttribute('aria-pressed','false');run(remove.quickRun||remove.run);}else{tree.querySelectorAll('.trash.armed').forEach(control=>{control.classList.remove('armed');control.setAttribute('aria-pressed','false');});trash.classList.add('armed');trash.setAttribute('aria-pressed','true');trash.title='Click again to delete';expiry=setTimeout(()=>{trash.classList.remove('armed');trash.setAttribute('aria-pressed','false');trash.title='Delete (click twice)';},4000);}};controls.append(trash);button.append(controls);
    }else{
      const more=document.createElement('button');more.className='row-more';more.title='Notepad options';more.dataset.menuTrigger=button.dataset.path?'sidebar-entry:'+button.dataset.path:'sidebar-draft:'+button.dataset.noteId;more.setAttribute('aria-haspopup','menu');more.setAttribute('aria-expanded','false');more.setAttribute('aria-label','Options for '+name);more.innerHTML=iconMarkup('more',14);more.onclick=event=>{event.stopPropagation();const r=more.getBoundingClientRect();showMenu(actions(),r.left,r.bottom,{trigger:more,label:'Options for '+name});};button.append(more);
    }
  }
  function libraryRow(record,top){
    if(record.path){row({name:record.title,path:record.path,type:'file',library:true,excerpt:record.excerpt,meta:record.meta,sealed:!!record.sealed},0);return;}
    const item=document.createElement('div');item.className='tree-row note-row'+(search?' hit-row':'')+(record.id===activeNoteId?' open':'');item.tabIndex=0;item.dataset.noteId=record.id;item.setAttribute('role','treeitem');if(search)item.id='sidebar-hit-'+searchResults.indexOf(record);item.innerHTML=iconMarkup('doc',15,'row-icon')+'<div class="text"><div class="title"></div><div class="snippet"></div></div>';item.querySelector('.title').textContent=record.title;item.querySelector('.snippet').textContent=record.excerpt||'Unsaved Notepad';item.onclick=()=>window.dispatchEvent(new CustomEvent('notemind-open-preview',{detail:{record}}));item.onkeydown=event=>{if(event.target===item&&(event.key==='Enter'||event.key===' ')){event.preventDefault();item.click();}};
    paintTagDots(item,(record.meta||recordsById.get(record.id)?.meta)?.tags);
    if(!currentProject().readOnly){item.draggable=true;item.addEventListener('dragstart',event=>{dragging={kind:'draft',id:record.id,record};setTimeout(()=>{item.classList.add('dragging-row');if(search)showFolderStrip();},0);event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',record.title);});item.addEventListener('dragend',endDrag);if(top)topDropZone(item,'draft:'+record.id);}
    rowControls(item,record.title,()=>draftActions(record));tree.append(item);
  }
  function orderItems(items){if(librarySettings.sort==='manual'||items.length<2)return items;if(librarySettings.sort!=='title'&&orderItems.records!==libraryRecords){const byPath=orderItems.byPath=new Map();for(const r of libraryRecords)if(r.path&&!byPath.has(r.path.toLowerCase()))byPath.set(r.path.toLowerCase(),r);orderItems.records=libraryRecords;}const record=item=>orderItems.byPath.get(item.path?.toLowerCase());return [...items].sort((a,b)=>a.type!==b.type?a.type==='directory'?-1:1:librarySettings.sort==='title'?a.name.localeCompare(b.name):(record(b)?.[librarySettings.sort==='created'?'created':'modified']||'').localeCompare(record(a)?.[librarySettings.sort==='created'?'created':'modified']||''));}
  function organizationMenu(){
    const names=[...new Set(libraryRecords.flatMap(r=>r.meta?.tags||[]))].sort();
    const tags=names.length?names.map(tag=>({label:'#'+tag,run:()=>applyLibraryFilter({tags:[tag]})})):[{label:'No tags yet',disabled:true}];
    const colorItem=window.NoteMindLibrary?.tagColorItem(names);
    if(colorItem)tags.push('-',colorItem);
    return [{label:'All Notepads…',run:()=>window.NoteMindLibrary.library()},{label:'Pinned Notepads',run:()=>applyLibraryFilter({pinned:true})},{label:'Smart Folders…',run:()=>window.NoteMindLibrary.smartFolders()},{label:'Save Interval…',run:()=>window.NoteMindLibrary.saveInterval()},{label:'Compact File…',run:()=>window.notemind.compactFile()},{label:'Tags',submenu:tags},{label:'Sort Notepads',submenu:[['manual','Manual'],['title','Title'],['modified','Recently Edited'],['created','Recently Created']].map(([sort,label])=>({label,checked:librarySettings.sort===sort,run:async()=>{await window.notemind.notes.settings({sort});librarySettings.sort=sort;render();}}))},{label:'Recently Deleted…',run:()=>window.NoteMindLibrary.deleted()}];
  }

  // A renamed or moved file keeps its place in the hand-made order of the top rows.
  const moveTop=(project,from,to)=>{if(project.topOrder)project.topOrder=project.topOrder.map(token=>window.sidebarOrder.isDraft(token)?token:movePath(token,from,to));};
  window.addEventListener('notemind-path-renamed',e=>{const {from,to}=e.detail;if(e.detail.tabsOnly)return;for(const w of workspaces){w.files=(w.files||[]).map(p=>movePath(p,from,to));w.excluded=(w.excluded||[]).map(p=>movePath(p,from,to));w.folders=w.folders.map(p=>movePath(p,from,to));w.order=window.sidebarOrder.remap(w.order||{},from,to);moveTop(w,from,to);}roots=workspaces.find(w=>w.id===workspaceId).folders;const next=[...expanded].map(p=>movePath(p,from,to));expanded.clear();next.forEach(p=>expanded.add(p));contents.clear();saveWorkspaces();void refresh();});

  let workspaces = [{ id: 'default', name: 'Default Workspace', folders: [] }], workspaceId = 'default';

  try { const stored = JSON.parse(localStorage.getItem('notemind.workspaces') || 'null'); if (Array.isArray(stored?.items) && stored.items.length) { workspaces = stored.items.filter(x => typeof x.id === 'string' && typeof x.name === 'string' && Array.isArray(x.folders)); workspaceId = stored.active; } else { const legacy = JSON.parse(localStorage.getItem(folderKey) || '[]'); if (Array.isArray(legacy)) workspaces[0].folders = legacy.filter(x => typeof x === 'string'); } } catch {}

  if (!workspaces.length) workspaces = [{ id: 'default', name: 'Default Workspace', folders: [] }];

  if (!workspaces.some(x => x.id === workspaceId)) workspaceId = workspaces[0].id;

  roots = workspaces.find(x => x.id === workspaceId).folders;

  const projectConflicts=new Set(),projectWrites=new Map(),projectEdits=new Map();
  const conflictStatus='Project changed on disk. In Project options, reload from disk or use Save Project As to keep your edits.';
  function projectError(error,project=currentProject()){
    const message=String(error?.message||error);
    if(/project changed outside/i.test(message)){
      projectConflicts.add(project.id);
      byId('status').textContent=project.id===workspaceId?conflictStatus:`${project.name} changed on disk. Open that project to review the saved version.`;
    }else byId('status').textContent=message;
  }
  // What the registry forgot on purpose (a project that took a neutral name) is not kept here either: the stored value holds its
  // old name and path. A project that is only unlisted stays, since the registry may be unreadable or new.
  const forgetUnlisted=async listed=>{const gone=await window.notemind.workspaceForgotten?.()||[];workspaces=workspaces.filter(w=>!w.file||w.id===workspaceId||!gone.includes(w.id)||listed.some(x=>x.id===w.id));};
  const rememberWorkspaces=()=>localStorage.setItem('notemind.workspaces',JSON.stringify({active:workspaceId,items:workspaces}));
  function watchRoots(){
    // A marker arriving inside a section, or disappearing inside a project, changes the tree even while collapsed.
    const folders=projectFolder?[projectFolder,...roots.filter(p=>!descendant(p,projectFolder))]:roots;
    // A watcher on a vanished directory cannot see it return. Watch for its name in the parent until it does.
    const reconnect=unavailableRoots.length&&[...roots,...(currentProject()?.files||[])].some(waitingForDocuments);
    window.notemind.watchFolders(folders,reconnect?[...new Set(unavailableRoots.map(parentOf))]:[]).catch(()=>{});
  }
  function showWorkspace(){watchRoots();rememberWorkspaces();byId('projectMenu').replaceChildren();const icon=iconElement('folder',15);const label=document.createElement('span');label.className='project-name';label.textContent=shownName(currentProject());byId('projectMenu').className='bar-btn menu label folder-button';byId('projectMenu').append(icon,label);paintProjectLock();}
  // A protected project's own name, while this window has it unlocked (note-names.js). The project values, which are stored,
  // only ever carry the file's name.
  const shownName=project=>NoteMindNames.projectName(project.file)||project.name;
  function projectTitled(){showWorkspace();if(typeof updateTitle==='function')updateTitle();}
  window.addEventListener('notemind-project-titles',projectTitled);
  // The project's file took another name (a password set or removed, a protected project renamed): the project and the open
  // tabs of its notes follow.
  function projectMoved(from,to){
   NoteMindNames.setProject(from,null);
   for(const project of workspaces)if(project.file&&samePath(project.file,from)){project.file=to;project.name=basename(to).replace(/\.nmpr$/i,'');delete project.fileRevision;}
   window.dispatchEvent(new CustomEvent('notemind-path-renamed',{detail:{from,to,tabsOnly:true}}));
   projectTitled();render();
   void window.notemind.workspaceList().then(async listed=>{await forgetUnlisted(listed);rememberWorkspaces();}).catch(error=>{byId('status').textContent=error.message;});
  }
  window.addEventListener('notemind-project-moved',e=>projectMoved(e.detail.from,e.detail.to));
  // A protected project shows the lock after its name once its tree is listed (project-tree.js passes `sealed`).
  let sealedProject=null;
  function paintProjectLock(file){if(file!==undefined)sealedProject=file;const project=currentProject();window.NoteMindLock?.mark(byId('projectMenu'),!!project?.file&&!!sealedProject&&samePath(sealedProject,project.file),12);}
  // `added`: the save only adds these links to a project another window may have open, which then takes them in instead of meeting a conflict (workspaces.cjs put).
  function persistProject(project,added){
    if(!registryReady||project.readOnly)return;
    const file=project.file;
    projectEdits.set(project.id,(projectEdits.get(project.id)||0)+1);
    // An autosave holds the path it captured until its write completes. Convert and remap open
    // tabs on that same queue, so a save cannot restore an obsolete path or edit a linked original.
    const converting=file&&project.id!=='default'&&!project.container;
    const put=async()=>{
      if(converting&&project.container)return;
      const items=await window.notemind.workspacePut(project,false,added);
      const saved=items.find(item=>item.id===project.id);
      if(projectWrites.get(project.id)!==write&&!saved?.container)return;
      // The first save of a linking project wrote the container: from here on the project lists its own items.
      if(saved?.container&&!project.container&&workspaces.includes(project)){
        // Open tabs of the notes the project took in follow them: the tab becomes the project note (same text), saving writes the project.
        const taken=Array.isArray(saved.convertedNotes)?saved.convertedNotes:[];delete saved.convertedNotes;
        Object.assign(project,saved);rememberWorkspaces();
        render();
        if(taken.length){for(const [from,to] of taken)window.dispatchEvent(new CustomEvent('notemind-path-renamed',{detail:{from,to,tabsOnly:true}}));void Promise.resolve(window.NoteMindNotes?.flush?.()).catch(()=>{});}   // a dirty tab's next save goes into the project note
      }
      if(saved?.fileRevision&&workspaces.includes(project)&&project.file===file){project.fileRevision=saved.fileRevision;rememberWorkspaces();}
      // Links another window saved meanwhile (the Welcome note's, in the Default Workspace) were kept in this save: show them too.
      const taken=saved?.adoptedLinks;
      if(taken&&workspaces.includes(project)&&project.file===file){
        for(const kind of ['files','folders'])for(const item of taken[kind]||[])if(!(project[kind]||[]).some(entry=>samePath(entry,item)))project[kind]=[...(project[kind]||[]),item];
        if(project===currentProject())roots=project.folders;
        rememberWorkspaces();render();
      }
      if(projectConflicts.delete(project.id)&&project.id===workspaceId&&byId('status').textContent===conflictStatus)byId('status').textContent='Project saved.';
    };
    const serialize=converting&&window.NoteMindNotes?.serializeProjectConversion;
    const write=(serialize?serialize(put):put())
      .catch(error=>{if(projectWrites.get(project.id)===write)projectError(error,project);})
      .finally(()=>{if(projectWrites.get(project.id)===write)projectWrites.delete(project.id);});
    projectWrites.set(project.id,write);
    return write;
  }
  // The top section (unsaved drafts, then attached files) is one list. project.topOrder holds its order as tokens: 'draft:<noteId>' or an
  // attached file's path (compared case-insensitively); project.files is kept in the same relative order for anything that reads it alone.
  const attachedFiles=()=>(currentProject().files||[]).filter(file=>!hiddenFiles.has(file)&&!deletedPaths.some(path=>descendant(file,path))&&!roots.some(folder=>descendant(file,folder)));
  const pinnedRecords=()=>libraryRecords.filter(r=>r.meta?.pinned&&!r.savedOver);
  const topNatural=()=>{const pinned=new Set(pinnedRecords().map(r=>r.id));return [...drafts.filter(d=>!pinned.has(d.noteId)).map(d=>'draft:'+d.noteId),...attachedFiles()];};
  const topTokens=()=>window.sidebarOrder.arrange(topNatural(),currentProject().topOrder||[]);
  const dragToken=d=>d.kind==='draft'?'draft:'+d.id:d.path;
  // Over a draft or attached-file row: where a dragged draft or attached file would land (manual sort only, not while searching or filtering).
  function topIntent(event,el,token){
    if(!dragging||!['draft','attached'].includes(dragging.kind)||librarySettings.sort!=='manual'||search||libraryFilter||currentProject().readOnly||currentProject().container)return null;
    if(dragToken(dragging).toLowerCase()===token.toLowerCase())return null;
    const rect=el.getBoundingClientRect();return (event.clientY-rect.top)/Math.max(1,rect.height)<.5?'before':'after';
  }
  function reorderTop(source,target,after){
    const project=currentProject(),next=window.sidebarOrder.reorder(topTokens(),source,target,after);
    project.topOrder=next;project.files=window.sidebarOrder.syncFiles(project.files||[],next);saveWorkspaces();render();
  }
  // Drop handlers of a draft row (an attached file's row has them in row()).
  function topDropZone(el,token){
    const clear=()=>el.classList.remove('drop-before','drop-after');
    el.addEventListener('dragover',event=>{const operation=topIntent(event,el,token);if(!operation)return;event.preventDefault();event.dataTransfer.dropEffect='move';clear();el.classList.add('drop-'+operation);});
    el.addEventListener('dragleave',clear);
    el.addEventListener('drop',event=>{const operation=topIntent(event,el,token),moving=dragging;if(!operation||!moving)return;event.preventDefault();event.stopPropagation();endDrag();reorderTop(dragToken(moving),token,operation==='after');});
  }
  function saveWorkspaces(){const project=currentProject();project.folders=roots;
    if(project.topOrder&&!project.container){const live=topNatural();if(!draftsKnown||!libraryKnown)live.push(...project.topOrder.filter(window.sidebarOrder.isDraft));project.topOrder=window.sidebarOrder.prune(project.topOrder,live);}
    showWorkspace();return persistProject(project);}

  function dismissMenu() { if (menu) menu.remove(); menu = null; }

  function disarmTrash(){tree.querySelectorAll('.trash.armed').forEach(control=>{control.classList.remove('armed');control.setAttribute('aria-pressed','false');control.title='Delete (click twice)';});}
  function showMenu(items, x, y, options={}) { disarmTrash();if(window.notemindFloatingMenu){window.notemindFloatingMenu(items,x,y,options);return;}dismissMenu(); menu = document.createElement('div'); menu.className = 'shell-menu'; menu.setAttribute('role', 'menu'); for (const item of items) { if (item === '-') { menu.append(document.createElement('hr')); continue; } const button = document.createElement('button'); button.textContent = item.label; button.setAttribute('role', 'menuitem'); button.disabled = Boolean(item.disabled); if (item.danger) button.classList.add('danger'); button.onclick = () => { dismissMenu(); Promise.resolve().then(item.run).catch(error => { byId('status').textContent = error.message; }); }; menu.append(button); } document.body.append(menu); const rect = menu.getBoundingClientRect(); menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - rect.width - 4))}px`; menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - rect.height - 4))}px`; menu.querySelector('button:not(:disabled)')?.focus(); }

  document.addEventListener('pointerdown', event => { if (menu && !menu.contains(event.target)) dismissMenu(); }, true);

  document.addEventListener('keydown', event => {if(event.key==='Escape')disarmTrash(); if (menu && event.key === 'Escape') { dismissMenu(); event.preventDefault(); } });

  const askText=(title,value='',project='')=>window.notemindPrompt(title,value,project);

  function switchWorkspace(id) { if (id === workspaceId) return; currentProject().folders=roots; workspaceId=id; roots=currentProject().folders; expanded.clear(); contents.clear(); roots.forEach(path => expanded.add(path)); showWorkspace(); render(); void refresh(); }

  const currentProject=()=>workspaces.find(w=>w.id===workspaceId);
  const projectSnapshot=()=>{const w=currentProject();return {folders:[...roots],files:[...(w.files||[])],excluded:[...(w.excluded||[])]};};
  // Removing an item of the Default Workspace's own folder hides it, so the next refresh does not take it in again.
  function hideInDefault(path){const w=currentProject();if(workspaceId==='default'&&projectFolder&&window.sidebarOrder.direct(path,projectFolder)&&!(w.excluded||[]).some(p=>samePath(p,path)))(w.excluded||=[]).push(path);}
  // Linking an item back into the project lifts its own hiding; only that exact path.
  function unhide(path){const w=currentProject();if((w.excluded||[]).some(p=>samePath(p,path)))w.excluded=w.excluded.filter(p=>!samePath(p,path));}
  const inDefaultFolder=()=>workspaceId==='default'&&!!projectFolder;
  // Discover projects by file, independently of recents. Only the Default Workspace adopts the ordinary children.
  async function adoptProjectFolder(scan){
    const project=currentProject();
    if(!registryReady||!project)return;
    const found=await window.notemind.projectFolder?.().catch(()=>null);
    if(scan!==scanRun||currentProject()!==project)return;
    // A disconnected junction can change the spelling of the root. Keep both spellings until a scan succeeds.
    unavailableRoots=workspaceId==='default'&&!found?.sections
      ?[...new Set([...unavailableRoots,projectFolder,found?.folder,found?.given].filter(Boolean))]:[];
    documentProjects=found?.projects||[];
    projectFolder=found?.folder||null;
    if(workspaceId!=='default'||project.container){projectBoundaries=[];return;}
    if(!found?.sections)return;
    projectBoundaries=[...new Set(documentProjects.map(p=>p.folder).filter(folder=>!samePath(folder,projectFolder)))];
    const result=window.sidebarOrder.reconcile({...project,folders:roots,deleted:deletedPaths},found);
    if(result&&!project.readOnly){
      for(const path of expanded)if(!result.folders.some(root=>descendant(path,root)))expanded.delete(path);
      project.files=result.files;project.excluded=result.excluded;roots=project.folders=result.folders;
      result.added.folders.forEach(folder=>expanded.add(folder));
      saveWorkspaces();
    }
    return found.sections;
  }
  // A change to the project's files or folders is also a step of the window's file Undo.
  function trackProject(label,change){const before=projectSnapshot();change();const after=projectSnapshot();if(JSON.stringify(before)!==JSON.stringify(after))window.notemind.projectHistory?.(label,before,after).catch(()=>{});}
  function adoptProject(snapshot){const w=currentProject();w.folders=[...snapshot.folders];roots=w.folders;w.files=[...snapshot.files];w.excluded=[...snapshot.excluded];expanded.clear();roots.forEach(p=>expanded.add(p));contents.clear();saveWorkspaces();render();void refresh();}
  async function projectSaveAs(){const saved=await window.notemind.workspaceSave(currentProject());if(saved)await window.notemind.workspaceWindow(saved);}
  // Every rename that is still being written: a later one can be refused while an earlier one is not in the file yet.
  const renames=new Set();let managing=false;
  async function projectRename(){const current=currentProject();if(workspaceId==='default'||!current.file||current.readOnly)return;const shown=shownName(current),name=await askText('Project name',shown,NoteMindNames.projectName(current.file)?current.file:'');if(!name||name===shown)return;const job=renameProject(current,name).finally(()=>renames.delete(job));renames.add(job);await job;}
  async function renameProject(current,name){const file=current.file,next=await window.notemind.workspaceRename(current,name);if(next.file!==file)projectMoved(file,next.file);current.name=next.name;current.file=next.file;current.fileRevision=next.fileRevision;NoteMindNames.setProject(next.file,next.sealed?name.trim():null);projectTitled();render();if(next.renameWarnings?.length)byId('status').textContent=next.renameWarnings.join(' ');}
  // The password window reads the project's name and path from its file, so it waits for renames that are still being written.
  // Chosen again meanwhile, or while its window is open, it does not open a second window.
  async function projectPassword(){
    if(managing)return;managing=true;
    try{while(renames.size)await Promise.allSettled(renames);await window.NoteMindProtect.project(currentProject());}
    finally{managing=false;}
  }
  async function projectReload(){
    const current=currentProject(),edit=projectEdits.get(current.id),file=current.file;
    if(!confirm('Reload the saved project and discard unsaved project changes? Use Save Project As to keep your edits.'))return;
    await projectWrites.get(current.id);
    const loaded=await window.notemind.workspaceReload(current);
    if(loaded.id!==current.id||current!==currentProject()||current.file!==file||projectEdits.get(current.id)!==edit){byId('status').textContent='The project changed while reloading. Try again.';return;}
    workspaces[workspaces.indexOf(current)]=loaded;roots=loaded.folders;
    expanded.clear();contents.clear();roots.forEach(folder=>expanded.add(folder));
    projectConflicts.delete(current.id);showWorkspace();await refresh();
    byId('status').textContent='Project reloaded from disk.';
  }
  // A project file holds its own notes: what is added to it is copied in, never linked. `from`: true asks for folders, false for files, a list is the files themselves.
  async function importToProject(project,from){
    if(project.readOnly)throw Error('This project uses a newer format and is read only.');
    const api=window.notemind.project;
    await window.NoteMindNotes?.flush?.();   // an open Notepad goes in as it is on screen
    if(!await(Array.isArray(from)?api.importPaths(project.file,from,[]):api.importDialog(project.file,[],from)))return;
    byId('status').textContent='Imported into the project.';if(project===currentProject())render();
  }
  async function projectAddFiles(){const project=currentProject();if(project.container)return importToProject(project,false);for(const file of await window.notemind.chooseFiles())addWorkspaceFile(file);}
  async function workspaceMenu() {

    try {const shared=await window.notemind.workspaceList(); for(const w of shared){const i=workspaces.findIndex(x=>x.id===w.id);if(i<0)workspaces.push(w);else if(w.id!==workspaceId)workspaces[i]=w;}await forgetUnlisted(shared);rememberWorkspaces();}catch(error){byId('status').textContent=error.message;}

    const current=workspaces.find(w=>w.id===workspaceId), rect=byId('projectMenu').getBoundingClientRect();

    const recent=await window.notemind.workspaceRecent().catch(()=>[]),defaultProject=workspaces.find(w=>w.id==='default'),openProject=async file=>{const project=await window.notemind.workspaceOpenPath(file);if(project)await window.notemind.workspaceWindow(project);};
    const items=[...(current.readOnly?[{label:'Read only: written by a newer NoteMind',disabled:true},'-']:[]),...(current.id!=='default'&&defaultProject?[{label:'Open Default Workspace',run:()=>window.notemind.workspaceWindow(defaultProject)}]:[])];
    for(const project of documentProjects)if(!samePath(project.path,current.file))items.push({label:project.label,run:()=>openProject(project.path)});

    items.push('-',

      {label:'New Project…',run:async()=>{const item=await window.notemind.workspaceNew();if(item)await window.notemind.workspaceWindow(item);}},

      {label:'Open Project…',run:async()=>{const item=await window.notemind.workspaceOpen();if(item)await window.notemind.workspaceWindow(item);}},

      {label:'Save Project As…',run:projectSaveAs},

      {label:'Rename Project…',disabled:workspaceId==='default'||!current.file||current.readOnly,run:()=>projectRename().catch(error=>projectError(error,current))},

      {label:'Close Project Window',run:()=>window.notemind.closeWindow()},

      {label:'Remove Project from List…',disabled:workspaceId==='default',run:async()=>{if(!confirm('Remove this project from the list? Its file and notes stay on disk.'))return;await window.notemind.workspacePut(current,true);registryReady=false;window.notemind.closeWindow();}},

      '-',...(current.container?[{label:'Import Folder…',disabled:current.readOnly,run:()=>window.notemind.project.importDialog(current.file,[],true).then(()=>render())},{label:'Import Files…',disabled:current.readOnly,run:()=>window.notemind.project.importDialog(current.file,[],false).then(()=>render())}]:[{label:'Add Folder…',run:addFolder},{label:'Add Files…',run:projectAddFiles}]),

      {label:'Keep Open Notepad in Project',disabled:!activePath||!!current.readOnly||!!NoteMindNames.isProjectNote(activePath),run:()=>current.container?importToProject(current,[activePath]).catch(error=>projectError(error,current)):addWorkspaceFile(activePath)},

      {label:'Hidden Items…',disabled:!current.excluded?.length,run:()=>showMenu(current.excluded.map(folder=>({label:'Show '+basename(folder),run:()=>{trackProject('Show Hidden Item',()=>{current.excluded=current.excluded.filter(p=>p!==folder);saveWorkspaces();});render();void refresh();}})),rect.left,rect.top-180)});

    if(projectConflicts.has(current.id))items.splice(items.findIndex(item=>item?.label==='Save Project As…'),0,{label:'Reload Project from Disk',run:()=>projectReload().catch(error=>projectError(error,current))});
    const others=workspaces.filter(w=>w.id!==workspaceId);
    const addTo=async id=>{const w=workspaces.find(w=>w.id===id);if(!w||!activePath)return;if(w.container||w.readOnly)return importToProject(w,[activePath]).catch(error=>{byId('status').textContent=error.message;});w.files||=[];if(!w.files.some(p=>samePath(p,activePath))){w.files.push(activePath);await persistProject(w,{files:[activePath]});}};
    const recents=recent.filter(r=>!current.file||!samePath(r.path,current.file));
    items.splice(items.findIndex(i=>i?.label==='Save Project As…'),0,{label:'Open Recent',submenu:recents.length?recents.map(r=>({label:r.name+(r.exists?'':r.away?' (drive not connected)':' (not found)'),disabled:!r.exists,run:()=>openProject(r.path)})):[{label:'No Recent Projects',disabled:true}]});
    items.push({label:'Add to Project',disabled:!activePath||!!NoteMindNames.isProjectNote(activePath),submenu:others.length?others.map(w=>({label:w.name,run:()=>addTo(w.id)})):[{label:'No Other Projects',disabled:true}]});
    const removals=[...roots.map(folder=>({label:basename(folder),icon:'folder',run:()=>{trackProject('Remove Folder from Project',()=>{roots=roots.filter(p=>!samePath(p,folder));expanded.delete(folder);hideInDefault(folder);saveWorkspaces();});render();}})),...(current.files||[]).map(file=>({label:basename(file),icon:'doc',run:()=>{trackProject('Remove File from Project',()=>{current.files=current.files.filter(p=>!samePath(p,file));hideInDefault(file);saveWorkspaces();});render();}}))];
    if(removals.length)items.push({label:'Remove from Project',submenu:removals});
    items.push('-',{label:'Reveal in File Manager',disabled:!current.file&&!roots.length&&!inDefaultFolder(),run:()=>window.notemind.revealPath(inDefaultFolder()?projectFolder:current.file||roots[0])},{label:'Clean Up Unused Images…',run:()=>window.dispatchEvent(new CustomEvent('notemind-command',{detail:'cleanAssets'}))});
    if(items[0]==='-')items.shift();showMenu(items,rect.left,rect.top,{above:true,trigger:byId('projectMenu'),label:'Project options'});

  }

  // A container project lists its own items; an older save could have put its own .nmpr or a note's virtual path into its folders or files. Drop them once.
  function repairContainerLists(){
    const project=currentProject(),stray=item=>typeof item!=='string'||/\.nmpr([\\/]|$)/i.test(item);
    if(!project?.container||project.readOnly||!(project.folders||[]).concat(project.files||[]).some(stray))return;
    roots=project.folders=(project.folders||[]).filter(item=>!stray(item));project.files=(project.files||[]).filter(item=>!stray(item));
    expanded.clear();roots.forEach(p=>expanded.add(p));contents.clear();saveWorkspaces();
  }
  // Before 1.53, New Section in a container project made a folder beside the .nmpr and linked it, which the project never shows.
  // Bring each such folder in as a group of the project (its content is copied in, then the folder goes to the Trash), and unlink it.
  async function adoptContainerFolders(){
    const project=currentProject(),folders=[...new Set([...(project?.strandedFolders||[]),...(project?.folders||[])])];
    if(project)delete project.strandedFolders;
    if(!project?.container||project.readOnly||!project.file||!folders.length)return;
    for(const folder of folders){
      // Imported (old-format notes become notes): the copy beside the .nmpr goes to the Trash.
      // A folder from anywhere else is the person's own and stays where it is, and so does one that has anything the project did not get.
      try{const done=await window.notemind.project.importPaths(project.file,[folder],[]);if(!done||done.left?.length)byId('status').textContent=`"${basename(folder)}" stays beside the project: `+(done?'not everything in it could be taken in.':'it was not taken in.');else if(window.sidebarOrder.direct(folder,parentOf(project.file)))await window.notemind.trashEntry(folder).catch(()=>{});}
      // An empty folder becomes an empty group. Any other failure is said: the folder stays where it is.
      catch(failed){
        if(!/nothing to import/i.test(failed.message)){byId('status').textContent=`"${basename(folder)}" is not in the project yet: ${failed.message}`;continue;}
        try{await window.notemind.project.newGroup(project.file,basename(folder),[]);}catch(error){byId('status').textContent=error.message;continue;}
      }
    }
    roots=project.folders=[];expanded.clear();contents.clear();saveWorkspaces();render();
  }

  function addWorkspaceFile(file,{recordHistory=true}={}){
    if(!file||roots.some(folder=>descendant(file,folder)))return;
    const current=currentProject();
    if(current.container||NoteMindNames.isProjectNote(file))return;
    const link=()=>{current.files ||= [];if(!current.files.some(f=>samePath(f,file)))current.files.push(file);unhide(file);saveWorkspaces();};
    if(recordHistory)trackProject('Add File to Project',link);
    else link();
    render();
  }

  function adoptSavedSection(file){
    const current=currentProject();if(!file||!current.file||current.readOnly||workspaceId==='default'||current.container||NoteMindNames.isProjectNote(file))return false;
    const section=window.sidebarOrder.sectionFor(file,parentOf(current.file));
    if(!section||roots.some(folder=>descendant(file,folder))||(current.excluded||[]).some(folder=>descendant(file,folder)))return false;
    trackProject('Add Section to Project',()=>{roots.push(section);expanded.add(section);unhide(section);saveWorkspaces();});
    void refresh();return true;
  }
  window.addEventListener('notemind-keep-file',e=>{if(!adoptSavedSection(e.detail))addWorkspaceFile(e.detail);});
  const sectionFolder=()=>activePath&&roots.some(folder=>descendant(activePath,folder))&&!(currentProject().excluded||[]).some(folder=>descendant(activePath,folder))?parentOf(activePath):inDefaultFolder()?null:roots[0];
  function newNotepad(){const folder=sectionFolder();if(folder)window.dispatchEvent(new CustomEvent('notemind-new-in-folder',{detail:{folder}}));else byId('new').click();}
  async function newSection(folder=sectionFolder()){
    // A container project (.nmpr) lists only its own items: its section is a group inside the project, never a folder beside it.
    const current=currentProject();
    if(current.container){if(current.readOnly)return;const name=(await askText('New section name')||'').trim();if(!name)return;await window.notemind.project.newGroup(current.file,name,[]);if(search)searchClear.click();render();return;}
    if(!folder&&current.readOnly)return;
    const name=await askText('New section name');
    if(!name)return;
    if(folder){
      await window.notemind.createFolder(folder,name);
      expanded.add(folder);
    }else{
      const section=await window.notemind.createProjectSection(workspaceId,name);
      roots.push(section);
      expanded.add(section);
      unhide(section);
      saveWorkspaces();
    }
    if(search)searchClear.click();
    libraryFilterRun++;libraryFilter=null;
    await refresh();
  }
  const newSectionItem=folder=>({label:'New Section…',disabled:!folder&&!sectionFolder()&&currentProject().readOnly,run:()=>newSection(folder)});
  window.NoteMindSidebar={keepGuide:file=>{if(workspaceId==='default')addWorkspaceFile(file);},entryActions,draftActions,focusedDelete:()=>rowActionProviders.get(document.activeElement?.closest('#sidebarTree .tree-row'))?.().find(item=>item?.danger)?.run,newNotepad,newMenu:()=>[{label:'New Notepad',run:newNotepad},newSectionItem()],menuItems:organizationMenu};

  const parentOf = path => { const index = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')); if (index < 0) return ''; if (index === 2 && /^[a-z]:/i.test(path)) return path.slice(0, 3); return path.slice(0, index) || path.slice(0, 1); };

  const basename = path => path.split(/[\\/]/).filter(Boolean).pop() || path;

  const samePath = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

  function clearDropTargets(){
    sidebar.classList.remove('drop-target');
    for(const el of tree.querySelectorAll('.drop-target,.drop-before,.drop-after'))el.classList.remove('drop-target','drop-before','drop-after');
  }
  // Move a dragged entry into a folder section: the file or folder itself moves on disk (the same move the drop on a folder always made).
  async function moveInto(moving, folder) {
    if(moving.kind==='draft')return saveDraftInto(moving.record,folder);
    try {
      const to = await window.notemind.moveEntry(moving.path, folder);
      if (!to || samePath(to, moving.path)) return;
      for (const workspace of workspaces) { workspace.folders = workspace.folders.map(path => movePath(path, moving.path, to)); workspace.files = (workspace.files || []).map(path => movePath(path, moving.path, to)); workspace.order = window.sidebarOrder.remap(workspace.order || {}, moving.path, to); }
      roots = workspaces.find(w => w.id === workspaceId).folders;
      const nextExpanded = [...expanded].map(path => movePath(path, moving.path, to)); expanded.clear(); nextExpanded.forEach(path => expanded.add(path)); expanded.add(folder);
      contents.clear(); saveWorkspaces();
      window.dispatchEvent(new CustomEvent('notemind-path-renamed', { detail: { from: moving.path, to } }));
      await refresh();
      byId('status').textContent = 'Moved ' + basename(to) + ' into ' + basename(folder) + '.';
    } catch (error) { byId('status').textContent = error.message; }
  }
  // A dragged unsaved Notepad is saved into the folder as a new .nm: Save As without the dialog.
  async function saveDraftInto(record,folder){
    try{
      const file=await window.NoteMindNotes.saveDraft(record,folder);
      if(!file)return;
      expanded.add(folder);contents.delete(folder);await refresh();
      byId('status').textContent='Saved '+basename(file)+' into '+basename(folder)+'.';
    }catch(error){byId('status').textContent=error.message;}
  }
  const droppable=()=>dragging&&(dragging.canMove||dragging.kind==='draft');
  // Folders a drag opened by hovering over them (about 700 ms): open only for the drag, unless the drop lands inside one.
  const dragOpened=new Set(),folderOpeners=new Map(),folderHover=window.sidebarDrag.hoverOpener(path=>{if(dragging)folderOpeners.get(path)?.();});
  document.addEventListener('dragover',event=>{if(!event.target.closest?.('#sidebarTree .section-row'))folderHover.over(null);},true);
  document.addEventListener('dragleave',event=>{if(!event.relatedTarget)folderHover.over(null);},true);
  const keepOpened=folder=>{for(const path of [...dragOpened])if(descendant(folder,path))dragOpened.delete(path);};
  function endDrag(){
    folderHover.cancel();if(dragOpened.size){for(const path of dragOpened)expanded.delete(path);dragOpened.clear();renderAfterDrag=true;}
    dragging=null;clearDropTargets();
    if(renderAfterDrag){renderAfterDrag=false;queueMicrotask(render);}
    for(const node of tree.querySelectorAll('.dragging-row,.drag-strip'))node.classList.contains('drag-strip')?node.remove():node.classList.remove('dragging-row');
  }
  // While a result row is dragged, the folders it can go into are shown as a compact strip above the results.
  function showFolderStrip(){
    if(!droppable()||dragging.isRoot||tree.querySelector('.drag-strip'))return;
    const folders=[...sectionCounts.keys()];
    const strip=document.createElement('div');strip.className='drag-strip';
    const title=document.createElement('div');title.className='strip-title';title.textContent='Move into';strip.append(title);
    for(const folder of folders){
      if(dragging.path&&(samePath(parentOf(dragging.path),folder)||descendant(folder,dragging.path)))continue;
      const chip=document.createElement('div');chip.className='strip-chip';chip.textContent=basename(folder);chip.title=folder;chip.dataset.path=folder;
      chip.addEventListener('dragover',event=>{if(!droppable())return;event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';chip.classList.add('drop-target');});
      chip.addEventListener('dragleave',()=>chip.classList.remove('drop-target'));
      chip.addEventListener('drop',event=>{if(!droppable())return;event.preventDefault();event.stopPropagation();const moving=dragging;endDrag();void moveInto(moving,folder);});
      strip.append(chip);
    }
    if(strip.children.length>1)tree.prepend(strip);
  }
  function projectCopyTarget(event){
    if(dragging||search||libraryFilter||!event.dataTransfer?.types.includes(notepadDragType))return null;
    const row=event.target.closest('.tree-row[data-path]'),rowFolder=row?.classList.contains('section-row')?row.dataset.path:null;
    const fileFolder=row?.dataset.path&&parentOf(row.dataset.path);
    const folder=rowFolder||(fileFolder&&roots.some(root=>descendant(fileFolder,root))?fileFolder:null)||(inDefaultFolder()?null:roots[0]);
    if(!folder&&currentProject().readOnly)return null;
    return {folder,highlight:rowFolder?row:sidebar};
  }
  sidebar.addEventListener('dragover',event=>{
    const target=projectCopyTarget(event);
    if(!target)return;
    event.preventDefault();
    event.dataTransfer.dropEffect='copy';
    clearDropTargets();
    target.highlight.classList.add('drop-target');
  });
  sidebar.addEventListener('dragleave',event=>{if(!sidebar.contains(event.relatedTarget))clearDropTargets();});
  sidebar.addEventListener('drop',async event=>{
    const target=projectCopyTarget(event);
    if(!target)return;
    event.preventDefault();
    clearDropTargets();
    try{
      const {file,projectId}=JSON.parse(event.dataTransfer.getData(notepadDragType));
      if(projectId===workspaceId)return;
      if(currentProject().container){await importToProject(currentProject(),[file]);return;}   // a copy beside the project file would show nowhere
      const copied=await window.notemind.copyProjectNotepad(file,projectId,workspaceId,target.folder);
      if(target.folder)expanded.add(target.folder);
      else addWorkspaceFile(copied,{recordHistory:false});
      await refresh();
      byId('status').textContent='Copied '+basename(copied);
    }catch(error){byId('status').textContent=error.message;}
  });

  function waitingForDocuments(file){return unavailableRoots.some(root=>descendant(file,root));}
  function visible(item){
    if(waitingForDocuments(item.path))return false;
    if(deletedPaths.some(path=>descendant(item.path,path)))return false;
    if(workspaceId==='default'&&projectBoundaries.some(path=>descendant(item.path,path)))return false;
    // A file linked on purpose shows unless its own path is hidden; a hidden folder hides what it holds, not what was linked.
    return !(currentProject().excluded||[]).some(p=>item.attached?samePath(item.path,p):descendant(item.path,p));
  }

  function row(item, depth, isRoot = false) {
    if(!visible(item))return;

    const button = document.createElement('div'); button.tabIndex=0; button.className = 'tree-row'+(item.type==='directory'?' section-row':' note-row');button.onkeydown=e=>{if(e.target!==button)return;if(e.key==='Enter'||e.key===' '){e.preventDefault();button.click()}}; button.style.paddingLeft = `${depth * 16 + (item.type==='directory'?4:8)}px`;button.dataset.path=item.path;

    button.setAttribute('role', 'treeitem'); button.title = item.path;if(search){button.classList.add('hit-row');button.id='sidebar-hit-'+searchResults.indexOf(item);if(searchResults.indexOf(item)===searchIndex)button.classList.add('active');}

    if (samePath(activePath, item.path)) button.classList.add('open');

    const directory=item.type==='directory';
    if(directory)button.append(iconElement(expanded.has(item.path)?'chev':'chevr',12,'disclosure'));
    button.append(iconElement(directory?'folder':'doc',15,'row-icon'));
    const name=document.createElement(directory?'span':'div');name.className=directory?'name':'text';
    if(directory)name.textContent=item.name;
    else {const title=document.createElement('div');title.className='title';title.textContent=item.name.replace(/\.(nm|wm)$/i,'');name.append(title);if(item.excerpt){const snippet=document.createElement('div');snippet.className='snippet';snippet.textContent=item.excerpt;name.append(snippet);}}
    button.append(name);
    if(directory){const count=document.createElement('span');count.className='count';count.textContent=sectionCounts.get(item.path)??'';button.append(count);}

    if (item.type === 'directory') { button.setAttribute('aria-expanded', String(expanded.has(item.path))); button.onclick = () => { if (expanded.has(item.path)) expanded.delete(item.path); else expanded.add(item.path); render(); if(!contents.has(item.path))void refresh(); }; }

    else button.onclick = () => window.dispatchEvent(new CustomEvent('notemind-open-preview', { detail: { path: item.path } }));

    // Every row with a path can be dragged: a library note, an attached file or a search result as well as a folder's content.
    const canMove=!currentProject().readOnly,kind=isRoot?'root':item.attached?'attached':(item.library||search)?'loose':'child';
    const canCopy=!directory&&/\.nm$/i.test(item.path)&&(roots.some(folder=>descendant(item.path,folder))||(currentProject().files||[]).some(file=>samePath(file,item.path)));
    if(canMove||canCopy){
      button.draggable=true;
      button.addEventListener('dragstart',event=>{
        dragging={...item,isRoot,canMove,kind};
        setTimeout(()=>{button.classList.add('dragging-row');if(search)showFolderStrip();},0);
        event.dataTransfer.effectAllowed=canCopy?(canMove?'copyMove':'copy'):'move';
        event.dataTransfer.setData('text/plain',item.name);
        if(canCopy)event.dataTransfer.setData(notepadDragType,JSON.stringify({file:item.path,projectId:workspaceId}));
      });
      button.addEventListener('dragend',endDrag);
    }

    const intent = event => {
      if (dragging?.kind === 'draft') return directory ? (!currentProject().readOnly ? 'inside' : null) : kind === 'attached' ? topIntent(event, button, item.path) : null;
      if (!dragging?.canMove || samePath(dragging.path,item.path)) return null;
      if (kind === 'attached' && dragging.kind === 'attached') return topIntent(event, button, item.path);
      const rect = button.getBoundingClientRect(), fraction = (event.clientY - rect.top) / Math.max(1, rect.height);
      const manual = librarySettings.sort === 'manual';
      // Reordering means something only among rows that really are siblings: folders of the project, attached files, or one folder's content.
      const siblings = manual && !search && ((kind === 'root' && dragging.kind === 'root') || (kind === 'child' && dragging.kind === 'child' && samePath(parentOf(item.path),parentOf(dragging.path))));
      if (siblings && (item.type !== 'directory' || dragging.isRoot || fraction < .25 || fraction > .75)) return fraction < .5 ? 'before' : 'after';
      if (!dragging.isRoot && item.type === 'directory' && !descendant(item.path, dragging.path) && !samePath(parentOf(dragging.path), item.path)) return 'inside';
      return null;
    };

    button.addEventListener('dragover', event => { const operation = intent(event); folderHover.over(directory && operation === 'inside' && !expanded.has(item.path) ? item.path : null); if (!operation) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; button.classList.remove('drop-target','drop-before','drop-after'); button.classList.add(operation === 'inside' ? 'drop-target' : operation === 'before' ? 'drop-before' : 'drop-after'); });

    button.addEventListener('dragleave', () => button.classList.remove('drop-target','drop-before','drop-after'));

    button.addEventListener('drop', async event => { const operation = intent(event), moving = dragging; if (!operation || !moving) return; event.preventDefault(); event.stopPropagation(); keepOpened(operation === 'inside' ? item.path : parentOf(item.path)); endDrag(); try { if (operation !== 'inside') { if (isRoot) roots = window.sidebarOrder.reorder(roots, moving.path, item.path, operation === 'after'); else if (kind === 'attached') { reorderTop(dragToken(moving), item.path, operation === 'after'); return; } else { const parent = parentOf(item.path), entries = contents.get(parent) || []; const ordered = window.sidebarOrder.reorder(entries.map(entry => entry.path), moving.path, item.path, operation === 'after'); const workspace = workspaces.find(w => w.id === workspaceId); workspace.order ||= {}; workspace.order[parent] = ordered; contents.set(parent, window.sidebarOrder.sortItems(entries, ordered)); } saveWorkspaces(); render(); return; } await moveInto(moving, item.path); } catch (error) { byId('status').textContent = error.message; } });

    if(!directory){
      const known=recordsByPath.get(notePathKey(physicalNotePath(item.path)));
      paintTagDots(button,(item.meta||known?.meta)?.tags);
      paintLock(button,item.sealed||known?.sealed||openSealed(item.path)||openSealed(physicalNotePath(item.path)));
    }
    rowControls(button,item.name,()=>entryActions(item,isRoot));
    tree.append(button);

    if (directory && expanded.has(item.path)) { for (const child of orderItems(contents.get(item.path) || [])) row(child, depth + 1);addRow(depth+1,item.path); }
    // Opened by a hovering drag: its rows go in under it without a redraw, so the dragged row stays where it is.
    else if (directory && !search) folderOpeners.set(item.path, () => {
      if (!button.isConnected || expanded.has(item.path)) return;
      expanded.add(item.path); dragOpened.add(item.path);
      button.querySelector('.disclosure')?.replaceWith(iconElement('chev', 12, 'disclosure')); button.setAttribute('aria-expanded', 'true');
      const last = tree.lastChild;
      for (const child of orderItems(contents.get(item.path) || [])) row(child, depth + 1); addRow(depth + 1, item.path);
      const added = []; for (let node = last ? last.nextSibling : tree.firstChild; node; node = node.nextSibling) added.push(node);
      button.after(...added);
    });

  }

  const descendant = (path, base) => samePath(path, base) || path.toLowerCase().startsWith(base.toLowerCase().replace(/[\\/]+$/, '') + (base.includes('\\') ? '\\' : '/'));

  function movePath(path, from, to) { return descendant(path, from) ? to + path.slice(from.length) : path; }

  function showEntryMenu(item,isRoot,x,y){showMenu(entryActions(item,isRoot),x,y);}

  // A synced link project can arrive before its targets. Pruning even one link would save and convert the whole .nmpr.
  // Only the local workspace can forget missing links automatically.
  const canForgetMissing=project=>registryReady&&!project.readOnly&&(project.id==='default'||!project.file);
  async function dropVanishedFiles(scan){
    hiddenFiles=new Set();const project=currentProject();
    if(!project||project.container||!(project.files||[]).length)return;
    // A file in Recently Deleted is not gone: its link stays (attachedFiles hides the row) and comes back on Restore.
    const files=project.files.filter(file=>!waitingForDocuments(file)&&!deletedPaths.some(path=>descendant(file,path)));
    if(!files.length)return;
    let found;try{found=await window.notemind.notes.filesPresence(files);}catch{return;}
    if(scan!==scanRun||currentProject()!==project)return;
    for(const file of found.offline)hiddenFiles.add(file);
    if(!found.gone.length)return;
    if(!canForgetMissing(project)){for(const file of found.gone)hiddenFiles.add(file);return;}
    project.files=project.files.filter(file=>!found.gone.some(gone=>samePath(gone,file)));
    saveWorkspaces();
    byId('status').textContent='Removed '+found.gone.length+' missing '+(found.gone.length===1?'Notepad':'Notepads')+' from the list.';
  }
  // A row whose file vanished between listing and click: the row goes, the library forgets it, and the click is answered quietly.
  async function settleVanished(item,quiet){
    if(!item.path)return false;
    let found;try{found=await window.notemind.notes.filesPresence([item.path]);}catch{return false;}
    if(!found.gone.includes(item.path)&&!found.offline.includes(item.path))return false;
    // The click can beat the folder watcher. Let refresh check the root before it removes any links.
    contents.clear();await refresh();
    if(found.gone.includes(item.path)&&!waitingForDocuments(item.path))await window.notemind.notes.forgetMissing(item.path).catch(()=>{});
    byId('status').textContent=quiet?'':'"'+basename(item.path)+'" is no longer there.';
    return true;
  }
  const guardVanished=(item,items)=>items.map(entry=>{
    if(entry==='-'||entry.submenu||/^(Remove|Hide)/.test(entry.label)||(!entry.run&&!entry.quickRun))return entry;
    const quiet=/^Move to Trash/.test(entry.label),wrap=fn=>fn&&(async(...args)=>{
      if(await settleVanished(item,quiet))return;
      try{return await fn(...args);}catch(error){if(await settleVanished(item,quiet))return;throw error;}
    });
    return {...entry,run:wrap(entry.run),quickRun:wrap(entry.quickRun)};
  });
  function entryActions(item, isRoot) {

    const directory = item.type === 'directory';

    const attached=item.attached||(currentProject().files||[]).some(file=>samePath(file,item.path));

    const items = directory ? [

      { label: 'New Notepad Here', run: () => window.dispatchEvent(new CustomEvent('notemind-new-in-folder', { detail: { folder: item.path } })) },

      newSectionItem(item.path),

    ] : [

      { label: 'Open', run: () => window.dispatchEvent(new CustomEvent('notemind-open-path', { detail: item.path })) },

      { label: 'Duplicate', run: async () => { await window.NoteMindNotes.flush();const copied = await window.notemind.duplicateEntry(item.path);if(copied&&attached)addWorkspaceFile(copied);await refresh(); if (copied) window.dispatchEvent(new CustomEvent('notemind-open-path', { detail: copied })); } },

    ];

    if(!directory&&/\.(nm|wm|md|markdown|txt|py|c|h|cc|cpp|cxx|hpp|hh|rs)$/i.test(item.path))items.push(
      {label:'Tags',submenu:window.NoteMindLibrary?.tagItems({...item,path:physicalNotePath(item.path)})||[]},
      {label:'Notepad Details…',run:()=>window.NoteMindLibrary.info({path:item.path})}
    );

    items.push({ label: 'Rename…', run: async () => { await window.NoteMindNotes.flush();const current = basename(item.path), extension = directory ? '' : (current.match(/\.[^.]+$/) || [''])[0]; const stem = extension ? current.slice(0, -extension.length) : current; const input = await askText('Rename', stem); if (!input) return; const name = extension && !input.toLowerCase().endsWith(extension.toLowerCase()) ? input + extension : input; if (name === current) return; const to = await window.notemind.renameEntry(item.path, name); if (!to) return; roots = roots.map(path => movePath(path, item.path, to)); for (const workspace of workspaces) { if (workspace.id !== workspaceId) workspace.folders = workspace.folders.map(path => movePath(path, item.path, to)); workspace.order = window.sidebarOrder.remap(workspace.order || {}, item.path, to); } const nextExpanded = [...expanded].map(path => movePath(path, item.path, to)); expanded.clear(); nextExpanded.forEach(path => expanded.add(path)); contents.clear(); saveWorkspaces(); window.dispatchEvent(new CustomEvent('notemind-path-renamed', { detail: { from: item.path, to } })); await refresh(); } });

    if(!isRoot)items.push({label:'Move to Folder…',run:async()=>{const folder=await window.notemind.chooseFolder();if(!folder)return;await window.NoteMindNotes.flush();const to=await window.notemind.moveEntry(item.path,folder);if(to){window.dispatchEvent(new CustomEvent('notemind-path-renamed',{detail:{from:item.path,to}}));contents.clear();await refresh();}}});

    if(directory&&!isRoot)items.push({label:'Hide Section',run:()=>{trackProject('Hide Section',()=>{const w=workspaces.find(w=>w.id===workspaceId);(w.excluded ||= []).push(item.path);saveWorkspaces();});render();}});

    items.push({ label: 'Show in File Manager', run: () => window.notemind.revealPath(item.path) });

    if (isRoot) items.push('-', { label: 'Remove Folder from Project', run: () => { trackProject('Remove Folder from Project',()=>{roots = roots.filter(path => path !== item.path); expanded.delete(item.path); hideInDefault(item.path); saveWorkspaces();}); render(); } });

    else items.push('-', {label:'Move to Trash…',danger:true,run:()=>window.NoteMindNotes.trash(item),quickRun:()=>window.NoteMindNotes.trash(item,false)});
    if(attached)items.push({label:'Remove from Project',run:()=>{trackProject('Remove File from Project',()=>{const w=currentProject();w.files=w.files.filter(file=>!samePath(file,item.path));hideInDefault(item.path);saveWorkspaces();});render();}});

    return isRoot?items:guardVanished(item,items);

  }

  function addRow(depth,folder){const create=document.createElement('button');create.className='add-row';create.title='Create a Notepad'+(folder?' in this folder':'');create.style.paddingLeft=(8+depth*16)+'px';create.innerHTML=iconMarkup('plus',14)+'New Notepad';create.onclick=()=>folder?window.dispatchEvent(new CustomEvent('notemind-new-in-folder',{detail:{folder}})):byId('new').click();tree.append(create);}

  // A redraw between a press and what it starts (a drag, or the click) would replace the pressed row: new rows are not laid out yet
  // (content-visibility), so a drag picks up another row and a click is lost. Redraws asked for meanwhile run once the press ends.
  const press=(()=>{
    let held=false;const waiting=new Map();
    const release=()=>{if(!held)return;held=false;const jobs=[...waiting.values()];waiting.clear();if(jobs.length)setTimeout(()=>jobs.forEach(job=>job()),0);};
    tree.addEventListener('pointerdown',event=>{if(event.button===0)held=true;},true);
    // dragstart after the row's own handler (which takes over the holding), the others wherever the press ends.
    window.addEventListener('dragstart',release);
    for(const type of ['pointerup','pointercancel','contextmenu'])window.addEventListener(type,release,true);
    window.addEventListener('blur',release);
    return {defer(key,job){if(held)waiting.set(key,job);return held;}};
  })();
  window.NoteMindSidebarPress=press;

  function render() {
    // A redraw while a row is being dragged would replace the rows under the pointer: it waits for the drop or the end of the drag.
    if(dragging){renderAfterDrag=true;return;}
    if(press.defer('rows',render))return;
    const focused=document.activeElement;
    const entry=focused?.matches('#sidebarTree .tree-row')?focused.dataset:null;
    renderRows();
    if(!entry||!(entry.path||entry.noteId))return;
    const next=Array.from(tree.children).find(row=>entry.path?row.dataset.path===entry.path:row.dataset.noteId===entry.noteId);
    next?.focus({preventScroll:true});
  }

  function renderRows() {
    folderOpeners.clear();
    const container=currentProject();
    // A container project (docs/NM-FORMAT-v2.md section 8.2) lists its own items; nothing is linked.
    if(container.container&&window.NoteMindProjectTree){
      window.NoteMindProjectTree.render({tree,project:container,query:search,showMenu,iconMarkup,askText,say:text=>{byId('status').textContent=text;},refresh:()=>render(),sealed:on=>paintProjectLock(on?container.file:null),titled:projectTitled});
      return;
    }
    const attached=attachedFiles().filter(path=>visible({path,attached:true}));
    const inventory=window.sidebarOrder.inventory(roots.filter(root=>!hiddenFolders.has(root)),contents,attached,visible);
    sectionCounts=inventory.counts;
    tree.replaceChildren();const count=drafts.length+inventory.total;byId('note-count').textContent=String(count);byId('note-count').title=count+(count===1?' Notepad':' Notepads');byId('note-count').setAttribute('aria-label',byId('note-count').title);

    if (!roots.length && !attached.length && !drafts.length && !libraryFilter) {const empty=document.createElement('div');empty.className='sidebar-empty';empty.innerHTML='<div class=title>No Notepads yet</div><div class=detail>Use + above for a new Notepad, or add files from the project menu below.</div>';tree.append(empty);return;}

    if (search) { if (!searchResults.length) { const empty = document.createElement('div'); empty.className = 'empty-tree'; empty.textContent = 'No matching Notepads.'; tree.append(empty); } else for (const item of searchResults) item.path?row(item,0):libraryRow(item); return; }

    if(libraryFilter){const back=document.createElement('button');back.className='library-filter-back';back.title='Show all Notepads in this workspace';back.textContent='‹ All workspace Notepads';back.onclick=()=>{libraryFilterRun++;libraryFilter=null;render();};tree.append(back);for(const record of libraryHits)libraryRow(record);if(!libraryHits.length){const empty=document.createElement('div');empty.className='empty-tree';empty.textContent='No matching Notepads.';tree.append(empty);}return;}
    const pinned=pinnedRecords();
    if(pinned.length){const title=document.createElement('div');title.className='library-section';title.textContent='Pinned';tree.append(title);for(const record of pinned)libraryRow(record);}
    for(const folder of librarySettings.smartFolders){const item=document.createElement('div');item.className='tree-row section-row smart-folder-row';item.innerHTML=iconMarkup('folder',15,'row-icon')+'<span class="name"></span>';item.querySelector('.name').textContent=folder.name;item.tabIndex=0;item.setAttribute('role','treeitem');item.onclick=()=>applyLibraryFilter({smartId:folder.id});item.onkeydown=e=>{if(e.key==='Enter')item.click();};item.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();showMenu([{label:'Edit Smart Folder…',run:()=>window.NoteMindLibrary.smartFolder(folder)},{label:'Remove Smart Folder',run:()=>window.notemind.notes.settings({remove:folder.id})}],e.clientX,e.clientY);};tree.append(item);}

    const attachedRow=file=>row({name:basename(file),path:file,type:'file',attached:true},0);
    if(librarySettings.sort==='manual'){const byNote=new Map(drafts.map(d=>[d.noteId,d]));for(const token of topTokens()){if(window.sidebarOrder.isDraft(token)){const draft=byNote.get(token.slice(6));if(draft)libraryRow({id:draft.noteId,title:draft.title},true);}else attachedRow(token);}}
    else{for(const draft of drafts.filter(d=>!pinned.some(r=>r.id===d.noteId)))libraryRow({id:draft.noteId,title:draft.title});for(const file of orderItems(attached.map(path=>({path,name:basename(path),type:'file'}))).map(i=>i.path))attachedRow(file);}
    // The main section ends with its own New Notepad row, like each open folder: it always makes an unfiled draft (#new), never a file in the focused note's folder.
    addRow(0);

    for (const root of roots) if (!hiddenFolders.has(root)) row({ name: basename(root), path: root, type: 'directory' }, 0, true);

  }

  const hiddenFolders = new Set();

  async function settleVanishedFolder(path, code, scan) {
    if (!roots.some(root => samePath(root, path))) return;
    hiddenFolders.add(path);
    if (code !== 'ENOENT' && code !== 'ENOTDIR') return;
    let found; try { found = await window.notemind.notes.filesPresence([path]); } catch { return; }
    const project = currentProject();
    if (scan!==scanRun || !found.gone.includes(path) || !project || !canForgetMissing(project)) return;
    roots = roots.filter(root => !samePath(root, path)); expanded.delete(path); contents.delete(path); hiddenFolders.delete(path);
    saveWorkspaces();
    byId('status').textContent = `Removed “${basename(path)}” from the project: the folder is gone.`;
  }


  // Install one snapshot for both rows and counts. A slow scan cannot replace one from a later watcher event.
  async function readSections(sections,scan){
    const next=new Map(sections);
    for(const root of roots){
      if(next.has(root)||waitingForDocuments(root))continue;
      try{
        for(const [folder,items] of await window.notemind.listFolder(root,true))next.set(folder,items);
      }catch(error){byId('status').textContent=window.NoteMindErrors.prefixed('Could not open folder',error);}
      if(scan!==scanRun)return;
    }
    const order=new Map(Object.entries(currentProject().order||{}).map(([folder,list])=>[folder.toLowerCase(),list]));
    contents.clear();
    for(const [folder,items] of next){
      if(items[0]?.type==='unavailable')continue;
      hiddenFolders.delete(folder);
      const manual=order.get(folder.toLowerCase());
      contents.set(folder,manual?.length?window.sidebarOrder.sortItems(items,manual):items);
    }
    for(const root of roots){
      const marker=next.get(root)?.[0];
      if(marker?.type==='unavailable')await settleVanishedFolder(root,marker.code,scan);
      if(scan!==scanRun)return;
    }
  }

  async function addFolder() {

    if (currentProject().container) return importToProject(currentProject(), true).catch(error => projectError(error));

    if (!window.notemind.chooseFolder) { byId('status').textContent = 'Folder browsing is unavailable.'; return; }

    try { const path = await window.notemind.chooseFolder(); if (!path) return; { const swallowed = window.sidebarOrder.swallowed(path, roots, currentProject().file ? parentOf(currentProject().file) : null); if (swallowed.length && !confirm('“' + basename(path) + '” contains ' + (swallowed.length === 1 ? '“' + basename(swallowed[0]) + '”, which is already in this project' : swallowed.length + ' folders already in this project') + '. Adding it would list everything inside it. Add it anyway?')) return; } trackProject('Add Folder to Project',()=>{if (!roots.some(root => samePath(root, path))) roots.push(path); expanded.add(path); unhide(path); saveWorkspaces();}); await refresh(); }

    catch (error) { byId('status').textContent = window.NoteMindErrors.prefixed('Could not open folder',error); }

  }

  async function refresh() {
    if(!registryReady)return;
    const current=++generation,scan=++scanRun;
    const deleted=await window.notemind.notes.deletedPaths();
    if(scan!==scanRun)return;
    deletedPaths=deleted;
    const sections=await adoptProjectFolder(scan);
    if(scan!==scanRun)return;
    watchRoots();
    await dropVanishedFiles(scan);
    if(scan!==scanRun)return;
    await readSections(sections,scan);
    if(current===generation)render();
    if(scan!==scanRun)return;
    clearTimeout(scanTimer);
    scanTimer=setTimeout(async()=>{
      try{
        const result=await window.notemind.notes.scan([...roots,...(currentProject().files||[])],{includeAliases:true,skip:projectBoundaries});
        if(scan===scanRun)noteAliases=new Map(result.aliases);
      }catch(error){byId('status').textContent=error.message;}
    },500);
  }

  byId('chooseFolder').onclick = byId('chooseFolderFooter').onclick = addFolder;

  byId('projectMenu').onclick = workspaceMenu;
  // New note in a container project: an item at the end of the project, opened at once.
  document.addEventListener('click',event=>{const project=currentProject();if(!project?.container||project.readOnly||!event.target.closest?.('#new'))return;event.stopImmediatePropagation();event.preventDefault();window.notemind.project.newNote(project.file,[]).then(made=>{render();window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:made.path}));}).catch(error=>{byId('status').textContent=error.message;});},true);
  window.NoteMindProjectTree?.installDrop({sidebar,current:currentProject,refresh:()=>render(),say:text=>{byId('status').textContent=text;}});
  window.addEventListener('notemind-command',async e=>{const id=e.detail;try{if(id==='projectNew'){const item=await window.notemind.workspaceNew();if(item)await window.notemind.workspaceWindow(item);}else if(id==='projectOpen'){const item=await window.notemind.workspaceOpen();if(item)await window.notemind.workspaceWindow(item);}else if(id==='projectDefault'){const item=workspaces.find(w=>w.id==='default');if(item)await window.notemind.workspaceWindow(item);}else if(id==='projectSaveAs')await projectSaveAs();else if(id==='projectRename')await projectRename();else if(id==='projectAddFiles')await projectAddFiles();else if(id==='projectPassword')await projectPassword();}catch(error){projectError(error);}});
  window.addEventListener('notemind-protection',()=>{void refresh();});

  window.addEventListener('notemind-file-missing',()=>{void refresh();});
  // Refresh also shows the files another window added to the Default Workspace meanwhile (Add to Project): a save takes them in (workspaces.cjs put),
  // before their rows show, so that one of them can be removed again at once.
  async function takeAddedFiles(){
    const project=currentProject();if(project.id!=='default'||project.readOnly)return;
    const addition=(await window.notemind.workspaceList()).find(item=>item.id===project.id)?.fileRevision?.addition;
    if(addition&&addition.base===(project.fileRevision?.hash??null)&&project===currentProject())await saveWorkspaces();
  }
  byId('sidebarRefresh').onclick = () => takeAddedFiles().catch(()=>{}).then(refresh);
  window.addEventListener('notemind-command',e=>{if(e.detail==='newSection')newSection().catch(error=>byId('status').textContent=error.message);});

  tree.addEventListener('contextmenu', event => { if (event.defaultPrevented) return; event.preventDefault(); const folder = sectionFolder(); const items = [{ label: 'New Notepad', run: newNotepad }, newSectionItem(folder), '-', { label: 'Add Folder…', run: addFolder }, { label: 'Show Folder in File Manager', disabled: !folder&&!inDefaultFolder(), run: () => window.notemind.revealPath(folder||projectFolder) }]; showMenu(items, event.clientX, event.clientY); });

  let searchTimer;

  const searchClear=document.createElement('button');searchClear.type='button';searchClear.className='clear';searchClear.hidden=true;searchClear.tabIndex=-1;searchClear.setAttribute('aria-label','Clear search');searchClear.title='Clear Notepad search';searchClear.innerHTML=iconMarkup('close',10);searchClear.onmousedown=e=>e.preventDefault();searchClear.onclick=()=>{byId('sidebarSearch').value='';byId('sidebarSearch').dispatchEvent(new Event('input'));byId('sidebarSearch').focus();};byId('sidebarSearch').parentElement.append(searchClear);
  byId('sidebarSearch').oninput = event => {searchClear.hidden=!event.target.value.length;searchIndex=-1;byId('sidebarSearch').removeAttribute('aria-activedescendant');search=event.target.value.trim().toLowerCase();const query=search,token=++generation;clearTimeout(searchTimer);searchResults=[];render();if(!query)return;searchTimer=setTimeout(async()=>{try{const hits=await window.notemind.notes.list({query});if(token!==generation)return;searchResults=hits.filter(r=>!r.path||visible(r)).map(r=>({...r,name:r.path?basename(r.path):r.title,type:'file'}));
    // What the library found shows at once; looking through every file takes longer.
    const found=searchResults.length;if(found)render();for(const root of roots){const additional=await window.notemind.searchFolder(root,query,projectBoundaries);if(token!==generation)return;for(const item of additional)if(!searchResults.some(r=>samePath(r.path,item.path)))searchResults.push({...item,type:'file'});}if(token===generation&&(!found||searchResults.length>found)){render();if(searchIndex>=0){const row=tree.querySelectorAll('.hit-row')[searchIndex];row?.classList.add('active');}}}catch(error){byId('status').textContent=window.NoteMindErrors.prefixed('Search failed',error);}},180);};

  byId('sidebarSearch').onkeydown=e=>{if(e.defaultPrevented||e.isComposing||e.keyCode===229)return;const rows=[...tree.querySelectorAll('.hit-row')];if(e.key==='Escape'){searchClear.click();e.preventDefault();return;}if(!rows.length)return;if(e.key==='Enter'){rows[Math.max(searchIndex,0)]?.click();e.preventDefault();return;}if(!['ArrowDown','ArrowUp','Home','End'].includes(e.key))return;e.preventDefault();searchIndex=e.key==='Home'?0:e.key==='End'?rows.length-1:e.key==='ArrowDown'?Math.min(rows.length-1,searchIndex+1):searchIndex<0?rows.length-1:Math.max(0,searchIndex-1);rows.forEach((row,i)=>row.classList.toggle('active',i===searchIndex));byId('sidebarSearch').setAttribute('aria-activedescendant',rows[searchIndex].id);rows[searchIndex].scrollIntoView({block:'nearest'});};
  window.addEventListener('notemind-command',e=>{if(e.detail==='searchNotepads'){sidebarChoice=true;applySidebar();byId('sidebarSearch').focus();byId('sidebarSearch').select();}});

  let sidebarChoice=null;try{const value=JSON.parse(localStorage.getItem('notemind.sidebarVisible'));if(typeof value==='boolean')sidebarChoice=value;}catch{}
  function applySidebar(){sidebar.hidden=document.querySelector('main').hidden||(sidebarChoice===null?innerWidth<1000:!sidebarChoice);byId('sidebarResize').hidden=sidebar.hidden;byId('sidebarToggle').setAttribute('aria-expanded',String(!sidebar.hidden));}
  byId('sidebarToggle').onclick=()=>{sidebarChoice=sidebar.hidden;localStorage.setItem('notemind.sidebarVisible',JSON.stringify(sidebarChoice));applySidebar();window.dispatchEvent(new Event('resize'));};
  window.addEventListener('resize',applySidebar);applySidebar();

  setTimeout(()=>window.dispatchEvent(new Event('notemind-document-request')),0);
  window.addEventListener('notemind-document', event => { openDrafts=event.detail?.drafts||[];listDrafts();draftsKnown=true;activeId=event.detail?.activeId;activeNoteId=event.detail?.noteId;const path = event.detail?.path || null; const changed = !samePath(activePath, path) && path !== activePath; activePath = path; render(); if (changed && path) void refresh(); });

  window.addEventListener('tablet-visibility', event => { byId('paneResize').hidden = !event.detail; });

  function resize(handle, element, side, min, max) {

    let start = null;

    handle.addEventListener('pointerdown', event => { start = { x: event.clientX, width: element.getBoundingClientRect().width }; handle.setPointerCapture(event.pointerId); event.preventDefault(); });

    handle.addEventListener('pointermove', event => { if (!start) return; const width = Math.max(min, Math.min(max(), start.width + side * (event.clientX - start.x))); if(element===sidebar)document.querySelector('.workspace').style.setProperty('--sidebar-w',`${width}px`);else element.style.width = `${width}px`; window.dispatchEvent(new Event('resize')); });

    handle.addEventListener('pointerup', () => { start = null; }); handle.addEventListener('pointercancel', () => { start = null; });

    handle.addEventListener('keydown', event => { if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return; const width = element.getBoundingClientRect().width + side * (event.key === 'ArrowLeft' ? -10 : 10); if(element===sidebar)document.querySelector('.workspace').style.setProperty('--sidebar-w',`${Math.max(min,Math.min(max(),width))}px`);else element.style.width = `${Math.max(min,Math.min(max(),width))}px`; window.dispatchEvent(new Event('resize')); event.preventDefault(); });

  }

  resize(byId('sidebarResize'), sidebar, 1, 180, () => Math.min(360,innerWidth-(pane.hidden?300:600)));

  for (const root of roots) expanded.add(root);

  window.addEventListener('notemind-command',e=>{if(e.detail==='workspaceWindow')window.notemind.workspaceWindow(currentProject()).catch(error=>projectError(error));if(e.detail==='toggleEditor'){const main=document.querySelector('main');main.hidden=!main.hidden;applySidebar();if(main.hidden){pane.hidden=false;window.dispatchEvent(new CustomEvent('tablet-visibility',{detail:true}));}window.dispatchEvent(new Event('resize'));}});

  window.addEventListener('notemind-command',async e=>{if(!['undoFile','redoFile'].includes(e.detail))return;try{const result=await window.notemind.fileHistory(e.detail==='undoFile'?'undo':'redo');if(result?.change)window.dispatchEvent(new CustomEvent('notemind-path-renamed',{detail:result.change}));if(result?.project)adoptProject(result.project);await refresh();byId('status').textContent=result?result.label:'No file action to undo or redo.';}catch(error){byId('status').textContent=error.message;}});
  let keptLayout;try{keptLayout=JSON.parse(localStorage.getItem('notemind.layout')||'null')}catch{}if(Number.isFinite(keptLayout?.sidebar))document.querySelector('.workspace').style.setProperty('--sidebar-w',Math.max(180,Math.min(360,keptLayout.sidebar))+'px');

  function keepLayout(){try{localStorage.setItem('notemind.layout',JSON.stringify({sidebar:sidebar.getBoundingClientRect().width||parseFloat(getComputedStyle(sidebar).width)||240,pane:pane.getBoundingClientRect().width||460}));}catch{}}
  window.addEventListener('pointerup',keepLayout);byId('sidebarResize').addEventListener('keyup',keepLayout);

  (async()=>{try{const shared=await window.notemind.workspaceList();for(const w of shared){const i=workspaces.findIndex(x=>x.id===w.id);if(i<0)workspaces.push(w);else workspaces[i]=w;}const seed=await window.notemind.workspaceSeed();if(seed){const i=workspaces.findIndex(w=>w.id===seed.id);if(i<0)workspaces.push(seed);else workspaces[i]=seed;workspaceId=seed.id;}await forgetUnlisted(shared);if(!workspaces.some(w=>w.id===workspaceId))workspaceId='default';roots=currentProject().folders;expanded.clear();roots.forEach(p=>expanded.add(p));registryReady=true;repairContainerLists();adoptContainerFolders().catch(error=>byId('status').textContent=error.message);if(!seed?.file&&!shared.some(w=>w.id===workspaceId))saveWorkspaces();else showWorkspace();await refresh();}catch(error){byId('status').textContent=window.NoteMindErrors.prefixed('Could not load workspaces',error);}})();

  window.notemind.onFoldersChanged(async()=>{await refresh();if(search)byId('sidebarSearch').dispatchEvent(new Event('input'));});
  showWorkspace(); render(); void refresh();

})();

