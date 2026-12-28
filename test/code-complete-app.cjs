// Hidden app check: code completion in Python and C code blocks (rendered view) and in a .py file (source view);
// ↑↓ choose, Enter and Tab accept, Esc closes. Writes light and dark pictures with the list open.
const {app,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/code-complete-app-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=path.join(root,'data');process.env.NOTEMIND_HOME=path.join(root,'home');app.setPath('documents',root);app.disableHardwareAcceleration();
const pause=require('./helpers/app-pause.cjs'),report={root,checks:[],pictures:[]};let started=false;
app.on('browser-window-created',(_,w)=>{if(started)return;started=true;w.setContentSize(1200,800);w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s),check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name)},click=s=>js(`document.querySelector(${JSON.stringify(s)}).click()`);
 const until=async(name,test,ms=60000)=>{const t=Date.now();while(Date.now()-t<ms){if(await test())return;await pause(150)}throw Error('Timed out waiting for '+name)};
 const pointer=async(type,x,y)=>{await js(`(()=>{const s=document.querySelector('[data-tablet=surface]'),r=s.getBoundingClientRect();s.dispatchEvent(new PointerEvent('${type}',{bubbles:true,pointerId:4242,pointerType:'mouse',button:0,buttons:${type==='pointerup'?0:1},pressure:.7,clientX:r.left+r.width*${x},clientY:r.top+r.height*${y}}))})()`);await pause(40)};
 const drag=async(a,b)=>{await pointer('pointerdown',...a);for(let i=1;i<=6;i++)await pointer('pointermove',a[0]+(b[0]-a[0])*i/6,a[1]+(b[1]-a[1])*i/6);await pointer('pointerup',...b);await pause(500)};
 try{
  await pause(1500);
  await js(`(()=>{addTab({path:null,text:'# Writing\\n\\nBefore.\\n',assets:{},meta:{}});switchMode(true);rich.focus();const r=document.createRange();r.selectNodeContents(rich.lastElementChild);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);})()`);await pause(500);
  const fence='\\x60\\x60\\x60';
  await js(`(()=>{addTab({path:null,text:'# Complete\\n\\n${fence}python\\nimport os\\n\\n${fence}\\n\\n${fence}c\\n#include <stdio.h>\\nint main(void){\\n    \\n}\\n${fence}\\n',assets:{},meta:{}});switchMode(true);})()`);await pause(800);
  const block=i=>`document.querySelectorAll('#rich pre.code-block > code')[${i}]`;
  const caretIn=(i,n)=>js(`(()=>{const c=${block(i)};c.closest('#rich').focus();const w=document.createTreeWalker(c,NodeFilter.SHOW_TEXT);let x,o=${n};while((x=w.nextNode())){if(o<=x.length){getSelection().collapse(x,o);return}o-=x.length}})()`);
  const type=t=>js(`document.execCommand('insertText',false,${JSON.stringify(t)})`);
  const key=k=>js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true}))`);
  const listed=()=>js(`NoteMindCodeComplete.state()?.labels||[]`);
  // A name typed in full stays as typed: Enter is a new line. In a comment or docstring no list opens by itself.
  const erase=async n=>{for(let i=0;i<n;i++)await js(`document.execCommand('delete')`);await key('Escape');};
  await caretIn(0,10);for(const ch of 'next'){await type(ch);await pause(30);}
  await until('completions for next',async()=>(await listed()).length>1&&await js(`NoteMindCodeComplete.state().word==='next'`),15000).catch(async e=>{throw Error(e.message+' '+JSON.stringify([await listed(),await js(`${block(0)}.textContent`)]));});
  report.exact=(await listed()).slice(0,6);check((await listed())[0]==='next','a name typed in full is first in the list');
  await key('Enter');await pause(150);const typed=await js(`${block(0)}.textContent`);check(typed.startsWith('import os\nnext\n')&&!(await js(`NoteMindCodeComplete.state()`)),'Enter after a name typed in full does not replace it');
  await caretIn(0,14);await erase(4);
  for(const [text,place] of [['# see nex','a comment'],['"""see nex','a docstring']]){await caretIn(0,10);await type(text);await pause(900);check(!(await js(`NoteMindCodeComplete.state()`)),'no list opens by itself in '+place);await erase(text.length);}
  // Python: module attributes after "."
  await caretIn(0,10);for(const ch of 'os.pa'){await type(ch);await pause(30);}
  await until('Python completions',async()=>(await listed()).includes('path'),60000);
  const labels=await listed();report.python=labels.slice(0,6);check(labels.slice(0,8).includes('path'),'os.pa lists path near the top');
  for(let i=labels.indexOf('path');i>0;i--)await key('ArrowDown');await pause(50);
  const idx=await js(`NoteMindCodeComplete.state().index`);for(let i=0;i<((labels.indexOf('path')-idx+labels.length)%labels.length);i++)await key('ArrowDown');
  await key('Enter');await pause(150);check((await js(`${block(0)}.textContent`)).startsWith('import os\nos.path'),'Enter accepts the chosen entry');
  check(!(await js(`NoteMindCodeComplete.state()`)),'accepting closes the list');
  // C: clangd
  await caretIn(1,'#include <stdio.h>\nint main(void){\n    '.length);for(const ch of 'pri'){await type(ch);await pause(30);}
  await until('C completions',async()=>(await listed()).some(l=>/^printf\b/.test(l)),60000);
  report.c=(await listed()).slice(0,6);check(/^printf/.test((await listed())[0]),'pri puts printf first in C');
  for(const p of ['light','dark']){nativeTheme.themeSource=p;await pause(400);await js(`NoteMindCodeComplete.ask(true)`);await until('C list again',async()=>(await listed()).length>0,60000);await pause(200);const f=path.join(root,'complete-'+p+'.png');fs.writeFileSync(f,(await w.webContents.capturePage()).toPNG());report.pictures.push(f);}
  await key('Tab');await pause(150);check((await js(`${block(1)}.textContent`)).includes('    printf'),'Tab accepts');
  await type(' x');await pause(30);await key('Escape');await pause(100);check(!(await js(`NoteMindCodeComplete.state()`)),'Esc closes');
  // A code file in the source view
  await js(`(()=>{addTab({path:${JSON.stringify(path.join(root,'hello.py'))},text:'def hello_world():\\n    pass\\n\\n',assets:{},meta:{}});switchMode(false);})()`);await pause(600);
  await js(`(()=>{source.focus();source.setSelectionRange(source.value.length,source.value.length);})()`);
  for(const ch of 'hel'){await js(`(()=>{source.setRangeText(${JSON.stringify(ch)},source.selectionStart,source.selectionEnd,'end');source.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:${JSON.stringify(ch)}}));})()`);await pause(30);}
  await until('source completions',async()=>(await listed()).includes('hello_world'),60000);
  report.src=await listed();check((await listed())[0]==='hello_world','a code file completes its own names first');
  await key('Tab');await pause(150);check((await js(`source.value`)).endsWith('\nhello_world'),'Tab accepts in the source view');
  await js(`NoteMindCodeEnvironments.open()`);await until('the engines',async()=>(await js(`document.querySelectorAll('.code-env-complete').length`))===4,60000);
  check((await js(`[...document.querySelectorAll('.code-env-complete')].map(e=>e.textContent).join('|')`)).includes('clangd'),'Code Environments names the completion engines');
  for(const p of ['light','dark']){nativeTheme.themeSource=p;await pause(400);const f=path.join(root,'engines-'+p+'.png');fs.writeFileSync(f,(await w.webContents.capturePage()).toPNG());report.pictures.push(f);}
  nativeTheme.themeSource='system';report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync('test-results/code-complete-app.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
})});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'ocr','index-images.cjs')).createIndexer=()=>Object.assign(async()=>({count:0,errors:[]}),{activity(){},foreground:async run=>run(),dispose:async()=>{}});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main','main.cjs'));setTimeout(()=>app.exit(1),600000).unref();
