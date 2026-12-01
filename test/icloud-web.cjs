// Sync with iCloud, end to end in the app with no iCloud Drive (as on a PC without iCloud for Windows): File > Sync with iCloud…
// is there, opens the sign-in window, signing in sends the Notepads in the NoteMind folder to iCloud as sync records the web reader
// also reads, a Notepad saved later follows, the sidebar marks it, and signing out stops it. Apple's CloudKit JS is replaced by a
// stand-in served at its own address in the window's session, so nothing reaches Apple or a real iCloud.
// Run: node_modules/.bin/electron test/hidden-runner.cjs icloud-web
const {app,Menu,BrowserWindow,session}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve('test-results/icloud-web-'+Date.now()),home=path.join(root,'home'),data=path.join(root,'data');
for(const dir of [home,data])fs.mkdirSync(dir,{recursive:true});
process.env.NOTEMIND_DATA=data;process.env.NOTEMIND_HOME=home;delete process.env.NOTEMIND_ICLOUD_DIR;
if(process.platform==='darwin')app.setActivationPolicy('accessory');
app.disableHardwareAcceleration();for(const flag of ['disable-renderer-backgrounding','disable-background-timer-throttling','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
fs.writeFileSync(path.join(home,'Cooking.md'),'# Cooking\n\nflour, salt\n');
const uploadURL='https://cvws.icloud-content.com/notemind-fixture';
const originalFetch=globalThis.fetch;
globalThis.fetch=(url,options)=>url===uploadURL
 ? Promise.resolve(Response.json({singleFile:{receipt:'test-asset',size:options.body.byteLength,firstByte:options.body[0]}}))
 : originalFetch(url,options);

// The stand-in for CloudKit JS: the calls src/icloud-web-page.js makes, keeping records (with change tags) in the page.
const FAKE=`(function(){
 const records={},signIns=[],signOuts=[];let who=null,fetchAsset=null,n=0;
 window.__fake={records,signIn(){who={userRecordName:'_test-user'};signIns.splice(0).forEach(r=>r(who));},signOut(){who=null;signOuts.splice(0).forEach(r=>r());}};
 const read=async value=>{
  if(Array.isArray(value))return Promise.all(value.map(read));
  if(!(value instanceof Blob))return value;
  const response=await fetchAsset(${JSON.stringify(uploadURL)},{method:'POST',body:value});
  const asset=(await response.json()).singleFile;
  return {name:value.name,size:asset.size,firstByte:asset.firstByte};
 };
 const denied={hasErrors:true,errors:[{ckErrorCode:'AUTHENTICATION_REQUIRED'}],records:[]};
 window.CloudKit={
  configure(config){const c=config.containers[0];fetchAsset=config.services.fetch;window.__fake.config={container:c.containerIdentifier,environment:c.environment,persist:c.apiTokenAuth.persist};},
  getDefaultContainer(){return {
   setUpAuth:async()=>who,
   whenUserSignsIn:()=>new Promise(r=>signIns.push(r)),
   whenUserSignsOut:()=>new Promise(r=>signOuts.push(r)),
   signOut:()=>window.__fake.signOut(),
   privateCloudDatabase:{
    async fetchRecords(names){
     if(!who)return denied;
     const found=[],errors=[];
     for(const name of names){const r=records[name];if(r)found.push({recordName:name,recordChangeTag:r.tag,fields:Object.fromEntries(Object.entries(r.fields).map(([k,v])=>[k,{value:v}]))});else errors.push({ckErrorCode:'NOT_FOUND',recordName:name});}
     return {records:found,errors,hasErrors:errors.length>0};
    },
    newRecordsBatch(){const ops=[];const add=mode=>r=>ops.push([mode,r]);return {create:add('create'),replace:add('replace'),forceReplace:add('forceReplace'),forceDelete:add('forceDelete'),async commit(){
     if(!who)return denied;
     const saved=[];
     for(const [mode,r] of ops){
      if(mode==='forceDelete'){delete records[r.recordName];continue;}
      const there=records[r.recordName];
      if(mode==='create'&&there)return {hasErrors:true,errors:[{ckErrorCode:'CONFLICT'}]};
      if(mode==='replace'&&(!there||there.tag!==r.recordChangeTag))return {hasErrors:true,errors:[{ckErrorCode:'CONFLICT'}]};
      const fields={};for(const [k,v] of Object.entries(r.fields))fields[k]=await read(v.value);
      const tag='t'+(++n);records[r.recordName]={recordType:r.recordType,fields,tag};saved.push({recordChangeTag:tag});
     }
     return {hasErrors:false,errors:[],records:saved};}};},
   },
  };}
 };
})();`;
app.whenReady().then(()=>session.fromPartition('persist:notemind-icloud-web').protocol.handle('https',request=>request.url==='https://cdn.apple-cloudkit.com/ck/2/cloudkit.js'?new Response(FAKE,{headers:{'content-type':'text/javascript'}}):new Response('',{status:404})));

const report={root,checks:[]},pause=ms=>new Promise(r=>setTimeout(r,ms));let tested=false;
const waitFor=async(test,ms)=>{const end=Date.now()+ms;while(Date.now()<end){if(await test())return true;await pause(250);}return false;};
app.on('browser-window-created',(_,w)=>{w.setFocusable(false);w.webContents.setBackgroundThrottling(false);if(tested)return;tested=true;w.webContents.once('did-finish-load',async()=>{
 const js=(fn,...args)=>w.webContents.executeJavaScript('('+fn.toString()+')('+args.map(x=>JSON.stringify(x)).join(',')+')');
 const check=(ok,name)=>{if(!ok)throw Error(name);report.checks.push(name);};
 try{
  await pause(1000);
  const items=()=>Menu.getApplicationMenu().items.find(i=>i.label==='File').submenu.items;
  const item=()=>items().find(i=>i.label==='Sync with iCloud…');
  check(item()&&item().visible,'File > Sync with iCloud… is there without iCloud Drive');
  check(!items().find(i=>i.id==='icloud-copy')?.visible,'The iCloud Drive copy is not offered without iCloud Drive');
  item().click();
  let web=null;
  check(await waitFor(()=>(web=BrowserWindow.getAllWindows().find(x=>x.getTitle()==='Sync with iCloud'))&&web.isVisible(),10000),'It opens the Sync with iCloud window');
  const page=(fn,...args)=>web.webContents.executeJavaScript('('+fn.toString()+')('+args.map(x=>JSON.stringify(x)).join(',')+')');
  check(await waitFor(()=>page(()=>document.getElementById('notemind-web-status').textContent.startsWith('Sign in with your Apple ID')),10000),'Signed out, it asks for an Apple ID sign-in');
  check(await page(()=>location.origin)==='https://seancheren.com','The page has the seancheren.com origin the CloudKit token allows');
  check(JSON.stringify(await page(()=>window.__fake.config))===JSON.stringify({container:'iCloud.com.seancheren.acctmind',environment:'development',persist:true}),'It uses the reader\'s container');
  check(!fs.existsSync(path.join(data,'icloud-sync-state.json')),'Nothing is synced before signing in');
  await page(()=>window.__fake.signIn());
  const record=name=>page(n=>window.__fake.records[n]||null,name);
  check(await waitFor(async()=>!!(await record('notemind-sync')),30000),'Signing in syncs the NoteMind folder with iCloud');
  const list=JSON.parse((await record('notemind-sync')).fields.files).files;
  const cooking=list.find(entry=>entry.name==='Cooking.md');
  check(cooking,'The sync list names the Notepad');
  const saved=await record(cooking.record);
  check(saved.recordType==='NoteMindFile'&&saved.fields.path==='Cooking.md'&&saved.fields.text.includes('flour, salt'),'Its record is 1.6.0\'s NoteMindFile, with the path and text the reader lists');
  check(saved.fields.file.size===fs.statSync(path.join(home,'Cooking.md')).size,'The record carries the file itself');
  check(JSON.parse(saved.fields.meta).sync.id===cooking.id,'The sync facts ride in its meta');
  check(JSON.parse((await record('notemind-index')).fields.files).files.some(entry=>entry[0]==='Cooking.md'),'The web reader\'s list names it');
  check(await waitFor(()=>page(()=>/^Signed in\. 1 Notepad in sync/.test(document.getElementById('notemind-web-status').textContent)),10000),'The window says how many Notepads are in sync');
  const file=path.join(home,'Week.md');
  await js(f=>window.notemind.save({text:'# Week\n\nThe plan.\n',assets:{},meta:{},title:'Week',path:f},false),file);
  check(await waitFor(async()=>{const entry=JSON.parse((await record('notemind-sync')).fields.files).files.find(e=>e.name==='Week.md');return !!entry&&(await record(entry.record)).fields.text.includes('The plan.');},60000),'A Notepad saved later follows');
  await js(f=>window.dispatchEvent(new CustomEvent('notemind-keep-file',{detail:f})),file);
  const indicator=f=>js(value=>[...document.querySelectorAll('.note-row')].find(row=>row.dataset.path===value)?.querySelector('.note-sync')?.dataset.state,f);
  check(await waitFor(async()=>await indicator(file)==='synced',10000),'The sidebar marks it in sync');
  web.close();
  check(!web.isDestroyed()&&!web.isVisible(),'Closing the window hides it; syncing goes on');
  await page(()=>window.__fake.signOut());
  check(await waitFor(()=>JSON.parse(fs.readFileSync(path.join(data,'icloud-sync-state.json'),'utf8')).current===null,10000),'Signing out stops it (what was agreed is kept for signing back in)');
  check(fs.readFileSync(file,'utf8').includes('The plan.')&&fs.existsSync(path.join(home,'Cooking.md')),'Signing out leaves the Notepads here as they are');
  report.ok=true;
 }catch(error){report.ok=false;report.error=error.stack;report.log=fs.existsSync(path.join(data,'icloud-copy.log'))?fs.readFileSync(path.join(data,'icloud-copy.log'),'utf8'):null;}
 fs.writeFileSync('test-results/icloud-web.json',JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));app.exit(report.ok?0:1);
});});require(path.join(process.env.NOTEMIND_TEST_APP||path.resolve('src'),'main.cjs'));setTimeout(()=>app.exit(1),150000).unref();
