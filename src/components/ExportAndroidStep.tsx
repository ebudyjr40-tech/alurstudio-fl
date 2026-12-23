import { useRef, useState } from 'react';
import { Check, Copy, Download, RotateCcw, Upload } from 'lucide-react';
import type { StoryProject } from '../types/project';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  buildAndroidKotlinModels,
  buildCleanProjectJson,
  getSpeakerVoProvider,
  getVoProviderLabel,
} from '../lib/projectHelpers';
import { AppPackagePanel } from './AppPackagePanel';

interface ExportAndroidStepProps {
  project: StoryProject;
  onImportProject: (imported: StoryProject) => void;
  onResetDefault: () => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

export function ExportAndroidStep({
  project,
  onImportProject,
  onResetDefault,
  onNotify,
}: ExportAndroidStepProps) {
  const [activeTab, setActiveTab] = useState<'json' | 'kotlin'>('json');
  const [copied, setCopied] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const cleanJsonString = JSON.stringify(
    buildCleanProjectJson(project),
    null,
    2,
  );
  const kotlinCode = buildAndroidKotlinModels(project);

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(
      activeTab === 'json' ? cleanJsonString : kotlinCode,
    );
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      onNotify(
        activeTab === 'json'
          ? 'project.json disalin ke clipboard.'
          : 'Model data Kotlin disalin ke clipboard.',
        'success',
      );
    } else {
      onNotify(
        'Browser membatasi akses clipboard otomatis. Silakan blok teks kode lalu tekan Ctrl+C.',
        'error',
      );
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([cleanJsonString], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'project.json';
    a.click();
    URL.revokeObjectURL(url);
    onNotify('File project.json berhasil diunduh.', 'success');
  };

  const handleFileImport = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed.project_title || !Array.isArray(parsed.scenes)) {
          throw new Error('Struktur JSON tidak memiliki project_title dan scenes.');
        }
        const hydratedCharacters = Array.isArray(parsed.characters)
          ? parsed.characters
          : project.characters.map((baseChar) => {
              const dnaLock = Array.isArray(parsed.character_dna_locks)
                ? parsed.character_dna_locks.find(
                    (d: { id?: string }) => d.id === baseChar.id,
                  )
                : null;
              const voiceLock = Array.isArray(parsed.voice_locks)
                ? parsed.voice_locks.find(
                    (v: { id?: string }) => v.id === baseChar.id,
                  )
                : null;
              return {
                ...baseChar,
                ...(dnaLock
                  ? {
                      name: dnaLock.name || baseChar.name,
                      role: dnaLock.role || baseChar.role,
                      visual_bible: dnaLock.visual_bible || baseChar.visual_bible,
                      outfit_dna:
                        typeof (dnaLock as { outfit_dna?: unknown }).outfit_dna === 'string'
                          ? String((dnaLock as { outfit_dna?: string }).outfit_dna)
                          : baseChar.outfit_dna,
                      dna_locked: Boolean(dnaLock.dna_locked),
                      outfit_locked:
                        typeof (dnaLock as { outfit_locked?: unknown }).outfit_locked === 'boolean'
                          ? Boolean((dnaLock as { outfit_locked?: boolean }).outfit_locked)
                          : baseChar.outfit_locked,
                    }
                  : {}),
                ...(voiceLock
                  ? {
                      vo_provider:
                        (voiceLock as { vo_provider?: unknown }).vo_provider === 'elevenlabs' ||
                        (voiceLock as { vo_provider?: unknown }).vo_provider === 'edge_tts'
                          ? ((voiceLock as { vo_provider: 'elevenlabs' | 'edge_tts' }).vo_provider)
                          : baseChar.vo_provider,
                      edge_voice:
                        typeof (voiceLock as { edge_voice?: unknown }).edge_voice === 'string' &&
                        String((voiceLock as { edge_voice?: string }).edge_voice).trim()
                          ? String((voiceLock as { edge_voice?: string }).edge_voice).trim()
                          : baseChar.edge_voice,
                      edge_rate:
                        typeof (voiceLock as { edge_rate?: unknown }).edge_rate === 'number'
                          ? Number((voiceLock as { edge_rate?: number }).edge_rate)
                          : baseChar.edge_rate,
                      edge_pitch:
                        typeof (voiceLock as { edge_pitch?: unknown }).edge_pitch === 'number'
                          ? Number((voiceLock as { edge_pitch?: number }).edge_pitch)
                          : baseChar.edge_pitch,
                      edge_volume:
                        typeof (voiceLock as { edge_volume?: unknown }).edge_volume === 'number'
                          ? Number((voiceLock as { edge_volume?: number }).edge_volume)
                          : baseChar.edge_volume,
                      voice_style: voiceLock.voice_style || baseChar.voice_style,
                      gemini_voice: voiceLock.gemini_voice || baseChar.gemini_voice,
                      voice_locked: Boolean(voiceLock.voice_locked),
                      voice_stability:
                        typeof voiceLock.stability === 'number'
                          ? voiceLock.stability
                          : baseChar.voice_stability,
                      voice_similarity:
                        typeof voiceLock.similarity_boost === 'number'
                          ? voiceLock.similarity_boost
                          : baseChar.voice_similarity,
                      voice_seed:
                        typeof voiceLock.seed === 'number'
                          ? voiceLock.seed
                          : baseChar.voice_seed,
                    }
                  : {}),
              };
            });

        const hydratedLocations = Array.isArray(parsed.locations)
          ? parsed.locations
          : Array.isArray(parsed.location_dna_locks)
            ? parsed.location_dna_locks.map((l: Record<string, unknown>, idx: number) => ({
                id: String(l.id || `loc_${idx + 1}`),
                name: String(l.name || `Lokasi ${idx + 1}`),
                environment_dna: String(l.environment_dna || ''),
                weather_dna: String(l.weather_dna || ''),
                weather_locked:
                  typeof l.weather_locked === 'boolean' ? l.weather_locked : true,
                dna_locked: Boolean(l.dna_locked),
              }))
            : project.locations;

        const merged: StoryProject = {
          ...project,
          ...parsed,
          channel_watermark:
            parsed.channel_watermark || project.channel_watermark,
          visual_style_anchor:
            parsed.visual_style_anchor || project.visual_style_anchor,
          elevenlabs_model_id:
            parsed.elevenlabs_model_id || project.elevenlabs_model_id,
          auto_inject_locked_dna:
            typeof parsed.auto_inject_locked_dna === 'boolean'
              ? parsed.auto_inject_locked_dna
              : project.auto_inject_locked_dna ?? true,
          auto_inject_locked_location:
            typeof parsed.auto_inject_locked_location === 'boolean'
              ? parsed.auto_inject_locked_location
              : project.auto_inject_locked_location ?? true,
          voice_model_locked:
            typeof parsed.voice_model_locked === 'boolean'
              ? parsed.voice_model_locked
              : project.voice_model_locked ?? false,
          characters: hydratedCharacters,
          locations: hydratedLocations,
          narrator_voice: parsed.narrator_voice || project.narrator_voice,
          telegram: parsed.telegram || project.telegram,
        };
        onImportProject(merged);
        onNotify(`Proyek "${merged.project_title}" berhasil dimuat.`, 'success');
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'File JSON tidak valid.',
          'error',
        );
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-8">
      {/* 06A. App Distribution: Offline App ZIP, Transfer Google Account & Build Prompt .MD */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="pb-4 border-b border-slate-100">
          <h2 className="text-lg font-semibold text-slate-900">
            06A. Paket Aplikasi AlurStudio (Offline .ZIP, Akun Google Lain &amp; File .MD)
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Bagian ini mengekspor <strong>aplikasi AlurStudio itu sendiri</strong> (bukan sekadar proyek cerita) agar bisa dijalankan offline, disalin ke akun Google lain, atau dibuat ulang lewat file instruksi <span className="font-mono text-slate-700">.md</span>.
          </p>
        </div>

        <AppPackagePanel onNotify={onNotify} />
      </section>

      {/* 06B. Project JSON & Kotlin Models */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              06B. Ekspor Proyek Cerita (<span className="font-mono">project.json</span>) &amp; Kotlin Android
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Simpan atau muat ulang data proyek cerita (<span className="font-mono text-slate-700">project.json</span>), atau salin model data Kotlin untuk Android Studio + Jetpack Compose.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) handleFileImport(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Impor JSON</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadJson}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Unduh project.json</span>
            </button>
            <button
              type="button"
              onClick={onResetDefault}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Proyek Baru</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              <strong className="text-slate-900">{project.scenes.length}</strong> Adegan
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-slate-900">
                {project.scenes.reduce(
                  (acc, s) => acc + 1 + (s.extra_images?.length || 0),
                  0,
                )}
              </strong>{' '}
              Prompt Shot
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-slate-900">
                {project.scenes.reduce((acc, s) => acc + s.lines.length, 0)}
              </strong>{' '}
              Baris VO (
              {(() => {
                const providers = Array.from(
                  new Set([
                    ...(project.include_narrator !== false
                      ? [getSpeakerVoProvider(project, 'narrator')]
                      : []),
                    ...project.characters.map((c) => getSpeakerVoProvider(project, c.id)),
                  ]),
                );
                if (providers.length === 0) {
                  return getVoProviderLabel(project.vo_provider || 'edge_tts');
                }
                if (providers.length > 1) {
                  return `Campuran ${providers.map((p) => getVoProviderLabel(p)).join(' + ')}`;
                }
                return getVoProviderLabel(providers[0]);
              })()}
              )
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-slate-900">
                {project.scenes.filter((s) => s.sfx_id && s.sfx_id !== 'none').length}
              </strong>{' '}
              SFX Aktif
            </span>
          </div>
          <span className="font-mono text-[11px] text-slate-500">
            Bahasa: {(project.language || 'id').toUpperCase()}
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveTab('json')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'json'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              project.json
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('kotlin')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeTab === 'kotlin'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              StoryProject.kt (Android Studio)
            </button>
          </div>

          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap shrink-0"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>{copied ? 'Tersalin' : 'Salin Kode'}</span>
          </button>
        </div>

        <pre className="w-full max-h-[420px] overflow-auto rounded-lg bg-slate-950 text-slate-100 p-5 text-xs font-mono leading-relaxed">
          <code>{activeTab === 'json' ? cleanJsonString : kotlinCode}</code>
        </pre>
      </section>

      {/* 06C. Android Studio 4-Step Continuation Guide */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            06C. Tahapan Lanjutan di Android Studio (Kotlin + Jetpack Compose)
          </h3>
          <p className="text-sm text-slate-500 mt-0.5">
            Gunakan aplikasi web ini sebagai studio produksi atau jadikan backend proxy untuk aplikasi Android Anda.
          </p>
        </div>

        <ol className="divide-y divide-slate-100 text-sm">
          <li className="py-3.5 flex gap-4">
            <span className="font-mono text-xs font-semibold text-slate-400 pt-0.5">
              01
            </span>
            <div>
              <div className="font-medium text-slate-900">
                Model Data & Integrasi Gemini API
              </div>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                Tempel <span className="font-mono">StoryProject.kt</span> di atas dan arahkan request generasi cerita ke endpoint proxy server (<span className="font-mono">/api/gemini/generate-story</span>) agar kunci API tidak pernah tersimpan di APK klien.
              </p>
            </div>
          </li>
          <li className="py-3.5 flex gap-4">
            <span className="font-mono text-xs font-semibold text-slate-400 pt-0.5">
              02
            </span>
            <div>
              <div className="font-medium text-slate-900">
                Daftar Prompt Multi-Shot Google Flow &amp; Picker Galeri
              </div>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                Gunakan <span className="font-mono">ActivityResultContracts.PickVisualMedia</span> di Compose untuk memasangkan gambar Shot 1 (<span className="font-mono">image_file</span>) dan gambar lanjutan (<span className="font-mono">extra_images</span> per baris VO) agar setiap suara tampil dengan visualnya sendiri.
              </p>
            </div>
          </li>
          <li className="py-3.5 flex gap-4">
            <span className="font-mono text-xs font-semibold text-slate-400 pt-0.5">
              03
            </span>
            <div>
              <div className="font-medium text-slate-900">
                Pemetaan Edge-TTS / ElevenLabs, Prosodi &amp; Lock Voice
              </div>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                Gunakan rute <span className="font-mono">/api/edge-tts/speak</span> atau <span className="font-mono">/api/elevenlabs/tts</span> dengan parameter <span className="font-mono">edge_rate</span>, <span className="font-mono">edge_pitch</span>, <span className="font-mono">edge_volume</span>, serta putar file audio per baris dengan Media3 ExoPlayer.
              </p>
            </div>
          </li>
          <li className="py-3.5 flex gap-4">
            <span className="font-mono text-xs font-semibold text-slate-400 pt-0.5">
              04
            </span>
            <div>
              <div className="font-medium text-slate-900">
                Perakitan FFmpeg (Transisi Halus + SFX) &amp; Telegram Bot
              </div>
              <p className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                Jalankan perakitan video (<span className="font-mono">ffmpeg</span> crossfade + mixing SFX + subtitle) di server backend (<span className="font-mono">/api/video/render</span>) lalu kirim hasilnya via <span className="font-mono">/api/telegram/send-video</span>.
              </p>
            </div>
          </li>
        </ol>
      </section>
    </div>
  );
}
