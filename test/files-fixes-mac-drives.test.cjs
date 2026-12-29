// What exFAT, FAT32 and HFS+ do on macOS, injected so that it runs everywhere, and once on a real exFAT disk image: ._name files,
// decomposed names, calls that find a name only composed, no hard links, and an empty file's number that changes at the first write.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
require('./helpers/plain-rename.cjs');
const {folder,refusal,names}=require('./helpers/files-fixes.cjs');
const {copy}=require('../src/archive/markdown-files.cjs'),{moveEntry,copyChecked}=require('../src/archive/move-entry.cjs'),{claimLock}=require('../src/archive/lock-owner.cjs'),{withFileLock}=require('../src/main/guarded-write.cjs');
const composed=name=>name.normalize('NFC'),split=name=>name.normalize('NFD');
const CAFE=composed('Café.png'),MENU=composed('Menü'),LINKS='![a](Pics.assets/one.png)\n![b](Pics.assets/'+CAFE+')\n';
const attribute=text=>Buffer.concat([Buffer.from([0,5,0x16,7]),Buffer.from(text)]);
// Two folders that behave like two drives.
async function drives(t){
 const root=await folder(t,'mac-drives'),c=path.join(root,'C'),d=path.join(root,'D'),rename=fs.rename;await fs.mkdir(c);await fs.mkdir(d);
 const drive=file=>path.relative(root,file).split(path.sep)[0];
 t.mock.method(fs,'rename',async(from,to)=>{if(drive(from)!==drive(to))throw refusal('EXDEV');return rename(from,to);});
 return {c,d};
}
// A Markdown file with pictures, and a folder of notes, with one accented picture each. `form` is how the drive stores names.
async function items(dir,form=composed){
 await fs.mkdir(path.join(dir,'Pics.assets'),{recursive:true});await fs.writeFile(path.join(dir,'Pics.md'),LINKS);
 for(const name of ['one.png',CAFE])await fs.writeFile(path.join(dir,'Pics.assets',form(name)),'picture '+name);
 await fs.mkdir(path.join(dir,'Notes',form(MENU)),{recursive:true});await fs.writeFile(path.join(dir,'Notes','a.md'),'# a');await fs.writeFile(path.join(dir,'Notes',form(MENU),form(CAFE)),'deep');
}
// Every item with composed names, and what the files hold.
async function content(dir){const out={};for(const name of await names(dir)){const file=path.join(dir,name);out[composed(name)]=(await fs.stat(file)).isDirectory()?'folder':(await fs.readFile(file)).toString('base64');}return out;}
async function everything(dir){const out=[];for(const entry of await fs.readdir(dir,{withFileTypes:true})){const file=path.join(dir,entry.name);out.push(file);if(entry.isDirectory())out.push(...await everything(file));}return out;}
const platform=(t,name)=>{const real=Object.getOwnPropertyDescriptor(process,'platform');Object.defineProperty(process,'platform',{...real,value:name});t.after(()=>Object.defineProperty(process,'platform',real));};
const moveBoth=async(from,to)=>{for(const name of ['Pics.md','Empty.md'])if(name==='Pics.md'||await fs.lstat(path.join(from,name)).catch(()=>null))await copy(path.join(from,name),path.join(to,name),{move:true});await moveEntry(path.join(from,'Notes'),path.join(to,'Notes'));};
// Run `after` on what each fs.cp has made, as the drive it lands on would.
function arriving(t,after){const cp=fs.cp;return t.mock.method(fs,'cp',async(from,to,options)=>{await cp(from,to,options);await after(to);});}

test('attribute files the drive adds or holds neither stop a move nor travel with it',async t=>{
 const {c,d}=await drives(t);platform(t,'darwin');await items(c);const before=await content(c);
 for(const file of await everything(c))await fs.writeFile(path.join(path.dirname(file),'._'+path.basename(file)),attribute('source'));
 // The user's own: one with nothing beside it, one that is not an attribute file.
 await fs.writeFile(path.join(c,'Notes','._lone'),attribute('mine'));await fs.writeFile(path.join(c,'Notes','._a.md'),'my text');
 arriving(t,async to=>{if((await fs.stat(to)).isDirectory())for(const file of await everything(to))await fs.writeFile(path.join(path.dirname(file),'._'+path.basename(file)),attribute('target'),{flag:'wx'}).catch(error=>{if(error.code!=='EEXIST')throw error;});});
 for(const name of ['Pics.md','Pics.assets','Notes'])await moveEntry(path.join(c,name),path.join(d,name));
 const after=await content(d),kept=Object.fromEntries(Object.entries(after).filter(([name])=>!path.posix.basename(name).startsWith('._')||/Notes\/\._(lone|a\.md)$/.test(name)));
 assert.deepEqual(kept,{...before,'Notes/._lone':attribute('mine').toString('base64'),'Notes/._a.md':Buffer.from('my text').toString('base64')});
 assert.equal(Object.values(after).includes(attribute('source').toString('base64')),false);
 assert.deepEqual((await names(c)).filter(name=>!path.posix.basename(name).startsWith('._')),[]);
});
test('names that arrive decomposed are the same names, and two alike are not taken for one',async t=>{
 const {c,d}=await drives(t);await items(c);const before=await content(c);
 const arrival=arriving(t,async to=>{for(const file of (await everything(to)).reverse()){const name=path.basename(file);if(split(name)===name)continue;const spare=path.join(path.dirname(file),'spare');await fs.rename(file,spare);await fs.rename(spare,path.join(path.dirname(file),split(name)));}});
 await moveBoth(c,d);assert.deepEqual(await content(d),before);assert.deepEqual(await names(c),[]);
 // A drive that lists both forms (not APFS), and a target that keeps only one of them: nothing is removed.
 const twins=path.join(c,'Twins');await fs.mkdir(twins);for(const form of [composed,split])await fs.writeFile(path.join(twins,form(CAFE)),'same');
 arrival.mock.restore();const readdir=fs.readdir;t.mock.method(fs,'readdir',async(dir,options)=>dir===twins?[composed(CAFE),split(CAFE)]:readdir(dir,options));
 t.mock.method(fs,'cp',async(_,to)=>{await fs.mkdir(to);await fs.writeFile(path.join(to,CAFE),'same');});
 await assert.rejects(moveEntry(twins,path.join(d,'Twins')),/changed while it was being moved/);
 assert.equal(await fs.readFile(path.join(twins,CAFE),'utf8'),'same');assert.equal((await names(d)).some(name=>name.includes('Twins')||name.endsWith('.tmp')),false);
});
// Two drives that list names decomposed and find them only composed for `calls`. fs.rm passes over what it cannot unlink.
function composedOnly(t,calls,source){
 const there=file=>fs.lstat(file).then(()=>true,()=>false),other=file=>path.join(path.dirname(file),split(path.basename(file)));
 for(const call of new Set([...calls,'rename'])){
  const real=fs[call];
  t.mock.method(fs,call,async(file,...args)=>{
   const name=path.basename(file);let at=file;
   if(calls.includes(call)&&!name.endsWith('.notemind-lock')){   // a lock is made under the name it is removed by
    if(name!==composed(name)&&await there(file))throw refusal('ENOENT');
    if(name!==split(name)&&await there(other(file)))at=other(file);
   }
   if(call==='rename'&&file.startsWith(source+path.sep)!==args[0].startsWith(source+path.sep))throw refusal('EXDEV');
   return real(at,...args);
  });
 }
 const rm=fs.rm;
 if(calls.includes('unlink'))t.mock.method(fs,'rm',async(file,options)=>{if((await fs.readdir(file,{recursive:true}).catch(()=>[])).some(name=>name!==composed(name)))throw refusal('ENOTEMPTY');return rm(file,options);});
}
for(const [drive,calls] of [['exFAT',['unlink','rmdir']],['FAT32',['rename']]])test(drive+': accented names are moved away and nothing of them stays',async t=>{
 const root=await folder(t,'mac-drives'),c=path.join(root,'C'),d=path.join(root,'D');await fs.mkdir(d);await items(c,split);
 await fs.writeFile(path.join(c,split(CAFE)),'single');await fs.writeFile(path.join(c,split(MENU+'.md')),'# m');const before=await content(c);
 composedOnly(t,calls,c);
 await moveBoth(c,d);await moveEntry(path.join(c,split(CAFE)),path.join(d,split(CAFE)));await copy(path.join(c,split(MENU+'.md')),path.join(d,'m.md'),{move:true});
 t.mock.restoreAll();assert.deepEqual(await fs.readdir(c),[]);
 before['m.md']=before[composed(MENU+'.md')];delete before[composed(MENU+'.md')];assert.deepEqual(await content(d),before);
});
test('a name clash in the copy leaves no temporary folder',async t=>{
 const {c,d}=await drives(t);await items(c);const before=await content(c);
 t.mock.method(fs,'cp',async(_,to)=>{await fs.mkdir(to);await fs.writeFile(path.join(to,'a'),'a');throw refusal('ERR_FS_CP_EEXIST');});
 await assert.rejects(moveEntry(path.join(c,'Notes'),path.join(d,'Notes')),{code:'ERR_FS_CP_EEXIST'});
 await assert.rejects(copy(path.join(c,'Pics.md'),path.join(d,'New.md'),{move:true}),{code:'ERR_FS_CP_EEXIST'});
 assert.deepEqual(await fs.readdir(d),[]);assert.deepEqual(await content(c),before);
});
test('a folder that is already there is neither merged into nor removed',async t=>{
 const root=await folder(t,'mac-drives'),source=path.join(root,'from'),target=path.join(root,'to');
 for(const dir of [source,target])await fs.mkdir(dir);await fs.writeFile(path.join(source,'a'),'a');await fs.writeFile(path.join(target,'theirs'),'theirs');
 await assert.rejects(copyChecked(source,target),{code:'EEXIST'});
 assert.deepEqual(await fs.readdir(target),['theirs']);assert.deepEqual((await fs.readdir(root)).sort(),['from','to']);
});
// No hard links, and an empty file has a number of its own until something is written to it. `write` replaces the lock's write.
function temporaryNumbers(t,lock,write){
 const open=fs.open,lstat=fs.lstat,temporary=stat=>{if(!stat.size)stat.ino+=1000000n;return stat;};
 t.mock.method(fs,'lstat',async(file,options)=>file===lock?temporary(await lstat(file,options)):lstat(file,options));
 t.mock.method(fs,'link',async()=>{throw refusal('ENOTSUP');});
 t.mock.method(fs,'open',async(file,flags,...args)=>{
  const handle=await open(file,flags,...args);if(file!==lock||flags!=='wx')return handle;
  return {close:()=>handle.close(),writeFile:data=>write?write(handle,data):handle.writeFile(data),stat:async options=>temporary(await handle.stat(options))};
 });
}
test('without hard links a file can be saved again and again',async t=>{
 const file=path.join(await folder(t,'mac-drives'),'Note.md'),lock=file+'.notemind-lock';temporaryNumbers(t,lock);
 for(let save=0;save<3;save++){await withFileLock(file,()=>fs.writeFile(file,'save '+save));await assert.rejects(fs.lstat(lock),{code:'ENOENT'});}
});
test('a lock whose write fails is removed when it is this one, and only then',async t=>{
 const root=await folder(t,'mac-drives'),lock=path.join(root,'x.lock'),theirs='{"pid":1,"host":"other"}',full=()=>{throw refusal('ENOSPC');};let write;
 temporaryNumbers(t,lock,(handle,data)=>write(handle,data));
 for(const [state,run,stays] of [
  ['empty',full,false],
  ['half written',async(handle,data)=>{await handle.writeFile(data.slice(0,9));full();},false],
  ['replaced by another',async()=>{await fs.unlink(lock);await fs.writeFile(lock,theirs);full();},true],
  ['written over by another',async()=>{await fs.writeFile(lock,theirs);full();},true],
 ]){
  write=run;await assert.rejects(claimLock(lock,{io:fs,busy:'busy'}),{code:'ENOSPC'},state);
  assert.deepEqual(await fs.readdir(root),stays?['x.lock']:[],state);await fs.rm(lock,{force:true});
 }
});

// A tree as it is, links not followed: {name: 'link to', 'folder mode', or the bytes and mode}.
async function tree(dir,under=''){const out={};for(const entry of await fs.readdir(path.join(dir,under),{withFileTypes:true})){const name=path.join(under,entry.name),file=path.join(dir,name),mode=(await fs.lstat(file)).mode&0o777;
 if(entry.isSymbolicLink())out[name]='link '+await fs.readlink(file);else if(entry.isDirectory())Object.assign(out,{[name]:'folder '+mode},await tree(dir,name));else out[name]=mode+' '+(await fs.readFile(file)).toString('hex');}return out;}
test('links to folders that lead back are moved as links, and the move ends',{timeout:90000},async t=>{
 const root=await folder(t,'mac-drives'),from=path.join(root,'C'),to=path.join(root,'D');await fs.mkdir(to);
 const loops=async dir=>{await fs.mkdir(path.join(dir,'p'),{recursive:true});await fs.mkdir(path.join(dir,'q'));for(const [name,at] of [['a','.'],['b','.'],['p/l','../q'],['q/l','../p']])await fs.symlink(at,path.join(dir,name),'dir');};
 try{await loops(path.join(from,'Loops'));}catch(error){if(error.code!=='EPERM')throw error;t.skip('this user may not make links');return;}
 await loops(path.join(from,'Pics.assets'));await fs.writeFile(path.join(from,'Pics.md'),'![a](Pics.assets/a.png)\n');const before=await tree(from);
 // In a process of its own: a walk that follows the links never ends, and is stopped with it.
 execFileSync(process.execPath,['-e',`const fs=require('node:fs/promises'),path=require('node:path'),[src,from,to]=process.argv.slice(1),rename=fs.rename;
  fs.rename=async(a,b)=>{if(path.basename(a)==='Loops'&&path.dirname(b)===to)throw Object.assign(Error('EXDEV'),{code:'EXDEV'});return rename(a,b);};
  (async()=>{await require(src+'/move-entry.cjs').moveEntry(path.join(from,'Loops'),path.join(to,'Loops'));await require(src+'/markdown-files.cjs').copy(path.join(from,'Pics.md'),path.join(to,'Pics.md'),{move:true});})();`,
  path.join(__dirname,'../src/archive'),from,to],{timeout:30000,killSignal:'SIGKILL',stdio:'pipe',windowsHide:true});
 assert.deepEqual(await tree(to),before);assert.deepEqual(await fs.readdir(from),[]);
});
test('a .md in another encoding moves and is renamed with every byte but its links as it was',async t=>{
 const root=await folder(t,'mac-drives'),utf16=(text,big)=>{const out=Buffer.from('\ufeff'+text,'utf16le');return big?out.swap16():out;};
 const kinds={latin:name=>Buffer.from('caf\xe9 \r\n![a]('+name+'.assets/\xe9.png)\r\n','latin1'),'utf-16':name=>utf16('café\r\n![a]('+name+'.assets/é.png)\r\n'),'utf-16 big':name=>utf16('café\n![a]('+name+'.assets/é.png)\n',true),
  'utf-8 with a bad byte':name=>Buffer.concat([Buffer.from([0xff]),Buffer.from('é\n![a]('+name+'.assets/é.png)\n')]),'no link':()=>Buffer.from([0x63,0x61,0x66,0xe9,0x80,0x0d]),'odd utf-16':()=>Buffer.from([0xff,0xfe,0x41])};
 for(const [kind,bytes] of Object.entries(kinds)){
  const dir=path.join(root,kind),other=path.join(dir,'other'),own=kind==='utf-8 with a bad byte'?composed('Übung'):'Pics';await fs.mkdir(other,{recursive:true});
  await fs.writeFile(path.join(dir,own+'.md'),bytes(own));await fs.mkdir(path.join(dir,own+'.assets'));await fs.writeFile(path.join(dir,own+'.assets',composed('é.png')),'p');
  await copy(path.join(dir,own+'.md'),path.join(other,own+'.md'),{move:true});assert.deepEqual(await fs.readFile(path.join(other,own+'.md')),bytes(own),kind+': moved');
  await copy(path.join(other,own+'.md'),path.join(other,'New.md'),{move:true});assert.deepEqual(await fs.readFile(path.join(other,'New.md')),bytes('New'),kind+': renamed');
  assert.equal(await fs.readFile(path.join(other,'New.assets',composed('é.png')),'utf8'),'p');
 }
});
test('a repointed link keeps its escapes, query and fragment, and one that needs no change its spelling',async t=>{
 const root=await folder(t,'mac-drives'),other=path.join(root,'other'),name=process.platform==='win32'?'N #(1)':'N #?(1)',as=process.platform==='win32'?'N%20%23%281%29':'N%20%23%3F%281%29';
 const text=own=>['![a]('+own+'.assets/a%23b.png)','![b]('+own+'.assets/q%3Fz.png)','![c]('+own+'.assets/a%29.png)','![d](./'+own+'.assets/a\\).png "t")','![e](<'+own+'.assets/a b (.png>)','![f]('+own+'.assets/x.png?v=%23#top)','[g][r]','','[r]: '+own+'.assets/a%2523.png',''].join('\n');
 await fs.mkdir(other);await fs.writeFile(path.join(root,'Pics.md'),text('Pics'));await fs.mkdir(path.join(root,'Pics.assets'));await fs.writeFile(path.join(root,'Pics.assets','a#b.png'),'p');
 await copy(path.join(root,'Pics.md'),path.join(other,'Pics.md'),{move:true});assert.equal(await fs.readFile(path.join(other,'Pics.md'),'utf8'),text('Pics'));
 await copy(path.join(other,'Pics.md'),path.join(other,name+'.md'),{move:true});assert.equal(await fs.readFile(path.join(other,name+'.md'),'utf8'),text(as));
 await copy(path.join(other,name+'.md'),path.join(other,'Back.md'),{move:true});assert.equal(await fs.readFile(path.join(other,'Back.md'),'utf8'),text('Back'));
});
test('a link follows a rename whichever way its slash is written, and to the other Unicode form of the name',async t=>{
 const root=await folder(t,'mac-drives'),file=name=>path.join(root,name+'.md'),slashes=['/','%2F','%2f','\\/','&#47;','&#x2F;','&sol;'];
 const text=own=>slashes.map(slash=>'![a]('+own+'.assets'+slash+'one.png?v=1)').join('\n')+'\n';
 await fs.writeFile(file('Pics'),text('Pics'));await fs.mkdir(path.join(root,'Pics.assets'));await fs.writeFile(path.join(root,'Pics.assets','one.png'),'p');
 await copy(file('Pics'),file('New'),{move:true});assert.equal(await fs.readFile(file('New'),'utf8'),text('New'));
 // The same folder under the other form of its name, as a drive that knows both as one gives it.
 const nfc=composed('Café'),nfd=split('Café'),dirs=[path.join(root,'a'),path.join(root,'b')];for(const dir of dirs)await fs.mkdir(dir);
 for(const [n,[from,to]] of [[nfc,nfd],[nfd,nfc]].entries()){
  const at=path.join(dirs[n],from+'.md'),then=path.join(root,'to-'+n);await fs.mkdir(then);
  await fs.writeFile(at,'![a]('+from+'.assets/one.png)');await fs.mkdir(path.join(dirs[n],from+'.assets'));await fs.writeFile(path.join(dirs[n],from+'.assets','one.png'),'p');
  await copy(at,path.join(then,to+'.md'),{move:true});assert.equal(await fs.readFile(path.join(then,to+'.md'),'utf8'),'![a]('+encodeURI(to)+'.assets/one.png)');
 }
});
test('a file that cannot be deleted ends a move at once, however deep it is',{skip:process.platform!=='darwin'&&'needs the lock of the Finder'},async t=>{
 const {c,d}=await drives(t),deep=path.join(c,'Top','a','b'),file=path.join(deep,'locked.md');await fs.mkdir(deep,{recursive:true});await fs.writeFile(file,'keep');
 execFileSync('/usr/bin/chflags',['uchg',file],{windowsHide:true});t.after(()=>{try{execFileSync('/usr/bin/chflags',['-R','nouchg',c],{windowsHide:true});}catch{}});const before=await tree(c),start=Date.now();
 await assert.rejects(moveEntry(path.join(c,'Top'),path.join(d,'Top')));
 execFileSync('/usr/bin/chflags',['-R','nouchg',c],{windowsHide:true});
 assert.ok(Date.now()-start<5000,'took '+(Date.now()-start)+' ms');assert.deepEqual(await tree(c),before);assert.deepEqual(await fs.readdir(d),[]);
});
test('read-only folders move to another drive with their permissions, and a failed move leaves them',{skip:process.platform==='win32'&&'no folder permissions'},async t=>{
 const made=[];t.after(async()=>{for(const file of made)await fs.chmod(file,0o755).catch(()=>{});});   // before the folder is removed
 const {c,d}=await drives(t),top=path.join(c,'Top');for(const dir of [c,d])made.push(path.join(dir,'Top'),path.join(dir,'Top','ro'));
 await fs.mkdir(path.join(top,'ro'),{recursive:true});await fs.writeFile(path.join(top,'ro','keep.md'),'keep');await fs.chmod(path.join(top,'ro'),0o555);await fs.chmod(top,0o555);
 const before=await tree(c),rm=fs.rm,mock=t.mock.method(fs,'rm',async(file,options)=>{if(path.dirname(file)===c)throw refusal('EBUSY');return rm(file,options);});
 await assert.rejects(moveEntry(top,path.join(d,'Top')),{code:'EBUSY'});mock.mock.restore();
 assert.deepEqual(await tree(c),before);assert.deepEqual(await fs.readdir(d),[]);
 await moveEntry(top,path.join(d,'Top'));
 assert.deepEqual(await fs.readdir(c),[]);assert.deepEqual(await tree(d),before);
});
test('outside a Mac a ._ file is a file like any other',async t=>{
 const {c,d}=await drives(t);platform(t,'linux');await fs.mkdir(path.join(c,'S'));await fs.writeFile(path.join(c,'S','b.md'),'b');await fs.writeFile(path.join(c,'S','._b.md'),attribute('mine'));const before=await tree(c);
 await moveEntry(path.join(c,'S'),path.join(d,'S'));assert.deepEqual(await tree(d),before);assert.deepEqual(await fs.readdir(c),[]);
});

test('a real exFAT drive: pictures and folders move there and back, and a file is saved three times',{skip:process.platform!=='darwin'&&'needs macOS',timeout:180000},async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-exfat-'))),image=path.join(root,'image.dmg'),drive=path.join(root,'drive'),here=path.join(root,'here');
 let attached=false;
 const hdiutil=(...args)=>execFileSync('/usr/bin/hdiutil',args,{stdio:'pipe',timeout:60000,windowsHide:true});
 t.after(async()=>{if(attached)try{hdiutil('detach',drive);}catch{hdiutil('detach',drive,'-force');}await fs.rm(root,{recursive:true,force:true});});
 await fs.mkdir(drive);await fs.mkdir(here);
 try{hdiutil('create','-size','20m','-fs','ExFAT','-volname','NMTEST',image);hdiutil('attach',image,'-nobrowse','-mountpoint',drive);attached=true;}
 catch(error){t.skip('hdiutil failed: '+String(error.stderr||error.message).trim());return;}
 await items(here);await fs.writeFile(path.join(here,'Empty.md'),'');const before=await content(here);
 const tidy=async dir=>assert.deepEqual((await names(dir)).filter(name=>/\.tmp|\.notemind-lock/.test(name)),[],dir);
 const visible=async dir=>Object.fromEntries(Object.entries(await content(dir)).filter(([name])=>!/(^|\/)(\._|\.fseventsd|\.Spotlight|\.Trashes)/.test(name)));
 const nothingLeft=async dir=>assert.deepEqual(Object.keys(await visible(dir)),[],dir);
 await moveBoth(here,drive);assert.deepEqual(await visible(drive),before);await nothingLeft(here);await tidy(here);await tidy(drive);
 // As the sidebar does it: by the names the drive lists.
 const listed=(await fs.readdir(drive)).find(name=>name==='Pics.md');
 for(let save=0;save<3;save++)await withFileLock(path.join(drive,listed),()=>fs.writeFile(path.join(drive,listed),LINKS));
 await tidy(drive);
 await moveBoth(drive,here);assert.deepEqual(await visible(here),before);await nothingLeft(drive);await tidy(here);await tidy(drive);
 // Accented names at the top, stored composed and listed decomposed: a note, a picture and a folder.
 await fs.writeFile(path.join(drive,composed(MENU+'.md')),'# m');await fs.writeFile(path.join(drive,CAFE),'single');await fs.mkdir(path.join(drive,composed('Thé')));
 const top=(await fs.readdir(drive)).filter(name=>!name.startsWith('.'));assert.equal(top.length,3);
 for(const name of top)await copy(path.join(drive,name),path.join(here,name),{move:true});
 await nothingLeft(drive);await tidy(here);await tidy(drive);
 // A rename of an accented .md: its link spells the folder composed, the drive lists it decomposed.
 const own=composed(MENU),link=name=>'![a]('+name+'.assets/one.png)\n';
 await fs.writeFile(path.join(drive,own+'.md'),link(own));await fs.mkdir(path.join(drive,own+'.assets'));await fs.writeFile(path.join(drive,own+'.assets','one.png'),'1');
 const note=(await fs.readdir(drive)).find(name=>composed(name)===own+'.md');await copy(path.join(drive,note),path.join(drive,'New.md'),{move:true});
 assert.equal(await fs.readFile(path.join(drive,'New.md'),'utf8'),link('New'));assert.equal(await fs.readFile(path.join(drive,'New.assets','one.png'),'utf8'),'1');
});
