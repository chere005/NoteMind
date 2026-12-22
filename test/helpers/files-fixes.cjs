// Shared by the files-fixes tests: a disposable folder, a real .nm with a picture and a drawing, and a file system call that is refused.
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const nmdoc=require('../../src/archive/nm-document.cjs'),graphics=require('../../src/shared/graphics-pane.js');
const b64=value=>Buffer.from(value).toString('base64');
const PNG=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(40,3)]);
const SEED=path.join(os.tmpdir(),'notemind-files-seed-'+process.pid);process.on('exit',()=>require('node:fs').rmSync(SEED,{recursive:true,force:true}));
const refusal=code=>Object.assign(Error(code+': refused'),{code,syscall:'test'});
async function folder(t,name='files'){const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-'+name+'-')));t.after(()=>fs.rm(root,{recursive:true,force:true,maxRetries:3}));return root;}
async function note(file,text='# Note\n\nHello.\n',{pictures=true}={}){
 const assets=pictures?{'assets/p.png':b64(PNG),'assets/d.svg':b64('<svg/>'),'assets/d.svg.json':b64(graphics.encode({name:'Drawing',aspect:1.5,paper:{kind:'ruled',spacing:'medium',colour:'white'},backdrop:null,strokes:[{colorHex:'#FfAa00',width:3,points:[{x:.1,y:.2},{x:.3,y:.4}]}]}))}:{};
 await nmdoc.write({id:'doc-'+path.basename(file).replace(/\W/g,'').slice(0,30),text:text+(pictures?'\n![Pic](assets/p.png)\n\n![D](assets/d.svg)\n':''),meta:pictures?{graphicsPanes:{'assets/d.svg':{version:1}}}:{},assets},file,{workRoot:SEED});
 return file;
}
// `method` of node:fs/promises fails with the listed codes, in order, for the calls `when(args)` picks. `left` empties as they are used.
function refuse(t,method,when,codes){
 const original=fs[method],left=[...codes];
 const mock=t.mock.method(fs,method,async function(...args){if(left.length&&when(args)){const code=left.shift();throw refusal(code);}return original.apply(this,args);});
 return {left,stop:()=>mock.mock.restore()};
}
const names=async (dir)=>(await fs.readdir(dir,{recursive:true})).map(name=>name.replace(/\\/g,'/')).sort();
module.exports={b64,PNG,refusal,folder,note,refuse,names};
