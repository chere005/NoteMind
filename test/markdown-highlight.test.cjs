// The source view's Markdown colouring (src/shared/markdown-highlight.js): every character kept, the rendered page's roles, and an
// edit that redraws only its lines yet always matches drawing the whole text again.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const H=require('../src/shared/markdown-highlight.js'),{timed}=require('./helpers/timed.cjs');

const plain=html=>html.split('</span><span class="mh-l">').join('\n').replace(/<[^>]+>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
const lines=html=>html.split(/(?=<span class="mh-l">)/);
const draw=(text,options)=>H.create(text,options).html;
const SAMPLE=['---','tags: [plans]','---','# Title with `code`','## Second','### Third','#### Fourth','Setext one','===','Setext two','---',
 '','Some **bold**, *em*, ~~gone~~, ==marked==, <u>under</u> and [red]{color=red} text with a [link](https://example.invalid/a "t"){title="x"}.',
 '![Drawing](img/a.svg){.drawing ink=0b1c2d3e-0000-4000-8000-000000000000}','> [!NOTE] Callout','> quoted','- [ ] task','- [x] done','1. first',
 '| a | b |','|---|:-:|','| `x` | y\\|z |','','```python','# not a heading','print("<b>")','```','~~~','**not bold**','~~~','\\newpage','snake_case_name, 2*3*4 and no_ne_',
 'Auto <https://example.invalid> and https://example.invalid/path.','Footnote[^1] and ^[inline]','<!-- note -->','& < > "'].join('\n');

test('drawing keeps every character, one line span per line',()=>{
 const html=draw(SAMPLE,{extensions:true});
 assert.equal(plain(html),SAMPLE);
 assert.equal(lines(html).length,SAMPLE.split('\n').length);
 for(const text of ['','\n','a\n','\n\n#',SAMPLE+'\n'])assert.equal(plain(draw(text,{extensions:true})),text);
});

test('headings, links, code, quotes and lists get the rendered page roles',()=>{
 const html=lines(draw(SAMPLE,{extensions:true}));
 const at=prefix=>html[SAMPLE.split('\n').findIndex(line=>line.startsWith(prefix))];
 assert.match(at('# Title'),/class="mh-h1"><span class="mh-mark">#<\/span>/);
 assert.match(at('# Title'),/mh-code">`code`/);
 assert.match(at('## Second'),/mh-h2/);
 assert.match(at('### Third'),/mh-h3/);
 assert.match(at('#### Fourth'),/mh-h3/);
 assert.match(at('Setext one'),/mh-h1/);assert.match(at('==='),/mh-h1/);
 assert.match(at('Setext two'),/mh-h2/);
 assert.match(at('Some'),/mh-link">link</);assert.match(at('Some'),/mh-url">https:\/\/example\.invalid\/a "t"</);
 assert.match(at('Some'),/mh-strong">bold</);assert.match(at('Some'),/mh-em">em</);assert.match(at('Some'),/mh-strike">gone</);
 assert.match(at('Some'),/mh-highlight">marked</);assert.match(at('Some'),/mh-color-red">red</);assert.match(at('Some'),/mh-meta">&lt;u&gt;</);
 assert.match(at('![Drawing]'),/mh-alt">Drawing</);assert.match(at('![Drawing]'),/mh-meta">\{\.drawing/);
 assert.match(at('> [!NOTE]'),/mh-quote">&gt; <\/span><span class="mh-callout">\[!NOTE\]/);
 assert.match(at('- [ ] task'),/mh-list">-<\/span> <span class="mh-task">\[ \]/);
 assert.match(at('1. first'),/mh-list">1\.</);
 assert.match(at('|---|'),/^<span class="mh-l"><span class="mh-mark">\|---\|:-:\|/);
 assert.match(at('```python'),/mh-fence">```<\/span><span class="mh-info">python/);
 assert.match(at('# not a heading'),/mh-code-block"># not a heading/);
 assert.doesNotMatch(at('# not a heading'),/mh-h1/);
 assert.match(at('**not bold**'),/mh-code-block/);
 assert.match(at('---'),/mh-meta/);assert.match(at('tags:'),/mh-meta/);
 assert.match(at('snake_case'),/^<span class="mh-l">snake_case_name, 2<span class="mh-mark">\*<\/span><span class="mh-em">3<\/span>/);
 assert.match(at('snake_case'),/ and no_ne_<\/span>$/);
 assert.match(at('Auto'),/mh-link">&lt;https:\/\/example\.invalid&gt;/);assert.match(at('Auto'),/mh-link">https:\/\/example\.invalid\/path<\/span>\./);
 assert.match(at('Footnote'),/mh-link">\[\^1\]/);
 assert.match(at('& <'),/^<span class="mh-l">&amp; &lt; &gt; "<\/span>$/);
});

test('Markdown files get no NoteMind extension colours',()=>{
 const html=draw(SAMPLE,{extensions:false});
 assert.equal(plain(html),SAMPLE);
 assert.doesNotMatch(html,/mh-highlight|mh-color-/);
 assert.doesNotMatch(html,/mh-meta">\\newpage/);
});

test('a dash rule, a lone front matter fence and an unclosed fence',()=>{
 assert.match(draw('Text\n\n---\n'),/mh-rule">---/);
 assert.doesNotMatch(draw('---\nnot: front? no, a paragraph\n'),/^<span class="mh-l"><span class="mh-h2"/);
 assert.match(lines(draw('---\nplain words\n'))[0],/mh-rule|mh-mark/);
 const open=lines(draw('```\ncode\n# x'));
 assert.match(open[2],/mh-code-block"># x/);
});

// Random edits checked against a full redraw: the result, the block states and the redrawn span.
test('an edit redraws only its lines and always equals a full redraw',()=>{
 let seed=7;const random=n=>{seed=(seed*1103515245+12345)%2147483648;return seed%n;};
 const pieces=['\n','```','~~~','# ','---','\n===\n','**','`','[a](b)','> ','- ','x','yy ','\n\n','tags: a\n','---\n'];
 for(const options of [{extensions:true},{extensions:false}]){
  let text=SAMPLE;const {model,html}=H.create(text,options);let drawn=lines(html);
  for(let step=0;step<1500;step++){
   const at=random(text.length+1),cut=random(4)===0?random(Math.min(40,text.length-at)+1):0,insert=random(3)===0?'':pieces[random(pieces.length)];
   text=text.slice(0,at)+insert+text.slice(at+cut);
   // The caret hint is right, wrong or missing: the result must not depend on it.
   const hint=[at+insert.length,random(text.length+1),null][step%3];
   const change=H.update(model,text,options,hint),fresh=change.html?lines(change.html):[];
   drawn.splice(change.at,change.remove,...fresh);
   const whole=H.create(text,options);
   assert.deepEqual(drawn,lines(whole.html),'step '+step);
   assert.deepEqual(model.states,whole.model.states,'states at step '+step);
   assert.deepEqual(model.lines,whole.model.lines);
  }
 }
});

test('typing in a long note redraws a few lines, not the note',async t=>{
 const body=Array.from({length:20000},(_,i)=>i%50===0?'## Section '+i:i%7===0?'- item **'+i+'**':'Line '+i+' with [a link](https://example.invalid/'+i+') and `code`.').join('\n');
 const middle=Math.floor(body.length/2),type=()=>{
  const {model}=H.create(body,{extensions:true});let text=body,worst=0,redrawn=0;
  for(let i=0;i<200;i++){
   text=text.slice(0,middle+i)+'x'+text.slice(middle+i);
   const started=process.hrtime.bigint(),change=H.update(model,text,{extensions:true},middle+i+1);
   worst=Math.max(worst,Number(process.hrtime.bigint()-started)/1e6);redrawn=Math.max(redrawn,change.remove);
  }
  return {model,text,worst,redrawn};
 };
 const {value:{model,text,redrawn},skip}=await timed(t.name,type,({worst})=>assert.ok(worst<8,'slowest keystroke update '+worst.toFixed(2)+' ms'));
 assert.ok(redrawn<=3,'lines redrawn per key: '+redrawn);
 // Opening a fence redraws to the end once; closing it again stops at the next line whose state is unchanged.
 const opened=H.update(model,text.slice(0,middle)+'\n```\n'+text.slice(middle),{extensions:true});
 assert.ok(opened.remove>5000,'a new fence redraws to the end: '+opened.remove);
 if(skip)t.skip(skip);
});

test('a change larger than the limit is left to a fresh drawing, and the model is untouched',()=>{
 const body=Array.from({length:3000},(_,i)=>'Line '+i+' with `code`.').join('\n'),other=Array.from({length:3000},(_,i)=>'Other '+i+' **bold**.').join('\n');
 const {model}=H.create(body,{extensions:true}),before={text:model.text,lines:[...model.lines],states:[...model.states]};
 assert.equal(H.update(model,other,{extensions:true},0,20000),null,'another note of about the same length');
 assert.deepEqual({text:model.text,lines:model.lines,states:model.states},before);
 const typed=body.slice(0,100)+'x'+body.slice(100);
 const change=H.update(model,typed,{extensions:true},101,20000);
 assert.ok(change&&change.remove<=3,'a keystroke stays a patch');
 assert.equal(model.text,typed);
});
