'use strict';
// Everything a note can hold, in one made-up note, and what a saved copy still holds of it. Used by keep-everything-app.cjs, which takes this note
// through every path that writes or converts one. A new kind of content is added to `KINDS`, to `sample` and to `inventory`;
// keep-everything.test.cjs fails while the app knows a kind that is not here.
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib');
const {createHash} = require('node:crypto');
const source = process.env.NOTEMIND_TEST_APP || path.resolve(__dirname, '../../src');
const graphics = require(path.join(source, 'shared', 'graphics-pane.js'));

// kind: the word a warning has to use when a format cannot hold it.
const KINDS = {
  text: /text/i,
  picture: /picture|image/i,
  'picture width': /width|size/i,
  'attached PDF': /pdf|attach|file/i,
  'PDF marks': /mark|ink/i,
  'attached file': /attach|file/i,
  'attached .json': /attach|file/i,
  'attachment title': /title|name/i,
  'drawing picture': /drawing/i,
  'drawing strokes': /drawing|stroke/i,
  tags: /tag/i,
  pinned: /pin/i,
  'folded headings': /fold|collaps/i,
  'front matter': /front matter|propert/i,
};
const sha = bytes => createHash('sha256').update(bytes).digest('hex').slice(0, 16);
const b64 = bytes => Buffer.from(bytes).toString('base64');

function png(red, green, blue, width = 8, height = 8) {
  const chunk = (type, data) => { const body = Buffer.concat([Buffer.from(type), data]), out = Buffer.alloc(8); out.writeUInt32BE(data.length, 0); out.writeUInt32BE(zlib.crc32(body), 4); return Buffer.concat([out.subarray(0, 4), body, out.subarray(4)]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const rows = Buffer.concat(Array.from({length: height}, () => Buffer.concat([Buffer.from([0]), Buffer.concat(Array(width).fill(Buffer.from([red, green, blue])))])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}
async function pdf(pages, word) {
  const {PDFDocument} = require('pdf-lib'), document = await PDFDocument.create();
  document.setTitle(word); document.setCreationDate(new Date(0)); document.setModificationDate(new Date(0));
  for (let n = 0; n < pages; n++) document.addPage([300, 400]).drawText(word + ' page ' + (n + 1), {x: 20, y: 200, size: 18});
  return Buffer.from(await document.save());
}
const stroke = y => ({colorHex: '#C02040', width: 3, points: [{x: .1, y}, {x: .5, y: y + .05}, {x: .9, y}]});
const inkPage = (sourceHash, page, y) => graphics.encode({name: 'Page ' + page, aspect: 1, paper: {kind: 'blank', spacing: 'medium', colour: 'white', pdfReference: {version: 1, sourceHash, page, aspect: .75}}, backdrop: null, strokes: [stroke(y)]});

const FRONT = 'course: Botany 101';
/** The note, as the page holds it. `mark` makes its text and bytes its own. */
async function sample(mark, {id} = {}) {
  const report = await pdf(3, 'Report ' + mark), hash = createHash('sha256').update(report).digest('hex');
  const text = `# Keep ${mark}\n\nBody ${mark}.\n\n![Leaf](assets/leaf.png)\n\n[Report](assets/report.pdf)\n\n[Seeds](assets/seeds.zip)\n\n[Table](assets/table.json)\n\n![Sketch](assets/sketch.svg)\n\n## Folded part\n\nInside.\n`;
  return {
    ...(id ? {id} : {}), path: null, text,
    assets: {
      'assets/leaf.png': b64(png(20, 160, 60)),
      'assets/report.pdf': b64(report), 'assets/pdf-ink-aaaaaaaaaaaaaaaaaaaa-1.json': b64(inkPage(hash, 1, .2)), 'assets/pdf-ink-aaaaaaaaaaaaaaaaaaaa-3.json': b64(inkPage(hash, 3, .6)),
      'assets/seeds.zip': b64(Buffer.concat([Buffer.from('PK\u0005\u0006'), Buffer.alloc(18), Buffer.from(mark)])),
      'assets/table.json': b64(JSON.stringify({mark, rows: [1, 2, 3]})),
      'assets/sketch.svg': b64('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20"><path d="M1 1L20 10" stroke="#c02040"/></svg>'),
      'assets/sketch.svg.json': b64(graphics.encode({name: 'Sketch', aspect: 1.5, paper: {kind: 'ruled', spacing: 'medium', colour: 'white'}, backdrop: null, strokes: [stroke(.3), stroke(.7)]})),
    },
    meta: {
      attachments: {
        'assets/report.pdf': {title: 'The signed report', pageCount: 3, pages: 3, reference: {version: 1, id: 'assets/report.pdf', sourceHash: hash, pages: {1: {asset: 'assets/pdf-ink-aaaaaaaaaaaaaaaaaaaa-1.json', revision: 'a'}, 3: {asset: 'assets/pdf-ink-aaaaaaaaaaaaaaaaaaaa-3.json', revision: 'b'}}}},
        'assets/seeds.zip': {title: 'Seeds'}, 'assets/table.json': {title: 'Table'},
      },
      graphicsPanes: {'assets/sketch.svg': {version: 1}},
      imageWidths: {'assets/leaf.png': 240},
      tags: ['keep-' + mark], pinned: true, collapsed: ['folded-part'], frontMatter: FRONT + '\n',
    },
  };
}

// A link to the PDF gets the PDF's title when the note is put into a tab.
const link = (text, title, picture) => { if (title === 'Report') title = '(?:Report|The signed report)'; const found = new RegExp((picture ? '!' : '(?<!!)') + '\\[' + title + '\\]\\(<?([^)>]+)>?\\)').exec(text); return found ? found[1] : null; };
const strokesOf = data => JSON.stringify(graphics.decode(Buffer.from(data, 'base64')).strokes.map(item => [String(item.colorHex).toLowerCase(), item.width, item.points.map(point => [+point.x.toFixed(4), +point.y.toFixed(4)])]));
/** What a note holds, by kind, whatever its files are called. A missing kind is undefined. */
function inventory(doc) {
  const {text = '', assets = {}, meta = {}} = doc, get = name => { if (!name) return undefined; for (const key of [name, decodeURI(name)]) if (typeof assets[key] === 'string') return key; };
  const bytes = name => { const key = get(name); return key && sha(Buffer.from(assets[key], 'base64')); };
  const leaf = get(link(text, 'Leaf', true)), report = get(link(text, 'Report')), sketch = get(link(text, 'Sketch', true));
  const info = report && meta.attachments?.[report], marks = Object.entries(info?.reference?.pages || {}).filter(([, page]) => typeof assets[page?.asset] === 'string').map(([page, entry]) => page + ':' + strokesOf(assets[entry.asset]));
  const pane = sketch && meta.graphicsPanes?.[sketch], ink = sketch && [sketch + '.json', pane?.strokes].find(name => name && typeof assets[name] === 'string');
  return {
    text: /Body [\w-]+\.[^]*Inside\./.exec(text.replace(/\]\([^)]*\)(\{[^}]*\})?/g, ']'))?.[0].replace(/\s+/g, ' '),
    picture: bytes(leaf), 'picture width': leaf && Number(meta.imageWidths?.[leaf]) || undefined,
    'attached PDF': bytes(report), 'PDF marks': marks.length ? marks.sort().join('|') : undefined, 'attachment title': info?.title,
    'attached file': bytes(link(text, 'Seeds')), 'attached .json': bytes(link(text, 'Table')),
    'drawing picture': bytes(sketch), 'drawing strokes': ink && strokesOf(assets[ink]),
    tags: meta.tags?.length ? meta.tags.join() : undefined, pinned: meta.pinned || undefined, 'folded headings': meta.collapsed?.length || undefined,
    'front matter': String(meta.frontMatter || '').includes(FRONT) || text.startsWith('---') && text.includes(FRONT) || undefined,
  };
}
/** A .md on disk: its links are followed from its own folder. A PDF whose marks were drawn into it counts as the attached PDF, and the pages drawn on are listed. */
async function markdownInventory(file) {
  const text = fs.readFileSync(file, 'utf8'), read = name => { try { return fs.readFileSync(path.resolve(path.dirname(file), decodeURIComponent(name))); } catch { return null; } };
  const assets = {}; for (const [title, picture] of [['Leaf', true], ['Report'], ['Seeds'], ['Table'], ['Sketch', true]]) { const name = link(text, title, picture), bytes = name && read(name); if (bytes) assets[name] = b64(bytes); }
  const found = inventory({text, assets, meta: {}}), report = link(text, 'Report');
  if (assets[report]) found.drawnPages = await drawnPages(Buffer.from(assets[report], 'base64'));
  return found;
}
async function drawnPages(bytes) {
  const {PDFDocument, PDFName, PDFDict} = require('pdf-lib'), document = await PDFDocument.load(bytes);
  return document.getPages().map((page, index) => { const states = page.node.Resources()?.lookupMaybe(PDFName.of('ExtGState'), PDFDict); return states?.keys().some(key => key.toString().includes('NoteMindInk')) ? index + 1 : 0; }).filter(Boolean).join();
}
const lostFrom = (want, got) => Object.keys(KINDS).filter(kind => want[kind] !== undefined && got[kind] !== want[kind]);
module.exports = {KINDS, sample, inventory, markdownInventory, drawnPages, lostFrom, inkPage, stroke, png, pdf, b64, sha, graphics};
