// Moving to another drive: the system refuses the rename (EXDEV), so the item is copied, compared and only then removed.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
require('./helpers/plain-rename.cjs');
const {folder,note,refusal,names}=require('./helpers/files-fixes.cjs');
const {copy}=require('../src/archive/markdown-files.cjs'),fileActions=require('../src/main/file-actions.cjs');
// Two folders that behave like two drives. `extra(from,to)` may refuse a rename for another reason.
async function drives(t,extra=()=>{}){
 const root=await folder(t,'drives'),c=path.join(root,'C'),d=path.join(root,'D'),rename=fs.rename;await fs.mkdir(c);await fs.mkdir(d);
 const drive=file=>path.relative(root,file).split(path.sep)[0];
 t.mock.method(fs,'rename',async(from,to)=>{if(drive(from)!==drive(to))throw refusal('EXDEV');await extra(from,to);return rename(from,to);});
 return {root,c,d};
}
async function content(dir){const out={};for(const name of await names(dir)){const file=path.join(dir,name);out[name]=(await fs.stat(file)).isDirectory()?'folder':(await fs.readFile(file)).toString('base64');}return out;}
// One of everything a sidebar can move.
async function items(c){
 await note(path.join(c,'Note.nm'));await fs.writeFile(path.join(c,'Plain.txt'),'plain');
 await fs.mkdir(path.join(c,'Section','Inner','Empty'),{recursive:true});await note(path.join(c,'Section','In.nm'));await fs.writeFile(path.join(c,'Section','Inner','M.md'),'# M');
 await fs.writeFile(path.join(c,'Pics.md'),'![a](Pics.assets/a.png)\n');await fs.mkdir(path.join(c,'Pics.assets'));await fs.writeFile(path.join(c,'Pics.assets','a.png'),'picture');
 return ['Note.nm','Plain.txt','Section','Pics.md'];
}
test('a note, a file, a section and a Markdown file with pictures move to another drive and back',async t=>{
 const {root,c,d}=await drives(t),list=await items(c),before=await content(c),old=new Date('2024-05-06T07:08:09Z');await fs.utimes(path.join(c,'Note.nm'),old,old);
 const actions=fileActions(path.join(root,'history'),async()=>'id');
 for(const name of list)await actions.rename(path.join(c,name),path.join(d,name));
 assert.deepEqual(await names(c),[]);assert.deepEqual(await content(d),before);
 assert.equal((await fs.stat(path.join(d,'Note.nm'))).mtimeMs,old.getTime(),'the date stays');
 for(const _ of list)await actions.step('undo');
 assert.deepEqual(await names(d),[]);assert.deepEqual(await content(c),before);
});
test('a move to another drive never replaces what is there',async t=>{
 const {c,d}=await drives(t);await note(path.join(c,'Note.nm'));await fs.writeFile(path.join(d,'Note.nm'),'theirs');
 await assert.rejects(copy(path.join(c,'Note.nm'),path.join(d,'Note.nm'),{move:true}),{code:'EEXIST'});
 assert.equal(await fs.readFile(path.join(d,'Note.nm'),'utf8'),'theirs');assert.deepEqual(await names(c),['Note.nm']);assert.deepEqual(await names(d),['Note.nm']);
});
// Every step that can fail: the original stays whole, and nothing of the copy is left.
const failures={
 'the copy stops halfway (disk full)':async(t)=>{const cp=fs.cp;t.mock.method(fs,'cp',async(from,to,options)=>{await cp(from,to,options);const stat=await fs.stat(to);if(stat.isDirectory())await fs.rm(path.join(to,(await fs.readdir(to))[0]),{recursive:true});else await fs.truncate(to,1);throw refusal('ENOSPC');});},
 'the copy differs from the original':async t=>{const cp=fs.cp;t.mock.method(fs,'cp',async(from,to,options)=>{await cp(from,to,options);const stat=await fs.stat(to),file=stat.isDirectory()?path.join(to,(await fs.readdir(to,{recursive:true})).find(name=>/\.(nm|png|md)$/.test(name))):to;await fs.appendFile(file,'x');});},
 'the copy cannot take its name':async()=>(from,to,{target})=>{if(to===target)throw refusal('EPERM');},
 'the original is in use':async()=>(from,to,{source})=>{if(from===source)throw refusal('EBUSY');},
 'the original cannot be removed':async t=>{const rm=fs.rm;t.mock.method(fs,'rm',async(file,options)=>{if(path.basename(path.dirname(file))==='C')throw refusal('EACCES');return rm(file,options);});},
};
for(const [reason,arrange] of Object.entries(failures))test('a failed move leaves the original whole and no copy: '+reason,async t=>{
 let hook=null,paths={};const {c,d}=await drives(t,(from,to)=>hook?.(from,to,paths));await items(c);const before=await content(c);
 hook=await arrange(t)||null;
 for(const name of ['Note.nm','Section']){
  paths={source:path.join(c,name),target:path.join(d,name)};
  await assert.rejects(copy(paths.source,paths.target,{move:true}));
  assert.deepEqual(await content(c),before,name);assert.deepEqual(await names(d),[],name);
 }
});
test('a file changed while it is being copied is not removed',async t=>{
 const {c,d}=await drives(t),file=path.join(c,'Plain.txt'),cp=fs.cp;await fs.writeFile(file,'one');
 t.mock.method(fs,'cp',async(from,to,options)=>{await cp(from,to,options);await fs.writeFile(file,'one, and more');});
 await assert.rejects(copy(file,path.join(d,'Plain.txt'),{move:true}),/changed while it was being moved/);
 assert.equal(await fs.readFile(file,'utf8'),'one, and more');assert.deepEqual(await names(d),[]);
});
test('a Markdown file whose pictures folder is in use is neither moved nor lost',async t=>{
 const root=await folder(t),from=path.join(root,'Pics.assets'),rm=fs.rm,rename=fs.rename;await items(root);const before=await content(root);
 t.mock.method(fs,'rm',async(file,options)=>{if(file===from)throw refusal('EBUSY');return rm(file,options);});
 t.mock.method(fs,'rename',async(a,b)=>{if(a===from)throw refusal('EBUSY');return rename(a,b);});
 await assert.rejects(copy(path.join(root,'Pics.md'),path.join(root,'New.md'),{move:true}),{code:'EBUSY'});
 assert.deepEqual(await content(root),before);
});
test('a Markdown copy that cannot be finished leaves no pictures folder behind',async t=>{
 const root=await folder(t);await items(root);const before=await content(root),target=path.join(root,'New.md'),rename=fs.rename;
 t.mock.method(fs,'rename',async(a,b)=>{if(b===target)throw refusal('ENOSPC');return rename(a,b);});
 for(const options of [{move:true},{duplicate:true}])await assert.rejects(copy(path.join(root,'Pics.md'),target,options),{code:'ENOSPC'});
 assert.deepEqual(await content(root),before);
});
