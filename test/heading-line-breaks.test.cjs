const test=require('node:test'),assert=require('node:assert/strict'),{toMarkdown,render}=require('../src/document/document-renderer.cjs');

// Return in a heading adds a line inside it; the saved Markdown must keep it one heading.
test('a line break inside a heading stays in that heading',()=>{
 assert.equal(toMarkdown('<h2>one<br>two<button data-editor-control="fold">▾</button></h2><p>body</p>'),'## one<br>two\n\nbody');
 assert.match(render('## one<br>two\n\nbody',{}),/<h2[^>]*>one<br>\s*two<\/h2>\s*<p>body<\/p>/);
});
test("a heading's trailing empty-line placeholder is not saved",()=>{
 assert.equal(toMarkdown('<h1>one<br><br></h1>'),'# one');
 assert.equal(toMarkdown('<h3>one<br><button data-editor-control="fold">▾</button></h3>'),'### one');
});
test('a line break in a quote stays in the quote',()=>{
 assert.equal(toMarkdown('<blockquote>one<br>two</blockquote><p>body</p>'),'> one  \n> two\n\nbody');
});
test('a heading line break reads as a space in the automatic title',()=>{
 const {automaticTitleInfo}=require('../src/renderer/notes-title.js'),{titleOf}=require('../src/main/notes-store.cjs');
 assert.equal(automaticTitleInfo('## one<br>two\n\nbody').title,'one two');assert.equal(titleOf('## one<br/>two'),'one two');
 assert.equal(automaticTitleInfo('a \\<br> b').title,'a <br> b');
});
