const {app,nativeTheme}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/paper-cleanup-'+Date.now());fs.mkdirSync(root,{recursive:true});process.env.NOTEMIND_DATA=root;app.setPath('documents',root);app.disableHardwareAcceleration();for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
const report={root,checks:[]},pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));let tested=false;
app.on('browser-window-created',(_,win)=>{win.webContents.setBackgroundThrottling(false);win.webContents.on('console-message',(_event,level,message)=>{if(level===3)(report.consoleErrors||= []).push(message)});win.webContents.once('did-finish-load',async()=>{if(tested)return;tested=true;const js=source=>win.webContents.executeJavaScript(source),check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name)},wait=async expression=>{const end=Date.now()+25000;while(Date.now()<end){if(await js(expression))return;await pause(50)}throw Error('Timed out waiting for '+expression)},screenshot=async name=>fs.writeFileSync(path.join(root,name+'.png'),(await win.webContents.capturePage()).toPNG());
 try{
  await wait('window.NoteMindNotes?.ready && window.NoteMindPaperCleanup && window.NoteMindTabletPaper');
  const fixture=await js(`(()=>{
   const canvas=document.createElement('canvas');canvas.width=180;canvas.height=120;const ctx=canvas.getContext('2d'),image=ctx.createImageData(canvas.width,canvas.height);
   for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){const at=(y*canvas.width+x)*4,base=229+Math.floor(x/60)+Math.floor(y/40);image.data[at]=Math.min(255,base+12);image.data[at+1]=Math.min(255,base+5);image.data[at+2]=base-10;image.data[at+3]=255;}
   const darken=(x,y,amount)=>{const at=(y*canvas.width+x)*4;for(let c=0;c<3;c++)image.data[at+c]=Math.max(0,image.data[at+c]-amount)};
   for(let y=24;y<86;y++)for(let x=32;x<36;x++)darken(x,y,105);
   for(let y=24;y<86;y++)for(let x=55;x<58;x++)darken(x,y,43);
   for(let y=27;y<83;y++)for(let x=132;x<135;x++)darken(x,y,18);
   darken(96,17,210);ctx.putImageData(image,0,0);return canvas.toDataURL('image/png').split(',')[1];
  })()`);
  await js(`(()=>{const rich=document.getElementById('rich');rich.focus();const range=document.createRange();range.selectNodeContents(rich);range.collapse(false);const selection=getSelection();selection.removeAllRanges();selection.addRange(range);const target=window.NoteMindNotes.captureInsertion();window.NoteMindNotes.insertAssetFor(target,'assets/cleanup-fixture.png',${JSON.stringify(fixture)});})()`);
  await wait(`document.querySelector('#rich img[data-asset="assets/cleanup-fixture.png"]')`);
  check(await js('window.NoteMindTabletPaper.colours.map(item=>item.value).join(",")==="white,cream,dark"'),'the cleanup choices match all three Tablet paper colours');
  nativeTheme.themeSource='light';await pause(250);
  report.context=await js(`(()=>{const img=document.querySelector('#rich img[data-asset="assets/cleanup-fixture.png"]'),event=new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:180,clientY:90});return{prevented:img?.dispatchEvent(event)===false||event.defaultPrevented}})()`);await pause(80);
  await screenshot('context-light');
  check(report.context.prevented&&await js(`[...document.querySelectorAll('button')].some(button=>button.textContent==='Clean up paper for Tablet…')`),'image right-click offers paper cleanup for Tablet');
  await js(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Clean up paper for Tablet…')?.click()`);await pause(80);
  check(await js(`[...document.querySelectorAll('button')].filter(button=>['White paper','Cream paper','Dark paper'].includes(button.textContent)).map(button=>button.textContent).join('|')==='White paper|Cream paper|Dark paper'`),'cleanup offers White, Cream and Dark paper');
  await screenshot('paper-choices-light');
  await js(`document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}))`);await pause(50);
  await js(`(()=>{const img=document.querySelector('#rich img[data-asset="assets/cleanup-fixture.png"]');img.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:180,clientY:90}));})()`);await pause(40);
  await js(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Clean up paper for Tablet…')?.click()`);await pause(40);
  nativeTheme.themeSource='dark';await pause(250);await screenshot('paper-choices-dark');
  check(await js(`(()=>{const button=[...document.querySelectorAll('button')].find(item=>item.textContent==='Dark paper');return !!button&&getComputedStyle(button).display!=='none'&&getComputedStyle(button).color!==getComputedStyle(button).backgroundColor})()`),'paper choices remain visible in dark theme');
  const before=await js(`document.querySelectorAll('.sheet-tab').length`),original=await js(`activeTab.doc.assets['assets/cleanup-fixture.png']`);
  await js(`[...document.querySelectorAll('button')].find(button=>button.textContent==='Dark paper').click()`);
  await wait(`document.querySelector('[data-tablet="surface"]')?.dataset.paperColour==='dark' && document.querySelectorAll('.sheet-tab').length>${before}`);
  check(await js(`document.querySelectorAll('.sheet-tab').length>${before}`),'cleanup creates a new Tablet page');
  check(await js(`document.querySelector('[data-tablet="surface"]')?.dataset.paperColour==='dark'`),'the selected Dark paper colour reaches Tablet');
  check(await js(`activeTab.doc.assets['assets/cleanup-fixture.png']===${JSON.stringify(original)}`),'opening the cleaned image leaves the original picture unchanged');
  nativeTheme.themeSource='light';await pause(200);await screenshot('tablet-light');nativeTheme.themeSource='dark';await pause(200);await screenshot('tablet-dark');
  report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;}
 fs.writeFileSync('test-results/paper-cleanup.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
});});
require(path.resolve(process.env.NOTEMIND_TEST_APP||'src','main', 'main.cjs'));setTimeout(()=>app.exit(1),45000).unref();
