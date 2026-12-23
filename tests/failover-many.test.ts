import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keyPool } from '../server/keyPool';
import { cloudflareRunWithFailover, msUntilUtcMidnight } from '../server/failover';

keyPool.init(fs.mkdtempSync(path.join(os.tmpdir(), 'cf7-')));
const ids: string[] = [];
for (let i = 1; i <= 7; i += 1) {
  const acc = i.toString(16).padStart(32, '0');
  keyPool.add('cloudflare', { label: `Akun ${i}`, accountId: acc, apiToken: `token_${i}_`.padEnd(30, 'x') });
  ids.push(acc);
}

const quota = () =>
  new Response('{"success":false,"errors":[{"message":"daily free allocation of 10,000 neurons exceeded"}]}', { status: 429 });
const image = () =>
  new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } });

async function run() {
  // Akun 1-6 kena kuota, akun 7 berhasil. Sebelumnya hanya 4 akun dicoba.
  const seen: string[] = [];
  const res = await cloudflareRunWithFailover('@cf/model', new FormData(), async (url) => {
    const acc = (url.match(/accounts\/([a-f0-9]+)\//) || [])[1];
    seen.push(acc);
    return ids.indexOf(acc) === 6 ? image() : quota();
  });
  assert.equal(res.status, 200, 'harus berhasil di akun ke-7');
  assert.equal(seen.length, 7, "harus mencoba ketujuh akun");
  console.log('OK 1: 7 akun dicoba, akun ke-7 berhasil');

  // Akun yang kena kuota harian harus cooldown sampai reset UTC (bukan 10 menit)
  const cooled = keyPool.list('cloudflare').filter((x) => x.cooldownUntil && x.cooldownUntil > Date.now());
  assert.equal(cooled.length, 6, 'enam akun harus cooldown');
  const hours = msUntilUtcMidnight() / 3_600_000;
  assert.ok(hours > 0 && hours <= 24.1, 'cooldown sampai reset tengah malam UTC');
  assert.ok(cooled[0].cooldownUntil! - Date.now() > 30 * 60_000, 'cooldown kuota harian lebih dari 30 menit');
  console.log(`OK 2: 6 akun cooldown sampai reset UTC (~${hours.toFixed(1)} jam lagi)`);

  // Panggilan berikutnya langsung ke akun ke-7 (yang masih siap)
  const seen2: string[] = [];
  await cloudflareRunWithFailover('@cf/model', new FormData(), async (url) => {
    seen2.push((url.match(/accounts\/([a-f0-9]+)\//) || [])[1]);
    return image();
  });
  assert.equal(seen2.length, 1, 'akun cooldown tidak boleh dicoba lagi');
  console.log('OK 3: panggilan berikut langsung memakai akun yang masih siap');

  console.log('\nSEMUA TES 7 AKUN LULUS');
}
run().catch((e) => { console.error('GAGAL:', e); process.exit(1); });
