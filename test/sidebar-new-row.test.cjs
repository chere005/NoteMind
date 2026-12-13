'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
test('an open folder section ends with its New Notepad row, after its children',()=>{
 const shell=fs.readFileSync(require.resolve('../src/renderer/shell.js'),'utf8');
 assert.match(shell,/for \(const child of orderItems\(contents\.get\(item\.path\) \|\| \[\]\)\) row\(child, depth \+ 1\);addRow\(depth\+1,item\.path\);/);
 assert.ok(!/\{ addRow\(depth\+1,item\.path\);for/.test(shell),'the row is no longer first');
});
test('the main section of a link project ends with one top-level New Notepad row, before the folder roots',()=>{
 const shell=fs.readFileSync(require.resolve('../src/renderer/shell.js'),'utf8');
 const body=shell.slice(shell.indexOf('function renderRows()'),shell.indexOf('const hiddenFolders = new Set();'));
 const manual=body.indexOf("if(librarySettings.sort==='manual')"),sorted=body.indexOf('else{for(const draft of drafts'),add=body.indexOf('addRow(0);'),folders=body.indexOf('for (const root of roots)');
 assert.ok(manual>0&&sorted>manual&&add>sorted&&folders>add,'after both the manual and the sorted top-level rows, before the first folder root');
 assert.equal(body.split('addRow(0)').length-1,1,'one row, shared by both sort paths');
 for(const early of ["className='sidebar-empty'",'if (search)','if(libraryFilter)'])assert.ok(body.indexOf(early)>0&&body.indexOf(early)<add,early+' returns before the row');
 // Without a folder the row clicks #new (an unfiled draft); it never goes through newNotepad()/sectionFolder(), which can pick the focused note's folder.
 assert.match(shell,/function addRow\(depth,folder\)\{[^\n]*create\.className='add-row';create\.title='Create a Notepad'\+\(folder\?' in this folder':''\);[^\n]*create\.onclick=\(\)=>folder\?[^\n]*:byId\('new'\)\.click\(\);/);
 const renderer=fs.readFileSync(require.resolve('../src/renderer/renderer.js'),'utf8');
 assert.match(renderer,/\$\('new'\)\.onclick = \(\) => addTab\(\{ path: null, text: '', assets: \{\} \}\);/);
});
test('a container project root ends with a New Notepad row that makes a root note, only when the project is writable',()=>{
 const tree=fs.readFileSync(require.resolve('../src/renderer/project-tree.js'),'utf8');
 const branch=tree.slice(tree.indexOf('}else{\n   const items=data.rows'),tree.indexOf('tree.replaceChildren(frag);'));
 const inTree=branch.indexOf('for(const row of inTree)build'),add=branch.indexOf("el('button','add-row')"),orphans=branch.indexOf('for(const row of orphans)build'),notices=branch.indexOf('if(data.newer)frag.append');
 assert.ok(inTree>0&&add>inTree&&orphans>add&&notices>orphans,'after the project items, before orphans and the read-only notices');
 const line=branch.slice(branch.lastIndexOf('\n',add),branch.indexOf('\n',add));
 assert.match(line,/if\(\(inTree\.length\|\|orphans\.length\)&&!readOnly&&!data\.newer\)/,'not in the empty state or a read-only project');
 assert.match(line,/create\.onclick=\(\)=>after\(async\(\)=>\{const made=await api\(\)\.newNote\(file,\[\]\);window\.dispatchEvent\(new CustomEvent\('notemind-open-path',\{detail:made\.path\}\)\);\}\)/,'the root menu\'s New Note path');
 assert.match(line,/typeof iconMarkup==='function'\?iconMarkup\('plus',14\):''\)\+'New Notepad'/);
 assert.ok(!/draggable|makeDraggable|makeTarget|notes\+\+/.test(line),'not dragged, not a drop target, not counted');
 assert.equal((tree.match(/event\.target\.closest\('\.project-row,\.drag-strip,\.add-row'\)/g)||[]).length,2,'the root drop zone ignores the row');
 const query=tree.slice(tree.indexOf('if(query){\n   if(!data.hits.length)'),tree.indexOf('}else{\n   const items=data.rows'));
 assert.ok(!query.includes('add-row'),'not in search results');
});
