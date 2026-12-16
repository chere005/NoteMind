const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),{fileURLToPath}=require('node:url'),{randomUUID}=require('node:crypto'),{EventEmitter}=require('node:events'),{withPrintFiles}=require('../src/print/print-asset-files.cjs'),{PrintFileLeases}=require('../src/print/print-file-leases.cjs');
const raw=bytes=>({rawAssetToken:randomUUID(),bytes,chars:Math.ceil(bytes/3)*4,epoch:1}),owner=()=>Object.assign(new EventEmitter(),{isDestroyed(){return !!this.closed},close(){this.closed=true;this.emit('destroyed')}});
test('print files retain exact referenced image bytes and attachment thumbnails without reading sidecars',async()=>{const image=Buffer.from([1,2,3,4]),thumb=Buffer.from([5,6]),data=raw(4),thumbnail=raw(2),doc={text:'![Ink](assets/ink.png)\n\n[Source](assets/paper.pdf)',assets:{'assets/ink.png':data,'assets/ink.png.json':raw(99),'assets/paper.pdf':raw(98),'assets/thumb.png':thumbnail,'assets/orphan.png':raw(97)},meta:{attachments:{'assets/paper.pdf':{thumbnail:'assets/thumb.png'}}}},seen=[];let folder;await withPrintFiles(doc,async files=>{folder=files.folder;assert.equal(files.bytes,6);assert.deepEqual(await fs.readFile(fileURLToPath(files.url('assets/ink.png'))),image);assert.deepEqual(await fs.readFile(fileURLToPath(files.url('assets/thumb.png'))),thumb);assert.throws(()=>files.url('assets/orphan.png'),/missing/);},{storage:{withRawAssetBytes:async(value,fn)=>{seen.push(value);return fn(value===data?image:thumb)}}});assert.deepEqual(seen,[data,thumbnail]);await assert.rejects(fs.stat(folder),{code:'ENOENT'})});
test('print staging failure removes temporary files before propagating failure',async()=>{let folder;const filesystem={...fs,mkdtemp:async prefix=>(folder=await fs.mkdtemp(prefix)),writeFile:async()=>{throw Error('Disk full')}};await assert.rejects(withPrintFiles({text:'![Image](assets/a.png)',assets:{'assets/a.png':'AQID'}},()=>assert.fail(),{filesystem}),/Disk full/);await assert.rejects(fs.stat(folder),{code:'ENOENT'})});
test('print leases isolate overlapping owners and reject expired tokens with cleanup',async()=>{let cleaned=0;const leases=new PrintFileLeases({idleMs:5,create:async()=>({bytes:3,url:()=>'',release:async()=>cleaned++})}),one=owner(),two=owner(),a=await leases.open(one,{}),b=await leases.open(two,{});await assert.rejects(leases.open(one,{}),/already open/);await assert.rejects(leases.release(two,a.token),/expired/);await leases.release(one,a.token);assert.equal(cleaned,1);one.close();assert.equal(leases.entries.size,1);await new Promise(resolve=>setTimeout(resolve,15));await assert.rejects(leases.release(two,b.token),/expired/);assert.equal(cleaned,2);assert.equal(leases.bytes,0)});
test('owner closure during file staging waits for cleanup before releasing its reservation',async()=>{let resolve,cleaned=0;const pending=new Promise(yes=>resolve=yes),leases=new PrintFileLeases({create:async()=>{await pending;return{bytes:7,url:()=>'',release:async()=>cleaned++}}}),window=owner(),opening=leases.open(window,{}),rejected=assert.rejects(opening,/closed/);window.close();assert.equal(leases.pending,1);resolve();await rejected;assert.equal(cleaned,1);assert.equal(leases.pending,0);assert.equal(leases.entries.size,0)});
test('print image discovery skips whole-document token graphs and retains exact parsed aliases, references and thumbnails',()=>{
 const renderer=require('../src/document/document-renderer.cjs'),{referencedImages}=require('../src/print/print-asset-files.cjs'),parse=renderer.md.parse;renderer.md.parse=()=>assert.fail('Print must not retain a whole-document Markdown token graph');
 try{assert.deepEqual([...referencedImages({text:'[Web](https://example.com)\n\nordinary text',assets:{},meta:{}})],[]);
  const doc={text:'![A][image]\n\n[PDF](assets/paper.pdf)\n\n[web](https://example.com)\n\n[image]: assets/a%20b.png',assets:{'assets/a b.png':'A','assets/paper.pdf':'PDF','assets/thumb.png':'THUMB','assets/unused.png':'X'},meta:{attachments:{'assets/paper.pdf':{thumbnail:'assets/thumb.png'}}}};assert.deepEqual([...referencedImages(doc)],['assets/a b.png','assets/thumb.png']);
 }finally{renderer.md.parse=parse;}
});

test('PDFs stage each emitted image once and request originals immediately, including attachment thumbnails',async t=>{
 const {printHtml}=require('../src/main/documents.cjs');
 const doc={text:'![One][a]\n\n![Again](assets/two%20words.png)\n\n[Source](assets/source.pdf)\n\n[a]: assets/two%20words.png',
  assets:{'assets/two words.png':'AQID','assets/page.jpg':'BAU=','assets/unused.png':'Bg=='},
  meta:{attachments:{'assets/source.pdf':{thumbnail:'assets/page.jpg'}}}};
 t.mock.method(require('../src/word/word-markdown.cjs'),'appImageNames',()=>assert.fail('second Markdown parse'));
 await withPrintFiles(doc,async files=>{
  assert.equal(files.bytes,5);
  assert.equal(files.markup.split(files.url('assets/two words.png')).length,3);
  assert.ok(files.markup.includes(files.url('assets/page.jpg')));
  assert.doesNotMatch(files.markup,/loading="lazy"/);
  assert.throws(()=>files.url('assets/unused.png'),/missing/);
 },{render:imageUrl=>printHtml(doc,{files:true,eagerImages:true,imageUrl})});
 const preview=printHtml(doc,{preview:true,imageUrl:()=>''});
 assert.equal(preview.match(/loading="lazy"/g).length,3);
});

test('clean PDF writes each PNG before converting the next image, preserving markup and metadata',async t=>{
 const {printHtml}=require('../src/main/documents.cjs');
 const name='assets/ink panel.jpg',thumb='assets/page.webp',pdf='assets/source.pdf',picture=raw(4);
 const doc={text:'![Ink][a]\n\n![Again](assets/ink%20panel.jpg)\n\n[Source](assets/source.pdf)\n\n[a]: assets/ink%20panel.jpg',
  assets:{[name]:picture,[name+'.json']:'ink',[thumb]:'BAU=','assets/unused.png':'Bg=='},
  meta:{imageWidths:{[name]:240},graphicsPanes:{[name]:{docked:true}},attachments:{[pdf]:{thumbnail:thumb}}}};
 const original=structuredClone(doc),events=[];
 t.mock.method(require('../src/word/word-markdown.cjs'),'appImageNames',()=>assert.fail('second Markdown parse'));
 const filesystem={...fs,writeFile:async(...args)=>{await fs.writeFile(...args);events.push('wrote');}};
 await withPrintFiles(doc,async files=>{
  assert.equal(files.bytes,4);
  assert.match(files.url(name),/\.png$/);
  assert.match(files.url(thumb),/\.png$/);
  assert.equal(files.markup.split(files.url(name)).length,3);
  assert.equal(files.markup.match(/data-image-width style="width:240px"/g)?.length,2);
  assert.match(files.markup,/data-graphics-pane="assets\/ink panel.jpg"/);
  assert.ok(files.markup.includes(files.url(thumb)));
  assert.deepEqual(await fs.readFile(new URL(files.url(name))),Buffer.from([1,2]));
  assert.deepEqual(await fs.readFile(new URL(files.url(thumb))),Buffer.from([3,4]));
 },{filesystem,render:imageUrl=>printHtml(doc,{files:true,eagerImages:true,imageUrl}),
  cleanImage:async(value,type)=>{
   events.push(type);
   if(value===picture)return {data:Buffer.from([1,2])};
   assert.equal(value,'BAU=');
   return {data:'AwQ='};
  }});
 assert.deepEqual(events,['image/jpeg','wrote','image/webp','wrote']);
 assert.deepEqual(doc,original);
});

test('cancelling background removal stops before the next picture and retires the partial files',async()=>{
 const control=new AbortController();
 let folder,count=0;
 const filesystem={...fs,mkdtemp:async prefix=>(folder=await fs.mkdtemp(prefix))};
 const doc={text:'![One](assets/a.png)\n\n![Two](assets/b.png)\n\n![Three](assets/c.png)',
  assets:{'assets/a.png':'AQID','assets/b.png':'BAU=','assets/c.png':'Bg=='}};
 await assert.rejects(withPrintFiles(doc,()=>assert.fail(),{filesystem,signal:control.signal,
  cleanImage:async data=>{if(++count===2)control.abort();return {data};}}),{name:'AbortError'});
 assert.equal(count,2);
 await assert.rejects(fs.stat(folder),{code:'ENOENT'});
});

test('cancelling a PDF and a failed render both retire the staging directory',async()=>{
 let folder;
 const filesystem={...fs,mkdtemp:async prefix=>(folder=await fs.mkdtemp(prefix))};
 const doc={text:'![One](assets/a.png)',assets:{'assets/a.png':'AQID'}};
 await assert.rejects(withPrintFiles(doc,()=>assert.fail(),{filesystem,render(){throw Error('Bad markup');}}),/Bad markup/);
 await assert.rejects(fs.stat(folder),{code:'ENOENT'});
 await assert.rejects(withPrintFiles(doc,()=>assert.fail(),{filesystem,signal:AbortSignal.abort()}),{name:'AbortError'});
 await assert.rejects(fs.stat(folder),{code:'ENOENT'});
});

test('compressed PDFs stage each converted picture as it is made and leave drawings and smaller originals alone',async()=>{
 const {printHtml}=require('../src/main/documents.cjs');
 const doc={text:'![Photo](assets/photo.webp)\n\n![Drawing](assets/drawing.svg)\n\n![Kept](assets/kept.jpg)',assets:{'assets/photo.webp':'AQID','assets/drawing.svg':'PHN2Zy8+','assets/kept.jpg':raw(3)},meta:{}};
 const calls=[],original=Buffer.from([7,8,9]);
 await withPrintFiles(doc,async files=>{
  assert.match(files.url('assets/photo.webp'),/\.jpg$/);
  assert.match(files.url('assets/drawing.svg'),/\.svg$/);
  assert.deepEqual(await fs.readFile(fileURLToPath(files.url('assets/photo.webp'))),Buffer.from([4]));
  assert.equal(await fs.readFile(fileURLToPath(files.url('assets/drawing.svg')),'utf8'),'<svg/>');
  assert.deepEqual(await fs.readFile(fileURLToPath(files.url('assets/kept.jpg'))),original);
  assert.equal(files.bytes,1+6+3,'only the staged bytes count toward the print limit');
 },{storage:{withRawAssetBytes:async(_value,write)=>write(original)},render:imageUrl=>printHtml(doc,{files:true,eagerImages:true,imageUrl}),
  compressImage:async(_value,type,_dimensions,name)=>{calls.push([name,type]);return name==='assets/kept.jpg'?null:{data:Buffer.from([4])};}});
 assert.deepEqual(calls,[['assets/photo.webp','image/webp'],['assets/kept.jpg','image/jpeg']]);
});
