'use strict';
// The Sync with iCloud window's pieces (src/icloud-web.cjs, src/icloud-web-bridge.cjs, src/icloud-web-page.js): the CloudKit
// settings, the sign-in page, asset uploads and downloads only to Apple's hosts, the bridge's CloudKit calls, and the page's own
// handling of CloudKit JS (run here against a stand-in), so a conflict reaches the sync as a conflict and a missing record type as
// what it is. The sync itself is tested in icloud-sync.test.cjs and icloud-sync-host.test.cjs.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {CLOUD,FILE_TYPE,INDEX_TYPE,INDEX_NAME,recordName,legacyRecords}=require('../src/icloud-web.cjs');
const {pageHTML,isApple,uploadAsset,downloadAsset,cloudFromBridge}=require('../src/icloud-web-bridge.cjs');
const {isSchemaError,LEGACY_INDEX,FILE_TYPE:SYNC_FILE_TYPE,INDEX_TYPE:SYNC_INDEX_TYPE}=require('../src/icloud-sync.cjs');

test('the reader\'s container and the web token are the ones CloudKit allows for seancheren.com; sync uses 1.6.0\'s record types',()=>{
 assert.equal(CLOUD.container,'iCloud.com.seancheren.acctmind');
 assert.equal(CLOUD.environment,'development');
 assert.match(CLOUD.apiToken,/^[0-9a-f]{64}$/);
 assert.equal(new URL(CLOUD.page).origin,'https://seancheren.com');
 assert.equal(CLOUD.site,'https://seancheren.com');
 assert.deepEqual([FILE_TYPE,INDEX_TYPE,INDEX_NAME],[SYNC_FILE_TYPE,SYNC_INDEX_TYPE,LEGACY_INDEX]);
 assert.match(recordName('Drafts/Old.nm'),/^nmf-[0-9a-f]{40}$/);
});

test('1.6.0\'s state file gives the Apple ID it published with and the records it published; anything else gives nothing',t=>{
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'notemind-legacy-'));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=path.join(dir,'icloud-web-state.json');
 fs.writeFileSync(file,JSON.stringify({appleId:'_apple-a',records:{'A.md':{name:recordName('A.md')},'bad':{name:'nope'}}}));
 assert.deepEqual(legacyRecords(file),{appleId:'_apple-a',names:[recordName('A.md')]});
 fs.writeFileSync(file,'{');
 assert.deepEqual(legacyRecords(file),{appleId:null,names:[]});
 assert.deepEqual(legacyRecords(path.join(dir,'none.json')),{appleId:null,names:[]});
});

test('asset upload sends raw bytes to the Apple HTTPS endpoint and refuses redirects and foreign hosts',async()=>{
 const bytes=Buffer.from([0,255,1]),asset={receipt:'asset-receipt',size:bytes.length},address='https://cvws.icloud-content.com/upload';
 let calls=0;
 const send=async(url,options)=>{calls++;assert.equal(url,address);assert.equal(options.method,'POST');assert.equal(options.redirect,'error');assert.equal(options.body,bytes);return Response.json({singleFile:asset});};
 assert.deepEqual(await uploadAsset(address,bytes,{send}),{singleFile:asset});
 for(const foreign of ['http://cvws.icloud-content.com/upload','https://cvws.icloud-content.com.example/upload','https://cvws.icloud-content.com:9000/upload','https://private@cvws.icloud-content.com/upload']){
  await assert.rejects(uploadAsset(foreign,bytes,{send}),/unexpected file upload host/);
 }
 assert.equal(calls,1);
});

test('an asset download comes only from Apple\'s content hosts over HTTPS, without credentials or redirects',async()=>{
 let calls=0;
 const send=async(url,options)=>{calls++;assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');return new Response(new Uint8Array([1,2,3]));};
 assert.deepEqual([...await downloadAsset('https://cvws.icloud-content.com/B/abc/file',{send})],[1,2,3]);
 for(const foreign of ['http://cvws.icloud-content.com/x','https://cvws.icloud-content.com.example/x','https://evil.example/x','https://cvws.icloud-content.com:444/x']){
  await assert.rejects(downloadAsset(foreign,{send}),/unexpected download host/);
 }
 assert.equal(calls,1);
});

test('the bridge carries the sync\'s reads and writes: records by name, tags back, conflicts as conflicts, downloads within the size, and never for another Apple ID',async()=>{
 const calls=[];
 const bridge={
  appleId:async()=>'_apple-a',
  remove:async(names,id)=>calls.push(['remove',names,id]),
  call:async(op,payload,record)=>{
   calls.push([op,payload.mode??null,payload.tag??null,record?.recordName??null]);
   if(op==='fetch')return {records:[{name:'nmf-a',tag:'t1',fields:{path:'A.md'},assets:{file:['https://x.icloud-content.com/1']}}]};
   if(payload.tag==='stale')throw Object.assign(Error('CONFLICT: changed'),{code:'CONFLICT',conflict:true});
   return {tag:'t2'};
  },
 };
 const cloud=cloudFromBridge(bridge,{send:async()=>new Response(new Uint8Array(10))});
 assert.deepEqual([...(await cloud.fetch(['nmf-a','nmf-b'],['path'])).keys()],['nmf-a']);
 assert.equal(await cloud.save({recordName:'nmf-a',fields:{},assets:{}},{mode:'replace',tag:'t1'}),'t2');
 await assert.rejects(cloud.save({recordName:'nmf-a',fields:{},assets:{}},{mode:'replace',tag:'stale'}),error=>error.conflict===true);
 await assert.rejects(cloud.download(['https://x.icloud-content.com/1'],4),/more than the document holds/);
 assert.equal((await cloud.download(['https://x.icloud-content.com/1'],10)).length,10);
 await cloud.remove(['nmf-a']);
 assert.deepEqual(calls.map(([op,mode])=>op==='remove'?[op]:[op,mode]),[['fetch',null],['save','replace'],['save','replace'],['remove']]);
 const before=calls.length;
 await assert.rejects(cloud.save({recordName:'nmf-a',fields:{},assets:{}},{mode:'replace',tag:'t1',appleId:'_apple-b'}),error=>error.code==='AUTH');
 await assert.rejects(cloud.fetch(['nmf-a'],['path'],{appleId:'_apple-b'}),error=>error.code==='AUTH');
 await assert.rejects(cloud.remove(['nmf-a'],{appleId:'_apple-b'}),error=>error.code==='AUTH');
 assert.equal(calls.length,before);
});

test('the sign-in page is NoteMind\'s own, with only the container settings put in, Apple\'s button only in a hidden holder, and Apple\'s hosts recognised (never opened there)',()=>{
 const html=pageHTML(CLOUD);
 assert.ok(html.includes('"container":"iCloud.com.seancheren.acctmind"'));
 assert.ok(html.includes('https://cdn.apple-cloudkit.com/ck/2/cloudkit.js'));
 assert.ok(!html.includes('/*PAGE*/')&&!html.includes('/*CONFIG*/'));
 assert.ok(html.includes('newRecordsBatch')&&html.includes('notemindWeb')&&html.includes('fetchRecords'),'the page script is inlined');
 assert.ok(!/scroll/i.test(html),'nothing of ScrollMind is left in the page');
 assert.equal((html.match(/<script/g)||[]).length,3);
 assert.match(html,/<title>Sync with iCloud<\/title>/);
 for(const ok of ['https://idmsa.apple.com/IDMSWebAuth/auth','https://appleid.apple.com/x','https://api.apple-cloudkit.com/'])assert.ok(isApple(new URL(ok)),ok);
 for(const bad of ['https://apple.com.example.com/','https://notapple.com/','https://seancheren.com/'])assert.ok(!isApple(new URL(bad)),bad);
 assert.match(html,/<div id="notemind-web-apple" hidden aria-hidden="true"><div id="notemind-web-apple-in"><\/div><div id="notemind-web-apple-out"><\/div><\/div>/,'Apple\'s buttons are drawn where nobody sees them');
 assert.match(html,/<button type="button" id="notemind-web-sign-in" class="primary" hidden>Sign in with Apple ID…<\/button>/);
 assert.ok(!/<form|type="password"|<iframe/i.test(html),'no sign-in form of its own: signing in happens in the browser');
});

/** The page script in a sandbox: a bare document, the preload's bridge, and a CloudKit JS stand-in whose database is `db`. */
async function page(db){
 const elements=new Map();
 const element=id=>{if(!elements.has(id))elements.set(id,{id,hidden:false,textContent:id==='notemind-web-config'?JSON.stringify({container:CLOUD.container,environment:'development',apiToken:'x'}):'',addEventListener(){},replaceChildren(){}});return elements.get(id);};
 const results=[],states=[];let onJob=null;
 const bridge={state:value=>states.push(value),result:value=>results.push(value),upload:async()=>({singleFile:{receipt:'r'}}),openReader(){},syncNow(){},token:async()=>'token',putToken(){},signIn(){},cancelSignIn(){},
  onToken(){},onSignin(){},onSummary(){},onJob:fn=>{onJob=fn;}};
 const CloudKit={configure(){},getDefaultContainer:()=>({setUpAuth:async()=>({userRecordName:'_apple-a'}),whenUserSignsIn:()=>new Promise(()=>{}),whenUserSignsOut:()=>new Promise(()=>{}),privateCloudDatabase:db})};
 const window={document:{getElementById:element,createElement:()=>({})},notemindWeb:bridge,CloudKit,matchMedia:()=>({matches:false}),File:class{constructor(parts,name){this.name=name;}},Response,fetch:async()=>{throw Error('no network');}};
 vm.runInNewContext(fs.readFileSync(path.join(__dirname,'..','src','icloud-web-page.js'),'utf8'),{window,globalThis:window,Date,JSON,Promise,Error,Map,Set,WeakMap,Object,Array,String,Number,Math,Boolean});
 for(let i=0;i<20&&!states.length;i++)await new Promise(r=>setImmediate(r));
 const run=async job=>{onJob(job);for(let i=0;i<20&&!results.some(r=>r.id===job.id);i++)await new Promise(r=>setImmediate(r));return results.find(r=>r.id===job.id);};
 return {states,run};
}

test('the page passes CloudKit\'s answers on: records by name, a change tag, a conflict code, a missing record type as a schema error, and refuses another Apple ID',async()=>{
 const committed=[];
 const db={
  fetchRecords:async(names,options)=>({records:[{recordName:names[0],recordChangeTag:'t1',fields:{path:{value:'A.md'},file:{value:{downloadURL:'https://cvws.icloud-content.com/${f}/x'}}}}],errors:[{ckErrorCode:'NOT_FOUND',recordName:names[1]}],hasErrors:true,options}),
  newRecordsBatch:()=>{const ops=[];return {create:r=>ops.push(['create',r]),replace:r=>ops.push(['replace',r]),forceReplace:r=>ops.push(['forceReplace',r]),forceDelete:r=>ops.push(['forceDelete',r]),async commit(){
   committed.push(ops);const [mode,record]=ops[0];
   if(record.recordType==='Missing')return {hasErrors:true,errors:[{ckErrorCode:'NOT_FOUND',reason:"could not find record_type with name 'Missing'"}]};
   if(mode==='replace'&&record.recordChangeTag==='stale')return {hasErrors:true,errors:[{ckErrorCode:'CONFLICT',reason:'record was changed'}]};
   return {hasErrors:false,records:[{recordChangeTag:'t2'}]};}};},
 };
 const {states,run}=await page(db);
 assert.deepEqual(JSON.parse(JSON.stringify(states.at(-1))),{signedIn:true,appleId:'_apple-a',error:null});
 const fetched=await run({id:1,op:'fetch',names:['nmf-a','nmf-b'],keys:['path'],appleId:'_apple-a'});
 assert.equal(fetched.ok,true,'a record that is not there is simply absent');
 assert.deepEqual(JSON.parse(JSON.stringify(fetched.data.records)),[{name:'nmf-a',tag:'t1',fields:{path:'A.md'},assets:{file:['https://cvws.icloud-content.com/file/x']}}]);
 const saved=await run({id:2,op:'save',mode:'replace',tag:'t1',record:{recordType:'NoteMindFile',recordName:'nmf-a',fields:{path:'A.md'},assets:{file:{list:false,items:[{bytes:new Uint8Array(1),name:'A.md'}]}}},appleId:'_apple-a'});
 assert.deepEqual([saved.ok,saved.data.tag],[true,'t2']);
 assert.equal(committed.at(-1)[0][0],'replace');
 assert.equal(committed.at(-1)[0][1].recordChangeTag,'t1');
 const conflict=await run({id:3,op:'save',mode:'replace',tag:'stale',record:{recordType:'NoteMindFile',recordName:'nmf-a',fields:{}},appleId:'_apple-a'});
 assert.deepEqual([conflict.ok,conflict.code],[false,'CONFLICT']);
 const missing=await run({id:4,op:'save',mode:'force',record:{recordType:'Missing',recordName:'nmf-a',fields:{}},appleId:'_apple-a'});
 assert.deepEqual([missing.ok,missing.code],[false,'NOT_FOUND']);
 assert.ok(isSchemaError(Object.assign(Error(missing.error),{code:missing.code})),'the sync knows it for a missing schema');
 assert.ok(!isSchemaError(Object.assign(Error('NOT_FOUND: record not found'),{code:'NOT_FOUND'})),'a record that is not there is not a schema problem');
 assert.equal(committed.at(-1)[0][0],'forceReplace');
 const other=await run({id:5,op:'save',mode:'force',record:{recordType:'NoteMindFile',recordName:'nmf-a',fields:{}},appleId:'_apple-b'});
 assert.equal(other.ok,false);
 assert.match(other.error,/Apple ID changed/);
});
