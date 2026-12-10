'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
test('an open folder section ends with its New Notepad row, after its children',()=>{
 const shell=fs.readFileSync(require.resolve('../src/renderer/shell.js'),'utf8');
 assert.match(shell,/for \(const child of orderItems\(contents\.get\(item\.path\) \|\| \[\]\)\) row\(child, depth \+ 1\);addRow\(depth\+1,item\.path\);/);
 assert.ok(!/\{ addRow\(depth\+1,item\.path\);for/.test(shell),'the row is no longer first');
});
