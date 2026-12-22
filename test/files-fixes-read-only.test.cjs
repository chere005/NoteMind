// A note that is read only on disk: typing is kept and said not to be in the file, quitting asks, and the next start offers the text.
const {test}=require('node:test'),assert=require('node:assert/strict'),raw=require('node:fs'),fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm'),{createRequire}=require('node:module');
const {folder,note,refusal}=require('./helpers/files-fixes.cjs');
const nmFiles=require('../src/archive/nm-open-files.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),working=require('../src/archive/nm-working.cjs'),{NotesStore,digest,resolveTitleOf}=require('../src/main/notes-store.cjs');
const main=require.resolve('../src/main/main.cjs'),source=raw.readFileSync(main,'utf8'),root=typeof process.getuid==='function'&&process.getuid()===0&&{skip:'root may write everywhere'};
// The app's own saveDocument and tab-close handler, taken out of main.cjs, with one set of open files and dialogs that answer from a list.
async function app(t,dir,answers=[]){
 const asked=[],saveAs=[];let n=0;
 const dialog={showMessageBox:async(...args)=>{const options=args.at(-1);asked.push(options);const answer=answers.shift();assert.notEqual(answer,undefined,'unexpected question: '+options.message);const at=options.buttons.indexOf(answer);assert.ok(at>=0,answer+' is not one of '+options.buttons.join(', '));return {response:at};},showSaveDialog:async(...args)=>{saveAs.push(args.at(-1));return answers.length&&answers[0]===null?(answers.shift(),{canceled:true}):{canceled:false,filePath:path.join(dir,'Elsewhere '+ ++n+'.nm')};}};
 const old=process.env.NOTEMIND_DATA;process.env.NOTEMIND_DATA=path.join(dir,'data');t.after(()=>{if(old===undefined)delete process.env.NOTEMIND_DATA;else process.env.NOTEMIND_DATA=old;});
 nmFiles.configure({dialog,sessions:{setTimer:()=>null,clearTimer:()=>{}}});
 const store=new NotesStore(path.join(dir,'data','library'),path.join(dir,'data','recovery')),handlers=new Map(),relative=createRequire(main);
 const between=(from,to)=>{const at=source.indexOf(from),end=source.indexOf(to,at);assert.ok(at>=0&&end>at,from);return source.slice(at,end);};
 const context=vm.createContext({path,fs,Buffer,Error,Promise,Map,JSON,Object,setTimeout,console,...relative('./path-key.cjs'),digest,resolveTitleOf,notesStore:store,nmFiles,notesIPC:{send(){}},notice(){},win:null,dialog,ipcMain:{handle:(name,run)=>handlers.set(name,run)},fileOperationRequests:{run:job=>job()},require:name=>relative(name)});
 vm.runInContext(between('const documentWrites=new Map();',"ipcMain.handle('save',")+'\n'+between("ipcMain.handle('document-closed'",'\n// A picture or attachment of an open .nm')+'\nthis.saveDocument=saveDocument;',context);
 // Quit, as main.cjs does it.
 const quit=async()=>{const reports=await Promise.all([nmFiles.sessions().closeAll(),nmFiles.projectSessions().closeAll()]);if(nmFiles.offerKept)await nmFiles.offerKept(reports.flatMap(report=>report.kept));return reports[0];};
 return {asked,saveAs,store,open:file=>nmFiles.sessions().openDocument(file),autosave:doc=>context.saveDocument(doc,false,true),save:doc=>context.saveDocument(doc),closeTab:file=>handlers.get('document-closed')(null,file),quit};
}
const readOnly=async(t,file)=>{await fs.chmod(file,0o444);t.after(()=>fs.chmod(file,0o644).catch(()=>{}));};
const TYPED='typed into a read-only note';
async function typing(t,answers){
 const dir=await folder(t,'read-only'),file=await note(path.join(dir,'Locked.nm')),before=raw.readFileSync(file);await readOnly(t,file);
 const h=await app(t,dir,answers),{doc,revision}=await h.open(file),typed={...doc,path:file,revision,text:doc.text+'\n'+TYPED+'\n'};
 return {...h,dir,file,typed,unchanged:()=>assert.ok(raw.readFileSync(file).equals(before),'the read-only file is untouched')};
}
const leftovers=dir=>working.listWorking(path.join(dir,'data','open'));
test('typing in a read-only note is not said to be saved, and Ctrl+S says why',root,async t=>{
 const h=await typing(t),saved=await h.autosave(h.typed);
 assert.equal(saved.fileReadOnly,true);
 await assert.rejects(h.save(h.typed),error=>/"Locked\.nm" is read only\..*Save As/.test(error.message));
 h.unchanged();assert.match(raw.readFileSync(path.join(nmFiles.sessions().get(h.file).folder,'document.md'),'utf8'),new RegExp(TYPED));
 // Made writable again, the next save goes through and nothing more is said.
 await fs.chmod(h.file,0o644);assert.equal((await h.save(h.typed)).fileReadOnly,false);assert.match((await nmdoc.read(h.file)).text,new RegExp(TYPED));
 assert.equal((await h.autosave({...h.typed,revision:undefined,text:h.typed.text+'more\n'})).fileReadOnly,false);
 await h.quit();assert.deepEqual(h.asked,[]);
});
test('a read-only Markdown file says so too',root,async t=>{
 const dir=await folder(t,'read-only'),file=path.join(dir,'Locked.md');await fs.writeFile(file,'# Old\n');await readOnly(t,file);const h=await app(t,dir);
 await assert.rejects(h.autosave({path:file,text:'# New\n',assets:{},meta:{},revision:digest(Buffer.from('# Old\n'))}),/"Locked\.md" is read only\..*Save As/);
 assert.equal(await fs.readFile(file,'utf8'),'# Old\n');
});
test('quitting asks about text that is not in the file, and Save As keeps all of it',root,async t=>{
 const h=await typing(t,['Save As…',null,'Save As…']);await h.autosave(h.typed);
 await h.quit();
 assert.equal(h.asked.length,2,'a cancelled panel asks again');assert.match(h.asked[0].message,/"Locked" are not in its file/);assert.match(h.asked[0].detail,/read only/);assert.deepEqual(h.asked[0].buttons,['Save As…','Keep for Next Start']);
 const made=await nmdoc.read(path.join(h.dir,'Elsewhere 1.nm'));assert.match(made.text,new RegExp(TYPED));assert.deepEqual(Object.keys(made.lazy).sort(),['assets/d.svg','assets/p.png'],'with its pictures');
 h.unchanged();assert.deepEqual(leftovers(h.dir),[]);
});
test('closing the tab of a read-only note asks as well',root,async t=>{
 const h=await typing(t,['Keep for Next Start']);await h.autosave(h.typed);assert.equal(await h.closeTab(h.file),true);
 assert.equal(h.asked.length,1);h.unchanged();assert.equal(leftovers(h.dir).length,1);
});
test('the next start offers the text of a read-only note, and the note opens whatever is chosen',root,async t=>{
 const h=await typing(t,['Keep for Next Start']);await h.autosave(h.typed);await h.quit();assert.equal(leftovers(h.dir).length,1);
 const later=await app(t,h.dir,['Later']);assert.equal((await nmFiles.recoverer().startup())[0].action,'later');assert.match(later.asked[0].detail,/read only/);assert.deepEqual(later.asked[0].buttons,['Save As…','Discard','Later']);
 const opened=await later.open(h.file);assert.doesNotMatch(opened.doc.text,new RegExp(TYPED));await later.quit();assert.equal(leftovers(h.dir).length,1,'the text is still kept');
 const third=await app(t,h.dir,['Save As…']),results=await nmFiles.recoverer().beforeOpen(h.file);assert.equal(results[0].action,'saved');
 assert.match((await nmdoc.read(results[0].file)).text,new RegExp(TYPED));assert.deepEqual(leftovers(h.dir),[]);h.unchanged();
 assert.ok((await third.open(h.file)).doc);await third.quit();
});
test('a recovery that cannot be written offers Save As instead of failing',async t=>{
 const dir=await folder(t,'read-only'),file=await note(path.join(dir,'Note.nm')),h=await app(t,dir),{session,doc}=await h.open(file);
 await nmFiles.sessions().save({...doc,text:doc.text+'\n'+TYPED+'\n'},file);
 // The process ends here: its lock goes, the folder stays.
 working.releaseLock(session.folder,session.lock.record);session.closed=true;nmFiles.sessions().forget(session);
 const next=await app(t,dir,['Recover','Later']),open=fs.open;
 const mock=t.mock.method(fs,'open',async(name,flags,...rest)=>{if(flags==='r+'&&name===file&&next.asked.length)throw refusal('ENOSPC');return open(name,flags,...rest);});
 assert.equal((await nmFiles.recoverer().beforeOpen(file))[0].action,'later');mock.mock.restore();assert.match(next.asked[1].detail,/could not be saved into it/);
 assert.equal(leftovers(dir).length,1);assert.ok((await next.open(file)).doc);await next.quit();
});
test('a note of a project that is read only says so',root,async t=>{
 const dir=await folder(t,'read-only'),file=path.join(dir,'P.nmpr'),h=await app(t,dir,['Keep for Next Start']);await require('../src/archive/nm-project.cjs').writeNew(file);
 const project=await nmFiles.projectSessions().open(file);assert.equal(await project.fileReadOnly(),false);await readOnly(t,file);assert.equal(await project.fileReadOnly(),true);
});
