// Code completion engines (src/main/code-complete.cjs): positions, snippet text, Python's own helper and clangd.
const {test}=require('node:test'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const cc=require('../src/main/code-complete.cjs');
const has=command=>{try{execFileSync(command,['--version'],{stdio:'ignore',windowsHide:true});return true;}catch{return false;}};
test.after(()=>cc.stopAll());
test('positions are LSP lines and UTF-16 columns; snippets become plain text',()=>{
 assert.deepEqual(cc.lineCol('ab\nc😀d',7),{line:1,character:4});
 assert.equal(cc.plain('printf(${1:fmt}, $2)$0'),'printf(fmt, )');
});
test('bad requests answer nothing',async()=>{assert.deepEqual(await cc.complete('python','x',5),[]);assert.deepEqual(await cc.complete('cobol','x',1),[]);});
test('Python completes module attributes and the code\'s own names',{skip:has('python3')?false:'no python3',timeout:30000},async()=>{
 const found=await cc.complete('python','import os\nos.pa',15);assert.ok(found.some(i=>i.label==='path'));
 const own=await cc.complete('python','def hello_world():\n    pass\nhel',31);assert.equal(own[0].label,'hello_world');assert.equal(own[0].kind,'function');
});
test('C and C++ complete from clangd',{skip:has('clangd')?false:'no clangd',timeout:60000},async()=>{
 const c='#include <stdio.h>\nint main(void){ pri',cpp='#include <vector>\nint main(){ std::vector<int> v; v.pu';
 assert.ok((await cc.complete('c',c,c.length)).some(i=>i.insert==='printf'));
 const found=await cc.complete('cpp',cpp,cpp.length);assert.ok(found.some(i=>i.insert==='push_back'&&i.kind==='method'));
});
const hasJedi=()=>{try{execFileSync('python3',['-E','-c','import jedi'],{stdio:'ignore',windowsHide:true});return true;}catch{return false;}};
test('Python with jedi completes methods of the code\'s own classes',{skip:hasJedi()?false:'no jedi',timeout:30000},async()=>{
 const t='class Dog:\n    def bark(self): pass\nd = Dog()\nd.';assert.equal((await cc.complete('python',t,t.length)).find(i=>!i.label.startsWith('_'))?.label,'bark');
});
test('Rust completes from rust-analyzer',{skip:has('rust-analyzer')?false:'no rust-analyzer',timeout:90000},async()=>{
 const t='fn main() { let v: Vec<i32> = Vec::new(); v.it';let items=[];const start=Date.now();
 while(!items.length&&Date.now()-start<60000){items=await cc.complete('rust',t,t.length);if(!items.length)await new Promise(r=>setTimeout(r,2000));}
 assert.ok(items.some(i=>i.insert==='iter'&&i.kind==='method'));
});
test('documentation text: markup, marked strings and parameter ranges',()=>{
 assert.equal(cc.hoverText([{language:'c',value:'int x'},'note']),'```c\nint x\n```\n\nnote');
 assert.deepEqual(cc.paramRanges('f(int a, int b)',[{label:'int a'},{label:'int b'}]),[[2,7],[9,14]]);
 assert.deepEqual(cc.paramRanges('f(x)',[{label:[2,3]}]),[[2,3]]);
});
test('Python hover and signature help',{skip:has('python3')?false:'no python3',timeout:30000},async()=>{
 const t='import os\nos.getcwd()';assert.match(await cc.hover('python',t,13),/getcwd\(\)[^]*working directory/);
 const s='import os\nos.path.join("a", ';const sig=await cc.signature('python',s,s.length);assert.match(sig.label,/^join\(/);assert.equal(sig.active,1);
 assert.equal(await cc.signature('python','x = 1',5),null);
});
test('C hover and signature help from clangd',{skip:has('clangd')?false:'no clangd',timeout:60000},async()=>{
 const s='#include <stdio.h>\nint main(void){ printf("%d", ';const sig=await cc.signature('c',s,s.length);assert.match(sig.label,/^printf\(/);assert.equal(sig.active,1);
 const h='#include <stdio.h>\nint main(void){ printf("x"); }';assert.match(await cc.hover('c',h,h.indexOf('printf')+2),/printf/);
});
