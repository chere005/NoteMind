const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib');
const nmdoc=require('../src/archive/nm-document.cjs'),nmproject=require('../src/archive/nm-project.cjs'),lazyAssets=require('../src/archive/lazy-assets.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs');
const png=(w,h,fill)=>{const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(type),data]),c=Buffer.alloc(4);c.writeUInt32BE(zlib.crc32(body)>>>0);return Buffer.concat([len,body,c]);};const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(Buffer.alloc((w+1)*h,fill))),chunk('IEND',Buffer.alloc(0))]);};
test('a note of a project lists its pictures lazily, streams them from the container, and an unchanged save writes nothing',async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'nm-lazy-project-')),file=path.join(dir,'Note.nm'),pictures=[png(40,30,1),png(41,31,2)],assets={};let text='# Note\n';
 pictures.forEach((bytes,n)=>{assets['assets/p'+n+'.png']=bytes.toString('base64');text+='\n![P](assets/p'+n+'.png)\n';});
 await nmdoc.write({id:'lazy-project-note',text,meta:{},assets},file,{workRoot:path.join(dir,'seed')});
 const projectFile=path.join(dir,'P.nmpr');await nmproject.writeNew(projectFile);
 const sessions=new ProjectSessions({workRoot:path.join(dir,'open-project'),tempDirectory:dir}),project=await sessions.open(projectFile);
 const {notes:[id]}=await project.importEntries([{path:file,groups:[],note:true}]);
 const note=await project.openNote(id),doc=await note.document({adopt:({bytes,describe})=>bytes>0?describe():''}),asset=doc.assets['assets/p1.png'];
 assert.equal(lazyAssets.isLazy(asset),true);assert.equal(asset.prefix,'notes/'+id+'/');assert.deepEqual([asset.width,asset.height],[41,31]);
 assert.ok((await lazyAssets.readAll(asset)).equals(pictures[1]));
 const result=await note.applyDocument(doc);assert.equal(result.changed,false);
});
