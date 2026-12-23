import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioWaveform,
  Clock,
  Gauge,
  Globe,
  Layers,
  Loader2,
  Lock,
  Mic,
  Play,
  RefreshCw,
  Sliders,
  Sparkles,
  Square,
  Trash2,
  Unlock,
  Upload,
  Volume2,
} from 'lucide-react';
import type {
  EdgeTtsVoiceOption,
  ElevenLabsCheckResult,
  ElevenLabsVoiceOption,
  GeminiTtsModelId,
  GeminiTtsVoiceName,
  NarratorVoiceConfig,
  PipelineStepId,
  ServerConfigStatus,
  SpeakerId,
  StoryLanguage,
  StoryProject,
  VoEngineProvider,
} from '../types/project';
import {
  analyzeVoProsodyWithGemini,
  checkElevenLabsConnection,
  enhanceVoScriptWithGemini,
  fetchEdgeTtsVoices,
  fetchElevenLabsVoices,
  generateEdgeTts,
  generateElevenLabsTts,
  generateGeminiTts,
  generateGeminiTtsBatch,
  uploadLineAudio,
} from '../lib/api';
import {
  clampEdgePitch,
  clampEdgeRate,
  clampEdgeVolume,
  EDGE_PROSODY_PRESETS,
  formatEdgePitch,
  formatEdgeRate,
  formatEdgeVolume,
  getDefaultEdgeProfileForSpeaker,
  getEdgeSampleSentence,
  syncCharactersEdgeVoicesForLanguage,
  syncNarratorEdgeVoiceForLanguage,
} from '../lib/edgeTtsVoices';
import {
  buildEdgeVoicePickerData,
  buildElevenLabsVoicePickerData,
} from '../lib/voicePickerOptions';
import { SearchableVoicePicker } from './SearchableVoicePicker';
import {
  buildDefaultGeminiStyleInstruction,
  buildVoiceFingerprint,
  collectVoiceMismatchLines,
  estimateLineDuration,
  GEMINI_EXPRESSION_TAGS,
  GEMINI_TTS_VOICES,
  getDefaultGeminiVoiceForSpeaker,
  getLanguageMeta,
  getLineVoiceMismatchReason,
  getSpeakerVoProvider,
  getVoProviderLabel,
  SPEAKER_LABELS,
  SUPPORTED_LANGUAGES,
} from '../lib/projectHelpers';
import { getSfxAudioUrl, getSfxPreset } from '../lib/sfxLibrary';

interface VoiceoverStepProps {
  project: StoryProject;
  serverStatus: ServerConfigStatus | null;
  onChangeProject: (next: StoryProject) => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  onGoToStep: (step: PipelineStepId) => void;
}

const ELEVENLABS_MODELS = [
  {
    id: 'eleven_multilingual_v2',
    label: 'eleven_multilingual_v2 (Intonasi Paling Hangat · 29 Bahasa)',
  },
  {
    id: 'eleven_flash_v2_5',
    label: 'eleven_flash_v2_5 (Kunci Aksen language_code · 32 Bahasa · Hemat)',
  },
  {
    id: 'eleven_turbo_v2_5',
    label: 'eleven_turbo_v2_5 (Kunci Aksen language_code · Seimbang)',
  },
];

const VOICE_PACING_PRESETS = [
  {
    id: 'calm_slow',
    label: 'Sangat Tenang (0.82x)',
    desc: 'Narasi reflektif, haru, Arab/Rusia',
    speed: 0.82,
    stability: 0.68,
    similarity: 0.78,
    style: 0.12,
  },
  {
    id: 'storytelling',
    label: 'Storytelling Alami (0.88x)',
    desc: 'Rekomendasi — santai & tidak buru-buru',
    speed: 0.88,
    stability: 0.62,
    similarity: 0.78,
    style: 0.18,
  },
  {
    id: 'balanced',
    label: 'Santai Normal (0.95x)',
    desc: 'Ritme dialog sehari-hari',
    speed: 0.95,
    stability: 0.56,
    similarity: 0.76,
    style: 0.22,
  },
];

const FREE_TIER_FALLBACK_VOICES: Record<SpeakerId, { id: string; name: string }> = {
  narrator: { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel (Premade Free)' },
  char_a: { id: 'JBFqnCBsd6RMkjVDRZzb', name: 'George (Premade Free)' },
  char_b: { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Sarah (Premade Free)' },
  char_c: { id: 'nPczCjzI2devNBz1zQrb', name: 'Brian (Premade Free)' },
  char_d: { id: 'pFZP5JQG7iQjIQuC4Bku', name: 'Lily (Premade Free)' },
  char_e: { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam (Premade Free)' },
  char_f: { id: 'Xb7hH8MSUJpSbSDYk0k2', name: 'Alice (Premade Free)' },
  char_g: { id: 'cjVigY5qzO86Huf0OWal', name: 'Eric (Premade Free)' },
  char_h: { id: 'cgSgspJ2msm6clMCkdW9', name: 'Jessica (Premade Free)' },
};

const PREFERRED_STORYTELLING_IDS: Record<SpeakerId, string[]> = {
  narrator: [
    'onwK4e9ZLuTAKqWW03F9',
    'nPczCjzI2devNBz1zQrb',
    'JBFqnCBsd6RMkjVDRZzb',
    'pqHfZKP75CvOlQylNhV4',
  ],
  char_a: [
    'JBFqnCBsd6RMkjVDRZzb',
    'nPczCjzI2devNBz1zQrb',
    'onwK4e9ZLuTAKqWW03F9',
    'pqHfZKP75CvOlQylNhV4',
  ],
  char_b: [
    'EXAVITQu4vr4xnSDxMaL',
    'pFZP5JQG7iQjIQuC4Bku',
    'XrExE9yKIg1WjnnlVkGX',
    'Xb7hH8MSUJpSbSDYk0k2',
  ],
  char_c: [
    'nPczCjzI2devNBz1zQrb',
    'onwK4e9ZLuTAKqWW03F9',
    'pqHfZKP75CvOlQylNhV4',
    'cjVigY5qzO86Huf0OWal',
  ],
  char_d: [
    'pFZP5JQG7iQjIQuC4Bku',
    'Xb7hH8MSUJpSbSDYk0k2',
    'hpp4J3VqNfWAUOO0d1Us',
    'EXAVITQu4vr4xnSDxMaL',
  ],
  char_e: [
    'TX3LPaxmHKxFdv7VOQHJ',
    'cjVigY5qzO86Huf0OWal',
    'pqHfZKP75CvOlQylNhV4',
    'JBFqnCBsd6RMkjVDRZzb',
  ],
  char_f: [
    'Xb7hH8MSUJpSbSDYk0k2',
    'cgSgspJ2msm6clMCkdW9',
    'XrExE9yKIg1WjnnlVkGX',
    'EXAVITQu4vr4xnSDxMaL',
  ],
  char_g: [
    'cjVigY5qzO86Huf0OWal',
    'TX3LPaxmHKxFdv7VOQHJ',
    'onwK4e9ZLuTAKqWW03F9',
    'nPczCjzI2devNBz1zQrb',
  ],
  char_h: [
    'cgSgspJ2msm6clMCkdW9',
    'hpp4J3VqNfWAUOO0d1Us',
    'pFZP5JQG7iQjIQuC4Bku',
    'Xb7hH8MSUJpSbSDYk0k2',
  ],
};

const ROGER_VOICE_ID = 'CwhRBWXzGAHq8TQ4Fs17';

export function VoiceoverStep({
  project,
  serverStatus,
  onChangeProject,
  onNotify,
  onGoToStep,
}: VoiceoverStepProps) {
  const [busyLineId, setBusyLineId] = useState<string | null>(null);
  const [testingCharId, setTestingCharId] = useState<SpeakerId | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchMode, setBatchMode] = useState<VoEngineProvider | 'mixed' | null>(
    null,
  );
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
    label: string;
  } | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  const [geminiBatchQuotaSaver, setGeminiBatchQuotaSaver] = useState(true);
  const [cooldownNotice, setCooldownNotice] = useState<string | null>(null);
  const [playingLineId, setPlayingLineId] = useState<string | null>(null);

  const [elVoices, setElVoices] = useState<ElevenLabsVoiceOption[]>([]);
  const [loadingElVoices, setLoadingElVoices] = useState(false);
  const [elVoicesError, setElVoicesError] = useState<string | null>(null);
  const [checkingElKey, setCheckingElKey] = useState(false);
  const [elCheckResult, setElCheckResult] = useState<ElevenLabsCheckResult | null>(
    null,
  );

  const [edgeVoices, setEdgeVoices] = useState<EdgeTtsVoiceOption[]>([]);
  const [loadingEdgeVoices, setLoadingEdgeVoices] = useState(false);
  const [edgeVoicesError, setEdgeVoicesError] = useState<string | null>(null);
  const [analyzingProsody, setAnalyzingProsody] = useState(false);
  const [enhancingExpressive, setEnhancingExpressive] = useState(false);
  const [playingSfxSceneId, setPlayingSfxSceneId] = useState<string | null>(null);

  const projectRef = useRef(project);
  projectRef.current = project;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sfxAudioRef = useRef<HTMLAudioElement | null>(null);
  const cancelBatchRef = useRef(false);
  const uploadInputRef = useRef<Record<string, HTMLInputElement | null>>({});

  const applyProjectUpdate = (updater: (cur: StoryProject) => StoryProject) => {
    const next = updater(projectRef.current);
    projectRef.current = next;
    onChangeProject(next);
    return next;
  };

  const activeLanguage: StoryLanguage = project.language || 'id';
  const activeLangMeta = getLanguageMeta(activeLanguage);

  const hasNarratorLinesInProject =
    (Boolean(project.hook_tts.text.trim()) &&
      project.hook_tts.speaker === 'narrator') ||
    project.scenes.some((sc) =>
      sc.lines.some((ln) => ln.speaker === 'narrator'),
    );
  const showNarratorRow =
    project.include_narrator !== false || hasNarratorLinesInProject;
  const visibleSpeakers: SpeakerId[] = [
    ...(showNarratorRow ? (['narrator'] as SpeakerId[]) : []),
    ...project.characters.map((c) => c.id),
  ];
  const edgeSpeakerCount = visibleSpeakers.filter(
    (sp) => getSpeakerVoProvider(project, sp) === 'edge_tts',
  ).length;
  const geminiSpeakerCount = visibleSpeakers.filter(
    (sp) => getSpeakerVoProvider(project, sp) === 'gemini_tts',
  ).length;
  const elSpeakerCount = visibleSpeakers.filter(
    (sp) => getSpeakerVoProvider(project, sp) === 'elevenlabs',
  ).length;
  const distinctEngineCount = [
    edgeSpeakerCount > 0,
    geminiSpeakerCount > 0,
    elSpeakerCount > 0,
  ].filter(Boolean).length;
  const isMixedEngine = distinctEngineCount > 1;
  const usesEdgeTts = edgeSpeakerCount > 0;
  const usesGeminiTts = geminiSpeakerCount > 0;
  const usesElevenLabs = elSpeakerCount > 0;

  const scriptUsedSpeakers = new Set<SpeakerId>();
  if (project.hook_tts.text.trim()) {
    scriptUsedSpeakers.add(project.hook_tts.speaker);
  }
  for (const sc of project.scenes) {
    for (const ln of sc.lines) {
      if (!ln.audio_locked) {
        scriptUsedSpeakers.add(ln.speaker);
      }
    }
  }
  const activeScriptUsesElevenLabs =
    scriptUsedSpeakers.size > 0
      ? Array.from(scriptUsedSpeakers).some(
          (sp) => getSpeakerVoProvider(project, sp) === 'elevenlabs',
        )
      : usesElevenLabs;
  const engineBatchLabel = isMixedEngine
    ? 'Campuran'
    : usesGeminiTts
      ? 'Gemini Speech'
      : usesElevenLabs
        ? 'ElevenLabs'
        : 'Edge-TTS';
  const effectiveGeminiStyle =
    project.gemini_tts_style?.trim() ||
    buildDefaultGeminiStyleInstruction(project);
  const activeGeminiModel: GeminiTtsModelId =
    project.gemini_tts_model === 'gemini-3.8-flash-lite-tts'
      ? 'gemini-3.8-flash-lite-tts'
      : 'gemini-3.8-flash-tts';

  // ElevenLabs global settings
  const globalSpeed = project.voice_speed ?? 0.88;
  const globalStyle = project.voice_style_exaggeration ?? 0.15;

  // Edge-TTS global prosody settings
  const globalEdgeRate = project.edge_tts_rate ?? -2;
  const globalEdgePitch = project.edge_tts_pitch ?? 0;
  const globalEdgeVolume = project.edge_tts_volume ?? 0;

  const loadElevenLabsVoices = async (silent = false) => {
    setLoadingElVoices(true);
    setElVoicesError(null);
    try {
      const res = await fetchElevenLabsVoices();
      setElVoices(res.voices || []);
      if (!silent) {
        const freeCount = (res.voices || []).filter((v) => v.freeTierSafe).length;
        onNotify(
          `Berhasil memuat ${res.voices.length} suara ElevenLabs (${freeCount} suara gratis/premade siap pakai).`,
          'success',
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal memuat daftar suara ElevenLabs.';
      setElVoicesError(msg);
      if (!silent) onNotify(msg, 'error');
    } finally {
      setLoadingElVoices(false);
    }
  };

  const handleCheckElevenLabsKey = async () => {
    setCheckingElKey(true);
    try {
      const result = await checkElevenLabsConnection(true);
      setElCheckResult(result);
      onNotify(result.diagnosis, result.ok ? 'success' : 'error');
      if (result.voicesOk && elVoices.length === 0) {
        void loadElevenLabsVoices(true);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal menjalankan diagnosa ElevenLabs API Key.';
      setElCheckResult({
        ok: false,
        configured: Boolean(serverStatus?.elevenLabsConfigured),
        keyPreview: '',
        startsWithSk: false,
        voicesOk: false,
        ttsOk: false,
        diagnosis: msg,
      });
      onNotify(msg, 'error');
    } finally {
      setCheckingElKey(false);
    }
  };

  const loadEdgeTtsVoices = async (silent = false) => {
    setLoadingEdgeVoices(true);
    setEdgeVoicesError(null);
    try {
      const res = await fetchEdgeTtsVoices();
      setEdgeVoices(res.voices || []);
      if (!silent) {
        onNotify(
          `Berhasil memuat ${res.voices.length} suara neural Microsoft Edge-TTS.`,
          'success',
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal memuat daftar suara Edge-TTS.';
      setEdgeVoicesError(msg);
      if (!silent) onNotify(msg, 'error');
    } finally {
      setLoadingEdgeVoices(false);
    }
  };

  useEffect(() => {
    void loadEdgeTtsVoices(true);
  }, []);

  useEffect(() => {
    if (serverStatus?.elevenLabsConfigured) {
      void loadElevenLabsVoices(true);
    }
  }, [serverStatus?.elevenLabsConfigured]);

  const stopAudio = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (sfxAudioRef.current) {
      sfxAudioRef.current.pause();
      sfxAudioRef.current = null;
    }
    setPlayingLineId(null);
    setPlayingSfxSceneId(null);
  };

  const togglePlayAudio = (lineId: string, url?: string) => {
    if (!url) return;
    if (playingLineId === lineId) {
      stopAudio();
      return;
    }
    stopAudio();
    const audio = new Audio(url);
    audioRef.current = audio;
    setPlayingLineId(lineId);
    audio.onended = () => setPlayingLineId(null);
    audio.onerror = () => {
      setPlayingLineId(null);
      onNotify('Gagal memutar file audio.', 'error');
    };
    audio.play().catch(() => {
      setPlayingLineId(null);
      onNotify('Browser memblokir pemutaran audio otomatis.', 'error');
    });
  };

  const togglePreviewSceneSfx = (sceneId: string, sfxId?: string) => {
    if (playingSfxSceneId === sceneId) {
      stopAudio();
      return;
    }
    const url = getSfxAudioUrl(sfxId);
    if (!url) return;
    stopAudio();
    const audio = new Audio(url);
    audio.volume = 0.65;
    sfxAudioRef.current = audio;
    setPlayingSfxSceneId(sceneId);
    audio.onended = () => setPlayingSfxSceneId(null);
    audio.onerror = () => setPlayingSfxSceneId(null);
    audio.play().catch(() => setPlayingSfxSceneId(null));
  };

  const handleSelectEngine = (provider: VoEngineProvider) => {
    let lockedKeptCount = 0;
    applyProjectUpdate((cur) => {
      const curNarrator = buildDefaultNarratorConfig(cur);
      if (curNarrator.voice_locked && curNarrator.vo_provider && curNarrator.vo_provider !== provider) {
        lockedKeptCount += 1;
      }
      const nextCharacters = cur.characters.map((c) => {
        if (c.voice_locked) {
          if (c.vo_provider && c.vo_provider !== provider) {
            lockedKeptCount += 1;
          }
          return c;
        }
        return {
          ...c,
          vo_provider: provider,
        };
      });
      const ensureGeminiStyle =
        provider === 'gemini_tts' && !cur.gemini_tts_style?.trim()
          ? buildDefaultGeminiStyleInstruction(cur)
          : cur.gemini_tts_style;
      return {
        ...cur,
        vo_provider: provider,
        gemini_tts_model: cur.gemini_tts_model || 'gemini-3.8-flash-tts',
        gemini_tts_style: ensureGeminiStyle,
        gemini_expressive_tags:
          provider === 'gemini_tts' ? true : cur.gemini_expressive_tags,
        narrator_voice: curNarrator.voice_locked
          ? curNarrator
          : { ...curNarrator, vo_provider: provider },
        characters: nextCharacters,
      };
    });
    setBatchError(null);
    const providerDesc =
      provider === 'edge_tts'
        ? 'Edge-TTS (Microsoft Neural · Gratis)'
        : provider === 'gemini_tts'
          ? 'Gemini Speech (AI Studio TTS · Ekspresif + Tag Suara)'
          : 'ElevenLabs API';
    onNotify(
      `Semua profil tidak terkunci diatur ke ${providerDesc}${lockedKeptCount > 0 ? ` · ${lockedKeptCount} tokoh terkunci tetap dipertahankan.` : '.'}`,
      'success',
    );
  };

  const handleSelectSpeakerVoProvider = (
    speaker: SpeakerId,
    provider: VoEngineProvider,
  ) => {
    let speakerLabel = SPEAKER_LABELS[speaker];
    applyProjectUpdate((cur) => {
      const ensureGeminiStyle =
        provider === 'gemini_tts' && !cur.gemini_tts_style?.trim()
          ? buildDefaultGeminiStyleInstruction(cur)
          : cur.gemini_tts_style;
      if (speaker === 'narrator') {
        const curNarrator = buildDefaultNarratorConfig(cur);
        speakerLabel = curNarrator.name || 'Narator (Pencerita)';
        return {
          ...cur,
          gemini_tts_model: cur.gemini_tts_model || 'gemini-3.8-flash-tts',
          gemini_tts_style: ensureGeminiStyle,
          narrator_voice: { ...curNarrator, vo_provider: provider },
        };
      }
      const ch = cur.characters.find((c) => c.id === speaker);
      if (ch?.name) speakerLabel = ch.name;
      return {
        ...cur,
        gemini_tts_model: cur.gemini_tts_model || 'gemini-3.8-flash-tts',
        gemini_tts_style: ensureGeminiStyle,
        characters: cur.characters.map((c) =>
          c.id === speaker ? { ...c, vo_provider: provider } : c,
        ),
      };
    });
    setBatchError(null);
    onNotify(
      `Mesin VO ${speakerLabel} diatur ke ${getVoProviderLabel(provider)}.`,
      'success',
    );
  };

  const pickBestFreeVoices = () => {
    const freeList = elVoices.filter((v) => v.freeTierSafe);
    const maleFree = freeList.filter(
      (v) => (v.gender || '').toLowerCase() === 'male',
    );
    const femaleFree = freeList.filter(
      (v) => (v.gender || '').toLowerCase() === 'female',
    );

    const usedIds = new Set<string>();
    const pickVoice = (
      speaker: SpeakerId,
      preferredPool: ElevenLabsVoiceOption[],
      fallback: { id: string; name: string },
    ) => {
      for (const prefId of PREFERRED_STORYTELLING_IDS[speaker]) {
        const exact = freeList.find(
          (v) => v.voice_id === prefId && !usedIds.has(v.voice_id),
        );
        if (exact) {
          usedIds.add(exact.voice_id);
          return { id: exact.voice_id, name: exact.name };
        }
      }
      const fromPool = preferredPool.find(
        (v) => !usedIds.has(v.voice_id) && v.voice_id !== ROGER_VOICE_ID,
      );
      if (fromPool) {
        usedIds.add(fromPool.voice_id);
        return { id: fromPool.voice_id, name: fromPool.name };
      }
      const fromAnyFree = freeList.find((v) => !usedIds.has(v.voice_id));
      if (fromAnyFree) {
        usedIds.add(fromAnyFree.voice_id);
        return { id: fromAnyFree.voice_id, name: fromAnyFree.name };
      }
      return fallback;
    };

    return {
      narrator: pickVoice('narrator', maleFree, FREE_TIER_FALLBACK_VOICES.narrator),
      char_a: pickVoice('char_a', maleFree, FREE_TIER_FALLBACK_VOICES.char_a),
      char_b: pickVoice('char_b', femaleFree, FREE_TIER_FALLBACK_VOICES.char_b),
      char_c: pickVoice('char_c', maleFree, FREE_TIER_FALLBACK_VOICES.char_c),
      char_d: pickVoice('char_d', femaleFree, FREE_TIER_FALLBACK_VOICES.char_d),
      char_e: pickVoice('char_e', maleFree, FREE_TIER_FALLBACK_VOICES.char_e),
      char_f: pickVoice('char_f', femaleFree, FREE_TIER_FALLBACK_VOICES.char_f),
      char_g: pickVoice('char_g', maleFree, FREE_TIER_FALLBACK_VOICES.char_g),
      char_h: pickVoice('char_h', femaleFree, FREE_TIER_FALLBACK_VOICES.char_h),
    };
  };

  const handleApplyFreeTierVoices = () => {
    const picks = pickBestFreeVoices();
    applyProjectUpdate((cur) => {
      const nextVoices = { ...cur.voices };
      if (!cur.narrator_voice?.voice_locked) {
        nextVoices.narrator = picks.narrator.id;
      }
      for (const ch of cur.characters) {
        if (!ch.voice_locked) {
          nextVoices[ch.id] = picks[ch.id].id;
        }
      }
      return {
        ...cur,
        voices: nextVoices,
      };
    });
    setBatchError(null);
    onNotify(
      `Suara gratis ElevenLabs diterapkan ke Narator & tokoh yang tidak terkunci.`,
      'success',
    );
  };

  const handleAutoFitEdgeVoices = () => {
    let totalUpdated = 0;
    applyProjectUpdate((cur) => {
      const lang = cur.language || 'id';
      const { characters: synced, updatedCount } = syncCharactersEdgeVoicesForLanguage(
        cur.characters,
        lang,
      );
      const { narratorVoice: syncedNarrator, updated: narratorUpdated } =
        syncNarratorEdgeVoiceForLanguage(cur.narrator_voice, lang);
      totalUpdated = updatedCount + (narratorUpdated ? 1 : 0);
      if (totalUpdated === 0) return cur;
      return {
        ...cur,
        narrator_voice: syncedNarrator,
        characters: synced,
      };
    });
    if (totalUpdated === 0) {
      onNotify(
        'Semua profil suara (Narator & tokoh) sedang terkunci. Buka kunci jika ingin mengubah otomatis.',
        'error',
      );
      return;
    }
    onNotify(
      `Suara Edge-TTS (${activeLangMeta.label}) dipasangkan ke ${totalUpdated} profil suara yang tidak terkunci.`,
      'success',
    );
  };

  const handleSelectLanguage = (langCode: StoryLanguage) => {
    const langMeta = getLanguageMeta(langCode);
    let swappedRoger = false;
    let totalUpdated = 0;

    applyProjectUpdate((cur) => {
      const nextVoices = { ...cur.voices };
      const charA = cur.characters.find((c) => c.id === 'char_a');

      if (
        langCode !== 'en' &&
        !charA?.voice_locked &&
        (nextVoices.char_a || '').trim() === ROGER_VOICE_ID
      ) {
        nextVoices.char_a = FREE_TIER_FALLBACK_VOICES.char_a.id;
        swappedRoger = true;
      }

      const nextModel =
        !cur.voice_model_locked && langCode !== 'en'
          ? 'eleven_flash_v2_5'
          : cur.elevenlabs_model_id;

      const { characters: syncedChars, updatedCount } =
        syncCharactersEdgeVoicesForLanguage(cur.characters, langCode, {
          forceLocaleMatch: true,
        });
      const { narratorVoice: syncedNarrator, updated: narratorUpdated } =
        syncNarratorEdgeVoiceForLanguage(cur.narrator_voice, langCode, {
          forceLocaleMatch: true,
        });
      totalUpdated = updatedCount + (narratorUpdated ? 1 : 0);

      return {
        ...cur,
        language: langCode,
        voice_speed: cur.voice_speed ?? langMeta.defaultSpeed,
        elevenlabs_model_id: nextModel,
        voices: nextVoices,
        narrator_voice: syncedNarrator,
        characters: syncedChars,
      };
    });

    onNotify(
      `Bahasa VO diatur ke ${langMeta.label} (${langMeta.shortCode})${
        totalUpdated > 0 ? ` · ${totalUpdated} suara Edge-TTS otomatis disesuaikan.` : ''
      }${swappedRoger ? ' Roger diganti ke George.' : ''}`,
      'success',
    );
  };

  const buildDefaultNarratorConfig = (
    proj: StoryProject = projectRef.current,
  ): NarratorVoiceConfig => {
    const lang = proj.language || 'id';
    const def = getDefaultEdgeProfileForSpeaker(lang, 'narrator');
    return (
      proj.narrator_voice || {
        name: 'Narator (Pencerita)',
        voice_style: 'Warm, natural storyteller narration',
        gemini_voice: 'Charon',
        voice_locked: false,
        voice_stability: 0.65,
        voice_similarity: 0.85,
        voice_speed: 0.88,
        voice_seed: 1001,
        edge_voice: def.voice,
        edge_rate: def.rate,
        edge_pitch: def.pitch,
        edge_volume: 0,
      }
    );
  };

  const applyEdgeProsodyPreset = (preset: (typeof EDGE_PROSODY_PRESETS)[number]) => {
    applyProjectUpdate((cur) => {
      const curNarrator = buildDefaultNarratorConfig(cur);
      return {
        ...cur,
        edge_tts_rate: preset.rate,
        edge_tts_pitch: preset.pitch,
        edge_tts_volume: preset.volume,
        narrator_voice: curNarrator.voice_locked
          ? curNarrator
          : {
              ...curNarrator,
              edge_rate: undefined,
              edge_pitch: undefined,
              edge_volume: undefined,
            },
        characters: cur.characters.map((c) =>
          c.voice_locked
            ? c
            : {
                ...c,
                edge_rate: undefined,
                edge_pitch: undefined,
                edge_volume: undefined,
              },
        ),
        hook_tts: {
          ...cur.hook_tts,
          edge_rate: undefined,
          edge_pitch: undefined,
          edge_volume: undefined,
        },
        scenes: cur.scenes.map((scene) => ({
          ...scene,
          lines: scene.lines.map((line) =>
            line.audio_locked
              ? line
              : {
                  ...line,
                  edge_rate: undefined,
                  edge_pitch: undefined,
                  edge_volume: undefined,
                },
          ),
        })),
      };
    });
    onNotify(
      `Preset Edge-TTS "${preset.label}" diterapkan ke Global & semua baris yang tidak terkunci (Rate ${formatEdgeRate(preset.rate)}, Pitch ${formatEdgePitch(preset.pitch)}, Vol ${formatEdgeVolume(preset.volume)}).`,
      'success',
    );
  };

  const resetAllUnlockedLineProsodyToGlobal = () => {
    applyProjectUpdate((cur) => {
      const curNarrator = buildDefaultNarratorConfig(cur);
      return {
        ...cur,
        narrator_voice: curNarrator.voice_locked
          ? curNarrator
          : {
              ...curNarrator,
              edge_rate: undefined,
              edge_pitch: undefined,
              edge_volume: undefined,
            },
        characters: cur.characters.map((c) =>
          c.voice_locked
            ? c
            : {
                ...c,
                edge_rate: undefined,
                edge_pitch: undefined,
                edge_volume: undefined,
              },
        ),
        hook_tts: {
          ...cur.hook_tts,
          edge_rate: undefined,
          edge_pitch: undefined,
          edge_volume: undefined,
          prosody_note: undefined,
        },
        scenes: cur.scenes.map((scene) => ({
          ...scene,
          lines: scene.lines.map((line) =>
            line.audio_locked
              ? line
              : {
                  ...line,
                  edge_rate: undefined,
                  edge_pitch: undefined,
                  edge_volume: undefined,
                  prosody_note: undefined,
                },
          ),
        })),
      };
    });
    onNotify(
      `Semua baris & profil suara yang tidak terkunci sekarang mengikuti Kontrol Edge-TTS Global (${formatEdgeRate(globalEdgeRate)} · ${formatEdgePitch(globalEdgePitch)} · ${formatEdgeVolume(globalEdgeVolume)}).`,
      'success',
    );
  };

  const resetSingleLineEdgeProsody = (targetId: string) => {
    applyProjectUpdate((cur) => {
      if (targetId === 'hook_tts') {
        return {
          ...cur,
          hook_tts: {
            ...cur.hook_tts,
            edge_rate: undefined,
            edge_pitch: undefined,
            edge_volume: undefined,
            prosody_note: undefined,
          },
        };
      }
      return {
        ...cur,
        scenes: cur.scenes.map((scene) => ({
          ...scene,
          lines: scene.lines.map((line) =>
            line.line_id === targetId
              ? {
                  ...line,
                  edge_rate: undefined,
                  edge_pitch: undefined,
                  edge_volume: undefined,
                  prosody_note: undefined,
                }
              : line,
          ),
        })),
      };
    });
  };

  const applyPacingPreset = (preset: (typeof VOICE_PACING_PRESETS)[number]) => {
    applyProjectUpdate((cur) => {
      const curNarrator = buildDefaultNarratorConfig(cur);
      return {
        ...cur,
        voice_speed: preset.speed,
        voice_style_exaggeration: preset.style,
        narrator_voice: curNarrator.voice_locked
          ? curNarrator
          : {
              ...curNarrator,
              voice_stability: preset.stability,
              voice_similarity: preset.similarity,
              voice_speed: undefined,
            },
        characters: cur.characters.map((c) =>
          c.voice_locked
            ? c
            : {
                ...c,
                voice_stability: preset.stability,
                voice_similarity: preset.similarity,
                voice_speed: undefined,
              },
        ),
      };
    });
    onNotify(
      `Preset ElevenLabs "${preset.label}" diterapkan ke Narator & tokoh yang tidak terkunci.`,
      'success',
    );
  };

  const updateVoiceId = (speaker: SpeakerId, voiceId: string) => {
    applyProjectUpdate((cur) => ({
      ...cur,
      voices: {
        ...cur.voices,
        [speaker]: voiceId,
      },
    }));
  };

  const updateEdgeVoice = (speaker: SpeakerId, edgeVoice: string) => {
    applyProjectUpdate((cur) => {
      if (speaker === 'narrator') {
        const curNarrator = buildDefaultNarratorConfig(cur);
        return {
          ...cur,
          narrator_voice: { ...curNarrator, edge_voice: edgeVoice },
        };
      }
      return {
        ...cur,
        characters: cur.characters.map((c) =>
          c.id === speaker ? { ...c, edge_voice: edgeVoice } : c,
        ),
      };
    });
  };

  const updateGeminiVoice = (
    speaker: SpeakerId,
    geminiVoice: GeminiTtsVoiceName,
  ) => {
    applyProjectUpdate((cur) => {
      if (speaker === 'narrator') {
        const curNarrator = buildDefaultNarratorConfig(cur);
        return {
          ...cur,
          narrator_voice: { ...curNarrator, gemini_voice: geminiVoice },
        };
      }
      return {
        ...cur,
        characters: cur.characters.map((c) =>
          c.id === speaker ? { ...c, gemini_voice: geminiVoice } : c,
        ),
      };
    });
  };

  const handleEnhanceExpressiveScript = async () => {
    setEnhancingExpressive(true);
    try {
      const res = await enhanceVoScriptWithGemini({
        project: projectRef.current,
      });
      const lineMap = new Map(
        (res.lines || []).map((l) => [l.line_id, l.text]),
      );
      let updatedCount = 0;
      applyProjectUpdate((cur) => ({
        ...cur,
        gemini_expressive_tags: true,
        gemini_tts_style:
          res.gemini_tts_style ||
          cur.gemini_tts_style ||
          buildDefaultGeminiStyleInstruction(cur),
        hook_tts: res.hook_text
          ? {
              ...cur.hook_tts,
              text: res.hook_text,
              audio_url: undefined,
              duration_sec: undefined,
              rendered_voice: undefined,
            }
          : cur.hook_tts,
        scenes: cur.scenes.map((sc) => ({
          ...sc,
          lines: sc.lines.map((ln) => {
            if (ln.audio_locked) return ln;
            const enriched = lineMap.get(ln.line_id);
            if (!enriched || enriched.trim() === ln.text.trim()) return ln;
            updatedCount += 1;
            return {
              ...ln,
              text: enriched.trim(),
              audio_url: undefined,
              duration_sec: undefined,
              rendered_voice: undefined,
            };
          }),
        })),
      }));
      onNotify(
        `Tag ekspresi (<gasp>, <chuckle>, <cheer>, <pff>, <tsk>) & Style Instruction disusun ke ${updatedCount} baris VO. Siap dirender dengan Gemini Speech!`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal menyusun tag ekspresi & Style Instruction.',
        'error',
      );
    } finally {
      setEnhancingExpressive(false);
    }
  };

  const appendExpressionTagToLine = (targetId: string, tag: string) => {
    applyProjectUpdate((cur) => {
      if (targetId === 'hook_tts') {
        const nextText = `${cur.hook_tts.text.trim()} ${tag}`.trim();
        return {
          ...cur,
          hook_tts: {
            ...cur.hook_tts,
            text: nextText,
          },
        };
      }
      return {
        ...cur,
        scenes: cur.scenes.map((sc) => ({
          ...sc,
          lines: sc.lines.map((ln) =>
            ln.line_id === targetId
              ? {
                  ...ln,
                  text: `${ln.text.trim()} ${tag}`.trim(),
                }
              : ln,
          ),
        })),
      };
    });
  };

  const updateEdgeProsodyField = (
    speaker: SpeakerId,
    field: 'edge_rate' | 'edge_pitch' | 'edge_volume',
    rawVal: string,
  ) => {
    let nextNum: number | undefined;
    if (rawVal.trim() !== '') {
      const parsed = Number(rawVal);
      if (Number.isFinite(parsed)) {
        nextNum =
          field === 'edge_rate'
            ? clampEdgeRate(parsed, 0)
            : field === 'edge_pitch'
              ? clampEdgePitch(parsed, 0)
              : clampEdgeVolume(parsed, 0);
      }
    }
    applyProjectUpdate((cur) => {
      if (speaker === 'narrator') {
        const curNarrator = buildDefaultNarratorConfig(cur);
        return {
          ...cur,
          narrator_voice: { ...curNarrator, [field]: nextNum },
        };
      }
      return {
        ...cur,
        characters: cur.characters.map((c) =>
          c.id === speaker ? { ...c, [field]: nextNum } : c,
        ),
      };
    });
  };

  const updateVoiceSetting = (
    speaker: SpeakerId,
    field: 'voice_stability' | 'voice_similarity' | 'voice_speed' | 'voice_seed',
    value: number | undefined,
  ) => {
    applyProjectUpdate((cur) => {
      if (speaker === 'narrator') {
        const curNarrator = buildDefaultNarratorConfig(cur);
        return {
          ...cur,
          narrator_voice: { ...curNarrator, [field]: value },
        };
      }
      return {
        ...cur,
        characters: cur.characters.map((c) =>
          c.id === speaker ? { ...c, [field]: value } : c,
        ),
      };
    });
  };

  const toggleCharacterVoiceLock = (speaker: SpeakerId) => {
    if (speaker === 'narrator') {
      let nextLocked = false;
      applyProjectUpdate((cur) => {
        const curNarrator = buildDefaultNarratorConfig(cur);
        nextLocked = !curNarrator.voice_locked;
        return {
          ...cur,
          narrator_voice: { ...curNarrator, voice_locked: nextLocked },
        };
      });
      onNotify(
        nextLocked
          ? 'Suara & pengaturan Narator dikunci.'
          : 'Kunci suara Narator dibuka.',
        'success',
      );
      return;
    }
    let charName = String(speaker);
    let nextLocked = false;
    applyProjectUpdate((cur) => {
      const charObj = cur.characters.find((c) => c.id === speaker);
      charName = charObj?.name || speaker;
      nextLocked = !charObj?.voice_locked;
      return {
        ...cur,
        characters: cur.characters.map((c) =>
          c.id === speaker ? { ...c, voice_locked: nextLocked } : c,
        ),
      };
    });
    onNotify(
      nextLocked
        ? `Suara & pengaturan ${charName} dikunci.`
        : `Kunci suara ${charName} dibuka.`,
      'success',
    );
  };

  const setAllVoiceLock = (locked: boolean) => {
    applyProjectUpdate((cur) => {
      const curNarrator = buildDefaultNarratorConfig(cur);
      return {
        ...cur,
        voice_model_locked: locked,
        narrator_voice: { ...curNarrator, voice_locked: locked },
        characters: cur.characters.map((c) => ({ ...c, voice_locked: locked })),
      };
    });
    onNotify(
      locked
        ? 'Seluruh profil suara (Narator, Tokoh A–D & model) dikunci.'
        : 'Kunci suara Narator & seluruh tokoh dibuka.',
      'success',
    );
  };

  const toggleLineAudioLock = (sceneId: string, lineId: string) => {
    applyProjectUpdate((cur) => ({
      ...cur,
      scenes: cur.scenes.map((scene) =>
        scene.scene_id === sceneId
          ? {
              ...scene,
              lines: scene.lines.map((line) =>
                line.line_id === lineId
                  ? { ...line, audio_locked: !line.audio_locked }
                  : line,
              ),
            }
          : scene,
      ),
    }));
  };

  const updateHookSpeaker = (speaker: SpeakerId) => {
    applyProjectUpdate((cur) => ({
      ...cur,
      hook_tts: {
        ...cur.hook_tts,
        speaker,
        audio_url: undefined,
        duration_sec: undefined,
        rendered_voice: undefined,
      },
    }));
  };

  const updateLineSpeaker = (
    sceneId: string,
    lineId: string,
    speaker: SpeakerId,
  ) => {
    applyProjectUpdate((cur) => ({
      ...cur,
      scenes: cur.scenes.map((scene) =>
        scene.scene_id === sceneId
          ? {
              ...scene,
              lines: scene.lines.map((line) =>
                line.line_id === lineId
                  ? {
                      ...line,
                      speaker,
                      audio_url: undefined,
                      duration_sec: undefined,
                      audio_locked: false,
                      rendered_voice: undefined,
                    }
                  : line,
              ),
            }
          : scene,
      ),
    }));
  };

  const handleDeleteLine = (sceneId: string, lineId: string) => {
    if (playingLineId === lineId) {
      stopAudio();
    }
    applyProjectUpdate((cur) => ({
      ...cur,
      scenes: cur.scenes.map((scene) =>
        scene.scene_id === sceneId
          ? {
              ...scene,
              lines: scene.lines.filter((line) => line.line_id !== lineId),
              extra_images: scene.extra_images?.map((ex) =>
                ex.line_id === lineId ? { ...ex, line_id: undefined } : ex,
              ),
            }
          : scene,
      ),
    }));
    onNotify(`Baris VO ${lineId} dihapus.`, 'success');
  };

  const handleClearHook = () => {
    if (playingLineId === 'hook_tts') {
      stopAudio();
    }
    applyProjectUpdate((cur) => ({
      ...cur,
      hook_tts: {
        ...cur.hook_tts,
        text: '',
        audio_url: undefined,
        audio_file: undefined,
        duration_sec: undefined,
        rendered_voice: undefined,
        edge_rate: undefined,
        edge_pitch: undefined,
        edge_volume: undefined,
        prosody_note: undefined,
      },
    }));
    onNotify('Baris Hook Pembuka dihapus dari VO.', 'success');
  };

  const updateLineEdgeProsody = (
    targetId: string,
    field: 'edge_rate' | 'edge_pitch' | 'edge_volume',
    rawVal: string,
  ) => {
    let nextNum: number | undefined;
    if (rawVal.trim() !== '') {
      const parsed = Number(rawVal);
      if (Number.isFinite(parsed)) {
        nextNum =
          field === 'edge_rate'
            ? clampEdgeRate(parsed, 0)
            : field === 'edge_pitch'
              ? clampEdgePitch(parsed, 0)
              : clampEdgeVolume(parsed, 0);
      }
    }
    applyProjectUpdate((cur) => {
      if (targetId === 'hook_tts') {
        return {
          ...cur,
          hook_tts: {
            ...cur.hook_tts,
            [field]: nextNum,
          },
        };
      }
      return {
        ...cur,
        scenes: cur.scenes.map((scene) => ({
          ...scene,
          lines: scene.lines.map((line) =>
            line.line_id === targetId ? { ...line, [field]: nextNum } : line,
          ),
        })),
      };
    });
  };

  const handleAnalyzeProsodyWithGemini = async () => {
    setAnalyzingProsody(true);
    try {
      const res = await analyzeVoProsodyWithGemini({
        project: projectRef.current,
      });
      const lineMap = new Map((res.lines || []).map((l) => [l.line_id, l]));
      let updatedLines = 0;

      applyProjectUpdate((cur) => ({
        ...cur,
        hook_tts: res.hook_tts
          ? {
              ...cur.hook_tts,
              edge_rate: clampEdgeRate(res.hook_tts.edge_rate, -4),
              edge_pitch: clampEdgePitch(res.hook_tts.edge_pitch, 0),
              edge_volume: clampEdgeVolume(res.hook_tts.edge_volume, 0),
              prosody_note: res.hook_tts.prosody_note || cur.hook_tts.prosody_note,
            }
          : cur.hook_tts,
        scenes: cur.scenes.map((scene) => ({
          ...scene,
          lines: scene.lines.map((line) => {
            const p = lineMap.get(line.line_id);
            if (!p) return line;
            updatedLines += 1;
            return {
              ...line,
              edge_rate: clampEdgeRate(p.edge_rate, -4),
              edge_pitch: clampEdgePitch(p.edge_pitch, 0),
              edge_volume: clampEdgeVolume(p.edge_volume, 0),
              prosody_note: p.prosody_note || line.prosody_note,
            };
          }),
        })),
      }));

      onNotify(
        `Gemini mengkalibrasi Rate/Pitch/Volume untuk ${updatedLines} baris + Hook sesuai emosi & gaya bicara tokoh. Klik "Render Ulang Semua" untuk menerapkan ke audio.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error
          ? err.message
          : 'Gagal menganalisis nada & tempo VO dengan Gemini.',
        'error',
      );
    } finally {
      setAnalyzingProsody(false);
    }
  };

  const getSpeakerVoiceProfile = (speaker: SpeakerId, proj: StoryProject) => {
    if (speaker === 'narrator') {
      const def = getDefaultEdgeProfileForSpeaker(
        proj.language || 'id',
        'narrator',
      );
      return (
        proj.narrator_voice || {
          name: 'Narator (Pencerita)',
          voice_style: 'Warm, steady, third-person storyteller narration',
          gemini_voice: 'Charon' as const,
          voice_locked: false,
          voice_stability: 0.65,
          voice_similarity: 0.85,
          voice_speed: 0.88,
          voice_seed: 1001,
          edge_voice: def.voice,
          edge_rate: def.rate,
          edge_pitch: def.pitch,
          edge_volume: 0,
        }
      );
    }
    return proj.characters.find((c) => c.id === speaker);
  };

  const resolveLineEdgeParams = (
    speaker: SpeakerId,
    proj: StoryProject,
    lineProsody?: {
      edge_rate?: number;
      edge_pitch?: number;
      edge_volume?: number;
    },
  ) => {
    const lang = proj.language || 'id';
    const profile = getSpeakerVoiceProfile(speaker, proj);
    const def = getDefaultEdgeProfileForSpeaker(lang, speaker);
    return {
      voice: (profile?.edge_voice || def.voice).trim(),
      rate:
        lineProsody?.edge_rate ?? profile?.edge_rate ?? proj.edge_tts_rate ?? -2,
      pitch:
        lineProsody?.edge_pitch ??
        profile?.edge_pitch ??
        proj.edge_tts_pitch ??
        0,
      volume:
        lineProsody?.edge_volume ??
        profile?.edge_volume ??
        proj.edge_tts_volume ??
        0,
    };
  };

  const handleTestCharacterVoice = async (speaker: SpeakerId) => {
    const curProj = projectRef.current;
    const speakerProvider = getSpeakerVoProvider(curProj, speaker);
    const profile = getSpeakerVoiceProfile(speaker, curProj);
    const lang = curProj.language || 'id';
    const sampleText = getEdgeSampleSentence(
      lang,
      profile?.name || SPEAKER_LABELS[speaker],
    );
    setTestingCharId(speaker);
    try {
      let audioUrl = '';
      if (speakerProvider === 'edge_tts') {
        const edgeParams = resolveLineEdgeParams(speaker, curProj);
        const res = await generateEdgeTts({
          lineId: `test_${speaker}`,
          text: sampleText,
          voice: edgeParams.voice,
          rate: edgeParams.rate,
          pitch: edgeParams.pitch,
          volume: edgeParams.volume,
          language: lang,
        });
        audioUrl = res.audioUrl;
      } else if (speakerProvider === 'gemini_tts') {
        const gemVoice =
          profile?.gemini_voice || getDefaultGeminiVoiceForSpeaker(speaker);
        const styleToUse =
          curProj.gemini_tts_style?.trim() ||
          buildDefaultGeminiStyleInstruction(curProj);
        const res = await generateGeminiTts({
          lineId: `test_${speaker}`,
          text: `<chuckle> ${sampleText}`,
          voiceName: gemVoice,
          style: styleToUse,
          characterStyle: profile?.voice_style || '',
          model: curProj.gemini_tts_model || 'gemini-3.8-flash-tts',
          language: lang,
          speed: profile?.voice_speed ?? curProj.voice_speed ?? 0.92,
        });
        audioUrl = res.audioUrl;
      } else {
        const effectiveSpeed =
          profile?.voice_speed ?? curProj.voice_speed ?? 0.88;
        const res = await generateElevenLabsTts({
          lineId: `test_${speaker}`,
          text: sampleText,
          voiceId: curProj.voices[speaker] || '',
          modelId: curProj.elevenlabs_model_id,
          languageCode: lang,
          speed: effectiveSpeed,
          stability: profile?.voice_stability ?? 0.62,
          similarityBoost: profile?.voice_similarity ?? 0.78,
          style: curProj.voice_style_exaggeration ?? 0.15,
          seed: profile?.voice_locked ? profile?.voice_seed : undefined,
        });
        audioUrl = res.audioUrl;
      }
      togglePlayAudio(`test_${speaker}`, audioUrl);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal menguji suara.',
        'error',
      );
    } finally {
      setTestingCharId(null);
    }
  };

  const applyAudioResultToProject = (
    targetId: string,
    result: {
      audioUrl: string;
      audioFile: string;
      durationSec: number;
      provider: 'elevenlabs' | 'edge_tts' | 'gemini_tts' | 'gemini_preview' | 'upload';
      renderedVoice?: string;
    },
    currentProj: StoryProject,
  ): StoryProject => {
    if (targetId === 'hook_tts') {
      return {
        ...currentProj,
        hook_tts: {
          ...currentProj.hook_tts,
          audio_url: result.audioUrl,
          audio_file: result.audioFile,
          duration_sec: result.durationSec,
          tts_provider: result.provider,
          ...(result.renderedVoice
            ? { rendered_voice: result.renderedVoice }
            : {}),
        },
      };
    }
    return {
      ...currentProj,
      scenes: currentProj.scenes.map((scene) => ({
        ...scene,
        lines: scene.lines.map((line) =>
          line.line_id === targetId
            ? {
                ...line,
                audio_url: result.audioUrl,
                audio_file: result.audioFile,
                duration_sec: result.durationSec,
                tts_provider: result.provider,
                ...(result.renderedVoice
                  ? { rendered_voice: result.renderedVoice }
                  : {}),
              }
            : line,
        ),
      })),
    };
  };

  const handleGenerateLine = async (
    lineId: string,
    speaker: SpeakerId,
    text: string,
    mode: VoEngineProvider,
    lineProsody?: {
      edge_rate?: number;
      edge_pitch?: number;
      edge_volume?: number;
    },
  ) => {
    setBusyLineId(lineId);
    try {
      const curProj = projectRef.current;
      const lang = curProj.language || 'id';
      const langMeta = getLanguageMeta(lang);
      const profile = getSpeakerVoiceProfile(speaker, curProj);
      if (mode === 'edge_tts') {
        const edgeParams = resolveLineEdgeParams(speaker, curProj, lineProsody);
        const res = await generateEdgeTts({
          lineId,
          text,
          voice: edgeParams.voice,
          rate: edgeParams.rate,
          pitch: edgeParams.pitch,
          volume: edgeParams.volume,
          language: lang,
        });
        const fingerprint = buildVoiceFingerprint(
          'edge_tts',
          speaker,
          edgeParams.voice,
        );
        applyProjectUpdate((latest) =>
          applyAudioResultToProject(
            lineId,
            { ...res, provider: 'edge_tts', renderedVoice: fingerprint },
            latest,
          ),
        );
        onNotify(
          `Audio Edge-TTS (${edgeParams.voice}, Rate ${formatEdgeRate(edgeParams.rate)}, Pitch ${formatEdgePitch(edgeParams.pitch)}) selesai (${res.durationSec} dtk).`,
          'success',
        );
      } else if (mode === 'gemini_tts') {
        const gemVoice =
          profile?.gemini_voice || getDefaultGeminiVoiceForSpeaker(speaker);
        const styleToUse =
          curProj.gemini_tts_style?.trim() ||
          buildDefaultGeminiStyleInstruction(curProj);
        const res = await generateGeminiTts({
          lineId,
          text,
          voiceName: gemVoice,
          style: styleToUse,
          characterStyle: profile?.voice_style || '',
          model: curProj.gemini_tts_model || 'gemini-3.8-flash-tts',
          language: lang,
          speed: profile?.voice_speed ?? curProj.voice_speed ?? 0.92,
        });
        const fingerprint = buildVoiceFingerprint(
          'gemini_tts',
          speaker,
          gemVoice,
        );
        applyProjectUpdate((latest) =>
          applyAudioResultToProject(
            lineId,
            { ...res, provider: 'gemini_tts', renderedVoice: fingerprint },
            latest,
          ),
        );
        onNotify(
          `Audio Gemini Speech (${gemVoice} · ${res.modelUsed || 'gemini-3.8-flash-tts'}) selesai (${res.durationSec} dtk).`,
          'success',
        );
      } else {
        const effectiveSpeed =
          profile?.voice_speed ?? curProj.voice_speed ?? 0.88;
        const elVoiceId = (curProj.voices[speaker] || '').trim();
        const res = await generateElevenLabsTts({
          lineId,
          text,
          voiceId: elVoiceId,
          modelId: curProj.elevenlabs_model_id,
          languageCode: lang,
          speed: effectiveSpeed,
          stability: profile?.voice_stability ?? 0.62,
          similarityBoost: profile?.voice_similarity ?? 0.78,
          style: curProj.voice_style_exaggeration ?? 0.15,
          seed: profile?.voice_locked ? profile?.voice_seed : undefined,
        });
        const fingerprint = buildVoiceFingerprint(
          'elevenlabs',
          speaker,
          elVoiceId,
        );
        applyProjectUpdate((latest) =>
          applyAudioResultToProject(
            lineId,
            { ...res, provider: 'elevenlabs', renderedVoice: fingerprint },
            latest,
          ),
        );
        onNotify(
          `Audio ElevenLabs (${langMeta.shortCode}, ${effectiveSpeed.toFixed(2)}x) selesai (${res.durationSec} dtk).`,
          'success',
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal menghasilkan audio VO.',
        'error',
      );
    } finally {
      setBusyLineId(null);
    }
  };

  type BatchQueueItem = {
    lineId: string;
    speaker: SpeakerId;
    text: string;
    edge_rate?: number;
    edge_pitch?: number;
    edge_volume?: number;
  };

  const isGeminiRateLimitError = (err: unknown): boolean => {
    const raw = err instanceof Error ? err.message : String(err ?? '');
    const lower = raw.toLowerCase();
    return (
      raw.includes('429') ||
      raw.includes('RESOURCE_EXHAUSTED') ||
      lower.includes('batas kuota') ||
      lower.includes('rate limit') ||
      lower.includes('rate exceeded') ||
      lower.includes('terlalu banyak') ||
      raw.includes('503') ||
      lower.includes('lonjakan trafik') ||
      lower.includes('high demand')
    );
  };

  const waitWithCancelCountdown = async (
    seconds: number,
    formatMessage: (remainingSec: number) => string,
  ): Promise<boolean> => {
    const totalSec = Math.max(1, Math.round(seconds));
    for (let rem = totalSec; rem > 0; rem--) {
      if (cancelBatchRef.current) {
        setCooldownNotice(null);
        return false;
      }
      setCooldownNotice(formatMessage(rem));
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    setCooldownNotice(null);
    return !cancelBatchRef.current;
  };

  const getSpeakerFriendlyName = (speaker: SpeakerId, proj: StoryProject): string => {
    if (speaker === 'narrator') {
      return proj.narrator_voice?.name?.trim() || 'Narator';
    }
    const ch = proj.characters.find((c) => c.id === speaker);
    return ch?.name?.trim() || SPEAKER_LABELS[speaker];
  };

  type GeminiSpeakerBatch = {
    speaker: SpeakerId;
    speakerLabel: string;
    voiceName: GeminiTtsVoiceName;
    characterStyle: string;
    speed: number;
    items: BatchQueueItem[];
  };

  const buildGeminiSpeakerBatches = (
    geminiItems: BatchQueueItem[],
    proj: StoryProject,
  ): GeminiSpeakerBatch[] => {
    const MAX_LINES_PER_BATCH = 8;
    const MAX_CHARS_PER_BATCH = 2200;

    // Group by speaker (preserving first-seen order so narrator / char_a / char_b / char_c / char_d stay cleanly separated)
    const speakerOrder: SpeakerId[] = [];
    const grouped = new Map<SpeakerId, BatchQueueItem[]>();
    for (const item of geminiItems) {
      if (!grouped.has(item.speaker)) {
        speakerOrder.push(item.speaker);
        grouped.set(item.speaker, []);
      }
      grouped.get(item.speaker)!.push(item);
    }

    const batches: GeminiSpeakerBatch[] = [];
    for (const speaker of speakerOrder) {
      const items = grouped.get(speaker) || [];
      const profile = getSpeakerVoiceProfile(speaker, proj);
      const voiceName =
        profile?.gemini_voice || getDefaultGeminiVoiceForSpeaker(speaker);
      const characterStyle = profile?.voice_style || '';
      const speed = profile?.voice_speed ?? proj.voice_speed ?? 0.92;
      const speakerLabel = getSpeakerFriendlyName(speaker, proj);

      let chunk: BatchQueueItem[] = [];
      let chunkChars = 0;
      for (const it of items) {
        const nextLen = it.text.trim().length + 10;
        if (
          chunk.length > 0 &&
          (chunk.length >= MAX_LINES_PER_BATCH ||
            chunkChars + nextLen > MAX_CHARS_PER_BATCH)
        ) {
          batches.push({
            speaker,
            speakerLabel,
            voiceName,
            characterStyle,
            speed,
            items: chunk,
          });
          chunk = [];
          chunkChars = 0;
        }
        chunk.push(it);
        chunkChars += nextLen;
      }
      if (chunk.length > 0) {
        batches.push({
          speaker,
          speakerLabel,
          voiceName,
          characterStyle,
          speed,
          items: chunk,
        });
      }
    }

    return batches;
  };

  const runBatchQueue = async (
    queue: BatchQueueItem[],
    forceMode?: VoEngineProvider,
  ) => {
    if (queue.length === 0) return;

    const latestBeforeStart = projectRef.current;
    const queueModes = queue.map(
      (item) => forceMode || getSpeakerVoProvider(latestBeforeStart, item.speaker),
    );
    const hasElInQueue = queueModes.includes('elevenlabs');
    const hasEdgeInQueue = queueModes.includes('edge_tts');
    const hasGeminiInQueue = queueModes.includes('gemini_tts');

    if (hasElInQueue && !serverStatus?.elevenLabsConfigured) {
      const msg =
        'Sebagian baris memakai ElevenLabs, tetapi ELEVENLABS_API_KEY belum terpasang di server. Ubah tokoh ke Gemini Speech / Edge-TTS atau pasang API key terlebih dahulu.';
      setBatchError(msg);
      onNotify(msg, 'error');
      return;
    }

    if (hasElInQueue) {
      const picks = pickBestFreeVoices();
      const healedVoices = { ...latestBeforeStart.voices };
      let healedCount = 0;
      const speakersToHeal: SpeakerId[] = [
        'narrator',
        ...latestBeforeStart.characters.map((c) => c.id),
      ];
      for (const sp of speakersToHeal) {
        const spMode = forceMode || getSpeakerVoProvider(latestBeforeStart, sp);
        if (spMode !== 'elevenlabs') continue;
        const profile = getSpeakerVoiceProfile(sp, latestBeforeStart);
        if (profile?.voice_locked) continue; // Strictly respect Lock Voice!
        const currentId = (healedVoices[sp] || '').trim();
        const matched = elVoices.find((v) => v.voice_id === currentId);
        const isInvalidOrPaid =
          !currentId ||
          currentId.startsWith('REPLACE_WITH_') ||
          (matched && !matched.freeTierSafe);
        if (isInvalidOrPaid) {
          healedVoices[sp] = picks[sp].id;
          healedCount += 1;
        }
      }
      if (healedCount > 0) {
        applyProjectUpdate((cur) => ({ ...cur, voices: healedVoices }));
      }
    }

    const activeQueueEngines = [
      hasEdgeInQueue,
      hasGeminiInQueue,
      hasElInQueue,
    ].filter(Boolean).length;
    const effectiveBatchMode: VoEngineProvider | 'mixed' =
      activeQueueEngines > 1
        ? 'mixed'
        : hasGeminiInQueue
          ? 'gemini_tts'
          : hasElInQueue
            ? 'elevenlabs'
            : 'edge_tts';

    setBatchRunning(true);
    setBatchMode(effectiveBatchMode);
    setCooldownNotice(null);
    let successCount = 0;
    let geminiApiCallsUsed = 0;
    const COOLDOWN_STEPS_SEC = [20, 35, 55];

    try {
      const geminiQueueItems: BatchQueueItem[] = [];
      const nonGeminiQueueItems: BatchQueueItem[] = [];
      for (const item of queue) {
        const curMode = forceMode || getSpeakerVoProvider(projectRef.current, item.speaker);
        if (curMode === 'gemini_tts') {
          geminiQueueItems.push(item);
        } else {
          nonGeminiQueueItems.push(item);
        }
      }

      // 1. Render Edge-TTS & ElevenLabs lines sequentially
      for (let idx = 0; idx < nonGeminiQueueItems.length; idx++) {
        if (cancelBatchRef.current) {
          onNotify(
            `Proses render suara dihentikan setelah ${successCount}/${queue.length} baris.`,
            'error',
          );
          break;
        }
        const item = nonGeminiQueueItems[idx];
        const curProj = projectRef.current;
        const itemMode = forceMode || getSpeakerVoProvider(curProj, item.speaker);
        setBusyLineId(item.lineId);
        setBatchProgress({
          current: successCount + 1,
          total: queue.length,
          label: `${item.lineId === 'hook_tts' ? 'Hook Pembuka' : item.lineId} · ${getVoProviderLabel(itemMode)}`,
        });

        const profile = getSpeakerVoiceProfile(item.speaker, curProj);

        if (itemMode === 'edge_tts') {
          const edgeParams = resolveLineEdgeParams(
            item.speaker,
            curProj,
            item,
          );
          const res = await generateEdgeTts({
            lineId: item.lineId,
            text: item.text,
            voice: edgeParams.voice,
            rate: edgeParams.rate,
            pitch: edgeParams.pitch,
            volume: edgeParams.volume,
            language: curProj.language || 'id',
          });
          const fingerprint = buildVoiceFingerprint(
            'edge_tts',
            item.speaker,
            edgeParams.voice,
          );
          applyProjectUpdate((latest) =>
            applyAudioResultToProject(
              item.lineId,
              { ...res, provider: 'edge_tts', renderedVoice: fingerprint },
              latest,
            ),
          );
        } else {
          const effectiveSpeed =
            profile?.voice_speed ?? curProj.voice_speed ?? 0.88;
          const elVoiceId = (curProj.voices[item.speaker] || '').trim();
          const res = await generateElevenLabsTts({
            lineId: item.lineId,
            text: item.text,
            voiceId: elVoiceId,
            modelId: curProj.elevenlabs_model_id,
            languageCode: curProj.language || 'id',
            speed: effectiveSpeed,
            stability: profile?.voice_stability ?? 0.62,
            similarityBoost: profile?.voice_similarity ?? 0.78,
            style: curProj.voice_style_exaggeration ?? 0.15,
            seed: profile?.voice_locked ? profile?.voice_seed : undefined,
          });
          const fingerprint = buildVoiceFingerprint(
            'elevenlabs',
            item.speaker,
            elVoiceId,
          );
          applyProjectUpdate((latest) =>
            applyAudioResultToProject(
              item.lineId,
              { ...res, provider: 'elevenlabs', renderedVoice: fingerprint },
              latest,
            ),
          );
        }
        successCount += 1;
      }

      // 2. Render Gemini Speech items (Quota-Saver Batch per Character OR Line-by-Line, both with Auto-Cooldown 429)
      if (!cancelBatchRef.current && geminiQueueItems.length > 0) {
        if (geminiBatchQuotaSaver) {
          const speakerBatches = buildGeminiSpeakerBatches(
            geminiQueueItems,
            projectRef.current,
          );

          for (let bIdx = 0; bIdx < speakerBatches.length; bIdx++) {
            if (cancelBatchRef.current) {
              onNotify(
                `Proses render suara dihentikan setelah ${successCount}/${queue.length} baris.`,
                'error',
              );
              break;
            }

            const batch = speakerBatches[bIdx];
            const curProj = projectRef.current;
            const styleToUse =
              curProj.gemini_tts_style?.trim() ||
              buildDefaultGeminiStyleInstruction(curProj);

            setBusyLineId(batch.items[0]?.lineId || null);
            setBatchProgress({
              current: Math.min(queue.length, successCount + 1),
              total: queue.length,
              label: `Batch ${bIdx + 1}/${speakerBatches.length}: ${batch.speakerLabel} (${batch.items.length} baris · 1 request)`,
            });

            let batchRes: Awaited<ReturnType<typeof generateGeminiTtsBatch>> | null = null;
            for (let attempt = 0; attempt <= COOLDOWN_STEPS_SEC.length; attempt++) {
              if (cancelBatchRef.current) break;
              try {
                batchRes = await generateGeminiTtsBatch({
                  items: batch.items.map((it) => ({
                    lineId: it.lineId,
                    text: it.text,
                  })),
                  voiceName: batch.voiceName,
                  style: styleToUse,
                  characterStyle: batch.characterStyle,
                  model: curProj.gemini_tts_model || 'gemini-3.8-flash-tts',
                  language: curProj.language || 'id',
                  speed: batch.speed,
                });
                geminiApiCallsUsed += 1;
                break;
              } catch (err) {
                const canCooldownRetry =
                  isGeminiRateLimitError(err) && attempt < COOLDOWN_STEPS_SEC.length;
                if (!canCooldownRetry) {
                  throw err;
                }
                const waitSec = COOLDOWN_STEPS_SEC[attempt];
                const resumed = await waitWithCancelCountdown(
                  waitSec,
                  (rem) =>
                    `Batas sementara Gemini (429) — jeda otomatis ${rem} dtk sebelum mencoba ulang batch ${batch.speakerLabel} (percobaan ${attempt + 2}/${COOLDOWN_STEPS_SEC.length + 1})...`,
                );
                if (!resumed) break;
              }
            }

            if (cancelBatchRef.current || !batchRes) {
              if (cancelBatchRef.current) {
                onNotify(
                  `Proses render suara dihentikan setelah ${successCount}/${queue.length} baris.`,
                  'error',
                );
              }
              break;
            }

            const fingerprint = buildVoiceFingerprint(
              'gemini_tts',
              batch.speaker,
              batch.voiceName,
            );
            const resultsByLine = batchRes.results || [];
            applyProjectUpdate((latest) => {
              let updated = latest;
              for (const r of resultsByLine) {
                updated = applyAudioResultToProject(
                  r.lineId,
                  {
                    audioUrl: r.audioUrl,
                    audioFile: r.audioFile,
                    durationSec: r.durationSec,
                    provider: 'gemini_tts',
                    renderedVoice: fingerprint,
                  },
                  updated,
                );
              }
              return updated;
            });

            successCount += resultsByLine.length;
            setBatchProgress({
              current: Math.min(queue.length, successCount),
              total: queue.length,
              label: `Selesai batch ${batch.speakerLabel} (${resultsByLine.length} baris dipotong otomatis)`,
            });

            // Short pacing gap between distinct speaker batches to protect Free Tier RPM
            if (bIdx < speakerBatches.length - 1 && !cancelBatchRef.current) {
              const resumed = await waitWithCancelCountdown(
                4,
                (rem) =>
                  `Jeda aman antar karakter (${rem} dtk) sebelum lanjut ke batch ${speakerBatches[bIdx + 1].speakerLabel}...`,
              );
              if (!resumed) {
                onNotify(
                  `Proses render suara dihentikan setelah ${successCount}/${queue.length} baris.`,
                  'error',
                );
                break;
              }
            }
          }
        } else {
          // Line-by-line Gemini Speech mode (with automatic 429 cooldown retry)
          for (let idx = 0; idx < geminiQueueItems.length; idx++) {
            if (cancelBatchRef.current) {
              onNotify(
                `Proses render suara dihentikan setelah ${successCount}/${queue.length} baris.`,
                'error',
              );
              break;
            }
            const item = geminiQueueItems[idx];
            const curProj = projectRef.current;
            const profile = getSpeakerVoiceProfile(item.speaker, curProj);
            const gemVoice =
              profile?.gemini_voice ||
              getDefaultGeminiVoiceForSpeaker(item.speaker);
            const styleToUse =
              curProj.gemini_tts_style?.trim() ||
              buildDefaultGeminiStyleInstruction(curProj);

            setBusyLineId(item.lineId);
            setBatchProgress({
              current: successCount + 1,
              total: queue.length,
              label: `${item.lineId === 'hook_tts' ? 'Hook Pembuka' : item.lineId} · Gemini Speech`,
            });

            let res: Awaited<ReturnType<typeof generateGeminiTts>> | null = null;
            for (let attempt = 0; attempt <= COOLDOWN_STEPS_SEC.length; attempt++) {
              if (cancelBatchRef.current) break;
              try {
                res = await generateGeminiTts({
                  lineId: item.lineId,
                  text: item.text,
                  voiceName: gemVoice,
                  style: styleToUse,
                  characterStyle: profile?.voice_style || '',
                  model: curProj.gemini_tts_model || 'gemini-3.8-flash-tts',
                  language: curProj.language || 'id',
                  speed: profile?.voice_speed ?? curProj.voice_speed ?? 0.92,
                });
                geminiApiCallsUsed += 1;
                break;
              } catch (err) {
                const canCooldownRetry =
                  isGeminiRateLimitError(err) && attempt < COOLDOWN_STEPS_SEC.length;
                if (!canCooldownRetry) {
                  throw err;
                }
                const waitSec = COOLDOWN_STEPS_SEC[attempt];
                const resumed = await waitWithCancelCountdown(
                  waitSec,
                  (rem) =>
                    `Batas sementara Gemini (429) — jeda otomatis ${rem} dtk sebelum lanjut baris ${item.lineId} (percobaan ${attempt + 2}/${COOLDOWN_STEPS_SEC.length + 1})...`,
                );
                if (!resumed) break;
              }
            }

            if (cancelBatchRef.current || !res) {
              if (cancelBatchRef.current) {
                onNotify(
                  `Proses render suara dihentikan setelah ${successCount}/${queue.length} baris.`,
                  'error',
                );
              }
              break;
            }

            const fingerprint = buildVoiceFingerprint(
              'gemini_tts',
              item.speaker,
              gemVoice,
            );
            applyProjectUpdate((latest) =>
              applyAudioResultToProject(
                item.lineId,
                { ...res, provider: 'gemini_tts', renderedVoice: fingerprint },
                latest,
              ),
            );
            successCount += 1;
          }
        }
      }

      if (!cancelBatchRef.current) {
        const modeText =
          effectiveBatchMode === 'mixed'
            ? 'Campuran Multi-Mesin'
            : getVoProviderLabel(effectiveBatchMode);
        const batchSavingsHint =
          geminiBatchQuotaSaver &&
          geminiQueueItems.length > 1 &&
          geminiApiCallsUsed > 0 &&
          geminiApiCallsUsed < geminiQueueItems.length
            ? ` (Mode Hemat Kuota: hanya ${geminiApiCallsUsed} request API untuk ${geminiQueueItems.length} baris Gemini)`
            : '';
        onNotify(
          `${successCount} audio VO (${modeText}, ${activeLangMeta.label}) selesai dirender sesuai profil masing-masing tokoh${batchSavingsHint}.`,
          'success',
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? `Berhenti setelah ${successCount}/${queue.length} baris: ${err.message}`
          : 'Gagal menyelesaikan batch TTS.';
      setBatchError(msg);
      onNotify(msg, 'error');
    } finally {
      setCooldownNotice(null);
      setBusyLineId(null);
      setBatchRunning(false);
      setBatchMode(null);
      setBatchProgress(null);
    }
  };

  const handleBatchGenerate = async (overwriteExisting = false) => {
    setBatchError(null);
    cancelBatchRef.current = false;

    const curProj = projectRef.current;
    const queue: BatchQueueItem[] = [];
    const hookMismatch = Boolean(
      getLineVoiceMismatchReason(curProj.hook_tts, curProj),
    );
    if (
      curProj.hook_tts.text.trim() &&
      (overwriteExisting || !curProj.hook_tts.audio_url || hookMismatch)
    ) {
      queue.push({
        lineId: 'hook_tts',
        speaker: curProj.hook_tts.speaker,
        text: curProj.hook_tts.text,
        edge_rate: curProj.hook_tts.edge_rate,
        edge_pitch: curProj.hook_tts.edge_pitch,
        edge_volume: curProj.hook_tts.edge_volume,
      });
    }
    for (const scene of curProj.scenes) {
      for (const line of scene.lines) {
        const lineMismatch = Boolean(getLineVoiceMismatchReason(line, curProj));
        if (
          !line.audio_locked &&
          (overwriteExisting || !line.audio_url || lineMismatch)
        ) {
          queue.push({
            lineId: line.line_id,
            speaker: line.speaker,
            text: line.text,
            edge_rate: line.edge_rate,
            edge_pitch: line.edge_pitch,
            edge_volume: line.edge_volume,
          });
        }
      }
    }

    if (queue.length === 0) {
      const lockedLinesCount = curProj.scenes.reduce(
        (sum, s) => sum + s.lines.filter((l) => l.audio_locked).length,
        0,
      );
      const msg = overwriteExisting
        ? lockedLinesCount > 0
          ? `Semua ${lockedLinesCount} baris VO sedang dikunci (Final). Klik tombol "Final" pada baris untuk membuka kunci.`
          : 'Tidak ada teks VO untuk dirender.'
        : 'Semua baris VO & Hook sudah memiliki audio yang sesuai Lock Voice & mesin masing-masing tokoh. Klik "Render Ulang Semua" jika ingin memaksa render ulang.';
      setBatchError(msg);
      onNotify(msg, 'error');
      return;
    }

    await runBatchQueue(queue);
  };

  const handleRepairMismatchedVoices = async () => {
    setBatchError(null);
    cancelBatchRef.current = false;
    const curProj = projectRef.current;
    const queue: BatchQueueItem[] = [];

    if (
      curProj.hook_tts.text.trim() &&
      getLineVoiceMismatchReason(curProj.hook_tts, curProj)
    ) {
      queue.push({
        lineId: 'hook_tts',
        speaker: curProj.hook_tts.speaker,
        text: curProj.hook_tts.text,
        edge_rate: curProj.hook_tts.edge_rate,
        edge_pitch: curProj.hook_tts.edge_pitch,
        edge_volume: curProj.hook_tts.edge_volume,
      });
    }

    for (const scene of curProj.scenes) {
      for (const line of scene.lines) {
        if (!line.audio_locked && getLineVoiceMismatchReason(line, curProj)) {
          queue.push({
            lineId: line.line_id,
            speaker: line.speaker,
            text: line.text,
            edge_rate: line.edge_rate,
            edge_pitch: line.edge_pitch,
            edge_volume: line.edge_volume,
          });
        }
      }
    }

    if (queue.length === 0) {
      onNotify(
        'Semua baris yang tidak sesuai sedang dikunci Final, atau suara sudah sinkron.',
        'error',
      );
      return;
    }

    await runBatchQueue(queue);
  };

  const handleUploadAudio = async (
    lineId: string,
    speaker: SpeakerId,
    file: File,
  ) => {
    setBusyLineId(lineId);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Gagal membaca file audio.'));
        reader.readAsDataURL(file);
      });
      const res = await uploadLineAudio(lineId, dataUrl);
      const fingerprint = buildVoiceFingerprint('upload', speaker, 'manual');
      applyProjectUpdate((latest) =>
        applyAudioResultToProject(
          lineId,
          { ...res, provider: 'upload', renderedVoice: fingerprint },
          latest,
        ),
      );
      onNotify(`Audio manual untuk ${lineId} terpasang (${res.durationSec} dtk).`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengunggah file audio.',
        'error',
      );
    } finally {
      setBusyLineId(null);
    }
  };

  if (project.scenes.length === 0) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-lg mx-auto space-y-3">
        <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
          <Volume2 className="w-5 h-5" />
        </div>
        <h2 className="text-base font-semibold text-slate-900">
          Belum ada naskah VO untuk diisi suara
        </h2>
        <p className="text-xs text-slate-500 leading-relaxed">
          Buat cerita dari idemu di Langkah 01 terlebih dahulu agar semua baris dialog &amp; narasi siap diproduksi dengan Edge-TTS atau ElevenLabs API di sini.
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
    <div className="space-y-8">
      {/* Section 1: 2-Engine VO Studio + Character Voice Mapping & Lock */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              03. Pengaturan Suara VO (Edge-TTS · Gemini Speech AI Studio · ElevenLabs)
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Pilih satu mesin untuk semua tokoh atau campurkan per tokoh. Gunakan <strong>Gemini Speech</strong> untuk membacakan Style Instruction &amp; tag ekspresi (<span className="font-mono">&lt;gasp&gt;</span>, <span className="font-mono">&lt;chuckle&gt;</span>, <span className="font-mono">&lt;cheer&gt;</span>, <span className="font-mono">&lt;pff&gt;</span>, <span className="font-mono">&lt;tsk&gt;</span>) secara alami otomatis.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onGoToStep('preview')}
            className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Lanjut ke Pratinjau Interaktif →
          </button>
        </div>

        {/* 4-Mode Primary VO Engine Switcher */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
          <button
            type="button"
            onClick={() => handleSelectEngine('edge_tts')}
            className={`text-left rounded-xl border p-3.5 transition-colors flex items-start gap-2.5 cursor-pointer ${
              !isMixedEngine && usesEdgeTts && !usesGeminiTts && !usesElevenLabs
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-slate-400'
            }`}
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                !isMixedEngine && usesEdgeTts && !usesGeminiTts && !usesElevenLabs
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              <AudioWaveform className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-xs font-semibold">1. Edge-TTS</span>
                <span
                  className={`text-[10px] font-mono font-medium px-1.5 py-0.5 rounded ${
                    !isMixedEngine && usesEdgeTts && !usesGeminiTts && !usesElevenLabs
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-emerald-100 text-emerald-800'
                  }`}
                >
                  Gratis
                </span>
              </div>
              <p
                className={`text-[11px] mt-1 leading-relaxed ${
                  !isMixedEngine && usesEdgeTts && !usesGeminiTts && !usesElevenLabs
                    ? 'text-slate-300'
                    : 'text-slate-500'
                }`}
              >
                Microsoft Neural cepat dengan kontrol Rate, Pitch &amp; Volume.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSelectEngine('gemini_tts')}
            className={`text-left rounded-xl border p-3.5 transition-colors flex items-start gap-2.5 cursor-pointer ${
              !isMixedEngine && usesGeminiTts
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-400'
            }`}
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                !isMixedEngine && usesGeminiTts
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white border border-slate-200 text-amber-600'
              }`}
            >
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-xs font-semibold">2. Gemini Speech</span>
                <span
                  className={`text-[10px] font-mono font-medium px-1.5 py-0.5 rounded ${
                    !isMixedEngine && usesGeminiTts
                      ? 'bg-amber-400/20 text-amber-300'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  AI Studio
                </span>
              </div>
              <p
                className={`text-[11px] mt-1 leading-relaxed ${
                  !isMixedEngine && usesGeminiTts
                    ? 'text-slate-300'
                    : 'text-slate-600'
                }`}
              >
                Ekspresif dgn Style Instruction &amp; tag <span className="font-mono">&lt;gasp&gt;</span>, <span className="font-mono">&lt;chuckle&gt;</span>, <span className="font-mono">&lt;cheer&gt;</span>.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => handleSelectEngine('elevenlabs')}
            className={`text-left rounded-xl border p-3.5 transition-colors flex items-start gap-2.5 cursor-pointer ${
              !isMixedEngine && usesElevenLabs
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-slate-400'
            }`}
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                !isMixedEngine && usesElevenLabs
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              <Mic className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-xs font-semibold">3. ElevenLabs</span>
                <span
                  className={`text-[10px] font-mono font-medium px-1.5 py-0.5 rounded ${
                    serverStatus?.elevenLabsConfigured
                      ? !isMixedEngine && usesElevenLabs
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'bg-emerald-100 text-emerald-800'
                      : !isMixedEngine && usesElevenLabs
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'bg-amber-100 text-amber-800'
                  }`}
                >
                  {serverStatus?.elevenLabsConfigured ? 'Siap' : 'Secrets'}
                </span>
              </div>
              <p
                className={`text-[11px] mt-1 leading-relaxed ${
                  !isMixedEngine && usesElevenLabs
                    ? 'text-slate-300'
                    : 'text-slate-500'
                }`}
              >
                Studio ElevenLabs dengan Speed, Stability &amp; Seed.
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              onNotify(
                isMixedEngine
                  ? `Mode Campuran aktif (${edgeSpeakerCount} Edge-TTS · ${geminiSpeakerCount} Gemini Speech · ${elSpeakerCount} ElevenLabs). Atur tombol mesin di tiap kartu tokoh di bawah.`
                  : 'Untuk mencampur suara, langsung klik tombol Edge-TTS / Gemini / ElevenLabs di masing-masing kartu Narator / Tokoh A–D di bawah.',
                'success',
              );
            }}
            className={`text-left rounded-xl border p-3.5 transition-colors flex items-start gap-2.5 cursor-pointer ${
              isMixedEngine
                ? 'border-slate-900 bg-slate-900 text-white'
                : 'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-slate-400'
            }`}
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isMixedEngine
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              <Sliders className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-xs font-semibold">4. Campuran</span>
                <span
                  className={`text-[10px] font-mono font-medium px-1.5 py-0.5 rounded ${
                    isMixedEngine
                      ? 'bg-amber-400/20 text-amber-300'
                      : 'bg-slate-200 text-slate-700'
                  }`}
                >
                  {isMixedEngine
                    ? `${edgeSpeakerCount}E·${geminiSpeakerCount}G·${elSpeakerCount}EL`
                    : 'Mix Tokoh'}
                </span>
              </div>
              <p
                className={`text-[11px] mt-1 leading-relaxed ${
                  isMixedEngine ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Campurkan Gemini Speech, Edge-TTS &amp; ElevenLabs per tokoh.
              </p>
            </div>
          </button>
        </div>

        {/* Language + Engine-Specific Prosody Studio */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-4 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Language Picker (Syncs Voices & Script Language) */}
            <div className="lg:col-span-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Globe className="w-4 h-4 text-slate-700" />
                  <span>Bahasa Naskah &amp; Suara VO</span>
                </div>
                <span className="font-mono text-[11px] text-emerald-700 font-medium">
                  Aktif: {activeLangMeta.shortCode} ({activeLangMeta.nativeName})
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SUPPORTED_LANGUAGES.map((lang) => {
                  const active = activeLanguage === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => handleSelectLanguage(lang.code)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-slate-900 border-slate-900 text-white'
                          : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400'
                      }`}
                    >
                      {lang.label}{' '}
                      <span
                        className={`font-mono text-[10px] ${
                          active ? 'text-amber-300' : 'text-slate-400'
                        }`}
                      >
                        ({lang.code})
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Memilih bahasa otomatis menyesuaikan daftar &amp; pilihan suara Tokoh A–D yang belum terkunci agar aksen dan pelafalannya cocok dengan naskah {activeLangMeta.label}.
              </p>
            </div>

            {/* Right Column: Edge-TTS Rate/Pitch/Volume AND/OR ElevenLabs Tempo/Style */}
            <div className="lg:col-span-7 lg:border-l lg:border-slate-200 lg:pl-5 space-y-5">
              {usesEdgeTts && (
                <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Sliders className="w-4 h-4 text-amber-600" />
                    <span>Kontrol Edge-TTS Global (Rate · Pitch · Volume)</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {EDGE_PROSODY_PRESETS.map((preset) => {
                      const isCurrent =
                        globalEdgeRate === preset.rate &&
                        globalEdgePitch === preset.pitch &&
                        globalEdgeVolume === preset.volume;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyEdgeProsodyPreset(preset)}
                          title={preset.desc}
                          className={`px-2 py-1 rounded text-[11px] font-medium border transition-colors whitespace-nowrap ${
                            isCurrent
                              ? 'bg-amber-600 border-amber-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  {/* Rate Slider */}
                  <div className="space-y-1 bg-white border border-slate-200 rounded-lg p-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-700">Rate (Tempo)</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatEdgeRate(globalEdgeRate)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-45}
                      max={50}
                      step={2}
                      value={globalEdgeRate}
                      onChange={(e) =>
                        applyProjectUpdate((cur) => ({
                          ...cur,
                          edge_tts_rate: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-slate-900 cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] text-slate-400 font-mono">
                      <span>-45%</span>
                      <span>-2% Alami</span>
                      <span>+50%</span>
                    </div>
                  </div>

                  {/* Pitch Slider */}
                  <div className="space-y-1 bg-white border border-slate-200 rounded-lg p-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-700">Pitch (Nada)</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatEdgePitch(globalEdgePitch)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-30}
                      max={30}
                      step={1}
                      value={globalEdgePitch}
                      onChange={(e) =>
                        applyProjectUpdate((cur) => ({
                          ...cur,
                          edge_tts_pitch: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-slate-900 cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] text-slate-400 font-mono">
                      <span>-30Hz</span>
                      <span>0Hz Alami</span>
                      <span>+30Hz</span>
                    </div>
                  </div>

                  {/* Volume Slider */}
                  <div className="space-y-1 bg-white border border-slate-200 rounded-lg p-2.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-medium text-slate-700">Volume</span>
                      <span className="font-mono font-semibold text-slate-900 tabular-nums">
                        {formatEdgeVolume(globalEdgeVolume)}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-40}
                      max={40}
                      step={2}
                      value={globalEdgeVolume}
                      onChange={(e) =>
                        applyProjectUpdate((cur) => ({
                          ...cur,
                          edge_tts_volume: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-slate-900 cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] text-slate-400 font-mono">
                      <span>-40%</span>
                      <span>+0%</span>
                      <span>+40%</span>
                    </div>
                  </div>
                </div>

                {(() => {
                  const lineOverrideCount =
                    project.scenes.reduce(
                      (sum, sc) =>
                        sum +
                        sc.lines.filter(
                          (ln) =>
                            ln.edge_rate !== undefined ||
                            ln.edge_pitch !== undefined ||
                            ln.edge_volume !== undefined,
                        ).length,
                      0,
                    ) +
                    (project.hook_tts.edge_rate !== undefined ||
                    project.hook_tts.edge_pitch !== undefined ||
                    project.hook_tts.edge_volume !== undefined
                      ? 1
                      : 0);
                  if (lineOverrideCount === 0) return null;
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-950">
                      <span>
                        <strong>{lineOverrideCount} baris VO</strong> saat ini memakai setelan nada khusus per baris (prioritas lebih tinggi dari Global/Tokoh).
                      </span>
                      <button
                        type="button"
                        onClick={resetAllUnlockedLineProsodyToGlobal}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-medium whitespace-nowrap"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Samakan Semua ke Global</span>
                      </button>
                    </div>
                  );
                })()}
                </div>
              )}

              {usesElevenLabs && (
                <div
                  className={`space-y-3 ${
                    usesEdgeTts ? 'pt-4 border-t border-slate-200/80' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <Gauge className="w-4 h-4 text-amber-600" />
                      <span>Tempo Bicara &amp; Intonasi ElevenLabs</span>
                    </div>
                    <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {globalSpeed.toFixed(2)}x
                    </span>
                  </div>

                  <div className="space-y-1">
                    <input
                      type="range"
                      min={0.72}
                      max={1.15}
                      step={0.02}
                      value={globalSpeed}
                      onChange={(e) =>
                        applyProjectUpdate((cur) => ({
                          ...cur,
                          voice_speed: Number(e.target.value),
                        }))
                      }
                      className="w-full accent-slate-900 cursor-pointer"
                    />
                    <div className="flex justify-between text-[10px] text-slate-500 font-mono">
                      <span>0.72x (Pelan Dramatis)</span>
                      <span className="text-emerald-700 font-semibold">
                        0.88x (Pas Bercerita)
                      </span>
                      <span>1.15x (Cepat)</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {VOICE_PACING_PRESETS.map((preset) => {
                      const isCurrent = Math.abs(globalSpeed - preset.speed) < 0.015;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => applyPacingPreset(preset)}
                          title={preset.desc}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors whitespace-nowrap ${
                            isCurrent
                              ? 'bg-amber-600 border-amber-600 text-white'
                              : 'bg-white border-slate-200 text-slate-700 hover:border-slate-400'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-3 pt-0.5">
                    <label
                      htmlFor="voice-style-slider"
                      className="text-[11px] text-slate-600 whitespace-nowrap"
                    >
                      Ekspresi Intonasi ({Math.round(globalStyle * 100)}%)
                    </label>
                    <input
                      id="voice-style-slider"
                      type="range"
                      min={0}
                      max={0.6}
                      step={0.05}
                      value={globalStyle}
                      onChange={(e) =>
                        applyProjectUpdate((cur) => ({
                          ...cur,
                          voice_style_exaggeration: Number(e.target.value),
                        }))
                      }
                      className="flex-1 accent-slate-900 cursor-pointer"
                    />
                  </div>
                </div>
              )}

              {usesGeminiTts && (
                <div className="space-y-3 pt-1 border-t border-slate-200 first:border-t-0 first:pt-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                      <Sparkles className="w-4 h-4 text-amber-600" />
                      <span>Gemini Speech Studio (AI Studio Style Instruction &amp; Tag Ekspresi)</span>
                    </div>
                    <select
                      aria-label="Model Gemini Speech"
                      value={activeGeminiModel}
                      onChange={(e) =>
                        applyProjectUpdate((cur) => ({
                          ...cur,
                          gemini_tts_model: e.target.value as GeminiTtsModelId,
                        }))
                      }
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-mono text-slate-900 focus:outline-none focus:border-slate-900"
                    >
                      <option value="gemini-3.8-flash-tts">
                        gemini-3.8-flash-tts (Ekspresif · Tag Vokal)
                      </option>
                      <option value="gemini-3.8-flash-lite-tts">
                        gemini-3.8-flash-lite-tts (Cepat · Ringan)
                      </option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label
                        htmlFor="gemini-style-instruction"
                        className="text-[11px] font-medium text-slate-700"
                      >
                        Style Instruction (Dikirim otomatis ke Gemini Speech setiap baris VO)
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={enhancingExpressive || batchRunning}
                          onClick={handleEnhanceExpressiveScript}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-md transition-colors cursor-pointer"
                        >
                          {enhancingExpressive ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Sparkles className="w-3 h-3 text-amber-400" />
                          )}
                          <span>
                            {enhancingExpressive
                              ? 'Menyusun Tag & Style...'
                              : 'Auto-Sisipkan Tag Ekspresi & Style'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            applyProjectUpdate((cur) => ({
                              ...cur,
                              gemini_tts_style:
                                buildDefaultGeminiStyleInstruction(cur),
                            }))
                          }
                          className="text-[11px] font-medium text-slate-700 hover:text-slate-950 underline cursor-pointer"
                        >
                          Reset Template
                        </button>
                      </div>
                    </div>
                    <textarea
                      id="gemini-style-instruction"
                      rows={4}
                      value={effectiveGeminiStyle}
                      onChange={(e) =>
                        applyProjectUpdate((cur) => ({
                          ...cur,
                          gemini_tts_style: e.target.value,
                        }))
                      }
                      placeholder='Warm, relaxed and friendly, like chatting with a friend...'
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800 leading-relaxed focus:outline-none focus:border-slate-900"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                    <span className="font-medium text-slate-900">Tag ekspresi didukung:</span>
                    {GEMINI_EXPRESSION_TAGS.map((item) => (
                      <span
                        key={item.tag}
                        title={item.label}
                        className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-800"
                      >
                        {item.tag}
                      </span>
                    ))}
                    <span className="text-[10px] text-slate-500">
                      (otomatis tidak tampil di subtitle video)
                    </span>
                  </div>

                  {(() => {
                    const pendingGeminiItems: BatchQueueItem[] = [];
                    const allGeminiItems: BatchQueueItem[] = [];
                    if (
                      project.hook_tts.text.trim() &&
                      getSpeakerVoProvider(project, project.hook_tts.speaker) === 'gemini_tts'
                    ) {
                      const hookItem: BatchQueueItem = {
                        lineId: 'hook_tts',
                        speaker: project.hook_tts.speaker,
                        text: project.hook_tts.text,
                      };
                      allGeminiItems.push(hookItem);
                      if (
                        !project.hook_tts.audio_url ||
                        Boolean(getLineVoiceMismatchReason(project.hook_tts, project))
                      ) {
                        pendingGeminiItems.push(hookItem);
                      }
                    }
                    for (const sc of project.scenes) {
                      for (const ln of sc.lines) {
                        if (
                          !ln.text.trim() ||
                          getSpeakerVoProvider(project, ln.speaker) !== 'gemini_tts'
                        ) {
                          continue;
                        }
                        const it: BatchQueueItem = {
                          lineId: ln.line_id,
                          speaker: ln.speaker,
                          text: ln.text,
                        };
                        allGeminiItems.push(it);
                        if (
                          !ln.audio_url ||
                          Boolean(getLineVoiceMismatchReason(ln, project))
                        ) {
                          pendingGeminiItems.push(it);
                        }
                      }
                    }
                    const refItems =
                      pendingGeminiItems.length > 0
                        ? pendingGeminiItems
                        : allGeminiItems;
                    const estBatches = buildGeminiSpeakerBatches(refItems, project).length;
                    const uniqueSpeakers = new Set(refItems.map((i) => i.speaker)).size;

                    return (
                      <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-900 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={geminiBatchQuotaSaver}
                            disabled={batchRunning}
                            onChange={(e) => setGeminiBatchQuotaSaver(e.target.checked)}
                            className="rounded border-slate-300 text-slate-900 focus:ring-slate-900 cursor-pointer"
                          />
                          <Layers className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          <span>
                            Mode Hemat Kuota (Batch per Karakter + Auto-Cooldown 429)
                          </span>
                        </label>
                        <span className="text-[11px] text-slate-600">
                          {geminiBatchQuotaSaver && refItems.length > 1
                            ? `Estimasi: ~${estBatches} request API untuk ${refItems.length} baris (${uniqueSpeakers} pembicara) · otomatis potong per baris`
                            : geminiBatchQuotaSaver
                              ? 'Aktif — menggabungkan baris per pembicara (1–4 karakter + Narator) & otomatis jeda saat 429'
                              : `Mode per baris: ${refItems.length} request API (Auto-Cooldown 429 tetap aktif)`}
                        </span>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Action Bar: Engine-Specific Toolbar + Lock All + Batch Render Buttons */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3 flex-1">
            {usesEdgeTts && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleAutoFitEdgeVoices}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>
                    {activeLangMeta.label.toLowerCase().startsWith('bahasa ')
                      ? `Sesuaikan Suara ke ${activeLangMeta.label}`
                      : `Sesuaikan Suara ke Bahasa ${activeLangMeta.label}`}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={loadingEdgeVoices}
                  onClick={() => loadEdgeTtsVoices(false)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {loadingEdgeVoices ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {edgeVoices.length > 0
                      ? `Muat Ulang (${edgeVoices.length} Suara)`
                      : 'Muat Semua Suara Edge-TTS'}
                  </span>
                </button>
                {edgeVoicesError && (
                  <span className="text-xs text-red-700">{edgeVoicesError}</span>
                )}
              </div>
            )}
            {usesElevenLabs && (
              <div className="flex-1 min-w-[240px] max-w-md">
                <div className="flex items-center justify-between mb-1">
                  <label
                    htmlFor="elevenlabs-model-select"
                    className="block text-xs font-medium text-slate-600"
                  >
                    Model ElevenLabs (`model_id`)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      applyProjectUpdate((cur) => ({
                        ...cur,
                        voice_model_locked: !cur.voice_model_locked,
                      }))
                    }
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600 hover:text-slate-900"
                  >
                    {project.voice_model_locked ? (
                      <Lock className="w-3 h-3 text-amber-600" />
                    ) : (
                      <Unlock className="w-3 h-3" />
                    )}
                    <span>
                      {project.voice_model_locked ? 'Model Terkunci' : 'Kunci Model'}
                    </span>
                  </button>
                </div>
                <select
                  id="elevenlabs-model-select"
                  value={project.elevenlabs_model_id}
                  disabled={Boolean(project.voice_model_locked)}
                  onChange={(e) =>
                    applyProjectUpdate((cur) => ({
                      ...cur,
                      elevenlabs_model_id: e.target.value,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed focus:outline-none focus:border-slate-900"
                >
                  {ELEVENLABS_MODELS.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={analyzingProsody || batchRunning}
              onClick={handleAnalyzeProsodyWithGemini}
              title="Gemini membaca teks & gaya bicara tiap tokoh untuk mengatur Rate, Pitch & Volume otomatis per baris"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-amber-950 bg-amber-50 hover:bg-amber-100 border border-amber-200 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {analyzingProsody ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-amber-700" />
              )}
              <span>
                {analyzingProsody
                  ? 'Mengkalibrasi AI...'
                  : '1. Kalibrasi Nada AI'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setAllVoiceLock(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5 text-amber-600" />
              <span>2. Kunci Semua</span>
            </button>
            <button
              type="button"
              onClick={() => setAllVoiceLock(false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Unlock className="w-3.5 h-3.5" />
              <span>Buka</span>
            </button>
            <button
              type="button"
              disabled={
                batchRunning ||
                (activeScriptUsesElevenLabs && !serverStatus?.elevenLabsConfigured)
              }
              onClick={() => handleBatchGenerate(false)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {batchRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
              <span>3. Render Belum Ada ({engineBatchLabel})</span>
            </button>
            <button
              type="button"
              disabled={
                batchRunning ||
                (activeScriptUsesElevenLabs && !serverStatus?.elevenLabsConfigured)
              }
              onClick={() => handleBatchGenerate(true)}
              title="Render ulang semua baris + Hook (yang tidak dikunci Final) memakai mesin & suara masing-masing tokoh"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {batchRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Render Ulang Semua ({engineBatchLabel})</span>
            </button>
          </div>
        </div>

        {/* Live Audio Status + Batch Progress + Inline Error Banner */}
        {(() => {
          const totalSceneLines = project.scenes.reduce((sum, s) => sum + s.lines.length, 0);
          const readySceneLines = project.scenes.reduce(
            (sum, s) => sum + s.lines.filter((l) => Boolean(l.audio_url)).length,
            0,
          );
          const hasHook = Boolean(project.hook_tts.text.trim());
          const hookReady = Boolean(project.hook_tts.audio_url);
          const totalNeeded = totalSceneLines + (hasHook ? 1 : 0);
          const totalReady = readySceneLines + (hasHook && hookReady ? 1 : 0);
          const percent =
            batchProgress && batchProgress.total > 0
              ? Math.round((batchProgress.current / batchProgress.total) * 100)
              : totalNeeded > 0
                ? Math.round((totalReady / totalNeeded) * 100)
                : 0;

          return (
            <div className="space-y-2.5">
              <div
                className={`rounded-lg border px-4 py-3 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${
                  batchRunning
                    ? 'bg-amber-50 border-amber-200 text-amber-950'
                    : totalReady === 0
                      ? 'bg-red-50 border-red-200 text-red-900'
                      : totalReady < totalNeeded
                        ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                }`}
              >
                <div className="space-y-1 flex-1 min-w-0">
                  <div className="font-semibold flex items-center gap-2">
                    {batchRunning && <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />}
                    <span>
                      {batchRunning && batchProgress
                        ? `Sedang merender ${
                            batchMode === 'mixed'
                              ? 'Campuran'
                              : getVoProviderLabel(batchMode || 'edge_tts')
                          } ${batchProgress.current}/${batchProgress.total} (${batchProgress.label}) — jangan pindah tab dulu...`
                        : totalReady === 0
                          ? `Status Audio VO: 0 / ${totalNeeded} siap — render suara dulu agar video MP4 tidak bisu.`
                          : totalReady < totalNeeded
                            ? `Status Audio VO: ${totalReady} / ${totalNeeded} siap (${totalNeeded - totalReady} bagian masih kosong).`
                            : `Status Audio VO Lengkap: ${totalReady} / ${totalNeeded} baris + Hook siap masuk ke video MP4.`}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-black/10 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        batchRunning
                          ? 'bg-amber-600'
                          : totalReady === totalNeeded && totalNeeded > 0
                            ? 'bg-emerald-600'
                            : 'bg-slate-900'
                      }`}
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                </div>
                {batchRunning && (
                  <button
                    type="button"
                    onClick={() => {
                      cancelBatchRef.current = true;
                    }}
                    className="px-2.5 py-1 text-[11px] font-medium bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 rounded-md whitespace-nowrap shrink-0"
                  >
                    Hentikan
                  </button>
                )}
              </div>

              {(() => {
                const mismatches = collectVoiceMismatchLines(project);
                if (mismatches.length === 0) return null;
                const mismatchNeedsEl =
                  mismatches.some(
                    (m) => getSpeakerVoProvider(project, m.speaker) === 'elevenlabs',
                  ) && !serverStatus?.elevenLabsConfigured;
                return (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                      <div className="leading-relaxed">
                        <strong className="font-semibold">
                          Lock Voice Mismatch Terdeteksi ({mismatches.length} baris):
                        </strong>{' '}
                        Ada file audio lama yang pembicara, mesin VO, atau suaranya berbeda dengan profil tokoh saat ini ({mismatches[0].reason}).
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={batchRunning || mismatchNeedsEl}
                      onClick={() => handleRepairMismatchedVoices()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-amber-700 hover:bg-amber-800 disabled:opacity-50 rounded-md whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Render Ulang Suara Belum Sesuai ({mismatches.length})</span>
                    </button>
                  </div>
                );
              })()}

              {cooldownNotice && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-center gap-2.5">
                  <Clock className="w-4 h-4 text-amber-600 shrink-0 animate-pulse" />
                  <div className="leading-relaxed font-medium">{cooldownNotice}</div>
                </div>
              )}

              {batchError && (
                <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <div className="leading-relaxed">{batchError}</div>
                </div>
              )}
            </div>
          );
        })()}

        {/* ElevenLabs Free Tier Helper Bar (Shown when any active speaker uses ElevenLabs) */}
        {usesElevenLabs && (() => {
          const freeVoices = elVoices.filter((v) => v.freeTierSafe);
          const elSpeakerIds = visibleSpeakers.filter(
            (spId) => getSpeakerVoProvider(project, spId) === 'elevenlabs',
          );
          const paidSelected = elSpeakerIds.filter((spId) => {
            const vid = (project.voices[spId] || '').trim();
            if (!vid || vid.startsWith('REPLACE_WITH_')) return true;
            if (elVoices.length === 0) return false;
            const match = elVoices.find((v) => v.voice_id === vid);
            return match ? !match.freeTierSafe : false;
          });

          return (
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
                <div className="flex items-start gap-2 text-xs text-slate-700">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div className="leading-relaxed">
                    <strong className="font-semibold text-slate-900">
                      Tips Akun Gratis ElevenLabs (Bebas Error Creator Tier):
                    </strong>{' '}
                    Akun Free Tier hanya bisa memakai suara bawaan{' '}
                    <span className="font-mono text-slate-800">premade</span>.
                    {elVoices.length > 0 && (
                      <span className="text-emerald-700 font-medium">
                        {' '}
                        Ditemukan {freeVoices.length} suara gratis siap pakai di akun Anda.
                      </span>
                    )}
                    {paidSelected.length > 0 && (
                      <span className="block text-amber-800 font-medium mt-0.5">
                        {paidSelected.length} profil ElevenLabs masih memakai voice_id placeholder/berbayar — klik tombol di samping untuk otomatis ganti ke suara gratis.
                      </span>
                    )}
                    {elVoicesError && (
                      <span className="block text-red-700 mt-0.5">{elVoicesError}</span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={checkingElKey}
                    onClick={handleCheckElevenLabsKey}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    {checkingElKey ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>{checkingElKey ? 'Mengecek Key...' : 'Cek & Diagnosa Key'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleApplyFreeTierVoices}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-emerald-700 hover:bg-emerald-800 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Pasang Suara Gratis Otomatis (Narator + A–D)</span>
                  </button>
                  <button
                    type="button"
                    disabled={loadingElVoices || !serverStatus?.elevenLabsConfigured}
                    onClick={() => loadElevenLabsVoices(false)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-50 rounded-md transition-colors whitespace-nowrap"
                  >
                    {loadingElVoices ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>Muat Suara Akun</span>
                  </button>
                </div>
              </div>

              {elCheckResult && (
                <div
                  className={`rounded-md border px-3 py-2.5 text-xs space-y-1 ${
                    elCheckResult.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                      : 'bg-red-50 border-red-200 text-red-950'
                  }`}
                >
                  <div className="flex flex-wrap items-center gap-2 font-semibold">
                    <span>
                      {elCheckResult.ok
                        ? 'Diagnosa ElevenLabs: Aktif & Siap TTS'
                        : `Diagnosa ElevenLabs: Ditolak${
                            elCheckResult.upstreamStatus
                              ? ` (HTTP ${elCheckResult.upstreamStatus}${
                                  elCheckResult.errorStatus
                                    ? ` · ${elCheckResult.errorStatus}`
                                    : ''
                                })`
                              : ''
                          }`}
                    </span>
                    {elCheckResult.keyPreview && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/5">
                        Key: {elCheckResult.keyPreview}
                      </span>
                    )}
                    {elCheckResult.tier && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/5">
                        Tier: {elCheckResult.tier}
                      </span>
                    )}
                  </div>
                  <p className="leading-relaxed">{elCheckResult.diagnosis}</p>
                  {elCheckResult.rawDetailMessage && !elCheckResult.ok && (
                    <p className="font-mono text-[11px] text-red-800/90 break-words">
                      Pesan asli ElevenLabs: {elCheckResult.rawDetailMessage}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* Per-Character Voice Mapping & Lock (Responsive Cards — Independent Engine per Character) */}
        <div className="space-y-3 pt-1">
          {(() => {
            const narratorProfile = buildDefaultNarratorConfig();
            const voiceRows = [
              ...(showNarratorRow
                ? [
                    {
                      id: 'narrator' as SpeakerId,
                      name: narratorProfile.name || 'Narator (Pencerita)',
                      voice_style:
                        narratorProfile.voice_style ||
                        'Pencerita hangat & jelas (di luar tokoh cerita)',
                      isNarrator: true,
                      vo_provider: narratorProfile.vo_provider,
                      voice_locked: narratorProfile.voice_locked,
                      voice_stability: narratorProfile.voice_stability,
                      voice_similarity: narratorProfile.voice_similarity,
                      voice_seed: narratorProfile.voice_seed,
                      edge_voice: narratorProfile.edge_voice,
                      edge_rate: narratorProfile.edge_rate,
                      edge_pitch: narratorProfile.edge_pitch,
                      edge_volume: narratorProfile.edge_volume,
                      gemini_voice: narratorProfile.gemini_voice,
                    },
                  ]
                : []),
              ...project.characters.map((c) => ({
                ...c,
                id: c.id as SpeakerId,
                isNarrator: false,
              })),
            ];
            return voiceRows.map((char) => {
              const vLocked = Boolean(char.voice_locked);
              const charVoProvider = getSpeakerVoProvider(project, char.id);
              const currentVoiceId = project.voices[char.id] || '';
              const matchedElVoice = elVoices.find(
                (v) => v.voice_id === currentVoiceId.trim(),
              );

              const currentEdgeVoice =
                char.edge_voice ||
                getDefaultEdgeProfileForSpeaker(activeLanguage, char.id).voice;
              const edgePickerData = buildEdgeVoicePickerData({
                activeLanguage,
                activeLangLabel: activeLangMeta.label,
                edgeVoices,
                currentVoice: currentEdgeVoice,
              });
              const elPickerData = buildElevenLabsVoicePickerData({
                elVoices,
                currentVoiceId,
              });
              const isTestingThisChar = testingCharId === char.id;
              const isPlayingTest = playingLineId === `test_${char.id}`;

              return (
                <div
                  key={char.id}
                  className={`rounded-xl border p-4 space-y-3 ${
                    char.isNarrator
                      ? 'border-amber-200 bg-amber-50/30'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`font-mono text-xs font-semibold ${
                            char.isNarrator
                              ? 'text-amber-800'
                              : 'text-slate-600'
                          }`}
                        >
                          {char.id}
                        </span>
                        <span className="font-semibold text-sm text-slate-900">
                          {char.name}
                        </span>
                        {char.isNarrator && (
                          <span className="text-[11px] font-medium text-amber-700">
                            · Pencerita Off-Screen
                          </span>
                        )}
                        <span
                          className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                            charVoProvider === 'elevenlabs'
                              ? 'bg-amber-100 text-amber-800'
                              : charVoProvider === 'gemini_tts'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-sky-100 text-sky-800'
                          }`}
                        >
                          {getVoProviderLabel(charVoProvider)}
                        </span>
                        {vLocked && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                            <Lock className="w-3 h-3" />
                            <span>Terkunci</span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        {char.voice_style}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {/* Per-character Engine Toggle (Mix Edge-TTS, Gemini Speech & ElevenLabs per character) */}
                      <div
                        className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 p-0.5"
                        title={
                          vLocked
                            ? 'Buka kunci voice tokoh dulu untuk mengganti mesin VO'
                            : `Pilih mesin suara khusus untuk ${char.name}`
                        }
                      >
                        <button
                          type="button"
                          disabled={vLocked || batchRunning}
                          onClick={() =>
                            handleSelectSpeakerVoProvider(char.id, 'edge_tts')
                          }
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer ${
                            charVoProvider === 'edge_tts'
                              ? 'bg-slate-900 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <AudioWaveform className="w-3 h-3" />
                          <span>Edge-TTS</span>
                        </button>
                        <button
                          type="button"
                          disabled={vLocked || batchRunning}
                          onClick={() =>
                            handleSelectSpeakerVoProvider(char.id, 'gemini_tts')
                          }
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer ${
                            charVoProvider === 'gemini_tts'
                              ? 'bg-slate-900 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Gemini</span>
                        </button>
                        <button
                          type="button"
                          disabled={vLocked || batchRunning}
                          onClick={() =>
                            handleSelectSpeakerVoProvider(char.id, 'elevenlabs')
                          }
                          className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap disabled:opacity-60 cursor-pointer ${
                            charVoProvider === 'elevenlabs'
                              ? 'bg-slate-900 text-white shadow-xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Mic className="w-3 h-3" />
                          <span>ElevenLabs</span>
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={
                          isTestingThisChar ||
                          batchRunning ||
                          (charVoProvider === 'elevenlabs' &&
                            !serverStatus?.elevenLabsConfigured)
                        }
                        onClick={() => handleTestCharacterVoice(char.id)}
                        title="Dengarkan sampel suara karakter ini dengan mesin & pengaturan aktif"
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap"
                      >
                        {isTestingThisChar ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : isPlayingTest ? (
                          <Square className="w-3 h-3 text-emerald-700" />
                        ) : (
                          <Play className="w-3 h-3 text-slate-700" />
                        )}
                        <span>{isPlayingTest ? 'Stop' : 'Uji Suara'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleCharacterVoiceLock(char.id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          vLocked
                            ? 'bg-slate-900 text-white hover:bg-slate-800'
                            : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                        }`}
                      >
                        {vLocked ? (
                          <Lock className="w-3.5 h-3.5 text-amber-400" />
                        ) : (
                          <Unlock className="w-3.5 h-3.5" />
                        )}
                        <span>{vLocked ? 'Terkunci' : 'Kunci Voice'}</span>
                      </button>
                    </div>
                  </div>

                  {charVoProvider === 'edge_tts' ? (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-1 border-t border-slate-100">
                      <div className="lg:col-span-6 space-y-1">
                        <label className="block text-[11px] font-medium text-slate-500">
                          Suara Edge-TTS ({activeLangMeta.shortCode})
                        </label>
                        <SearchableVoicePicker
                          title={`Suara Edge-TTS · ${char.name}`}
                          subtitle={`Bahasa aktif: ${activeLangMeta.label} (${activeLangMeta.shortCode})`}
                          value={currentEdgeVoice}
                          disabled={vLocked}
                          placeholder="Cari & pilih suara Edge-TTS..."
                          searchPlaceholder="Cari nama, bahasa (Indonesia, Arab, English), gender, atau kode..."
                          groups={edgePickerData.groups}
                          filterTabs={edgePickerData.filterTabs}
                          onChange={(nextVoice) =>
                            updateEdgeVoice(char.id, nextVoice)
                          }
                          onRefresh={() => loadEdgeTtsVoices(false)}
                          refreshing={loadingEdgeVoices}
                        />
                        <div className="text-[11px] font-mono text-slate-400">
                          {currentEdgeVoice}
                        </div>
                      </div>

                      <div className="lg:col-span-6 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-medium text-slate-500">
                            Override Tokoh (Kosong = ikut global)
                          </span>
                          <span className="font-mono text-slate-400">
                            {formatEdgeRate(char.edge_rate ?? globalEdgeRate)} ·{' '}
                            {formatEdgePitch(char.edge_pitch ?? globalEdgePitch)} ·{' '}
                            {formatEdgeVolume(char.edge_volume ?? globalEdgeVolume)}
                          </span>
                        </div>
                        <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                          <div>
                            <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                              Rate (%)
                            </span>
                            <input
                              type="number"
                              min={-50}
                              max={100}
                              step={2}
                              disabled={vLocked}
                              title={`Rate tokoh (%). Kosong = ikut global (${formatEdgeRate(globalEdgeRate)})`}
                              placeholder={`${globalEdgeRate}%`}
                              value={char.edge_rate ?? ''}
                              onChange={(e) =>
                                updateEdgeProsodyField(
                                  char.id,
                                  'edge_rate',
                                  e.target.value,
                                )
                              }
                              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                            />
                          </div>
                          <div>
                            <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                              Pitch (Hz)
                            </span>
                            <input
                              type="number"
                              min={-50}
                              max={50}
                              step={1}
                              disabled={vLocked}
                              title={`Pitch tokoh (Hz). Kosong = ikut global (${formatEdgePitch(globalEdgePitch)})`}
                              placeholder={`${globalEdgePitch}Hz`}
                              value={char.edge_pitch ?? ''}
                              onChange={(e) =>
                                updateEdgeProsodyField(
                                  char.id,
                                  'edge_pitch',
                                  e.target.value,
                                )
                              }
                              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                            />
                          </div>
                          <div>
                            <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                              Volume (%)
                            </span>
                            <input
                              type="number"
                              min={-50}
                              max={50}
                              step={2}
                              disabled={vLocked}
                              title={`Volume tokoh (%). Kosong = ikut global (${formatEdgeVolume(globalEdgeVolume)})`}
                              placeholder={`${globalEdgeVolume}%`}
                              value={char.edge_volume ?? ''}
                              onChange={(e) =>
                                updateEdgeProsodyField(
                                  char.id,
                                  'edge_volume',
                                  e.target.value,
                                )
                              }
                              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : charVoProvider === 'gemini_tts' ? (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-1 border-t border-slate-100">
                      <div className="lg:col-span-6 space-y-1">
                        <label className="block text-[11px] font-medium text-slate-800">
                          Suara Gemini Speech (AI Studio Prebuilt Voice)
                        </label>
                        <select
                          disabled={vLocked}
                          value={
                            char.gemini_voice ||
                            getDefaultGeminiVoiceForSpeaker(char.id)
                          }
                          onChange={(e) =>
                            updateGeminiVoice(
                              char.id,
                              e.target.value as GeminiTtsVoiceName,
                            )
                          }
                          className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-500 focus:outline-none focus:border-slate-900"
                        >
                          {GEMINI_TTS_VOICES.map((gv) => (
                            <option key={gv.name} value={gv.name}>
                              {gv.name} ({gv.gender}) — {gv.tone}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="lg:col-span-6 space-y-1">
                        <span className="block text-[11px] font-medium text-slate-500">
                          Style Instruction &amp; Tag Ekspresi Aktif
                        </span>
                        <div className="rounded-md bg-slate-50 border border-slate-200 px-2.5 py-1.5 text-[11px] text-slate-700 leading-snug">
                          Mengikuti Style Instruction global + nuansa tokoh (<span className="font-medium">{char.voice_style || 'natural storyteller'}</span>). Model: <span className="font-mono">{activeGeminiModel}</span>.
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-1 border-t border-slate-100">
                      <div className="lg:col-span-7 space-y-1.5">
                        <label className="block text-[11px] font-medium text-slate-500">
                          ElevenLabs voice_id
                        </label>
                        <SearchableVoicePicker
                          title={`Suara ElevenLabs · ${char.name}`}
                          subtitle={
                            elVoices.length > 0
                              ? `${elVoices.length} suara akun dimuat`
                              : 'Suara premade gratis (klik Muat Ulang untuk sinkron suara akun)'
                          }
                          value={currentVoiceId.trim()}
                          disabled={vLocked}
                          placeholder="Cari & pilih suara ElevenLabs..."
                          searchPlaceholder="Cari nama suara, aksen, gender (pria/wanita), gratis, atau voice_id..."
                          groups={elPickerData.groups}
                          filterTabs={elPickerData.filterTabs}
                          onChange={(nextId) => updateVoiceId(char.id, nextId)}
                          onRefresh={
                            serverStatus?.elevenLabsConfigured
                              ? () => loadElevenLabsVoices(false)
                              : undefined
                          }
                          refreshing={loadingElVoices}
                          emptyHint="Belum ada suara ElevenLabs dimuat. Pastikan ELEVENLABS_API_KEY aktif lalu klik Muat Ulang."
                        />
                        <input
                          type="text"
                          value={currentVoiceId}
                          disabled={vLocked}
                          onChange={(e) =>
                            updateVoiceId(char.id, e.target.value)
                          }
                          placeholder="Contoh: JBFqnCBsd6RMkjVDRZzb"
                          className="w-full rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-mono text-slate-900 disabled:bg-slate-50 disabled:text-slate-500 disabled:cursor-not-allowed focus:outline-none focus:border-slate-900"
                        />
                        {matchedElVoice && (
                          <div
                            className={`text-[11px] ${
                              matchedElVoice.freeTierSafe
                                ? 'text-emerald-700'
                                : 'text-amber-700'
                            }`}
                          >
                            {matchedElVoice.freeTierSafe
                              ? `✓ ${matchedElVoice.name} · Gratis (Premade)`
                              : `⚠ ${matchedElVoice.name} · Kategori ${matchedElVoice.category}`}
                          </div>
                        )}
                      </div>

                      <div className="lg:col-span-5 space-y-1.5">
                        <label className="block text-[11px] font-medium text-slate-500">
                          Konsistensi (Stab / Sim / Seed)
                        </label>
                        <div className="grid grid-cols-3 gap-2 font-mono text-xs tabular-nums">
                          <div>
                            <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                              Stability
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={1}
                              step={0.05}
                              disabled={vLocked}
                              title="Stability (0.0 - 1.0)"
                              value={char.voice_stability ?? 0.55}
                              onChange={(e) =>
                                updateVoiceSetting(
                                  char.id,
                                  'voice_stability',
                                  Number(e.target.value),
                                )
                              }
                              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                            />
                          </div>
                          <div>
                            <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                              Similarity
                            </span>
                            <input
                              type="number"
                              min={0}
                              max={1}
                              step={0.05}
                              disabled={vLocked}
                              title="Similarity Boost (0.0 - 1.0)"
                              value={char.voice_similarity ?? 0.75}
                              onChange={(e) =>
                                updateVoiceSetting(
                                  char.id,
                                  'voice_similarity',
                                  Number(e.target.value),
                                )
                              }
                              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                            />
                          </div>
                          <div>
                            <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                              Seed
                            </span>
                            <input
                              type="number"
                              min={0}
                              step={1}
                              disabled={vLocked}
                              title="Seed konsistensi ElevenLabs (aktif saat voice dikunci)"
                              placeholder="Seed"
                              value={char.voice_seed ?? ''}
                              onChange={(e) =>
                                updateVoiceSetting(
                                  char.id,
                                  'voice_seed',
                                  e.target.value === ''
                                    ? undefined
                                    : Math.max(
                                        0,
                                        Math.floor(Number(e.target.value)),
                                      ),
                                )
                              }
                              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 disabled:bg-slate-50 disabled:text-slate-500"
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            });
          })()}
        </div>
      </section>

      {/* Section 2: Hook TTS Audio */}
      {(() => {
        const hookVoProvider = getSpeakerVoProvider(
          project,
          project.hook_tts.speaker,
        );
        const hookSpeakerProfile = getSpeakerVoiceProfile(
          project.hook_tts.speaker,
          project,
        );
        const resolvedHookParams = resolveLineEdgeParams(
          project.hook_tts.speaker,
          project,
          project.hook_tts,
        );
        const hookMismatch = getLineVoiceMismatchReason(
          project.hook_tts,
          project,
        );
        const hookDur =
          project.hook_tts.duration_sec ??
          (project.hook_tts.text.trim()
            ? estimateLineDuration(project.hook_tts.text)
            : 0);
        const hasHookProsodyOverride =
          project.hook_tts.edge_rate !== undefined ||
          project.hook_tts.edge_pitch !== undefined ||
          project.hook_tts.edge_volume !== undefined;

        return (
          <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-3.5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-base font-semibold text-slate-900">
                    Audio Hook Pembuka
                  </h3>
                  <span className="font-mono text-[11px] text-slate-500">
                    hook_tts
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>Pembicara:</span>
                  <select
                    aria-label="Pembicara Hook Pembuka"
                    value={project.hook_tts.speaker}
                    onChange={(e) =>
                      updateHookSpeaker(e.target.value as SpeakerId)
                    }
                    className={`rounded border px-2 py-1 text-xs font-medium focus:outline-none focus:border-slate-900 ${
                      project.hook_tts.speaker === 'narrator'
                        ? 'border-amber-200 bg-amber-50 text-amber-950'
                        : 'border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    <option value="narrator">
                      NARATOR · Narator (Pencerita)
                    </option>
                    {project.characters.map((ch) => (
                      <option key={ch.id} value={ch.id}>
                        {ch.id.toUpperCase()} · {ch.name || SPEAKER_LABELS[ch.id]}
                      </option>
                    ))}
                  </select>
                  <span
                    className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                      hookVoProvider === 'elevenlabs'
                        ? 'bg-amber-100 text-amber-800'
                        : hookVoProvider === 'gemini_tts'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-sky-100 text-sky-800'
                    }`}
                  >
                    {getVoProviderLabel(hookVoProvider)}
                  </span>
                  <span className="font-mono text-[11px] text-slate-400">
                    {hookSpeakerProfile?.voice_locked ? '🔒 ' : ''}
                    {hookVoProvider === 'edge_tts'
                      ? resolvedHookParams.voice
                      : hookVoProvider === 'gemini_tts'
                        ? hookSpeakerProfile?.gemini_voice ||
                          getDefaultGeminiVoiceForSpeaker(project.hook_tts.speaker)
                        : project.voices[project.hook_tts.speaker] || '-'}
                  </span>
                </div>
                {project.hook_tts.tts_notes && (
                  <p className="text-[11px] text-slate-500">
                    Catatan: {project.hook_tts.tts_notes}
                  </p>
                )}
              </div>

              <div className="text-right font-mono tabular-nums shrink-0">
                <span
                  className={`text-sm font-semibold ${
                    hookMismatch
                      ? 'text-amber-700'
                      : project.hook_tts.audio_url
                        ? 'text-emerald-700'
                        : 'text-slate-500'
                  }`}
                >
                  {hookDur.toFixed(1)} dtk
                </span>
                <div className="text-[10px] text-slate-400">
                  {hookMismatch
                    ? 'Perlu Render Ulang'
                    : project.hook_tts.audio_url
                      ? project.hook_tts.tts_provider === 'upload'
                        ? 'Unggahan'
                        : getVoProviderLabel(
                            project.hook_tts.tts_provider || 'edge_tts',
                          )
                      : 'Estimasi'}
                </div>
              </div>
            </div>

            <p
              dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
              className="text-sm text-slate-800 leading-relaxed bg-slate-50 rounded-lg p-3.5 border border-slate-100"
            >
              {project.hook_tts.text || '(Belum ada teks hook)'}
            </p>

            {hookVoProvider === 'edge_tts' && (
              <div className="rounded-lg bg-slate-50/80 border border-slate-200/70 p-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-slate-600">
                    Prosodi Hook{' '}
                    <span className="font-mono text-slate-400 font-normal">
                      (Efektif: {formatEdgeRate(resolvedHookParams.rate)} ·{' '}
                      {formatEdgePitch(resolvedHookParams.pitch)} ·{' '}
                      {formatEdgeVolume(resolvedHookParams.volume)})
                    </span>
                  </span>
                  <div className="flex items-center gap-2">
                    {project.hook_tts.prosody_note && (
                      <span className="text-amber-700 font-medium">
                        {project.hook_tts.prosody_note}
                      </span>
                    )}
                    {hasHookProsodyOverride && (
                      <button
                        type="button"
                        onClick={() => resetSingleLineEdgeProsody('hook_tts')}
                        className="text-[11px] font-medium text-slate-700 hover:text-slate-950 underline"
                      >
                        Ikut Profil
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2 max-w-sm font-mono text-xs tabular-nums">
                  <div>
                    <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                      Rate (%)
                    </span>
                    <input
                      type="number"
                      min={-45}
                      max={50}
                      step={2}
                      placeholder={`${hookSpeakerProfile?.edge_rate ?? globalEdgeRate}%`}
                      value={project.hook_tts.edge_rate ?? ''}
                      onChange={(e) =>
                        updateLineEdgeProsody(
                          'hook_tts',
                          'edge_rate',
                          e.target.value,
                        )
                      }
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                    />
                  </div>
                  <div>
                    <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                      Pitch (Hz)
                    </span>
                    <input
                      type="number"
                      min={-30}
                      max={30}
                      step={1}
                      placeholder={`${hookSpeakerProfile?.edge_pitch ?? globalEdgePitch}Hz`}
                      value={project.hook_tts.edge_pitch ?? ''}
                      onChange={(e) =>
                        updateLineEdgeProsody(
                          'hook_tts',
                          'edge_pitch',
                          e.target.value,
                        )
                      }
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                    />
                  </div>
                  <div>
                    <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                      Volume (%)
                    </span>
                    <input
                      type="number"
                      min={-40}
                      max={40}
                      step={2}
                      placeholder={`${hookSpeakerProfile?.edge_volume ?? globalEdgeVolume}%`}
                      value={project.hook_tts.edge_volume ?? ''}
                      onChange={(e) =>
                        updateLineEdgeProsody(
                          'hook_tts',
                          'edge_volume',
                          e.target.value,
                        )
                      }
                      className="w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800"
                    />
                  </div>
                </div>
              </div>
            )}

            {hookMismatch && (
              <div className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1">
                ⚠ {hookMismatch}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {project.hook_tts.audio_url && (
                <button
                  type="button"
                  onClick={() =>
                    togglePlayAudio('hook_tts', project.hook_tts.audio_url)
                  }
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                >
                  {playingLineId === 'hook_tts' ? (
                    <Square className="w-3 h-3" />
                  ) : (
                    <Play className="w-3 h-3" />
                  )}
                  <span>{playingLineId === 'hook_tts' ? 'Stop' : 'Putar'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={busyLineId === 'hook_tts' || batchRunning}
                onClick={() =>
                  handleGenerateLine(
                    'hook_tts',
                    project.hook_tts.speaker,
                    project.hook_tts.text,
                    'edge_tts',
                    project.hook_tts,
                  )
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap disabled:opacity-45 ${
                  hookVoProvider === 'edge_tts'
                    ? 'text-white bg-slate-900 hover:bg-slate-800'
                    : 'text-slate-800 bg-slate-100 hover:bg-slate-200'
                }`}
              >
                {busyLineId === 'hook_tts' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <AudioWaveform className="w-3.5 h-3.5" />
                )}
                <span>Edge-TTS</span>
              </button>
              <button
                type="button"
                disabled={busyLineId === 'hook_tts' || batchRunning}
                onClick={() =>
                  handleGenerateLine(
                    'hook_tts',
                    project.hook_tts.speaker,
                    project.hook_tts.text,
                    'gemini_tts',
                    project.hook_tts,
                  )
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap disabled:opacity-45 cursor-pointer ${
                  hookVoProvider === 'gemini_tts'
                    ? 'text-white bg-slate-900 hover:bg-slate-800'
                    : 'text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200'
                }`}
              >
                {busyLineId === 'hook_tts' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>Gemini Speech</span>
              </button>
              <button
                type="button"
                disabled={
                  busyLineId === 'hook_tts' ||
                  batchRunning ||
                  !serverStatus?.elevenLabsConfigured
                }
                onClick={() =>
                  handleGenerateLine(
                    'hook_tts',
                    project.hook_tts.speaker,
                    project.hook_tts.text,
                    'elevenlabs',
                    project.hook_tts,
                  )
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap disabled:opacity-45 ${
                  hookVoProvider === 'elevenlabs'
                    ? 'text-white bg-slate-900 hover:bg-slate-800'
                    : 'text-slate-800 bg-slate-100 hover:bg-slate-200'
                }`}
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>ElevenLabs</span>
              </button>
              <input
                ref={(el) => {
                  uploadInputRef.current['hook_tts'] = el;
                }}
                type="file"
                accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/webm"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) {
                    handleUploadAudio(
                      'hook_tts',
                      project.hook_tts.speaker,
                      f,
                    );
                  }
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                disabled={busyLineId === 'hook_tts' || batchRunning}
                onClick={() => uploadInputRef.current['hook_tts']?.click()}
                title="Unggah file MP3/WAV manual untuk Hook"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-md whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Unggah</span>
              </button>
              {(project.hook_tts.text.trim() || project.hook_tts.audio_url) && (
                <button
                  type="button"
                  disabled={busyLineId === 'hook_tts' || batchRunning}
                  onClick={handleClearHook}
                  title="Hapus VO Hook Pembuka jika tidak ingin dipakai"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Hapus Hook</span>
                </button>
              )}
            </div>
          </section>
        );
      })()}

      {/* Section 3: Per-Scene VO Line Generator (Responsive Cards — Never Squished on Mobile) */}
      <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Daftar Baris Voice Over per Panel Adegan
          </h3>
          <p className="text-sm text-slate-500 mt-0.5">
            Durasi audio yang dihasilkan otomatis menjadi patokan durasi tampil panel gambar saat perakitan video FFmpeg. Setiap baris mewarisi suara &amp; Lock Voice tokoh di atas, dan nada baris bisa ikut Global atau disesuaikan khusus.
          </p>
        </div>

        <div className="divide-y divide-slate-200">
          {project.scenes.map((scene) => {
            const sfxMeta = getSfxPreset(scene.sfx_id);
            return (
              <div
                key={scene.scene_id}
                className="py-5 first:pt-1 last:pb-1 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900">
                      {scene.scene_id}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{scene.badge}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{scene.image_file}</span>
                  </div>
                  {sfxMeta && (
                    <button
                      type="button"
                      onClick={() =>
                        togglePreviewSceneSfx(scene.scene_id, sfxMeta.id)
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium whitespace-nowrap"
                    >
                      {playingSfxSceneId === scene.scene_id ? (
                        <Square className="w-2.5 h-2.5 text-emerald-700" />
                      ) : (
                        <Volume2 className="w-3 h-3 text-amber-600" />
                      )}
                      <span>
                        SFX: {sfxMeta.label} (
                        {scene.sfx_timing === 'middle'
                          ? 'Tengah'
                          : scene.sfx_timing === 'end'
                            ? 'Akhir'
                            : 'Awal'}
                        )
                      </span>
                    </button>
                  )}
                </div>

                {scene.lines.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-4 py-3 text-xs text-slate-500">
                    Tidak ada baris VO pada panel adegan ini (panel akan tampil senyap ~3.2 dtk tanpa narasi/subtitle).
                  </div>
                ) : (
                  <div className="space-y-3">
                    {scene.lines.map((line) => {
                      const isBusy = busyLineId === line.line_id;
                      const isPlaying = playingLineId === line.line_id;
                      const lineVoProvider = getSpeakerVoProvider(
                        project,
                        line.speaker,
                      );
                      const speakerProfile = getSpeakerVoiceProfile(
                        line.speaker,
                        project,
                      );
                      const dur =
                        line.duration_sec ?? estimateLineDuration(line.text);
                      const mismatchReason = getLineVoiceMismatchReason(
                        line,
                        project,
                      );
                      const resolvedLineEdge = resolveLineEdgeParams(
                        line.speaker,
                        project,
                        line,
                      );
                      const hasLineProsodyOverride =
                        line.edge_rate !== undefined ||
                        line.edge_pitch !== undefined ||
                        line.edge_volume !== undefined;

                      const providerLabel = line.audio_url
                        ? line.tts_provider === 'upload'
                          ? 'Unggahan'
                          : getVoProviderLabel(line.tts_provider || 'edge_tts')
                        : 'Estimasi';

                      return (
                        <div
                          key={line.line_id}
                          className="rounded-xl border border-slate-200 bg-slate-50/45 p-3.5 sm:p-4 space-y-3"
                        >
                          {/* Header: Line ID + Speaker Selector + Voice ID + Duration */}
                          <div className="flex flex-wrap items-start justify-between gap-2.5">
                            <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1">
                              <span className="font-mono text-[11px] font-semibold text-slate-600 bg-white border border-slate-200 px-2 py-1 rounded">
                                {line.line_id}
                              </span>
                              <select
                                aria-label={`Pembicara ${line.line_id}`}
                                disabled={Boolean(line.audio_locked)}
                                value={line.speaker}
                                onChange={(e) =>
                                  updateLineSpeaker(
                                    scene.scene_id,
                                    line.line_id,
                                    e.target.value as SpeakerId,
                                  )
                                }
                                className={`rounded-md border px-2.5 py-1 text-xs font-medium disabled:opacity-60 focus:outline-none focus:border-slate-900 max-w-full ${
                                  line.speaker === 'narrator'
                                    ? 'border-amber-200 bg-amber-50 text-amber-950'
                                    : 'border-slate-200 bg-white text-slate-800'
                                }`}
                              >
                                <option value="narrator">
                                  NARATOR · Narator (Pencerita)
                                </option>
                                {project.characters.map((ch) => (
                                  <option key={ch.id} value={ch.id}>
                                    {ch.id.toUpperCase()} ·{' '}
                                    {ch.name || SPEAKER_LABELS[ch.id]}
                                  </option>
                                ))}
                              </select>
                              <span
                                className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                                  lineVoProvider === 'elevenlabs'
                                    ? 'bg-amber-100 text-amber-800'
                                    : lineVoProvider === 'gemini_tts'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : 'bg-sky-100 text-sky-800'
                                }`}
                              >
                                {getVoProviderLabel(lineVoProvider)}
                              </span>
                              <span className="font-mono text-[11px] text-slate-400">
                                {speakerProfile?.voice_locked ? '🔒 ' : ''}
                                {lineVoProvider === 'edge_tts'
                                  ? resolvedLineEdge.voice
                                  : lineVoProvider === 'gemini_tts'
                                    ? speakerProfile?.gemini_voice ||
                                      getDefaultGeminiVoiceForSpeaker(line.speaker)
                                    : project.voices[line.speaker] || '-'}
                              </span>
                            </div>

                            <div className="text-right font-mono tabular-nums shrink-0">
                              <span
                                className={`text-xs font-semibold ${
                                  mismatchReason
                                    ? 'text-amber-700'
                                    : line.audio_url
                                      ? 'text-emerald-700'
                                      : 'text-slate-500'
                                }`}
                              >
                                {dur.toFixed(1)} dtk
                              </span>
                              <div className="text-[10px] text-slate-400">
                                {mismatchReason
                                  ? 'Perlu Render Ulang'
                                  : providerLabel}
                              </div>
                            </div>
                          </div>

                          {/* Narration Text (Full readable width on mobile & desktop) */}
                          <p
                            dir={activeLangMeta.rtl ? 'rtl' : 'ltr'}
                            className="text-sm text-slate-800 leading-relaxed bg-white rounded-lg border border-slate-200/80 px-3.5 py-2.5"
                          >
                            {line.text}
                          </p>
                          {lineVoProvider === 'gemini_tts' && !line.audio_locked && (
                            <div className="flex flex-wrap items-center gap-1 text-[10px]">
                              <span className="text-slate-400 mr-0.5">Sisipkan tag:</span>
                              {GEMINI_EXPRESSION_TAGS.slice(0, 5).map((item) => (
                                <button
                                  key={item.tag}
                                  type="button"
                                  onClick={() =>
                                    appendExpressionTagToLine(line.line_id, item.tag)
                                  }
                                  title={`Tambahkan ${item.tag} (${item.label})`}
                                  className="font-mono px-1.5 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 transition-colors cursor-pointer"
                                >
                                  +{item.tag}
                                </button>
                              ))}
                            </div>
                          )}

                          {/* Edge-TTS Prosody Controls with clear units & reset */}
                          {lineVoProvider === 'edge_tts' && (
                            <div className="rounded-lg bg-white border border-slate-200/80 p-2.5 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                <span className="text-slate-500">
                                  Prosodi Baris{' '}
                                  <span className="font-mono text-slate-400">
                                    (Efektif: {formatEdgeRate(resolvedLineEdge.rate)}{' '}
                                    · {formatEdgePitch(resolvedLineEdge.pitch)}{' '}
                                    · {formatEdgeVolume(resolvedLineEdge.volume)})
                                  </span>
                                </span>
                                <div className="flex items-center gap-2">
                                  {line.prosody_note && (
                                    <span className="text-amber-700 font-medium">
                                      {line.prosody_note}
                                    </span>
                                  )}
                                  {hasLineProsodyOverride &&
                                    !line.audio_locked && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          resetSingleLineEdgeProsody(
                                            line.line_id,
                                          )
                                        }
                                        className="text-[11px] font-medium text-slate-700 hover:text-slate-950 underline"
                                      >
                                        Ikut Profil
                                      </button>
                                    )}
                                </div>
                              </div>

                              <div className="grid grid-cols-3 gap-2 max-w-sm font-mono text-xs tabular-nums">
                                <div>
                                  <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                                    Rate (%)
                                  </span>
                                  <input
                                    type="number"
                                    min={-45}
                                    max={50}
                                    step={2}
                                    disabled={Boolean(line.audio_locked)}
                                    title="Rate baris (%)"
                                    placeholder={`${speakerProfile?.edge_rate ?? globalEdgeRate}%`}
                                    value={line.edge_rate ?? ''}
                                    onChange={(e) =>
                                      updateLineEdgeProsody(
                                        line.line_id,
                                        'edge_rate',
                                        e.target.value,
                                      )
                                    }
                                    className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-800 disabled:bg-slate-50"
                                  />
                                </div>
                                <div>
                                  <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                                    Pitch (Hz)
                                  </span>
                                  <input
                                    type="number"
                                    min={-30}
                                    max={30}
                                    step={1}
                                    disabled={Boolean(line.audio_locked)}
                                    title="Pitch baris (Hz)"
                                    placeholder={`${speakerProfile?.edge_pitch ?? globalEdgePitch}Hz`}
                                    value={line.edge_pitch ?? ''}
                                    onChange={(e) =>
                                      updateLineEdgeProsody(
                                        line.line_id,
                                        'edge_pitch',
                                        e.target.value,
                                      )
                                    }
                                    className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-800 disabled:bg-slate-50"
                                  />
                                </div>
                                <div>
                                  <span className="block font-sans text-[10px] text-slate-400 mb-0.5">
                                    Volume (%)
                                  </span>
                                  <input
                                    type="number"
                                    min={-40}
                                    max={40}
                                    step={2}
                                    disabled={Boolean(line.audio_locked)}
                                    title="Volume baris (%)"
                                    placeholder={`${speakerProfile?.edge_volume ?? globalEdgeVolume}%`}
                                    value={line.edge_volume ?? ''}
                                    onChange={(e) =>
                                      updateLineEdgeProsody(
                                        line.line_id,
                                        'edge_volume',
                                        e.target.value,
                                      )
                                    }
                                    className="w-full rounded border border-slate-200 px-2 py-1 text-xs text-slate-800 disabled:bg-slate-50"
                                  />
                                </div>
                              </div>
                            </div>
                          )}

                          {mismatchReason && (
                            <div className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1">
                              ⚠ {mismatchReason}
                            </div>
                          )}

                          {/* Audio Actions */}
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {line.audio_url && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      togglePlayAudio(
                                        line.line_id,
                                        line.audio_url,
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-md whitespace-nowrap"
                                  >
                                    {isPlaying ? (
                                      <Square className="w-3 h-3" />
                                    ) : (
                                      <Play className="w-3 h-3" />
                                    )}
                                    <span>{isPlaying ? 'Stop' : 'Putar'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      toggleLineAudioLock(
                                        scene.scene_id,
                                        line.line_id,
                                      )
                                    }
                                    title={
                                      line.audio_locked
                                        ? 'Buka kunci take audio ini'
                                        : 'Kunci take audio agar tidak tertimpa saat batch render'
                                    }
                                    className={`inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium rounded-md whitespace-nowrap ${
                                      line.audio_locked
                                        ? 'bg-slate-900 text-white'
                                        : 'text-slate-600 bg-slate-100 hover:bg-slate-200'
                                    }`}
                                  >
                                    {line.audio_locked ? (
                                      <Lock className="w-3 h-3 text-amber-400" />
                                    ) : (
                                      <Unlock className="w-3 h-3" />
                                    )}
                                    <span>
                                      {line.audio_locked ? 'Final' : 'Kunci'}
                                    </span>
                                  </button>
                                </>
                              )}

                              <button
                                type="button"
                                disabled={
                                  isBusy ||
                                  batchRunning ||
                                  Boolean(line.audio_locked)
                                }
                                onClick={() =>
                                  handleGenerateLine(
                                    line.line_id,
                                    line.speaker,
                                    line.text,
                                    'edge_tts',
                                    line,
                                  )
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md whitespace-nowrap disabled:opacity-45 ${
                                  lineVoProvider === 'edge_tts'
                                    ? 'text-white bg-slate-900 hover:bg-slate-800'
                                    : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                                }`}
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <AudioWaveform className="w-3 h-3" />
                                )}
                                <span>Edge-TTS</span>
                              </button>

                              <button
                                type="button"
                                disabled={
                                  isBusy ||
                                  batchRunning ||
                                  Boolean(line.audio_locked)
                                }
                                onClick={() =>
                                  handleGenerateLine(
                                    line.line_id,
                                    line.speaker,
                                    line.text,
                                    'gemini_tts',
                                    line,
                                  )
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md whitespace-nowrap disabled:opacity-45 cursor-pointer ${
                                  lineVoProvider === 'gemini_tts'
                                    ? 'text-white bg-slate-900 hover:bg-slate-800'
                                    : 'text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200'
                                }`}
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>Gemini Speech</span>
                              </button>

                              <button
                                type="button"
                                disabled={
                                  isBusy ||
                                  batchRunning ||
                                  Boolean(line.audio_locked) ||
                                  !serverStatus?.elevenLabsConfigured
                                }
                                onClick={() =>
                                  handleGenerateLine(
                                    line.line_id,
                                    line.speaker,
                                    line.text,
                                    'elevenlabs',
                                    line,
                                  )
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-medium rounded-md whitespace-nowrap disabled:opacity-45 ${
                                  lineVoProvider === 'elevenlabs'
                                    ? 'text-white bg-slate-900 hover:bg-slate-800'
                                    : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                                }`}
                              >
                                <Volume2 className="w-3 h-3" />
                                <span>ElevenLabs</span>
                              </button>

                              <input
                                ref={(el) => {
                                  uploadInputRef.current[line.line_id] = el;
                                }}
                                type="file"
                                accept="audio/mpeg,audio/mp3,audio/wav,audio/ogg,audio/webm"
                                className="hidden"
                                onChange={(e) => {
                                  const f = e.target.files?.[0];
                                  if (f)
                                    handleUploadAudio(
                                      line.line_id,
                                      line.speaker,
                                      f,
                                    );
                                  e.target.value = '';
                                }}
                              />
                              <button
                                type="button"
                                disabled={
                                  isBusy ||
                                  batchRunning ||
                                  Boolean(line.audio_locked)
                                }
                                onClick={() =>
                                  uploadInputRef.current[line.line_id]?.click()
                                }
                                title="Unggah file MP3/WAV manual"
                                className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-40 rounded-md whitespace-nowrap"
                              >
                                <Upload className="w-3 h-3" />
                                <span>Unggah</span>
                              </button>
                            </div>

                            <button
                              type="button"
                              disabled={
                                isBusy ||
                                batchRunning ||
                                Boolean(line.audio_locked)
                              }
                              onClick={() =>
                                handleDeleteLine(scene.scene_id, line.line_id)
                              }
                              aria-label={`Hapus baris VO ${line.line_id}`}
                              title={
                                line.audio_locked
                                  ? 'Buka kunci Final dulu untuk menghapus baris VO ini'
                                  : 'Hapus baris VO yang tidak ingin digunakan'
                              }
                              className="inline-flex items-center gap-1 px-2 py-1.5 text-[11px] font-medium text-red-600 hover:text-red-700 hover:bg-red-50 disabled:opacity-35 rounded-md whitespace-nowrap transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Hapus</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
