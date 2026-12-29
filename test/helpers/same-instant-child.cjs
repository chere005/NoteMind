// One save that ends the process at a given step, for same-instant-kill.test.cjs: node same-instant-child.cjs '<json>'
const {kind,drive,step,file,folder}=JSON.parse(process.argv[2]),fs=require('node:fs');
const replacing=require('../../src/archive/replace-file.cjs'),pack=require('../../src/archive/nm-pack.cjs'),{replaceIfUnchanged}=require('../../src/main/guarded-write.cjs');
if(drive!=='swap')replacing.seams.native=null;
if(drive==='plain')replacing.seams.fs=Object.assign(Object.create(fs),{linkSync(){throw Object.assign(Error('ENOTSUP'),{code:'ENOTSUP'});}});
const reached=name=>{if(name===step)process.kill(process.pid,'SIGKILL');};replacing.seams.step=reached;
(async()=>{
 if(kind==='md')await replaceIfUnchanged(file,'ours '.repeat(5000),fs.readFileSync(file));
 else await pack.pack({folder,target:file,forceCompact:kind==='compact',hooks:{after:async name=>reached(name)}});
 if(step==='held'){fs.writeSync(1,'saved');process.kill(process.pid,'SIGKILL');}
})().catch(error=>{console.error(error);process.exitCode=1;});
