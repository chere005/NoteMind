const {test}=require('node:test'),assert=require('node:assert/strict');
const {normalize,geometry,pictureCompression,printOptions}=require('../src/pdf/pdf-options.cjs');
const pictures={compression:'none',imageSize:'original',customImageSize:3};
test('PDF options fall back to A4 portrait with normal margins and nothing extra',()=>{
 assert.deepEqual(normalize(),{pageSize:'A4',landscape:false,margin:'normal',pageNumbers:false,clean:false,open:false,...pictures});
 assert.deepEqual(normalize({pageSize:'Tabloid',margin:'huge',landscape:1,pageNumbers:'yes'}),{pageSize:'A4',landscape:true,margin:'normal',pageNumbers:true,clean:false,open:false,...pictures});
});
test('the page and its margins come from one value',()=>{
 assert.deepEqual(geometry({pageSize:'Letter'}),{width:8.5,height:11,margins:{top:0.75,bottom:0.75,left:0.75,right:0.75}});
 assert.equal(geometry({pageSize:'Letter',landscape:true}).width,11);
 assert.deepEqual(geometry({margin:'narrow'}).margins,{top:0.5,bottom:0.5,left:0.5,right:0.5});
 assert.deepEqual(geometry({margin:'none'}).margins,{top:0,bottom:0,left:0,right:0});
 assert.equal(geometry({margin:'none',pageNumbers:true}).margins.bottom,0.5,'a page number keeps a clear foot with no margin');
});
test('printToPDF is given the margins, paper and a centred n / N footer only when asked',()=>{
 const plain=printOptions({pageSize:'Letter'});
 assert.equal(plain.displayHeaderFooter,false);assert.equal(plain.preferCSSPageSize,false);assert.equal(plain.pageSize,'Letter');
 const numbered=printOptions({pageNumbers:true,landscape:true});
 assert.equal(numbered.displayHeaderFooter,true);assert.equal(numbered.landscape,true);assert.match(numbered.footerTemplate,/pageNumber[\s\S]*totalPages/);
});
test('a picture size sets one longest side on the page, and custom inches stay within the paper',()=>{
 assert.equal(geometry({}).picture,undefined);
 assert.deepEqual(['small','medium','large'].map(imageSize=>geometry({imageSize}).picture),[192,312,480]);
 assert.equal(geometry({imageSize:'custom',customImageSize:'1.5'}).picture,144);
 assert.deepEqual([0,-2,'',99,0.25].map(customImageSize=>normalize({customImageSize}).customImageSize),[3,3,3,11,1]);
 assert.equal(normalize({imageSize:'huge',compression:'extreme'}).imageSize,'original');
 assert.equal(normalize({compression:'extreme'}).compression,'none');
});
test('compressed pictures keep only the pixels their size on the page needs',()=>{
 assert.equal(pictureCompression({}),null,'no level leaves pictures as they are');
 const page=pictureCompression({compression:'strong'});
 assert.equal(page.quality,0.5);
 // A4 with normal margins prints 6.77 x 10.19 in. Strong keeps 96 pixels an inch.
 assert.deepEqual(page.pixels(undefined,true),[650,979]);
 assert.deepEqual(page.pixels(320,true),[320,979],'a set width bounds the pixels');
 const small=pictureCompression({compression:'medium',imageSize:'small'});
 assert.deepEqual(small.pixels(undefined,true),[260,260]);
 assert.deepEqual(small.pixels(600,true),[260,260],'the chosen size replaces a wider set width');
 assert.deepEqual(small.pixels(48,true),[65,1325],'a picture set under an inch keeps its width');
 assert.deepEqual(small.pixels(undefined,false),[881,1325],'a drawing keeps its size in the note');
 const levels=['light','medium','strong'].map(compression=>pictureCompression({compression}));
 assert.ok(levels[0].quality>levels[1].quality&&levels[1].quality>levels[2].quality);
 assert.ok(levels[0].pixels()[0]>levels[1].pixels()[0]&&levels[1].pixels()[0]>levels[2].pixels()[0]);
});
