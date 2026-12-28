'use strict';
// What a link in a Markdown text may make NoteMind look at and take in: ordinary files that really are in the folder of the .md. Nothing else, however the
// link is written, and a network path or a device is not even looked at.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{execFileSync}=require('node:child_process');
const links=require('../src/archive/markdown-links.cjs'),files=require('../src/archive/markdown-files.cjs'),{PNG}=require('./helpers/main-save.cjs');
const unix=process.platform==='win32'&&'needs a pipe and links of the file system';
// A disk that has nothing on it but `tree` ({path: 'file' | 'folder' | {link}}) and notes every path it is asked for.
function disk(p,tree){
 const asked=[],at=file=>Object.entries(tree).find(([name])=>name.toLowerCase()===file.toLowerCase())?.[1],gone=()=>Object.assign(Error('gone'),{code:'ENOENT'});
 return {asked,lstat:async file=>{asked.push(file);const item=at(file);if(!item)throw gone();return {isSymbolicLink:()=>typeof item==='object',isFile:()=>item==='file',isDirectory:()=>item==='folder',size:1};},readlink:async file=>{asked.push(file);return at(file).link;},realpath:async file=>{asked.push(file);if(!at(file)&&p.dirname(file)!==file)throw gone();return file;}};
}
test('Windows: network paths, devices, other drives and streams are told by the decoded link and never touched',async()=>{
 const p=path.win32,dir='C:\\Notes\\Trip';
 for(const url of ['%5C%5Chost%5Cshare%5Cf.pdf','/%5Chost/share/f.pdf','%2F%2Fhost/share/f.pdf','%5C%5C%3F%5CUNC%5Chost%5Cshare%5Cf.pdf','%5C%5C.%5CPhysicalDrive0','%5C%3F%3F%5CC:%5Cx','file://host/share/f.pdf','file:////host/share/f.pdf','C%3Asecret.txt','C:secret.txt','D:%5Cx.pdf','D%3A/x.pdf','NUL','nul.txt','sub/COM1','aux%20.png','com%C2%B9.log','CONIN$','pics/lpt9.jpg','sub/a.png:stream','a.png%3Astream','..%5C..%5C..%5Cnul']){
  const place=links.place(url,dir,p);assert.equal(place.never,true,url);const d=disk(p,{});assert.equal((await links.follow(url,dir,{p,disk:d})).never,true,url);assert.deepEqual(d.asked,[],url);
 }
 for(const url of ['https://host/f.pdf','mailto:a@example.invalid','//host/f.pdf','#top','?x','data:,x','',null])assert.equal(links.place(url,dir,p),null,String(url));
 assert.deepEqual(links.place('..%5C..%5CUsers%5Cx',dir,p),{file:'C:\\Users\\x',absolute:false,never:false});assert.deepEqual(links.place('C:%5CUsers%5Cx',dir,p),{file:'C:\\Users\\x',absolute:true,never:false});assert.equal(links.place('company/console.log',dir,p).never,false);
 // A .md that is on a network drive itself still finds what lies beside it, and nothing on another one.
 const share='\\\\nas\\notes\\Trip';assert.deepEqual(links.place('../a.png',share,p),{file:'\\\\nas\\notes\\a.png',absolute:false,never:false});assert.equal(links.place('%5C%5Cother%5Cnotes%5Ca.png',share,p).never,true);
});
test('Windows: a link of the file system to a network path is not followed, one inside the folder is',async()=>{
 const p=path.win32,dir='C:\\Notes',tree={'C:\\':'folder','C:\\Notes':'folder','C:\\Notes\\p.png':'file','C:\\Notes\\out.png':{link:'\\\\host\\share\\x.png'},'C:\\Notes\\far':{link:'D:\\far'},'C:\\Notes\\in.png':{link:'p.png'},'C:\\Notes\\up.png':{link:'C:\\Windows\\x.png'},'C:\\Windows':'folder','C:\\Windows\\x.png':'file'};
 const look=async url=>{const d=disk(p,tree),found=await links.follow(url,dir,{p,disk:d});assert.ok(!d.asked.some(file=>/host|^D:/i.test(file)),url);return found;};
 assert.equal((await look('out.png')).never,true);assert.equal((await look('far/x.png')).never,true);assert.equal((await look('in.png')).inside,true);assert.equal((await look('p.png#a:b')).suffix,'#a:b');assert.equal((await look('up.png')).inside,false);assert.equal(await look('gone.png'),null);
});
test('Mac and Linux: the decoded link decides; devices and automatic network folders are never touched',async()=>{
 const p=path.posix,dir='/home/me/Notes';
 for(const url of ['%2Fdev%2Fzero','/dev/random','../../../dev/stdin','%2Fnet%2Fhost%2Fshare%2Ff.pdf','/Net/host/f','../../../proc/self/environ','file:///dev/zero','file://host/share/f']){const d=disk(p,{});assert.equal((await links.follow(url,dir,{p,disk:d})).never,true,url);assert.deepEqual(d.asked,[],url);}
 assert.deepEqual(links.place('%2Fetc%2Fhosts',dir,p),{file:'/etc/hosts',absolute:true,never:false});assert.equal(links.place('a%00b',dir,p).dead,true);assert.equal(links.place('c:x',dir,p),null);assert.equal(links.place('c%3Ax',dir,p).file,dir+'/c:x');
 assert.equal(links.place('../a.png','/net/host/me/Notes',p).never,false);assert.equal(links.place('../../other/a.png','/net/host/me',p).never,true);
});
async function folder(t){
 const root=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-md-links-')));t.after(()=>{for(const file of pipes.splice(0))try{fs.closeSync(fs.openSync(file,fs.constants.O_WRONLY|fs.constants.O_NONBLOCK));}catch{}return fsp.rm(root,{recursive:true,force:true});});
 const at=(...names)=>path.join(root,...names);for(const dir of ['keys','work/Notes/pics.assets','work/New'])fs.mkdirSync(at(...dir.split('/')),{recursive:true});
 fs.writeFileSync(at('keys','id_rsa'),'SECRET');fs.writeFileSync(at('keys','s.png'),PNG);fs.writeFileSync(at('work','Notes','in.csv'),'1,2');return {root,at,md:at('work','Notes','N.md')};
}
// A pipe nobody writes to: whoever reads it waits for ever, so the test lets go of it at the end.
const pipes=[];
function pipe(file){execFileSync('mkfifo',[file],{windowsHide:true});pipes.push(file);}
const held=doc=>Object.values(doc.assets).map(data=>Buffer.from(data,'base64').toString('latin1'));
test('a .md read as a Notepad takes in only what really is in its folder; the rest stays a link that leads back, named with its full path',{skip:unix},async t=>{
 const {at,md}=await folder(t);fs.symlinkSync(at('keys','id_rsa'),at('work','Notes','innocent.png'));fs.symlinkSync(at('keys'),at('work','Notes','sub'));fs.symlinkSync('in.csv',at('work','Notes','same.csv'));pipe(at('work','Notes','pipe.pdf'));
 fs.writeFileSync(md,'[a](../../keys/id_rsa) [e]('+encodeURIComponent(at('keys','id_rsa'))+') ![s](innocent.png) [d](sub/id_rsa) [p](pipe.pdf) [i](in.csv) [l](same.csv) [z](/dev/zero) <img src="innocent.png">\n');
 const left=[],doc=await files.noteFromMarkdown(md,{left,dir:at('work','New')});
 assert.deepEqual(held(doc),['1,2']);assert.deepEqual(left.filter(item=>item.why==='outside').map(item=>item.file).sort(),['/dev/zero',at('keys','id_rsa')].sort());assert.deepEqual(left.filter(item=>item.why==='special').map(item=>item.file),[at('work','Notes','pipe.pdf')]);
 const text=files.leftText(left);assert.ok(text.includes('"'+at('keys','id_rsa')+'" is not in the folder of the Markdown file'));assert.match(text,/pipe\.pdf" is not an ordinary file/);
 assert.match(doc.text,/\[a\]\(\.\.\/\.\.\/keys\/id_rsa\)/);assert.match(doc.text,/!\[s\]\(\.\.\/Notes\/innocent\.png\)/);assert.match(doc.text,/\[z\]\(\/dev\/zero\)/);
 // Without a place of its own yet, the links are whole addresses.
 const loose=await files.noteFromMarkdown(md,{dir:null});assert.ok(loose.text.includes('[a](file://'+at('keys','id_rsa')+')'));
});
test('a .md saved or moved to another folder copies nothing out of folders it only links to',{skip:unix},async t=>{
 const {at,md}=await folder(t),secret=at('keys','s.png');fs.symlinkSync(secret,at('work','Notes','innocent.png'));fs.symlinkSync(secret,at('work','Notes','pics.assets','x.png'));fs.writeFileSync(at('work','Notes','pics.assets','y.png'),PNG);
 const text='![a](innocent.png) ![x](pics.assets/x.png) ![y](pics.assets/y.png)\n';fs.writeFileSync(md,text);
 const saved=await files.prepareMode({text,assets:{}},at('work','New','S.md'),{from:path.dirname(md)});assert.deepEqual(fs.readdirSync(at('work','New','S.assets')),['y.png']);assert.match(saved.text,/!\[a\]\(\.\.\/Notes\/innocent\.png\)/);
 await files.copy(md,at('work','New','N.md'),{move:true});assert.deepEqual(fs.readdirSync(at('work','New','pics.assets')),['y.png']);assert.equal(fs.readFileSync(at('work','New','N.md'),'utf8'),'![a](../Notes/innocent.png) ![x](../Notes/pics.assets/x.png) ![y](pics.assets/y.png)\n');
});
test('an older version finds its links without reading a pipe or a file from elsewhere',{skip:unix,timeout:20000},async t=>{
 const {at,md}=await folder(t);fs.writeFileSync(at('work','Notes','p.png'),PNG);pipe(at('work','Notes','p.png.json'));pipe(at('work','Notes','q.png'));fs.writeFileSync(md,'![p](p.png) ![q](q.png)\n');
 const name='assets/'+require('node:crypto').createHash('sha256').update(PNG).digest('hex').slice(0,16)+'.png',old=await files.restoredOlder({text:'![p]('+name+')\n',assets:{[name]:PNG.toString('base64')},meta:{}},md);assert.equal(old.text,'![p](p.png)\n');
});
test('a .md that joins a project: what stays out is named with its full path, and every link that stays leads back from the project',async t=>{
 const {at,md}=await folder(t),nmproject=require('../src/archive/nm-project.cjs'),{resolveTarget}=require('../src/main/link-target.cjs'),project=at('work','New','P.nmpr');fs.writeFileSync(at('work','Notes','other.md'),'o');
 fs.writeFileSync(md,'[i](in.csv) [a](../../keys/id_rsa) [o](other.md#top) [d](pics.assets)\n');const ready=await require('../src/archive/nm-project-import.cjs').prepareNote(md,{tempRoot:at('work'),project});
 try{
  assert.deepEqual(ready.left.map(item=>item.path),[at('keys','id_rsa')]);assert.ok(require('../src/archive/nm-project-import.cjs').listLeft(ready.left).startsWith(at('keys','id_rsa')+': a file "N.md" links to that is not in its folder'));
  const doc=await require('../src/archive/nm-document.cjs').read(ready.file,{assets:'inline'}),note=nmproject.notePath(project,'x'),lead=name=>resolveTarget(new RegExp('\\['+name+'\\]\\(([^)#]+)').exec(doc.text)[1],note).path;assert.deepEqual(held(doc),['1,2']);
  assert.equal(lead('a'),at('keys','id_rsa'));assert.equal(lead('o'),at('work','Notes','other.md'));assert.equal(lead('d'),at('work','Notes','pics.assets'));
 }finally{await ready.cleanup();}
});
test('a file that becomes a link to another one between the look at it and the reading is not read',{skip:unix},async t=>{
 const {at,md}=await folder(t),source=require('../src/archive/archive-version-source.cjs'),dir=path.dirname(md),pic=at('work','Notes','p.png'),csv=at('work','Notes','in.csv'),{follow}=links,{linkedAssetPath}=source;
 const swap=(file,to)=>{fs.rmSync(file);fs.symlinkSync(to,file);},swapped=[];
 links.follow=async(...args)=>{const found=await follow(...args);if(found?.file===csv){swap(csv,at('keys','id_rsa'));swapped.push(csv);}return found;};
 source.linkedAssetPath=async(file,...rest)=>{const found=await linkedAssetPath(file,...rest);if(file===pic){swap(pic,at('keys','s.png'));swapped.push(pic);}return found;};
 try{
  const left=[],doc=await files.withLinkedFiles({text:'[i](in.csv)',assets:{},meta:{}},dir,{left});assert.deepEqual(swapped,[csv]);assert.deepEqual(doc.assets,{});assert.deepEqual(left.map(item=>item.why),['unreadable']);
  for(const reader of ['readMode','read']){fs.rmSync(pic,{force:true});fs.writeFileSync(pic,PNG);assert.deepEqual((await files[reader](md,'![p](p.png)')).assets,{},reader);}assert.equal(swapped.length,3);
 }finally{links.follow=follow;source.linkedAssetPath=linkedAssetPath;}
});
test('a file outside is named once, however many links lead to it and however they are written',{skip:unix},async t=>{
 const {at,md}=await folder(t),dir=path.dirname(md),left=[];fs.symlinkSync(at('keys','id_rsa'),at('work','Notes','way'));
 const text='[a](../../keys/id_rsa) [b](..%2F..%2Fkeys/id_rsa) [c](../../keys/./id_rsa#top) [d]('+at('keys','id_rsa')+') [e](way) [f](../../keys/s.png) [m](no.csv) [n](./no.csv)\n\n<img src="../../keys/s.png">\n';
 const doc=await files.withLinkedFiles({text,assets:{},meta:{}},dir,{left});assert.deepEqual(files.leftText(left).split('\n'),['• "'+at('keys','id_rsa')+'" is not in the folder of the Markdown file','• "'+at('keys','s.png')+'" is not in the folder of the Markdown file','• "no.csv" was not found']);
 assert.equal(doc.text,text);
});
