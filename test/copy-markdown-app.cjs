// Hidden app check of the editor context menu's Copy as Markdown: a rendered selection, the whole Notepad, and the source view.
// Run: node_modules/.bin/electron test/hidden-runner.cjs copy-markdown-app
const {app,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/copy-markdown-app-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=root;process.env.NOTEMIND_TEST_NO_PAD='1';app.disableHardwareAcceleration();
for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
const report={root,checks:[]},pause=require('./helpers/app-pause.cjs');let tested=false;
const finish=code=>{report.ok=code===0;fs.writeFileSync('test-results/copy-markdown-app.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(code);};
const NOTE='# Plans\n\nSome **bold** words and a [guide](https://example.invalid/guide).\n\n- first\n- second\n\nSteps:\n\n1. one\n2. two\n3. three\n';
app.on('browser-window-created',(_,w)=>{w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{if(tested)return;tested=true;
 const js=(fn,...args)=>w.webContents.executeJavaScript('('+fn.toString()+')('+args.map(x=>JSON.stringify(x)).join(',')+')');
 const check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name);};
 // The system clipboard is left alone: both routes the menu item can take are caught here.
 let copied=[];
 ipcMain.removeHandler('copy-table');ipcMain.handle('copy-table',(_,data)=>{copied.push(data.text);});
 const menu=async target=>{await js(target=>{const node=target==='rich'?rich:source;node.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:60,clientY:140}));},target);await pause(150);};
 const item=label=>js(label=>{const b=document.querySelector('.float-menu [data-menu-label="'+label+'"]');return b&&{disabled:b.disabled,title:b.title};},label);
 const choose=async label=>{copied=[];await js(label=>document.querySelector('.float-menu [data-menu-label="'+label+'"]').click(),label);for(let i=0;i<1200&&!copied.length;i++)await pause(50);return copied.at(-1);};
 try{
  // The floating menu (tablet bundle) replaces the plain one once it has mounted.
  for(let i=0;i<600&&!await js(()=>!!window.NoteMindNotes?.ready&&typeof window.notemindFloatingMenu==='function');i++)await pause(100);
  await js(()=>{navigator.clipboard.writeText=async text=>{await window.notemind.copyTable({text,html:''});};});
  await js(text=>{addTab({path:null,text,assets:{},meta:{}});if(!visual)switchMode(true);rich.focus();},NOTE);await pause(100);
  await js(()=>{const p=[...rich.querySelectorAll('p')].find(p=>/bold/.test(p.textContent)),r=document.createRange();r.selectNodeContents(p);getSelection().removeAllRanges();getSelection().addRange(r);});
  await menu('rich');
  const labels=await js(()=>[...document.querySelectorAll('.float-menu:not(.sub) [data-menu-label]')].map(b=>b.dataset.menuLabel));
  check(labels.indexOf('Copy as Markdown')===labels.indexOf('Copy')+1,'the page context menu has Copy as Markdown after Copy: '+labels.join('|'));
  check((await item('Copy as Markdown')).title==='Copy the selection as Markdown','with a selection it copies the selection');
  check(await choose('Copy as Markdown')==='Some **bold** words and a [guide](https://example.invalid/guide).','a rendered selection is copied as its Markdown');
  check(await js(()=>!document.querySelector('.float-menu')&&$('status').textContent==='Copied as Markdown'),'the menu closes and the status line confirms');
  await js(()=>{const r=document.createRange();r.selectNodeContents(rich.querySelector('ul'));getSelection().removeAllRanges();getSelection().addRange(r);});
  await menu('rich');
  const list=await choose('Copy as Markdown');
  check(/^- +first\n- +second$/.test(list),'a selected list keeps its Markdown list markers: '+JSON.stringify(list));
  await js(()=>{const r=document.createRange();r.selectNodeContents(rich.querySelectorAll('ol li')[2]);getSelection().removeAllRanges();getSelection().addRange(r);});
  await menu('rich');
  const third=await choose('Copy as Markdown');
  check(/^3\. +three$/.test(third),'an item of a numbered list keeps its number: '+JSON.stringify(third));
  await js(()=>{const items=rich.querySelectorAll('ol li'),r=document.createRange();r.setStart(items[1].firstChild,0);r.setEnd(items[2].firstChild,5);getSelection().removeAllRanges();getSelection().addRange(r);});
  await menu('rich');
  const two=await choose('Copy as Markdown');
  check(/^2\. +two\n3\. +three$/.test(two),'and so do several: '+JSON.stringify(two));
  await js(()=>{const strong=rich.querySelector('strong'),r=document.createRange();r.setStart(strong.firstChild,1);r.setEnd(strong.firstChild,3);getSelection().removeAllRanges();getSelection().addRange(r);});
  await menu('rich');
  const part=await choose('Copy as Markdown');
  check(part==='**ol**','part of a bold word stays bold: '+JSON.stringify(part));
  await js(()=>{const h=rich.querySelector('h1'),r=document.createRange();r.setStart(h.firstChild,0);r.setEnd(h.firstChild,4);getSelection().removeAllRanges();getSelection().addRange(r);});
  await menu('rich');
  const heading=await choose('Copy as Markdown');
  check(heading==='# Plan','part of a heading stays a heading: '+JSON.stringify(heading));
  await js(()=>{const r=document.createRange();r.selectNodeContents(rich);r.collapse(false);getSelection().removeAllRanges();getSelection().addRange(r);});
  await menu('rich');
  check((await item('Copy as Markdown')).disabled===false&&(await item('Copy as Markdown')).title==='Copy the whole Notepad as Markdown'&&(await item('Copy')).disabled===true,'without a selection Copy is off and Copy as Markdown takes the whole Notepad');
  const whole=await choose('Copy as Markdown');
  check(whole===await js(()=>currentText())&&whole.includes('# Plans')&&whole.includes('- second'),'without a selection the whole Notepad is copied as Markdown');
  await js(()=>{switchMode(false);source.focus();const start=source.value.indexOf('**bold**');source.setSelectionRange(start,start+8);});
  await menu('source');
  check(await choose('Copy as Markdown')==='**bold**','the source view copies its selected text as it is');
  await js(()=>{source.setSelectionRange(0,0);});
  const shown=await js(()=>source.value),dirtyBefore=await js(()=>activeTab.dirty);
  await menu('source');
  check(await choose('Copy as Markdown')===shown,'the source view without a selection copies all of its text');
  check(await js(()=>source.value)===shown&&await js(()=>activeTab.dirty)===dirtyBefore,'copying changes nothing in the Notepad');
  finish(0);
 }catch(error){report.error=error.stack;finish(1);}
});});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main','main.cjs'));setTimeout(()=>{report.error='timed out after '+report.checks.at(-1);finish(1);},600000).unref();
