'use strict';
// A Notepad saved as Markdown keeps what is attached to it, or says what a .md cannot hold before anything is written.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {setup,fullNote,pageStreams,tree,sha,b64,PNG,SVG}=require('./helpers/main-save.cjs');

test('Save As .md: the PDF with its marks, the file, the drawing and the picture are there when the .md is opened again',async t=>{
 const h=await setup(t),note=await fullNote(),doc=await h.write('Trip.nm',note.doc),file=h.at('Trip.md'),before=tree(h.folder);
 h.atDialog=()=>assert.deepEqual(tree(h.folder),before,'nothing is written before the answer');
 const saved=await h.saveAs(doc,file,'Save as Markdown');assert.equal(saved?.path,file);assert.equal(h.asked.length,1);
 const [box]=h.asked;assert.equal(box.buttons[box.defaultId],'Cancel');assert.equal(box.buttons[box.cancelId],'Cancel');assert.match(box.detail,/Marks on 2 pages of "report\.pdf"/);assert.match(box.detail,/drawing "Sketch"/);
 const links=h.linked(file),named=ext=>Object.values(links).find(target=>target.endsWith(ext));
 for(const target of Object.values(links)){assert.ok(fs.existsSync(target),target);assert.equal(path.dirname(target),h.at('Trip.assets'));}
 assert.deepEqual(fs.readFileSync(named('.csv')),Buffer.from('a,b\n1,2\n'));assert.deepEqual(fs.readFileSync(named('.svg')),SVG);assert.deepEqual(fs.readFileSync(named('.png')),PNG);
 const [one,two,three]=await pageStreams(fs.readFileSync(named('.pdf'))),plain=await pageStreams(note.report);
 assert.match(one,/1 0 0 RG/);assert.match(two,/0 1 0 RG/);assert.match(two,/0 0 1 RG/);assert.equal(three,plain[2]);
 const opened=await h.readMode(file);assert.deepEqual(Object.values(opened.assets).sort(),[b64(SVG),b64(PNG)].sort());assert.equal(opened.text,saved.text);
 // The Notepad keeps its own file as it was.
 const kept=await h.reread(h.at('Trip.nm'));assert.equal(kept.text,note.doc.text);assert.equal(kept.assets['assets/report.pdf'],note.doc.assets['assets/report.pdf']);
 assert.equal(Object.keys(kept.meta.attachments['assets/report.pdf'].reference.pages).length,2);
});
