const{test}=require('node:test'),assert=require('node:assert/strict'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const nmproject=require('../src/archive/nm-project.cjs');
async function withNoHardLinks(code,run){
 const original=fsp.link;fsp.link=async()=>{throw Object.assign(new Error(code+': operation not supported, link'),{code});};
 try{return await run();}finally{fsp.link=original;}
}
test('a new project is written in place on a volume without hard links',async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'notemind-newproj-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'Plain.nmpr');
 for(const code of['EISDIR','ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EXDEV']){
  await fsp.rm(file,{force:true});
  await withNoHardLinks(code,()=>nmproject.writeNew(file));
  const bytes=await fsp.readFile(file);assert.equal(bytes.subarray(0,2).toString(),'PK',code);
  assert.deepEqual((await fsp.readdir(dir)).sort(),['Plain.nmpr'],'no temp file is left: '+code);
 }
});
test('the fallback still refuses to replace an existing project',async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'notemind-newproj-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'Taken.nmpr');await fsp.writeFile(file,'mine');
 await withNoHardLinks('ENOTSUP',async()=>assert.rejects(()=>nmproject.writeNew(file),error=>error.code==='EEXIST'&&/A project named Taken\.nmpr already exists there\./.test(error.message)));
 assert.equal(await fsp.readFile(file,'utf8'),'mine');
 assert.deepEqual(await fsp.readdir(dir),['Taken.nmpr']);
});
test('a Markdown attachment is written on a volume without hard links, and never over a different file',async t=>{
 const markdown=require('../src/archive/markdown-files.cjs');
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'notemind-asset-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'Note.md'),doc={text:'![a](img/a.png)',assets:{'img/a.png':Buffer.from('first').toString('base64')},meta:{}};
 const first=await withNoHardLinks('EISDIR',()=>markdown.prepare(doc,file,{metadata:false}));
 const[name]=Object.keys(first.assets),written=path.join(dir,name);
 assert.equal(await fsp.readFile(written,'utf8'),'first');
 await withNoHardLinks('EISDIR',()=>markdown.prepare(doc,file,{metadata:false}));
 await fsp.writeFile(written,'mine');
 await withNoHardLinks('EISDIR',()=>assert.rejects(()=>markdown.prepare(doc,file,{metadata:false}),/already exists/));
 assert.equal(await fsp.readFile(written,'utf8'),'mine');
 assert.deepEqual(await fsp.readdir(path.dirname(written)),[path.basename(written)]);
});
