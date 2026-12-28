const {app,dialog,shell,Menu,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path'),{readNote}=require('./helpers/read-note.cjs');
const format=require('../src/archive/notepad-format.cjs');
const tagsOnly=process.argv.includes('--tags-only'),reportName=tagsOnly?'sidebar-tags':'sidebar-actions';
const root=require('./helpers/fixture-root.cjs').fixtureRoot(reportName),folder=path.join(root,'Notepads'),linked=path.join(root,'Linked.nm'),extra=path.join(root,'Extra.nm'),plain=path.join(root,'Plain.txt'),destination=path.join(root,'Moved');
const inside=path.join(folder,'Inside project notes from the planning meeting and follow-up.nm'),longTag='Project background and preparation for the follow-up';
const folderAlias=path.join(root,'Linked folder'),alias=path.join(folderAlias,path.basename(inside));
const plainBytes=Buffer.from('Café\r\n','latin1');
for(const dir of [folder,destination,path.join(root,'workspaces'),path.join(root,'Bin')])fs.mkdirSync(dir,{recursive:true});
for(const file of [linked,extra,inside])fs.writeFileSync(file,format.encode({text:'# '+path.basename(file),assets:{},meta:{tags:file===inside?['priority',longTag]:[]}}));
fs.symlinkSync(folder,folderAlias,'junction');
fs.writeFileSync(plain,plainBytes);
fs.writeFileSync(path.join(root,'workspaces/index.json'),JSON.stringify([{id:'default',name:'Default Workspace',folders:[folder],files:[linked,plain,alias]}]));
process.env.NOTEMIND_DATA=root;app.disableHardwareAcceleration();for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
let openPaths=[],saveTo=null,trashCount=0;const revealed=[];
dialog.showOpenDialog=async()=>({canceled:!openPaths.length,filePaths:openPaths.splice(0)});
dialog.showSaveDialog=async()=>({canceled:!saveTo,filePath:saveTo});
shell.showItemInFolder=file=>revealed.push(file);
shell.trashItem=async file=>fs.renameSync(file,path.join(root,'Bin',String(++trashCount)));
const report={root,checks:[]},pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));let tested=false;
app.on('browser-window-created',(_,w)=>w.webContents.once('did-finish-load',async()=>{if(tested)return;tested=true;w.webContents.setBackgroundThrottling(false);
 const js=async(fn,...args)=>{const result=await w.webContents.executeJavaScript('(async()=>{try{return {value:await ('+fn.toString()+')('+args.map(value=>JSON.stringify(value)).join(',')+')}}catch(error){return {error:error.stack}}})()');if(result.error)throw Error(result.error);return result.value;};
 const check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name);};
 // A note read here is taken over and released as the app does it: one left open keeps the next one waiting.
 const wait=async fn=>{const deadline=Date.now()+12000;while(Date.now()<deadline){if(await fn())return;await pause(50);}throw Error('Timed out waiting for sidebar action');};
 const click=async selector=>{await js(selector=>{const button=document.querySelector(selector);if(!button)throw Error('Missing '+selector);button.click();},selector);await pause(60);};
 const close=async()=>{await js(()=>document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})));await pause(40);};
 const labels=()=>js(()=>[...document.querySelectorAll('.float-menu [data-menu-label]')].map(button=>button.dataset.menuLabel));
 const choose=async label=>{await js(label=>{const button=[...document.querySelectorAll('.float-menu [data-menu-label]')].find(button=>button.dataset.menuLabel===label&&!button.disabled);if(!button)throw Error('Missing enabled menu action '+label);button.click();},label);await pause(100);};
 const rowMenu=async target=>{await js(target=>{const row=[...document.querySelectorAll('#sidebarTree .tree-row')].find(row=>target.path?row.dataset.path===target.path:row.dataset.noteId===target.id);if(!row)throw Error('Missing row '+JSON.stringify(target));row.querySelector('.row-more').click();},target);await pause(60);};
 const hasRow=file=>js(file=>[...document.querySelectorAll('#sidebarTree [data-path]')].some(row=>row.dataset.path===file),file);
 const prompt=async text=>{await wait(()=>js(()=>!!document.querySelector('dialog.modal input')));await js(text=>{const form=document.querySelector('dialog.modal form');form.querySelector('input').value=text;form.requestSubmit();},text);};
 const command=async id=>{w.webContents.send('menu:command',id);await pause(100);};
 const options=()=>click('[data-bar=sidebar-menu]');
 const closeDialogs=()=>js(()=>document.querySelectorAll('dialog[open]').forEach(dialog=>dialog.close()));
 const dotColors=target=>js(target=>{
  const row=[...document.querySelectorAll('#sidebarTree .note-row')].find(row=>target.path?row.dataset.path===target.path:row.dataset.noteId===target.id);
  return row?[...row.querySelectorAll('.note-tag-dot')].map(dot=>dot.style.getPropertyValue('--tag-color')):null;
 },target);
 const hasColors=async(target,...expected)=>JSON.stringify(await dotColors(target))===JSON.stringify(expected);
 const colorDialog='dialog.tag-color-dialog[open]';
 async function openTagColor(target){
  if(target)await rowMenu(target);else await options();
  await choose('Tags');await choose('Tag Color…');
  await wait(()=>js(selector=>!!document.querySelector(selector),colorDialog));
 }
 const selectTag=name=>js((selector,name)=>{
  const select=document.querySelector(selector+' [data-tag-color-name]');
  select.value=name;
  if(select.value!==name)throw Error('Missing tag choice '+name);
  select.dispatchEvent(new Event('change'));
 },colorDialog,name);
 const colorValue=()=>js(selector=>document.querySelector(selector+' [data-tag-color-value]').value,colorDialog);
 async function saveColor(value){
  await js((selector,value)=>{document.querySelector(selector+' [data-tag-color-value]').value=value;},colorDialog,value);
  await click(colorDialog+' button[title="Save"]');
  await wait(()=>js(selector=>!document.querySelector(selector),colorDialog));
 }
 async function captureThemes(subject){
  for(const theme of ['light','dark']){
   nativeTheme.themeSource=theme;
   await pause(200);
   fs.writeFileSync(path.join(root,subject+'-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());
  }
  nativeTheme.themeSource='system';
 }
 async function verifyFileTags(){
  await wait(()=>js(file=>window.NoteMindLibrary.records.some(record=>record.path===file),linked));
  await js(file=>{const row=[...document.querySelectorAll('#sidebarTree [data-path]')].find(row=>row.dataset.path===file);row.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:60,clientY:180}));},linked);await pause(70);
  await choose('Tags');
  const tagChecks=()=>js(()=>[...document.querySelectorAll('.float-menu[aria-label="Tags"] [role=menuitemcheckbox]')].map(button=>[button.dataset.menuLabel,button.getAttribute('aria-checked')==='true']));
  check(JSON.stringify(await tagChecks())===JSON.stringify([['Priority',false]]),'right-click Tags offers only Priority by default');
  check(await hasColors({path:linked}),'untagged rows have no dot');
  await choose('Priority');await wait(async()=>(await readNote(linked)).meta.tags?.includes('Priority'));
  check(await js(file=>!tabs.some(tab=>tab.doc.path===file),linked),'a tag persists on a closed note without opening a tab');
  await wait(()=>hasColors({path:linked},''));
  check(true,'tagged rows display a neutral dot before a color is chosen');
  await openTagColor({path:linked});await saveColor('#d83a58');
  await wait(()=>hasColors({path:linked},'#d83a58'));
  await wait(()=>hasColors({path:inside},'#d83a58'));
  check(true,'a color applies to saved rows for every case variant of the tag');
  await js(async file=>{
   [...document.querySelectorAll('#sidebarTree [data-path]')].find(row=>row.dataset.path===file).focus();
   await window.NoteMindLibrary.refresh();
  },linked);
  check(await js(file=>document.activeElement.dataset.path===file,linked),'refreshing tags preserves focus on the sidebar row');
  await openTagColor();await selectTag(longTag);
  check(await js(selector=>document.querySelector(selector+' button[title="Clear Color"]').disabled,colorDialog),'an uncolored tag cannot have its color cleared');
  await captureThemes('tag-color-dialog');
  await saveColor('#2d7ccc');
  await wait(()=>hasColors({path:inside},'#d83a58','#2d7ccc'));
  await wait(()=>hasColors({path:alias},'#d83a58','#2d7ccc'));
  check(true,'linked paths display the colors of the same physical note');
  check(true,'project folder rows show distinct colors for multiple assigned tags');
  await captureThemes('sidebar-tags');
  await js(()=>{const input=document.querySelector('#sidebarSearch');input.value='Linked';input.dispatchEvent(new Event('input'));});
  await wait(()=>js(file=>[...document.querySelectorAll('#sidebarTree .hit-row')].some(row=>row.dataset.path===file&&row.querySelector('.note-tag-dot')?.style.getPropertyValue('--tag-color')==='#d83a58'),linked));
  await js(()=>{const input=document.querySelector('#sidebarSearch');input.value='';input.dispatchEvent(new Event('input'));});
  check(true,'sidebar search results show the same tag colors');
  await openTagColor({path:linked});
  check(await colorValue()==='#d83a58','reopening the color picker shows the stored color');
  await click(colorDialog+' button[title="Clear Color"]');
  await wait(()=>hasColors({path:linked},''));
  check(true,'clearing the color restores the neutral dot');
  await rowMenu({path:linked});await choose('Tags');await choose('Add Tag…');await prompt('Ideas');
  await wait(()=>js(()=>window.NoteMindLibrary.settings.tagCatalog.includes('Ideas')));
  await openTagColor();await selectTag('Ideas');await saveColor('#9a48cd');
  await rowMenu({path:linked});await choose('Tags');
  check(JSON.stringify(await tagChecks())===JSON.stringify([['Priority',true],['Ideas',false]]),'a new tag is available alongside the assigned tag');
  await choose('Rename Tag in List');
  await click('.float-menu[aria-label="Rename Tag in List"] [data-menu-label="Priority"]');await prompt('Urgent');
  await wait(()=>js(()=>window.NoteMindLibrary.settings.tagCatalog.includes('Urgent')));
  await rowMenu({path:linked});await choose('Tags');
  check(JSON.stringify(await tagChecks())===JSON.stringify([['Urgent',false],['Ideas',false],['Priority',true]]),'renaming in the list preserves removable tags on existing notes');
  await choose('Priority');await wait(async()=>!(await readNote(linked)).meta.tags?.includes('Priority'));
  await wait(()=>hasColors({path:linked}));
  check(true,'removing the last tag removes the dot');
  await rowMenu({path:plain});await choose('Tags');await choose('Ideas');
  await wait(()=>js(file=>window.notemind.notes.list({tags:['Ideas']}).then(records=>records.some(record=>record.path===file)),plain));
  await wait(()=>hasColors({path:plain},'#9a48cd'));
  check(fs.readFileSync(plain).equals(plainBytes),'tagging plain text preserves its original encoding and line endings');
 }
 async function verifyDraftTags(id){
  await rowMenu({id});await choose('Tags');await choose('Ideas');
  await wait(async()=>(await readNote(path.join(root,'note-recovery',id+'.wm'))).meta.tags.includes('Ideas'));
  check(await js(id=>doc.id===id&&doc.meta.tags.includes('Ideas')&&doc.meta.tags.includes('work'),id),'assigning a tag to an open draft preserves its existing tags and active tab');
  await wait(()=>hasColors({id},'#9a48cd'));
  check(true,'open draft rows display tag colors');
 }
 async function run(){
  await wait(()=>hasRow(linked));await js(()=>{window.confirm=()=>true;window.sidebarTestAlerts=[];window.alert=message=>window.sidebarTestAlerts.push(message);});await js(()=>window.NoteMindNotes.flush());
  if(tagsOnly){
   await verifyFileTags();
   const draft=await js(()=>{addTab({path:null,text:'# Draft writing',assets:{},meta:{tags:['work']}});return doc.id;});
   await js(()=>window.NoteMindNotes.flush());
   await verifyDraftTags(draft);
   return;
  }
  check(await js(()=>[...document.querySelectorAll('button[aria-label="New Notepad"]')].filter(button=>button.getClientRects().length).length===1),'one visible Notepad creation button serves the sidebar and tabs');
  await click('[data-bar=sidebar-new-menu]');check(JSON.stringify(await labels())===JSON.stringify(['New Notepad','New Section…']),'the split plus owns creation choices');await choose('New Section…');await prompt('Research');const section=path.join(root,'NoteMind','Research');await wait(async()=>fs.existsSync(section)&&await hasRow(section));check(!fs.existsSync(path.join(folder,'Research')),'New Section creates a visible folder in the Default Workspace folder, not in a linked one');
  await click('[data-bar=sidebar-new]');await pause(150);check(await js(()=>!doc.path&&!doc.initialFolder&&[...document.querySelectorAll('#sidebarTree [data-note-id]')].some(row=>row.dataset.noteId===doc.id)),'New Notepad belongs to the Default Workspace, not to a linked folder, and shows in the sidebar');
  await options();check(!(await labels()).some(label=>/^(New|Open Notepad|Add File|Add Folder)/.test(label)),'Notepads options has no duplicate create or add-file entry');await choose('All Notepads…');await wait(()=>js(()=>!!document.querySelector('dialog[open] .notes-records')));check(true,'All Notepads opens the working library');await closeDialogs();
  openPaths=[extra];await click('#projectMenu');await choose('Add Files…');await wait(()=>hasRow(extra));check(fs.existsSync(extra),'project Add Files links an existing file without moving it');
  await rowMenu({path:linked});const fileLabels=await labels();check(['Open','Rename…','Duplicate','Move to Folder…','Tags','Notepad Details…','Show in File Manager','Move to Trash…','Remove from Project'].every(label=>fileLabels.includes(label)),'linked files have the full file menu as well as Remove from Project');await close();
  await verifyFileTags();
  await rowMenu({path:linked});await choose('Open');await wait(()=>js(file=>doc.path===file,linked));check(true,'Open activates the linked file');
  await rowMenu({path:linked});await choose('Rename…');await prompt('Renamed');const renamed=path.join(root,'Renamed.nm');await wait(()=>fs.existsSync(renamed)&&hasRow(renamed));check(!fs.existsSync(linked),'Rename updates the disk file and its project link');
  await rowMenu({path:renamed});await choose('Duplicate');const copy=path.join(root,'Renamed copy.nm');await wait(()=>fs.existsSync(copy)&&hasRow(copy));check((await readNote(copy)).text.includes('Linked'),'Duplicate creates a real file and keeps it in the sidebar');
  openPaths=[destination];await rowMenu({path:copy});await choose('Move to Folder…');const moved=path.join(destination,'Renamed copy.nm');await wait(()=>fs.existsSync(moved)&&hasRow(moved));check(!fs.existsSync(copy),'Move updates the linked path and the disk location');
  await rowMenu({path:moved});await choose('Show in File Manager');check(revealed.includes(moved),'Reveal sends the selected file to the system file manager');
  await rowMenu({path:moved});await choose('Remove from Project');await wait(async()=>!await hasRow(moved));check(fs.existsSync(moved),'Remove from Project keeps the file on disk');await command('undoFile');await wait(()=>hasRow(moved));check(true,'Undo restores a removed project link');
  const draft=await js(()=>{addTab({path:null,text:'# Draft writing',assets:{'assets/ink.svg':btoa('<svg>ink</svg>')}});return doc.id;});await js(()=>window.NoteMindNotes.flush());
  await rowMenu({id:draft});await choose('Rename…');await prompt('Named draft');await wait(()=>js(()=>doc.title==='Named draft'));await js(()=>{switchMode(false);source.value+='\nLatest edit';source.dispatchEvent(new Event('input'));return window.NoteMindNotes.flush();});check(await js(()=>doc.title==='Named draft'),'renaming a draft survives subsequent writing');
  await rowMenu({id:draft});await choose('Duplicate');await wait(()=>js(id=>doc.id!==id&&doc.title==='Named draft copy',draft));const duplicated=await js(()=>doc.id);check(await js(()=>!!doc.assets['assets/ink.svg']&&currentText().includes('Latest edit')),'draft Duplicate preserves the latest writing and binary assets under a new identity');
  await rowMenu({id:duplicated});await choose('Notepad Details…');await wait(()=>js(()=>!!document.querySelector('dialog[open] [data-pin]')));await js(()=>{const dialog=document.querySelector('dialog[open]');dialog.querySelector('[data-tags]').value='work';dialog.querySelector('[data-pin]').checked=true;[...dialog.querySelectorAll('button')].find(button=>button.textContent==='Apply').click();});await wait(()=>js(()=>window.NoteMindLibrary.records.some(record=>record.meta.pinned&&record.meta.tags.includes('work'))));check(true,'Notepad Details updates the selected draft');
  await verifyDraftTags(duplicated);
  await options();await choose('Pinned Notepads');await wait(()=>js(()=>!!document.querySelector('.library-filter-back')&&document.querySelectorAll('#sidebarTree [data-note-id]').length===1));check(true,'Pinned Notepads filters the sidebar');await click('.library-filter-back');
  await options();await choose('Tags');await choose('#work');await wait(()=>js(()=>!!document.querySelector('.library-filter-back')));check(true,'Tags opens a working saved filter');await click('.library-filter-back');
  for(const [sort,label]of [['manual','Manual'],['title','Title'],['modified','Recently Edited'],['created','Recently Created']]){await options();await choose('Sort Notepads');await choose(label);await wait(()=>js(sort=>window.notemind.notes.settings().then(settings=>settings.sort===sort),sort));check(true,'Sort '+label+' is persisted');}
  await options();await choose('Smart Folders…');await js(()=>[...document.querySelectorAll('dialog[open] button')].find(button=>button.textContent==='New Smart Folder').click());await js(()=>{const dialog=[...document.querySelectorAll('dialog[open]')].at(-1);dialog.querySelector('[data-name]').value='Work';dialog.querySelector('[data-tags]').value='work';[...dialog.querySelectorAll('button')].find(button=>button.textContent==='Save').click();});await wait(()=>js(()=>!!document.querySelector('.smart-folder-row')));await closeDialogs();check(true,'Smart Folders creates a saved sidebar filter');
  await click('.smart-folder-row');check(await js(()=>!!document.querySelector('.library-filter-back')),'a smart folder applies its rules');await click('.library-filter-back');await js(()=>document.querySelector('.smart-folder-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:60,clientY:140})));await pause(60);await choose('Edit Smart Folder…');await js(()=>{const dialog=document.querySelector('dialog[open]');dialog.querySelector('[data-name]').value='Work renamed';[...dialog.querySelectorAll('button')].find(button=>button.textContent==='Save').click();});await wait(()=>js(()=>document.querySelector('.smart-folder-row')?.textContent==='Work renamed'));check(true,'Edit Smart Folder changes the saved filter');await js(()=>document.querySelector('.smart-folder-row').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:60,clientY:140})));await pause(60);await choose('Remove Smart Folder');await wait(()=>js(()=>!document.querySelector('.smart-folder-row')));check(true,'Remove Smart Folder removes its definition');
  await click('[data-sidebar=edit]');check(await js(id=>!!document.querySelector('[data-note-id="'+id+'"] .trash')&&!![...document.querySelectorAll('[data-path]')].find(row=>row.dataset.path.endsWith('Extra.nm'))?.querySelector('.trash'),duplicated),'Organize exposes delete controls on drafts and linked files');
  await js(id=>document.querySelector('[data-note-id="'+id+'"] .trash').click(),duplicated);check(await js(id=>document.querySelector('[data-note-id="'+id+'"] .trash').getAttribute('aria-pressed')==='true',duplicated),'the first inline delete press arms the control');await js(id=>document.querySelector('[data-note-id="'+id+'"] .trash').click(),duplicated);await wait(()=>js(id=>!tabs.some(tab=>tab.doc.id===id),duplicated));await js(()=>window.NoteMindNotes.flush());check(await js(id=>window.notemind.notes.list({}).then(records=>!records.some(record=>record.id===id)),duplicated),'deleting a draft closes it and autosave cannot recreate it');await click('[data-sidebar=edit]');
  await options();await choose('Recently Deleted…');await js(()=>[...document.querySelectorAll('dialog[open] .notes-record')].find(row=>row.textContent.includes('Named draft copy')).querySelector('button').click());await wait(()=>js(id=>doc.id===id,duplicated));check(await js(()=>currentText().includes('Latest edit')&&!!doc.assets['assets/ink.svg']&&doc.meta.pinned),'Recently Deleted restores the draft with its identity, writing, assets and metadata');await closeDialogs();
  saveTo=path.join(root,'Saved draft.nm');await rowMenu({id:draft});await choose('Save As…');await wait(()=>fs.existsSync(saveTo)&&hasRow(saveTo));check((await readNote(saveTo)).text.includes('Latest edit'),'draft Save As writes a native document and adds its file link');
  await rowMenu({path:renamed});await choose('Open');await js(()=>{switchMode(false);source.value+='\nRecovered latest edit';source.dispatchEvent(new Event('input'));});await rowMenu({path:renamed});await choose('Move to Trash…');await wait(()=>!fs.existsSync(renamed));await js(()=>window.NoteMindNotes.flush());await wait(async()=>!await hasRow(renamed));check(!fs.existsSync(renamed),'linked-file Trash removes the file and row without autosave resurrection');await command('undoFile');await wait(()=>fs.existsSync(renamed)&&hasRow(renamed));check(await js(file=>window.notemind.openPath(file).then(doc=>window.NoteMindDocumentSync.hydrate(doc)).then(doc=>{try{return doc.text.includes('Recovered latest edit');}finally{window.NoteMindDocumentSync.releaseDocument(doc);}}),renamed),'file Undo restores the file while preserving the newest recovered edits');
  await rowMenu({path:renamed});await choose('Open');const nativeFile=Menu.getApplicationMenu().items.find(item=>item.label==='File').submenu.items;check(nativeFile.some(item=>item.label==='Delete Notepad…'&&item.accelerator==='CmdOrCtrl+Backspace'),'the native File menu has a discoverable delete action');nativeFile.find(item=>item.label==='Delete Notepad…').click();await wait(()=>!fs.existsSync(renamed));await wait(()=>js(file=>!tabs.some(tab=>tab.doc.path===file)&&tabs.includes(activeTab),renamed));check(true,'the native delete command uses the same working deletion path');
  const stillOpen=await js(()=>{switchMode(false);source.value+='\nUnrelated edit';source.dispatchEvent(new Event('input'));return doc.id;});await js(file=>[...document.querySelectorAll('#sidebarTree [data-path]')].find(row=>row.dataset.path===file).focus(),extra);nativeFile.find(item=>item.label==='Delete Notepad…').click();await wait(()=>!fs.existsSync(extra));check(await js(id=>doc.id===id&&currentText().includes('Unrelated edit'),stillOpen),'native Delete targets the focused sidebar file without deleting the open Notepad');await wait(()=>js(id=>window.notemind.notes.openDraft(id).then(doc=>window.NoteMindDocumentSync.hydrate(doc)).then(doc=>{try{return doc.text.includes('Unrelated edit');}finally{window.NoteMindDocumentSync.releaseDocument(doc);}}),stillOpen));check(true,'deleting another item keeps the open Notepad autosaving');
  await js(()=>{document.getElementById('sidebarToggle').click();});await pause(80);check(await js(()=>[...document.querySelectorAll('button[aria-label="New Notepad"]')].filter(button=>button.getClientRects().length).length===1),'hiding the sidebar exposes one replacement creation button');await js(()=>document.getElementById('sidebarToggle').click());
  await js(()=>{if(document.getElementById('sidebar').hidden)document.getElementById('sidebarToggle').click();});await pause(120);fs.writeFileSync(path.join(root,'sidebar.png'),(await w.webContents.capturePage()).toPNG());
  await js(async()=>{for(const tab of [...tabs])await window.NoteMindNotes.trash({id:tab.doc.id,path:tab.doc.path,title:tab.doc.title},false);await window.NoteMindNotes.flush();});check(await js(()=>tabs.length===1&&activeTab.placeholder&&window.notemind.notes.recover().then(session=>session.tabs.length===0)),'deleting the last open Notepad leaves an unlisted blank page rather than a new recovery draft');
  await pause(80);check(Menu.getApplicationMenu().getMenuItemById('delete-note').enabled===false,'the native delete action is disabled on the blank placeholder');
  await js(()=>{switchMode(false);source.value='Fresh writing';source.dispatchEvent(new Event('input'));return window.NoteMindNotes.flush();});check(await js(()=>!activeTab.placeholder&&!!document.querySelector('[data-note-id=\"'+doc.id+'\"]')),'writing on the blank page creates a normal recoverable sidebar draft');
 }
 try{await run();report.ok=true;}
 catch(error){report.ok=false;report.error=error.stack;report.state=await js(()=>({status:$('status').textContent,alerts:window.sidebarTestAlerts,menus:[...document.querySelectorAll('.float-menu')].map(menu=>menu.innerText),dialogs:[...document.querySelectorAll('dialog[open]')].map(dialog=>dialog.innerText),rows:$('sidebarTree').innerText})).catch(()=>null);fs.writeFileSync(path.join(root,'failed.png'),(await w.webContents.capturePage()).toPNG());}
 fs.writeFileSync(path.resolve('test-results',reportName+'.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
}));
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main', 'main.cjs'));setTimeout(()=>app.exit(1),90000).unref();
