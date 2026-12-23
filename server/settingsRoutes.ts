import type { Express, NextFunction, Request, Response } from 'express';
import {
  EDITABLE_ENV_FIELDS,
  keyPool,
  maskSecret,
  readEnvValues,
  writeEnvValues,
  type KeyEntry,
  type PoolProvider,
} from './keyPool';

const PROVIDERS: PoolProvider[] = ['gemini', 'elevenlabs', 'cloudflare', 'nexabot'];
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/**
 * Akses pengaturan dibatasi:
 * - Jika ADMIN_TOKEN diisi, wajib kirim header x-admin-token yang sama.
 * - Jika tidak diisi, hanya boleh dari alamat lokal (127.0.0.1 / ::1).
 * Ini mencegah orang lain di jaringan mengubah atau melihat key Anda.
 */
function settingsGuard(req: Request, res: Response, next: NextFunction): void {
  const adminToken = (process.env.ADMIN_TOKEN || '').trim();
  if (adminToken) {
    if (req.header('x-admin-token') === adminToken) return next();
    res.status(401).json({ error: 'Token admin salah atau belum dikirim.' });
    return;
  }
  const remote = req.socket.remoteAddress || '';
  if (LOOPBACK.has(remote)) return next();
  res.status(403).json({
    error: 'Pengaturan hanya bisa diakses dari komputer server. Isi ADMIN_TOKEN di .env untuk akses jarak jauh.',
  });
}

function publicKey(provider: PoolProvider, e: KeyEntry) {
  const now = Date.now();
  const cooling = Boolean(e.cooldownUntil && e.cooldownUntil > now);
  return {
    id: e.id,
    label: e.label,
    enabled: e.enabled,
    addedAt: e.addedAt,
    masked:
      provider === 'cloudflare'
        ? `acc ${maskSecret(e.accountId)} · token ${maskSecret(e.apiToken)}`
        : maskSecret(e.value),
    status: !e.enabled ? 'nonaktif' : cooling ? 'cooldown' : 'siap',
    cooldownUntil: cooling ? e.cooldownUntil : null,
    lastError: e.lastError || '',
    lastUsedAt: e.lastUsedAt || null,
  };
}

function parseProvider(raw: unknown): PoolProvider | null {
  return PROVIDERS.includes(raw as PoolProvider) ? (raw as PoolProvider) : null;
}

async function testKey(provider: PoolProvider, e: KeyEntry): Promise<{ ok: boolean; message: string }> {
  const timeout = AbortSignal.timeout(15_000);
  try {
    if (provider === 'gemini') {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', {
        headers: { 'x-goog-api-key': e.value || '' },
        signal: timeout,
      });
      return r.ok
        ? { ok: true, message: 'Key Gemini valid.' }
        : { ok: false, message: `Gemini menolak key (HTTP ${r.status}).` };
    }
    if (provider === 'elevenlabs') {
      const r = await fetch('https://api.elevenlabs.io/v1/user', {
        headers: { 'xi-api-key': e.value || '' },
        signal: timeout,
      });
      if (r.status === 401 || r.status === 403) {
        return { ok: false, message: `ElevenLabs menolak key (HTTP ${r.status}). Cek izin "Text to Speech" dan "Voices".` };
      }
      const data = (await r.json().catch(() => ({}))) as { subscription?: { character_count?: number; character_limit?: number } };
      const used = data.subscription?.character_count ?? 0;
      const limit = data.subscription?.character_limit ?? 0;
      return { ok: r.ok, message: r.ok ? `Key ElevenLabs valid. Pemakaian: ${used}/${limit} karakter.` : `ElevenLabs HTTP ${r.status}.` };
    }
    if (provider === 'nexabot') {
      // Belum ada endpoint cek saldo yang terdokumentasi; hanya validasi format agar tidak membuang kredit.
      const ok = /^nxb_[a-z0-9]{16,}$/i.test(e.value || '');
      return ok
        ? { ok: true, message: 'Format key NEXABOT valid. Tes koneksi penuh belum tersedia, key diuji saat dipakai.' }
        : { ok: false, message: 'Format key NEXABOT tidak valid (harus diawali nxb_).' };
    }
    // cloudflare: verifikasi token, lalu coba endpoint akun
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(e.accountId || '')}/tokens/verify`, {
      headers: { Authorization: `Bearer ${e.apiToken || ''}` },
      signal: timeout,
    });
    const data = (await r.json().catch(() => ({}))) as { success?: boolean; result?: { status?: string } };
    if (r.ok && data.success) {
      return { ok: true, message: `Token Cloudflare valid (status: ${data.result?.status || 'active'}).` };
    }
    return { ok: false, message: `Cloudflare menolak token atau Account ID (HTTP ${r.status}).` };
  } catch (err) {
    return { ok: false, message: `Gagal menghubungi server: ${err instanceof Error ? err.message : 'tidak diketahui'}` };
  }
}

export function registerSettingsRoutes(app: Express): void {
  const base = '/api/settings';
  app.use(base, settingsGuard);

  app.get(`${base}/keys`, (_req, res) => {
    const out: Record<string, unknown> = {};
    for (const p of PROVIDERS) out[p] = keyPool.list(p).map((e) => publicKey(p, e));
    res.setHeader('Cache-Control', 'no-store');
    res.json(out);
  });

  app.post(`${base}/keys/:provider`, (req, res) => {
    const provider = parseProvider(req.params.provider);
    if (!provider) return void res.status(400).json({ error: 'Provider tidak dikenal.' });
    try {
      const entry = keyPool.add(provider, (req.body || {}) as Record<string, string>);
      res.json({ ok: true, key: publicKey(provider, entry) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menambah key.' });
    }
  });

  app.patch(`${base}/keys/:provider/:id`, (req, res) => {
    const provider = parseProvider(req.params.provider);
    if (!provider) return void res.status(400).json({ error: 'Provider tidak dikenal.' });
    try {
      const body = (req.body || {}) as { label?: string; enabled?: boolean };
      const entry = keyPool.update(provider, req.params.id, body);
      res.json({ ok: true, key: publicKey(provider, entry) });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Gagal mengubah key.' });
    }
  });

  app.delete(`${base}/keys/:provider/:id`, (req, res) => {
    const provider = parseProvider(req.params.provider);
    if (!provider) return void res.status(400).json({ error: 'Provider tidak dikenal.' });
    try {
      keyPool.remove(provider, req.params.id);
      res.json({ ok: true });
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Gagal menghapus key.' });
    }
  });

  app.post(`${base}/keys/:provider/:id/test`, async (req, res) => {
    const provider = parseProvider(req.params.provider);
    if (!provider) return void res.status(400).json({ error: 'Provider tidak dikenal.' });
    const entry = keyPool.list(provider).find((x) => x.id === req.params.id);
    if (!entry) return void res.status(404).json({ error: 'Akun tidak ditemukan.' });
    const result = await testKey(provider, entry);
    if (result.ok) keyPool.markOk(provider, entry.id);
    else keyPool.markFailure(provider, entry.id, result.message, 60_000);
    res.json(result);
  });

  app.get(`${base}/env`, (_req, res) => {
    const values = readEnvValues();
    const fields = EDITABLE_ENV_FIELDS.map((f) => ({
      ...f,
      value: f.secret ? '' : values[f.key],
      isSet: Boolean(values[f.key]),
      maskedValue: f.secret ? maskSecret(values[f.key]) : '',
    }));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ fields });
  });

  app.put(`${base}/env`, (req, res) => {
    try {
      const body = (req.body || {}) as { values?: Record<string, unknown> };
      writeEnvValues(body.values || {});
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal menyimpan env.' });
    }
  });
}
