import { useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileCode2,
  FolderArchive,
  Loader2,
  Share2,
} from 'lucide-react';
import {
  downloadAppArchiveZip,
  fetchAppBuildPromptMarkdown,
} from '../lib/api';
import { copyTextToClipboard } from '../lib/clipboard';
import { formatBytes } from '../lib/projectHelpers';

interface AppPackagePanelProps {
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  compact?: boolean;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 15000);
}

export function AppPackagePanel({
  onNotify,
  compact = false,
}: AppPackagePanelProps) {
  const [busyMode, setBusyMode] = useState<'offline' | 'transfer' | 'md' | null>(
    null,
  );
  const [transferGuideOpen, setTransferGuideOpen] = useState(false);
  const [mdPreviewOpen, setMdPreviewOpen] = useState(false);
  const [mdContent, setMdContent] = useState<string>('');
  const [copiedMd, setCopiedMd] = useState(false);

  const handleExtractOfflineApp = async () => {
    setBusyMode('offline');
    try {
      const { blob, filename } = await downloadAppArchiveZip('offline');
      triggerBlobDownload(blob, filename);
      onNotify(
        `Aplikasi offline berhasil diekstrak (${filename}, ${formatBytes(blob.size)}). Buka README_OFFLINE.md untuk menjalankan di PC/laptop.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal mengekstrak aplikasi offline.',
        'error',
      );
    } finally {
      setBusyMode(null);
    }
  };

  const handleCopyToAnotherGoogleAccount = async () => {
    setBusyMode('transfer');
    try {
      const [{ blob, filename }, mdRes] = await Promise.all([
        downloadAppArchiveZip('transfer'),
        fetchAppBuildPromptMarkdown(),
      ]);
      setMdContent(mdRes.content);
      triggerBlobDownload(blob, filename);
      const copied = await copyTextToClipboard(mdRes.content);
      setTransferGuideOpen(true);
      onNotify(
        copied
          ? `Paket salin ke akun Google lain (${filename}) diunduh & perintah .MD otomatis disalin ke clipboard!`
          : `Paket transfer (${filename}) berhasil diunduh. Ikuti panduan singkat di bawah untuk menyalin ke akun Google lain.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal menyiapkan paket transfer ke akun Google lain.',
        'error',
      );
    } finally {
      setBusyMode(null);
    }
  };

  const handleDownloadBuildMd = async () => {
    setBusyMode('md');
    try {
      const res = await fetchAppBuildPromptMarkdown();
      setMdContent(res.content);
      const blob = new Blob([res.content], {
        type: 'text/markdown; charset=utf-8',
      });
      triggerBlobDownload(blob, res.filename);
      setMdPreviewOpen(true);
      onNotify(
        `File ${res.filename} (${formatBytes(res.bytes)}) berhasil dibuat & diunduh.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal membuat file perintah .MD.',
        'error',
      );
    } finally {
      setBusyMode(null);
    }
  };

  const handleCopyMdText = async () => {
    let text = mdContent;
    if (!text) {
      try {
        const res = await fetchAppBuildPromptMarkdown();
        text = res.content;
        setMdContent(text);
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Gagal memuat teks .MD.',
          'error',
        );
        return;
      }
    }
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1800);
      onNotify('Isi ALURSTUDIO_BUILD_PROMPT.md disalin ke clipboard.', 'success');
    } else {
      onNotify(
        'Browser membatasi clipboard otomatis — silakan buka pratinjau lalu salin teksnya.',
        'error',
      );
    }
  };

  return (
    <div className="space-y-4">
      <div
        className={`grid grid-cols-1 ${compact ? 'md:grid-cols-3' : 'lg:grid-cols-3'} gap-4`}
      >
        {/* 1. Ekstrak Aplikasi Offline (.ZIP) */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-slate-900 text-amber-400">
                <FolderArchive className="w-4 h-4" />
              </span>
              <span className="font-mono text-[11px] font-medium text-slate-500">
                01 · OFFLINE ZIP
              </span>
            </div>
            <h3 className="text-sm font-semibold text-slate-900">
              Ekstrak Aplikasi Offline
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Mengunduh seluruh source code aplikasi AlurStudio (bukan proyek cerita) dalam bentuk <span className="font-mono text-slate-800">.zip</span> beserta <span className="font-mono text-slate-800">README_OFFLINE.md</span> agar siap dijalankan lokal via <span className="font-mono">npm run dev</span>.
            </p>
          </div>

          <button
            type="button"
            disabled={busyMode !== null}
            onClick={handleExtractOfflineApp}
            className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            {busyMode === 'offline' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FolderArchive className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>
              {busyMode === 'offline'
                ? 'Mengemas ZIP Aplikasi...'
                : 'Ekstrak Aplikasi Offline (.ZIP)'}
            </span>
          </button>
        </div>

        {/* 2. Salin Aplikasi ke Akun Google Lain */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-amber-100 text-amber-900 border border-amber-200">
                <Share2 className="w-4 h-4" />
              </span>
              <span className="font-mono text-[11px] font-medium text-slate-500">
                02 · TRANSFER AKUN
              </span>
            </div>
            <h3 className="text-sm font-semibold text-slate-900">
              Salin ke Akun Google Lain
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Menyiapkan paket duplikasi untuk akun Google lain: mengunduh ZIP transfer lengkap + panduan pindah akun &amp; menyalin prompt pembangun otomatis.
            </p>
          </div>

          <button
            type="button"
            disabled={busyMode !== null}
            onClick={handleCopyToAnotherGoogleAccount}
            className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-medium text-amber-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            {busyMode === 'transfer' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Share2 className="w-3.5 h-3.5" />
            )}
            <span>
              {busyMode === 'transfer'
                ? 'Menyiapkan Paket Salin...'
                : 'Salin Aplikasi ke Akun Google Lain'}
            </span>
          </button>
        </div>

        {/* 3. Buat File .MD Perintah Aplikasi */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-amber-100 text-amber-800 border border-amber-200">
                <FileCode2 className="w-4 h-4" />
              </span>
              <span className="font-mono text-[11px] font-medium text-slate-500">
                03 · BLUEPRINT .MD
              </span>
            </div>
            <h3 className="text-sm font-semibold text-slate-900">
              File Perintah Pembuatan (.MD)
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Membuat &amp; mengunduh file <span className="font-mono text-slate-800">ALURSTUDIO_BUILD_PROMPT.md</span> berisi instruksi lengkap seluruh fitur aplikasi untuk ditempel ke AI Builder baru.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busyMode !== null}
              onClick={handleDownloadBuildMd}
              className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {busyMode === 'md' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileCode2 className="w-3.5 h-3.5" />
              )}
              <span>
                {busyMode === 'md' ? 'Membuat .MD...' : 'Buat & Unduh .MD'}
              </span>
            </button>
            <button
              type="button"
              onClick={handleCopyMdText}
              title="Salin isi perintah .MD ke clipboard"
              className="inline-flex items-center justify-center gap-1 px-2.5 py-2.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {copiedMd ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedMd ? 'Tersalin' : 'Salin'}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Inline Step-by-Step Guide when Copy to Another Google Account is clicked */}
      {transferGuideOpen && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2.5 text-xs text-amber-950">
          <div className="flex items-center justify-between gap-2">
            <strong className="font-semibold">
              Cara Memasang Salinan AlurStudio di Akun Google Tujuan:
            </strong>
            <button
              type="button"
              onClick={() => setTransferGuideOpen(false)}
              className="text-amber-800 hover:text-amber-950 font-medium"
            >
              Tutup
            </button>
          </div>
          <ol className="list-decimal list-inside space-y-1.5 leading-relaxed">
            <li>
              <strong>Cara A (Tercepat — Remix URL):</strong> Bagikan link AI Studio aplikasi ini lalu buka dengan akun Google baru &rarr; klik tombol <strong>Remix</strong> di pojok kanan atas host AI Studio.
            </li>
            <li>
              <strong>Cara B (Dari File .MD yang Tersalin/Terunduh):</strong> Login ke <span className="font-mono">aistudio.google.com</span> pada akun Google baru &rarr; buat proyek Build kosong &rarr; tempel isi <span className="font-mono">ALURSTUDIO_BUILD_PROMPT.md</span> (sudah disalin ke clipboard) ke chat Build.
            </li>
            <li>
              Jangan lupa masukkan <span className="font-mono">GEMINI_API_KEY</span> (dan opsional <span className="font-mono">ELEVENLABS_API_KEY</span> / <span className="font-mono">TELEGRAM_*</span>) di menu <strong>Settings &gt; Secrets</strong> pada akun Google baru.
            </li>
          </ol>
        </div>
      )}

      {/* Optional Collapsible Preview for the .MD prompt */}
      {mdContent && (
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => setMdPreviewOpen((v) => !v)}
            className="w-full flex items-center justify-between gap-2 px-3.5 py-2 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700"
          >
            <span>Pratinjau Isi ALURSTUDIO_BUILD_PROMPT.md</span>
            {mdPreviewOpen ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>
          {mdPreviewOpen && (
            <pre className="max-h-72 overflow-auto bg-slate-950 text-slate-100 p-4 text-[11px] font-mono leading-relaxed whitespace-pre-wrap">
              {mdContent}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}
