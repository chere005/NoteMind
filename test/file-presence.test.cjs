'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict'),os=require('node:os');
const {presence,volumeOf,fileProbe}=require('../src/main/file-presence.cjs');

const fail=code=>Object.assign(Error(code),{code});
const fake=table=>async file=>{const outcome=table[file];if(outcome===undefined||outcome===true)return {};throw fail(outcome);};

test('a file that stat confirms is gone is reported gone; errors that say nothing about it are left alone',async()=>{
 const stat=fake({'/a/here.nm':true,'/a/gone.nm':'ENOENT','/a/notdir.nm':'ENOTDIR','/a/denied.nm':'EACCES','/a/busy.nm':'EPERM'});
 const result=await presence(['/a/here.nm','/a/gone.nm','/a/notdir.nm','/a/denied.nm','/a/busy.nm','relative.nm',7],{stat});
 assert.deepEqual(result,{gone:['/a/gone.nm','/a/notdir.nm'],offline:[]});
});

test('a file on a volume that is not mounted is hidden, never reported gone; on a mounted volume it is gone',async()=>{
 const stat=fake({'/Volumes/Away':'ENOENT','/Volumes/Away/x.nm':'ENOENT','/Volumes/Here':true,'/Volumes/Here/x.nm':'ENOENT','/Volumes/Here/y.nm':true});
 const result=await presence(['/Volumes/Away/x.nm','/Volumes/Here/x.nm','/Volumes/Here/y.nm'],{stat});
 assert.deepEqual(result,{gone:['/Volumes/Here/x.nm'],offline:['/Volumes/Away/x.nm']});
});

test('a volume whose own stat fails for another reason counts as mounted',async()=>{
 const stat=fake({'/Volumes/Odd':'EACCES','/Volumes/Odd/x.nm':'ENOENT'});
 assert.deepEqual(await presence(['/Volumes/Odd/x.nm'],{stat}),{gone:['/Volumes/Odd/x.nm'],offline:[]});
});

test('volumeOf recognizes mounted volumes, Windows drives and network shares',()=>{
 assert.equal(volumeOf('/Volumes/SPACE/a/b.nm'),'/Volumes/SPACE');
 assert.equal(volumeOf('/Volumes/SPACE'),'/Volumes/SPACE');
 assert.equal(volumeOf('/opt/Volumes/x'),null);
 // Linux: where the desktop mounts a drive for its user, and a share opened in the file manager.
 assert.equal(volumeOf('/media/me/STICK/Trips/a.nm','me'),'/media/me/STICK');
 assert.equal(volumeOf('/run/media/me/STICK/a.nm'),'/run/media/me/STICK');
 assert.equal(volumeOf('/run/user/1000/gvfs/smb-share:server=nas,share=notes/a.nm'),'/run/user/1000/gvfs/smb-share:server=nas,share=notes');
 for(const file of ['/media/usb0/a.nm','/home/me/media/a/b/c.nm','/mnt/data/a.nm'])assert.equal(volumeOf(file),null);
 assert.equal(volumeOf('G:\\Shared\\NoteMind'),'G:\\');
 assert.equal(volumeOf('\\\\host\\share\\NoteMind'),'\\\\host\\share\\');
});

// /media/<user>/<drive> is a drive the desktop mounts; /media/data can be a disk that is always there, with ordinary folders in it.
test('on Linux a folder deleted on a fixed disk under /media is gone, and a drive of the signed-in user that is away is not',async t=>{
 const files=['/media/data/notes/a.nm','/media/me/STICK/a.nm','/run/media/me/STICK/a.nm'],stat=async file=>{if(file==='/media/data')return {};throw fail('ENOENT');};
 const expected={gone:['/media/data/notes/a.nm'],offline:['/media/me/STICK/a.nm','/run/media/me/STICK/a.nm']};
 assert.deepEqual(files.map(file=>volumeOf(file,'me')),[null,'/media/me/STICK','/run/media/me/STICK']);
 // The name is asked of the system when none is given.
 const probe=t.mock.method(os,'userInfo',()=>({username:'me'}));
 for(const options of [{stat,user:'me'},{stat}]){const result={gone:[],offline:[]},look=fileProbe(options);for(const file of files)result[await look(file)].push(file);assert.deepEqual(result,expected);}
 assert.ok(probe.mock.callCount()>0);
 // Nobody to ask (no entry for this user): only what the system itself keeps for drives counts as one.
 probe.mock.mockImplementation(()=>{throw fail('ENOENT');});
 assert.deepEqual(files.map(file=>volumeOf(file)),[null,null,'/run/media/me/STICK']);
});

test('a disconnected Windows documents drive keeps its saved links',{skip:process.platform!=='win32'},async()=>{
 const stat=fake({'G:\\':'ENOENT','G:\\Notes\\Work':'ENOENT','C:\\Notes\\Gone':'ENOENT'});
 assert.deepEqual(await presence(['G:\\Notes\\Work','C:\\Notes\\Gone'],{stat}),{gone:['C:\\Notes\\Gone'],offline:['G:\\Notes\\Work']});
});
test('a recent file says whether it is gone or only its drive is away',async()=>{
 const {recentState,isAway,awayText}=require('../src/main/file-presence.cjs'),fs=require('node:fs'),path=require('node:path'),os=require('node:os');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-recent-')),here=path.join(dir,'Here.md');fs.writeFileSync(here,'x');
 const drive={win32:[...'ZYXWVUTSRQPONMLKJIHG'].map(letter=>letter+':\\').find(name=>!fs.existsSync(name)),darwin:'/Volumes/NoteMind test, never mounted',linux:'/run/media/nobody/NoteMind test'}[process.platform];
 try{
  assert.deepEqual(await recentState(here),{exists:true});assert.deepEqual(await recentState(path.join(dir,'Gone.md')),{exists:false});
  const away=path.join(drive,'Trip.md');assert.deepEqual(await recentState(away),{exists:false,away:true});
  assert.deepEqual([await isAway(here),await isAway(path.join(dir,'Gone.md')),await isAway(away)],[false,false,true]);
  assert.equal(awayText(away),'"Trip.md" is on a drive that is not connected.');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
