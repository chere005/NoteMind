const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const palette=require('../src/shared/palette.cjs'),vectors=require('./fixtures/palette-vectors.json');

test('every AgentSuite adapt and remix vector gives the identical result',()=>{
 assert.ok(vectors.adapt.length>=50&&vectors.remix.length>=8);
 for(const c of vectors.adapt)assert.equal(palette.adapt(c.hex,c.background,vectors.palette),c.expected,JSON.stringify(c));
 for(const c of vectors.remix)assert.equal(palette.remix(c.stored,c.authoredPaper,c.displayedPaper,c.share),c.expected,JSON.stringify(c));
});
test('adapt: palette pairs, readable colours and lifted colours',()=>{
 assert.equal(palette.adapt('#1C1C1E','#1e2025'),'#f2f2f7');
 assert.equal(palette.adapt('#2D7DD2','#1e2025'),'#6da9f0');
 assert.equal(palette.adapt('#F2F2F7','#ffffff'),'#1c1c1e');
 assert.equal(palette.adapt('#FFFFFF','#1e2025'),'#ffffff','already readable stays, in lower case');
 const lifted=palette.adapt('#101010','#1e2025');assert.ok(palette.contrast(lifted,'#1e2025')>=4.5);
 const darker=palette.adapt('#ffeb3b','#ffffff');assert.ok(palette.contrast(darker,'#ffffff')>=4.5);
 assert.equal(palette.adapt('#000000','#1e2025'),palette.adapt('#000000','#1e2025'),'deterministic');
 assert.ok(palette.isDarkBg('#1e2025')&&!palette.isDarkBg('#f7f0dc'));
});
test('remix round trip and the NoteMind highlight share',()=>{
 const stored=palette.mixToward('#F5B700','#ffffff'),dark=palette.remix(stored,'#ffffff','#1e2025',1-palette.HIGHLIGHT_INK_SHARE);
 assert.notEqual(dark,stored);
 const back=palette.remix(dark,'#1e2025','#ffffff',1-palette.HIGHLIGHT_INK_SHARE);
 const channel=(h,i)=>parseInt(h.slice(1+2*i,3+2*i),16);for(let i=0;i<3;i++)assert.ok(Math.abs(channel(back,i)-channel(stored,i))<=2);
 assert.equal(palette.remix(stored,'#ffffff','#1e2025',1),stored);
});
test('displayPaper: every paper is shown as chosen in either theme',()=>{
 for(const [name,dark,shown] of [['white',false,'white'],['cream',false,'cream'],['dark',false,'dark'],['white',true,'white'],['cream',true,'cream'],['dark',true,'dark']])assert.equal(palette.displayPaper(name,dark),shown);
});
test('displayInk: light stays, the app inks lift, a highlight is re-mixed, never flipped',()=>{
 assert.equal(palette.displayInk('#F5B700','#ffffff','#ffffff'),'#F5B700');
 assert.equal(palette.displayInk('#2D7DD2','#ffffff','#1e2025'),'#6da9f0');
 assert.equal(palette.displayInk('#000000','#ffffff','#1e2025'),'#f2f2f7');
 assert.equal(palette.displayInk('#1c1c1e','#1e2025','#1e2025'),'#f2f2f7');
 const tint=palette.mixToward('#F5B700','#ffffff'),shown=palette.displayInk(tint,'#ffffff','#1e2025');
 assert.equal(shown,palette.remix(tint,'#ffffff','#1e2025',0.62));assert.ok(palette.contrast(shown,'#1e2025')<3,'a highlight stays close to the paper');
 assert.equal(palette.displayInk(palette.mixToward('#2D7DD2','#1e2025'),'#1e2025','#1e2025'),palette.mixToward('#2D7DD2','#1e2025'),'a tint on dark paper is shown as it is');
 assert.equal(palette.displayInk(tint.toUpperCase(),'#ffffff','#1e2025'),shown,'letter case does not matter');
 // a pale pen colour the person chose is not a highlight: it is adapted, never re-mixed dim
 for(const pale of ['#ffd0e0','#ffe9a0','#fbe9a4','#ffffff']){assert.equal(palette.displayInk(pale,'#ffffff','#1e2025'),palette.adapt(pale,'#1e2025'));assert.ok(palette.contrast(palette.displayInk(pale,'#ffffff','#1e2025'),'#1e2025')>=3,pale);}
 assert.ok(palette.isHighlightTint(tint,'#ffffff')&&!palette.isHighlightTint('#ffd0e0','#ffffff'));
 assert.ok(palette.isHighlightTint(palette.mixToward('#2FBF71','#f7f0dc'),'#f7f0dc'),'on cream paper too');
});

test('ink left from a dark sheet is translated on light paper; ordinary ink is not',()=>{
 const ink=palette.DEFAULT_PALETTE.ink;
 assert.equal(palette.displayInk(ink.blue.dark,'#ffffff','#ffffff'),ink.blue.light.toLowerCase(),'a dark variant takes its light one');
 const white=palette.displayInk('#ffffff','#f7f0dc','#f7f0dc');
 assert.ok(palette.contrast(white,'#f7f0dc')>=3,'white ink on cream is darkened until it reads: '+white);
 for(const e of Object.values(ink))assert.equal(palette.displayInk(e.light,'#f7f0dc','#f7f0dc'),e.light,'the palette ink '+e.light+' stays on cream');
 assert.equal(palette.displayInk('#ffd0e0','#ffffff','#ffffff'),'#ffd0e0','a pale chosen colour that still shows is kept');
});
