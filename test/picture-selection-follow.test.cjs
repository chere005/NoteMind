const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(require.resolve('../src/renderer/notes-picture.js'),'utf8');
function fixture(){
 const listeners=new Map(),documentListeners=new Map(),state={anchor:['A',0],focus:['A',0]};
 const selection=()=>({rangeCount:1,anchorNode:state.anchor[0],anchorOffset:state.anchor[1],focusNode:state.focus[0],focusOffset:state.focus[1]});
 const box={hidden:true,style:{},contains:()=>true,querySelector:()=>({}),querySelectorAll:()=>[]};
 const image={dataset:{asset:'assets/a.png'},isConnected:true,style:{removeProperty(){}},getBoundingClientRect:()=>({left:10,top:20,width:200,height:100}),setAttribute(){},removeAttribute(){},closest:()=>image,contains:()=>false};
 const context={activeTab:{},visual:true,doc:{assets:{'assets/a.png':'OLD'}},
  rich:{addEventListener:(type,fn)=>listeners.set(type,fn),contains:()=>true,querySelectorAll:()=>[image]},
  window:{addEventListener(){},getSelection:selection},document:{body:{append(){}},addEventListener:(type,fn)=>documentListeners.set(type,fn),createElement:()=>box},
  MutationObserver:class{observe(){}},getComputedStyle:()=>({zoom:1}),alert:error=>assert.fail(error),markDirty(){},NoteMindHistory:{transaction:run=>run()}};
 vm.runInNewContext(source,context);
 return {context,box,state,click:()=>listeners.get('click')({target:image}),moved:()=>documentListeners.get('selectionchange')(),selected:()=>context.window.NoteMindPicture.selected()};
}
test('a picture stays selected while the text selection it was chosen with is unchanged',()=>{
 const f=fixture();f.click();assert.equal(f.box.hidden,false);f.moved();assert.ok(f.selected());assert.equal(f.box.hidden,false);
});
test('the selected look ends as soon as the text selection moves, however it moved',()=>{
 for(const move of [state=>{state.anchor=['B',3];state.focus=['B',3]},state=>{state.focus=['A',9]},state=>{state.anchor=['A',1]}]){
  const f=fixture();f.click();move(f.state);f.moved();assert.equal(f.selected(),null);assert.equal(f.box.hidden,true);
 }
});
test('a selection change while no picture is selected does nothing',()=>{const f=fixture();f.state.anchor=['Z',1];f.moved();assert.equal(f.selected(),null);});
