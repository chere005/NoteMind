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
 const answers={};for(const file of [only,gone,free,changed,other])answers[path.basename(file)]=await h.nmFiles.closingOffer(file);
 assert.equal(answers['Only.nm'],'asks');assert.equal(answers['Free.nm'],'written');assert.match((await nmdoc.read(free,{assets:'inline'})).text,/typed/);assert.equal(answers['Changed.nm'],null);assert.equal(answers['Not open.nm'],null);
 assert.notEqual(answers['Gone.nm'],'asks');if(answers['Gone.nm']==='written')assert.match((await nmdoc.read(gone,{assets:'inline'})).text,/typed/);
 assert.equal(await h.nmFiles.closingOffer(only,{tab:true}),'asks');assert.deepEqual(asked,[]);
 await h.nmFiles.offerKept(await kept(h));assert.deepEqual(asked,['The unsaved changes to "Only" are not in its file.']);
});
// The handler of main.cjs with files that answer as told.
function handler({ending,offers={}}){
 const cut=(from,to)=>text.slice(text.indexOf(from),text.indexOf(to,text.indexOf(from))),handles={},asked=[],closeFlush=new CloseFlushWatchdog({setTimer:()=>null,clearTimer(){}});closeFlush.start({});const context=vm.createContext({path,keyPath,closeFlush,quitting:ending,process:{env:{}},presence:{others:()=>0},ipcMain:{handle:(name,run)=>{handles[name]=run;}},require:()=>({parseNotePath:file=>/::/.test(file)?{file:file.split('::')[0]}:null}),nmFiles:{closingOffer:async(file,{tab})=>{asked.push([file,tab]);return offers[file]??null;}}});
 vm.runInContext(cut('const endsWithWindow=','// What failed is the first line')+cut("ipcMain.handle('closing-offers',","ipcMain.handle('document-closed',")+'\nglobalThis.named=()=>[...closeFlush.named];',context);return {ask:value=>handles['closing-offers'](null,value).then(list=>[...list]),named:()=>[...context.named()],asked,closeFlush};
}
test('a file the window named is not asked about again when NoteMind ends, and one that is asked about there is not named',async()=>{
 const a=path.resolve('/A.nm'),b=path.resolve('/B.nm'),c=path.resolve('/C.nm'),p=path.resolve('/P.nmpr');
 const h=handler({ending:true,offers:{[a]:'asks',[p+'::1']:'asks'}});assert.deepEqual(await h.ask({files:[a,b,p+'::1'],named:[c,p+'::2']}),['asks',null,'asks']);
 assert.deepEqual(h.named(),[c,b].map(keyPath),'the project is asked about as a whole');
 // Back to Welcome nothing ends: the window names all of them, and they are offered when NoteMind quits.
 const open=handler({ending:false,offers:{[a]:'asks'}});assert.deepEqual(await open.ask({files:[a],named:[c]}),[null]);assert.deepEqual(open.asked,[]);assert.deepEqual(open.named(),[]);
 assert.deepEqual(await open.ask({files:[a],tab:true}),['asks'],'a tab that closes is asked about at once');assert.deepEqual(open.named(),[]);
 // A closing that is given up or takes too long shows a box without names, and one that starts again has not asked yet.
 h.closeFlush.cancel();assert.deepEqual(h.named(),[]);await h.ask({files:[b]});assert.deepEqual(h.named(),[],'an answer that comes after it');
 h.closeFlush.start({});await h.ask({files:[b]});assert.equal(h.named().length,1);h.closeFlush.start({});assert.deepEqual(h.named(),[]);
 await assert.rejects(h.ask({files:['A.nm']}),/Invalid files/);
 assert.match(text,/offerKept\(reports\.flatMap\(report=>report\.kept\)\.filter\(item=>!closeFlush\.named\.has\(keyPath\(item\.file\)\)\)\)/);
});
