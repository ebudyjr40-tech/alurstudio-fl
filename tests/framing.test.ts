import assert from 'node:assert/strict';
import { SHOT_CAMERA_FRAMING_OPTIONS } from '../src/lib/projectHelpers';

const ids = SHOT_CAMERA_FRAMING_OPTIONS.map((o) => o.id);
assert.equal(new Set(ids).size, ids.length, 'id framing harus unik');
for (const id of ['low_angle', 'high_angle', 'tracking_follow', 'dutch_angle', 'back_shot', 'extreme_close_up']) {
  const o = SHOT_CAMERA_FRAMING_OPTIONS.find((x) => x.id === id);
  assert.ok(o, `framing hilang: ${id}`);
  assert.ok(o!.label && o!.shortShot.length > 15, `label/shortShot kosong: ${id}`);
}
console.log(`OK: ${ids.length} opsi framing, 6 framing baru terdaftar`);
