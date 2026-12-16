const {test}=require('node:test'),assert=require('node:assert/strict'),domino=require('@mixmark-io/domino'),layout=require('../src/print/page-layout.js');
const paper={width:8.27,height:11.69,margins:{top:.75,bottom:.75,left:.75,right:.75}};
function page(body){const document=domino.createWindow(body).document;
 // Domino's node lists are not iterable.
 for(const list of [document.querySelectorAll('img'),document.body.querySelectorAll('img')])Object.getPrototypeOf(list)[Symbol.iterator]=Array.prototype[Symbol.iterator];
 for(const node of document.querySelectorAll('img,p,body,div,span,a'))node.getBoundingClientRect=()=>({top:0,left:0,right:0,bottom:0});return document;}
const size=image=>[image.style.width||'',image.style.height||''];
test('every picture gets the chosen longest side, whether it is wide, tall or smaller than that',()=>{
 const document=page('<p><img width="1400" height="1050"></p><p><img width="1050" height="1400"></p><p><img width="120" height="100"></p><p><img width="900" height="900" data-image-width style="width:600px"></p>');
 layout(document,{...paper,picture:192},false);
 assert.deepEqual([...document.querySelectorAll('img')].map(size),[['192px','auto'],['144px','auto'],['192px','auto'],['192px','auto']]);
});
test('emoji, drawings and attachment thumbnails keep their own size',()=>{
 const document=page('<p><img width="48" height="48"></p><p><img width="128" height="128" data-image-width style="width:48px"></p><span class="graphics-pane"><img width="800" height="600"></span><a class="attachment-card"><img width="300" height="400"></a>');
 layout(document,{...paper,picture:192},false);
 assert.deepEqual([...document.querySelectorAll('img')].map(size),[['',''],['48px',''],['',''],['','']]);
});
test('pictures keep the sizes the note gives them when no size is chosen',()=>{
 const document=page('<p><img width="1400" height="1050"></p>');
 layout(document,paper,false);
 assert.deepEqual(size(document.querySelector('img')),['','']);
});
test('a size wider than the printable page stops at the page',()=>{
 const document=page('<p><img width="1400" height="700"></p>');
 layout(document,{...paper,picture:11*96},false);
 assert.equal(document.querySelector('img').style.width,'649px');
});
