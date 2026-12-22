const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs');

test('New Project, Open Project and Save Project As succeed while the recent list is held by another app',async t=>{
 const h=await library(t),recent=path.join(h.root,'data','recent.json'),link=fs.link,rename=fs.rename;
 const held=()=>Object.assign(Error("EPERM: operation not permitted, link '"+recent+".lock'"),{code:'EPERM'});
 t.mock.method(fs,'link',async(from,to)=>{if(to===recent+'.lock')throw held();return link(from,to);});
 t.mock.method(fs,'rename',async(from,to)=>{if(to===recent)throw held();return rename(from,to);});
 const made=await h.projectService.create(path.join(h.notes,'Trip'));
 assert.equal(made.name,'Trip');assert.equal(await h.exists(made.file),true);
 assert.deepEqual((await h.projectService.registry.list()).map(item=>item.file),[made.file]);
 assert.equal((await h.projectService.open(made.file)).id,made.id);
 const copy=await h.projectService.saveAs(made,path.join(h.notes,'Trip 2'));
 assert.equal(copy.name,'Trip 2');assert.equal(await h.exists(copy.file),true);
 t.mock.restoreAll();
 await h.projectService.open(copy.file);assert.deepEqual((await h.projectService.recents.read()).projects.map(item=>item.path),[copy.file]);
});
