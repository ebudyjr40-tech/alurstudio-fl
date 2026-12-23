import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keyPool } from '../server/keyPool';
import { NexabotError, submitNexabotVideo } from '../server/nexabot';

keyPool.init(fs.mkdtempSync(path.join(os.tmpdir(), 'nx-')));
const a = keyPool.add('nexabot', { label: 'A', value: 'nxb_aaaaaaaaaaaaaaaaaaaaaaaa' });
const b = keyPool.add('nexabot', { label: 'B', value: 'nxb_bbbbbbbbbbbbbbbbbbbbbbbb' });

const ok = (body: object) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

async function run() {
  // 1) Sukses langsung, pakai header & body sesuai dashboard
  const seen: { url: string; init: RequestInit }[] = [];
  const r1 = await submitNexabotVideo({ prompt: 'drone shot over a neon city', duration: 8 }, async (url, init) => {
    seen.push({ url, init });
    return ok({ ok: true, job_id: 'a1b2c3', status: 'queued' });
  });
  assert.equal(r1.jobId, 'a1b2c3');
  assert.equal(r1.status, 'queued');
  assert.equal(seen[0].url, 'https://nexabot.id/api/v1/api');
  const h = seen[0].init.headers as Record<string, string>;
  assert.equal(h['x-api-key'].startsWith('nxb_'), true);
  const body = JSON.parse(String(seen[0].init.body));
  assert.deepEqual(body, { model: 'omni_flash', mode: 't2v', prompt: 'drone shot over a neon city', duration: 8 });
  console.log('OK 1: request sesuai contoh dashboard (url, header x-api-key, body)');

  // 2) Key A kredit habis (402), key B berhasil. Nonaktifkan B dulu agar A pasti dicoba.
  let n = 0;
  keyPool.update('nexabot', b.id, { enabled: false });
  keyPool.update('nexabot', b.id, { enabled: true });
  // Pastikan A bukan dalam cooldown dari tes sebelumnya
  keyPool.markOk('nexabot', a.id);
  keyPool.markOk('nexabot', b.id);
  const r2 = await submitNexabotVideo({ prompt: 'x', duration: 5 }, async (_u, init) => {
    n += 1;
    // Panggilan pertama selalu kredit habis (key apa pun), panggilan kedua berhasil.
    if (n === 1) return new Response('{"ok":false,"error":"insufficient credits"}', { status: 402 });
    return ok({ ok: true, job_id: 'zz9', status: 'queued' });
  });
  assert.equal(r2.jobId, 'zz9');
  assert.equal(n, 2);
  console.log('OK 2: 402 -> pindah ke key kedua');

  // 3) Error validasi dari server (400) tidak failover
  let m = 0;
  await assert.rejects(
    submitNexabotVideo({ prompt: 'x', duration: 5 }, async () => {
      m += 1;
      return new Response('{"ok":false,"error":"bad duration"}', { status: 400 });
    }),
    (e: unknown) => e instanceof NexabotError && e.httpStatus === 400,
  );
  assert.equal(m, 1);
  console.log('OK 3: 400 tidak failover');

  // 4) Semua key kena 402 -> pesan jelas
  await assert.rejects(
    submitNexabotVideo({ prompt: 'x', duration: 5 }, async () => new Response('{"ok":false}', { status: 402 })),
    (e: unknown) => e instanceof NexabotError && e.httpStatus === 402 && /Kredit habis/.test(e.message),
  );
  console.log('OK 4: semua key kredit habis -> pesan jelas');

  // 5) Validasi input lokal (tanpa panggilan jaringan)
  let calls = 0;
  const noNet = async () => { calls += 1; return ok({}); };
  await assert.rejects(submitNexabotVideo({ prompt: '   ', duration: 5 }, noNet), NexabotError);
  await assert.rejects(submitNexabotVideo({ prompt: 'x', duration: 0 }, noNet), NexabotError);
  await assert.rejects(submitNexabotVideo({ prompt: 'x', duration: 2.5 }, noNet), NexabotError);
  assert.equal(calls, 0);
  console.log('OK 5: input tidak valid ditolak sebelum kirim');

  // 6) Tidak ada key aktif
  for (const k of keyPool.list('nexabot')) keyPool.remove('nexabot', k.id);
  await assert.rejects(submitNexabotVideo({ prompt: 'x', duration: 5 }, noNet), /Belum ada API key NEXABOT/);
  console.log('OK 6: tanpa key -> pesan setting env');

  console.log('\nSEMUA TES NEXABOT LULUS');
}
run().catch((e) => { console.error('GAGAL:', e); process.exit(1); });
