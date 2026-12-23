const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm');
const {library,cut}=require('./library-fixes-main.cjs'),main=require.resolve('../src/main/main.cjs');
// The real Help > Quick Reference handler of main.cjs on the library of the harness; `h.version` is the running app's version.
async function reference(t){
 const h=await library(t),handlers=new Map(),source=await fs.readFile(main,'utf8');h.version='3.6.0';h.said=[];
 const context=vm.createContext({fs,path,process,notice:message=>h.said.push(message),projectHome:path.join(h.root,'data'),nmFiles:h.nmFiles,trashNotepad:h.trashNotepad,settleDocumentWrites:async()=>{},notesIPC:{send(){}},app:{getVersion:()=>h.version},Menu:{getApplicationMenu:()=>({items:[]})},fileOperationRequests:{run:job=>job()},ipcMain:{handle:(name,run)=>handlers.set(name,run)},require:require('node:module').createRequire(main)});
 vm.runInContext(cut(source,'const goneFile=',"ipcMain.handle('trash-entry'")+cut(source,"ipcMain.handle('quick-reference'","ipcMain.handle('project-history'"),context);
 h.help=()=>handlers.get('quick-reference')();
 // The person writes into the open reference; the save makes it an ordinary note file.
 h.write=async(file,words)=>{const doc=await h.open(file),saved=await h.edit(doc,doc.text+'\n'+words+'\n');await h.close(file);return saved;};
 h.deleted=async()=>(await h.store.deleted()).map(item=>path.basename(item.path));
 return h;
}

// The real Help > Quick Reference command of notes-help.js. Opening a file sets the status line, as activateTab does.
async function command(h){
 const listeners=new Set(),shown=[],status={set textContent(text){shown.push(text);}};
 const window={notemind:{quickReference:async()=>{const before=h.said.length,file=await h.help();for(const text of h.said.slice(before))for(const say of listeners)say(text);return file;},notes:{onStatus:say=>{listeners.add(say);return ()=>listeners.delete(say);}}},
  addEventListener(){},dispatchEvent:event=>{shown.push('Ready');opened.push(event.detail);}};
 const opened=[],context=vm.createContext({window,document:{},CustomEvent:class{constructor(type,{detail}){this.detail=detail;}},$:()=>status,openPathRequest:async file=>{await null;shown.push('Ready');opened.push(file);}});
 vm.runInContext(await fs.readFile(path.join(__dirname,'../src/renderer/notes-help.js'),'utf8'),context);
 return {opened,shown,listeners,run:()=>window.NoteMindHelp.quickReference()};
}

test('Help > Quick Reference opens the reference the person wrote in, instead of a fresh one',async t=>{
 const h=await reference(t),file=await h.help();
 assert.match(await fs.readFile(file,'latin1'),/^PK/);const first=await fs.readFile(file);
 assert.equal(await h.help(),file);assert.deepEqual(await fs.readFile(file),first,'untouched while the version is the same');
 await h.write(file,'My own notes about shortcuts.');
 assert.equal(await h.help(),file);
 assert.match(await h.text(file),/My own notes about shortcuts\./);assert.deepEqual(await h.deleted(),[]);
 // A tab that stayed open goes on saving.
 const open=await h.open(file);await h.help();
 const saved=await h.edit(open,open.text+'\nMore.\n');assert.match(saved.text,/More\./);await h.close(file);
 assert.match(await h.text(file),/My own notes about shortcuts\.[^]*More\./);
});

test('a newer version writes its reference, and the one the person wrote in goes to Recently Deleted first',async t=>{
 const h=await reference(t),file=await h.help(),mine=await h.write(file,'My own notes about shortcuts.');
 h.version='3.7.0';assert.equal(await h.help(),file);
 const fresh=await h.open(file);assert.doesNotMatch(fresh.text,/My own notes/);assert.equal(fresh.meta.quickReference,'3.7.0');assert.notEqual(fresh.id,mine.id);await h.close(file);
 assert.deepEqual(await h.deleted(),['NoteMind Quick Reference.nm']);assert.deepEqual(h.said,['Your earlier Quick Reference is in Recently Deleted.']);
 const [item]=await h.store.deleted(),old=path.join(h.notes,'My reference.nm');await h.store.restoreDeleted(item.id,old);
 assert.match(await h.text(old),/My own notes about shortcuts\./);
 // Never written in, the newer version's simply takes its place, as before.
 h.version='3.8.0';await h.help();assert.deepEqual(await h.deleted(),[]);assert.equal(h.said.length,1);
 const next=await h.open(file);assert.equal(next.meta.quickReference,'3.8.0');await h.close(file);
});

test('the app says where the earlier reference is once the new one is open, and nothing else is said',async t=>{
 const h=await reference(t),help=await command(h);await help.run();const [file]=help.opened;await h.write(file,'My own notes about shortcuts.');
 await help.run();assert.deepEqual(help.shown,['Ready','Ready']);
 h.version='3.7.0';await help.run();
 assert.deepEqual(help.opened,[file,file,file]);assert.equal(help.shown.at(-1),'Your earlier Quick Reference is in Recently Deleted.');assert.equal(help.listeners.size,0);
});

test('a reference that cannot be read is kept in Recently Deleted when a new one is written',async t=>{
 const h=await reference(t),file=await h.help();
 await fs.writeFile(file,'not a NoteMind file, but somebody put it here');
 await h.help();assert.match(await fs.readFile(file,'latin1'),/^PK/);
 assert.equal(await fs.readFile(h.shell.last.to,'utf8'),'not a NoteMind file, but somebody put it here');
});

test('a reference that is open in a tab, or that the Recycle Bin refuses, stays when a newer version would write its own',async t=>{
 const h=await reference(t),file=await h.help();await h.write(file,'My own notes about shortcuts.');
 h.version='3.7.0';const open=await h.open(file);
 assert.equal(await h.help(),file);assert.deepEqual(await h.deleted(),[]);
 const saved=await h.edit(open,open.text+'\nMore.\n');assert.match(saved.text,/More\./);await h.close(file);
 const work=h.shell.trashItem;h.shell.trashItem=async()=>{throw Error('Failed to move item to trash');};
 assert.equal(await h.help(),file);assert.match(await h.text(file),/My own notes about shortcuts\.[^]*More\./);
 h.shell.trashItem=work;await h.help();assert.deepEqual(await h.deleted(),['NoteMind Quick Reference.nm']);assert.doesNotMatch((await h.open(file)).text,/My own notes/);await h.close(file);
});

test('a reference with a password is the person\'s own and stays, locked or not',async t=>{
 const h=await reference(t),file=await h.help();await h.write(file,'My secret notes.');
 const seal=require('../src/archive/nm-seal.cjs'),salt=await seal.create('a password');await seal.rewrite(file,salt);const before=await fs.readFile(file);
 h.version='3.7.0';seal.forget(salt);seal.uncover(file);
 assert.equal(await h.help(),file);assert.deepEqual(await fs.readFile(file),before);assert.deepEqual(await h.deleted(),[]);
});
