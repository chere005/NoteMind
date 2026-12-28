// The ink of the PDFs of a document that this version cannot show, for whoever makes something from it: the page and the main process name it
// before an export, a copy of a PDF or a paste leaves it out. `notShown` of a PDF, {ink, pages}: archive/nm-compat.cjs.
(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.NoteMindInkNotShown=factory();})(typeof window==='undefined'?this:window,function(){
 const INK_ID=/^[A-Za-z0-9_-]{1,64}$/;
 const hiddenInk=info=>typeof info?.notShown?.ink==='string'&&INK_ID.test(info.notShown.ink)?{id:info.notShown.ink,pages:Array.isArray(info.notShown.pages)?info.notShown.pages:null}:null;
 // [{key,title,page}], `page` null for all of a PDF.
 const inkNotShown=doc=>Object.entries(doc?.meta?.attachments||{}).flatMap(([key,info])=>{const hidden=hiddenInk(info);return hidden?(hidden.pages||[null]).map(page=>({key,title:info.title||key.split('/').pop(),page})):[];});
 const pageList=pages=>(pages.length===1?'page ':'pages ')+pages.slice(0,8).join(', ')+(pages.length>8?' and '+(pages.length-8)+' more':'');
 // One line of it: 'pages 2, 5 of a.pdf; b.pdf'. '' when there is none.
 function places(items){
  const files=new Map();for(const {key,title,page} of items){const file=files.get(key)||{title:String(title).replace(/\s+/g,' ').trim(),pages:[]};files.set(key,file);if(page)file.pages.push(page);}
  const names=[...files.values()].map(({title,pages})=>pages.length?pageList(pages)+' of '+title:title);
  return names.slice(0,8).join('; ')+(names.length>8?'; and '+(names.length-8)+' more':'');
 }
 return {hiddenInk,inkNotShown,places,pageList};
});
