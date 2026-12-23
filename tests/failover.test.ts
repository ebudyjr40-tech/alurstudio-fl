import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { keyPool } from '../server/keyPool';
import { cloudflareRunWithFailover, elevenLabsFetchWithFailover } from '../server/failover';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-'));
keyPool.init(dir);

const el1 = keyPool.add('elevenlabs', { label: 'A', value: 'sk_aaaaaaaaaaaaaaaaaaaa' });
const el2 = keyPool.add('elevenlabs', { label: 'B', value: 'sk_bbbbbbbbbbbbbbbbbbbb' });
keyPool.add('cloudflare', { label: 'CF1', accountId: 'a'.repeat(32), apiToken: 'tok_'.padEnd(30, 'x') });
keyPool.add('cloudflare', { label: 'CF2', accountId: 'b'.repeat(32), apiToken: 'tok2_'.padEnd(30, 'y') });

async function run() {
  // 1) ElevenLabs: key pertama kena 429, key kedua berhasil
  let calls: string[] = [];
  const r1 = await elevenLabsFetchWithFailover(async (key) => {
    calls.push(key);
    return key.startsWith('sk_aaa')
      ? new Response('{"detail":"quota"}', { status: 429 })
      : new Response('audio', { status: 200 });
  });
  assert.equal(r1.response.status, 200, 'harus berhasil di key kedua');
  assert.equal(calls.length, 2, 'harus mencoba dua key');
  assert.equal(r1.keyId, el2.id);
  assert.ok(keyPool.list('elevenlabs').find((x) => x.id === el1.id)!.cooldownUntil! > Date.now(), 'key A harus cooldown');
  console.log('OK 1: ElevenLabs failover 429 -> key kedua');

  // 2) ElevenLabs: key A cooldown, panggilan berikut langsung pakai B
  calls = [];
  const r2 = await elevenLabsFetchWithFailover(async (key) => { calls.push(key); return new Response('audio', { status: 200 }); });
  assert.equal(r2.keyId, el2.id);
  assert.equal(calls.length, 1, 'key cooldown tidak boleh dicoba');
  console.log('OK 2: key cooldown dilewati');

  // 3) ElevenLabs: error 500 tidak memicu failover
  calls = [];
  keyPool.update('elevenlabs', el1.id, { enabled: true });
  const r3 = await elevenLabsFetchWithFailover(async (key) => { calls.push(key); return new Response('{"detail":"server"}', { status: 500 }); });
  assert.equal(r3.response.status, 500);
  assert.equal(calls.length, 1, 'error 500 tidak boleh failover');
  console.log('OK 3: error non-kuota tidak failover');

  // 4) ElevenLabs: semua key ditolak -> respons terakhir dengan body utuh
  for (const f of keyPool.list('elevenlabs')) keyPool.remove('elevenlabs', f.id);
  keyPool.add('elevenlabs', { label: 'X', value: 'sk_xxxxxxxxxxxxxxxxxxxx' });
  keyPool.add('elevenlabs', { label: 'Y', value: 'sk_yyyyyyyyyyyyyyyyyyyy' });
  const r4 = await elevenLabsFetchWithFailover(async () => new Response('{"detail":"invalid"}', { status: 401 }));
  assert.equal(r4.response.status, 401);
  assert.equal(await r4.response.text(), '{"detail":"invalid"}', 'body harus tetap terbaca');
  console.log('OK 4: semua key gagal -> respons terakhir utuh');

  // 5) Cloudflare: akun pertama 429, akun kedua kirim gambar
  const urls: string[] = [];
  const form = new FormData();
  const res5 = await cloudflareRunWithFailover('@cf/model', form, async (url) => {
    urls.push(url);
    if (url.includes('a'.repeat(32))) {
      return new Response('{"success":false,"errors":[{"message":"daily free allocation exceeded"}]}', { status: 429 });
    }
    return new Response(new Uint8Array([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } });
  });
  assert.equal(res5.status, 200);
  assert.equal(res5.headers.get('content-type'), 'image/png');
  assert.equal(urls.length, 2);
  assert.ok(urls[1].includes('b'.repeat(32)), 'harus pindah ke akun kedua');
  console.log('OK 5: Cloudflare kuota habis -> akun kedua menghasilkan gambar');

  // 6) Cloudflare: error validasi (400, bukan kuota) tidak failover
  const urls6: string[] = [];
  const res6 = await cloudflareRunWithFailover('@cf/model', form, async (url) => {
    urls6.push(url);
    return new Response('{"success":false,"errors":[{"message":"invalid prompt"}]}', { status: 400, headers: { 'content-type': 'application/json' } });
  });
  assert.equal(res6.status, 400);
  assert.equal(urls6.length, 1, 'error prompt tidak boleh failover');
  assert.match(await res6.text(), /invalid prompt/);
  console.log('OK 6: error validasi tidak failover');

  // 7) Cloudflare: 200 JSON diteruskan apa adanya
  const res7 = await cloudflareRunWithFailover('@cf/model', form, async () =>
    new Response('{"success":true,"result":{}}', { status: 200, headers: { 'content-type': 'application/json' } }));
  assert.equal(res7.status, 200);
  assert.match(await res7.text(), /success/);
  console.log('OK 7: respons JSON sukses diteruskan');

  console.log('\nSEMUA TES LULUS');
}

run().catch((e) => { console.error('GAGAL:', e); process.exit(1); });
