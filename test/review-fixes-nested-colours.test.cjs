'use strict';
// Colour written inside colour (docs/NM-FORMAT-v2.md §4.17: the innermost is the span) is read in one look, however deep it goes.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {render,toMarkdown}=require('../src/document/document-renderer.cjs'),{match}=require('../src/shared/text-colour.cjs'),{streamMarkdown}=require('../src/word/word-markdown.cjs');
const nested=(depth,inside='x')=>'['.repeat(depth)+inside+']{color=red}'.repeat(depth),draw=text=>render(text,{},{});

test('deeply nested colours do not hold up opening, saving or the Word export',()=>{
 // Twice the time with every level before: 24 levels took three seconds, 60 would never have ended.
 for(const text of [nested(25),nested(60),nested(60,' '),nested(60,'![a](b)'),'[['.repeat(40)+'x'+']]{color=red}'.repeat(40)]){
  const start=performance.now();toMarkdown(draw(text));streamMarkdown(text,()=>{});const took=performance.now()-start;
  assert.ok(took<1000,text.slice(0,20)+' '+Math.round(took)+' ms');
 }
});
test('the innermost colour is the span, and what stands around it is text',()=>{
 for(const depth of [2,3,8]){
  const html=draw(nested(depth));assert.equal(html.match(/<span class="nm-color/g).length,1);
  assert.equal(html.replace(/<[^>]*>/g,'').trim(),'['.repeat(depth-1)+'x'+']{color=red}'.repeat(depth-1));
 }
 assert.equal(match('[a [b]{color=red} c]{color=blue}'),null);assert.equal(match('[a [b]{color=red} c]{color=blue}',3).name,'red');
 // Brackets that are no colour do not stand in the way.
 for(const inside of ['a [b] c','a [b]{color=teal} c','a `[b]{color=red}` c','a \\[b\\]{color=red} c','[ ]{color=red} c'])assert.equal(match('['+inside+']{color=blue}')?.name,'blue',inside);
});
