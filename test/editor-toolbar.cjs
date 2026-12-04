const {app,Menu,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/editor-toolbar-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=root;app.disableHardwareAcceleration();for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
const report={root,checks:[]},pause=ms=>new Promise(r=>setTimeout(r,ms));let tested=false;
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
  const datePreview=()=>js(`document.querySelector('.float-menu [data-menu-label="Date"] .hint')?.textContent`);
  await js(`source.value='Before after';source.focus();source.setSelectionRange(7,7);source.dispatchEvent(new Event('input'))`);
  await openInsert();
  const fullDate=await datePreview();
  check(fullDate===await js(`new Intl.DateTimeFormat(undefined,{dateStyle:'full'}).format(new Date())`),'Date previews the default full date');
  await menuClick('Date');
  check(await js(`source.value`)===`Before ${fullDate}after`&&await js(`document.activeElement===source&&!document.querySelector('.float-menu')`),'Date inserts its exact preview in one click in Markdown and returns focus');
  await js(`source.value='Before after';source.setSelectionRange(7,7);source.dispatchEvent(new Event('input'))`);
  await openInsert();await menuClick('Date Format');
  const isoDate=await js(`document.querySelector('.float-menu.sub [data-menu-label="ISO Date"] .hint')?.textContent`);
  check(/^\d{4}-\d{2}-\d{2}$/.test(isoDate),'Date Format shows a preview for the ISO option');
  await menuClick('ISO Date');
  check(await js(`source.value`)===`Before ${isoDate}after`&&await js(`localStorage.getItem('notemind.insertDateFormat')`)==='iso','choosing a date format inserts its preview and remembers the format');
  await toggle();
  await js(`(()=>{const rich=document.getElementById('rich'),range=document.createRange(),text=rich.querySelector('p').firstChild;rich.focus();range.setStart(text,7);range.collapse(true);getSelection().removeAllRanges();getSelection().addRange(range);})()`);
  await pause(50);await openInsert();
  check(await datePreview()===isoDate,'Date previews the previously chosen format in the rendered editor');
  for(const theme of ['light','dark']){nativeTheme.themeSource=theme;await pause(150);fs.writeFileSync(path.join(root,'date-menu-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());}
  nativeTheme.themeSource='system';
  await menuClick('Date');
  const renderedDate=await js(`(()=>({text:rich.querySelector('p')?.textContent,focus:document.activeElement.id}))()`);
  check(renderedDate.text===`Before ${isoDate}${isoDate}after`&&renderedDate.focus==='rich','Date inserts the remembered format at the rendered caret: '+JSON.stringify(renderedDate));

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
  await openLinkContext();await menuClick('Edit Link…');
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

  w.setContentSize(1100,800);await pause(160);
  check(await js(`(()=>{const bounds=$('toolbar').getBoundingClientRect();return ['drawingButton','insertMenu','writingTools'].every(id=>{const rect=$(id).getBoundingClientRect();return rect.width>=28&&rect.right<=bounds.right+1;});})()`),'Draw, Insert and Format fit beside the sidebar and capture pane at a narrow width');
  check(Menu.getApplicationMenu().items.some(item=>item.label==='Notepad'),'Notepad application menu remains installed');
  report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.writeFileSync('test-results/editor-toolbar.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
});});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main.cjs'));setTimeout(()=>app.exit(1),15000).unref();
