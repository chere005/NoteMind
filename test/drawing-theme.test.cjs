const {test}=require('node:test'),assert=require('node:assert/strict'),{buildSync}=require('esbuild'),vm=require('node:vm'),path=require('node:path');
function load(file){const built=buildSync({entryPoints:[file],bundle:true,platform:'node',format:'cjs',write:false,external:['react'],alias:{'@notemind/core':path.resolve('src/tablet/core.js')}}),module={exports:{}};vm.runInNewContext(built.outputFiles[0].text,{module,exports:module.exports,require});return module.exports;}
const {snapshotDrawing,svgDrawing,pngDrawingSvg,rasterDrawing}=load('src/tablet/renderer/drawingSnapshot.ts'),paperModule=load('src/tablet/renderer/tabletPaper.ts');
const stroke=(colorHex,y)=>({colorHex,width:3,points:[{x:.1,y},{x:.6,y}]}),png='data:image/png;base64,aGVsbG8=';
const highlight='#fbe49e',colours=['#000000','#2D7DD2','#F2542D','#F5B700',highlight,'#ffd0e0'];
const sheet=(colour,strokes=colours.map((c,i)=>stroke(c,.1+i*.1)))=>snapshotDrawing({name:'T',aspect:2,strokes,paper:{kind:'lines',spacing:'medium',colour}});

test('a light-paper preview keeps its light literals and carries its dark look in a style',()=>{
 const svg=svgDrawing(sheet('white'));
 assert.match(svg,/fill="#ffffff" class="pp"/);for(const c of colours)assert.ok(svg.includes(`stroke="${c}"`),c+' stays literal');
 const style=/<style id="nm-dark">@media \(prefers-color-scheme: dark\)\{([^<]*)\}<\/style>/.exec(svg);assert.ok(style,'a dark style');
 assert.match(style[1],/\.pp\{fill:#1e2025\}\.pm\{fill:#3b4049\}\.ps\{fill:#5f6676\}/);
 assert.match(style[1],/\.c0\{stroke:#f2f2f7\}/,'black becomes the light ink');assert.match(style[1],/\.c1\{stroke:#6da9f0\}/,'blue lifts to its dark variant');
 assert.match(style[1],/stroke:#ff8a6e/);assert.match(style[1],/stroke:#f5c542/);
 assert.match(svg,/stroke="#fbe49e" class="c4"/,'the highlighter tint is switched too');
 assert.match(style[1],/\.c4\{stroke:#705a17\}/,'a real highlighter is re-mixed with the dark paper');
 assert.doesNotMatch(svg,/stroke="#ffd0e0" class=/,'a pale pink pen is adapted, readable as it is: no switch');
 assert.ok(svg.indexOf('<style')<svg.indexOf('<rect'));
});
test('dark paper previews need no switch and an ink-only preview switches its strokes only',()=>{
 const dark=svgDrawing(sheet('dark'));assert.match(dark,/<style id="nm-dark"><\/style>/);assert.match(dark,/fill="#1e2025"/);assert.match(dark,/stroke="#f2f2f7"/);
 const only=svgDrawing(sheet('white'),false);
 assert.doesNotMatch(only,/<rect|class="pp"/);assert.match(only,/stroke="#000000" class="c0"/);assert.match(only,/\.c0\{stroke:#f2f2f7\}/);assert.doesNotMatch(only,/\.pp\{/);
 assert.equal(svgDrawing(sheet('white',[]),false),null);
});
test('a page with a backdrop picture keeps its look',()=>{
 const svg=svgDrawing(snapshotDrawing({name:'P',aspect:2,strokes:[stroke('#000000',.2)],backdrop:'data:image/png;base64,aGVsbG8=',paper:{kind:'blank',spacing:'medium',colour:'white'}}));
 assert.match(svg,/<style id="nm-dark"><\/style>/);assert.doesNotMatch(svg,/class="c0"/);
});
test('a dense preview holds a light and a dark picture shown per scheme',()=>{
 const snap=sheet('white'),dual=pngDrawingSvg(snap,png,png.replace('aGVs','aGVz'));
 assert.match(dual,/<style id="nm-dark">\.nd\{display:none\}@media \(prefers-color-scheme: dark\)\{\.nl\{display:none\}\.nd\{display:inline\}\}<\/style>/);
 assert.equal((dual.match(/<image/g)||[]).length,2);assert.equal((pngDrawingSvg(snap,png).match(/<image/g)||[]).length,1);
 assert.throws(()=>pngDrawingSvg(snap,png,'data:text/html,x'));
});
test('inkOn and the raster follow the theme while the stored colours never change',async()=>{
 const {inkOn,shownPaper}=paperModule,white={colour:'white'},cream={colour:'cream'},dark={colour:'dark'};
 assert.equal(inkOn(white,'#2D7DD2',false),'#2D7DD2');assert.equal(inkOn(white,'#2D7DD2',true),'#6da9f0');
 assert.equal(inkOn(cream,'#1C1C1E',true),'#f2f2f7');
 // the old dark-paper results are kept
 for(const dark_ of [false,true]){assert.equal(inkOn(dark,'#2D7DD2',dark_),'#6da9f0');assert.equal(inkOn(dark,'#1c1c1e',dark_),'#f2f2f7');assert.equal(inkOn(dark,'#000000',dark_),'#f2f2f7');}
 assert.equal(shownPaper('white',true),'dark');assert.equal(shownPaper('dark',false),'dark');
 const s=sheet('white'),before=JSON.stringify(s.strokes),fills=[],tints=[];
 const ctx={save(){},scale(){},translate(){},restore(){}},canvas={getContext:()=>ctx};
 for(const dark_ of [false,true]){fills.length=0;tints.length=0;
  await rasterDrawing(s,true,{canvas:()=>canvas,dark:dark_,paintPaper:(_c,_p,_s,_a,_z,_r,d)=>fills.push(d),inkOn:(p,c,d)=>{tints.push(d);return paperModule.inkOn(p,c,d)},paintStrokes:(_c,_s,_t,_u,_k,_f,tint)=>tints.push(tint('#000000'))});
  assert.deepEqual(fills,[dark_]);assert.equal(tints.at(-1),dark_?'#f2f2f7':'#000000');}
 assert.equal(JSON.stringify(s.strokes),before);
});
