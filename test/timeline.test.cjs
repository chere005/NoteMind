const test=require('node:test'),assert=require('node:assert/strict');
const T=require('../src/shared/timeline.cjs'),G=require('../src/shared/graphic-blocks.cjs'),renderer=require('../src/document/document-renderer.cjs'),{timed}=require('./helpers/timed.cjs');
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
 assert.equal(text,'title: Plan \\# with \\# hashes # a comment\nlayout: horizontal\nscale: time\ntoday: true\nowner: Ada\n- 2025-03: First\n  icon: ★\n- 2026-01 .. 2026-03: Beta\n  note: Testers\n  color: orange\n  status: done\n');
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
 assert.ok(width>=T.minWidth(T.parse(SPEC))&&width<640,'a vertical timeline with short lines hugs them: '+width);assert.match(svg,new RegExp('viewBox="0 0 '+width+' '+height+'"'));assert.match(svg,/xmlns="http:\/\/www.w3.org\/2000\/svg"/);
 assert.match(svg,/@media \(prefers-color-scheme: dark\)/);assert.match(svg,/-apple-system/);assert.doesNotMatch(svg,/href|url\(|@import|<image|background/);
 assert.match(svg,/stroke-dasharray/,'today marker is dashed');assert.match(svg,/<rect [^>]*rx="5"/,'ranges are bars');
 assert.doesNotMatch(T.render(T.parse(SPEC),{theme:'light'}).svg,/prefers-color-scheme/);
 const file=G.svgFile('timeline',SPEC,{now:NOW});assert.match(file,/^<\?xml version="1.0" encoding="UTF-8"\?>\n<svg /);
});

test('long titles wrap vertically and ellipsize horizontally with the full text in a title',()=>{
 const long='An entry with a very long title that keeps going and going so that it must wrap or ellipsize properly every time';
 const v=T.render(T.parse('- 2025: '+long+'\n'),{now:NOW});const lines=texts(v.svg).filter(t=>long.includes(t)&&t.length>3);
 assert.ok(lines.length>=2,'vertical wraps');assert.equal(lines.join(' '),long);
 assert.equal(v.width,640,'a long title keeps the natural reading width');const textX=+v.svg.match(/<text x="([\d.]+)"[^>]*font-size="15"/)[1];
 for(const t of lines)assert.ok(T.textWidth(t,15,true)<=640-24-textX+0.5,t);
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
 const svg=names.map(n=>Buffer.from(out.assets[n],'base64').toString()).find(s=>s.includes('aria-label="Timeline: NoteMind"'));assert.doesNotMatch(svg,/prefers-color-scheme/);assert.equal(Number(svg.match(/<svg [^>]*? width="([^"]*)"/)[1]),2*T.render(T.parse(SPEC),{now:NOW}).width,'twice the pixels');
 assert.equal(G.graphicsAsImages(renderer.md,{text:'plain',assets:{}}).text,'plain');
});

test('PDF print HTML draws the graphic in the light theme',()=>{
 const html=require('../src/main/documents.cjs').printHtml({text:'```timeline\n'+SPEC+'```\n',assets:{},meta:{}});
 assert.match(html,/<svg [^>]*class="nmtl"/);assert.doesNotMatch(html,/prefers-color-scheme: dark/);assert.match(html,/\.notemind-graphic svg\{/);
});

test('sample has two rows, a month ago and today',()=>{
 const s=T.sample(new Date(2026,0,31));assert.deepEqual(s.entries.map(e=>e.date),['2025-12-31','2026-01-31']);
 const m=T.sample(new Date(2026,2,31));assert.equal(m.entries[0].date,'2026-02-28');
});

test('a megabyte title or single-word entry renders quickly in both layouts',async t=>{
 const word='x'.repeat(1<<20),words='word '.repeat((1<<20)/5);
 const draw=()=>['vertical','horizontal'].flatMap(layout=>[['title of words','title: '+words+'\n- 2025: A\n'],['one-word title','title: '+word+'\n- 2025: A\n'],['one-word entry','- 2025: '+word+'\n'],['entry of words','- 2025: '+words+'\n  note: '+word+'\n']].map(([name,src])=>{
  const start=process.hrtime.bigint(),{svg}=T.render(T.parse('layout: '+layout+'\n'+src),{now:NOW}),ms=Number(process.hrtime.bigint()-start)/1e6;
  return {what:layout+' '+name,svg,ms};
 }));
 const {value,skip}=await timed(t.name,draw,drawn=>{for(const {what,ms} of drawn)assert.ok(ms<250,what+': '+ms.toFixed(0)+' ms');});
 for(const {what,svg} of value)assert.ok(texts(svg).some(s=>s.endsWith('…')),what+' is cut with an ellipsis');
 // Wrapping and ellipsis still fit their width and keep the text in order.
 for(const width of [40,60,200])for(const text of ['supercalifragilisticexpialidocious','a bb ccc dddd eeeee ffffff '.repeat(10)]){const lines=T.wrap(text,width,13,false,4);assert.ok(lines.length<=4);for(const line of lines)assert.ok(T.textWidth(line,13)<=width+0.01,line);}
 assert.equal(T.ellipsize('short',200,13),'short');assert.ok(T.textWidth(T.ellipsize('a long line that will not fit',60,13),13)<=60);
 if(skip)t.skip(skip);
});

test('every line of bad input survives a save: unread lines and comments are kept as written',()=>{
 const bad=['- \n-\n- :',':::','- 2025-13: Bad month\n- 2025-02-30: Bad day\n- 2025-01-01 25:00: Bad hour\n- someday: Later\nstray line\n  indented without entry\n- 2025 .. nope: Broken range','- 2025: A\ntitle: Late title\nstray words here\n- 2026: B\n','# heading comment\ntitle: X\n  # indented comment\n- 2025: A # trailing\n  # entry comment\n  note: n # why\n'];
 for(const input of bad){
  const once=T.serialize(T.parse(input));
  for(const word of input.match(/[A-Za-z0-9]+/g)||[])assert.ok(once.includes(word),JSON.stringify(input)+' lost '+word+' in '+JSON.stringify(once));
  assert.equal(T.serialize(T.parse(once)),once,'stable: '+JSON.stringify(input));
 }
 const m=T.parse('- 2025: A\ntitle: Late title\nstray words here\n- 2026: B\n');
 assert.deepEqual(T.ignored(m).map(p=>p.text),['title: Late title','stray words here']);
 assert.equal(T.serialize(m),'- 2025: A\ntitle: Late title\nstray words here\n- 2026: B\n');
 // The format's own example, comments and alignment included, comes back unchanged.
 assert.equal(T.serialize(T.parse(SPEC)),SPEC.replace('layout: vertical','layout: vertical').replace(/^- 2025-03/m,'- 2025-03'));
 assert.equal(T.unchanged(T.parse(SPEC),SPEC),true);assert.equal(T.unchanged({...T.parse(SPEC),title:'Other'},SPEC),false);
});

test('values with an escaped # survive repeated saves: titles, notes and unknown keys',()=>{
 const source='owner: Team \\# 5\n- 2025: Issue \\# 7\n  note: see \\# 8\n  status: blocked \\# see ticket\n';
 const once=T.serialize(T.parse(source)),twice=T.serialize(T.parse(once));
 assert.equal(once,source);assert.equal(twice,source);
 const m=T.parse(twice);assert.deepEqual(m.extra.map(e=>e.slice(0,2)),[['owner','Team # 5']]);assert.equal(m.entries[0].title,'Issue # 7');assert.equal(m.entries[0].note,'see # 8');assert.deepEqual(m.entries[0].extra.map(e=>e.slice(0,2)),[['status','blocked # see ticket']]);
});

test('an icon keeps its whole first character and the file keeps what was written',()=>{
 for(const icon of ['👨‍👩‍👧','👩‍💻','👍🏽','1️⃣','🇳🇿','★']){
  const m=T.parse('- 2025: A\n  icon: '+icon+'\n');assert.equal(T.firstGrapheme(m.entries[0].icon),icon);
  assert.ok(T.render(m,{now:NOW}).svg.includes('>'+icon+'</text>'),icon);assert.match(T.serialize(m),new RegExp('icon: '+icon+'\\n'));
 }
 assert.equal(T.firstGrapheme('★☆'),'★');assert.ok(T.render(T.parse('- 2025: A\n  icon: ★☆\n')).svg.includes('>★</text>'));assert.match(T.serialize(T.parse('- 2025: A\n  icon: ★☆\n')),/icon: ★☆/);
});

test('a range bar runs to the end of its last period, past an entry dated inside it',()=>{
 for(const layout of ['vertical','horizontal']){
  const {svg}=T.render(T.parse('layout: '+layout+'\nscale: time\n- 2026-01 .. 2026-03: Q1\n- 2026-03-31: Quarter end\n- 2026-06: Later\n'),{now:NOW});
  const bar=svg.match(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/),circles=[...svg.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)"/g)].map(m=>[+m[1],+m[2]]);
  const end=layout==='vertical'?+bar[2]+ +bar[4]-5:+bar[1]+ +bar[3]-5,marker=layout==='vertical'?circles[1][1]:circles[1][0],later=layout==='vertical'?circles[2][1]:circles[2][0];
  assert.ok(end>=marker&&end<later,layout+': bar ends at '+end+', Mar 31 marker at '+marker+', June at '+later);
 }
});

test('spec edge cases: dates, ranges, notes, colours, Today line and time scale',()=>{
 assert.equal(T.validDate('2025-01-01 25:00'),false);assert.equal(T.validDate('2025-01-01 23:60'),false);assert.equal(T.validDate('2025-01-01 23:59'),true);
 const swapped=T.parseWhen('2026-03 .. 2026-01');assert.equal(swapped.start.month,1);assert.equal(swapped.end.month,3);
 const m=T.parse('- 2025: A\n  first part\n  second part\n- 2026: B\n  colour: purple\n- 2027: C\n  color: #123abc\n');
 assert.equal(m.entries[0].note,'first part second part');assert.equal(m.entries[1].color,'purple');
 const {svg}=T.render(m,{now:NOW});assert.match(svg,/class="nmtl-purple" fill="#7048e8"/);assert.match(svg,/class="nmtl-edge" fill="#123abc" stroke=/,'hex marker has a scheme-aware outline');
 assert.match(svg,/@media \(prefers-color-scheme: dark\)\{[^}]*\}[\s\S]*\.nmtl \.nmtl-edge\{stroke:#e6e7ea\}/);
 const h=T.render(T.parse('layout: horizontal\ntoday: true\n- 2025: A\n- 2026: B\n'),{now:NOW}).svg;assert.match(h,/class="nmtl-today"[^>]*stroke-dasharray="5 4"/);
 const xs=layout=>[...T.render(T.parse('layout: horizontal\nscale: '+layout+'\n- 2020: A\n- 2021: B\n- 2030: C\n'),{now:NOW}).svg.matchAll(/<circle cx="([\d.]+)"/g)].map(m=>+m[1]);
 const [a,b,c]=xs('time');assert.ok(c-b>3*(b-a),'time scale spaces by date: '+[a,b,c]);const [d,e,f]=xs('even');assert.ok(Math.abs((f-e)-(e-d))<1,'even scale is even');
});

test('Markdown keeps the fence exactly, shows unread lines, and leaves an unclosed fence as code',()=>{
 for(const block of ['```timeline extra info\n- 2025: A\n```','```Timeline\n- 2025: A\n```']){assert.equal(renderer.toMarkdown(renderer.render(block)),block);assert.match(renderer.render(block),/class="notemind-graphic"/);}
 const html=renderer.render('```timeline\n- 2025: A\nstray words here\ntitle: Late\n```').replace(/ data-source="[^"]*"/,'');
 assert.match(html,/notemind-graphic-problems[^>]*>2 lines are not shown[^<]*<code>stray words here<\/code><code>title: Late<\/code>/);
 assert.doesNotMatch(renderer.render('```timeline\n- 2025: A\n```'),/notemind-graphic-problems/);
 const open='Text\n\n```timeline\n- 2025: A\n\nMore text after';
 assert.doesNotMatch(renderer.render(open),/notemind-graphic/);assert.match(renderer.render(open),/<pre><code class="language-timeline">[\s\S]*More text after/);
 assert.equal(G.graphicsAsImages(renderer.md,{text:open,assets:{}}).text,open,'Word leaves an unclosed fence as text');
 assert.match(renderer.render('> ```timeline\n> - 2025: A\n> ```'),/notemind-graphic/,'a closed fence in a quote is a graphic');
});

test('print and Word draw a wide horizontal timeline vertically so it stays readable',()=>{
 const wide='layout: horizontal\n'+Array.from({length:30},(_,i)=>'- '+(2000+i)+': Entry '+i).join('\n')+'\n';
 assert.ok(T.render(T.parse(wide),{now:NOW}).width>960,'wide in the app');const upright=T.render(T.parse(wide),{now:NOW,maxWidth:960}).width;assert.ok(upright<=640&&/class="nmtl"/.test(T.render(T.parse(wide),{now:NOW,maxWidth:960}).svg),'drawn vertically: '+upright);
 assert.equal(T.render(T.parse('layout: horizontal\n- 2025: A\n- 2026: B\n'),{now:NOW,maxWidth:960}).width,T.render(T.parse('layout: horizontal\n- 2025: A\n- 2026: B\n'),{now:NOW}).width,'a narrow one stays horizontal');
 const out=G.graphicsAsImages(renderer.md,{text:'```timeline\n'+wide+'```\n',assets:{}},{scale:2});assert.match(Buffer.from(Object.values(out.assets)[0],'base64').toString(),new RegExp('width="'+2*upright+'"'));
 assert.match(require('../src/main/documents.cjs').printHtml({text:'```timeline\n'+wide+'```\n',assets:{},meta:{}}),new RegExp('<svg [^>]*class="nmtl" width="'+upright+'"'));
});

test('graphic blocks are solid blocks for the caret gaps, like pictures',()=>{
 const {createWindow}=require('@mixmark-io/domino'),gaps=require('../src/renderer/notes-image-gaps.js'),w=createWindow('<div id=r>'+renderer.render('```timeline\n- 2025: A\n```')+'<p>Text</p></div>');
 const root=w.document.getElementById('r'),graphic=root.children[0],text=root.children[1];assert.equal(gaps.isImageBlock(graphic),true);assert.equal(gaps.isImageBlock(text),false);
});

// ---- width: N, the generic graphic-block display width ----
const attrs=svg=>{const at=svg.indexOf('<svg'),tag=svg.slice(at,svg.indexOf('>',at));return {width:Number(tag.match(/ width="([^"]*)"/)[1]),height:Number(tag.match(/ height="([^"]*)"/)[1]),viewBox:tag.match(/viewBox="([^"]*)"/)[1]};};
test('width: N is read from the header, clamped, and an invalid value is kept as unread text',()=>{
 assert.equal(G.widthOf(T,'width: 480\n- 2025: A\n'),480);
 assert.equal(G.widthOf(T,'title: X\nWidth: 480 # mine\n- 2025: A\n'),480,'any key case, with a comment');
 assert.equal(G.widthOf(T,'width: 12\n'),G.WIDTH_MIN);assert.equal(G.widthOf(T,'width: 99999\n'),G.WIDTH_MAX);assert.equal(G.widthOf(T,'width: 1234567890\n'),G.WIDTH_MAX);assert.equal(G.widthOf(T,'width: '+'9'.repeat(400)+'\n'),G.WIDTH_MAX,'any whole number clamps');assert.deepEqual(G.unread(T,'width: 1234567890\n- 2025: A\n'),[]);
 assert.equal(G.widthOf(T,'- 2025: A\nwidth: 480\n'),null,'only the header counts');
 assert.equal(G.widthOf(T,'- 2025: A\n  width: 480\n'),null,'an entry key is not the block width');
 assert.equal(G.widthOf(T,'- 2025: A\n'),null);
 for(const bad of ['abc','480px','12.5','-3',''])assert.equal(G.widthOf(T,'width: '+bad+'\n- 2025: A\n'),null,bad);
 const src='title: X\nwidth: wide # mine\n- 2025: A\n';
 assert.deepEqual(G.unread(T,src),['width: wide # mine']);
 assert.match(renderer.render('```timeline\n'+src+'```'),/1 line is not shown[\s\S]*width: wide/);
 assert.equal(renderer.toMarkdown(renderer.render('```timeline\n'+src+'```')),'```timeline\n'+src+'```','kept byte for byte');
 assert.equal(T.serialize(T.parse(src)),src,'a rewrite keeps it');
});

test('withWidth changes only the width line; serialize writes width after the header keys',()=>{
 const src='# top\ntitle: X   # t\nlayout: horizontal\nfoo: bar\n- 2025: A  # c\n  note: n\n';
 const set=G.withWidth(T,src,480);
 assert.equal(set,'# top\ntitle: X   # t\nlayout: horizontal\nwidth: 480\nfoo: bar\n- 2025: A  # c\n  note: n\n');
 assert.equal(G.withWidth(T,set,null),src,'removing gives back the source exactly');
 assert.equal(G.withWidth(T,'Width:12 # mine\n- 2025: A\n',700),'Width:700 # mine\n- 2025: A\n','a changed line keeps its spelling and comment');
 assert.equal(G.withWidth(T,'- 2025: A\n',5000),'width: 2400\n- 2025: A\n','clamped, first when there is no header key');
 assert.equal(G.withWidth(T,'',300),'width: 300\n');
 assert.equal(G.withWidth(T,'- 2025: A\n',null),'- 2025: A\n');
 assert.equal(G.withWidth(T,'width: abc\n- 2025: A\n',300),'width: 300\n- 2025: A\n','an invalid value is replaced when a width is set');
 const m=T.parse('foo: bar\nwidth: 480\ntoday: true\ntitle: T\n- 2025: A\n');
 assert.equal(T.serialize(m),'title: T\ntoday: true\nwidth: 480\nfoo: bar\n- 2025: A\n');
 assert.equal(T.serialize(T.parse(T.serialize(m))),T.serialize(m),'round trip is exact');
 assert.equal(T.unchanged(T.parse(set),set),true);
});

test('the saved width is the frame the timeline lays itself out in, text at its normal size',()=>{
 const body='layout: horizontal\n- 2025: A\n- 2026: B\n';
 for(const width of [200,320,700]){
  const sized=attrs(G.svgFile('timeline','width: '+width+'\n'+body));
  assert.equal(sized.width,width);assert.equal(sized.viewBox.split(' ')[2],String(width),'laid out at the width, not scaled: '+sized.viewBox);
  assert.deepEqual([...new Set([...G.svgFile('timeline','width: '+width+'\n'+body).matchAll(/font-size="(\d+)"/g)].map(m=>m[1]))].sort(),['12','14'],'text keeps its size');
 }
 const html=renderer.render('```timeline\nwidth: 320\n'+body+'```');
 assert.match(html,/class="notemind-graphic"[^>]*data-width="320"/);assert.doesNotMatch(html,/data-wide/);
 assert.equal(attrs(html).width,320);
 const wide='layout: horizontal\n'+Array.from({length:30},(_,i)=>'- '+(2000+i)+': Entry '+i).join('\n')+'\n';
 assert.match(renderer.render('```timeline\n'+wide+'```'),/data-wide/);
 assert.doesNotMatch(renderer.render('```timeline\nwidth: 2000\n'+wide+'```'),/data-wide/,'a sized block stays inside the editor');
 const block='Intro\n\n```timeline\nlayout: horizontal\nwidth: 900 # wide\n- 2025: A\n```\n\nAfter';
 assert.equal(renderer.toMarkdown(renderer.render(block)),block,'toMarkdown round trip');
 const kind={name:'box-test',label:'Box',describe:()=>'Box',parse:text=>({text}),serialize:m=>m.text,render:()=>({svg:'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"></svg>',width:100,height:50}),css:()=>'',sample:()=>({text:''})};
 G.register(kind);try{const s=attrs(G.svgFile('box-test','width: 400\n'));assert.deepEqual([s.width,s.height,s.viewBox],[400,200,'0 0 100 50'],'a kind that does not lay itself out is scaled');}finally{delete G.kinds['box-test'];}
});

test('PDF and Word use the saved width, capped to the page',()=>{
 const body='- 2025: A\n- 2026: B\n',docs=require('../src/main/documents.cjs');
 assert.match(docs.printHtml({text:'```timeline\nwidth: 400\n'+body+'```\n',assets:{},meta:{}}),/<svg [^>]*class="nmtl" width="400"/);
 assert.match(docs.printHtml({text:'```timeline\nwidth: 2000\n'+body+'```\n',assets:{},meta:{}}),/<svg [^>]*class="nmtl" width="960"/,'capped to the page');
 const word=text=>attrs(Buffer.from(Object.values(G.graphicsAsImages(renderer.md,{text,assets:{}},{scale:2}).assets)[0],'base64').toString());
 assert.equal(word('```timeline\nwidth: 400\n'+body+'```\n').width,800,'Word: the saved width at twice the pixels');
 assert.equal(word('```timeline\nwidth: 2000\n'+body+'```\n').width,1920,'Word: capped to the page');
 // A saved width wider than the page lays a horizontal timeline out at the page width; one that cannot fit the page
 // is drawn vertically at its natural width.
 const twelve='layout: horizontal\nwidth: 1500\n'+Array.from({length:12},(_,i)=>'- '+(2000+i)+': Entry '+i).join('\n')+'\n';
 const page=attrs(G.svgFile('timeline',twelve,{theme:'light',maxWidth:G.PAGE_WIDTH}));assert.deepEqual([page.width,page.viewBox.split(' ')[2]],[960,'960']);
 const wide='layout: horizontal\nwidth: 1000\n'+Array.from({length:30},(_,i)=>'- '+(2000+i)+': Entry '+i).join('\n')+'\n';
 const printed=attrs(G.svgFile('timeline',wide,{theme:'light',maxWidth:G.PAGE_WIDTH})),upright=T.render(T.parse(wide.replace('layout: horizontal','layout: vertical').replace(/width: \d+\n/,'')),{now:NOW}).width;
 assert.equal(printed.width,upright,'vertical at its natural width: '+printed.width);
});

// ---- Layout width: the natural size hugs the content, a given width relays out, nothing overlaps ----
const boxes=svg=>[...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-size="(\d+)"([^>]*)>([^<]*)<\/text>/g)].map(m=>{const size=+m[3],w=T.textWidth(m[5].replace(/&[a-z#0-9]+;/g,'x'),size,/font-weight/.test(m[4])),anchor=(m[4].match(/text-anchor="(\w+)"/)||[])[1]||'start',x=+m[1],left=anchor==='middle'?x-w/2:anchor==='end'?x-w:x;return {text:m[5],left,right:left+w,top:+m[2]-size,bottom:+m[2]+size*0.25};});
function assertNoOverlap(svg,width,label){
 const list=boxes(svg);
 for(const b of list)assert.ok(b.left>=-0.5&&b.right<=width+0.5,label+': '+b.text+' inside the frame '+[b.left,b.right,width]);
 for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){const a=list[i],b=list[j];if(a.text==='Today'||b.text==='Today')continue;assert.ok(a.right<=b.left+0.5||b.right<=a.left+0.5||a.bottom<=b.top+0.5||b.bottom<=a.top+0.5,label+': "'+a.text+'" overlaps "'+b.text+'"');}
}
test('the natural size hugs a horizontal timeline; vertical keeps its reading width unless its lines are short',()=>{
 const sean=T.parse('layout: horizontal\n- 2020-02-01: Covid\n- 2026-12-02: Today\n'),natural=T.render(sean,{now:NOW});
 assert.ok(natural.width>=320&&natural.width<450,'two entries are as wide as they need: '+natural.width);
 const xs=[...natural.svg.matchAll(/<circle cx="([\d.]+)"/g)].map(m=>+m[1]);assert.ok(xs[0]<130&&natural.width-xs[1]<130,'no empty margins: '+xs+' / '+natural.width);
 assert.equal(T.render(T.parse('layout: horizontal\n- 2025: A\n'),{now:NOW}).width,320,'a sensible minimum');
 const twelve=T.render(T.parse('layout: horizontal\n'+Array.from({length:12},(_,i)=>'- '+(2000+i)+': E'+i).join('\n')),{now:NOW});assert.equal(twelve.width,24*2+150*12,'today\'s spacing per entry');
 const long=T.render(T.parse('- 2025: '+'A long title '.repeat(20)+'\n'),{now:NOW});assert.equal(long.width,640);
 const short=T.render(T.parse('- 2025: A\n- 2026: B\n'),{now:NOW});assert.ok(short.width<320&&short.width===T.minWidth(T.parse('- 2025: A\n- 2026: B\n')),'short lines hug, no 320 floor: '+short.width);
 // One short entry: the frame ends a margin after its text, not at a fixed minimum.
 const one=T.render(T.parse('- 2020-02-01: Covid\n'),{now:NOW}),right=Math.max(...boxes(one.svg).map(b=>b.right));
 assert.ok(one.width-right<=40,'no empty strip on the right: '+right+' / '+one.width);
});
test('the narrowest horizontal layout never shortens a date, only titles and notes',()=>{
 const texts=svg=>[...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m=>m[1].replace(/&amp;/g,'&'));
 const cases=[
  'layout: horizontal\n'+Array.from({length:12},(_,i)=>'- 2004-'+String(i+1).padStart(2,'0')+': Entry number '+i+' long title').join('\n'),
  'layout: horizontal\ntoday: true\n'+Array.from({length:9},(_,i)=>'- 20'+(10+i)+'-03-1'+i+': Event '+i).join('\n'),
  'layout: horizontal\nscale: time\ntoday: true\n'+Array.from({length:8},(_,i)=>'- 20'+(10+i)+'-0'+(1+i)+'-1'+i+': Event '+i+' with title').join('\n'),
  'layout: horizontal\n'+Array.from({length:7},(_,i)=>'- 20'+(10+i)+'-01 .. 20'+(11+i)+'-02: R'+i).join('\n')];
 for(const source of cases){
  const model=T.parse(source),least=T.minWidth(model,{now:NOW}),d=T.render(model,{now:NOW,width:least}),shown=texts(d.svg);
  for(const entry of model.entries){const date=T.whenLabel(T.parseWhen(entry.date),entry.date);assert.ok(shown.includes(date),'"'+date+'" is whole at '+least);}
  assertNoOverlap(d.svg,d.width,'dates at '+least);
 }
});
test('width: N relays out horizontally and vertically, text at its size, height following the content',()=>{
 const sean='layout: horizontal\ntoday: true\n- 2020-02-01: Covid\n- 2026-12-02: Today\n',model=T.parse(sean),least=T.minWidth(model,{now:NOW});
 assert.ok(least>=120&&least<=200,'two entries fit narrow: '+least);
 for(const width of [least,200,260,348,500,900,2400]){const d=T.render(model,{now:NOW,width});assert.equal(d.width,Math.max(least,width));assertNoOverlap(d.svg,d.width,'2 at '+width);}
 assert.equal(T.render(model,{now:NOW,width:20}).width,least,'below the minimum draws at the minimum');
 const many=T.parse('layout: horizontal\ntoday: true\n'+Array.from({length:12},(_,i)=>'- '+(2010+i)+'-0'+(1+i%9)+'-1'+i%9+': Event number '+i+' with a long title\n  note: and a fairly long note too').join('\n'));
 const manyLeast=T.minWidth(many,{now:NOW});assert.ok(manyLeast<800,'12 entries with whole day dates fit in '+manyLeast);
 for(const width of [manyLeast,800,1000,1500,2400]){const d=T.render(many,{now:NOW,width});assert.equal(d.width,width);assertNoOverlap(d.svg,d.width,'12 at '+width);}
 const timed=T.parse('layout: horizontal\nscale: time\ntoday: true\n- 2020: A first entry\n- 2021: B second\n- 2030: C third one\n- 2030-06: D close by\n'),timedLeast=T.minWidth(timed,{now:NOW});
 for(const width of [timedLeast,400,720,1600]){const d=T.render(timed,{now:NOW,width});assert.equal(d.width,Math.max(timedLeast,width));assertNoOverlap(d.svg,d.width,'by date at '+width);}
 const vertical=T.parse('title: A vertical timeline with a title long enough to wrap\n- 2020: '+'A long title that wraps '.repeat(3)+'\n  note: '+'and a note that wraps too '.repeat(3)+'\n- 2021 .. 2022: Short\n'),vLeast=T.minWidth(vertical);
 assert.ok(vLeast<=260,'vertical narrows to '+vLeast);
 let previous=0;for(const width of [1000,640,400,vLeast]){const d=T.render(vertical,{now:NOW,width});assert.equal(d.width,width);assertNoOverlap(d.svg,d.width,'vertical at '+width);assert.ok(d.height>=previous,'narrower wraps taller');previous=d.height;}
 assert.ok(T.render(vertical,{now:NOW,width:vLeast}).height>T.render(vertical,{now:NOW,width:1000}).height);
 assert.equal(G.minWidthOf(T,sean),Math.max(G.WIDTH_MIN,least),'the block minimum is at least WIDTH_MIN');
});
