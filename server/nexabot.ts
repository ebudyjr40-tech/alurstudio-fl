import { keyPool } from './keyPool';
import type { FetchResponse } from './failover';

/**
 * Klien NEXABOT (https://nexabot.id).
 * Yang sudah dikonfirmasi dari dashboard API:
 *   - POST {base}/api/v1/api
 *   - Header: x-api-key: <key>  (juga menerima Authorization: Bearer)
 *   - Body: { model, mode, prompt, duration }
 *   - Respons sukses: { ok: true, job_id, status: "queued" }
 * Endpoint cek status job dan ambil hasil belum didokumentasikan di sini.
 */

export const NEXABOT_BASE_URL = 'https://nexabot.id';
export const NEXABOT_SUBMIT_PATH = '/api/v1/api';

export interface NexabotVideoRequest {
  prompt: string;
  duration: number;
  mode?: 't2v';
  model?: string;
}

export interface NexabotSubmitResult {
  jobId: string;
  status: string;
  keyId: string;
}

export class NexabotError extends Error {
  constructor(
    public readonly httpStatus: number,
    public readonly body: string,
    message: string,
  ) {
    super(message);
    this.name = 'NexabotError';
  }
}

type FetchFn = (url: string, init: RequestInit) => Promise<FetchResponse>;

function validate(req: NexabotVideoRequest): void {
  const prompt = String(req.prompt || '').trim();
  if (!prompt) throw new NexabotError(400, '', 'Prompt video wajib diisi.');
  if (prompt.length > 2000) throw new NexabotError(400, '', 'Prompt terlalu panjang (maks 2000 karakter).');
  if (!Number.isInteger(req.duration) || req.duration < 1 || req.duration > 60) {
    throw new NexabotError(400, '', 'Durasi harus bilangan bulat 1–60 detik.');
  }
}

/**
 * Kirim job video. Pindah ke key lain jika key ditolak (401/403),
 * kredit habis atau belum aktif (402), atau kena limit (429).
 */
export async function submitNexabotVideo(
  req: NexabotVideoRequest,
  doFetch: FetchFn = (u, i) => fetch(u, i),
): Promise<NexabotSubmitResult> {
  validate(req);
  const tried: string[] = [];
  let lastStatus = 0;
  let lastBody = '';

  for (let i = 0; i < Math.max(1, keyPool.count('nexabot')); i += 1) {
    const entry = keyPool.pick('nexabot', tried);
    if (!entry?.value) break;
    tried.push(entry.id);

    const res = await doFetch(`${NEXABOT_BASE_URL}${NEXABOT_SUBMIT_PATH}`, {
      method: 'POST',
      headers: {
        'x-api-key': entry.value,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: req.model || 'omni_flash',
        mode: req.mode || 't2v',
        prompt: String(req.prompt).trim(),
        duration: req.duration,
      }),
      signal: AbortSignal.timeout(60_000),
    });

    const text = await res.text();
    let parsed: { ok?: boolean; job_id?: string; status?: string } = {};
    try {
      parsed = text ? (JSON.parse(text) as typeof parsed) : {};
    } catch {
      parsed = {};
    }

    if (res.ok && parsed.ok !== false && parsed.job_id) {
      keyPool.markOk('nexabot', entry.id);
      return { jobId: String(parsed.job_id), status: String(parsed.status || 'queued'), keyId: entry.id };
    }

    if (res.status === 401 || res.status === 403 || res.status === 402 || res.status === 429) {
      const cooldown = res.status === 429 ? 10 * 60_000 : 60 * 60_000;
      keyPool.markFailure('nexabot', entry.id, `HTTP ${res.status}: ${text.slice(0, 160)}`, cooldown);
      lastStatus = res.status;
      lastBody = text;
      continue;
    }

    throw new NexabotError(res.status || 500, text, `NEXABOT menolak request (HTTP ${res.status}).`);
  }

  if (lastStatus) {
    const hint =
      lastStatus === 402
        ? 'Kredit habis atau API Unlimited belum aktif di semua akun.'
        : 'Semua key NEXABOT ditolak atau mencapai limit.';
    throw new NexabotError(lastStatus, lastBody, hint);
  }
  throw new NexabotError(
    400,
    '',
    'Belum ada API key NEXABOT yang aktif. Tambahkan key di menu Setting Env.',
  );
}
