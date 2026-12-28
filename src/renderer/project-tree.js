// The sidebar of a container project (docs/NM-FORMAT-v2.md section 8.2): the project's items tree read from the .nmpr, with groups
// that collapse and hide, notes named by the project (or titled from their text), files, and any entries without an item last.
// The shell hands over the tree element and a few helpers; every change goes through window.notemind.project.* to the main process.
(function(){
 let showHidden=false,serial=0,drag=null,deferred=null,tabCtx=null,current=null;
 // Groups opened by hovering a drag over them (key: JSON of the address). Shown open only for the drag; a drop inside one keeps it open.
 const opened=new Map(),openers=new Map(),keyOf=addr=>JSON.stringify(addr);
 const rowType='application/x-notemind-row';
 const api=()=>window.notemind.project;
 const el=(tag,className,text)=>{const node=document.createElement(tag);if(className)node.className=className;if(text!==undefined)node.textContent=text;return node;};
 const dnd=window.sidebarDrag,siblingsOf=new WeakMap();
 const hover=dnd.hoverOpener(key=>{const open=openers.get(key);if(drag&&open)open();});
 // Anywhere but a collapsed group row ends the hover; so do leaving the window and the end of the drag.
 document.addEventListener('dragover',event=>{if(!event.target.closest?.('#sidebarTree .section-row'))hover.over(null);},true);
 document.addEventListener('dragleave',event=>{if(!event.relatedTarget)hover.over(null);},true);
 const sameAddr=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.every((n,i)=>n===b[i]);
 const groupsOf=(rows,prefix='')=>rows.flatMap(row=>row.type==='group'?[{addr:row.addr,label:prefix+row.name},...groupsOf(row.children,prefix+row.name+' / ')]:[]);
 const startsWith=(addr,base)=>base.length<=addr.length&&base.every((n,i)=>addr[i]===n);

 async function render(ctx){
  // A redraw while a row is being dragged would replace the rows under the pointer: it waits for the drop or the end of the drag.
  if(drag){deferred=ctx;return;}
  // Nor while a row is pressed (shell.js): before the read, and again before the rows are replaced.
  if(window.NoteMindSidebarPress?.defer('project',()=>render(ctx)))return;
  current=ctx;openers.clear();
  const {tree,project,query,showMenu,iconMarkup,say,askText,refresh}=ctx,mine=++serial,file=project.file;
  let data;
  try{data=query?await api().tree(file,query):await api().tree(file);}catch(error){if(mine===serial){tree.replaceChildren(el('div','empty-tree',error.message||'The project could not be read.'));}return;}
  if(mine!==serial||window.NoteMindSidebarPress?.defer('project',()=>render(ctx)))return;
  if(data.moved)return;   // asked for a path the project has just left: what is shown stays until the new one is listed
  ctx.sealed?.(!!(data.locked||data.sealed));
  // A protected project's name is shown only while it is unlocked here.
  if(window.NoteMindNames?.setProject(file,data.locked?null:data.title))ctx.titled?.();
  if(data.locked){
   const view=el('div','sidebar-empty'),buttons=el('div','buttons'),unlock=el('button');unlock.type='button';unlock.textContent='Unlock';unlock.onclick=async()=>{try{if(await api().unlock(file))await refresh();}catch(error){say(error.message||String(error));}};
   buttons.append(unlock);view.append(el('div','title','Password protected'),buttons);tree.replaceChildren(view);window.NoteMindProjectTree.last={project:file,rows:[],readOnly:true};return;
  }
  const readOnly=!!data.readOnly,after=async job=>{try{await job();}catch(error){say(error.message||String(error));}await refresh();};
  const groups=groupsOf(data.rows||[]);
  // The row (or search hit) of the active tab's note is marked open, as a folder row is; every tab switch redraws the tree.
  const openKey=activeTab?.doc.path?notePathKey(activeTab.doc.path):null,isOpen=path=>!!openKey&&!!path&&notePathKey(path)===openKey;
  // Every note's name goes to the one display-name layer, so the tab, window title and tooltips of an open note follow the tree.
  let renamedOpen=false;
  {
   const seen=(path,name)=>{if(path&&window.NoteMindNames?.set(path,{name,project:project.name})&&tabs.some(tab=>tab.doc.path&&notePathKey(tab.doc.path)===notePathKey(path)))renamedOpen=true;};
   (function walk(rows){for(const row of rows||[])if(row.type==='group')walk(row.children);else if(row.type==='note')seen(row.path,row.name);})(data.rows);
   for(const hit of data.hits||[])seen(hit.path,hit.name);
  }
  // Deleting an item closes the tabs of what it held (its notes, and project files opened from it), from the row and from the tab alike.
  const deleteItem=async row=>{const held=await api().deleteItem(file,row.addr,row.name);if(held)await window.NoteMindNotes?.closeProjectItems(file,held);return held;};
  const importFiles=(parent,folders)=>after(async()=>{const result=await api().importDialog(file,parent,folders);if(result)say('Imported into the project.');});
  // The entries a project note offers (from its sidebar row and from its tab): one builder. `known` is the row when the tree has it; otherwise the
  // row is looked up when an entry runs.
  const entriesFor=(known,id)=>{
   const resolve=async()=>known||await rowById(file,id),gone=()=>{say('That note is no longer in the project.');},off=readOnly||!!known?.orphan;
   let deleted=false;
   return {
    rename:{label:'Rename…',disabled:off,run:async()=>{const row=await resolve();if(!row?.addr)return gone();const name=await askText('Note name',row.name);if(name&&name.trim()){await after(()=>api().renameItem(file,row.addr,name.trim()));if(window.NoteMindNames?.set(row.path,{name:name.trim(),project:project.name})&&typeof updateTitle==='function')updateTitle();}}},
    export:{label:'Export as .nm…',run:async()=>{const row=await resolve();if(!row)return gone();await after(()=>api().exportNote(file,row.id,row.name));}},
    // Resolves true only when the item was deleted (the project's own confirm answered Delete).
    del:{label:'Delete…',danger:true,disabled:off,run:async()=>{deleted=false;const row=await resolve();if(!row?.addr){gone();return false;}await after(async()=>{deleted=(await deleteItem(row))!==null;});return deleted;}}
   };
  };
  // A project note's tags live in its own front matter (row.tags); the Tags menu changes them there, then the list redraws.
  const tagMenu=row=>(window.NoteMindLibrary?.tagItems({id:row.id,path:row.path,meta:{tags:row.tags||[]}})||[]).map(item=>typeof item==='object'&&typeof item.run==='function'?{...item,run:()=>after(()=>item.run())}:item);
  const noteMenu=row=>{const entry=entriesFor(row,row.id);return [
   {label:'Open',run:()=>window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:row.path}))},
   entry.rename,entry.export,
   ...(row.path&&!row.missing?[{label:'Tags',submenu:tagMenu(row)}]:[]),
   ...moveItems(row),
   {label:row.hidden?'Show in Sidebar':'Hide from Sidebar',disabled:readOnly||row.orphan,run:()=>after(()=>api().hide(file,row.addr,!row.hidden))},
   '-',entry.del];};
  const moveItems=row=>{
   if(readOnly||!row.addr)return row.orphan?[{label:'Add to Project',disabled:readOnly,run:()=>after(()=>api().adopt(file,row.type==='note'?'note':'file',row.type==='note'?row.id:row.file))}]:[];
   const targets=[{addr:[],label:'Project'},...groups].filter(g=>!(row.type==='group'&&startsWith(g.addr,row.addr)));
   const list=siblingsOf.get(row)||[],step=direction=>{const plan=dnd.stepPlan(row.addr,direction,list.map(item=>({visible:!(item.hidden&&!showHidden)})));return {label:direction==='up'?'Move Up':'Move Down',disabled:!plan,run:()=>after(()=>api().move(file,row.addr,plan.parent,plan.index))};};
   return [step('up'),step('down'),...targets.map(g=>({label:'Move to '+g.label,disabled:sameAddr(g.addr,row.addr.slice(0,-1)),run:()=>after(()=>api().move(file,row.addr,g.addr,null))}))];
  };
  const fileMenu=row=>[
   {label:'Open',disabled:row.missing,run:async()=>{const shown=await api().openFile(file,row.file);if(shown)window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:shown}));}},
   {label:'Export…',disabled:row.missing,run:()=>after(()=>api().exportFile(file,row.file,row.name))},
   {label:'Rename…',disabled:readOnly||row.orphan,run:async()=>{const name=await askText('File name',row.name);if(name&&name.trim())await after(()=>api().renameItem(file,row.addr,name.trim()));}},
   ...moveItems(row),
   {label:row.hidden?'Show in Sidebar':'Hide from Sidebar',disabled:readOnly||row.orphan,run:()=>after(()=>api().hide(file,row.addr,!row.hidden))},
   '-',{label:'Delete…',danger:true,disabled:readOnly||row.orphan,run:()=>after(()=>deleteItem(row))}];
  const groupMenu=row=>[
   {label:'New Note in Group',disabled:readOnly,run:()=>after(async()=>{const made=await api().newNote(file,row.addr);window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:made.path}));})},
   {label:'New Group in Group…',disabled:readOnly,run:async()=>{const name=await askText('Group name','New Group');if(name&&name.trim())await after(()=>api().newGroup(file,name.trim(),row.addr));}},
   {label:'Import Files…',disabled:readOnly,run:()=>importFiles(row.addr,false)},{label:'Import Folder…',disabled:readOnly,run:()=>importFiles(row.addr,true)},'-',
   {label:'Rename…',disabled:readOnly,run:async()=>{const name=await askText('Group name',row.name);if(name&&name.trim())await after(()=>api().renameItem(file,row.addr,name.trim()));}},
   {label:row.collapsed?'Expand':'Collapse',disabled:readOnly,run:()=>after(()=>api().collapse(file,row.addr,!row.collapsed))},
   ...moveItems(row),
   {label:row.hidden?'Show in Sidebar':'Hide from Sidebar',disabled:readOnly,run:()=>after(()=>api().hide(file,row.addr,!row.hidden))},
   '-',{label:'Delete Group and Its Content…',danger:true,disabled:readOnly,run:()=>after(()=>deleteItem(row))}];
  const rootMenu=()=>[
   {label:'New Note',disabled:readOnly,run:()=>after(async()=>{const made=await api().newNote(file,[]);window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:made.path}));})},
   {label:'New Group…',disabled:readOnly,run:async()=>{const name=await askText('Group name','New Group');if(name&&name.trim())await after(()=>api().newGroup(file,name.trim(),[]));}},
   {label:'Import Files…',disabled:readOnly,run:()=>importFiles([],false)},{label:'Import Folder…',disabled:readOnly,run:()=>importFiles([],true)},'-',
   {label:showHidden?'Hide Hidden Items':'Show Hidden Items',run:()=>{showHidden=!showHidden;refresh();}}];

  // ---- dragging rows (a note or file onto a group, between rows, a group onto a group, the empty area = the end of the project) ----
  // dropped: a move follows and redraws the tree; otherwise groups the drag opened close again at once.
  const endDrag=({dropped=false}={})=>{drag=null;hover.cancel();const reopen=opened.size&&!dropped;opened.clear();document.querySelectorAll('.drag-strip').forEach(node=>node.remove());for(const node of document.querySelectorAll('.dragging-row'))node.classList.remove('dragging-row');clearMarks();if(deferred){const next=deferred;deferred=null;render(next);}else if(reopen)render(current);};
  // The groups this drag opened that hold the destination stay open (written to project.json before the move); the rest close.
  const keepOpen=parent=>[...opened.values()].filter(addr=>startsWith(parent,addr));
  const clearMarks=()=>{tree.classList.remove('drop-root');for(const node of tree.querySelectorAll('.drop-target,.drop-before,.drop-after'))node.classList.remove('drop-target','drop-before','drop-after');};
  const internal=event=>!!drag&&drag.file===file&&!readOnly&&[...(event.dataTransfer?.types||[])].includes(rowType);
  const performMove=(source,plan,where,keep=[])=>after(async()=>{for(const addr of keep)await api().collapse(file,addr,false);await api().move(file,source.addr,plan.parent,plan.index);say('Moved '+source.name+(where?' into '+where:'')+'.');});
  const lastRoot=(data.rows||[]).filter(row=>!row.orphan).length-1;
  const rootPlan=()=>drag&&!query&&!(drag.addr.length===1&&drag.addr[0]===lastRoot)?dnd.dropPlan(drag.addr,[],'end'):null;
  const showStrip=async()=>{
   let targets;try{const whole=await api().tree(file);targets=[{addr:[],label:'Project'},...groupsOf(whole.rows||[])];}catch{return;}
   if(!drag||document.querySelector('.drag-strip'))return;
   const strip=el('div','drag-strip');strip.append(el('div','strip-title','Move into'));
   for(const target of targets){
    const chip=el('div','strip-chip',target.label);chip.title=target.label;
    const planFor=()=>drag?dnd.dropPlan(drag.addr,target.addr,target.addr.length?'inside':'end'):null;
    chip.addEventListener('dragover',event=>{clearMarks();if(!internal(event)||!planFor())return;event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='move';chip.classList.add('drop-target');});
    chip.addEventListener('dragleave',()=>chip.classList.remove('drop-target'));
    chip.addEventListener('drop',event=>{if(!internal(event))return;const plan=planFor(),source=drag;event.preventDefault();event.stopPropagation();endDrag({dropped:!!plan});if(plan)performMove(source,plan,target.label);});
    strip.append(chip);
   }
   tree.prepend(strip);
  };
  const makeDraggable=(line,row)=>{
   if(readOnly||!row.addr)return;
   line.draggable=true;
   line.addEventListener('dragstart',event=>{
    drag={file,addr:row.addr,type:row.type,name:row.name};
    event.dataTransfer.effectAllowed='move';event.dataTransfer.setData(rowType,JSON.stringify({file,addr:row.addr}));event.dataTransfer.setData('text/plain',row.name);
    setTimeout(()=>{line.classList.add('dragging-row');if(query)showStrip();},0);
   });
   line.addEventListener('dragend',endDrag);
  };
  const makeTarget=(line,row)=>{
   if(readOnly||!row.addr||query)return;
   const isGroup=row.type==='group',key=keyOf(row.addr),planFor=event=>{
    if(!internal(event))return null;
    const box=line.getBoundingClientRect(),position=dnd.zone(isGroup,row.collapsed&&!opened.has(key),(event.clientY-box.top)/Math.max(1,box.height)),plan=dnd.dropPlan(drag.addr,row.addr,position);
    return plan&&{plan,position};
   };
   line.addEventListener('dragover',event=>{
    if(!internal(event))return;
    event.stopPropagation();clearMarks();
    const found=planFor(event);
    hover.over(isGroup&&row.collapsed&&!opened.has(key)&&found?.position==='inside'?key:null);
    if(!found)return;
    event.preventDefault();event.dataTransfer.dropEffect='move';
    line.classList.add(found.position==='inside'?'drop-target':found.position==='before'?'drop-before':'drop-after');
   });
   line.addEventListener('drop',event=>{
    if(!internal(event))return;
    event.stopPropagation();const found=planFor(event),source=drag,keep=found?keepOpen(found.plan.parent):[];event.preventDefault();endDrag({dropped:!!found});
    if(found)performMove(source,found.plan,found.position==='inside'?row.name:'',keep);
   });
  };
  tree.ondragover=event=>{
   if(!internal(event)||event.target.closest('.project-row,.drag-strip,.add-row'))return;
   clearMarks();if(!rootPlan())return;
   event.preventDefault();event.dataTransfer.dropEffect='move';tree.classList.add('drop-root');
  };
  tree.ondragleave=event=>{if(!tree.contains(event.relatedTarget))clearMarks();};
  tree.ondrop=event=>{
   if(!internal(event)||event.target.closest('.project-row,.drag-strip,.add-row'))return;
   const plan=rootPlan(),source=drag;event.preventDefault();endDrag({dropped:!!plan});
   if(plan)performMove(source,plan,'the project');
  };

  const frag=document.createDocumentFragment();
  const shown=row=>!row.missing&&(!row.hidden||showHidden||row.orphan);
  // A collapsed group has the same membership as an expanded one. Count its visible notes and imported files.
  const groupCounts=new Map();
  let notes=0;
  function countItems(rows){
   let total=0;
   for(const row of rows){
    if(!shown(row))continue;
    if(row.type==='group'){
     const children=countItems(row.children);
     groupCounts.set(row,children);
     total+=children;
    }else{total++;if(row.type==='note')notes++;}
   }
   return total;
  }
  if(!query)countItems(data.rows||[]);
  let out=frag;
  const build=(row,depth,list)=>{
   if(list)siblingsOf.set(row,list);
   if(!shown(row))return;
   const line=el('div','tree-row project-row'+(row.type==='group'?' section-row':'')+(row.hidden?' hidden-item':'')+(row.orphan?' orphan-item':'')+(row.type==='note'&&isOpen(row.path)?' open':''));
   line.tabIndex=0;line.setAttribute('role','treeitem');line.style.paddingLeft=(8+depth*14)+'px';line.dataset.projectItem=row.type;
   if(row.path)line.dataset.path=row.path;if(row.id)line.dataset.noteId=row.id;
   const icon=row.type==='group'?'folder':'doc';
   const label=row.type==='group'?(row.collapsed?'▸ ':'▾ ')+row.name:row.orphan?row.name+' (not in the project list)':row.name;
   if(row.type==='group'){line.innerHTML=(typeof iconMarkup==='function'?iconMarkup(icon,15,'row-icon'):'')+'<span class="name"></span>';line.querySelector('.name').textContent=label;}
   else{line.classList.add('note-row');line.innerHTML=(typeof iconMarkup==='function'?iconMarkup(icon,15,'row-icon'):'')+'<div class="text"><div class="title"></div><div class="snippet"></div></div>';line.querySelector('.title').textContent=label;line.querySelector('.snippet').textContent=row.excerpt||'';if(row.tags?.length)window.NoteMindTagDots?.(line,row.tags);}
   line.title=row.name;
   if(row.type==='group'){
    line.append(el('span','count',groupCounts.get(row)));
    line.setAttribute('aria-expanded',String(!row.collapsed));
    line.onclick=()=>{if(!readOnly)after(()=>api().collapse(file,row.addr,!row.collapsed));};
    line.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();showMenu(groupMenu(row),e.clientX,e.clientY);};
    makeDraggable(line,row);makeTarget(line,row);
    out.append(line);
    if(!row.collapsed)for(const child of row.children)build(child,depth+1,row.children);
    // Opened by a hovering drag: its rows go in under it without a redraw (the dragged row stays where it is).
    else if(!readOnly&&!query)openers.set(keyOf(row.addr),()=>{
     if(!line.isConnected||opened.has(keyOf(row.addr)))return;
     opened.set(keyOf(row.addr),row.addr);
     line.querySelector('.name').textContent='▾ '+row.name;line.setAttribute('aria-expanded','true');line.classList.add('drag-opened');
     const saved=out;out=document.createDocumentFragment();for(const child of row.children)build(child,depth+1,row.children);line.after(out);out=saved;
    });
    return;
   }
   if(row.type==='note'){
    line.onclick=()=>{if(!row.missing)window.dispatchEvent(new CustomEvent('notemind-open-preview',{detail:{path:row.path}}));};
    line.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();showMenu(noteMenu(row),e.clientX,e.clientY);};
   }else{
    line.onclick=()=>fileMenu(row)[0].run?.();
    line.oncontextmenu=e=>{e.preventDefault();e.stopPropagation();showMenu(fileMenu(row),e.clientX,e.clientY);};
   }
   line.onkeydown=e=>{if(e.key==='Enter')line.click();};
   makeDraggable(line,row);makeTarget(line,row);
   out.append(line);
  };
  if(query){
   if(!data.hits.length)frag.append(el('div','empty-tree','No matching notes.'));
   for(const hit of data.hits){const line=el('div','tree-row project-row');makeDraggable(line,hit);line.tabIndex=0;line.dataset.path=hit.path;line.dataset.noteId=hit.id;line.classList.add('note-row','hit-row');if(isOpen(hit.path))line.classList.add('open');line.innerHTML=(typeof iconMarkup==='function'?iconMarkup('doc',15,'row-icon'):'')+'<div class="text"><div class="title"></div><div class="snippet"></div></div>';line.querySelector('.title').textContent=hit.name;line.querySelector('.snippet').textContent=hit.snippet||'';line.title=hit.name;line.onclick=()=>window.dispatchEvent(new CustomEvent('notemind-open-preview',{detail:{path:hit.path}}));frag.append(line);}
  }else{
   const items=data.rows||[],inTree=items.filter(row=>!row.orphan),orphans=items.filter(row=>row.orphan);
   if(!inTree.length&&!orphans.length){const empty=el('div','sidebar-empty');empty.append(el('div','title','No notes yet'),el('div','detail','Use + above for a new note, or import notes and files from the project menu.'));frag.append(empty);}
   for(const row of inTree)build(row,0,inTree);
   // The project root ends with a New Notepad row (the root menu's New Note); not in a read-only project, not a note, not dragged or dropped on.
   if((inTree.length||orphans.length)&&!readOnly&&!data.newer){const create=el('button','add-row');create.title='Create a Notepad';create.style.paddingLeft='8px';create.innerHTML=(typeof iconMarkup==='function'?iconMarkup('plus',14):'')+'New Notepad';create.onclick=()=>after(async()=>{const made=await api().newNote(file,[]);window.dispatchEvent(new CustomEvent('notemind-open-path',{detail:made.path}));});frag.append(create);}
   for(const row of orphans)build(row,0);
   if(data.newer)frag.append(el('div','empty-tree','Read only: written by a newer NoteMind.'));
   else if(data.readOnly)frag.append(el('div','empty-tree','Read only: this project is open in another window.'));
  }
  tree.replaceChildren(frag);
  const count=document.getElementById('note-count');
  if(count&&!query){count.textContent=String(notes);count.title=notes+(notes===1?' Notepad':' Notepads');count.setAttribute('aria-label',count.title);}
  tree.oncontextmenu=e=>{if(e.target===tree){e.preventDefault();showMenu(rootMenu(),e.clientX,e.clientY);}};
  if(!query)window.NoteMindProjectTree.last={project:file,rows:data.rows||[],readOnly};
  tabCtx={file,entriesFor};
  if(renamedOpen&&typeof updateTitle==='function')updateTitle();
 }

 // Files dropped on the sidebar or on the window outside the editor: .nm notes, Markdown and other files are imported (copied in).
 function installDrop({sidebar,current,refresh,say}){
  const files=event=>[...(event.dataTransfer?.files||[])];
  const target=()=>{const project=current();return project&&project.container&&!project.readOnly?project:null;};
  const inEditor=event=>!!event.target.closest?.('#rich,.editor,[contenteditable="true"],canvas,.drawing-pane');
  window.addEventListener('dragover',event=>{if(!target()||!event.dataTransfer?.types.includes('Files')||inEditor(event))return;event.preventDefault();event.dataTransfer.dropEffect='copy';},true);
  window.addEventListener('drop',async event=>{
   const project=target();if(!project||!files(event).length||inEditor(event))return;
   event.preventDefault();event.stopPropagation();
   const paths=files(event).map(file=>window.notemind.pathForFile?.(file)).filter(Boolean);
   if(!paths.length)return;
   try{if(await api().importPaths(project.file,paths,[]))say('Imported '+paths.length+(paths.length===1?' item':' items')+' into the project.');}catch(error){say(error.message||String(error));}
   refresh();
  },true);
 }

 // The row of a note by id: from the last unfiltered listing, else a fresh one.
 const findNote=(rows,id)=>{for(const row of rows||[]){if(row.type==='group'){const found=findNote(row.children,id);if(found)return found;}else if(row.type==='note'&&row.id===id)return row;}return null;};
 async function rowById(file,id){
  const last=window.NoteMindProjectTree.last,cached=last&&last.project===file?findNote(last.rows,id):null;
  if(cached)return cached;
  try{return findNote((await api().tree(file)).rows,id);}catch{return null;}
 }
 // Rename… / Export as .nm… / Delete… for the tab of an open project note (the same entries as its sidebar row); none when the project is not this window's.
 function noteActions(path){
  const note=window.NoteMindNames?.isProjectNote(path);
  if(!note||!tabCtx||tabCtx.file!==note.file)return [];
  const last=window.NoteMindProjectTree.last,known=last&&last.project===note.file?findNote(last.rows,note.id):null,entry=tabCtx.entriesFor(known,note.id);
  return [entry.rename,entry.export,'-',entry.del];
 }
 window.NoteMindProjectTree={render,installDrop,noteActions,last:null};
})();
