import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Ban,
  BookOpen,
  BookmarkCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudSun,
  Eye,
  FilePlus2,
  Globe,
  Image as ImageIcon,
  Languages,
  Lightbulb,
  Loader2,
  Lock,
  MapPin,
  MessageSquare,
  Palette,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Users,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import type {
  ActiveStorySeries,
  CharacterMeta,
  CharacterSlotId,
  EdgeTtsVoiceOption,
  ElevenLabsVoiceOption,
  GeminiTtsVoiceName,
  NarrativeMode,
  PipelineStepId,
  SequelEpisodeRecap,
  SequelTimeGapMode,
  SfxTiming,
  SpeakerId,
  StoryDeliveryStyle,
  StoryIdeaCategory,
  StoryIdeaSeriesMode,
  StoryIdeaSuggestion,
  StoryLanguage,
  StoryProject,
  StoryScene,
  SyncAuditResult,
  VideoAspectRatio,
  VoEngineProvider,
} from '../types/project';
import {
  auditSyncWithGemini,
  autoAssignSfxWithGemini,
  extractCharacterDnaFromSheetWithGemini,
  fetchCustomSfxList,
  fetchEdgeTtsVoices,
  fetchElevenLabsVoices,
  generateImageWithCloudflare,
  generateStoryIdeasWithGemini,
  generateStoryWithGemini,
  buildSeriesFromIdeaWithGemini,
  refineCharacterDnaWithGemini,
  refineHooksWithGemini,
  regenerateSingleLocationDnaWithGemini,
  separateNarratorLinesWithGemini,
  syncCharacterScriptWithGemini,
  translateProjectWithGemini,
  uploadCustomSfxFile,
  uploadSceneImage,
  type CustomSfxAsset,
} from '../lib/api';
import {
  buildCharacterSheetPromptSingle,
  loadFlux2Prefs,
  summarizeFluxText,
} from '../lib/flux2Prompt';
import {
  makeCharSheetBackupKey,
  makeProjectCharSheetBackupKey,
  removeImageBackup,
  saveImageBackup,
} from '../lib/imageBackupStore';
import { SceneThumbnail } from './SceneThumbnail';
import {
  ALL_CHARACTER_SLOT_IDS,
  applyTranslatedScriptToProject,
  buildEpisodeRecapFromProject,
  buildEpisodeStoryIdeaPrompt,
  buildStoryCtaText,
  computeProjectMetrics,
  createDefaultCharacterSlot,
  DELIVERY_STYLE_OPTIONS,
  detectAllLinesSingleCharacterCollapse,
  detectCharacterScriptMismatches,
  detectSequelMultiDayGap,
  extractOutfitFromCharacterDna,
  formatDuration,
  formatEpisodeRecapText,
  GEMINI_TTS_VOICES,
  getActiveCharacterIdsInProject,
  getDefaultGeminiVoiceForSpeaker,
  getLanguageMeta,
  NARRATIVE_MODE_OPTIONS,
  normalizeProject,
  replaceCharacterNameInProjectScript,
  SPEAKER_LABELS,
  stripClothingFromCharacterDna,
  SUPPORTED_LANGUAGES,
} from '../lib/projectHelpers';
import {
  buildMergedRecapsFromArchive,
  loadSequelArchives,
  saveProjectToSequelArchive,
  type SequelSeriesArchive,
} from '../lib/sequelArchiveStore';
import {
  getSfxAudioUrl,
  getSfxPreset,
  SFX_CATEGORY_LABELS,
  STORY_SFX_PRESETS,
  type SfxCategory,
} from '../lib/sfxLibrary';
import {
  applyRecurringCastToProject,
  getPinnedRecurringSlots,
  loadRecurringCast,
  saveRecurringCast,
  type RecurringCastConfig,
  type RecurringCharacterSlot,
} from '../lib/recurringCastStore';
import {
  CURATED_EDGE_VOICES_BY_LANG,
  doesEdgeVoiceMatchLanguage,
  syncCharactersEdgeVoicesForLanguage,
  syncNarratorEdgeVoiceForLanguage,
} from '../lib/edgeTtsVoices';
import {
  findVisualStylePreset,
  VISUAL_STYLE_PRESETS,
} from '../lib/visualStyles';
import {
  buildEdgeVoicePickerData,
  buildElevenLabsVoicePickerData,
} from '../lib/voicePickerOptions';
import { SearchableVoicePicker } from './SearchableVoicePicker';

interface StoryGeneratorStepProps {
  project: StoryProject;
  onChangeProject: (next: StoryProject) => void;
  onResetProject?: () => void;
  sequelAutoSave?: boolean;
  onToggleSequelAutoSave?: (enabled: boolean) => void;
  sequelArchives?: SequelSeriesArchive[];
  onSaveSequelNow?: () => void;
  onRestoreSequelArchive?: (
    archive: SequelSeriesArchive,
    targetEpisode?: number,
    mode?: 'restore_episode' | 'next_episode',
  ) => void;
  onDeleteSequelArchive?: (seriesId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  onGoToStep: (step: PipelineStepId) => void;
}

type WorkspaceTab = 'script' | 'characters' | 'recurring' | 'locations';

const RECURRING_SLOT_TITLES: Record<CharacterSlotId, string> = {
  char_a: 'CHAR_A · Main Karakter Utama',
  char_b: 'CHAR_B · Co-Star / Pendamping Utama',
  char_c: 'CHAR_C · Pemeran Tetap Pendukung 1',
  char_d: 'CHAR_D · Pemeran Tetap Pendukung 2',
  char_e: 'CHAR_E · Pemeran Tetap Tambahan 1',
  char_f: 'CHAR_F · Pemeran Tetap Tambahan 2',
  char_g: 'CHAR_G · Pemeran Tetap Tambahan 3',
  char_h: 'CHAR_H · Pemeran Tetap Tambahan 4',
};

const USED_IDEAS_STORAGE_KEY = 'alurstudio_used_story_ideas_v1';

const IDEA_CATEGORY_OPTIONS: Array<{ id: StoryIdeaCategory; label: string }> = [
  { id: 'all', label: 'Semua Genre' },
  { id: 'comedy', label: 'Komedi Pecah (Anti-Garing)' },
  { id: 'political_satire', label: 'Satir Pemerintahan' },
  { id: 'folklore', label: 'Cerita Rakyat Nusantara' },
  { id: 'undercover_ceo', label: 'CEO Menyamar' },
  { id: 'isekai_op', label: 'Isekai Overpower' },
  { id: 'cliffhanger', label: 'Cerita Pinggir Jurang' },
  { id: 'motivation', label: 'Motivasi' },
  { id: 'islamic', label: 'Religi Islami' },
  { id: 'health_talking', label: 'Health Talking' },
  { id: 'unique_facts', label: 'Fakta Unik' },
  { id: 'education', label: 'Edukasi' },
  { id: 'romance', label: 'Drama Percintaan' },
  { id: 'adventure', label: 'Petualangan' },
  { id: 'mystery', label: 'Misteri & Thriller' },
  { id: 'family', label: 'Drama Keluarga' },
  { id: 'fantasy', label: 'Fantasi & Sci-Fi' },
];

function loadUsedIdeaHistory(): string[] {
  try {
    const raw = localStorage.getItem(USED_IDEAS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).slice(0, 40)
      : [];
  } catch {
    return [];
  }
}

function saveUsedIdeaHistory(titles: string[]) {
  try {
    localStorage.setItem(USED_IDEAS_STORAGE_KEY, JSON.stringify(titles.slice(0, 40)));
  } catch {
    // ignore storage quota errors
  }
}

export function StoryGeneratorStep({
  project,
  onChangeProject,
  onResetProject,
  sequelAutoSave = true,
  onToggleSequelAutoSave,
  sequelArchives = [],
  onSaveSequelNow,
  onRestoreSequelArchive,
  onDeleteSequelArchive,
  onNotify,
  onGoToStep,
}: StoryGeneratorStepProps) {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('script');
  const [showSequelArchivePanel, setShowSequelArchivePanel] = useState(
    () => project.scenes.length === 0 && sequelArchives.length > 0,
  );
  const [showAdvancedNaming, setShowAdvancedNaming] = useState(
    Boolean(
      (project.custom_characters_hint || '').trim() ||
        (project.custom_locations_hint || '').trim(),
    ),
  );
  const [keepLockedCastAndLocations, setKeepLockedCastAndLocations] =
    useState(() =>
      Boolean(
        project.active_series && project.active_series.current_episode > 1,
      ),
    );
  const [renameOriginals, setRenameOriginals] = useState<Record<string, string>>(
    {},
  );
  const [generating, setGenerating] = useState(false);
  const [generatingStage, setGeneratingStage] = useState('');
  const [generateError, setGenerateError] = useState<string | null>(null);

  const [refiningHooks, setRefiningHooks] = useState(false);
  const [hookSuggestions, setHookSuggestions] = useState<
    Array<{ angle: string; text: string; tts_notes: string }>
  >([]);

  const [auditing, setAuditing] = useState(false);
  const [separatingNarrator, setSeparatingNarrator] = useState(false);
  const [syncingCharScript, setSyncingCharScript] = useState(false);
  const [auditResult, setAuditResult] = useState<SyncAuditResult | null>(null);
  const [translating, setTranslating] = useState(false);

  const [recurringCast, setRecurringCast] = useState<RecurringCastConfig>(() =>
    loadRecurringCast(),
  );
  const [refiningRecurringDna, setRefiningRecurringDna] = useState(false);
  const [analyzingSheetSlotId, setAnalyzingSheetSlotId] =
    useState<CharacterSlotId | null>(null);
  const [sheetSummaryBySlot, setSheetSummaryBySlot] = useState<
    Partial<Record<CharacterSlotId, string>>
  >({});
  const projectRef = useRef(project);
  projectRef.current = project;
  const [regeneratingLocId, setRegeneratingLocId] = useState<string | null>(
    null,
  );
  const [generatingProjSheetId, setGeneratingProjSheetId] =
    useState<CharacterSlotId | null>(null);
  const [uploadingProjSheetId, setUploadingProjSheetId] =
    useState<CharacterSlotId | null>(null);
  const sheetInputsRef = useRef<Partial<Record<CharacterSlotId, HTMLInputElement | null>>>({});
  const projSheetInputsRef = useRef<Partial<Record<CharacterSlotId, HTMLInputElement | null>>>({});
  const sfxAudioRef = useRef<HTMLAudioElement | null>(null);
  const [playingSfxSceneId, setPlayingSfxSceneId] = useState<string | null>(null);
  const [customSfxList, setCustomSfxList] = useState<CustomSfxAsset[]>([]);
  const [autoAssigningSfx, setAutoAssigningSfx] = useState(false);
  const [uploadingSfxSceneId, setUploadingSfxSceneId] = useState<string | null>(null);
  const sfxUploadInputRef = useRef<HTMLInputElement | null>(null);
  const sfxUploadTargetSceneRef = useRef<string | null>(null);

  const [ideaModalOpen, setIdeaModalOpen] = useState(false);
  const [ideaCategory, setIdeaCategory] = useState<StoryIdeaCategory>('all');
  const [ideaDeliveryStyle, setIdeaDeliveryStyle] = useState<StoryDeliveryStyle>(
    project.delivery_style || 'auto',
  );
  const [ideaSeriesMode, setIdeaSeriesMode] =
    useState<StoryIdeaSeriesMode>('standalone');
  const [ideaEpisodeCount, setIdeaEpisodeCount] = useState<number>(3);
  const [buildingSeries, setBuildingSeries] = useState(false);
  const [ideaKeyword, setIdeaKeyword] = useState('');
  const [ideaSuggestions, setIdeaSuggestions] = useState<StoryIdeaSuggestion[]>(
    [],
  );
  const [generatingIdeas, setGeneratingIdeas] = useState(false);
  const [ideaProgressLabel, setIdeaProgressLabel] = useState<string>(
    'Gemini sedang meracik 6 ide cerita segar untukmu...',
  );
  const [ideaError, setIdeaError] = useState<string | null>(null);
  const ideaRequestSeqRef = useRef(0);
  const [usedIdeaHistory, setUsedIdeaHistory] = useState<string[]>(() =>
    loadUsedIdeaHistory(),
  );
  const [seenSessionTitles, setSeenSessionTitles] = useState<string[]>([]);
  const [includeRecurringInIdeas, setIncludeRecurringInIdeas] = useState(false);

  const [recurringEdgeVoices, setRecurringEdgeVoices] = useState<EdgeTtsVoiceOption[]>([]);
  const [loadingRecurringEdgeVoices, setLoadingRecurringEdgeVoices] = useState(false);
  const [recurringElVoices, setRecurringElVoices] = useState<ElevenLabsVoiceOption[]>([]);
  const [loadingRecurringElVoices, setLoadingRecurringElVoices] = useState(false);

  const refreshRecurringEdgeVoices = () => {
    setLoadingRecurringEdgeVoices(true);
    fetchEdgeTtsVoices()
      .then((res) => setRecurringEdgeVoices(res.voices || []))
      .catch(() => {})
      .finally(() => setLoadingRecurringEdgeVoices(false));
  };

  const refreshRecurringElVoices = () => {
    setLoadingRecurringElVoices(true);
    fetchElevenLabsVoices()
      .then((res) => setRecurringElVoices(res.voices || []))
      .catch(() => {})
      .finally(() => setLoadingRecurringElVoices(false));
  };

  const activeSeriesSyncKey = project.active_series
    ? `${project.active_series.series_id}:${project.active_series.current_episode}`
    : '';

  useEffect(() => {
    setKeepLockedCastAndLocations(
      Boolean(project.active_series && project.active_series.current_episode > 1),
    );
  }, [activeSeriesSyncKey]);

  useEffect(() => {
    if (activeTab !== 'recurring') return;
    if (recurringEdgeVoices.length === 0 && !loadingRecurringEdgeVoices) {
      refreshRecurringEdgeVoices();
    }
    if (recurringElVoices.length === 0 && !loadingRecurringElVoices) {
      refreshRecurringElVoices();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  useEffect(() => {
    fetchCustomSfxList()
      .then((res) => {
        if (Array.isArray(res?.items)) {
          setCustomSfxList(res.items);
        }
      })
      .catch(() => {});
  }, []);

  const togglePreviewSfx = (sceneId: string, sfxId?: string, sfxVolume?: number) => {
    if (sfxAudioRef.current) {
      sfxAudioRef.current.pause();
      sfxAudioRef.current = null;
    }
    if (playingSfxSceneId === sceneId) {
      setPlayingSfxSceneId(null);
      return;
    }
    const url = getSfxAudioUrl(sfxId);
    if (!url) {
      setPlayingSfxSceneId(null);
      return;
    }
    const preset = getSfxPreset(sfxId);
    const rawVol = sfxVolume ?? preset?.defaultVolume ?? 0.34;
    const previewScale = preset?.isAmbience ? 0.6 : 0.82;
    const audio = new Audio(url);
    audio.volume = Math.min(0.88, Math.max(0.1, rawVol * previewScale));
    sfxAudioRef.current = audio;
    setPlayingSfxSceneId(sceneId);
    audio.onended = () => setPlayingSfxSceneId(null);
    audio.onerror = () => {
      setPlayingSfxSceneId(null);
      onNotify('Gagal memutar pratinjau SFX.', 'error');
    };
    audio.play().catch(() => {
      setPlayingSfxSceneId(null);
    });
  };

  const handleAutoAssignSfx = async () => {
    if (autoAssigningSfx || project.scenes.length === 0) return;
    setAutoAssigningSfx(true);
    try {
      const res = await autoAssignSfxWithGemini({
        scenes: project.scenes,
        locations: project.locations,
        customSfx: customSfxList.map((c) => ({ id: c.id, label: c.label })),
      });
      const assignMap = new Map(
        (res.assignments || []).map((a) => [a.scene_id, a]),
      );
      let assignedCount = 0;
      const nextScenes = project.scenes.map((scene) => {
        const hit = assignMap.get(scene.scene_id);
        if (!hit) return scene;
        if (!hit.sfx_id || hit.sfx_id === 'none') {
          return {
            ...scene,
            sfx_id: undefined,
            sfx_timing: undefined,
            sfx_volume: undefined,
          };
        }
        assignedCount += 1;
        const preset = getSfxPreset(hit.sfx_id);
        return {
          ...scene,
          sfx_id: hit.sfx_id,
          sfx_timing: hit.sfx_timing || preset?.defaultTiming || 'start',
          sfx_volume: hit.sfx_volume ?? preset?.defaultVolume ?? 0.34,
        };
      });
      onChangeProject({ ...project, scenes: nextScenes });
      onNotify(
        `SFX asli otomatis dipasang ke ${assignedCount} dari ${project.scenes.length} adegan sesuai naskah & VO (volume halus + auto-ducking).`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal memasang SFX otomatis.',
        'error',
      );
    } finally {
      setAutoAssigningSfx(false);
    }
  };

  const handleClearAllSfx = () => {
    onChangeProject({
      ...project,
      scenes: project.scenes.map((scene) => ({
        ...scene,
        sfx_id: undefined,
        sfx_timing: undefined,
        sfx_volume: undefined,
      })),
    });
    onNotify('Semua SFX adegan dikosongkan (fokus penuh ke suara VO).', 'success');
  };

  const triggerCustomSfxUpload = (sceneId: string) => {
    sfxUploadTargetSceneRef.current = sceneId;
    if (sfxUploadInputRef.current) {
      sfxUploadInputRef.current.value = '';
      sfxUploadInputRef.current.click();
    }
  };

  const handleCustomSfxFileChange = async (file?: File | null) => {
    const targetSceneId = sfxUploadTargetSceneRef.current;
    if (!file || !targetSceneId) return;
    setUploadingSfxSceneId(targetSceneId);
    try {
      const uploaded = await uploadCustomSfxFile(file);
      if (uploaded?.item) {
        setCustomSfxList((prev) => [
          ...prev.filter((x) => x.id !== uploaded.item.id),
          uploaded.item,
        ]);
        updateSceneSfx(targetSceneId, {
          sfx_id: uploaded.item.id,
          sfx_timing: 'start',
          sfx_volume: 0.35,
        });
        onNotify(`SFX "${uploaded.item.label}" berhasil diunggah & dipasang ke adegan.`, 'success');
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengunggah file SFX.',
        'error',
      );
    } finally {
      setUploadingSfxSceneId(null);
      sfxUploadTargetSceneRef.current = null;
    }
  };

  const pinnedRecurringSlots = getPinnedRecurringSlots(recurringCast);
  const useRecurringCast =
    recurringCast.enabled && pinnedRecurringSlots.length > 0;

  const updateRecurringConfig = (next: RecurringCastConfig) => {
    setRecurringCast(next);
    saveRecurringCast(next);
  };

  const updateRecurringSlot = <K extends keyof RecurringCharacterSlot>(
    id: CharacterSlotId,
    field: K,
    value: RecurringCharacterSlot[K],
  ) => {
    const next: RecurringCastConfig = {
      ...recurringCast,
      slots: {
        ...recurringCast.slots,
        [id]: {
          ...recurringCast.slots[id],
          [field]: value,
        },
      },
    };
    updateRecurringConfig(next);
  };

  const togglePinRecurringSlot = (id: CharacterSlotId) => {
    const slot = recurringCast.slots[id];
    const nextPinned = !slot.pinned;
    if (nextPinned && !slot.name.trim() && !slot.visual_bible.trim()) {
      onNotify(
        `Isi minimal Nama Tokoh atau DNA Visual untuk ${id.toUpperCase()} terlebih dahulu.`,
        'error',
      );
      return;
    }
    const next: RecurringCastConfig = {
      ...recurringCast,
      enabled: nextPinned ? true : recurringCast.enabled,
      slots: {
        ...recurringCast.slots,
        [id]: {
          ...slot,
          pinned: nextPinned,
        },
      },
    };
    updateRecurringConfig(next);
    onNotify(
      nextPinned
        ? `${slot.name || id.toUpperCase()} aktif dipakai di setiap pembuatan video baru.`
        : `${slot.name || id.toUpperCase()} dilepas dari daftar Karakter Tetap.`,
      'success',
    );
  };

  const handleSaveCharToRecurring = (char: CharacterMeta) => {
    const voiceId = project.voices[char.id] || recurringCast.slots[char.id].voice_id;
    const resolvedOutfit =
      (char.outfit_dna || '').trim() ||
      extractOutfitFromCharacterDna(char.visual_bible || '');
    const next: RecurringCastConfig = {
      ...recurringCast,
      enabled: true,
      slots: {
        ...recurringCast.slots,
        [char.id]: {
          ...recurringCast.slots[char.id],
          id: char.id,
          pinned: true,
          name: char.name,
          role: char.role,
          visual_bible: stripClothingFromCharacterDna(char.visual_bible),
          outfit_dna: resolvedOutfit,
          outfit_locked: Boolean(resolvedOutfit) && char.outfit_locked !== false,
          reference_sheet_url:
            char.reference_sheet_url || recurringCast.slots[char.id].reference_sheet_url,
          voice_style: char.voice_style,
          gemini_voice: char.gemini_voice,
          vo_provider: char.vo_provider,
          voice_id: voiceId,
          voice_stability: char.voice_stability ?? 0.6,
          voice_similarity: char.voice_similarity ?? 0.78,
          voice_seed: char.voice_seed,
          edge_voice: char.edge_voice || recurringCast.slots[char.id].edge_voice,
          edge_rate: char.edge_rate,
          edge_pitch: char.edge_pitch,
          edge_volume: char.edge_volume,
        },
      },
    };
    updateRecurringConfig(next);
    onNotify(
      `"${char.name}" disimpan ke Karakter Tetap (wajah, pakaian lengkap & aksesoris terkunci).`,
      'success',
    );
  };

  const handleImportAllCharsFromProject = () => {
    const nextSlots = { ...recurringCast.slots };
    for (const ch of project.characters) {
      const resolvedOutfit =
        (ch.outfit_dna || '').trim() ||
        extractOutfitFromCharacterDna(ch.visual_bible || '');
      nextSlots[ch.id] = {
        ...nextSlots[ch.id],
        id: ch.id,
        pinned: Boolean(ch.dna_locked || ch.visual_bible.trim()),
        name: ch.name,
        role: ch.role,
        visual_bible: stripClothingFromCharacterDna(ch.visual_bible),
        outfit_dna: resolvedOutfit,
        outfit_locked: Boolean(resolvedOutfit) && ch.outfit_locked !== false,
        reference_sheet_url:
          ch.reference_sheet_url || nextSlots[ch.id].reference_sheet_url,
        voice_style: ch.voice_style,
        gemini_voice: ch.gemini_voice,
        vo_provider: ch.vo_provider,
        voice_id: project.voices[ch.id] || nextSlots[ch.id].voice_id,
        voice_stability: ch.voice_stability ?? 0.6,
        voice_similarity: ch.voice_similarity ?? 0.78,
        voice_seed: ch.voice_seed,
        edge_voice: ch.edge_voice || nextSlots[ch.id].edge_voice,
        edge_rate: ch.edge_rate,
        edge_pitch: ch.edge_pitch,
        edge_volume: ch.edge_volume,
      };
    }
    updateRecurringConfig({
      enabled: true,
      slots: nextSlots,
    });
    onNotify(
      'Data tokoh, pakaian lengkap, aksesoris & voice_id dari proyek saat ini disalin ke Karakter Tetap.',
      'success',
    );
  };

  const handleApplyRecurringToCurrentProject = () => {
    const pinned = getPinnedRecurringSlots({ ...recurringCast, enabled: true });
    if (pinned.length === 0) {
      onNotify(
        'Aktifkan minimal 1 slot Karakter Tetap terlebih dahulu.',
        'error',
      );
      return;
    }
    const updated = applyRecurringCastToProject(project, {
      ...recurringCast,
      enabled: true,
    });
    onChangeProject(updated);
    onNotify(
      `${pinned.length} Karakter Tetap diterapkan & dikunci ke proyek aktif.`,
      'success',
    );
  };

  const handleRefineRecurringDna = async () => {
    const candidates = ALL_CHARACTER_SLOT_IDS
      .map((id) => recurringCast.slots[id])
      .filter((s) => Boolean(s) && (s.name.trim() || s.visual_bible.trim()));

    if (candidates.length === 0) {
      onNotify(
        'Isi minimal 1 Karakter Tetap terlebih dahulu sebelum merapikan DNA Visual.',
        'error',
      );
      return;
    }

    setRefiningRecurringDna(true);
    try {
      const res = await refineCharacterDnaWithGemini({
        projectTitle: project.project_title || 'Recurring Series Cast',
        visualStyleAnchor: project.visual_style_anchor,
        faceOnly: false,
        characters: candidates.map((s) => ({
          id: s.id,
          name: s.name || s.id.toUpperCase(),
          role: s.role || 'Recurring Character',
          visual_bible:
            s.visual_bible.trim() ||
            `${s.name} (${s.role}), consistent facial features and hairstyle`,
          outfit_dna: (s.outfit_dna || '').trim(),
        })),
      });

      const byId = new Map((res.characters || []).map((c) => [c.id, c]));
      const nextSlots = { ...recurringCast.slots };
      for (const id of ALL_CHARACTER_SLOT_IDS) {
        const refined = byId.get(id);
        if (refined && nextSlots[id]) {
          const keepSlotOutfit =
            nextSlots[id].outfit_locked !== false ||
            Boolean((nextSlots[id].outfit_dna || '').trim());
          nextSlots[id] = {
            ...nextSlots[id],
            visual_bible: stripClothingFromCharacterDna(
              refined.visual_bible || nextSlots[id].visual_bible,
            ),
            ...(keepSlotOutfit && refined.outfit_dna?.trim()
              ? {
                  outfit_dna: refined.outfit_dna.trim(),
                  outfit_locked: true,
                }
              : {}),
          };
        }
      }
      const nextConfig: RecurringCastConfig = { ...recurringCast, slots: nextSlots };
      updateRecurringConfig(nextConfig);
      if (project.scenes.length === 0) {
        onChangeProject(applyRecurringCastToProject(project, nextConfig));
      } else {
        onChangeProject({
          ...project,
          characters: project.characters.map((ch) => {
            const slot = nextSlots[ch.id];
            if (!slot?.pinned) return ch;
            const sameName =
              !slot.name.trim() ||
              !ch.name.trim() ||
              slot.name.trim().toLowerCase() === ch.name.trim().toLowerCase();
            if (!sameName) return ch;
            return {
              ...ch,
              visual_bible: slot.visual_bible || ch.visual_bible,
              ...(slot.outfit_locked !== false && slot.outfit_dna?.trim()
                ? { outfit_dna: slot.outfit_dna.trim(), outfit_locked: true }
                : {}),
              dna_locked: true,
            };
          }),
        });
      }
      onNotify(
        'DNA Wajah, Pakaian Lengkap & Aksesoris Karakter Tetap berhasil dirapikan ke Bahasa Inggris.',
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal merapikan DNA Karakter Tetap.',
        'error',
      );
    } finally {
      setRefiningRecurringDna(false);
    }
  };

  const handleUploadCharacterSheet = async (slotId: CharacterSlotId, file: File) => {
    if (!/^image\/(png|jpeg|jpg|webp)$/i.test(file.type)) {
      onNotify('Format file harus PNG, JPG, atau WEBP.', 'error');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onNotify('Ukuran gambar karakter sheet maksimal 10 MB.', 'error');
      return;
    }

    setAnalyzingSheetSlotId(slotId);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
        reader.readAsDataURL(file);
      });

      const uploaded = await uploadSceneImage(`char_sheet_${slotId}`, dataUrl);
      await saveImageBackup(uploaded.imageUrl, dataUrl, [
        makeCharSheetBackupKey(slotId),
      ]);

      const currentSlot = recurringCast.slots[slotId];
      const withImageConfig: RecurringCastConfig = {
        ...recurringCast,
        enabled: true,
        slots: {
          ...recurringCast.slots,
          [slotId]: {
            ...currentSlot,
            pinned: true,
            reference_sheet_url: uploaded.imageUrl,
          },
        },
      };
      updateRecurringConfig(withImageConfig);

      const vision = await extractCharacterDnaFromSheetWithGemini({
        slotId,
        name: currentSlot.name,
        role: currentSlot.role,
        visualStyleAnchor: project.visual_style_anchor,
        imageUrl: uploaded.imageUrl,
        dataUrl,
      });

      const isGenericRole =
        !currentSlot.role.trim() ||
        currentSlot.role.startsWith('Tokoh Pendukung Tetap') ||
        currentSlot.role === 'Pendamping Utama Tetap';

      const nextName =
        currentSlot.name.trim() || vision.suggested_name?.trim() || currentSlot.name;
      const nextRole = isGenericRole
        ? vision.suggested_role?.trim() || currentSlot.role
        : currentSlot.role;

      const extractedOutfit = (vision.outfit_dna || '').trim();
      const finalConfig: RecurringCastConfig = {
        ...withImageConfig,
        enabled: true,
        slots: {
          ...withImageConfig.slots,
          [slotId]: {
            ...withImageConfig.slots[slotId],
            pinned: true,
            name: nextName,
            role: nextRole,
            visual_bible: stripClothingFromCharacterDna(vision.visual_bible),
            outfit_dna: extractedOutfit || currentSlot.outfit_dna || '',
            outfit_locked: extractedOutfit
              ? true
              : currentSlot.outfit_locked ?? false,
            reference_sheet_url: uploaded.imageUrl,
          },
        },
      };
      updateRecurringConfig(finalConfig);

      if (vision.summary_id) {
        setSheetSummaryBySlot((prev) => ({
          ...prev,
          [slotId]: vision.summary_id,
        }));
      }

      const updatedSlot = finalConfig.slots[slotId];
      if (project.scenes.length === 0) {
        onChangeProject(applyRecurringCastToProject(project, finalConfig));
      } else {
        onChangeProject({
          ...project,
          characters: project.characters.map((ch) => {
            if (ch.id !== slotId) return ch;
            const sameName =
              !updatedSlot.name.trim() ||
              !ch.name.trim() ||
              updatedSlot.name.trim().toLowerCase() === ch.name.trim().toLowerCase();
            if (!sameName) return ch;
            return {
              ...ch,
              name: updatedSlot.name.trim() || ch.name,
              role: updatedSlot.role.trim() || ch.role,
              visual_bible: updatedSlot.visual_bible || ch.visual_bible,
              ...(updatedSlot.outfit_dna?.trim()
                ? { outfit_dna: updatedSlot.outfit_dna.trim(), outfit_locked: true }
                : {}),
              reference_sheet_url: updatedSlot.reference_sheet_url || ch.reference_sheet_url,
              dna_locked: true,
            };
          }),
        });
      }

      onNotify(
        `Karakter sheet ${nextName || slotId.toUpperCase()} dibaca Gemini — DNA Wajah, Pakaian & Aksesoris otomatis dikunci.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal membaca karakter sheet via Gemini Vision.',
        'error',
      );
    } finally {
      setAnalyzingSheetSlotId(null);
    }
  };

  const handleSyncSheetFromRecurring = (char: CharacterMeta) => {
    const recSlot = recurringCast.slots[char.id];
    if (!recSlot?.reference_sheet_url?.trim()) {
      onNotify(
        `Slot ${char.name} di Karakter Tetap belum memiliki karakter sheet.`,
        'error',
      );
      return;
    }
    const cur = projectRef.current;
    onChangeProject({
      ...cur,
      characters: cur.characters.map((c) =>
        c.id === char.id
          ? { ...c, reference_sheet_url: recSlot.reference_sheet_url?.trim() }
          : c,
      ),
    });
    onNotify(
      `Karakter sheet ${char.name} disamakan langsung dari Karakter Tetap.`,
      'success',
    );
  };

  const handleRegenerateProjectCharSheet = async (
    char: CharacterMeta,
    mode: 'from_recurring' | 'fresh',
  ) => {
    if (generatingProjSheetId) return;
    const recSlot = recurringCast.slots[char.id];
    const useRecurringSource =
      mode === 'from_recurring' && Boolean(recSlot?.reference_sheet_url?.trim());

    if (mode === 'from_recurring' && !useRecurringSource) {
      onNotify(
        `Slot ${char.name} di Karakter Tetap belum memiliki karakter sheet untuk dijadikan acuan.`,
        'error',
      );
      return;
    }

    setGeneratingProjSheetId(char.id);
    try {
      const curProject = projectRef.current;
      const prefs = loadFlux2Prefs();
      const hasLockedOutfit = Boolean(
        char.dna_locked &&
          char.outfit_locked !== false &&
          (char.outfit_dna || '').trim(),
      );

      const res = await generateImageWithCloudflare({
        prompt: buildCharacterSheetPromptSingle(curProject, char),
        sceneId: `proj_ref_${char.id}`,
        aspectRatio: '9:16',
        model: prefs.model,
        resolution: prefs.resolution,
        ...(useRecurringSource && recSlot.reference_sheet_url
          ? {
              referenceMeta: [
                {
                  url: recSlot.reference_sheet_url.trim(),
                  name: recSlot.name.trim() || char.name,
                  role: 'character' as const,
                  faceHint: summarizeFluxText(
                    stripClothingFromCharacterDna(
                      recSlot.visual_bible || char.visual_bible || '',
                    ),
                    180,
                  ),
                  outfitHint: hasLockedOutfit
                    ? summarizeFluxText(char.outfit_dna, 180)
                    : '',
                },
              ],
            }
          : {}),
        ...(prefs.model === '@cf/black-forest-labs/flux-2-dev' ? { steps: 25 } : {}),
      });

      if (res.dataUrl) {
        await saveImageBackup(res.imageUrl, res.dataUrl, [
          makeProjectCharSheetBackupKey(char.id),
        ]);
      }

      const latest = projectRef.current;
      const nextProject: StoryProject = {
        ...latest,
        characters: latest.characters.map((c) =>
          c.id === char.id ? { ...c, reference_sheet_url: res.imageUrl } : c,
        ),
      };
      projectRef.current = nextProject;
      onChangeProject(nextProject);

      if ((res.skippedRefs || 0) > 0 && useRecurringSource) {
        onNotify(
          `Sheet ${char.name} selesai, tetapi foto Karakter Tetap tidak terbaca di server. Unggah ulang sheet Karakter Tetap terlebih dahulu.`,
          'error',
        );
      } else {
        onNotify(
          useRecurringSource
            ? `Karakter sheet ${char.name} berhasil digenerate ulang dengan mengunci wajah dari Karakter Tetap!`
            : `Karakter sheet ${char.name} (Karakter Bebas) berhasil digenerate ulang!`,
          'success',
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : `Gagal generate ulang karakter sheet ${char.name}.`,
        'error',
      );
    } finally {
      setGeneratingProjSheetId(null);
    }
  };

  const handleUploadProjectCharSheet = async (
    charId: CharacterSlotId,
    file: File,
  ) => {
    setUploadingProjSheetId(charId);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
        reader.readAsDataURL(file);
      });
      const uploaded = await uploadSceneImage(`project_char_sheet_${charId}`, dataUrl);
      await saveImageBackup(uploaded.imageUrl, dataUrl, [
        makeProjectCharSheetBackupKey(charId),
      ]);
      const latest = projectRef.current;
      onChangeProject({
        ...latest,
        characters: latest.characters.map((c) =>
          c.id === charId ? { ...c, reference_sheet_url: uploaded.imageUrl } : c,
        ),
      });
      onNotify('Karakter sheet khusus tokoh proyek berhasil diunggah.', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengunggah karakter sheet.',
        'error',
      );
    } finally {
      setUploadingProjSheetId(null);
    }
  };

  const handleRemoveProjectCharSheet = async (char: CharacterMeta) => {
    if (char.reference_sheet_url) {
      await removeImageBackup(
        char.reference_sheet_url,
        makeProjectCharSheetBackupKey(char.id),
      );
    }
    const latest = projectRef.current;
    onChangeProject({
      ...latest,
      characters: latest.characters.map((c) =>
        c.id === char.id ? { ...c, reference_sheet_url: undefined } : c,
      ),
    });
    onNotify(`Karakter sheet ${char.name} dilepas dari Tokoh Proyek.`, 'success');
  };

  const handleReanalyzeCharacterSheet = async (slotId: CharacterSlotId) => {
    const slot = recurringCast.slots[slotId];
    if (!slot.reference_sheet_url) {
      onNotify('Upload karakter sheet terlebih dahulu.', 'error');
      return;
    }

    setAnalyzingSheetSlotId(slotId);
    try {
      const vision = await extractCharacterDnaFromSheetWithGemini({
        slotId,
        name: slot.name,
        role: slot.role,
        visualStyleAnchor: project.visual_style_anchor,
        imageUrl: slot.reference_sheet_url,
      });

      const extractedOutfit = (vision.outfit_dna || '').trim();
      const finalConfig: RecurringCastConfig = {
        ...recurringCast,
        enabled: true,
        slots: {
          ...recurringCast.slots,
          [slotId]: {
            ...slot,
            pinned: true,
            visual_bible: stripClothingFromCharacterDna(vision.visual_bible),
            outfit_dna: extractedOutfit || slot.outfit_dna || '',
            outfit_locked: extractedOutfit
              ? true
              : slot.outfit_locked ?? false,
          },
        },
      };
      updateRecurringConfig(finalConfig);

      const updatedSlot = finalConfig.slots[slotId];
      if (project.scenes.length === 0) {
        onChangeProject(applyRecurringCastToProject(project, finalConfig));
      } else {
        onChangeProject({
          ...project,
          characters: project.characters.map((ch) => {
            if (ch.id !== slotId) return ch;
            const sameName =
              !updatedSlot.name.trim() ||
              !ch.name.trim() ||
              updatedSlot.name.trim().toLowerCase() === ch.name.trim().toLowerCase();
            if (!sameName) return ch;
            return {
              ...ch,
              visual_bible: updatedSlot.visual_bible || ch.visual_bible,
              ...(updatedSlot.outfit_dna?.trim()
                ? { outfit_dna: updatedSlot.outfit_dna.trim(), outfit_locked: true }
                : {}),
              reference_sheet_url: updatedSlot.reference_sheet_url || ch.reference_sheet_url,
              dna_locked: true,
            };
          }),
        });
      }

      if (vision.summary_id) {
        setSheetSummaryBySlot((prev) => ({
          ...prev,
          [slotId]: vision.summary_id,
        }));
      }

      onNotify(
        `DNA Wajah, Pakaian & Aksesoris ${slot.name || slotId.toUpperCase()} diperbarui ulang dari karakter sheet.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal menganalisis ulang karakter sheet.',
        'error',
      );
    } finally {
      setAnalyzingSheetSlotId(null);
    }
  };

  const handleRemoveCharacterSheet = (slotId: CharacterSlotId) => {
    const slot = recurringCast.slots[slotId];
    if (slot.reference_sheet_url) {
      void removeImageBackup(
        slot.reference_sheet_url,
        makeCharSheetBackupKey(slotId),
      );
    }
    updateRecurringConfig({
      ...recurringCast,
      slots: {
        ...recurringCast.slots,
        [slotId]: {
          ...slot,
          reference_sheet_url: undefined,
        },
      },
    });
    setSheetSummaryBySlot((prev) => {
      const copy = { ...prev };
      delete copy[slotId];
      return copy;
    });
    onNotify('Gambar karakter sheet dihapus (DNA teks tetap disimpan).', 'success');
  };

  const idea = project.story_idea || '';
  const customCharacters = project.custom_characters_hint || '';
  const customLocations = project.custom_locations_hint || '';
  const targetMainScenes = Math.max(
    3,
    Math.min(30, project.target_main_scenes ?? 6),
  );
  const targetIncludeDetour = project.target_include_detour ?? true;

  const activeLanguage: StoryLanguage = project.language || 'id';
  const activeLangMeta = getLanguageMeta(activeLanguage);
  const metrics = computeProjectMetrics(project);

  const currentMainCount = project.scenes.filter(
    (s) => s.track === 'main_spine',
  ).length;
  const currentDetourCount = project.scenes.filter(
    (s) => s.track === 'detour',
  ).length;
  const locations = project.locations || [];

  const handleSelectLanguage = (lang: StoryLanguage) => {
    const meta = getLanguageMeta(lang);
    const nextModel =
      !project.voice_model_locked && lang !== 'en'
        ? 'eleven_flash_v2_5'
        : project.elevenlabs_model_id;
    const { characters: syncedChars } = syncCharactersEdgeVoicesForLanguage(
      project.characters,
      lang,
      { forceLocaleMatch: true },
    );
    const { narratorVoice: syncedNarrator } = syncNarratorEdgeVoiceForLanguage(
      project.narrator_voice,
      lang,
      { forceLocaleMatch: true },
    );
    onChangeProject({
      ...project,
      language: lang,
      voice_speed: project.voice_speed ?? meta.defaultSpeed,
      elevenlabs_model_id: nextModel,
      narrator_voice: syncedNarrator,
      characters: syncedChars,
    });
  };

  const handleTranslateProject = async (targetLanguage: StoryLanguage) => {
    if (project.scenes.length === 0) {
      onNotify('Belum ada naskah untuk diterjemahkan.', 'error');
      return;
    }
    setTranslating(true);
    setGenerateError(null);
    try {
      const translated = await translateProjectWithGemini({
        project,
        targetLanguage,
      });
      const meta = getLanguageMeta(targetLanguage);
      const nextProject = applyTranslatedScriptToProject(
        project,
        translated,
        targetLanguage,
      );
      onChangeProject(nextProject);
      onNotify(
        `Naskah & VO berhasil diadaptasi alami ke ${meta.label} (${meta.nativeName}). Gambar & DNA tetap utuh.`,
        'success',
      );
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal menerjemahkan naskah proyek.';
      setGenerateError(msg);
      onNotify(msg, 'error');
    } finally {
      setTranslating(false);
    }
  };

  const handleGenerateStory = async () => {
    const trimmedIdea = idea.trim();
    if (trimmedIdea.length < 8) {
      const msg =
        'Tulis ide ceritamu terlebih dahulu di kotak Ide Cerita (minimal beberapa kata) agar Gemini membuat cerita sesuai idemu.';
      setGenerateError(msg);
      onNotify(msg, 'error');
      return;
    }

    setGenerating(true);
    setGeneratingStage('Menyiapkan naskah cerita...');
    setGenerateError(null);
    setAuditResult(null);
    setHookSuggestions([]);

    try {
      const currentCharacters = Array.isArray(project.characters)
        ? project.characters
        : [];
      const currentLocations = Array.isArray(project.locations)
        ? project.locations
        : [];

      const isSequelSeries = Boolean(
        project.active_series && project.active_series.episodes.length >= 2,
      );
      const isContinuingSequel = Boolean(
        isSequelSeries && (project.active_series?.current_episode || 1) > 1,
      );
      const curSeriesEp = project.active_series?.current_episode || 1;
      const curEpMeta = isContinuingSequel
        ? project.active_series?.episodes?.find(
            (e) => e.episode_number === curSeriesEp,
          )
        : undefined;
      const sequelTimeGap: SequelTimeGapMode = isContinuingSequel
        ? project.active_series?.sequel_time_gap ||
          (curEpMeta &&
          detectSequelMultiDayGap(
            `${curEpMeta.episode_title} ${curEpMeta.summary}`,
          )
            ? 'multi_day'
            : 'same_day')
        : 'same_day';
      const isSameDaySequel = isContinuingSequel && sequelTimeGap !== 'multi_day';
      const preserveExistingCast = keepLockedCastAndLocations || isContinuingSequel;
      const recurringPinnedMap = new Map<CharacterSlotId, RecurringCharacterSlot>();
      if (useRecurringCast) {
        for (const s of pinnedRecurringSlots) {
          recurringPinnedMap.set(s.id, s);
        }
      }

      const slotIds: CharacterSlotId[] = ALL_CHARACTER_SLOT_IDS.filter(
        (slotId, idx) =>
          idx < 4 ||
          currentCharacters.some((c) => c.id === slotId) ||
          recurringPinnedMap.has(slotId),
      );

      const activePrevRecap = (() => {
        if (!project.active_series) return undefined;
        const prevEpNum = curSeriesEp - 1;
        if (prevEpNum < 1) return undefined;
        let found = project.active_series.episode_recaps?.[prevEpNum];
        if (!found) {
          const allArchives =
            sequelArchives.length > 0 ? sequelArchives : loadSequelArchives();
          const archMatch = allArchives.find(
            (a) =>
              a.series_id === project.active_series?.series_id ||
              a.series_title === project.active_series?.series_title,
          );
          if (archMatch) {
            found = buildMergedRecapsFromArchive(archMatch)[prevEpNum];
          }
        }
        return found;
      })();

      const activeSlotIdsInPrevRecap = new Set<string>(
        (activePrevRecap?.cast_names || [])
          .map((entry) => entry.split(':')[0]?.trim())
          .filter(Boolean),
      );

      const isValidExistingCharacter = (c?: CharacterMeta): c is CharacterMeta => {
        if (!c) return false;
        const hasRealName = Boolean(
          c.name.trim() && !/^Tokoh\s+[A-H]$/i.test(c.name.trim()),
        );
        if (!c.dna_locked && !c.visual_bible.trim() && !hasRealName) {
          return false;
        }
        // In sequel mode, ignore unused filler slots beyond char_b from Ep 1 that were not locked & never appeared
        if (
          isContinuingSequel &&
          c.id !== 'char_a' &&
          c.id !== 'char_b' &&
          !c.dna_locked &&
          activeSlotIdsInPrevRecap.size > 0 &&
          !activeSlotIdsInPrevRecap.has(c.id)
        ) {
          return false;
        }
        return Boolean(c.dna_locked || c.visual_bible.trim() || hasRealName);
      };

      const charactersPayload =
        useRecurringCast || preserveExistingCast
          ? slotIds.map((slotId) => {
              const prev = currentCharacters.find((c) => c && c.id === slotId);
              // In sequel mode or locked cast mode, active project characters ALWAYS take priority
              // so renamed/edited Ep 1 cast is never overwritten by older Karakter Tetap slots.
              if (preserveExistingCast && isValidExistingCharacter(prev)) {
                const resolvedPrevOutfit =
                  (prev.outfit_dna || '').trim() ||
                  extractOutfitFromCharacterDna(prev.visual_bible || '');
                const lockOutfitNow = isContinuingSequel
                  ? isSameDaySequel || Boolean(prev.outfit_locked && resolvedPrevOutfit)
                  : prev.outfit_locked !== false;
                return {
                  id: prev.id,
                  name: prev.name,
                  role: prev.role,
                  visual_bible: lockOutfitNow
                    ? prev.visual_bible
                    : stripClothingFromCharacterDna(prev.visual_bible),
                  outfit_dna: lockOutfitNow ? resolvedPrevOutfit : '',
                  dna_locked: true,
                  outfit_locked: lockOutfitNow,
                };
              }
              const pinned = recurringPinnedMap.get(slotId);
              if (pinned && !isContinuingSequel) {
                const pinnedOutfit = (pinned.outfit_dna || '').trim();
                const pinnedOutfitLocked =
                  pinned.outfit_locked !== false && pinnedOutfit.length > 0;
                return {
                  id: slotId,
                  name: pinned.name.trim() || slotId.toUpperCase(),
                  role: pinned.role.trim() || 'Tokoh Utama Tetap',
                  visual_bible: stripClothingFromCharacterDna(pinned.visual_bible.trim()),
                  outfit_dna: pinnedOutfitLocked ? pinnedOutfit : '',
                  dna_locked: true,
                  outfit_locked: pinnedOutfitLocked,
                };
              }
              return {
                id: slotId,
                name: '',
                role: '',
                visual_bible: '',
                dna_locked: false,
              };
            })
          : [];

      const activeSeriesPayload = (() => {
        if (!project.active_series) return undefined;
        const curEp = project.active_series.current_episode || 1;
        const prevEpNum = curEp - 1;
        // Sync cast_names in prevRecap with current locked character names in case user renamed them
        const syncedPrevRecap: SequelEpisodeRecap | undefined = activePrevRecap
          ? {
              ...activePrevRecap,
              cast_names:
                charactersPayload.filter((c) => c.dna_locked && c.name.trim()).length > 0
                  ? charactersPayload
                      .filter((c) => c.dna_locked && c.name.trim())
                      .map((c) => `${c.id}: ${c.name.trim()}${c.role?.trim() ? ` (${c.role.trim()})` : ''}`)
                  : activePrevRecap.cast_names,
            }
          : undefined;
        return {
          series_title: project.active_series.series_title,
          series_premise: project.active_series.series_premise,
          current_episode: curEp,
          total_episodes: project.active_series.total_episodes,
          cliffhanger_hook: project.active_series.episodes.find(
            (e) => e.episode_number === curEp,
          )?.cliffhanger_hook,
          previous_episode_cliffhanger:
            prevEpNum >= 1
              ? project.active_series.episodes.find(
                  (e) => e.episode_number === prevEpNum,
                )?.cliffhanger_hook
              : undefined,
          previous_episode_recap: syncedPrevRecap
            ? formatEpisodeRecapText(syncedPrevRecap)
            : undefined,
          previous_ending_location_id: syncedPrevRecap?.ending_location_id,
          previous_ending_location_name: syncedPrevRecap?.ending_location_name,
          ...(curEp > 1 ? { sequel_time_gap: sequelTimeGap } : {}),
        };
      })();

      const lockedLocationsForPayload = (() => {
        if (!preserveExistingCast) return [];
        if (isContinuingSequel && !isSameDaySequel) {
          // Multi-day (> 1 day): allow changing places unless user explicitly re-locked a location
          return currentLocations
            .filter((l) => l.dna_locked && l.environment_dna.trim())
            .map((l) => ({
              id: l.id,
              name: l.name,
              environment_dna: l.environment_dna,
              weather_dna: l.weather_dna || '',
              weather_locked: l.weather_locked !== false,
              dna_locked: true,
            }));
        }
        // Same-day sequel (<= 1 day) or manual lock: strictly keep all Episode 1 locations + weather locked
        return currentLocations
          .filter((l) => (isSameDaySequel || l.dna_locked) && l.environment_dna.trim())
          .map((l) => ({
            id: l.id,
            name: l.name,
            environment_dna: l.environment_dna,
            weather_dna: l.weather_dna || '',
            weather_locked: isSameDaySequel ? true : l.weather_locked !== false,
            dna_locked: true,
          }));
      })();

      const rawGenerated = await generateStoryWithGemini({
        idea: trimmedIdea,
        watermark: project.channel_watermark || '',
        language: activeLanguage,
        narrativeMode: project.narrative_mode || 'auto',
        deliveryStyle: project.delivery_style || 'auto',
        includeNarrator: project.include_narrator !== false,
        mainSceneCount: targetMainScenes,
        includeDetour: targetIncludeDetour,
        aspectRatio: project.aspect_ratio || '16:9',
        visualStyleAnchor: project.visual_style_anchor,
        characters: charactersPayload,
        locations: lockedLocationsForPayload,
          customCharacters: customCharacters.trim() || undefined,
          customLocations: customLocations.trim() || undefined,
          activeSeries: activeSeriesPayload,
          geminiExpressiveTags: Boolean(
            project.gemini_expressive_tags || project.vo_provider === 'gemini_tts',
          ),
          preferredVoProvider: project.vo_provider || 'edge_tts',
        },
        (stageLabel) => setGeneratingStage(stageLabel),
      );

      const generated = normalizeProject(rawGenerated);

      const nextVoices = { ...(project.voices || generated.voices) };
      let recurringVaultUpdated = false;
      const updatedRecurringSlots = { ...recurringCast.slots };
      const usedInGeneratedScenes = getActiveCharacterIdsInProject(generated);

      const mergedCharacters = generated.characters.map((genChar) => {
        const prev = currentCharacters.find((c) => c && c.id === genChar.id);
        const keepExistingForSlot =
          preserveExistingCast && isValidExistingCharacter(prev);

        if (keepExistingForSlot && prev) {
          const prevOutfit =
            (prev.outfit_dna || '').trim() ||
            extractOutfitFromCharacterDna(prev.visual_bible || '');
          const keepOutfit = isContinuingSequel
            ? (isSameDaySequel || Boolean(prev.outfit_locked)) && Boolean(prevOutfit)
            : prev.outfit_locked !== false && Boolean(prevOutfit);
          const resolvedVisualBible = keepOutfit
            ? prev.visual_bible.trim() || genChar.visual_bible
            : [
                stripClothingFromCharacterDna(prev.visual_bible),
                genChar.outfit_dna?.trim()
                  ? `Outfit: ${genChar.outfit_dna.trim()}`
                  : '',
              ]
                .filter(Boolean)
                .join('. ') ||
              genChar.visual_bible ||
              prev.visual_bible;
          return {
            ...genChar,
            name: prev.name.trim() || genChar.name,
            role: prev.role.trim() || genChar.role,
            visual_bible: resolvedVisualBible,
            outfit_dna: keepOutfit
              ? prevOutfit
              : genChar.outfit_dna?.trim() || '',
            ...(prev.reference_sheet_url
              ? { reference_sheet_url: prev.reference_sheet_url }
              : {}),
            dna_locked: true,
            // Within the new episode itself, keep outfit locked for scene consistency
            outfit_locked: isContinuingSequel && !isSameDaySequel ? true : prev.outfit_locked !== false,
            ...(prev.voice_locked || prev.vo_provider
              ? {
                  voice_style: prev.voice_style || genChar.voice_style,
                  gemini_voice: prev.gemini_voice || genChar.gemini_voice,
                  vo_provider: prev.vo_provider ?? genChar.vo_provider,
                  voice_stability: prev.voice_stability ?? 0.58,
                  voice_similarity: prev.voice_similarity ?? 0.78,
                  voice_seed: prev.voice_seed,
                  edge_voice: doesEdgeVoiceMatchLanguage(prev.edge_voice, activeLanguage)
                    ? prev.edge_voice
                    : genChar.edge_voice,
                  edge_rate: prev.edge_rate ?? genChar.edge_rate,
                  edge_pitch: prev.edge_pitch ?? genChar.edge_pitch,
                  edge_volume: prev.edge_volume ?? genChar.edge_volume,
                  voice_locked: Boolean(prev.voice_locked),
                }
              : {
                  vo_provider: genChar.vo_provider,
                  voice_stability: 0.58,
                  voice_similarity: 0.78,
                  voice_locked: false,
                }),
          };
        }

        const pinned = !isContinuingSequel
          ? recurringPinnedMap.get(genChar.id)
          : undefined;
        if (pinned) {
          if (pinned.voice_id.trim()) {
            nextVoices[genChar.id] = pinned.voice_id.trim();
          }
          const pinnedFaceDna = stripClothingFromCharacterDna(
            pinned.visual_bible.trim(),
          );
          const genFaceDna = stripClothingFromCharacterDna(
            genChar.visual_bible.trim(),
          );
          const finalFaceVisualBible =
            pinnedFaceDna || genFaceDna || pinned.visual_bible.trim();
          const pinnedOutfit = (pinned.outfit_dna || '').trim();
          const usePinnedOutfit =
            pinned.outfit_locked !== false && pinnedOutfit.length > 0;
          const resolvedOutfit = usePinnedOutfit
            ? pinnedOutfit
            : (genChar.outfit_dna || '').trim() ||
              extractOutfitFromCharacterDna(genChar.visual_bible || '');
          if (!pinned.visual_bible.trim() && genFaceDna) {
            updatedRecurringSlots[genChar.id] = {
              ...pinned,
              visual_bible: genFaceDna,
            };
            recurringVaultUpdated = true;
          }
          return {
            ...genChar,
            name: pinned.name.trim() || genChar.name,
            role: pinned.role.trim() || genChar.role,
            visual_bible: finalFaceVisualBible,
            outfit_dna: resolvedOutfit,
            reference_sheet_url: pinned.reference_sheet_url || genChar.reference_sheet_url,
            voice_style: pinned.voice_style.trim() || genChar.voice_style,
            gemini_voice: pinned.gemini_voice || genChar.gemini_voice,
            vo_provider: pinned.vo_provider ?? genChar.vo_provider,
            dna_locked: true,
            outfit_locked: true,
            voice_locked: true,
            voice_stability: pinned.voice_stability ?? 0.6,
            voice_similarity: pinned.voice_similarity ?? 0.78,
            voice_seed: pinned.voice_seed,
            edge_voice: doesEdgeVoiceMatchLanguage(pinned.edge_voice, activeLanguage)
              ? pinned.edge_voice
              : genChar.edge_voice,
            edge_rate: pinned.edge_rate ?? genChar.edge_rate,
            edge_pitch: pinned.edge_pitch ?? genChar.edge_pitch,
            edge_volume: pinned.edge_volume ?? genChar.edge_volume,
          };
        }

        const isUsedSlotInGenerated =
          genChar.id === 'char_a' ||
          genChar.id === 'char_b' ||
          usedInGeneratedScenes.has(genChar.id);
        const shouldLockChar = Boolean(
          isUsedSlotInGenerated || genChar.visual_bible.trim(),
        );
        if (!prev) {
          return {
            ...genChar,
            dna_locked: shouldLockChar,
            outfit_locked: shouldLockChar,
          };
        }
        return {
          ...genChar,
          dna_locked: shouldLockChar,
          outfit_locked: shouldLockChar,
          ...(prev.voice_locked
            ? {
                voice_style: prev.voice_style,
                gemini_voice: prev.gemini_voice,
                vo_provider: prev.vo_provider,
                voice_stability: prev.voice_stability,
                voice_similarity: prev.voice_similarity,
                voice_seed: prev.voice_seed,
                edge_voice: doesEdgeVoiceMatchLanguage(prev.edge_voice, activeLanguage)
                  ? prev.edge_voice
                  : genChar.edge_voice,
                edge_rate: prev.edge_rate,
                edge_pitch: prev.edge_pitch,
                edge_volume: prev.edge_volume,
                voice_locked: true,
              }
            : {
                vo_provider: prev.vo_provider ?? genChar.vo_provider,
                voice_stability: prev.voice_stability ?? 0.58,
                voice_similarity: prev.voice_similarity ?? 0.78,
                voice_seed: prev.voice_seed,
                voice_locked: false,
              }),
        };
      });

      if (recurringVaultUpdated) {
        updateRecurringConfig({
          ...recurringCast,
          slots: updatedRecurringSlots,
        });
      }

      const generatedLocations = Array.isArray(generated.locations)
        ? generated.locations
        : [];
      const shouldKeepPrevLocations =
        preserveExistingCast && (!isContinuingSequel || isSameDaySequel);
      const mergedLocations = (() => {
        if (generatedLocations.length === 0) {
          return shouldKeepPrevLocations ? currentLocations : [];
        }
        const matchedPrevIds = new Set<string>();
        const mapped = generatedLocations.map((genLoc) => {
          const prev = shouldKeepPrevLocations
            ? currentLocations.find(
                (l) =>
                  l &&
                  l.environment_dna.trim() &&
                  (l.id === genLoc.id ||
                    l.name.trim().toLowerCase() ===
                      genLoc.name.trim().toLowerCase()),
              )
            : preserveExistingCast
              ? currentLocations.find(
                  (l) =>
                    l &&
                    l.id === genLoc.id &&
                    l.dna_locked &&
                    l.environment_dna.trim(),
                )
              : undefined;
          if (prev) {
            matchedPrevIds.add(prev.id);
            const keepWeather =
              isSameDaySequel ||
              (prev.weather_locked !== false && Boolean((prev.weather_dna || '').trim()));
            return {
              ...genLoc,
              name: prev.name,
              environment_dna: prev.environment_dna,
              weather_dna: keepWeather
                ? prev.weather_dna || genLoc.weather_dna || ''
                : genLoc.weather_dna || '',
              weather_locked: true,
              dna_locked: true,
            };
          }
          return {
            ...genLoc,
            weather_dna: genLoc.weather_dna || '',
            weather_locked: true,
            dna_locked: true,
          };
        });
        // Preserve any locked Ep 1 locations not yet included so they stay available across shots
        if (shouldKeepPrevLocations) {
          for (const prevLoc of currentLocations) {
            if (
              prevLoc &&
              prevLoc.environment_dna.trim() &&
              !matchedPrevIds.has(prevLoc.id) &&
              !mapped.some((m) => m.id === prevLoc.id)
            ) {
              mapped.push({
                ...prevLoc,
                weather_dna: prevLoc.weather_dna || '',
                weather_locked: prevLoc.weather_locked !== false,
                dna_locked: true,
              });
            }
          }
        }
        return mapped;
      })();

      const baseNextProject = normalizeProject({
        ...generated,
        story_idea: trimmedIdea,
        active_series: project.active_series,
        story_cta:
          generated.story_cta?.trim() ||
          buildStoryCtaText(
            {
              ...generated,
              story_idea: trimmedIdea,
              active_series: project.active_series,
              delivery_style: project.delivery_style || 'auto',
            },
            false,
          ),
        aspect_ratio: project.aspect_ratio || '16:9',
        narrative_mode: project.narrative_mode || 'auto',
        delivery_style: project.delivery_style || 'auto',
        include_narrator: project.include_narrator !== false,
        custom_characters_hint: customCharacters,
        custom_locations_hint: customLocations,
        target_main_scenes: targetMainScenes,
        target_include_detour: targetIncludeDetour,
        channel_watermark: project.channel_watermark,
        language: activeLanguage,
        vo_provider: project.vo_provider || generated.vo_provider || 'edge_tts',
        gemini_tts_model:
          project.gemini_tts_model || generated.gemini_tts_model || 'gemini-3.8-flash-tts',
        gemini_expressive_tags:
          project.gemini_expressive_tags ?? generated.gemini_expressive_tags ?? false,
        gemini_tts_style:
          generated.gemini_tts_style || project.gemini_tts_style,
        voices: nextVoices,
        elevenlabs_model_id:
          project.elevenlabs_model_id || generated.elevenlabs_model_id,
        voice_speed: project.voice_speed ?? activeLangMeta.defaultSpeed,
        voice_style_exaggeration: project.voice_style_exaggeration ?? 0.15,
        edge_tts_rate: project.edge_tts_rate ?? generated.edge_tts_rate ?? -8,
        edge_tts_pitch: project.edge_tts_pitch ?? generated.edge_tts_pitch ?? 0,
        edge_tts_volume: project.edge_tts_volume ?? generated.edge_tts_volume ?? 0,
        auto_inject_locked_dna: project.auto_inject_locked_dna ?? true,
        auto_inject_locked_location:
          project.auto_inject_locked_location ?? true,
        voice_model_locked: project.voice_model_locked ?? false,
        characters: mergedCharacters,
        locations: mergedLocations,
      });

      const mergedNameDriftPairs: Array<{ from: string; to: string }> = [];
      for (const genCh of generated.characters) {
        const mergedCh = mergedCharacters.find((m) => m.id === genCh.id);
        if (
          mergedCh &&
          genCh.name.trim() &&
          mergedCh.name.trim() &&
          genCh.name.trim().toLowerCase() !== mergedCh.name.trim().toLowerCase()
        ) {
          mergedNameDriftPairs.push({
            from: genCh.name.trim(),
            to: mergedCh.name.trim(),
          });
        }
      }
      const reconciledBaseProject =
        mergedNameDriftPairs.length > 0
          ? replaceCharacterNameInProjectScript(
              baseNextProject,
              mergedNameDriftPairs,
            ).project
          : baseNextProject;

      const computedEpisodeRecap = reconciledBaseProject.active_series
        ? buildEpisodeRecapFromProject(
            reconciledBaseProject,
            reconciledBaseProject.active_series.current_episode,
          )
        : null;
      const nextProject: StoryProject =
        reconciledBaseProject.active_series && computedEpisodeRecap
          ? {
              ...reconciledBaseProject,
              active_series: {
                ...reconciledBaseProject.active_series,
                episode_recaps: {
                  ...(reconciledBaseProject.active_series.episode_recaps || {}),
                  [reconciledBaseProject.active_series.current_episode]:
                    computedEpisodeRecap,
                },
              },
            }
          : reconciledBaseProject;

      const actualMainCount = nextProject.scenes.filter(
        (s) => s.track === 'main_spine',
      ).length;
      const countSummary =
        actualMainCount !== targetMainScenes
          ? `${nextProject.scenes.length} adegan (${actualMainCount} utama mengikuti alur dari perkiraan ${targetMainScenes})`
          : `${nextProject.scenes.length} adegan`;

      setRenameOriginals({});
      onChangeProject(nextProject);
      setActiveTab('script');
      onNotify(
        `Cerita "${nextProject.project_title}" selesai dibuat (${countSummary}${
          isContinuingSequel
            ? ', tokoh & alur tersambung dari episode sebelumnya'
            : useRecurringCast
              ? `, ${recurringPinnedMap.size} Karakter Tetap terpasang`
              : ''
        }).`,
        'success',
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal membuat struktur cerita.';
      setGenerateError(msg);
      onNotify(msg, 'error');
    } finally {
      setGenerating(false);
      setGeneratingStage('');
    }
  };

  const handleBuildSeriesFromIdea = async () => {
    const idea = (project.story_idea || '').trim();
    if (idea.length < 10) {
      onNotify('Tulis ide cerita dulu (minimal 10 karakter).', 'error');
      return;
    }
    setBuildingSeries(true);
    try {
      const res = await buildSeriesFromIdeaWithGemini({
        idea,
        episodeCount: ideaEpisodeCount,
        language: activeLanguage,
      });
      const series = res.series;
      onChangeProject({
        ...project,
        active_series: {
          series_id: `custom_${Date.now()}`,
          series_title: series.title,
          series_premise: series.premise,
          total_episodes: series.episodes.length,
          current_episode: 1,
          episodes: series.episodes,
        },
      });
      onNotify(
        `Seri "${series.title}" siap dengan ${series.episodes.length} episode. Mulai dari Episode 1 lewat "Buat Cerita dari Ide".`,
        'success',
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal menyusun rangkaian sekuel.', 'error');
    } finally {
      setBuildingSeries(false);
    }
  };

  const hookWordCount = project.hook_tts.text.trim().split(/\s+/).filter(Boolean).length;
  const hookTooLong = hookWordCount > 8;

  const handleShortenHook = async () => {
    if (project.scenes.length === 0) return;
    setRefiningHooks(true);
    try {
      const summary = project.scenes
        .map((s) => `${s.badge}: ${s.lines.map((l) => l.text).join(' ')}`)
        .join('\n');
      const res = await refineHooksWithGemini({
        projectTitle: project.project_title,
        currentHook: project.hook_tts.text,
        scenesSummary: summary.slice(0, 2000),
        language: activeLanguage,
        narrativeMode: project.narrative_mode || 'auto',
        deliveryStyle: project.delivery_style || 'auto',
        includeNarrator: project.include_narrator !== false,
      });
      const best = (res.hooks || []).find((h) => h.text.trim().split(/\s+/).length <= 8);
      if (!best) {
        onNotify('Belum ada hook yang cukup pendek. Coba lagi.', 'error');
        return;
      }
      onChangeProject({
        ...project,
        hook_tts: {
          ...project.hook_tts,
          text: best.text.trim(),
          audio_url: undefined,
          duration_sec: undefined,
          rendered_voice: undefined,
        },
      });
      onNotify('Hook dipersingkat. Render ulang suara hook.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Gagal mempersingkat hook.', 'error');
    } finally {
      setRefiningHooks(false);
    }
  };

  const handleRefineHooks = async () => {
    if (project.scenes.length === 0) return;
    setRefiningHooks(true);
    try {
      const summary = project.scenes
        .map((s) => `${s.badge}: ${s.lines.map((l) => l.text).join(' ')}`)
        .join('\n');
      const res = await refineHooksWithGemini({
        projectTitle: project.project_title,
        currentHook: project.hook_tts.text,
        scenesSummary: summary.slice(0, 2000),
        language: activeLanguage,
        narrativeMode: project.narrative_mode || 'auto',
        deliveryStyle: project.delivery_style || 'auto',
        includeNarrator: project.include_narrator !== false,
      });
      setHookSuggestions(res.hooks || []);
      onNotify('3 variasi Hook TTS berhasil disusun Gemini.', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal membuat variasi Hook TTS.',
        'error',
      );
    } finally {
      setRefiningHooks(false);
    }
  };

  const handleAuditSync = async () => {
    if (project.scenes.length === 0) return;
    setAuditing(true);
    try {
      const result = await auditSyncWithGemini(project);
      setAuditResult(result);
      onNotify('Audit keselarasan VO & prompt gambar selesai.', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal memeriksa keselarasan adegan.',
        'error',
      );
    } finally {
      setAuditing(false);
    }
  };

  const handleSeparateNarratorLines = async () => {
    if (project.scenes.length === 0) return;
    setSeparatingNarrator(true);
    try {
      const res = await separateNarratorLinesWithGemini(project);
      const speakerMap = new Map(
        (res.lines || []).map((item) => [item.line_id, item.speaker]),
      );

      let changedLinesCount = 0;
      let movedToNarratorCount = 0;
      const hookChanged =
        Boolean(project.hook_tts.text.trim()) &&
        res.hook_speaker &&
        res.hook_speaker !== project.hook_tts.speaker;

      const nextScenes = project.scenes.map((scene) => {
        const lineSpeakerAfter = new Map<string, SpeakerId>();
        const nextLines = scene.lines.map((line) => {
          const nextSpeaker = speakerMap.get(line.line_id);
          if (!nextSpeaker || nextSpeaker === line.speaker) {
            lineSpeakerAfter.set(line.line_id, line.speaker);
            return line;
          }
          changedLinesCount += 1;
          if (nextSpeaker === 'narrator') movedToNarratorCount += 1;
          lineSpeakerAfter.set(line.line_id, nextSpeaker);
          return {
            ...line,
            speaker: nextSpeaker,
            audio_url: undefined,
            duration_sec: undefined,
            rendered_voice: undefined,
            audio_locked: false,
          };
        });
        const nextLineCharSet = new Set(
          nextLines
            .map((l) => l.speaker)
            .filter((sp): sp is CharacterSlotId => sp !== 'narrator'),
        );
        const firstCharSpeaker = nextLines.find((l) => l.speaker !== 'narrator')
          ?.speaker as CharacterSlotId | undefined;
        const nextCastIds =
          scene.cast_ids || nextLineCharSet.size > 0
            ? Array.from(
                new Set<CharacterSlotId>([
                  ...(scene.cast_ids || []),
                  ...Array.from(nextLineCharSet),
                ]),
              )
            : scene.cast_ids;
        const nextExtraImages = scene.extra_images?.map((ex) => {
          if (!ex.line_id) return ex;
          const mappedSp = lineSpeakerAfter.get(ex.line_id);
          if (mappedSp && mappedSp !== 'narrator' && mappedSp !== ex.speaker) {
            return { ...ex, speaker: mappedSp as CharacterSlotId };
          }
          return ex;
        });
        return {
          ...scene,
          lines: nextLines,
          ...(nextCastIds ? { cast_ids: nextCastIds } : {}),
          ...(nextExtraImages ? { extra_images: nextExtraImages } : {}),
          primary_speaker: firstCharSpeaker || scene.primary_speaker,
        };
      });

      if (changedLinesCount === 0 && !hookChanged) {
        onNotify(
          'Semua baris narasi dan dialog tokoh di naskah ini sudah terpisah rapi.',
          'success',
        );
        return;
      }

      onChangeProject({
        ...project,
        hook_tts: hookChanged
          ? {
              ...project.hook_tts,
              speaker: res.hook_speaker,
              audio_url: undefined,
              duration_sec: undefined,
              rendered_voice: undefined,
            }
          : project.hook_tts,
        scenes: nextScenes,
      });

      const isWithoutNarrator = project.include_narrator === false;
      onNotify(
        isWithoutNarrator
          ? `${changedLinesCount} baris${hookChanged ? ' + Hook Pembuka' : ''} dipastikan memakai suara tokoh (Tanpa Narator).`
          : movedToNarratorCount > 0 || hookChanged
            ? `${movedToNarratorCount} baris narasi${hookChanged ? ' + Hook Pembuka' : ''} dipindahkan ke suara Narator (terpisah dari karakter).`
            : `${changedLinesCount} baris dialog diperbarui pembicaranya.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal memisahkan narasi ke Narator.',
        'error',
      );
    } finally {
      setSeparatingNarrator(false);
    }
  };

  const handleSyncCharacterScript = async () => {
    if (project.scenes.length === 0) return;
    setSyncingCharScript(true);
    try {
      const res = await syncCharacterScriptWithGemini(project);
      const sceneMap = new Map(
        (res.scenes || []).map((s) => [s.scene_id, s]),
      );

      let changedLinesCount = 0;
      let changedBadgesCount = 0;
      const nextTitle = res.project_title?.trim() || project.project_title;
      const titleChanged = nextTitle !== project.project_title;
      const nextCta =
        typeof res.story_cta === 'string' && res.story_cta.trim()
          ? res.story_cta.trim()
          : project.story_cta;
      const nextHookText = res.hook_tts_text?.trim() || project.hook_tts.text;
      const nextHookSpeaker = res.hook_tts_speaker || project.hook_tts.speaker;
      const hookChanged =
        nextHookText !== project.hook_tts.text ||
        nextHookSpeaker !== project.hook_tts.speaker;

      const nextScenes = project.scenes.map((scene) => {
        const syncedScene = sceneMap.get(scene.scene_id);
        if (!syncedScene) return scene;
        const nextBadge = syncedScene.badge?.trim() || scene.badge;
        if (nextBadge !== scene.badge) {
          changedBadgesCount += 1;
        }
        const lineMap = new Map(
          (syncedScene.lines || []).map((l) => [l.line_id, l]),
        );
        const lineSpeakerAfter = new Map<string, SpeakerId>();
        const nextLines = scene.lines.map((line) => {
          const syncedLine = lineMap.get(line.line_id);
          if (!syncedLine) {
            lineSpeakerAfter.set(line.line_id, line.speaker);
            return line;
          }
          const nextSpeaker = syncedLine.speaker || line.speaker;
          const nextText = syncedLine.text?.trim() || line.text;
          lineSpeakerAfter.set(line.line_id, nextSpeaker);
          if (nextSpeaker === line.speaker && nextText === line.text) {
            return line;
          }
          changedLinesCount += 1;
          return {
            ...line,
            speaker: nextSpeaker,
            text: nextText,
            audio_url: undefined,
            duration_sec: undefined,
            rendered_voice: undefined,
            audio_locked: false,
          };
        });
        const nextLineCharSet = new Set(
          nextLines
            .map((l) => l.speaker)
            .filter((sp): sp is CharacterSlotId => sp !== 'narrator'),
        );
        const firstCharSpeaker = nextLines.find((l) => l.speaker !== 'narrator')
          ?.speaker as CharacterSlotId | undefined;
        const nextCastIds =
          scene.cast_ids || nextLineCharSet.size > 0
            ? Array.from(
                new Set<CharacterSlotId>([
                  ...(scene.cast_ids || []),
                  ...Array.from(nextLineCharSet),
                ]),
              )
            : scene.cast_ids;
        const nextExtraImages = scene.extra_images?.map((ex) => {
          if (!ex.line_id) return ex;
          const mappedSp = lineSpeakerAfter.get(ex.line_id);
          if (mappedSp && mappedSp !== 'narrator' && mappedSp !== ex.speaker) {
            return { ...ex, speaker: mappedSp as CharacterSlotId };
          }
          return ex;
        });
        return {
          ...scene,
          badge: nextBadge,
          lines: nextLines,
          ...(nextCastIds ? { cast_ids: nextCastIds } : {}),
          ...(nextExtraImages ? { extra_images: nextExtraImages } : {}),
          primary_speaker: firstCharSpeaker || scene.primary_speaker,
        };
      });

      if (
        changedLinesCount === 0 &&
        changedBadgesCount === 0 &&
        !hookChanged &&
        !titleChanged
      ) {
        onNotify(
          'Semua nama tokoh, judul adegan, dan pembicara di naskah sudah selaras.',
          'success',
        );
        return;
      }

      onChangeProject({
        ...project,
        project_title: nextTitle,
        story_cta: nextCta,
        hook_tts: hookChanged
          ? {
              ...project.hook_tts,
              speaker: nextHookSpeaker,
              text: nextHookText,
              audio_url: undefined,
              duration_sec: undefined,
              rendered_voice: undefined,
            }
          : project.hook_tts,
        scenes: nextScenes,
      });

      const details = [
        changedLinesCount > 0 ? `${changedLinesCount} baris VO` : '',
        changedBadgesCount > 0 ? `${changedBadgesCount} judul adegan` : '',
        hookChanged ? 'Hook Pembuka' : '',
        titleChanged ? 'Judul Proyek' : '',
      ]
        .filter(Boolean)
        .join(', ');

      onNotify(
        `Berhasil menyelaraskan ${details}. ${res.summary || ''}`.trim(),
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal menyelaraskan karakter dan naskah.',
        'error',
      );
    } finally {
      setSyncingCharScript(false);
    }
  };

  const applySuggestedPrompt = (
    sceneId: string,
    promptText: string,
    shotCaptions?: Array<{ shot_index: number; caption: string }>,
    suggestedCastIds?: CharacterSlotId[],
  ) => {
    const validSlots = new Set<CharacterSlotId>(ALL_CHARACTER_SLOT_IDS);
    const cleanCast = Array.isArray(suggestedCastIds)
      ? suggestedCastIds.filter((id): id is CharacterSlotId => validSlots.has(id))
      : [];
    const captionMap = new Map(
      (shotCaptions || []).map((sc) => [sc.shot_index, sc.caption]),
    );
    onChangeProject({
      ...project,
      scenes: project.scenes.map((scene) => {
        if (scene.scene_id !== sceneId) return scene;
        const nextExtras =
          Array.isArray(scene.extra_images) && scene.extra_images.length > 0 && captionMap.size > 0
            ? scene.extra_images.map((ex, idx) => {
                const nextCap = captionMap.get(idx + 1);
                return nextCap ? { ...ex, caption: nextCap } : ex;
              })
            : scene.extra_images;
        const nextCast =
          cleanCast.length > 0
            ? Array.from(new Set([...(scene.cast_ids || []), ...cleanCast]))
            : scene.cast_ids;
        return {
          ...scene,
          image_prompt: promptText,
          ...(nextCast ? { cast_ids: nextCast } : {}),
          ...(nextExtras ? { extra_images: nextExtras } : {}),
        };
      }),
    });
    if (auditResult) {
      setAuditResult({
        ...auditResult,
        items: auditResult.items.map((item) =>
          item.scene_id === sceneId
            ? { ...item, status: 'aligned', issue: 'Prompt sudah diperbarui.' }
            : item,
        ),
      });
    }
    onNotify(`Prompt gambar untuk ${sceneId} telah diperbarui.`, 'success');
  };

  const applyAllSuggestedPrompts = () => {
    if (!auditResult) return;
    const validSlots = new Set<CharacterSlotId>(ALL_CHARACTER_SLOT_IDS);
    const revisionMap = new Map(
      auditResult.items
        .filter((item) => item.status === 'needs_revision' && item.suggested_image_prompt)
        .map((item) => [item.scene_id, item]),
    );
    if (revisionMap.size === 0) return;
    onChangeProject({
      ...project,
      scenes: project.scenes.map((scene) => {
        const rev = revisionMap.get(scene.scene_id);
        if (!rev) return scene;
        const cleanCast = Array.isArray(rev.suggested_cast_ids)
          ? rev.suggested_cast_ids.filter((id): id is CharacterSlotId => validSlots.has(id))
          : [];
        const nextCast =
          cleanCast.length > 0
            ? Array.from(new Set([...(scene.cast_ids || []), ...cleanCast]))
            : scene.cast_ids;
        const captionMap = new Map(
          (rev.suggested_shot_captions || []).map((sc) => [sc.shot_index, sc.caption]),
        );
        const nextExtras =
          Array.isArray(scene.extra_images) && scene.extra_images.length > 0 && captionMap.size > 0
            ? scene.extra_images.map((ex, idx) => {
                const nextCap = captionMap.get(idx + 1);
                return nextCap ? { ...ex, caption: nextCap } : ex;
              })
            : scene.extra_images;
        return {
          ...scene,
          image_prompt: rev.suggested_image_prompt,
          ...(nextCast ? { cast_ids: nextCast } : {}),
          ...(nextExtras ? { extra_images: nextExtras } : {}),
        };
      }),
    });
    setAuditResult({
      ...auditResult,
      items: auditResult.items.map((item) =>
        revisionMap.has(item.scene_id)
          ? { ...item, status: 'aligned', issue: 'Prompt sudah diperbarui.' }
          : item,
      ),
    });
    onNotify(`${revisionMap.size} adegan berhasil diselaraskan dengan VO.`, 'success');
  };

  const updateCharacter = (
    id: CharacterSlotId,
    field: 'name' | 'role' | 'visual_bible' | 'outfit_dna' | 'voice_style',
    value: string,
  ) => {
    onChangeProject({
      ...project,
      characters: project.characters.map((c) =>
        c.id === id ? { ...c, [field]: value } : c,
      ),
    });
  };

  const toggleCharacterDnaLock = (id: CharacterSlotId) => {
    const target = project.characters.find((c) => c.id === id);
    const nextLocked = !target?.dna_locked;
    onChangeProject({
      ...project,
      characters: project.characters.map((c) =>
        c.id === id
          ? {
              ...c,
              dna_locked: nextLocked,
              outfit_locked: nextLocked ? c.outfit_locked ?? true : c.outfit_locked,
            }
          : c,
      ),
    });
    onNotify(
      nextLocked
        ? `DNA karakter ${target?.name || id} dikunci.`
        : `Kunci DNA karakter ${target?.name || id} dibuka.`,
      'success',
    );
  };

  const toggleCharacterOutfitLock = (id: CharacterSlotId) => {
    const target = project.characters.find((c) => c.id === id);
    const nextOutfitLocked = target?.outfit_locked === false;
    onChangeProject({
      ...project,
      characters: project.characters.map((c) =>
        c.id === id
          ? {
              ...c,
              outfit_locked: nextOutfitLocked,
              ...(nextOutfitLocked ? { dna_locked: true } : {}),
            }
          : c,
      ),
    });
    onNotify(
      nextOutfitLocked
        ? `Pakaian lengkap (atasan, celana/rok, sepatu/sandal & aksesoris) ${target?.name || id} dikunci.`
        : `Kunci pakaian ${target?.name || id} dibuka (bisa berganti pakaian mengikuti adegan).`,
      'success',
    );
  };

  const setAllDnaLock = (locked: boolean) => {
    onChangeProject({
      ...project,
      characters: project.characters.map((c) => ({
        ...c,
        dna_locked: locked,
        outfit_locked: locked,
      })),
    });
    onNotify(
      locked
        ? 'Seluruh DNA karakter & pakaian lengkap (atasan, celana/rok, sepatu/sandal, aksesoris) dikunci.'
        : 'Kunci DNA & pakaian seluruh karakter dibuka.',
      'success',
    );
  };

  const handleAddMainCharacter = () => {
    const existingIds = new Set(project.characters.map((c) => c.id));
    const nextSlot = ALL_CHARACTER_SLOT_IDS.find((id) => !existingIds.has(id));
    if (!nextSlot) {
      onNotify('Batas maksimal 8 karakter utama (CHAR_A – CHAR_H) sudah tercapai.', 'error');
      return;
    }
    const newChar = createDefaultCharacterSlot(nextSlot, project.language || 'id');
    onChangeProject({
      ...project,
      characters: [...project.characters, newChar],
    });
    onNotify(
      `Karakter utama baru (${nextSlot.toUpperCase()}) ditambahkan. Siap dipakai di naskah, visual, posisi frame & VO.`,
      'success',
    );
  };

  const handleRemoveMainCharacter = (charId: CharacterSlotId) => {
    if (
      charId === 'char_a' ||
      charId === 'char_b' ||
      charId === 'char_c' ||
      charId === 'char_d'
    ) {
      onNotify('Slot dasar CHAR_A – CHAR_D tidak dapat dihapus.', 'error');
      return;
    }
    const target = project.characters.find((c) => c.id === charId);
    const remainingChars = project.characters.filter((c) => c.id !== charId);
    onChangeProject({
      ...project,
      characters: remainingChars,
      hook_tts:
        project.hook_tts.speaker === charId
          ? {
              ...project.hook_tts,
              speaker: project.include_narrator !== false ? 'narrator' : 'char_a',
            }
          : project.hook_tts,
      scenes: project.scenes.map((scene) => {
        const nextPositions = scene.character_positions
          ? { ...scene.character_positions }
          : undefined;
        if (nextPositions) delete nextPositions[charId];
        return {
          ...scene,
          primary_speaker:
            scene.primary_speaker === charId ? 'char_a' : scene.primary_speaker,
          cast_ids: scene.cast_ids?.filter((id) => id !== charId),
          character_positions: nextPositions,
          lines: scene.lines.map((line) =>
            line.speaker === charId ? { ...line, speaker: 'char_a' } : line,
          ),
          extra_images: scene.extra_images?.map((ex) =>
            ex.speaker === charId ? { ...ex, speaker: 'char_a' } : ex,
          ),
        };
      }),
    });
    onNotify(
      `Karakter tambahan "${target?.name || charId.toUpperCase()}" dihapus dari proyek.`,
      'success',
    );
  };

  const toggleLocationDnaLock = (locId: string) => {
    const target = locations.find((l) => l.id === locId);
    const nextLocked = !target?.dna_locked;
    onChangeProject({
      ...project,
      locations: locations.map((l) =>
        l.id === locId ? { ...l, dna_locked: nextLocked } : l,
      ),
    });
    onNotify(
      nextLocked
        ? `DNA latar, perabot & benda kecil "${target?.name || locId}" dikunci.`
        : `Kunci DNA latar "${target?.name || locId}" dibuka.`,
      'success',
    );
  };

  const toggleLocationWeatherLock = (locId: string) => {
    const target = locations.find((l) => l.id === locId);
    const nextWeatherLocked = target?.weather_locked === false;
    onChangeProject({
      ...project,
      locations: locations.map((l) =>
        l.id === locId
          ? {
              ...l,
              weather_locked: nextWeatherLocked,
              ...(nextWeatherLocked ? { dna_locked: true } : {}),
            }
          : l,
      ),
    });
    onNotify(
      nextWeatherLocked
        ? `Cuaca & suasana waktu untuk "${target?.name || locId}" dikunci.`
        : `Kunci cuaca untuk "${target?.name || locId}" dibuka.`,
      'success',
    );
  };

  const setAllLocationsLock = (locked: boolean) => {
    onChangeProject({
      ...project,
      auto_inject_locked_location: locked
        ? true
        : project.auto_inject_locked_location,
      locations: locations.map((l) => ({
        ...l,
        dna_locked: locked,
        weather_locked: locked,
      })),
    });
    onNotify(
      locked
        ? `Seluruh ${locations.length} DNA latar, isi ruangan & cuaca dikunci.`
        : 'Kunci DNA seluruh latar & cuaca dibuka.',
      'success',
    );
  };

  const updateLocation = (
    locId: string,
    field: 'name' | 'environment_dna' | 'weather_dna',
    value: string,
  ) => {
    onChangeProject({
      ...project,
      locations: locations.map((l) =>
        l.id === locId ? { ...l, [field]: value } : l,
      ),
    });
  };

  const addLocation = () => {
    const nextNum = locations.length + 1;
    const newId = `loc_${Date.now().toString().slice(-4)}_${nextNum}`;
    onChangeProject({
      ...project,
      locations: [
        ...locations,
        {
          id: newId,
          name: `Lokasi ${nextNum}`,
          environment_dna: '',
          weather_dna: '',
          weather_locked: true,
          dna_locked: true,
        },
      ],
    });
    onNotify('Lokasi baru ditambahkan dengan kunci latar & cuaca aktif.', 'success');
  };

  const removeLocation = (locId: string) => {
    const remaining = locations.filter((l) => l.id !== locId);
    const fallbackId = remaining[0]?.id;
    onChangeProject({
      ...project,
      locations: remaining,
      scenes: project.scenes.map((s) =>
        s.location_id === locId ? { ...s, location_id: fallbackId } : s,
      ),
    });
    onNotify('Lokasi dihapus.', 'success');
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
        (s) => s.location_id === locId,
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
        `Prompt DNA detail ruangan, perabot & cuaca "${targetLoc.name}" berhasil di-regenerate.`,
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

  const captureRenameBaseline = (key: string, currentValue: string) => {
    setRenameOriginals((prev) =>
      prev[key] !== undefined ? prev : { ...prev, [key]: currentValue },
    );
  };

  const applyNameReplaceInScript = (
    key: string,
    oldRaw: string,
    newRaw: string,
  ) => {
    const oldName = oldRaw.trim();
    const newName = newRaw.trim();
    if (!oldName || !newName || oldName === newName) return;

    const candidates = Array.from(
      new Set(
        [
          oldName,
          oldName.replace(/\s*\([^)]*\)\s*/g, '').trim(),
        ].filter((v) => v.length >= 2),
      ),
    ).sort((a, b) => b.length - a.length);

    const newClean = newName.replace(/\s*\([^)]*\)\s*/g, '').trim() || newName;

    let replacementCount = 0;
    const replaceInText = (text: string): string => {
      let out = text;
      for (const candidate of candidates) {
        const escaped = candidate.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const regex = new RegExp(escaped, 'gi');
        const matches = out.match(regex);
        if (matches && matches.length > 0) {
          replacementCount += matches.length;
          out = out.replace(regex, newClean);
        }
      }
      return out;
    };

    const nextActiveSeries: ActiveStorySeries | undefined = project.active_series
      ? {
          ...project.active_series,
          series_title: replaceInText(project.active_series.series_title),
          series_premise: replaceInText(project.active_series.series_premise),
          episodes: project.active_series.episodes.map((ep) => ({
            ...ep,
            episode_title: replaceInText(ep.episode_title),
            summary: replaceInText(ep.summary),
            ...(ep.cliffhanger_hook
              ? { cliffhanger_hook: replaceInText(ep.cliffhanger_hook) }
              : {}),
          })),
        }
      : undefined;

    const updatedScenes = project.scenes.map((scene) => ({
      ...scene,
      badge: replaceInText(scene.badge),
      lines: scene.lines.map((line) => ({
        ...line,
        text: replaceInText(line.text),
      })),
      interactive_choice: scene.interactive_choice.enabled
        ? {
            ...scene.interactive_choice,
            prompt_question: replaceInText(
              scene.interactive_choice.prompt_question,
            ),
            options: scene.interactive_choice.options.map((opt) => ({
              ...opt,
              label: replaceInText(opt.label),
            })),
          }
        : scene.interactive_choice,
    }));

    const prelimRenamed: StoryProject = {
      ...project,
      project_title: replaceInText(project.project_title),
      story_idea: project.story_idea
        ? replaceInText(project.story_idea)
        : project.story_idea,
      story_cta: project.story_cta
        ? replaceInText(project.story_cta)
        : project.story_cta,
      custom_characters_hint: project.custom_characters_hint
        ? replaceInText(project.custom_characters_hint)
        : project.custom_characters_hint,
      custom_locations_hint: project.custom_locations_hint
        ? replaceInText(project.custom_locations_hint)
        : project.custom_locations_hint,
      active_series: nextActiveSeries,
      hook_tts: {
        ...project.hook_tts,
        text: replaceInText(project.hook_tts.text),
      },
      scenes: updatedScenes,
    };

    const syncedRecap =
      prelimRenamed.active_series && updatedScenes.length > 0
        ? buildEpisodeRecapFromProject(
            prelimRenamed,
            prelimRenamed.active_series.current_episode,
          )
        : null;
    const nextProject: StoryProject =
      prelimRenamed.active_series && syncedRecap
        ? {
            ...prelimRenamed,
            active_series: {
              ...prelimRenamed.active_series,
              episode_recaps: {
                ...(prelimRenamed.active_series.episode_recaps || {}),
                [prelimRenamed.active_series.current_episode]: syncedRecap,
              },
            },
          }
        : prelimRenamed;

    onChangeProject(nextProject);
    setRenameOriginals((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    onNotify(
      replacementCount > 0
        ? `Mengganti "${oldName}" menjadi "${newClean}" pada ${replacementCount} bagian naskah.`
        : `Nama "${newClean}" disimpan.`,
      'success',
    );
  };

  const updateSceneLine = (
    sceneId: string,
    lineId: string,
    field: 'text' | 'speaker',
    value: string,
  ) => {
    onChangeProject({
      ...project,
      scenes: project.scenes.map((scene) => {
        if (scene.scene_id !== sceneId) return scene;
        const nextLines = scene.lines.map((line) =>
          line.line_id === lineId
            ? field === 'speaker'
              ? {
                  ...line,
                  speaker: value as SpeakerId,
                  audio_url: undefined,
                  duration_sec: undefined,
                  audio_locked: false,
                  rendered_voice: undefined,
                }
              : { ...line, text: value }
            : line,
        );
        if (field !== 'speaker') {
          return { ...scene, lines: nextLines };
        }
        const nextSpeaker = value as SpeakerId;
        const nextCastIds =
          nextSpeaker !== 'narrator'
            ? Array.from(
                new Set<CharacterSlotId>([
                  ...(scene.cast_ids || []),
                  nextSpeaker as CharacterSlotId,
                ]),
              )
            : scene.cast_ids;
        const nextExtraImages =
          nextSpeaker !== 'narrator' && scene.extra_images
            ? scene.extra_images.map((ex) =>
                ex.line_id === lineId
                  ? { ...ex, speaker: nextSpeaker as CharacterSlotId }
                  : ex,
              )
            : scene.extra_images;
        const firstCharSpeaker = nextLines.find((l) => l.speaker !== 'narrator')
          ?.speaker as CharacterSlotId | undefined;
        return {
          ...scene,
          lines: nextLines,
          ...(nextCastIds ? { cast_ids: nextCastIds } : {}),
          ...(nextExtraImages ? { extra_images: nextExtraImages } : {}),
          ...(firstCharSpeaker ? { primary_speaker: firstCharSpeaker } : {}),
        };
      }),
    });
  };

  const updateSceneSfx = (
    sceneId: string,
    updates: { sfx_id?: string; sfx_timing?: SfxTiming; sfx_volume?: number },
  ) => {
    onChangeProject({
      ...project,
      scenes: project.scenes.map((scene) => {
        if (scene.scene_id !== sceneId) return scene;
        const nextId =
          updates.sfx_id !== undefined ? updates.sfx_id : scene.sfx_id;
        if (!nextId) {
          return {
            ...scene,
            sfx_id: undefined,
            sfx_timing: undefined,
            sfx_volume: undefined,
          };
        }
        const preset = getSfxPreset(nextId);
        return {
          ...scene,
          sfx_id: nextId,
          sfx_timing:
            updates.sfx_timing ?? scene.sfx_timing ?? preset?.defaultTiming ?? 'start',
          sfx_volume:
            updates.sfx_volume ?? scene.sfx_volume ?? preset?.defaultVolume ?? 0.34,
        };
      }),
    });
  };

  const addLineToScene = (scene: StoryScene) => {
    const newId = `l_${Date.now().toString().slice(-4)}`;
    const namedCharIds = project.characters
      .filter((c) => c.name.trim() && !/^tokoh\s+[a-h]$/i.test(c.name.trim()))
      .map((c) => c.id);
    const activePool: CharacterSlotId[] =
      scene.cast_ids && scene.cast_ids.length > 0
        ? scene.cast_ids
        : namedCharIds.length > 0
          ? namedCharIds
          : ['char_a', 'char_b'];
    const lastLineSpeaker = scene.lines[scene.lines.length - 1]?.speaker;
    let defaultSpeaker: SpeakerId = activePool[0] || 'char_a';
    if (
      lastLineSpeaker &&
      lastLineSpeaker !== 'narrator' &&
      activePool.length > 1
    ) {
      const idx = activePool.indexOf(lastLineSpeaker as CharacterSlotId);
      if (idx >= 0) {
        defaultSpeaker = activePool[(idx + 1) % activePool.length];
      }
    }
    onChangeProject({
      ...project,
      scenes: project.scenes.map((s) =>
        s.scene_id === scene.scene_id
          ? {
              ...s,
              lines: [
                ...s.lines,
                {
                  line_id: newId,
                  speaker: defaultSpeaker,
                  text: '',
                  audio_file: `assets/audio/${newId}.mp3`,
                },
              ],
            }
          : s,
      ),
    });
  };

  const removeLineFromScene = (sceneId: string, lineId: string) => {
    onChangeProject({
      ...project,
      scenes: project.scenes.map((s) =>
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
    });
  };

  const handleRefreshStoryCta = () => {
    const freshCta = buildStoryCtaText(project, false);
    onChangeProject({
      ...project,
      story_cta: freshCta,
    });
    onNotify('CTA penutup alur diperbarui sesuai mode cerita saat ini.', 'success');
  };

  const handleAppendCtaToLastScene = () => {
    const mainScenes = project.scenes.filter((s) => s.track === 'main_spine');
    const targetScene =
      mainScenes[mainScenes.length - 1] || project.scenes[project.scenes.length - 1];
    if (!targetScene) {
      onNotify('Belum ada adegan untuk disisipkan CTA VO.', 'error');
      return;
    }

    const ctaText = buildStoryCtaText(project, true).trim();
    if (!ctaText) return;

    const lastExistingLine = targetScene.lines[targetScene.lines.length - 1];
    if (
      lastExistingLine &&
      lastExistingLine.text.trim().toLowerCase() === ctaText.toLowerCase()
    ) {
      onNotify('CTA penutup sudah ada di baris VO adegan terakhir.', 'success');
      return;
    }

    const ctaSpeaker: SpeakerId =
      project.include_narrator !== false ? 'narrator' : 'char_a';
    const isEdu = project.delivery_style === 'education';
    const newLineId = `l_cta_${Date.now().toString().slice(-4)}`;

    onChangeProject({
      ...project,
      story_cta: ctaText,
      scenes: project.scenes.map((s) =>
        s.scene_id === targetScene.scene_id
          ? {
              ...s,
              lines: [
                ...s.lines,
                {
                  line_id: newLineId,
                  speaker: ctaSpeaker,
                  text: ctaText,
                  audio_file: `assets/audio/${newLineId}.mp3`,
                  edge_rate: isEdu ? 0 : 4,
                  edge_pitch: isEdu ? 0 : 2,
                  edge_volume: 2,
                  prosody_note: isEdu
                    ? 'sopan hangat mengajak diskusi'
                    : 'santai gaul ajak interaksi',
                },
              ],
            }
          : s,
      ),
    });
    onNotify(
      `CTA penutup ditambahkan ke VO ${targetScene.badge || targetScene.scene_id}. Jangan lupa generate audio baris barunya di tab Suara.`,
      'success',
    );
  };

  const createNeutralMainScene = (
    sceneNum: number,
    existingIds: Set<string>,
  ): StoryScene => {
    const padded = String(sceneNum).padStart(2, '0');
    let sceneId = `scene_${padded}_main`;
    if (existingIds.has(sceneId)) {
      sceneId = `scene_${padded}_main_${Date.now().toString().slice(-3)}`;
    }
    const linePrefix = `l_${padded}_${Date.now().toString().slice(-3)}`;
    const firstLocId = locations[0]?.id;

    return {
      scene_id: sceneId,
      track: 'main_spine',
      image_file: `assets/images/${padded}_main.png`,
      image_prompt: '',
      camera_motion: 'slow_zoom_in',
      badge: `Adegan ${sceneNum}`,
      bgm_mood: '',
      cast_ids: ['char_a'],
      location_id: firstLocId,
      lines: [
        {
          line_id: `${linePrefix}_1`,
          speaker: 'char_a',
          text: '',
          audio_file: `assets/audio/${linePrefix}_1.mp3`,
        },
      ],
      interactive_choice: {
        enabled: false,
        prompt_question: '',
        options: [],
      },
    };
  };

  const addMainScene = () => {
    const existingIds = new Set(project.scenes.map((s) => s.scene_id));
    const newScene = createNeutralMainScene(currentMainCount + 1, existingIds);
    onChangeProject({
      ...project,
      scenes: [...project.scenes, newScene],
    });
    onNotify(`Adegan ${newScene.badge} ditambahkan.`, 'success');
  };

  const handleToggleExistingDetour = (enabled: boolean) => {
    const mainScenes = project.scenes.filter((s) => s.track === 'main_spine');
    if (mainScenes.length === 0) {
      onChangeProject({ ...project, target_include_detour: enabled });
      return;
    }

    if (!enabled) {
      const withoutDetour = project.scenes
        .filter((s) => s.track !== 'detour')
        .map((s) => ({
          ...s,
          interactive_choice: {
            enabled: false,
            prompt_question: '',
            options: [],
          },
        }));
      onChangeProject({
        ...project,
        target_include_detour: false,
        scenes: withoutDetour,
      });
      onNotify('Cabang detour dinonaktifkan.', 'success');
      return;
    }

    if (currentDetourCount > 0) {
      onChangeProject({ ...project, target_include_detour: true });
      return;
    }

    const firstMain = mainScenes[0];
    const secondMainId = mainScenes[1]?.scene_id || firstMain.scene_id;
    const optAId = `${firstMain.scene_id}_opt_a`;
    const optBId = `${firstMain.scene_id}_opt_b`;

    const detourA: StoryScene = {
      scene_id: optAId,
      track: 'detour',
      image_file: 'assets/images/02a_detour.png',
      image_prompt: '',
      camera_motion: 'pan_right',
      badge: 'Cabang A',
      bgm_mood: '',
      cast_ids: firstMain.cast_ids || ['char_a'],
      location_id: firstMain.location_id,
      lines: [
        {
          line_id: `l_det_a_1_${Date.now().toString().slice(-3)}`,
          speaker: 'char_a',
          text: '',
          audio_file: 'assets/audio/l_det_a_1.mp3',
        },
      ],
      interactive_choice: { enabled: false, prompt_question: '', options: [] },
    };

    const detourB: StoryScene = {
      scene_id: optBId,
      track: 'detour',
      image_file: 'assets/images/02b_detour.png',
      image_prompt: '',
      camera_motion: 'pan_left',
      badge: 'Cabang B',
      bgm_mood: '',
      cast_ids: firstMain.cast_ids || ['char_a'],
      location_id: firstMain.location_id,
      lines: [
        {
          line_id: `l_det_b_1_${Date.now().toString().slice(-3)}`,
          speaker: 'char_a',
          text: '',
          audio_file: 'assets/audio/l_det_b_1.mp3',
        },
      ],
      interactive_choice: { enabled: false, prompt_question: '', options: [] },
    };

    const rebuilt: StoryScene[] = [];
    for (const s of project.scenes) {
      if (s.scene_id === firstMain.scene_id) {
        rebuilt.push({
          ...s,
          interactive_choice: {
            enabled: true,
            prompt_question: 'Apa keputusanmu pada momen ini?',
            options: [
              {
                option_id: 'opt_a',
                label: 'Pilihan A',
                detour_scene_id: optAId,
                merges_back_to: secondMainId,
              },
              {
                option_id: 'opt_b',
                label: 'Pilihan B',
                detour_scene_id: optBId,
                merges_back_to: secondMainId,
              },
            ],
          },
        });
        rebuilt.push(detourA, detourB);
      } else {
        rebuilt.push(s);
      }
    }

    onChangeProject({
      ...project,
      target_include_detour: true,
      scenes: rebuilt,
    });
    onNotify('2 cabang detour ditambahkan setelah adegan pertama.', 'success');
  };

  const removeScene = (sceneId: string) => {
    onChangeProject({
      ...project,
      scenes: project.scenes.filter((s) => s.scene_id !== sceneId),
    });
    onNotify(`Adegan ${sceneId} dihapus.`, 'success');
  };

  const hasCustomHints = Boolean(
    customCharacters.trim() || customLocations.trim() || keepLockedCastAndLocations,
  );

  const recordUsedIdeaTitle = (title: string) => {
    const clean = title.trim();
    if (!clean) return;
    setUsedIdeaHistory((prev) => {
      const next = [clean, ...prev.filter((t) => t !== clean)].slice(0, 40);
      saveUsedIdeaHistory(next);
      return next;
    });
  };

  const handleFetchIdeas = async (
    targetCategory: StoryIdeaCategory = ideaCategory,
    excludeCurrentDisplayed = true,
    overrideIncludeRecurring?: boolean,
    overrideDeliveryStyle?: StoryDeliveryStyle,
    overrideSeriesMode?: StoryIdeaSeriesMode,
    overrideEpisodeCount?: number,
  ) => {
    const requestSeq = ++ideaRequestSeqRef.current;
    setGeneratingIdeas(true);
    setIdeaProgressLabel('Menghubungkan ke Gemini AI...');
    setIdeaError(null);

    const currentTitles = excludeCurrentDisplayed
      ? ideaSuggestions.map((i) => i.title.trim()).filter(Boolean)
      : [];
    const nextSeenSession = Array.from(
      new Set([...seenSessionTitles, ...currentTitles]),
    ).slice(-25);
    if (excludeCurrentDisplayed && currentTitles.length > 0) {
      setSeenSessionTitles(nextSeenSession);
    }

    const excludeTitles = Array.from(
      new Set([
        ...usedIdeaHistory,
        ...nextSeenSession,
        ...(project.project_title ? [project.project_title] : []),
      ]),
    ).slice(0, 25);

    const shouldUseRecurring =
      overrideIncludeRecurring !== undefined
        ? overrideIncludeRecurring
        : includeRecurringInIdeas;
    const activeIdeaDeliveryStyle = overrideDeliveryStyle ?? ideaDeliveryStyle;
    const activeSeriesMode = overrideSeriesMode ?? ideaSeriesMode;
    const activeEpisodeCount = overrideEpisodeCount ?? ideaEpisodeCount;

    const recurringCastSummary =
      shouldUseRecurring && pinnedRecurringSlots.length > 0
        ? pinnedRecurringSlots
            .map((s) => `${s.name || s.id.toUpperCase()} (${s.role || 'Tokoh'})`)
            .join(', ')
        : '';

    try {
      const res = await generateStoryIdeasWithGemini(
        {
          category: targetCategory,
          language: activeLanguage,
          narrativeMode: project.narrative_mode || 'auto',
          deliveryStyle: activeIdeaDeliveryStyle,
          seriesMode: activeSeriesMode,
          episodeCount: activeSeriesMode === 'sequel' ? activeEpisodeCount : undefined,
          customKeyword: ideaKeyword.trim() || undefined,
          excludeTitles,
          recurringCastSummary: recurringCastSummary || undefined,
        },
        (stageLabel) => {
          if (ideaRequestSeqRef.current === requestSeq) {
            setIdeaProgressLabel(stageLabel);
          }
        },
      );
      if (ideaRequestSeqRef.current !== requestSeq) return;
      setIdeaSuggestions(res.ideas || []);
    } catch (err) {
      if (ideaRequestSeqRef.current !== requestSeq) return;
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal membuat inspirasi ide cerita.';
      setIdeaError(msg);
      onNotify(msg, 'error');
    } finally {
      if (ideaRequestSeqRef.current === requestSeq) {
        setGeneratingIdeas(false);
      }
    }
  };

  const openIdeaGeneratorModal = () => {
    const syncStyle = project.delivery_style || 'auto';
    setIdeaDeliveryStyle(syncStyle);
    setIdeaModalOpen(true);
  };

  const handlePickIdea = (item: StoryIdeaSuggestion, episodeNumber = 1) => {
    recordUsedIdeaTitle(item.title);
    const chosenDeliveryStyle: StoryDeliveryStyle =
      ideaDeliveryStyle !== 'auto'
        ? ideaDeliveryStyle
        : item.suggested_delivery_style === 'story' ||
            item.suggested_delivery_style === 'education'
          ? item.suggested_delivery_style
          : project.delivery_style || 'auto';

    if (item.episodes && item.episodes.length > 0) {
      const targetEpObj =
        item.episodes.find((e) => e.episode_number === episodeNumber) ||
        item.episodes[0];
      const clampedEp = targetEpObj.episode_number;
      const existingSameSeries =
        project.active_series?.series_id === item.id
          ? project.active_series
          : undefined;
      const preservedRecaps = existingSameSeries?.episode_recaps;
      const timeGapForEp: SequelTimeGapMode =
        clampedEp > 1 &&
        detectSequelMultiDayGap(`${targetEpObj.episode_title} ${targetEpObj.summary}`)
          ? 'multi_day'
          : 'same_day';
      const activeSeries: ActiveStorySeries = {
        series_id: item.id,
        series_title: item.title,
        series_premise: item.premise,
        total_episodes: item.episodes.length,
        current_episode: clampedEp,
        episodes: item.episodes,
        ...(preservedRecaps ? { episode_recaps: preservedRecaps } : {}),
        ...(clampedEp > 1 ? { sequel_time_gap: timeGapForEp } : {}),
      };
      const assembledIdea = buildEpisodeStoryIdeaPrompt(
        item.title,
        item.premise,
        item.episodes,
        clampedEp,
        preservedRecaps,
        clampedEp > 1 ? timeGapForEp : undefined,
      );
      if (clampedEp > 1) {
        setKeepLockedCastAndLocations(true);
      }
      onChangeProject({
        ...project,
        story_idea: assembledIdea,
        active_series: activeSeries,
        delivery_style: chosenDeliveryStyle,
      });
      setIdeaModalOpen(false);
      onNotify(
        `Seri "${item.title}" — Episode ${clampedEp}/${item.episodes.length} dipasang. Klik "Buat Cerita dari Ide" untuk menyusun naskah episode ini.`,
        'success',
      );
      return;
    }

    onChangeProject({
      ...project,
      story_idea: item.premise,
      active_series: undefined,
      delivery_style: chosenDeliveryStyle,
    });
    setIdeaModalOpen(false);
    onNotify(
      `Ide "${item.title}" dipasang (${chosenDeliveryStyle === 'education' ? 'Mode Pendidikan' : 'Mode Cerita'}). Klik "Buat Cerita dari Ide" untuk menyusun naskahnya.`,
      'success',
    );
  };

  const handleSwitchSeriesEpisode = (episodeNumber: number) => {
    const series = project.active_series;
    if (!series || series.episodes.length === 0) return;
    const targetEp =
      series.episodes.find((e) => e.episode_number === episodeNumber) ||
      series.episodes[0];
    if (targetEp.episode_number === series.current_episode) return;

    // 1. Capture recap of the episode we're leaving and back it up synchronously
    const currentRecap =
      project.scenes.length > 0
        ? buildEpisodeRecapFromProject(project, series.current_episode)
        : null;
    const nextRecaps = {
      ...(series.episode_recaps || {}),
      ...(currentRecap ? { [series.current_episode]: currentRecap } : {}),
    };

    const updatedSeriesBase: ActiveStorySeries = {
      ...series,
      episode_recaps: nextRecaps,
    };

    const projectToBackup: StoryProject = {
      ...project,
      active_series: updatedSeriesBase,
    };
    const updatedArchives =
      series.episodes.length >= 2
        ? saveProjectToSequelArchive(projectToBackup)
        : sequelArchives;

    const currentArch = updatedArchives.find(
      (a) =>
        a.series_id === series.series_id ||
        a.series_title === series.series_title,
    );
    const mergedArchiveRecaps = currentArch
      ? { ...buildMergedRecapsFromArchive(currentArch), ...nextRecaps }
      : nextRecaps;

    // 2. If switching to an already-saved distinct episode snapshot, restore it cleanly
    const targetSnap = currentArch?.episode_snapshots?.[targetEp.episode_number];
    const hasDistinctSavedSnapshot = Boolean(
      targetSnap?.project_snapshot &&
        targetSnap.project_snapshot.scenes?.length > 0 &&
        targetSnap.project_snapshot.active_series?.current_episode ===
          targetEp.episode_number,
    );

    if (hasDistinctSavedSnapshot && targetSnap?.project_snapshot) {
      if (targetEp.episode_number > 1) {
        setKeepLockedCastAndLocations(true);
      }
      onChangeProject(
        normalizeProject({
          ...targetSnap.project_snapshot,
          active_series: {
            ...updatedSeriesBase,
            current_episode: targetEp.episode_number,
            episode_recaps: mergedArchiveRecaps,
            ...(targetEp.episode_number > 1 &&
            targetSnap.project_snapshot.active_series?.sequel_time_gap
              ? {
                  sequel_time_gap:
                    targetSnap.project_snapshot.active_series.sequel_time_gap,
                }
              : {}),
          },
        }),
      );
      onNotify(
        `Membuka kembali Episode ${targetEp.episode_number}: "${targetEp.episode_title}" beserta naskahnya.`,
        'success',
      );
      return;
    }

    // 3. Prepare clean next-episode workspace:
    // Default (same_day <= 1 day): LOCK outfit_dna, outfit_locked & locations from Ep 1
    // Multi-day (> 1 day gap detected): Keep face/name locked, allow new outfit & new locations
    const resolvedTimeGap: SequelTimeGapMode =
      targetEp.episode_number > 1 &&
      detectSequelMultiDayGap(`${targetEp.episode_title} ${targetEp.summary}`)
        ? 'multi_day'
        : 'same_day';
    const shouldLockOutfitAndLocation =
      targetEp.episode_number <= 1 || resolvedTimeGap !== 'multi_day';

    const assembledIdea = buildEpisodeStoryIdeaPrompt(
      series.series_title,
      series.series_premise,
      series.episodes,
      targetEp.episode_number,
      mergedArchiveRecaps,
      resolvedTimeGap,
    );

    const usedInCurrentEp =
      project.scenes.length > 0
        ? getActiveCharacterIdsInProject(project)
        : null;

    const lockedCast = (project.characters || []).map((ch) => {
      const resolvedOutfit =
        (ch.outfit_dna || '').trim() ||
        extractOutfitFromCharacterDna(ch.visual_bible || '');
      const hasCustomName = Boolean(
        ch.name?.trim() && !/^Tokoh\s+[A-D]$/i.test(ch.name.trim()),
      );
      const isActiveCast = usedInCurrentEp
        ? usedInCurrentEp.has(ch.id) ||
          ch.id === 'char_a' ||
          ch.id === 'char_b' ||
          Boolean(ch.dna_locked && hasCustomName)
        : Boolean(ch.dna_locked) ||
          Boolean(ch.visual_bible?.trim()) ||
          hasCustomName;
      return {
        ...ch,
        outfit_dna: isActiveCast ? resolvedOutfit : '',
        dna_locked: isActiveCast,
        outfit_locked: isActiveCast ? shouldLockOutfitAndLocation : false,
      };
    });

    const lockedLocations = (project.locations || []).map((loc) => ({
      ...loc,
      dna_locked: shouldLockOutfitAndLocation
        ? Boolean(loc.environment_dna?.trim()) || Boolean(loc.name?.trim())
        : false,
      weather_locked: shouldLockOutfitAndLocation
        ? loc.weather_locked !== false
        : false,
    }));

    setKeepLockedCastAndLocations(targetEp.episode_number > 1);
    setRenameOriginals({});

    onChangeProject(
      normalizeProject({
        ...project,
        project_title: `${series.series_title} — Ep ${targetEp.episode_number}: ${targetEp.episode_title}`,
        story_idea: assembledIdea,
        story_cta: '',
        auto_inject_locked_dna: true,
        auto_inject_locked_location: shouldLockOutfitAndLocation,
        characters: lockedCast,
        locations: lockedLocations,
        hook_tts: {
          ...project.hook_tts,
          text: '',
          tts_notes: '',
          audio_url: undefined,
          duration_sec: undefined,
          rendered_voice: undefined,
        },
        scenes: [],
        active_series: {
          ...updatedSeriesBase,
          current_episode: targetEp.episode_number,
          episode_recaps: mergedArchiveRecaps,
          ...(targetEp.episode_number > 1
            ? { sequel_time_gap: resolvedTimeGap }
            : {}),
        },
      }),
    );
    onNotify(
      resolvedTimeGap === 'multi_day'
        ? `Episode ${targetEp.episode_number} terdeteksi berjarak > 1 hari — wajah & nama tokoh dikunci, pakaian & tempat boleh berubah sesuai alur.`
        : `Episode ${targetEp.episode_number} siap dengan tokoh, PAKAIAN & TEMPAT dari Episode ${series.current_episode} terkunci otomatis.`,
      'success',
    );
  };

  const handleSetSequelTimeGap = (mode: SequelTimeGapMode) => {
    const series = project.active_series;
    if (!series) return;
    const lockNow = mode !== 'multi_day';
    const nextIdea =
      series.episodes.length > 0
        ? buildEpisodeStoryIdeaPrompt(
            series.series_title,
            series.series_premise,
            series.episodes,
            series.current_episode,
            series.episode_recaps,
            mode,
          )
        : project.story_idea;
    onChangeProject({
      ...project,
      story_idea: nextIdea,
      auto_inject_locked_dna: true,
      auto_inject_locked_location: lockNow,
      characters: (project.characters || []).map((ch) => ({
        ...ch,
        dna_locked: true,
        outfit_dna:
          (ch.outfit_dna || '').trim() ||
          extractOutfitFromCharacterDna(ch.visual_bible || ''),
        outfit_locked: lockNow,
      })),
      locations: (project.locations || []).map((loc) => ({
        ...loc,
        dna_locked: lockNow
          ? Boolean(loc.environment_dna?.trim()) || Boolean(loc.name?.trim())
          : false,
        weather_locked: lockNow,
      })),
      active_series: {
        ...series,
        sequel_time_gap: mode,
      },
    });
    onNotify(
      lockNow
        ? 'Mode Lanjutan Dekat (<= 1 hari): Pakaian lengkap & tempat dari episode sebelumnya dikunci.'
        : 'Mode Jarak > 1 Hari: Wajah & nama tetap sama, pakaian & tempat boleh berubah di episode ini.',
      'success',
    );
  };

  const handleMarkIdeaDone = (item: StoryIdeaSuggestion) => {
    recordUsedIdeaTitle(item.title);
    onNotify(
      `"${item.title}" ditandai sudah pernah dikerjakan dan akan dilewati saat Generate Ulang Ide.`,
      'success',
    );
  };

  const handleResetIdeaHistory = () => {
    setUsedIdeaHistory([]);
    setSeenSessionTitles([]);
    saveUsedIdeaHistory([]);
    onNotify('Riwayat ide yang sudah pernah dikerjakan dibersihkan.', 'success');
  };

  return (
    <div className="space-y-6">
      {/* ZONE 1: Primary Story Idea Composer — Clean, Focused, Always Saved */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-slate-900">
              01. Tulis Ide Cerita &amp; Susun Naskah
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
              Seluruh judul, tokoh, tempat, dialog VO, dan prompt gambar akan dibuat 100% mengikuti ide ceritamu di bawah.
            </p>
          </div>
          {onResetProject && project.scenes.length > 0 && (
            <button
              type="button"
              onClick={onResetProject}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>Kosongkan Proyek</span>
            </button>
          )}
        </div>

        {/* 1. Ide Cerita & Konsep Video */}
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="story-idea-input"
              className="block text-xs font-semibold text-slate-800"
            >
              1. Ide Cerita &amp; Konsep Video
            </label>
            <button
              type="button"
              onClick={openIdeaGeneratorModal}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Lightbulb className="w-3.5 h-3.5 text-amber-700" />
              <span>Tidak Ada Ide? Generate Ide Cerita</span>
            </button>
          </div>
          <textarea
            id="story-idea-input"
            rows={4}
            value={idea}
            onChange={(e) =>
              onChangeProject({ ...project, story_idea: e.target.value })
            }
            placeholder="Tulis ide ceritamu secara bebas di sini (bisa berupa kisah drama antar tokoh, dialog, narasi orang pertama/ketiga, atau POV)... Contoh: Seorang penjaga mercusuar tua di pesisir selatan yang setiap malam menyalakan lampu cadangan untuk perahu nelayan, sampai badai besar mempertemukannya kembali dengan anak yang pernah ia selamatkan 15 tahun lalu."
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 leading-relaxed focus:outline-none focus:border-slate-900"
          />

          {project.active_series && project.active_series.episodes.length > 1 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-900 text-amber-300">
                    <BookOpen className="w-3 h-3" />
                    <span>
                      Seri Sekuel · Ep {project.active_series.current_episode}/{project.active_series.total_episodes}
                    </span>
                  </span>
                  <span className="text-xs font-semibold text-slate-900">
                    {project.active_series.series_title}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  {onToggleSequelAutoSave && (
                    <button
                      type="button"
                      onClick={() => onToggleSequelAutoSave(!sequelAutoSave)}
                      title="Cadangkan Episode 1, roadmap sekuel, dan DNA tokoh/lokasi otomatis agar tidak hilang jika proyek dihapus dari dashboard"
                      className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        sequelAutoSave
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                          : 'bg-white text-slate-600 border-slate-300 hover:text-slate-900'
                      }`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      <span>
                        {sequelAutoSave ? 'Auto-Simpan: Aktif' : 'Auto-Simpan: Mati'}
                      </span>
                    </button>
                  )}
                  {onSaveSequelNow && (
                    <button
                      type="button"
                      onClick={onSaveSequelNow}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-800 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Save className="w-3 h-3" />
                      <span>Simpan Cadangan</span>
                    </button>
                  )}
                  {project.active_series.current_episode <
                    project.active_series.total_episodes && (
                    <button
                      type="button"
                      onClick={() =>
                        handleSwitchSeriesEpisode(
                          project.active_series!.current_episode + 1,
                        )
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3 h-3 text-amber-400" />
                      <span>
                        Lanjut Ep {project.active_series.current_episode + 1}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      onChangeProject({ ...project, active_series: undefined })
                    }
                    title="Lepaskan mode navigasi seri"
                    className="p-1 text-slate-500 hover:text-slate-900 hover:bg-amber-100 rounded-md transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {project.active_series.episodes.map((ep) => {
                  const isCurrent =
                    ep.episode_number === project.active_series?.current_episode;
                  return (
                    <button
                      key={ep.episode_number}
                      type="button"
                      onClick={() => handleSwitchSeriesEpisode(ep.episode_number)}
                      title={ep.summary}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-lg border transition-colors text-left ${
                        isCurrent
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400 hover:text-slate-900'
                      }`}
                    >
                      Ep {ep.episode_number}: {ep.episode_title}
                    </button>
                  );
                })}
              </div>

              {project.active_series.current_episode > 1 && (() => {
                const curEpInfo = project.active_series.episodes.find(
                  (e) => e.episode_number === project.active_series?.current_episode,
                );
                const activeGap: SequelTimeGapMode =
                  project.active_series.sequel_time_gap ||
                  (curEpInfo &&
                  detectSequelMultiDayGap(
                    `${curEpInfo.episode_title} ${curEpInfo.summary}`,
                  )
                    ? 'multi_day'
                    : 'same_day');
                return (
                  <div className="rounded-lg border border-amber-200/80 bg-white/90 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-700">
                      Kunci Pakaian &amp; Tempat dari Ep {project.active_series.current_episode - 1}:
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSetSequelTimeGap('same_day')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                          activeGap !== 'multi_day'
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <Lock className="w-3 h-3 text-amber-400" />
                        <span>Kunci Pakaian &amp; Tempat (&le; 1 Hari)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSetSequelTimeGap('multi_day')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                          activeGap === 'multi_day'
                            ? 'bg-amber-600 text-white border-amber-600'
                            : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                        }`}
                      >
                        <Unlock className="w-3 h-3" />
                        <span>Jarak &gt; 1 Hari (Boleh Ganti Baju &amp; Tempat)</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              <p className="text-[11px] text-amber-950/80 leading-snug">
                Tips sekuel: Secara bawaan saat lanjut Episode 2+, <strong className="font-semibold">nama tokoh, wajah, pakaian lengkap &amp; tempat otomatis dikunci</strong> — kecuali Anda memilih atau alur memang berjarak <strong className="font-semibold">lebih dari 1 hari</strong>.
              </p>
            </div>
          )}

          {/* Arsip Cadangan Seri Sekuel — selalu mudah dipulihkan walau proyek di dashboard sudah dihapus */}
          {(sequelArchives.length > 0 || onToggleSequelAutoSave) && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/75 px-3.5 py-2.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowSequelArchivePanel((prev) => !prev)}
                  className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 hover:text-slate-950"
                >
                  <Archive className="w-3.5 h-3.5 text-amber-700" />
                  <span>
                    Arsip Auto-Simpan Sekuel ({sequelArchives.length} seri tersimpan)
                  </span>
                  {showSequelArchivePanel ? (
                    <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                  )}
                </button>

                {onToggleSequelAutoSave && (
                  <label className="inline-flex items-center gap-2 text-[11px] font-medium text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={sequelAutoSave}
                      onChange={(e) => onToggleSequelAutoSave(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                    />
                    <span>Auto-Simpan Sekuel (jaga-jaga jika proyek terhapus)</span>
                  </label>
                )}
              </div>

              {showSequelArchivePanel && (
                <div className="space-y-2 pt-1">
                  {sequelArchives.length === 0 ? (
                    <p className="text-[11px] text-slate-500 leading-relaxed">
                      Belum ada seri sekuel yang diarsipkan. Saat Anda memilih ide <strong>Seri Sekuel (Bersambung)</strong>, Episode 1 beserta DNA karakter &amp; lokasinya otomatis tersimpan di sini.
                    </p>
                  ) : (
                    sequelArchives.map((arch) => {
                      const savedEpNums = Object.keys(arch.episode_snapshots || {})
                        .map((n) => Number(n))
                        .filter((n) => Number.isFinite(n) && n > 0)
                        .sort((a, b) => a - b);
                      const latestSavedEp =
                        savedEpNums.length > 0
                          ? savedEpNums[savedEpNums.length - 1]
                          : arch.last_episode || 1;
                      const nextEp = Math.min(arch.total_episodes, latestSavedEp + 1);
                      const hasNextUnwritten = latestSavedEp < arch.total_episodes;

                      return (
                        <div
                          key={arch.series_id}
                          className="rounded-lg border border-slate-200 bg-white p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-semibold text-slate-900">
                                {arch.series_title}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-[10px] font-mono text-amber-900">
                                {arch.total_episodes} Episode
                              </span>
                              {savedEpNums.map((epNum) => (
                                <span
                                  key={epNum}
                                  className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[10px] font-medium text-emerald-800"
                                >
                                  Ep {epNum} tersimpan
                                </span>
                              ))}
                            </div>
                            <p className="text-[11px] text-slate-500 line-clamp-1">
                              {arch.series_premise}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {onRestoreSequelArchive && (
                              <button
                                type="button"
                                onClick={() =>
                                  onRestoreSequelArchive(arch, latestSavedEp, 'restore_episode')
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>Pulihkan Ep {latestSavedEp}</span>
                              </button>
                            )}
                            {onRestoreSequelArchive && hasNextUnwritten && (
                              <button
                                type="button"
                                onClick={() =>
                                  onRestoreSequelArchive(arch, nextEp, 'next_episode')
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
                              >
                                <Play className="w-3 h-3 text-amber-400" />
                                <span>Lanjut Ep {nextEp}</span>
                              </button>
                            )}
                            {onDeleteSequelArchive && (
                              <button
                                type="button"
                                onClick={() => onDeleteSequelArchive(arch.series_id)}
                                title="Hapus dari arsip sekuel"
                                className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 1b. Format Rangkaian: 1 video lepas atau seri sekuel (sama dengan generator ide) */}
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-slate-800">Format Rangkaian</div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Format cerita lepas atau seri sekuel"
              className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-300 bg-white"
            >
              {(
                [
                  ['standalone', '1 Video Lepas'],
                  ['sequel', 'Seri Sekuel'],
                ] as Array<[StoryIdeaSeriesMode, string]>
              ).map(([modeId, label]) => (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => setIdeaSeriesMode(modeId)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                    ideaSeriesMode === modeId
                      ? 'bg-slate-900 text-amber-400'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {ideaSeriesMode === 'sequel' && (
              <>
                <div
                  role="group"
                  aria-label="Jumlah episode sekuel"
                  className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-300 bg-white"
                >
                  {[3, 4, 5].map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setIdeaEpisodeCount(n)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors ${
                        ideaEpisodeCount === n
                          ? 'bg-slate-900 text-amber-400'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {n} Ep
                    </button>
                  ))}
                </div>
                {onToggleSequelAutoSave && (
                  <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-700">
                    <input
                      type="checkbox"
                      checked={sequelAutoSave}
                      onChange={(e) => onToggleSequelAutoSave(e.target.checked)}
                    />
                    Auto-Simpan Sekuel
                  </label>
                )}
                <button
                  type="button"
                  onClick={handleBuildSeriesFromIdea}
                  disabled={buildingSeries}
                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                >
                  {buildingSeries
                    ? 'Menyusun rangkaian…'
                    : project.active_series
                      ? 'Susun Ulang Rangkaian'
                      : 'Susun Rangkaian dari Ide'}
                </button>
              </>
            )}
          </div>
          <p className="text-[11px] text-slate-500">
            {project.active_series
              ? `Seri aktif: ${project.active_series.series_title} · Episode ${project.active_series.current_episode}/${project.active_series.total_episodes}`
              : ideaSeriesMode === 'sequel'
                ? 'Klik "Susun Rangkaian dari Ide" untuk membuat rencana episode dari ide di atas.'
                : 'Cerita lepas: satu video selesai tuntas.'}
          </p>
        </div>

        {/* 2. Pengaturan Cerita & Format */}
        <div className="space-y-2.5">
          <div className="text-xs font-semibold text-slate-800">
            2. Pengaturan Format, Narator, Bahasa &amp; Target Jumlah Adegan
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {/* Narrative Perspective Mode */}
          <div>
            <label
              htmlFor="narrative-mode-select"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Gaya Penceritaan
            </label>
            <select
              id="narrative-mode-select"
              value={project.narrative_mode || 'auto'}
              onChange={(e) =>
                onChangeProject({
                  ...project,
                  narrative_mode: e.target.value as NarrativeMode,
                })
              }
              title={
                NARRATIVE_MODE_OPTIONS.find(
                  (m) => m.id === (project.narrative_mode || 'auto'),
                )?.description
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900"
            >
              {NARRATIVE_MODE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Delivery Style: Story (Roleplay) vs Education (Teaching) */}
          <div>
            <label
              htmlFor="delivery-style-select"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Pembawaan (Cerita vs Pendidikan)
            </label>
            <select
              id="delivery-style-select"
              value={project.delivery_style || 'auto'}
              onChange={(e) =>
                onChangeProject({
                  ...project,
                  delivery_style: e.target.value as StoryDeliveryStyle,
                })
              }
              title={
                DELIVERY_STYLE_OPTIONS.find(
                  (d) => d.id === (project.delivery_style || 'auto'),
                )?.description
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900"
            >
              {DELIVERY_STYLE_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Narrator On / Off Toggle */}
          <div>
            <span className="block text-xs font-medium text-slate-600 mb-1">
              Opsi Narator VO
            </span>
            <div
              role="group"
              aria-label="Opsi Narator VO"
              className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-slate-300 bg-slate-100"
            >
              <button
                type="button"
                onClick={() =>
                  onChangeProject({
                    ...project,
                    include_narrator: true,
                  })
                }
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  project.include_narrator !== false
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Dengan Narator
              </button>
              <button
                type="button"
                onClick={() =>
                  onChangeProject({
                    ...project,
                    include_narrator: false,
                    hook_tts:
                      project.hook_tts.speaker === 'narrator'
                        ? {
                            ...project.hook_tts,
                            speaker: 'char_a',
                            audio_url: undefined,
                            duration_sec: undefined,
                            rendered_voice: undefined,
                          }
                        : project.hook_tts,
                  })
                }
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  project.include_narrator === false
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Tanpa Narator
              </button>
            </div>
          </div>

          {/* Language Dropdown */}
          <div>
            <label
              htmlFor="story-language-select"
              className="flex items-center gap-1.5 text-xs font-medium text-slate-600 mb-1"
            >
              <Globe className="w-3.5 h-3.5 text-slate-400" />
              <span>Bahasa Naskah &amp; VO</span>
            </label>
            <select
              id="story-language-select"
              value={activeLanguage}
              onChange={(e) =>
                handleSelectLanguage(e.target.value as StoryLanguage)
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900"
            >
              {SUPPORTED_LANGUAGES.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label} ({lang.shortCode}) — {lang.nativeName}
                </option>
              ))}
            </select>
            {project.scenes.length > 0 && (
              <button
                type="button"
                disabled={translating || generating}
                onClick={() => handleTranslateProject(activeLanguage)}
                className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-800 hover:text-amber-950 disabled:opacity-50 cursor-pointer"
              >
                {translating ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Globe className="w-3 h-3" />
                )}
                <span>
                  {translating
                    ? `Mengadaptasi naskah ke ${activeLangMeta.label}...`
                    : `Terjemahkan VO adegan aktif ke ${activeLangMeta.label}`}
                </span>
              </button>
            )}
          </div>

          {/* Flexible Target Scene Count */}
          <div>
            <label
              htmlFor="scene-count-select"
              className="block text-xs font-medium text-slate-600 mb-1"
              title="Hanya perkiraan awal — AI bisa menambah/mengurangi jumlah adegan secara alami agar alur cerita terasa pas"
            >
              Perkiraan Awal Adegan (Menyesuaikan Alur)
            </label>
            <select
              id="scene-count-select"
              value={targetMainScenes}
              onChange={(e) =>
                onChangeProject({
                  ...project,
                  target_main_scenes: Number(e.target.value),
                })
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 tabular-nums focus:outline-none focus:border-slate-900"
            >
              {[3, 4, 5, 6, 8, 10, 12, 15, 18, 20, 25, 30].map((count) => (
                <option key={count} value={count}>
                  ~{count} Adegan (~{Math.round(((count * 12) / 60) * 10) / 10} mnt)
                </option>
              ))}
            </select>
          </div>

          {/* Watermark */}
          <div>
            <label
              htmlFor="watermark-input"
              className="block text-xs font-medium text-slate-600 mb-1"
            >
              Watermark Channel (Opsional)
            </label>
            <input
              id="watermark-input"
              type="text"
              value={project.channel_watermark}
              onChange={(e) =>
                onChangeProject({
                  ...project,
                  channel_watermark: e.target.value,
                })
              }
              placeholder="cth: youtube.com/@namamu"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>

          {/* Video Aspect Ratio (16:9 vs 9:16) */}
          <div>
            <span className="block text-xs font-medium text-slate-600 mb-1">
              Format Rasio Video
            </span>
            <div
              role="group"
              aria-label="Format Rasio Video"
              className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-slate-300 bg-slate-100"
            >
              {(
                [
                  ['16:9', '16:9 Horizontal'],
                  ['9:16', '9:16 Vertikal'],
                ] as Array<[VideoAspectRatio, string]>
              ).map(([ratio, label]) => {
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
                    className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Detour Toggle */}
          <div className="flex items-end">
            <label className="w-full flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 cursor-pointer hover:bg-slate-100 transition-colors">
              <input
                type="checkbox"
                checked={targetIncludeDetour}
                onChange={(e) =>
                  onChangeProject({
                    ...project,
                    target_include_detour: e.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <span className="font-medium leading-tight">
                Cabang Detour (+2 panel)
              </span>
            </label>
          </div>
          {/* Gemini Speech Expressive Script & Auto Style Instruction Toggle */}
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="w-full flex items-start gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-900 cursor-pointer hover:bg-slate-100/70 transition-colors">
              <input
                type="checkbox"
                checked={Boolean(
                  project.gemini_expressive_tags ||
                    project.vo_provider === 'gemini_tts',
                )}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  onChangeProject({
                    ...project,
                    gemini_expressive_tags: enabled,
                    vo_provider: enabled
                      ? 'gemini_tts'
                      : project.vo_provider === 'gemini_tts'
                        ? 'edge_tts'
                        : project.vo_provider,
                    gemini_tts_model:
                      project.gemini_tts_model || 'gemini-3.8-flash-tts',
                  });
                }}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 shrink-0"
              />
              <span className="leading-snug">
                <span className="font-semibold">
                  Mode VO Gemini Speech (AI Studio TTS) + Tag Ekspresi Otomatis
                </span>
                <span className="block text-[11px] text-slate-600 mt-0.5">
                  Sisipkan tag ekspresi vokal alami (<span className="font-mono">&lt;gasp&gt;</span>, <span className="font-mono">&lt;chuckle&gt;</span>, <span className="font-mono">&lt;cheer&gt;</span>, <span className="font-mono">&lt;pff&gt;</span>, <span className="font-mono">&lt;tsk&gt;</span>) dan susun Style Instruction otomatis untuk dibacakan oleh Gemini Speech (tag otomatis disembunyikan di subtitle video).
                </span>
              </span>
            </label>
          </div>
          </div>
          <p className="text-[11px] text-slate-500">
            {project.aspect_ratio === '9:16'
              ? 'Format 9:16 Vertikal aktif (Reels, Story, YT Shorts 720×1280). '
              : 'Format 16:9 Horizontal aktif (YouTube Video & Facebook Feed 1280×720). '}
            {project.include_narrator === false
              ? 'Mode Tanpa Narator aktif: 100% cerita dibawakan lewat dialog & monolog langsung tokoh (tanpa suara Narator off-screen).'
              : 'Mode Dengan Narator aktif: kalimat narasi/deskripsi suasana dibacakan Narator, sedangkan dialog lisan dibacakan masing-masing tokoh.'}
          </p>
        </div>

        {/* 3. Gaya Visual & Karakter Tetap */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="composer-style-input"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800"
            >
              <Palette className="w-3.5 h-3.5 text-amber-600" />
              <span>3. Tipe Gambar / Gaya Visual</span>
            </label>
            <span className="text-[11px] text-slate-500">
              {findVisualStylePreset(project.visual_style_anchor)?.description ||
                'Gaya kustom (bisa diedit bebas)'}
            </span>
          </div>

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
                  className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    isSelected
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400 hover:text-slate-900'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <input
            id="composer-style-input"
            type="text"
            value={project.visual_style_anchor}
            onChange={(e) =>
              onChangeProject({
                ...project,
                visual_style_anchor: e.target.value,
              })
            }
            placeholder="Prompt gaya gambar (English)..."
            className="w-full rounded-md border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-mono text-slate-700 focus:outline-none focus:border-slate-900"
          />
        </div>

        {/* Recurring Cast Quick Bar in Story Composer */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
          {pinnedRecurringSlots.length > 0 ? (
            <label className="inline-flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={recurringCast.enabled}
                onChange={(e) =>
                  updateRecurringConfig({
                    ...recurringCast,
                    enabled: e.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <span>
                <strong className="font-semibold text-slate-900">
                  Pakai Karakter Tetap ({pinnedRecurringSlots.length}):
                </strong>{' '}
                <span className="text-slate-600">
                  {pinnedRecurringSlots
                    .map((s) => s.name || s.id.toUpperCase())
                    .join(', ')}
                </span>
              </span>
            </label>
          ) : (
            <span className="text-xs text-slate-600">
              Ingin Main Karakter &amp; beberapa tokoh tetap sama di setiap video baru?
            </span>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('recurring')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-800 hover:text-amber-950 whitespace-nowrap shrink-0"
          >
            <BookmarkCheck className="w-3.5 h-3.5" />
            <span>Atur Karakter Tetap →</span>
          </button>
        </div>

        {/* Collapsible Optional Naming & Sequel Drawer */}
        <div className="border border-slate-200 rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => setShowAdvancedNaming((v) => !v)}
            className="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 bg-slate-50 hover:bg-slate-100/80 text-left transition-colors"
          >
            <span className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500" />
              <span>
                Opsional: Tentukan Nama Tokoh, Nama Tempat &amp; Mode Sekuel
              </span>
              {hasCustomHints && (
                <span className="text-[11px] font-mono text-amber-700">
                  (Aktif)
                </span>
              )}
            </span>
            {showAdvancedNaming ? (
              <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            )}
          </button>

          {showAdvancedNaming && (
            <div className="p-4 bg-white border-t border-slate-200 space-y-3.5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="custom-chars-input"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Nama Tokoh Kustom (Opsional)
                  </label>
                  <input
                    id="custom-chars-input"
                    type="text"
                    value={customCharacters}
                    onChange={(e) =>
                      onChangeProject({
                        ...project,
                        custom_characters_hint: e.target.value,
                      })
                    }
                    placeholder="cth: Bima (narator), Pak Darman (penjaga), Nadia (dokter)"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div>
                  <label
                    htmlFor="custom-locs-input"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Nama Tempat / Lokasi Kustom (Opsional)
                  </label>
                  <input
                    id="custom-locs-input"
                    type="text"
                    value={customLocations}
                    onChange={(e) =>
                      onChangeProject({
                        ...project,
                        custom_locations_hint: e.target.value,
                      })
                    }
                    placeholder="cth: Mercusuar Tanjung Selatan, Dermaga Kayu, Klinik Pesisir"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="radio"
                    name="generation-mode"
                    checked={!keepLockedCastAndLocations}
                    onChange={() => setKeepLockedCastAndLocations(false)}
                    className="h-3.5 w-3.5 text-slate-900"
                  />
                  <span>
                    <strong className="font-medium text-slate-900">
                      Cerita Baru
                    </strong>{' '}
                    — buat tokoh &amp; tempat 100% baru mengikuti Ide Cerita
                  </span>
                </label>
                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                  <input
                    type="radio"
                    name="generation-mode"
                    checked={keepLockedCastAndLocations}
                    onChange={() => setKeepLockedCastAndLocations(true)}
                    className="h-3.5 w-3.5 text-slate-900"
                  />
                  <span>
                    <strong className="font-medium text-slate-900">
                      Mode Sekuel
                    </strong>{' '}
                    — pertahankan tokoh &amp; tempat lama yang terkunci
                  </span>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* 4. Eksekusi AI & Langkah Berikutnya */}
        <div className="pt-2 border-t border-slate-100 space-y-2">
          <div className="text-xs font-semibold text-slate-800">
            4. Buat Cerita &amp; Lanjut ke Panel Gambar
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleGenerateStory}
              disabled={generating || translating}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {generating ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Wand2 className="w-4 h-4 text-amber-400" />
              )}
              <span>
                {generating
                  ? generatingStage || 'Menyusun Cerita dari Idemu...'
                  : project.scenes.length > 0
                    ? 'Generate Ulang Cerita dari Ide'
                    : 'Buat Cerita dari Ide (Gemini AI)'}
              </span>
            </button>

            {project.scenes.length > 0 && (
              <button
                type="button"
                disabled={translating || generating}
                onClick={() => handleTranslateProject(activeLanguage)}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {translating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Languages className="w-3.5 h-3.5 text-amber-700" />
                )}
                <span>
                  {translating
                    ? `Menerjemahkan...`
                    : `Terjemahkan Naskah ke ${activeLangMeta.label}`}
                </span>
              </button>
            )}
          </div>

          {project.scenes.length > 0 && (
            <button
              type="button"
              onClick={() => onGoToStep('flow')}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 text-xs font-medium text-amber-950 bg-amber-400 hover:bg-amber-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <span>Lanjut ke 02. Panel Gambar →</span>
            </button>
          )}
          </div>
        </div>

        {generateError && (
          <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800">
            {generateError}
          </div>
        )}
      </section>

      {/* ZONE 2: Clean Tabbed Workspace (Naskah & Hook | Tokoh | Tempat & Latar) */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Workspace Tabs Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 sm:px-6 py-3 bg-slate-50 border-b border-slate-200">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto max-w-full">
            <button
              type="button"
              onClick={() => setActiveTab('script')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'script'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Naskah &amp; Hook</span>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                ({project.scenes.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('characters')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'characters'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              <span>Tokoh Proyek</span>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                ({project.characters.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('recurring')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'recurring'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookmarkCheck className="w-3.5 h-3.5 text-amber-600" />
              <span>Karakter Tetap</span>
              <span className="font-mono text-[11px] tabular-nums text-amber-700">
                ({pinnedRecurringSlots.length})
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('locations')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'locations'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MapPin className="w-3.5 h-3.5" />
              <span>Tempat &amp; Latar</span>
              <span className="font-mono text-[11px] tabular-nums text-slate-400">
                ({locations.length})
              </span>
            </button>
          </div>

          {project.scenes.length > 0 && (
            <div className="flex items-center gap-4 text-xs text-slate-500 font-mono tabular-nums">
              <span>{currentMainCount} utama</span>
              {currentDetourCount > 0 && (
                <span>{currentDetourCount} detour</span>
              )}
              <span>{metrics.totalLines} baris VO</span>
              <span>~{formatDuration(metrics.estimatedDurationSec)}</span>
            </div>
          )}
        </div>

        {/* TAB 1: NASKAH & HOOK */}
        {activeTab === 'script' && (
          <div className="p-5 sm:p-6 space-y-6">
            {project.scenes.length === 0 ? (
              <div className="py-10 px-4 text-center max-w-md mx-auto space-y-3">
                <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                  <Wand2 className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Belum ada naskah cerita
                </h3>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Tulis ide ceritamu di kotak <strong className="font-medium text-slate-700">Ide Cerita</strong> di atas lalu klik <strong className="font-medium text-slate-700">Buat Cerita dari Ide (Gemini AI)</strong>. Judul, tokoh, lokasi, hook pembuka, dan semua adegan akan disusun 100% sesuai idemu.
                </p>
                <div className="pt-2">
                  <button
                    type="button"
                    onClick={addMainScene}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Atau Tambah Adegan Manual</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Project Title & Hook TTS */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pb-6 border-b border-slate-100">
                  <div className="lg:col-span-5 space-y-2">
                    <label
                      htmlFor="project-title-input"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Judul Proyek Video
                    </label>
                    <input
                      id="project-title-input"
                      type="text"
                      dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                      value={project.project_title}
                      onChange={(e) =>
                        onChangeProject({
                          ...project,
                          project_title: e.target.value,
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-900 focus:outline-none focus:border-slate-900"
                    />
                    <p className="text-[11px] text-slate-500">
                      Nama tokoh &amp; tempat dapat diubah kapan saja di tab <button type="button" onClick={() => setActiveTab('characters')} className="underline text-slate-700 hover:text-slate-900">Tokoh</button> atau <button type="button" onClick={() => setActiveTab('locations')} className="underline text-slate-700 hover:text-slate-900">Tempat &amp; Latar</button>.
                    </p>
                  </div>

                  <div className="lg:col-span-7 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="hook-tts-input"
                        className="block text-xs font-semibold text-slate-700"
                      >
                        Hook Pembuka TTS (±1,8 detik, maks. 7 kata)
                      </label>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          aria-label="Pembicara Hook Pembuka"
                          value={project.hook_tts.speaker || 'narrator'}
                          onChange={(e) =>
                            onChangeProject({
                              ...project,
                              hook_tts: {
                                ...project.hook_tts,
                                speaker: e.target.value as SpeakerId,
                                audio_url: undefined,
                                duration_sec: undefined,
                                rendered_voice: undefined,
                              },
                            })
                          }
                          className={`rounded-md border px-2 py-1 text-[11px] font-medium focus:outline-none focus:border-slate-900 ${
                            (project.hook_tts.speaker || 'narrator') === 'narrator'
                              ? 'border-amber-200 bg-amber-50 text-amber-950'
                              : 'border-slate-200 bg-slate-50 text-slate-800'
                          }`}
                        >
                          <option value="narrator">Narator (Pencerita)</option>
                          {project.characters.map((ch) => (
                            <option key={ch.id} value={ch.id}>
                              {ch.name
                                ? `${ch.id.toUpperCase()} · ${ch.name}`
                                : SPEAKER_LABELS[ch.id]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={handleShortenHook}
                          disabled={refiningHooks || !hookTooLong}
                          className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-40"
                        >
                          Persingkat Hook
                        </button>
                        <button
                          type="button"
                          onClick={handleRefineHooks}
                          disabled={refiningHooks}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md disabled:opacity-50 whitespace-nowrap"
                        >
                          {refiningHooks ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <RefreshCw className="w-3 h-3" />
                          )}
                          <span>3 Variasi Hook</span>
                        </button>
                      </div>
                    </div>
                    <textarea
                      id="hook-tts-input"
                      rows={2}
                      dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                      value={project.hook_tts.text}
                      onChange={(e) =>
                        onChangeProject({
                          ...project,
                          hook_tts: {
                            ...project.hook_tts,
                            text: e.target.value,
                          },
                        })
                      }
                      placeholder="Kalimat pembuka yang memancing rasa penasaran penonton..."
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 leading-relaxed focus:outline-none focus:border-slate-900"
                    />
                    <p className={`text-[11px] ${hookTooLong ? 'text-rose-600 font-medium' : 'text-slate-500'}`}>
                      {hookWordCount} kata · target maks. 7 kata (±1,8 detik)
                      {hookTooLong ? ' — terlalu panjang, penonton bisa pergi. Klik Persingkat Hook.' : ''}
                    </p>
                  </div>
                </div>

                {hookSuggestions.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {hookSuggestions.map((h, i) => (
                      <div
                        key={i}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col justify-between gap-2"
                      >
                        <div className="space-y-1">
                          <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-700">
                            {h.angle}
                          </div>
                          <p
                            dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                            className="text-xs text-slate-800 leading-relaxed"
                          >
                            &ldquo;{h.text}&rdquo;
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onChangeProject({
                              ...project,
                              hook_tts: {
                                ...project.hook_tts,
                                text: h.text,
                                tts_notes: h.tts_notes,
                                audio_url: undefined,
                                duration_sec: undefined,
                                rendered_voice: undefined,
                              },
                            });
                            onNotify('Hook TTS diperbarui.', 'success');
                          }}
                          className="self-start text-xs font-medium text-slate-900 underline hover:text-amber-700"
                        >
                          Pakai Hook Ini
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {/* Scenes Action Toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Daftar Adegan ({project.scenes.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleExistingDetour(currentDetourCount === 0)
                      }
                      className="px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                    >
                      {currentDetourCount > 0
                        ? 'Hapus Cabang Detour'
                        : '+ Tambah Cabang Detour'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(() => {
                      const mismatchCount =
                        detectCharacterScriptMismatches(project).length;
                      return (
                        <button
                          type="button"
                          onClick={() => void handleSyncCharacterScript()}
                          disabled={
                            syncingCharScript || separatingNarrator || auditing
                          }
                          title="Audit & perbaiki otomatis jika ada nama tokoh nyasar atau pembicara yang tidak cocok dengan isi naskah"
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg disabled:opacity-50 whitespace-nowrap border transition-colors ${
                            mismatchCount > 0
                              ? 'text-amber-950 bg-amber-100 hover:bg-amber-200 border-amber-300'
                              : 'text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border-emerald-200'
                          }`}
                        >
                          {syncingCharScript ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <UserCheck
                              className={`w-3.5 h-3.5 ${
                                mismatchCount > 0
                                  ? 'text-amber-700'
                                  : 'text-emerald-600'
                              }`}
                            />
                          )}
                          <span>
                            {syncingCharScript
                              ? 'Menyelaraskan...'
                              : mismatchCount > 0
                                ? `Selaraskan Karakter (${mismatchCount} Tidak Cocok)`
                                : 'Selaraskan Karakter & Naskah'}
                          </span>
                        </button>
                      );
                    })()}
                    <button
                      type="button"
                      onClick={() => void handleSeparateNarratorLines()}
                      disabled={
                        separatingNarrator || syncingCharScript || auditing
                      }
                      title="Pisahkan kalimat narasi/pencerita orang ketiga dari dialog tokoh ke suara Narator tersendiri"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded-lg disabled:opacity-50 whitespace-nowrap"
                    >
                      {separatingNarrator ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wand2 className="w-3.5 h-3.5 text-amber-700" />
                      )}
                      <span>
                        {separatingNarrator
                          ? 'Memproses...'
                          : project.include_narrator === false
                            ? 'Konversi ke Full Tokoh'
                            : 'Pisahkan Narasi → Narator'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleAuditSync}
                      disabled={auditing || syncingCharScript}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg disabled:opacity-50 whitespace-nowrap"
                    >
                      {auditing ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      )}
                      <span>Audit Sinkron VO &amp; Visual</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleAutoAssignSfx()}
                      disabled={autoAssigningSfx || project.scenes.length === 0}
                      title="Analisis seluruh naskah & VO lalu pasang rekaman SFX asli secara otomatis dengan volume halus (tidak menutupi VO)"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-lg disabled:opacity-50 whitespace-nowrap"
                    >
                      {autoAssigningSfx ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5 text-amber-700" />
                      )}
                      <span>
                        {autoAssigningSfx
                          ? 'Memasang SFX...'
                          : 'Pasang SFX Otomatis (VO)'}
                      </span>
                    </button>
                    {project.scenes.some((s) => Boolean(s.sfx_id)) && (
                      <button
                        type="button"
                        onClick={handleClearAllSfx}
                        title="Kosongkan SFX di semua adegan"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white hover:bg-slate-100 border border-slate-200 rounded-lg whitespace-nowrap"
                      >
                        <Ban className="w-3.5 h-3.5 text-slate-400" />
                        <span>Tanpa SFX</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={addMainScene}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah Adegan</span>
                    </button>
                  </div>
                </div>
                <input
                  ref={sfxUploadInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.ogg,.m4a"
                  className="hidden"
                  onChange={(e) => void handleCustomSfxFileChange(e.target.files?.[0])}
                />

                {(() => {
                  const mismatches = detectCharacterScriptMismatches(project);
                  if (mismatches.length === 0) return null;
                  return (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-950">
                          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                          <span>
                            Terdeteksi {mismatches.length} ketidaksesuaian nama
                            karakter dengan isi naskah
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleSyncCharacterScript()}
                          disabled={syncingCharScript}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-amber-700 hover:bg-amber-800 rounded-md disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          {syncingCharScript ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {syncingCharScript
                              ? 'Memperbaiki...'
                              : 'Perbaiki Otomatis dengan Gemini'}
                          </span>
                        </button>
                      </div>
                      <ul className="space-y-1 text-xs text-amber-900 pl-6 list-disc">
                        {mismatches.slice(0, 6).map((m, i) => (
                          <li key={`${m.sceneId}-${m.lineId || 'badge'}-${i}`}>
                            <span className="font-mono font-semibold">
                              Adegan {String(m.sceneIndex + 1).padStart(2, '0')}
                            </span>
                            : {m.reason}
                          </li>
                        ))}
                        {mismatches.length > 6 && (
                          <li className="text-amber-700">
                            +{mismatches.length - 6} ketidaksesuaian lainnya...
                          </li>
                        )}
                      </ul>
                    </div>
                  );
                })()}

                {(() => {
                  const collapse = detectAllLinesSingleCharacterCollapse(project);
                  if (!collapse.collapsed) return null;
                  return (
                    <div className="rounded-lg border border-rose-300 bg-rose-50 p-3.5 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-start gap-2 text-xs font-semibold text-rose-950">
                          <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                          <span>
                            Terdeteksi seluruh {collapse.lineCount} baris dialog VO
                            menumpuk di satu tokoh ({collapse.soleSpeakerName}),
                            padahal cerita memiliki beberapa karakter (
                            {collapse.activeCastNames.join(', ')}).
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleSyncCharacterScript()}
                            disabled={syncingCharScript || separatingNarrator}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 rounded-md disabled:opacity-50 whitespace-nowrap"
                          >
                            {syncingCharScript ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <UserCheck className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {syncingCharScript
                                ? 'Memperbaiki...'
                                : 'Bagi Pembicara Otomatis (Gemini)'}
                            </span>
                          </button>
                          {project.include_narrator !== false && (
                            <button
                              type="button"
                              onClick={() => void handleSeparateNarratorLines()}
                              disabled={separatingNarrator || syncingCharScript}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-900 bg-white hover:bg-rose-100 border border-rose-300 rounded-md disabled:opacity-50 whitespace-nowrap"
                            >
                              {separatingNarrator ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Wand2 className="w-3.5 h-3.5" />
                              )}
                              <span>Pisahkan Narasi & Dialog</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {auditResult && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-amber-950">
                        Ringkasan Audit: {auditResult.overall_summary}
                      </div>
                      {auditResult.items.some(
                        (it) => it.status === 'needs_revision' && it.suggested_image_prompt,
                      ) && (
                        <button
                          type="button"
                          onClick={applyAllSuggestedPrompts}
                          className="px-2.5 py-1 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap shrink-0"
                        >
                          Terapkan Semua Saran
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-amber-200/70">
                      {auditResult.items.map((item) => (
                        <div
                          key={item.scene_id}
                          className="py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs"
                        >
                          <div>
                            <span className="font-mono font-semibold text-slate-900 mr-2">
                              {item.scene_id}
                            </span>
                            <span
                              className={
                                item.status === 'aligned'
                                  ? 'text-emerald-700 font-medium'
                                  : 'text-amber-800 font-medium'
                              }
                            >
                              {item.status === 'aligned'
                                ? 'Selaras'
                                : 'Perlu Revisi'}
                            </span>
                            <span className="text-slate-600 ml-2">
                              — {item.issue}
                            </span>
                          </div>
                          {item.status === 'needs_revision' &&
                            item.suggested_image_prompt && (
                              <button
                                type="button"
                                onClick={() =>
                                  applySuggestedPrompt(
                                    item.scene_id,
                                    item.suggested_image_prompt,
                                    item.suggested_shot_captions,
                                    item.suggested_cast_ids,
                                  )
                                }
                                className="px-2.5 py-1 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap shrink-0"
                              >
                                Terapkan Prompt Saran
                              </button>
                            )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Clean Scene List */}
                <div className="space-y-3">
                  {project.scenes.map((scene, idx) => {
                    const isDetour = scene.track === 'detour';
                    const sceneLoc = locations.find(
                      (l) => l.id === scene.location_id,
                    );
                    return (
                      <div
                        key={scene.scene_id}
                        className={`rounded-lg border p-4 space-y-3 ${
                          isDetour
                            ? 'border-amber-200 bg-amber-50/25'
                            : 'border-slate-200 bg-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                            <span className="font-mono text-xs font-semibold text-slate-400 tabular-nums">
                              {String(idx + 1).padStart(2, '0')}
                            </span>
                            <input
                              type="text"
                              dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                              value={scene.badge}
                              onChange={(e) =>
                                onChangeProject({
                                  ...project,
                                  scenes: project.scenes.map((s) =>
                                    s.scene_id === scene.scene_id
                                      ? { ...s, badge: e.target.value }
                                      : s,
                                  ),
                                })
                              }
                              aria-label="Badge adegan"
                              className="flex-1 min-w-[160px] max-w-sm rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-900 focus:bg-white focus:outline-none focus:border-slate-900"
                            />
                            <span className="text-[11px] font-mono text-slate-400">
                              {isDetour ? 'Cabang Detour' : 'Jalur Utama'}
                            </span>
                            {sceneLoc && (
                              <span className="text-[11px] text-emerald-700 font-medium">
                                · {sceneLoc.name}
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => addLineToScene(scene)}
                              className="px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded"
                            >
                              + Baris VO
                            </button>
                            <button
                              type="button"
                              onClick={() => removeScene(scene.scene_id)}
                              aria-label={`Hapus ${scene.scene_id}`}
                              className="p-1 text-slate-400 hover:text-red-600 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {/* Compact Per-Scene Real SFX Selector, Custom Upload & Preview */}
                        <div className="flex flex-wrap items-center gap-2 rounded-md bg-slate-50 border border-slate-200/70 px-2.5 py-1.5 text-[11px]">
                          <span className="inline-flex items-center gap-1 font-medium text-slate-600 shrink-0">
                            <Volume2 className="w-3.5 h-3.5 text-amber-600" />
                            <span>SFX:</span>
                          </span>
                          <select
                            aria-label={`Pilih SFX ${scene.scene_id}`}
                            value={scene.sfx_id || ''}
                            onChange={(e) =>
                              updateSceneSfx(scene.scene_id, {
                                sfx_id: e.target.value || undefined,
                              })
                            }
                            className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-800 focus:outline-none focus:border-slate-900"
                          >
                            <option value="">Tanpa SFX</option>
                            {customSfxList.length > 0 && (
                              <optgroup label="SFX Kustom Saya (Upload)">
                                {customSfxList.map((item) => (
                                  <option key={item.id} value={item.id}>
                                    {item.label}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                            {(Object.keys(SFX_CATEGORY_LABELS) as SfxCategory[]).map((cat) => (
                              <optgroup key={cat} label={SFX_CATEGORY_LABELS[cat]}>
                                {STORY_SFX_PRESETS.filter((p) => p.category === cat).map(
                                  (preset) => (
                                    <option key={preset.id} value={preset.id}>
                                      {preset.label}
                                    </option>
                                  ),
                                )}
                              </optgroup>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => triggerCustomSfxUpload(scene.scene_id)}
                            disabled={uploadingSfxSceneId === scene.scene_id}
                            title="Unggah file SFX asli sendiri (MP3/WAV/OGG/M4A)"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-200 hover:border-slate-400 text-slate-600 font-medium whitespace-nowrap disabled:opacity-50"
                          >
                            {uploadingSfxSceneId === scene.scene_id ? (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            ) : (
                              <Upload className="w-2.5 h-2.5" />
                            )}
                            <span>Upload SFX</span>
                          </button>
                          {scene.sfx_id && (
                            <>
                              <select
                                aria-label={`Waktu SFX ${scene.scene_id}`}
                                value={scene.sfx_timing || 'start'}
                                onChange={(e) =>
                                  updateSceneSfx(scene.scene_id, {
                                    sfx_timing: e.target.value as SfxTiming,
                                  })
                                }
                                className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 focus:outline-none focus:border-slate-900"
                              >
                                <option value="start">Awal Adegan</option>
                                <option value="middle">Tengah Adegan</option>
                                <option value="end">Akhir Adegan</option>
                              </select>
                              <label className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-white border border-slate-200 text-[10px] text-slate-600 whitespace-nowrap">
                                <span>Vol</span>
                                <input
                                  type="range"
                                  min={0.1}
                                  max={1.0}
                                  step={0.05}
                                  value={
                                    scene.sfx_volume ??
                                    getSfxPreset(scene.sfx_id)?.defaultVolume ??
                                    0.34
                                  }
                                  onChange={(e) =>
                                    updateSceneSfx(scene.scene_id, {
                                      sfx_volume: Number(e.target.value),
                                    })
                                  }
                                  className="w-16 accent-amber-600 cursor-pointer"
                                />
                                <span className="font-mono tabular-nums text-slate-700">
                                  {Math.round(
                                    (scene.sfx_volume ??
                                      getSfxPreset(scene.sfx_id)?.defaultVolume ??
                                      0.34) * 100,
                                  )}
                                  %
                                </span>
                              </label>
                              <button
                                type="button"
                                onClick={() =>
                                  togglePreviewSfx(
                                    scene.scene_id,
                                    scene.sfx_id,
                                    scene.sfx_volume,
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-slate-200 hover:border-slate-400 text-slate-700 font-medium whitespace-nowrap"
                              >
                                {playingSfxSceneId === scene.scene_id ? (
                                  <Square className="w-2.5 h-2.5 text-emerald-700" />
                                ) : (
                                  <Play className="w-2.5 h-2.5" />
                                )}
                                <span>
                                  {playingSfxSceneId === scene.scene_id
                                    ? 'Stop'
                                    : 'Dengar SFX'}
                                </span>
                              </button>
                            </>
                          )}
                        </div>

                        <div className="space-y-2">
                          {(() => {
                            const sceneMismatches =
                              detectCharacterScriptMismatches(project).filter(
                                (m) => m.sceneId === scene.scene_id,
                              );
                            return scene.lines.map((line) => {
                              const lineMismatch = sceneMismatches.find(
                                (m) => m.lineId === line.line_id,
                              );
                              return (
                                <div key={line.line_id} className="space-y-1">
                                  <div className="flex flex-col sm:flex-row items-stretch sm:items-start gap-2">
                                    <select
                                      value={line.speaker}
                                      onChange={(e) =>
                                        updateSceneLine(
                                          scene.scene_id,
                                          line.line_id,
                                          'speaker',
                                          e.target.value,
                                        )
                                      }
                                      className={`sm:w-44 rounded-md border px-2.5 py-1.5 text-xs font-medium focus:outline-none focus:border-slate-900 shrink-0 ${
                                        lineMismatch
                                          ? 'border-amber-400 bg-amber-50 text-amber-950'
                                          : line.speaker === 'narrator'
                                            ? 'border-amber-200 bg-amber-50/70 text-amber-950'
                                            : 'border-slate-200 bg-slate-50 text-slate-800'
                                      }`}
                                    >
                                      <option value="narrator">
                                        Narator (Pencerita)
                                      </option>
                                      {project.characters.map((ch) => (
                                        <option key={ch.id} value={ch.id}>
                                          {ch.name
                                            ? `${ch.id.toUpperCase()} · ${ch.name}`
                                            : SPEAKER_LABELS[ch.id]}
                                        </option>
                                      ))}
                                    </select>
                                    <textarea
                                      rows={2}
                                      dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                                      value={line.text}
                                      onChange={(e) =>
                                        updateSceneLine(
                                          scene.scene_id,
                                          line.line_id,
                                          'text',
                                          e.target.value,
                                        )
                                      }
                                      placeholder="Tulis narasi atau dialog VO..."
                                      className={`flex-1 rounded-md border px-3 py-1.5 text-xs text-slate-900 leading-relaxed focus:outline-none focus:border-slate-900 ${
                                        lineMismatch
                                          ? 'border-amber-400 bg-amber-50/40'
                                          : 'border-slate-200'
                                      }`}
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        removeLineFromScene(
                                          scene.scene_id,
                                          line.line_id,
                                        )
                                      }
                                      aria-label="Hapus baris VO"
                                      title="Hapus baris VO yang tidak ingin digunakan"
                                      className="p-1.5 text-slate-400 hover:text-red-600 self-end sm:self-start"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                  {lineMismatch && (
                                    <div className="flex items-center gap-1.5 text-[11px] text-amber-800 pl-1">
                                      <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                                      <span>{lineMismatch.reason}</span>
                                    </div>
                                  )}
                                </div>
                              );
                            });
                          })()}
                        </div>

                        {scene.interactive_choice.enabled &&
                          scene.interactive_choice.options.length > 0 && (
                            <div className="pt-2 border-t border-slate-100 text-xs text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1">
                              <span className="font-medium text-slate-800">
                                Pilihan Interaktif:{' '}
                                {scene.interactive_choice.prompt_question}
                              </span>
                              {scene.interactive_choice.options.map((o) => (
                                <span key={o.option_id}>
                                  • {o.label}
                                </span>
                              ))}
                            </div>
                          )}
                      </div>
                    );
                  })}
                </div>

                {/* CTA Penutup Alur (Sekuel: Ramein Dulu Baru Lanjut | Non-Sekuel: Interaksi Penonton) */}
                {(() => {
                  const isEduMode = project.delivery_style === 'education';
                  const hasPendingSequel = Boolean(
                    project.active_series &&
                      project.active_series.episodes.length >= 2 &&
                      project.active_series.current_episode <
                        project.active_series.total_episodes,
                  );
                  const activeCtaValue =
                    project.story_cta !== undefined
                      ? project.story_cta
                      : buildStoryCtaText(project, false);
                  return (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                            <MessageSquare className="w-3.5 h-3.5 text-amber-600" />
                            <span>CTA Penutup Alur (VO Terakhir &amp; Caption)</span>
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] font-medium text-slate-700">
                            {hasPendingSequel
                              ? isEduMode
                                ? `Sekuel Edukasi · Lanjut Ep ${(project.active_series?.current_episode || 1) + 1}`
                                : `Sekuel Santai · Ramein Dulu Baru Lanjut Ep ${(project.active_series?.current_episode || 1) + 1}`
                              : isEduMode
                                ? 'Non-Sekuel Edukasi · Sopan & Interaktif'
                                : 'Non-Sekuel Santai · Interaksi Penonton'}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={handleRefreshStoryCta}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-white hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Buat Ulang CTA</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleAppendCtaToLastScene}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
                          >
                            <Plus className="w-3 h-3 text-amber-400" />
                            <span>Sisipkan ke VO Adegan Terakhir</span>
                          </button>
                        </div>
                      </div>
                      <textarea
                        rows={2}
                        dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                        value={activeCtaValue}
                        onChange={(e) =>
                          onChangeProject({
                            ...project,
                            story_cta: e.target.value,
                          })
                        }
                        placeholder="Kalimat ajakan penutup sesuai alur..."
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 leading-relaxed focus:outline-none focus:border-slate-900"
                      />
                      <p className="text-[11px] text-slate-500">
                        Otomatis ikut masuk ke caption &amp; deskripsi saat Render &amp; Sharing. Klik <strong className="font-medium text-slate-700">Sisipkan ke VO Adegan Terakhir</strong> jika proyek yang sudah jadi (misal Episode 1) ingin sekalian membacakan CTA ini di suara video.
                      </p>
                    </div>
                  );
                })()}
              </>
            )}
          </div>
        )}

        {/* TAB 2: TOKOH & DNA KARAKTER */}
        {activeTab === 'characters' && (
          <div className="p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Tokoh Cerita &amp; Lock DNA Karakter
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Edit nama tokoh kapan saja (klik &ldquo;Ganti di Naskah&rdquo; untuk mengganti seluruh nama di dialog). Kunci DNA menjaga wajah, rambut, telinga &amp; postur badan konsisten di Google Flow (pakaian mengikuti alur cerita).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={project.characters.length >= ALL_CHARACTER_SLOT_IDS.length}
                  onClick={handleAddMainCharacter}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-md whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5 text-amber-400" />
                  <span>
                    Tambah Karakter ({project.characters.length}/{ALL_CHARACTER_SLOT_IDS.length})
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setAllDnaLock(true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-amber-600" />
                  <span>Kunci Semua</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAllDnaLock(false)}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 rounded-md whitespace-nowrap"
                >
                  Buka Semua
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {project.characters.map((char) => {
                const locked = Boolean(char.dna_locked);
                const isExtraSlot =
                  char.id !== 'char_a' &&
                  char.id !== 'char_b' &&
                  char.id !== 'char_c' &&
                  char.id !== 'char_d';
                const renameKey = `char:${char.id}`;
                const origName = renameOriginals[renameKey];
                const hasPendingRename =
                  Boolean(origName) && origName.trim() !== char.name.trim();

                return (
                  <div
                    key={char.id}
                    className={`rounded-lg border p-4 space-y-3 ${
                      locked
                        ? 'border-amber-200 bg-amber-50/20'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-500 uppercase">
                        {char.id}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSaveCharToRecurring(char)}
                          title="Simpan tokoh ini agar selalu sama di setiap video baru"
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 border border-amber-200 rounded-md transition-colors whitespace-nowrap"
                        >
                          <BookmarkCheck className="w-3 h-3" />
                          <span>Jadikan Karakter Tetap</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleCharacterDnaLock(char.id)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                            locked
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                          }`}
                        >
                          {locked ? (
                            <Lock className="w-3 h-3 text-amber-400" />
                          ) : (
                            <Unlock className="w-3 h-3 text-slate-400" />
                          )}
                          <span>{locked ? 'DNA Terkunci' : 'Kunci DNA'}</span>
                        </button>
                        {isExtraSlot && (
                          <button
                            type="button"
                            onClick={() => handleRemoveMainCharacter(char.id)}
                            title="Hapus karakter tambahan ini dari proyek"
                            className="inline-flex items-center justify-center p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-md transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          Nama Tokoh
                        </label>
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            value={char.name}
                            onFocus={() =>
                              captureRenameBaseline(renameKey, char.name)
                            }
                            onChange={(e) =>
                              updateCharacter(char.id, 'name', e.target.value)
                            }
                            className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900"
                          />
                          {hasPendingRename && project.scenes.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                applyNameReplaceInScript(
                                  renameKey,
                                  origName,
                                  char.name,
                                )
                              }
                              className="px-2.5 py-1.5 text-[11px] font-medium text-white bg-amber-600 hover:bg-amber-700 rounded-md whitespace-nowrap shrink-0"
                            >
                              Ganti di Naskah
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">
                            Peran
                          </label>
                          <input
                            type="text"
                            value={char.role}
                            onChange={(e) =>
                              updateCharacter(char.id, 'role', e.target.value)
                            }
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">
                            Gaya Suara
                          </label>
                          <input
                            type="text"
                            value={char.voice_style}
                            onChange={(e) =>
                              updateCharacter(
                                char.id,
                                'voice_style',
                                e.target.value,
                              )
                            }
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-slate-900"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-500 mb-1">
                          DNA Visual Permanen (English untuk Google Flow)
                        </label>
                        {(() => {
                          const recSlot = recurringCast.slots[char.id];
                          const isRecurring = Boolean(
                            recSlot?.pinned &&
                              (recSlot.name.trim() ||
                                recSlot.visual_bible.trim() ||
                                recSlot.reference_sheet_url?.trim()),
                          );
                          const recSheetUrl = recSlot?.reference_sheet_url?.trim();
                          const projSheetUrl = char.reference_sheet_url?.trim();
                          const differsFromRec = Boolean(
                            isRecurring && recSheetUrl && projSheetUrl !== recSheetUrl,
                          );
                          const isBusyGen = generatingProjSheetId === char.id;
                          const isBusyUpload = uploadingProjSheetId === char.id;

                          return (
                            <div
                              className={`mb-2 rounded-md border p-2.5 space-y-2 ${
                                differsFromRec
                                  ? 'border-amber-300 bg-amber-50/70'
                                  : 'border-slate-200 bg-slate-50'
                              }`}
                            >
                              <input
                                ref={(el) => {
                                  projSheetInputsRef.current[char.id] = el;
                                }}
                                type="file"
                                accept="image/png,image/jpeg,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  if (file) {
                                    void handleUploadProjectCharSheet(char.id, file);
                                  }
                                  e.target.value = '';
                                }}
                              />

                              <div className="flex items-start gap-2.5">
                                {projSheetUrl ? (
                                  <SceneThumbnail
                                    src={projSheetUrl}
                                    alt={`Sheet ${char.name}`}
                                    filename={projSheetUrl}
                                    backupKey={makeProjectCharSheetBackupKey(char.id)}
                                    uploadKey={`project_char_sheet_${char.id}`}
                                    onRecoveredUrl={(newUrl) => {
                                      const latest = projectRef.current;
                                      onChangeProject({
                                        ...latest,
                                        characters: latest.characters.map((c) =>
                                          c.id === char.id
                                            ? { ...c, reference_sheet_url: newUrl }
                                            : c,
                                        ),
                                      });
                                    }}
                                    compact
                                    className="w-14 h-14 rounded object-contain bg-white border border-slate-200 shrink-0"
                                  />
                                ) : (
                                  <div className="w-14 h-14 rounded bg-white border border-dashed border-slate-300 flex items-center justify-center shrink-0">
                                    <ImageIcon className="w-5 h-5 text-slate-400" />
                                  </div>
                                )}

                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <span className="text-[11px] font-semibold text-slate-800">
                                      {isRecurring
                                        ? differsFromRec
                                          ? 'Sheet berbeda dengan Karakter Tetap'
                                          : 'Sinkron dengan Karakter Tetap'
                                        : 'Karakter Bebas (khusus proyek ini)'}
                                    </span>
                                    <div className="flex items-center gap-1">
                                      <button
                                        type="button"
                                        disabled={isBusyUpload || isBusyGen}
                                        onClick={() =>
                                          projSheetInputsRef.current[char.id]?.click()
                                        }
                                        className="px-1.5 py-0.5 text-[10px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded whitespace-nowrap disabled:opacity-50"
                                      >
                                        {isBusyUpload
                                          ? 'Mengunggah...'
                                          : projSheetUrl
                                            ? 'Ganti'
                                            : 'Unggah'}
                                      </button>
                                      {projSheetUrl && (
                                        <button
                                          type="button"
                                          disabled={isBusyUpload || isBusyGen}
                                          onClick={() =>
                                            void handleRemoveProjectCharSheet(char)
                                          }
                                          title={`Hapus sheet ${char.name}`}
                                          aria-label={`Hapus sheet ${char.name}`}
                                          className="p-0.5 text-slate-400 hover:text-red-600 rounded disabled:opacity-40"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-1.5">
                                    {isRecurring && recSheetUrl ? (
                                      <>
                                        <button
                                          type="button"
                                          disabled={Boolean(generatingProjSheetId)}
                                          onClick={() =>
                                            void handleRegenerateProjectCharSheet(
                                              char,
                                              'from_recurring',
                                            )
                                          }
                                          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-amber-950 bg-amber-300 hover:bg-amber-400 rounded-md whitespace-nowrap disabled:opacity-50"
                                        >
                                          {isBusyGen ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            <RefreshCw className="w-3 h-3" />
                                          )}
                                          <span>
                                            {isBusyGen
                                              ? 'Membuat...'
                                              : 'Generate Ulang dari Karakter Tetap'}
                                          </span>
                                        </button>
                                        {differsFromRec && (
                                          <button
                                            type="button"
                                            disabled={Boolean(generatingProjSheetId)}
                                            onClick={() =>
                                              handleSyncSheetFromRecurring(char)
                                            }
                                            className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium text-emerald-900 bg-emerald-100 hover:bg-emerald-200 rounded-md whitespace-nowrap disabled:opacity-50"
                                          >
                                            <Check className="w-3 h-3" />
                                            <span>Pakai Sheet Tetap</span>
                                          </button>
                                        )}
                                      </>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={Boolean(generatingProjSheetId)}
                                        onClick={() =>
                                          void handleRegenerateProjectCharSheet(
                                            char,
                                            'fresh',
                                          )
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap disabled:opacity-50"
                                      >
                                        {isBusyGen ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : (
                                          <RefreshCw className="w-3 h-3" />
                                        )}
                                        <span>
                                          {isBusyGen
                                            ? 'Membuat...'
                                            : projSheetUrl
                                              ? 'Generate Ulang Sheet'
                                              : 'Generate Sheet Karakter'}
                                        </span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                        <textarea
                          rows={3}
                          value={char.visual_bible}
                          onChange={(e) =>
                            updateCharacter(
                              char.id,
                              'visual_bible',
                              e.target.value,
                            )
                          }
                          placeholder="Otomatis terisi saat generate cerita dari ide..."
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-700 leading-relaxed focus:outline-none focus:border-slate-900"
                        />
                      </div>

                      <div className="pt-1 border-t border-slate-100">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                          <label className="block text-[11px] font-medium text-slate-600">
                            Kunci Pakaian Lengkap (Atasan · Celana/Rok · Sepatu/Sandal · Aksesoris)
                          </label>
                          <button
                            type="button"
                            onClick={() => toggleCharacterOutfitLock(char.id)}
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded border transition-colors whitespace-nowrap ${
                              char.outfit_locked !== false
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            {char.outfit_locked !== false ? (
                              <Lock className="w-2.5 h-2.5 text-amber-300" />
                            ) : (
                              <Unlock className="w-2.5 h-2.5 text-slate-400" />
                            )}
                            <span>
                              {char.outfit_locked !== false
                                ? 'Pakaian Lengkap Terkunci'
                                : 'Pakaian Bebas'}
                            </span>
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={char.outfit_dna || ''}
                          onChange={(e) =>
                            updateCharacter(
                              char.id,
                              'outfit_dna',
                              e.target.value,
                            )
                          }
                          placeholder="Top: cream knit sweater; Bottom: knee-length dark navy denim skirt; Footwear: white low-top canvas sneakers; Accessories: thin gold wristwatch."
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-700 leading-relaxed focus:outline-none focus:border-slate-900"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TAB 3: KARAKTER TETAP (MAIN KARAKTER & PEMERAN BERULANG LINTAS VIDEO) */}
        {activeTab === 'recurring' && (
          <div className="p-5 sm:p-6 space-y-5">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-100">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Karakter Tetap Lintas Video (Kunci Wajah, Pakaian, Aksesoris, Nama &amp; Suara)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                  Simpan Main Karakter (<span className="font-mono">CHAR_A</span>) dan pemeran tetap lainnya agar <strong className="font-medium text-slate-700">wajah, rambut, pakaian lengkap, aksesoris (kiri/kanan), nama &amp; suaranya</strong> selalu identik di setiap adegan dan 100% cocok dengan foto Karakter Sheet Anda.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleImportAllCharsFromProject}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Ambil dari Proyek Saat Ini</span>
                </button>
                <button
                  type="button"
                  disabled={refiningRecurringDna}
                  onClick={handleRefineRecurringDna}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-amber-300 hover:bg-amber-200 disabled:opacity-50 rounded-md whitespace-nowrap"
                >
                  {refiningRecurringDna ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {refiningRecurringDna
                      ? 'Merapikan DNA...'
                      : 'Rapikan DNA ke English'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleApplyRecurringToCurrentProject}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
                >
                  <UserCheck className="w-3.5 h-3.5 text-amber-400" />
                  <span>Terapkan ke Proyek Ini</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {ALL_CHARACTER_SLOT_IDS.map(
                (slotId) => {
                  const slot = recurringCast.slots[slotId];
                  if (!slot) return null;
                  const isMain = slotId === 'char_a';
                  return (
                    <div
                      key={slotId}
                      className={`rounded-lg border p-4 space-y-3 ${
                        slot.pinned
                          ? 'border-amber-300 bg-amber-50/25'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-slate-900">
                            {RECURRING_SLOT_TITLES[slotId]}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {slot.pinned
                              ? 'Terkunci permanen untuk setiap video baru'
                              : isMain
                                ? 'Aktifkan jika Main Karakter selalu sama'
                                : 'Kosongkan/matikan jika boleh berganti tiap cerita'}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => togglePinRecurringSlot(slotId)}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                            slot.pinned
                              ? 'bg-slate-900 text-white border-slate-900'
                              : 'bg-white text-slate-700 border-slate-300 hover:border-slate-500'
                          }`}
                        >
                          {slot.pinned ? (
                            <>
                              <Lock className="w-3 h-3 text-amber-400" />
                              <span>Dipakai Setiap Video</span>
                            </>
                          ) : (
                            <>
                              <Plus className="w-3 h-3 text-slate-500" />
                              <span>Aktifkan Tetap</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Nama Karakter
                          </label>
                          <input
                            type="text"
                            value={slot.name}
                            onChange={(e) =>
                              updateRecurringSlot(slotId, 'name', e.target.value)
                            }
                            placeholder={
                              isMain
                                ? 'cth: Mas Raka / Kamu'
                                : 'cth: Pak Slamet / Mbak Dinda'
                            }
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Peran / Ciri Khas di Channel
                          </label>
                          <input
                            type="text"
                            value={slot.role}
                            onChange={(e) =>
                              updateRecurringSlot(slotId, 'role', e.target.value)
                            }
                            placeholder="cth: Kurir paket jujur / Detektif kampus"
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-slate-900"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Gaya Suara
                          </label>
                          <input
                            type="text"
                            value={slot.voice_style}
                            onChange={(e) =>
                              updateRecurringSlot(
                                slotId,
                                'voice_style',
                                e.target.value,
                              )
                            }
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-slate-900"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Mesin VO Tetap
                          </label>
                          <select
                            value={slot.vo_provider || ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateRecurringSlot(
                                slotId,
                                'vo_provider',
                                (val === 'edge_tts' ||
                                val === 'gemini_tts' ||
                                val === 'elevenlabs'
                                  ? val
                                  : undefined) as VoEngineProvider | undefined,
                              );
                            }}
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:outline-none focus:border-slate-900"
                          >
                            <option value="">Ikut Proyek</option>
                            <option value="edge_tts">Edge-TTS (Gratis)</option>
                            <option value="gemini_tts">
                              Gemini Speech (AI Studio TTS)
                            </option>
                            <option value="elevenlabs">ElevenLabs API</option>
                          </select>
                        </div>
                      </div>

                      <div
                        className={`rounded-lg border p-2.5 space-y-1 ${
                          slot.vo_provider === 'gemini_tts' ||
                          (!slot.vo_provider && project.vo_provider === 'gemini_tts')
                            ? 'border-amber-300 bg-amber-50/50'
                            : 'border-slate-200 bg-slate-50/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-[11px] font-medium text-slate-900">
                            Suara Gemini Speech Tetap (AI Studio TTS)
                          </label>
                          {(slot.vo_provider === 'gemini_tts' ||
                            (!slot.vo_provider &&
                              project.vo_provider === 'gemini_tts')) && (
                            <span className="text-[10px] font-medium text-amber-700">
                              Aktif
                            </span>
                          )}
                        </div>
                        <select
                          value={
                            slot.gemini_voice ||
                            getDefaultGeminiVoiceForSpeaker(slotId)
                          }
                          onChange={(e) =>
                            updateRecurringSlot(
                              slotId,
                              'gemini_voice',
                              e.target.value as GeminiTtsVoiceName,
                            )
                          }
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                        >
                          {GEMINI_TTS_VOICES.map((gv) => (
                            <option key={gv.name} value={gv.name}>
                              {gv.name} ({gv.gender}) — {gv.tone}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 mb-1">
                            Suara Edge-TTS Tetap ({activeLangMeta.shortCode})
                          </label>
                          {(() => {
                            const activeEdgeVoice =
                              slot.edge_voice ||
                              CURATED_EDGE_VOICES_BY_LANG[activeLanguage][0]?.shortName ||
                              'id-ID-ArdiNeural';
                            const edgePicker = buildEdgeVoicePickerData({
                              activeLanguage,
                              activeLangLabel: activeLangMeta.label,
                              edgeVoices: recurringEdgeVoices,
                              currentVoice: activeEdgeVoice,
                            });
                            return (
                              <SearchableVoicePicker
                                title={`Suara Edge-TTS Tetap · ${slot.name || RECURRING_SLOT_TITLES[slotId]}`}
                                subtitle={`Bahasa aktif: ${activeLangMeta.label} (${activeLangMeta.shortCode})`}
                                value={activeEdgeVoice}
                                placeholder="Cari & pilih suara Edge-TTS..."
                                searchPlaceholder="Cari nama, bahasa, gender (pria/wanita), atau kode..."
                                groups={edgePicker.groups}
                                filterTabs={edgePicker.filterTabs}
                                onChange={(nextVoice) =>
                                  updateRecurringSlot(slotId, 'edge_voice', nextVoice)
                                }
                                onRefresh={refreshRecurringEdgeVoices}
                                refreshing={loadingRecurringEdgeVoices}
                              />
                            );
                          })()}
                        </div>
                        <div className="space-y-1.5">
                          <label className="block text-[11px] font-medium text-slate-600">
                            Voice ID ElevenLabs Tetap
                          </label>
                          {(() => {
                            const elPicker = buildElevenLabsVoicePickerData({
                              elVoices: recurringElVoices,
                              currentVoiceId: slot.voice_id,
                            });
                            return (
                              <SearchableVoicePicker
                                title={`Suara ElevenLabs Tetap · ${slot.name || RECURRING_SLOT_TITLES[slotId]}`}
                                subtitle={
                                  recurringElVoices.length > 0
                                    ? `${recurringElVoices.length} suara akun dimuat`
                                    : 'Suara premade gratis (klik Muat Ulang untuk sinkron akun)'
                                }
                                value={(slot.voice_id || '').trim()}
                                placeholder="Cari & pilih suara ElevenLabs..."
                                searchPlaceholder="Cari nama suara, aksen, gender (pria/wanita), atau voice_id..."
                                groups={elPicker.groups}
                                filterTabs={elPicker.filterTabs}
                                onChange={(nextId) =>
                                  updateRecurringSlot(slotId, 'voice_id', nextId)
                                }
                                onRefresh={refreshRecurringElVoices}
                                refreshing={loadingRecurringElVoices}
                              />
                            );
                          })()}
                          <input
                            type="text"
                            value={slot.voice_id}
                            onChange={(e) =>
                              updateRecurringSlot(
                                slotId,
                                'voice_id',
                                e.target.value,
                              )
                            }
                            placeholder="Atau tempel voice_id manual..."
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-800 focus:outline-none focus:border-slate-900"
                          />
                        </div>
                      </div>

                      {/* Character Sheet Upload & Gemini Vision DNA Extraction */}
                      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 p-3 space-y-2.5">
                        <input
                          ref={(el) => {
                            sheetInputsRef.current[slotId] = el;
                          }}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              void handleUploadCharacterSheet(slotId, file);
                            }
                            e.target.value = '';
                          }}
                        />

                        {slot.reference_sheet_url ? (
                          <div className="flex items-start gap-3">
                            <SceneThumbnail
                              src={slot.reference_sheet_url}
                              alt={`Karakter sheet ${slot.name || slotId}`}
                              filename={slot.reference_sheet_url}
                              backupKey={makeCharSheetBackupKey(slotId)}
                              uploadKey={`char_sheet_${slotId}`}
                              onRecoveredUrl={(newUrl) => {
                                updateRecurringSlot(slotId, 'reference_sheet_url', newUrl);
                              }}
                              compact
                              className="w-20 h-20 rounded-lg object-contain bg-white border border-slate-200 shrink-0"
                            />
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-800">
                                  <ImageIcon className="w-3.5 h-3.5 text-amber-600" />
                                  <span>Karakter Sheet Terpasang</span>
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={analyzingSheetSlotId === slotId}
                                    onClick={() =>
                                      sheetInputsRef.current[slotId]?.click()
                                    }
                                    className="px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded whitespace-nowrap"
                                  >
                                    Ganti Sheet
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveCharacterSheet(slotId)}
                                    aria-label={`Hapus sheet ${slotId}`}
                                    className="p-1 text-slate-400 hover:text-red-600 rounded"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              {sheetSummaryBySlot[slotId] && (
                                <p className="text-[11px] text-slate-600 leading-snug">
                                  {sheetSummaryBySlot[slotId]}
                                </p>
                              )}

                              <button
                                type="button"
                                disabled={analyzingSheetSlotId === slotId}
                                onClick={() =>
                                  handleReanalyzeCharacterSheet(slotId)
                                }
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-amber-950 bg-amber-300 hover:bg-amber-200 disabled:opacity-60 rounded-md whitespace-nowrap"
                              >
                                {analyzingSheetSlotId === slotId ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Eye className="w-3 h-3" />
                                )}
                                <span>
                                  {analyzingSheetSlotId === slotId
                                    ? 'Gemini membaca sheet...'
                                    : 'Buat Ulang DNA dari Sheet (Gemini)'}
                                </span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                            <div className="space-y-0.5">
                              <div className="text-[11px] font-semibold text-slate-800">
                                Karakter Sheet Referensi (Ambil Wajah, Pakaian &amp; Aksesoris)
                              </div>
                              <p className="text-[11px] text-slate-500 leading-snug">
                                Upload gambar karakter — Gemini otomatis membaca ciri wajah, rambut/hijab, pakaian lengkap (atasan, bawahan, sepatu) &amp; sisi kiri/kanan aksesoris agar 100% cocok saat dipakai di Google Flow.
                              </p>
                            </div>
                            <button
                              type="button"
                              disabled={analyzingSheetSlotId === slotId}
                              onClick={() => sheetInputsRef.current[slotId]?.click()}
                              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-md whitespace-nowrap shrink-0"
                            >
                              {analyzingSheetSlotId === slotId ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Upload className="w-3.5 h-3.5 text-amber-400" />
                              )}
                              <span>
                                {analyzingSheetSlotId === slotId
                                  ? 'Gemini Menganalisis...'
                                  : 'Upload Sheet → DNA'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 mb-1">
                          DNA Wajah, Rambut, Telinga &amp; Detail Badan (Fisik Permanen)
                        </label>
                        <textarea
                          rows={3}
                          value={slot.visual_bible}
                          onChange={(e) =>
                            updateRecurringSlot(
                              slotId,
                              'visual_bible',
                              e.target.value,
                            )
                          }
                          placeholder="Upload karakter sheet di atas agar Gemini mengambil detail wajah & rambut otomatis, atau ketik deskripsi wajah manual..."
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-700 leading-relaxed focus:outline-none focus:border-slate-900"
                        />
                      </div>

                      <div className="pt-2 border-t border-slate-100">
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                          <label className="block text-[11px] font-medium text-slate-700">
                            Kunci Pakaian &amp; Aksesoris Tetap (Atasan · Bawahan · Sepatu · Sisi Kiri/Kanan)
                          </label>
                          <button
                            type="button"
                            onClick={() =>
                              updateRecurringSlot(
                                slotId,
                                'outfit_locked',
                                slot.outfit_locked === false,
                              )
                            }
                            className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded border transition-colors whitespace-nowrap cursor-pointer ${
                              slot.outfit_locked !== false
                                ? 'bg-slate-900 text-white border-slate-900'
                                : 'bg-white text-slate-500 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            {slot.outfit_locked !== false ? (
                              <Lock className="w-2.5 h-2.5 text-amber-300" />
                            ) : (
                              <Unlock className="w-2.5 h-2.5 text-slate-400" />
                            )}
                            <span>
                              {slot.outfit_locked !== false
                                ? 'Pakaian & Aksesoris Terkunci'
                                : 'Bebas Ikut Cerita'}
                            </span>
                          </button>
                        </div>
                        <textarea
                          rows={2}
                          value={slot.outfit_dna || ''}
                          onChange={(e) =>
                            updateRecurringSlot(
                              slotId,
                              'outfit_dna',
                              e.target.value,
                            )
                          }
                          placeholder="TOP: olive-green button-up collared shirt; BOTTOM: dark charcoal trousers; FOOTWEAR: brown leather loafers; ACCESSORIES: thin black rectangular eyeglasses, brown leather watch strictly on LEFT wrist."
                          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-700 leading-relaxed focus:outline-none focus:border-slate-900"
                        />
                      </div>
                    </div>
                  );
                },
              )}
            </div>
          </div>
        )}

        {/* TAB 4: TEMPAT & LATAR BELAKANG */}
        {activeTab === 'locations' && (
          <div className="p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Tempat, Detail Ruangan &amp; Lock DNA Cuaca
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Mengunci bentuk ruangan, letak &amp; jenis lampu, bentuk &amp; posisi jendela, penerangan, tata letak perabot sampai posisi benda kecil (pensil/buku/cangkir), serta cuaca &amp; suasana waktu di Google Flow.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={addLocation}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Tambah Tempat</span>
                </button>
                {locations.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => setAllLocationsLock(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-md whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Kunci Semua</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setAllLocationsLock(false)}
                      className="px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-900 rounded-md whitespace-nowrap"
                    >
                      Buka Semua
                    </button>
                  </>
                )}
              </div>
            </div>

            {locations.length === 0 ? (
              <div className="py-10 px-4 text-center max-w-md mx-auto space-y-2.5">
                <MapPin className="w-6 h-6 text-slate-400 mx-auto" />
                <p className="text-sm font-medium text-slate-800">
                  Belum ada daftar lokasi
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  Lokasi, tata letak benda ruangan, lampu, jendela &amp; cuaca akan otomatis dibuat mengikuti ide ceritamu saat kamu klik <strong className="font-medium text-slate-700">Buat Cerita dari Ide</strong>, atau kamu bisa menambahkannya secara manual sekarang.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {locations.map((loc) => {
                  const locked = Boolean(loc.dna_locked);
                  const weatherLocked = loc.weather_locked !== false;
                  const renameKey = `loc:${loc.id}`;
                  const origLocName = renameOriginals[renameKey];
                  const hasPendingRename =
                    Boolean(origLocName) &&
                    origLocName.trim() !== loc.name.trim();

                  return (
                    <div
                      key={loc.id}
                      className={`rounded-lg border p-4 space-y-3 ${
                        locked
                          ? 'border-emerald-200 bg-emerald-50/25'
                          : 'border-slate-200 bg-white'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-500 uppercase">
                          {loc.id}
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleLocationWeatherLock(loc.id)}
                            title="Kunci cuaca, langit & pencahayaan waktu agar tidak berubah antar adegan"
                            className={`inline-flex items-center gap-1 px-2 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                              locked && weatherLocked
                                ? 'bg-sky-700 text-white border-sky-700'
                                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            <CloudSun className="w-3 h-3" />
                            <span>{locked && weatherLocked ? 'Cuaca Terkunci' : 'Kunci Cuaca'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleLocationDnaLock(loc.id)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap ${
                              locked
                                ? 'bg-emerald-700 text-white border-emerald-700'
                                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-400'
                            }`}
                          >
                            {locked ? (
                              <Lock className="w-3 h-3 text-emerald-200" />
                            ) : (
                              <Unlock className="w-3 h-3 text-slate-400" />
                            )}
                            <span>{locked ? 'Terkunci' : 'Kunci'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => removeLocation(loc.id)}
                            aria-label={`Hapus ${loc.name}`}
                            className="p-1 text-slate-400 hover:text-red-600 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="space-y-2.5">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">
                            Nama Tempat / Lokasi
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={loc.name}
                              onFocus={() =>
                                captureRenameBaseline(renameKey, loc.name)
                              }
                              onChange={(e) =>
                                updateLocation(loc.id, 'name', e.target.value)
                              }
                              placeholder="cth: Ruang Kerja, Kedai Kopi, Dermaga"
                              className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900"
                            />
                            {hasPendingRename && project.scenes.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  applyNameReplaceInScript(
                                    renameKey,
                                    origLocName,
                                    loc.name,
                                  )
                                }
                                className="px-2.5 py-1.5 text-[11px] font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md whitespace-nowrap shrink-0"
                              >
                                Ganti di Naskah
                              </button>
                            )}
                          </div>
                        </div>

                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label className="block text-[11px] font-medium text-slate-500">
                              DNA Ruangan, Lampu, Jendela, Perabot &amp; Benda Kecil (English)
                            </label>
                            <button
                              type="button"
                              onClick={() => handleRegenerateSingleLocation(loc.id)}
                              disabled={regeneratingLocId !== null}
                              title="Buat ulang prompt DNA detail ruangan, lampu, jendela, posisi barang & cuaca sesuai nama tempat"
                              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-300 rounded transition-colors disabled:opacity-50 whitespace-nowrap shrink-0"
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
                              updateLocation(
                                loc.id,
                                'environment_dna',
                                e.target.value,
                              )
                            }
                            placeholder="Detail ruangan (English): arsitektur, cat dinding, lantai, letak & bentuk jendela, letak & jenis lampu + penerangannya, posisi perabot, sampai posisi benda kecil (pensil, buku, gelas, tas)..."
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-700 leading-relaxed focus:outline-none focus:border-slate-900"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-slate-500 mb-1">
                            Kunci Cuaca, Langit &amp; Suasana Waktu (English)
                          </label>
                          <input
                            type="text"
                            value={loc.weather_dna || ''}
                            onChange={(e) =>
                              updateLocation(loc.id, 'weather_dna', e.target.value)
                            }
                            placeholder="cth: Overcast rainy late afternoon, wet window glass, dark gray clouds, cool diffused ambient light"
                            className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-slate-700 focus:outline-none focus:border-slate-900"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Smart Story Idea Generator Modal */}
      {ideaModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="idea-generator-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4"
        >
          <div className="bg-white border border-slate-200 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-4 px-5 sm:px-6 py-4 border-b border-slate-200 bg-slate-50">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <Lightbulb className="w-4 h-4 text-amber-600 shrink-0" />
                  <h3
                    id="idea-generator-modal-title"
                    className="text-base font-semibold text-slate-900"
                  >
                    Generator Ide Cerita Pintar (Gemini AI)
                  </h3>
                </div>
                <p className="text-xs text-slate-500">
                  Pilih kategori, pembawaan konten, format cerita, dan kata kunci (opsional) terlebih dahulu, lalu klik{' '}
                  <strong className="font-medium text-slate-700">Generate Ide</strong> untuk memunculkan pilihan ide dari Gemini AI.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIdeaModalOpen(false)}
                aria-label="Tutup popup ide cerita"
                className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Category Filter & Optional Keyword Bar */}
            <div className="px-5 sm:px-6 py-3.5 border-b border-slate-200 bg-white space-y-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {IDEA_CATEGORY_OPTIONS.map((cat) => {
                  const active = ideaCategory === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      disabled={generatingIdeas}
                      onClick={() => {
                        setIdeaCategory(cat.id);
                      }}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-slate-400 hover:text-slate-900'
                      }`}
                    >
                      {cat.label}
                    </button>
                  );
                })}
              </div>

              {/* Cerita (Ikut Berperan) vs Pendidikan (Memberi Pelajaran) Toggle */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">
                <div className="text-[11px] text-slate-700 leading-snug">
                  <span className="font-semibold text-slate-900">Pembawaan Konten:</span>{' '}
                  {ideaDeliveryStyle === 'story'
                    ? 'Cerita — tokoh ikut berperan & mengalami langsung kejadiannya.'
                    : ideaDeliveryStyle === 'education'
                      ? 'Pendidikan — host/pengajar langsung membedah & memberi pelajaran ke penonton.'
                      : 'Otomatis — pilih Cerita atau Pendidikan (cocok untuk Fakta Unik, Edukasi, Motivasi, Health Talking, Religi, Satir).'}
                </div>
                <div
                  role="group"
                  aria-label="Pembawaan Ide Cerita atau Pendidikan"
                  className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-300 bg-white shrink-0"
                >
                  {(
                    [
                      ['auto', 'Otomatis'],
                      ['story', 'Cerita (Berperan)'],
                      ['education', 'Pendidikan (Mengajar)'],
                    ] as Array<[StoryDeliveryStyle, string]>
                  ).map(([styleId, label]) => {
                    const active = ideaDeliveryStyle === styleId;
                    return (
                      <button
                        key={styleId}
                        type="button"
                        disabled={generatingIdeas}
                        onClick={() => {
                          setIdeaDeliveryStyle(styleId);
                        }}
                        className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-slate-900 text-white'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Format Lepas vs Seri Sekuel (Multi-Episode) */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg bg-amber-50/60 border border-amber-200 px-3 py-2">
                <div className="text-[11px] text-slate-700 leading-snug">
                  <span className="font-semibold text-slate-900">Format Rangkaian:</span>{' '}
                  {ideaSeriesMode === 'sequel'
                    ? `Seri Sekuel (${ideaEpisodeCount} Episode bersambung) — alur terhubung & siap dijadikan beberapa video berurutan.`
                    : 'Cerita Lepas (1 Video) — setiap ide selesai tuntas dalam 1 video.'}
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <div
                    role="group"
                    aria-label="Format Cerita Lepas atau Seri Sekuel"
                    className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-300 bg-white"
                  >
                    {(
                      [
                        ['standalone', '1 Video Lepas'],
                        ['sequel', 'Seri Sekuel (Bersambung)'],
                      ] as Array<[StoryIdeaSeriesMode, string]>
                    ).map(([modeId, label]) => {
                      const active = ideaSeriesMode === modeId;
                      return (
                        <button
                          key={modeId}
                          type="button"
                          disabled={generatingIdeas}
                          onClick={() => {
                            setIdeaSeriesMode(modeId);
                          }}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                            active
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  {ideaSeriesMode === 'sequel' && (
                    <>
                      <div
                        role="group"
                        aria-label="Jumlah Episode Sekuel"
                        className="inline-flex items-center gap-1 p-0.5 rounded-lg border border-slate-300 bg-white"
                      >
                        {[3, 4, 5].map((count) => {
                          const active = ideaEpisodeCount === count;
                          return (
                            <button
                              key={count}
                              type="button"
                              disabled={generatingIdeas}
                              onClick={() => {
                                setIdeaEpisodeCount(count);
                              }}
                              className={`px-2 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                                active
                                  ? 'bg-slate-900 text-white'
                                  : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {count} Ep
                            </button>
                          );
                        })}
                      </div>
                      {onToggleSequelAutoSave && (
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-800 cursor-pointer select-none px-2 py-1 rounded-lg border border-slate-300 bg-white">
                          <input
                            type="checkbox"
                            checked={sequelAutoSave}
                            onChange={(e) => onToggleSequelAutoSave(e.target.checked)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                          />
                          <span>Auto-Simpan Sekuel</span>
                        </label>
                      )}
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                <input
                  type="text"
                  value={ideaKeyword}
                  onChange={(e) => setIdeaKeyword(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !generatingIdeas) {
                      e.preventDefault();
                      void handleFetchIdeas(ideaCategory, true);
                    }
                  }}
                  placeholder="Kata kunci / latar tambahan opsional (cth: Timun Mas, pajak jalan, begadang, tongkrongan)..."
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:outline-none focus:border-slate-900"
                />
                <button
                  type="button"
                  disabled={generatingIdeas}
                  onClick={() =>
                    void handleFetchIdeas(ideaCategory, ideaSuggestions.length > 0)
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {generatingIdeas ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : ideaSuggestions.length > 0 ? (
                    <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  <span>
                    {generatingIdeas
                      ? 'Mencari Ide...'
                      : ideaSuggestions.length > 0
                        ? 'Generate Ide Baru'
                        : 'Generate Ide'}
                  </span>
                </button>
              </div>

              {pinnedRecurringSlots.length > 0 && (
                <label className="inline-flex items-center gap-2 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeRecurringInIdeas}
                    disabled={generatingIdeas}
                    onChange={(e) => {
                      setIncludeRecurringInIdeas(e.target.checked);
                    }}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-slate-900"
                  />
                  <span>
                    Libatkan Karakter Tetap (
                    <strong className="font-medium text-slate-800">
                      {pinnedRecurringSlots
                        .map((s) => s.name || s.id.toUpperCase())
                        .join(', ')}
                    </strong>
                    ) ke dalam ide — biarkan kosong jika ingin tokoh baru
                  </span>
                </label>
              )}
            </div>

            {/* Modal Body: Ideas Grid */}
            <div className="flex-1 overflow-y-auto p-5 sm:p-6 bg-slate-50/70 space-y-4">
              {ideaError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center justify-between gap-3">
                  <span>{ideaError}</span>
                  <button
                    type="button"
                    onClick={() => void handleFetchIdeas(ideaCategory, false)}
                    className="px-3 py-1 bg-red-700 hover:bg-red-800 text-white rounded-md font-medium whitespace-nowrap shrink-0"
                  >
                    Coba Lagi
                  </button>
                </div>
              )}

              {generatingIdeas && ideaSuggestions.length === 0 ? (
                <div className="py-16 text-center space-y-3">
                  <Loader2 className="w-7 h-7 animate-spin text-amber-600 mx-auto" />
                  <p className="text-sm font-medium text-slate-800">
                    {ideaProgressLabel}
                  </p>
                  <p className="text-xs text-slate-500">
                    Mencakup alur konflik, tokoh, dan hook pembuka yang kuat.
                  </p>
                </div>
              ) : ideaSuggestions.length === 0 ? (
                <div className="py-12 text-center space-y-3.5">
                  <Lightbulb className="w-8 h-8 text-amber-500 mx-auto" />
                  <div className="space-y-1 max-w-md mx-auto">
                    <p className="text-sm font-semibold text-slate-900">
                      Pilih kategori &amp; pengaturan ide di atas terlebih dahulu
                    </p>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Atur kategori cerita, pembawaan konten, format lepas/sekuel, atau tambahkan kata kunci sesuai keinginanmu, lalu tekan tombol di bawah.
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={generatingIdeas}
                    onClick={() => void handleFetchIdeas(ideaCategory, false)}
                    className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-60 rounded-lg transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-4 h-4 text-amber-400" />
                    <span>Generate Ide Cerita (Gemini AI)</span>
                  </button>
                </div>
              ) : (
                <div
                  className={`grid grid-cols-1 md:grid-cols-2 gap-4 transition-opacity ${
                    generatingIdeas ? 'opacity-50 pointer-events-none' : ''
                  }`}
                >
                  {ideaSuggestions.map((item) => {
                    const isMarkedDone = usedIdeaHistory.includes(
                      item.title.trim(),
                    );
                    const modeLabel =
                      item.suggested_narrative_mode === 'third_person'
                        ? 'Orang Ketiga'
                        : item.suggested_narrative_mode === 'first_person'
                          ? 'Orang Pertama'
                          : item.suggested_narrative_mode === 'pov'
                            ? 'POV Kamu'
                            : 'Gaya Bebas';
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-4 flex flex-col justify-between gap-3.5 transition-colors ${
                          isMarkedDone
                            ? 'border-slate-200 bg-slate-100/80 opacity-70'
                            : 'border-slate-200 bg-white hover:border-slate-400 shadow-xs'
                        }`}
                      >
                        <div className="space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-100 text-amber-900 border border-amber-200">
                                {item.genre}
                              </span>
                              {item.episodes && item.episodes.length > 0 && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-900 text-amber-300 border border-slate-900">
                                  Seri {item.episodes.length} Episode
                                </span>
                              )}
                              {item.suggested_delivery_style &&
                                item.suggested_delivery_style !== 'auto' && (
                                  <span
                                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-medium border ${
                                      item.suggested_delivery_style === 'education'
                                        ? 'bg-sky-50 text-sky-900 border-sky-200'
                                        : 'bg-emerald-50 text-emerald-900 border-emerald-200'
                                    }`}
                                  >
                                    {item.suggested_delivery_style === 'education'
                                      ? 'Pendidikan · Memberi Pelajaran'
                                      : 'Cerita · Ikut Berperan'}
                                  </span>
                                )}
                            </div>
                            <span className="text-[11px] font-mono text-slate-500">
                              {isMarkedDone ? 'Sudah pernah ditandai' : modeLabel}
                            </span>
                          </div>

                          <h4
                            dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                            className="text-sm font-semibold text-slate-900 leading-snug"
                          >
                            {item.title}
                          </h4>

                          {item.hook_teaser && (
                            <p
                              dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                              className="text-xs italic text-amber-900 bg-amber-50/80 border-l-2 border-amber-400 pl-2.5 py-1 rounded-r"
                            >
                              &ldquo;{item.hook_teaser}&rdquo;
                            </p>
                          )}

                          <p
                            dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                            className="text-xs text-slate-700 leading-relaxed"
                          >
                            {item.premise}
                          </p>

                          {item.episodes && item.episodes.length > 0 && (
                            <div className="pt-1.5 space-y-1.5">
                              <div className="text-[11px] font-semibold text-slate-900">
                                Rangkaian Episode Sekuel:
                              </div>
                              <div className="space-y-1.5">
                                {item.episodes.map((ep) => (
                                  <div
                                    key={ep.episode_number}
                                    className="rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span
                                        dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                                        className="text-[11px] font-semibold text-slate-900"
                                      >
                                        Ep {ep.episode_number}: {ep.episode_title}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handlePickIdea(item, ep.episode_number)
                                        }
                                        className="px-2 py-0.5 text-[10px] font-semibold text-slate-900 bg-white hover:bg-amber-100 border border-slate-300 rounded-md transition-colors whitespace-nowrap shrink-0"
                                      >
                                        Pakai Ep {ep.episode_number}
                                      </button>
                                    </div>
                                    <p
                                      dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                                      className="text-[11px] text-slate-700 leading-snug"
                                    >
                                      {ep.summary}
                                    </p>
                                    {ep.cliffhanger_hook && (
                                      <p
                                        dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                                        className="text-[10px] italic text-amber-900"
                                      >
                                        {ep.episode_number >= item.episodes!.length
                                          ? 'Resolusi:'
                                          : 'Cliffhanger:'}{' '}
                                        {ep.cliffhanger_hook}
                                      </p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </div>

                        <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleMarkIdeaDone(item)}
                            disabled={isMarkedDone}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                          >
                            <Ban className="w-3 h-3" />
                            <span>{isMarkedDone ? 'Sudah Pernah' : 'Sudah Pernah / Lewati'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handlePickIdea(item, 1)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                          >
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            <span>
                              {item.episodes && item.episodes.length > 0
                                ? 'Mulai dari Episode 1'
                                : 'Gunakan Ide Ini'}
                            </span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Modal Footer */}
            <div className="px-5 sm:px-6 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-2 text-slate-500">
                <span>
                  Riwayat dilewati/terpakai:{' '}
                  <strong className="font-mono text-slate-700">
                    {usedIdeaHistory.length}
                  </strong>{' '}
                  ide
                </span>
                {usedIdeaHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={handleResetIdeaHistory}
                    className="underline text-slate-600 hover:text-slate-900"
                  >
                    Reset Riwayat
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={generatingIdeas}
                  onClick={() => void handleFetchIdeas(ideaCategory, true)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-950 bg-amber-100 hover:bg-amber-200 border border-amber-300 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${generatingIdeas ? 'animate-spin' : ''}`}
                  />
                  <span>Generate Ulang Ide</span>
                </button>
                <button
                  type="button"
                  onClick={() => setIdeaModalOpen(false)}
                  className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  Tutup
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
