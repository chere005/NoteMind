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
 for(const beside of ['anna@'+'example.com','//example.com/x','mailto:a@'+'b.de']){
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
// B.md was deleted earlier and its B.assets is still there. A.md takes the name B.md: its pictures stay in A.assets.
async function besideLeftover(t,link='A.assets/map.png'){
 const {dir,file}=await pics(t,'A.md','![m]('+link+')\n'),sub=path.join(dir,'sub'),now=path.join(dir,'B.md');await fs.mkdir(sub);await fs.mkdir(path.join(dir,'B.assets'));await fs.writeFile(path.join(dir,'B.assets','old.png'),Buffer.concat([PNG,PNG]));
 await copy(file,now,{move:true});assert.equal(await shown(now),1);return {dir,sub,now,to:path.join(sub,'B.md')};
}
test('a file renamed beside a leftover pictures folder takes its own pictures along when it is moved, and back',async t=>{
 for(const link of ['A.assets/map.png','./A.assets/map.png','a.assets/map.png',...(windows?['A.assets\\map.png']:[])]){
  const {dir,sub,now,to}=await besideLeftover(t,link).catch(error=>{if(link[0]==='a'&&!windows)return {};throw error;});if(!dir)continue;   // a drive that tells upper from lower case
  await copy(now,to,{move:true});assert.equal(await shown(to),1,link);assert.deepEqual(await names(dir),['B.assets','B.assets/old.png','sub','sub/A.assets','sub/A.assets/map.png','sub/B.md']);
  await copy(to,now,{move:true});assert.equal(await shown(now),1,link);assert.deepEqual(await names(dir),['A.assets','A.assets/map.png','B.assets','B.assets/old.png','B.md','sub']);
  // Another name in the same folder: the leftover folder is not the file's, and stays.
  await copy(now,path.join(dir,'C.md'),{move:true});assert.equal(await shown(path.join(dir,'C.md')),1);assert.ok(await there(path.join(dir,'B.assets','old.png')));assert.equal(await there(path.join(dir,'C.assets')),false);
 }
});
test('a picture added after such a rename moves along too',async t=>{
 const {dir,now,to}=await besideLeftover(t),added=Buffer.concat([PNG,Buffer.from('new')]),doc=await prepareMode({text:'![m](A.assets/map.png)\n\n![n](assets/n.png)\n',assets:{'assets/n.png':b64(added)}},now);await fs.writeFile(now,modeBytes(doc));assert.equal(await shown(now),2);
 await copy(now,to,{move:true});assert.equal(await shown(to),2);assert.equal(await there(path.join(dir,'A.assets')),false);assert.equal(await there(path.join(dir,'B.assets')),false);
 await copy(to,now,{move:true});assert.equal(await shown(now),2);
});
test('a pictures folder that another file has or shows stays with that file',async t=>{
 for(const [name,text] of [['A.md','a new file of that name'],['Other.markdown','![m](A.assets/map.png)']]){
  const {dir,now,to}=await besideLeftover(t),other=path.join(dir,name);await fs.writeFile(other,text);await copy(now,to,{move:true});
  assert.ok(await there(path.join(dir,'A.assets','map.png')),name);assert.equal(await shown(other),name==='A.md'?0:1);
  // The last file that shows them takes them, and the links of both are whole again.
  if(name!=='A.md'){await copy(other,path.join(dir,'sub',name),{move:true});assert.deepEqual([await shown(to),await shown(path.join(dir,'sub',name))],[1,1]);}
 }
});
test('such a file is not moved where another folder has the name of its pictures folder, and a picture in use stops the move',async t=>{
 const {dir,sub,now,to}=await besideLeftover(t),before=await names(dir);await fs.mkdir(path.join(sub,'A.assets'));
 await assert.rejects(copy(now,to,{move:true}),error=>error.code==='EEXIST'&&error.path===path.join(sub,'A.assets'));await fs.rmdir(path.join(sub,'A.assets'));assert.deepEqual(await names(dir),before);
 // The second of its two folders cannot be copied: the first copy goes again.
 await fs.writeFile(now,'![m](A.assets/map.png) ![o](B.assets/old.png)\n');
 t.mock.method(fs,'cp',(from,...rest)=>path.basename(from)==='A.assets'?Promise.reject(Object.assign(Error('in use'),{code:'EBUSY'})):cp(from,...rest));
 await assert.rejects(copy(now,to,{move:true}),{code:'EBUSY'});t.mock.restoreAll();assert.deepEqual(await names(dir),before);assert.equal(await shown(now),2);
 // Or it cannot be taken out of the way: both are whole at the old place.
 if(windows){const held=await fs.open(path.join(dir,'A.assets','map.png'),'r');try{await copy(now,to,{move:true}).then(()=>assert.fail('moved'),()=>{});}finally{await held.close();}assert.equal(await shown(now),2);assert.deepEqual(await names(dir),before);}
 await copy(now,to,{move:true});assert.equal(await shown(to),2);
});
test('on Windows such a pictures folder can be a junction',{skip:!windows},async t=>{
 const {dir,now,to}=await besideLeftover(t),real=path.join(dir,'Real pictures'),own=path.join(dir,'A.assets');await fs.rename(own,real);await fs.symlink(real,own,'junction');
 await copy(now,to,{move:true});assert.ok(await there(path.join(dir,'sub','A.assets','map.png')));assert.equal(await there(own),false);assert.ok((await fs.lstat(path.join(dir,'sub','A.assets'))).isSymbolicLink());assert.ok(await there(path.join(real,'map.png')));
});
// The same through Undo and Redo, which take back what the step did, whatever lies beside the file by then.
const history=dir=>require('../src/main/file-actions.cjs')(path.join(dir,'..',path.basename(dir)+'-backup'),async()=>{});
const picture=async(dir,folder,text='x')=>{await fs.mkdir(path.join(dir,folder),{recursive:true});await fs.writeFile(path.join(dir,folder,'m.png'),Buffer.concat([PNG,Buffer.from(text)]));};
async function room(t){const {dir}=await pics(t,'unused.md','');await fs.rm(path.join(dir,'unused.md'));await fs.rm(path.join(dir,'unused.assets'),{recursive:true,force:true});const sub=path.join(dir,'sub');await fs.mkdir(sub);const files=history(dir);return {dir,sub,files,at:(...name)=>path.join(dir,...name),write:(name,text)=>fs.writeFile(path.join(dir,name),text)};}
test('Undo and Redo of a move take exactly the pictures folders it took',async t=>{
 // A file in the other folder has the name of the pictures folder, or a dead link into it.
 for(const [name,text] of [['README.md','plain'],['Other.md','![m](README.assets/none.png)']]){
  const {dir,sub,files,at,write}=await room(t);await write('README.md','![m](README.assets/m.png)\n');await picture(dir,'README.assets');await picture(dir,'B.assets','old');await fs.writeFile(path.join(sub,name),text);
  const states=[await names(dir)];await files.rename(at('README.md'),at('B.md'));states.push(await names(dir));await files.rename(at('B.md'),at('sub','B.md'));states.push(await names(dir));assert.equal(await shown(at('sub','B.md')),1);
  for(const which of ['undo','redo','undo'])  {await files.step(which);assert.deepEqual(await names(dir),states[which==='undo'?1:2],name+' '+which);assert.equal(await shown(which==='undo'?at('B.md'):at('sub','B.md')),1);}
  await files.step('undo');assert.deepEqual(await names(dir),states[0]);assert.equal(await shown(at('README.md')),1);
 }
 // Two files that share a folder, both moved, one taken back at a time.
 const {dir,files,at,write}=await room(t);await write('X.md','![m](S.assets/m.png)');await write('Y.md','![m](S.assets/m.png)');await picture(dir,'S.assets');const before=await names(dir);
 await files.rename(at('X.md'),at('sub','X.md'));await files.rename(at('Y.md'),at('sub','Y.md'));assert.deepEqual([await shown(at('sub','X.md')),await shown(at('sub','Y.md'))],[1,1]);
 await files.step('undo');assert.equal(await shown(at('Y.md')),1);await files.step('undo');assert.equal(await shown(at('X.md')),1);assert.deepEqual(await names(dir),before);
});
test('Undo leaves a folder in the other place that the move did not bring',async t=>{
 const {dir,sub,files,at,write}=await room(t);await write('A.md','a');await write('C.md','![m](A.assets/m.png)');await picture(dir,'A.assets');await picture(sub,'A.assets','other');const before=await names(dir);
 await files.rename(at('C.md'),at('sub','C.md')).then(()=>files.step('undo'),error=>assert.equal(error.code,'EEXIST'));assert.deepEqual(await names(dir),before);assert.equal(await shown(at('C.md')),1);
 const two=await room(t);await two.write('C.md','![m](A.assets/gone.png)');await picture(two.sub,'A.assets');const start=await names(two.dir);
 await two.files.rename(two.at('C.md'),two.at('sub','C.md'));await two.files.step('undo');assert.deepEqual(await names(two.dir),start);
});
test('a picture added after the move comes back with Undo, beside the leftover folder',async t=>{
 const {dir,files,at,write}=await room(t);await write('A.md','![m](A.assets/m.png)\n');await picture(dir,'A.assets');await picture(dir,'B.assets','old');await write('B 2.md','has this name');
 await files.rename(at('A.md'),at('B.md'));await files.rename(at('B.md'),at('sub','B.md'));
 const doc=await prepareMode({text:'![m](A.assets/m.png)\n\n![n](assets/n.png)\n',assets:{'assets/n.png':b64(Buffer.concat([PNG,Buffer.from('new')]))}},at('sub','B.md'));await fs.writeFile(at('sub','B.md'),modeBytes(doc));assert.equal(await shown(at('sub','B.md')),2);
 await files.step('undo');assert.equal(await shown(at('B.md')),2);assert.ok(await there(at('B 3.assets')));assert.deepEqual(await names(at('B.assets')),['m.png']);assert.equal(await there(at('sub','B.assets')),false);
 await files.step('redo');assert.equal(await shown(at('sub','B.md')),2);await files.step('undo');assert.equal(await shown(at('B.md')),2);assert.deepEqual(await names(at('B.assets')),['m.png']);
});
test('a file takes its own pictures folder along in every spelling of the link',async t=>{
 for(const [stem,link,extra] of [['My Trip','My%20Trip.assets','[w](https://example.org/index.php?title=M%FCnchen)'],['My Trip','My%20Trip.assets','20%ab sofort'],['R&D','R&amp;D.assets',''],['my_trip_1','my\\_trip\\_1.assets','']]){
  const {dir,sub,at,write}=await room(t);await write(stem+'.md','![o](Old.assets/m.png) ![m]('+link+'/m.png) '+extra);await picture(dir,'Old.assets','old');await picture(dir,stem+'.assets');assert.equal(await shown(at(stem+'.md')),2,stem);
  await copy(at(stem+'.md'),path.join(sub,stem+'.md'),{move:true});assert.equal(await shown(path.join(sub,stem+'.md')),2,stem+extra);
 }
 // Also with the information of a version 1 file in it, which no link names.
 const {dir,sub,at,write}=await room(t);await write('Trip.md','![o](Old.assets/m.png)');await picture(dir,'Old.assets');await fs.mkdir(at('Trip.assets'));await write('Trip.assets/notemind.json','{}');
 await copy(at('Trip.md'),path.join(sub,'Trip.md'),{move:true});assert.ok(await there(path.join(sub,'Trip.assets','notemind.json')));
});
test('a pictures folder stays beside a file that names it in any form',async t=>{
 for(const text of ['<img src="A.assets/m.png" width="300">','![m](.//A.assets/m.png)','![m](../NAME/A.assets/m.png)','[all](A.assets)','---\ncover: A.assets/m.png\n---\n','![[A.assets/m.png]]']){
  const {dir,at,write}=await room(t);await write('B.md','![m](A.assets/m.png)');await write('Other.md',text.replace('NAME',path.basename(dir)));await picture(dir,'A.assets');
  await copy(at('B.md'),at('sub','B.md'),{move:true});assert.ok(await there(at('A.assets','m.png')),text);
 }
 // A longer name that ends the same way is another folder, for a neighbour and for the file itself.
 const {dir,at,write}=await room(t);await write('Trip.md','![m](2026%20Trip.assets/m.png)');await write('Extra 2026 Trip.md','![m](Extra%202026%20Trip.assets/m.png)');for(const name of ['2026 Trip.assets','Extra 2026 Trip.assets','Trip.assets'])await picture(dir,name,name);
 await copy(at('Trip.md'),at('sub','Trip.md'),{move:true});assert.equal(await shown(at('sub','Trip.md')),1);assert.ok(await there(at('Trip.assets','m.png')));assert.equal(await shown(at('Extra 2026 Trip.md')),1);
});
test('a folder of that name in the other place stops a move only when a picture the file shows differs',async t=>{
 const {dir,sub,at,write}=await room(t);await write('B.md','![m](S.assets/m.png)');await picture(dir,'S.assets');await picture(sub,'S.assets');await fs.writeFile(path.join(sub,'S.assets','more.png'),PNG);
 await copy(at('B.md'),at('sub','B.md'),{move:true});assert.equal(await shown(at('sub','B.md')),1);assert.ok(await there(at('S.assets','m.png')));
 await write('C.md','![m](S.assets/m.png)');await picture(dir,'S.assets','other');await assert.rejects(copy(at('C.md'),at('sub','C.md'),{move:true}),{code:'EEXIST'});assert.equal(await shown(at('C.md')),1);
 // Into the folder of its own pictures it cannot go, and the message says so.
 await fs.rm(at('sub'),{recursive:true});const before=await names(dir);await assert.rejects(copy(at('C.md'),at('S.assets','C.md'),{move:true}),/cannot be moved into the folder of its own pictures/);assert.deepEqual(await names(dir),before);
});
