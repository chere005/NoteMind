// A file that comes back from Recently Deleted, or with Undo, has the date it had. On Windows a copy keeps it; elsewhere NoteMind sets it.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {library}=require('./library-fixes-main.cjs');
for(const way of ['undo','restore'])for(const name of ['a.md','b.nm','Folder'])test(name+' keeps its date after '+way,async t=>{
 const h=await library(t),file=path.join(h.notes,name),then=new Date('2020-05-04T10:00:00.123Z');let inside=[file];
 if(name==='Folder'){inside=[path.join(file,'x.md'),path.join(file,'deep','y.txt')];for(const at of inside){await fs.mkdir(path.dirname(at),{recursive:true});await fs.writeFile(at,'x');}}
 else if(name==='b.nm'){await h.note(name,'x');await h.close(file);}else await fs.writeFile(file,'x');
 for(const at of inside)await fs.utimes(at,then,then);const before=await Promise.all(inside.map(at=>fs.stat(at).then(stat=>Math.floor(stat.mtimeMs))));
 await h.run('trash-entry',file);if(way==='undo')await h.run('file-history','undo');else{const [item]=await h.store.deleted();await h.store.restoreDeleted(item.id);}
 assert.deepEqual(await Promise.all(inside.map(at=>fs.stat(at).then(stat=>Math.floor(stat.mtimeMs)))),before);
});
