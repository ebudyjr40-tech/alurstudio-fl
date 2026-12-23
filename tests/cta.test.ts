import assert from 'node:assert/strict';
import { applyCtaVisibility, findCtaLine } from '../src/lib/ctaHelpers';

const CTA = 'Yuk tulis di kolom komentar, bagian mana yang paling kamu suka!';
const project: any = {
  story_cta: CTA,
  scenes: [
    { scene_id: 'S1', track: 'main_spine', lines: [{ line_id: 'a', text: 'Rina menguap di meja kerjanya.' }] },
    {
      scene_id: 'S2',
      track: 'main_spine',
      lines: [
        { line_id: 'b', text: 'Akhirnya pulang juga, capek banget hari ini.' },
        { line_id: 'c', text: 'Yuk tulis di kolom komentar, bagian mana yang paling kamu suka!' },
      ],
    },
  ],
};
const ids = ['S1', 'S2'];

// 1) Deteksi CTA di adegan terakhir
assert.equal(findCtaLine(project, ids), 'Yuk tulis di kolom komentar, bagian mana yang paling kamu suka!');
console.log('OK 1: CTA terdeteksi di adegan terakhir');

// 2) Tampilkan: tidak ada perubahan
const shown = applyCtaVisibility(project, ids, true);
assert.equal(shown.project, project);
assert.deepEqual(shown.selectedSceneIds, ids);
console.log('OK 2: mode tampil tidak mengubah data');

// 3) Sembunyikan: baris CTA hilang, baris lain tetap
const hidden = applyCtaVisibility(project, ids, false);
const lastLines = hidden.project.scenes[1].lines.map((l: any) => l.line_id);
assert.deepEqual(lastLines, ['b']);
assert.deepEqual(hidden.selectedSceneIds, ids, 'adegan masih ada karena masih punya baris lain');
assert.equal(project.scenes[1].lines.length, 2, 'data asli tidak boleh diubah');
console.log('OK 3: sembunyikan membuang baris CTA dan tidak mengubah data asli');

// 4) Adegan yang hanya berisi CTA ikut dibuang dari urutan render
const onlyCta: any = {
  ...project,
  scenes: [project.scenes[0], { scene_id: 'S3', track: 'main_spine', lines: [{ line_id: 'd', text: CTA }] }],
};
const r4 = applyCtaVisibility(onlyCta, ['S1', 'S3'], false);
assert.deepEqual(r4.selectedSceneIds, ['S1']);
console.log('OK 4: adegan yang hanya CTA dibuang dari render');

// 5) Tanpa story_cta atau CTA tidak ada: aman, tidak berubah
const noCta: any = { ...project, story_cta: '' };
assert.equal(applyCtaVisibility(noCta, ids, false).project, noCta);
assert.equal(findCtaLine(noCta, ids), null);
console.log('OK 5: tanpa CTA tidak ada yang berubah');

console.log('\nSEMUA TES CTA LULUS');
