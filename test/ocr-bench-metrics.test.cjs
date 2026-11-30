// The OCR benchmark's scoring (test/ocr-bench/metrics.cjs) and corpus spec.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { score, normalise, distance } = require('./ocr-bench/metrics.cjs');
const { cases, REAL, truth } = require('./ocr-bench/corpus.cjs');

test('normalise folds fractions, full-width forms, dashes and blank lines', () => {
  assert.deepEqual(normalise('1 ½ cups\n\n（四人分） – x  y '), ['1 1/2 cups', '(四人分) - x y']);
});

test('edit distance', () => {
  assert.equal(distance([...'kitten'], [...'sitting']), 3);
  assert.equal(distance([], [...'abc']), 3);
});

test('a perfect read scores zero error and full order', () => {
  assert.deepEqual(score('a b\nc d', 'a b\nc d', 'latin'), { cer: 0, wer: 0, found: 1, order: 1 });
});

test('swapped lines keep their characters but lose order', () => {
  const s = score('first line here\nsecond line here\nthird line here', 'third line here\nfirst line here\nsecond line here', 'latin');
  assert.equal(s.found, 1);
  assert.ok(Math.abs(s.order - 2 / 3) < 1e-9);
  assert.ok(s.cer > 0);
});

test('two truth lines merged into one output row still count as found and ordered', () => {
  const s = score('2 cups\nbroccoli florets', '2 cups broccoli florets', 'latin');
  assert.equal(s.found, 1);
  assert.equal(s.order, 1);
});

test('Japanese has no word error rate', () => {
  assert.equal(score('今日の予定', '今日の予定', 'japanese').wer, null);
});

test('the committed corpus matches its spec', () => {
  const dir = path.join(__dirname, 'ocr-bench/corpus');
  for (const c of [...cases, ...REAL]) {
    const picture = ['png', 'jpg'].map(ext => path.join(dir, `${c.id}.${ext}`)).find(f => fs.existsSync(f));
    assert.ok(picture, c.id + ' picture');
    assert.equal(fs.readFileSync(path.join(dir, c.id + '.txt'), 'utf8'), truth(c).join('\n') + '\n', c.id + ' truth');
  }
});

test('Japanese spacing is not an error', () => {
  assert.equal(score('1. 材料を切る。', '1.材料を切る。', 'japanese').cer, 0);
});
