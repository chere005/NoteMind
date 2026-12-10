const fs=require('node:fs'),vm=require('node:vm'),{createRequire}=require('node:module');
const historyFile=require.resolve('../notes-history-budget.test.cjs'),historyFixture=fs.readFileSync(historyFile,'utf8').split("\ntest('typing undo")[0].replace("fs.readFileSync(require.resolve('../src/renderer/notes-history.js'),'utf8')",'historySource'),createHistory=new Function('require','historySource',historyFixture+'\nreturn fixture;'),renderer=require('../../src/document/document-renderer.cjs'),title=require('../../src/renderer/notes-title.js');
const read=name=>fs.readFileSync(require.resolve('../../src/'+name),'utf8');
function fixture({historySource=read('notes-history.js'),coreSource=read('notes-core.js'),html='<h1>First title</h1><p>Original text</p>',visual=true}={}){
 const f=createHistory(createRequire(historyFile),historySource)({text:'Original',budget:1024*1024}),c=f.c;let conversions=0;
 Object.assign(c,{visual,richChanged:true,NoteMindDocument:{...renderer,toMarkdown(html){conversions++;return renderer.toMarkdown(html);}},closedDrafts:new WeakMap(),titleJobs:new WeakMap(),...title,AbortController,schedule(){},scheduleImageIndex(){},updateTitle(){},render:renderer.render,$:()=>({})});c.rich.innerHTML=html;c.source.selectionStart=2;c.source.selectionEnd=5;c.rich.range={start:2,end:5};c.document.activeElement=visual?c.rich:c.source;
 vm.runInNewContext(read('renderer.js').match(/^function currentText\(.*$/m)[0]+'\n'+coreSource.split('\n').filter(line=>/^ function (cancelTitle|updateAutomaticTitle|changed)\(/.test(line)).join('\n'),c);c.markDirty=()=>c.changed(c.activeTab,{scheduleSave:false});
 // Activating a Markdown-mode note draws its source view (renderer.js refreshEditor), which currentText() reads back.
 if(!visual)c.showSource();
 function input({trusted=true,composition=false,before=true,...options}={}){const target=c.visual?c.rich:c.source;if(composition)f.listeners.compositionstart();else f.listeners.keydown({target,key:'x',isTrusted:trusted});const event={target,inputType:composition?'insertCompositionText':'insertText',data:composition?'あ':'x',isTrusted:trusted};if(before)f.listeners.beforeinput(event);f.listeners.input({...event,currentTarget:target,eventPhase:2});c.richChanged=true;c.changed(c.activeTab,{scheduleSave:false,textOnly:true,...options});if(composition)f.listeners.compositionend();}
 return{...f,input,get conversions(){return conversions;},reset(){conversions=0;},expected:()=>renderer.toMarkdown(c.rich.innerHTML),titlePromise:()=>c.titleJobs.get(c.activeTab)?.promise};
}
module.exports={fixture,read,renderer,title};
