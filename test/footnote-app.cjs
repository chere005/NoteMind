// Run with Electron through test/hidden-runner.cjs footnote-app.
const {app,nativeTheme}=require('electron');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve('test-results/footnote-app-'+Date.now());
fs.mkdirSync(root,{recursive:true});
process.env.NOTEMIND_DATA=path.join(root,'data');
process.env.NOTEMIND_HOME=path.join(root,'home');
process.env.NOTEMIND_TEST_NO_PAD='1';
app.setPath('documents',root);
app.disableHardwareAcceleration();
const report={root,checks:[]};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function finish(error){
 nativeTheme.themeSource='system';
 report.ok=!error;if(error)report.error=error.stack;
 fs.writeFileSync('test-results/footnote-app.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));
 app.exit(error?1:0);
}
let started=false;
app.on('browser-window-created',(_,window)=>{
 if(started)return;
 started=true;
 const contents=window.webContents;
 contents.setBackgroundThrottling(false);
 contents.once('did-finish-load',async()=>{
 const js=code=>contents.executeJavaScript(code);
 const check=(ok,label)=>{if(!ok)throw Error(label);report.checks.push(label);};
 const edit=async text=>{
  await js('switchMode(false)');
  await js(`source.value=${JSON.stringify(text)};source.dispatchEvent(new Event('input'));void 0`);
 };
 try{
  window.setContentSize(1100,800);
  for(let n=0;n<100&&!await js('!!window.NoteMindNotes?.ready');n++)await pause(50);
  if(!await js('!!window.NoteMindNotes?.ready'))throw Error('The editor did not start.');
  const passage='The kiln reaches operating temperature after several hours.';
  const footnote='Check the indicated temperature.';
  const review='# Final review\n\n- [ ] One more pass\n\n==Highlighted==\n\n'+passage;
  const caret=`
   switchMode(true);
   const paragraph=[...rich.querySelectorAll('p')].find(item=>item.textContent===${JSON.stringify(passage)});
   rich.focus();
   getSelection().collapse(paragraph.firstChild,'The kiln'.length);`;
  const checkInlineFootnote=async label=>check(await js(`(()=>{
   const marker=rich.querySelector('sup.notemind-footnote-ref');
   return marker?.parentElement.textContent.replaceAll(String.fromCharCode(160),' ')===${JSON.stringify(passage.replace('The kiln','The kiln1'))}&&
    rich.querySelector('.notemind-footnotes li')?.textContent.includes(${JSON.stringify(footnote)});
  })()`),label);
  await edit(review);
  const inserted=await js(`(()=>{
   ${caret}
   const target=NoteMindNotes.captureInsertion();
   NoteMindNotes.insertMarkdownFor(target,${JSON.stringify('^['+footnote+']')},{inline:false});
   return currentText();
  })()`);
  const inLine=passage.replace('The kiln','The kiln^['+footnote+']');
  check(inserted.replaceAll(String.fromCharCode(160),' ').includes(inLine),'a footnote inserted as a block still goes into the sentence');
  // Before 3.5.0 that insertion cut the paragraph in three; notes written then keep the marker on a line of its own.
  const legacy=review.replace(passage,passage.replace('The kiln ','The kiln\n\n^['+footnote+']\n\n\u00a0'));
  await edit(legacy);await js('switchMode(true)');
  await checkInlineFootnote('opening the old rich insertion restores its footnote to the sentence');
  await edit(review);
  await js(`(async()=>{
   ${caret}
   $('insertMenu').click();
   const menuItem=()=>document.querySelector('[role="menu"] [data-menu-label="Footnote…"]');
   for(let frame=0;frame<180&&!menuItem();frame++)await new Promise(requestAnimationFrame);
   menuItem().click();
   await Promise.resolve();
   const dialog=document.querySelector('dialog[open]');
   dialog.querySelector('textarea').value=${JSON.stringify(footnote)};
   [...dialog.querySelectorAll('button')].find(item=>item.textContent==='Insert Footnote').click();
  })()`);
  await checkInlineFootnote('a footnote inserted through the toolbar stays within the original paragraph');
  await js('switchMode(false);switchMode(true)');
  check(await js(`currentText().replaceAll(String.fromCharCode(160),' ').includes(${JSON.stringify(inLine)})`),'the inline footnote survives a mode change');
  for(const theme of ['light','dark']){
   nativeTheme.themeSource=theme;await pause(250);
   fs.writeFileSync(path.join(root,'notes-footnote-'+theme+'.png'),(await contents.capturePage()).toPNG());
  }
  finish();
 }catch(error){finish(error);}
 });
});
require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main', 'main.cjs'));
setTimeout(()=>finish(Error('Footnote check timed out.')),30000).unref();
