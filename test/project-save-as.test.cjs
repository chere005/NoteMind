const{test}=require('node:test'),assert=require('node:assert/strict'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const projects=require('../src/main/projects.cjs'),openFiles=require('../src/archive/nm-open-files.cjs');
test('Save Project As writes the new file, with the changes still open in the project',async t=>{
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'notemind-saveas-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 openFiles.configure({sessions:{workRoot:path.join(dir,'open')}});
 const service=projects(path.join(dir,'home'),path.join(dir,'workspaces'));
 const first=await service.create(path.join(dir,'First.nmpr'));
 const session=await openFiles.projectSessions().open(first.file);t.after(()=>session.close().catch(()=>{}));
 await session.createNote({name:'Kept',text:'# Kept\n'});
 const saved=await service.saveAs(first,path.join(dir,'Second'));
 assert.equal(await fsp.realpath(saved.file),await fsp.realpath(path.join(dir,'Second.nmpr')));assert.equal(saved.name,'Second');assert.notEqual(saved.id,first.id);
 const copy=await openFiles.projectSessions().open(saved.file);t.after(()=>copy.close().catch(()=>{}));
 assert.match(JSON.stringify(await copy.listing()),/"Kept"/);
 assert.deepEqual((await fsp.readdir(dir)).filter(name=>name.endsWith('.tmp')),[]);
});
