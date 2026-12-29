'use strict';
// Which question a closing asks about a .nm that cannot be written: main answers for each file what its own question at the end (nm-recovery.cjs) covers.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {setup}=require('./helpers/main-save.cjs'),{keyPath}=require('../src/main/path-key.cjs'),{CloseFlushWatchdog}=require('../src/main/close-flush-watchdog.cjs'),nmdoc=require('../src/archive/nm-document.cjs');
const text=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),readOnly=process.platform!=='win32'&&process.getuid?.()===0?'root writes read-only files':false;
const locked=(t,file)=>{fs.chmodSync(file,0o444);t.after(()=>{try{fs.chmodSync(file,0o644);}catch{}});};
async function behind(t,h,name){const doc=await h.write(name,{text:'Start\n'}),file=h.at(name);locked(t,file);await h.saveDocument({...doc,text:'Start typed\n',dirty:true},false,true);return file;}
const kept=async h=>(await h.nmFiles.sessions().closeAll()).kept;

test('what main says it will ask about at the end is what it asks about',{skip:readOnly},async t=>{
 const h=await setup(t),asked=[];h.nmFiles.configure({sessions:{workRoot:path.join(h.home,'open'),setTimer:()=>null,clearTimer(){},tempDirectory:h.root},dialog:{showMessageBox:async box=>{asked.push(box.message);return {response:box.buttons.length-1};}}});
 const only=await behind(t,h,'Only.nm'),gone=await behind(t,h,'Gone.nm'),free=await behind(t,h,'Free.nm'),changed=await behind(t,h,'Changed.nm');
 fs.chmodSync(gone,0o644);fs.rmSync(gone);fs.chmodSync(free,0o644);fs.chmodSync(changed,0o644);fs.appendFileSync(changed,'x');const other=h.at('Not open.nm');
 const offer=(name,options)=>h.nmFiles.closingOffer(h.at(name),options);
 assert.deepEqual(await offer('Only.nm'),{why:'readOnly',offer:'asks'});assert.deepEqual(await offer('Changed.nm'),{why:'changed',offer:null});assert.deepEqual(await offer('Gone.nm'),{why:'missing',offer:null});assert.deepEqual(await offer('Not open.nm'),{why:null,offer:null});
 // Back to Welcome nothing is written now, and the window names what cannot be; a file the page takes for saved is not written either.
 assert.deepEqual(await offer('Only.nm',{ends:false}),{why:'readOnly',offer:null});assert.deepEqual(await offer('Free.nm',{clean:true}),{why:null,offer:null});assert.deepEqual(await offer('Free.nm',{ends:false}),{why:null,offer:'written'});assert.doesNotMatch((await nmdoc.read(free,{assets:'inline'})).text,/typed/);
 assert.deepEqual(await offer('Free.nm'),{why:null,offer:'written'});assert.match((await nmdoc.read(free,{assets:'inline'})).text,/typed/);assert.equal(await h.nmFiles.behind(changed),'changed');assert.equal(await h.nmFiles.behind(free),null);
 assert.deepEqual(await offer('Only.nm',{tab:true}),{why:'readOnly',offer:'asks'});assert.deepEqual(asked,[]);
 await h.nmFiles.offerKept(await kept(h));assert.deepEqual(asked,['The unsaved changes to "Only" are not in its file.']);
});
// The handler of main.cjs with files that answer as told.
function handler({ending,offers={}}){
 const cut=(from,to)=>text.slice(text.indexOf(from),text.indexOf(to,text.indexOf(from))),handles={},asked=[],closeFlush=new CloseFlushWatchdog({setTimer:()=>null,clearTimer(){}});closeFlush.start({});const context=vm.createContext({path,keyPath,closeFlush,quitting:ending,process:{env:{}},presence:{others:()=>0},ipcMain:{handle:(name,run)=>{handles[name]=run;}},require:()=>({parseNotePath:file=>/::/.test(file)?{file:file.split('::')[0]}:null}),nmFiles:{closingOffer:async(file,{tab,ends,clean})=>{asked.push([file,tab]);if(!tab&&!ends)return {why:'readOnly',offer:null};if(clean)return {why:/New/.test(file)?'changed':null,offer:null};return {why:offers[file]?'readOnly':null,offer:offers[file]??null};}}});
 vm.runInContext(cut('const endsWithWindow=','// What failed is the first line')+cut("ipcMain.handle('closing-offers',","ipcMain.handle('document-closed',")+'\nglobalThis.named=()=>[...closeFlush.named];',context);return {ask:value=>handles['closing-offers'](null,value).then(list=>[...list].map(item=>item.offer)),named:()=>[...context.named()],asked,closeFlush};
}
test('a file the window named is not asked about again when NoteMind ends, and one that is asked about there is not named',async()=>{
 const a=path.resolve('/A.nm'),b=path.resolve('/B.nm'),c=path.resolve('/C.nm'),p=path.resolve('/P.nmpr');
 const h=handler({ending:true,offers:{[a]:'asks',[p+'::1']:'asks'}});assert.deepEqual(await h.ask({files:[a,b,p+'::1'],named:[c,p+'::2']}),['asks',null,'asks']);
 assert.deepEqual(h.named(),[c,b].map(keyPath),'the project is asked about as a whole');
 // Back to Welcome nothing ends: the window names all of them, and they are offered when NoteMind quits.
 const open=handler({ending:false,offers:{[a]:'asks'}});assert.deepEqual(await open.ask({files:[a],named:[c]}),[null]);assert.deepEqual(open.named(),[]);
 assert.deepEqual(await open.ask({files:[a],tab:true}),['asks'],'a tab that closes is asked about at once');assert.deepEqual(open.named(),[]);
 // Of what the page takes for saved only the one that is behind is named.
 const n=path.resolve('/New.nm'),fresh=handler({ending:true});await fresh.ask({files:[],clean:[b,n]});assert.deepEqual(fresh.named(),[keyPath(n)]);
 // A closing that is given up or takes too long shows a box without names, and one that starts again has not asked yet.
 h.closeFlush.cancel();assert.deepEqual(h.named(),[]);await h.ask({files:[b]});assert.deepEqual(h.named(),[],'an answer that comes after it');
 h.closeFlush.start({});await h.ask({files:[b]});assert.equal(h.named().length,1);h.closeFlush.start({});assert.deepEqual(h.named(),[]);
 await assert.rejects(h.ask({files:['A.nm']}),/Invalid files/);
 assert.match(text,/offerKept\(reports\.flatMap\(report=>report\.kept\)\.filter\(item=>!closeFlush\.named\.has\(keyPath\(item\.file\)\)\)\)/);
});

test('a timed pack does not ask about what a closing has named; a Save, a closed tab, and another reason still ask',async t=>{
 const h=await setup(t),asked=[];h.nmFiles.configure({sessions:{workRoot:path.join(h.home,'open'),setTimer:()=>null,clearTimer(){},tempDirectory:h.root,resolveConflict:async(session,error)=>{asked.push(error.reason==='missing'?'missing':'changed');return {action:'wait'};}},dialog:{showMessageBox:async()=>{throw Error('No question is expected.');}}});
 const write=async name=>{const doc=await h.write(name,{text:'Start\n'});await h.saveDocument({...doc,text:'Start typed\n',dirty:true},false,true);return h.nmFiles.sessions().get(h.at(name));};
 const gone=await write('Gone.nm');fs.rmSync(gone.file);await gone.timedPack('debounce');assert.deepEqual(asked,['missing'],'nobody had said it');
 gone.schedule();for(const ends of [true,false]){assert.equal((await h.nmFiles.closingOffer(gone.file,{ends})).why,'missing');await gone.timedPack('interval');gone.schedule();}assert.deepEqual(asked,['missing']);
 await assert.rejects(gone.pack({reason:'save'}));assert.equal(asked.length,2);
 assert.deepEqual(await h.nmFiles.closingOffer(gone.file,{tab:true}),{why:'missing',offer:'asks'});await assert.rejects(gone.close());assert.equal(asked.length,3);
 const changed=await write('Changed.nm');changed.told='missing';fs.appendFileSync(changed.file,'x');await changed.timedPack('debounce');assert.equal(asked.at(-1),'changed');assert.equal(asked.length,4);
});
test('changes that could not be written are offered in plain words, whichever disk is full',async t=>{
 const h=await setup(t),asked=[],own=path.join(h.home,'open');h.nmFiles.configure({sessions:{workRoot:own,setTimer:()=>null,clearTimer(){},tempDirectory:h.root},dialog:{showMessageBox:async box=>{asked.push(box.detail);return {response:box.buttons.length-1};}}});
 const file=await behind(t,h,'A.nm'),session=h.nmFiles.sessions().get(file),say=async(code,message)=>{await h.nmFiles.offerKept([{file,folder:session.folder,failed:true,code,error:message}]);return asked.at(-1).split(' Save them as')[0];};
 assert.equal(await say('ENOSPC','ENOSPC: no space left on device, open \''+path.join(session.folder,'x.tmp')+'\''),"They could not be saved into it. The disk with NoteMind's own data is full.");
 assert.equal(await say('EACCES','EACCES: permission denied, open \''+path.join(session.folder,'x.tmp')+'\''),"They could not be saved into it. NoteMind's own data folder cannot be written (EACCES).");
 assert.equal(await say('ENOSPC','ENOSPC: no space left on device, write'),'They could not be saved into it. The disk is full.');assert.equal(await say('ENOTDIR','ENOTDIR: not a directory, open \'/x/A.nm\''),'They could not be saved into it. The disk refused it (ENOTDIR).');
 assert.equal(await say('EACCES','EACCES: permission denied, open \'/x/A.nm\''),'The file is read only, or NoteMind may not change it.');assert.equal(await say('ENTRIES_UNAVAILABLE','The file no longer holds a.png.'),'They could not be saved into it. The file no longer holds a.png.');
});
test('a file NoteMind is writing itself is not called changed by another program',async t=>{
 const h=await setup(t),{pack}=require('../src/archive/nm-pack.cjs'),said=[];let session=null,go=null;
 h.nmFiles.configure({sessions:{workRoot:path.join(h.home,'open'),setTimer:()=>null,clearTimer(){},tempDirectory:h.root,resolveConflict:async()=>{throw Error('No question is expected.');},
  // The pack stands still where the file is new and the working copy does not know it yet, until the question has been put.
  packImpl:options=>pack({...options,forceCompact:true,hooks:{...options.hooks,after:async step=>{if(step!=='compact-renamed'||!session)return;said.push(session.behind());await new Promise(done=>setTimeout(done,250));}}})}});
 const doc=await h.write('Own.nm',{text:'Start\n'});await h.saveDocument({...doc,text:'Start typed\n',dirty:true},false,true);session=h.nmFiles.sessions().get(h.at('Own.nm'));
 await session.pack({reason:'save'});assert.equal(said.length,1);assert.equal(await said[0],null);
 // One that another program did change is still named, also right after such a pack.
 await h.saveDocument({...doc,text:'Start typed more\n',dirty:true},false,true);fs.appendFileSync(session.file,'x');assert.equal(await session.behind(),'changed');fs.rmSync(session.file);assert.equal(await session.behind(),'missing');
});
test('the notice about ink that cannot be shown comes once, whatever a closing said in between',async t=>{
 const h=await setup(t),told=[];h.nmFiles.configure({sessions:{workRoot:path.join(h.home,'open'),setTimer:()=>null,clearTimer(){},tempDirectory:h.root}});
 await h.write('Ink.nm',{text:'Start\n'});await h.nmFiles.read?.(h.at('Ink.nm')).catch(()=>{});const manager=h.nmFiles.sessions(),session=manager.get(h.at('Ink.nm'))||{file:h.at('Ink.nm')},read={text:'Start\n',meta:{}};manager.onUnreadInk=({problems})=>told.push(problems);
 manager.unread(session,['a'],read);session.told='changed';manager.unread(session,['a'],read);assert.equal(told.length,1);assert.equal(session.told,'changed','a closing still knows what it named');manager.unread(session,['a','b'],read);assert.equal(told.length,2);
});
