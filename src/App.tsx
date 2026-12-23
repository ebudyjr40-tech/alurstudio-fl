import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Download,
  FilePlus2,
  FolderArchive,
  Menu,
  X,
  Settings as SettingsIcon,
} from 'lucide-react';
import type {
  PipelineStepId,
  RenderResult,
  ServerConfigStatus,
  StoryProject,
} from './types/project';
import { createEmptyProject } from './data/defaultProject';
import {
  checkWorkspaceAssets,
  extractWorkspaceImageFilename,
  fetchServerStatus,
  isVideoMediaUrl,
  uploadSceneImage,
} from './lib/api';
import {
  ensurePersistentStorage,
  getImageBackupAny,
  makeCharSheetBackupKey,
  makeSlotBackupKey,
  saveImageBackup,
} from './lib/imageBackupStore';
import {
  ALL_CHARACTER_SLOT_IDS,
  buildCleanProjectJson,
  computeProjectMetrics,
  isLegacyWartegProject,
  normalizeProject,
} from './lib/projectHelpers';
import {
  applyRecurringCastToProject,
  getPinnedRecurringSlots,
  loadRecurringCast,
  saveRecurringCast,
} from './lib/recurringCastStore';
import {
  buildRestoredProjectFromArchive,
  deleteSequelArchive,
  loadSequelArchives,
  loadSequelAutoSaveEnabled,
  saveProjectToSequelArchive,
  saveSequelAutoSaveEnabled,
  type SequelSeriesArchive,
} from './lib/sequelArchiveStore';
import { Sidebar } from './components/Sidebar';
import { StoryGeneratorStep } from './components/StoryGeneratorStep';
import { GoogleFlowStep } from './components/GoogleFlowStep';
import { VoiceoverStep } from './components/VoiceoverStep';
import { InteractivePreviewStep } from './components/InteractivePreviewStep';
import { RenderTelegramStep } from './components/RenderTelegramStep';
import { ExportAndroidStep } from './components/ExportAndroidStep';
import { AppPackagePanel } from './components/AppPackagePanel';
import { EnvSettingsPanel } from './components/EnvSettingsPanel';

const STORAGE_KEY = 'alurstudio_active_project_v1';

const STEP_TITLES: Record<PipelineStepId, string> = {
  story: 'Cerita & Gemini',
  flow: 'Panel Gambar',
  voices: 'Suara VO',
  preview: 'Pratinjau',
  render: 'Render MP4',
  export: 'Ekspor, App & .MD',
};

const MOBILE_STEPS: Array<{
  id: PipelineStepId;
  num: string;
  shortLabel: string;
}> = [
  { id: 'story', num: '01', shortLabel: 'Cerita' },
  { id: 'flow', num: '02', shortLabel: 'Gambar' },
  { id: 'voices', num: '03', shortLabel: 'Suara' },
  { id: 'preview', num: '04', shortLabel: 'Pratinjau' },
  { id: 'render', num: '05', shortLabel: 'Render' },
  { id: 'export', num: '06', shortLabel: 'Ekspor' },
];

export default function App() {
  const [project, setProject] = useState<StoryProject>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<StoryProject>;
        if (parsed && !isLegacyWartegProject(parsed) && Array.isArray(parsed.scenes)) {
          return normalizeProject(parsed);
        }
      }
    } catch {
      // Ignore corrupt localStorage and fall back to clean empty project
    }
    return applyRecurringCastToProject(createEmptyProject());
  });

  const [activeStep, setActiveStep] = useState<PipelineStepId>('story');
  const [serverStatus, setServerStatus] = useState<ServerConfigStatus | null>(
    null,
  );
  const [serverStatusError, setServerStatusError] = useState<string | null>(
    null,
  );
  const [lastRender, setLastRender] = useState<RenderResult | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [appPackageModalOpen, setAppPackageModalOpen] = useState(false);
  const [envSettingsOpen, setEnvSettingsOpen] = useState(false);
  const [sequelAutoSave, setSequelAutoSave] = useState<boolean>(() =>
    loadSequelAutoSaveEnabled(),
  );
  const [sequelArchives, setSequelArchives] = useState<SequelSeriesArchive[]>(() =>
    loadSequelArchives(),
  );
  const [toast, setToast] = useState<{
    message: string;
    tone: 'success' | 'error';
  } | null>(null);

  const refreshServerStatus = useCallback(async () => {
    try {
      const next = await fetchServerStatus();
      setServerStatus(next);
      setServerStatusError(null);
      return next;
    } catch (err) {
      setServerStatusError(
        err instanceof Error ? err.message : 'Gagal menghubungi server status.',
      );
      setServerStatus((prev) =>
        prev ?? {
          geminiConfigured: false,
          elevenLabsConfigured: false,
          telegramConfigured: false,
          ffmpegAvailable: false,
        },
      );
      return null;
    }
  }, []);

  useEffect(() => {
    void refreshServerStatus();
  }, [refreshServerStatus]);

  const projectRef = useRef(project);
  projectRef.current = project;
  const reconcilingRef = useRef(false);
  const lastReconcileAtRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    void ensurePersistentStorage();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const notify = useCallback(
    (message: string, tone: 'success' | 'error' = 'success') => {
      setToast({ message, tone });
    },
    [],
  );

  const reconcileAssets = useCallback(
    async (options?: { force?: boolean }): Promise<StoryProject> => {
      const current = projectRef.current;
      if (reconcilingRef.current) return current;
      const now = Date.now();
      if (!options?.force && now - lastReconcileAtRef.current < 15_000) {
        return current;
      }

      const workspaceUrls: string[] = [];
      if (current.hook_tts.audio_url?.startsWith('/api/workspace/')) {
        workspaceUrls.push(current.hook_tts.audio_url);
      }
      for (const scene of current.scenes) {
        if (scene.image_url?.startsWith('/api/workspace/')) {
          workspaceUrls.push(scene.image_url);
        }
        for (const extra of scene.extra_images || []) {
          if (extra.image_url?.startsWith('/api/workspace/')) {
            workspaceUrls.push(extra.image_url);
          }
        }
        for (const line of scene.lines) {
          if (line.audio_url?.startsWith('/api/workspace/')) {
            workspaceUrls.push(line.audio_url);
          }
        }
      }
      const recurring = loadRecurringCast();
      for (const slotId of ALL_CHARACTER_SLOT_IDS) {
        const refUrl = recurring.slots[slotId]?.reference_sheet_url;
        if (refUrl?.startsWith('/api/workspace/')) {
          workspaceUrls.push(refUrl);
        }
      }
      for (const ch of current.characters) {
        if (ch.reference_sheet_url?.startsWith('/api/workspace/')) {
          workspaceUrls.push(ch.reference_sheet_url);
        }
      }
      if (workspaceUrls.length === 0) return current;

      reconcilingRef.current = true;
      lastReconcileAtRef.current = now;
      try {
        let missingSet: Set<string>;
        try {
          const res = await checkWorkspaceAssets(workspaceUrls);
          if (
            !mountedRef.current ||
            !Array.isArray(res.missing) ||
            res.missing.length === 0
          ) {
            return projectRef.current;
          }
          missingSet = new Set(res.missing);
        } catch {
          return projectRef.current;
        }

        // Attempt automatic restoration of missing primary, extra, & character sheet images from persistent IndexedDB backup
        const restoredByOldUrl = new Map<string, string>();
        let restoredCount = 0;
        let unrecoverableImageCount = 0;

        for (const slotId of ALL_CHARACTER_SLOT_IDS) {
          const sheetUrl = recurring.slots[slotId]?.reference_sheet_url;
          if (!sheetUrl || !missingSet.has(sheetUrl)) continue;
          const slotKey = makeCharSheetBackupKey(slotId);
          const backupDataUrl = await getImageBackupAny(sheetUrl, slotKey);
          if (backupDataUrl) {
            try {
              const reuploaded = await uploadSceneImage(
                `char_sheet_${slotId}`,
                backupDataUrl,
                { restoreFilename: extractWorkspaceImageFilename(sheetUrl) },
              );
              restoredByOldUrl.set(sheetUrl, reuploaded.imageUrl);
              await saveImageBackup(reuploaded.imageUrl, backupDataUrl, [
                slotKey,
                sheetUrl,
              ]);
              restoredCount += 1;
            } catch {
              unrecoverableImageCount += 1;
            }
          } else {
            unrecoverableImageCount += 1;
          }
        }

        for (const ch of current.characters) {
          if (
            !ch.reference_sheet_url ||
            !missingSet.has(ch.reference_sheet_url) ||
            restoredByOldUrl.has(ch.reference_sheet_url)
          ) {
            continue;
          }
          const slotKey = makeCharSheetBackupKey(ch.id);
          const backupDataUrl = await getImageBackupAny(
            ch.reference_sheet_url,
            slotKey,
          );
          if (backupDataUrl) {
            try {
              const reuploaded = await uploadSceneImage(
                `char_sheet_${ch.id}`,
                backupDataUrl,
                {
                  restoreFilename: extractWorkspaceImageFilename(
                    ch.reference_sheet_url,
                  ),
                },
              );
              restoredByOldUrl.set(ch.reference_sheet_url, reuploaded.imageUrl);
              await saveImageBackup(reuploaded.imageUrl, backupDataUrl, [
                slotKey,
                ch.reference_sheet_url,
              ]);
              restoredCount += 1;
            } catch {
              // Ignore
            }
          }
        }

        if (restoredByOldUrl.size > 0) {
          let recurringChanged = false;
          const nextSlots = { ...recurring.slots };
          for (const slotId of ALL_CHARACTER_SLOT_IDS) {
            const oldUrl = nextSlots[slotId]?.reference_sheet_url;
            if (oldUrl && restoredByOldUrl.has(oldUrl)) {
              nextSlots[slotId] = {
                ...nextSlots[slotId],
                reference_sheet_url: restoredByOldUrl.get(oldUrl),
              };
              recurringChanged = true;
            }
          }
          if (recurringChanged) {
            saveRecurringCast({ ...recurring, slots: nextSlots });
          }
        }

        for (const scene of current.scenes) {
          const imageSlots: Array<{
            uploadKey: string;
            slotKey: string;
            oldUrl?: string;
          }> = [
            {
              uploadKey: scene.scene_id,
              slotKey: makeSlotBackupKey(scene.scene_id, 'primary'),
              oldUrl: scene.image_url,
            },
            ...(scene.extra_images || []).map((ex, idx) => ({
              uploadKey: `${scene.scene_id}_shot_${idx + 2}`,
              slotKey: makeSlotBackupKey(scene.scene_id, ex.id),
              oldUrl: ex.image_url,
            })),
          ];

          for (const slot of imageSlots) {
            if (!slot.oldUrl || !missingSet.has(slot.oldUrl)) continue;
            if (isVideoMediaUrl(slot.oldUrl)) {
              unrecoverableImageCount += 1;
              continue;
            }
            if (restoredByOldUrl.has(slot.oldUrl)) {
              restoredCount += 1;
              continue;
            }
            const backupDataUrl = await getImageBackupAny(
              slot.oldUrl,
              slot.slotKey,
            );
            if (backupDataUrl) {
              try {
                const reuploaded = await uploadSceneImage(
                  slot.uploadKey,
                  backupDataUrl,
                  { restoreFilename: extractWorkspaceImageFilename(slot.oldUrl) },
                );
                restoredByOldUrl.set(slot.oldUrl, reuploaded.imageUrl);
                await saveImageBackup(reuploaded.imageUrl, backupDataUrl, [
                  slot.slotKey,
                  slot.oldUrl,
                ]);
                restoredCount += 1;
                continue;
              } catch {
                // Fall through
              }
            }
            unrecoverableImageCount += 1;
          }
        }

        if (!mountedRef.current) return projectRef.current;

        const applyReconcile = (prev: StoryProject): StoryProject => ({
          ...prev,
          characters: prev.characters.map((ch) => {
            if (
              !ch.reference_sheet_url ||
              !missingSet.has(ch.reference_sheet_url)
            ) {
              return ch;
            }
            const restored = restoredByOldUrl.get(ch.reference_sheet_url);
            return {
              ...ch,
              reference_sheet_url: restored || ch.reference_sheet_url,
            };
          }),
          hook_tts:
            prev.hook_tts.audio_url && missingSet.has(prev.hook_tts.audio_url)
              ? {
                  ...prev.hook_tts,
                  audio_url: undefined,
                  duration_sec: undefined,
                }
              : prev.hook_tts,
          scenes: prev.scenes.map((scene) => {
            const restoredPrimary = scene.image_url
              ? restoredByOldUrl.get(scene.image_url)
              : undefined;

            const nextExtras = scene.extra_images?.map((extra) => {
              if (!extra.image_url || !missingSet.has(extra.image_url)) {
                return extra;
              }
              const restoredExtra = restoredByOldUrl.get(extra.image_url);
              return {
                ...extra,
                image_url: restoredExtra || extra.image_url,
              };
            });

            return {
              ...scene,
              image_url: restoredPrimary || scene.image_url,
              ...(nextExtras ? { extra_images: nextExtras } : {}),
              lines: scene.lines.map((line) =>
                line.audio_url && missingSet.has(line.audio_url)
                  ? {
                      ...line,
                      audio_url: undefined,
                      duration_sec: undefined,
                      audio_locked: false,
                    }
                  : line,
              ),
            };
          }),
        });

        const latestBeforeSet = projectRef.current;
        const reconciledProject = applyReconcile(latestBeforeSet);
        projectRef.current = reconciledProject;
        setProject((prev) => applyReconcile(prev));

        // Count missing audio files so user is informed clearly if server reset cleared old audio
        let clearedAudioCount = 0;
        if (
          latestBeforeSet.hook_tts.audio_url &&
          missingSet.has(latestBeforeSet.hook_tts.audio_url)
        ) {
          clearedAudioCount += 1;
        }
        for (const scene of latestBeforeSet.scenes) {
          for (const line of scene.lines) {
            if (line.audio_url && missingSet.has(line.audio_url)) {
              clearedAudioCount += 1;
            }
          }
        }

        if (
          restoredCount > 0 &&
          unrecoverableImageCount === 0 &&
          clearedAudioCount === 0
        ) {
          notify(
            `${restoredCount} gambar panel Google Flow dipulihkan otomatis dari cadangan browser.`,
            'success',
          );
        } else if (unrecoverableImageCount > 0 || clearedAudioCount > 0) {
          const parts: string[] = [];
          if (unrecoverableImageCount > 0) {
            parts.push(`${unrecoverableImageCount} gambar panel`);
          }
          if (clearedAudioCount > 0) {
            parts.push(`${clearedAudioCount} file audio VO`);
          }
          const hint =
            clearedAudioCount > 0 && unrecoverableImageCount > 0
              ? 'silakan unggah ulang gambar di Langkah 02 dan render ulang VO di Langkah 03.'
              : clearedAudioCount > 0
                ? 'silakan render ulang VO di Langkah 03 sebelum render MP4.'
                : 'silakan unggah ulang gambar yang tertanda di Langkah 02.';
          notify(
            `${parts.join(' dan ')} dari sesi server sebelumnya sudah terhapus — ${hint}`,
            'error',
          );
        }

        return reconciledProject;
      } finally {
        reconcilingRef.current = false;
      }
    },
    [notify],
  );

  // Reconcile cached workspace assets & server readiness on mount AND whenever Chrome resumes/refocuses/reconnects
  useEffect(() => {
    void reconcileAssets({ force: true });

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void reconcileAssets();
        void refreshServerStatus();
      }
    };
    const handlePageShow = (ev: PageTransitionEvent) => {
      void reconcileAssets({ force: Boolean(ev.persisted) });
      void refreshServerStatus();
    };
    const handleOnline = () => {
      void reconcileAssets({ force: true });
      void refreshServerStatus();
    };

    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pageshow', handlePageShow);
    window.addEventListener('online', handleOnline);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pageshow', handlePageShow);
      window.removeEventListener('online', handleOnline);
    };
  }, [reconcileAssets, refreshServerStatus]);

  useEffect(() => {
    if (activeStep !== 'render' && activeStep !== 'voices') return;
    void refreshServerStatus();
    if (serverStatus?.ffmpegAvailable) return;

    let attempts = 0;
    const timer = window.setInterval(() => {
      attempts += 1;
      if (attempts > 6) {
        window.clearInterval(timer);
        return;
      }
      void refreshServerStatus();
    }, 4000);
    return () => window.clearInterval(timer);
  }, [activeStep, serverStatus?.ffmpegAvailable, refreshServerStatus]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
    } catch {
      // Ignore storage quota errors
    }
  }, [project]);

  useEffect(() => {
    if (!sequelAutoSave) return;
    if (!project.active_series || project.active_series.episodes.length < 2) return;
    const timer = window.setTimeout(() => {
      const updated = saveProjectToSequelArchive(project);
      setSequelArchives(updated);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [project, sequelAutoSave]);

  const handleToggleSequelAutoSave = useCallback(
    (enabled: boolean) => {
      setSequelAutoSave(enabled);
      saveSequelAutoSaveEnabled(enabled);
      if (enabled && projectRef.current.active_series) {
        const updated = saveProjectToSequelArchive(projectRef.current);
        setSequelArchives(updated);
      }
      notify(
        enabled
          ? 'Auto-simpan seri sekuel diaktifkan (cadangan Episode & DNA tetap aman meski proyek dihapus dari dashboard).'
          : 'Auto-simpan seri sekuel dinonaktifkan.',
        'success',
      );
    },
    [notify],
  );

  const handleSaveSequelNow = useCallback(() => {
    const current = projectRef.current;
    if (!current.active_series) {
      notify('Aktifkan/pilih ide Seri Sekuel terlebih dahulu untuk menyimpannya ke arsip.', 'error');
      return;
    }
    const updated = saveProjectToSequelArchive(current);
    setSequelArchives(updated);
    notify(
      `Seri "${current.active_series.series_title}" (Ep ${current.active_series.current_episode}) berhasil disimpan ke Arsip Sekuel.`,
      'success',
    );
  }, [notify]);

  const handleRestoreSequelArchive = useCallback(
    (
      archive: SequelSeriesArchive,
      targetEpisode?: number,
      mode: 'restore_episode' | 'next_episode' = 'restore_episode',
    ) => {
      if (
        sequelAutoSave &&
        projectRef.current.active_series &&
        projectRef.current.active_series.episodes.length >= 2
      ) {
        setSequelArchives(saveProjectToSequelArchive(projectRef.current));
      }
      const restored = buildRestoredProjectFromArchive(archive, targetEpisode, mode);
      setProject(restored);
      setLastRender(null);
      setActiveStep('story');
      const epNum = restored.active_series?.current_episode || 1;
      notify(
        mode === 'restore_episode'
          ? `Seri "${archive.series_title}" Episode ${epNum} dipulihkan dari Arsip Sekuel!`
          : `Melanjutkan "${archive.series_title}" ke Episode ${epNum} dengan DNA karakter & lokasi tetap terkunci. Klik "Buat Cerita dari Ide"!`,
        'success',
      );
    },
    [notify, sequelAutoSave],
  );

  const handleDeleteSequelArchive = useCallback(
    (seriesId: string) => {
      const updated = deleteSequelArchive(seriesId);
      setSequelArchives(updated);
      notify('Arsip seri sekuel dihapus dari cadangan.', 'success');
    },
    [notify],
  );

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(id);
  }, [toast]);

  const handleQuickDownloadJson = () => {
    const clean = JSON.stringify(buildCleanProjectJson(project), null, 2);
    const blob = new Blob([clean], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'project.json';
    a.click();
    URL.revokeObjectURL(url);
    notify('project.json berhasil diunduh.', 'success');
  };

  const handleResetProject = () => {
    let sequelBackedUp = false;
    if (
      sequelAutoSave &&
      project.active_series &&
      project.active_series.episodes.length >= 2
    ) {
      setSequelArchives(saveProjectToSequelArchive(project));
      sequelBackedUp = true;
    }
    const recurring = loadRecurringCast();
    const pinned = recurring.enabled ? getPinnedRecurringSlots(recurring) : [];
    const fresh = applyRecurringCastToProject(createEmptyProject(), recurring);
    setProject(fresh);
    setLastRender(null);
    setActiveStep('story');
    notify(
      sequelBackedUp
        ? `Proyek dikosongkan. Seri "${project.active_series?.series_title}" tetap aman di Arsip Sekuel dan siap dilanjutkan kapan saja!`
        : pinned.length > 0
          ? `Proyek baru dibuat dengan ${pinned.length} Karakter Tetap otomatis terpasang.`
          : 'Proyek baru kosong siap diisi ide ceritamu.',
      'success',
    );
  };

  const handleSelectStep = useCallback((step: PipelineStepId) => {
    setActiveStep(step);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const metrics = computeProjectMetrics(project);
  const storyReady = metrics.totalScenes > 0;
  const imagesReady = storyReady && metrics.imagesReady >= metrics.totalScenes;
  const voicesReady = metrics.totalLines > 0 && metrics.audioReady >= metrics.totalLines;

  const recommendedNextStep: { id: PipelineStepId; label: string } | null = (() => {
    if (!storyReady) {
      return activeStep !== 'story'
        ? { id: 'story', label: 'Buat Cerita' }
        : null;
    }
    if (!imagesReady && activeStep !== 'flow') {
      return { id: 'flow', label: 'Lengkapi Gambar' };
    }
    if (!voicesReady && activeStep !== 'voices') {
      return { id: 'voices', label: 'Render Suara VO' };
    }
    if (imagesReady && voicesReady && activeStep !== 'render') {
      return { id: 'render', label: 'Render Video MP4' };
    }
    return null;
  })();

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <Sidebar
        activeStep={activeStep}
        onSelectStep={handleSelectStep}
        project={project}
        serverStatus={serverStatus}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        onOpenAppPackage={() => setAppPackageModalOpen(true)}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar: Contextual Breadcrumb + Ordered App & Project Actions */}
        <header className="sticky top-0 z-30 h-14 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka navigasi"
              className="lg:hidden p-1.5 -ml-1.5 text-slate-600 hover:text-slate-900 rounded-md"
            >
              <Menu className="w-5 h-5" />
            </button>
            <nav
              aria-label="Breadcrumb"
              className="flex items-center gap-2 text-sm min-w-0"
            >
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">
                AlurStudio
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="text-slate-600 truncate max-w-[120px] sm:max-w-[260px]">
                {project.project_title}
              </span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-medium text-slate-900 whitespace-nowrap hidden sm:inline">
                {STEP_TITLES[activeStep]}
              </span>
            </nav>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setEnvSettingsOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap"
            >
              <SettingsIcon className="w-3.5 h-3.5 text-slate-500" />
              <span className="hidden sm:inline">Setting Env</span>
              <span className="sm:hidden">Env</span>
            </button>
            <button
              type="button"
              onClick={handleResetProject}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FilePlus2 className="w-3.5 h-3.5 text-slate-500" />
              <span>Proyek Baru</span>
            </button>
            <button
              type="button"
              onClick={handleQuickDownloadJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" />
              <span className="hidden sm:inline">Ekspor JSON</span>
              <span className="sm:hidden">JSON</span>
            </button>
            <button
              type="button"
              onClick={() => setAppPackageModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <FolderArchive className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden md:inline">Ekstrak App &amp; .MD</span>
              <span className="md:hidden">App &amp; .MD</span>
            </button>
          </div>
        </header>

        {/* Compact Horizontal Pipeline Stepper for Mobile/Tablet (1-tap switching without drawer) */}
        <nav
          aria-label="Alur 6 Langkah"
          className="lg:hidden bg-white border-b border-slate-200 px-3 py-2 overflow-x-auto"
        >
          <div className="flex items-center gap-1.5 min-w-max">
            {MOBILE_STEPS.map((step) => {
              const isActive = activeStep === step.id;
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => handleSelectStep(step.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-600 bg-slate-100 hover:bg-slate-200'
                  }`}
                >
                  <span
                    className={`font-mono text-[10px] tabular-nums ${
                      isActive ? 'text-amber-300' : 'text-slate-400'
                    }`}
                  >
                    {step.num}
                  </span>
                  <span>{step.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </nav>

        {/* Guided Pipeline Readiness Strip (Desktop & Tablet) */}
        <div className="bg-white/90 border-b border-slate-200/80 px-4 sm:px-8 py-2">
          <div className="max-w-6xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 sm:gap-3 overflow-x-auto min-w-0">
              {[
                {
                  id: 'story' as PipelineStepId,
                  label: '01 Naskah',
                  meta: storyReady ? `${metrics.totalScenes} adg` : 'Belum ada',
                  done: storyReady,
                },
                {
                  id: 'flow' as PipelineStepId,
                  label: '02 Gambar',
                  meta: `${metrics.imagesReady}/${metrics.totalScenes}`,
                  done: imagesReady,
                },
                {
                  id: 'voices' as PipelineStepId,
                  label: '03 Suara VO',
                  meta: `${metrics.audioReady}/${metrics.totalLines}`,
                  done: voicesReady,
                },
                {
                  id: 'render' as PipelineStepId,
                  label: '05 Render MP4',
                  meta: storyReady && imagesReady && voicesReady ? 'Siap' : 'Menunggu',
                  done: storyReady && imagesReady && voicesReady,
                },
              ].map((item, idx) => {
                const isCurrent = activeStep === item.id;
                return (
                  <div key={item.id} className="inline-flex items-center gap-2 shrink-0">
                    {idx > 0 && (
                      <span className="text-slate-300 select-none" aria-hidden="true">
                        →
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => handleSelectStep(item.id)}
                      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md transition-colors whitespace-nowrap ${
                        isCurrent
                          ? 'bg-slate-900 text-white font-medium'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      {item.done && (
                        <CheckCircle2
                          className={`w-3.5 h-3.5 shrink-0 ${
                            isCurrent ? 'text-emerald-400' : 'text-emerald-600'
                          }`}
                        />
                      )}
                      <span>{item.label}</span>
                      <span
                        className={`font-mono text-[10px] tabular-nums ${
                          isCurrent ? 'text-slate-300' : 'text-slate-400'
                        }`}
                      >
                        {item.meta}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>

            {recommendedNextStep && (
              <button
                type="button"
                onClick={() => handleSelectStep(recommendedNextStep.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-200 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <span>Lanjut: {recommendedNextStep.label}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Main Workspace Canvas */}
        <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-8 py-6">
          {activeStep === 'story' && (
            <StoryGeneratorStep
              project={project}
              onChangeProject={setProject}
              onResetProject={handleResetProject}
              sequelAutoSave={sequelAutoSave}
              onToggleSequelAutoSave={handleToggleSequelAutoSave}
              sequelArchives={sequelArchives}
              onSaveSequelNow={handleSaveSequelNow}
              onRestoreSequelArchive={handleRestoreSequelArchive}
              onDeleteSequelArchive={handleDeleteSequelArchive}
              onNotify={notify}
              onGoToStep={handleSelectStep}
            />
          )}
          {activeStep === 'flow' && (
            <GoogleFlowStep
              project={project}
              serverStatus={serverStatus}
              onChangeProject={setProject}
              onNotify={notify}
              onGoToStep={handleSelectStep}
            />
          )}
          {activeStep === 'voices' && (
            <VoiceoverStep
              project={project}
              serverStatus={serverStatus}
              onChangeProject={setProject}
              onNotify={notify}
              onGoToStep={handleSelectStep}
            />
          )}
          {activeStep === 'preview' && (
            <InteractivePreviewStep
              project={project}
              onGoToStep={handleSelectStep}
            />
          )}
          {activeStep === 'render' && (
            <RenderTelegramStep
              project={project}
              serverStatus={serverStatus}
              serverStatusError={serverStatusError}
              lastRender={lastRender}
              onChangeProject={setProject}
              onEnsureWorkspaceAssets={() => reconcileAssets({ force: true })}
              onRefreshServerStatus={refreshServerStatus}
              onRenderComplete={setLastRender}
              onNotify={notify}
              onGoToStep={handleSelectStep}
            />
          )}
          {activeStep === 'export' && (
            <ExportAndroidStep
              project={project}
              onImportProject={setProject}
              onResetDefault={handleResetProject}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      <EnvSettingsPanel open={envSettingsOpen} onClose={() => setEnvSettingsOpen(false)} />

      {/* App Distribution Modal (Offline ZIP, Google Account Copy, .MD Build Prompt) */}
      {appPackageModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto bg-white rounded-2xl border border-slate-200 shadow-2xl">
            <div className="sticky top-0 z-10 bg-white border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Ekstrak Aplikasi Offline, Salin Akun &amp; Perintah .MD
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pilih aksi untuk mengunduh aplikasi AlurStudio ke komputer lokal, menyalinnya ke akun Google lain, atau mengunduh blueprint <span className="font-mono">.md</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAppPackageModalOpen(false)}
                aria-label="Tutup jendela paket aplikasi"
                className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 sm:p-6">
              <AppPackagePanel onNotify={notify} compact />
            </div>
          </div>
        </div>
      )}

      {/* Transient Feedback Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed top-16 inset-x-4 sm:inset-x-auto sm:top-auto sm:bottom-5 sm:right-5 z-50 sm:max-w-md px-4 py-3 rounded-lg shadow-lg border text-sm font-medium ${
            toast.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-slate-900 border-slate-800 text-white'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
