// §4.18: an `output` fence right after a Python, C, C++ or Rust block is that block's last run.
const {test}=require('node:test'),assert=require('node:assert/strict'),d=require('../src/document/document-renderer.cjs');
const F='```';
const round=src=>d.toMarkdown(d.render(src,{}));
test('an output fence after a runnable block is its output and writes back byte for byte',()=>{
 for(const src of [`${F}python\nprint(1)\n${F}\n\n${F}output\n1\n${F}`,`${F}rust\nfn main(){}\n${F}\n\n${F}output exit=101\npanicked ${F} here\n${F}`,`${F}cpp\nint main(){}\n${F}\n\n${F}output\n${F}`]){
  const html=d.render(src,{});assert.match(html,/data-code-output=""/);assert.equal((html.match(/<pre/g)||[]).length,2,'one block, its output inside it');assert.equal(round(src),src);
 }
 assert.match(d.render(`${F}c\nx\n${F}\n\n${F}output exit=3\nboom\n${F}`,{}),/data-state="failed" data-exit="3"[^]*Exit 3/);
});
test('anything else stays an ordinary output code block',()=>{
 for(const src of [`${F}json\n{}\n${F}\n\n${F}output\nx\n${F}`,`Para.\n\n${F}output\nx\n${F}`,`${F}python\nx\n${F}\n\n${F}output\na\n${F}\n\n${F}output\nb\n${F}`]){
  const html=d.render(src,{});assert.match(html,/class="language-output"/,src);assert.equal(round(src),src);
 }
});
test('Markdown mode reads no output fence and writes none',()=>{
 const src=`${F}python\nprint(1)\n${F}\n\n${F}output\n1\n${F}`;
 assert.doesNotMatch(d.render(src,{},{},undefined,undefined,{markdownMode:true}),/data-code-output/);
 assert.doesNotMatch(d.render(`${F}python\nx\n${F}\n\n${F}output extra\nx\n${F}`,{}),/data-code-output/,'other words after output: an ordinary block');
});
