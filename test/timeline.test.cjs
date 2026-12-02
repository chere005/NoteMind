const test=require('node:test'),assert=require('node:assert/strict');
const T=require('../src/timeline.cjs'),G=require('../src/graphic-blocks.cjs'),renderer=require('../src/document-renderer.cjs');
const NOW=new Date(2025,10,1,12,0);
const SPEC='title: NoteMind\nlayout: vertical        # vertical (default) | horizontal\nscale: even             # even (default) | time\ntoday: true             # optional marker\n- 2025-03: First sketch\n- 2025-09-14: Launch\n  note: Shipped 1.0\n  color: green\n- 2026-01 .. 2026-03: Beta\n';
const texts=svg=>[...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m=>m[1]);

test('parser reads every header key, entry key, date form and range',()=>{
 const m=T.parse(SPEC+'- 2025-09-14 10:30: Meeting\n  icon: ★\n  color: #22aa55\n- 2024: Year\n');
 assert.equal(m.title,'NoteMind');assert.equal(m.layout,'vertical');assert.equal(m.scale,'even');assert.equal(m.today,true);assert.deepEqual(m.problems,[]);
 assert.deepEqual(m.entries.map(e=>e.date),['2025-03','2025-09-14','2026-01 .. 2026-03','2025-09-14 10:30','2024']);
 assert.equal(m.entries[1].note,'Shipped 1.0');assert.equal(m.entries[1].color,'green');assert.equal(m.entries[3].icon,'★');assert.equal(m.entries[3].color,'#22aa55');
 assert.deepEqual(T.parseWhen('2026-01 .. 2026-03').end&&{a:T.parseWhen('2026-01 .. 2026-03').start.precision,b:T.parseWhen('2026-01 .. 2026-03').end.precision},{a:'month',b:'month'});
 assert.equal(T.parseDate('2025-09-14 10:30').precision,'minute');assert.equal(T.parseDate('2025-09-14T10:30').hour,10);
 const h=T.parse('layout: horizontal\nscale: time\ntoday: no\n');assert.equal(h.layout,'horizontal');assert.equal(h.scale,'time');assert.equal(h.today,false);
 assert.equal(T.whenLabel(T.parseWhen('2026-01 .. 2026-03')),'Jan – Mar 2026');assert.equal(T.whenLabel(T.parseWhen('2025-09-14')),'14 Sep 2025');
});

test('comments start only after whitespace and before a space; \\# is literal',()=>{
 assert.equal(T.stripComment('title: C# basics # trailing'),'title: C# basics');
 assert.equal(T.stripComment('  color: #22aa55'),'  color: #22aa55');
 assert.equal(T.stripComment('# a whole comment line'),'');
 assert.equal(T.stripComment('title: Issue \\# 5'),'title: Issue # 5');
 const m=T.parse('# heading comment\ntitle: Issue \\# 5\n- 2025: A # note\n');assert.equal(m.title,'Issue # 5');assert.equal(m.entries[0].title,'A');
});

test('bad input degrades gracefully and never throws',()=>{
 for(const input of [undefined,null,'',':::','- \n-\n- :','title:','\u0000\u0001',  '- 2025-13: Bad month\n- 2025-02-30: Bad day\n- 2025-01-01 25:00: Bad hour\n- someday: Later\nstray line\n  indented without entry\n- 2025 .. nope: Broken range']){
  const m=T.parse(input);const {svg}=T.render(m,{now:NOW});assert.match(svg,/^<svg [^>]*>[\s\S]*<\/svg>$/);
 }
 const m=T.parse('- 2025-13: Bad month\n- someday: Later\nstray line\n- 2024: Good\n');
 assert.equal(m.entries.length,3);assert.equal(m.problems.length,3);assert.equal(T.sortEntries(m.entries)[0].title,'Good');
 assert.ok(texts(T.render(m,{now:NOW}).svg).includes('someday'),'an undated entry still shows its raw date');
 assert.equal(T.validDate('2025-02-29'),false);assert.equal(T.validDate('2024-02-29'),true);assert.equal(T.validDate('2025-03 .. 2025-01'),true);
});

test('serializer round trip keeps values and unknown keys, and sorts by date',()=>{
 const source='title: Plan \\# with \\# hashes # a comment\nlayout: horizontal\nscale: time\ntoday: true\nowner: Ada\n- 2026-01 .. 2026-03: Beta\n  note: Testers\n  color: orange\n  status: done\n- 2025-03: First\n  icon: ★\n';
 const m=T.parse(source),text=T.serialize(m);
 assert.equal(text,'title: Plan \\# with \\# hashes\nlayout: horizontal\nscale: time\ntoday: true\nowner: Ada\n- 2025-03: First\n  icon: ★\n- 2026-01 .. 2026-03: Beta\n  note: Testers\n  color: orange\n  status: done\n');
 assert.deepEqual(T.parse(text),{...T.parse(text),title:'Plan # with # hashes'});
 assert.equal(T.serialize(T.parse(text)),text);
 assert.equal(T.serialize(T.parse('- 2025: Same\n- 2025: Order\n')),'- 2025: Same\n- 2025: Order\n','ties keep the typed order');
});

test('SVG escapes every piece of user text',()=>{
 const evil='<script>alert("x")</script> & \'q\' "dq" ]]> <!--';
 const m={title:evil,layout:'vertical',scale:'even',today:false,extra:[],entries:[{date:'2025',title:evil,note:evil,color:'"><script>',icon:'<',extra:[]},{date:'<b>bad</b>',title:'x',note:'',color:'',icon:'',extra:[]}]};
 for(const layout of ['vertical','horizontal']){
  const {svg}=T.render({...m,layout},{now:NOW});
  assert.doesNotMatch(svg,/<script|<b>|<!--|alert\("x"\)|]]>/);assert.match(svg,/&lt;script&gt;/);assert.doesNotMatch(svg,/fill="&quot;/);
  // Only the elements the renderer writes appear in the markup.
  for(const tag of svg.match(/<\/?([a-z]+)/g))assert.ok(['<svg','</svg','<title','</title','<desc','</desc','<style','</style','<line','<rect','<circle','<text','</text','<g','</g'].includes(tag),tag);
 }
 assert.equal(T.esc('a\u0001b<'),'ab&lt;');
});

test('standalone SVG: transparent, viewBox, system fonts, both colour schemes, no external references',()=>{
 const {svg,width,height}=T.render(T.parse(SPEC),{now:NOW});
 assert.equal(width,640);assert.match(svg,new RegExp('viewBox="0 0 '+width+' '+height+'"'));assert.match(svg,/xmlns="http:\/\/www.w3.org\/2000\/svg"/);
 assert.match(svg,/@media \(prefers-color-scheme: dark\)/);assert.match(svg,/-apple-system/);assert.doesNotMatch(svg,/href|url\(|@import|<image|background/);
 assert.match(svg,/stroke-dasharray/,'today marker is dashed');assert.match(svg,/<rect [^>]*rx="5"/,'ranges are bars');
 assert.doesNotMatch(T.render(T.parse(SPEC),{theme:'light'}).svg,/prefers-color-scheme/);
 const file=G.svgFile('timeline',SPEC,{now:NOW});assert.match(file,/^<\?xml version="1.0" encoding="UTF-8"\?>\n<svg /);
});

test('long titles wrap vertically and ellipsize horizontally with the full text in a title',()=>{
 const long='An entry with a very long title that keeps going and going so that it must wrap or ellipsize properly every time';
 const v=T.render(T.parse('- 2025: '+long+'\n'),{now:NOW});const lines=texts(v.svg).filter(t=>long.includes(t)&&t.length>3);
 assert.ok(lines.length>=2,'vertical wraps');assert.equal(lines.join(' '),long);
 for(const t of lines)assert.ok(T.textWidth(t,15,true)<=640-24-180+0.5,t);
 const h=T.render(T.parse('layout: horizontal\n- 2025: '+long+'\n- 2026: '+long+'\n- 2027: '+long+'\n'),{now:NOW});
 assert.ok(texts(h.svg).some(t=>t.endsWith('…')),'horizontal ellipsizes');assert.ok(h.svg.includes('<title>2025: '+long+'</title>'),'full text kept in a title');
 assert.equal(T.wrap('supercalifragilisticexpialidocious',60,13,false).every(line=>T.textWidth(line,13)<=60),true);
});

test('zero, one and many entries; unsorted dates sort; both scales and layouts',()=>{
 const empty=T.render(T.parse('title: Nothing\n'),{now:NOW});assert.ok(texts(empty.svg).includes('No entries yet'));
 const one=T.render(T.parse('- 2025-05: Only\n'),{now:NOW});assert.equal((one.svg.match(/<circle/g)||[]).length,1);
 const many=Array.from({length:20},(_,i)=>'- '+(2040-i)+': E'+(2040-i)).join('\n');
 for(const head of ['','layout: horizontal\n','scale: time\n','layout: horizontal\nscale: time\ntoday: true\n']){
  const {svg,width,height}=T.render(T.parse(head+many),{now:NOW}),order=texts(svg).filter(t=>/^E\d+$/.test(t));
  assert.deepEqual(order,[...order].sort(),head);assert.equal(order.length,20);assert.ok(width>0&&height>0&&height<20000);
 }
});

test('Markdown round trip: toMarkdown(render(block)) is the block, also among other content',()=>{
 for(const block of ['```timeline\n'+SPEC+'```','```timeline\n```','````timeline\ntitle: Fence\n- 2025: ``` inside\n````','~~~timeline\n- 2025: Tilde\n~~~']){
  const html=renderer.render(block);
  assert.match(html,/class="notemind-graphic"[^>]*contenteditable="false"/);assert.doesNotMatch(html,/<pre/);
  assert.equal(renderer.toMarkdown(html),block);
  const doc='Before\n\n'+block+'\n\n**Bold** text\n\nAfter';assert.equal(renderer.toMarkdown(renderer.render(doc)),doc);
 }
 assert.match(renderer.render('```js\nx\n```'),/<pre/,'ordinary fences stay code');
 const wide=renderer.render('```timeline\nlayout: horizontal\n'+Array.from({length:12},(_,i)=>'- '+(2000+i)+': E').join('\n')+'\n```');assert.match(wide,/data-wide=""/);
});

test('a second kind plugs into the same registry',()=>{
 const kind={name:'countdown-test',label:'Countdown',describe:()=>'Countdown',parse:text=>({text}),serialize:m=>m.text,render:()=>({svg:'<svg xmlns="http://www.w3.org/2000/svg"></svg>',width:10,height:10}),css:()=>'',sample:()=>({text:''})};
 G.register(kind);try{const block='```countdown-test\nto: 2030\n```';assert.equal(renderer.toMarkdown(renderer.render(block)),block);assert.match(renderer.render(block),/data-graphic="countdown-test"/);}finally{delete G.kinds['countdown-test'];}
});

test('Word export sees each graphic as a light-theme SVG picture and keeps other text',()=>{
 const doc={text:'Intro\n\n```timeline\n'+SPEC+'```\n\n> ```timeline\n> - 2025: Quoted\n> ```\n\n```js\nkeep()\n```\n',assets:{'assets/notemind-timeline-1.svg':'x'}};
 const out=G.graphicsAsImages(renderer.md,doc,{scale:2});
 assert.equal(doc.text.includes('```timeline'),true,'input untouched');
 assert.doesNotMatch(out.text,/```timeline/);assert.match(out.text,/!\[Timeline: NoteMind\]\(assets\/notemind-timeline-\d+\.svg\)/);assert.match(out.text,/> !\[Timeline\]\(assets\/notemind-timeline-\d+\.svg\)/);assert.match(out.text,/```js\nkeep\(\)\n```/);
 const names=Object.keys(out.assets).filter(n=>n!=='assets/notemind-timeline-1.svg');assert.equal(names.length,2);assert.equal(out.assets['assets/notemind-timeline-1.svg'],'x');
 const svg=Buffer.from(out.assets[names[0]],'base64').toString();assert.doesNotMatch(svg,/prefers-color-scheme/);assert.match(svg,/width="1280"/);
 assert.equal(G.graphicsAsImages(renderer.md,{text:'plain',assets:{}}).text,'plain');
});

test('PDF print HTML draws the graphic in the light theme',()=>{
 const html=require('../src/documents.cjs').printHtml({text:'```timeline\n'+SPEC+'```\n',assets:{},meta:{}});
 assert.match(html,/<svg [^>]*class="nmtl"/);assert.doesNotMatch(html,/prefers-color-scheme: dark/);assert.match(html,/\.notemind-graphic svg\{/);
});

test('sample has two rows, a month ago and today',()=>{
 const s=T.sample(new Date(2026,0,31));assert.deepEqual(s.entries.map(e=>e.date),['2025-12-31','2026-01-31']);
 const m=T.sample(new Date(2026,2,31));assert.equal(m.entries[0].date,'2026-02-28');
});
