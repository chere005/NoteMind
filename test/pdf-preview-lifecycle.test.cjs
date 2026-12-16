const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),domino=require('@mixmark-io/domino'),tick=()=>new Promise(setImmediate);
function fixture({holdImages=false,references=false}={}){
 const dom=domino.createWindow('<span id="status"></span>'),document=dom.document;dom.Element.prototype.append=function(...nodes){for(const node of nodes)this.appendChild(node)};Object.defineProperty(dom.Element.prototype,'dataset',{configurable:true,get(){return{k:this.getAttribute('data-k')}}});Object.getPrototypeOf(document.querySelectorAll('input'))[Symbol.iterator]=Array.prototype[Symbol.iterator];
 const create=document.createElement.bind(document),calls=[],leases=[],released=[],captures=[],assets=Object.fromEntries(Array.from({length:100},(_,i)=>['assets/'+i+'.png',Buffer.from('image '+i).toString('base64')]));let dialog,resolve;const refs=require('../src/document/document-asset-reference.js');if(references)for(const name of Object.keys(assets))assets[name]=refs.create({id:require('node:crypto').randomUUID(),bytes:3,chars:4,sha256:'a'.repeat(64),mime:'image/png',binaryGraphics:false});
 document.createElement=tag=>{const element=create(tag);if(tag==='dialog'){dialog=element;Object.defineProperties(element,{showModal:{value(){}},close:{value:()=>element.onclose()}})}return element};
 const images=Object.keys(assets).map((name,index)=>({src:'data:placeholder',getAttribute:()=>name,getBoundingClientRect:()=>({top:0,bottom:900,left:index*649-view.documentElement.scrollLeft,right:index*649-view.documentElement.scrollLeft+600,width:600}),decode:async()=>{assert.match(images[index].src,/^blob:thumbnail/);}})),view={documentElement:{scrollHeight:150000},querySelector:()=>null,querySelectorAll:()=>images};
 const context={document,AbortController,doc:{id:'note',text:Object.keys(assets).map(name=>'![page]('+name+')').join('\n\n'),assets,meta:{}},currentText:()=>context.doc.text,structuredClone,localStorage:{getItem:()=>null,setItem(){}},$:id=>document.getElementById(id),NoteMindImagePreviews:{consumerPool:require('../src/renderer/image-previews.js').create().consumerPool,leaseAsync:async function(...args){return this.lease(...args)},lease(name,data,type){assert.equal(type,'image/png');const value={name,data,url:'blob:thumbnail-'+leases.length,released:false,release(){this.released=true}};leases.push(value);return value;}},window:{NoteMindPageLayout:()=>({width:649,height:978,pages:100}),addEventListener(){},notemind:{pdfGeometry:async()=>({width:8.27,height:11.69,margins:{top:.75,bottom:.75,left:.75,right:.75}})},NoteMindDocumentSync:{capture:value=>{const held={...structuredClone({...value,assets:undefined}),assets:{...value.assets}};captures.push(held);return held;},releaseDocument:value=>released.push(value),isRef:refs.is,copyAssets:(assets,names)=>Object.fromEntries(names.map(name=>[name,assets[name]])),call:async(operation,doc,options)=>{calls.push({operation,doc,options});if(operation==='printHtml')return '<body>Reserved layout</body>';if(operation==='previewImages'){if(holdImages)await new Promise(done=>resolve=done);return {...doc,assets:Object.fromEntries(Object.keys(doc.assets).map(name=>[name,'dGh1bWJuYWls']))};}throw Error('Unexpected operation');}}}};
 vm.runInNewContext(fs.readFileSync(require.resolve('../src/renderer/notes-pdf.js'),'utf8'),context);const closing=context.window.NoteMindPdf.dialog();const loaded=async()=>{await tick();const frame=dialog.querySelector('iframe');Object.defineProperty(frame,'contentDocument',{configurable:true,value:view});assert.equal(typeof frame.onload,'function',dialog.querySelector('.pdf-note').textContent);frame.onload();await tick();};return{context,calls,leases,released,captures,images,closing,loaded,get dialog(){return dialog},resolve:()=>resolve()};
}
test('PDF options requests only first-page image thumbnails and revokes their URLs when closed',async()=>{
 const f=fixture();await f.loaded();const layout=f.calls.find(call=>call.operation==='printHtml'),pixels=f.calls.find(call=>call.operation==='previewImages');assert.equal(layout.options.preview,true);assert.deepEqual(Object.keys(pixels.doc.assets),['assets/0.png']);assert.equal(f.leases.length,1);assert.match(f.images[0].src,/^blob:/);assert.equal(f.images[99].src,'data:placeholder');f.dialog.querySelector('[data-cancel]').onclick();await f.closing;assert.equal(f.leases[0].released,true);assert.equal(f.released.length,2);assert.ok(f.released.includes(f.captures[0]));
});
test('closing PDF options during thumbnail preparation never creates late Blob URLs',async()=>{
 const f=fixture({holdImages:true});await f.loaded();assert.ok(f.calls.some(call=>call.operation==='previewImages'));f.dialog.querySelector('[data-cancel]').onclick();await f.closing;assert.deepEqual(f.released,f.captures);f.resolve();await tick();assert.equal(f.leases.length,0);assert.equal(f.released.length,2);
});

test('PDF first-page selection accepts immutable image references without coercing or serializing sources',async()=>{const f=fixture({references:true});await f.loaded();const selected=f.calls.find(call=>call.operation==='previewImages');assert.deepEqual(Object.keys(selected.doc.assets),['assets/0.png']);assert.equal(selected.doc.assets['assets/0.png'],f.captures[0].assets['assets/0.png']);assert.equal(f.leases.length,1);f.dialog.querySelector('[data-cancel]').onclick();await f.closing;assert.equal(f.released.length,2);});

test('PDF page navigation loads only the selected pictures and retires the previous page',async()=>{
 const f=fixture();let reads=0;
 for(const image of f.images){
  const measure=image.getBoundingClientRect;
  image.getBoundingClientRect=()=>{reads++;return measure();};
 }
 await f.loaded();
 const back=f.dialog.querySelector('[data-back]'),forward=f.dialog.querySelector('[data-forward]');
 assert.equal(back.disabled,true);
 forward.onclick();await tick();
 assert.equal(f.dialog.querySelector('.pdf-note').textContent,'Page 2 of 100');
 assert.equal(f.leases[0].released,true);
 assert.equal(f.images[0].src,'data:placeholder');
 assert.equal(f.leases[1].name,'assets/1.png');
 back.onclick();await tick();
 assert.equal(f.dialog.querySelector('.pdf-note').textContent,'Page 1 of 100');
 assert.equal(f.leases[1].released,true);
 assert.equal(f.leases[2].name,'assets/0.png');
 assert.equal(f.calls.filter(c=>c.operation==='printHtml').length,1);
 assert.equal(reads,f.images.length,'one geometry read per picture for the whole layout');
 f.dialog.querySelector('[data-cancel]').onclick();await f.closing;
 assert.ok(f.leases.every(lease=>lease.released));
});

async function change(f,key,value){
 const field=f.dialog.querySelector('[data-k="'+key+'"]');
 if(field.type==='checkbox')field.checked=value;else field.value=value;
 const event=f.context.document.createEvent('Event');
 event.initEvent('change',true,false);
 field.dispatchEvent(event);
 await tick();
}

test('normal and narrow margins allow changing page numbers and cleaning without repagination',async()=>{
 for(const margin of ['normal','narrow']){
  const f=fixture();
  if(margin==='narrow')await change(f,'margin',margin);
  await f.loaded();
  const folio=f.dialog.querySelector('.pdf-folio'),geometry=f.context.window.notemind.pdfGeometry;
  let redraws=0;
  f.context.window.notemind.pdfGeometry=options=>{redraws++;return geometry(options);};
  await change(f,'pageNumbers',true);
  assert.equal(folio.textContent,'1 / 100');
  assert.equal(f.leases.length,1);
  assert.equal(f.leases[0].released,false);
  await change(f,'clean',true);
  assert.equal(f.leases[0].released,true);
  assert.equal(f.leases[1].name,'assets/0.png');
  f.dialog.querySelector('[data-forward]').onclick();await tick();
  assert.equal(folio.textContent,'2 / 100');
  assert.equal(f.leases[2].name,'assets/1.png');
  assert.deepEqual(f.calls.filter(c=>c.operation==='previewImages').map(c=>c.options.clean),[false,true,true]);
  await change(f,'pageNumbers',false);
  assert.equal(folio.textContent,'');
  assert.equal(redraws,0);
  f.dialog.querySelector('[data-cancel]').onclick();await f.closing;
  assert.ok(f.leases.every(lease=>lease.released));
 }
});

test('page numbers with no margins reserve footer room and rebuild picture positions',async()=>{
 const f=fixture();await f.loaded();
 const options=[];
 f.context.window.notemind.pdfGeometry=async value=>{
  options.push(value);
  return require('../src/pdf/pdf-options.cjs').geometry(value);
 };
 await change(f,'margin','none');await f.loaded();
 f.images[0].getBoundingClientRect=()=>({left:649,right:1000,top:0,bottom:900,width:351});
 await change(f,'pageNumbers',true);await f.loaded();
 assert.deepEqual(options.map(o=>[o.margin,o.pageNumbers]),[['none',false],['none',true]]);
 assert.equal(f.dialog.querySelector('.pdf-folio').textContent,'1 / 100');
 assert.equal(f.images[0].src,'data:placeholder');
 f.dialog.querySelector('[data-forward]').onclick();await tick();
 assert.match(f.images[0].src,/^blob:/);
 f.dialog.querySelector('[data-cancel]').onclick();await f.closing;
});

test('rapid paging skips superseded thumbnails and closing discards the pending page',async()=>{
 const f=fixture({holdImages:true}),requests=()=>f.calls.filter(c=>c.operation==='previewImages').map(c=>Object.keys(c.doc.assets)[0]);
 await f.loaded();
 const forward=f.dialog.querySelector('[data-forward]');
 for(let i=0;i<10;i++)forward.onclick();
 await tick();
 assert.deepEqual(requests(),['assets/0.png']);
 f.resolve();await tick();
 assert.deepEqual(requests(),['assets/0.png','assets/10.png']);
 forward.onclick();
 f.dialog.querySelector('[data-cancel]').onclick();await f.closing;
 f.resolve();await tick();
 assert.deepEqual(requests(),['assets/0.png','assets/10.png']);
 assert.equal(f.leases.length,0);
 assert.equal(f.released.length,3);
});

test('a failed superseded thumbnail does not block the selected page',async()=>{
 const f=fixture(),sync=f.context.window.NoteMindDocumentSync,call=sync.call;
 let fail;
 sync.call=(operation,doc,options)=>operation==='previewImages'&&doc.assets['assets/0.png']
  ?new Promise((_,reject)=>{fail=reject;}):call(operation,doc,options);
 await f.loaded();
 f.dialog.querySelector('[data-forward]').onclick();
 fail(Error('Thumbnail unavailable'));await tick();
 assert.deepEqual(f.leases.map(lease=>lease.name),['assets/1.png']);
 assert.equal(f.dialog.querySelector('.pdf-note').textContent,'Page 2 of 100');
 f.dialog.querySelector('[data-cancel]').onclick();await f.closing;
});

test('switching to clean pictures retires the previous request even if it finishes late',async()=>{
 const f=fixture(),sync=f.context.window.NoteMindDocumentSync,call=sync.call;
 let finish;
 sync.call=async(operation,doc,options)=>{
  if(operation==='previewImages'&&!options.clean)await new Promise(resolve=>{finish=resolve;});
  return call(operation,doc,options);
 };
 await f.loaded();
 await change(f,'clean',true);
 assert.equal(f.leases.length,1);
 finish();await tick();
 assert.equal(f.released.length,1);
 assert.equal(f.leases.length,1);
 assert.equal(f.leases[0].released,false);
 f.dialog.querySelector('[data-cancel]').onclick();await f.closing;
 assert.equal(f.released.length,3);
});

test('PDF options offer picture size and compression, and hand both to the export',async()=>{
 const f=fixture(),options=[],geometry=f.context.window.notemind.pdfGeometry;
 f.context.window.notemind.pdfGeometry=async value=>{options.push(value);return geometry(value);};
 await f.loaded();
 const row=f.dialog.querySelector('[data-custom-size]'),field=key=>f.dialog.querySelector('[data-k="'+key+'"]');
 assert.equal(row.hidden,true);
 assert.equal(field('imageSize').value,'original');
 assert.equal(field('compression').value,'light');
 await change(f,'compression','strong');
 assert.equal(options.length,0,'compression changes the file, not the page layout');
 await change(f,'imageSize','custom');await f.loaded();
 assert.equal(row.hidden,false);
 await change(f,'customImageSize','1.5');await f.loaded();
 assert.deepEqual(options.map(o=>[o.imageSize,o.customImageSize]),[['custom',3],['custom',1.5]]);
 f.dialog.querySelector('[data-go]').onclick();
 const chosen=await f.closing;
 assert.deepEqual([chosen.imageSize,chosen.customImageSize,chosen.compression],['custom',1.5,'strong']);
});
