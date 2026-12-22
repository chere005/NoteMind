// Text colour spans, docs/NM-FORMAT-v2.md §4.17: grammar, rendering, writing back, Markdown mode, print and Word.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const R=require('../src/document/document-renderer.cjs'),T=require('../src/shared/text-colour.cjs'),palette=require('../src/shared/palette-data.cjs');
const span=(name,inner)=>'<span class="nm-color nm-color-'+name+'" data-color="'+name+'">'+inner+'</span>';
const body=text=>R.render(text).replace(/\n$/,'');
const para=html=>'<p>'+html+'</p>';
const literal=text=>para(R.md.utils.escapeHtml(text));

test('valid colour names are accepted in any case, bare or quoted, with spaces inside the block',()=>{
 for(const name of Object.keys(palette.colors))for(const value of [name,name.toUpperCase(),name[0].toUpperCase()+name.slice(1),'"'+name+'"',"'"+name+"'"])
  assert.equal(body('[x]{color='+value+'}'),para(span(name,'x')),value);
 assert.equal(body('[x]{ color=red }'),para(span('red','x')));
 assert.equal(body('[x]{\tcolor=red\t}'),para(span('red','x')));
});

test('anything that is not one of the nine names, or not exactly this block, is ordinary text',()=>{
 for(const text of ['[x]{color=grey}','[x]{colour=red}','[x]{color=#c62828}','[x]{color=rgb(1,2,3)}','[x]{color=teal}','[x]{color=}','[x]{color}','[x]{color = red}','[x]{color=red color=blue}','[x]{color=red green}','[x]{color="red}','[x]{color=\'red"}','[x]{ colour=red}','[x]{Color=red}','[x] {color=red}','[x]{color=red','[x]{width=320}','[x]{color=red\n}'])
  assert.ok(!/nm-color/.test(body(text)),text+' is not a span');
 assert.equal(body('[x]{color=grey}'),literal('[x]{color=grey}'));
 assert.equal(body('[x]{color=#c62828}'),literal('[x]{color=#c62828}'));
});

test('an empty or blank span is text',()=>{
 for(const text of ['[]{color=red}','[ ]{color=red}','[  \t]{color=red}'])assert.ok(!/nm-color/.test(body(text)),JSON.stringify(text));
});

test('inline formatting, code, highlight, underline and links are allowed inside',()=>{
 assert.equal(body('[**b** *i* ~~s~~]{color=red}'),para(span('red','<strong>b</strong> <em>i</em> <s>s</s>')));
 assert.equal(body('[`code`]{color=blue}'),para(span('blue','<code>code</code>')));
 assert.equal(body('[==h==]{color=green}'),para(span('green','<mark>h</mark>')));
 assert.equal(body('[<u>u</u>]{color=pink}'),para(span('pink','<u>u</u>')));
 assert.equal(body('[a [b](c) d]{color=amber}'),para(span('amber','a <a href="c">b</a> d')));
 assert.equal(body('[a\\[b\\]c\\\\]{color=gray}'),para(span('gray','a[b]c\\')));
 assert.equal(body('[a {b} c]{color=black}'),para(span('black','a {b} c')));
 assert.equal(body('**[a]{color=red}**'),para('<strong>'+span('red','a')+'</strong>'));
 assert.equal(body('[`]`]{color=red}'),para(span('red','<code>]</code>')));
});

test('balanced brackets are part of the text; an unbalanced one ends it',()=>{
 assert.equal(body('[a [b] c]{color=red}'),para(span('red','a [b] c')));
 assert.equal(body('[a [b c]{color=red}'),para('[a '+span('red','b c')));
 assert.ok(!/nm-color/.test(body('[a b c]]{color=red}')));
});

test('a picture, a footnote, <br> or a line break make the brackets and block text',()=>{
 for(const text of ['[a ![p](img/x.png) b]{color=red}','[a ^[note] b]{color=red}','[a[^1]]{color=red}\n\n[^1]: n','[a<br>b]{color=red}','[a\nb]{color=red}','[^1]{color=red}\n\n[^1]: n','[^x]{color=red}'])
  assert.ok(!/nm-color/.test(body(text)),JSON.stringify(text));
 assert.equal(body('[a\nb]{color=red}'),para('[a\nb]{color=red}'));
});

test('colour spans do not nest: the innermost is the span and the outer brackets and block are text',()=>{
 assert.equal(body('[a [b]{color=blue} c]{color=red}'),para('[a '+span('blue','b')+' c]{color=red}'));
 assert.equal(body('[[b]{color=blue}]{color=red}'),para('['+span('blue','b')+']{color=red}'));
});

test('[a](b){color=red} is a link followed by literal text; [[a](b)]{color=red} is a coloured link',()=>{
 assert.equal(body('[a](b){color=red}'),para('<a href="b">a</a>{color=red}'));
 assert.equal(body('[[a](b)]{color=red}'),para(span('red','<a href="b">a</a>')));
 assert.equal(body('[[x]{color=pink}](b)'),para('<a href="b">'+span('pink','x')+'</a>'));
 assert.equal(body('![a](img/x.png){color=red}').includes('nm-color'),false);
});

test('a [ after an unescaped !, ^ or ] is not a span; an escaped one is',()=>{
 assert.ok(!/nm-color/.test(body('![a]{color=red}')));
 assert.ok(!/nm-color/.test(body('^[a]{color=red}')));
 assert.ok(!/nm-color/.test(body('[b][a]{color=red}')));
 assert.ok(!/nm-color/.test(body('x![a]{color=red}')));
 assert.equal(body('x\\![a]{color=red}'),para('x!'+span('red','a')));
 assert.equal(body('x\\^[a]{color=red}'),para('x^'+span('red','a')));
 assert.equal(body('\\][a]{color=red}'),para(']'+span('red','a')));
});

test('a span with ^ first is not a span, and a defined shortcut reference never turns a valid span into a link',()=>{
 assert.ok(!/nm-color/.test(body('[^a]{color=red}')));
 assert.equal(body('[overdue]{color=red}\n\n[overdue]: https://example.com'),para(span('red','overdue'))+'\n<!--notemind-source:%5Boverdue%5D%3A%20https%3A%2F%2Fexample.com-->');
});

test('a literal of the shape is written [text]\\{color=red} and reads back as text',()=>{
 assert.equal(body('[overdue]\\{color=red}'),para('[overdue]{color=red}'));
});

test('spans work in headings, lists, tables, quotes and callouts; code is never read',()=>{
 assert.equal(body('# H [x]{color=red}'),'<h1>H '+span('red','x')+'</h1>');
 assert.ok(body('- [x]{color=red}').includes('<li>'+span('red','x')+'</li>'));
 assert.ok(body('| a |\n|---|\n| [x]{color=red} |').includes('<td>'+span('red','x')+'</td>'));
 assert.ok(body('> [!NOTE]\n> [x]{color=red}').includes(span('red','x')));
 assert.equal(body('`[x]{color=red}`'),para('<code>[x]{color=red}</code>'));
 assert.equal(body('```\n[x]{color=red}\n```'),'<pre><code>[x]{color=red}\n</code></pre>');
});

test('Markdown mode shows a colour span as literal text and writes none',()=>{
 const html=R.render('[x]{color=red}',{},{},undefined,undefined,{markdownMode:true});
 assert.ok(!/nm-color/.test(html));assert.equal(html.trim(),'<p>[x]{color=red}</p>');
 const model=R.markdownMode,page=model.render('[x]{color=red}\n\nplain\n',{});
 assert.ok(!/nm-color/.test(page.html||''));
 // A colour span that arrives in a Markdown-mode edit is written as its plain text.
});

// Writing back: the editor's HTML becomes Markdown.
const roundTrip=text=>R.toMarkdown(R.render(text));
test('the editor writes valid spans back exactly, lowercase, and the result renders the same',()=>{
 for(const text of ['[overdue]{color=red}','[overdue]{color=red} and more','**[a]{color=blue}**','[**b**]{color=green}','[`c`]{color=amber}','[==h==]{color=gray}','[[a](b)]{color=red}','[[x]{color=pink}](b)','[a\\[b\\]c\\\\]{color=black}','[a {b}]{color=purple}','# H [x]{color=orange}','[a]{color=red}[b]{color=blue}','[a]{color=red}  \n[b]{color=blue}','x [b]{color=blue} y','x\\![a]{color=red}','x\\^[a]{color=red}','| a |\n| --- |\n| [x]{color=red} |','> [x]{color=red}'])
  {assert.equal(roundTrip(text),text,JSON.stringify(text));assert.equal(R.render(roundTrip(text)),R.render(text),JSON.stringify(text));}
 for(const [written,canonical] of [['[a]{color=Red}','[a]{color=red}'],['[a]{color="red"}','[a]{color=red}'],["[a]{color='BLUE'}",'[a]{color=blue}'],['[a]{ color=red }','[a]{color=red}']])
  assert.equal(roundTrip(written),canonical,written);
});

test('text that only looks like a span is kept as text and stays text when saved again',()=>{
 for(const text of ['[a]{color=chartreuse}','[a]{color=grey}','[a]{colour=red}','[a]{color=#fff}','[a]{color=red color=blue}','[a] {color=red}','[a [b]{color=blue} c]{color=red}','[overdue]\\{color=red}','[a<br>b]{color=red}']){
  const html=R.render(text),saved=R.toMarkdown(html);
  assert.equal(R.render(saved),html,'renders the same after saving: '+JSON.stringify(text));
  assert.equal(R.toMarkdown(R.render(saved)),saved,'a second save changes nothing: '+JSON.stringify(text));
 }
 assert.ok(!/nm-color/.test(R.render(roundTrip('[a]{color=chartreuse}'))));
});

test('the editor never writes a colour the grammar would not read back',()=>{
 const make=html=>R.toMarkdown(html);
 assert.equal(make('<p>a <span class="nm-color nm-color-red" data-color="red"> padded </span> b</p>'),'a [padded]{color=red} b');
 assert.equal(make('<p><span class="nm-color nm-color-red" data-color="red"> </span>x</p>'),'x');
 assert.equal(make('<p><span class="nm-color" data-color="teal">x</span></p>'),'x');
 assert.equal(make('<p><span class="nm-color nm-color-red">x</span></p>'),'[x]{color=red}');
 assert.equal(make('<p><span class="nm-color nm-color-red" data-color="red">a<br>b</span></p>'),'[a]{color=red}  \n[b]{color=red}');
 assert.equal(make('<p><span class="nm-color nm-color-red" data-color="red">a [b] \\ c</span></p>'),'[a \\[b\\] \\\\ c]{color=red}');
 assert.equal(make('<p><span class="nm-color nm-color-red" data-color="red">a<span class="nm-color nm-color-blue" data-color="blue">b</span>c</span></p>'),'a[b]{color=blue}c');
 assert.equal(make('<p>wow! <span class="nm-color nm-color-red" data-color="red">x</span></p>'),'wow! [x]{color=red}');
 assert.equal(make('<p>wow!<span class="nm-color nm-color-red" data-color="red">x</span></p>'),'wow\\![x]{color=red}');
 assert.equal(make('<p>a^<span class="nm-color nm-color-red" data-color="red">x</span></p>'),'a\\^[x]{color=red}');
 assert.equal(R.render(make('<p>wow!<span class="nm-color nm-color-red" data-color="red">x</span></p>')),'<p>wow!'+span('red','x')+'</p>\n');
});

test('plain text, search and word count are not changed by the markup',()=>{
 const html=R.render('[over]{color=red}due **[x]{color=blue}**');
 const text=html.replace(/<[^>]+>/g,'');
 assert.equal(text.trim(),'overdue x');
 assert.equal(R.render('[over]{color=red}due').replace(/<[^>]+>/g,'').trim().split(/\s+/).length,1);
});

test('Word export sets the run colour to the light hex, in both Word writers',async t=>{
 const documents=require('../src/main/documents.cjs'),zip=require('../src/archive/zip.cjs'),{wordStreamPackage}=require('../src/word/word-stream-package.cjs'),{writeZipFile}=require('../src/archive/zip-stream.cjs');
 const doc={text:'# T\n\nplain [red text]{color=red} **[bold blue]{color=Blue}** [[link](https://example.com)]{color=green} [x]{color=grey}',assets:{},meta:{}};
 const legacy=zip.unpack(await documents.exportWord(doc))['word/document.xml'].toString();
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-colour-word-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const packet=await wordStreamPackage(doc,{},{},{spoolRoot:root}),file=path.join(root,'streamed.docx');
 try{await writeZipFile(packet.entries,{file,expected:null});}finally{await packet.release();}
 const streamed=zip.unpack(await fs.readFile(file))['word/document.xml'].toString();
 for(const xml of [legacy,streamed]){
  const hex=name=>palette.colors[name].light.slice(1).toUpperCase();
  assert.match(xml,new RegExp('<w:color w:val="'+hex('red')+'"/>(?:(?!</w:r>)[\\s\\S])*red text'),'red run');
  assert.match(xml,new RegExp('<w:color w:val="'+hex('blue')+'"/>(?:(?!</w:r>)[\\s\\S])*bold blue'),'blue run');
  assert.match(xml,new RegExp('<w:color w:val="'+hex('green')+'"/>(?:(?!</w:r>)[\\s\\S])*link'),'green link run');
  assert.ok(!/\[red text\]|color=red|\{color/.test(xml.replace(/\[x\]\{color=grey\}/,'')),'no markup in the document');
  assert.ok(xml.includes('[x]{color=grey}'),'an invalid span is text');
  assert.ok(!xml.includes('w:val="1C1C1E"')&&!xml.includes('w:val="FF8A80"'),'only light hex values');
 }
});

test('print and PDF use the light variants',()=>{
 const html=require('../src/main/documents.cjs').printHtml({text:'# H1\n\n[red]{color=red} [[a](https://example.com)]{color=blue} ==m== `c`',assets:{},meta:{}});
 const light=name=>palette.colors[name].light;
 for(const name of Object.keys(palette.colors))assert.ok(html.includes('.nm-color-'+name+'{color:'+light(name)+'}'),name);
 assert.ok(!Object.values(palette.colors).some(value=>html.includes('.nm-color-')&&html.includes('{color:'+value.dark+'}')),'no dark colour in the print page');
 assert.ok(html.includes('h1{color:'+palette.roles['heading-1'].light+'}')&&html.includes('a{color:'+palette.roles.link.light+'}'));
 assert.ok(html.includes('mark{background:'+palette.roles['highlight-background'].light));
 assert.ok(html.includes(span('red','red'))&&html.includes('<mark>m</mark>'));
 assert.ok(!html.includes('prefers-color-scheme: dark')||!/\.nm-color[^}]*dark/.test(html));
});
