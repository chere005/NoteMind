// A second process changes the files all the time, in every way there is, while NoteMind saves them. Each version it finished must be found: in the
// file, in what NoteMind was told about, or in a file beside. NM_STRESS_SECONDS and NM_STRESS_SEED make it longer or another one.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process'),{createHash}=require('node:crypto');
const working=require('../src/archive/nm-working.cjs'),pack=require('../src/archive/nm-pack.cjs'),zip=require('../src/archive/nm-zip.cjs'),{replaceIfUnchanged}=require('../src/main/guarded-write.cjs');
let replacing=null;try{replacing=require('../src/archive/replace-file.cjs');}catch{}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),SECONDS=Number(process.env.NM_STRESS_SECONDS)||2,SEED=Number(process.env.NM_STRESS_SEED)||20261229;
const ids=bytes=>[...bytes.toString('latin1').matchAll(/<v(\d+)>[^<]*<\/v\1>/g)].map(match=>Number(match[1]));
for(const drive of ['swap','link'])test(`no version of another program is lost while NoteMind saves (${drive})`,{timeout:(SECONDS+60)*1000},async t=>{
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
 const names=['One.md','Two.txt','Three.nm','Four.nm'],files=names.map(name=>path.join(dir,name)),until=Date.now()+SECONDS*1000,makers=[];
 for(const file of files){
  told.set(path.basename(file),new Set());let n=0;
  if(/\.nm$/.test(file)){
   const folder=path.join(data,'open',path.basename(file)),compact=file.includes('Four');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify({format:'notemind',version:2,id:path.basename(file),created:'2026-12-08T00:00:00.000Z'}));
   const write=async()=>{fs.writeFileSync(path.join(folder,'document.md'),'ours '+ ++n+' '+'x'.repeat(n%97));const state=working.readState(folder);await working.writeState(folder,{...state,changed:new Date().toISOString()});};
   await working.writeState(folder,working.newState({id:path.basename(file),source:{path:file,size:null,mtimeMs:null,directory:null}}));await write();await pack.pack({folder,target:file});
   makers.push((async()=>{while(Date.now()<until){
    await write();let options={folder,target:file,forceCompact:compact};
    for(;;)try{await pack.pack(options);count.saved++;break;}catch(error){if(error.code!=='TARGET_CHANGED'){bad.push(error.stack);break;}count.noticed++;const {seen}=await calm(file);options={folder,target:file,overwrite:true,...(replacing?{seen}:{})};}
    await pause(1);
   }})());
  }else{
   let mine=Buffer.from('ours 0');fs.writeFileSync(file,mine);
   makers.push((async()=>{while(Date.now()<until){
    const next=Buffer.from('ours '+ ++n+' '+'y'.repeat(n%97));let expected=mine;
    for(;;)try{await replaceIfUnchanged(file,next,expected);mine=next;count.saved++;break;}catch(error){if(!/changed/.test(error.message)){bad.push(error.stack);break;}count.noticed++;const {bytes,seen}=await calm(file);expected=seen===null?null:bytes;}
    await pause(1);
   }})());
  }
 }
 const other=spawn(process.execPath,[path.join(__dirname,'helpers','same-instant-other.cjs'),JSON.stringify({files,log,seed:SEED,until:until-200})],{stdio:['ignore','inherit','inherit'],windowsHide:true}),ended=new Promise(resolve=>other.once('exit',resolve));
 await ended;await Promise.all(makers);if(replacing)for(const record of [...replacing.held.values()])replacing.settle(record,{wait:false});
 const lines=fs.readFileSync(log,'utf8').trim().split('\n').map(line=>JSON.parse(line)),found=new Map(names.map(name=>[name,new Set(told.get(name))]));
 for(const line of lines)if(line.saw)for(const id of line.saw)found.get(line.file).add(id);
 let copies=0;for(const item of fs.readdirSync(dir)){const name=names.find(name=>item.startsWith(name.split('.')[0]));if(item.includes('(from another program'))copies++;for(const id of ids(fs.readFileSync(path.join(dir,item))))found.get(name).add(id);}
 const made=lines.filter(line=>line.made),lost=made.filter(line=>!found.get(line.file).has(line.made)),by=list=>JSON.stringify(list.reduce((sum,line)=>({...sum,[line.way+' '+line.file]:(sum[line.way+' '+line.file]||0)+1}),{}));
 t.diagnostic(`${made.length} versions of the other program, ${count.saved} saves, ${count.noticed} noticed, ${copies} kept beside, ${lost.length} lost ${by(lost)}`);
 assert.deepEqual(bad,[]);assert.ok(made.length>20&&count.saved>20);
 for(const file of files.slice(2)){const archive=await zip.openArchive(file).catch(()=>null);await archive?.close();}
 // Without a swap, a file put there between the last comparison and the rename leaves no trace (docs/NM-FORMAT-v2.md section 7.5), and neither does what
 // is written into it then.
 const put=new Set(made.filter(line=>line.put).map(line=>line.ino));assert.deepEqual(lost.filter(line=>drive==='swap'||!put.has(line.ino)),[]);
});
