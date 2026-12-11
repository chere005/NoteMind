// Hidden app check: inside a code block, brackets and quotes pair as in Sublime Text, Cmd+D adds the next occurrence
// as another selection (typing edits all), and Shift+Enter runs the block. Writes light and dark pictures.
const {app,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/code-block-keys-app-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=path.join(root,'data');process.env.NOTEMIND_HOME=path.join(root,'home');app.setPath('documents',root);app.disableHardwareAcceleration();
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
  await js(`(()=>{addTab({path:null,text:'# Keys\\n\\n${fence}python\\nfoo = 1\\nprint(foo + foo)\\n${fence}\\n\\nAfter (text).\\n',assets:{},meta:{}});switchMode(true);})()`);await pause(800);
  const code=`document.querySelector('#rich pre.code-block > code')`,text=()=>js(`${code}.textContent.replace(/\\n$/,'')`);
  const caret=n=>js(`(()=>{const c=${code};const w=document.createTreeWalker(c,NodeFilter.SHOW_TEXT);let x,o=${n};while((x=w.nextNode())){if(o<=x.length){getSelection().collapse(x,o);return}o-=x.length}})()`);
  const key=(k,m={})=>js(`(()=>{const t=getSelection().anchorNode;const el=t.nodeType===1?t:t.parentElement;el.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true,metaKey:${!!m.meta},shiftKey:${!!m.shift}}))})()`);
  const at=()=>js(`(()=>{const s=getSelection(),r=document.createRange();r.selectNodeContents(${code});r.setEnd(s.focusNode,s.focusOffset);return r.toString().length})()`);
  const base='foo = 1\nprint(foo + foo)';
  // Pairs
  await caret(7);await key('(');await pause(50);check((await text())===base.slice(0,7)+'()'+base.slice(7)&&await at()===8,'( inserts () with the caret between');
  await key(')');await pause(50);check((await text())===base.slice(0,7)+'()'+base.slice(7)&&await at()===9,') steps over the auto-inserted closer');
  await caret(8);await key('Backspace');await pause(50);check((await text())===base&&await at()===7,'Backspace in an empty pair removes both');
  const L=base.length;await caret(L);await key('"');await pause(50);check((await text())===base+'""','a quote pairs');
  await key('"');await pause(50);check(await at()===L+2,'the closing quote steps over');
  await caret(L+1);await key('Backspace');await pause(50);check((await text())===base,'Backspace removes an empty quote pair');
  await caret(7);await key('"');await pause(50);check((await text())===base,'no quote pair right after a word (a handled key only when it pairs)');
  await caret(0);await key('(');await pause(50);check((await text())===base,'no pair before a word (the key is left to the editor)');
  await js(`(()=>{const c=${code};const w=document.createTreeWalker(c,NodeFilter.SHOW_TEXT);let x,o=0,a,b;while((x=w.nextNode())){if(!a&&o+x.length>=0)a=[x,0];if(o+x.length>=3){b=[x,3-o];break}o+=x.length}getSelection().setBaseAndExtent(...a,...b)})()`);
  await key('[');await pause(50);check((await text())==='[foo]'+base.slice(3),'[ wraps the selection');
  await js(`document.execCommand('undo')`);await pause(100);
  if((await text())!==base){await js(`(()=>{const c=${code};c.textContent=${JSON.stringify(base)}})()`);await pause(100);}
  // Enter between brackets
  await caret(7);await key('{');await key('Enter');await pause(80);check((await text())===base.slice(0,7)+'{\n    \n}'+base.slice(7)&&await at()===13,'Enter between braces opens an indented line');
  await js(`(()=>{const c=${code};c.textContent=${JSON.stringify(base)}})()`);await pause(100);
  // Cmd+D
  await caret(9+5);await key('d',{meta:true});await pause(50);check(JSON.stringify(await js(`NoteMindCode.multi().ranges`))==='[[14,17]]','Cmd+D selects the word at the caret');
  await key('d',{meta:true});await key('d',{meta:true});await pause(50);check(JSON.stringify(await js(`NoteMindCode.multi().ranges`))==='[[14,17],[20,23],[0,3]]','Cmd+D adds the next occurrences, wrapping round');
  for(const p of ['light','dark']){nativeTheme.themeSource=p;await pause(400);const f=path.join(root,'multi-'+p+'.png');fs.writeFileSync(f,(await w.webContents.capturePage()).toPNG());report.pictures.push(f);}
  await js(`document.querySelector('#rich pre.code-block > code').focus()`);await key('b');await key('a');await key('r');await pause(80);
  check((await text())==='bar = 1\nprint(bar + bar)','typing replaces every occurrence');
  await key('Backspace');await key('z');await pause(80);check((await text())==='baz = 1\nprint(baz + baz)','Backspace and typing edit every caret');
  await key('Escape');await pause(50);check(!(await js(`NoteMindCode.multi()`)),'Esc leaves one selection');
  // Shift+Enter runs; outside code, untouched
  await caret(0);await key('Enter',{shift:true});
  await until('the Shift+Enter run',async()=>(await js(`document.querySelector('#rich .code-output')?.dataset.state`))==='ok');
  check((await js(`document.querySelector('#rich .code-output-text').textContent`)).trim()==='2','Shift+Enter runs the block');
  check((await text())==='baz = 1\nprint(baz + baz)','Shift+Enter inserts nothing');
  nativeTheme.themeSource='system';report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.mkdirSync('test-results',{recursive:true});fs.writeFileSync('test-results/code-block-keys-app.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
})});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'ocr','index-images.cjs')).createIndexer=()=>Object.assign(async()=>({count:0,errors:[]}),{activity(){},foreground:async run=>run(),dispose:async()=>{}});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main','main.cjs'));setTimeout(()=>app.exit(1),60000).unref();
