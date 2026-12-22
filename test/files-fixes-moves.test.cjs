'use strict';
// Faults a second look at moving files and Markdown pictures found: links that no longer lead to their picture after a rename or a save, pictures
// left behind, folder junctions, and what stays beside the old place while another program holds it.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),{spawn}=require('node:child_process');
const {folder,refusal,names,b64,PNG}=require('./helpers/files-fixes.cjs'),files=require('../src/archive/markdown-files.cjs'),entry=require('../src/archive/move-entry.cjs'),{copy,prepareMode,modeBytes,readMode,rewriteAll}=files;
const windows=process.platform==='win32',md=require('../src/document/document-renderer.cjs').md,rewrite=require('../src/renderer/markdown-reference-rewrite.js');
const there=file=>fs.lstat(file).then(()=>true,()=>false);
// How many of the pictures the text names are read with the file.
const shown=async file=>{const text=(await fs.readFile(file)).toString('utf8'),doc=await readMode(file,text);return Object.keys(doc.assets||{}).filter(name=>files.imageName(name)).length;};
async function pics(t,name,text,pictures=['map.png']){
 const dir=await folder(t,'moves'),file=path.join(dir,name),own=path.join(dir,files.modeFolder(file));await fs.mkdir(own);
 for(const picture of pictures)await fs.writeFile(path.join(own,picture),PNG);await fs.writeFile(file,text);return {dir,file,own};
}

const cp=fs.cp;

test('a picture beside a plain address keeps its link through a rename, a save and a removal',async t=>{
 for(const beside of ['anna@example.com','//example.com/x','mailto:a@b.de']){
  const {dir,file}=await pics(t,'Trip.md','Questions: '+beside+'\n![Map](Trip.assets/map.png)\n\n`Trip.assets/map.png`\n'),to=path.join(dir,'Holiday.md');
  assert.equal(await shown(file),1);await copy(file,to,{move:true});assert.equal(await fs.readFile(to,'utf8'),'Questions: '+beside+'\n![Map](Holiday.assets/map.png)\n\n`Trip.assets/map.png`\n');assert.equal(await shown(to),1);
  const saved=await prepareMode({text:'Questions: '+beside+' ![Map](assets/map.png)',assets:{'assets/map.png':b64(PNG)}},to);assert.match(saved.text,/\(Holiday\.assets\/map-[a-f0-9]{10}\.png\)/);
  assert.equal(rewrite.remove(md,beside+' ![p](assets/p.png) x','assets/p.png'),beside+'  x');
 }
});
test('a picture put into a file with a bracket or an entity in its name is there when it is opened again',async t=>{
 const dir=await folder(t,'moves');
 for(const name of ['1) Intro.md','a (b.md','R&amp;D.md','C# tips.md','Notes (1).md','50% off.md','Übung.md','x [y].md']){
  const file=path.join(dir,name),doc=await prepareMode({text:'![Map](assets/map.png)',assets:{'assets/map.png':b64(PNG)}},file);await fs.writeFile(file,modeBytes(doc));
  assert.equal(await shown(file),1,name);assert.doesNotMatch(doc.text,/#/);
  const to=path.join(dir,'Moved '+name);await copy(file,to,{move:true});assert.equal(await shown(to),1,to);
 }
});
test('on Windows a link with a backslash follows a rename',{skip:!windows},async t=>{
 for(const link of ['Pics.assets\\map.png','.\\Pics.assets\\map.png','Pics.assets%5Cmap.png','<Pics.assets\\map.png>']){
  const {dir,file}=await pics(t,'Pics.md','![m]('+link+')\n');assert.equal(await shown(file),1,link);const to=path.join(dir,'New (1).md');await copy(file,to,{move:true});assert.equal(await shown(to),1,link);
 }
});
test('on Windows the two Unicode forms of a name stay two names',{skip:!windows},async t=>{
 const decomposed='Café'.normalize('NFD');
 for(const [from,next,links] of [[decomposed,path.join('sub',decomposed),['café'.normalize('NFD'),decomposed]],['Pics',decomposed,['pics']],[decomposed,'café'.normalize('NFC'),['café'.normalize('NFD')]]]){
  const {dir,file}=await pics(t,from+'.md','');await fs.writeFile(file,links.map(link=>'![m]('+link+'.assets/map.png)').join('\n\n'));const before=await shown(file);assert.ok(before);
  await fs.mkdir(path.join(dir,'sub'),{recursive:true});const to=path.join(dir,next+'.md');await copy(file,to,{move:true});
  for(const [,url] of (await fs.readFile(to,'utf8')).matchAll(/\]\(([^)]*)\)/g))assert.ok(await there(path.join(path.dirname(to),decodeURIComponent(url))),url);
 }
});
test('a link in Windows-1252 with a curly quote or a dash follows a rename, and no other byte changes',async t=>{
 for(const [name,bytes] of [['Sean’s',Buffer.from('Sean\x92s','latin1')],['Berlin – Tag',Buffer.from('Berlin%20\x96%20Tag','latin1')]]){
  const {dir,file}=await pics(t,name+'.md','');const text=folder=>Buffer.concat([Buffer.from('caf\xe9 ![m](','latin1'),folder,Buffer.from('.assets/map.png) \x93x\x94','latin1')]);
  await fs.writeFile(file,text(bytes));const to=path.join(dir,'New.md');await copy(file,to,{move:true});assert.deepEqual(await fs.readFile(to),text(Buffer.from('New')));
 }
});
test('a file is not moved where another pictures folder has the name of its own',async t=>{
 const {dir,file,own}=await pics(t,'Pics.md','![m](Pics.assets/map.png)'),sub=path.join(dir,'sub');await fs.mkdir(path.join(sub,'Pics.assets'),{recursive:true});
 await assert.rejects(copy(file,path.join(sub,'Pics.md'),{move:true}),error=>error.code==='EEXIST'&&error.path===path.join(sub,'Pics.assets')&&/"Pics\.assets" already exists there/.test(error.message));
 assert.deepEqual(await names(dir),['Pics.assets','Pics.assets/map.png','Pics.md','sub','sub/Pics.assets']);
 // Without a link into its own folder there is nothing to lose, and beside its old place the links still work.
 await fs.writeFile(file,'no pictures');await copy(file,path.join(sub,'Pics.md'),{move:true});assert.ok(await there(own));
 await fs.writeFile(file,'![m](Pics.assets/map.png)');await fs.mkdir(path.join(dir,'New.assets'));await copy(file,path.join(dir,'New.md'),{move:true});assert.equal(await shown(path.join(dir,'New.md')),1);
});
test('a renamed file keeps its date and its read-only mark',async t=>{
 const {dir,file}=await pics(t,'Old.md','![m](Old.assets/map.png)'),date=new Date('2001-02-03T04:05:06Z');await fs.utimes(file,date,date);await fs.chmod(file,0o444);
 const to=path.join(dir,'New.md');await copy(file,to,{move:true});const stat=await fs.stat(to);assert.equal(stat.mtime.getTime(),date.getTime());assert.equal(stat.mode&0o200,0);assert.equal(await there(file),false);assert.equal(await shown(to),1);await fs.chmod(to,0o666);
});
// Two folders that behave like two drives.
async function drives(t){
 const root=await folder(t,'moves'),c=path.join(root,'C'),d=path.join(root,'D'),rename=fs.rename,drive=file=>path.relative(root,file).split(path.sep)[0];await fs.mkdir(c);await fs.mkdir(d);
 t.mock.method(fs,'rename',async(from,to)=>{if(drive(from)!==drive(to))throw refusal('EXDEV');return rename(from,to);});return {root,c,d};
}
test('on Windows a folder with junctions moves to another drive, and a file whose pictures folder is one can be renamed',{skip:!windows},async t=>{
 const {root,c,d}=await drives(t),notes=path.join(c,'Notes'),outside=path.join(root,'outside');await fs.mkdir(notes);await fs.mkdir(outside);await fs.writeFile(path.join(outside,'map.png'),PNG);await fs.writeFile(path.join(notes,'a.md'),'a');
 for(const [name,target] of [['self',notes],['parent',c],['outside',outside],['gone',path.join(root,'gone')]])await fs.symlink(target,path.join(notes,name),'junction');
 await entry.moveEntry(notes,path.join(d,'Notes'));assert.equal(await there(notes),false);assert.deepEqual((await fs.readdir(path.join(d,'Notes'))).sort(),['a.md','gone','outside','parent','self']);
 assert.equal(path.resolve(await fs.readlink(path.join(d,'Notes','outside'))),outside);assert.deepEqual(await fs.readdir(outside),['map.png']);
 const file=path.join(c,'Pics.md');await fs.writeFile(file,'![m](Pics.assets/map.png)');await fs.symlink(outside,path.join(c,'Pics.assets'),'junction');
 const to=path.join(c,'New.md'),before=await shown(file);await copy(file,to,{move:true});assert.equal(await shown(to),before);assert.match(await fs.readFile(to,'utf8'),/New\.assets/);assert.equal(path.resolve(await fs.readlink(path.join(c,'New.assets'))),outside);assert.equal(await there(path.join(c,'Pics.assets')),false);assert.deepEqual(await fs.readdir(outside),['map.png']);
});
test('on Windows what a running program holds at the old place goes when it ends, and a slow reader does not stop a rename',{skip:!windows,timeout:60000},async t=>{
 const every=entry.later.every;entry.later.every=200;t.after(()=>{entry.later.every=every;});
 const {c,d}=await drives(t),notes=path.join(c,'Notes'),tool=path.join(notes,'tool.exe');await fs.mkdir(notes);await fs.copyFile(process.execPath,tool);await fs.writeFile(path.join(notes,'a.md'),'a');
 const running=spawn(tool,['-e','setTimeout(()=>{},2500)'],{windowsHide:true,stdio:'ignore'}),ended=new Promise(done=>running.on('exit',done));await new Promise(done=>running.on('spawn',done));
 await entry.moveEntry(notes,path.join(d,'Notes'));assert.ok(await there(path.join(d,'Notes','tool.exe')));await ended;
 for(let n=0;n<50&&(await fs.readdir(c)).length;n++)await new Promise(done=>setTimeout(done,200));assert.deepEqual(await fs.readdir(c),[]);
 const {dir,file}=await pics(t,'Pics.md','![m](Pics.assets/map.png)'),rename=fs.rename;let handle=null;
 t.mock.method(fs,'cp',async(...args)=>{await cp(...args);const held=(await fs.readdir(args[1]))[0];handle=await fs.open(path.join(args[1],held),'r');setTimeout(()=>void handle.close(),1500);});
 await copy(file,path.join(dir,'New.md'),{move:true});assert.equal(await shown(path.join(dir,'New.md')),1);
});
test('on Windows a link with a backslash and a page or a query follows a rename as it is written',{skip:!windows},async t=>{
 for(const [link,want] of [['Pics.assets\\map.png#page=3','New.assets\\map.png#page=3'],['Pics.assets%5Cmap.png?raw=1','New.assets%5Cmap.png?raw=1'],['./Pics.assets\\map.png#p','./New.assets\\map.png#p'],['Pics.assets&#92;map.png#p','New.assets&#92;map.png#p'],['Pics.assets/sub\\map.png#p','New.assets/sub\\map.png#p']]){
  const {dir,file}=await pics(t,'Pics.md','[m]('+link+')\n'),to=path.join(dir,'New.md');await copy(file,to,{move:true});assert.equal(await fs.readFile(to,'utf8'),'[m]('+want+')\n');
 }
});
test('a file goes to where a move had to leave its pictures behind, and back',async t=>{
 const {dir,file,own}=await pics(t,'Pics.md','![m](Pics.assets/map.png)\n'),sub=path.join(dir,'sub'),to=path.join(sub,'Pics.md');await fs.mkdir(sub);await cp(own,path.join(sub,'Pics.assets'),{recursive:true});
 await copy(file,to,{move:true});assert.equal(await shown(to),1);assert.equal(await there(file),false);
 await copy(to,file,{move:true});assert.equal(await shown(file),1);
 // With other pictures under that name it is still refused.
 await fs.writeFile(path.join(sub,'Pics.assets','map.png'),Buffer.concat([PNG,PNG]));await assert.rejects(copy(file,to,{move:true}),{code:'EEXIST'});
});
test('a renamed Markdown file is read again by the library, because the links in it are new',async t=>{
 const {NotesStore}=require('../src/main/notes-store.cjs'),dir=await folder(t,'moves'),store=new NotesStore(path.join(dir,'library'));
 for(const [name,next,again] of [['Trip.md','Holiday.md',true],['Note.nm','Other.nm',false]]){
  const from=path.join(dir,name),{id}=await store.register({path:from,text:'words',assets:{}});await store.transaction(index=>{index.records[id].fileMtime=5;});
  await store.rename(from,path.join(dir,next));assert.equal((await store.record(id)).fileMtime,again?undefined:5,name);
 }
});
