import { useEffect, useRef, useState } from 'react';
import { translateTextWithGemini } from '../lib/api';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  CloudSun,
  Copy,
  Eye,
  Film,
  Images,
  Loader2,
  Lock,
  MapPin,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  ShieldCheck,
  Send,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Type,
  Unlock,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import type {
  CameraMotion,
  CharacterScreenSide,
  CharacterSlotId,
  ComicBackgroundMode,
  KineticCardStyleId,
  LocationMeta,
  PipelineStepId,
  SceneImageFrame,
  SeatingPosturePreset,
  ServerConfigStatus,
  ShotCameraFraming,
  ShotExpressionPreset,
  SpeechBubbleItem,
  StoryProject,
  StoryScene,
} from '../types/project';
import { KINETIC_CARD_STYLES } from '../lib/videoEffectsPresets';
import {
  generateImageWithCloudflare,
  generateImageWithGemini,
  isVideoMediaUrl,
  refineCharacterDnaWithGemini,
  refineLocationDnaWithGemini,
  regenerateFlowPromptWithGemini,
  regenerateSingleLocationDnaWithGemini,
  rewriteVoFromImagesWithGemini,
  suggestNextShotWithGemini,
  uploadSceneImage,
  uploadSceneVideo,
} from '../lib/api';
import {
  buildFlux2CleanScenePrompt,
  buildFlux2ReferenceMetaForShot,
  loadFlux2Prefs,
  replaceShotFileExt,
  saveFlux2Prefs,
  type ImageProviderId,
} from '../lib/flux2Prompt';
import { copyTextToClipboard } from '../lib/clipboard';
import {
  ALL_CHARACTER_SLOT_IDS,
  auditProjectVisualConsistency,
  autoFixProjectVisualConsistency,
  buildFlowPromptWithDna,
  CAMERA_MOTION_LABELS,
  createDefaultCharacterSlot,
  formatSceneBlockingInstruction,
  getAdaptiveStageSlots,
  getDefaultStageOrderForCount,
  getSceneImages,
  getSceneUploadedImages,
  inferLocaleAndCrowdDefaults,
  inferLocationCanonicalPosture,
  mirrorStagePosition,
  resolveSceneCharacterBlocking,
  resolveSceneCharacterIds,
  resolveSceneEffectivePosture,
  resolveSceneLocation,
  SEATING_POSTURE_LABELS,
  SEATING_POSTURE_OPTIONS,
  SHOT_CAMERA_FRAMING_OPTIONS,
  SHOT_EXPRESSION_OPTIONS,
  sortCastIdsLeftToRight,
  STAGE_POSITION_SHORT_ID,
  stripClothingFromCharacterDna,
} from '../lib/projectHelpers';
import {
  makeSlotBackupKey,
  removeImageBackup,
  saveImageBackup,
} from '../lib/imageBackupStore';
import {
  findVisualStylePreset,
  VISUAL_STYLE_PRESETS,
} from '../lib/visualStyles';
import {
  buildFastCutExtrasForScene,
  COMIC_BG_MODE_OPTIONS,
  getComicBgModeOption,
} from '../lib/comicHelpers';
import { SceneThumbnail } from './SceneThumbnail';
import { CloudflareBatchModal } from './CloudflareBatchModal';
import { SpeechBubbleEditorModal } from './SpeechBubbleEditorModal';

interface GoogleFlowStepProps {
  project: StoryProject;
  serverStatus?: ServerConfigStatus | null;
  onChangeProject: (next: StoryProject) => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  onGoToStep: (step: PipelineStepId) => void;
}

type PanelFilter = 'all' | 'main_spine' | 'detour' | 'missing';

export function GoogleFlowStep({
  project,
  serverStatus = null,
  onChangeProject,
  onNotify,
  onGoToStep,
}: GoogleFlowStepProps) {
  const [filter, setFilter] = useState<PanelFilter>('all');
  const [showDnaControls, setShowDnaControls] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [uploadingSceneId, setUploadingSceneId] = useState<string | null>(null);
  const [regeneratingSceneId, setRegeneratingSceneId] = useState<string | null>(
    null,
  );
  const [refiningDna, setRefiningDna] = useState(false);
  const [refiningLocations, setRefiningLocations] = useState(false);
  const [regeneratingLocId, setRegeneratingLocId] = useState<string | null>(
    null,
  );
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [manualCopyModal, setManualCopyModal] = useState<{
    title: string;
    text: string;
  } | null>(null);
  const [activeShotByScene, setActiveShotByScene] = useState<
    Record<string, number>
  >({});
  const [suggestingShotKey, setSuggestingShotKey] = useState<string | null>(
    null,
  );
  const [rewritingVoSceneId, setRewritingVoSceneId] = useState<string | null>(
    null,
  );
  const [voBatchProgress, setVoBatchProgress] = useState<{
    current: number;
    total: number;
  } | null>(null);
  const [visionSummaryByScene, setVisionSummaryByScene] = useState<
    Record<string, string>
  >({});
  const projectRef = useRef(project);
  projectRef.current = project;
  const fileInputsRef = useRef<Record<string, HTMLInputElement | null>>({});
  const addFilesInputsRef = useRef<Record<string, HTMLInputElement | null>>({});
  const [pasteTargetSceneId, setPasteTargetSceneId] = useState<string | null>(null);
  const [dragOverSceneId, setDragOverSceneId] = useState<string | null>(null);
  const pasteTargetSceneIdRef = useRef<string | null>(null);
  pasteTargetSceneIdRef.current = pasteTargetSceneId;
  const pasteTargetShotIdRef = useRef<string | null>(null);
  const activeShotBySceneRef = useRef<Record<string, number>>({});
  activeShotBySceneRef.current = activeShotByScene;
  const uploadSlotHandlerRef = useRef<
    ((scene: StoryScene, shotIndex: number, files: FileList | File[]) => Promise<void>) | null
  >(null);

  const [showConsistencyDetails, setShowConsistencyDetails] = useState(false);
  const [showCloudflareModal, setShowCloudflareModal] = useState(false);
  const [generatingFluxShotKey, setGeneratingFluxShotKey] = useState<string | null>(null);
  const [sendingFlowShotKey, setSendingFlowShotKey] = useState<string | null>(null);
  const [imageProvider, setImageProvider] = useState<ImageProviderId>(
    () => loadFlux2Prefs().provider,
  );
  const [bubbleEditorTarget, setBubbleEditorTarget] = useState<{
    sceneId: string;
    shotIndex: number;
  } | null>(null);
  const consistencyReport = auditProjectVisualConsistency(project);

  const handleAutoFixConsistency = () => {
    const fixed = autoFixProjectVisualConsistency(project);
    onChangeProject(fixed);
    setShowConsistencyDetails(false);
    onNotify(
      'Konsistensi proyek dirapikan: semua DNA pakaian, aksesoris, posisi kiri-kanan (180°), postur duduk/berdiri, latar ruangan & tatapan candid sudah dikunci.',
      'success',
    );
  };

  const filteredScenes = project.scenes.filter((scene) => {
    if (filter === 'main_spine') return scene.track === 'main_spine';
    if (filter === 'detour') return scene.track === 'detour';
    if (filter === 'missing') return getSceneUploadedImages(scene).length === 0;
    return true;
  });

  const handleCopy = async (id: string, text: string, label?: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((current) => (current === id ? null : current));
      }, 1800);
      onNotify(
        label
          ? `${label} berhasil disalin ke clipboard.`
          : 'Prompt Google Flow disalin ke clipboard.',
        'success',
      );
      return;
    }

    setManualCopyModal({
      title: label || 'Salin Prompt Google Flow',
      text,
    });
    onNotify(
      'Browser membatasi akses clipboard otomatis. Salin teks dari jendela yang terbuka.',
      'error',
    );
  };

  const buildFullFlowPrompt = (
    scene: StoryScene,
    shotIndex = 0,
  ) => {
    const allShots = getSceneImages(scene);
    const activeShot = allShots[shotIndex] || allShots[0];
    const sceneLines = scene.lines || [];
    const matchedLineIdx = activeShot?.line_id
      ? sceneLines.findIndex((l) => l.line_id === activeShot.line_id)
      : -1;
    const resolvedLineIdx =
      matchedLineIdx >= 0
        ? matchedLineIdx
        : Math.min(shotIndex, Math.max(0, sceneLines.length - 1));
    const pairedLine = sceneLines[resolvedLineIdx];
    const resolvedSpeaker =
      activeShot?.speaker ||
      (pairedLine && pairedLine.speaker !== 'narrator'
        ? (pairedLine.speaker as CharacterSlotId)
        : shotIndex === 0
          ? scene.primary_speaker
          : undefined);
    const shotExpression =
      shotIndex === 0 ? scene.expression : activeShot?.expression;
    const shotFraming =
      shotIndex === 0 ? scene.shot_framing : activeShot?.shot_framing;
    const comicBgMode =
      shotIndex === 0 ? scene.comic_bg_mode : activeShot?.comic_bg_mode;
    const samePoseReaction =
      shotIndex > 0 ? Boolean(activeShot?.same_pose_reaction) : false;
    return buildFlowPromptWithDna(project, scene, {
      shotIndex,
      totalShots: allShots.length,
      caption: activeShot?.caption,
      cameraMotion: activeShot?.camera_motion || scene.camera_motion,
      speaker: resolvedSpeaker,
      lineIndex: resolvedLineIdx,
      pairedLineText: pairedLine?.text,
      pairedLineSpeaker: pairedLine?.speaker,
      expression: shotExpression,
      shotFraming,
      comicBgMode,
      samePoseReaction,
    });
  };

  const handleSendShotToGoogleFlow = async (scene: StoryScene, shotIndex: number) => {
    const shotKey = `${scene.scene_id}:${shotIndex}`;
    if (sendingFlowShotKey) return;
    setSendingFlowShotKey(shotKey);
    try {
      const prompt = buildFullFlowPrompt(scene, shotIndex);
      if (!prompt.trim()) throw new Error('Prompt Shot masih kosong.');

      const characterIds = resolveSceneCharacterIds(projectRef.current, scene);
      const references = (await Promise.all(characterIds.map(async (characterId) => {
        const character = projectRef.current.characters.find((item) => item.id === characterId);
        const url = character?.reference_sheet_url?.trim();
        if (!character || !url) return null;
        let assetName = '';
        try {
          const pathname = new URL(url, window.location.origin).pathname;
          assetName = decodeURIComponent(pathname.split('/').filter(Boolean).pop() || '');
        } catch {
          assetName = decodeURIComponent(url.split('/').filter(Boolean).pop() || '');
        }
        if (!assetName) return null;

        // Read the existing reference sheet through the app's normal URL access.
        // No Google cookies, tokens, or undocumented Flow endpoints are used.
        const response = await fetch(url, { method: 'GET', credentials: 'omit', mode: 'cors' });
        if (!response.ok) {
          throw new Error(`Gagal membaca Character Sheet ${character.name} (HTTP ${response.status}). Pastikan URL gambar dapat diakses.`);
        }
        const blob = await response.blob();
        if (!blob.type.startsWith('image/')) {
          throw new Error(`File Character Sheet ${character.name} bukan gambar yang didukung.`);
        }
        if (blob.size > 5 * 1024 * 1024) {
          throw new Error(`Character Sheet ${character.name} melebihi batas otomatis 5 MB. Kecilkan ukuran gambar terlebih dahulu.`);
        }
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error(`Gagal membaca data gambar ${character.name}.`));
          reader.onerror = () => reject(new Error(`Gagal membaca data gambar ${character.name}.`));
          reader.readAsDataURL(blob);
        });

        return {
          name: character.name,
          displayName: `${character.id.toUpperCase()} · ${character.name}`,
          slotId: character.id,
          aliases: [character.id, character.id.toUpperCase(), `${character.id.toUpperCase()} · ${character.name}`],
          assetName,
          url,
          dataUrl,
          mimeType: blob.type,
        };
      }))).filter((item): item is NonNullable<typeof item> => Boolean(item));

      if (references.length === 0) {
        throw new Error('Character sheet belum memiliki Reference Sheet URL di data karakter AlurStudio. Isi/unggah reference sheet karakter terlebih dahulu.');
      }

      const jobId = `ofc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const requestId = jobId;
      const response = await new Promise<any>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          window.removeEventListener('message', onMessage);
          reject(new Error('Koneksi ekstensi tidak merespons. Pastikan OUR FLOW CONNECTOR aktif dan halaman AlurStudio sudah di-refresh.'));
        }, 8000);
        const onMessage = (event: MessageEvent) => {
          if (event.source !== window || event.origin !== window.location.origin) return;
          if (event.data?.channel !== 'OUR_FLOW_CONNECTOR' || event.data?.type !== 'SHOT_QUEUED' || event.data?.requestId !== requestId) return;
          window.clearTimeout(timeout);
          window.removeEventListener('message', onMessage);
          resolve(event.data.payload);
        };
        window.addEventListener('message', onMessage);
        window.postMessage({
          channel: 'OUR_FLOW_CONNECTOR',
          type: 'QUEUE_SHOT',
          requestId,
          payload: {
            jobId,
            sceneId: scene.scene_id,
            shotId: getSceneImages(scene)[shotIndex]?.id || (shotIndex === 0 ? 'primary' : `shot_${shotIndex}`),
            prompt,
            references,
          },
        }, window.location.origin);
      });

      if (!response?.ok) throw new Error(response?.error || 'Gagal mengantrekan Shot ke ekstensi.');
      onNotify(
        response.message || `Shot ${shotIndex + 1} masuk ke antrean OUR FLOW CONNECTOR.`,
        response.flowApplyRequested ? 'success' : 'error',
      );
    } catch (error) {
      onNotify(error instanceof Error ? error.message : 'Gagal mengirim Shot ke Google Flow.', 'error');
    } finally {
      setSendingFlowShotKey(null);
    }
  };

  // Draft Bahasa Indonesia untuk edit manual. Data tetap disimpan dalam English.
  const [idDrafts, setIdDrafts] = useState<Record<string, string>>({});
  const [translatingKey, setTranslatingKey] = useState('');

  const openIdDraft = async (key: string, enText: string) => {
    if (!enText.trim()) {
      onNotify('Isi aksi dulu sebelum diterjemahkan.', 'error');
      return;
    }
    setTranslatingKey(key);
    try {
      const res = await translateTextWithGemini(enText, 'id');
      setIdDrafts((prev) => ({ ...prev, [key]: res.text }));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menerjemahkan ke Indonesia.', 'error');
    } finally {
      setTranslatingKey('');
    }
  };

  const discardIdDraft = (key: string) =>
    setIdDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });

  const HOOK_SCENE_ID = '__hook__';
  const buildHookScene = (): StoryScene => {
    const first = project.scenes[0];
    const hookText = project.hook_tts.text.trim();
    return {
      ...(first as StoryScene),
      scene_id: HOOK_SCENE_ID,
      badge: 'Hook Pembuka',
      track: 'main_spine',
      image_prompt: hookText,
      lines: [
        {
          line_id: 'hook_tts',
          speaker: project.hook_tts.speaker || 'narrator',
          text: hookText,
        } as StoryScene['lines'][number],
      ],
      image_url: project.hook_tts.image_url,
      image_file: project.hook_tts.image_file,
      media_type: project.hook_tts.media_type,
      extra_images: [],
    } as StoryScene;
  };

  const handleGenerateShotWithCloudflare = async (
    scene: StoryScene,
    shotIndex: number,
  ) => {
    const slotKey = `${scene.scene_id}:${shotIndex}`;
    if (generatingFluxShotKey) return;

    // Draft Bahasa Indonesia diterjemahkan kembali ke English sebelum generate.
    const sceneDraftKey = `scene:${scene.scene_id}`;
    const shotDraftKey = `shot:${scene.scene_id}:${shotIndex}`;
    const sceneDraft = idDrafts[sceneDraftKey]?.trim();
    const shotDraft = shotIndex > 0 ? idDrafts[shotDraftKey]?.trim() : '';
    if (sceneDraft || shotDraft) {
      setTranslatingKey('generate');
      try {
        const enScene = sceneDraft ? (await translateTextWithGemini(sceneDraft, 'en')).text : undefined;
        const enShot = shotDraft ? (await translateTextWithGemini(shotDraft, 'en')).text : undefined;
        const cur = projectRef.current;
        const nextProject: StoryProject = {
          ...cur,
          scenes: cur.scenes.map((s) => {
            if (s.scene_id !== scene.scene_id) return s;
            const updated: StoryScene = { ...s };
            if (enScene !== undefined) updated.image_prompt = enScene;
            if (enShot !== undefined) {
              updated.extra_images = (s.extra_images || []).map((f, i) =>
                i === shotIndex - 1 ? { ...f, caption: enShot } : f,
              );
            }
            return updated;
          }),
        };
        projectRef.current = nextProject;
        onChangeProject(nextProject);
        setIdDrafts((prev) => {
          const next = { ...prev };
          delete next[sceneDraftKey];
          delete next[shotDraftKey];
          return next;
        });
      } catch (err) {
        onNotify(
          err instanceof Error ? err.message : 'Gagal menerjemahkan ke English. Generate dibatalkan.',
          'error',
        );
        return;
      } finally {
        setTranslatingKey('');
      }
    }
    const prefs = loadFlux2Prefs();
    const useGemini = prefs.provider === 'gemini';
    if (useGemini) {
      if (!serverStatus?.geminiImageConfigured) {
        onNotify(
          'Aktifkan GEMINI_API_KEY di menu Setting Env terlebih dahulu.',
          'error',
        );
        return;
      }
    } else if (!serverStatus?.cloudflareConfigured) {
      setShowCloudflareModal(true);
      onNotify(
        'Aktifkan CLOUDFLARE_ACCOUNT_ID & CLOUDFLARE_API_TOKEN di menu Setting Env terlebih dahulu.',
        'error',
      );
      return;
    }

    setGeneratingFluxShotKey(slotKey);
    try {
      const curProject = projectRef.current;
      const freshScene =
        curProject.scenes.find((s) => s.scene_id === scene.scene_id) || scene;
      const allShots = getSceneImages(freshScene);
      const targetShot = allShots[shotIndex] || allShots[0];
      const shotId =
        shotIndex === 0
          ? 'primary'
          : freshScene.extra_images?.[shotIndex - 1]?.id || `shot_${shotIndex}`;
      const shotNumber = shotIndex + 1;
      const castIds = resolveSceneCharacterIds(curProject, freshScene);
      const { meta } = buildFlux2ReferenceMetaForShot(
        curProject,
        freshScene,
        castIds,
        shotIndex,
        {
          useRefSheets: prefs.useRefSheets,
          useContinuityAnchor: prefs.useContinuityAnchor,
        },
      );
      if (prefs.useRefSheets) {
        const missingSheet = castIds
          .map((cid) => curProject.characters.find((c) => c.id === cid))
          .filter((ch): ch is NonNullable<typeof ch> => Boolean(ch) && !ch!.reference_sheet_url)
          .map((ch) => ch.name || ch.id.toUpperCase());
        if (missingSheet.length > 0) {
          onNotify(
            `Tokoh ${missingSheet.join(', ')} belum punya character sheet, jadi wajahnya bisa berbeda antar shot. Unggah sheet di tab Karakter Tetap.`,
            'error',
          );
        }
      }
      const fallbackFlowPrompt = buildFullFlowPrompt(freshScene, shotIndex);
      const fluxPrompt = buildFlux2CleanScenePrompt(
        curProject,
        freshScene,
        shotIndex,
        allShots.length,
        prefs.useCloserFraming,
        fallbackFlowPrompt,
      );

      const res = useGemini
        ? await generateImageWithGemini({
            prompt: fluxPrompt,
            sceneId: `${freshScene.scene_id}_s${shotNumber}`,
            aspectRatio: curProject.aspect_ratio || '16:9',
            resolution: prefs.resolution,
            referenceMeta: meta,
          })
        : await generateImageWithCloudflare({
            prompt: fluxPrompt,
            sceneId: `${freshScene.scene_id}_s${shotNumber}`,
            aspectRatio: curProject.aspect_ratio || '16:9',
            model: prefs.model,
            resolution: prefs.resolution,
            referenceMeta: meta,
            ...(prefs.model === '@cf/black-forest-labs/flux-2-dev'
              ? { steps: 25 }
              : {}),
          });

      if (res.dataUrl) {
        await saveImageBackup(res.imageUrl, res.dataUrl, [
          makeSlotBackupKey(freshScene.scene_id, shotId),
        ]);
      }

      const latest = projectRef.current;
      if (scene.scene_id === HOOK_SCENE_ID) {
        const nextHookProject: StoryProject = {
          ...latest,
          hook_tts: {
            ...latest.hook_tts,
            image_url: res.imageUrl,
            image_file: 'assets/images/hook_tts.png',
            media_type: undefined,
          },
        };
        projectRef.current = nextHookProject;
        onChangeProject(nextHookProject);
        onNotify('Gambar Hook Pembuka berhasil dibuat.', 'success');
        return;
      }
      const nextScenes = latest.scenes.map((sc) => {
        if (sc.scene_id !== freshScene.scene_id) return sc;
        if (shotIndex === 0) {
          return {
            ...sc,
            image_url: res.imageUrl,
            media_type: undefined,
            image_file: replaceShotFileExt(
              sc.image_file,
              res.imageUrl,
              `assets/images/${sc.scene_id}`,
            ),
          };
        }
        const nextExtras: SceneImageFrame[] = [...(sc.extra_images || [])];
        const extraIdx = shotIndex - 1;
        if (nextExtras[extraIdx]) {
          nextExtras[extraIdx] = {
            ...nextExtras[extraIdx],
            image_url: res.imageUrl,
            media_type: undefined,
            image_file: replaceShotFileExt(
              nextExtras[extraIdx].image_file,
              res.imageUrl,
              `assets/images/${sc.scene_id}_shot_${shotNumber}`,
            ),
          };
        }
        return { ...sc, extra_images: nextExtras };
      });
      const nextProject: StoryProject = { ...latest, scenes: nextScenes };
      projectRef.current = nextProject;
      onChangeProject(nextProject);
      setActiveShotByScene((prev) => ({ ...prev, [freshScene.scene_id]: shotIndex }));

      if ((res.skippedRefs || 0) > 0) {
        onNotify(
          `Shot ${shotNumber} selesai (${targetShot?.id || shotNumber}), tetapi ${res.skippedRefs} foto referensi tidak terbaca di server. Unggah ulang Ref Sheet agar Lock DNA aktif.`,
          'error',
        );
      } else {
        const refSummary =
          res.boundRefs && res.boundRefs.length > 0
            ? ` · Ref: ${res.boundRefs.map((n, i) => `img${i + 1}:${n}`).join(', ')}`
            : '';
        onNotify(
          `Shot ${shotNumber} (${freshScene.badge || freshScene.scene_id}) berhasil digenerate ulang${refSummary}.`,
          'success',
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : `Gagal generate ulang Shot ${shotIndex + 1} via Cloudflare FLUX.2.`,
        'error',
      );
    } finally {
      setGeneratingFluxShotKey(null);
    }
  };

  const updateShotVisualMeta = (
    sceneId: string,
    shotIndex: number,
    patch: {
      expression?: ShotExpressionPreset;
      shot_framing?: ShotCameraFraming;
      comic_bg_mode?: ComicBackgroundMode;
      same_pose_reaction?: boolean;
      speech_bubbles?: SpeechBubbleItem[];
      is_text_card?: boolean;
      text_card_headline?: string;
      text_card_style?: KineticCardStyleId;
    },
  ) => {
    const cur = projectRef.current;
    onChangeProject({
      ...cur,
      scenes: cur.scenes.map((sc) => {
        if (sc.scene_id !== sceneId) return sc;
        if (shotIndex === 0) {
          return {
            ...sc,
            ...(patch.expression !== undefined ? { expression: patch.expression } : {}),
            ...(patch.shot_framing !== undefined
              ? { shot_framing: patch.shot_framing }
              : {}),
            ...(patch.comic_bg_mode !== undefined
              ? { comic_bg_mode: patch.comic_bg_mode }
              : {}),
            ...(patch.speech_bubbles !== undefined
              ? { speech_bubbles: patch.speech_bubbles }
              : {}),
            ...(patch.is_text_card !== undefined
              ? { is_text_card: patch.is_text_card }
              : {}),
            ...(patch.text_card_headline !== undefined
              ? { text_card_headline: patch.text_card_headline }
              : {}),
            ...(patch.text_card_style !== undefined
              ? { text_card_style: patch.text_card_style }
              : {}),
          };
        }
        const extras = [...(sc.extra_images || [])];
        const extraIdx = shotIndex - 1;
        if (!extras[extraIdx]) return sc;
        extras[extraIdx] = {
          ...extras[extraIdx],
          ...(patch.expression !== undefined ? { expression: patch.expression } : {}),
          ...(patch.shot_framing !== undefined
            ? { shot_framing: patch.shot_framing }
            : {}),
          ...(patch.comic_bg_mode !== undefined
            ? { comic_bg_mode: patch.comic_bg_mode }
            : {}),
          ...(patch.same_pose_reaction !== undefined
            ? { same_pose_reaction: patch.same_pose_reaction }
            : {}),
          ...(patch.speech_bubbles !== undefined
            ? { speech_bubbles: patch.speech_bubbles }
            : {}),
          ...(patch.is_text_card !== undefined
            ? { is_text_card: patch.is_text_card }
            : {}),
          ...(patch.text_card_headline !== undefined
            ? { text_card_headline: patch.text_card_headline }
            : {}),
          ...(patch.text_card_style !== undefined
            ? { text_card_style: patch.text_card_style }
            : {}),
        };
        return { ...sc, extra_images: extras };
      }),
    });
  };

  const toggleDnaLock = (id: CharacterSlotId) => {
    onChangeProject({
      ...project,
      characters: project.characters.map((c) =>
        c.id === id ? { ...c, dna_locked: !c.dna_locked } : c,
      ),
    });
  };

  const toggleOutfitLock = (id: CharacterSlotId) => {
    const target = project.characters.find((c) => c.id === id);
    const nextLocked = target?.outfit_locked === false;
    onChangeProject({
      ...project,
      characters: project.characters.map((c) =>
        c.id === id
          ? {
              ...c,
              outfit_locked: nextLocked,
              ...(nextLocked ? { dna_locked: true } : {}),
            }
          : c,
      ),
    });
  };

  const lockAllCharacterDna = () => {
    onChangeProject({
      ...project,
      auto_inject_locked_dna: true,
      characters: project.characters.map((c) => ({
        ...c,
        dna_locked: true,
        outfit_locked: true,
      })),
    });
    onNotify(
      'Semua karakter (Tokoh A–D) & pakaian lengkap (atasan, celana/rok, sepatu/sandal, aksesoris) dikunci dan disuntikkan ke setiap prompt Flow.',
      'success',
    );
  };

  const toggleSceneCastMember = (scene: StoryScene, charId: CharacterSlotId) => {
    const currentCast = resolveSceneCharacterIds(project, scene);
    const exists = currentCast.includes(charId);
    const nextCast = exists
      ? currentCast.filter((id) => id !== charId)
      : [...currentCast, charId];

    // Keep at least 1 character selected in a scene
    if (nextCast.length === 0) {
      onNotify('Minimal 1 tokoh harus aktif pada adegan ini.', 'error');
      return;
    }

    // Order by character list order
    const orderedCast = project.characters
      .map((c) => c.id)
      .filter((id) => nextCast.includes(id));

    onChangeProject({
      ...project,
      scenes: project.scenes.map((s) =>
        s.scene_id === scene.scene_id ? { ...s, cast_ids: orderedCast } : s,
      ),
    });
  };

  const handleRefineCharacterDna = async () => {
    setRefiningDna(true);
    try {
      const res = await refineCharacterDnaWithGemini({
        projectTitle: project.project_title,
        visualStyleAnchor: project.visual_style_anchor,
        characters: project.characters.map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          visual_bible: c.visual_bible,
          outfit_dna: c.outfit_dna || '',
        })),
      });

      const byId = new Map(
        res.characters.map((item) => [item.id, item]),
      );

      onChangeProject({
        ...project,
        auto_inject_locked_dna: true,
        characters: project.characters.map((c) => {
          const updated = byId.get(c.id);
          return {
            ...c,
            visual_bible: updated?.visual_bible || c.visual_bible,
            outfit_dna: updated?.outfit_dna || c.outfit_dna || '',
            dna_locked: true,
            outfit_locked: true,
          };
        }),
      });

      onNotify(
        'DNA visual + pakaian lengkap (atasan, celana/rok, sepatu/sandal & aksesoris) semua karakter diperkuat dan dikunci.',
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal memperkuat DNA visual karakter.',
        'error',
      );
    } finally {
      setRefiningDna(false);
    }
  };

  const toggleLocationLock = (locId: string) => {
    const locations = project.locations || [];
    onChangeProject({
      ...project,
      locations: locations.map((loc) =>
        loc.id === locId ? { ...loc, dna_locked: !loc.dna_locked } : loc,
      ),
    });
  };

  const toggleLocationWeatherLock = (locId: string) => {
    const locations = project.locations || [];
    const target = locations.find((loc) => loc.id === locId);
    const nextWeatherLocked = target?.weather_locked === false;
    onChangeProject({
      ...project,
      locations: locations.map((loc) =>
        loc.id === locId
          ? {
              ...loc,
              weather_locked: nextWeatherLocked,
              ...(nextWeatherLocked ? { dna_locked: true } : {}),
            }
          : loc,
      ),
    });
    onNotify(
      nextWeatherLocked
        ? `Cuaca & suasana waktu untuk "${target?.name || locId}" dikunci.`
        : `Kunci cuaca untuk "${target?.name || locId}" dibuka.`,
      'success',
    );
  };

  const lockAllLocationDna = () => {
    const locations = project.locations || [];
    onChangeProject({
      ...project,
      auto_inject_locked_location: true,
      locations: locations.map((loc) => ({
        ...loc,
        dna_locked: true,
        weather_locked: true,
      })),
    });
    onNotify(
      `Semua ${locations.length} latar belakang, detail ruangan & cuaca dikunci dan otomatis disuntikkan ke setiap prompt Flow.`,
      'success',
    );
  };

  const updateLocationField = (
    locId: string,
    field: 'name' | 'environment_dna' | 'weather_dna',
    value: string,
  ) => {
    const locations = project.locations || [];
    onChangeProject({
      ...project,
      locations: locations.map((loc) =>
        loc.id === locId ? { ...loc, [field]: value } : loc,
      ),
    });
  };

  const updateLocationPosture = (
    locId: string,
    posture: SeatingPosturePreset,
  ) => {
    const locations = project.locations || [];
    onChangeProject({
      ...project,
      auto_inject_locked_location: true,
      locations: locations.map((loc) =>
        loc.id === locId
          ? {
              ...loc,
              seating_posture: posture,
              posture_locked: posture !== 'free',
            }
          : loc,
      ),
    });
  };

  const updateScenePosture = (
    sceneId: string,
    posture: SeatingPosturePreset,
  ) => {
    onChangeProject({
      ...project,
      scenes: project.scenes.map((s) =>
        s.scene_id === sceneId
          ? {
              ...s,
              seating_posture: posture === 'auto' ? undefined : posture,
            }
          : s,
      ),
    });
  };

  const addLocation = () => {
    const locations = project.locations || [];
    let nextNum = locations.length + 1;
    const existingIds = new Set(locations.map((l) => l.id));
    while (existingIds.has(`loc_${nextNum}`)) {
      nextNum += 1;
    }
    const newLoc: LocationMeta = {
      id: `loc_${nextNum}`,
      name: `Lokasi Baru ${nextNum}`,
      environment_dna:
        'Consistent Indonesian room setting, cream-painted plaster walls, 40x40cm beige ceramic tile floor, one rectangular teak-framed casement window centered on the left wall with open white sheer curtains, one round 3000K warm-white ceiling dome lamp centered overhead plus a matte-black desk lamp clipped on the far-right corner of an oak wooden desk against the rear wall, charcoal swivel chair centered in front, open spiral notebook on desk center-left with a yellow wooden pencil aligned vertically beside its right margin and a white ceramic mug at upper-right, no people inside',
      weather_dna:
        'Warm bright late-morning sunlight with soft clear pale-blue sky visible outside the window, dry outdoor foliage, steady natural daylight entering diagonally from the left',
      weather_locked: true,
      dna_locked: true,
    };
    onChangeProject({
      ...project,
      auto_inject_locked_location: true,
      locations: [...locations, newLoc],
    });
    onNotify(`Lokasi ${newLoc.id.toUpperCase()} ditambahkan dan dikunci beserta cuaca.`, 'success');
  };

  const removeLocation = (locId: string) => {
    const locations = project.locations || [];
    if (locations.length <= 1) {
      onNotify('Minimal harus ada 1 latar belakang utama pada proyek.', 'error');
      return;
    }
    const remaining = locations.filter((l) => l.id !== locId);
    const fallbackId = remaining[0].id;
    onChangeProject({
      ...project,
      locations: remaining,
      scenes: project.scenes.map((s) =>
        s.location_id === locId ? { ...s, location_id: fallbackId } : s,
      ),
    });
    onNotify(`Lokasi ${locId.toUpperCase()} dihapus.`, 'success');
  };

  const setSceneLocation = (sceneId: string, locId: string) => {
    onChangeProject({
      ...project,
      scenes: project.scenes.map((s) =>
        s.scene_id === sceneId ? { ...s, location_id: locId } : s,
      ),
    });
  };

  const handleRefineLocationDna = async () => {
    setRefiningLocations(true);
    try {
      const res = await refineLocationDnaWithGemini({
        projectTitle: project.project_title,
        visualStyleAnchor: project.visual_style_anchor,
        locations: (project.locations || []).map((l) => ({
          id: l.id,
          name: l.name,
          environment_dna: l.environment_dna,
          weather_dna: l.weather_dna || '',
          weather_locked: l.weather_locked !== false,
          dna_locked: Boolean(l.dna_locked),
        })),
        scenes: project.scenes.map((s) => ({
          scene_id: s.scene_id,
          badge: s.badge,
          image_prompt: s.image_prompt,
          text_summary: s.lines.map((l) => l.text).join(' ').slice(0, 320),
        })),
      });

      const nextLocations: LocationMeta[] =
        Array.isArray(res.locations) && res.locations.length > 0
          ? res.locations.map((loc, idx) => {
              const prevLoc = (project.locations || []).find(
                (p) => p.id === (loc.id || `loc_${idx + 1}`),
              );
              return {
                id: loc.id || `loc_${idx + 1}`,
                name: loc.name || `Lokasi ${idx + 1}`,
                environment_dna: loc.environment_dna || '',
                weather_dna:
                  (loc.weather_dna || '').trim() || prevLoc?.weather_dna || '',
                weather_locked: true,
                dna_locked: true,
              };
            })
          : (project.locations || []).map((l) => ({
              ...l,
              weather_locked: true,
              dna_locked: true,
            }));

      const validLocIds = new Set(nextLocations.map((l) => l.id));
      const sceneLocMap = new Map(
        (res.scene_locations || []).map((item) => [
          item.scene_id,
          item.location_id,
        ]),
      );

      onChangeProject({
        ...project,
        auto_inject_locked_location: true,
        locations: nextLocations,
        scenes: project.scenes.map((s) => {
          const mapped = sceneLocMap.get(s.scene_id);
          return {
            ...s,
            location_id:
              mapped && validLocIds.has(mapped)
                ? mapped
                : s.location_id && validLocIds.has(s.location_id)
                  ? s.location_id
                  : nextLocations[0]?.id,
          };
        }),
      });

      onNotify(
        `${nextLocations.length} DNA Latar Belakang & Bangunan diperkuat (anti-ramen/anti-berubah perabot) dan langsung dipetakan ke semua ${project.scenes.length} scene.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal memperkuat DNA latar belakang.',
        'error',
      );
    } finally {
      setRefiningLocations(false);
    }
  };

  const handleRegenerateSingleLocation = async (locId: string) => {
    const latest = projectRef.current;
    const targetLoc = (latest.locations || []).find((l) => l.id === locId);
    if (!targetLoc) return;
    if (!targetLoc.name.trim()) {
      onNotify(
        'Isi nama tempat/lokasi terlebih dahulu sebelum menekan Regenerate Prompt.',
        'error',
      );
      return;
    }

    setRegeneratingLocId(locId);
    try {
      const relatedScenes = latest.scenes.filter(
        (s) => resolveSceneLocation(latest, s)?.id === locId,
      );
      const sceneContextSummary = relatedScenes
        .slice(0, 6)
        .map(
          (s) =>
            `- ${s.scene_id} (${s.badge}): ${s.lines.map((l) => l.text).join(' ').slice(0, 140)}`,
        )
        .join('\n');

      const res = await regenerateSingleLocationDnaWithGemini({
        projectTitle: latest.project_title,
        storyIdea: latest.story_idea,
        visualStyleAnchor: latest.visual_style_anchor,
        location: {
          id: targetLoc.id,
          name: targetLoc.name.trim(),
          environment_dna: targetLoc.environment_dna,
          weather_dna: targetLoc.weather_dna,
        },
        sceneContextSummary,
      });

      const after = projectRef.current;
      onChangeProject({
        ...after,
        locations: (after.locations || []).map((l) =>
          l.id === locId
            ? {
                ...l,
                environment_dna: res.environment_dna,
                ...(res.weather_dna ? { weather_dna: res.weather_dna } : {}),
                dna_locked: true,
                weather_locked: true,
              }
            : l,
        ),
      });

      onNotify(
        relatedScenes.length > 0
          ? `Prompt DNA latar "${targetLoc.name}" berhasil diperbarui. Otomatis ikut disuntikkan ke ${relatedScenes.length} adegan yang memakai lokasi ini.`
          : `Prompt DNA latar "${targetLoc.name}" berhasil di-regenerate.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal me-regenerate prompt DNA latar belakang.',
        'error',
      );
    } finally {
      setRegeneratingLocId(null);
    }
  };

  const VALID_SHOT_FRAMINGS = new Set<ShotCameraFraming>(
    SHOT_CAMERA_FRAMING_OPTIONS.map((opt) => opt.id),
  );

  const normalizeFramingValue = (val?: string): ShotCameraFraming | undefined => {
    if (!val) return undefined;
    return VALID_SHOT_FRAMINGS.has(val as ShotCameraFraming)
      ? (val as ShotCameraFraming)
      : undefined;
  };

  const applyRegeneratedShots = (
    s: StoryScene,
    sceneCastIds: CharacterSlotId[],
    locationId: string | undefined,
    res: {
      image_prompt: string;
      present_cast_ids?: CharacterSlotId[];
      shot_framing?: string;
      shot_captions?: Array<{
        shot_index: number;
        caption: string;
        speaker?: CharacterSlotId;
        shot_framing?: string;
        camera_motion?: CameraMotion;
      }>;
    },
    expandShots = false,
  ): StoryScene => {
    const validSlots = new Set<CharacterSlotId>(ALL_CHARACTER_SLOT_IDS);
    const detectedCast = Array.isArray(res.present_cast_ids)
      ? res.present_cast_ids.filter((id): id is CharacterSlotId => validSlots.has(id))
      : [];
    const captionSpeakers = Array.isArray(res.shot_captions)
      ? res.shot_captions
          .map((sc) => sc.speaker)
          .filter((sp): sp is CharacterSlotId => Boolean(sp && validSlots.has(sp)))
      : [];
    const mergedCastIds =
      detectedCast.length > 0 || captionSpeakers.length > 0
        ? Array.from(new Set([...sceneCastIds, ...detectedCast, ...captionSpeakers]))
        : sceneCastIds;

    const returnedShots = Array.isArray(res.shot_captions)
      ? [...res.shot_captions].sort((a, b) => a.shot_index - b.shot_index)
      : [];
    const returnedShotMap = new Map(returnedShots.map((sc) => [sc.shot_index, sc]));
    const shot0Meta = returnedShotMap.get(0);
    const nextPrimaryFraming =
      normalizeFramingValue(res.shot_framing) ||
      normalizeFramingValue(shot0Meta?.shot_framing) ||
      s.shot_framing;

    const existingExtras = Array.isArray(s.extra_images) ? [...s.extra_images] : [];
    const updatedExtras: SceneImageFrame[] = existingExtras.map((ex, idx) => {
      const updated = returnedShotMap.get(idx + 1);
      if (!updated) return ex;
      const validSpeaker =
        updated.speaker && validSlots.has(updated.speaker)
          ? updated.speaker
          : ex.speaker;
      const nextFraming = normalizeFramingValue(updated.shot_framing) || ex.shot_framing;
      return {
        ...ex,
        caption: updated.caption || ex.caption,
        ...(validSpeaker ? { speaker: validSpeaker } : {}),
        ...(nextFraming ? { shot_framing: nextFraming } : {}),
        ...(updated.camera_motion ? { camera_motion: updated.camera_motion } : {}),
      };
    });

    if (expandShots || existingExtras.length === 0) {
      const stamp = Date.now();
      for (const sc of returnedShots) {
        if (sc.shot_index < 1) continue;
        const targetExtraIdx = sc.shot_index - 1;
        if (targetExtraIdx < updatedExtras.length) continue;
        const matchedLine =
          s.lines[Math.min(sc.shot_index, Math.max(0, s.lines.length - 1))];
        const validSpeaker =
          sc.speaker && validSlots.has(sc.speaker)
            ? sc.speaker
            : matchedLine && matchedLine.speaker !== 'narrator'
              ? matchedLine.speaker
              : undefined;
        const nextFraming = normalizeFramingValue(sc.shot_framing);
        updatedExtras.push({
          id: `shot_${stamp}_${sc.shot_index}`,
          image_file: `assets/images/${s.scene_id}_shot_${sc.shot_index + 1}.png`,
          ...(matchedLine?.line_id ? { line_id: matchedLine.line_id } : {}),
          ...(validSpeaker ? { speaker: validSpeaker } : {}),
          caption: sc.caption,
          camera_motion: sc.camera_motion || s.camera_motion || 'slow_zoom_in',
          ...(nextFraming ? { shot_framing: nextFraming } : {}),
        });
      }
    }

    return {
      ...s,
      cast_ids: mergedCastIds,
      location_id: locationId,
      image_prompt: res.image_prompt,
      ...(nextPrimaryFraming ? { shot_framing: nextPrimaryFraming } : {}),
      ...(updatedExtras.length > 0 ? { extra_images: updatedExtras } : {}),
    };
  };

  const handleRegenerateScenePrompt = async (
    scene: StoryScene,
    expandShots = false,
  ) => {
    setRegeneratingSceneId(scene.scene_id);
    try {
      const sceneCastIds = resolveSceneCharacterIds(project, scene);
      const sceneLocation = resolveSceneLocation(project, scene);
      const shouldExpand = expandShots || !scene.extra_images?.length;
      const targetShotCount = shouldExpand
        ? Math.max(
            2,
            Math.min(
              4,
              Math.max(
                scene.lines.length + 1,
                scene.extra_images ? scene.extra_images.length + 1 : 3,
              ),
            ),
          )
        : Math.max(1, (scene.extra_images?.length || 0) + 1);
      const res = await regenerateFlowPromptWithGemini({
        scene: {
          scene_id: scene.scene_id,
          badge: scene.badge,
          camera_motion: scene.camera_motion,
          primary_speaker:
            scene.primary_speaker ||
            scene.lines.find(
              (l): l is typeof l & { speaker: CharacterSlotId } =>
                l.speaker !== 'narrator',
            )?.speaker ||
            sceneCastIds[0],
          cast_ids: sceneCastIds,
          location_id: sceneLocation?.id,
          lines: scene.lines.map((l) => ({
            line_id: l.line_id,
            speaker: l.speaker,
            text: l.text,
          })),
          ...(scene.extra_images && scene.extra_images.length > 0
            ? {
                extra_shots: scene.extra_images.map((ex) => ({
                  id: ex.id,
                  line_id: ex.line_id,
                  speaker: ex.speaker,
                  caption: ex.caption,
                })),
              }
            : {}),
        },
        visualStyleAnchor: project.visual_style_anchor,
        aspectRatio: project.aspect_ratio || '16:9',
        deliveryStyle: project.delivery_style || 'auto',
        expandShots: shouldExpand,
        targetShotCount,
        characters: project.characters.map((c) => ({
          id: c.id,
          name: c.name,
          visual_bible: c.visual_bible,
          outfit_dna: c.outfit_dna || '',
          dna_locked: Boolean(c.dna_locked),
          outfit_locked: c.outfit_locked !== false,
        })),
        location: sceneLocation
          ? {
              id: sceneLocation.id,
              name: sceneLocation.name,
              environment_dna: sceneLocation.environment_dna,
              weather_dna: sceneLocation.weather_dna,
              weather_locked: sceneLocation.weather_locked !== false,
              dna_locked: Boolean(sceneLocation.dna_locked),
              seating_posture:
                resolveSceneEffectivePosture(project, scene, sceneLocation) ||
                sceneLocation.seating_posture ||
                'auto',
            }
          : undefined,
        blockingSpec:
          project.auto_inject_locked_blocking !== false &&
          scene.blocking_locked !== false
            ? formatSceneBlockingInstruction(project, scene, sceneCastIds)
            : undefined,
      });
      const updatedScene = applyRegeneratedShots(
        scene,
        sceneCastIds,
        sceneLocation?.id,
        res,
        shouldExpand,
      );
      onChangeProject({
        ...project,
        scenes: project.scenes.map((s) =>
          s.scene_id === scene.scene_id ? updatedScene : s,
        ),
      });
      const totalShotsNow = 1 + (updatedScene.extra_images?.length || 0);
      onNotify(
        totalShotsNow > 1
          ? `Prompt Google Flow ${scene.scene_id} diperbarui menjadi ${totalShotsNow} shot hidup sesuai VO & Lock DNA.`
          : `Prompt Google Flow untuk ${scene.scene_id} diperbarui sesuai VO & Lock DNA.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal membuat ulang prompt adegan.',
        'error',
      );
    } finally {
      setRegeneratingSceneId(null);
    }
  };

  const handleRegenerateAllPrompts = async () => {
    const targets = project.scenes;
    if (targets.length === 0) return;

    setBatchProgress({ current: 0, total: targets.length });
    let workingProject = project;
    let updatedCount = 0;

    try {
      for (let i = 0; i < targets.length; i++) {
        const scene = targets[i];
        const sceneCastIds = resolveSceneCharacterIds(workingProject, scene);
        const sceneLocation = resolveSceneLocation(workingProject, scene);
        const shouldExpand = !scene.extra_images?.length;
        const targetShotCount = shouldExpand
          ? Math.max(2, Math.min(4, scene.lines.length + 1))
          : Math.max(1, (scene.extra_images?.length || 0) + 1);
        setBatchProgress({ current: i + 1, total: targets.length });
        setRegeneratingSceneId(scene.scene_id);

        const res = await regenerateFlowPromptWithGemini({
          scene: {
            scene_id: scene.scene_id,
            badge: scene.badge,
            camera_motion: scene.camera_motion,
            primary_speaker:
              scene.primary_speaker ||
              scene.lines.find(
                (l): l is typeof l & { speaker: CharacterSlotId } =>
                  l.speaker !== 'narrator',
              )?.speaker ||
              sceneCastIds[0],
            cast_ids: sceneCastIds,
            location_id: sceneLocation?.id,
            lines: scene.lines.map((l) => ({
              line_id: l.line_id,
              speaker: l.speaker,
              text: l.text,
            })),
            ...(scene.extra_images && scene.extra_images.length > 0
              ? {
                  extra_shots: scene.extra_images.map((ex) => ({
                    id: ex.id,
                    line_id: ex.line_id,
                    speaker: ex.speaker,
                    caption: ex.caption,
                  })),
                }
              : {}),
          },
          visualStyleAnchor: workingProject.visual_style_anchor,
          aspectRatio: workingProject.aspect_ratio || '16:9',
          deliveryStyle: workingProject.delivery_style || 'auto',
          expandShots: shouldExpand,
          targetShotCount,
          characters: workingProject.characters.map((c) => ({
            id: c.id,
            name: c.name,
            visual_bible: c.visual_bible,
            outfit_dna: c.outfit_dna || '',
            dna_locked: Boolean(c.dna_locked),
            outfit_locked: c.outfit_locked !== false,
          })),
          location: sceneLocation
            ? {
                id: sceneLocation.id,
                name: sceneLocation.name,
                environment_dna: sceneLocation.environment_dna,
                weather_dna: sceneLocation.weather_dna,
                weather_locked: sceneLocation.weather_locked !== false,
                dna_locked: Boolean(sceneLocation.dna_locked),
                seating_posture:
                  resolveSceneEffectivePosture(
                    workingProject,
                    scene,
                    sceneLocation,
                  ) ||
                  sceneLocation.seating_posture ||
                  'auto',
              }
            : undefined,
          blockingSpec:
            workingProject.auto_inject_locked_blocking !== false &&
            scene.blocking_locked !== false
              ? formatSceneBlockingInstruction(workingProject, scene, sceneCastIds)
              : undefined,
        });

        workingProject = {
          ...workingProject,
          scenes: workingProject.scenes.map((s) =>
            s.scene_id === scene.scene_id
              ? applyRegeneratedShots(
                  s,
                  sceneCastIds,
                  sceneLocation?.id,
                  res,
                  shouldExpand,
                )
              : s,
          ),
        };
        onChangeProject(workingProject);
        updatedCount += 1;
      }

      onNotify(
        `Semua ${updatedCount} prompt Google Flow berhasil diperbarui dengan multi-shot hidup & Lock DNA.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `Berhenti setelah ${updatedCount} panel: ${err.message}`
          : 'Gagal memperbarui seluruh prompt.',
        'error',
      );
    } finally {
      setRegeneratingSceneId(null);
      setBatchProgress(null);
    }
  };

  const buildMasterCharacterReferencePrompt = () => {
    const style = (project.visual_style_anchor || '').trim();
    const framingLabel =
      project.aspect_ratio === '9:16'
        ? '9:16 vertical portrait'
        : '16:9 widescreen';
    const anyOutfitLocked = project.characters.some(
      (c) => c.dna_locked && c.outfit_locked !== false,
    );
    const castLines = project.characters
      .map((c) => {
        const hasLockedOutfit = Boolean(
          c.dna_locked &&
            c.outfit_locked !== false &&
            (c.outfit_dna || '').trim(),
        );
        const cleanFaceBible = hasLockedOutfit
          ? stripClothingFromCharacterDna(c.visual_bible || '')
          : (c.visual_bible || '').trim();
        const outfitNote = hasLockedOutfit
          ? ` | LOCKED FULL OUTFIT & LEFT/RIGHT ACCESSORIES (EXACT TOP/LAYERS, BOTTOM, FOOTWEAR, EYEGLASSES, WATCH WRIST, BAG SHOULDER, HAIR CLIP — ZERO SWAPS): ${(c.outfit_dna || '').trim()}`
          : '';
        return `- ${c.id.toUpperCase()} (${c.name})${c.dna_locked ? ' [LOCKED CHARACTER + OUTFIT + ACCESSORIES DNA]' : ''}: ${cleanFaceBible}${outfitNote}`;
      })
      .join('\n');

    return [
      `[MASTER CHARACTER REFERENCE SHEET — GENERATE FIRST IN GOOGLE FLOW & SAVE AS SUBJECT ASSET]`,
      `Style: ${style}, clean character lineup reference sheet on neutral light studio background, full-body front view (visible head-to-toe including shoes/sandals, pants/skirt, outer/inner layers, and exact left/right accessories) standing side by side with clear spacing, consistent head-to-body proportions, no text labels, ${framingLabel}.`,
      ``,
      anyOutfitLocked
        ? `Characters (keep face, hair/hijab, ears, body build, eyeglasses, FULL OUTFIT — exact outer/inner layers, top, pants/skirt, shoes/sandals — and exact left/right accessories 100% identical across all story scenes):`
        : `Characters (keep face, hair/hijab, ears & body build 100% identical across all story scenes; clothing adapts to each story scene):`,
      castLines,
    ].join('\n');
  };

  const buildMasterLocationReferencePrompt = () => {
    const style = (project.visual_style_anchor || '').trim();
    const framingLabel =
      project.aspect_ratio === '9:16'
        ? '9:16 vertical portrait'
        : '16:9 widescreen';
    const locs = project.locations || [];
    const locBlocks = locs
      .map(
        (loc, idx) =>
          `--- LOCATION ${idx + 1}: ${loc.id.toUpperCase()} (${loc.name})${loc.dna_locked ? ' [LOCKED PLACE, ARCHITECTURE & MICRO-PROP DNA]' : ''} ---\n[EMPTY ESTABLISHING ENVIRONMENT REFERENCE — SAVE AS SCENE/BACKGROUND INGREDIENT IN GOOGLE FLOW]\n${framingLabel} establishing shot with NO people inside so every architectural wall material/color, ceiling, window frame/placement, exact light fixture/lamp style, illumination direction, seating & furniture layout, and small tabletop prop resting spot is locked clearly: ${loc.environment_dna}${loc.weather_locked !== false && (loc.weather_dna || '').trim() ? `\nLOCKED WEATHER & LIGHTING ATMOSPHERE: ${loc.weather_dna?.trim()}` : ''}\nStyle: ${style}, 100% consistent room architecture, windows, lamps, lighting, wall colors, floor material, seating/furniture placement, and exact small props, no text bubbles.`,
      )
      .join('\n\n');

    return [
      `[MASTER LOCATION & BACKGROUND REFERENCE SHEETS — GENERATE & ATTACH AS SCENE INGREDIENT IN GOOGLE FLOW]`,
      ``,
      locBlocks || 'Belum ada lokasi latar yang didefinisikan.',
    ].join('\n');
  };

  const buildAllFlowPromptsPack = () => {
    const header = [
      `=== GOOGLE FLOW PROMPT PACK: ${project.project_title} ===`,
      ``,
      buildMasterCharacterReferencePrompt(),
      ``,
      buildMasterLocationReferencePrompt(),
      ``,
      `=== PER-SCENE PROMPTS (SUDAH TERMASUK LOCK DNA KARAKTER + LATAR BELAKANG) ===`,
    ].join('\n');

    const body = project.scenes
      .flatMap((s, idx) => {
        const shots = getSceneImages(s);
        return shots.map((shot, shotIdx) => {
          const shotTag =
            shots.length > 1 ? ` · SHOT ${shotIdx + 1}/${shots.length}` : '';
          return `\n--------------------------------------------------\n[${String(idx + 1).padStart(2, '0')}] ${s.scene_id}${shotTag} (${shot.image_file})\n--------------------------------------------------\n${buildFullFlowPrompt(s, shotIdx)}`;
        });
      })
      .join('\n');

    return `${header}${body}`;
  };

  const DEFAULT_SHOT_MOTIONS: CameraMotion[] = [
    'slow_zoom_in',
    'pan_right',
    'slow_zoom_out',
    'pan_left',
  ];

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
      reader.readAsDataURL(file);
    });

  const isSupportedVideoFile = (file: File) =>
    file.type.startsWith('video/') ||
    /\.(mp4|webm|mov|m4v)$/i.test(file.name || '');

  const isSupportedVisualFile = (file: File) =>
    file.type.startsWith('image/') || isSupportedVideoFile(file);

  const replaceMediaFileExt = (filePath: string | undefined, mediaType: 'image' | 'video', fallbackBase: string) => {
    const cleanBase = (filePath || fallbackBase).replace(
      /\.(png|jpg|jpeg|webp|mp4|webm|mov|m4v)$/i,
      '',
    );
    return `${cleanBase}.${mediaType === 'video' ? 'mp4' : 'png'}`;
  };

  const makeNextShotFilePath = (
    scene: StoryScene,
    shotNumber: number,
    mediaType: 'image' | 'video' = 'image',
  ) => {
    const base = (scene.image_file || `assets/images/${scene.scene_id}.png`).replace(
      /\.(png|jpg|jpeg|webp|mp4|webm|mov|m4v)$/i,
      '',
    );
    return `${base}_shot_${shotNumber}.${mediaType === 'video' ? 'mp4' : 'png'}`;
  };

  const buildPreviousShotsSummary = (
    scene: StoryScene,
    upToShotIndex: number,
  ) => {
    const shots = getSceneImages(scene).slice(0, upToShotIndex);
    return shots.map((sh, idx) => ({
      shotNumber: idx + 1,
      caption: idx === 0 ? scene.image_prompt : sh.caption,
      camera_motion: sh.camera_motion || scene.camera_motion,
      speaker: idx === 0 ? scene.primary_speaker : sh.speaker,
    }));
  };

  const runGeminiShotSuggestion = async (
    sceneId: string,
    frameId: string,
    shotNumber: number,
    totalShots: number,
    previousShots: Array<{
      shotNumber: number;
      caption?: string;
      camera_motion?: string;
      speaker?: CharacterSlotId;
    }>,
    forceOverwrite = false,
    targetLineIndex?: number,
    targetLineText?: string,
  ) => {
    const latestProject = projectRef.current;
    const targetScene = latestProject.scenes.find((s) => s.scene_id === sceneId);
    if (!targetScene) return;
    const targetExtraShot = (targetScene.extra_images || []).find(
      (ex) => ex.id === frameId,
    );

    const shotKey = `${sceneId}:${frameId}`;
    setSuggestingShotKey(shotKey);
    try {
      const castIds = resolveSceneCharacterIds(latestProject, targetScene);
      const sceneLocation = resolveSceneLocation(latestProject, targetScene);

      const res = await suggestNextShotWithGemini({
        scene: {
          scene_id: targetScene.scene_id,
          badge: targetScene.badge,
          image_prompt: targetScene.image_prompt,
          camera_motion: targetScene.camera_motion,
          cast_ids: castIds,
          lines: targetScene.lines.map((l) => ({
            speaker: l.speaker,
            text: l.text,
          })),
        },
        shotNumber,
        totalShots,
        visualStyleAnchor: latestProject.visual_style_anchor,
        deliveryStyle: latestProject.delivery_style || 'auto',
        targetSpeaker: targetExtraShot?.speaker,
        targetLineIndex,
        targetLineText,
        previousShots,
        characters: latestProject.characters.map((c) => ({
          id: c.id,
          name: c.name,
          visual_bible: c.visual_bible,
          outfit_dna: c.outfit_dna || '',
          dna_locked: c.dna_locked,
          outfit_locked: c.outfit_locked !== false,
        })),
        location: sceneLocation
          ? {
              id: sceneLocation.id,
              name: sceneLocation.name,
              environment_dna: sceneLocation.environment_dna,
              weather_dna: sceneLocation.weather_dna,
              weather_locked: sceneLocation.weather_locked !== false,
              dna_locked: sceneLocation.dna_locked,
              seating_posture:
                resolveSceneEffectivePosture(
                  latestProject,
                  targetScene,
                  sceneLocation,
                ) ||
                sceneLocation.seating_posture ||
                'auto',
            }
          : undefined,
        blockingSpec:
          latestProject.auto_inject_locked_blocking !== false &&
          targetScene.blocking_locked !== false
            ? formatSceneBlockingInstruction(
                latestProject,
                targetScene,
                undefined,
                targetExtraShot?.speaker,
              )
            : undefined,
      });

      const currentProject = projectRef.current;
      const validSlotSet = new Set<CharacterSlotId>(ALL_CHARACTER_SLOT_IDS);
      const suggestedFraming = normalizeFramingValue(res.shot_framing);
      const suggestedSpeaker =
        res.speaker && validSlotSet.has(res.speaker) ? res.speaker : undefined;
      const returnedPresentCast = Array.isArray(res.present_cast_ids)
        ? res.present_cast_ids.filter((id): id is CharacterSlotId =>
            validSlotSet.has(id),
          )
        : [];
      let updated = false;
      const nextProject: StoryProject = {
        ...currentProject,
        scenes: currentProject.scenes.map((s) => {
          if (s.scene_id !== sceneId) return s;
          const nextExtras = (s.extra_images || []).map((ex) => {
            if (ex.id !== frameId) return ex;
            updated = true;
            return {
              ...ex,
              caption:
                forceOverwrite || !ex.caption?.trim() ? res.caption : ex.caption,
              camera_motion: res.camera_motion,
              speaker: ex.speaker || suggestedSpeaker,
              ...(suggestedFraming && !ex.shot_framing
                ? { shot_framing: suggestedFraming }
                : suggestedFraming && forceOverwrite
                  ? { shot_framing: suggestedFraming }
                  : {}),
            };
          });
          const mergedCast = Array.from(
            new Set([
              ...(Array.isArray(s.cast_ids) && s.cast_ids.length > 0
                ? s.cast_ids
                : castIds),
              ...returnedPresentCast,
              ...(suggestedSpeaker ? [suggestedSpeaker] : []),
            ]),
          );
          return {
            ...s,
            ...(mergedCast.length > 0 ? { cast_ids: mergedCast } : {}),
            extra_images: nextExtras,
          };
        }),
      };

      if (updated) {
        projectRef.current = nextProject;
        onChangeProject(nextProject);
        onNotify(
          `Pengaturan Shot ${shotNumber} (${sceneId}) otomatis diisi versi terbaik Gemini — tetap bisa Anda edit.`,
          'success',
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error
          ? `Gagal mengisi otomatis Shot ${shotNumber}: ${err.message}`
          : `Gagal mengisi otomatis Shot ${shotNumber}. Anda tetap bisa mengedit manual.`,
        'error',
      );
    } finally {
      setSuggestingShotKey((current) => (current === shotKey ? null : current));
    }
  };

  const handleUploadToActiveSlot = async (
    scene: StoryScene,
    shotIndex: number,
    files: FileList | File[],
  ) => {
    const validFiles = Array.from(files).filter((f) =>
      isSupportedVisualFile(f),
    );
    if (validFiles.length === 0) {
      onNotify(
        'Pilih file gambar (PNG, JPG, WEBP) atau video (MP4, WEBM, MOV).',
        'error',
      );
      return;
    }

    setUploadingSceneId(scene.scene_id);
    try {
      const currentProjectSnapshot = projectRef.current;
      const latestSceneSnapshot =
        currentProjectSnapshot.scenes.find((s) => s.scene_id === scene.scene_id) ||
        scene;
      const targetedShotId =
        shotIndex === 0
          ? 'primary'
          : latestSceneSnapshot.extra_images?.[shotIndex - 1]?.id ||
            `shot_${shotIndex}`;

      const uploadedItems: Array<{
        imageUrl: string;
        mediaType: 'image' | 'video';
        newShotId: string;
      }> = [];
      for (let i = 0; i < validFiles.length; i++) {
        const file = validFiles[i];
        const key =
          shotIndex === 0 && i === 0
            ? scene.scene_id
            : `${scene.scene_id}_shot_${Date.now().toString().slice(-4)}_${i + 1}`;
        const newShotId =
          i === 0
            ? targetedShotId
            : `shot_${Date.now().toString().slice(-5)}_${i}`;

        if (isSupportedVideoFile(file)) {
          const uploaded = await uploadSceneVideo(key, file);
          const prevSlotUrl =
            i === 0
              ? shotIndex === 0
                ? latestSceneSnapshot.image_url
                : latestSceneSnapshot.extra_images?.[shotIndex - 1]?.image_url
              : undefined;
          await removeImageBackup(
            prevSlotUrl,
            makeSlotBackupKey(scene.scene_id, newShotId),
          );
          uploadedItems.push({
            imageUrl: uploaded.videoUrl,
            mediaType: 'video',
            newShotId,
          });
        } else {
          const dataUrl = await readFileAsDataUrl(file);
          const uploaded = await uploadSceneImage(key, dataUrl);
          await saveImageBackup(uploaded.imageUrl, dataUrl, [
            makeSlotBackupKey(scene.scene_id, newShotId),
          ]);
          uploadedItems.push({
            imageUrl: uploaded.imageUrl,
            mediaType: 'image',
            newShotId,
          });
        }
      }

      const currentProject = projectRef.current;
      const latestScene =
        currentProject.scenes.find((s) => s.scene_id === scene.scene_id) || scene;
      let nextPrimaryUrl = latestScene.image_url;
      let nextPrimaryFile = latestScene.image_file;
      let nextPrimaryMediaType: 'image' | 'video' | undefined =
        latestScene.media_type;
      const nextExtras: SceneImageFrame[] = [...(latestScene.extra_images || [])];
      const newlyAppended: Array<{ id: string; shotNumber: number }> = [];

      // First file replaces the targeted active slot
      if (shotIndex === 0) {
        nextPrimaryUrl = uploadedItems[0].imageUrl;
        nextPrimaryMediaType =
          uploadedItems[0].mediaType === 'video' ? 'video' : undefined;
        nextPrimaryFile = replaceMediaFileExt(
          latestScene.image_file,
          uploadedItems[0].mediaType,
          `assets/images/${latestScene.scene_id}`,
        );
      } else if (nextExtras[shotIndex - 1]) {
        const curExtra = nextExtras[shotIndex - 1];
        nextExtras[shotIndex - 1] = {
          ...curExtra,
          image_url: uploadedItems[0].imageUrl,
          media_type:
            uploadedItems[0].mediaType === 'video' ? 'video' : undefined,
          image_file: replaceMediaFileExt(
            curExtra.image_file,
            uploadedItems[0].mediaType,
            `assets/images/${latestScene.scene_id}_shot_${shotIndex + 1}`,
          ),
        };
      }

      // Any additional files selected in the same dialog are appended as new shots
      const sceneLines = latestScene.lines || [];
      const fallbackPrimary =
        latestScene.primary_speaker ||
        (sceneLines.find((l) => l.speaker !== 'narrator')?.speaker as
          | CharacterSlotId
          | undefined);
      const newlyAppendedWithLine: Array<{
        id: string;
        shotNumber: number;
        lineIndex?: number;
        lineText?: string;
      }> = [];
      for (let i = 1; i < uploadedItems.length; i++) {
        const shotNumber = 2 + nextExtras.length;
        const newId = uploadedItems[i].newShotId;
        const targetLineIdx =
          sceneLines.length > 0
            ? Math.min(shotNumber - 1, sceneLines.length - 1)
            : undefined;
        const targetLine =
          targetLineIdx !== undefined ? sceneLines[targetLineIdx] : undefined;
        const resolvedSpeaker =
          targetLine && targetLine.speaker !== 'narrator'
            ? (targetLine.speaker as CharacterSlotId)
            : fallbackPrimary;
        nextExtras.push({
          id: newId,
          image_file: makeNextShotFilePath(
            latestScene,
            shotNumber,
            uploadedItems[i].mediaType,
          ),
          image_url: uploadedItems[i].imageUrl,
          ...(uploadedItems[i].mediaType === 'video'
            ? { media_type: 'video' as const }
            : {}),
          camera_motion:
            DEFAULT_SHOT_MOTIONS[(shotNumber - 1) % DEFAULT_SHOT_MOTIONS.length],
          ...(resolvedSpeaker ? { speaker: resolvedSpeaker } : {}),
          ...(targetLine?.line_id ? { line_id: targetLine.line_id } : {}),
        });
        newlyAppended.push({ id: newId, shotNumber });
        newlyAppendedWithLine.push({
          id: newId,
          shotNumber,
          lineIndex: targetLineIdx,
          lineText: targetLine?.text,
        });
      }
      const uploadedUrls = uploadedItems.map((u) => u.imageUrl);
      const videoCount = uploadedItems.filter((u) => u.mediaType === 'video').length;

      const nextProject: StoryProject = {
        ...currentProject,
        scenes: currentProject.scenes.map((s) =>
          s.scene_id === scene.scene_id
            ? {
                ...s,
                image_url: nextPrimaryUrl,
                image_file: nextPrimaryFile,
                media_type: nextPrimaryMediaType,
                ...(nextExtras.length > 0 ? { extra_images: nextExtras } : {}),
              }
            : s,
        ),
      };
      projectRef.current = nextProject;
      onChangeProject(nextProject);

      if (uploadedUrls.length > 1) {
        setActiveShotByScene((prev) => ({
          ...prev,
          [scene.scene_id]: nextExtras.length,
        }));
      }

      onNotify(
        uploadedUrls.length === 1
          ? `${uploadedItems[0].mediaType === 'video' ? 'Video' : 'Gambar'} Shot ${shotIndex + 1} pada ${scene.scene_id} berhasil dimuat.`
          : `${uploadedUrls.length} media${videoCount > 0 ? ` (${videoCount} video)` : ''} berhasil ditambahkan ke ${scene.scene_id} (total ${1 + nextExtras.length} shot). Gemini sedang mengisi pengaturan shot baru...`,
        'success',
      );

      if (newlyAppendedWithLine.length > 0) {
        const totalShots = 1 + nextExtras.length;
        void (async () => {
          for (const added of newlyAppendedWithLine) {
            const curScene = projectRef.current.scenes.find(
              (s) => s.scene_id === scene.scene_id,
            );
            if (!curScene) break;
            const prevShots = buildPreviousShotsSummary(
              curScene,
              added.shotNumber - 1,
            );
            await runGeminiShotSuggestion(
              scene.scene_id,
              added.id,
              added.shotNumber,
              totalShots,
              prevShots,
              false,
              added.lineIndex,
              added.lineText,
            );
          }
        })();
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengunggah media panel.',
        'error',
      );
    } finally {
      setUploadingSceneId(null);
    }
  };

  uploadSlotHandlerRef.current = handleUploadToActiveSlot;

  const handlePasteFromClipboardButton = async (
    scene: StoryScene,
    shotIndex: number,
  ) => {
    const selectedShot = getSceneImages(scene)[shotIndex];
    const targetShotId =
      selectedShot?.id || (shotIndex === 0 ? 'primary' : `shot_${shotIndex}`);
    pasteTargetShotIdRef.current = targetShotId;
    setPasteTargetSceneId(scene.scene_id);
    setActiveShotByScene((prev) => ({
      ...prev,
      [scene.scene_id]: shotIndex,
    }));

    const uploadToArmedTarget = async (files: File[]) => {
      const latestProject = projectRef.current;
      const latestScene = latestProject.scenes.find(
        (item) => item.scene_id === scene.scene_id,
      );
      if (!latestScene) {
        onNotify('Scene tujuan paste sudah tidak ditemukan. Gambar tidak diunggah.', 'error');
        return;
      }
      const latestShotIndex = getSceneImages(latestScene).findIndex(
        (item, index) =>
          (item.id || (index === 0 ? 'primary' : `shot_${index}`)) === targetShotId,
      );
      if (latestShotIndex < 0) {
        onNotify('Shot tujuan paste sudah berubah atau tidak ditemukan. Gambar tidak diunggah.', 'error');
        return;
      }
      await handleUploadToActiveSlot(latestScene, latestShotIndex, files);
    };

    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.read === 'function'
    ) {
      try {
        // Read once immediately while the click's clipboard permission is active.
        // Then wait briefly and read again so a just-copied Google Flow image can
        // replace a stale clipboard snapshot before we upload anything.
        const readClipboardImages = async () => {
          const items = await navigator.clipboard.read();
          const files: File[] = [];
          for (const item of items) {
            const imageType = item.types.find((t) => t.startsWith('image/'));
            if (!imageType) continue;
            const blob = await item.getType(imageType);
            const ext =
              imageType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png';
            files.push(
              new File([blob], `flow_paste_${Date.now()}.${ext}`, {
                type: imageType,
              }),
            );
          }
          return files;
        };

        await readClipboardImages();
        await new Promise((resolve) => window.setTimeout(resolve, 900));
        const latestRead = await readClipboardImages();
        const imageFiles = latestRead;

        if (imageFiles.length > 0) {
          await uploadToArmedTarget(imageFiles);
          return;
        }
        onNotify(
          'Clipboard belum berisi gambar. Salin ulang gambar dari Google Flow, tunggu sebentar, lalu klik Tempel.',
          'error',
        );
        return;
      } catch {
        // Clipboard permission may expire during the second read. Keep Ctrl+V as fallback.
        onNotify(
          `Slot ${scene.badge || scene.scene_id} (Shot ${shotIndex + 1}) siap! Tekan Ctrl+V (atau Cmd+V) untuk menempel gambar langsung.`,
          'success',
        );
        return;
      }
    }

    onNotify(
      `Slot ${scene.badge || scene.scene_id} (Shot ${shotIndex + 1}) siap! Tekan Ctrl+V (atau Cmd+V) untuk menempel gambar langsung.`,
      'success',
    );
  };

  useEffect(() => {
    const onWindowPaste = (e: ClipboardEvent) => {
      const dt = e.clipboardData;
      if (!dt) return;
      const pastedImages: File[] = [];

      if (dt.items && dt.items.length > 0) {
        for (const item of Array.from(dt.items)) {
          if (item.type.startsWith('image/')) {
            const f = item.getAsFile();
            if (f) pastedImages.push(f);
          }
        }
      }
      if (pastedImages.length === 0 && dt.files && dt.files.length > 0) {
        for (const f of Array.from(dt.files)) {
          if (f.type.startsWith('image/')) pastedImages.push(f);
        }
      }
      if (pastedImages.length === 0) return;

      e.preventDefault();
      const latestProject = projectRef.current;
      if (!latestProject.scenes.length) return;

      const armedId = pasteTargetSceneIdRef.current;
      const armedShotId = pasteTargetShotIdRef.current;
      if (!armedId || !armedShotId) {
        onNotify(
          'Pilih Shot tujuan dengan tombol Tempel terlebih dahulu. Gambar tidak ditempel agar tidak masuk ke shot yang salah.',
          'error',
        );
        return;
      }

      const destinationScene = latestProject.scenes.find(
        (item) => item.scene_id === armedId,
      );
      if (!destinationScene) {
        onNotify('Scene tujuan paste sudah tidak ditemukan. Gambar tidak diunggah.', 'error');
        return;
      }
      const destinationShotIdx = getSceneImages(destinationScene).findIndex(
        (item, index) =>
          (item.id || (index === 0 ? 'primary' : `shot_${index}`)) === armedShotId,
      );
      if (destinationShotIdx < 0) {
        onNotify('Shot tujuan paste sudah tidak ditemukan. Gambar tidak diunggah.', 'error');
        return;
      }

      // Keyboard paste can arrive before Google Flow finishes updating the OS
      // clipboard. Wait briefly, then prefer a fresh Clipboard API read.
      void (async () => {
        let filesToUpload = pastedImages;
        if (
          typeof navigator !== 'undefined' &&
          navigator.clipboard &&
          typeof navigator.clipboard.read === 'function'
        ) {
          try {
            await new Promise((resolve) => window.setTimeout(resolve, 900));
            const clipboardItems = await navigator.clipboard.read();
            const freshFiles: File[] = [];
            for (const item of clipboardItems) {
              const imageType = item.types.find((type) => type.startsWith('image/'));
              if (!imageType) continue;
              const blob = await item.getType(imageType);
              const ext =
                imageType.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png';
              freshFiles.push(
                new File([blob], `flow_paste_${Date.now()}.${ext}`, {
                  type: imageType,
                }),
              );
            }
            if (freshFiles.length > 0) filesToUpload = freshFiles;
          } catch {
            // If clipboard permission is unavailable, use the browser paste payload.
          }
        }
        const currentProject = projectRef.current;
        const currentScene = currentProject.scenes.find(
          (item) => item.scene_id === armedId,
        );
        const currentShotIndex = currentScene
          ? getSceneImages(currentScene).findIndex(
              (item, index) =>
                (item.id || (index === 0 ? 'primary' : `shot_${index}`)) === armedShotId,
            )
          : -1;
        if (!currentScene || currentShotIndex < 0) {
          onNotify('Scene atau Shot tujuan berubah sebelum paste selesai. Gambar tidak diunggah.', 'error');
          return;
        }
        await uploadSlotHandlerRef.current?.(
          currentScene,
          currentShotIndex,
          filesToUpload,
        );
      })();
    };

    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, []);

  const runRewriteVoFromImages = async (
    sceneId: string,
    silentSuccess = false,
  ) => {
    const latestProject = projectRef.current;
    const sceneIdx = latestProject.scenes.findIndex(
      (s) => s.scene_id === sceneId,
    );
    if (sceneIdx < 0) return;
    const targetScene = latestProject.scenes[sceneIdx];
    // Ordered list: Shot 01 (primary) is ALWAYS first, followed by Shot 02, 03, ...
    const orderedImages = getSceneUploadedImages(targetScene);
    const imageUrls = orderedImages
      .map((img) => img.image_url)
      .filter((u): u is string => Boolean(u));

    if (imageUrls.length === 0) {
      if (!silentSuccess) {
        onNotify(
          `Unggah minimal 1 gambar pada ${sceneId} terlebih dahulu agar AI dapat membacanya.`,
          'error',
        );
      }
      return;
    }

    const prevScene = sceneIdx > 0 ? latestProject.scenes[sceneIdx - 1] : null;
    const nextScene =
      sceneIdx < latestProject.scenes.length - 1
        ? latestProject.scenes[sceneIdx + 1]
        : null;

    setRewritingVoSceneId(sceneId);
    try {
      const res = await rewriteVoFromImagesWithGemini({
        projectTitle: latestProject.project_title,
        language: latestProject.language || 'id',
        narrativeMode: latestProject.narrative_mode || 'auto',
        deliveryStyle: latestProject.delivery_style || 'auto',
        includeNarrator: latestProject.include_narrator !== false,
        scene: {
          scene_id: targetScene.scene_id,
          badge: targetScene.badge,
          track: targetScene.track,
          lines: targetScene.lines.map((l) => ({
            line_id: l.line_id,
            speaker: l.speaker,
            text: l.text,
          })),
        },
        imageUrls,
        characters: latestProject.characters.map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          voice_style: c.voice_style,
        })),
        previousSceneSummary: prevScene
          ? `${prevScene.badge}: ${prevScene.lines.map((l) => l.text).join(' ')}`
          : undefined,
        nextSceneSummary: nextScene
          ? `${nextScene.badge}: ${nextScene.lines.map((l) => l.text).join(' ')}`
          : undefined,
      });

      const curProject = projectRef.current;
      const curScene = curProject.scenes.find((s) => s.scene_id === sceneId);
      if (!curScene) return;

      const timestampSuffix = Date.now().toString().slice(-4);
      const nextLines = res.lines.map((item, idx) => {
        const existing = curScene.lines[idx];
        const lineId =
          existing?.line_id ||
          `l_${sceneId.replace(/[^a-zA-Z0-9]/g, '_')}_${idx + 1}_${timestampSuffix}`;
        return {
          line_id: lineId,
          speaker: item.speaker,
          text: item.text,
          audio_file: existing?.audio_file || `assets/audio/${lineId}.mp3`,
          // Clear outdated audio since VO text has been rewritten from uploaded images
          audio_url: undefined,
          duration_sec: undefined,
          rendered_voice: undefined,
          audio_locked: false,
          edge_rate: item.edge_rate ?? existing?.edge_rate,
          edge_pitch: item.edge_pitch ?? existing?.edge_pitch,
          edge_volume: item.edge_volume ?? existing?.edge_volume,
          prosody_note: item.prosody_note ?? existing?.prosody_note,
        };
      });

      const nextProject: StoryProject = {
        ...curProject,
        scenes: curProject.scenes.map((s) =>
          s.scene_id === sceneId
            ? {
                ...s,
                badge: res.badge || s.badge,
                lines: nextLines,
              }
            : s,
        ),
      };
      projectRef.current = nextProject;
      onChangeProject(nextProject);
      if (res.visual_summary) {
        setVisionSummaryByScene((prev) => ({
          ...prev,
          [sceneId]: res.visual_summary,
        }));
      }

      if (!silentSuccess) {
        onNotify(
          `AI melihat ${res.analyzed_image_count} gambar (urut mulai Shot 01) & menulis ulang ${nextLines.length} baris naskah VO pada ${sceneId}.`,
          'success',
        );
      }
    } catch (err) {
      if (!silentSuccess) {
        onNotify(
          err instanceof Error
            ? `Gagal menulis ulang VO dari gambar (${sceneId}): ${err.message}`
            : `Gagal membaca gambar untuk menulis ulang VO (${sceneId}).`,
          'error',
        );
      }
    } finally {
      setRewritingVoSceneId((cur) => (cur === sceneId ? null : cur));
    }
  };

  const handleRewriteAllVoFromImages = async () => {
    const scenesWithImages = projectRef.current.scenes.filter(
      (s) => getSceneUploadedImages(s).length > 0,
    );
    if (scenesWithImages.length === 0) {
      onNotify(
        'Belum ada adegan yang memiliki gambar terunggah untuk dibaca AI.',
        'error',
      );
      return;
    }

    setVoBatchProgress({ current: 0, total: scenesWithImages.length });
    let completed = 0;
    try {
      for (let i = 0; i < scenesWithImages.length; i++) {
        const s = scenesWithImages[i];
        setVoBatchProgress({ current: i + 1, total: scenesWithImages.length });
        await runRewriteVoFromImages(s.scene_id, true);
        completed += 1;
      }
      onNotify(
        `Selesai! AI telah melihat gambar dan menulis ulang naskah VO pada ${completed} adegan (urut dari Shot 01).`,
        'success',
      );
    } finally {
      setVoBatchProgress(null);
    }
  };

  const handleEditSceneVoLine = (
    sceneId: string,
    lineId: string,
    text: string,
  ) => {
    const curProject = projectRef.current;
    const nextProject: StoryProject = {
      ...curProject,
      scenes: curProject.scenes.map((s) =>
        s.scene_id === sceneId
          ? {
              ...s,
              lines: s.lines.map((l) =>
                l.line_id === lineId
                  ? {
                      ...l,
                      text,
                      audio_url: undefined,
                      duration_sec: undefined,
                      rendered_voice: undefined,
                      audio_locked: false,
                    }
                  : l,
              ),
            }
          : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
  };

  const handleDeleteSceneVoLine = (sceneId: string, lineId: string) => {
    const curProject = projectRef.current;
    const nextProject: StoryProject = {
      ...curProject,
      scenes: curProject.scenes.map((s) =>
        s.scene_id === sceneId
          ? {
              ...s,
              lines: s.lines.filter((l) => l.line_id !== lineId),
              extra_images: s.extra_images?.map((ex) =>
                ex.line_id === lineId ? { ...ex, line_id: undefined } : ex,
              ),
            }
          : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
    onNotify(`Baris VO ${lineId} dihapus.`, 'success');
  };

  const handleAppendImagesToScene = async (
    scene: StoryScene,
    files: FileList | File[],
  ) => {
    const validFiles = Array.from(files).filter((f) =>
      isSupportedVisualFile(f),
    );
    if (validFiles.length === 0) {
      onNotify(
        'Pilih file gambar (PNG, JPG, WEBP) atau video (MP4, WEBM, MOV).',
        'error',
      );
      return;
    }

    setUploadingSceneId(scene.scene_id);
    try {
      const uploadedItems: Array<{
        imageUrl: string;
        mediaType: 'image' | 'video';
        generatedId: string;
      }> = [];
      for (let i = 0; i < validFiles.length; i++) {
        const file = validFiles[i];
        const key = `${scene.scene_id}_shot_${Date.now().toString().slice(-4)}_${i + 1}`;
        const generatedId = `shot_${Date.now().toString().slice(-5)}_${i}`;
        if (isSupportedVideoFile(file)) {
          const uploaded = await uploadSceneVideo(key, file);
          uploadedItems.push({
            imageUrl: uploaded.videoUrl,
            mediaType: 'video',
            generatedId,
          });
        } else {
          const dataUrl = await readFileAsDataUrl(file);
          const uploaded = await uploadSceneImage(key, dataUrl);
          await saveImageBackup(uploaded.imageUrl, dataUrl, [
            makeSlotBackupKey(scene.scene_id, generatedId),
          ]);
          uploadedItems.push({
            imageUrl: uploaded.imageUrl,
            mediaType: 'image',
            generatedId,
          });
        }
      }

      const currentProject = projectRef.current;
      const latestScene =
        currentProject.scenes.find((s) => s.scene_id === scene.scene_id) || scene;
      let nextPrimaryUrl = latestScene.image_url;
      let nextPrimaryFile = latestScene.image_file;
      let nextPrimaryMediaType: 'image' | 'video' | undefined =
        latestScene.media_type;
      const nextExtras: SceneImageFrame[] = [...(latestScene.extra_images || [])];
      const newlyAppended: Array<{ id: string; shotNumber: number }> = [];

      let startIdx = 0;
      if (!nextPrimaryUrl && uploadedItems.length > 0) {
        nextPrimaryUrl = uploadedItems[0].imageUrl;
        nextPrimaryMediaType =
          uploadedItems[0].mediaType === 'video' ? 'video' : undefined;
        nextPrimaryFile = replaceMediaFileExt(
          latestScene.image_file,
          uploadedItems[0].mediaType,
          `assets/images/${latestScene.scene_id}`,
        );
        startIdx = 1;
      }

      const appendLines = latestScene.lines || [];
      const appendFallbackPrimary =
        latestScene.primary_speaker ||
        (appendLines.find((l) => l.speaker !== 'narrator')?.speaker as
          | CharacterSlotId
          | undefined);
      const newlyAppendedWithLine: Array<{
        id: string;
        shotNumber: number;
        lineIndex?: number;
        lineText?: string;
      }> = [];

      // Fill any empty extra slots first before appending new ones
      for (let i = startIdx; i < uploadedItems.length; i++) {
        const emptyIdx = nextExtras.findIndex((ex) => !ex.image_url);
        if (emptyIdx >= 0) {
          const slotShotNum = 2 + emptyIdx;
          const targetLineIdx =
            appendLines.length > 0
              ? Math.min(slotShotNum - 1, appendLines.length - 1)
              : undefined;
          const targetLine =
            targetLineIdx !== undefined ? appendLines[targetLineIdx] : undefined;
          const resolvedSpeaker =
            nextExtras[emptyIdx].speaker ||
            (targetLine && targetLine.speaker !== 'narrator'
              ? (targetLine.speaker as CharacterSlotId)
              : appendFallbackPrimary);
          nextExtras[emptyIdx] = {
            ...nextExtras[emptyIdx],
            image_url: uploadedItems[i].imageUrl,
            media_type:
              uploadedItems[i].mediaType === 'video' ? 'video' : undefined,
            image_file: replaceMediaFileExt(
              nextExtras[emptyIdx].image_file,
              uploadedItems[i].mediaType,
              `assets/images/${latestScene.scene_id}_shot_${slotShotNum}`,
            ),
            ...(resolvedSpeaker ? { speaker: resolvedSpeaker } : {}),
            ...(targetLine?.line_id && !nextExtras[emptyIdx].line_id
              ? { line_id: targetLine.line_id }
              : {}),
          };
          if (!nextExtras[emptyIdx].caption?.trim()) {
            newlyAppended.push({
              id: nextExtras[emptyIdx].id,
              shotNumber: slotShotNum,
            });
            newlyAppendedWithLine.push({
              id: nextExtras[emptyIdx].id,
              shotNumber: slotShotNum,
              lineIndex: targetLineIdx,
              lineText: targetLine?.text,
            });
          }
        } else {
          const shotNumber = 2 + nextExtras.length;
          const newId = uploadedItems[i].generatedId;
          const targetLineIdx =
            appendLines.length > 0
              ? Math.min(shotNumber - 1, appendLines.length - 1)
              : undefined;
          const targetLine =
            targetLineIdx !== undefined ? appendLines[targetLineIdx] : undefined;
          const resolvedSpeaker =
            targetLine && targetLine.speaker !== 'narrator'
              ? (targetLine.speaker as CharacterSlotId)
              : appendFallbackPrimary;
          nextExtras.push({
            id: newId,
            image_file: makeNextShotFilePath(
              latestScene,
              shotNumber,
              uploadedItems[i].mediaType,
            ),
            image_url: uploadedItems[i].imageUrl,
            ...(uploadedItems[i].mediaType === 'video'
              ? { media_type: 'video' as const }
              : {}),
            camera_motion:
              DEFAULT_SHOT_MOTIONS[(shotNumber - 1) % DEFAULT_SHOT_MOTIONS.length],
            ...(resolvedSpeaker ? { speaker: resolvedSpeaker } : {}),
            ...(targetLine?.line_id ? { line_id: targetLine.line_id } : {}),
          });
          newlyAppended.push({ id: newId, shotNumber });
          newlyAppendedWithLine.push({
            id: newId,
            shotNumber,
            lineIndex: targetLineIdx,
            lineText: targetLine?.text,
          });
        }
      }
      const uploadedUrls = uploadedItems.map((u) => u.imageUrl);
      const videoCount = uploadedItems.filter((u) => u.mediaType === 'video').length;

      const nextProject: StoryProject = {
        ...currentProject,
        scenes: currentProject.scenes.map((s) =>
          s.scene_id === scene.scene_id
            ? {
                ...s,
                image_url: nextPrimaryUrl,
                image_file: nextPrimaryFile,
                media_type: nextPrimaryMediaType,
                ...(nextExtras.length > 0 ? { extra_images: nextExtras } : {}),
              }
            : s,
        ),
      };
      projectRef.current = nextProject;
      onChangeProject(nextProject);

      const lastShotIdx = nextExtras.length;
      setActiveShotByScene((prev) => ({
        ...prev,
        [scene.scene_id]: lastShotIdx,
      }));

      onNotify(
        newlyAppended.length > 0
          ? `${uploadedUrls.length} media${videoCount > 0 ? ` (${videoCount} video)` : ''} ditambahkan ke ${scene.scene_id} (total ${1 + nextExtras.length} shot). Pengaturan shot baru sedang dilengkapi; naskah VO tetap utuh.`
          : `${uploadedUrls.length} media${videoCount > 0 ? ` (${videoCount} video)` : ''} baru ditambahkan ke ${scene.scene_id} (total ${1 + nextExtras.length} shot).`,
        'success',
      );

      if (newlyAppendedWithLine.length > 0) {
        const totalShots = 1 + nextExtras.length;
        void (async () => {
          for (const added of newlyAppendedWithLine) {
            const curScene = projectRef.current.scenes.find(
              (s) => s.scene_id === scene.scene_id,
            );
            if (!curScene) break;
            const prevShots = buildPreviousShotsSummary(
              curScene,
              added.shotNumber - 1,
            );
            await runGeminiShotSuggestion(
              scene.scene_id,
              added.id,
              added.shotNumber,
              totalShots,
              prevShots,
              false,
              added.lineIndex,
              added.lineText,
            );
          }
        })();
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal menambahkan media ke adegan.',
        'error',
      );
    } finally {
      setUploadingSceneId(null);
    }
  };

  const handleAddEmptyShotSlot = (scene: StoryScene) => {
    const currentProject = projectRef.current;
    const latestScene =
      currentProject.scenes.find((s) => s.scene_id === scene.scene_id) || scene;
    const previousShots = buildPreviousShotsSummary(
      latestScene,
      getSceneImages(latestScene).length,
    );
    const nextExtras: SceneImageFrame[] = [...(latestScene.extra_images || [])];
    const shotNumber = 2 + nextExtras.length;
    const targetLineIdx =
      latestScene.lines.length > 0
        ? Math.min(shotNumber - 1, latestScene.lines.length - 1)
        : 0;
    const targetLine = latestScene.lines[targetLineIdx];
    const resolvedSpeaker: CharacterSlotId | undefined =
      targetLine && targetLine.speaker !== 'narrator'
        ? (targetLine.speaker as CharacterSlotId)
        : latestScene.primary_speaker ||
          (latestScene.lines.find((l) => l.speaker !== 'narrator')?.speaker as
            | CharacterSlotId
            | undefined) ||
          resolveSceneCharacterIds(currentProject, latestScene)[0];

    const newFrame: SceneImageFrame = {
      id: `shot_${Date.now().toString().slice(-5)}_${shotNumber}`,
      image_file: makeNextShotFilePath(latestScene, shotNumber),
      caption: '',
      camera_motion:
        DEFAULT_SHOT_MOTIONS[(shotNumber - 1) % DEFAULT_SHOT_MOTIONS.length],
      ...(resolvedSpeaker ? { speaker: resolvedSpeaker } : {}),
      ...(targetLine?.line_id ? { line_id: targetLine.line_id } : {}),
    };
    nextExtras.push(newFrame);

    const nextProject: StoryProject = {
      ...currentProject,
      scenes: currentProject.scenes.map((s) =>
        s.scene_id === scene.scene_id ? { ...s, extra_images: nextExtras } : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
    setActiveShotByScene((prev) => ({
      ...prev,
      [scene.scene_id]: nextExtras.length,
    }));
    onNotify(
      `Slot Shot ${shotNumber} ditambahkan ke ${scene.scene_id}. Gemini sedang menyusun sudut & gerakan kamera terbaik...`,
      'success',
    );
    void runGeminiShotSuggestion(
      scene.scene_id,
      newFrame.id,
      shotNumber,
      shotNumber,
      previousShots,
      true,
      targetLineIdx,
      targetLine?.text,
    );
  };

  const handleAddSamePoseReactionShot = (
    scene: StoryScene,
    sourceShotIdx: number,
  ) => {
    const currentProject = projectRef.current;
    const latestScene =
      currentProject.scenes.find((s) => s.scene_id === scene.scene_id) || scene;
    const allShots = getSceneImages(latestScene);
    const sourceShot = allShots[sourceShotIdx] || allShots[0];
    const nextExtras: SceneImageFrame[] = [...(latestScene.extra_images || [])];
    const insertIdx = Math.max(0, Math.min(nextExtras.length, sourceShotIdx));
    const shotNumber = insertIdx + 2;
    const sourceExpr =
      sourceShotIdx === 0 ? latestScene.expression : sourceShot?.expression;
    const nextExpr: ShotExpressionPreset =
      sourceExpr === 'kaget' ? 'penasaran' : 'kaget';
    const resolvedSpeaker: CharacterSlotId | undefined =
      sourceShot?.speaker ||
      latestScene.primary_speaker ||
      resolveSceneCharacterIds(currentProject, latestScene)[0];
    const resolvedFraming =
      sourceShotIdx === 0 ? latestScene.shot_framing : sourceShot?.shot_framing;
    const resolvedBgMode =
      sourceShotIdx === 0
        ? latestScene.comic_bg_mode
        : sourceShot?.comic_bg_mode;

    const newFrame: SceneImageFrame = {
      id: `pose_${Date.now().toString().slice(-5)}_${shotNumber}`,
      image_file: makeNextShotFilePath(latestScene, shotNumber),
      caption:
        'Same exact pose, camera angle, hands, outfit, and background as the previous shot — ONLY change the facial expression to a new reaction.',
      camera_motion: 'slow_zoom_in',
      same_pose_reaction: true,
      expression: nextExpr,
      ...(resolvedSpeaker ? { speaker: resolvedSpeaker } : {}),
      ...(sourceShot?.line_id ? { line_id: sourceShot.line_id } : {}),
      ...(resolvedFraming ? { shot_framing: resolvedFraming } : {}),
      ...(resolvedBgMode ? { comic_bg_mode: resolvedBgMode } : {}),
    };

    nextExtras.splice(insertIdx, 0, newFrame);

    const nextProject: StoryProject = {
      ...currentProject,
      scenes: currentProject.scenes.map((s) =>
        s.scene_id === scene.scene_id ? { ...s, extra_images: nextExtras } : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
    setActiveShotByScene((prev) => ({
      ...prev,
      [scene.scene_id]: insertIdx + 1,
    }));
    onNotify(
      `Slot Reaksi (Pose Sama) ditambahkan di Shot ${insertIdx + 2} — aktif untuk Prompt Google Flow (manual) & Cloudflare FLUX.2!`,
      'success',
    );
  };

  const handleFastCutScene = (scene: StoryScene) => {
    const currentProject = projectRef.current;
    const latestScene =
      currentProject.scenes.find((s) => s.scene_id === scene.scene_id) || scene;
    const defaultSpeaker =
      latestScene.primary_speaker ||
      (latestScene.lines.find((l) => l.speaker !== 'narrator')?.speaker as
        | CharacterSlotId
        | undefined) ||
      resolveSceneCharacterIds(currentProject, latestScene)[0];
    const { primaryPatch, nextExtras, createdCount } = buildFastCutExtrasForScene(
      currentProject,
      latestScene,
      (num) => makeNextShotFilePath(latestScene, num),
      defaultSpeaker,
    );

    const nextProject: StoryProject = {
      ...currentProject,
      scenes: currentProject.scenes.map((s) =>
        s.scene_id === scene.scene_id
          ? {
              ...s,
              ...primaryPatch,
              extra_images: nextExtras,
            }
          : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
    setActiveShotByScene((prev) => ({
      ...prev,
      [scene.scene_id]: 0,
    }));
    onNotify(
      `Beat cepat siap (${1 + nextExtras.length} shot, ${createdCount > 0 ? `+${createdCount} slot baru` : 'diperbarui'}). Variasi Latar Komik, Kamera & Ekspresi langsung aktif untuk Google Flow maupun FLUX.2.`,
      'success',
    );
  };

  const handleRecoveredShotUrl = (
    sceneId: string,
    shotId: string,
    newUrl: string,
    previousUrl?: string,
  ) => {
    const currentProject = projectRef.current;
    const nextProject: StoryProject = {
      ...currentProject,
      scenes: currentProject.scenes.map((s) => {
        if (s.scene_id !== sceneId) return s;
        if (shotId === 'primary' || (previousUrl && s.image_url === previousUrl)) {
          return { ...s, image_url: newUrl };
        }
        return {
          ...s,
          extra_images: s.extra_images?.map((ex) =>
            ex.id === shotId || (previousUrl && ex.image_url === previousUrl)
              ? { ...ex, image_url: newUrl }
              : ex,
          ),
        };
      }),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
  };

  const handleClearShotImage = (scene: StoryScene, shotIndex: number) => {
    const currentProject = projectRef.current;
    if (shotIndex === 0) {
      const oldUrl = scene.image_url;
      void removeImageBackup(oldUrl, makeSlotBackupKey(scene.scene_id, 'primary'));
      const nextProject: StoryProject = {
        ...currentProject,
        scenes: currentProject.scenes.map((s) =>
          s.scene_id === scene.scene_id
            ? { ...s, image_url: undefined, media_type: undefined }
            : s,
        ),
      };
      projectRef.current = nextProject;
      onChangeProject(nextProject);
      onNotify(
        `Media Shot 1 (${scene.scene_id}) dihapus. Anda dapat mengunggah gambar atau video pengganti.`,
        'success',
      );
      return;
    }

    const extraIdx = shotIndex - 1;
    const latestScene =
      currentProject.scenes.find((s) => s.scene_id === scene.scene_id) || scene;
    const extras = [...(latestScene.extra_images || [])];
    if (extraIdx < 0 || extraIdx >= extras.length) return;
    const oldUrl = extras[extraIdx].image_url;
    void removeImageBackup(
      oldUrl,
      makeSlotBackupKey(scene.scene_id, extras[extraIdx].id),
    );
    extras[extraIdx] = {
      ...extras[extraIdx],
      image_url: undefined,
      media_type: undefined,
    };
    const nextProject: StoryProject = {
      ...currentProject,
      scenes: currentProject.scenes.map((s) =>
        s.scene_id === scene.scene_id ? { ...s, extra_images: extras } : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
    onNotify(
      `Media Shot ${shotIndex + 1} (${scene.scene_id}) dihapus tanpa menghapus slot/prompt. Anda dapat mengunggah gambar atau video pengganti.`,
      'success',
    );
  };

  const handleRemoveShot = (scene: StoryScene, shotIndex: number) => {
    const extras = [...(scene.extra_images || [])];
    if (shotIndex === 0) {
      if (extras.length === 0) {
        // Only primary exists: clear its uploaded image/video
        handleClearShotImage(scene, 0);
        return;
      }
      // Promote first extra shot to primary
      const [promoted, ...rest] = extras;
      const nextProject: StoryProject = {
        ...projectRef.current,
        scenes: projectRef.current.scenes.map((s) =>
          s.scene_id === scene.scene_id
            ? {
                ...s,
                image_url: promoted.image_url,
                media_type: promoted.media_type,
                image_file: promoted.image_file || s.image_file,
                camera_motion: promoted.camera_motion || s.camera_motion,
                extra_images: rest.length > 0 ? rest : undefined,
              }
            : s,
        ),
      };
      projectRef.current = nextProject;
      onChangeProject(nextProject);
      setActiveShotByScene((prev) => ({ ...prev, [scene.scene_id]: 0 }));
      onNotify(`Slot Shot 1 dihapus, Shot berikutnya dijadikan Utama.`, 'success');
      return;
    }

    const extraIdx = shotIndex - 1;
    if (extraIdx < 0 || extraIdx >= extras.length) return;
    extras.splice(extraIdx, 1);
    const nextProject: StoryProject = {
      ...projectRef.current,
      scenes: projectRef.current.scenes.map((s) =>
        s.scene_id === scene.scene_id
          ? { ...s, extra_images: extras.length > 0 ? extras : undefined }
          : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
    setActiveShotByScene((prev) => ({
      ...prev,
      [scene.scene_id]: Math.max(0, shotIndex - 1),
    }));
    onNotify(`Slot Shot ${shotIndex + 1} dihapus dari ${scene.scene_id}.`, 'success');
  };

  const handleMoveShot = (
    scene: StoryScene,
    shotIndex: number,
    direction: -1 | 1,
  ) => {
    const allShots = getSceneImages(scene);
    const targetIndex = shotIndex + direction;
    if (targetIndex < 0 || targetIndex >= allShots.length) return;

    const reordered = [...allShots];
    const [moved] = reordered.splice(shotIndex, 1);
    reordered.splice(targetIndex, 0, moved);

    const [newPrimary, ...newExtras] = reordered;
    const nextProject: StoryProject = {
      ...projectRef.current,
      scenes: projectRef.current.scenes.map((s) =>
        s.scene_id === scene.scene_id
          ? {
              ...s,
              image_url: newPrimary.image_url,
              media_type: newPrimary.media_type,
              image_file: newPrimary.image_file,
              camera_motion: newPrimary.camera_motion || s.camera_motion,
              extra_images: newExtras.map((ex, idx) => ({
                ...ex,
                id: ex.id === 'primary' ? `shot_${Date.now()}_${idx}` : ex.id,
              })),
            }
          : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
    setActiveShotByScene((prev) => ({ ...prev, [scene.scene_id]: targetIndex }));
  };

  const handlePromoteShotToPrimary = (scene: StoryScene, shotIndex: number) => {
    if (shotIndex <= 0) return;
    const allShots = getSceneImages(scene);
    if (shotIndex >= allShots.length) return;
    const reordered = [...allShots];
    const [chosen] = reordered.splice(shotIndex, 1);
    reordered.unshift(chosen);

    const [newPrimary, ...newExtras] = reordered;
    const nextProject: StoryProject = {
      ...projectRef.current,
      scenes: projectRef.current.scenes.map((s) =>
        s.scene_id === scene.scene_id
          ? {
              ...s,
              image_url: newPrimary.image_url,
              media_type: newPrimary.media_type,
              image_file: newPrimary.image_file,
              camera_motion: newPrimary.camera_motion || s.camera_motion,
              extra_images: newExtras.map((ex, idx) => ({
                ...ex,
                id: ex.id === 'primary' ? `shot_${Date.now()}_${idx}` : ex.id,
              })),
            }
          : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
    setActiveShotByScene((prev) => ({ ...prev, [scene.scene_id]: 0 }));
    onNotify(
      `Shot ${shotIndex + 1} dijadikan Shot 01 (tampil pertama). Klik "Tulis Ulang VO dari Gambar" jika ingin AI menyesuaikan ulang urutan narasi.`,
      'success',
    );
  };

  const handleUpdateShotField = (
    scene: StoryScene,
    shotIndex: number,
    field: 'caption' | 'camera_motion' | 'image_file' | 'speaker',
    value: string,
  ) => {
    const withSpeakerInCast = (
      s: StoryScene,
      speakerId?: CharacterSlotId,
    ): CharacterSlotId[] | undefined => {
      if (!speakerId || !Array.isArray(s.cast_ids) || s.cast_ids.length === 0) {
        return s.cast_ids;
      }
      return s.cast_ids.includes(speakerId)
        ? s.cast_ids
        : [...s.cast_ids, speakerId];
    };

    if (shotIndex === 0) {
      if (field === 'camera_motion') {
        updateSceneField(scene.scene_id, 'camera_motion', value as CameraMotion);
      } else if (field === 'image_file') {
        updateSceneField(scene.scene_id, 'image_file', value);
      } else if (field === 'speaker') {
        const speakerId = value ? (value as CharacterSlotId) : undefined;
        const cur = projectRef.current;
        const nextProject: StoryProject = {
          ...cur,
          scenes: cur.scenes.map((s) =>
            s.scene_id === scene.scene_id
              ? {
                  ...s,
                  primary_speaker: speakerId,
                  ...(withSpeakerInCast(s, speakerId)
                    ? { cast_ids: withSpeakerInCast(s, speakerId) }
                    : {}),
                }
              : s,
          ),
        };
        projectRef.current = nextProject;
        onChangeProject(nextProject);
      }
      return;
    }

    const extraIdx = shotIndex - 1;
    const latestScene =
      projectRef.current.scenes.find((s) => s.scene_id === scene.scene_id) || scene;
    const nextExtras = [...(latestScene.extra_images || [])];
    if (!nextExtras[extraIdx]) return;
    const nextSpeaker =
      field === 'speaker'
        ? value
          ? (value as CharacterSlotId)
          : undefined
        : nextExtras[extraIdx].speaker;
    nextExtras[extraIdx] = {
      ...nextExtras[extraIdx],
      [field]: field === 'speaker' ? nextSpeaker : value,
    };
    const nextProject: StoryProject = {
      ...projectRef.current,
      scenes: projectRef.current.scenes.map((s) =>
        s.scene_id === scene.scene_id
          ? {
              ...s,
              ...(field === 'speaker' && withSpeakerInCast(s, nextSpeaker)
                ? { cast_ids: withSpeakerInCast(s, nextSpeaker) }
                : {}),
              extra_images: nextExtras,
            }
          : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
  };

  const handleSplitDialogueShots = (scene: StoryScene) => {
    const lines = scene.lines || [];
    if (lines.length < 2) {
      onNotify(
        'Adegan ini hanya punya 1 baris suara VO.',
        'error',
      );
      return;
    }

    const fallbackPrimary: CharacterSlotId =
      scene.primary_speaker
        ? scene.primary_speaker
        : (lines.find((l) => l.speaker !== 'narrator')?.speaker as CharacterSlotId) ||
          'char_a';

    const existingExtras = [...(scene.extra_images || [])];
    const nextExtras: SceneImageFrame[] = [];
    const needSuggestion: Array<{
      id: string;
      shotNumber: number;
      lineIndex: number;
      lineText: string;
    }> = [];

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const existing = existingExtras[i - 1];
      const shotNumber = i + 1;
      const lineSpeaker: CharacterSlotId =
        line.speaker !== 'narrator'
          ? (line.speaker as CharacterSlotId)
          : fallbackPrimary;
      const speakerChar = project.characters.find((c) => c.id === lineSpeaker);
      const speakerLabel = speakerChar?.name || lineSpeaker.toUpperCase();
      const frameId =
        existing?.id || `shot_${Date.now().toString().slice(-5)}_${shotNumber}`;
      const hadCaption = Boolean(existing?.caption?.trim());

      nextExtras.push({
        id: frameId,
        image_file:
          existing?.image_file || makeNextShotFilePath(scene, shotNumber),
        image_url: existing?.image_url,
        caption: hadCaption
          ? existing!.caption
          : `Specific shot ${shotNumber} illustrating VO line ${shotNumber} for ${lineSpeaker.toUpperCase()} (${speakerLabel}): "${line.text.slice(0, 110)}"`,
        camera_motion:
          existing?.camera_motion ||
          DEFAULT_SHOT_MOTIONS[(shotNumber - 1) % DEFAULT_SHOT_MOTIONS.length],
        speaker: lineSpeaker,
        line_id: line.line_id,
      });

      if (!hadCaption) {
        needSuggestion.push({
          id: frameId,
          shotNumber,
          lineIndex: i,
          lineText: line.text,
        });
      }
    }

    // Keep any surplus extra images beyond lines.length if they already contain uploaded images
    for (let j = lines.length - 1; j < existingExtras.length; j++) {
      if (existingExtras[j]?.image_url) {
        nextExtras.push(existingExtras[j]);
      }
    }

    const firstSpeaker: CharacterSlotId =
      lines[0]?.speaker && lines[0].speaker !== 'narrator'
        ? (lines[0].speaker as CharacterSlotId)
        : fallbackPrimary;

    const nextProject: StoryProject = {
      ...projectRef.current,
      scenes: projectRef.current.scenes.map((s) =>
        s.scene_id === scene.scene_id
          ? {
              ...s,
              primary_speaker: firstSpeaker,
              extra_images: nextExtras,
            }
          : s,
      ),
    };
    projectRef.current = nextProject;
    onChangeProject(nextProject);
    setActiveShotByScene((prev) => ({
      ...prev,
      [scene.scene_id]: nextExtras.length > 0 ? 1 : 0,
    }));
    onNotify(
      `Adegan ${scene.scene_id} dipecah menjadi ${lines.length} prompt shot (1 gambar per baris suara VO). Gemini sedang melengkapi detail prompt tiap shot...`,
      'success',
    );

    if (needSuggestion.length > 0) {
      const totalShots = 1 + nextExtras.length;
      void (async () => {
        for (const item of needSuggestion) {
          const curScene = projectRef.current.scenes.find(
            (s) => s.scene_id === scene.scene_id,
          );
          if (!curScene) break;
          await runGeminiShotSuggestion(
            scene.scene_id,
            item.id,
            item.shotNumber,
            totalShots,
            buildPreviousShotsSummary(curScene, item.shotNumber - 1),
            true,
            item.lineIndex,
            item.lineText,
          );
        }
      })();
    }
  };

  const updateSceneField = <K extends keyof StoryScene>(
    sceneId: string,
    field: K,
    value: StoryScene[K],
  ) => {
    onChangeProject({
      ...project,
      scenes: project.scenes.map((s) =>
        s.scene_id === sceneId ? { ...s, [field]: value } : s,
      ),
    });
  };

  const lockedChars = project.characters.filter((c) => c.dna_locked);
  const unlockedChars = project.characters.filter((c) => !c.dna_locked);
  const locations = project.locations || [];
  const lockedLocations = locations.filter((l) => l.dna_locked);
  const unlockedLocations = locations.filter((l) => !l.dna_locked);
  const isBusy =
    refiningDna ||
    refiningLocations ||
    batchProgress !== null ||
    voBatchProgress !== null ||
    regeneratingSceneId !== null;

  if (project.scenes.length === 0) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-lg mx-auto space-y-3">
        <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
          <Images className="w-5 h-5" />
        </div>
        <h2 className="text-base font-semibold text-slate-900">
          Belum ada adegan untuk diunggah gambarnya
        </h2>
        <p className="text-xs text-slate-500 leading-relaxed">
          Buat cerita dari idemu terlebih dahulu di Langkah 01 agar daftar panel gambar, prompt Google Flow, serta Lock DNA Karakter &amp; Latar langsung tersedia di sini.
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={() => onGoToStep('story')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
          >
            <span>← Buat Cerita di Langkah 01</span>
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-5">
      {/* Compact Sticky-Friendly Top Control Bar */}
      <section className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900">
              02. Panel Gambar Google Flow &amp; AI Vision VO
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Salin prompt atau unggah 1+ gambar per adegan. AI otomatis membaca gambar sesuai urutan Shot 01 → dst. untuk menyelaraskan naskah VO.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                handleCopy(
                  'all_prompts',
                  buildAllFlowPromptsPack(),
                  'Semua prompt Google Flow + Lock DNA Karakter & Latar',
                )
              }
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {copiedId === 'all_prompts' ? (
                <Check className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>1. Salin Semua Prompt</span>
            </button>
            <button
              type="button"
              onClick={() => setShowCloudflareModal(true)}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-700" />
              <span>Generate FLUX.2</span>
              {serverStatus?.cloudflareConfigured && (
                <span className="w-2 h-2 rounded-full bg-emerald-500" title="Cloudflare terhubung" />
              )}
            </button>
            <button
              type="button"
              disabled={
                isBusy ||
                project.scenes.every(
                  (s) => getSceneUploadedImages(s).length === 0,
                )
              }
              onClick={handleRewriteAllVoFromImages}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-950 bg-amber-300 hover:bg-amber-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {voBatchProgress ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Eye className="w-3.5 h-3.5 text-amber-900" />
              )}
              <span>
                {voBatchProgress
                  ? `Menulis VO ${voBatchProgress.current}/${voBatchProgress.total}...`
                  : '2. Sesuaikan Semua VO dari Gambar'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onGoToStep('voices')}
              className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Lanjut ke 03. Suara →
            </button>
          </div>
        </div>

        {/* Single-Row Quick Toggles + Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto max-w-full">
            {(
              [
                ['all', `Semua (${project.scenes.length})`],
                [
                  'main_spine',
                  `Utama (${project.scenes.filter((s) => s.track === 'main_spine').length})`,
                ],
                [
                  'detour',
                  `Detour (${project.scenes.filter((s) => s.track === 'detour').length})`,
                ],
                [
                  'missing',
                  `Kosong (${project.scenes.filter((s) => getSceneUploadedImages(s).length === 0).length})`,
                ],
              ] as Array<[PanelFilter, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  filter === key
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <div
              role="group"
              aria-label="Rasio Panel"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-md border border-slate-200 bg-slate-100"
            >
              {(['16:9', '9:16'] as const).map((ratio) => {
                const active = (project.aspect_ratio || '16:9') === ratio;
                return (
                  <button
                    key={ratio}
                    type="button"
                    onClick={() =>
                      onChangeProject({
                        ...project,
                        aspect_ratio: ratio,
                      })
                    }
                    className={`px-2 py-1 text-[11px] font-mono font-semibold rounded transition-colors ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {ratio}
                  </button>
                );
              })}
            </div>
            <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={project.auto_inject_locked_dna !== false}
                onChange={(e) =>
                  onChangeProject({
                    ...project,
                    auto_inject_locked_dna: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
              />
              <span>
                DNA Tokoh ({lockedChars.length}/{project.characters.length})
              </span>
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={project.auto_inject_locked_location !== false}
                onChange={(e) =>
                  onChangeProject({
                    ...project,
                    auto_inject_locked_location: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
              />
              <span>
                DNA Latar ({lockedLocations.length}/{locations.length})
              </span>
            </label>
            <label
              className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer"
              title="Kunci posisi Kiri/Tengah/Kanan karakter (aturan 180°) dan sisi kiri/kanan aksesoris agar tidak terbalik antar shot & adegan"
            >
              <input
                type="checkbox"
                checked={project.auto_inject_locked_blocking !== false}
                onChange={(e) =>
                  onChangeProject({
                    ...project,
                    auto_inject_locked_blocking: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
              />
              <span>Posisi &amp; Aksesoris (180°)</span>
            </label>
            <label
              className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer"
              title="Otomatis tambahkan figuran/orang lokal biasa yang blur (out of focus) di latar belakang lokasi publik + aturan pakaian sesuai negara & era cerita"
            >
              <input
                type="checkbox"
                checked={project.flow_include_extras !== false}
                onChange={(e) =>
                  onChangeProject({
                    ...project,
                    flow_include_extras: e.target.checked,
                  })
                }
                className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
              />
              <span>Figuran Lokal &amp; Bokeh</span>
            </label>
            <div
              role="group"
              aria-label="Format Prompt Google Flow"
              className="inline-flex items-center gap-0.5 p-0.5 rounded-md border border-slate-300 bg-white"
            >
              {(
                [
                  ['json', 'Format JSON'],
                  ['narrative', 'Teks'],
                ] as const
              ).map(([fmt, lbl]) => {
                const active = (project.flow_prompt_format || 'json') === fmt;
                return (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() =>
                      onChangeProject({
                        ...project,
                        flow_prompt_format: fmt,
                      })
                    }
                    className={`px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-amber-400'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {lbl}
                  </button>
                );
              })}
            </div>
            <div
              role="group"
              aria-label="Provider gambar"
              className="inline-flex items-center gap-1 p-0.5 rounded-md border border-slate-300 bg-white"
            >
              <span className="pl-1.5 pr-0.5 text-[10px] font-semibold text-slate-500 whitespace-nowrap">
                Provider gambar:
              </span>
              {(
                [
                  ['cloudflare', 'Cloudflare FLUX', Boolean(serverStatus?.cloudflareConfigured)],
                  ['gemini', 'Gemini', Boolean(serverStatus?.geminiImageConfigured)],
                ] as const
              ).map(([provId, lbl, isReady]) => {
                const active = imageProvider === provId;
                return (
                  <button
                    key={provId}
                    type="button"
                    onClick={() => {
                      const nextPrefs = { ...loadFlux2Prefs(), provider: provId };
                      saveFlux2Prefs(nextPrefs);
                      setImageProvider(provId);
                      onNotify(
                        `Provider gambar per-shot diganti ke ${lbl}.`,
                        'success',
                      );
                    }}
                    title={
                      isReady
                        ? `${lbl} siap digunakan`
                        : `${lbl} belum terkonfigurasi di menu Setting Env`
                    }
                    className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                      active
                        ? 'bg-slate-900 text-amber-400'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isReady ? 'bg-emerald-500' : 'bg-slate-300'
                      }`}
                    />
                    <span>{lbl}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Kroscek Konsistensi Visual Full Proyek (Pakaian, Posisi Kiri-Kanan 180°, Latar, Tatapan Candid) */}
        {consistencyReport.totalIssues > 0 ? (
          <div className="border border-amber-300 bg-amber-50/90 rounded-lg px-3.5 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-2 text-xs text-amber-950">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span className="font-semibold">
                  Kroscek Konsistensi: {consistencyReport.totalIssues} potensi tidak konsisten
                </span>
                <span className="text-[11px] text-amber-800">
                  {[
                    consistencyReport.byCategory.outfit > 0
                      ? `Pakaian/DNA (${consistencyReport.byCategory.outfit})`
                      : '',
                    consistencyReport.byCategory.blocking > 0
                      ? `Posisi Kiri-Kanan (${consistencyReport.byCategory.blocking})`
                      : '',
                    consistencyReport.byCategory.location > 0
                      ? `Latar/Ruangan (${consistencyReport.byCategory.location})`
                      : '',
                    consistencyReport.byCategory.gaze > 0
                      ? `Tatapan Kamera (${consistencyReport.byCategory.gaze})`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowConsistencyDetails((v) => !v)}
                  className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-amber-300 bg-white text-amber-900 hover:bg-amber-100/70 transition-colors cursor-pointer"
                >
                  {showConsistencyDetails ? 'Tutup Detail' : 'Lihat Detail'}
                </button>
                <button
                  type="button"
                  onClick={handleAutoFixConsistency}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-semibold rounded-md bg-slate-900 text-amber-400 hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Rapikan &amp; Kunci Semua</span>
                </button>
              </div>
            </div>

            {showConsistencyDetails && (
              <ul className="pt-1.5 border-t border-amber-200/90 space-y-1 text-[11px] text-amber-950 max-h-44 overflow-y-auto">
                {consistencyReport.issues.slice(0, 16).map((issue, idx) => (
                  <li key={`${issue.category}-${idx}`} className="flex items-start gap-2">
                    <span className="font-mono text-[10px] uppercase text-amber-700 shrink-0 mt-0.5">
                      [{issue.category === 'outfit'
                        ? 'BAJU'
                        : issue.category === 'blocking'
                          ? 'POSISI'
                          : issue.category === 'location'
                            ? 'LATAR'
                            : 'TATAPAN'}]
                    </span>
                    <span>{issue.message}</span>
                  </li>
                ))}
                {consistencyReport.issues.length > 16 && (
                  <li className="text-amber-700 italic">
                    +{consistencyReport.issues.length - 16} temuan lainnya akan ikut dirapikan otomatis.
                  </li>
                )}
              </ul>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 border border-emerald-200 bg-emerald-50/70 rounded-lg px-3.5 py-2 text-xs text-emerald-900">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span className="font-medium">
                Kroscek Konsistensi Aman: Pakaian ({consistencyReport.activeCharacterCount} tokoh), aksesoris, posisi kiri-kanan (180°), postur duduk/berdiri, latar ruangan &amp; tatapan candid sudah terkunci.
              </span>
            </div>
            <button
              type="button"
              onClick={handleAutoFixConsistency}
              className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-emerald-300 bg-white text-emerald-800 hover:bg-emerald-100/70 transition-colors cursor-pointer shrink-0"
            >
              Sinkronkan Ulang
            </button>
          </div>
        )}

        {/* Collapsible Advanced DNA & Style Settings Accordion — keeps Scene 1 immediately visible! */}
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => setShowDnaControls((v) => !v)}
            className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100/80 text-left transition-colors"
          >
            <span className="flex items-center gap-2 text-xs font-medium text-slate-800">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              <span>
                Pengaturan Gaya Visual, Lock DNA Karakter &amp; Latar Belakang
              </span>
              <span className="font-mono text-[11px] text-slate-500">
                ({lockedChars.length} tokoh · {lockedLocations.length} latar terkunci)
              </span>
            </span>
            {showDnaControls ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>

          {showDnaControls && (
            <div className="p-4 bg-white border-t border-slate-200 space-y-5">
              {/* Style Anchor & Batch DNA Actions */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-7 space-y-2.5">
                  <label
                    htmlFor="style-anchor-input"
                    className="block text-xs font-medium text-slate-600"
                  >
                    Tipe Gambar / Gaya Visual Utama (Otomatis digabungkan ke setiap prompt)
                  </label>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {VISUAL_STYLE_PRESETS.map((preset) => {
                      const isSelected =
                        findVisualStylePreset(project.visual_style_anchor)?.id ===
                        preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() =>
                            onChangeProject({
                              ...project,
                              visual_style_anchor: preset.prompt,
                            })
                          }
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                            isSelected
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400 hover:text-slate-900'
                          }`}
                        >
                          {preset.shortLabel}
                        </button>
                      );
                    })}
                  </div>
                  <input
                    id="style-anchor-input"
                    type="text"
                    value={project.visual_style_anchor}
                    onChange={(e) =>
                      onChangeProject({
                        ...project,
                        visual_style_anchor: e.target.value,
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                  />
                  <p className="text-[11px] text-slate-500 leading-relaxed">
                    Tips konsistensi: Gunakan <strong className="font-medium text-slate-700">Ref Sheet Karakter</strong> &amp; <strong className="font-medium text-slate-700">Ref Sheet Latar</strong> sebagai bahan referensi di Google Flow agar wajah tokoh, bentuk bangunan, dinding, dan perabot tidak berubah antar adegan.
                  </p>
                  {(() => {
                    const inferredSample = inferLocaleAndCrowdDefaults(
                      project,
                      project.locations?.[0],
                    );
                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                        <div>
                          <label
                            htmlFor="flow-region-era-input"
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            Negara &amp; Era Latar (<code className="font-mono">time_and_place</code>) — opsional
                          </label>
                          <input
                            id="flow-region-era-input"
                            type="text"
                            value={project.flow_region_era || ''}
                            onChange={(e) =>
                              onChangeProject({
                                ...project,
                                flow_region_era: e.target.value,
                              })
                            }
                            placeholder={`Otomatis: ${inferredSample.timeAndPlace}`}
                            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-[11px] text-slate-900 focus:outline-none focus:border-slate-900"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="flow-crowd-clothing-input"
                            className="block text-[11px] font-medium text-slate-600 mb-1"
                          >
                            Pakaian Figuran Sekitar (<code className="font-mono">clothing</code>) — opsional
                          </label>
                          <input
                            id="flow-crowd-clothing-input"
                            type="text"
                            value={project.flow_crowd_clothing || ''}
                            onChange={(e) =>
                              onChangeProject({
                                ...project,
                                flow_crowd_clothing: e.target.value,
                              })
                            }
                            placeholder={`Otomatis: ${inferredSample.clothing.slice(0, 72)}...`}
                            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-[11px] text-slate-900 focus:outline-none focus:border-slate-900"
                          />
                        </div>
                      </div>
                    );
                  })()}
                </div>

                <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleRefineLocationDna}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {refiningLocations ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <MapPin className="w-3.5 h-3.5 text-emerald-200" />
                    )}
                    <span>
                      {refiningLocations ? 'Memproses...' : 'Perkuat DNA Latar'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleRefineCharacterDna}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-950 bg-amber-400 hover:bg-amber-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {refiningDna ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {refiningDna ? 'Memproses...' : 'Perkuat DNA Tokoh'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={handleRegenerateAllPrompts}
                    className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {batchProgress ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>
                      {batchProgress
                        ? `Memperbarui ${batchProgress.current}/${batchProgress.total}...`
                        : 'Generate Ulang Semua Prompt Adegan'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        'master_sheet',
                        buildMasterCharacterReferencePrompt(),
                        'Prompt Master Reference Sheet Karakter',
                      )
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {copiedId === 'master_sheet' ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>Ref Sheet Karakter</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        'location_sheet',
                        buildMasterLocationReferencePrompt(),
                        'Prompt Master Reference Sheet Latar Belakang',
                      )
                    }
                    className="inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {copiedId === 'location_sheet' ? (
                      <Check className="w-3 h-3 text-emerald-600" />
                    ) : (
                      <MapPin className="w-3 h-3" />
                    )}
                    <span>Ref Sheet Latar</span>
                  </button>
                </div>
              </div>

              {/* Quick Character DNA & Full Outfit Lock strip */}
              <div className="pt-4 border-t border-slate-100 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-slate-600">
                      Lock DNA Karakter:
                    </span>
                    {project.characters.map((c) => {
                      const isLocked = Boolean(c.dna_locked);
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => toggleDnaLock(c.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                            isLocked
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                          }`}
                        >
                          {isLocked ? (
                            <Lock className="w-3 h-3 text-amber-400" />
                          ) : (
                            <Unlock className="w-3 h-3 text-slate-400" />
                          )}
                          <span>{c.name}</span>
                        </button>
                      );
                    })}
                    {project.characters.length < ALL_CHARACTER_SLOT_IDS.length && (
                      <button
                        type="button"
                        onClick={() => {
                          const existing = new Set(project.characters.map((c) => c.id));
                          const nextSlot = ALL_CHARACTER_SLOT_IDS.find((id) => !existing.has(id));
                          if (!nextSlot) return;
                          const added = createDefaultCharacterSlot(
                            nextSlot,
                            project.language || 'id',
                          );
                          onChangeProject({
                            ...project,
                            characters: [...project.characters, added],
                          });
                          onNotify(
                            `Karakter tambahan ${nextSlot.toUpperCase()} ditambahkan. Edit nama & DNA lengkap di Langkah 01.`,
                            'success',
                          );
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white hover:bg-slate-100 border border-dashed border-slate-300 rounded-md whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Tambah Karakter ({project.characters.length}/{ALL_CHARACTER_SLOT_IDS.length})</span>
                      </button>
                    )}
                  </div>
                  {(unlockedChars.length > 0 ||
                    project.characters.some((c) => c.outfit_locked === false)) && (
                    <button
                      type="button"
                      onClick={lockAllCharacterDna}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Kunci Semua DNA &amp; Pakaian</span>
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-slate-600">
                    Lock Pakaian Lengkap (Atasan, Celana/Rok, Sepatu/Sandal &amp; Aksesoris):
                  </span>
                  {project.characters.map((c) => {
                    const outfitLocked = Boolean(c.dna_locked && c.outfit_locked !== false);
                    return (
                      <button
                        key={`outfit_${c.id}`}
                        type="button"
                        onClick={() => toggleOutfitLock(c.id)}
                        title={
                          c.outfit_dna?.trim()
                            ? `Pakaian terkunci: ${c.outfit_dna}`
                            : 'Kunci pakaian lengkap (celana/rok, sepatu/sandal & aksesoris) agar tidak berubah tiap adegan'
                        }
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                          outfitLocked
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        {outfitLocked ? (
                          <Lock className="w-3 h-3 text-amber-300" />
                        ) : (
                          <Unlock className="w-3 h-3 text-slate-400" />
                        )}
                        <span>{c.name}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Location & Background DNA Lock Editor */}
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-emerald-700" />
                    <span>
                      Lock DNA Latar, Isi Ruangan &amp; Cuaca ({lockedLocations.length}/{locations.length})
                    </span>
                  </h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={addLocation}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah Lokasi</span>
                    </button>
                    {unlockedLocations.length > 0 && (
                      <button
                        type="button"
                        onClick={lockAllLocationDna}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        <span>Kunci Semua</span>
                      </button>
                    )}
                  </div>
                </div>

                {locations.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {locations.map((loc) => {
                      const isLocked = Boolean(loc.dna_locked);
                      const isWeatherLocked = loc.weather_locked !== false;
                      const usedCount = project.scenes.filter(
                        (s) => resolveSceneLocation(project, s)?.id === loc.id,
                      ).length;
                      return (
                        <div
                          key={loc.id}
                          className={`rounded-lg border p-3 space-y-2 ${
                            isLocked
                              ? 'border-emerald-200 bg-emerald-50/40'
                              : 'border-slate-200 bg-slate-50/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-mono text-[11px] font-semibold text-slate-700 shrink-0">
                                {loc.id.toUpperCase()}
                              </span>
                              <span className="text-[11px] text-slate-500 truncate">
                                · {usedCount} scene
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => toggleLocationWeatherLock(loc.id)}
                                title="Kunci cuaca, langit & pencahayaan waktu agar tetap sama di semua scene"
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                                  isLocked && isWeatherLocked
                                    ? 'bg-sky-700 text-white border-sky-700'
                                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                                }`}
                              >
                                <CloudSun className="w-3 h-3" />
                                <span>{isLocked && isWeatherLocked ? 'Cuaca' : 'Cuaca Bebas'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleLocationLock(loc.id)}
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                                  isLocked
                                    ? 'bg-emerald-700 text-white border-emerald-700'
                                    : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                                }`}
                              >
                                {isLocked ? (
                                  <Lock className="w-3 h-3 text-emerald-200" />
                                ) : (
                                  <Unlock className="w-3 h-3 text-slate-400" />
                                )}
                                <span>{isLocked ? 'Terkunci' : 'Kunci'}</span>
                              </button>
                              {locations.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => removeLocation(loc.id)}
                                  aria-label={`Hapus ${loc.name}`}
                                  className="p-1 text-slate-400 hover:text-red-600 rounded"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                          <input
                            type="text"
                            value={loc.name}
                            onChange={(e) =>
                              updateLocationField(loc.id, 'name', e.target.value)
                            }
                            placeholder="Nama Lokasi (cth: Bengkel, Ruang Tamu, Dermaga)"
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900"
                          />
                          <div className="flex items-center justify-between gap-2 pt-0.5">
                            <span className="text-[10px] font-medium text-slate-500">
                              Detail Ruangan, Lampu, Jendela &amp; Barang (English)
                            </span>
                            <button
                              type="button"
                              onClick={() => handleRegenerateSingleLocation(loc.id)}
                              disabled={regeneratingLocId !== null || refiningLocations}
                              title="Buat ulang prompt DNA detail ruangan, lampu, jendela, posisi barang & cuaca"
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded transition-colors disabled:opacity-50 whitespace-nowrap"
                            >
                              {regeneratingLocId === loc.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <RefreshCw className="w-3 h-3" />
                              )}
                              <span>
                                {regeneratingLocId === loc.id
                                  ? 'Membuat...'
                                  : 'Regenerate Detail'}
                              </span>
                            </button>
                          </div>
                          <textarea
                            rows={4}
                            value={loc.environment_dna}
                            onChange={(e) =>
                              updateLocationField(
                                loc.id,
                                'environment_dna',
                                e.target.value,
                              )
                            }
                            placeholder="Detail arsitektur, dinding, lantai, letak & bentuk jendela, letak & jenis lampu + arah cahaya, posisi perabot sampai posisi benda kecil (pensil/cangkir/buku)..."
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-700 leading-relaxed focus:outline-none focus:border-slate-900"
                          />
                          <div className="space-y-1">
                            <label className="block text-[10px] font-medium text-slate-500">
                              Kunci Cuaca, Langit &amp; Waktu (English)
                            </label>
                            <input
                              type="text"
                              value={loc.weather_dna || ''}
                              onChange={(e) =>
                                updateLocationField(
                                  loc.id,
                                  'weather_dna',
                                  e.target.value,
                                )
                              }
                              placeholder="cth: Clear sunny afternoon, soft warm rays through window, dry exterior..."
                              className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-700 focus:outline-none focus:border-slate-900"
                            />
                          </div>
                          {(() => {
                            const inferredPosture = inferLocationCanonicalPosture(
                              project,
                              loc,
                            );
                            return (
                              <div className="space-y-1 pt-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <label className="block text-[10px] font-medium text-slate-600">
                                    Kunci Postur Duduk / Berdiri di Lokasi Ini (Anti Kursi ↔ Lesehan)
                                  </label>
                                  {inferredPosture &&
                                    (!loc.seating_posture ||
                                      loc.seating_posture === 'auto') && (
                                      <span className="text-[10px] font-medium text-emerald-700">
                                        Aktif: {SEATING_POSTURE_LABELS[inferredPosture]}
                                      </span>
                                    )}
                                </div>
                                <select
                                  value={loc.seating_posture || 'auto'}
                                  onChange={(e) =>
                                    updateLocationPosture(
                                      loc.id,
                                      e.target.value as SeatingPosturePreset,
                                    )
                                  }
                                  className="w-full rounded-md border border-emerald-200 bg-emerald-50/40 px-2.5 py-1.5 text-[11px] font-medium text-slate-800 focus:outline-none focus:border-emerald-600"
                                >
                                  {SEATING_POSTURE_OPTIONS.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.label}
                                    </option>
                                  ))}
                                </select>
                              </div>
                            );
                          })()}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Scene Cards List */}
      {filteredScenes.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
          <p className="text-sm font-medium text-slate-800">
            Semua panel pada filter ini sudah memiliki gambar.
          </p>
          <button
            type="button"
            onClick={() => setFilter('all')}
            className="text-xs font-medium text-amber-700 hover:underline"
          >
            Tampilkan semua panel
          </button>
        </div>
      ) : (
        <div className="space-y-5">
          {project.hook_tts.text.trim() && (
            <div className="bg-white border border-amber-300 rounded-xl p-4 flex flex-col sm:flex-row gap-4">
              <div className="w-full sm:w-40 shrink-0">
                {project.hook_tts.image_url ? (
                  <img
                    src={project.hook_tts.image_url}
                    alt="Gambar Hook Pembuka"
                    className="w-full aspect-[9/16] object-cover rounded-lg border border-slate-200"
                  />
                ) : (
                  <div className="w-full aspect-[9/16] rounded-lg border border-dashed border-slate-300 flex items-center justify-center text-[11px] text-slate-500">
                    Belum ada gambar hook
                  </div>
                )}
              </div>
              <div className="flex-1 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">HOOK PEMBUKA · ±1,8 dtk</span>
                  <span className="text-[11px] font-mono text-slate-500">{project.hook_tts.speaker || 'narrator'}</span>
                </div>
                <p className="text-sm text-slate-800">{project.hook_tts.text}</p>
                <button
                  type="button"
                  onClick={() => handleGenerateShotWithCloudflare(buildHookScene(), 0)}
                  disabled={Boolean(generatingFluxShotKey)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-40"
                >
                  {project.hook_tts.image_url ? 'Generate Ulang Gambar Hook' : 'Generate Gambar Hook'}
                </button>
              </div>
            </div>
          )}
          {filteredScenes.map((scene) => {
            const isUploading = uploadingSceneId === scene.scene_id;
            const allShots = getSceneImages(scene);
            const uploadedShotsCount = getSceneUploadedImages(scene).length;
            const rawActiveShotIdx = activeShotByScene[scene.scene_id] ?? 0;
            const activeShotIdx = Math.min(
              Math.max(0, rawActiveShotIdx),
              Math.max(0, allShots.length - 1),
            );
            const activeShot = allShots[activeShotIdx] || allShots[0];

            const sceneCastIds = resolveSceneCharacterIds(project, scene);
            const sceneLocation = resolveSceneLocation(project, scene);
            const isSceneLocationLocked =
              project.auto_inject_locked_location !== false &&
              Boolean(sceneLocation && sceneLocation.dna_locked);
            const finalFlowPrompt = buildFullFlowPrompt(scene, activeShotIdx);
            const sceneUnlockedCast = sceneCastIds
              .map((id) => project.characters.find((c) => c.id === id))
              .filter((c) => c && !c.dna_locked);
            const lockedCastCount = sceneCastIds.filter((id) =>
              project.characters.find((c) => c.id === id && c.dna_locked),
            ).length;

            return (
              <article
                key={scene.scene_id}
                onMouseDown={() => setPasteTargetSceneId(scene.scene_id)}
                className={`bg-white border rounded-xl p-5 grid grid-cols-1 lg:grid-cols-12 gap-6 transition-colors ${
                  pasteTargetSceneId === scene.scene_id
                    ? 'border-emerald-400 ring-1 ring-emerald-200'
                    : 'border-slate-200'
                }`}
              >
                {/* Left: 16:9 / 9:16 Multi-Image Gallery, Drag-Drop & Clipboard Paste */}
                <div className="lg:col-span-5 space-y-3">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      if (dragOverSceneId !== scene.scene_id) {
                        setDragOverSceneId(scene.scene_id);
                      }
                    }}
                    onDragLeave={() => {
                      if (dragOverSceneId === scene.scene_id) {
                        setDragOverSceneId(null);
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      setDragOverSceneId(null);
                      setPasteTargetSceneId(scene.scene_id);
                      if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
                        void handleUploadToActiveSlot(
                          scene,
                          activeShotIdx,
                          e.dataTransfer.files,
                        );
                      }
                    }}
                    className={`relative overflow-hidden rounded-lg border bg-slate-100 transition-all ${
                      dragOverSceneId === scene.scene_id
                        ? 'border-emerald-500 ring-2 ring-emerald-300'
                        : 'border-slate-200'
                    } ${
                      project.aspect_ratio === '9:16'
                        ? 'aspect-[9/16] max-w-[230px] mx-auto w-full'
                        : 'aspect-video w-full'
                    }`}
                  >
                    <SceneThumbnail
                      src={activeShot?.image_url}
                      mediaType={
                        activeShot?.media_type ??
                        (activeShotIdx === 0 ? scene.media_type : undefined)
                      }
                      alt={scene.badge || scene.scene_id}
                      filename={activeShot?.image_file || scene.image_file}
                      backupKey={makeSlotBackupKey(
                        scene.scene_id,
                        activeShot?.id || 'primary',
                      )}
                      uploadKey={
                        activeShotIdx === 0
                          ? scene.scene_id
                          : `${scene.scene_id}_shot_${activeShotIdx + 1}`
                      }
                      onRecoveredUrl={(newUrl, prevUrl) =>
                        handleRecoveredShotUrl(
                          scene.scene_id,
                          activeShot?.id || 'primary',
                          newUrl,
                          prevUrl,
                        )
                      }
                      className="w-full h-full"
                      onClickEmpty={() =>
                        fileInputsRef.current[scene.scene_id]?.click()
                      }
                    />
                    {Boolean(
                      activeShotIdx === 0
                        ? scene.is_text_card
                        : activeShot?.is_text_card,
                    ) && (
                      <div className="pointer-events-none absolute inset-0 backdrop-blur-md bg-slate-950/55 flex flex-col items-center justify-center p-4 text-center">
                        <span className="text-[10px] font-mono uppercase tracking-widest text-sky-300 mb-1">
                          Kartu Teks Beranimasi
                        </span>
                        <div className="text-base sm:text-lg font-extrabold tracking-wide text-white uppercase drop-shadow-md leading-tight">
                          {(activeShotIdx === 0
                            ? scene.text_card_headline
                            : activeShot?.text_card_headline) ||
                            scene.badge ||
                            'KARTU TEKS'}
                        </div>
                        <div className="mt-1.5 h-0.5 w-14 rounded-full bg-sky-400" />
                      </div>
                    )}
                    {(() => {
                      const previewBubbles =
                        (activeShotIdx === 0
                          ? scene.speech_bubbles
                          : activeShot?.speech_bubbles) || [];
                      if (previewBubbles.length === 0) return null;
                      return (
                        <div className="pointer-events-none absolute inset-0 overflow-hidden">
                          {previewBubbles.map((bub) => {
                            const isTag = bub.style === 'tag';
                            const isThought = bub.style === 'thought';
                            const isShout = bub.style === 'shout';
                            return (
                              <div
                                key={bub.id}
                                style={{
                                  left: `${bub.x}%`,
                                  top: `${bub.y}%`,
                                  backgroundColor: bub.bg_color || '#FFFFFF',
                                  color: bub.text_color || '#0F172A',
                                  fontSize: `${Math.max(
                                    8,
                                    Math.min(13, Math.round((bub.font_size || 18) * 0.48)),
                                  )}px`,
                                }}
                                className={`absolute -translate-x-1/2 -translate-y-1/2 max-w-[78%] px-1.5 py-0.5 leading-tight text-center font-bold border border-slate-950 shadow-sm ${
                                  isTag
                                    ? 'rounded-sm'
                                    : isThought
                                      ? 'rounded-full border-dashed'
                                      : isShout
                                        ? 'rounded-md border-2'
                                        : 'rounded-xl'
                                }`}
                              >
                                <span className="line-clamp-2 break-words">
                                  {bub.text || '...'}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })()}
                    <div className="pointer-events-none absolute top-2.5 left-2.5 bg-slate-950/75 text-white text-[11px] font-medium px-2.5 py-1 rounded">
                      {scene.badge || 'Tanpa Badge'}
                    </div>
                    {isVideoMediaUrl(
                      activeShot?.image_url,
                      activeShot?.media_type ??
                        (activeShotIdx === 0 ? scene.media_type : undefined),
                    ) && (
                      <div className="pointer-events-none absolute bottom-2.5 left-2.5 inline-flex items-center gap-1 bg-indigo-600/90 text-white text-[10px] font-mono font-semibold px-2 py-0.5 rounded shadow-sm">
                        <Film className="w-3 h-3" />
                        <span>VIDEO</span>
                      </div>
                    )}
                    {allShots.length > 1 && (
                      <div className="absolute top-2.5 right-2.5 flex items-center gap-1 bg-slate-950/80 text-white text-[11px] font-mono px-2 py-1 rounded">
                        <Images className="w-3 h-3 text-amber-300" />
                        <span>
                          Shot {activeShotIdx + 1}/{allShots.length}
                        </span>
                      </div>
                    )}
                    {allShots.length > 1 && Boolean(activeShot?.image_url) && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            setActiveShotByScene((prev) => ({
                              ...prev,
                              [scene.scene_id]:
                                activeShotIdx > 0
                                  ? activeShotIdx - 1
                                  : allShots.length - 1,
                            }))
                          }
                          aria-label="Gambar sebelumnya"
                          className="absolute left-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-slate-950/65 hover:bg-slate-950/90 text-white transition-colors"
                        >
                          <ArrowLeft className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setActiveShotByScene((prev) => ({
                              ...prev,
                              [scene.scene_id]:
                                activeShotIdx < allShots.length - 1
                                  ? activeShotIdx + 1
                                  : 0,
                            }))
                          }
                          aria-label="Gambar berikutnya"
                          className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 rounded-full bg-slate-950/65 hover:bg-slate-950/90 text-white transition-colors"
                        >
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    {generatingFluxShotKey === `${scene.scene_id}:${activeShotIdx}` && (
                      <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-[1px] flex flex-col items-center justify-center gap-2 text-white pointer-events-none">
                        <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
                        <span className="text-xs font-semibold">
                          Generate ulang Shot {activeShotIdx + 1}...
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Hidden file inputs: replace active slot (also supports multi-select) & append extra media */}
                  <input
                    ref={(el) => {
                      fileInputsRef.current[scene.scene_id] = el;
                    }}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        void handleUploadToActiveSlot(
                          scene,
                          activeShotIdx,
                          e.target.files,
                        );
                      }
                      e.target.value = '';
                    }}
                  />
                  <input
                    ref={(el) => {
                      addFilesInputsRef.current[scene.scene_id] = el;
                    }}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files && e.target.files.length > 0) {
                        void handleAppendImagesToScene(scene, e.target.files);
                      }
                      e.target.value = '';
                    }}
                  />

                  {/* Primary Upload + Delete Media + Add Extra Media Buttons */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-mono text-slate-500 truncate max-w-[140px]">
                      {activeShot?.image_file || scene.image_file}
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() =>
                          fileInputsRef.current[scene.scene_id]?.click()
                        }
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        {isUploading ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Upload className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {activeShot?.image_url
                            ? `Ganti Shot ${activeShotIdx + 1}`
                            : 'Unggah Gambar / Video'}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={isUploading || Boolean(generatingFluxShotKey)}
                        onClick={() =>
                          void handleGenerateShotWithCloudflare(
                            scene,
                            activeShotIdx,
                          )
                        }
                        title={`Generate ulang Shot ${activeShotIdx + 1} via Cloudflare FLUX.2 dengan Lock DNA & Ref Sheet`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-amber-950 bg-amber-300 hover:bg-amber-400 border border-amber-400/80 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        {generatingFluxShotKey === `${scene.scene_id}:${activeShotIdx}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {generatingFluxShotKey === `${scene.scene_id}:${activeShotIdx}`
                            ? 'Membuat...'
                            : activeShot?.image_url
                              ? 'Generate Ulang'
                              : `Generate Shot ${activeShotIdx + 1}`}
                        </span>
                      </button>
                      <button
                        type="button"
                        disabled={Boolean(sendingFlowShotKey) || isUploading}
                        onClick={() => void handleSendShotToGoogleFlow(scene, activeShotIdx)}
                        title={`Kirim prompt Shot ${activeShotIdx + 1} dan character sheet terkait ke Google Flow`}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        {sendingFlowShotKey === `${scene.scene_id}:${activeShotIdx}` ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Send className="w-3.5 h-3.5" />
                        )}
                        <span>{sendingFlowShotKey === `${scene.scene_id}:${activeShotIdx}` ? 'Mengirim...' : 'Kirim ke Flow'}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() =>
                          void handlePasteFromClipboardButton(
                            scene,
                            activeShotIdx,
                          )
                        }
                        title={`Tempel langsung gambar hasil Copy Image dari Google Flow ke Shot ${activeShotIdx + 1} (atau tekan Ctrl+V)`}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                          pasteTargetSceneId === scene.scene_id
                            ? 'text-emerald-900 bg-emerald-50 hover:bg-emerald-100 border-emerald-300'
                            : 'text-emerald-800 bg-white hover:bg-emerald-50 border-emerald-200'
                        }`}
                      >
                        <ClipboardPaste className="w-3.5 h-3.5 text-emerald-700" />
                        <span>Tempel (Ctrl+V)</span>
                      </button>
                      {activeShot?.image_url && (
                        <button
                          type="button"
                          onClick={() =>
                            handleClearShotImage(scene, activeShotIdx)
                          }
                          title={`Hapus media pada Shot ${activeShotIdx + 1} (slot & prompt tetap aman)`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-600 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Hapus Media</span>
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() =>
                          addFilesInputsRef.current[scene.scene_id]?.click()
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        <Plus className="w-3.5 h-3.5 text-amber-400" />
                        <span>Tambah Media</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleAddEmptyShotSlot(scene)}
                        title="Tambah slot shot berikutnya — Gemini otomatis mengisi sudut & gerakan kamera terbaik"
                        className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-white border border-slate-200 hover:border-slate-400 rounded-md transition-colors whitespace-nowrap shrink-0"
                      >
                        <Sparkles className="w-3 h-3 text-amber-500" />
                        <span>+ Slot Shot</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const currentlyTextCard = Boolean(
                            activeShotIdx === 0
                              ? scene.is_text_card
                              : activeShot?.is_text_card,
                          );
                          const currentHeadline =
                            (activeShotIdx === 0
                              ? scene.text_card_headline
                              : activeShot?.text_card_headline) || '';
                          const fallbackHeadline =
                            currentHeadline ||
                            (scene.lines[activeShotIdx]?.text || scene.badge || '')
                              .replace(/<[^>]+>/g, ' ')
                              .replace(/[^\p{L}\p{N}\s?!-]/gu, '')
                              .trim()
                              .split(/\s+/)
                              .slice(0, 4)
                              .join(' ')
                              .toUpperCase();
                          updateShotVisualMeta(scene.scene_id, activeShotIdx, {
                            is_text_card: !currentlyTextCard,
                            ...(!currentlyTextCard && !currentHeadline && fallbackHeadline
                              ? { text_card_headline: fallbackHeadline }
                              : {}),
                          });
                        }}
                        title="Ubah shot ini menjadi Kartu Teks Beranimasi (latar foto blur + teks kinetik besar saat render video)"
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          Boolean(
                            activeShotIdx === 0
                              ? scene.is_text_card
                              : activeShot?.is_text_card,
                          )
                            ? 'bg-sky-600 text-white border-sky-600 hover:bg-sky-700'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400 hover:text-slate-900'
                        }`}
                      >
                        <Type className="w-3.5 h-3.5" />
                        <span>
                          {Boolean(
                            activeShotIdx === 0
                              ? scene.is_text_card
                              : activeShot?.is_text_card,
                          )
                            ? 'Kartu Teks Aktif'
                            : 'Jadikan teks'}
                        </span>
                      </button>
                      {(() => {
                        const bubCount = (
                          (activeShotIdx === 0
                            ? scene.speech_bubbles
                            : activeShot?.speech_bubbles) || []
                        ).length;
                        return (
                          <button
                            type="button"
                            onClick={() =>
                              setBubbleEditorTarget({
                                sceneId: scene.scene_id,
                                shotIndex: activeShotIdx,
                              })
                            }
                            title="Tambah atau atur balon kata manual (drag posisi, gaya, ekor, dan timing pop-in) — dirender langsung ke MP4 Mode Cepat"
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              bubCount > 0
                                ? 'bg-violet-600 text-white border-violet-600 hover:bg-violet-700'
                                : 'bg-white text-slate-700 border-slate-200 hover:border-violet-400 hover:text-violet-900'
                            }`}
                          >
                            <MessageSquarePlus className="w-3.5 h-3.5" />
                            <span>
                              {bubCount > 0 ? `Balon Kata (${bubCount})` : 'Balon Kata'}
                            </span>
                          </button>
                        );
                      })()}
                    </div>
                  </div>

                  {Boolean(
                    activeShotIdx === 0
                      ? scene.is_text_card
                      : activeShot?.is_text_card,
                  ) && (
                    <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-2.5 grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <div className="sm:col-span-7">
                        <label className="block text-[10px] font-semibold uppercase tracking-wide text-sky-900 mb-1">
                          Teks Besar Kartu (Shot {activeShotIdx + 1})
                        </label>
                        <input
                          type="text"
                          value={
                            (activeShotIdx === 0
                              ? scene.text_card_headline
                              : activeShot?.text_card_headline) || ''
                          }
                          onChange={(e) =>
                            updateShotVisualMeta(scene.scene_id, activeShotIdx, {
                              text_card_headline: e.target.value,
                            })
                          }
                          placeholder="Contoh: LOGAM BIASA / DOMAIN MAGNETIK"
                          className="w-full rounded-md border border-sky-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-900 focus:outline-none focus:border-sky-600"
                        />
                      </div>
                      <div className="sm:col-span-5">
                        <label className="block text-[10px] font-semibold uppercase tracking-wide text-sky-900 mb-1">
                          Gaya Animasi Kartu
                        </label>
                        <select
                          value={
                            (activeShotIdx === 0
                              ? scene.text_card_style
                              : activeShot?.text_card_style) || 'glow_bar'
                          }
                          onChange={(e) =>
                            updateShotVisualMeta(scene.scene_id, activeShotIdx, {
                              text_card_style: e.target.value as KineticCardStyleId,
                            })
                          }
                          className="w-full rounded-md border border-sky-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-900 focus:outline-none focus:border-sky-600 cursor-pointer"
                        >
                          {KINETIC_CARD_STYLES.map((st) => (
                            <option key={st.id} value={st.id}>
                              {st.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  )}

                  {/* Multi-Image Filmstrip (always visible when >1 shot or primary uploaded so user sees multi-image capability) */}
                  <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
                        <Images className="w-3.5 h-3.5 text-slate-500" />
                        <span>
                          Galeri Shot Scene Ini ({uploadedShotsCount} terunggah · {allShots.length} slot)
                        </span>
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            handleAddSamePoseReactionShot(scene, activeShotIdx)
                          }
                          title="Sisipkan shot baru setelah shot aktif dengan pose, sudut kamera & latar sama — hanya ganti ekspresi wajah (berlaku untuk Prompt Google Flow & FLUX.2)"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 text-[10px] font-semibold whitespace-nowrap shrink-0"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>+ Reaksi (Pose Sama)</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleFastCutScene(scene)}
                          title="Pecah VO scene ini menjadi beberapa shot beat cepat 1–2 detik lengkap dengan variasi Latar Komik, Kamera & Ekspresi (berlaku untuk Google Flow & FLUX.2)"
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-semibold whitespace-nowrap shrink-0"
                        >
                          <Zap className="w-3 h-3" />
                          <span>Pecah Beat Cepat</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-4 gap-2">
                      {allShots.map((shot, sIdx) => {
                        const isSelected = sIdx === activeShotIdx;
                        const isShotSuggesting =
                          suggestingShotKey === `${scene.scene_id}:${shot.id}`;
                        return (
                          <div
                            key={shot.id}
                            className={`group relative rounded-md overflow-hidden border-2 transition-all bg-slate-200 ${
                              project.aspect_ratio === '9:16' ? 'aspect-[9/16]' : 'aspect-video'
                            } ${
                              isSelected
                                ? 'border-slate-900 ring-2 ring-amber-400/60'
                                : 'border-transparent hover:border-slate-400'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setActiveShotByScene((prev) => ({
                                  ...prev,
                                  [scene.scene_id]: sIdx,
                                }))
                              }
                              className="w-full h-full block text-left"
                            >
                              {shot.image_url ? (
                                <SceneThumbnail
                                  src={shot.image_url}
                                  mediaType={shot.media_type}
                                  alt={`Shot ${sIdx + 1}`}
                                  filename={shot.image_file}
                                  backupKey={makeSlotBackupKey(scene.scene_id, shot.id)}
                                  uploadKey={
                                    sIdx === 0
                                      ? scene.scene_id
                                      : `${scene.scene_id}_shot_${sIdx + 1}`
                                  }
                                  onRecoveredUrl={(newUrl, prevUrl) =>
                                    handleRecoveredShotUrl(
                                      scene.scene_id,
                                      shot.id,
                                      newUrl,
                                      prevUrl,
                                    )
                                  }
                                  compact
                                  className="w-full h-full"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-[10px] font-mono text-slate-500">
                                  {isShotSuggesting ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600" />
                                  ) : (
                                    'Kosong'
                                  )}
                                </div>
                              )}
                            </button>
                            <span
                              className={`pointer-events-none absolute bottom-1 left-1 px-1 py-0.5 rounded text-[9px] font-mono font-semibold ${
                                sIdx === 0
                                  ? 'bg-amber-400 text-slate-950'
                                  : 'bg-slate-950/75 text-white'
                              }`}
                            >
                              {sIdx === 0 ? '01' : String(sIdx + 1).padStart(2, '0')}
                              {shot.speaker ? `·${shot.speaker.replace('char_', '').toUpperCase()}` : ''}
                            </span>
                            {(() => {
                              const thumbBgMode =
                                sIdx === 0
                                  ? scene.comic_bg_mode
                                  : shot.comic_bg_mode;
                              const thumbBubbles =
                                (sIdx === 0
                                  ? scene.speech_bubbles
                                  : shot.speech_bubbles) || [];
                              const hasBgTag =
                                thumbBgMode &&
                                thumbBgMode !== 'auto' &&
                                thumbBgMode !== 'full_scene';
                              const hasSamePose =
                                sIdx > 0 && Boolean(shot.same_pose_reaction);
                              if (!hasBgTag && !hasSamePose && thumbBubbles.length === 0) {
                                return null;
                              }
                              return (
                                <div className="pointer-events-none absolute top-6 left-1 flex flex-col gap-0.5 items-start">
                                  {hasSamePose && (
                                    <span className="px-1 py-0.2 rounded bg-purple-700/90 text-white text-[8px] font-mono font-bold leading-tight">
                                      PS
                                    </span>
                                  )}
                                  {hasBgTag && (
                                    <span className="px-1 py-0.2 rounded bg-slate-900/80 text-amber-200 text-[8px] font-medium leading-tight max-w-[68px] truncate">
                                      {getComicBgModeOption(thumbBgMode).shortLabel}
                                    </span>
                                  )}
                                  {thumbBubbles.length > 0 && (
                                    <span className="px-1 py-0.2 rounded bg-violet-600/90 text-white text-[8px] font-mono font-bold leading-tight">
                                      B:{thumbBubbles.length}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}
                            {isVideoMediaUrl(shot.image_url, shot.media_type) && (
                              <span className="pointer-events-none absolute bottom-1 right-1 px-1 py-0.5 rounded bg-indigo-600/90 text-white text-[8px] font-mono font-bold">
                                VID
                              </span>
                            )}
                            {generatingFluxShotKey === `${scene.scene_id}:${sIdx}` && (
                              <div className="absolute inset-0 bg-slate-950/65 flex items-center justify-center pointer-events-none">
                                <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                              </div>
                            )}
                            <button
                              type="button"
                              disabled={isUploading || Boolean(generatingFluxShotKey)}
                              onClick={(e) => {
                                e.stopPropagation();
                                void handleGenerateShotWithCloudflare(scene, sIdx);
                              }}
                              title={`Generate ulang Shot ${sIdx + 1}`}
                              aria-label={`Generate ulang Shot ${sIdx + 1}`}
                              className="absolute top-1 left-1 p-1 rounded-full bg-slate-950/80 hover:bg-amber-400 hover:text-slate-950 text-amber-300 transition-colors disabled:opacity-40"
                            >
                              <RefreshCw
                                className={`w-2.5 h-2.5 ${
                                  generatingFluxShotKey === `${scene.scene_id}:${sIdx}`
                                    ? 'animate-spin'
                                    : ''
                                }`}
                              />
                            </button>
                            {shot.image_url && (
                              <button
                                type="button"
                                onClick={() => handleClearShotImage(scene, sIdx)}
                                title={`Hapus media Shot ${sIdx + 1}`}
                                aria-label={`Hapus media Shot ${sIdx + 1}`}
                                className="absolute top-1 right-1 p-0.5 rounded-full bg-slate-950/75 hover:bg-red-600 text-white opacity-85 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity"
                              >
                                <X className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                      <button
                        type="button"
                        disabled={isUploading}
                        onClick={() =>
                          addFilesInputsRef.current[scene.scene_id]?.click()
                        }
                        className={`rounded-md border border-dashed border-slate-300 hover:border-slate-900 bg-white hover:bg-slate-50 flex flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-slate-600 hover:text-slate-900 transition-colors ${
                          project.aspect_ratio === '9:16' ? 'aspect-[9/16]' : 'aspect-video'
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Tambah</span>
                      </button>
                    </div>

                    {/* Multi-VO / Multi-Speaker Auto-Split Helper */}
                    {scene.lines.length >= 2 && allShots.length < scene.lines.length && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-amber-50 border border-amber-200 px-2.5 py-2 text-[11px] text-amber-950">
                        <span className="leading-snug">
                          Adegan ini memiliki <strong>{scene.lines.length} suara VO</strong> ({allShots.length} prompt shot). Pecah agar suara ke-2 dst. punya prompt gambarnya sendiri.
                        </span>
                        <button
                          type="button"
                          onClick={() => handleSplitDialogueShots(scene)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-600 hover:bg-amber-700 text-white text-[10px] font-semibold whitespace-nowrap shrink-0"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Buat {scene.lines.length} Prompt Shot (1 per VO)</span>
                        </button>
                      </div>
                    )}

                    {/* Active Shot Reorder / Promote / Delete / Per-Shot Speaker & Angle Controls */}
                    <div className="pt-2 border-t border-slate-200/70 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="text-[11px] font-medium text-slate-700">
                          Pengaturan Shot {activeShotIdx + 1}
                          {activeShotIdx === 0 ? ' (Utama)' : ''}
                        </span>
                        <div className="flex flex-wrap items-center gap-1">
                          {allShots.length > 1 && (
                            <>
                              <button
                                type="button"
                                disabled={activeShotIdx === 0}
                                onClick={() =>
                                  handleMoveShot(scene, activeShotIdx, -1)
                                }
                                title="Geser shot ke kiri"
                                className="p-1 rounded bg-white border border-slate-200 text-slate-600 hover:text-slate-900 disabled:opacity-35"
                              >
                                <ArrowLeft className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                disabled={activeShotIdx === allShots.length - 1}
                                onClick={() =>
                                  handleMoveShot(scene, activeShotIdx, 1)
                                }
                                title="Geser shot ke kanan"
                                className="p-1 rounded bg-white border border-slate-200 text-slate-600 hover:text-slate-900 disabled:opacity-35"
                              >
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          {activeShotIdx > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                handlePromoteShotToPrimary(scene, activeShotIdx)
                              }
                              title="Jadikan Shot Utama (01)"
                              className="inline-flex items-center gap-1 px-1.5 py-1 rounded bg-white border border-slate-200 text-[10px] font-medium text-slate-700 hover:border-amber-500 hover:text-amber-700"
                            >
                              <Star className="w-3 h-3" />
                              <span>Utama</span>
                            </button>
                          )}
                          {activeShot?.image_url && (
                            <button
                              type="button"
                              onClick={() =>
                                handleClearShotImage(scene, activeShotIdx)
                              }
                              title="Hapus media saja (slot & pengaturan shot tetap ada)"
                              className="inline-flex items-center gap-1 px-1.5 py-1 rounded bg-red-50 border border-red-200 text-[10px] font-medium text-red-600 hover:bg-red-100"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Hapus Media</span>
                            </button>
                          )}
                          {allShots.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                handleRemoveShot(scene, activeShotIdx)
                              }
                              title={`Hapus seluruh Slot Shot ${activeShotIdx + 1}`}
                              className="inline-flex items-center gap-1 px-1.5 py-1 rounded bg-white border border-slate-200 text-[10px] font-medium text-slate-500 hover:text-red-600 hover:border-red-300"
                            >
                              <X className="w-3 h-3" />
                              <span>Hapus Slot</span>
                            </button>
                          )}
                        </div>
                      </div>
                      {isVideoMediaUrl(
                        activeShot?.image_url,
                        activeShot?.media_type ??
                          (activeShotIdx === 0 ? scene.media_type : undefined),
                      ) && (
                        <div className="rounded bg-indigo-50 border border-indigo-200 px-2.5 py-1.5 text-[10px] text-indigo-900 leading-snug">
                          Slot ini memakai <strong>klip video</strong>: audio asli video otomatis dimute &amp; durasi klip otomatis disesuaikan (loop/trim) mengikuti VO agar hasil render tetap selaras.
                        </div>
                      )}

                      {/* Speaker Focused on This Shot (Audio = Visual Sync) */}
                      <div>
                        <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                          Pembicara di Shot {activeShotIdx + 1} (Sinkron Suara = Gambar)
                        </label>
                        <select
                          value={
                            activeShotIdx === 0
                              ? scene.primary_speaker || ''
                              : activeShot?.speaker || ''
                          }
                          onChange={(e) =>
                            handleUpdateShotField(
                              scene,
                              activeShotIdx,
                              'speaker',
                              e.target.value,
                            )
                          }
                          className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800 focus:outline-none focus:border-slate-900"
                        >
                          <option value="">Otomatis / Semua Tokoh</option>
                          {project.characters.map((ch) => (
                            <option key={ch.id} value={ch.id}>
                              {ch.id.toUpperCase()} · {ch.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      {activeShotIdx > 0 && activeShot && (() => {
                        const matchedIdx = activeShot.line_id
                          ? scene.lines.findIndex((l) => l.line_id === activeShot.line_id)
                          : -1;
                        const pairedLineIdx =
                          matchedIdx >= 0
                            ? matchedIdx
                            : Math.min(activeShotIdx, Math.max(0, scene.lines.length - 1));
                        const pairedLine = scene.lines[pairedLineIdx];
                        return (
                        <div className="space-y-2">
                          <div>
                            <div className="flex flex-wrap items-center justify-between gap-1.5 mb-1">
                              <label className="text-[10px] font-medium text-slate-600">
                                Sudut / Aksi Khusus Shot {activeShotIdx + 1}{' '}
                                <span className="text-slate-400">
                                  (VO Baris {pairedLineIdx + 1} · Bisa Diedit)
                                </span>
                              </label>
                              {idDrafts[`shot:${scene.scene_id}:${activeShotIdx}`] === undefined ? (
                                <button
                                  type="button"
                                  disabled={translatingKey !== ''}
                                  onClick={() =>
                                    void openIdDraft(
                                      `shot:${scene.scene_id}:${activeShotIdx}`,
                                      activeShot.caption || '',
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-50 hover:bg-sky-100 border border-sky-200 text-[10px] font-medium text-sky-900 disabled:opacity-40"
                                >
                                  {translatingKey === '' ? 'Edit dalam Bahasa Indonesia' : 'Menerjemahkan…'}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => discardIdDraft(`shot:${scene.scene_id}:${activeShotIdx}`)}
                                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[10px] font-medium text-slate-700"
                                >
                                  Batal Edit ID
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={
                                  suggestingShotKey ===
                                  `${scene.scene_id}:${activeShot.id}`
                                }
                                onClick={() =>
                                  void runGeminiShotSuggestion(
                                    scene.scene_id,
                                    activeShot.id,
                                    activeShotIdx + 1,
                                    allShots.length,
                                    buildPreviousShotsSummary(
                                      scene,
                                      activeShotIdx,
                                    ),
                                    true,
                                    pairedLineIdx,
                                    pairedLine?.text,
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 hover:bg-amber-100 border border-amber-200 text-[10px] font-medium text-amber-800 disabled:opacity-60 transition-colors"
                              >
                                {suggestingShotKey ===
                                `${scene.scene_id}:${activeShot.id}` ? (
                                  <>
                                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                                    <span>Gemini menyusun...</span>
                                  </>
                                ) : (
                                  <>
                                    <Sparkles className="w-2.5 h-2.5 text-amber-600" />
                                    <span>Isi Ulang AI</span>
                                  </>
                                )}
                              </button>
                            </div>
                            <textarea
                              rows={2}
                              value={idDrafts[`shot:${scene.scene_id}:${activeShotIdx}`] ?? (activeShot.caption || '')}
                              onChange={(e) =>
                                {
                                  const draftKey = `shot:${scene.scene_id}:${activeShotIdx}`;
                                  if (idDrafts[draftKey] !== undefined) {
                                    setIdDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }));
                                  } else {
                                    handleUpdateShotField(scene, activeShotIdx, 'caption', e.target.value);
                                  }
                                }
                              }
                              placeholder={
                                suggestingShotKey ===
                                `${scene.scene_id}:${activeShot.id}`
                                  ? 'Gemini sedang menyiapkan sudut kamera & aksi terbaik...'
                                  : 'cth: Close-up ekspresi tokoh saat membuka amplop di atas meja...'
                              }
                              className="w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] leading-snug text-slate-800 focus:outline-none focus:border-slate-900 resize-y"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-medium text-slate-600 mb-0.5">
                              Gerakan Kamera Shot {activeShotIdx + 1}
                            </label>
                            <select
                              value={
                                activeShot.camera_motion || scene.camera_motion
                              }
                              onChange={(e) =>
                                handleUpdateShotField(
                                  scene,
                                  activeShotIdx,
                                  'camera_motion',
                                  e.target.value,
                                )
                              }
                              className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800 focus:outline-none focus:border-slate-900"
                            >
                              {(
                                Object.keys(
                                  CAMERA_MOTION_LABELS,
                                ) as CameraMotion[]
                              ).map((motion) => (
                                <option key={motion} value={motion}>
                                  {CAMERA_MOTION_LABELS[motion]}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Paired VO under thumbnail — with AI Vision Auto-Rewrite from Uploaded Images */}
                  <div className="pt-3 border-t border-slate-100 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-semibold text-slate-700">
                          Naskah VO Terkait ({scene.lines.length} baris · Bisa Diedit)
                        </p>
                        {uploadedShotsCount > 0 && (
                          <p className="text-[10px] text-slate-500">
                            Urutan tampil: Shot 01 (pertama)
                            {uploadedShotsCount > 1
                              ? ` → Shot ${String(uploadedShotsCount).padStart(2, '0')}`
                              : ''}
                          </p>
                        )}
                      </div>
                      {uploadedShotsCount > 0 && (
                        <button
                          type="button"
                          disabled={
                            rewritingVoSceneId === scene.scene_id ||
                            voBatchProgress !== null
                          }
                          onClick={() =>
                            void runRewriteVoFromImages(scene.scene_id)
                          }
                          title="Klik jika VO dirasa belum cocok: AI akan menganalisa semua gambar terunggah berurutan mulai Shot 01 lalu menyesuaikan naskah VO adegan ini"
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-amber-50 hover:bg-amber-100 border border-amber-200 text-[11px] font-medium text-amber-900 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                        >
                          {rewritingVoSceneId === scene.scene_id ? (
                            <>
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>AI membaca gambar...</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3 text-amber-700" />
                              <span>Sesuaikan VO dari Gambar</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {rewritingVoSceneId === scene.scene_id && (
                      <div className="flex items-center gap-2 rounded-md bg-amber-50 border border-amber-200/80 px-2.5 py-1.5 text-[11px] text-amber-900">
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>
                          AI sedang melihat {uploadedShotsCount} gambar (dimulai dari Shot 01) &amp; menulis ulang naskah VO...
                        </span>
                      </div>
                    )}

                    {visionSummaryByScene[scene.scene_id] && (
                      <div className="rounded-md bg-emerald-50/80 border border-emerald-200/80 px-2.5 py-1.5 text-[11px] text-emerald-900 leading-snug">
                        <strong className="font-semibold">AI melihat:</strong>{' '}
                        {visionSummaryByScene[scene.scene_id]}
                      </div>
                    )}

                    <ul className="space-y-1.5 text-xs text-slate-700">
                      {scene.lines.map((line) => (
                        <li
                          key={line.line_id}
                          className="flex items-start gap-1.5"
                        >
                          <span
                            className={`font-mono text-[10px] pt-1.5 shrink-0 ${
                              line.speaker === 'narrator'
                                ? 'text-amber-700 font-semibold'
                                : 'text-slate-500'
                            }`}
                          >
                            [{line.speaker === 'narrator' ? 'Narator' : line.speaker}]
                          </span>
                          <textarea
                            rows={2}
                            value={line.text}
                            onChange={(e) =>
                              handleEditSceneVoLine(
                                scene.scene_id,
                                line.line_id,
                                e.target.value,
                              )
                            }
                            className="w-full rounded border border-slate-200/90 bg-slate-50/50 focus:bg-white px-2 py-1 text-xs text-slate-800 leading-snug focus:outline-none focus:border-slate-900 resize-y"
                          />
                          <button
                            type="button"
                            onClick={() =>
                              handleDeleteSceneVoLine(
                                scene.scene_id,
                                line.line_id,
                              )
                            }
                            aria-label={`Hapus baris VO ${line.line_id}`}
                            title="Hapus baris VO ini"
                            className="p-1 text-slate-400 hover:text-red-600 rounded shrink-0 mt-0.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Right: Cast DNA, Action Prompt, Final Locked Prompt Preview */}
                <div className="lg:col-span-7 flex flex-col justify-between space-y-4">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-semibold text-slate-900">
                          {scene.scene_id}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            scene.track === 'detour'
                              ? 'text-amber-700 font-medium'
                              : 'text-slate-700 font-medium'
                          }
                        >
                          {scene.track === 'detour' ? 'Cabang Detour' : 'Jalur Utama'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span
                          className={
                            uploadedShotsCount > 0
                              ? 'text-emerald-700 font-medium'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {uploadedShotsCount > 1
                            ? `${uploadedShotsCount} Gambar Siap`
                            : uploadedShotsCount === 1
                              ? 'Gambar Siap'
                              : 'Menunggu Flow'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRegenerateScenePrompt(scene, false)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          {regeneratingSceneId === scene.scene_id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3.5 h-3.5" />
                          )}
                          <span>Generate Prompt Scene</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleRegenerateScenePrompt(scene, true)}
                          title="Pecah & perluas adegan ini menjadi 2–4 shot kamera hidup (OTS, bokeh depan, reaksi, plus ilustrasi konsep/medan jika ada penjelasan)"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-300 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          {regeneratingSceneId === scene.scene_id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5 text-amber-700" />
                          )}
                          <span>Perluas Shot &amp; Ilustrasi</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopy(
                              `${scene.scene_id}_shot_${activeShotIdx}`,
                              finalFlowPrompt,
                              `Prompt Flow + Lock DNA (${scene.scene_id}${allShots.length > 1 ? ` · Shot ${activeShotIdx + 1}/${allShots.length}` : ''})`,
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap shrink-0"
                        >
                          {copiedId === `${scene.scene_id}_shot_${activeShotIdx}` ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {copiedId === `${scene.scene_id}_shot_${activeShotIdx}`
                              ? 'Tersalin'
                              : allShots.length > 1
                                ? `Salin Prompt Shot ${activeShotIdx + 1}`
                                : 'Salin Prompt Flow'}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Per-scene Character Cast DNA selector */}
                    <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-medium text-slate-600">
                          Tokoh di Scene Ini (DNA Otomatis Disisipkan):
                        </span>
                        {sceneUnlockedCast.length > 0 && (
                          <button
                            type="button"
                            onClick={lockAllCharacterDna}
                            className="text-[11px] font-medium text-amber-700 hover:underline"
                          >
                            Ada tokoh belum dikunci — Kunci Semua DNA
                          </button>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {project.characters.map((char) => {
                          const active = sceneCastIds.includes(char.id);
                          const locked = Boolean(char.dna_locked);
                          return (
                            <button
                              key={char.id}
                              type="button"
                              onClick={() => toggleSceneCastMember(scene, char.id)}
                              className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                                active
                                  ? 'bg-slate-900 text-white border-slate-900'
                                  : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
                              }`}
                            >
                              {active && locked ? (
                                <Lock className="w-3 h-3 text-amber-400" />
                              ) : (
                                <Unlock className="w-3 h-3 text-slate-400" />
                              )}
                              <span>
                                {char.id.toUpperCase()} · {char.name}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      {/* Adaptive 180-Degree Multi-Character Stage Positioning (scales to 1..8 characters) */}
                      {sceneCastIds.length > 0 &&
                        (() => {
                          const blockingMap = resolveSceneCharacterBlocking(
                            project,
                            scene,
                            sceneCastIds,
                          );
                          const orderedCast = sortCastIdsLeftToRight(
                            sceneCastIds,
                            blockingMap,
                          );
                          const adaptiveSlots = getAdaptiveStageSlots(
                            sceneCastIds.length,
                          );
                          const isEnsembleCast = sceneCastIds.length >= 4;
                          const isBlockingOn =
                            project.auto_inject_locked_blocking !== false &&
                            scene.blocking_locked !== false;
                          const sameLocSceneCount = sceneLocation
                            ? project.scenes.filter(
                                (s) =>
                                  s.scene_id !== scene.scene_id &&
                                  (s.location_id || '') === sceneLocation.id,
                              ).length
                            : 0;

                          const commitBlockingMap = (
                            nextPos: Partial<
                              Record<CharacterSlotId, CharacterScreenSide>
                            >,
                          ) => {
                            onChangeProject({
                              ...project,
                              auto_inject_locked_blocking: true,
                              scenes: project.scenes.map((s) =>
                                s.scene_id === scene.scene_id
                                  ? {
                                      ...s,
                                      blocking_locked: true,
                                      character_positions: nextPos,
                                    }
                                  : s,
                              ),
                            });
                          };

                          const updateBlockingSide = (
                            charId: CharacterSlotId,
                            side: CharacterScreenSide,
                          ) => {
                            commitBlockingMap({
                              ...blockingMap,
                              [charId]: side,
                            });
                          };

                          const shiftCharacterOrder = (
                            charId: CharacterSlotId,
                            direction: -1 | 1,
                          ) => {
                            const idx = orderedCast.indexOf(charId);
                            const targetIdx = idx + direction;
                            if (
                              idx < 0 ||
                              targetIdx < 0 ||
                              targetIdx >= orderedCast.length
                            ) {
                              return;
                            }
                            const nextOrder = [...orderedCast];
                            const neighborId = nextOrder[targetIdx];
                            nextOrder[targetIdx] = charId;
                            nextOrder[idx] = neighborId;

                            // Swap their exact assigned zones if distinct, else assign clean evenly spaced slots
                            const sideA = blockingMap[charId];
                            const sideB = blockingMap[neighborId];
                            if (sideA && sideB && sideA !== sideB) {
                              commitBlockingMap({
                                ...blockingMap,
                                [charId]: sideB,
                                [neighborId]: sideA,
                              });
                            } else {
                              const evenSlots = getDefaultStageOrderForCount(
                                nextOrder.length,
                              );
                              const nextPos: Partial<
                                Record<CharacterSlotId, CharacterScreenSide>
                              > = { ...blockingMap };
                              nextOrder.forEach((id, i) => {
                                nextPos[id] =
                                  evenSlots[i] ||
                                  evenSlots[evenSlots.length - 1] ||
                                  'center';
                              });
                              commitBlockingMap(nextPos);
                            }
                          };

                          const autoDistributeBlocking = () => {
                            const evenSlots = getDefaultStageOrderForCount(
                              orderedCast.length,
                            );
                            const nextPos: Partial<
                              Record<CharacterSlotId, CharacterScreenSide>
                            > = {};
                            orderedCast.forEach((id, i) => {
                              nextPos[id] =
                                evenSlots[i] ||
                                evenSlots[evenSlots.length - 1] ||
                                'center';
                            });
                            commitBlockingMap(nextPos);
                            onNotify(
                              `${orderedCast.length} karakter diratakan otomatis dari Kiri ke Kanan di ${scene.scene_id}.`,
                              'success',
                            );
                          };

                          const swapLeftRight = () => {
                            const nextPos: Partial<
                              Record<CharacterSlotId, CharacterScreenSide>
                            > = {};
                            for (const id of sceneCastIds) {
                              const curSide = blockingMap[id] || 'center';
                              nextPos[id] = mirrorStagePosition(curSide);
                            }
                            commitBlockingMap(nextPos);
                            onNotify(
                              `Susunan Kiri ↔ Kanan (${sceneCastIds.length} tokoh) di ${scene.scene_id} dibalik & dikunci.`,
                              'success',
                            );
                          };

                          const syncBlockingToSameLocation = () => {
                            if (!sceneLocation) return;
                            let count = 0;
                            const nextScenes = project.scenes.map((s) => {
                              if ((s.location_id || '') !== sceneLocation.id) {
                                return s;
                              }
                              const mergedPos: Partial<
                                Record<CharacterSlotId, CharacterScreenSide>
                              > = {
                                ...(s.character_positions || {}),
                              };
                              for (const id of sceneCastIds) {
                                mergedPos[id] = blockingMap[id];
                              }
                              if (s.scene_id !== scene.scene_id) count += 1;
                              return {
                                ...s,
                                blocking_locked: true,
                                character_positions: mergedPos,
                              };
                            });
                            onChangeProject({
                              ...project,
                              auto_inject_locked_blocking: true,
                              scenes: nextScenes,
                            });
                            onNotify(
                              `Posisi frame tokoh dikunci sama ke ${count + 1} adegan di lokasi "${sceneLocation.name}".`,
                              'success',
                            );
                          };

                          const selectableSides: CharacterScreenSide[] =
                            isEnsembleCast
                              ? Array.from(
                                  new Set<CharacterScreenSide>([
                                    ...adaptiveSlots,
                                    'bg_center',
                                  ]),
                                )
                              : adaptiveSlots;

                          return (
                            <div className="pt-2 border-t border-slate-200/70 space-y-2.5">
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-900">
                                  <Lock
                                    className={`w-3 h-3 ${
                                      isBlockingOn
                                        ? 'text-emerald-600'
                                        : 'text-slate-400'
                                    }`}
                                  />
                                  <span>
                                    Posisi Frame Adaptif ({sceneCastIds.length} tokoh · 180° Anti-Tukar):
                                  </span>
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {sceneCastIds.length >= 2 && (
                                    <button
                                      type="button"
                                      onClick={autoDistributeBlocking}
                                      title="Susun jarak antar tokoh secara merata dari Kiri ke Kanan sesuai jumlah tokoh"
                                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded transition-colors whitespace-nowrap"
                                    >
                                      <SlidersHorizontal className="w-3 h-3" />
                                      <span>Ratakan Otomatis</span>
                                    </button>
                                  )}
                                  {sceneCastIds.length >= 2 && (
                                    <button
                                      type="button"
                                      onClick={swapLeftRight}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded transition-colors whitespace-nowrap"
                                    >
                                      <ArrowLeftRight className="w-3 h-3" />
                                      <span>Balik Kiri ↔ Kanan</span>
                                    </button>
                                  )}
                                  {sameLocSceneCount > 0 && sceneLocation && (
                                    <button
                                      type="button"
                                      onClick={syncBlockingToSameLocation}
                                      title={`Samakan susunan posisi frame tokoh ini ke semua ${sameLocSceneCount + 1} adegan di lokasi ${sceneLocation.name}`}
                                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded transition-colors whitespace-nowrap"
                                    >
                                      <span>
                                        Samakan ke Lokasi Ini ({sameLocSceneCount + 1})
                                      </span>
                                    </button>
                                  )}
                                </div>
                              </div>

                              {/* Visual Left -> Right Stage Strip */}
                              {orderedCast.length >= 2 && (
                                <div className="rounded-md bg-slate-100/80 border border-slate-200/80 px-2.5 py-1.5 flex items-center gap-2 overflow-x-auto">
                                  <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 shrink-0">
                                    Kiri
                                  </span>
                                  <div className="flex-1 flex items-center justify-between gap-1.5 min-w-0">
                                    {orderedCast.map((charId, idx) => {
                                      const ch = project.characters.find(
                                        (c) => c.id === charId,
                                      );
                                      const side = blockingMap[charId] || 'center';
                                      return (
                                        <div
                                          key={`stage_prev_${charId}`}
                                          className="flex-1 min-w-[78px] rounded bg-white border border-slate-200 px-2 py-1 text-center"
                                        >
                                          <div className="text-[11px] font-semibold text-slate-900 truncate">
                                            {idx + 1}. {ch?.name || charId.toUpperCase()}
                                          </div>
                                          <div className="text-[10px] text-amber-700 font-medium truncate">
                                            {STAGE_POSITION_SHORT_ID[side] || 'Tengah'}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                  <span className="text-[10px] font-mono uppercase tracking-wider text-slate-400 shrink-0">
                                    Kanan
                                  </span>
                                </div>
                              )}

                              {/* Adaptive per-character controls */}
                              <div className="flex flex-wrap items-center gap-2">
                                {orderedCast.map((charId, idx) => {
                                  const ch = project.characters.find(
                                    (c) => c.id === charId,
                                  );
                                  const side = blockingMap[charId] || 'center';
                                  return (
                                    <div
                                      key={charId}
                                      className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px]"
                                    >
                                      {orderedCast.length >= 2 && (
                                        <div className="inline-flex items-center gap-0.5">
                                          <button
                                            type="button"
                                            disabled={idx === 0}
                                            onClick={() =>
                                              shiftCharacterOrder(charId, -1)
                                            }
                                            title="Geser satu posisi ke kiri"
                                            className="p-0.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30"
                                          >
                                            <ArrowLeft className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            disabled={idx === orderedCast.length - 1}
                                            onClick={() =>
                                              shiftCharacterOrder(charId, 1)
                                            }
                                            title="Geser satu posisi ke kanan"
                                            className="p-0.5 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30"
                                          >
                                            <ArrowRight className="w-3 h-3" />
                                          </button>
                                        </div>
                                      )}
                                      <span className="font-medium text-slate-800 max-w-[110px] truncate">
                                        {ch?.name || charId.toUpperCase()}
                                      </span>
                                      {isEnsembleCast ? (
                                        <select
                                          value={
                                            selectableSides.includes(side)
                                              ? side
                                              : adaptiveSlots[
                                                  Math.min(
                                                    idx,
                                                    adaptiveSlots.length - 1,
                                                  )
                                                ] || 'center'
                                          }
                                          onChange={(e) =>
                                            updateBlockingSide(
                                              charId,
                                              e.target.value as CharacterScreenSide,
                                            )
                                          }
                                          className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-900 focus:outline-none focus:border-slate-900"
                                        >
                                          {selectableSides.map((optSide) => (
                                            <option key={optSide} value={optSide}>
                                              {STAGE_POSITION_SHORT_ID[optSide]}
                                            </option>
                                          ))}
                                        </select>
                                      ) : (
                                        <div className="inline-flex items-center rounded bg-slate-100 p-0.5">
                                          {adaptiveSlots.map((optSide) => (
                                            <button
                                              key={optSide}
                                              type="button"
                                              onClick={() =>
                                                updateBlockingSide(charId, optSide)
                                              }
                                              className={`px-1.5 py-0.5 text-[10px] font-medium rounded transition-colors whitespace-nowrap ${
                                                side === optSide
                                                  ? 'bg-slate-900 text-white'
                                                  : 'text-slate-600 hover:text-slate-900'
                                              }`}
                                            >
                                              {STAGE_POSITION_SHORT_ID[optSide]}
                                            </button>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}
                    </div>

                    {/* Per-scene Location / Background DNA selector */}
                    {locations.length > 0 && (
                      <div className="rounded-lg bg-emerald-50/50 border border-emerald-200/80 p-2.5 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-emerald-950 flex items-center gap-1">
                            <MapPin className="w-3 h-3 text-emerald-700" />
                            <span>
                              Latar Belakang / Bangunan Scene Ini (Lock DNA Latar):
                            </span>
                          </span>
                          {sceneLocation && !sceneLocation.dna_locked && (
                            <button
                              type="button"
                              onClick={() => toggleLocationLock(sceneLocation.id)}
                              className="text-[11px] font-medium text-amber-700 hover:underline"
                            >
                              Latar ini belum dikunci — Kunci Latar
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {locations.map((loc) => {
                            const active = sceneLocation?.id === loc.id;
                            const locked = Boolean(loc.dna_locked);
                            return (
                              <button
                                key={loc.id}
                                type="button"
                                onClick={() =>
                                  setSceneLocation(scene.scene_id, loc.id)
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap ${
                                  active
                                    ? 'bg-emerald-700 text-white border-emerald-700'
                                    : 'bg-white text-slate-600 border-slate-200 hover:border-emerald-400'
                                }`}
                              >
                                {active && locked ? (
                                  <Lock className="w-3 h-3 text-emerald-200" />
                                ) : (
                                  <Unlock className="w-3 h-3 text-slate-400" />
                                )}
                                <span>
                                  {loc.id.toUpperCase()} · {loc.name}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                        {sceneLocation &&
                          (() => {
                            const locCanonical = inferLocationCanonicalPosture(
                              project,
                              sceneLocation,
                            );
                            const effectivePosture =
                              resolveSceneEffectivePosture(
                                project,
                                scene,
                                sceneLocation,
                              );
                            const currentVal: SeatingPosturePreset =
                              scene.seating_posture || 'auto';
                            return (
                              <div className="pt-2 border-t border-emerald-200/70 flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-950">
                                  <Lock className="w-3 h-3 text-emerald-700" />
                                  <span>Postur Duduk/Berdiri:</span>
                                </span>
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <select
                                    value={currentVal}
                                    onChange={(e) =>
                                      updateScenePosture(
                                        scene.scene_id,
                                        e.target.value as SeatingPosturePreset,
                                      )
                                    }
                                    className="rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-950 focus:outline-none focus:border-emerald-600"
                                  >
                                    <option value="auto">
                                      Ikuti Lokasi (
                                      {locCanonical
                                        ? SEATING_POSTURE_LABELS[locCanonical]
                                        : 'Otomatis'}
                                      )
                                    </option>
                                    {SEATING_POSTURE_OPTIONS.filter(
                                      (o) => o.id !== 'auto',
                                    ).map((opt) => (
                                      <option key={opt.id} value={opt.id}>
                                        {opt.shortLabel}
                                      </option>
                                    ))}
                                  </select>
                                  {effectivePosture &&
                                    scene.seating_posture &&
                                    scene.seating_posture !== 'auto' &&
                                    scene.seating_posture !== 'free' &&
                                    sceneLocation.seating_posture !==
                                      scene.seating_posture && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          updateLocationPosture(
                                            sceneLocation.id,
                                            effectivePosture,
                                          );
                                          onNotify(
                                            `Postur "${SEATING_POSTURE_LABELS[effectivePosture]}" dikunci untuk seluruh adegan di lokasi "${sceneLocation.name}".`,
                                            'success',
                                          );
                                        }}
                                        className="px-2 py-0.5 text-[10px] font-medium text-emerald-900 bg-emerald-100 hover:bg-emerald-200 border border-emerald-300 rounded transition-colors whitespace-nowrap"
                                      >
                                        Kunci ke Semua Scene di Lokasi Ini
                                      </button>
                                    )}
                                </div>
                              </div>
                            );
                          })()}
                      </div>
                    )}

                    {/* Final Google Flow Prompt Preview (Exact copy output with Lock DNA) */}
                    <div className="space-y-1.5">
                      {allShots.length > 1 && (
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-100 border border-slate-200 px-2.5 py-1.5">
                          <div className="flex flex-wrap items-center gap-1">
                            {allShots.map((sh, sIdx) => (
                              <button
                                key={sh.id}
                                type="button"
                                onClick={() =>
                                  setActiveShotByScene((prev) => ({
                                    ...prev,
                                    [scene.scene_id]: sIdx,
                                  }))
                                }
                                className={`px-2 py-1 rounded text-[11px] font-mono font-semibold transition-colors whitespace-nowrap ${
                                  sIdx === activeShotIdx
                                    ? 'bg-slate-900 text-amber-400'
                                    : 'bg-white text-slate-600 border border-slate-200 hover:border-slate-400'
                                }`}
                              >
                                Prompt Shot {sIdx + 1}
                              </button>
                            ))}
                          </div>
                          {scene.lines[activeShotIdx] && (
                            <span className="text-[11px] text-slate-700 truncate max-w-full sm:max-w-[260px]">
                              Suara {activeShotIdx + 1}: &ldquo;{scene.lines[activeShotIdx].text}&rdquo;
                            </span>
                          )}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                        <label className="block text-xs font-semibold text-slate-900">
                          Prompt Final Google Flow{' '}
                          {allShots.length > 1
                            ? `(Shot ${activeShotIdx + 1}/${allShots.length})`
                            : '(Aksi + Figuran + Lock Latar & Karakter)'}
                        </label>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            aria-label={`Ekspresi Shot ${activeShotIdx + 1}`}
                            title="Pilih ekspresi wajah tokoh untuk shot ini (masuk ke field expression)"
                            value={
                              (activeShotIdx === 0
                                ? scene.expression
                                : activeShot?.expression) || 'auto'
                            }
                            onChange={(e) =>
                              updateShotVisualMeta(scene.scene_id, activeShotIdx, {
                                expression: e.target.value as ShotExpressionPreset,
                              })
                            }
                            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 focus:outline-none focus:border-slate-900 cursor-pointer"
                          >
                            {SHOT_EXPRESSION_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                Ekspresi: {opt.label}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={`Teknik Kamera / Visual Shot ${activeShotIdx + 1}`}
                            title="Pilih teknik kamera hidup (OTS, bokeh depan, wide figuran) atau mode Diagram Papan Tulis / Ilustrasi Konsep Edukasi"
                            value={
                              (activeShotIdx === 0
                                ? scene.shot_framing
                                : activeShot?.shot_framing) || 'auto'
                            }
                            onChange={(e) =>
                              updateShotVisualMeta(scene.scene_id, activeShotIdx, {
                                shot_framing: e.target.value as ShotCameraFraming,
                              })
                            }
                            className="rounded-md border border-slate-300 bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-900 focus:outline-none focus:border-slate-900 cursor-pointer"
                          >
                            {SHOT_CAMERA_FRAMING_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                Kamera: {opt.label}
                              </option>
                            ))}
                          </select>
                          <select
                            aria-label={`Latar Komik Shot ${activeShotIdx + 1}`}
                            title="Mode latar fokus karakter (putih polos, garis kecepatan, blur lembut, mono aksen, atau chibi) — masuk ke Prompt Google Flow & FLUX.2"
                            value={
                              (activeShotIdx === 0
                                ? scene.comic_bg_mode
                                : activeShot?.comic_bg_mode) || 'auto'
                            }
                            onChange={(e) =>
                              updateShotVisualMeta(scene.scene_id, activeShotIdx, {
                                comic_bg_mode: e.target.value as ComicBackgroundMode,
                              })
                            }
                            className="rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-950 focus:outline-none focus:border-amber-600 cursor-pointer"
                          >
                            {COMIC_BG_MODE_OPTIONS.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                Latar: {opt.label}
                              </option>
                            ))}
                          </select>
                          <span className="text-[11px] font-mono text-emerald-700 whitespace-nowrap">
                            {isSceneLocationLocked ? '1 Latar' : 'Latar Terbuka'}{' '}
                            + {lockedCastCount} Tokoh
                          </span>
                        </div>
                      </div>
                      {activeShotIdx > 0 && Boolean(activeShot?.same_pose_reaction) && (
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-purple-200 bg-purple-50 px-2.5 py-1.5 text-[11px] text-purple-900">
                          <span>
                            <strong>Mode Pose Sama (Reaksi):</strong> Prompt Flow menginstruksikan pose, sudut kamera & latar identik dengan shot sebelumnya (hanya ganti ekspresi). Di FLUX.2, shot sebelumnya otomatis dijadikan referensi utama.
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              updateShotVisualMeta(scene.scene_id, activeShotIdx, {
                                same_pose_reaction: false,
                              })
                            }
                            className="text-[10px] font-semibold text-purple-700 hover:text-purple-950 underline shrink-0"
                          >
                            Matikan
                          </button>
                        </div>
                      )}
                      <textarea
                        readOnly
                        rows={8}
                        value={finalFlowPrompt}
                        onFocus={(e) => e.currentTarget.select()}
                        className="w-full rounded-lg border border-slate-300 bg-slate-50 text-slate-900 px-3 py-2.5 text-[11px] font-mono leading-relaxed focus:outline-none focus:border-slate-900"
                      />
                    </div>

                    {/* Editable Scene Action portion */}
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <label className="block text-xs font-medium text-slate-600">
                          Edit Aksi & Komposisi Adegan (otomatis masuk ke bagian atas Prompt Final)
                        </label>
                        {idDrafts[`scene:${scene.scene_id}`] === undefined ? (
                          <button
                            type="button"
                            disabled={translatingKey !== ''}
                            onClick={() => void openIdDraft(`scene:${scene.scene_id}`, scene.image_prompt || '')}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-sky-50 hover:bg-sky-100 border border-sky-200 text-[10px] font-medium text-sky-900 disabled:opacity-40"
                          >
                            {translatingKey === '' ? 'Edit dalam Bahasa Indonesia' : 'Menerjemahkan…'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => discardIdDraft(`scene:${scene.scene_id}`)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[10px] font-medium text-slate-700"
                          >
                            Batal Edit ID
                          </button>
                        )}
                        {!scene.image_prompt.trim() && (
                          <span className="text-[11px] font-medium text-amber-700">
                            Kosong — klik &quot;Generate Prompt Scene&quot; di atas
                          </span>
                        )}
                      </div>
                      <textarea
                        rows={3}
                        value={idDrafts[`scene:${scene.scene_id}`] ?? scene.image_prompt}
                        onChange={(e) => {
                          const draftKey = `scene:${scene.scene_id}`;
                          if (idDrafts[draftKey] !== undefined) {
                            setIdDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }));
                          } else {
                            updateSceneField(scene.scene_id, 'image_prompt', e.target.value);
                          }
                        }}
                        placeholder="Contoh: Medium wide shot of Indonesian residential alley with boarding house, CHAR_A holding brown document folder..."
                        className={`w-full rounded-lg border px-3 py-2 text-xs font-mono text-slate-800 leading-relaxed focus:outline-none focus:border-slate-900 ${
                          !scene.image_prompt.trim()
                            ? 'border-amber-400 bg-amber-50/40'
                            : 'border-slate-200'
                        }`}
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Badge Pojok Kiri Atas
                        </label>
                        <input
                          type="text"
                          value={scene.badge}
                          onChange={(e) =>
                            updateSceneField(scene.scene_id, 'badge', e.target.value)
                          }
                          className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Gerakan Kamera
                        </label>
                        <select
                          value={scene.camera_motion}
                          onChange={(e) =>
                            updateSceneField(
                              scene.scene_id,
                              'camera_motion',
                              e.target.value as CameraMotion,
                            )
                          }
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                        >
                          {(
                            Object.keys(CAMERA_MOTION_LABELS) as CameraMotion[]
                          ).map((motion) => (
                            <option key={motion} value={motion}>
                              {CAMERA_MOTION_LABELS[motion]}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">
                          Path File Proyek
                        </label>
                        <input
                          type="text"
                          value={scene.image_file}
                          onChange={(e) =>
                            updateSceneField(
                              scene.scene_id,
                              'image_file',
                              e.target.value,
                            )
                          }
                          className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-mono text-slate-700 focus:outline-none focus:border-slate-900"
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {manualCopyModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={manualCopyModal.title}
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {manualCopyModal.title}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Pilih seluruh teks di bawah lalu tekan Ctrl+C / Cmd+C atau salin manual.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setManualCopyModal(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100"
                aria-label="Tutup jendela salin"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              readOnly
              rows={10}
              value={manualCopyModal.text}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-lg border border-slate-300 bg-slate-50 p-3 text-xs font-mono text-slate-900 leading-relaxed focus:outline-none focus:border-slate-900"
            />
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setManualCopyModal(null)}
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {showCloudflareModal && (
        <CloudflareBatchModal
          project={project}
          serverStatus={serverStatus}
          buildFullFlowPrompt={buildFullFlowPrompt}
          onChangeProject={onChangeProject}
          onNotify={onNotify}
          onClose={() => setShowCloudflareModal(false)}
        />
      )}

      {bubbleEditorTarget &&
        (() => {
          const targetScene = project.scenes.find(
            (s) => s.scene_id === bubbleEditorTarget.sceneId,
          );
          if (!targetScene) return null;
          const allTargetShots = getSceneImages(targetScene);
          const targetShot =
            allTargetShots[bubbleEditorTarget.shotIndex] || allTargetShots[0];
          const isPrimary = bubbleEditorTarget.shotIndex === 0;
          const initialBubbles =
            (isPrimary
              ? targetScene.speech_bubbles
              : targetShot?.speech_bubbles) || [];
          const suggestedLine =
            targetScene.lines.find((l) => l.line_id === targetShot?.line_id) ||
            targetScene.lines[bubbleEditorTarget.shotIndex] ||
            targetScene.lines[0];
          return (
            <SpeechBubbleEditorModal
              imageUrl={targetShot?.image_url}
              aspectRatio={project.aspect_ratio || '9:16'}
              shotLabel={`${targetScene.badge || targetScene.scene_id} · Shot ${bubbleEditorTarget.shotIndex + 1}`}
              suggestedText={suggestedLine?.text}
              initialBubbles={initialBubbles}
              onSave={(bubbles) => {
                updateShotVisualMeta(
                  targetScene.scene_id,
                  bubbleEditorTarget.shotIndex,
                  { speech_bubbles: bubbles },
                );
                setBubbleEditorTarget(null);
                onNotify(
                  `${bubbles.length} balon kata disimpan ke Shot ${bubbleEditorTarget.shotIndex + 1}. Akan dirender saat ekspor MP4 Mode Cepat.`,
                  'success',
                );
              }}
              onClose={() => setBubbleEditorTarget(null)}
            />
          );
        })()}
    </div>
  );
}
