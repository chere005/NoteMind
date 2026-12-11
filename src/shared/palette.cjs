// The AgentSuite palette rule, ported from AgentSuite tools/palette.mjs (it must match tools/palette-vectors.json exactly).
// The palette comes from src/shared/palette-data.cjs, generated from palette/palette.json by scripts/build-palette.cjs.
// Plus the NoteMind drawing glue: which paper is displayed, and how a stored stroke colour is shown on it.
const DEFAULT_PALETTE = require('./palette-data.cjs');
const DARK_LUMINANCE = 0.18, MIN_CONTRAST = 3, STEP = 0.02, TARGET_CONTRAST = 4.5;
/** Below this, ink on light paper is all but invisible (white ink left from a dark sheet); the palette's own amber on cream is 1.58. */
const LOST_CONTRAST = 1.3, LOST_CHROMA = 0.04; // only near-white greys: a highlighter's pale tint has colour and stays
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const lower = hex => String(hex).toLowerCase();
function parseHex(hex) {
  const m = /^#([0-9a-fA-F]{6})$/.exec(String(hex));
  if (!m) throw new Error('bad hex ' + hex);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = rgb => '#' + rgb.map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
const toLinear = c => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const fromLinear = l => 255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055);
function luminance(hex) { const [r, g, b] = parseHex(hex).map(toLinear); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }
function contrast(a, b) { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); }
function toOklch(hex) {
  const [r, g, b] = parseHex(hex).map(toLinear);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  return [L, C, C < 1e-6 ? 0 : ((Math.atan2(B, A) * 180 / Math.PI) + 360) % 360];
}
function oklchToLinear(L, C, h) {
  const a = C * Math.cos(h * Math.PI / 180), b = C * Math.sin(h * Math.PI / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
}
const inGamut = lin => lin.every(v => v >= -1e-6 && v <= 1 + 1e-6);
function fromOklch([L, C, h]) {
  L = clamp(L, 0, 1);
  let lin = oklchToLinear(L, C, h);
  if (!inGamut(lin)) {
    let lo = 0, hi = C;
    for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (inGamut(oklchToLinear(L, mid, h))) lo = mid; else hi = mid; }
    lin = oklchToLinear(L, lo, h);
  }
  return toHex(lin.map(v => fromLinear(clamp(v, 0, 1))));
}
const isDarkBg = hex => luminance(hex) < DARK_LUMINANCE;
/** Show `hex` (an authored colour) on `background`. Returns lowercase #rrggbb. */
function adapt(hex, background, palette = DEFAULT_PALETTE) {
  hex = lower(hex);
  const entries = [...Object.values(palette?.ink ?? {}), ...Object.values(palette?.colors ?? {})];
  const dark = isDarkBg(background);
  for (const e of entries) {
    if (dark && lower(e.light) === hex) return lower(e.dark);
    if (!dark && lower(e.dark) === hex) return lower(e.light);
  }
  if (contrast(hex, background) >= MIN_CONTRAST) return hex;
  const [, C, h] = toOklch(hex), dir = dark ? 1 : -1;
  let target = toOklch(background)[0];
  for (;;) {
    target = clamp(Math.round((target + dir * STEP) * 1e6) / 1e6, 0, 1);
    const out = fromOklch([target, C, h]);
    if (contrast(out, background) >= TARGET_CONTRAST || target <= 0 || target >= 1) return out;
  }
}
/** stored = base*(1-share) + paper*share per channel, `share` being the PAPER's part. Un-mix with the authored paper, re-mix with the displayed one. */
function remix(stored, authoredPaper, displayedPaper, share) {
  if (!(share >= 0 && share < 1)) return lower(stored);
  const s = parseHex(stored), a = parseHex(authoredPaper), d = parseHex(displayedPaper);
  return toHex(s.map((v, i) => { const base = clamp((v - a[i] * share) / (1 - share), 0, 255); return base * (1 - share) + d[i] * share; }));
}

// MARK: - NoteMind drawings
/** NoteMind's HIGHLIGHT_SHARE is the INK's share (tintToward); the reference remix takes the paper's share, 1 - this. */
const HIGHLIGHT_INK_SHARE = 0.38;
const PAPER_COLOURS = { white: '#ffffff', cream: '#f7f0dc', dark: '#1e2025' };
/** The paper colour name that is shown: every paper is shown as chosen, in either theme (white and cream stay light in a dark theme). */
const displayPaper = (name, dark) => name;
/** The mix NoteMind's highlighter stores (tintToward): the pen colour at HIGHLIGHT_INK_SHARE over the paper, per channel. */
const mixToward = (ink, paper, share = HIGHLIGHT_INK_SHARE) => { const i = parseHex(ink), p = parseHex(paper); return toHex(i.map((v, n) => Math.round(v * share + p[n] * (1 - share)))); };
/**
 * Is `stored` a highlighter stroke's pre-mixed tint on the AUTHORED paper? The stroke model carries no tool (the desktop app writes tool 0 and the
 * stroke reader drops it), so a highlight is recognised by being EXACTLY the tint of one of the app's own pen presets (palette ink, either variant) on
 * that paper. A pale pen colour the person chose is never an exact tint of a preset, so it is adapted like any ink. A highlighter drawn with a custom
 * (picker) colour is not recognised and is adapted too.
 */
function isHighlightTint(stored, paperHex) {
  const hex = lower(stored);
  return Object.values(DEFAULT_PALETTE.ink).some(e => [e.light, e.dark].some(base => mixToward(base, paperHex) === hex));
}
/**
 * How a stored stroke colour is SHOWN: `authoredPaper` is the paper the person chose, `displayedPaper` what the theme shows.
 * Light paper shown light: unchanged. A highlighter's pre-mixed tint is re-mixed with the displayed paper (never adapted: a highlight is meant to sit close to the paper). Anything else: adapt().
 */
function displayInk(stored, authoredPaper, displayedPaper) {
  const hex = lower(stored);
  if (!isDarkBg(displayedPaper)) {
    // Light paper: ink drawn on light paper is shown as drawn; ink drawn on dark paper is translated back (its light variant, or darkened until it reads).
    if (!isDarkBg(authoredPaper)) {
      // Kept from a dark sheet before it was made light: a palette ink's dark variant takes its light one, and near-white grey ink that all but vanishes into the paper is darkened.
      const entry = [...Object.values(DEFAULT_PALETTE.ink), ...Object.values(DEFAULT_PALETTE.colors ?? {})].find(e => lower(e.dark) === hex && lower(e.light) !== hex);
      if (entry) return lower(entry.light);
      return /^#[0-9a-f]{6}$/.test(hex) && contrast(hex, displayedPaper) < LOST_CONTRAST && toOklch(hex)[1] < LOST_CHROMA && !isHighlightTint(hex, authoredPaper) ? adapt(hex, displayedPaper) : String(stored);
    }
    if (isHighlightTint(hex, authoredPaper)) return remix(hex, authoredPaper, displayedPaper, 1 - HIGHLIGHT_INK_SHARE);
    return adapt(hex, displayedPaper);
  }
  if (hex === '#000000') return lower(DEFAULT_PALETTE.ink.black.dark); // pure black pen: the black preset's light variant, as before
  if (isHighlightTint(hex, authoredPaper)) return lower(authoredPaper) === lower(displayedPaper) ? String(stored) : remix(hex, authoredPaper, displayedPaper, 1 - HIGHLIGHT_INK_SHARE);
  return adapt(hex, displayedPaper);
}
module.exports = { DEFAULT_PALETTE, PAPER_COLOURS, HIGHLIGHT_INK_SHARE, luminance, contrast, isDarkBg, adapt, remix, displayPaper, displayInk, isHighlightTint, mixToward, toOklch, fromOklch };
