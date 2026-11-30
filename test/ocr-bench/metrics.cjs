// OCR scoring: character and word error rates against the ground truth, and
// how well the reading order keeps the truth's line order.
'use strict';

/** Compare as a reader would: Unicode compatibility forms (½ → 1/2, full-width → ASCII),
 *  one kind of dash and quote, single spaces, no blank lines. */
function normalise(text) {
  return text.normalize('NFKC').replace(/⁄/g, '/').replace(/[‐-―−]/g, '-')
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .split('\n').map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

function distance(a, b) {
  if (a.length < b.length) [a, b] = [b, a];
  let previous = new Array(b.length + 1), current = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) previous[j] = j;
  for (let i = 1; i <= a.length; i++) {
    current[0] = i;
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    [previous, current] = [current, previous];
  }
  return previous[b.length];
}

// Longest increasing subsequence length.
function lis(values) {
  const tails = [];
  for (const v of values) {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < v) lo = mid + 1; else hi = mid; }
    tails[lo] = v;
  }
  return tails.length;
}

/**
 * cer: edit distance over characters (spaces ignored for Japanese) of the whole text (lines joined by a newline) / truth length.
 * wer: the same over whitespace-separated words; null for Japanese, which has no spaces.
 * found: share of truth lines with an output line within 34% character error.
 * order: of the found lines, the share already in truth order (longest increasing run of their matches).
 */
function score(truthText, outputText, script) {
  // Japanese spacing is a typesetting choice ("1. 材料" vs "1.材料"), not a misread.
  const squeeze = lines => script === 'japanese' ? lines.map(line => line.replace(/ /g, '')) : lines;
  const truth = squeeze(normalise(truthText)), output = squeeze(normalise(outputText || ''));
  const t = truth.join('\n'), o = output.join('\n');
  const cer = distance([...t], [...o]) / Math.max(1, [...t].length);
  const words = s => s.split(/\s+/).filter(Boolean);
  const wer = script === 'japanese' ? null : distance(words(t), words(o)) / Math.max(1, words(t).length);
  const matches = [];
  // A truth line may sit inside a longer output row (two columns merged), so compare
  // against the best-aligned window of each row.
  const lineError = (want, row) => {
    const w = [...want], r = [...row];
    if (r.length <= w.length) return distance(w, r) / w.length;
    let best = Infinity;
    for (let start = 0; start + w.length <= r.length; start++) best = Math.min(best, distance(w, r.slice(start, start + w.length)));
    return best / w.length;
  };
  const used = new Set();
  for (const want of truth) {
    let best = -1, bestError = 0.34;
    output.forEach((row, i) => { const e = lineError(want, row); if (e < bestError || (e === bestError && used.has(best))) { bestError = e; best = i; } });
    if (best >= 0) { matches.push(best); used.add(best); }
  }
  // Lines that share an output row keep their within-row order; ties count as ordered.
  const order = matches.length ? lis(matches.map((m, k) => m * 1000 + k)) / matches.length : 0;
  return { cer, wer, found: matches.length / truth.length, order };
}

module.exports = { normalise, distance, score };
