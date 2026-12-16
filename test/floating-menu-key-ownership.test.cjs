const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),{transformSync}=require('esbuild');
const code=transformSync(fs.readFileSync(require.resolve('../src/tablet/renderer/FloatingMenu.tsx'),'utf8'),{loader:'tsx',format:'cjs',jsx:'automatic'}).code;
function fixture({nested=false,back=false,controls=[],previous=null}={}){
 const effects=[],layout=[],changes=[],closes=[],windowEvents=new Map(),documentEvents=new Map(),document={body:{},activeElement:previous||controls[0]||null,querySelector:()=>null,querySelectorAll:()=>controls,dispatchEvent(){},addEventListener:(name,fn)=>documentEvents.set(name,fn),removeEventListener:(name)=>documentEvents.delete(name)},window={closed:false,setTimeout:fn=>fn(),CustomEvent:class{},addEventListener:(name,fn)=>windowEvents.set(name,fn),removeEventListener:name=>windowEvents.delete(name)};document.defaultView=window;
 const hooks={useRef:current=>({current}),useId:()=> 'owned-menu',useState:value=>[value,next=>changes.push(typeof next==='function'?next(value):next)],useEffect:fn=>effects.push(fn),useLayoutEffect:fn=>layout.push(fn)},jsx=(type,props)=>({type,props}),module={exports:{}},imports={react:hooks,'react/jsx-runtime':{jsx,jsxs:jsx},'react-dom':{createPortal:node=>node},'../shared/chord':{chordGlyphs:value=>value},'./hostPlatform':{hostPlatform:()=> 'darwin'},'./splitButton':{menuLeft:()=>0},'./padCoordinates':{menuRoot:()=>document.body,menuSize:()=>({width:1000,height:800}),menuRect:()=>({left:0,right:100,top:0})}};
 vm.runInNewContext(code,{module,exports:module.exports,require:name=>imports[name]||{},document,Date});
 const props={x:0,y:0,items:[{label:'Alpha',onClick:()=>changes.push('action'),...nested?{submenu:[{label:'Child'}]}:{}},{label:'Beta'}],onClose:reason=>closes.push(reason),ownerDocument:document},portal=module.exports.FloatingMenu(props),tree=portal.type({...portal.props,...back?{onBack:()=>changes.push('back')}:{} }),walk=(node,fn)=>{if(Array.isArray(node)){node.forEach(value=>walk(value,fn));return;}if(!node||typeof node!=='object')return;fn(node);walk(node.props?.children,fn);},buttons=[];
 walk(tree,node=>{if(node.type!=='button')return;const el={node,focus(){document.activeElement=this;changes.push('focus:'+node.props['data-menu-label']);},click(){changes.push('click');node.props.onClick({currentTarget:this,detail:0});},matches:()=>false,hasAttribute:key=>node.props[key]!==undefined,getAttribute:key=>node.props[key],textContent:node.props['data-menu-label']};buttons.push(el);});
 const box={hasAttribute:()=>false,querySelectorAll:()=>buttons,offsetWidth:100,offsetHeight:80,focus(){document.activeElement=this;}};tree.props.ref.current=box;for(const effect of layout)effect();changes.length=0;document.activeElement=buttons[0];
 const event=(key,extra={})=>({key,nativeEvent:{},target:buttons[0],currentTarget:buttons[0],defaultPrevented:false,preventDefault(){this.defaultPrevented=true;changes.push('prevent');},stopPropagation(){changes.push('stop');},...extra});
 return{tree,buttons,changes,closes,event,windowEvents,document,rootKey:(key,extra)=>tree.props.onKeyDown(event(key,extra)),rowKey:(key,extra)=>buttons[0].node.props.onKeyDown(event(key,extra))};
}
for(const extra of [{isComposing:true},{nativeEvent:{isComposing:true}},{keyCode:229},{nativeEvent:{keyCode:229}},{defaultPrevented:true}]){
 test('menu rows leave an IME or consumed Enter with its owner '+JSON.stringify(extra),()=>{const f=fixture();f.rowKey('Enter',extra);assert.deepEqual(f.changes,[]);assert.deepEqual(f.closes,[]);});
 test('submenu rows leave an IME or consumed activation with its owner '+JSON.stringify(extra),()=>{const f=fixture({nested:true});f.rowKey('ArrowRight',extra);assert.deepEqual(f.changes,[]);assert.deepEqual(f.closes,[]);});
 test('menu traversal leaves an IME or consumed event with its owner '+JSON.stringify(extra),()=>{const f=fixture();f.rootKey('ArrowDown',extra);assert.deepEqual(f.changes,[]);assert.deepEqual(f.closes,[]);});
}
test('window Escape with legacy composition key 229 leaves the menu open',()=>{const f=fixture();f.windowEvents.get('keydown')(f.event('Escape',{keyCode:229}));assert.deepEqual(f.changes,[]);assert.deepEqual(f.closes,[]);});
test('ordinary menu keys still activate, navigate, dismiss and return from submenus',()=>{const action=fixture();action.rowKey('Enter');assert.deepEqual(action.closes,['action']);assert.ok(action.changes.includes('action'));const navigate=fixture();navigate.rootKey('ArrowDown');assert.equal(navigate.document.activeElement,navigate.buttons[1]);const escape=fixture();escape.rootKey('Escape');assert.deepEqual(escape.closes,['dismiss']);const submenu=fixture({nested:true});submenu.rowKey('ArrowRight');assert.equal(submenu.changes.filter(value=>value&&typeof value==='object'&&value.keyboard===true).length,1);const back=fixture({back:true});back.rootKey('ArrowLeft');assert.ok(back.changes.includes('back'));});

for(const backwards of [false,true])test((backwards?'Shift+Tab':'Tab')+' from an actual menu skips visible controls under an inert pane',()=>{const {document}=require('@mixmark-io/domino').createWindow(backwards?'<button id="previous">Previous control</button><section inert><button id="blocked">Loading canvas control</button></section><button id="trigger">Menu</button>':'<button id="trigger">Menu</button><section inert><button id="blocked">Loading canvas control</button></section><button id="next">Next control</button>'),ids=[],controls=Array.from(document.querySelectorAll('button'));for(const node of controls){Object.defineProperty(node,'getClientRects',{value:()=>[{}]});Object.defineProperty(node,'focus',{value:()=>ids.push(node.id)});}const f=fixture({controls,previous:document.getElementById('trigger')});f.rootKey('Tab',{shiftKey:backwards});assert.deepEqual(f.closes,['dismiss']);assert.deepEqual(ids,[backwards?'previous':'next']);});

test('a delayed toolbar opening frame never moves focus back out of a submenu',()=>{
 const source=fs.readFileSync(require.resolve('../src/renderer/workspace-ui.js'),'utf8');
 const from=source.indexOf(' function installToolbarKeys(doc)'),to=source.indexOf(' window.NoteMindToolbarKeys=',from);
 let key,frame,focus;
 const root={matches:()=>true},row={matches:()=>false,focus:()=>{focus=row;}},subRow={matches:()=>false};
 const button={closest:selector=>selector==='button'?button:null,getAttribute:name=>name==='aria-haspopup'?'menu':null,click:()=>{focus=root;}};
 const doc={get activeElement(){return focus;},defaultView:{requestAnimationFrame:fn=>{frame=fn;}},
  addEventListener:(name,fn)=>{if(name==='keydown')key=fn;},querySelectorAll:()=>[row]};
 vm.runInNewContext(source.slice(from,to)+';installToolbarKeys(doc)',{doc,window:{addEventListener(){}}});
 const open=()=>key({target:button,key:'ArrowDown',preventDefault(){}});
 open();frame();assert.equal(focus,row);
 open();focus=subRow;frame();assert.equal(focus,subRow);
});
