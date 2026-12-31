// A second process changes the files all the time, in every way there is, while NoteMind saves them. Each version it finished must be found: in the
// file, in what NoteMind was told about, or in a file beside. NM_STRESS_SECONDS and NM_STRESS_SEED make it longer or another one.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),{createHash}=require('node:crypto');
const working=require('../src/archive/nm-working.cjs'),pack=require('../src/archive/nm-pack.cjs'),zip=require('../src/archive/nm-zip.cjs'),{replaceIfUnchanged}=require('../src/main/guarded-write.cjs');
let replacing=null;try{replacing=require('../src/archive/replace-file.cjs');}catch{}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),SECONDS=Number(process.env.NM_STRESS_SECONDS)||2,SEED=Number(process.env.NM_STRESS_SEED)||20261229;
// For the time asked for and until there is enough to judge by: a busy computer needs longer.
const ENOUGH=20,LIMIT=SECONDS+180,running=(began,enough)=>Date.now()-began<SECONDS*1000||!enough()&&Date.now()-began<LIMIT*1000;
const ids=bytes=>[...bytes.toString('latin1').matchAll(/<v(\d+)>[^<]*<\/v\1>/g)].map(match=>Number(match[1]));
for(const drive of ['swap','link'])test(`no version of another program is lost while NoteMind saves (${drive})`,{timeout:(LIMIT+60)*1000},async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'nm-stress-')),dir=path.join(root,'Notes'),data=path.join(root,'data'),log=path.join(root,'other.log');fs.mkdirSync(dir);t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const env=process.env.NOTEMIND_DATA;process.env.NOTEMIND_DATA=data;t.after(()=>{if(env===undefined)delete process.env.NOTEMIND_DATA;else process.env.NOTEMIND_DATA=env;});
 if(replacing){const {native,lookMs}=replacing.seams;replacing.useFolder(null);if(drive==='link')replacing.seams.native=null;replacing.seams.lookMs=300;t.after(()=>{Object.assign(replacing.seams,{native,lookMs});replacing.useFolder(null);});}
 const told=new Map(),count={saved:0,noticed:0},bad=[];   // file name -> the versions NoteMind saw there
 // What the person is shown when told that the file changed: the file as it is once nobody writes to it.
 const calm=async file=>{const now=()=>{const stat=fs.statSync(file,{bigint:true,throwIfNoEntry:false});return stat?[stat.dev,stat.ino,stat.size,stat.mtimeNs].join():null;};for(let last;;){
  const mark=now(),seen=replacing?.look(file);let bytes=Buffer.alloc(0);try{bytes=fs.readFileSync(file);}catch(error){if(error.code!=='ENOENT')throw error;}
  const whole=now()===mark;if(whole&&mark===last){for(const id of ids(bytes))told.get(path.basename(file)).add(id);return {bytes,seen:mark===null?null:seen};}
  last=whole?mark:undefined;await pause(6);
 }};
 const names=['One.md','Two.txt','Three.nm','Four.nm'],files=names.map(name=>path.join(dir,name)),began=Date.now(),stop=path.join(root,'stop'),makers=[];let going=true;
 for(const file of files){
  told.set(path.basename(file),new Set());let n=0;
  if(/\.nm$/.test(file)){
   const folder=path.join(data,'open',path.basename(file)),compact=file.includes('Four');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify({format:'notemind',version:2,id:path.basename(file),created:'2026-12-08T00:00:00.000Z'}));
   const write=async()=>{fs.writeFileSync(path.join(folder,'document.md'),'ours '+ ++n+' '+'x'.repeat(n%97));const state=working.readState(folder);await working.writeState(folder,{...state,changed:new Date().toISOString()});};
   await working.writeState(folder,working.newState({id:path.basename(file),source:{path:file,size:null,mtimeMs:null,directory:null}}));await write();await pack.pack({folder,target:file});
   makers.push((async()=>{while(going){
    await write();let options={folder,target:file,forceCompact:compact};
    for(;;)try{await pack.pack(options);count.saved++;break;}catch(error){if(error.code!=='TARGET_CHANGED'){bad.push(error.stack);break;}count.noticed++;const {seen}=await calm(file);options={folder,target:file,overwrite:true,...(replacing?{seen}:{})};}
    await pause(1);
   }})());
  }else{
   let mine=Buffer.from('ours 0');fs.writeFileSync(file,mine);
   makers.push((async()=>{while(going){
    const next=Buffer.from('ours '+ ++n+' '+'y'.repeat(n%97));let expected=mine;
    for(;;)try{await replaceIfUnchanged(file,next,expected);mine=next;count.saved++;break;}catch(error){if(!/changed/.test(error.message)){bad.push(error.stack);break;}count.noticed++;const {bytes,seen}=await calm(file);expected=seen===null?null:bytes;}
    await pause(1);
   }})());
  }
 }
 const other=spawn(process.execPath,[path.join(__dirname,'helpers','same-instant-other.cjs'),JSON.stringify({files,log,seed:SEED,stop,until:began+(LIMIT+30)*1000})],{stdio:['ignore','inherit','inherit'],windowsHide:true}),ended=new Promise(resolve=>other.once('exit',resolve));
 const versions=()=>fs.existsSync(log)?fs.readFileSync(log,'latin1').split('"made"').length-1:0;
 while(running(began,()=>count.saved>ENOUGH&&versions()>ENOUGH)&&other.exitCode===null)await pause(50);
 fs.writeFileSync(stop,'');await ended;await pause(200);going=false;await Promise.all(makers);if(replacing)for(const record of [...replacing.held.values()])replacing.settle(record,{wait:false});
 const lines=fs.readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line)),found=new Map(names.map(name=>[name,new Set(told.get(name))]));
 for(const line of lines)if(line.saw)for(const id of line.saw)found.get(line.file).add(id);
 let copies=0;for(const item of fs.readdirSync(dir)){const name=names.find(name=>item.startsWith(name.split('.')[0]));if(item.includes('(from another program'))copies++;for(const id of ids(fs.readFileSync(path.join(dir,item))))found.get(name).add(id);}
 const made=lines.filter(line=>line.made),lost=made.filter(line=>!found.get(line.file).has(line.made)),counts=list=>JSON.stringify(list.reduce((sum,line)=>({...sum,[line.way+' '+line.file]:(sum[line.way+' '+line.file]||0)+1}),{}));
 t.diagnostic(`${made.length} versions of the other program, ${count.saved} saves, ${count.noticed} noticed, ${copies} kept beside, ${lost.length} lost ${counts(lost)}`);
 assert.deepEqual(bad,[]);assert.ok(made.length>ENOUGH&&count.saved>ENOUGH);
 for(const file of files.slice(2)){const archive=await zip.openArchive(file).catch(()=>null);await archive?.close();}
 // Without a swap (Windows has none), a file put there between the last comparison and the rename leaves no trace (docs/NM-FORMAT-v2.md section 7.5),
 // and neither does what is written into it then. That is rare (1 of 389 seen): more than a few per cent are lost in another way.
 const put=new Set(made.filter(line=>line.put).map(line=>line.ino)),excused=lost.filter(line=>(drive==='link'||process.platform==='win32')&&put.has(line.ino));assert.deepEqual(lost.filter(line=>!excused.includes(line)),[]);
 assert.ok(excused.length<=Math.max(1,Math.ceil(made.length*.03)),excused.length+' of '+made.length);
});
// A second process that only reads, but holds what it reads for some ms (Windows: no rename and no removal then), while files are moved, renamed and
// saved. A step may be refused; the words are somewhere under a name the person sees, whole, and nothing hidden is left.
for(const drive of ['swap','link'])test(`a file that is moved, renamed and saved while a scanner reads it is never lost (${drive})`,{timeout:(LIMIT+60)*1000},async t=>{
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'nm-stress-'))),dir=path.join(root,'Notes'),data=path.join(root,'data'),sub=path.join(dir,'Sub');fs.mkdirSync(sub,{recursive:true});fs.mkdirSync(data);
 const env=process.env.NOTEMIND_DATA,{native,lookMs}=replacing.seams,told=[];process.env.NOTEMIND_DATA=data;replacing.useFolder(null);replacing.setOnKept(item=>{if(item.file.startsWith(root))told.push(item);});if(drive==='link')replacing.seams.native=null;replacing.seams.lookMs=100;
 t.after(()=>{Object.assign(replacing.seams,{native,lookMs});replacing.setOnKept(null);replacing.useFolder(null);if(env===undefined)delete process.env.NOTEMIND_DATA;else process.env.NOTEMIND_DATA=env;fs.rmSync(root,{recursive:true,force:true});});
 const markdown=require('../src/archive/markdown-files.cjs'),{moveEntry}=require('../src/archive/move-entry.cjs'),service=require('../src/main/projects.cjs')(data,path.join(data,'workspaces')),began=Date.now(),stop=path.join(root,'stop');
 const reader=spawn(process.execPath,[path.join(__dirname,'helpers','short-reader.cjs'),JSON.stringify({dir,stop,until:began+(LIMIT+30)*1000})],{stdio:['ignore','pipe','inherit'],windowsHide:true});let said='';reader.stdout.on('data',part=>said+=part);const ended=new Promise(resolve=>reader.once('exit',resolve));while(!said)await pause(5);
 const count={steps:0,refused:0},lost=[],places={md:[path.join(dir,'A.md'),path.join(sub,'A.md')],nm:[path.join(dir,'B.nm'),path.join(sub,'B.nm')]},at={md:0,nm:0};
 fs.writeFileSync(places.md[0],'words 0');fs.writeFileSync(places.nm[0],'archive');let words='words 0',n=0,project={id:'stress',file:path.join(dir,'P0.nmpr'),name:'P0'};fs.writeFileSync(project.file,JSON.stringify({version:2,folders:['Kept'],files:[]}));project=await service.open(project.file);
 const whole=(files,text)=>files.some(file=>{try{return fs.readFileSync(file,'utf8')===text;}catch(error){if(['ENOENT','EBUSY'].includes(error.code))return false;throw error;}});
 const step=async(name,run,check)=>{count.steps++;let error=null;try{await run();}catch(caught){error=caught;count.refused++;}for(let k=0;k<40&&!check();k++)await pause(5);if(!check())lost.push(name+' '+(error?.message||'')+' '+(error?.moveCleanupError||error?.renameCleanupError||''));return !error;};
 while(running(began,()=>count.steps>ENOUGH)&&!lost.length){
  if(await step('move .md',()=>markdown.copy(places.md[at.md],places.md[1-at.md],{move:true}),()=>whole(places.md,words)))at.md=1-at.md;else at.md=fs.existsSync(places.md[at.md])?at.md:1-at.md;
  if(fs.existsSync(places.md[1-at.md]))for(let k=0;k<200&&fs.existsSync(places.md[1-at.md]);k++)try{fs.rmSync(places.md[1-at.md]);}catch{await pause(2);}   // both stayed
  if(await step('move .nm',()=>moveEntry(places.nm[at.nm],places.nm[1-at.nm]),()=>whole(places.nm,'archive')))at.nm=1-at.nm;
  const next='words '+ ++n,before=words;await step('save .md',async()=>{await replaceIfUnchanged(places.md[at.md],Buffer.from(next),Buffer.from(before));words=next;},()=>whole(places.md,words));
  const names=[project.file,path.join(dir,'P'+n+'.nmpr')];if(await step('rename .nmpr',async()=>{project=await service.rename(project,'P'+n);},()=>names.some(name=>{try{return JSON.parse(fs.readFileSync(name,'utf8')).folders[0]==='Kept';}catch(error){if(['ENOENT','EBUSY'].includes(error.code))return false;throw error;}})))continue;
  const there=names.filter(name=>fs.existsSync(name));if(there.length)project=await service.open(there[0]);
 }
 fs.writeFileSync(stop,'');await ended;for(let k=0;k<20;k++){for(const record of [...replacing.held.values()])replacing.settle(record,{wait:false});await pause(5);}
 const names=fs.readdirSync(dir,{recursive:true}).map(String);t.diagnostic(`${count.steps} steps, ${count.refused} refused, the reader had ${said.replace('ready\n','')} files; ${lost.length} lost`);
 assert.deepEqual(lost,[]);assert.ok(count.steps>ENOUGH);assert.deepEqual(names.filter(name=>path.basename(name).startsWith('.')),[]);assert.deepEqual(told,[]);assert.deepEqual(fs.existsSync(path.join(data,'replaced'))?fs.readdirSync(path.join(data,'replaced')):[],[]);
});
