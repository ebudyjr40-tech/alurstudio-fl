import { keyPool } from './keyPool';

export type FetchResponse = globalThis.Response;

/** Salin header tanpa content-length/encoding agar aman dibungkus ulang sebagai FetchResponse. */
export function cloneResponseFromText(text: string, res: FetchResponse): FetchResponse {
  const headers = new Headers(res.headers);
  headers.delete('content-length');
  headers.delete('content-encoding');
  return new globalThis.Response(text, { status: res.status, headers });
}

/**
 * ElevenLabs: coba key berikutnya jika kena kuota (429), key ditolak (401/403).
 * Key yang gagal masuk cooldown di keyPool. Error lain langsung dikembalikan.
 */
export async function elevenLabsFetchWithFailover(
  send: (apiKey: string) => Promise<FetchResponse>,
): Promise<{ response: FetchResponse; keyId: string }> {
  const tried: string[] = [];
  let last: { response: FetchResponse; keyId: string } | null = null;
  for (let i = 0; i < Math.max(1, keyPool.count('elevenlabs')); i += 1) {
    const entry = keyPool.pick('elevenlabs', tried);
    if (!entry?.value) break;
    tried.push(entry.id);
    const res = await send(entry.value);
    if (res.ok) {
      keyPool.markOk('elevenlabs', entry.id);
      return { response: res, keyId: entry.id };
    }
    if (res.status === 401 || res.status === 403 || res.status === 429) {
      const text = await res.text();
      keyPool.markFailure(
        'elevenlabs',
        entry.id,
        `HTTP ${res.status}: ${text.slice(0, 160)}`,
        res.status === 429 ? 10 * 60_000 : 60 * 60_000,
      );
      last = { response: cloneResponseFromText(text, res), keyId: entry.id };
      continue;
    }
    return { response: res, keyId: entry.id };
  }
  if (last) return last;
  throw new Error('Tidak ada API key ElevenLabs yang aktif. Tambahkan key di menu Setting Env.');
}

/**
 * Cloudflare Workers AI: coba akun berikutnya jika kuota habis / token ditolak.
 * Deteksi kuota dari status (429/401/403) atau kata kunci di pesan error.
 */
export async function cloudflareRunWithFailover(
  modelId: string,
  form: FormData,
  doFetch: (url: string, init: RequestInit) => Promise<FetchResponse> = (u, i) => fetch(u, i),
): Promise<FetchResponse> {
  const tried: string[] = [];
  let last: FetchResponse | null = null;
  for (let i = 0; i < Math.max(1, keyPool.count('cloudflare')); i += 1) {
    const entry = keyPool.pick('cloudflare', tried);
    if (!entry?.accountId || !entry.apiToken) break;
    tried.push(entry.id);
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(entry.accountId)}/ai/run/${modelId}`;
    const res = await doFetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${entry.apiToken}` },
      body: form,
      signal: AbortSignal.timeout(105_000),
    });
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (res.ok && contentType.startsWith('image/')) {
      keyPool.markOk('cloudflare', entry.id);
      return res;
    }
    const text = await res.text();
    const quotaHint = /quota|allocation|neuron|rate limit|exceeded/i.test(text);
    const shouldFailover =
      res.status === 429 || res.status === 401 || res.status === 403 || (res.status >= 400 && quotaHint);
    if (shouldFailover) {
      // Kuota harian (neurons) reset tengah malam UTC: akun tidak perlu dicoba lagi sebelum itu.
      const cooldown = quotaHint
        ? msUntilUtcMidnight()
        : res.status === 429
          ? 10 * 60_000
          : 60 * 60_000;
      keyPool.markFailure('cloudflare', entry.id, `HTTP ${res.status}: ${text.slice(0, 160)}`, cooldown);
      last = cloneResponseFromText(text, res);
      continue;
    }
    // Sukses berupa JSON atau error lain: teruskan apa adanya agar ditangani route.
    keyPool.markOk('cloudflare', entry.id);
    return cloneResponseFromText(text, res);
  }
  if (last) return last;
  throw new Error('Tidak ada akun Cloudflare yang aktif. Tambahkan di menu Setting Env.');
}

/** Milidetik sampai reset kuota harian berikutnya (00:05 UTC) . */
export function msUntilUtcMidnight(now: number = Date.now()): number {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 5, 0);
  return next - now;
}
