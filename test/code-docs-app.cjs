// Hidden app check: signature help while typing a call (C block, .py file) and documentation when the pointer rests on
// a name in a Python block. Writes light and dark pictures of each.
const {app,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/code-docs-app-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=path.join(root,'data');process.env.NOTEMIND_HOME=path.join(root,'home');app.setPath('documents',root);app.disableHardwareAcceleration();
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
  await js(`(()=>{addTab({path:null,text:'# Docs\\n\\n${fence}python\\nimport os\\nprint(os.getcwd())\\n${fence}\\n\\n${fence}c\\n#include <stdio.h>\\nint main(void){\\n    \\n}\\n${fence}\\n',assets:{},meta:{}});switchMode(true);})()`);await pause(800);
  const block=i=>`document.querySelectorAll('#rich pre.code-block > code')[${i}]`;
  const caretIn=(i,n)=>js(`(()=>{const c=${block(i)};c.closest('#rich').focus();const w=document.createTreeWalker(c,NodeFilter.SHOW_TEXT);let x,o=${n};while((x=w.nextNode())){if(o<=x.length){getSelection().collapse(x,o);return}o-=x.length}})()`);
  const type=t=>js(`document.execCommand('insertText',false,${JSON.stringify(t)})`);
  const key=k=>js(`document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true}))`);
  const sig=()=>js(`NoteMindCodeComplete.signature()`);
  // Signature help in C
  await caretIn(1,'#include <stdio.h>\nint main(void){\n    '.length);for(const ch of 'printf'){await type(ch);await pause(20);}await key('Escape');await type('(');
  await until('the C signature',async()=>(await sig())?.label?.startsWith('printf('),20000);
  report.c=await sig();check(/const char \*/.test((await sig()).active||''),'typing ( shows printf\'s signature with the format parameter current');
  await js(`(()=>{const s=getSelection();s.modify('move','forward','character');})()`);await pause(50);
  await js(`(()=>{const s=getSelection();s.modify('move','backward','character');})()`);await type('"x", ');
  await until('the next parameter',async()=>(await sig())?.active==='...',10000);check(true,'after a comma the next parameter is current');
  for(const p of ['light','dark']){nativeTheme.themeSource=p;await pause(300);await js(`NoteMindCodeComplete.askSignature(0)`);await until('signature again',async()=>!!(await sig()),8000);await pause(150);const f=path.join(root,'signature-'+p+'.png');fs.writeFileSync(f,(await w.webContents.capturePage()).toPNG());report.pictures.push(f);}
  await key('Escape');await pause(80);check(!(await sig()),'Esc hides the signature');
  // Hover in Python
  const point=await js(`(()=>{const c=${block(0)},t=c.textContent,i=t.indexOf('getcwd')+2;const w=document.createTreeWalker(c,NodeFilter.SHOW_TEXT);let x,o=i;while((x=w.nextNode())){if(o<x.length){const r=document.createRange();r.setStart(x,o);r.setEnd(x,o+1);const b=r.getBoundingClientRect();return [b.left+b.width/2,b.top+b.height/2]}o-=x.length}})()`);
  for(const p of ['light','dark']){nativeTheme.themeSource=p;await pause(300);await js(`NoteMindCodeComplete.hide()`);
   await js(`(()=>{document.querySelector('.code-hover')?.remove();const el=document.elementFromPoint(${point[0]},${point[1]});el.dispatchEvent(new MouseEvent('mousemove',{bubbles:true,clientX:${point[0]}+0.5,clientY:${point[1]}}));})()`);
   await until('the hover',async()=>/getcwd|str/.test(await js(`document.querySelector('.code-hover')?.textContent||''`)),15000);
   const f=path.join(root,'hover-'+p+'.png');fs.writeFileSync(f,(await w.webContents.capturePage()).toPNG());report.pictures.push(f);
   await js(`document.querySelector('.code-hover')&&document.dispatchEvent(new KeyboardEvent('keydown',{key:'Shift'}))`);await pause(100);}
  report.hover=await js(`NoteMindCodeComplete.hover()`);check(true,'resting on getcwd shows its documentation');
  // Signature in a .py file (source view)
  await js(`(()=>{addTab({path:${JSON.stringify(path.join(root,'s.py'))},text:'import os\\n',assets:{},meta:{}});switchMode(false);source.focus();source.setSelectionRange(source.value.length,source.value.length);})()`);await pause(500);
  for(const ch of 'os.path.join('){await js(`(()=>{source.setRangeText(${JSON.stringify(ch)},source.selectionStart,source.selectionEnd,'end');source.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:${JSON.stringify(ch)}}));})()`);await pause(15);}
  await until('the Python signature',async()=>(await sig())?.label?.startsWith('join('),15000);report.py=await sig();check(true,'a .py file shows the signature of os.path.join');
  nativeTheme.themeSource='system';report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync('test-results/code-docs-app.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
})});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'ocr','index-images.cjs')).createIndexer=()=>Object.assign(async()=>({count:0,errors:[]}),{activity(){},foreground:async run=>run(),dispose:async()=>{}});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main','main.cjs'));setTimeout(()=>app.exit(1),60000).unref();
