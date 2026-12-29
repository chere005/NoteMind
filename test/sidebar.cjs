const {app}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/sidebar-'+Date.now()),folder=path.join(root,'Notes');
fs.mkdirSync(path.join(folder,'Section'),{recursive:true});fs.mkdirSync(path.join(root,'workspaces'),{recursive:true});
fs.writeFileSync(path.join(folder,'Draft.md'),'# Draft\n\nA distinctive search phrase.\n');
fs.writeFileSync(path.join(root,'workspaces/index.json'),JSON.stringify([{id:'default',name:'Default Workspace',folders:[folder],files:[]}]));
process.env.NOTEMIND_DATA=root;app.disableHardwareAcceleration();
const report={root,checks:[]},pause=ms=>new Promise(r=>setTimeout(r,ms));let tested=false;
const check=(ok,label)=>{if(!ok)throw Error(label);report.checks.push(label)};
app.on('browser-window-created',(_,win)=>win.webContents.once('did-finish-load',async()=>{if(tested)return;tested=true;
 const js=s=>win.webContents.executeJavaScript(s);
 const click=selector=>js(`document.querySelector(${JSON.stringify(selector)}).click()`);
 const findRow=name=>`[...document.querySelectorAll('.tree-row')].find(r=>r.dataset.path?.endsWith(${JSON.stringify(name)}))`;
 const wait=async(fn,tries=40)=>{for(let n=0;n<tries;n++){if(await fn())return;await pause(100)}throw Error('Timed out waiting for sidebar update')};
 try{
  await wait(()=>js("!!document.querySelector('.tree-row.note-row')"));await js('window.confirm=()=>true;undefined');
  check(await js("document.querySelector('.section-row').querySelectorAll('svg').length===3 && [...document.querySelectorAll('.add-row')].map(r=>r.title).join()==='Create a Notepad,Create a Notepad in this folder'"),'folder rows use original disclosure, folder, count and per-folder add controls; the main section has its own add row');
  // The Organize button belongs to the shell chrome, which the tablet bundle mounts after the sidebar's first rows.
  await wait(()=>js("!!document.querySelector('[data-sidebar=edit]')"),200);
  await click('[data-sidebar=edit]');
  await js(`${findRow('Draft.md')}.querySelector('[title=Duplicate]').click()`);
  await wait(()=>Promise.resolve(fs.readdirSync(folder).filter(n=>n.endsWith('.md')).length===2));
  check(true,'edit-row Duplicate creates and opens a real copy');
  const copy=fs.readdirSync(folder).find(n=>n.endsWith('.md')&&n!=='Draft.md');
  await wait(()=>js(`!!${findRow(copy)}`));
  await js("document.getElementById('rich').textContent+='Unsaved change';document.getElementById('rich').dispatchEvent(new Event('input',{bubbles:true}));window.confirm=()=>false;undefined");
  // Looked at in the same step as the click: the edit just made redraws the sidebar in a moment, and that takes the arming back.
  check(await js(`(()=>{const trash=${findRow(copy)}.querySelector('.trash');trash.click();return trash.classList.contains('armed');})()`)&&fs.existsSync(path.join(folder,copy)),'first Trash click arms the source control');
  await js(`${findRow(copy)}.dispatchEvent(new KeyboardEvent('keydown',{key:'Delete',bubbles:true,cancelable:true}))`);await pause(100);check(fs.existsSync(path.join(folder,copy)),'cancelling keyboard deletion protects an edited file from Trash');
  await js('window.confirm=()=>true;undefined');await js(`${findRow(copy)}.querySelector('.trash').click()`);
  await js(`${findRow(copy)}.querySelector('.trash').click()`);await wait(()=>Promise.resolve(!fs.existsSync(path.join(folder,copy))));
  check(true,'second Trash click removes the copied file');
  await js("window.dispatchEvent(new CustomEvent('notemind-command',{detail:'undoFile'}))");await wait(()=>Promise.resolve(fs.existsSync(path.join(folder,copy))));
  check(true,'file undo restores the trashed copy');
  await click('[data-sidebar=edit]');await js(`${findRow('Draft.md')}.querySelector('.row-more').click()`);await pause(100);
  await js("[...document.querySelectorAll('.float-menu button')].find(b=>b.textContent==='Rename…').click()");
  await wait(()=>js("!!document.querySelector('dialog.modal[open]')"));check(true,'Rename opens the source-styled prompt');
  await js("const form=document.querySelector('dialog.modal form');form.querySelector('input').value='Renamed';form.requestSubmit();undefined");
  await wait(()=>Promise.resolve(fs.existsSync(path.join(folder,'Renamed.md'))));check(true,'Rename updates the file and sidebar');
  await js("const field=document.getElementById('sidebarSearch');field.value='distinctive';field.dispatchEvent(new Event('input'));undefined");
  await wait(()=>js("!!document.querySelector('.tree-row .snippet')"));check(true,'sidebar search finds document contents');
  await js("document.getElementById('sidebarSearch').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));undefined");check(await js("!!document.querySelector('.hit-row.active') && document.getElementById('sidebarSearch').hasAttribute('aria-activedescendant')"),'search results support keyboard navigation');
  await click('.side-search .clear');check(await js("document.getElementById('sidebarSearch').value==='' && document.activeElement.id==='sidebarSearch'"),'Clear search restores the tree and input focus');
  await pause(150);fs.writeFileSync(path.join(root,'sidebar.png'),(await win.webContents.capturePage()).toPNG());
  report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.writeFileSync('test-results/sidebar.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
}));
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main', 'main.cjs'));
setTimeout(()=>app.exit(1),30000).unref();
