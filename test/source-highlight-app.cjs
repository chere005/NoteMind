// Hidden app check of the Markdown colouring in the source view: the colour layer lines up with the textarea's text, takes the
// rendered page's colours in light and dark, follows typing, undo, assignments and scrolling, leaves code files plain, and keeps a
// keystroke in a long note cheap.
// Run: node_modules/.bin/electron test/hidden-runner.cjs source-highlight-app
const {app,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/source-highlight-app-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=root;process.env.NOTEMIND_TEST_NO_PAD='1';app.disableHardwareAcceleration();
for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
const report={root,checks:[]},pause=ms=>new Promise(r=>setTimeout(r,ms));let tested=false;
const finish=code=>{report.ok=code===0;fs.writeFileSync('test-results/source-highlight-app.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(code);};
const NOTE='# Heading one\n\n## Heading two\n\nSome **bold** text, `code` and a [link](https://example.invalid/page).\n\n> quoted\n- item\n\n```js\nconst a = 1;\n```\n'+
 'A long paragraph that wraps across several lines of the source view so that the colour layer has to wrap exactly where the textarea wraps it, '.repeat(30)+'\n\nEnd.';
app.on('browser-window-created',(_,w)=>{w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{if(tested)return;tested=true;
 const js=(fn,...args)=>w.webContents.executeJavaScript('('+fn.toString()+')('+args.map(x=>JSON.stringify(x)).join(',')+')');
 const check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name);};
 const until=async(test,ms=8000)=>{for(const end=Date.now()+ms;Date.now()<end;await pause(50))if(await test())return true;return false;};
 // The layer's lines end where the textarea's text ends, line for line: same wrapping, same height, same box.
 const geometry=()=>js(()=>{
  const layer=document.getElementById('sourceHighlight'),a=layer.getBoundingClientRect(),b=source.getBoundingClientRect();
  // Client rectangles are zoomed, scrollHeight is not.
  const zoom=parseFloat(source.style.zoom)||1,lines=layer.querySelectorAll('.mh-l'),height=(lines[lines.length-1].getBoundingClientRect().bottom-lines[0].getBoundingClientRect().top)/zoom;
  return {layer:[a.left,a.top,a.width,a.height].map(Math.round),source:[b.left,b.top,b.width,b.height].map(Math.round),height:Math.round(height),scrollHeight:source.scrollHeight,
   clientWidth:[layer.clientWidth,source.clientWidth],lines:lines.length,textLines:source.value.split('\n').length,
   ok:Math.abs(a.left-b.left)<0.5&&Math.abs(a.top-b.top)<0.5&&Math.abs(a.width-b.width)<0.5&&Math.abs(a.height-b.height)<0.5&&
    (source.scrollHeight>source.clientHeight?Math.abs(height-source.scrollHeight)<=1:height<=source.clientHeight)&&layer.clientWidth===source.clientWidth&&lines.length===source.value.split('\n').length};
 });
 let lastGeometry=null;
 const aligned=async()=>{lastGeometry=await geometry();report.geometry=lastGeometry;return lastGeometry.ok;};
 const layerText=()=>js(()=>[...document.querySelectorAll('#sourceHighlight .mh-l')].map(line=>line.textContent).join('\n'));
 try{
  for(let i=0;i<100&&!await js(()=>!!window.NoteMindNotes?.ready);i++)await pause(100);
  await js(text=>{addTab({path:null,text,assets:{},meta:{}});switchMode(false);source.focus();},NOTE);await pause(150);
  check(await js(()=>window.NoteMindSourceHighlight.shown&&source.classList.contains('highlighted')&&getComputedStyle(source).color==='rgba(0, 0, 0, 0)'),'the source view shows the colour layer under a transparent textarea');
  check(await layerText()===await js(()=>source.value),'the layer holds exactly the textarea text');
  check(await aligned(),'the layer wraps and lines up with the textarea');
  for(const theme of ['light','dark']){
   nativeTheme.themeSource=theme;await pause(200);
   const colours=await js(()=>{
    const layer=document.getElementById('sourceHighlight'),probe=document.createElement('div');probe.id='rich-probe';
    // The rendered page's own colours, read from a hidden copy of the page's elements.
    rich.hidden=false;const saved=rich.innerHTML;rich.innerHTML='<h1>a</h1><h2>b</h2><p><a href="x">c</a><code>d</code></p>';
    const page={h1:getComputedStyle(rich.querySelector('h1')).color,h2:getComputedStyle(rich.querySelector('h2')).color,link:getComputedStyle(rich.querySelector('a')).color,code:getComputedStyle(rich.querySelector('code')).color};
    rich.innerHTML=saved;rich.hidden=true;
    const css=selector=>getComputedStyle(layer.querySelector(selector)).color;
    return {page,source:{h1:css('.mh-h1'),h2:css('.mh-h2'),link:css('.mh-link'),code:css('.mh-code')}};
   });
   check(JSON.stringify(colours.page)===JSON.stringify(colours.source),'headings, links and code take the rendered page colours ('+theme+')');
   fs.writeFileSync(path.join(root,'source-'+theme+'.png'),(await w.webContents.capturePage()).toPNG());
  }
  nativeTheme.themeSource='system';
  await js(()=>{source.focus();source.setSelectionRange(0,0);document.execCommand('insertText',false,'### Typed\n');});
  check(await js(()=>document.querySelector('#sourceHighlight .mh-l .mh-h3')?.textContent==='### Typed')&&await layerText()===await js(()=>source.value),'typing redraws the changed line');
  await js(()=>document.execCommand('undo'));
  check(await layerText()===await js(()=>source.value)&&await js(()=>source.value.startsWith('# Heading one')),'undo keeps the layer in step');
  await js(()=>{source.value=source.value.replace('- item','~~~\nopen fence');});
  check(await layerText()===await js(()=>source.value)&&await js(()=>{const lines=[...document.querySelectorAll('#sourceHighlight .mh-l')];return lines.at(-1).querySelector('.mh-code-block')!==null;}),'an assigned value redraws, and an opened fence colours the rest');
  await js(()=>{source.setRangeText('x',0,0,'end');});
  check(await layerText()===await js(()=>source.value),'setRangeText keeps the layer in step');
  await js(()=>{source.value=Array.from({length:400},(_,i)=>'Line '+i).join('\n');source.scrollTop=1500;source.dispatchEvent(new Event('scroll'));});
  check(await until(()=>js(()=>document.getElementById('sourceHighlight').scrollTop===source.scrollTop&&source.scrollTop>0)),'the layer scrolls with the textarea');
  check(await aligned(),'a long note still lines up');
  await js(()=>{source.style.zoom='1.5';});await pause(60);
  check(await js(()=>document.getElementById('sourceHighlight').style.zoom==='1.5')&&await aligned(),'the layer follows the zoom');
  await js(()=>{source.style.zoom='';});await pause(60);
  // A long note: a keystroke redraws a few lines, and the first drawing waits for idle time.
  const big=Array.from({length:20000},(_,i)=>i%50===0?'## Section '+i:'Line '+i+' with [a link](https://example.invalid/'+i+') and `code`.').join('\n');
  // Keystroke time with layout, in the middle of the note: first in the plain textarea (a .txt tab), then coloured.
  const typing=()=>js(()=>{const costs=[],totals=[];const middle=Math.floor(source.value.length/2);source.focus();source.setSelectionRange(middle,middle);
   for(let i=0;i<40;i++){const start=performance.now();document.execCommand('insertText',false,'x');void source.offsetHeight;document.body.getBoundingClientRect();totals.push(performance.now()-start);costs.push(window.NoteMindSourceHighlight.cost);}
   const median=list=>list.sort((a,b)=>a-b)[list.length>>1];return {colouring:median(costs),worst:Math.max(...costs),keystroke:median(totals)};});
  const note=await js(()=>tabs.indexOf(activeTab));
  await js(text=>{addTab({path:'/nonexistent/plain-timing.txt',text,assets:{},meta:{},visual:false});switchMode(false);},big);await pause(200);
  report.step='plain typing';const plain=(await typing()).keystroke;
  report.step='closing the plain tab';
  await js(async index=>{const tab=activeTab;activateTab(tabs[index]);await closeTab(tab,{confirmed:true});activateTab(tabs[index]);},note);await pause(200);
  report.step='long note';await js(text=>{source.value=text;},big);
  check(await js(()=>!window.NoteMindSourceHighlight.shown&&window.NoteMindSourceHighlight.pending&&source.classList.contains('highlighted')===false),'a long note shows the plain textarea until its colours are drawn');
  check(await until(()=>js(()=>window.NoteMindSourceHighlight.shown),20000),'the colours of a long note appear after idle drawing');
  const timing={...await typing(),plain};
  report.keystroke=timing;
  check(await layerText()===await js(()=>source.value),'the long note layer matches after typing');
  check(timing.colouring<4&&timing.keystroke<timing.plain*1.5+8,'a keystroke in a 20,000-line note: colouring '+timing.colouring.toFixed(2)+' ms, with layout '+timing.keystroke.toFixed(1)+' ms, plain textarea '+timing.plain.toFixed(1)+' ms (medians)');
  // Code files and the rendered page have no layer.
  const code=path.join(root,'check.py');fs.writeFileSync(code,'# a comment\nprint(1)\n');
  await js(file=>openPathRequest(file),code);
  await until(()=>js(file=>activeTab?.doc.path===file,code));
  check(await js(()=>!visual&&!window.NoteMindSourceHighlight.shown&&!source.classList.contains('highlighted')&&getComputedStyle(source).color!=='rgba(0, 0, 0, 0)'),'a code file keeps the plain textarea');
  await js(()=>{activateTab(tabs.find(t=>!t.doc.path));switchMode(true);});await pause(100);
  check(await js(()=>!window.NoteMindSourceHighlight.shown&&document.getElementById('sourceHighlight').childElementCount===0),'the rendered page drops the layer');
  finish(0);
 }catch(error){report.error=error.stack;finish(1);}
});});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main','main.cjs'));setTimeout(()=>{report.error='timed out after '+report.checks.at(-1);finish(1);},150000).unref();
