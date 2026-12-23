import assert from 'node:assert/strict';
import { VISUAL_STYLE_PRESETS, findVisualStylePreset } from '../src/lib/visualStyles';

const ids = VISUAL_STYLE_PRESETS.map((p) => p.id);
assert.equal(new Set(ids).size, ids.length, 'id harus unik');
const prompts = VISUAL_STYLE_PRESETS.map((p) => p.prompt.trim().toLowerCase());
assert.equal(new Set(prompts).size, prompts.length, 'prompt tidak boleh sama');
for (const p of VISUAL_STYLE_PRESETS) {
  assert.ok(p.label && p.shortLabel && p.description && p.continuityNote, `kolom kosong: ${p.id}`);
  assert.ok(p.prompt.length > 80, `prompt terlalu pendek: ${p.id}`);
  assert.equal(findVisualStylePreset(p.prompt)?.id, p.id, `round-trip gagal: ${p.id}`);
}
console.log(`OK: ${VISUAL_STYLE_PRESETS.length} preset, id & prompt unik, round-trip lulus`);
