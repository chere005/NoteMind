const {app,Menu,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/menu-audit-'+Date.now()),folder=path.join(root,'Notepads');fs.mkdirSync(folder,{recursive:true});fs.mkdirSync(path.join(root,'workspaces'));
fs.writeFileSync(path.join(root,'workspaces/index.json'),JSON.stringify([{id:'default',name:'Default Workspace',folders:[folder],files:[]}]));
process.env.NOTEMIND_DATA=root;app.disableHardwareAcceleration();for(const flag of ['use-fake-device-for-media-stream','use-fake-ui-for-media-stream','disable-renderer-backgrounding','disable-background-timer-throttling'])app.commandLine.appendSwitch(flag);
const cameraOnly=process.env.NOTEMIND_MENU_AUDIT==='camera';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),report={root,checks:[],views:[]};let tested=false;
app.on('browser-window-created',(_,w)=>{if(tested)return;tested=true;w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>w.webContents.executeJavaScript('('+fn.toString()+')('+args.map(arg=>JSON.stringify(arg)).join(',')+')');
 const check=(ok,label)=>{if(!ok)throw Error(label);report.checks.push(label);};
 const click=async selector=>{
  const clicked=await js(selector=>{const button=document.querySelector(selector);if(!button||button.disabled)return false;button.click();return true;},selector);
  if(!clicked)throw Error('Unavailable control '+selector);
  await pause(50);
 };
 const press=async(selector,hold=20)=>{const point=await js(selector=>{const button=document.querySelector(selector),r=button?.getBoundingClientRect();if(!r?.width||!r.height)throw Error('Invisible control '+selector);return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};},selector);w.webContents.sendInputEvent({type:'mouseMove',...point});await pause(150);w.webContents.sendInputEvent({type:'mouseDown',button:'left',clickCount:1,...point});await pause(hold);w.webContents.sendInputEvent({type:'mouseUp',button:'left',clickCount:1,...point});await pause(80);};
 const key=async key=>{await js(key=>document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true})),key);await pause(40);};
 const wait=async condition=>{for(let i=0;i<100;i++){if(await js(condition))return;await pause(100)}throw Error('Timed out waiting for the pane');};
 const command=async detail=>{await js(detail=>window.dispatchEvent(new CustomEvent('notemind-command',{detail})),detail);await pause(120);};
 const choose=async label=>{await js(label=>{const item=[...document.querySelectorAll('.float-menu button')].find(item=>item.getAttribute('data-menu-label')===label);if(!item||item.disabled)throw Error('Unavailable menu item '+label);item.click();},label);await pause(50);};
 const selected=()=>js(()=>document.activeElement.getAttribute('data-menu-label'));
 const close=async()=>{await js(()=>document.querySelectorAll('.float-menu').length&&document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true})));await pause(40);};
 const auditEditor=async()=>{
  w.setContentSize(1440,900);await pause(150);
  check(await js(()=>{const search=$('sidebarSearch').getBoundingClientRect(),header=document.querySelector('.sidebar-titlebar').getBoundingClientRect();return search.top>=header.bottom&&search.width>header.width*.7;}),'sidebar search has its own full-width row below its actions');
  const nativeMenus=Menu.getApplicationMenu().items.filter(item=>!/^appmenu$/i.test(item.role||''));
  const fileMenu=nativeMenus.find(item=>item.label==='File').submenu.items;
  check(fileMenu.some(item=>item.label==='Import'&&item.submenu.items.length===3)&&fileMenu.some(item=>item.label==='Export'&&item.submenu.items.some(child=>child.label==='Export as PDF…')),'native File groups import and export without losing PDF shortcuts');
  check(nativeMenus.map(item=>item.label).join(',')==='File,Projects,Edit,Format,View,Drawing,Help,Window','the native menu bar keeps eight top-level menus alongside the app menu');
  check(!fileMenu.some(item=>item.label==='Notepad')&&fileMenu.some(item=>item.label==='Read Images for Search'),'File retains image indexing and omits the duplicate Notepad menu');
  await js(()=>document.querySelector('[data-bar=notepad-menu]').focus());await key('ArrowDown');
  check(await selected()==='Save','Down opens a menu on its first enabled action');
  check(await js(()=>{const button=document.querySelector('[data-bar=notepad-menu]');return button.getAttribute('aria-expanded')==='true'&&!!document.getElementById(button.getAttribute('aria-controls'));}),'menu buttons expose the expanded popup to accessibility');
  await key('e');check(await selected()==='Export','typing a label moves keyboard focus to its menu action');await key('ArrowRight');
  check(await selected()==='PDF…'&&await js(()=>document.querySelectorAll('.float-menu').length===2),'Right enters a submenu and focuses its first action');
  check(await js(()=>!['transparent','rgba(0, 0, 0, 0)'].includes(getComputedStyle(document.activeElement).backgroundColor)),'keyboard-focused menu actions have a visible selection');
  fs.writeFileSync(path.join(root,'nested-menu.png'),(await w.webContents.capturePage()).toPNG());
  await key('ArrowDown');check(await selected()==='Word…','Down moves within the submenu');await key('ArrowLeft');
  check(await selected()==='Export'&&await js(()=>document.querySelectorAll('.float-menu').length===1),'Left closes a submenu and returns to its parent');
  await key('ArrowRight');await key('Escape');check(await selected()==='Export'&&await js(()=>document.querySelectorAll('.float-menu').length===1),'Escape closes only the current submenu');await key('Escape');
  check(await js(()=>!document.querySelector('.float-menu')&&document.activeElement.matches('[data-bar=notepad-menu]')),'Escape from the root restores its keyboard trigger');
  await js(()=>{const button=$('insertMenu');button.focus();button.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));});await pause(60);check(await selected()==='Citation…','DOM and React menu buttons share keyboard entry behavior');await key('Escape');await key('ArrowDown');check(await selected()==='Citation…','a dismissed menu reopens immediately from the keyboard');await key('Escape');
  await click('#insertMenu');await js(()=>{const button=$('insertMenu');button.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,button:0}));button.click();});await pause(50);check(await js(()=>!document.querySelector('.float-menu')&&$('insertMenu').getAttribute('aria-expanded')==='false'),'pressing an open DOM menu button closes it in one press');
  await click('#insertMenu');await js(()=>{const button=$('insertMenu');button.focus();button.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true}));});await pause(60);check(await selected()==='Citation…'&&await js(()=>document.querySelectorAll('.float-menu').length===1),'Down on an already open DOM menu enters its items without toggling it closed');await close();
  for(const [selector,name]of [['[data-bar=notepad-menu]','Notepad options'],['[data-bar=sidebar-new-menu]','New Notepad options'],['#insertMenu','Insert'],['#projectMenu','Project options'],['[data-tablet=pane-menu]','Drawing options']]){
   await press(selector);await wait(()=>!!document.querySelector('.float-menu'));await pause(2500);await press(selector,350);
   check(await js(selector=>!document.querySelector('.float-menu')&&document.querySelector(selector).getAttribute('aria-expanded')==='false',selector),name+' closes on a slow second press after staying open for several seconds');
   await press(selector);check(await js(()=>!!document.querySelector('.float-menu')),name+' reopens immediately on the next press');await close();
   await click(selector);await click(selector);check(await js(()=>!document.querySelector('.float-menu')),name+' also toggles for keyboard-generated clicks without a pointerdown');
  }
  await press('[data-bar=notepad-menu]');await press('#insertMenu');check(await js(()=>document.querySelectorAll('.float-menu').length===1&&document.querySelector('.float-menu').getAttribute('aria-label')==='Insert'),'pressing a different menu button replaces the open menu');await close();
  const noteId=await js(async()=>{addTab({path:null,text:'Menu refresh fixture',assets:{}});await window.NoteMindNotes.flush();return doc.id;}),rowSelector='[data-note-id="'+noteId+'"] .row-more';
  await press(rowSelector);await wait(()=>!!document.querySelector('.float-menu'));await js(selector=>{window.__originalMenuTrigger=document.querySelector(selector);},rowSelector);await js(()=>window.NoteMindLibrary.refresh());await pause(80);
  check(await js(selector=>!window.__originalMenuTrigger.isConnected&&document.querySelector(selector).getAttribute('aria-expanded')==='true',rowSelector),'a sidebar refresh keeps the logical menu button expanded when its DOM node is replaced');
  await pause(2500);await press(rowSelector,350);check(await js(selector=>!document.querySelector('.float-menu')&&document.querySelector(selector).getAttribute('aria-expanded')==='false',rowSelector),'the refreshed sidebar button closes its existing menu after a delayed slow press');
  await press(rowSelector);check(await js(()=>!!document.querySelector('.float-menu')),'the refreshed sidebar button reopens on the next press');await close();
  const beforeHold=await js(()=>tabs.length);await press('[data-bar=sidebar-new]',650);check(await js(before=>tabs.length===before&&!!document.querySelector('.float-menu'),beforeHold),'holding a split primary button still opens its options without creating a Notepad');await close();
  await click('[data-tablet=paper]');await choose('Lines');
  check(await js(()=>document.querySelector('[data-bar=paper-lines]')?.getAttribute('aria-checked')==='true'&&document.querySelector('[data-bar=paper-dots]')?.getAttribute('aria-checked')==='false'),'paper settings stay open and immediately update their selected state');
  await click('button[data-paper-colour=cream]');check(await js(()=>document.querySelector('button[data-paper-colour=cream]').getAttribute('aria-checked')==='true'),'custom menu controls keep their live selected state');
  await click('[data-tablet=pane-menu]');
  check(await js(()=>document.querySelectorAll('.float-menu').length===1&&document.querySelector('.float-menu').getAttribute('aria-label')==='Drawing options'),
   'opening Drawing options replaces the Paper popup');
  await choose('Tablet Orientation');
  check(await js(()=>!!document.querySelector('.float-menu.sub[aria-label="Tablet Orientation"] [data-bar=orientation-0]')),
   'Tablet Orientation remains available in Drawing options');
  await close();await close();
  await click('[data-bar=notepad-menu]');await js(()=>{const field=$('sidebarSearch');field.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));field.focus();});await pause(150);
  check(await js(()=>!document.querySelector('.float-menu')&&document.activeElement===$('sidebarSearch')),'click-away never steals focus back from a search field');
  await click('[data-bar=notepad-menu]');await command('searchNotepads');check(await js(()=>!document.querySelector('.float-menu')&&document.activeElement===$('sidebarSearch')),'search shortcuts dismiss menus and retain their new focus');
  await js(()=>{window.notemindMenu([{label:'Parent',submenu:Array.from({length:50},(_,i)=>({label:'Action '+i,run:()=>{}}))},{label:'Unavailable',disabled:true},{label:'After',run:()=>{}}],innerWidth-2,innerHeight-2,{label:'Viewport test'});});await pause(40);await key('ArrowDown');await key('ArrowDown');check(await selected()==='After','arrow navigation skips disabled actions');await key('ArrowUp');await key('ArrowRight');
  check(await js(()=>[...document.querySelectorAll('.float-menu')].every(menu=>{const r=menu.getBoundingClientRect();return menu.parentElement===document.body&&r.left>=3&&r.top>=3&&r.right<=innerWidth-3&&r.bottom<=innerHeight-3;})),'menus and submenus stay inside the window even at the bottom-right corner');await key('End');fs.writeFileSync(path.join(root,'long-menu.png'),(await w.webContents.capturePage()).toPNG());
  check(await selected()==='Action 49'&&await js(()=>document.activeElement.getBoundingClientRect().bottom<=document.activeElement.closest('.float-menu').getBoundingClientRect().bottom),'long submenus scroll the focused action into view');await key('Escape');await key('Escape');
  await js(()=>{addTab({path:null,text:'A sample paragraph.',assets:{}});const range=document.createRange();range.selectNodeContents(rich.querySelector('p'));getSelection().removeAllRanges();getSelection().addRange(range);});await pause(50);await click('#writingTools');await choose('Inline Code');
  check(await js(()=>rich.querySelector('code')?.textContent==='A sample paragraph.'&&document.activeElement===rich),'formatting from a menu keeps the selection and returns to writing');
  await click('[aria-label="Rendered view"]');check(await js(()=>document.activeElement===source),'switching to Markdown keeps the keyboard in its editor');await click('[aria-label="Rendered view"]');check(await js(()=>document.activeElement===rich),'switching back restores writing focus');
  await js(()=>{addTab({path:null,text:'Another tab',assets:{}});document.querySelector('#documentTabs .selected [role=tab]').focus();});await key('ArrowLeft');
  check(await js(()=>document.activeElement.getAttribute('role')==='tab'&&document.activeElement.getAttribute('aria-selected')==='true'&&currentText().includes('sample')),'tab arrows select adjacent notes and retain keyboard focus');
  for(const [name,width,height]of [['wide',1440,900],['medium',1080,760],['minimum',800,600]]){
   w.setContentSize(width,height);await pause(180);
   const metrics=await js(()=>['.sidebar-titlebar','.sidebar-bar','#toolbar','#pen-control','[data-camera-head=tablet]'].map(selector=>{
    const bar=document.querySelector(selector),bounds=bar.getBoundingClientRect(),overflowX=getComputedStyle(bar).overflowX;
    const controls=[...bar.querySelectorAll('button,select')].filter(control=>control.getClientRects().length);
    const clipped=controls.filter(control=>{const rect=control.getBoundingClientRect();return rect.left<bounds.left-1||rect.right>bounds.right+1;})
     .map(control=>control.getAttribute('aria-label')||control.title||control.textContent);
    let scrollable=false;
    if(['auto','scroll'].includes(overflowX)&&bar.scrollWidth>bar.clientWidth){
     const left=bar.scrollLeft;bar.scrollLeft=bar.scrollWidth;scrollable=bar.scrollLeft!==left;bar.scrollLeft=left;
    }
    return {selector,width:bounds.width,scrollWidth:bar.scrollWidth,visible:!!bounds.width,clipped,scrollable};
   }));
   report.views.push({name,metrics});fs.writeFileSync(path.join(root,name+'.png'),(await w.webContents.capturePage()).toPNG());
   check(metrics.every(item=>!item.visible||!item.clipped.length||item.scrollable),name+' pane bars keep all their controls reachable');
  }
 };
 try{
  await pause(1200);
  if(!cameraOnly)await auditEditor();

  const resizeCamera=async(width,windowWidth=1440)=>{
   w.setContentSize(windowWidth,windowWidth===800?600:900);
   await js(width=>document.querySelector('.workspace').style.setProperty('--video-w',width+'px'),width);
  };
  const cameraMenuLabels=()=>js(()=>[...document.querySelectorAll('.float-menu button')].map(button=>button.getAttribute('data-menu-label')));
  const captureCamera=async name=>{
   for(const theme of ['light','dark']){
    nativeTheme.themeSource=theme;await pause(90);
    fs.writeFileSync(path.join(root,name+'-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());
   }
   nativeTheme.themeSource='system';
  };
  await resizeCamera(280,800);await command('source:camera');await wait(()=>!!document.querySelector('.camera-workspace:not([hidden]) [data-camera=hold]:not(:disabled)'));
  check(await js(()=>{const bar=document.querySelector('[data-camera-head=camera]');return bar.scrollWidth<=bar.clientWidth+1;}),'the live camera toolbar fits the minimum capture width');
  await click('[data-camera=insert-menu]');
  const cameraInsertLabels=await cameraMenuLabels();
  check(['Writing','Image','Raw Image'].every(label=>cameraInsertLabels.includes(label)),'camera insertion exposes each capture format explicitly');await close();
  check(await js(()=>document.querySelector('[data-camera-head=camera] [data-capture]')?.getAttribute('aria-pressed')===null),'inserting a capture is announced as an action rather than a toggle');
  await click('[data-bar=camera-more]');
  const narrow=await cameraMenuLabels();
  check(narrow.join()===['Rotate Left','Rotate Right','Undo Ink','Clear Ink'].join(),'all four hidden camera actions are available in the narrow Camera options menu');
  if(cameraOnly)await captureCamera('camera-narrow');
  await close();
  await resizeCamera(420);
  await wait(()=>!!document.querySelector('[data-camera-head=camera] [data-camera=undo]'));
  await click('[data-bar=camera-more]');
  check((await cameraMenuLabels()).join()===['Rotate Left','Rotate Right'].join(),'Camera options only contains rotations once ink actions fit the toolbar');
  await close();
  await resizeCamera(620);
  await wait(()=>!!document.querySelector('[data-camera-head=camera] [data-camera-turn=left]'));
  check(await js(()=>{const bar=document.querySelector('[data-camera-head=camera]');return !!bar.querySelector('[data-camera=undo]')&&!bar.querySelector('[data-bar=camera-more]')&&!document.querySelector('.float-menu');}),
   'the wide camera toolbar has no overflow menu when rotation and ink actions are already visible');
  if(cameraOnly)await captureCamera('camera-wide');

  if(!cameraOnly){
   await resizeCamera(280,800);
   await js(file=>window.dispatchEvent(new CustomEvent('notemind-preview',{detail:{path:file,name:'Reference.png'}})),path.resolve('test/fixtures/ocr-english.png'));await wait(()=>!!document.querySelector('.document-workspace:not([hidden]) [data-doc-view=menu]'));await pause(100);
   check(await js(()=>{const bar=document.querySelector('.document-workspace:not([hidden]) .camera-head');return bar.scrollWidth<=bar.clientWidth+1&&!!bar.querySelector('[aria-label="Zoom in"]')&&!!bar.querySelector('[aria-label="Zoom out"]');}),'document controls fit the minimum width and name their zoom actions');
   await command('source:tablet');await click('[data-bar=video-menu]');await choose('Open Documents');await choose('Reference.png');
   check(await js(()=>!!document.querySelector('.document-workspace:not([hidden])')),'switching capture sources keeps open documents reachable');await command('toggleEditor');await pause(120);
   check(await js(()=>[...document.querySelectorAll('[data-camera-head]')].filter(el=>el.getClientRects().length).every(el=>el.scrollWidth<=el.clientWidth+1)),'capture-only mode retains a compact way back to the editor');await command('toggleEditor');
   fs.writeFileSync(path.join(root,'document.png'),(await w.webContents.capturePage()).toPNG());
  }
  report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;report.state=await js(()=>({focus:document.activeElement?.outerHTML?.slice(0,250),menus:[...document.querySelectorAll('.float-menu')].map(menu=>menu.innerText),paper:localStorage.getItem('notemind.sheetPaper'),colours:[...document.querySelectorAll('[data-paper-colour]')].map(el=>[el.dataset.paperColour,el.getAttribute('aria-checked')]),status:$('status').textContent})).catch(()=>null);fs.writeFileSync(path.join(root,'failed.png'),(await w.webContents.capturePage()).toPNG());}
 fs.writeFileSync('test-results/menu-audit.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
});});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main', 'main.cjs'));setTimeout(()=>app.exit(1),60000).unref();
