// Hidden app check for saved Notepad duplication and Recently Deleted actions.
const {app,nativeTheme,shell}=require('electron');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const format=require('../src/archive/notepad-format.cjs'),{decodeAny}=require('./nm-test-helpers.cjs');

const results=path.resolve('test-results');
fs.mkdirSync(results,{recursive:true});
const root=fs.realpathSync(fs.mkdtempSync(path.join(results,'recently-deleted-')));
const folder=path.join(root,'Notepads'),bin=path.join(root,'Bin');
const original=path.join(folder,'Research.nm'),copy=path.join(folder,'Research copy.nm'),next=path.join(folder,'Research copy 2.nm');
const longName='Trip notes and field observations from the afternoon walk along the old harbor and across the headland toward the lighthouse';
const longFile=path.join(folder,longName+'.nm'),other=path.join(folder,'Notes to keep in Recently Deleted.nm');
const assetName='assets/chart.svg',asset=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><circle cx="5" cy="5" r="4"/></svg>').toString('base64');
const earlier='# Research\n\nOriginal writing and an embedded chart.\n\n![Chart]('+assetName+')';
const revision='The second copy must carry these later edits.';
const report={ok:false,root,checks:[],pictures:[]};
const pause=require('./helpers/app-pause.cjs');
let trashCount=0,started=false;

for(const dir of [folder,bin,path.join(root,'workspaces')])fs.mkdirSync(dir,{recursive:true});
fs.writeFileSync(original,format.encode({id:'research-original',text:earlier,assets:{[assetName]:asset}}));
fs.writeFileSync(longFile,format.encode({id:'long-deleted-note',text:'# '+longName,assets:{}}));
fs.writeFileSync(other,format.encode({id:'other-deleted-note',text:'# Still recoverable',assets:{}}));
fs.writeFileSync(path.join(root,'workspaces','index.json'),JSON.stringify([{id:'default',name:'Default Workspace',folders:[folder],files:[]}]));
fs.writeFileSync(path.join(root,'updates.json'),JSON.stringify({automatic:false}));
process.env.NOTEMIND_DATA=root;
process.env.NOTEMIND_HOME=root;
process.env.NOTEMIND_WORKSPACES=path.join(root,'workspaces');
delete process.env.NOTEMIND_UPDATE_API;
app.setPath('documents',root);
app.disableHardwareAcceleration();
for(const flag of ['disable-background-networking','disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
shell.trashItem=async file=>fs.renameSync(file,path.join(bin,String(++trashCount)));

app.on('browser-window-created',(_,win)=>{
 if(started)return;
 started=true;
 win.webContents.setBackgroundThrottling(false);
 win.webContents.once('did-finish-load',async()=>{
  const js=(fn,...args)=>win.webContents.executeJavaScript('('+fn.toString()+')('+args.map(value=>JSON.stringify(value)).join(',')+')');
  const check=(condition,label)=>{assert.ok(condition,label);report.checks.push(label);};
  const wait=async(read,label)=>{
   for(let attempt=0;attempt<1200;attempt++){
    const result=await read();
    if(result)return result;
    await pause(50);
   }
   throw Error('Timed out waiting for '+label);
  };
  const hasRow=file=>js(file=>[...document.querySelectorAll('#sidebarTree [data-path]')].some(row=>row.dataset.path===file),file);
  const deleted=()=>js(()=>window.notemind.notes.deleted());
  const active=()=>js(()=>({id:doc.id,path:doc.path}));
  const choose=async label=>{
   await wait(()=>js(label=>[...document.querySelectorAll('.float-menu [data-menu-label]')].some(button=>button.dataset.menuLabel===label&&!button.disabled),label),label);
   await js(label=>[...document.querySelectorAll('.float-menu [data-menu-label]')].find(button=>button.dataset.menuLabel===label&&!button.disabled).click(),label);
  };
  const rowAction=async(target,label)=>{
   await js(target=>{
    const row=[...document.querySelectorAll('#sidebarTree .tree-row')].find(row=>target.path?row.dataset.path===target.path:row.dataset.noteId===target.id);
    if(!row)throw Error('Missing sidebar Notepad');
    row.querySelector('.row-more').click();
   },target);
   await choose(label);
  };
  const dialogRows=()=>js(()=>[...document.querySelectorAll('dialog.recently-deleted[open] .notes-record')].map(row=>row.querySelector('strong')?.textContent));
  const openDeleted=async count=>{
   await js(()=>document.querySelector('[data-bar=sidebar-menu]').click());
   await choose('Recently Deleted…');
   await wait(async()=>await js(()=>!!document.querySelector('dialog.recently-deleted[open]'))&&(await dialogRows()).length===count,'Recently Deleted rows');
   if(!count)await wait(()=>js(()=>document.querySelector('dialog.recently-deleted[open] .notes-records')?.textContent.trim()==='No deleted items.'),'empty recovery list');
  };
  const preview=()=>js(()=>{
   const dialog=document.querySelector('dialog.recently-deleted[open]');
   const box=node=>{const {left,right,top,bottom,width,height}=node.getBoundingClientRect();return{left,right,top,bottom,width,height};};
   const controls=[...dialog.querySelectorAll('.notes-record button,.dialog-actions button')].map(button=>box(button));
   return {dialog:box(dialog),controls,viewport:{width:innerWidth,height:innerHeight}};
  });
  const prepareConfirmation=async answer=>js(answer=>{
   window.recentlyDeletedAnswers.push(answer);
   return window.recentlyDeletedConfirmations.length;
  },answer);
  const confirmation=async (previous,description)=>{
   const prompts=await wait(async()=>{
    const messages=await js(()=>window.recentlyDeletedConfirmations);
    return messages.length>previous&&messages;
   },description+' confirmation');
   assert.equal(prompts.length,previous+1);
   return prompts.at(-1);
  };
  const clearRow=name=>js(name=>{
   const row=[...document.querySelectorAll('dialog.recently-deleted[open] .notes-record')].find(row=>row.querySelector('strong')?.textContent===name);
   if(!row)throw Error('Missing Recently Deleted row');
   const button=row.querySelector('[data-clear-deleted]');
   if(!button||button.disabled||button.textContent.trim()!=='Clear')throw Error('Missing row Clear action');
   button.click();
  },name);
  const clearAll=()=>js(()=>{
   const button=document.querySelector('dialog.recently-deleted[open] [data-clear-deleted-all]');
   if(!button||button.disabled||!/^Clear Recently Deleted/.test(button.textContent.trim()))throw Error('Missing Clear Recently Deleted action');
   button.click();
  });

  try{
   await wait(()=>js(()=>window.NoteMindNotes?.ready&&!!document.querySelector('[data-bar=sidebar-menu]')),'app startup');
   await js(()=>{
    if(document.getElementById('sidebar').hidden)document.getElementById('sidebarToggle').click();
    window.recentlyDeletedAnswers=[];
    window.recentlyDeletedConfirmations=[];
    window.recentlyDeletedAlerts=[];
    window.confirm=message=>{
     window.recentlyDeletedConfirmations.push(message);
     return window.recentlyDeletedAnswers.shift()===true;
    };
    window.alert=message=>window.recentlyDeletedAlerts.push(message);
   });
   await wait(()=>hasRow(original),'original file in sidebar');

   await rowAction({path:original},'Duplicate');
   await wait(async()=>fs.existsSync(copy)&&await hasRow(copy)&&(await active()).path===copy,'first duplicate');
   const first=await decodeAny(fs.readFileSync(copy));
   check(first.id&&first.id!=='research-original'&&first.text===earlier&&first.assets[assetName]===asset,
    'the first duplicate contains the original writing and embedded asset under a new identity');

   let prior=await prepareConfirmation(false);
   await rowAction({path:copy},'Move to Trash…');
   await confirmation(prior,'cancelled Trash');
   check(fs.existsSync(copy)&&(await deleted()).length===0,'cancelling Trash leaves the duplicate intact');
   prior=await prepareConfirmation(true);
   await rowAction({path:copy},'Move to Trash…');
   await confirmation(prior,'confirmed Trash');
   const trashed=await wait(async()=>(await deleted()).find(item=>item.path===copy),'trashed duplicate');
   await wait(async()=>!fs.existsSync(copy)&&!await hasRow(copy),'trash removes the path and sidebar row');
   await openDeleted(1);
   check((await dialogRows()).includes(trashed.name),'the first duplicate appears in Recently Deleted');
   await js(()=>document.querySelector('dialog.recently-deleted[open]').close());

   await rowAction({path:original},'Open');
   await wait(async()=>(await active()).path===original,'source Notepad opens');
   await js(async revision=>{
    switchMode(false);
    source.value+='\n\n'+revision;
    source.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText'}));
    await window.NoteMindNotes.saveActive();
   },revision);
   const updatedSource=await decodeAny(fs.readFileSync(original));
   check(updatedSource.text.includes(revision),'the source edit is saved before the second duplication');

   await rowAction({path:original},'Duplicate');
   await wait(async()=>fs.existsSync(next)&&await hasRow(next)&&(await active()).path===next,'second duplicate opens');
   const second=await decodeAny(fs.readFileSync(next)),selected=await active();
   check(second.id&&second.id!==first.id&&second.id!==updatedSource.id&&selected.id===second.id,
    'the second duplicate passes by the name of the one in Recently Deleted and opens under its fresh file identity');
   check(second.text===updatedSource.text&&second.assets[assetName]===asset,
    'the second duplicate contains the current source and embedded asset');
   check(!fs.existsSync(copy)&&(await deleted()).some(item=>item.id===trashed.id&&item.path===copy),'the first duplicate stays in Recently Deleted');
   check((await js(()=>window.notemind.notes.list({}))).filter(item=>item.path===next||item.path===copy).map(item=>item.id).join()===second.id,
    'only the live duplicate appears in the library');
   await openDeleted(1);
   prior=await prepareConfirmation(true);
   await clearRow(trashed.name);
   await confirmation(prior,'first duplicate Clear');
   await wait(async()=>!(await deleted()).length,'first duplicate cleared');
   await js(()=>document.querySelector('dialog.recently-deleted[open]').close());

   for(const file of [longFile,other]){
    await wait(()=>hasRow(file),'saved Notepad available for Trash');
    prior=await prepareConfirmation(true);
    await rowAction({path:file},'Move to Trash…');
    await confirmation(prior,'saved Notepad Trash');
    await wait(async()=>!fs.existsSync(file)&&(await deleted()).some(item=>item.path===file),'saved Notepad reaches Recently Deleted');
   }
   const draft=await js(async()=>{
    addTab({path:null,text:'# Draft to keep until bulk clearing\n\nUnsaved fixture.',assets:{}});
    await window.NoteMindNotes.flush();
    return doc.id;
   });
   await wait(()=>js(id=>!!document.querySelector('#sidebarTree [data-note-id="'+id+'"]'),draft),'draft appears in sidebar');
   prior=await prepareConfirmation(true);
   await rowAction({id:draft},'Delete Draft…');
   await confirmation(prior,'draft deletion');
   await wait(async()=>(await deleted()).some(item=>item.kind==='draft'),'draft reaches Recently Deleted');

   await openDeleted(3);
   check((await dialogRows()).includes(path.basename(longFile)),'the full long filename is present in Recently Deleted');
   win.setContentSize(820,640);
   await wait(()=>js(()=>innerWidth<=840),'compact application width');
   for(const theme of ['light','dark']){
    nativeTheme.themeSource=theme;
    await wait(()=>js(theme=>matchMedia('(prefers-color-scheme: '+theme+')').matches,theme),theme+' appearance');
    await pause(100);
    const layout=await preview(),{dialog,controls,viewport}=layout;
    check(dialog.left>=0&&dialog.right<=viewport.width+1&&dialog.top>=0&&dialog.bottom<=viewport.height+1&&
     controls.length>=8&&controls.every(button=>button.width>0&&button.height>0&&button.left>=dialog.left&&button.right<=dialog.right+1&&button.top>=dialog.top&&button.bottom<=dialog.bottom+1),
     theme+' Recently Deleted layout keeps all row actions within the dialog at a compact width');
    const picture=path.join(root,'recently-deleted-'+theme+'.png');
    fs.writeFileSync(picture,(await win.webContents.capturePage()).toPNG());
    report.pictures.push(picture);
   }
   nativeTheme.themeSource='system';

   const before=await deleted(),beforeNames=await dialogRows();
   prior=await prepareConfirmation(false);
   await clearRow(path.basename(longFile));
   assert.match(await confirmation(prior,'cancelled per-item Clear'),/permanently removes its recovery copy/i);
   check((await dialogRows()).length===3&&JSON.stringify(await deleted())===JSON.stringify(before),
    'cancelling row Clear leaves every deleted entry recoverable');
   prior=await prepareConfirmation(true);
   await clearRow(path.basename(longFile));
   await confirmation(prior,'confirmed per-item Clear');
   await wait(async()=>(await dialogRows()).length===2&&(await deleted()).length===2,'only one row cleared');
   const retained=await deleted(),remainingNames=await dialogRows();
   assert.deepEqual(remainingNames,beforeNames.filter(name=>name!==path.basename(longFile)));
   check(retained.some(item=>item.path===other)&&retained.some(item=>item.kind==='draft')&&!retained.some(item=>item.path===longFile),
    'row Clear removes only the chosen note and leaves the other file and draft');

   prior=await prepareConfirmation(false);
   await clearAll();
   assert.match(await confirmation(prior,'cancelled bulk Clear'),/permanently removes all recovery copies/i);
   check((await dialogRows()).length===2&&JSON.stringify(await deleted())===JSON.stringify(retained),
    'cancelling Clear Recently Deleted leaves all the remaining entries');
   prior=await prepareConfirmation(true);
   await clearAll();
   await confirmation(prior,'confirmed bulk Clear');
   await wait(async()=>(await deleted()).length===0&&await js(()=>{
    const dialog=document.querySelector('dialog.recently-deleted[open]');
    return dialog?.querySelector('.notes-records').textContent.trim()==='No deleted items.'&&dialog.querySelector('[data-clear-deleted-all]').disabled;
   }),'empty Recently Deleted dialog');
   check(fs.readdirSync(bin).length===3&&(await decodeAny(fs.readFileSync(next))).id===second.id&&fs.existsSync(original),
    'bulk Clear empties Recently Deleted without touching live Notepads or the OS Trash');
   await js(()=>document.querySelector('dialog.recently-deleted[open]').close());
   await openDeleted(0);
   check(await js(()=>document.querySelector('dialog.recently-deleted[open] [data-clear-deleted-all]').disabled),
    'Recently Deleted remains empty when reopened');
   check((await js(()=>window.recentlyDeletedAlerts)).length===0,'the app reports no unexpected alerts');
   report.ok=true;
  }catch(error){
   report.error=error.stack;
   report.state=await js(()=>({status:document.getElementById('status')?.textContent,alerts:window.recentlyDeletedAlerts,
    dialog:document.querySelector('dialog[open]')?.innerText,confirms:window.recentlyDeletedConfirmations})).catch(()=>null);
  }finally{
   nativeTheme.themeSource='system';
   fs.writeFileSync(path.join(results,'recently-deleted.json'),JSON.stringify(report,null,2));
   app.exit(report.ok?0:1);
  }
 });
});

// No reading of the picture's text: a hard exit while its models load aborts the whole process.
require(path.resolve(process.env.NOTEMIND_TEST_APP||'src','ocr','index-images.cjs')).createIndexer=()=>Object.assign(async()=>({count:0,errors:[]}),{activity(){},foreground:async run=>run(),dispose:async()=>{}});
require(path.resolve(process.env.NOTEMIND_TEST_APP||'src','main', 'main.cjs'));
setTimeout(()=>app.exit(1),600000).unref();
