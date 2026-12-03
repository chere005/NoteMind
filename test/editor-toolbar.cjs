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
  check(Menu.getApplicationMenu().items.some(item=>item.label==='Notepad'),'Notepad application menu remains installed');
  report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.writeFileSync('test-results/editor-toolbar.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
});});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main.cjs'));setTimeout(()=>app.exit(1),15000).unref();
