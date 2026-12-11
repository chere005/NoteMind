const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {HUES,hueFor}=require('../src/renderer/note-colors.js');
test('every note gets a stable hue from the curated set',()=>{
 const id='36d7dbd3-1200-4dd6-b146-3e00f98d5499';
 assert.equal(hueFor(id),hueFor(id));
 assert.ok(HUES.includes(hueFor(id)));
 assert.equal(hueFor(''),HUES[0]);
 const seen=new Set(Array.from({length:200},(_,i)=>hueFor('note-'+i)));
 assert.equal(seen.size,HUES.length,'ids spread over all the hues');
});
test('the colours are display only and give way to a colour the note sets',()=>{
 const css=fs.readFileSync(path.join(__dirname,'../src/renderer/workspace.css'),'utf8');
 for(const level of ['h1','h2','h3'])assert.match(css,new RegExp('#rich '+level+':not\\(\\[style\\*=color\\]\\)\\{color:light-dark\\('));
 assert.match(css,/#rich blockquote:not\(\.note-callout\)/);
 const html=fs.readFileSync(path.join(__dirname,'../src/renderer/index.html'),'utf8');
 assert.match(html,/<script src="note-colors\.js"><\/script>/);
});
