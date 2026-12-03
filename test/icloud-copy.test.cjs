'use strict';
// Sync Notepads with iCloud Drive (src/icloud-copy.cjs), against temporary folders standing in for the home folder and iCloud Drive.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createICloudCopy,iCloudDriveRoot,libraryDrafts,draftFileName,MISSING_MS,DEFER_LIMIT,POLL_MS}=require('../src/icloud-copy.cjs');
const {NotesStore}=require('../src/notes-store.cjs');
const {sidecarFolder}=require('../src/markdown-files.cjs');

/** `open(file)` stands in for NoteMind's open tabs; the Recycle Bin is a folder (trashed lists what went there); pulled lists the reloads asked for;
 * downloads lists the evicted copies iCloud was asked for; `advance(ms)` moves the clock on. */
function setup({enabled=true,drafts,open=()=>null,recycle=true,...options}={}){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-icloud-')),home=path.join(root,'home'),notes=path.join(home,'Documents','NoteMind'),cloud=path.join(home,'Library','Mobile Documents','com~apple~CloudDocs'),data=path.join(root,'data');
 for(const dir of [notes,cloud,data])fs.mkdirSync(dir,{recursive:true});
 const prefsFile=path.join(data,'icloud-copy.json'),stateFile=path.join(data,'icloud-copy-state.json');
 if(enabled)fs.writeFileSync(prefsFile,JSON.stringify({enabled:true}));
 const timers=[],fake={setTimeout:(fn)=>{const t={fn,unref(){}};timers.push(t);return t;},clearTimeout:t=>{const i=timers.indexOf(t);if(i>=0)timers.splice(i,1);}};
 const logs=[],trashed=[],pulled=[],downloads=[],clock={now:Date.now()},bin=path.join(root,'Bin'),store=new NotesStore(path.join(data,'notes-library'),path.join(data,'note-recovery'));
 const trash=async file=>{fs.mkdirSync(bin,{recursive:true});fs.renameSync(file,path.join(bin,trashed.length+' '+path.basename(file)));trashed.push(file);};
 const copy=createICloudCopy({home,notesFolder:notes,target:path.join(cloud,'NoteMind'),iCloudRoot:cloud,prefsFile,stateFile,drafts:drafts?()=>drafts(store):()=>libraryDrafts(store),openState:file=>open(file),trash:recycle?trash:null,onPulled:file=>pulled.push(file),log:m=>logs.push(m),timers:fake,now:()=>clock.now,download:file=>downloads.push(file),...options});
 const write=(file,text='x',time)=>{fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file,text);if(time)fs.utimesSync(file,time,time);return file;};
 const runTimers=async()=>{while(timers.length)timers.shift().fn();await copy.flush();};
 return {root,home,notes,cloud,target:path.join(cloud,'NoteMind'),data,prefsFile,stateFile,copy,write,timers,runTimers,logs,store,trashed,pulled,downloads,advance:ms=>{clock.now+=ms;}};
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

test('a failed draft copy retries and clears its error badge after a successful copy',async()=>{
 let source;
 const t=setup({drafts:()=>[{id:'draft-1',title:'Retry me',created:'2026-12-02',file:source}]});
 source=path.join(t.data,'draft.wm');
 await t.copy.syncDrafts();
 assert.equal(t.copy.status().drafts['draft-1'].state,'error');
 assert.ok(t.timers.length>0,'a failed copy schedules a retry');
 t.write(source,'saved draft');
 t.timers.shift().fn();await t.copy.flush();
 assert.notEqual(t.copy.status().drafts['draft-1']?.state,'error');
 assert.equal(read(path.join(t.target,'Drafts','Retry me.nm')),'saved draft');
});

test('iCloud Drive changes use a 30-second fallback poll',()=>assert.equal(POLL_MS,30000));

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

test('a Markdown Notepad\'s picture folder syncs file by file against what was last synced, never by which time is newer, and never deletes',async()=>{
 const t=setup(),file=t.write(path.join(t.notes,'N.md'),'![x](y.png)'),folder=sidecarFolder(file);
 const here=rel=>path.join(t.notes,folder,rel),there=rel=>path.join(t.target,folder,rel),old=new Date('2020-01-01T00:00:00Z'),older=new Date('2019-01-01T00:00:00Z');
 t.write(here('notemind.json'),'{"tags":["a"]}');t.write(here('p.png'),'PNG');
 await t.copy.sweep();
 assert.equal(read(there('notemind.json')),'{"tags":["a"]}');
 // Changed in iCloud Drive only, to a file OLDER than the one here (another computer's clock, or a late arrival): it comes in.
 t.write(there('notemind.json'),'{"tags":["new"]}',old);
 await t.copy.check();
 assert.equal(read(here('notemind.json')),'{"tags":["new"]}','changed only in iCloud Drive: brought in, whatever its time');
 assert.equal(read(there('notemind.json')),'{"tags":["new"]}','and never written back over');
 // Changed here only, to a file older than the copy: it goes out.
 t.write(here('notemind.json'),'{"tags":["here"]}',older);
 await t.copy.check();
 assert.equal(read(there('notemind.json')),'{"tags":["here"]}','changed only here: sent, whatever its time');
 // A quiet pass leaves both alone, again and again.
 for(let i=0;i<3;i++){const quiet=await t.copy.check();assert.equal(quiet.copied+quiet.pulled,0);assert.equal(read(here('notemind.json')),'{"tags":["here"]}');assert.equal(read(there('notemind.json')),'{"tags":["here"]}');}
 // Changed on both sides: this computer's stays and goes out; the iCloud version is kept beside on both sides.
 t.write(here('p.png'),'PNG here');t.write(there('p.png'),'PNG there',old);
 await t.copy.check();
 assert.equal(read(here('p.png')),'PNG here');assert.equal(read(there('p.png')),'PNG here');
 assert.equal(read(here('p (iCloud).png')),'PNG there');assert.equal(read(there('p (iCloud).png')),'PNG there');
 // Gone from iCloud Drive while unchanged here: never deleted here, and not sent back unless it changes here.
 fs.rmSync(there('p (iCloud).png'));
 await t.copy.check();
 assert.equal(read(here('p (iCloud).png')),'PNG there','a picture is never deleted here');
 assert.ok(!fs.existsSync(there('p (iCloud).png')));
 assert.deepEqual(t.trashed,[]);
});

test('two computers through one iCloud Drive: a picture folder file that arrives after its Notepad comes in, and the two never overwrite each other',async()=>{
 const a=setup(),file=a.write(path.join(a.notes,'N.md'),'v1'),folder=sidecarFolder(file);
 const b=setup({target:a.target,iCloudRoot:a.cloud});
 const meta=(t,root=t.notes)=>read(path.join(root,folder,'notemind.json'));
 a.write(path.join(a.notes,folder,'notemind.json'),'{"tags":["old"]}');
 await a.copy.sweep();await b.copy.sweep();
 assert.equal(meta(b),'{"tags":["old"]}');
 // B saves the Notepad and its tags.
 b.write(path.join(b.notes,'N.md'),'v2');b.write(path.join(b.notes,folder,'notemind.json'),'{"tags":["new"]}');
 await b.copy.check();
 // iCloud Drive brings A the Notepad before notemind.json: A takes N.md while the old notemind.json is still there.
 const cj=path.join(a.target,folder,'notemind.json'),arrived=fs.readFileSync(cj),at=fs.statSync(cj).mtime;
 a.write(cj,'{"tags":["old"]}',new Date('2020-01-01T00:00:00Z'));
 await a.copy.check();
 assert.equal(read(path.join(a.notes,'N.md')),'v2');
 fs.writeFileSync(cj,arrived);fs.utimesSync(cj,at,at);
 for(let i=0;i<3;i++){await a.copy.check();await b.copy.check();assert.equal(meta(a,a.target),'{"tags":["new"]}','pass '+i);}
 assert.equal(meta(a),'{"tags":["new"]}');assert.equal(meta(b),'{"tags":["new"]}');
 // A later edit on A keeps B's tags everywhere.
 a.write(path.join(a.notes,'N.md'),'v3');
 await a.copy.check();await b.copy.check();
 assert.equal(read(path.join(b.notes,'N.md')),'v3');
 assert.equal(meta(a),'{"tags":["new"]}');assert.equal(meta(b),'{"tags":["new"]}');assert.equal(meta(a,a.target),'{"tags":["new"]}');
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

test('when the library cannot be read, every copy stays and bounded retries continue until it recovers',async()=>{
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
 failing=Infinity;
 for(let tries=0;tries<8;tries++)await t.copy.syncDrafts();
 assert.equal(t.timers.length,1,'a capped-backoff retry remains scheduled after repeated failures');
 assert.equal(t.copy.status().draftsFailed,true,'persistent failures remain visible');
 failing=0;
 await t.runTimers();
 assert.equal(t.copy.status().draftsFailed,false,'a readable library clears the error');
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
/** A copy that went missing is only taken as deleted once it stays missing: look, wait ten minutes, look again. */
async function settled(t){const first=await t.copy.check();t.advance(MISSING_MS);const second=await t.copy.check();return {first,second};}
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

test('a copy deleted on another computer sends its unchanged original to the Recycle Bin, never a Markdown file\'s picture folder; a changed one is kept and copied again',async()=>{
 const t=setup(),files=await synced(t,8);
 const md=t.write(path.join(t.notes,'Trip.md'),'# Trip',at(1)),folder=path.join(t.notes,sidecarFolder(md));t.write(path.join(folder,'map.png'),'PNG');
 await t.copy.sweep();
 fs.rmSync(path.join(t.target,'Trip.md'));fs.rmSync(path.join(t.target,sidecarFolder(md)),{recursive:true});
 fs.rmSync(path.join(t.target,'B.nm'));t.write(files[1],'changed here since',at(2));
 const {first,second:result}=await settled(t);
 assert.equal(first.trashed,0,'not on the first look');
 assert.equal(result.trashed,1);
 assert.deepEqual(t.trashed,[md],'the Notepad file moved to the Recycle Bin, never deleted');
 assert.equal(fs.existsSync(md),false);
 assert.equal(read(path.join(folder,'map.png')),'PNG','its picture folder stays where it is');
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
 assert.equal((await settled(t)).second.trashed,1,'gone for real: recycled');
});

test('state from before two-way sync (no fingerprints) never brings anything back or recycles: a differing copy is kept beside, the same one becomes the baseline',async()=>{
 const t=setup();
 const a=t.write(path.join(t.notes,'A.nm'),'here',at(1)),b=t.write(path.join(t.notes,'B.nm'),'b',at(1)),c=t.write(path.join(t.notes,'C.nm'),'c',at(1));
 t.write(path.join(t.target,'A.nm'),'different in iCloud Drive',at(2));t.write(path.join(t.target,'C.nm'),'c',at(1));
 fs.writeFileSync(t.stateFile,JSON.stringify({copies:{'A.nm':{source:a},'B.nm':{source:b},'C.nm':{source:c}}}));
 const result=await t.copy.check();
 assert.equal(result.pulled,0);assert.equal(result.trashed,0);assert.equal(result.conflicts,1);
 assert.equal(read(a),'here');
 assert.equal(read(path.join(t.target,'A.nm')),'here','the original keeps its name');
 assert.equal(read(path.join(t.notes,'A (iCloud).nm')),'different in iCloud Drive','what another computer may have edited is kept beside it, never lost');
 assert.equal(read(path.join(t.target,'A (iCloud).nm')),'different in iCloud Drive');
 assert.equal(read(path.join(t.target,'B.nm')),'b','a missing copy is made again, not taken as deleted');
 assert.ok(Object.values(JSON.parse(read(t.stateFile)).copies).every(entry=>entry.fp?.sha256),'each entry now has a fingerprint');
 t.write(path.join(t.target,'C.nm'),'edited on the Mac',at(3));
 assert.equal((await t.copy.check()).pulled,1,'from then on, changes come back');
 assert.equal(read(c),'edited on the Mac');
});

test('changes elsewhere are noticed by watching the folder, polling and focus; turning off or disposing stops all of it',async()=>{
 let clock=1e9;const watchers=[];
 const t=setup({now:()=>clock,pollMs:POLL_MS,watch:(dir,listener)=>{const w={dir,listener,closed:false,close(){this.closed=true;},on(){}};watchers.push(w);return w;}});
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

// Regressions from the two-way sync review.
const caseless=(()=>{const probe=path.join(os.tmpdir(),'notemind-Case-'+process.pid);fs.writeFileSync(probe,'');try{return fs.existsSync(probe.toLowerCase().replace(os.tmpdir().toLowerCase(),os.tmpdir()));}finally{fs.rmSync(probe,{force:true});}})();
const entries=t=>JSON.parse(read(t.stateFile)).copies;

test('updating from 1.4 (entries without fingerprints): a copy that differs is kept beside the Notepad, so another computer\'s edits are never pushed over',async()=>{
 const t=setup(),file=t.write(path.join(t.notes,'Plan.nm'),'edited on this PC before updating',at(1));
 t.write(path.join(t.target,'Plan.nm'),'edited on the Mac',at(2));
 fs.writeFileSync(t.stateFile,JSON.stringify({copies:{'Plan.nm':{source:file}}}));
 const result=await t.copy.check();
 assert.equal(result.conflicts,1);assert.equal(result.pulled,0);
 assert.equal(read(file),'edited on this PC before updating');
 assert.equal(read(path.join(t.notes,'Plan (iCloud).nm')),'edited on the Mac','the Mac\'s version is kept beside it');
 assert.equal(read(path.join(t.target,'Plan (iCloud).nm')),'edited on the Mac','and stays in iCloud Drive for the Mac');
 assert.deepEqual(await t.copy.check(),none,'from then on a baseline: nothing more');
});

test('names that differ only in case are one Notepad on Mac and Windows: one entry, no conflict, the copy follows a case-only rename',{skip:!caseless&&'needs a case-insensitive file system'},async()=>{
 let registered=[];
 const t=setup({platform:'darwin',registeredFiles:async()=>registered});
 const file=t.write(path.join(t.notes,'Week.nm'),'w',at(1));
 await t.copy.sweep();
 registered=[path.join(t.notes,'WEEK.NM')];
 assert.deepEqual(await t.copy.check(),none,'the library\'s spelling of the same file is the same Notepad');
 const lower=path.join(t.notes,'week.nm');fs.renameSync(file,path.join(t.notes,'tmp.nm'));fs.renameSync(path.join(t.notes,'tmp.nm'),lower);
 registered=[lower];
 const result=await t.copy.check();
 assert.equal(result.conflicts,0);assert.equal(result.trashed,0);assert.equal(result.removed,0);
 assert.deepEqual(Object.keys(entries(t)),['week.nm'],'one entry, never a second for the same file');
 assert.deepEqual(fs.readdirSync(t.target),['week.nm'],'the copy is renamed too');
 assert.deepEqual(list(t.notes),['week.nm'],'no conflict copy');
 assert.deepEqual(await t.copy.check(),none);
});

test('when both sides changed to the same content, nothing is kept twice: that content is the new baseline',async()=>{
 const t=setup(),file=t.write(path.join(t.notes,'Same.nm'),'base',at(1)),copy=path.join(t.target,'Same.nm');
 await t.copy.sweep();
 t.write(file,'the same edit',at(2));t.write(copy,'the same edit',at(3));
 assert.deepEqual(await t.copy.check(),none);
 assert.deepEqual(list(t.notes),['Same.nm']);
 assert.equal(t.copy.status().files[file].state,undefined);
 t.write(copy,'edited on the Mac',at(4));
 assert.equal((await t.copy.check()).pulled,1,'and later changes come back');
});

test('deletions elsewhere are counted over an hour, not per pass, and a copy must stay missing for ten minutes and two looks',async()=>{
 const t=setup(),files=await synced(t,10);
 fs.rmSync(path.join(t.target,'A.nm'));
 assert.equal((await t.copy.check()).trashed,0);
 assert.equal((await t.copy.check()).trashed,0,'two looks at once are not ten minutes');
 assert.equal(fs.existsSync(path.join(t.target,'A.nm')),false,'nor is it copied back while it waits');
 t.advance(MISSING_MS);
 assert.equal((await t.copy.check()).trashed,1);
 fs.rmSync(path.join(t.target,'B.nm'));
 const back=fs.readFileSync(path.join(t.target,'C.nm'));fs.rmSync(path.join(t.target,'C.nm'));
 await t.copy.check();
 fs.writeFileSync(path.join(t.target,'C.nm'),back);fs.utimesSync(path.join(t.target,'C.nm'),at(1),at(1));
 t.advance(MISSING_MS);
 assert.equal((await t.copy.check()).trashed,1,'B, gone for ten minutes; C came back, so it is kept');
 assert.equal(fs.existsSync(files[2]),true);
 fs.rmSync(path.join(t.target,'D.nm'));
 const {second}=await settled(t);
 assert.equal(second.trashed,0,'a third within the hour is too many, even one pass at a time');
 assert.equal(fs.existsSync(files[3]),true);
 assert.ok(t.logs.some(line=>/1 of 8 synced copies are missing.*2 more recycled in the last hour.*none/.test(line)),t.logs.join('\n'));
 t.advance(3600000);
 assert.equal((await t.copy.check()).trashed,1,'an hour on, it goes');
 assert.deepEqual(t.trashed,[files[0],files[1],files[3]]);
});

test('a folder renamed in iCloud Drive moves its Notepads here too, instead of recycling them and bringing them in again',async()=>{
 const t=setup(),files=await synced(t,6);
 const rome=t.write(path.join(t.notes,'Trips','Rome.nm'),'rome',at(1)),paris=t.write(path.join(t.notes,'Trips','Paris.md'),'# Paris',at(1));
 t.write(path.join(t.notes,'Trips',sidecarFolder(paris),'map.png'),'PNG');
 await t.copy.sweep();
 fs.renameSync(path.join(t.target,'Trips'),path.join(t.target,'Travel'));
 const result=await t.copy.check();
 assert.equal(result.trashed,0);assert.equal(result.imported,0);assert.equal(result.conflicts,0);
 assert.deepEqual(t.trashed,[]);
 assert.equal(fs.existsSync(rome),false);
 assert.equal(read(path.join(t.notes,'Travel','Rome.nm')),'rome');
 assert.equal(read(path.join(t.notes,'Travel','Paris.md')),'# Paris');
 assert.equal(read(path.join(t.notes,'Travel',sidecarFolder(paris),'map.png')),'PNG','a Markdown Notepad\'s folder is copied with it');
 assert.equal(read(path.join(t.notes,'Trips',sidecarFolder(paris),'map.png')),'PNG','and never moved away from where it was');
 assert.ok(Object.keys(entries(t)).includes(path.join('Travel','Rome.nm')));
 assert.ok(!Object.keys(entries(t)).some(name=>name.startsWith('Trips')));
 assert.deepEqual(await t.copy.check(),none,'settled');
 assert.equal(files.length,6);
});

test('a copy evicted from this Mac is downloaded before a change here goes out, never written over; after a few tries the change is kept beside',async()=>{
 const t=setup(),files=await synced(t,6),copy=path.join(t.target,'A.nm'),placeholder=path.join(t.target,'.A.nm.icloud');
 fs.rmSync(copy);t.write(placeholder,'placeholder');
 t.write(files[0],'edited here',at(2));
 assert.deepEqual(await t.copy.check(),none);
 assert.deepEqual(t.downloads,[copy],'iCloud is asked for the copy');
 assert.equal(fs.existsSync(copy),false,'nothing is written over a copy this Mac cannot see');
 t.write(copy,'note 0',at(1));fs.rmSync(placeholder);
 assert.equal((await t.copy.check()).copied,1,'once it is here and unchanged, the change goes out');
 assert.equal(read(copy),'edited here');
 const u=setup(),more=await synced(u,6),other=path.join(u.target,'A.nm');
 fs.rmSync(other);u.write(path.join(u.target,'.A.nm.icloud'),'placeholder');
 u.write(more[0],'edited here',at(2));
 for(let i=0;i<DEFER_LIMIT;i++)assert.deepEqual(await u.copy.check(),none);
 assert.equal(u.downloads.length,DEFER_LIMIT);
 assert.equal((await u.copy.check()).conflicts,1,'still not here: the change is kept beside instead');
 assert.equal(read(path.join(u.notes,'A (this computer).nm')),'edited here');
 assert.equal(read(path.join(u.target,'A (this computer).nm')),'edited here');
 assert.equal(fs.existsSync(other),false,'the evicted copy is still never written over');
 assert.equal(u.copy.status().files[more[0]].state,'conflict');
 fs.rmSync(path.join(u.target,'.A.nm.icloud'));u.write(other,'edited on the Mac',at(3));
 assert.equal((await u.copy.check()).pulled,1,'when it comes down, the iCloud version takes the name');
 assert.equal(read(more[0]),'edited on the Mac');
});

test('an evicted copy waits passes, not saves; at most one "(this computer)" while it stays evicted; a copy that comes down unchanged takes this computer\'s version',async()=>{
 const t=setup(),files=await synced(t,6),copy=path.join(t.target,'A.nm'),placeholder=path.join(t.target,'.A.nm.icloud');
 fs.rmSync(copy);t.write(placeholder,'placeholder');
 for(let i=0;i<DEFER_LIMIT*3;i++){t.write(files[0],'save '+i,at(2+i%5));t.copy.saved(files[0]);await t.runTimers();}
 assert.equal(fs.existsSync(path.join(t.notes,'A (this computer).nm')),false,'many saves are not passes');
 for(let i=0;i<DEFER_LIMIT;i++)await t.copy.check();
 assert.equal((await t.copy.check()).conflicts,1,'passes are counted');
 assert.equal(read(path.join(t.notes,'A (this computer).nm')),'save 14');
 for(let i=0;i<DEFER_LIMIT*2;i++){t.write(files[0],'more '+i,at(10+i%5));t.copy.saved(files[0]);await t.runTimers();assert.equal((await t.copy.check()).conflicts,0);}
 assert.deepEqual(list(t.notes).filter(name=>name.startsWith('A ')),['A (this computer).nm'],'only one side file while the copy stays evicted');
 fs.rmSync(placeholder);t.write(copy,'note 0',at(1));   // comes down as it was last synced: nobody changed it elsewhere
 const result=await t.copy.check();
 assert.equal(result.pulled,0,'the old baseline is not taken as a change elsewhere');
 assert.equal(result.copied,1);
 assert.equal(read(files[0]),'more 9','the Notepad keeps its edits');
 assert.equal(read(copy),'more 9','and they go out');
 assert.deepEqual(t.pulled,[]);
 assert.deepEqual(await t.copy.check(),none,'settled');
 // Changed here again after its version was kept beside, and changed elsewhere: both kept, nothing pulled over the edits.
 const u=setup(),more=await synced(u,6),other=path.join(u.target,'A.nm');
 fs.rmSync(other);u.write(path.join(u.target,'.A.nm.icloud'),'placeholder');
 u.write(more[0],'edited here',at(2));
 for(let i=0;i<=DEFER_LIMIT;i++)await u.copy.check();
 u.write(more[0],'edited again',at(3));
 fs.rmSync(path.join(u.target,'.A.nm.icloud'));u.write(other,'edited on the Mac',at(4));
 const both=await u.copy.check();
 assert.equal(both.pulled,0);assert.equal(both.conflicts,1);
 assert.equal(read(more[0]),'edited again');
 assert.equal(read(path.join(u.notes,'A (iCloud).nm')),'edited on the Mac');
});

test('a folder renamed in iCloud Drive while its copies are evicted holds their originals until they download, then moves them',async()=>{
 const t=setup(),files=await synced(t,10);
 const a=t.write(path.join(t.notes,'Projects','A.nm'),'project a',at(1));
 await t.copy.sweep();
 // Optimize Mac Storage: only the placeholder is here, and it moves with the folder renamed elsewhere.
 fs.mkdirSync(path.join(t.target,'Work'));
 fs.rmSync(path.join(t.target,'Projects'),{recursive:true});t.write(path.join(t.target,'Work','.A.nm.icloud'),'placeholder');
 for(let i=0;i<3;i++){t.advance(MISSING_MS);const result=await t.copy.check();assert.equal(result.trashed,0);assert.equal(result.imported,0);}
 assert.deepEqual(t.trashed,[],'never recycled while the new placeholder has not downloaded');
 assert.equal(read(a),'project a');
 assert.ok(t.downloads.includes(path.join(t.target,'Work','A.nm')),'iCloud is asked for it');
 assert.equal(fs.existsSync(path.join(t.target,'Projects','A.nm')),false,'nor is the old copy made again');
 fs.rmSync(path.join(t.target,'Work','.A.nm.icloud'));t.write(path.join(t.target,'Work','A.nm'),'project a',at(1));
 const result=await t.copy.check();
 assert.equal(result.trashed,0);assert.equal(result.imported,0);
 assert.equal(fs.existsSync(a),false);
 assert.equal(read(path.join(t.notes,'Work','A.nm')),'project a','once it is here, the Notepad follows it');
 assert.equal(files.length,10);
});

test('unsaved edits that start while the original is being hashed stop a copy from being brought back over them',async()=>{
 let inLock=false,looks=0;
 const t=setup({open:()=>inLock&&looks++>0?'dirty':'clean',lock:async(f,job)=>{inLock=true;looks=0;try{return await job();}finally{inLock=false;}}});
 const file=t.write(path.join(t.notes,'Week.nm'),'v1',at(1));
 await t.copy.sweep();
 fs.utimesSync(file,at(2),at(2));   // same content, new time: the check has to hash it
 t.write(path.join(t.target,'Week.nm'),'from the Mac',at(3));
 const result=await t.copy.check();
 assert.equal(result.pulled,0);assert.equal(result.conflicts,1);
 assert.equal(read(file),'v1','never replaced under the edits');
 assert.equal(read(path.join(t.notes,'Week (iCloud).nm')),'from the Mac');
 assert.deepEqual(t.pulled,[]);
});

test('a save that lands while a copy is being brought back wins: the original is checked again under the save lock, and the iCloud version is kept beside',async()=>{
 let during=()=>{};const locked=[];
 const t=setup({lock:async(file,job)=>{locked.push(file);during(file);return job();}});
 const file=t.write(path.join(t.notes,'Week.nm'),'v1',at(1)),copy=path.join(t.target,'Week.nm');
 await t.copy.sweep();
 t.write(copy,'from the Mac',at(2));
 during=f=>fs.writeFileSync(f,'saved meanwhile');
 const result=await t.copy.check();
 assert.deepEqual(locked,[file],'the per-file lock saving uses is taken');
 assert.equal(result.pulled,0);assert.equal(result.conflicts,1);
 assert.equal(read(file),'saved meanwhile','the save is never overwritten');
 assert.equal(read(path.join(t.notes,'Week (iCloud).nm')),'from the Mac');
 assert.equal(read(copy),'saved meanwhile');
 assert.deepEqual(t.pulled,[]);
 assert.deepEqual(list(t.notes),['Week (iCloud).nm','Week.nm'],'no temporary left');
 let state=null;
 const u=setup({open:()=>state,lock:async(f,job)=>{state='dirty';return job();}});
 const other=u.write(path.join(u.notes,'Open.nm'),'v1',at(1));
 await u.copy.sweep();
 u.write(path.join(u.target,'Open.nm'),'from the Mac',at(2));
 assert.equal((await u.copy.check()).conflicts,1,'unsaved edits that appear meanwhile count too');
 assert.equal(read(other),'v1');
});

test('a Notepad on a drive that is not here (unplugged, offline share) is not taken as deleted: its copy stays; one NoteMind deleted is removed',async()=>{
 const t=setup(),drive=path.join(t.root,'Drive'),file=t.write(path.join(drive,'Notes','Far.nm'),'far',at(1));
 t.copy.saved(file);await t.runTimers();
 const name=t.copy.copyName(file),copy=path.join(t.target,name);
 assert.equal(read(copy),'far');
 fs.renameSync(drive,path.join(t.root,'Away'));
 assert.equal((await t.copy.check()).removed,0);
 assert.equal(read(copy),'far','kept: on other computers this would recycle the Notepad');
 assert.ok(Object.keys(entries(t)).includes(name));
 fs.renameSync(path.join(t.root,'Away'),drive);
 assert.deepEqual(await t.copy.check(),none,'back again: nothing to do');
 fs.rmSync(drive,{recursive:true});t.copy.deleted(file);
 assert.equal((await t.copy.check()).removed,1,'deleted in NoteMind: the copy goes even with its folder');
 assert.equal(fs.existsSync(copy),false);
});

test('two Notepads that would share a copy name get their own: the second is "Name (2)"',async()=>{
 const t=setup();
 const inNotes=t.write(path.join(t.notes,'Desktop','Idea.md'),'in the NoteMind folder',at(1)),onDesk=t.write(path.join(t.home,'Desktop','Idea.md'),'on the Desktop',at(1));
 t.copy.saved(inNotes);await t.runTimers();
 t.copy.saved(onDesk);await t.runTimers();
 assert.equal(read(path.join(t.target,'Desktop','Idea.md')),'in the NoteMind folder');
 assert.equal(read(path.join(t.target,'Desktop','Idea (2).md')),'on the Desktop');
 assert.deepEqual(await t.copy.sweep(),none,'stable: no conflicts, nothing brought in, nothing copied');
 assert.deepEqual(list(t.notes),['Desktop/Idea.md']);
 t.write(onDesk,'edited on the Desktop',at(2));t.copy.saved(onDesk);await t.runTimers();
 assert.equal(read(path.join(t.target,'Desktop','Idea (2).md')),'edited on the Desktop');
 assert.equal(read(path.join(t.target,'Desktop','Idea.md')),'in the NoteMind folder','each keeps its own copy');
 assert.equal(Object.keys(entries(t)).length,2);
});

test('a Markdown Notepad deleted here removes its copy in iCloud Drive, never the copy\'s picture folder',async()=>{
 const t=setup();
 const md=t.write(path.join(t.notes,'Trip.md'),'# Trip'),folder=sidecarFolder(md);t.write(path.join(t.notes,folder,'map.png'),'PNG');
 await t.copy.sweep();
 assert.equal(read(path.join(t.target,folder,'map.png')),'PNG');
 fs.rmSync(md);
 assert.equal((await t.copy.sweep()).removed,1);
 assert.equal(fs.existsSync(path.join(t.target,'Trip.md')),false);
 assert.equal(read(path.join(t.target,folder,'map.png')),'PNG','the picture folder stays in iCloud Drive');
 assert.equal(read(path.join(t.notes,folder,'map.png')),'PNG');
});
