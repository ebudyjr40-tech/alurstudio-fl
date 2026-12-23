import { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Loader2,
  Lock,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  UserSquare2,
  X,
} from 'lucide-react';
import type {
  CharacterMeta,
  CharacterSlotId,
  SceneImageFrame,
  ServerConfigStatus,
  StoryProject,
  StoryScene,
} from '../types/project';
import {
  generateImageWithCloudflare,
  type CloudflareFluxModelId,
} from '../lib/api';
import {
  buildCharacterSheetPromptSingle,
  buildFlux2CleanScenePrompt,
  buildFlux2ReferenceMetaForShot,
  loadFlux2Prefs,
  replaceShotFileExt,
  saveFlux2Prefs,
  summarizeFluxText,
  type FluxResolutionMode,
} from '../lib/flux2Prompt';
import {
  makeProjectCharSheetBackupKey,
  makeSlotBackupKey,
  saveImageBackup,
} from '../lib/imageBackupStore';
import { loadRecurringCast } from '../lib/recurringCastStore';
import {
  getSceneImages,
  resolveSceneCharacterIds,
  stripClothingFromCharacterDna,
} from '../lib/projectHelpers';

interface CloudflareBatchModalProps {
  project: StoryProject;
  serverStatus: ServerConfigStatus | null;
  buildFullFlowPrompt: (scene: StoryScene, shotIndex: number) => string;
  onChangeProject: (next: StoryProject) => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  onClose: () => void;
}

interface ShotQueueEntry {
  key: string;
  slotCode: string;
  scene: StoryScene;
  sceneId: string;
  sceneBadge: string;
  shotIndex: number;
  shotNumber: number;
  totalShots: number;
  shotId: string;
  shotCaption?: string;
  currentUrl?: string;
  castIds: CharacterSlotId[];
  refCountReady: number;
  boundPreviewNames: string[];
  prompt: string;
}

type ItemStatus = 'idle' | 'generating' | 'done' | 'error';

const MODEL_OPTIONS: Array<{
  id: CloudflareFluxModelId;
  label: string;
  hint: string;
}> = [
  {
    id: '@cf/black-forest-labs/flux-2-klein-9b',
    label: 'FLUX.2 Klein 9B (Disarankan)',
    hint: 'Face Lock lebih kuat & cepat',
  },
  {
    id: '@cf/black-forest-labs/flux-2-dev',
    label: 'FLUX.2 Dev (Paling Mirip)',
    hint: '25 step, detail & wajah tertinggi (lebih boros neuron)',
  },
  {
    id: '@cf/black-forest-labs/flux-2-klein-4b',
    label: 'FLUX.2 Klein 4B',
    hint: 'Paling hemat kuota (wajah mudah melenceng)',
  },
];

export function CloudflareBatchModal({
  project,
  serverStatus,
  buildFullFlowPrompt,
  onChangeProject,
  onNotify,
  onClose,
}: CloudflareBatchModalProps) {
  const initialPrefs = useMemo(() => loadFlux2Prefs(), []);
  const [model, setModel] = useState<CloudflareFluxModelId>(initialPrefs.model);
  const [resolution, setResolution] = useState<FluxResolutionMode>(initialPrefs.resolution);
  const [delaySec, setDelaySec] = useState<number>(2);
  const [onlyMissing, setOnlyMissing] = useState<boolean>(true);
  const [useRefSheets, setUseRefSheets] = useState<boolean>(initialPrefs.useRefSheets);
  const [useCloserFraming, setUseCloserFraming] = useState<boolean>(initialPrefs.useCloserFraming);
  const [useContinuityAnchor, setUseContinuityAnchor] = useState<boolean>(initialPrefs.useContinuityAnchor);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [cooldownSec, setCooldownSec] = useState<number>(0);
  const [generatingCharId, setGeneratingCharId] = useState<string | null>(null);
  const [statusByKey, setStatusByKey] = useState<Record<string, ItemStatus>>({});
  const [errorByKey, setErrorByKey] = useState<Record<string, string>>({});
  const [warningByKey, setWarningByKey] = useState<Record<string, string>>({});
  const [refInfoByKey, setRefInfoByKey] = useState<Record<string, string>>({});
  const [previewByKey, setPreviewByKey] = useState<Record<string, string>>({});

  const updatePrefs = (patch: {
    model?: CloudflareFluxModelId;
    resolution?: FluxResolutionMode;
    useRefSheets?: boolean;
    useCloserFraming?: boolean;
    useContinuityAnchor?: boolean;
  }) => {
    const next = {
      provider: loadFlux2Prefs().provider,
      model: patch.model ?? model,
      resolution: patch.resolution ?? resolution,
      useRefSheets: patch.useRefSheets ?? useRefSheets,
      useCloserFraming: patch.useCloserFraming ?? useCloserFraming,
      useContinuityAnchor: patch.useContinuityAnchor ?? useContinuityAnchor,
    };
    if (patch.model !== undefined) setModel(patch.model);
    if (patch.resolution !== undefined) setResolution(patch.resolution);
    if (patch.useRefSheets !== undefined) setUseRefSheets(patch.useRefSheets);
    if (patch.useCloserFraming !== undefined) setUseCloserFraming(patch.useCloserFraming);
    if (patch.useContinuityAnchor !== undefined) setUseContinuityAnchor(patch.useContinuityAnchor);
    saveFlux2Prefs(next);
  };

  const stopRequestedRef = useRef(false);
  const projectRef = useRef(project);
  projectRef.current = project;
  const freshSceneShot1Ref = useRef<Record<string, string>>({});

  const isConfigured = Boolean(serverStatus?.cloudflareConfigured);
  const recurringCast = useMemo(() => loadRecurringCast(), []);

  const buildReferenceMetaForShot = (
    curProject: StoryProject,
    scene: StoryScene,
    castIds: CharacterSlotId[],
    shotIndex: number,
  ) =>
    buildFlux2ReferenceMetaForShot(curProject, scene, castIds, shotIndex, {
      useRefSheets,
      useContinuityAnchor,
      shot1UrlOverride: freshSceneShot1Ref.current[scene.scene_id],
    });

  const allEntries = useMemo<ShotQueueEntry[]>(() => {
    const list: ShotQueueEntry[] = [];
    const charById = new Map(project.characters.map((c) => [c.id, c]));

    project.scenes.forEach((scene, scIdx) => {
      const shots = getSceneImages(scene);
      const castIds = resolveSceneCharacterIds(project, scene);
      const sceneNum = String(scIdx + 1).padStart(2, '0');

      const readyCharNames = castIds
        .map((cid) => charById.get(cid))
        .filter((c): c is CharacterMeta => Boolean(c && c.reference_sheet_url?.trim()))
        .map((c) => c.name);

      shots.forEach((shot, shIdx) => {
        const shotNumber = shIdx + 1;
        const shotId =
          shIdx === 0
            ? 'primary'
            : scene.extra_images?.[shIdx - 1]?.id || `shot_${shIdx}`;
        const boundPreviewNames = readyCharNames
          .slice(0, 4)
          .map((n, i) => `img${i + 1}: ${n}`);
        if (
          useContinuityAnchor &&
          shIdx > 0 &&
          boundPreviewNames.length < 4 &&
          (scene.image_url?.trim() || freshSceneShot1Ref.current[scene.scene_id])
        ) {
          boundPreviewNames.push(`img${boundPreviewNames.length + 1}: Gaya Shot 1`);
        }
        list.push({
          key: `${scene.scene_id}:${shIdx}`,
          slotCode: `S${sceneNum}-${shotNumber}`,
          scene,
          sceneId: scene.scene_id,
          sceneBadge: scene.badge || scene.scene_id,
          shotIndex: shIdx,
          shotNumber,
          totalShots: shots.length,
          shotId,
          shotCaption: shot.caption,
          currentUrl: shot.image_url,
          castIds,
          refCountReady: readyCharNames.length,
          boundPreviewNames,
          prompt: buildFullFlowPrompt(scene, shIdx),
        });
      });
    });

    return list;
  }, [project, buildFullFlowPrompt, useContinuityAnchor]);

  const queueEntries = useMemo(
    () => (onlyMissing ? allEntries.filter((e) => !e.currentUrl) : allEntries),
    [allEntries, onlyMissing],
  );

  const applyGeneratedToSlot = async (
    entry: ShotQueueEntry,
    imageUrl: string,
    dataUrl: string,
  ) => {
    if (entry.shotIndex === 0) {
      freshSceneShot1Ref.current[entry.sceneId] = imageUrl;
    }
    if (dataUrl) {
      await saveImageBackup(imageUrl, dataUrl, [
        makeSlotBackupKey(entry.sceneId, entry.shotId),
      ]);
    }
    const cur = projectRef.current;
    const nextScenes = cur.scenes.map((scene) => {
      if (scene.scene_id !== entry.sceneId) return scene;
      if (entry.shotIndex === 0) {
        return {
          ...scene,
          image_url: imageUrl,
          media_type: undefined,
          image_file: replaceShotFileExt(
            scene.image_file,
            imageUrl,
            `assets/images/${scene.scene_id}`,
          ),
        };
      }
      const nextExtras: SceneImageFrame[] = [...(scene.extra_images || [])];
      const extraIdx = entry.shotIndex - 1;
      if (nextExtras[extraIdx]) {
        nextExtras[extraIdx] = {
          ...nextExtras[extraIdx],
          image_url: imageUrl,
          media_type: undefined,
          image_file: replaceShotFileExt(
            nextExtras[extraIdx].image_file,
            imageUrl,
            `assets/images/${scene.scene_id}_shot_${entry.shotNumber}`,
          ),
        };
      }
      return { ...scene, extra_images: nextExtras };
    });
    const nextProject: StoryProject = { ...cur, scenes: nextScenes };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
  };

  const generateSingleEntry = async (entry: ShotQueueEntry): Promise<boolean> => {
    setStatusByKey((prev) => ({ ...prev, [entry.key]: 'generating' }));
    setErrorByKey((prev) => {
      const next = { ...prev };
      delete next[entry.key];
      return next;
    });
    setWarningByKey((prev) => {
      const next = { ...prev };
      delete next[entry.key];
      return next;
    });

    try {
      const curProject = projectRef.current;
      const freshScene =
        curProject.scenes.find((s) => s.scene_id === entry.sceneId) || entry.scene;
      const { meta } = buildReferenceMetaForShot(
        curProject,
        freshScene,
        entry.castIds,
        entry.shotIndex,
      );
      const fluxPrompt = buildFlux2CleanScenePrompt(
        curProject,
        freshScene,
        entry.shotIndex,
        entry.totalShots,
        useCloserFraming,
        entry.prompt,
      );

      const res = await generateImageWithCloudflare({
        prompt: fluxPrompt,
        sceneId: `${entry.sceneId}_s${entry.shotNumber}`,
        aspectRatio: curProject.aspect_ratio || '16:9',
        model,
        resolution,
        referenceMeta: meta,
        ...(model === '@cf/black-forest-labs/flux-2-dev' ? { steps: 25 } : {}),
      });

      await applyGeneratedToSlot(entry, res.imageUrl, res.dataUrl);
      setPreviewByKey((prev) => ({ ...prev, [entry.key]: res.imageUrl }));
      setStatusByKey((prev) => ({ ...prev, [entry.key]: 'done' }));

      if (res.boundRefs && res.boundRefs.length > 0) {
        setRefInfoByKey((prev) => ({
          ...prev,
          [entry.key]: res.boundRefs!
            .map((name, idx) => `img${idx + 1}:${name}`)
            .join(' · '),
        }));
      }
      if ((res.skippedRefs || 0) > 0) {
        setWarningByKey((prev) => ({
          ...prev,
          [entry.key]: `${res.skippedRefs} gambar referensi tidak terbaca di server (unggah ulang Ref Sheet agar Lock DNA aktif).`,
        }));
      }
      return true;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal generate gambar via Cloudflare.';
      setStatusByKey((prev) => ({ ...prev, [entry.key]: 'error' }));
      setErrorByKey((prev) => ({ ...prev, [entry.key]: msg }));
      return false;
    }
  };

  const handleGenerateRefSheet = async (ch: CharacterMeta) => {
    if (isRunning || generatingCharId) return;
    setGeneratingCharId(ch.id);
    try {
      const cur = projectRef.current;
      const recSlot = recurringCast.slots[ch.id];
      const useRecurringSource = Boolean(
        recSlot?.pinned && recSlot.reference_sheet_url?.trim(),
      );
      const hasLockedOutfit = Boolean(
        ch.dna_locked && ch.outfit_locked !== false && (ch.outfit_dna || '').trim(),
      );

      const res = await generateImageWithCloudflare({
        prompt: buildCharacterSheetPromptSingle(cur, ch),
        sceneId: `proj_ref_${ch.id}`,
        aspectRatio: '9:16',
        model,
        resolution,
        ...(useRecurringSource && recSlot.reference_sheet_url
          ? {
              referenceMeta: [
                {
                  url: recSlot.reference_sheet_url.trim(),
                  name: recSlot.name.trim() || ch.name,
                  role: 'character' as const,
                  faceHint: summarizeFluxText(
                    stripClothingFromCharacterDna(
                      recSlot.visual_bible || ch.visual_bible || '',
                    ),
                    180,
                  ),
                  outfitHint: hasLockedOutfit
                    ? summarizeFluxText(ch.outfit_dna, 180)
                    : '',
                },
              ],
            }
          : {}),
        ...(model === '@cf/black-forest-labs/flux-2-dev' ? { steps: 25 } : {}),
      });
      if (res.dataUrl) {
        await saveImageBackup(res.imageUrl, res.dataUrl, [
          makeProjectCharSheetBackupKey(ch.id),
        ]);
      }
      const latest = projectRef.current;
      const nextProject: StoryProject = {
        ...latest,
        characters: latest.characters.map((c) =>
          c.id === ch.id ? { ...c, reference_sheet_url: res.imageUrl } : c,
        ),
      };
      projectRef.current = nextProject;
      onChangeProject(nextProject);
      onNotify(
        useRecurringSource
          ? `Reference Sheet ${ch.name} berhasil digenerate ulang dari Karakter Tetap!`
          : `Reference Sheet ${ch.name} (Karakter Bebas) berhasil dibuat!`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : `Gagal membuat Reference Sheet ${ch.name}.`,
        'error',
      );
    } finally {
      setGeneratingCharId(null);
    }
  };

  const handleRunQueue = async () => {
    const targets = [...queueEntries];
    if (targets.length === 0) {
      onNotify('Tidak ada slot dalam antrean untuk digenerate.', 'error');
      return;
    }

    stopRequestedRef.current = false;
    setIsRunning(true);
    let successCount = 0;
    let failCount = 0;

    try {
      for (let i = 0; i < targets.length; i++) {
        if (stopRequestedRef.current) break;
        const ok = await generateSingleEntry(targets[i]);
        if (ok) successCount += 1;
        else failCount += 1;

        if (i < targets.length - 1 && !stopRequestedRef.current && delaySec > 0) {
          for (let sec = delaySec; sec > 0; sec--) {
            if (stopRequestedRef.current) break;
            setCooldownSec(sec);
            await new Promise((r) => setTimeout(r, 1000));
          }
          setCooldownSec(0);
        }
      }

      if (stopRequestedRef.current) {
        onNotify(
          `Antrean dihentikan. ${successCount} gambar sudah tersimpan aman ke slot.`,
          'success',
        );
      } else {
        onNotify(
          failCount > 0
            ? `Selesai: ${successCount} berhasil, ${failCount} gagal (bisa klik Ulang pada shot yang gagal).`
            : `Semua ${successCount} gambar berhasil digenerate & dikunci ke slot!`,
          failCount > 0 ? 'error' : 'success',
        );
      }
    } finally {
      setCooldownSec(0);
      setIsRunning(false);
    }
  };

  const handleStop = () => {
    stopRequestedRef.current = true;
    setCooldownSec(0);
  };

  const charById = useMemo(
    () => new Map(project.characters.map((c) => [c.id, c])),
    [project.characters],
  );
  const refsReadyCount = project.characters.filter((c) =>
    Boolean(c.reference_sheet_url?.trim()),
  ).length;
  const filledCount = allEntries.filter((e) => Boolean(e.currentUrl)).length;
  const aspectLabel =
    project.aspect_ratio === '9:16'
      ? resolution === 'high'
        ? '768×1344'
        : '576×1024'
      : resolution === 'high'
        ? '1344×768'
        : '1024×576';

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Generate Otomatis FLUX.2 Cloudflare"
    >
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 sm:px-5 py-4 border-b border-slate-200 bg-slate-50/80">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm sm:text-base font-semibold text-slate-900">
                Generate Otomatis · Cloudflare FLUX.2
              </h3>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full ${
                  isConfigured
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                {isConfigured ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <AlertTriangle className="w-3 h-3" />
                )}
                <span>
                  {isConfigured ? 'Cloudflare Terhubung' : 'Perlu Setup Secrets'}
                </span>
              </span>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {filledCount}/{allEntries.length} shot terisi · Mengunci wajah per nomor gambar (<span className="font-mono">img1/img2</span>) + opsi kontinuitas Shot 1 ({aspectLabel}).
            </p>
          </div>
          <button
            type="button"
            disabled={isRunning}
            onClick={onClose}
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg disabled:opacity-40"
            aria-label="Tutup panel Cloudflare"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {!isConfigured && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2 text-xs text-amber-950">
              <div className="font-semibold flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-700" />
                <span>Aktifkan Secrets Cloudflare Workers AI (Gratis 10.000 neuron/hari)</span>
              </div>
              <ol className="list-decimal list-inside space-y-1 text-amber-900">
                <li>Buat akun gratis di Cloudflare Dashboard → buka <strong>AI → Workers AI</strong>.</li>
                <li>Salin <strong>Account ID</strong> dan buat <strong>API Token</strong> (izin <em>Workers AI: Edit</em>).</li>
                <li>Tambahkan <span className="font-mono font-semibold">CLOUDFLARE_ACCOUNT_ID</span> dan <span className="font-mono font-semibold">CLOUDFLARE_API_TOKEN</span> di <strong>Settings &gt; Secrets</strong>, lalu muat ulang halaman.</li>
              </ol>
            </div>
          )}

          {/* Settings Row */}
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 p-3.5 rounded-xl border border-slate-200 bg-slate-50">
            <label className="space-y-1 text-xs lg:col-span-2">
              <span className="font-semibold text-slate-700 block">Model FLUX.2</span>
              <select
                value={model}
                disabled={isRunning}
                onChange={(e) =>
                  updatePrefs({ model: e.target.value as CloudflareFluxModelId })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {MODEL_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label} — {opt.hint}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-700 block">Resolusi Output</span>
              <select
                value={resolution}
                disabled={isRunning}
                onChange={(e) =>
                  updatePrefs({ resolution: e.target.value as FluxResolutionMode })
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                <option value="high">
                  Tajam ({project.aspect_ratio === '9:16' ? '768×1344' : '1344×768'}) — Wajah Jelas
                </option>
                <option value="standard">
                  Hemat ({project.aspect_ratio === '9:16' ? '576×1024' : '1024×576'}) — Irit Kuota
                </option>
              </select>
            </label>

            <label className="space-y-1 text-xs">
              <span className="font-semibold text-slate-700 block">Jeda Antar Gambar</span>
              <select
                value={delaySec}
                disabled={isRunning}
                onChange={(e) => setDelaySec(Number(e.target.value))}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {[1, 2, 3, 5, 8].map((s) => (
                  <option key={s} value={s}>
                    {s} detik
                  </option>
                ))}
              </select>
            </label>

            <div className="sm:col-span-2 lg:col-span-4 grid sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1 border-t border-slate-200/80 text-xs">
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={onlyMissing}
                  onChange={(e) => setOnlyMissing(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>Hanya slot kosong</span>
              </label>
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={useRefSheets}
                  onChange={(e) => updatePrefs({ useRefSheets: e.target.checked })}
                  className="rounded border-slate-300"
                />
                <span>Kunci Ref Sheet ({refsReadyCount}/{project.characters.length})</span>
              </label>
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={useCloserFraming}
                  onChange={(e) =>
                    updatePrefs({ useCloserFraming: e.target.checked })
                  }
                  className="rounded border-slate-300"
                />
                <span>Kamera lebih dekat (waist-up)</span>
              </label>
              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={useContinuityAnchor}
                  onChange={(e) =>
                    updatePrefs({ useContinuityAnchor: e.target.checked })
                  }
                  className="rounded border-slate-300"
                />
                <span>Kunci gaya dari Shot 1</span>
              </label>
            </div>
          </div>

          {/* Character Reference Sheet Lock Strip */}
          <div className="border border-slate-200 rounded-xl p-3.5 space-y-2.5 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                <Lock className="w-3.5 h-3.5 text-emerald-700" />
                <span>Lock DNA &amp; Character Reference Sheet (Wajah Tetap)</span>
              </div>
              <span className="text-[11px] text-slate-500">
                Gunakan potret wajah bersih tanpa tulisan/banner seperti &ldquo;LEMBAR KARAKTER&rdquo; agar FLUX.2 meniru wajah lebih akurat.
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {project.characters.map((ch) => {
                const busyThis = generatingCharId === ch.id;
                const recSlot = recurringCast.slots[ch.id];
                const isRecurring = Boolean(
                  recSlot?.pinned &&
                    (recSlot.name.trim() ||
                      recSlot.visual_bible.trim() ||
                      recSlot.reference_sheet_url?.trim()),
                );
                const hasRecSheet = Boolean(
                  isRecurring && recSlot?.reference_sheet_url?.trim(),
                );
                const differsFromRec = Boolean(
                  hasRecSheet &&
                    ch.reference_sheet_url?.trim() !==
                      recSlot?.reference_sheet_url?.trim(),
                );
                return (
                  <div
                    key={ch.id}
                    className={`flex items-center gap-2 p-2 rounded-lg border ${
                      differsFromRec
                        ? 'border-amber-300 bg-amber-50/70'
                        : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    {ch.reference_sheet_url ? (
                      <img
                        src={ch.reference_sheet_url}
                        alt={ch.name}
                        className="w-10 h-10 rounded-md object-cover bg-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-md bg-slate-200 flex items-center justify-center shrink-0">
                        <UserSquare2 className="w-5 h-5 text-slate-500" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold text-slate-900 truncate">
                        {ch.name}
                      </div>
                      <div
                        className={`text-[9px] truncate ${
                          differsFromRec
                            ? 'text-amber-800 font-medium'
                            : isRecurring
                              ? 'text-emerald-700'
                              : 'text-slate-500'
                        }`}
                      >
                        {differsFromRec
                          ? 'Beda dr Tetap'
                          : isRecurring
                            ? 'Karakter Tetap'
                            : 'Karakter Bebas'}
                      </div>
                      <button
                        type="button"
                        disabled={!isConfigured || isRunning || Boolean(generatingCharId)}
                        onClick={() => handleGenerateRefSheet(ch)}
                        className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-medium text-amber-800 hover:text-amber-950 disabled:opacity-40"
                      >
                        {busyThis ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        <span>
                          {hasRecSheet
                            ? 'Ulang dr Tetap'
                            : ch.reference_sheet_url
                              ? 'Ulang Ref'
                              : 'Buat Ref Sheet'}
                        </span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Shot Queue List */}
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border-b border-slate-200">
              <span className="text-xs font-semibold text-slate-900">
                Antrean Shot ({queueEntries.length})
                {cooldownSec > 0 && (
                  <span className="ml-2 text-amber-700 font-medium">
                    · Jeda {cooldownSec} dtk...
                  </span>
                )}
              </span>
              <div className="flex items-center gap-2">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={handleStop}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg"
                  >
                    <Pause className="w-3.5 h-3.5" />
                    <span>Hentikan</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={!isConfigured || queueEntries.length === 0 || Boolean(generatingCharId)}
                    onClick={handleRunQueue}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg disabled:opacity-40"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Mulai Generate ({queueEntries.length} Shot)</span>
                  </button>
                )}
              </div>
            </div>

            {queueEntries.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Semua slot shot sudah terisi. Matikan centang &ldquo;Hanya slot kosong&rdquo; bila ingin mengulang shot tertentu.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto">
                {queueEntries.map((entry) => {
                  const st = statusByKey[entry.key] || 'idle';
                  const err = errorByKey[entry.key];
                  const warn = warningByKey[entry.key];
                  const actualRefInfo = refInfoByKey[entry.key];
                  const thumb = previewByKey[entry.key] || entry.currentUrl;
                  return (
                    <div
                      key={entry.key}
                      className="flex items-center gap-3 px-3.5 py-2.5 text-xs hover:bg-slate-50/70"
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={entry.slotCode}
                          className="w-12 h-12 rounded-md object-cover bg-slate-100 shrink-0"
                        />
                      ) : (
                        <div className="w-12 h-12 rounded-md bg-slate-100 border border-dashed border-slate-300 flex items-center justify-center text-[10px] font-mono text-slate-400 shrink-0">
                          {entry.slotCode}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-slate-900 text-white">
                            {entry.slotCode}
                          </span>
                          <span className="font-medium text-slate-900 truncate">
                            {entry.sceneBadge} · Shot {entry.shotNumber}/{entry.totalShots}
                          </span>
                          {useRefSheets && entry.refCountReady > 0 ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-100 text-emerald-700">
                              {entry.refCountReady} Ref Terkunci
                            </span>
                          ) : useRefSheets && entry.castIds.length > 0 ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-800">
                              0 Ref Sheet
                            </span>
                          ) : null}
                          {st === 'generating' && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-amber-100 text-amber-800">
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              Sedang dibuat...
                            </span>
                          )}
                          {st === 'done' && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-100 text-emerald-700">
                              <Check className="w-2.5 h-2.5" />
                              Tersimpan
                            </span>
                          )}
                          {st === 'error' && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-rose-100 text-rose-700">
                              Gagal
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {err ? (
                            <span className="text-rose-700">{err}</span>
                          ) : warn ? (
                            <span className="text-amber-700">{warn}</span>
                          ) : actualRefInfo ? (
                            `Dipakai: ${actualRefInfo}`
                          ) : entry.boundPreviewNames.length > 0 && useRefSheets ? (
                            `Referensi: ${entry.boundPreviewNames.join(' · ')}`
                          ) : (
                            `Tokoh: ${entry.castIds
                              .map((id) => charById.get(id)?.name || id.toUpperCase())
                              .join(', ') || '-'}`
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!isConfigured || isRunning || Boolean(generatingCharId)}
                        onClick={() => void generateSingleEntry(entry)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md shrink-0 disabled:opacity-40"
                      >
                        <Sparkles className="w-3 h-3 text-amber-700" />
                        <span>{thumb ? 'Ulang' : 'Buat'}</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
