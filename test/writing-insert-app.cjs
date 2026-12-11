// Hidden app check: Insert (writing) from the drawing pane brings only the ink, never the sheet's paper (colour, dots, lines),
// in light and dark. Writes light and dark pictures.
const {app,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/writing-insert-app-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=path.join(root,'data');process.env.NOTEMIND_HOME=path.join(root,'home');app.setPath('documents',root);app.disableHardwareAcceleration();
const pause=ms=>new Promise(r=>setTimeout(r,ms)),report={root,checks:[],pictures:[]};let started=false;
app.on('browser-window-created',(_,w)=>{if(started)return;started=true;w.setContentSize(1200,800);w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s),check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name)},click=s=>js(`document.querySelector(${JSON.stringify(s)}).click()`);
 const pointer=async(type,x,y)=>{await js(`(()=>{const s=document.querySelector('[data-tablet=surface]'),r=s.getBoundingClientRect();s.dispatchEvent(new PointerEvent('${type}',{bubbles:true,pointerId:4242,pointerType:'mouse',button:0,buttons:${type==='pointerup'?0:1},pressure:.7,clientX:r.left+r.width*${x},clientY:r.top+r.height*${y}}))})()`);await pause(40)};
 const drag=async(a,b)=>{await pointer('pointerdown',...a);for(let i=1;i<=6;i++)await pointer('pointermove',a[0]+(b[0]-a[0])*i/6,a[1]+(b[1]-a[1])*i/6);await pointer('pointerup',...b);await pause(500)};
 try{
  await pause(1500);
  await js(`(()=>{addTab({path:null,text:'# Writing\\n\\nBefore.\\n',assets:{},meta:{}});switchMode(true);rich.focus();const r=document.createRange();r.selectNodeContents(rich.lastElementChild);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);})()`);await pause(500);
  await click('[data-bar=pen]');await drag([.2,.3],[.6,.35]);await drag([.25,.5],[.5,.7]);
  await click('[data-tablet=bring-menu]');await pause(80);await click('.float-menu [data-bar=bring-writing]');await pause(900);
  const name=await js(`Object.keys(doc.assets).filter(n=>/drawing-.*\\.svg$/.test(n)).at(-1)||null`);check(!!name,'Insert put the writing in the note');
  const svg=await js(`atob(doc.assets[${JSON.stringify(name)}])`);report.svgHead=svg.slice(0,500);
  check(!/<rect|<circle|<image/.test(svg),'the inserted picture holds no paper, dots, lines or backdrop');
  const pane=await js(`(()=>{const p=document.querySelector('#rich .graphics-pane');const s=getComputedStyle(p);return {cls:p.className,bg:s.backgroundColor,border:s.borderTopWidth}})()`);report.pane=pane;
  check(/ink-only/.test(pane.cls),'the pane is ink-only');
  check(/floating-graphics/.test(pane.cls)&&pane.bg==='rgba(0, 0, 0, 0)'&&pane.border==='0px','the writing sits on the note with no box or background');
  const sidecar=await js(`NoteMindGraphics.decodeBase64(doc.assets[${JSON.stringify(name)}+'.json'])`);report.sidecarPaper=sidecar.paper;
  const id=await js('doc.id');await js('NoteMindNotes.flush()');await pause(1500);
  await js(`closeTab(activeTab,{confirmed:true})`);await pause(800);
  await js(`NoteMindNotes.openRecord({id:${JSON.stringify(id)}})`);await pause(1500);
  report.reopened=await js(`(()=>{const p=document.querySelector('#rich .graphics-pane');return p&&{cls:p.className,meta:doc.meta.graphicsPanes}})()`);
  check(/ink-only/.test(report.reopened?.cls||'')&&/floating-graphics/.test(report.reopened.cls),'reopened, the writing is still ink-only with no box');
  for(const theme of ['light','dark']){nativeTheme.themeSource=theme;await pause(500);const f=path.join(root,'writing-insert-'+theme+'.png');fs.writeFileSync(f,(await w.webContents.capturePage()).toPNG());report.pictures.push(f);}
  nativeTheme.themeSource='system';report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync('test-results/writing-insert-app.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
})});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'ocr','index-images.cjs')).createIndexer=()=>Object.assign(async()=>({count:0,errors:[]}),{activity(){},foreground:async run=>run(),dispose:async()=>{}});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main','main.cjs'));setTimeout(()=>app.exit(1),60000).unref();
