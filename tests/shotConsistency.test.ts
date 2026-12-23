import assert from 'node:assert/strict';
import { buildFlux2ReferenceMetaForShot } from '../src/lib/flux2Prompt';

const project: any = {
  visual_style_anchor: 'modern Indonesian slice-of-life webtoon comic strip illustration',
  characters: [
    { id: 'char_a', name: 'Ryo', reference_sheet_url: '/api/workspace/images/ryo.png', dna_locked: true },
    { id: 'char_c', name: 'Dika', reference_sheet_url: undefined, dna_locked: true },
  ],
  locations: [],
};
const scene: any = {
  scene_id: 'scene_02_main',
  badge: 'Bisik-Bisik Sebangku',
  image_url: '/api/workspace/images/scene_02_shot1.png',
  lines: [
    { line_id: 'l1', speaker: 'char_a', text: 'Ryo ngomong pelan ke Dika.' },
    { line_id: 'l2', speaker: 'char_c', text: 'Dika jawab dengan semangat.' },
  ],
  shots: [],
  character_positions: { char_a: 'left', char_c: 'right' },
};

// Shot 2 (indeks 1): pembicara berganti dari Ryo ke Dika
const r = buildFlux2ReferenceMetaForShot(project, scene, ['char_a', 'char_c'], 1, {
  useRefSheets: true,
  useContinuityAnchor: true,
});
const hasAnchor = r.meta.some((m) => m.role === 'continuity' && m.url === scene.image_url);
assert.ok(hasAnchor, 'anchor gaya Shot 1 harus ikut walau pembicara berganti');
assert.ok(r.meta.some((m) => m.url === '/api/workspace/images/ryo.png'), 'sheet Ryo harus ikut');
assert.ok(r.meta.length <= 4, 'maksimal 4 referensi');
console.log('OK 1: shot 2 dengan pembicara berganti tetap membawa anchor gaya Shot 1');

// Framing prop_insert tetap dilewati (sengaja beda)
const propScene: any = {
  ...scene,
  extra_images: [{ id: 'shot_2', image_url: '/api/workspace/images/scene_02_shot2.png', shot_framing: 'prop_insert' }],
};
const r2 = buildFlux2ReferenceMetaForShot(project, propScene, ['char_a'], 1, {
  useRefSheets: true,
  useContinuityAnchor: true,
});
assert.ok(!r2.meta.some((m) => m.role === 'continuity'), 'prop_insert tetap tanpa anchor');
console.log('OK 2: framing prop_insert tetap tanpa anchor');

// Figuran: sheet karakter utama (char_a) ikut sebagai acuan gaya, walau tokoh di scene belum punya sheet
const crowdProject: any = {
  ...project,
  flow_include_extras: true,
  characters: [
    { id: 'char_a', name: 'Ryo', reference_sheet_url: '/api/workspace/images/ryo.png', dna_locked: true },
    { id: 'char_c', name: 'Dika', reference_sheet_url: undefined, dna_locked: true },
  ],
};
const r3 = buildFlux2ReferenceMetaForShot(crowdProject, scene, ['char_c'], 0, {
  useRefSheets: true,
  useContinuityAnchor: true,
});
const styleRef = r3.meta.find((m) => m.url === '/api/workspace/images/ryo.png' && m.role === 'continuity');
assert.ok(styleRef && styleRef.role === 'continuity', 'sheet karakter utama harus jadi acuan gaya untuk figuran');
console.log('OK 3: figuran memakai gaya karakter utama walau tokoh scene belum punya sheet');

// Scene penuh 4 karakter bersheet: tetap maksimal 4 referensi, dan gaya utama tetap ada
const fullProject: any = {
  ...project,
  flow_include_extras: true,
  characters: ['char_a','char_b','char_c','char_d'].map((id, i) => ({
    id, name: 'Tokoh' + i, reference_sheet_url: `/api/workspace/images/${id}.png`, dna_locked: true,
  })),
};
const r4 = buildFlux2ReferenceMetaForShot(fullProject, scene, ['char_b','char_c','char_d','char_a'], 0, {
  useRefSheets: true,
  useContinuityAnchor: true,
});
assert.ok(r4.meta.length <= 4, 'tidak boleh lebih dari 4 referensi');
assert.ok(r4.meta.some((m) => m.url === '/api/workspace/images/char_a.png'), 'gaya karakter utama harus tetap ada');
console.log('OK 4: scene penuh tetap maksimal 4 referensi dan gaya utama tetap terkirim');

console.log('\nSEMUA TES KONSISTENSI SHOT LULUS');
