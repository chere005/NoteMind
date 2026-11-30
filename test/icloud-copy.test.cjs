'use strict';
// Sync Notepads with iCloud Drive (src/icloud-copy.cjs), against temporary folders standing in for the home folder and iCloud Drive.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createICloudCopy,iCloudDriveRoot,libraryDrafts,draftFileName}=require('../src/icloud-copy.cjs');
const {NotesStore}=require('../src/notes-store.cjs');
const {sidecarFolder}=require('../src/markdown-files.cjs');

/** `open(file)` stands in for NoteMind's open tabs; the Recycle Bin is a folder (trashed lists what went there); pulled lists the reloads asked for. */
function setup({enabled=true,drafts,open=()=>null,recycle=true,...options}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-icloud-')),home=path.join(root,'home'),notes=path.join(home,'Documents','NoteMind'),cloud=path.join(home,'Library','Mobile Documents','com~apple~CloudDocs'),data=path.join(root,'data');
 for(const dir of [notes,cloud,data])fs.mkdirSync(dir,{recursive:true});
 const prefsFile=path.join(data,'icloud-copy.json'),stateFile=path.join(data,'icloud-copy-state.json');
 if(enabled)fs.writeFileSync(prefsFile,JSON.stringify({enabled:true}));
 const timers=[],fake={setTimeout:(fn)=>{const t={fn,unref(){}};timers.push(t);return t;},clearTimeout:t=>{const i=timers.indexOf(t);if(i>=0)timers.splice(i,1);}};
 const logs=[],trashed=[],pulled=[],bin=path.join(root,'Bin'),store=new NotesStore(path.join(data,'notes-library'),path.join(data,'note-recovery'));
 const trash=async file=>{fs.mkdirSync(bin,{recursive:true});fs.renameSync(file,path.join(bin,trashed.length+' '+path.basename(file)));trashed.push(file);};
 const copy=createICloudCopy({home,notesFolder:notes,target:path.join(cloud,'NoteMind'),iCloudRoot:cloud,prefsFile,stateFile,drafts:drafts?()=>drafts(store):()=>libraryDrafts(store),openState:file=>open(file),trash:recycle?trash:null,onPulled:file=>pulled.push(file),log:m=>logs.push(m),timers:fake,...options});
 const write=(file,text='x',time)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);if(time)fs.utimesSync(file,time,time);return file;};
 const runTimers=async()=>{while(timers.length)timers.shift().fn();await copy.flush();};
 return {root,home,notes,cloud,target:path.join(cloud,'NoteMind'),data,prefsFile,stateFile,copy,write,timers,runTimers,logs,store,trashed,pulled};
}
const read=file=>fs.readFileSync(file,'utf8');
/** What a pass copied out and removed (it also counts what came back, came in, was recycled and kept both). */
const moved=result=>({copied:result.copied,removed:result.removed});
const list=dir=>{const out=[];const walk=(d,p='')=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const rel=p?p+'/'+e.name:e.name;if(e.isDirectory())walk(path.join(d,e.name),rel);else out.push(rel);}};if(fs.existsSync(dir))walk(dir);return out.sort();};

test('iCloud Drive is found where macOS and Windows keep it, and nowhere else',()=>{
 assert.equal(iCloudDriveRoot('/home-a','darwin'),path.join('/home-a','Library','Mobile Documents','com~apple~CloudDocs'));
 assert.equal(iCloudDriveRoot('C:\\Users\\a','win32'),path.join('C:\\Users\\a','iCloudDrive'));
 assert.equal(iCloudDriveRoot('/home/a','linux'),null);
});

test('a saved Notepad is copied once saving settles, keeping its place in the NoteMind folder and its time',async()=>{
 const t=setup(),time=new Date('2026-11-20T10:00:00Z');
 const file=t.write(path.join(t.notes,'Plans','Week.nm'),'v1',time);
 t.copy.saved(file);t.copy.saved(file);
 assert.equal(t.timers.length,1,'two saves in a row make one copy');
 assert.deepEqual(list(t.target),[],'nothing is copied while saving is still going on');
 await t.runTimers();
 assert.equal(read(path.join(t.target,'Plans','Week.nm')),'v1');
 assert.equal(fs.statSync(path.join(t.target,'Plans','Week.nm')).mtimeMs,time.getTime(),'the copy keeps the Notepad\'s time');
 fs.writeFileSync(file,'v2');t.copy.saved(file);await t.runTimers();
 assert.equal(read(path.join(t.target,'Plans','Week.nm')),'v2','a changed Notepad replaces its copy');
 assert.deepEqual(list(t.target),['Plans/Week.nm'],'no temporary files are left behind');
 assert.ok(fs.readFileSync(t.stateFile,'utf8').includes('Week.nm'),'the copies are recorded in the app\'s own data, not in iCloud Drive');
});

test('Notepads outside the NoteMind folder keep their place under the home folder; ones already in iCloud Drive and working files are left alone',async()=>{
 const t=setup();
 const desk=t.write(path.join(t.home,'Desktop','Idea.md'),'# Idea');
 const synced=t.write(path.join(t.cloud,'Elsewhere','Already.nm'));
 const working=t.write(path.join(t.notes,'Backups','Old.nm'));
 const temp=t.write(path.join(t.notes,'Draft.nm.1234.tmp'));
 const picture=t.write(path.join(t.notes,'photo.png'));
 for(const f of [desk,synced,working,temp,picture])t.copy.saved(f);
 await t.runTimers();
 assert.deepEqual(list(t.target),['Desktop/Idea.md']);
 assert.equal(t.copy.copyName(path.join(path.parse(t.root).root,'Volumes','Disk','a.nm')),path.join('Other','Volumes','Disk','a.nm'));
});

test('a Markdown Notepad brings its companion folder of pictures and metadata',async()=>{
 const t=setup(),file=t.write(path.join(t.notes,'Reading list.md'),'![x](y.png)'),folder=sidecarFolder(file);
 t.write(path.join(t.notes,folder,'cover.png'),'PNG');t.write(path.join(t.notes,folder,'notemind.json'),'{}');
 t.copy.saved(file);await t.runTimers();
 assert.deepEqual(list(t.target),['Reading list.md',folder+'/cover.png',folder+'/notemind.json'].sort());
});

test('the catch-up pass copies every Notepad in the NoteMind folder, skips working folders, and removes only copies whose Notepad is gone',async()=>{
 const t=setup();
 t.write(path.join(t.notes,'A.nm'),'a');t.write(path.join(t.notes,'Sub','B.wm'),'b');t.write(path.join(t.notes,'script.py'),'p');
 t.write(path.join(t.notes,'Asset Sources','x.nm'));t.write(path.join(t.notes,'PDF Markup','y.nm'));t.write(path.join(t.notes,'.hidden.nm'));
 const outside=t.write(path.join(t.home,'Desktop','C.nm'),'c');t.copy.saved(outside);await t.runTimers();
 t.write(path.join(t.target,'Mine.txt'),'a Notepad another computer put in the copied folder');
 assert.deepEqual(await t.copy.sweep(),{copied:3,removed:0,pulled:0,imported:1,trashed:0,conflicts:0});
 assert.equal(read(path.join(t.notes,'Mine.txt')),'a Notepad another computer put in the copied folder','a Notepad new in iCloud Drive is brought in');
 assert.deepEqual(list(t.target),['A.nm','Desktop/C.nm','Mine.txt','Sub/B.wm','script.py']);
 assert.deepEqual(moved(await t.copy.sweep()),{copied:0,removed:0},'nothing changed, nothing copied');
 fs.rmSync(path.join(t.notes,'A.nm'));fs.rmSync(outside);fs.renameSync(path.join(t.notes,'Sub','B.wm'),path.join(t.notes,'B2.wm'));
 assert.deepEqual(moved(await t.copy.sweep()),{copied:1,removed:3});
 assert.deepEqual(list(t.target),['B2.wm','Mine.txt','script.py'],'deleted and renamed Notepads follow');
});

test('off by default, and nothing happens without iCloud Drive; turning it on catches up, turning it off stops copying',async()=>{
 const t=setup({enabled:false});
 const file=t.write(path.join(t.notes,'A.nm'));
 assert.equal(t.copy.isEnabled(),false);
 t.copy.saved(file);assert.equal(t.timers.length,0);
 assert.deepEqual(moved(await t.copy.sweep()),{copied:0,removed:0});
 assert.deepEqual(moved(await t.copy.setEnabled(true)),{copied:1,removed:0},'turning it on copies what is already there');
 assert.deepEqual(JSON.parse(read(t.prefsFile)),{enabled:true},'and is remembered');
 t.write(path.join(t.notes,'B.nm'));t.copy.saved(path.join(t.notes,'B.nm'));
 await t.copy.setEnabled(false);
 assert.deepEqual(list(t.target),['A.nm','B.nm'],'what was waiting is copied before it stops');
 t.copy.saved(path.join(t.notes,'A.nm'));assert.equal(t.timers.length,0,'then nothing more');
 fs.rmSync(t.cloud,{recursive:true});
 const u=setup();fs.rmSync(u.cloud,{recursive:true});
 assert.equal(u.copy.isAvailable(),false);
 u.copy.saved(u.write(path.join(u.notes,'A.nm')));await u.runTimers();
 assert.equal(fs.existsSync(u.target),false,'no iCloud Drive, no folder made');
});

test('a copy that fails is logged and the rest still copy',async()=>{
 const t=setup();
 const good=t.write(path.join(t.notes,'Good.nm'),'g');
 fs.mkdirSync(path.join(t.target,'Blocked.nm'),{recursive:true});fs.writeFileSync(path.join(t.target,'Blocked.nm','inside'),'a folder where the copy should go');
 const blocked=t.write(path.join(t.notes,'Blocked.nm'),'b');
 t.copy.saved(blocked);t.copy.saved(good);await t.runTimers();
 assert.equal(read(path.join(t.target,'Good.nm')),'g');
 assert.ok(t.logs.some(line=>line.startsWith('iCloud copy: ')),t.logs.join('\n'));
});

test('a damaged record never removes anything outside the copied folder',async()=>{
 const t=setup();
 const outside=t.write(path.join(t.cloud,'Keep.nm'),'not a copy');
 const ownHome=t.write(path.join(t.home,'Keep.nm'),'not a copy either');
 fs.writeFileSync(t.stateFile,JSON.stringify({copies:{['..'+path.sep+'Keep.nm']:{source:path.join(t.notes,'Gone.nm')},['..'+path.sep+'..'+path.sep+'..'+path.sep+'..'+path.sep+'Keep.nm']:{source:path.join(t.notes,'Gone2.nm')}}}));
 await t.copy.sweep();
 assert.equal(read(outside),'not a copy');
 assert.equal(read(ownHome),'not a copy either');
});

test('a save result passes through unchanged and its Notepad is noted for copying',async()=>{
 const t=setup(),file=t.write(path.join(t.notes,'A.nm'),'a'),result={path:file,revision:'r'};
 assert.equal(t.copy.afterSave(result),result);
 assert.equal(t.copy.afterSave(null),null,'a cancelled save passes through too');
 await t.runTimers();
 assert.deepEqual(list(t.target),['A.nm']);
});

test('a copy cut off by quitting leaves no hidden temporary behind for long',async()=>{
 const t=setup(),old=path.join(t.target,'Sub','.A.nm.0f8fad5b-d9cb-469f-a165-70867728950e.tmp'),fresh=path.join(t.target,'.B.nm.7c9e6679-7425-40de-944b-e07fc1f90ae7.tmp');
 t.write(old,'x',new Date(Date.now()-3600000));t.write(fresh,'y');
 await t.copy.sweep();
 assert.equal(fs.existsSync(old),false,'an old one is removed');
 assert.equal(fs.existsSync(fresh),true,'one that may still be being written is left');
});

// Unsaved Notepads live only in the app's library (notes-library + note-recovery); a real NotesStore makes them here.
const draft=(store,title,text)=>store.draft({title,text,meta:{},assets:{}});
const archiveOf=(t,doc)=>fs.readFileSync(path.join(t.store.recoveryRoot,doc.id+'.wm'));

test('unsaved Notepads are copied by title into Drafts, byte for byte; empty ones are not; same titles are numbered oldest first',async()=>{
 const t=setup();
 const cooking=await draft(t.store,'Old Cooking Notes','# Old Cooking Notes\n\nflour, salt');
 await draft(t.store,'Untitled','');
 const first=await draft(t.store,'Ideas','one'),second=await draft(t.store,'Ideas','two');
 await draft(t.store,'a/b: c?','odd title');
 const saved=t.write(path.join(t.notes,'Saved.nm'),'s');
 assert.deepEqual(moved(await t.copy.sweep()),{copied:5,removed:0});
 assert.deepEqual(list(t.target),['Drafts/Ideas 2.nm','Drafts/Ideas.nm','Drafts/Old Cooking Notes.nm','Drafts/a-b- c-.nm','Saved.nm']);
 assert.deepEqual(fs.readFileSync(path.join(t.target,'Drafts','Old Cooking Notes.nm')),archiveOf(t,cooking),'the copy is the Notepad as NoteMind keeps it');
 assert.deepEqual(fs.readFileSync(path.join(t.target,'Drafts','Ideas.nm')),archiveOf(t,first),'the older of two same-titled drafts keeps the plain name');
 assert.deepEqual(fs.readFileSync(path.join(t.target,'Drafts','Ideas 2.nm')),archiveOf(t,second));
 assert.equal(read(saved),'s');
 assert.deepEqual(moved(await t.copy.sweep()),{copied:0,removed:0},'nothing changed, nothing copied');
 assert.equal(draftFileName('   '),'Untitled');
 assert.equal(draftFileName('..hidden.'),'hidden');
 assert.ok(Buffer.byteLength(draftFileName('é'.repeat(200)))<=120,'long titles are cut to a file name that fits');
});

test('a draft\'s copy follows its edits once they settle, its renames, its deletion and its saving to a file; a file of the same name wins',async()=>{
 const t=setup();
 let doc=await draft(t.store,'Plan','v1');
 await t.copy.sweep();
 doc=await t.store.draft({...doc,text:'v2',meta:{},assets:{}});
 t.copy.libraryChanged();t.copy.libraryChanged();
 assert.equal(t.timers.length,1,'many library changes in a row make one copy');
 await t.runTimers();
 assert.deepEqual(fs.readFileSync(path.join(t.target,'Drafts','Plan.nm')),archiveOf(t,doc),'an edited draft replaces its copy');
 doc=await t.store.draft({...doc,title:'Final plan',manualTitle:true,meta:{},assets:{}});
 t.copy.libraryChanged();await t.runTimers();
 assert.deepEqual(list(t.target),['Drafts/Final plan.nm'],'a renamed draft moves its copy');
 t.write(path.join(t.target,'Drafts','Mine.nm'),'not a copy');
 t.write(path.join(t.notes,'Drafts','Final plan.nm'),'a saved file');
 await t.copy.sweep();
 assert.equal(read(path.join(t.target,'Drafts','Final plan.nm')),'a saved file','a saved file keeps its own place');
 assert.deepEqual(fs.readFileSync(path.join(t.target,'Drafts','Final plan 2.nm')),archiveOf(t,doc),'and the draft takes the next name');
 fs.rmSync(path.join(t.notes,'Drafts'),{recursive:true});
 const kept=await draft(t.store,'Kept','k');
 await t.store.register({...kept,path:t.write(path.join(t.notes,'Kept.nm'),'kept as a file')},{adoptDraft:true});
 await t.store.deleteDraft(doc.id);
 t.copy.libraryChanged();await t.runTimers();
 await t.copy.sweep();
 assert.deepEqual(list(t.target),['Drafts/Mine.nm','Kept.nm'],'deleted and saved drafts lose their Drafts copy; files no copy made are kept');
});

test('drafts are copied only while the setting is on, and what is waiting is copied when the window closes',async()=>{
 const t=setup({enabled:false});
 await draft(t.store,'Note','n');
 t.copy.libraryChanged();
 assert.equal(t.timers.length,0,'off: nothing is scheduled');
 assert.deepEqual(moved(await t.copy.setEnabled(true)),{copied:1,removed:0},'turning it on copies the drafts already there');
 await draft(t.store,'Later','l');
 t.copy.libraryChanged();
 await t.copy.flush();
 assert.deepEqual(list(t.target),['Drafts/Later.nm','Drafts/Note.nm']);
 assert.equal(t.timers.length,0,'flushing leaves nothing scheduled');
});

test('when the library cannot be read for a moment, every copy stays and drafts are tried again later, a few times',async()=>{
 let failing=1;
 const t=setup({drafts:store=>failing-->0?Promise.reject(Error('The raw archive worker was lost during this operation.')):libraryDrafts(store)});
 await draft(t.store,'Old Cooking Notes','flour');
 t.write(path.join(t.target,'Drafts','Old Cooking Notes.nm'),'an earlier copy');
 fs.writeFileSync(t.stateFile,JSON.stringify({copies:{[path.join('Drafts','Old Cooking Notes.nm')]:{draft:'gone-for-now'}}}));
 await t.copy.sweep();
 assert.equal(read(path.join(t.target,'Drafts','Old Cooking Notes.nm')),'an earlier copy','nothing is removed while the library cannot be read');
 assert.ok(t.logs.some(line=>line.includes('archive worker was lost')),t.logs.join('\n'));
 assert.equal(t.timers.length,1,'a retry is waiting');
 await t.runTimers();
 assert.deepEqual(list(t.target),['Drafts/Old Cooking Notes.nm']);
 assert.notEqual(read(path.join(t.target,'Drafts','Old Cooking Notes.nm')),'an earlier copy','the retry copies the draft');
 failing=Infinity;let tries=0;
 t.copy.libraryChanged();
 while(t.timers.length&&tries<20){tries++;await t.runTimers();}
 assert.equal(tries,6,'one try and five retries, then it waits for the next change');
});

test('copy status tracks the source filename independently from its neighbours',async()=>{
 const t=setup();
 const first=t.write(path.join(t.notes,'First.nm'),'first');
 const second=t.write(path.join(t.notes,'Second.nm'),'second');
 t.copy.saved(first);
 assert.equal(t.copy.status().files[first].state,'syncing');
 assert.equal(t.copy.status().files[second],undefined);
 await t.copy.flush();
 const copy=t.copy.status().files[first];
 assert.equal(copy.rel,'First.nm');
 assert.equal(copy.size,5);
 assert.equal(t.copy.status().files[second],undefined);
});

// Two-way sync. A copy changed "on another computer" is written straight into the copied folder, with a later time.
const at=day=>new Date(Date.UTC(2026,10,day,9));
const none={copied:0,removed:0,pulled:0,imported:0,trashed:0,conflicts:0};
/** n synced Notepads, A.nm, B.nm, ... (more than a few, so one or two deletions elsewhere are not "too many"). */
async function synced(t,n){const files=[];for(let i=0;i<n;i++)files.push(t.write(path.join(t.notes,String.fromCharCode(65+i)+'.nm'),'note '+i,at(1)));await t.copy.sweep();return files;}

test('a copy edited on another computer comes back into its unchanged original, keeping its time, and nothing goes back and forth',async()=>{
 const t=setup(),file=t.write(path.join(t.notes,'Plans','Week.nm'),'v1',at(1)),copy=path.join(t.target,'Plans','Week.nm');
 await t.copy.sweep();
 t.write(copy,'v2 from the Mac',at(2));
 assert.deepEqual(await t.copy.check(),{...none,pulled:1});
 assert.equal(read(file),'v2 from the Mac');
 assert.equal(fs.statSync(file).mtimeMs,at(2).getTime(),'the original takes the copy\'s time, so both sides look the same');
 assert.deepEqual(t.pulled,[file],'NoteMind is told, to reload it if it is open without edits');
 assert.deepEqual(await t.copy.check(),none,'nothing changed since, nothing done');
 t.copy.saved(file);await t.runTimers();
 assert.equal(fs.statSync(copy).mtimeMs,at(2).getTime(),'a save that changed nothing does not send it back');
 assert.deepEqual(list(t.notes),['Plans/Week.nm'],'no conflict copy');
 t.write(file,'v3 from here',at(3));t.copy.saved(file);await t.runTimers();
 assert.equal(read(copy),'v3 from here','an edit here still goes out');
 assert.deepEqual(await t.copy.check(),none);
 assert.deepEqual(t.pulled,[file]);
});

test('when both changed, both are kept: the iCloud version is saved beside the original as "Name (iCloud)", then "Name (iCloud 2)"',async()=>{
 const t=setup(),file=t.write(path.join(t.notes,'Week.nm'),'base',at(1)),copy=path.join(t.target,'Week.nm');
 await t.copy.sweep();
 t.write(file,'edited here',at(2));t.write(copy,'edited on the Mac',at(3));
 assert.deepEqual(await t.copy.check(),{...none,copied:2,conflicts:1});
 assert.equal(read(file),'edited here','the original is never overwritten');
 assert.equal(read(path.join(t.notes,'Week (iCloud).nm')),'edited on the Mac','the iCloud version is kept beside it');
 assert.equal(read(path.join(t.target,'Week (iCloud).nm')),'edited on the Mac','and syncs like any other Notepad');
 assert.equal(read(copy),'edited here');
 assert.equal(t.copy.status().files[file].state,'conflict');
 assert.match(t.copy.status().files[file].message,/Week \(iCloud\)\.nm/);
 assert.ok(t.logs.some(line=>line.includes('kept as Week (iCloud).nm')),t.logs.join('\n'));
 assert.deepEqual(t.pulled,[],'nothing was written over');
 t.write(file,'edited here again',at(4));t.write(copy,'edited on the Mac again',at(5));
 await t.copy.check();
 assert.equal(read(path.join(t.notes,'Week (iCloud 2).nm')),'edited on the Mac again','a taken name is never reused');
 assert.equal(read(path.join(t.notes,'Week (iCloud).nm')),'edited on the Mac');
 assert.deepEqual(await t.copy.check(),none,'settled: nothing more');
 t.copy.saved(file);await t.runTimers();
 assert.equal(t.copy.status().files[file].state,undefined,'saving the Notepad again clears the conflict mark');
});

test('a Notepad with unsaved edits in NoteMind is never written over: a change from iCloud is kept beside it; once saved, changes come back again',async()=>{
 let state='dirty';
 const t=setup({open:f=>f===file?state:null}),file=t.write(path.join(t.notes,'Open.nm'),'on disk',at(1)),copy=path.join(t.target,'Open.nm');
 await t.copy.sweep();
 t.write(copy,'from the Mac',at(2));
 assert.equal((await t.copy.check()).conflicts,1);
 assert.equal(read(file),'on disk');
 assert.equal(read(path.join(t.notes,'Open (iCloud).nm')),'from the Mac');
 assert.deepEqual(t.pulled,[]);
 state='clean';
 t.write(copy,'from the Mac again',at(3));
 assert.equal((await t.copy.check()).pulled,1);
 assert.equal(read(file),'from the Mac again');
 assert.deepEqual(t.pulled,[file],'open without edits: it is brought back and reloaded');
});

test('a Notepad new in iCloud Drive comes into the NoteMind folder at the same place with its Markdown folder; one already here is never overwritten',async()=>{
 const t=setup();
 t.write(path.join(t.target,'Trips','Rome.md'),'# Rome',at(1));
 const folder=sidecarFolder(path.join(t.target,'Trips','Rome.md'));
 t.write(path.join(t.target,'Trips',folder,'map.png'),'PNG');
 const mine=t.write(path.join(t.notes,'Ideas.nm'),'mine',at(2));t.write(path.join(t.target,'Ideas.nm'),'theirs',at(3));
 t.write(path.join(t.notes,'Same.nm'),'same',at(2));t.write(path.join(t.target,'Same.nm'),'same',at(3));
 const result=await t.copy.check();
 assert.equal(result.imported,1);assert.equal(result.conflicts,1);
 assert.equal(read(path.join(t.notes,'Trips','Rome.md')),'# Rome');
 assert.equal(fs.statSync(path.join(t.notes,'Trips','Rome.md')).mtimeMs,at(1).getTime());
 assert.equal(read(path.join(t.notes,'Trips',folder,'map.png')),'PNG','its pictures come too');
 assert.equal(read(mine),'mine','a Notepad already here is not overwritten');
 assert.equal(read(path.join(t.notes,'Ideas (iCloud).nm')),'theirs','the one from iCloud Drive is kept beside it');
 assert.equal(read(path.join(t.target,'Ideas.nm')),'mine');
 assert.deepEqual(list(t.notes),['Ideas (iCloud).nm','Ideas.nm','Same.nm','Trips/'+folder+'/map.png','Trips/Rome.md'],'identical ones are simply synced');
 assert.deepEqual(await t.copy.check(),none,'and next time nothing more');
});

test('Drafts from another computer, hidden files, temporaries, placeholders, working folders and picture folders are not brought in',async()=>{
 const t=setup();
 t.write(path.join(t.target,'Rome.md'),'# Rome');
 const pictures=sidecarFolder(path.join(t.target,'Rome.md'));
 for(const rel of ['Drafts/Their draft.nm','drafts/Sub/Other.nm','.hidden.nm','.Away.nm.icloud','Half.nm.0f8fad5b-d9cb-469f-a165-70867728950e.tmp','Backups/Old.nm','PDF Markup/x.nm','Pics.assets/y.nm',pictures+'/z.nm'])t.write(path.join(t.target,rel));
 assert.equal((await t.copy.check()).imported,1);
 assert.deepEqual(list(t.notes),['Rome.md',pictures+'/z.nm'].sort(),'only the Markdown Notepad, which brings its own folder');
});

test('a copy deleted on another computer sends its unchanged original, and a Markdown file\'s folder, to the Recycle Bin; a changed one is kept and copied again',async()=>{
 const t=setup(),files=await synced(t,8);
 const md=t.write(path.join(t.notes,'Trip.md'),'# Trip',at(1)),folder=path.join(t.notes,sidecarFolder(md));t.write(path.join(folder,'map.png'),'PNG');
 await t.copy.sweep();
 fs.rmSync(path.join(t.target,'Trip.md'));fs.rmSync(path.join(t.target,sidecarFolder(md)),{recursive:true});
 fs.rmSync(path.join(t.target,'B.nm'));t.write(files[1],'changed here since',at(2));
 const result=await t.copy.check();
 assert.equal(result.trashed,1);
 assert.deepEqual(t.trashed,[md,folder],'moved to the Recycle Bin, never deleted');
 assert.equal(fs.existsSync(md),false);
 assert.equal(read(path.join(t.target,'B.nm')),'changed here since','changed here: kept and copied again');
 assert.ok(!Object.keys(JSON.parse(read(t.stateFile)).copies).includes('Trip.md'),'forgotten once recycled');
 assert.deepEqual(await t.copy.check(),none);
});

test('when many copies go missing at once, no original is recycled, and everything else still syncs',async()=>{
 const t=setup(),files=await synced(t,10);
 for(const name of ['A.nm','B.nm','C.nm','D.nm'])fs.rmSync(path.join(t.target,name));
 t.write(path.join(t.target,'E.nm'),'edited on the Mac',at(2));
 const result=await t.copy.check();
 assert.equal(result.trashed,0);assert.equal(result.pulled,1);
 assert.deepEqual(t.trashed,[]);
 for(const file of files.slice(0,4))assert.equal(fs.existsSync(file),true);
 assert.equal(read(files[4]),'edited on the Mac','the rest go on');
 assert.ok(t.logs.some(line=>/4 of 10 synced copies are missing.*none/.test(line)),t.logs.join('\n'));
 assert.equal(t.copy.status().files[files[0]].state,'error');
 assert.equal(fs.existsSync(path.join(t.target,'A.nm')),false,'nor are they copied back while it is unclear');
 const u=setup(),five=await synced(u,5);
 fs.rmSync(path.join(u.target,'A.nm'));fs.rmSync(path.join(u.target,'B.nm'));
 assert.equal((await u.copy.check()).trashed,0,'two of five is more than a fifth');
 assert.equal(fs.existsSync(five[0]),true);
 const v=setup(),[only]=await synced(v,1);
 fs.rmSync(path.join(v.target,'A.nm'));
 assert.equal((await v.copy.check()).trashed,0,'every synced copy gone looks like iCloud, not a person');
 assert.equal(fs.existsSync(only),true);
});

test('with iCloud Drive unavailable nothing happens; with only its NoteMind folder gone, nothing is recycled and the copies are made again',async()=>{
 const t=setup(),files=await synced(t,6);
 fs.rmSync(t.cloud,{recursive:true});
 assert.deepEqual(await t.copy.check(),none);
 assert.deepEqual(t.trashed,[]);
 for(const file of files)assert.equal(fs.existsSync(file),true);
 assert.equal(fs.existsSync(t.target),false);
 fs.mkdirSync(t.cloud,{recursive:true});
 const result=await t.copy.check();
 assert.equal(result.trashed,0);assert.equal(result.copied,6);
 assert.deepEqual(list(t.target),['A.nm','B.nm','C.nm','D.nm','E.nm','F.nm']);
});

test('a copy iCloud has evicted (".Name.ext.icloud") counts as present: kept, not recycled, not copied over',async()=>{
 const t=setup(),files=await synced(t,6);
 fs.rmSync(path.join(t.target,'A.nm'));t.write(path.join(t.target,'.A.nm.icloud'),'placeholder');
 assert.deepEqual(await t.copy.check(),none);
 assert.deepEqual(t.trashed,[]);
 assert.equal(fs.existsSync(files[0]),true);
 assert.equal(fs.existsSync(path.join(t.target,'A.nm')),false,'the placeholder is left for iCloud to bring back');
 fs.rmSync(path.join(t.target,'.A.nm.icloud'));
 assert.equal((await t.copy.check()).trashed,1,'gone for real: recycled');
});

test('state from before two-way sync (no fingerprints) never brings anything back or recycles: the first pass makes the originals the baseline',async()=>{
 const t=setup();
 const a=t.write(path.join(t.notes,'A.nm'),'here',at(1)),b=t.write(path.join(t.notes,'B.nm'),'b',at(1)),c=t.write(path.join(t.notes,'C.nm'),'c',at(1));
 t.write(path.join(t.target,'A.nm'),'different in iCloud Drive',at(2));t.write(path.join(t.target,'C.nm'),'c',at(1));
 fs.writeFileSync(t.stateFile,JSON.stringify({copies:{'A.nm':{source:a},'B.nm':{source:b},'C.nm':{source:c}}}));
 const result=await t.copy.check();
 assert.equal(result.pulled,0);assert.equal(result.trashed,0);assert.equal(result.conflicts,0);
 assert.equal(read(a),'here');
 assert.equal(read(path.join(t.target,'A.nm')),'here','the original wins, as before');
 assert.equal(read(path.join(t.target,'B.nm')),'b','a missing copy is made again, not taken as deleted');
 assert.ok(Object.values(JSON.parse(read(t.stateFile)).copies).every(entry=>entry.fp?.sha256),'each entry now has a fingerprint');
 t.write(path.join(t.target,'C.nm'),'edited on the Mac',at(3));
 assert.equal((await t.copy.check()).pulled,1,'from then on, changes come back');
 assert.equal(read(c),'edited on the Mac');
});

test('changes elsewhere are noticed by watching the folder (after it settles), on focus and every so often; turning off or disposing stops all of it',async()=>{
 let clock=1e9;const watchers=[];
 const t=setup({now:()=>clock,pollMs:120000,watch:(dir,listener)=>{const w={dir,listener,closed:false,close(){this.closed=true;},on(){}};watchers.push(w);return w;}});
 const file=t.write(path.join(t.notes,'A.nm'),'a',at(1));
 assert.equal(watchers.length,0,'nothing is watched before the first pass');
 await t.copy.sweep();
 assert.equal(watchers.length,1);assert.equal(watchers[0].dir,t.target);
 assert.equal(t.timers.length,1,'a periodic look is waiting');
 t.write(path.join(t.target,'A.nm'),'from the Mac',at(2));
 watchers[0].listener('rename','.A.nm.0f8fad5b-d9cb-469f-a165-70867728950e.tmp');
 assert.equal(t.timers.length,1,'a hidden temporary is not a change');
 watchers[0].listener('change','A.nm');watchers[0].listener('change','A.nm');
 assert.equal(t.timers.length,2,'changes in a row make one look');
 const look=t.timers.splice(1,1)[0];look.fn();await t.copy.flush();
 assert.equal(read(file),'from the Mac');
 assert.equal(watchers.length,1,'one watcher');
 assert.equal(t.timers.length,1,'the periodic look is set again');
 t.timers.splice(0);
 t.copy.focused();assert.equal(t.timers.length,0,'focus right after a pass does nothing');
 clock+=60000;t.copy.focused();assert.equal(t.timers.length,1,'focus later looks again');
 await t.copy.setEnabled(false);
 assert.equal(watchers[0].closed,true);assert.equal(t.timers.length,0,'turned off: nothing waiting');
 await t.copy.setEnabled(true);
 assert.equal(watchers.length,2);
 t.copy.dispose();
 assert.equal(watchers[1].closed,true);assert.equal(t.timers.length,0);
 watchers[1].listener('change','A.nm');assert.equal(t.timers.length,0,'disposed: events are ignored');
});
