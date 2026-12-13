const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),zlib=require('node:zlib');
const nmdoc=require('../src/archive/nm-document.cjs'),zip=require('../src/archive/nm-zip.cjs'),format=require('../src/archive/notepad-format.cjs');
// Folder search reads only document.md of a .nm or .wm (docs/NM-FORMAT-v2.md section 2.7), never the pictures beside it.
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-search-'));
const bigPng=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(3*1024*1024,7)]);
async function appendedNote(dir){
 const file=path.join(dir,'Note.nm'),work=path.join(dir,'open'),doc={id:'search-doc',text:'# First words\n\n![Pic](assets/big.png)\n',assets:{'assets/big.png':bigPng.toString('base64')},meta:{}};
 await nmdoc.write(doc,file,{workRoot:work});
 const back=await nmdoc.read(file,{assets:'inline'});
 const edited=await nmdoc.write({...back,id:'search-doc',text:back.text.replace('First words','Newest words')},file,{workRoot:work});
 assert.equal(edited.mode,'append');
 return file;
}
test('an appended archive answers with the newest document.md',async()=>{
 const file=await appendedNote(temp());
 const text=await nmdoc.documentText(file);
 assert.match(text,/Newest words/);assert.doesNotMatch(text,/First words/);
});
test('a note with a large stored picture is searched without that entry being read or inflated',async()=>{
 const file=await appendedNote(temp());
 const archive=await zip.openArchive(file);const picture=archive.byName.get('img/big.png');await archive.close();
 assert.ok(picture&&picture.method===0&&picture.size===bigPng.length,'the picture is a stored entry');
 const reads=[],inflated=[],read=zip.FileSource.prototype.read,inflate=zlib.inflateRawSync,readFile=fs.promises.readFile;
 zip.FileSource.prototype.read=function(start,length){reads.push([start,start+length]);return read.call(this,start,length);};
 zlib.inflateRawSync=function(bytes,options){inflated.push(bytes.length);return inflate.call(this,bytes,options);};
 fs.promises.readFile=function(target,...rest){if(String(target)===file)throw Error('the whole archive was read');return readFile.call(this,target,...rest);};
 let text;try{text=await nmdoc.documentText(file);}finally{zip.FileSource.prototype.read=read;zlib.inflateRawSync=inflate;fs.promises.readFile=readFile;}
 assert.match(text,/Newest words/);
 assert.equal(reads.filter(([from,to])=>from<picture.end&&to>picture.dataStart).length,0,'no read touches the picture data');
 assert.ok(reads.reduce((total,[from,to])=>total+to-from,0)<64*1024,'only directory, headers and the text are read');
 assert.equal(inflated.length,1,'only document.md is inflated');
});
test('an old version 1 .wm and a damaged file behave as before',async()=>{
 const dir=temp(),wm=path.join(dir,'Old.wm');
 fs.writeFileSync(wm,format.encode({id:'old',title:'Old',text:'Legacy findable text\n',meta:{},assets:{'assets/p.png':Buffer.concat([bigPng.subarray(0,8),Buffer.alloc(32,1)]).toString('base64')}}));
 assert.match(await nmdoc.documentText(wm),/Legacy findable text/);
 const draft=path.join(dir,'Draft.wm');fs.writeFileSync(draft,require('../src/archive/zip.cjs').pack({'document.md':Buffer.from('A draft without manifest\n')}));
 assert.match(await nmdoc.documentText(draft),/draft without manifest/);
 const broken=path.join(dir,'Broken.nm');fs.writeFileSync(broken,Buffer.from('not an archive at all'));
 await assert.rejects(nmdoc.documentText(broken),'a damaged file throws, and the search loop skips it');
 const empty=path.join(dir,'Pictures.nm');fs.writeFileSync(empty,require('../src/archive/zip.cjs').pack({'manifest.json':Buffer.from('{}'),'assets/x.txt':Buffer.from('x')}));
 assert.equal(await nmdoc.documentText(empty),null,'an archive without document.md has no text');
});
