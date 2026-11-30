// The synthetic OCR benchmark corpus: every case is text set in an installed
// macOS font (print and handwriting-style), optionally degraded like a phone
// photo. render.swift draws it; the ground truth is the `lines` below, in
// reading order. Nothing here is personal data.
'use strict';

const NOTE_EN = [
  'Meeting notes - Tuesday',
  'Call the plumber about the kitchen sink',
  'Buy stamps, envelopes and printer paper',
  'Ideas: plant tomatoes in late April',
  'Return library books by the 14th',
  'Total so far: $42.75 (3 items)',
];
const PARAGRAPH_EN = [
  'The committee reviewed the draft budget for the coming year and',
  'agreed that the reading room should stay open until nine on',
  'weekdays. Two new scanners will replace the old copier, which has',
  'needed repairs four times since March. Volunteers asked for a',
  'shared calendar, a sign-up sheet and clearer labels on the shelves.',
  'The next meeting is on 12 June at 7:30 pm in room B-204; please',
  'send corrections to the minutes before then. Questions about the',
  'figures (pages 3-5) go to the treasurer by email or in person.',
];
const BANANA = [
  'Banana Bread',
  'Ingredients',
  '3 ripe bananas',
  '1/3 cup melted butter',
  '3/4 cup sugar',
  '1 egg, beaten',
  '1 tsp vanilla',
  '1 tsp baking soda',
  'pinch of salt',
  '1 1/2 cups flour',
  'Method',
  '1. Preheat oven to 350°F.',
  '2. Mash bananas in a bowl.',
  '3. Stir in butter, sugar, egg and vanilla.',
  '4. Mix in soda, salt and flour.',
  '5. Bake 60 min in a greased loaf pan.',
];
const PANCAKES = [
  'Fluffy Pancakes',
  '1 ½ cups flour',
  '3 ½ tsp baking powder',
  '¼ tsp salt',
  '1 tbsp sugar',
  '1 ¼ cups milk',
  '1 egg',
  '3 tbsp butter, melted',
  '1. Sift dry ingredients together.',
  '2. Whisk in milk, egg and butter.',
  '3. Cook ¼ cup batter per pancake.',
];
// Tab-separated columns: quantity, unit, ingredient (a recipe-card table).
const SOUP_COLUMNS = [
  'Broccoli Soup (serves 4)',
  '2\tcups\tbroccoli florets',
  '1\tmedium\tonion, chopped',
  '2 1/2\tcups\tchicken stock',
  '1/2\tcup\tcream',
  '2\ttbsp\tbutter',
  '1/4\ttsp\tblack pepper',
  'Simmer 20 minutes, then blend until smooth.',
];
const NOTE_JA = [
  '今日の予定',
  '午前十時に会議があります。',
  '牛乳と卵を買って帰る。',
  '来週の金曜日までに報告書を提出する。',
];
const RECIPE_JA = [
  '肉じゃが（四人分）',
  'じゃがいも 3個',
  '玉ねぎ 1個',
  '牛肉 200g',
  '砂糖 大さじ2',
  'しょうゆ 大さじ3',
  '1. 材料を切る。',
  '2. 鍋で肉を炒める。',
  '3. 野菜と調味料を加えて煮る。',
];
const MIXED = [
  'Shopping list 買い物',
  'milk 牛乳 x2',
  'eggs 卵 1 dozen',
  'tofu 豆腐 400g',
  'green tea 緑茶',
];

const HAND = {
  bradley: 'BradleyHandITCTT-Bold',
  noteworthy: 'Noteworthy-Light',
  marker: 'MarkerFelt-Thin',
  chalkboard: 'ChalkboardSE-Regular',
  snell: 'SnellRoundhand',
};
const INK = { blue: '#1f3a93', black: '#1a1a1a', red: '#b3122a' };

// One block of lines: font, size, origin, line pitch, optional tab stops.
const block = (font, size, x, y, lines, extra = {}) => ({ font, size, x, y, lines, pitch: Math.round(size * (extra.pitchScale ?? 1.5)), ...extra });

// A recipe: title larger, the rest one size.
function recipe(font, lines, { title = 40, body = 28, x = 60, y = 50, ink = INK.black, pitchScale = 1.5 } = {}) {
  return [
    block(font, title, x, y, lines.slice(0, 1), { ink, pitchScale }),
    block(font, body, x, y + Math.round(title * 1.8), lines.slice(1), { ink, pitchScale }),
  ];
}

const cases = [];
const add = (id, kind, script, width, height, background, blocks, degrade) => cases.push({ id, kind, script, width, height, background, blocks, ...(degrade ? { degrade } : {}) });

// Print.
add('en-print-note', 'print', 'latin', 1000, 420, 'white', [block('Helvetica', 30, 50, 40, NOTE_EN)]);
add('en-print-small', 'print', 'latin', 900, 360, 'white', [block('Times-Roman', 16, 40, 30, PARAGRAPH_EN, { pitchScale: 1.45 })]);
add('recipe-print-banana', 'print', 'latin', 1000, 1250, 'card', recipe('Georgia', BANANA));
add('recipe-print-columns', 'print', 'latin', 1000, 620, 'card', [
  block('AvenirNext-DemiBold', 36, 60, 50, SOUP_COLUMNS.slice(0, 1)),
  block('AvenirNext-Regular', 28, 60, 120, SOUP_COLUMNS.slice(1, 7), { tabs: [0, 110, 240] }),
  block('AvenirNext-Regular', 28, 60, 120 + 6 * 42, SOUP_COLUMNS.slice(7)),
]);
// Handwriting-style fonts: a recipe card and a note each.
const pick = ['bradley', 'noteworthy', 'marker', 'chalkboard', 'snell'];
pick.forEach((name, i) => {
  const lines = i % 2 ? PANCAKES : BANANA;
  add(`recipe-hand-${name}`, 'handwriting', 'latin', 1000, i % 2 ? 950 : 1300, 'card', recipe(HAND[name], lines, { ink: i % 2 ? INK.blue : INK.black, title: 42, body: 30 }));
  add(`note-hand-${name}`, 'handwriting', 'latin', 1000, 460, i % 2 ? 'lined' : 'white', [block(HAND[name], 32, 50, 40, NOTE_EN, { ink: INK.blue, pitchScale: 1.6 })]);
});
// Japanese and mixed.
add('ja-print-note', 'print', 'japanese', 900, 340, 'white', [block('HiraginoSans-W3', 34, 50, 40, NOTE_JA, { pitchScale: 1.7 })]);
add('ja-print-recipe', 'print', 'japanese', 900, 760, 'card', recipe('HiraMinProN-W3', RECIPE_JA, { title: 36, body: 30 }));
add('ja-maru-recipe', 'print', 'japanese', 900, 760, 'white', recipe('HiraMaruProN-W4', RECIPE_JA, { title: 36, body: 30, ink: INK.blue }));
add('mixed-en-ja', 'print', 'mixed', 900, 400, 'white', [block('HiraginoSans-W3', 32, 50, 40, MIXED, { pitchScale: 1.6 })]);
// Photo-like: the same layouts after rotation, uneven light, blur, noise, JPEG.
const photo = (rotate, blur, light, noise, jpeg) => ({ rotate, blur, light, noise, jpeg });
add('photo-recipe-hand-noteworthy', 'photo', 'latin', 1000, 950, 'card', recipe(HAND.noteworthy, PANCAKES, { ink: INK.blue, title: 42, body: 30 }), photo(3.5, 1.2, 0.45, 6, 0.5));
add('photo-recipe-print-banana', 'photo', 'latin', 1000, 1250, 'card', recipe('Georgia', BANANA), photo(-2, 1.0, 0.35, 5, 0.4));
add('photo-recipe-columns', 'photo', 'latin', 1000, 620, 'card', cases.find(c => c.id === 'recipe-print-columns').blocks, photo(1.5, 1.4, 0.5, 7, 0.45));
add('photo-ja-recipe', 'photo', 'japanese', 900, 760, 'card', recipe('HiraMinProN-W3', RECIPE_JA, { title: 36, body: 30 }), photo(2.5, 1.0, 0.4, 5, 0.5));
add('photo-note-bradley', 'photo', 'latin', 1000, 460, 'lined', [block(HAND.bradley, 32, 50, 40, NOTE_EN, { ink: INK.blue, pitchScale: 1.6 })], photo(6, 0.8, 0.55, 6, 0.5));
// A full phone-photo-sized page (1800 x 2400), the size the earlier timings used.
add('photo-page-marker', 'photo', 'latin', 1800, 2400, 'card', [
  ...recipe(HAND.marker, BANANA, { ink: INK.black, title: 72, body: 52, x: 110, y: 100 }),
], photo(-3, 1.6, 0.5, 6, 0.55));

// A committed real pen scan (test fixture, public pangram).
const REAL = [
  { id: 'real-scan-handwriting', kind: 'handwriting', script: 'latin', source: '../fixtures/ocr-handwriting.png', lines: [
    'The quick brown fox', 'jumps over the lazy', 'dog.', '0123456789',
    'The quick brown fox', 'jumps over the lazy dog.', '0123456789',
  ] },
];

/** Ground truth of a case, one string per line, tabs rendered as one space. */
const truth = c => c.lines ?? c.blocks.flatMap(b => b.lines.map(line => line.split('\t').join(' ')));

module.exports = { cases, REAL, truth, INK };
