'use strict';
// What a note keeps when its page is saved and read again: the text exactly as typed, and every format on the words it was on.
const test=require('node:test'),assert=require('node:assert/strict');
const {render,toMarkdown}=require('../src/document/document-renderer.cjs'),metadata=require('../src/archive/markdown-metadata.cjs');
const {shape,page}=require('./markdown-fixes-shape.cjs');
const read=text=>render(text,{},{}),dom=html=>{const root=page.createElement('div');root.innerHTML=html;return root;},shown=text=>dom(read(text)).textContent.trim();
// The page is saved, read back the same, and saved the same again.
function kept(html,expected){const text=toMarkdown(html);if(expected!==undefined)assert.equal(text,expected);assert.equal(shape(read(text)),shape(html),text);assert.equal(toMarkdown(read(text)),text);return text;}
// Written by hand or by an older version, the text comes through an edit unchanged.
const untouched=text=>assert.equal(toMarkdown(read(text)),text);

test('a typed web address keeps its underscores, tildes and other signs, and still opens the same page',()=>{
 for(const url of ['https://example.com/my_file_name.html','https://en.wikipedia.org/wiki/Foo_(bar)_baz','http://example.com/~sean/a_b','https://a.b/x?q=1&copy=2&lt=3','https://a.b/c*d_e*f']){
  const text=toMarkdown('<p>see '+url.replace(/&/g,'&amp;')+' now</p>');
  assert.equal(text,'see '+url+' now');assert.equal(shown(text),'see '+url+' now');
  const link=dom(read(text)).querySelector('a');assert.ok(link,url);assert.equal(decodeURI(link.getAttribute('href')),url);
  assert.equal(toMarkdown(read(text)),text);
 }
 kept('<p>mail joe_smith_x@example.com</p>','mail joe_smith_x@example.com');
 untouched('<https://a.b/c_d> and https://a.b/c_d');
});
test('a typed address beside formatting, brackets and tables stays whole',()=>{
 kept('<p><strong>https://a.b/c_d</strong> x</p>');kept('<p><mark>https://a.b/?a==b</mark></p>');
 kept('<table><thead><tr><th>a</th></tr></thead><tbody><tr><td>https://a.b/c_d|e</td></tr></tbody></table>');
 kept('<p><span class="nm-color nm-color-red" data-color="red">https://a.b/c_[d]</span></p>');
});
test('typed character codes stay the characters that were typed',()=>{
 for(const code of ['&lt;','&copy;','&#35;','&amp;','&#x41;'])assert.equal(shown(toMarkdown('<p>use '+code.replace('&','&amp;')+' here</p>')),'use '+code+' here');
 kept('<p>AT&amp;T and a &amp; b</p>','AT&T and a & b');
});
test('typed signs never become formatting',()=>{
 for(const typed of ['==not a highlight==','a^[not a note]','![not a picture]','[red]{color=red}','[^1] and [x]','<u>not underlined</u>','<br>','<!-- c -->','~~struck~~','~one~','\\newpage','# no heading','- no list','+ no list','1. no list','2) no list','> no quote','---','===','```','~~~','| a | b |','[r]: http://x.y','- [ ] no task','a_b_c and 2*3*4','{width=3}','`code`','*','C:\\dir\\_x','$5 & <b']){
  const html='<p>'+typed.replace(/&/g,'&amp;').replace(/</g,'&lt;')+'</p>',text=kept(html);
  assert.equal(shown(text),typed);
  kept('<ul><li>'+typed.replace(/&/g,'&amp;').replace(/</g,'&lt;')+'</li></ul>');
 }
 kept('<p>Title</p><p>===</p>');kept('<p>one<br>- two<br># three<br>===</p>');
});
test('an empty sub-item leaves the item above it as it is',()=>{
 for(const inner of ['<li><br></li>','<li></li>']){
  const text=kept('<ul><li>Parent<ul>'+inner+'</ul></li><li>Next</li></ul>');
  assert.ok(!dom(read(text)).querySelector('h1,h2'),text);
 }
 kept('<ol><li>Parent<ol><li><br></li></ol></li></ol>');kept('<ul><li>Parent<ul><li>one</li><li><br></li></ul></li></ul>');
 kept('<ul><li>Parent<ul><li>one<ul><li><br></li></ul></li></ul></li></ul>');
});
test('an empty checklist item is still a checkbox after reopening, at any depth',()=>{
 const box='<li class="task-item"><input type="checkbox"> <br></li>',done='<li class="task-item"><input type="checkbox" checked> <br></li>';
 for(const html of ['<ul>'+box+'</ul>','<ul>'+done+'</ul>','<ul><li class="task-item"><input type="checkbox"> one</li>'+box+'</ul>','<ul><li class="task-item"><input type="checkbox"> one<ul>'+box+done+'</ul></li></ul>','<ul><li>one<ul>'+box+'</ul></li></ul>','<ol>'+box+'</ol>']){
  const text=kept(html),boxes=dom(read(text)).querySelectorAll('li.task-item > input[type=checkbox], li.task-item > p > input[type=checkbox]');
  assert.equal(boxes.length,dom(html).querySelectorAll('input').length,text);
 }
 // A comment line defines x; the boxes stay boxes.
 for(const item of ['[x] done','[x] <br>','[x]','[X] **b**'])assert.ok(dom(read('- '+item+'\n\n[x]: # (comment)')).querySelector('li.task-item > input[checked]'),item);
 assert.ok(dom(read('- [x][x] a\n- a [x]\n\n[x]: https://x.y')).querySelectorAll('a').length===2);
 // As 3.3.0 saved it.
 for(const text of ['- [ ] \n- [x] ','- a\n    - [ ] '])assert.ok(dom(read(text)).querySelector('li.task-item > input'),text);
});
test('footnotes written as [^1] keep their text through an edit',()=>{
 const text='Text[^1] and more[^note].\n\n[^1]: The *note* text.\n\n[^note]: Other\n    second line\n\n    second paragraph';
 const after=toMarkdown(read(text).replace('Text','Edited text'));
 assert.equal(after,text.replace('Text','Edited text'));
 untouched('A[^1] and again[^1].\n\n[^1]: once');untouched('No reference here.\n\n[^2]: unused note');
 // The reference may be deleted while its text stays.
 const html=dom(read('A[^1] b.\n\n[^1]: note'));html.querySelector('sup').parentNode.removeChild(html.querySelector('sup'));assert.match(toMarkdown(html.innerHTML),/\[\^1\]: note/);
});
test('link definitions and comment lines stay in the note',()=>{
 for(const text of ['See [it][r].\n\n[r]: https://x.y/a_b "T"','Text.\n\n[unused]: https://x.y','[x]: # (a comment)\n\nText.','- a\n- b\n\n[x]: # (comment)\n\nText.','> quote\n>\n> [q]: https://x.y'])for(const line of text.split('\n').filter(l=>/^(?:> )?\[\w+\]:/.test(l)))assert.ok(toMarkdown(read(text)).includes(line),text+'\n->\n'+toMarkdown(read(text)));
 untouched('Text.\n\n[x]: # (a comment)\n\nMore.');
});
test('pictures that cannot be shown keep their address, title and attributes',()=>{
 for(const text of ['![A cat](https://example.com/cat_1.png)','![A cat](https://example.com/cat.png "The title")','![gone](img/no_such.png)','![up](../pictures/a.png)','![](missing.png)','before ![x](https://a.b/c.png) after'])untouched(text);
 assert.equal(toMarkdown(read('![two words](<img/a b.png>)')),'![two words](img/a%20b.png)');
 // The width is kept beside the page under the picture's address, so it comes back with it.
 const saved='Text\n\n![w](https://a.b/c_1.png){width=320}\n\n![up](../a.png){width=90}',parsed=metadata.parse(saved),out=toMarkdown(render(parsed.text,{},parsed.meta).replace('Text','Edited'));
 assert.equal(metadata.serialize(out,parsed.meta).text,saved.replace('Text','Edited'));
});
test('formatting that ends or starts in punctuation is read back as formatting',()=>{
 for(const html of ['<strong>Note:</strong>text','<strong>Note:</strong> text','text<strong>(b)</strong>text','<em>Note:</em>text','<em>"quoted"</em>s','a<strong>.b</strong>','<strong>注意：</strong>これは','これは<strong>「引用」</strong>です','これは<em>「引用」</em>です','<del>gone.</del>text','a<del>(b)</del>c','<strong><em>both:</em></strong>x','<em>a<strong>b:</strong></em>c','<strong>a:</strong><em>b</em>c','<strong>a</strong><em>b</em>','<strong>end.</strong>😀','<strong>Note: </strong>text','<strong> x</strong>y','<strong>C#</strong>4','<strong>a*b</strong>c','<strong>a:</strong><code>b</code>','<mark><strong>a:</strong>b</mark>','<u><strong>a:</strong>b</u>'])for(const wrap of [x=>'<p>'+x+'</p>',x=>'<ul><li>'+x+'</li></ul>',x=>'<h2>'+x+'</h2>'])kept(wrap(html));
 assert.equal(toMarkdown('<p><strong>Note:</strong> text</p>'),'**Note:** text');
 // Plain cases are written as before.
 assert.equal(toMarkdown('<p>a <strong>b</strong> <em>c</em> d</p>'),'a **b** *c* d');
});
test('a code block keeps fences inside it, an empty body and the words after its language',()=>{
 for(const body of ['```\ninside\n```','  ```\n  x','> ```','````\n~~~','- ```js\n  x'])kept('<pre><code>'+body.replace(/>/g,'&gt;')+'\n</code></pre>');
 kept('<ul><li>a<pre><code>```\nx\n</code></pre></li></ul>');
 assert.equal(shape(read(toMarkdown('<p>a</p><pre><code class="language-js"></code></pre><p>b</p>'))),shape('<p>a</p><pre><code class="language-js"></code></pre><p>b</p>'));
 untouched('a\n\n```\n```\n\nb');untouched('```js title="my file.js" {1,3}\nx\n```');
 // A language chosen in the editor replaces the first word only.
 assert.match(toMarkdown(read('```js title="a"\nx\n```').replace('language-js','language-python')),/^```python title="a"\n/);
});
test('table columns keep their alignment',()=>{
 untouched('| a | b | c | d |\n| :--- | ---: | :---: | --- |\n| 1 | 2 | 3 | 4 |');
});
test('a highlight or inline code over several lines or blocks is saved as one mark for each',()=>{
 assert.equal(toMarkdown('<p><mark>one<br>two</mark></p>'),'==one==  \n==two==');
 assert.equal(toMarkdown('<p><code>one<br>two</code></p>'),'`one`  \n`two`');
 assert.equal(toMarkdown('<mark><p>one</p><p>two</p></mark>'),'==one==\n\n==two==');
 assert.equal(toMarkdown('<mark><h2>one</h2><ul><li>two</li><li>three</li></ul></mark>'),'## ==one==\n\n-   ==two==\n-   ==three==');
 assert.equal(toMarkdown('<ul><li><mark>a<br>b</mark></li></ul>'),'-   ==a==  \n    ==b==');
 assert.equal(toMarkdown('<p><mark>one<mark>two</mark></mark></p>'),'==onetwo==');
 for(const html of ['<mark><p>one</p><p>two</p></mark>','<code><p>one</p><p>two</p></code>','<mark><p>a<br>b</p><blockquote><p>c</p></blockquote></mark>'])assert.doesNotMatch(dom(read(toMarkdown(html))).textContent,/==|`/);
});
test('neighbouring lists stay two lists with their own numbers',()=>{
 const two=html=>{const text=kept(html);assert.equal(dom(read(text)).querySelectorAll('ul,ol').length,dom(html).querySelectorAll('ul,ol').length,text);};
 two('<ul><li>a</li></ul><ul><li>b</li></ul>');two('<ol><li>a</li><li>b</li></ol><ol><li>c</li></ol>');two('<ol><li>a</li></ol><ol start="5"><li>c</li></ol><ol><li>d</li></ol>');
 untouched('-   a\n\n+   b');
});
test('a callout starts with whatever its first block is',()=>{
 const callout=inner=>'<blockquote class="note-callout note-callout-tip" data-callout="TIP"><span class="notemind-callout-label" aria-hidden="true">Tip</span>'+inner+'</blockquote>';
 for(const inner of ['<blockquote><p>quoted</p></blockquote>','<pre><code>x\n</code></pre>','<ul><li>a</li></ul>','<h2>h</h2>','<p>plain</p>','<p>one</p><p>two</p>'])kept(callout(inner));
 kept('<blockquote>'+callout('<p>x</p>')+'</blockquote>');
 assert.equal(toMarkdown(callout('<p>plain</p>')),'> [!TIP]\n> plain');
});
test('a line written as <br> stays, and an empty line of the editor is white space as before',()=>{
 untouched('a\n\n<br>\n\nb');untouched('> <br>\n> \n> x');
 assert.equal(toMarkdown('<p>a</p><p><br></p><p>b</p>'),'a\n\n  \n\nb');
});
