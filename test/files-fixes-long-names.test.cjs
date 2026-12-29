// Notes with names up to the longest a drive takes: saving, renaming and deleting work, and the temporary files are short and covered.
const {test}=require('node:test'),assert=require('node:assert/strict'),raw=require('node:fs'),fs=require('node:fs/promises'),path=require('node:path');
require('./helpers/plain-rename.cjs');
const {folder,refusal}=require('./helpers/files-fixes.cjs');
const {replaceIfUnchanged,withFileLock}=require('../src/main/guarded-write.cjs'),{NmSessions}=require('../src/archive/nm-session.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');
const nmdoc=require('../src/archive/nm-document.cjs'),seal=require('../src/archive/nm-seal.cjs'),{beside,shortName}=require('../src/archive/short-names.cjs'),{pack}=require('../src/archive/nm-pack.cjs');
const long=(length,ext,letter='a')=>letter.repeat(length-ext.length)+ext,LENGTHS=[205,230,255];
async function setup(t){
 const dir=await folder(t,'long'),notes=path.join(dir,'n'),bin=path.join(dir,'bin');await fs.mkdir(notes);await fs.mkdir(bin);
 const store=new NotesStore(path.join(dir,'library'),path.join(dir,'recovery'));let n=0;
 // The app's own delete, with a stand-in for the Recycle Bin.
 const trash=async file=>{const item=await store.captureDeleted(file);await fs.rename(file,path.join(bin,'t'+ ++n));await store.finishDeleted(item);return item.id;};
 const actions=require('../src/main/file-actions.cjs')(path.join(dir,'history'),trash,{restoreDeleted:id=>store.restoreDeleted(id)});
 return {dir,notes,actions,sessions:new NmSessions({workRoot:path.join(dir,'open'),packImpl:pack,setTimer:()=>null,clearTimer:()=>{}}),left:()=>raw.readdirSync(notes)};
}
for(const length of LENGTHS)test('a Markdown file with '+length+' characters in its name is saved, renamed, deleted and restored',async t=>{
 const h=await setup(t),file=path.join(h.notes,long(length,'.md')),other=path.join(h.notes,long(length,'.md','b'));
 await replaceIfUnchanged(file,Buffer.from('one'),null);await replaceIfUnchanged(file,Buffer.from('two'),Buffer.from('one'));
 await assert.rejects(replaceIfUnchanged(file,Buffer.from('three'),Buffer.from('one')),/changed while/);
 await h.actions.rename(file,other);assert.deepEqual(h.left(),[path.basename(other)]);
 await h.actions.trash(other);assert.deepEqual(h.left(),[]);
 await h.actions.step('undo');assert.equal(await fs.readFile(other,'utf8'),'two');
 await h.actions.rename(other,path.join(h.notes,'Short.md'));assert.deepEqual(h.left(),['Short.md']);
});
for(const length of LENGTHS)test('a note with '+length+' characters in its name is saved, renamed, deleted and restored',async t=>{
 const h=await setup(t),file=path.join(h.notes,long(length,'.nm')),other=path.join(h.notes,long(length,'.nm','b'));
 await h.sessions.save({id:'long',text:'# One\n',assets:{},meta:{}},file,{pack:true});
 const {doc}=await h.sessions.openDocument(file);await h.sessions.save({...doc,text:'# Two\n'},file,{pack:true});await h.sessions.closeAll();
 await nmdoc.compact(file,{workRoot:path.join(h.dir,'open')});assert.deepEqual(h.left(),[path.basename(file)]);
 await h.actions.rename(file,other);await h.actions.trash(other);assert.deepEqual(h.left(),[]);
 await h.actions.step('undo');assert.equal((await nmdoc.read(other)).text,'# Two\n');assert.deepEqual(h.left(),[path.basename(other)]);
});
test('only the case of a long name changes',{skip:!['win32','darwin'].includes(process.platform)&&'names differ by case here'},async t=>{
 const h=await setup(t),file=path.join(h.notes,long(255,'.md')),upper=path.join(h.notes,long(255,'.md','A'));await fs.writeFile(file,'text');
 await h.actions.rename(file,upper);assert.deepEqual(h.left(),[path.basename(upper)]);
});
test('a new project with a long name is made',async t=>{
 const h=await setup(t),file=path.join(h.notes,long(255,'.nmpr'));await require('../src/archive/nm-project.cjs').writeNew(file);
 assert.deepEqual(h.left(),[path.basename(file)]);await assert.rejects(require('../src/archive/nm-project.cjs').writeNew(file),{code:'EEXIST'});
});
test('one lock for a long name, whatever its case, and the released name for one that fits',async t=>{
 const {notes}=await setup(t),file=path.join(notes,long(250,'.md')),seen=[];let active=0,most=0;
 const upper=['win32','darwin'].includes(process.platform)?path.join(notes,long(250,'.md','A')):file;
 await Promise.all([file,upper,file].map(name=>withFileLock(name,async()=>{most=Math.max(most,++active);seen.push(...raw.readdirSync(notes).filter(name=>!name.endsWith('.tmp')));await new Promise(done=>setTimeout(done,30));active--;})));
 assert.equal(most,1);assert.deepEqual([...new Set(seen)],[shortName(path.basename(file))+'.notemind-lock']);
 const plain=path.join(notes,'Note.md');await withFileLock(plain,async()=>assert.deepEqual(raw.readdirSync(notes),['Note.md.notemind-lock']));
 assert.equal(path.basename(beside(path.join(notes,long(241,'.md')),'.notemind-lock')).length,255);
});
test('the short temporary file of a protected note is encrypted',async t=>{
 const h=await setup(t),file=path.join(h.notes,long(250,'.nm'));t.after(()=>seal.forgetAll());
 await h.sessions.save({id:'long',text:'# quetzal\n',assets:{},meta:{}},file,{pack:true});await h.sessions.closeAll();
 const salt=await seal.create('pw',{kdf:{logN:10,r:8,p:1}});await seal.rewrite(file,salt);
 // Its next full rewrite, stopped before the finished temporary file takes the note's place.
 const rename=fs.rename,temps=[],mock=t.mock.method(fs,'rename',async(from,to)=>{if(to===file){temps.push([path.basename(from),raw.readFileSync(from).subarray(0,8)]);throw refusal('ENOSPC');}return rename(from,to);});
 await assert.rejects(nmdoc.compact(file,{workRoot:path.join(h.dir,'open')}),{code:'ENOSPC'});mock.mock.restore();
 assert.equal(temps.length,1);assert.match(temps[0][0],/^\.nm-[0-9a-f]{32}\.[0-9a-f]{8}\.tmp$/);assert.ok(temps[0][1].equals(seal.MAGIC),'encrypted');
 assert.deepEqual(h.left(),[path.basename(file)]);assert.equal((await nmdoc.read(file)).text,'# quetzal\n');
 // Another file's short name is not taken for this note's.
 assert.equal(seal.coverOf(path.join(h.notes,shortName('Other.nm')+'.0123abcd.tmp')),null);
});
