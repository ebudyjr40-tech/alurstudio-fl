import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

/**
 * Penyimpanan API key multi-akun.
 * File: <WORKSPACE>/settings/keys.json (ikut di-gitignore via .workspace/).
 * Key dari .env dipakai sebagai seed pertama jika file belum ada.
 */

export type PoolProvider = 'gemini' | 'elevenlabs' | 'cloudflare' | 'nexabot';

export interface KeyEntry {
  id: string;
  label: string;
  enabled: boolean;
  addedAt: string;
  /** gemini & elevenlabs */
  value?: string;
  /** cloudflare */
  accountId?: string;
  apiToken?: string;
  /** status runtime */
  cooldownUntil?: number;
  lastError?: string;
  lastUsedAt?: number;
}

type PoolFile = Record<PoolProvider, KeyEntry[]>;

const PROVIDERS: PoolProvider[] = ['gemini', 'elevenlabs', 'cloudflare', 'nexabot'];

class KeyPool {
  private file = '';
  private data: PoolFile = { gemini: [], elevenlabs: [], cloudflare: [], nexabot: [] };
  private cursor: Record<PoolProvider, number> = { gemini: 0, elevenlabs: 0, cloudflare: 0, nexabot: 0 };
  private ready = false;

  init(workspaceDir: string): void {
    const dir = path.resolve(workspaceDir, 'settings');
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'keys.json');

    if (fs.existsSync(this.file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<PoolFile>;
        for (const p of PROVIDERS) {
          this.data[p] = Array.isArray(parsed[p]) ? (parsed[p] as KeyEntry[]) : [];
        }
      } catch {
        console.error('[keyPool] keys.json rusak, dimulai dari kosong.');
      }
    } else {
      this.seedFromEnv();
      this.save();
    }
    this.ready = true;
  }

  /** Seed awal dari .env agar konfigurasi lama tetap berjalan. */
  private seedFromEnv(): void {
    const g = process.env.GEMINI_API_KEY?.trim();
    if (g) this.data.gemini.push(this.makeEntry('Dari .env', { value: g }));
    const nx = process.env.NEXABOT_API_KEY?.trim();
    if (nx) this.data.nexabot.push(this.makeEntry('Dari .env', { value: nx }));
    const e = process.env.ELEVENLABS_API_KEY?.trim();
    if (e) this.data.elevenlabs.push(this.makeEntry('Dari .env', { value: e }));
    const acc = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
    const tok = process.env.CLOUDFLARE_API_TOKEN?.trim();
    if (acc && tok) {
      this.data.cloudflare.push(this.makeEntry('Dari .env', { accountId: acc, apiToken: tok }));
    }
  }

  private makeEntry(label: string, fields: Partial<KeyEntry>): KeyEntry {
    return {
      id: crypto.randomBytes(6).toString('hex'),
      label: label.slice(0, 60) || 'Akun',
      enabled: true,
      addedAt: new Date().toISOString(),
      ...fields,
    };
  }

  private save(): void {
    if (!this.file) return;
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
  }

  list(provider: PoolProvider): KeyEntry[] {
    return this.data[provider].map((x) => ({ ...x }));
  }

  add(
    provider: PoolProvider,
    input: { label?: string; value?: string; accountId?: string; apiToken?: string },
  ): KeyEntry {
    const label = String(input.label || '').trim();
    let entry: KeyEntry;
    if (provider === 'cloudflare') {
      const accountId = String(input.accountId || '').trim();
      const apiToken = String(input.apiToken || '').trim();
      if (!/^[a-f0-9]{16,64}$/i.test(accountId)) {
        throw new Error('Account ID Cloudflare tidak valid (ID hex dari dashboard Cloudflare).');
      }
      if (apiToken.length < 20) throw new Error('API Token Cloudflare terlalu pendek.');
      entry = this.makeEntry(label || `CF ${accountId.slice(0, 6)}`, { accountId, apiToken });
    } else {
      const value = String(input.value || '').trim().replace(/^["']|["']$/g, '');
      if (value.length < 10) throw new Error('API key terlalu pendek.');
      entry = this.makeEntry(label || `Akun ${this.data[provider].length + 1}`, { value });
    }
    if (this.data[provider].some((x) => x.value && x.value === entry.value)) {
      throw new Error('API key ini sudah ada di daftar.');
    }
    this.data[provider].push(entry);
    this.save();
    return { ...entry };
  }

  update(provider: PoolProvider, id: string, patch: { label?: string; enabled?: boolean }): KeyEntry {
    const entry = this.find(provider, id);
    if (typeof patch.label === 'string' && patch.label.trim()) {
      entry.label = patch.label.trim().slice(0, 60);
    }
    if (typeof patch.enabled === 'boolean') entry.enabled = patch.enabled;
    this.save();
    return { ...entry };
  }

  remove(provider: PoolProvider, id: string): void {
    const before = this.data[provider].length;
    this.data[provider] = this.data[provider].filter((x) => x.id !== id);
    if (this.data[provider].length === before) throw new Error('Akun tidak ditemukan.');
    this.save();
  }

  /** Tandai key yang gagal (kuota habis / ditolak) agar dilewati sementara. */
  markFailure(provider: PoolProvider, id: string, reason: string, cooldownMs = 10 * 60_000): void {
    const entry = this.data[provider].find((x) => x.id === id);
    if (!entry) return;
    entry.lastError = reason.slice(0, 200);
    entry.cooldownUntil = Date.now() + cooldownMs;
    this.save();
  }

  markOk(provider: PoolProvider, id: string): void {
    const entry = this.data[provider].find((x) => x.id === id);
    if (!entry) return;
    entry.cooldownUntil = 0;
    entry.lastError = '';
    entry.lastUsedAt = Date.now();
  }

  /**
   * Ambil key berikutnya secara round-robin.
   * Melewati key yang nonaktif atau sedang cooldown. Jika semuanya cooldown,
   * tetap kembalikan yang paling cepat selesai cooldown-nya.
   */
  pick(provider: PoolProvider, exclude: string[] = []): KeyEntry | null {
    if (!this.ready) return null;
    const all = this.data[provider];
    const n = all.length;
    if (n === 0) return null;
    const now = Date.now();

    // Round-robin di atas SELURUH daftar: giliran tidak melompati akun yang sedang cooldown.
    // Akun yang nonaktif atau sudah dicoba (exclude) dilewati.
    const start = this.cursor[provider] % n;
    for (let k = 0; k < n; k += 1) {
      const idx = (start + k) % n;
      const e = all[idx];
      if (!e.enabled || exclude.includes(e.id)) continue;
      if (!e.cooldownUntil || e.cooldownUntil <= now) {
        this.cursor[provider] = (idx + 1) % n;
        e.lastUsedAt = now;
        return { ...e };
      }
    }

    // Semua akun yang tersisa sedang cooldown: pakai yang paling cepat selesai cooldown-nya.
    const cooling = all
      .filter((e) => e.enabled && !exclude.includes(e.id))
      .sort((a, b) => (a.cooldownUntil || 0) - (b.cooldownUntil || 0));
    if (cooling.length === 0) return null;
    cooling[0].lastUsedAt = now;
    return { ...cooling[0] };
  }

  hasAny(provider: PoolProvider): boolean {
    return this.data[provider].some((x) => x.enabled);
  }

  count(provider: PoolProvider): number {
    return this.data[provider].filter((x) => x.enabled).length;
  }

  private find(provider: PoolProvider, id: string): KeyEntry {
    const entry = this.data[provider].find((x) => x.id === id);
    if (!entry) throw new Error('Akun tidak ditemukan.');
    return entry;
  }
}

export const keyPool = new KeyPool();

/** Mask nilai rahasia: tampilkan 4 karakter awal & akhir saja. */
export function maskSecret(value: string | undefined): string {
  const v = String(value || '');
  if (!v) return '';
  if (v.length <= 8) return '••••';
  return `${v.slice(0, 4)}••••${v.slice(-4)}`;
}

/* ---------- Variabel env lain (Telegram, Meta, YouTube, APP_URL) ---------- */

export interface EnvField {
  key: string;
  label: string;
  group: string;
  secret: boolean;
  hint: string;
}

export const EDITABLE_ENV_FIELDS: EnvField[] = [
  { key: 'APP_URL', label: 'URL aplikasi', group: 'Umum', secret: false, hint: 'Alamat tempat aplikasi ini dibuka, dipakai untuk callback YouTube.' },
  { key: 'TELEGRAM_BOT_TOKEN', label: 'Telegram Bot Token', group: 'Telegram', secret: true, hint: 'Dari @BotFather.' },
  { key: 'TELEGRAM_CHAT_ID', label: 'Telegram Chat ID', group: 'Telegram', secret: false, hint: 'Chat atau channel tujuan render.' },
  { key: 'META_ACCESS_TOKEN', label: 'Meta Access Token', group: 'Meta', secret: true, hint: 'Token Graph API untuk Facebook/Instagram.' },
  { key: 'META_FB_PAGE_ID', label: 'Facebook Page ID', group: 'Meta', secret: false, hint: 'Halaman default untuk posting.' },
  { key: 'META_IG_USER_ID', label: 'Instagram User ID', group: 'Meta', secret: false, hint: 'Akun IG Business/Creator default.' },
  { key: 'YOUTUBE_CLIENT_ID', label: 'YouTube Client ID', group: 'YouTube', secret: false, hint: 'OAuth client dari Google Cloud Console.' },
  { key: 'YOUTUBE_CLIENT_SECRET', label: 'YouTube Client Secret', group: 'YouTube', secret: true, hint: 'Secret OAuth client.' },
  { key: 'YOUTUBE_ACCESS_TOKEN', label: 'YouTube Access Token (cadangan)', group: 'YouTube', secret: true, hint: 'Opsional, dipakai jika login OAuth belum tersedia.' },
];

const ALLOWED_ENV_KEYS = new Set(EDITABLE_ENV_FIELDS.map((f) => f.key));
let envFile = '';

export function loadStoredEnv(workspaceDir: string): void {
  const dir = path.resolve(workspaceDir, 'settings');
  fs.mkdirSync(dir, { recursive: true });
  envFile = path.join(dir, 'env.json');
  if (!fs.existsSync(envFile)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(envFile, 'utf8')) as Record<string, string>;
    for (const [k, v] of Object.entries(parsed)) {
      if (ALLOWED_ENV_KEYS.has(k) && typeof v === 'string' && v.trim()) process.env[k] = v.trim();
    }
  } catch {
    console.error('[settings] env.json rusak, diabaikan.');
  }
}

export function readEnvValues(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of ALLOWED_ENV_KEYS) out[k] = process.env[k] || '';
  return out;
}

export function writeEnvValues(values: Record<string, unknown>): void {
  if (!envFile) throw new Error('Penyimpanan env belum siap.');
  const current: Record<string, string> = {};
  try {
    if (fs.existsSync(envFile)) Object.assign(current, JSON.parse(fs.readFileSync(envFile, 'utf8')));
  } catch {
    /* abaikan file rusak, akan ditimpa */
  }
  for (const [k, raw] of Object.entries(values)) {
    if (!ALLOWED_ENV_KEYS.has(k)) continue;
    const v = typeof raw === 'string' ? raw.trim() : '';
    if (v) {
      current[k] = v;
      process.env[k] = v;
    } else {
      delete current[k];
      delete process.env[k];
    }
  }
  const tmp = `${envFile}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(current, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, envFile);
}
