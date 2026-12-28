const {app,Menu,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/editor-toolbar-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=root;process.env.NOTEMIND_HOME=path.join(root,'home');app.setPath('documents',root);app.disableHardwareAcceleration();for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
const sourceRoot=process.env.NOTEMIND_TEST_APP||path.resolve('src');
const report={root,checks:[]},pause=require('./helpers/app-pause.cjs');let tested=false;
app.on('browser-window-created',(_,w)=>{w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{if(tested)return;tested=true;const js=s=>w.webContents.executeJavaScript(s.includes(';')&&!s.startsWith('(()=>')?'(()=>{'+s+'})()':s),check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name)};
 try{
  await pause(1000);
  await js("const rich=document.getElementById('rich');rich.innerHTML='<h1>Toolbar sample</h1><p>'+('A long paragraph keeps the real editor populated while the toolbar is reviewed. '.repeat(36))+'</p>'");
  await pause(150);
  const barVisible=()=>js("(()=>{const bar=document.getElementById('toolbar'),r=bar.getBoundingClientRect();return !bar.hidden&&getComputedStyle(bar).display!=='none'&&r.height>=28&&r.width>0&&r.bottom<=innerHeight})()");
  const toolbarButtons=()=>js("(()=>{const bar=document.getElementById('toolbar'),r=bar.getBoundingClientRect();return [...bar.querySelectorAll('button')].filter(button=>button.getClientRects().length).map(button=>{const b=button.getBoundingClientRect(),s=getComputedStyle(button);return{id:button.id,centerY:b.top+b.height/2,barCenterY:r.top+r.height/2,radius:s.borderRadius,icon:!!button.querySelector('svg')}})})()");
  for(const theme of ['light','dark']){nativeTheme.themeSource=theme;await pause(250);fs.writeFileSync(path.join(root,'toolbar-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());}
  nativeTheme.themeSource='system';
  const visualButtons=await toolbarButtons();
  check(visualButtons.length>=8,'the complete writing toolbar is rendered');
  check(visualButtons.every(button=>Math.abs(button.centerY-button.barCenterY)<=1),'toolbar controls share one centered hit area row');
  check(visualButtons.every(button=>button.radius==='7px'),'toolbar hover targets use the same rounded shape');
  check(visualButtons.every(button=>button.icon),'toolbar controls use aligned vector icons');
  const order=visualButtons.map(button=>button.id);
  check(order.indexOf('drawingButton')===order.indexOf('insertMenu')-1,'Draw is immediately left of Insert');
  check(await js(`(()=>{
   const labels=items=>items.filter(item=>item!=='-').map(item=>item.label);
   const menus=window.NoteMindMenus,lists=labels(menus.listItems()),format=labels(menus.formatItems()),insert=labels(menus.insertItems()),styles=labels(window.NoteMindStyles.items());
   return lists.join()===['Bulleted List','Numbered List','Checklist'].join()&&
    lists.every(label=>!styles.includes(label))&&!format.includes('Lists')&&!format.includes('Paragraph')&&
    !['Bold','Italic','Underline'].some(label=>format.includes(label))&&
    !['Drawing','Highlight Selection','Quote','Code Block'].some(label=>insert.includes(label));
  })()`),'the writing toolbar has one home for each formatting action');
  const hoverPoint=await js("(()=>{const r=document.getElementById('listMenu').getBoundingClientRect();return{x:r.left+r.width/2,y:r.top+r.height/2}})()");
  w.webContents.sendInputEvent({type:'mouseMove',...hoverPoint});await pause(150);
  check(await js("document.getElementById('listMenu').matches(':hover')"),'the hover highlight follows the centered list button hit area');
  for(const theme of ['light','dark']){nativeTheme.themeSource=theme;await pause(150);fs.writeFileSync(path.join(root,'toolbar-hover-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());}
  nativeTheme.themeSource='system';w.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});
  await js("document.getElementById('rich').replaceChildren()");
  const toggle=async()=>{await js("document.querySelector('[aria-label=\"Rendered view\"]').click()");await pause(120);};
  const eyeMatchesView=()=>js("(()=>{const button=document.querySelector('.editor-mode'),visual=!document.getElementById('rich').hidden;return document.getElementById('source').hidden===visual&&button.getAttribute('aria-label')==='Rendered view'&&button.getAttribute('aria-pressed')===String(visual)&&button.classList.contains('tint')===visual&&button.title===(visual?'Show Markdown source':'Show rendered page')&&!button.textContent.trim()&&!!button.querySelector('svg')})()");
  check(await barVisible()&&w.isMenuBarVisible(),'formatting bar and native menu are visible on startup');
  check(await eyeMatchesView(),'the eye starts pressed for the rendered page and offers Markdown source');
  await toggle();check(await js("!document.getElementById('source').hidden")&&await barVisible(),'visible mode toggle enters Markdown without hiding the bar');
  check(await eyeMatchesView(),'the eye is unpressed in Markdown source and offers the rendered page');
  fs.writeFileSync(path.join(root,'markdown.png'),(await w.webContents.capturePage()).toPNG());
  await js("const source=document.getElementById('source');source.value='A small note';source.setSelectionRange(2,7);source.dispatchEvent(new Event('input'));document.querySelector('[data-command=bold]').click();undefined");
  check(await js("document.getElementById('source').value==='A **small** note' && !document.getElementById('toolbar').hidden"),'Markdown toolbar stays visible and formats only the selected text');
  await toggle();check(await js("document.querySelector('#rich strong')?.textContent==='small'")&&await barVisible(),'WYSIWYG keeps the formatting bar and renders Markdown formatting');fs.writeFileSync(path.join(root,'wysiwyg.png'),(await w.webContents.capturePage()).toPNG());
  check(await eyeMatchesView(),'returning to the rendered page presses the eye again');
  await toggle();check(await js("document.getElementById('source').value==='A **small** note'"),'mode round trip preserves the document');
  await js("const source=document.getElementById('source');source.value='First\\nSecond';source.setSelectionRange(0,source.value.length);document.querySelector('[data-command=insertUnorderedList]').click();undefined");
  check(await js("document.getElementById('source').value==='- First\\n- Second'"),'Markdown list action formats every selected line');
  await js("document.getElementById('new').click();document.getElementById('documentTabs').querySelector('button').click()");
  check(await js("!document.getElementById('toolbar').hidden && !document.getElementById('source').hidden"),'returning to a Markdown tab keeps the toolbar available');
  check(await eyeMatchesView(),'switching tabs restores the eye state for that tab');
  for(const mode of ['visual','markdown','visual','markdown']){w.webContents.send('menu:command',mode);await pause(120);check(await barVisible()&&w.isMenuBarVisible(),'native View '+mode+' keeps both bars visible');check(await eyeMatchesView(),'native View '+mode+' keeps the eye state and tooltip in sync');}
  await js("document.querySelector('[data-command=italic]').click()");check(await js("document.getElementById('source').value.includes('*')"),'formatting control remains usable after repeated mode switches');
  const menuClick=async label=>{await js(`document.querySelector('.float-menu [data-menu-label="${label}"]').click()`);await pause(70);};
  const openInsert=async()=>{await js("document.getElementById('insertMenu').click()");await pause(70);};
  const dateRow = '.float-menu:not(.sub) [data-menu-label="Date"]';
  const dateChoice = label => `.float-menu.sub [data-menu-label="${label}"]`;
  const hint = selector => js(`document.querySelector(${JSON.stringify(selector + ' .hint')})?.firstChild?.textContent`);
  const datePreference = () => js(`sessionStorage.getItem('notemind.insertDateFormat')`);
  const pointAt = selector => js(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
   return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};})()`);
  const moveTo = async selector => {
   const point = await pointAt(selector);
   w.webContents.sendInputEvent({type:'mouseMove',...point});
   await pause(80);
   return point;
  };
  const pointerClick = async selector => {
   const point = await moveTo(selector);
   for (const type of ['mouseDown','mouseUp']) w.webContents.sendInputEvent({type,button:'left',clickCount:1,...point});
   await pause(80);
  };
  const menuKey = async keyCode => {
   for (const type of ['keyDown','keyUp']) w.webContents.sendInputEvent({type,keyCode});
   await pause(80);
  };
  const keyboardDate = async () => {
   await js("document.getElementById('insertMenu').focus()");
   await menuKey('Down');
   await menuKey('D');
   check(await js(`document.activeElement.dataset.menuLabel==='Date'`),'the Date row is reachable from Insert by keyboard');
  };
  const resetDateNote = () => {
   w.webContents.sendInputEvent({type:'mouseMove',x:1,y:1});
   return js(`switchMode(false);source.value='Before () after';source.focus();source.setSelectionRange(8,8);source.dispatchEvent(new Event('input'))`);
  };
  const dateText = value => `Before (${value}) after`;
  const dateWritten = (value, rendered = false) => js(`!document.querySelector('.float-menu')&&document.activeElement===${rendered?'rich':'source'}&&
   ${rendered?"rich.querySelector('p')?.textContent":"source.value"}===${JSON.stringify(dateText(value))}`);
  await js(`window.fixtureDate=Date;window.Date=new Proxy(Date,{construct(target,args,newTarget){return Reflect.construct(target,args.length?args:[2032,5,17,13,45],newTarget)}});
   sessionStorage.removeItem('notemind.insertDateFormat');localStorage.removeItem('notemind.insertDateFormat');
   window.fixtureDateWrites=0;window.fixtureStorageSet=Storage.prototype.setItem;
   Storage.prototype.setItem=function(key,value){if(this===localStorage&&key==='notemind.insertDateFormat')window.fixtureDateWrites++;return window.fixtureStorageSet.call(this,key,value);};
   void 0`);
  const [longDate, shortDate] = await js(`['long','short'].map(dateStyle=>new Intl.DateTimeFormat(undefined,{dateStyle}).format(new Date(2032,5,17,13,45)))`);
  const isoDate = '2032-06-17';
  const closeMenus = async () => { await menuKey('Escape'); await menuKey('Escape'); };
  await resetDateNote();
  await openInsert();
  check(await js(`Array.from(document.querySelectorAll('.float-menu:not(.sub) [data-menu-label^="Date"]'),button=>button.dataset.menuLabel).join()==='Date'`), 'Insert has one Date row');
  check(await hint(dateRow) === longDate,'Date previews the long date by default');
  await moveTo(dateRow);
  check(await hint(dateChoice('ISO Date')) === isoDate && await hint(dateChoice('Short Date')) === shortDate &&
   await js(`source.value==='Before () after'`),'hovering Date shows the exact alternative previews without inserting');
  await pointerClick(dateRow);
  check(await dateWritten(longDate) && await datePreference() === null,'clicking Date inserts the long date and returns focus to Markdown without choosing a format');

  await resetDateNote();
  await openInsert();
  await moveTo(dateRow);
  for(const theme of ['light','dark']){nativeTheme.themeSource=theme;await pause(150);fs.writeFileSync(path.join(root,'date-menu-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());}
  nativeTheme.themeSource='system';
  await pointerClick(dateChoice('Short Date'));
  check(await dateWritten(shortDate) && await datePreference() === 'short','clicking another format inserts it and makes it the default for the session');
  await resetDateNote();
  await openInsert();
  check(await hint(dateRow) === shortDate,'Date previews the most recently chosen format');
  await closeMenus();

  await resetDateNote();
  await keyboardDate();
  await menuKey('Right');
  check(await js(`document.activeElement.closest('.float-menu.sub')?.getAttribute('aria-label')==='Date'`),'Right Arrow opens the Date formats and focuses a choice');
  await menuKey('Left');
  check(await js(`document.activeElement.dataset.menuLabel==='Date'&&!document.querySelector('.float-menu.sub')`),'Left Arrow returns to the Date row');
  await menuKey('Enter');
  check(await dateWritten(shortDate) && await datePreference() === 'short','Enter on Date inserts the session format in Markdown');

  await resetDateNote();
  await toggle();
  await js(`(()=>{const text=rich.querySelector('p').firstChild;rich.focus();getSelection().collapse(text,8);})()`);
  await keyboardDate();
  await moveTo(dateRow);
  check(await js(`document.activeElement.dataset.menuLabel==='Date'&&!!document.querySelector('.float-menu.sub')`),'hovered Date keeps focus on the parent until a choice is requested');
  await menuKey('Right');
  check(await js(`document.activeElement.dataset.menuLabel==='Full Date'&&!!document.activeElement.closest('.float-menu.sub')`),'Right Arrow focuses the first option in an already-open Date submenu');
  await menuKey('I');
  check(await js(`document.activeElement.dataset.menuLabel==='ISO Date'`),'the Date submenu supports keyboard selection');
  await menuKey('Enter');
  check(await dateWritten(isoDate,true) && await datePreference() === 'iso','Enter on another format inserts it at the rendered caret and makes it the session format');
  await resetDateNote();
  await openInsert();
  check(await hint(dateRow) === isoDate && await js(`fixtureDateWrites===0&&localStorage.getItem('notemind.insertDateFormat')===null`),'the session format is never saved to disk');
  await closeMenus();
  await js(`window.Date=window.fixtureDate;Storage.prototype.setItem=window.fixtureStorageSet;void 0`);

  const passage='Before reader guide after';
  const linkLabel='reader guide';
  const linkStart=passage.indexOf(linkLabel),linkEnd=linkStart+linkLabel.length;
  const address='https://example.invalid/guide';
  const updatedAddress='https://example.invalid/guide/revised';
  const linkedText=url=>`Before [${linkLabel}](${url}) after`;
  const prepareLinkSelection=async rendered=>{
   await js(`switchMode(false);source.value=${JSON.stringify(passage)};source.focus();source.setSelectionRange(${linkStart},${linkEnd});source.dispatchEvent(new Event('input'))`);
   if(rendered)await js(`(()=>{switchMode(true);rich.focus();const text=rich.querySelector('p').firstChild;getSelection().setBaseAndExtent(text,${linkStart},text,${linkEnd});})()`);
  };
  const openFormat=async()=>{await js("document.getElementById('writingTools').click()");await pause(70);};
  const currentLink=()=>js(`(()=>{const a=rich.querySelector('a');return a&&{address:a.getAttribute('href'),label:a.textContent};})()`);
  const openLinkContext=async()=>{
   await js(`(()=>{
    const a=rich.querySelector('a'),bounds=a.getBoundingClientRect();
    getSelection().collapse(rich.querySelector('p').firstChild,0);
    a.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:bounds.left+2,clientY:bounds.top+2}));
   })()`);
   await pause(70);
  };
  const enterLinkAddress=value=>js(`(()=>{const input=document.querySelector('dialog[open] [data-link-url]');input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  const submitLink=async label=>{
   await js(`(()=>{[...document.querySelectorAll('dialog[open] button')].find(button=>button.textContent===${JSON.stringify(label)}).click();})()`);
   await pause(70);
  };
  await prepareLinkSelection(true);
  await openFormat();await menuClick('Link…');
  await enterLinkAddress(address);
  for(const theme of ['light','dark']){
   nativeTheme.themeSource=theme;await pause(150);
   fs.writeFileSync(path.join(root,'web-link-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());
  }
  nativeTheme.themeSource='system';
  await submitLink('Add Link');
  const added=await currentLink();
  check(added?.address===address&&added.label===linkLabel&&await js('currentText()')===linkedText(address),'Format links only the selected text in the rendered editor');
  await openLinkContext();
  check(await js(`(()=>{
   const labels=[...document.querySelectorAll('.float-menu [data-menu-label]')].map(row=>row.dataset.menuLabel);
   return ['Cut','Copy','Paste','Select All','Edit Link…','Remove Link'].every(label=>labels.includes(label))&&
    !['Text Style','Bold','Highlight Selection','Checklist','Insert Image…','Insert Table'].some(label=>labels.includes(label));
  })()`),'the editor context menu keeps clipboard and clicked-link actions without duplicating the writing toolbar');
  await menuClick('Edit Link…');
  check(await js(`document.querySelector('dialog[open] [data-link-url]').value`)===address,'right-click Edit Link opens the clicked address');
  await enterLinkAddress(updatedAddress);await submitLink('Save Link');
  check((await currentLink())?.address===updatedAddress&&await js('currentText()')===linkedText(updatedAddress),'editing the address preserves the original linked label');
  await openLinkContext();await menuClick('Remove Link');
  check(!await currentLink()&&await js('currentText()')===passage,'right-click Remove Link retains the original label and surrounding text');
  await prepareLinkSelection(false);
  await openFormat();await menuClick('Link…');
  await enterLinkAddress(address);await submitLink('Add Link');
  check([linkedText(address),linkedText(`<${address}>`)].includes(await js('source.value')),'Format links the selected text in Markdown source');
  await toggle();
  check((await currentLink())?.address===address,'the Markdown link survives a mode switch');

  const legacyId='legacy-reference_01',legacyTitle='Legacy [Field Guide]',legacyPath=path.join(root,'Field Guide.wm');
  const legacyText='Saved material from the legacy archive.';
  fs.writeFileSync(legacyPath,require(path.join(sourceRoot,'archive', 'notepad-format.cjs')).encode({id:legacyId,title:legacyTitle,text:legacyText,assets:{}}));
  check((await js(`window.notemind.notes.scan([${JSON.stringify(legacyPath)}])`)).includes(legacyId),'the library indexes the legacy file by its saved identity');
  const draftId='draft-reference_02',draftTitle='Recovered field journal',draftText='Material kept in a draft.';
  await js(`window.notemind.notes.draft(${JSON.stringify({id:draftId,title:draftTitle,text:draftText,assets:{},meta:{},path:null,dirty:true,visual:false})})`);
  const waitFor=async condition=>{
   for(let attempt=0;attempt<1500;attempt++){if(await js(condition))return true;await pause(40);}
   return false;
  };
  const pickerRow=title=>`[...document.querySelectorAll('dialog[open] .notes-record-open')].find(button=>button.querySelector('strong')?.textContent===${JSON.stringify(title)})`;
  const pickNote=async title=>{
   await openInsert();await menuClick('Link to Notepad…');
   check(await waitFor(`!!(${pickerRow(title)})`),'Link to Notepad lists '+title);
  };
  const chooseNote=title=>js(`(${pickerRow(title)}).click()`);
  const clearSourceForLink=()=>js(`switchMode(false);source.value='Before () after';source.focus();source.setSelectionRange(8,8);source.dispatchEvent(new Event('input'))`);
  await clearSourceForLink();
  const from=await js(`(()=>{switchMode(true);const text=rich.querySelector('p').firstChild;rich.focus();getSelection().collapse(text,8);return doc.id;})()`);
  await pickNote(legacyTitle);
  for(const theme of ['light','dark']){
   nativeTheme.themeSource=theme;await pause(150);
   fs.writeFileSync(path.join(root,'notepad-link-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());
  }
  nativeTheme.themeSource='system';
  await chooseNote(legacyTitle);
  check(await waitFor(`!document.querySelector('dialog[open]')&&rich.querySelector('p a')?.getAttribute('href')==='notemind:${legacyId}'`),'choosing a saved Notepad inserts an inline link after the picker closes');
  check(await js(`rich.querySelectorAll('p').length===1&&rich.querySelector('p').textContent===${JSON.stringify(`Before (${legacyTitle}) after`)}&&document.activeElement===rich`),'visual insertion preserves the title and surrounding text and returns editor focus');
  await js(`switchMode(false);switchMode(true);rich.querySelector('a[href="notemind:${legacyId}"]').click()`);
  check(await waitFor(`doc.id==='${legacyId}'&&document.activeElement===rich`)&&await js('currentText()')===legacyText,'the rendered link opens and focuses the saved legacy file');

  await js(`activateTab(tabs.find(tab=>tab.doc.id===${JSON.stringify(from)}))`);
  await clearSourceForLink();await pickNote(draftTitle);await chooseNote(draftTitle);
  const draftLink=`Before ([${draftTitle}](notemind:${draftId})) after`;
  check(await waitFor(`source.value===${JSON.stringify(draftLink)}&&document.activeElement===source`),'the picker inserts the draft link at the Markdown caret and returns focus');
  await js(`switchMode(true);rich.querySelector('a[href="notemind:${draftId}"]').click()`);
  check(await waitFor(`doc.id==='${draftId}'&&!doc.path&&document.activeElement===source`)&&await js('currentText()')===draftText,'the rendered link reopens the kept draft with its identity and editor focus');

  w.setContentSize(1100,800);await pause(160);
  check(await js(`(()=>{const bounds=$('toolbar').getBoundingClientRect();return ['drawingButton','insertMenu','writingTools'].every(id=>{const rect=$(id).getBoundingClientRect();return rect.width>=28&&rect.right<=bounds.right+1;});})()`),'Draw, Insert and Format fit beside the sidebar and capture pane at a narrow width');
  const fileMenu=Menu.getApplicationMenu().items.find(item=>item.label==='File');
  check(fileMenu?.submenu.items.some(item=>item.label==='Read Images for Search')&&await js(`!!document.querySelector('[data-bar=notepad-menu]')`),'the native File menu retains image indexing and the editor retains its Notepad menu');
  report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.writeFileSync('test-results/editor-toolbar.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
});});
require(path.join(sourceRoot,'main', 'main.cjs'));setTimeout(()=>{report.ok=false;report.error='timed out after '+report.checks.at(-1);fs.writeFileSync('test-results/editor-toolbar.json',JSON.stringify(report,null,2));app.exit(1);},600000).unref();
