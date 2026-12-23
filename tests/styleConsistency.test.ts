import assert from 'node:assert/strict';
import { stripForeignStyleTerms, VISUAL_STYLE_PRESETS } from '../src/lib/visualStyles';
import { COMIC_BG_MODE_OPTIONS } from '../src/lib/comicHelpers';

const pixar = VISUAL_STYLE_PRESETS.find((p) => p.id === 'pixar')!.prompt;
const webtoon = VISUAL_STYLE_PRESETS.find((p) => p.id === 'webtoon_strip')!.prompt;
const stale = 'Pixar-style 3D animated film still, Rina yawning heavily at her desk shortly after eating sweets, dim warm lighting, shallow depth of field, no text';

// 1) Teks lama "Pixar" dibuang saat proyek bergaya webtoon
const cleaned = stripForeignStyleTerms(stale, webtoon);
assert.ok(!/pixar|3d animated/i.test(cleaned), 'frasa Pixar harus hilang');
assert.match(cleaned, /Rina yawning heavily at her desk/, 'isi aksi harus tetap ada');
console.log('OK 1: frasa gaya asing dibuang, isi aksi tetap:', cleaned);

// 2) Di proyek Pixar, teks Pixar dibiarkan
assert.equal(stripForeignStyleTerms(stale, pixar).includes('Pixar-style'), true);
console.log('OK 2: gaya proyek sendiri tidak dibuang');

// 3) Teks tanpa gaya tidak berubah
const plain = 'Rina sits at the desk and stretches her arms, calm morning light.';
assert.equal(stripForeignStyleTerms(plain, webtoon), plain);
console.log('OK 3: teks aksi tanpa gaya tidak berubah');

// 4) Modifier shot tidak lagi menyebut gaya tertentu
const bad = /anime\/manhwa|webtoon\/manhwa|comic ink\/screentone/i;
for (const o of COMIC_BG_MODE_OPTIONS) {
  assert.ok(!bad.test(o.promptDirective), `modifier masih menyebut gaya: ${o.id}`);
}
console.log('OK 4: modifier shot netral terhadap gaya');

console.log('\nSEMUA TES GAYA LULUS');
