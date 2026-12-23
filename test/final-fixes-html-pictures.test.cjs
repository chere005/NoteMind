'use strict';
// A renamed or moved Markdown file takes its pictures folder along. Typora and others write a sized picture as <img src="Name.assets/…">:
// NoteMind shows that as text, but the other program must still find the picture afterwards. A tag in code is text and stays.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {folder,names,PNG}=require('./helpers/files-fixes.cjs'),files=require('../src/archive/markdown-files.cjs'),{copy}=files;
async function pics(t,name,text,pictures=['map.png']){
 const dir=await folder(t,'html'),file=path.join(dir,name),own=path.join(dir,files.modeFolder(file));await fs.mkdir(own);
 for(const picture of pictures)await fs.writeFile(path.join(own,picture),PNG);await fs.writeFile(file,text);return {dir,file,own};
}
const renamed=async(t,text,to='Holiday.md',from='Trip.md')=>{const {dir,file}=await pics(t,from,text),target=path.join(dir,to);await copy(file,target,{move:true});return fs.readFile(target,'utf8');};

test('an <img> tag follows a rename like a Markdown link',async t=>{
 const {dir,file}=await pics(t,'Trip.md','![Map](Trip.assets/map.png)\n\n<img src="Trip.assets/map.png" alt="Trip.assets/map.png" style="zoom:50%;" />\n'),to=path.join(dir,'Holiday.md');
 await copy(file,to,{move:true});
 assert.equal(await fs.readFile(to,'utf8'),'![Map](Holiday.assets/map.png)\n\n<img src="Holiday.assets/map.png" alt="Trip.assets/map.png" style="zoom:50%;" />\n');
 assert.deepEqual(await names(dir),['Holiday.assets','Holiday.assets/map.png','Holiday.md']);
});
test('every way such a tag is written follows, and nothing else in it changes',async t=>{
 for(const [before,after] of [
  ['<img src="Trip.assets/map.png">','<img src="Holiday.assets/map.png">'],
  ["text <img alt='a > b' src='./Trip.assets/map.png'/> text","text <img alt='a > b' src='./Holiday.assets/map.png'/> text"],
  ['<IMG WIDTH=10 SRC=Trip.assets/map.png>','<IMG WIDTH=10 SRC=Holiday.assets/map.png>'],
  ['<img data-src="Trip.assets/a.png" src = "Trip.assets/map.png?x=1#top">','<img data-src="Trip.assets/a.png" src = "Holiday.assets/map.png?x=1#top">'],
  ['<img src="trip.assets/map.png">',process.platform==='linux'?'<img src="trip.assets/map.png">':'<img src="Holiday.assets/map.png">'],
  ['<div align="center">\n<img src="Trip.assets/map.png" width="200">\n<video controls src="Trip.assets/map.png"></video>\n</div>','<div align="center">\n<img src="Holiday.assets/map.png" width="200">\n<video controls src="Holiday.assets/map.png"></video>\n</div>'],
  ['| a | b |\r\n|---|---|\r\n| <img src="Trip.assets/map.png"> | `<img src="Trip.assets/map.png">` |\r\n','| a | b |\r\n|---|---|\r\n| <img src="Holiday.assets/map.png"> | `<img src="Trip.assets/map.png">` |\r\n'],
  ['- one <img src="Trip.assets/map.png">\n  - two\n\n    <img src="Trip.assets/map.png">\n\n> <img src="Trip.assets/map.png">','- one <img src="Holiday.assets/map.png">\n  - two\n\n    <img src="Holiday.assets/map.png">\n\n> <img src="Holiday.assets/map.png">'],
  ['[<img src="Trip.assets/map.png">](Trip.assets/map.png "Trip.assets/map.png")','[<img src="Holiday.assets/map.png">](Holiday.assets/map.png "Trip.assets/map.png")'],
 ])assert.equal(await renamed(t,before),after,before);
});
test('a tag in code, in a comment or in a script stays as it is written',async t=>{
 const kept=['`<img src="Trip.assets/map.png">`','```html\n<img src="Trip.assets/map.png">\n```','~~~\n<img src="Trip.assets/map.png">\n~~~','    <img src="Trip.assets/map.png">','<!-- <img src="Trip.assets/map.png"> -->','text <!-- <img src="Trip.assets/map.png"> --> text',
  '<script>\nconst tag=\'<img src="Trip.assets/map.png">\';\n</script>','\\<img src="Trip.assets/map.png">','&lt;img src="Trip.assets/map.png">','<img src="Trip.assets/map.png"','<imgs src="Trip.assets/map.png">','<img-x src="Trip.assets/map.png">',
  '<img alt="src=Trip.assets/map.png">','<img data-src="Trip.assets/map.png">','<img src="Other.assets/map.png">','<img src="https://example.com/Trip.assets/map.png">','<img src="/Trip.assets/map.png">','<img src="sub/Trip.assets/map.png">','<img src="Trip.assets">','<a href="x"><em>Trip.assets/map.png</em></a>','![<img src="Trip.assets/map.png">](https://example.com/x.png)','<div>\n`<img src="Trip.assets/map.png">`\n</div>','<div>\n\n    <img src="Trip.assets/map.png">\n</div>'];
 for(const text of kept)assert.equal(await renamed(t,text),text,text);
 // Beside a tag that follows, each of them still stays.
 const all=kept.join('\n\n'),real='\n\n<img src="Trip.assets/map.png">\n\n';
 assert.equal(await renamed(t,all+real+all+real),all+real.replace('Trip','Holiday')+all+real.replace('Trip','Holiday'));
});
test('the new name is written so that the tag still leads to the folder',async t=>{
 const find=(text,dir)=>{const tag=/<img\s+src=(?:"([^"]*)"|'([^']*)'|(\S+?))>/.exec(text),value=(tag[1]??tag[2]??tag[3]).replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>');return fs.stat(path.join(dir,decodeURIComponent(value)));};
 for(const name of ["R&D 'new' 100%",'a #1 (b)','Übung café','x&amp;y=z']){
  for(const tag of ['<img src="Trip.assets/map.png">',"<img src='Trip.assets/map.png'>",'<img src=Trip.assets/map.png>','<img src="Trip.assets/map%2Epng">']){
   const {dir,file}=await pics(t,'Trip.md',tag),to=path.join(dir,name+'.md');await copy(file,to,{move:true});const text=await fs.readFile(to,'utf8');
   assert.ok((await find(text,dir)).isFile(),text);
   // And back: the name it had is read out of the tag again.
   await copy(to,file,{move:true});assert.equal(await fs.readFile(file,'utf8'),tag,name);
  }
 }
 const {dir,file}=await pics(t,'Mein Urlaub.md','<img src="Mein%20Urlaub.assets/map.png"> <img src="Mein Urlaub.assets/map.png">'),to=path.join(dir,'Zwei Wochen.md');await copy(file,to,{move:true});
 assert.equal(await fs.readFile(to,'utf8'),'<img src="Zwei%20Wochen.assets/map.png"> <img src="Zwei Wochen.assets/map.png">');
});
test('a file whose only pictures are in tags is not moved onto the pictures of another',async t=>{
 const {dir,file}=await pics(t,'Pics.md','<img src="Pics.assets/map.png">'),sub=path.join(dir,'sub');await fs.mkdir(path.join(sub,'Pics.assets'),{recursive:true});
 await assert.rejects(copy(file,path.join(sub,'Pics.md'),{move:true}),error=>error.code==='EEXIST'&&error.path===path.join(sub,'Pics.assets'));
 assert.deepEqual(await names(dir),['Pics.assets','Pics.assets/map.png','Pics.md','sub','sub/Pics.assets']);assert.equal(await fs.readFile(file,'utf8'),'<img src="Pics.assets/map.png">');
 // Into a folder without one it moves, and the tag needs no change.
 const free=path.join(dir,'free');await fs.mkdir(free);await copy(file,path.join(free,'Pics.md'),{move:true});
 assert.deepEqual(await names(free),['Pics.assets','Pics.assets/map.png','Pics.md']);assert.equal(await fs.readFile(path.join(free,'Pics.md'),'utf8'),'<img src="Pics.assets/map.png">');
});
test('a file in another encoding changes in its tags only',async t=>{
 const text=name=>Buffer.concat([Buffer.from('caf\xe9 \x93x\x94 <img src="','latin1'),name,Buffer.from('.assets/map.png"> \xff','latin1')]);
 const dir=await folder(t,'html'),file=path.join(dir,'Übung.md'),to=path.join(dir,'New.md');await fs.mkdir(path.join(dir,'Übung.assets'));await fs.writeFile(path.join(dir,'Übung.assets','map.png'),PNG);
 await fs.writeFile(file,text(Buffer.from('\xdcbung','latin1')));await copy(file,to,{move:true});assert.deepEqual(await fs.readFile(to),text(Buffer.from('New')));
 // A name with other letters is written in a way every encoding can hold.
 const umlaut=path.join(dir,'Größe.md');await copy(to,umlaut,{move:true});assert.deepEqual(await fs.readFile(umlaut),text(Buffer.from('Gr%C3%B6%C3%9Fe')));await copy(umlaut,to,{move:true});assert.deepEqual(await fs.readFile(to),text(Buffer.from('New')));
 const wide=Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from('<img src="New.assets/map.png">\r\n','utf16le')]);await fs.writeFile(to,wide);await copy(to,file,{move:true});
 assert.deepEqual(await fs.readFile(file),Buffer.concat([Buffer.from([0xff,0xfe]),Buffer.from('<img src="Übung.assets/map.png">\r\n','utf16le')]));
});
// A file renamed to a name whose folder is already there keeps its pictures in the folder it had: a move has to find that one by the tags alone.
test('a move brings the pictures that only tags show, and not the folder that merely has the name of the file',async t=>{
 for(const tag of ['<img src="Trip.assets/map.png" width="300">',"text <img src='./Trip.assets/map%2Epng'> text",'<video src="Trip.assets/map.png?x=1#t=2"></video>','<img src=Trip.assets/map.png>']){
  const {dir,file}=await pics(t,'Trip.md',tag),old=path.join(dir,'Journey.assets'),next=path.join(dir,'Journey.md'),away=path.join(dir,'away'),to=path.join(away,'Journey.md');
  await fs.mkdir(away);await fs.mkdir(old);await fs.writeFile(path.join(old,'old.png'),'of a deleted file');
  await copy(file,next,{move:true});const took=await copy(next,to,{move:true});
  assert.deepEqual(await names(dir),['Journey.assets','Journey.assets/old.png','Trip.assets','Trip.assets/map.png','away','away/Journey.md','away/Trip.assets','away/Trip.assets/map.png'],tag);
  assert.equal(await fs.readFile(to,'utf8'),tag);
  // Undo leaves nothing there.
  await copy(to,next,{move:true,took});
  assert.deepEqual(await names(dir),['Journey.assets','Journey.assets/old.png','Journey.md','Trip.assets','Trip.assets/map.png','away'],tag);
 }
});
test('the folder in a tag is found however its name is written, and one named only in code stays',async t=>{
 const latin=Buffer.concat([Buffer.from('caf\xe9 <img src="\xdcbung.assets/map.png"> \x93x\x94','latin1')]);
 for(const [name,text,goes] of [['R&D 100%.assets','<img src="R&amp;D 100%.assets/map.png">',true],['R&D 100%.assets','<img src="R&D%20100%.assets/map.png">',true],['Übung.assets',latin,true],['Trip.assets','`<img src="Trip.assets/map.png">`',false]]){
  const dir=await folder(t,'html'),file=path.join(dir,'Journey.md'),away=path.join(dir,'away');await fs.mkdir(away);await fs.mkdir(path.join(dir,name));await fs.writeFile(path.join(dir,name,'map.png'),PNG);await fs.writeFile(file,text);
  await copy(file,path.join(away,'Journey.md'),{move:true});
  assert.deepEqual((await names(away)).map(found=>found.normalize('NFC')),goes?['Journey.md',name,name+'/map.png']:['Journey.md'],String(text));
 }
});
test('a file is not moved where the folder its tags lead into has other pictures',async t=>{
 const dir=await folder(t,'html'),file=path.join(dir,'Journey.md'),away=path.join(dir,'away'),tag='<img src="Trip.assets/map.png">';
 for(const place of [dir,away]){await fs.mkdir(path.join(place,'Trip.assets'),{recursive:true});await fs.writeFile(path.join(place,'Trip.assets','map.png'),place===dir?PNG:'another');}await fs.writeFile(file,tag);
 const before=await names(dir);
 await assert.rejects(copy(file,path.join(away,'Journey.md'),{move:true}),error=>error.code==='EEXIST'&&error.path===path.join(away,'Trip.assets'));
 assert.deepEqual(await names(dir),before);assert.equal(await fs.readFile(file,'utf8'),tag);
 // With the same picture there, it goes to that one.
 await fs.writeFile(path.join(away,'Trip.assets','map.png'),PNG);await copy(file,path.join(away,'Journey.md'),{move:true});
 assert.deepEqual(await names(dir),['Trip.assets','Trip.assets/map.png','away','away/Journey.md','away/Trip.assets','away/Trip.assets/map.png']);
});
