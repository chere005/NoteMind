// Hidden app check of the rich editor's Undo, Redo and Tab, typed as real keys (DevTools input, window never shown):
// Undo and Redo leave the caret at the change in a long note without scrolling it away, typing undoes a run at a time
// (a pause, a space, Enter, a paste or typing elsewhere starts a new step), and Tab in a paragraph keeps focus in the note.
const {app}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/editor-undo-tab-app-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=path.join(root,'data');process.env.NOTEMIND_HOME=path.join(root,'home');process.env.NOTEMIND_WORKSPACES=path.join(root,'workspaces');app.setPath('documents',root);app.disableHardwareAcceleration();
const pause=ms=>new Promise(r=>setTimeout(r,ms)),report={root,checks:[],failures:[]};let started=false;
app.on('browser-window-created',(_,w)=>{if(started)return;started=true;w.setContentSize(1200,800);w.webContents.setBackgroundThrottling(false);w.webContents.once('did-finish-load',async()=>{
 const js=s=>w.webContents.executeJavaScript(s),check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name)},cdp=(name,args)=>w.webContents.debugger.sendCommand(name,args);
 const press=async(key,{shift=false,ctrl=false}={})=>{const named={' ':['Space',32,' '],Enter:['Enter',13,'\r'],Tab:['Tab',9,'']}[key],upper=key.toUpperCase(),[code,vk,text]=named||[/[a-z]/i.test(key)?'Key'+upper:'',upper.charCodeAt(0),key],modifiers=(ctrl?2:0)|(shift?8:0),base={key,code,windowsVirtualKeyCode:vk,nativeVirtualKeyCode:vk,modifiers};
  await cdp('Input.dispatchKeyEvent',{type:text&&!ctrl?'keyDown':'rawKeyDown',...base,...(text&&!ctrl?{text,unmodifiedText:text}:{})});await cdp('Input.dispatchKeyEvent',{type:'keyUp',...base});await pause(15);};
 // Each part runs on its own Notepad; a failing part is reported and the rest still run.
 const part=async(name,run)=>{try{await run();}catch(error){report.failures.push(name+': '+error.message);}};
 const type=async text=>{for(const c of text)await press(c);};
 const undo=()=>press('z',{ctrl:true}),redo=()=>press('y',{ctrl:true}),text=()=>js('currentText()');
 // A fresh Notepad in the page view with the caret at the end of the block that holds `marker` (or `offset` characters into it).
 const open=async(body,marker,offset=null)=>{await js(`(()=>{addTab({path:null,text:${JSON.stringify(body)},assets:{},meta:{}});switchMode(true);})()`);await pause(400);await caret(marker,offset);};
 const caret=(marker,offset=null)=>js(`(()=>{rich.focus({preventScroll:true});const block=[...rich.querySelectorAll('p,li,td,th,pre,blockquote,h1,h2')].find(b=>b.textContent.includes(${JSON.stringify(marker)})&&!b.querySelector('p,li,td,pre'));const r=document.createRange();if(${offset===null}){r.selectNodeContents(block);r.collapse(false);}else{const t=document.createTreeWalker(block,NodeFilter.SHOW_TEXT).nextNode();r.setStart(t,${offset??0});}getSelection().removeAllRanges();getSelection().addRange(r);block.scrollIntoView({block:'center'});})()`).then(()=>pause(60));
 // Where the caret is: its block's text before it, and whether it is inside the scrolled-to view.
 const where=()=>js(`(()=>{const s=getSelection();if(!s.rangeCount||!rich.contains(s.anchorNode))return null;const n=s.anchorNode.nodeType===1?s.anchorNode:s.anchorNode.parentElement,block=n.closest('p,li,td,pre,h1,h2')||n,r=document.createRange();r.selectNodeContents(block);r.setEnd(s.anchorNode,s.anchorOffset);let box=s.getRangeAt(0).getBoundingClientRect();if(!box.height)box=block.getBoundingClientRect();let scroller=rich;while(scroller&&!(scroller.scrollHeight>scroller.clientHeight+1&&/auto|scroll/.test(getComputedStyle(scroller).overflowY)))scroller=scroller.parentElement;const view=(scroller||document.documentElement).getBoundingClientRect();return{block:block.textContent.slice(0,80),before:r.toString(),collapsed:s.isCollapsed,scrollTop:scroller?.scrollTop||0,visible:box.top>=view.top-1&&box.bottom<=view.bottom+1,focused:document.activeElement===rich}})()`);
 try{
  w.webContents.debugger.attach('1.3');await cdp('Emulation.setFocusEmulationEnabled',{enabled:true});
  await pause(1500);
  await part('undo caret',async()=>{
  const paragraphs=Array.from({length:60},(_,i)=>'Paragraph '+i+' holds ordinary words so the note runs long.');paragraphs[40]='Paragraph 40 Target words here.';
  await open('# Long note\n\n'+paragraphs.join('\n\n')+'\n','Paragraph 40 Target',null);
  await js(`(()=>{const p=[...rich.querySelectorAll('p')].find(b=>b.textContent.startsWith('Paragraph 40'));const t=document.createTreeWalker(p,NodeFilter.SHOW_TEXT).nextNode();const r=document.createRange();r.setStart(t,'Paragraph 40 Target'.length);getSelection().removeAllRanges();getSelection().addRange(r);})()`);await pause(60);
  const startText=await text();await type('Q');const typed=await text();check(typed.includes('Paragraph 40 TargetQ words'),'typing lands in the middle paragraph');
  await undo();await pause(100);let at=await where();report.afterUndo=at;check(await text()===startText,'undo restores the text');
  check(at&&at.focused&&at.collapsed&&at.block.startsWith('Paragraph 40')&&at.before==='Paragraph 40 Target','after undo the caret is where the typing was: '+JSON.stringify(at));
  check(at.scrollTop>0&&at.visible,'after undo the note stays scrolled to the change: '+JSON.stringify(at));
  await redo();await pause(100);at=await where();report.afterRedo=at;check(await text()===typed,'redo brings the typing back');
  check(at&&at.focused&&at.collapsed&&at.block.startsWith('Paragraph 40')&&at.before==='Paragraph 40 TargetQ','after redo the caret is after the restored text: '+JSON.stringify(at));
  check(at.scrollTop>0&&at.visible,'after redo the note stays scrolled to the change');
  await type('Z');check((await text()).includes('Paragraph 40 TargetQZ words'),'the next keystroke after redo lands at the change');
  });

  await part('typing groups',async()=>{
  const plain='Start.\n\nSecond paragraph.\n';
  await open(plain,'Start.');let s0=await text();await type('abcde');const s5=await text();check(s5.includes('Start.abcde'),'five characters typed');
  await undo();check(await text()===s0,'one undo removes all five typed characters: '+JSON.stringify(await text()));
  await redo();check(await text()===s5,'one redo brings back all five');await undo();check(await text()===s0,'and undo again returns to before the typing');
  // Words typed at the very end of a note (where the page view holds a trailing space back) still undo a word at a time.
  await open('Line one.\n','Line one.');s0=await text();await type('hello');const hello=await text();await type(' world');check((await text()).includes('Line one.hello world'),'two words typed at the end');
  await undo();check(await text()===hello,'at the end of a note undo removes the last word: '+JSON.stringify(await text()));await undo();check(await text()===s0,'and then the first word');
  // A pause longer than the group window starts a new step.
  await open(plain,'Start.');s0=await text();await type('ab');let s1=await text();await pause(1300);await type('cd');
  await undo();check(await text()===s1,'after a pause, undo removes only the later typing');await undo();check(await text()===s0,'and the next undo the earlier typing');
  // A space starts a new step.
  await open(plain,'Start.');s0=await text();await type('ab');s1=await text();await type(' cd');
  // The word after the space goes first; the space may be its own step or lead the next word, never part of the word before.
  await undo();const afterSpace=await text();check(afterSpace.includes('Start.ab')&&!/ab\s?c/.test(afterSpace),'a space starts a new undo step: '+JSON.stringify(afterSpace));
  if(afterSpace!==s1){await undo();check(await text()===s1,'the space undoes back to the word before it: '+JSON.stringify(await text()));}await undo();check(await text()===s0,'the word before the space is its own step');
  // Enter starts a new step and is one itself.
  await open(plain,'Start.');s0=await text();await type('ab');s1=await text();await press('Enter');const s2=await text();await type('cd');check(s2!==s1&&(await text())!==s2,'Enter and the typing after it change the note');
  await undo();check(await text()===s2,'typing after Enter is its own step');await undo();check(await text()===s1,'Enter is its own step');await undo();check(await text()===s0,'typing before Enter is its own step');
  // A paste starts a new step (pasted through the editor's own handler, the system clipboard untouched).
  await open(plain,'Start.');s0=await text();await type('ab');s1=await text();
  await js(`(()=>{const data=new DataTransfer();data.setData('text/plain','PASTED');const target=getSelection().anchorNode;(target.nodeType===1?target:target.parentElement).dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}));})()`);await pause(80);const sp=await text();check(sp.includes('abPASTED'),'the paste went in: '+JSON.stringify(sp));
  await type('cd');await undo();check(await text()===sp,'typing after a paste is its own step');await undo();check(await text()===s1,'the paste is its own step');await undo();check(await text()===s0,'typing before a paste is its own step');
  // Typing somewhere else starts a new step.
  await open(plain,'Start.');s0=await text();await type('ab');s1=await text();await caret('Second paragraph.');await type('cd');check((await text()).includes('Second paragraph.cd'),'typing in another paragraph');
  await undo();check(await text()===s1,'typing in another place is its own step');await undo();check(await text()===s0,'and the first place is undone separately');
  });

  await part('tab',async()=>{
  await open('First paragraph.\n\nSecond paragraph.\n','First paragraph.',5);const s0=await text();
  await press('Tab');check(await js('document.activeElement===rich'),'Tab in a paragraph keeps focus in the note');check(await text()===s0,'Tab in a paragraph leaves the text alone');
  await press('Tab',{shift:true});check(await js('document.activeElement===rich'),'Shift+Tab in a paragraph keeps focus in the note');check(await text()===s0,'Shift+Tab in a paragraph leaves the text alone');
  await type('X');check((await text()).includes('FirstX paragraph.'),'typing after Tab lands where the caret was');
  // In a quote Tab nests it one level (standard Markdown) and Shift+Tab lifts it back.
  await open('> Quoted line.\n','Quoted line.');await press('Tab');check(/^> ?> ?Quoted line\./m.test(await text())&&await js('document.activeElement===rich'),'Tab in a quote nests it: '+JSON.stringify(await text()));
  await press('Tab',{shift:true});check(/^> Quoted line\./m.test(await text())&&!/^> ?>/m.test(await text())&&await js('document.activeElement===rich'),'Shift+Tab in a nested quote lifts it back: '+JSON.stringify(await text()));
  // Lists, tables and code keep their own Tab.
  await open('- one\n- two\n','two');await press('Tab');check(await js(`!!rich.querySelector('ul ul, ol ol, ul ol, ol ul')&&document.activeElement===rich`),'Tab in a list item still nests it');
  await press('Tab',{shift:true});check(await js(`!rich.querySelector('ul ul, ol ol, ul ol, ol ul')&&document.activeElement===rich`),'Shift+Tab in a list item still lifts it');
  await open('| A | B |\n| --- | --- |\n| one | two |\n','one');await press('Tab');check(await js(`(()=>{const n=getSelection().anchorNode;return (n.nodeType===1?n:n.parentElement).closest('td,th')?.textContent==='two'&&document.activeElement===rich})()`),'Tab in a table still moves to the next cell');
  await open('```\ncode line\n```\n','code line',0);const code=await text();await press('Tab');check((await text())!==code&&(await text()).includes('    code line')&&await js('document.activeElement===rich'),'Tab in a code block still indents it');
  // Outside the note Tab still moves focus.
  const moved=await js(`(()=>{const b=document.getElementById('visual');b.focus();window.__tabFrom=document.activeElement;return document.activeElement===b})()`);if(moved){await press('Tab');check(await js('document.activeElement!==window.__tabFrom'),'Tab outside the note still moves focus');}
  });
  report.ok=!report.failures.length;if(!report.ok)report.error=report.failures.join('\n');
 }catch(error){report.ok=false;report.error=error.stack;try{fs.writeFileSync(path.join(root,'failed.png'),(await w.webContents.capturePage()).toPNG());}catch{}}
 try{w.webContents.debugger.detach();}catch{}
 fs.writeFileSync('test-results/editor-undo-tab-app.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
});});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main','main.cjs'));setTimeout(()=>app.exit(1),120000).unref();
