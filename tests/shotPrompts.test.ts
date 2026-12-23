import assert from 'node:assert/strict';
import { buildFlowPromptWithDna } from '../src/lib/projectHelpers';

const project: any = {
  visual_style_anchor: 'modern Indonesian slice-of-life webtoon comic strip illustration',
  aspect_ratio: '9:16',
  characters: [
    { id: 'char_a', name: 'Ryo', visual_bible: 'young man, short black hair, navy jacket', reference_sheet_url: '' },
    { id: 'char_b', name: 'Akari', visual_bible: 'young woman, long brown hair', reference_sheet_url: '' },
  ],
  locations: [{ id: 'LOC_1', name: 'Lapangan Kampus', visual_bible: 'sunny campus football field' }],
  flow_include_extras: true,
};
const scene: any = {
  scene_id: 'scene_08_main',
  badge: 'Mengejar Bola',
  image_prompt: 'Ryo running fast past the boundary line to catch a loose soccer ball',
  primary_speaker: 'char_a',
  cast_ids: ['char_a'],
  location_id: 'LOC_1',
  lines: [{ line_id: 'l1', speaker: 'char_a', text: 'Dikit lagi... tangkep bola liar!' }],
  extra_images: [{ id: 'shot_2', image_url: '', caption: '' , speaker: 'char_a', line_id: 'l1' }],
  shots: [],
};

const p1 = buildFlowPromptWithDna(project, scene, { shotIndex: 0, totalShots: 2, caption: undefined, speaker: 'char_a', lineIndex: 0, pairedLineText: scene.lines[0].text } as any);
const p2 = buildFlowPromptWithDna(project, scene, { shotIndex: 1, totalShots: 2, caption: '', speaker: 'char_a', lineIndex: 0, pairedLineText: scene.lines[0].text } as any);

assert.notEqual(p1, p2, 'prompt shot 1 dan shot 2 tidak boleh identik');
assert.match(p2, /react to this moment/, 'shot lanjutan harus memakai dialog pasangannya');
console.log('OK 1: shot 1 dan shot 2 menghasilkan prompt yang berbeda');

const p3 = buildFlowPromptWithDna(project, { ...scene, extra_images: [{ ...scene.extra_images[0], caption: 'Ryo extends his hand to reach the ball before it rolls too far.' }] }, { shotIndex: 1, totalShots: 2, caption: 'Ryo extends his hand to reach the ball before it rolls too far.', speaker: 'char_a', lineIndex: 0, pairedLineText: scene.lines[0].text } as any);
assert.match(p3, /extends his hand/, 'caption shot manual harus dipakai');
console.log('OK 2: caption manual shot tetap dipakai');

console.log('\nSEMUA TES PROMPT SHOT LULUS');
