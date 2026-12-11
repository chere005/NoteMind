// Code completion engines (src/main/code-complete.cjs): positions, snippet text, Python's own helper and clangd.
const {test}=require('node:test'),assert=require('node:assert/strict'),{execFileSync}=require('node:child_process');
const cc=require('../src/main/code-complete.cjs');
const has=command=>{try{execFileSync(command,['--version'],{stdio:'ignore'});return true;}catch{return false;}};
test.after(()=>cc.stopAll());
test('positions are LSP lines and UTF-16 columns; snippets become plain text',()=>{
 assert.deepEqual(cc.lineCol('ab\nc😀d',7),{line:1,character:4});
 assert.equal(cc.plain('printf(${1:fmt}, $2)$0'),'printf(fmt, )');
});
test('bad requests answer nothing',async()=>{assert.deepEqual(await cc.complete('python','x',5),[]);assert.deepEqual(await cc.complete('cobol','x',1),[]);});
test('Python completes module members and the code\'s own names',{skip:has('python3')?false:'no python3',timeout:30000},async()=>{
 const members=await cc.complete('python','import os\nos.pa',15);assert.ok(members.some(i=>i.label==='path'));
 const own=await cc.complete('python','def hello_world():\n    pass\nhel',31);assert.equal(own[0].label,'hello_world');assert.equal(own[0].kind,'function');
});
test('C and C++ complete from clangd',{skip:has('clangd')?false:'no clangd',timeout:60000},async()=>{
 const c='#include <stdio.h>\nint main(void){ pri',cpp='#include <vector>\nint main(){ std::vector<int> v; v.pu';
 assert.ok((await cc.complete('c',c,c.length)).some(i=>i.insert==='printf'));
 const members=await cc.complete('cpp',cpp,cpp.length);assert.ok(members.some(i=>i.insert==='push_back'&&i.kind==='method'));
});
