const esbuild=require('esbuild');
const fs=require('node:fs');
(async()=>{
 require('./pdfjs-patch.cjs').prepare();
 await esbuild.build({entryPoints:['src/shared/footer-markdown.cjs'],bundle:true,platform:'browser',format:'iife',globalName:'NoteMindFooterMarkdown',outfile:'src/generated/notes-footer-markdown.js',minify:true});
 await esbuild.build({entryPoints:['src/pdf/pdf-reference-worker-entry.js'],bundle:true,platform:'browser',format:'iife',outfile:'src/generated/pdf-reference-worker.js',minify:true});
 await esbuild.build({entryPoints:['src/pdf/pdf-ink-codec.cjs'],bundle:true,platform:'browser',format:'iife',globalName:'NoteMindPDFInkCodec',outfile:'src/generated/pdf-ink-browser.js',minify:true});
 await esbuild.build({entryPoints:['src/ocr/png.ts'],bundle:true,platform:'node',format:'cjs',outfile:'src/generated/png-rgba.cjs',minify:true});
 const path=require('node:path'),crypto=require('node:crypto');
 const models=JSON.parse(fs.readFileSync('src/helpers/text-ocr/models.json','utf8'));
 for(const model of models.models){const bytes=fs.readFileSync(path.join('src/helpers/text-ocr/models',model.file));if(bytes.length!==model.bytes||crypto.createHash('sha256').update(bytes).digest('hex')!==model.sha256)throw Error('Text model failed verification: '+model.file);}
 await esbuild.build({entryPoints:['src/ocr/worker.ts'],bundle:true,platform:'node',format:'esm',outfile:'src/helpers/text-ocr/worker.mjs',external:['onnxruntime-node'],banner:{js:'import {createRequire} from "node:module"; const require=createRequire(import.meta.url);'},minify:true});
 await esbuild.build({entryPoints:['src/tablet/renderer/paperWorker.ts'],bundle:true,platform:'browser',format:'iife',outfile:'src/generated/paper-worker.js',minify:true});
 await esbuild.build({entryPoints:['src/camera/paper-clean-worker.ts'],bundle:true,platform:'browser',format:'iife',outfile:'src/generated/paper-clean-worker.js',minify:true});
 await esbuild.build({entryPoints:['src/renderer/start-entry.tsx'],bundle:true,platform:'browser',format:'iife',jsx:'automatic',outfile:'src/generated/welcome.js',minify:true});
 if(fs.existsSync('src/document/document-renderer.cjs'))await esbuild.build({entryPoints:['src/document/document-renderer.cjs'],bundle:true,platform:'browser',format:'iife',globalName:'NoteMindDocument',supported:{'template-literal':false},outfile:'src/generated/document-renderer.js',minify:true});
})().catch(e=>{console.error(e);process.exit(1)});
