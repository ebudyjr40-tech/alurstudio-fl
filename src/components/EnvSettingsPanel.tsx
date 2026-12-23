import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, KeyRound, Plus, RefreshCw, Save, Trash2, X, XCircle } from 'lucide-react';

type Provider = 'gemini' | 'elevenlabs' | 'cloudflare' | 'nexabot';

interface KeyRow {
  id: string;
  label: string;
  enabled: boolean;
  masked: string;
  status: 'siap' | 'cooldown' | 'nonaktif';
  cooldownUntil: number | null;
  lastError: string;
}

interface EnvField {
  key: string;
  label: string;
  group: string;
  secret: boolean;
  hint: string;
  value: string;
  isSet: boolean;
  maskedValue: string;
}

type KeysState = Record<Provider, KeyRow[]>;

const PROVIDER_META: Record<Provider, { title: string; help: string; free: string }> = {
  gemini: {
    title: 'Gemini API',
    help: 'Dipakai untuk naskah, prompt, dan TTS. Ambil key di Google AI Studio (aistudio.google.com > Get API key).',
    free: 'Gratis untuk teks dan TTS dengan batas harian. Generate gambar Gemini biasanya butuh billing.',
  },
  elevenlabs: {
    title: 'ElevenLabs',
    help: 'Dipakai untuk voice-over ElevenLabs. Ambil key di elevenlabs.io > Profile > API Keys.',
    free: 'Paket gratis punya kuota karakter bulanan. Beberapa IP server cloud bisa diblokir.',
  },
  nexabot: {
    title: 'NEXABOT (generate video)',
    help: 'API key dari nexabot.id. Butuh kredit atau paket API Unlimited yang aktif.',
    free: 'Berbayar. Cek saldo dan paket di dashboard NEXABOT sebelum mencoba.',
  },
  cloudflare: {
    title: 'Cloudflare Workers AI (FLUX)',
    help: 'Butuh Account ID dan API Token (izin Workers AI Read/Write). Ambil di dash.cloudflare.com.',
    free: 'Ada kuota gratis harian untuk Workers AI. Cek di dashboard Cloudflare.',
  },
};

const PROVIDERS: Provider[] = ['gemini', 'elevenlabs', 'cloudflare', 'nexabot'];

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api/settings${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers || {}) },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function StatusBadge({ status }: { status: KeyRow['status'] }) {
  const cls =
    status === 'siap'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : status === 'cooldown'
        ? 'bg-amber-50 text-amber-700 border-amber-200'
        : 'bg-slate-100 text-slate-500 border-slate-200';
  const text = status === 'siap' ? 'Siap' : status === 'cooldown' ? 'Cooldown' : 'Nonaktif';
  return <span className={`text-[10px] px-1.5 py-0.5 rounded border font-medium ${cls}`}>{text}</span>;
}

function KeysTab({ onNotify }: { onNotify: (msg: string, ok: boolean) => void }) {
  const [keys, setKeys] = useState<KeysState | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [form, setForm] = useState<Record<Provider, { label: string; value: string; accountId: string; apiToken: string }>>({
    gemini: { label: '', value: '', accountId: '', apiToken: '' },
    elevenlabs: { label: '', value: '', accountId: '', apiToken: '' },
    cloudflare: { label: '', value: '', accountId: '', apiToken: '' },
    nexabot: { label: '', value: '', accountId: '', apiToken: '' },
  });

  const load = useCallback(async () => {
    try {
      setKeys(await api<KeysState>('/keys'));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat key.', false);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const addKey = async (p: Provider) => {
    const f = form[p];
    setBusy(`add-${p}`);
    try {
      const body = p === 'cloudflare' ? { label: f.label, accountId: f.accountId, apiToken: f.apiToken } : { label: f.label, value: f.value };
      await api(`/keys/${p}`, { method: 'POST', body: JSON.stringify(body) });
      setForm((prev) => ({ ...prev, [p]: { label: '', value: '', accountId: '', apiToken: '' } }));
      onNotify(`${PROVIDER_META[p].title}: akun ditambahkan.`, true);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menambah key.', false);
    } finally {
      setBusy('');
    }
  };

  const toggle = async (p: Provider, row: KeyRow) => {
    try {
      await api(`/keys/${p}/${row.id}`, { method: 'PATCH', body: JSON.stringify({ enabled: !row.enabled }) });
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mengubah status.', false);
    }
  };

  const remove = async (p: Provider, row: KeyRow) => {
    if (!window.confirm(`Hapus akun "${row.label}" dari ${PROVIDER_META[p].title}?`)) return;
    try {
      await api(`/keys/${p}/${row.id}`, { method: 'DELETE' });
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menghapus.', false);
    }
  };

  const test = async (p: Provider, row: KeyRow) => {
    setBusy(`test-${row.id}`);
    try {
      const r = await api<{ ok: boolean; message: string }>(`/keys/${p}/${row.id}/test`, { method: 'POST' });
      onNotify(r.message, r.ok);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Tes gagal.', false);
    } finally {
      setBusy('');
    }
  };

  if (!keys) return <p className="text-sm text-slate-500 py-6">Memuat…</p>;

  return (
    <div className="space-y-5">
      <p className="text-xs text-slate-500">
        Tambahkan beberapa akun untuk satu layanan. Sistem akan bergantian memakai key secara otomatis, dan melewati key yang
        kena kuota (cooldown 10 menit).
      </p>

      {PROVIDERS.map((p) => {
        const meta = PROVIDER_META[p];
        const rows = keys[p];
        const f = form[p];
        const isCf = p === 'cloudflare';
        const canAdd = isCf ? Boolean(f.accountId && f.apiToken) : Boolean(f.value);
        return (
          <section key={p} className="rounded-xl border border-slate-200 p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                  <KeyRound className="w-4 h-4 text-slate-500" /> {meta.title}
                  <span className="text-[11px] font-normal text-slate-500">({rows.filter((r) => r.enabled).length} aktif)</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{meta.help}</p>
                <p className="text-[11px] text-emerald-700 mt-0.5">{meta.free}</p>
              </div>
            </div>

            <div className="mt-3 space-y-2">
              {rows.length === 0 && <p className="text-xs text-slate-400 italic">Belum ada akun.</p>}
              {rows.map((row) => (
                <div key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-50 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-slate-800 truncate">{row.label}</span>
                      <StatusBadge status={row.status} />
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 truncate">{row.masked}</div>
                    {row.lastError && <div className="text-[11px] text-amber-700 truncate">{row.lastError}</div>}
                  </div>
                  <button
                    type="button"
                    onClick={() => test(p, row)}
                    disabled={busy === `test-${row.id}`}
                    className="px-2 py-1 text-xs rounded-md border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50"
                  >
                    {busy === `test-${row.id}` ? 'Menguji…' : 'Tes'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toggle(p, row)}
                    className="px-2 py-1 text-xs rounded-md border border-slate-300 bg-white hover:bg-slate-100"
                  >
                    {row.enabled ? 'Nonaktifkan' : 'Aktifkan'}
                  </button>
                  <button
                    type="button"
                    onClick={() => remove(p, row)}
                    aria-label={`Hapus ${row.label}`}
                    className="p-1.5 rounded-md text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              <input
                value={f.label}
                onChange={(e) => setForm((prev) => ({ ...prev, [p]: { ...prev[p], label: e.target.value } }))}
                placeholder="Nama akun (mis. Akun Budi)"
                className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              {isCf ? (
                <input
                  value={f.accountId}
                  onChange={(e) => setForm((prev) => ({ ...prev, [p]: { ...prev[p], accountId: e.target.value } }))}
                  placeholder="Account ID"
                  className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              ) : (
                <input
                  type="password"
                  value={f.value}
                  onChange={(e) => setForm((prev) => ({ ...prev, [p]: { ...prev[p], value: e.target.value } }))}
                  placeholder={p === 'gemini' ? 'API key Gemini (AIza…)' : p === 'nexabot' ? 'API key NEXABOT (nxb_…)' : 'API key ElevenLabs (sk_…)'}
                  className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                  autoComplete="off"
                />
              )}
              {isCf && (
                <input
                  type="password"
                  value={f.apiToken}
                  onChange={(e) => setForm((prev) => ({ ...prev, [p]: { ...prev[p], apiToken: e.target.value } }))}
                  placeholder="API Token Workers AI"
                  className="px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg sm:col-span-2"
                  autoComplete="off"
                />
              )}
            </div>
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                disabled={!canAdd || busy === `add-${p}`}
                onClick={() => addKey(p)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-40"
              >
                <Plus className="w-3.5 h-3.5" /> Tambah akun
              </button>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function EnvTab({ onNotify }: { onNotify: (msg: string, ok: boolean) => void }) {
  const [fields, setFields] = useState<EnvField[] | null>(null);
  const [edits, setEdits] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api<{ fields: EnvField[] }>('/env');
      setFields(r.fields);
      setEdits({});
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal memuat env.', false);
    }
  }, [onNotify]);

  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    try {
      await api('/env', { method: 'PUT', body: JSON.stringify({ values: edits }) });
      onNotify('Variabel env disimpan dan langsung dipakai.', true);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyimpan.', false);
    } finally {
      setSaving(false);
    }
  };

  if (!fields) return <p className="text-sm text-slate-500 py-6">Memuat…</p>;
  const groups = Array.from(new Set(fields.map((f) => f.group)));
  const changed = Object.keys(edits).length > 0;

  return (
    <div className="space-y-5">
      <p className="text-xs text-slate-500">
        Isi hanya yang ingin diubah. Untuk rahasia, kosongkan kolom agar nilai lama tetap dipakai. Tekan &quot;Hapus nilai&quot; untuk
        menghapusnya.
      </p>
      {groups.map((g) => (
        <section key={g} className="rounded-xl border border-slate-200 p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">{g}</h3>
          {fields
            .filter((f) => f.group === g)
            .map((f) => {
              const edited = Object.prototype.hasOwnProperty.call(edits, f.key);
              return (
                <div key={f.key} className="grid gap-1.5 sm:grid-cols-[200px_1fr] sm:items-start">
                  <div>
                    <div className="text-xs font-medium text-slate-700">{f.label}</div>
                    <div className="text-[10px] font-mono text-slate-400">{f.key}</div>
                  </div>
                  <div className="space-y-1">
                    <div className="flex gap-2">
                      <input
                        type={f.secret ? 'password' : 'text'}
                        value={edited ? edits[f.key] ?? '' : f.secret ? '' : f.value}
                        placeholder={f.secret ? (f.isSet ? `Tersimpan: ${f.maskedValue} (kosongkan = tidak diubah)` : 'Belum diisi') : 'Belum diisi'}
                        onChange={(e) =>
                          setEdits((prev) => {
                            const next = { ...prev };
                            // Rahasia yang dikosongkan kembali = tidak diubah (bukan dihapus).
                            if (f.secret && e.target.value === '') delete next[f.key];
                            else next[f.key] = e.target.value;
                            return next;
                          })
                        }
                        className="flex-1 px-3 py-1.5 text-sm font-mono border border-slate-300 rounded-lg"
                        autoComplete="off"
                      />
                      {f.isSet && (
                        <button
                          type="button"
                          onClick={() => setEdits((prev) => ({ ...prev, [f.key]: null }))}
                          className="px-2 text-xs rounded-md border border-rose-200 text-rose-600 hover:bg-rose-50"
                        >
                          Hapus nilai
                        </button>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">{f.hint}</p>
                  </div>
                </div>
              );
            })}
        </section>
      ))}
      <div className="flex justify-end gap-2">
        {changed && (
          <button
            type="button"
            onClick={() => setEdits({})}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-slate-300 bg-white hover:bg-slate-100"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Batalkan
          </button>
        )}
        <button
          type="button"
          disabled={!changed || saving}
          onClick={save}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-40"
        >
          <Save className="w-3.5 h-3.5" /> {saving ? 'Menyimpan…' : 'Simpan env'}
        </button>
      </div>
    </div>
  );
}

export function EnvSettingsPanel({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [tab, setTab] = useState<'keys' | 'env'>('keys');
  const [toast, setToast] = useState<{ msg: string; ok: boolean } | null>(null);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [toast]);

  if (!open) return null;

  const notify = (msg: string, ok: boolean) => setToast({ msg, ok });

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto bg-white rounded-2xl border border-slate-200 shadow-2xl">
        <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Setting Env</h2>
            <p className="text-xs text-slate-500 mt-0.5">Kelola API key (bisa banyak akun) dan variabel env aplikasi.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Tutup" className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pt-3">
          <div role="tablist" className="inline-flex rounded-lg border border-slate-200 p-0.5 bg-slate-50">
            {(
              [
                ['keys', 'API Key'],
                ['env', 'Variabel Env'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={tab === id}
                type="button"
                onClick={() => setTab(id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md ${tab === id ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500'}`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="px-5 py-4">{tab === 'keys' ? <KeysTab onNotify={notify} /> : <EnvTab onNotify={notify} />}</div>

        {toast && (
          <div
            role="status"
            className={`fixed bottom-4 right-4 max-w-sm flex items-start gap-2 px-4 py-3 rounded-xl shadow-lg text-sm text-white ${toast.ok ? 'bg-emerald-600' : 'bg-rose-600'}`}
          >
            {toast.ok ? <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> : <XCircle className="w-4 h-4 mt-0.5 shrink-0" />}
            <span>{toast.msg}</span>
          </div>
        )}
      </div>
    </div>
  );
}
