// Hidden app check: Python and C code blocks run inline from their Run button; the output shows under the block, is
// kept as an `output` fence (§4.18), reappears when the note is read again, and × removes it. Writes light and dark pictures.
const {app,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/code-block-run-app-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=path.join(root,'data');process.env.NOTEMIND_HOME=path.join(root,'home');app.setPath('documents',root);app.disableHardwareAcceleration();
const pause=ms=>new Promise(r=>setTimeout(r,ms)),report={root,checks:[],pictures:[]};let started=false;
app.on('browser-window-created',(_,w)=>{if(started)return;started=true;w.setContentSize(1200,800);w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s),check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name)},click=s=>js(`document.querySelector(${JSON.stringify(s)}).click()`);
 const until=async(name,test,ms=30000)=>{const t=Date.now();while(Date.now()-t<ms){if(await test())return;await pause(150)}throw Error('Timed out waiting for '+name)};
 const pointer=async(type,x,y)=>{await js(`(()=>{const s=document.querySelector('[data-tablet=surface]'),r=s.getBoundingClientRect();s.dispatchEvent(new PointerEvent('${type}',{bubbles:true,pointerId:4242,pointerType:'mouse',button:0,buttons:${type==='pointerup'?0:1},pressure:.7,clientX:r.left+r.width*${x},clientY:r.top+r.height*${y}}))})()`);await pause(40)};
 const drag=async(a,b)=>{await pointer('pointerdown',...a);for(let i=1;i<=6;i++)await pointer('pointermove',a[0]+(b[0]-a[0])*i/6,a[1]+(b[1]-a[1])*i/6);await pointer('pointerup',...b);await pause(500)};
 try{
  await pause(1500);
  await js(`(()=>{addTab({path:null,text:'# Writing\\n\\nBefore.\\n',assets:{},meta:{}});switchMode(true);rich.focus();const r=document.createRange();r.selectNodeContents(rich.lastElementChild);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);})()`);await pause(500);
  const fence='\\x60\\x60\\x60';
  await js(`(()=>{addTab({path:null,text:'# Run\\n\\n${fence}python\\nprint("python", 2+3)\\n${fence}\\n\\n${fence}c\\n#include <stdio.h>\\nint main(void){printf("c %d\\\\n", 6*7);return 0;}\\n${fence}\\n\\n${fence}json\\n{"a": 1}\\n${fence}\\n\\nAfter.\\n',assets:{},meta:{}});switchMode(true);})()`);await pause(800);
  check(await js(`[...document.querySelectorAll('#rich pre.code-block')].map(p=>!!p.querySelector('[data-code-run]')).join()`)==='true,true,false','Python and C blocks have Run; JSON has none');
  const before=await js(`NoteMindDocument.toMarkdown(rich.innerHTML)`);
  await js(`document.querySelectorAll('#rich [data-code-run]')[0].click()`);
  await until('the Python output',async()=>(await js(`document.querySelector('#rich pre.code-block .code-output')?.dataset.state`))==='ok');
  check((await js(`document.querySelector('#rich pre.code-block .code-output-text').textContent`)).includes('python 5'),'the Python block runs inline');
  await js(`document.querySelectorAll('#rich [data-code-run]')[1].click()`);
  await until('the C output',async()=>(await js(`document.querySelectorAll('#rich pre.code-block')[1].querySelector('.code-output')?.dataset.state`))==='ok',60000);
  check((await js(`document.querySelectorAll('#rich pre.code-block')[1].querySelector('.code-output-text').textContent`)).includes('c 42'),'the C block compiles and runs inline');
  const saved=await js(`NoteMindDocument.toMarkdown(rich.innerHTML)`);report.saved=saved;
  check(saved.includes('print("python", 2+3)\n```\n\n```output\npython 5\n```')&&saved.includes('```output\nc 42\n```')&&!saved.includes('▶')&&!saved.includes('×'),'the output is kept as an output fence after its block');
  check(await js(`activeTab.dirty===true`),'a finished run is an edit');
  await js(`(()=>{const t=NoteMindDocument.toMarkdown(rich.innerHTML);rich.innerHTML=NoteMindDocument.render(t,{});NoteMindCode.decorate();})()`);await pause(300);
  check((await js(`[...document.querySelectorAll('#rich .code-output-text')].map(e=>e.textContent).join('|')`))==='python 5|c 42','reopened, each block shows its kept output');
  await js(`document.querySelector('#rich .code-output-close').click()`);await pause(200);
  check(!(await js(`NoteMindDocument.toMarkdown(rich.innerHTML)`)).includes('python 5'),'× removes the output from the note');
  check(await js(`NoteMindDocument.toMarkdown(rich.innerHTML)`)!==before&&(await js(`NoteMindDocument.toMarkdown(rich.innerHTML)`)).includes('c 42'),'the other block keeps its output');
  for(const theme of ['light','dark']){nativeTheme.themeSource=theme;await pause(500);const f=path.join(root,'run-'+theme+'.png');fs.writeFileSync(f,(await w.webContents.capturePage()).toPNG());report.pictures.push(f);}
  nativeTheme.themeSource='system';report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync('test-results/code-block-run-app.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
})});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'ocr','index-images.cjs')).createIndexer=()=>Object.assign(async()=>({count:0,errors:[]}),{activity(){},foreground:async run=>run(),dispose:async()=>{}});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main','main.cjs'));setTimeout(()=>app.exit(1),60000).unref();
