import assert from 'node:assert/strict';
import { ALL_CHARACTER_SLOT_IDS, SPEAKER_LABELS } from '../src/lib/projectHelpers';
import { getDefaultEdgeProfileForSpeaker } from '../src/lib/edgeTtsVoices';

assert.equal(ALL_CHARACTER_SLOT_IDS.length, 6, 'harus ada 6 slot karakter');
assert.equal(new Set(ALL_CHARACTER_SLOT_IDS).size, 6, 'id slot harus unik');
for (const id of ALL_CHARACTER_SLOT_IDS) {
  assert.ok(SPEAKER_LABELS[id], `label kosong: ${id}`);
}
for (const lang of ['id', 'en', 'ru', 'ar', 'de'] as const) {
  for (const id of ALL_CHARACTER_SLOT_IDS) {
    const prof = getDefaultEdgeProfileForSpeaker(lang as any, id as any);
    assert.ok(prof && prof.voice, `suara ${lang} kosong untuk ${id}`);
  }
}
console.log(`OK: ${ALL_CHARACTER_SLOT_IDS.length} slot, label & suara lengkap di 5 bahasa`);
