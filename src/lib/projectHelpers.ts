import type {
  CameraMotion,
  CharacterMeta,
  CharacterScreenSide,
  CharacterSlotId,
  ComicBackgroundMode,
  FlowPromptFormat,
  GeminiTtsVoiceName,
  LocationMeta,
  NarrativeMode,
  NarratorVoiceConfig,
  SceneImageFrame,
  SeatingPosturePreset,
  SequelEpisodeRecap,
  SequelTimeGapMode,
  ShotCameraFraming,
  ShotExpressionPreset,
  SpeakerId,
  StoryDeliveryStyle,
  StoryIdeaEpisode,
  StoryLanguage,
  StoryProject,
  StoryScene,
  VideoAspectRatio,
  VoEngineProvider,
  VoiceLine,
} from '../types/project';
import {
  getComicBgModeOption,
  normalizeSpeechBubbles,
  shouldSkipFullLocationForComicBg,
} from './comicHelpers';
import { DEFAULT_PROJECT } from '../data/defaultProject';
import {
  clampEdgePitch,
  clampEdgeRate,
  clampEdgeVolume,
  getDefaultEdgeProfileForSpeaker,
  syncCharactersEdgeVoicesForLanguage,
  syncNarratorEdgeVoiceForLanguage,
} from './edgeTtsVoices';
import { isValidSfxId } from './sfxLibrary';
import {
  DEFAULT_VISUAL_STYLE_ANCHOR,
  isRealisticStyleAnchor,
  normalizeVisualStyleAnchorForFlow,
  resolveContinuityNote,
} from './visualStyles';

export interface LanguageMeta {
  code: StoryLanguage;
  shortCode: string;
  label: string;
  nativeName: string;
  povPronoun: string;
  rtl: boolean;
  defaultSpeed: number;
  hookBadge: string;
}

export const SUPPORTED_LANGUAGES: LanguageMeta[] = [
  {
    code: 'id',
    shortCode: 'ID',
    label: 'Bahasa Indonesia',
    nativeName: 'Bahasa Indonesia',
    povPronoun: 'Kamu',
    rtl: false,
    defaultSpeed: 0.88,
    hookBadge: 'HOOK PEMBUKA',
  },
  {
    code: 'en',
    shortCode: 'EN',
    label: 'Inggris',
    nativeName: 'English',
    povPronoun: 'You',
    rtl: false,
    defaultSpeed: 0.9,
    hookBadge: 'OPENING HOOK',
  },
  {
    code: 'ru',
    shortCode: 'RU',
    label: 'Rusia',
    nativeName: 'Русский',
    povPronoun: 'Ты',
    rtl: false,
    defaultSpeed: 0.88,
    hookBadge: 'ВСТУПЛЕНИЕ',
  },
  {
    code: 'ar',
    shortCode: 'AR',
    label: 'Arab',
    nativeName: 'العربية',
    povPronoun: 'أنت',
    rtl: true,
    defaultSpeed: 0.86,
    hookBadge: 'البداية',
  },
  {
    code: 'de',
    shortCode: 'DE',
    label: 'Jerman',
    nativeName: 'Deutsch',
    povPronoun: 'Du',
    rtl: false,
    defaultSpeed: 0.9,
    hookBadge: 'EINSTIEG',
  },
];

export function getLanguageMeta(lang?: string): LanguageMeta {
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code === lang) || SUPPORTED_LANGUAGES[0]
  );
}

export const NARRATIVE_MODE_OPTIONS: Array<{
  id: NarrativeMode;
  label: string;
  description: string;
}> = [
  {
    id: 'auto',
    label: 'Otomatis (Sesuai Ide Cerita)',
    description:
      'AI bebas memilih gaya paling pas: narasi orang ketiga, dialog antartokoh, orang pertama, atau POV.',
  },
  {
    id: 'third_person',
    label: 'Orang Ketiga (Cerita / Drama)',
    description: 'Menceritakan kisah para tokoh secara sinematik & dialog.',
  },
  {
    id: 'first_person',
    label: 'Orang Pertama ("Aku / Saya")',
    description: 'Tokoh utama bercerita dari sudut pandang pribadi.',
  },
  {
    id: 'pov',
    label: 'POV Orang Kedua ("Kamu / You")',
    description: 'Menempatkan penonton langsung sebagai tokoh utama.',
  },
];

export const DELIVERY_STYLE_OPTIONS: Array<{
  id: StoryDeliveryStyle;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  {
    id: 'auto',
    label: 'Otomatis (Ikuti Ide / Genre)',
    shortLabel: 'Otomatis',
    description:
      'AI memilih pembawaan paling pas: drama cerita (ikut berperan) atau pengajaran edukatif.',
  },
  {
    id: 'story',
    label: 'Cerita (Ikut Berperan)',
    shortLabel: 'Cerita (Ikut Berperan)',
    description:
      'Tokoh terlibat langsung mengalami kejadian, konflik, atau fenomena di dalam kisahnya.',
  },
  {
    id: 'education',
    label: 'Pendidikan (Memberi Pelajaran)',
    shortLabel: 'Pendidikan (Memberi Pelajaran)',
    description:
      'Host/pengajar/dokter/mentor langsung membedah topik dan memberi pelajaran ke penonton dengan contoh nyata.',
  },
];

export const ALL_CHARACTER_SLOT_IDS: CharacterSlotId[] = [
  'char_a',
  'char_b',
  'char_c',
  'char_d',
  'char_e',
  'char_f',
];

export const ALL_STAGE_POSITIONS: CharacterScreenSide[] = [
  'far_left',
  'left',
  'center_left',
  'center',
  'center_right',
  'right',
  'far_right',
  'bg_center',
];

export const STAGE_POSITION_LABELS_ID: Record<CharacterScreenSide, string> = {
  far_left: 'Kiri Jauh',
  left: 'Kiri',
  center_left: 'Tengah-Kiri',
  center: 'Tengah',
  center_right: 'Tengah-Kanan',
  right: 'Kanan',
  far_right: 'Kanan Jauh',
  bg_center: 'Latar Tengah',
};

export const STAGE_POSITION_SHORT_ID: Record<CharacterScreenSide, string> = {
  far_left: 'Kiri 1',
  left: 'Kiri',
  center_left: 'Tgh-Kiri',
  center: 'Tengah',
  center_right: 'Tgh-Kanan',
  right: 'Kanan',
  far_right: 'Kanan 1',
  bg_center: 'Belakang',
};

export function isValidStagePosition(v: unknown): v is CharacterScreenSide {
  return (
    typeof v === 'string' &&
    (ALL_STAGE_POSITIONS as readonly string[]).includes(v)
  );
}

export function getAdaptiveStageSlots(castCount: number): CharacterScreenSide[] {
  if (castCount <= 3) {
    return ['left', 'center', 'right'];
  }
  if (castCount === 4) {
    return ['far_left', 'center_left', 'center_right', 'far_right'];
  }
  if (castCount === 5) {
    return ['far_left', 'left', 'center', 'right', 'far_right'];
  }
  if (castCount === 6) {
    return ['far_left', 'left', 'center_left', 'center_right', 'right', 'far_right'];
  }
  if (castCount === 7) {
    return [
      'far_left',
      'left',
      'center_left',
      'center',
      'center_right',
      'right',
      'far_right',
    ];
  }
  return [
    'far_left',
    'left',
    'center_left',
    'center',
    'center_right',
    'right',
    'far_right',
    'bg_center',
  ];
}

export function getDefaultStageOrderForCount(
  castCount: number,
): CharacterScreenSide[] {
  if (castCount <= 1) return ['center', 'left', 'right'];
  if (castCount === 2) return ['left', 'right', 'center'];
  if (castCount === 3) return ['left', 'center', 'right'];
  return getAdaptiveStageSlots(castCount);
}

export function mirrorStagePosition(
  side: CharacterScreenSide,
): CharacterScreenSide {
  switch (side) {
    case 'far_left':
      return 'far_right';
    case 'left':
      return 'right';
    case 'center_left':
      return 'center_right';
    case 'center_right':
      return 'center_left';
    case 'right':
      return 'left';
    case 'far_right':
      return 'far_left';
    default:
      return side;
  }
}

export const SPEAKER_LABELS: Record<SpeakerId, string> = {
  narrator: 'Narator (Pencerita)',
  char_a: 'Tokoh A',
  char_b: 'Tokoh B',
  char_c: 'Tokoh C',
  char_d: 'Tokoh D',
  char_e: 'Tokoh E',
  char_f: 'Tokoh F',
  char_g: 'Tokoh G',
  char_h: 'Tokoh H',
};

export function createDefaultCharacterSlot(
  id: CharacterSlotId,
  language: StoryLanguage = 'id',
): CharacterMeta {
  const existingDefault = DEFAULT_PROJECT.characters.find((c) => c.id === id);
  const langEdge = getDefaultEdgeProfileForSpeaker(language, id);
  const letter = id.replace('char_', '').toUpperCase();
  const slotIdx = Math.max(0, ALL_CHARACTER_SLOT_IDS.indexOf(id));
  if (existingDefault) {
    return {
      ...existingDefault,
      outfit_dna: existingDefault.outfit_dna || '',
      outfit_locked: existingDefault.outfit_locked ?? true,
      edge_voice: langEdge.voice,
      edge_pitch: langEdge.pitch,
      edge_rate: langEdge.rate,
    };
  }
  const stylesBySlot: Record<string, string> = {
    char_e: 'Energik, ramah dan cepat akrab',
    char_f: 'Lembut, cerdas dan tenang',
    char_g: 'Dalam, mantap dan berkarakter',
    char_h: 'Ceria, ekspresif dan lincah',
  };
  return {
    id,
    name: `Tokoh ${letter}`,
    role: `Tokoh Utama ${slotIdx + 1}`,
    visual_bible: '',
    outfit_dna: '',
    outfit_locked: true,
    voice_style: stylesBySlot[id] || 'Ekspresif dan natural',
    gemini_voice: getDefaultGeminiVoiceForSpeaker(id),
    dna_locked: true,
    voice_locked: false,
    voice_stability: 0.58,
    voice_similarity: 0.76,
    voice_seed: (slotIdx + 1) * 1024,
    edge_voice: langEdge.voice,
    edge_pitch: langEdge.pitch,
    edge_rate: langEdge.rate,
  };
}

export const CAMERA_MOTION_LABELS: Record<CameraMotion, string> = {
  slow_zoom_in: 'Slow Zoom In',
  slow_zoom_out: 'Slow Zoom Out',
  pan_left: 'Pan Kiri',
  pan_right: 'Pan Kanan',
  static: 'Statis',
};

export function isLegacyWartegProject(
  raw: Partial<StoryProject> | null | undefined,
): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const title = (raw.project_title || '').toLowerCase();
  const hook = (raw.hook_tts?.text || '').toLowerCase();
  const firstSceneImg = Array.isArray(raw.scenes)
    ? String(raw.scenes[0]?.image_url || '').toLowerCase()
    : '';
  return (
    title.includes('ibu warteg') ||
    hook.includes('ibu warteg') ||
    firstSceneImg.includes('scene_warteg_')
  );
}

export function normalizeSpeakerId(
  raw: unknown,
  characters?: CharacterMeta[],
  allowNarrator = true,
): SpeakerId | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const lower = trimmed.toLowerCase();

  if (
    allowNarrator &&
    (lower === 'narrator' ||
      lower === 'narator' ||
      lower.startsWith('narrator ') ||
      lower.startsWith('narator ') ||
      lower === 'pencerita')
  ) {
    return 'narrator';
  }

  if ((ALL_CHARACTER_SLOT_IDS as readonly string[]).includes(lower)) {
    return lower as CharacterSlotId;
  }

  const slotMatch = lower.match(/\bchar[_\s-]?([a-h])\b/i);
  if (slotMatch) {
    return `char_${slotMatch[1].toLowerCase()}` as CharacterSlotId;
  }

  const tokohMatch = lower.match(/^(?:tokoh|character|karakter)\s*([a-h])\b/i);
  if (tokohMatch) {
    return `char_${tokohMatch[1].toLowerCase()}` as CharacterSlotId;
  }

  if (characters && characters.length > 0) {
    const cleanCandidate = lower
      .replace(/\s*\([^)]*\)\s*/g, ' ')
      .replace(/^["'`[\]()]+|["'`[\]()]+$/g, '')
      .trim();
    if (cleanCandidate) {
      for (const ch of characters) {
        const chName = (ch.name || '').trim().toLowerCase();
        if (!chName || isGenericCharPlaceholder(chName)) continue;
        if (chName === cleanCandidate) {
          return ch.id;
        }
      }
      for (const ch of characters) {
        const chName = (ch.name || '').trim().toLowerCase();
        if (!chName || isGenericCharPlaceholder(chName)) continue;
        const parts = chName.split(/[\s-]+/).filter((p) => p.length >= 2);
        if (parts.includes(cleanCandidate)) {
          return ch.id;
        }
      }
    }
  }

  return undefined;
}

export function normalizeProject(
  raw: Partial<StoryProject> | null | undefined,
): StoryProject {
  if (!raw || typeof raw !== 'object') {
    return DEFAULT_PROJECT;
  }

  const validLangs = new Set<StoryLanguage>(['id', 'en', 'ru', 'ar', 'de']);
  const language: StoryLanguage =
    raw.language && validLangs.has(raw.language) ? raw.language : 'id';

  const rawChars = Array.isArray(raw.characters) ? raw.characters : [];
  const validSlotSet = new Set<CharacterSlotId>(ALL_CHARACTER_SLOT_IDS);
  const baseSlotIds: CharacterSlotId[] = ['char_a', 'char_b', 'char_c', 'char_d'];
  const extraRawIds = rawChars
    .map((c) => c?.id)
    .filter(
      (id): id is CharacterSlotId =>
        Boolean(id && validSlotSet.has(id) && !baseSlotIds.includes(id)),
    );
  const activeSlotOrder: CharacterSlotId[] = Array.from(
    new Set<CharacterSlotId>([...baseSlotIds, ...extraRawIds]),
  ).sort(
    (a, b) => ALL_CHARACTER_SLOT_IDS.indexOf(a) - ALL_CHARACTER_SLOT_IDS.indexOf(b),
  );

  const characters: CharacterMeta[] = activeSlotOrder.map((slotId) => {
    const def = createDefaultCharacterSlot(slotId, language);
    const found = rawChars.find((c) => c && c.id === slotId);
    const langEdgeDefault = getDefaultEdgeProfileForSpeaker(language, slotId);
    if (!found) {
      return def;
    }
    const rawVisualBible = String(found.visual_bible || def.visual_bible || '');
    const resolvedOutfitDna =
      typeof found.outfit_dna === 'string' && found.outfit_dna.trim()
        ? found.outfit_dna.trim()
        : extractOutfitFromCharacterDna(rawVisualBible);
    return {
      ...def,
      ...found,
      id: slotId,
      outfit_dna: resolvedOutfitDna,
      outfit_locked: found.outfit_locked ?? true,
      vo_provider:
        found.vo_provider === 'elevenlabs' ||
        found.vo_provider === 'edge_tts' ||
        found.vo_provider === 'gemini_tts'
          ? found.vo_provider
          : undefined,
      edge_voice:
        typeof found.edge_voice === 'string' && found.edge_voice.trim()
          ? found.edge_voice.trim()
          : langEdgeDefault.voice,
      edge_rate:
        typeof found.edge_rate === 'number' && Number.isFinite(found.edge_rate)
          ? clampEdgeRate(found.edge_rate, 0)
          : found.edge_voice
            ? undefined
            : langEdgeDefault.rate,
      edge_pitch:
        typeof found.edge_pitch === 'number' && Number.isFinite(found.edge_pitch)
          ? clampEdgePitch(found.edge_pitch, 0)
          : found.edge_voice
            ? undefined
            : langEdgeDefault.pitch,
      edge_volume:
        typeof found.edge_volume === 'number' && Number.isFinite(found.edge_volume)
          ? clampEdgeVolume(found.edge_volume, 0)
          : undefined,
    };
  });

  const rawLocations = Array.isArray(raw.locations) ? raw.locations : [];
  const locations: LocationMeta[] = rawLocations
    .filter((l): l is LocationMeta => Boolean(l && typeof l === 'object'))
    .map((l, idx) => ({
      id: (l.id || `loc_${idx + 1}`).trim(),
      name: (l.name || `Lokasi ${idx + 1}`).trim(),
      environment_dna: (l.environment_dna || '').trim(),
      weather_dna: typeof l.weather_dna === 'string' ? l.weather_dna.trim() : '',
      weather_locked: l.weather_locked ?? true,
      dna_locked: l.dna_locked ?? true,
    }));

  const validLocationIds = new Set(locations.map((l) => l.id));

  const rawScenes = Array.isArray(raw.scenes) ? raw.scenes : [];
  const scenes: StoryScene[] = rawScenes
    .filter((s): s is StoryScene => Boolean(s && typeof s === 'object'))
    .map((s, idx) => {
      const sceneId =
        s.scene_id || `scene_${String(idx + 1).padStart(2, '0')}_main`;
      const validVisualChars = new Set<CharacterSlotId>(ALL_CHARACTER_SLOT_IDS);
      const validCast = Array.isArray(s.cast_ids)
        ? Array.from(
            new Set(
              s.cast_ids
                .map((id) => normalizeSpeakerId(id, characters, false))
                .filter((id): id is CharacterSlotId =>
                  Boolean(id && validVisualChars.has(id as CharacterSlotId)),
                ),
            ),
          )
        : undefined;
      const trimmedPrompt =
        typeof s.image_prompt === 'string' ? s.image_prompt.trim() : '';
      const rawLocId =
        typeof s.location_id === 'string' ? s.location_id.trim() : '';
      const resolvedLocationId =
        rawLocId && validLocationIds.has(rawLocId) ? rawLocId : undefined;

      const rawExtraImages = Array.isArray(s.extra_images)
        ? s.extra_images
            .filter((img): img is SceneImageFrame =>
              Boolean(img && typeof img === 'object'),
            )
            .map((img, imgIdx) => ({
              id:
                typeof img.id === 'string' && img.id.trim()
                  ? img.id.trim()
                  : `img_${idx + 1}_${imgIdx + 2}`,
              image_file:
                typeof img.image_file === 'string' && img.image_file.trim()
                  ? img.image_file.trim()
                  : `assets/images/${String(idx + 1).padStart(2, '0')}_shot_${imgIdx + 2}.png`,
              image_url:
                typeof img.image_url === 'string' && img.image_url.trim()
                  ? img.image_url.trim()
                  : undefined,
              ...(img.media_type === 'video' ? { media_type: 'video' as const } : {}),
              caption:
                typeof img.caption === 'string' ? img.caption : undefined,
              camera_motion: img.camera_motion,
              speaker: (() => {
                const resolved = normalizeSpeakerId(img.speaker, characters, false);
                return resolved && validVisualChars.has(resolved as CharacterSlotId)
                  ? (resolved as CharacterSlotId)
                  : undefined;
              })(),
              line_id:
                typeof img.line_id === 'string' && img.line_id.trim()
                  ? img.line_id.trim()
                  : undefined,
              ...(img.expression ? { expression: img.expression } : {}),
              ...(img.shot_framing ? { shot_framing: img.shot_framing } : {}),
              ...(img.comic_bg_mode ? { comic_bg_mode: img.comic_bg_mode } : {}),
              ...(img.same_pose_reaction ? { same_pose_reaction: true } : {}),
              ...(() => {
                const bubs = normalizeSpeechBubbles(img.speech_bubbles);
                return bubs ? { speech_bubbles: bubs } : {};
              })(),
              ...(img.is_text_card ? { is_text_card: true } : {}),
              ...(typeof img.text_card_headline === 'string' &&
              img.text_card_headline.trim()
                ? { text_card_headline: img.text_card_headline }
                : {}),
              ...(img.text_card_style
                ? { text_card_style: img.text_card_style }
                : {}),
            }))
        : undefined;

      const normalizedLines: VoiceLine[] = Array.isArray(s.lines)
        ? s.lines
            .filter((l) => Boolean(l && typeof l === 'object'))
            .map((l, lIdx) => ({
              line_id: l.line_id || `l_${idx + 1}_${lIdx + 1}`,
              speaker:
                normalizeSpeakerId(l.speaker, characters, true) ?? 'narrator',
              text: l.text || '',
              audio_file:
                l.audio_file || `assets/audio/l_${idx + 1}_${lIdx + 1}.mp3`,
              audio_url: l.audio_url,
              duration_sec: l.duration_sec,
              tts_provider: l.tts_provider,
              audio_locked: Boolean(l.audio_locked),
              edge_rate:
                typeof l.edge_rate === 'number' && Number.isFinite(l.edge_rate)
                  ? clampEdgeRate(l.edge_rate, 0)
                  : undefined,
              edge_pitch:
                typeof l.edge_pitch === 'number' &&
                Number.isFinite(l.edge_pitch)
                  ? clampEdgePitch(l.edge_pitch, 0)
                  : undefined,
              edge_volume:
                typeof l.edge_volume === 'number' &&
                Number.isFinite(l.edge_volume)
                  ? clampEdgeVolume(l.edge_volume, 0)
                  : undefined,
              prosody_note:
                typeof l.prosody_note === 'string' && l.prosody_note.trim()
                  ? l.prosody_note.trim()
                  : undefined,
              rendered_voice:
                typeof l.rendered_voice === 'string' && l.rendered_voice.trim()
                  ? l.rendered_voice.trim()
                  : undefined,
            }))
        : [];

      const rawSfxId = typeof s.sfx_id === 'string' ? s.sfx_id.trim() : '';
      const sfxId = rawSfxId && isValidSfxId(rawSfxId) ? rawSfxId : undefined;
      const sfxTiming =
        s.sfx_timing === 'middle' || s.sfx_timing === 'end'
          ? s.sfx_timing
          : 'start';
      const sfxVolume =
        typeof s.sfx_volume === 'number' && Number.isFinite(s.sfx_volume)
          ? Math.max(0.05, Math.min(1.0, s.sfx_volume))
          : undefined;

      const firstVisualLineSpeaker = normalizedLines.find(
        (l): l is VoiceLine & { speaker: CharacterSlotId } =>
          validVisualChars.has(l.speaker as CharacterSlotId),
      )?.speaker;

      return {
        scene_id: sceneId,
        track: s.track === 'detour' ? 'detour' : 'main_spine',
        image_file:
          s.image_file ||
          `assets/images/${String(idx + 1).padStart(2, '0')}_main.png`,
        image_url: s.image_url,
        ...(s.media_type === 'video' ? { media_type: 'video' as const } : {}),
        ...(rawExtraImages && rawExtraImages.length > 0
          ? { extra_images: rawExtraImages }
          : {}),
        image_prompt: trimmedPrompt,
        camera_motion: s.camera_motion || 'slow_zoom_in',
        primary_speaker: (() => {
          const resolvedPrimary = normalizeSpeakerId(
            s.primary_speaker,
            characters,
            false,
          );
          return resolvedPrimary &&
            validVisualChars.has(resolvedPrimary as CharacterSlotId)
            ? (resolvedPrimary as CharacterSlotId)
            : firstVisualLineSpeaker;
        })(),
        badge: s.badge || `Adegan ${idx + 1}`,
        bgm_mood: s.bgm_mood || '',
        ...(sfxId ? { sfx_id: sfxId, sfx_timing: sfxTiming } : {}),
        ...(sfxVolume !== undefined ? { sfx_volume: sfxVolume } : {}),
        cast_ids: validCast && validCast.length > 0 ? validCast : undefined,
        ...(s.character_positions && typeof s.character_positions === 'object'
          ? {
              character_positions: Object.fromEntries(
                Object.entries(s.character_positions).filter(
                  ([k, v]) =>
                    validVisualChars.has(k as CharacterSlotId) &&
                    isValidStagePosition(v),
                ),
              ) as Partial<Record<CharacterSlotId, CharacterScreenSide>>,
            }
          : {}),
        blocking_locked: s.blocking_locked ?? true,
        ...(s.expression ? { expression: s.expression } : {}),
        ...(s.shot_framing ? { shot_framing: s.shot_framing } : {}),
        ...(s.comic_bg_mode ? { comic_bg_mode: s.comic_bg_mode } : {}),
        ...(() => {
          const bubs = normalizeSpeechBubbles(s.speech_bubbles);
          return bubs ? { speech_bubbles: bubs } : {};
        })(),
        ...(s.is_text_card ? { is_text_card: true } : {}),
        ...(typeof s.text_card_headline === 'string' &&
        s.text_card_headline.trim()
          ? { text_card_headline: s.text_card_headline }
          : {}),
        ...(s.text_card_style ? { text_card_style: s.text_card_style } : {}),
        location_id: resolvedLocationId,
        lines: normalizedLines,
        interactive_choice: {
          enabled: Boolean(s.interactive_choice?.enabled),
          prompt_question: s.interactive_choice?.prompt_question || '',
          options: Array.isArray(s.interactive_choice?.options)
            ? s.interactive_choice.options
            : [],
        },
      };
    });

  const mainCountInScenes = scenes.filter((s) => s.track === 'main_spine').length;
  const targetMainScenes =
    typeof raw.target_main_scenes === 'number' &&
    Number.isFinite(raw.target_main_scenes)
      ? Math.max(3, Math.min(35, Math.round(raw.target_main_scenes)))
      : mainCountInScenes >= 3
        ? Math.min(35, mainCountInScenes)
        : 6;

  const voProvider: VoEngineProvider =
    raw.vo_provider === 'elevenlabs' ||
    raw.vo_provider === 'edge_tts' ||
    raw.vo_provider === 'gemini_tts'
      ? raw.vo_provider
      : 'edge_tts';

  const validNarrativeModes = new Set<NarrativeMode>([
    'auto',
    'third_person',
    'first_person',
    'pov',
  ]);
  const narrativeMode: NarrativeMode =
    raw.narrative_mode && validNarrativeModes.has(raw.narrative_mode)
      ? raw.narrative_mode
      : 'auto';

  const defaultNarratorEdge = getDefaultEdgeProfileForSpeaker(language, 'narrator');
  const rawNarratorVoice = raw.narrator_voice;
  const narratorVoice: NarratorVoiceConfig = {
    ...(DEFAULT_PROJECT.narrator_voice || {
      name: 'Narator (Pencerita)',
      voice_style: 'Warm, steady, third-person storyteller narration',
      gemini_voice: 'Charon' as const,
      voice_locked: false,
      voice_stability: 0.65,
      voice_similarity: 0.85,
      voice_speed: 0.88,
      voice_seed: 1001,
    }),
    ...(rawNarratorVoice || {}),
    name: rawNarratorVoice?.name || 'Narator (Pencerita)',
    vo_provider:
      rawNarratorVoice?.vo_provider === 'elevenlabs' ||
      rawNarratorVoice?.vo_provider === 'edge_tts' ||
      rawNarratorVoice?.vo_provider === 'gemini_tts'
        ? rawNarratorVoice.vo_provider
        : undefined,
    edge_voice: rawNarratorVoice?.edge_voice || defaultNarratorEdge.voice,
    edge_rate:
      typeof rawNarratorVoice?.edge_rate === 'number'
        ? clampEdgeRate(rawNarratorVoice.edge_rate, defaultNarratorEdge.rate)
        : defaultNarratorEdge.rate,
    edge_pitch:
      typeof rawNarratorVoice?.edge_pitch === 'number'
        ? clampEdgePitch(rawNarratorVoice.edge_pitch, defaultNarratorEdge.pitch)
        : defaultNarratorEdge.pitch,
    edge_volume:
      typeof rawNarratorVoice?.edge_volume === 'number'
        ? clampEdgeVolume(rawNarratorVoice.edge_volume, 0)
        : 0,
  };

  const includeNarrator = raw.include_narrator !== false;
  const validHookSpeakers = new Set<SpeakerId>([
    'narrator',
    ...ALL_CHARACTER_SLOT_IDS,
  ]);
  const rawHookSpeaker = normalizeSpeakerId(
    raw.hook_tts?.speaker,
    characters,
    true,
  );
  const hookSpeaker: SpeakerId =
    rawHookSpeaker && validHookSpeakers.has(rawHookSpeaker)
      ? !includeNarrator && rawHookSpeaker === 'narrator'
        ? 'char_a'
        : rawHookSpeaker
      : includeNarrator
        ? 'narrator'
        : 'char_a';

  const validDeliveryStyles = new Set<StoryDeliveryStyle>([
    'auto',
    'story',
    'education',
  ]);
  const deliveryStyle: StoryDeliveryStyle =
    raw.delivery_style && validDeliveryStyles.has(raw.delivery_style)
      ? raw.delivery_style
      : 'auto';

  const preservedActiveSeries =
    raw.active_series &&
    typeof raw.active_series === 'object' &&
    typeof raw.active_series.series_title === 'string' &&
    Array.isArray(raw.active_series.episodes) &&
    raw.active_series.episodes.length > 0
      ? raw.active_series
      : undefined;

  return {
    project_title: raw.project_title || DEFAULT_PROJECT.project_title,
    story_idea: typeof raw.story_idea === 'string' ? raw.story_idea : '',
    ...(typeof raw.story_cta === 'string' && raw.story_cta.trim()
      ? { story_cta: raw.story_cta.trim() }
      : {}),
    ...(preservedActiveSeries ? { active_series: preservedActiveSeries } : {}),
    narrative_mode: narrativeMode,
    delivery_style: deliveryStyle,
    include_narrator: includeNarrator,
    custom_characters_hint:
      typeof raw.custom_characters_hint === 'string'
        ? raw.custom_characters_hint
        : '',
    custom_locations_hint:
      typeof raw.custom_locations_hint === 'string'
        ? raw.custom_locations_hint
        : '',
    target_main_scenes: targetMainScenes,
    target_include_detour:
      typeof raw.target_include_detour === 'boolean'
        ? raw.target_include_detour
        : scenes.length > 0
          ? scenes.some((s) => s.track === 'detour')
          : true,
    channel_watermark:
      raw.channel_watermark ?? DEFAULT_PROJECT.channel_watermark,
    visual_style_anchor:
      raw.visual_style_anchor || DEFAULT_PROJECT.visual_style_anchor,
    aspect_ratio: (raw.aspect_ratio === '9:16' ? '9:16' : '16:9') as VideoAspectRatio,
    language,
    vo_provider: voProvider,
    gemini_tts_model:
      raw.gemini_tts_model === 'gemini-3.8-flash-lite-tts'
        ? 'gemini-3.8-flash-lite-tts'
        : 'gemini-3.8-flash-tts',
    gemini_tts_style:
      typeof raw.gemini_tts_style === 'string' && raw.gemini_tts_style.trim()
        ? raw.gemini_tts_style.trim()
        : undefined,
    gemini_expressive_tags: Boolean(raw.gemini_expressive_tags),
    elevenlabs_model_id:
      raw.elevenlabs_model_id || DEFAULT_PROJECT.elevenlabs_model_id,
    voice_speed:
      typeof raw.voice_speed === 'number' && Number.isFinite(raw.voice_speed)
        ? Math.max(0.7, Math.min(1.2, raw.voice_speed))
        : 0.88,
    voice_style_exaggeration:
      typeof raw.voice_style_exaggeration === 'number' &&
      Number.isFinite(raw.voice_style_exaggeration)
        ? Math.max(0, Math.min(1, raw.voice_style_exaggeration))
        : 0.15,
    edge_tts_rate: clampEdgeRate(raw.edge_tts_rate, -8),
    edge_tts_pitch: clampEdgePitch(raw.edge_tts_pitch, 0),
    edge_tts_volume: clampEdgeVolume(raw.edge_tts_volume, 0),
    auto_inject_locked_dna: raw.auto_inject_locked_dna ?? true,
    auto_inject_locked_location: raw.auto_inject_locked_location ?? true,
    auto_inject_locked_blocking: raw.auto_inject_locked_blocking ?? true,
    voice_model_locked: Boolean(raw.voice_model_locked),
    hook_tts: {
      ...DEFAULT_PROJECT.hook_tts,
      ...(raw.hook_tts || {}),
      speaker: hookSpeaker,
    },
    voices: {
      ...DEFAULT_PROJECT.voices,
      ...(raw.voices || {}),
    },
    narrator_voice: narratorVoice,
    characters,
    locations,
    scenes,
    ...(raw.flow_prompt_format === 'json' ||
    raw.flow_prompt_format === 'narrative'
      ? { flow_prompt_format: raw.flow_prompt_format }
      : {}),
    ...(raw.video_director && typeof raw.video_director === 'object'
      ? { video_director: raw.video_director }
      : {}),
    ...(raw.video_bgm && typeof raw.video_bgm === 'object'
      ? { video_bgm: raw.video_bgm }
      : {}),
    ...(raw.subtitle_style && typeof raw.subtitle_style === 'object'
      ? { subtitle_style: raw.subtitle_style }
      : {}),
    telegram: {
      ...DEFAULT_PROJECT.telegram,
      ...(raw.telegram || {}),
    },
  };
}

export function estimateLineDuration(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(2.6, Math.min(9.5, Math.round(words * 0.38 * 10) / 10));
}

export function getSceneImages(scene: StoryScene): SceneImageFrame[] {
  const firstVisualLine = scene.lines.find((l) => l.speaker !== 'narrator');
  const fallbackSpeaker: CharacterSlotId | undefined =
    firstVisualLine && firstVisualLine.speaker !== 'narrator'
      ? firstVisualLine.speaker
      : undefined;
  const primary: SceneImageFrame = {
    id: 'primary',
    image_file: scene.image_file,
    image_url: scene.image_url,
    ...(scene.media_type === 'video' ? { media_type: 'video' as const } : {}),
    camera_motion: scene.camera_motion,
    speaker: scene.primary_speaker || fallbackSpeaker,
    ...(scene.comic_bg_mode ? { comic_bg_mode: scene.comic_bg_mode } : {}),
    ...(scene.speech_bubbles && scene.speech_bubbles.length > 0
      ? { speech_bubbles: scene.speech_bubbles }
      : {}),
  };
  const extras = Array.isArray(scene.extra_images) ? scene.extra_images : [];
  return [primary, ...extras];
}

export function getSceneUploadedImages(scene: StoryScene): SceneImageFrame[] {
  return getSceneImages(scene).filter((img) => Boolean(img.image_url));
}

export interface ShotTimelineSlice {
  shotIndex: number;
  lineIndex: number;
  startInLineSec: number;
  durationSec: number;
}

export function buildSceneShotTimeline(
  lines: Array<{ line_id?: string; speaker?: SpeakerId }>,
  shots: Array<{ speaker?: SpeakerId; line_id?: string }>,
  lineDurations: number[],
): ShotTimelineSlice[] {
  const N = lines.length;
  const M = shots.length;
  if (N === 0 || M === 0) return [];

  const safeDurations = lines.map((_, idx) =>
    Math.max(0.4, Number.isFinite(lineDurations[idx]) ? lineDurations[idx] : 2.5),
  );

  if (M === 1) {
    return safeDurations.map((dur, lineIndex) => ({
      shotIndex: 0,
      lineIndex,
      startInLineSec: 0,
      durationSec: dur,
    }));
  }

  // 1 VO line + multiple images -> divide that line evenly across ALL images in order
  if (N === 1) {
    const total = safeDurations[0];
    const perShot = total / M;
    return Array.from({ length: M }, (_, sIdx) => ({
      shotIndex: sIdx,
      lineIndex: 0,
      startInLineSec: sIdx * perShot,
      durationSec: perShot,
    }));
  }

  const lineVisualSpeakers = new Set(
    lines
      .map((l) => l.speaker)
      .filter((sp): sp is CharacterSlotId => Boolean(sp && sp !== 'narrator')),
  );
  const shotSpeakersMatchingLines = new Set(
    shots
      .map((s) => s.speaker)
      .filter(
        (sp): sp is CharacterSlotId =>
          Boolean(sp && sp !== 'narrator' && lineVisualSpeakers.has(sp)),
      ),
  );
  const hasExplicitLineIds = shots.some(
    (s) => s.line_id && lines.some((l) => l.line_id === s.line_id),
  );
  const useMultiSpeakerSync =
    hasExplicitLineIds ||
    (lineVisualSpeakers.size >= 2 && shotSpeakersMatchingLines.size >= 1);

  const lineShotLists: number[][] = Array.from({ length: N }, () => []);

  if (!useMultiSpeakerSync) {
    if (M <= N) {
      for (let lIdx = 0; lIdx < N; lIdx++) {
        const sIdx = Math.min(M - 1, Math.floor((lIdx / N) * M));
        lineShotLists[lIdx].push(sIdx);
      }
    } else {
      for (let sIdx = 0; sIdx < M; sIdx++) {
        const lIdx = Math.min(N - 1, Math.floor((sIdx / M) * N));
        lineShotLists[lIdx].push(sIdx);
      }
    }
  } else {
    const assignedShot = new Array<number | null>(N).fill(null);
    const usedShots = new Set<number>();

    // Pass 1: exact line_id matches
    for (let lIdx = 0; lIdx < N; lIdx++) {
      const lineId = lines[lIdx]?.line_id;
      if (!lineId) continue;
      const exactIdx = shots.findIndex((s) => s.line_id === lineId);
      if (exactIdx >= 0) {
        assignedShot[lIdx] = exactIdx;
        usedShots.add(exactIdx);
      }
    }

    // Pass 2: character speaker matches
    const speakerTurns: Record<string, number> = {};
    for (let lIdx = 0; lIdx < N; lIdx++) {
      if (assignedShot[lIdx] !== null) continue;
      const sp = lines[lIdx]?.speaker;
      if (!sp || sp === 'narrator') continue;
      const matchingShots = shots
        .map((s, idx) => (s.speaker === sp ? idx : -1))
        .filter((idx) => idx >= 0);
      if (matchingShots.length > 0) {
        const turn = speakerTurns[sp] ?? 0;
        speakerTurns[sp] = turn + 1;
        const chosen = matchingShots[turn % matchingShots.length];
        assignedShot[lIdx] = chosen;
        usedShots.add(chosen);
      }
    }

    // Pass 3: fill unassigned lines (narrator or unmatched character), preferring unused shots in order
    for (let lIdx = 0; lIdx < N; lIdx++) {
      if (assignedShot[lIdx] !== null) continue;
      const nextUnused = Array.from({ length: M }, (_, idx) => idx).find(
        (idx) => !usedShots.has(idx),
      );
      if (nextUnused !== undefined) {
        assignedShot[lIdx] = nextUnused;
        usedShots.add(nextUnused);
      } else {
        assignedShot[lIdx] = Math.min(M - 1, Math.floor((lIdx / N) * M));
      }
    }

    for (let lIdx = 0; lIdx < N; lIdx++) {
      lineShotLists[lIdx].push(assignedShot[lIdx] ?? 0);
    }

    // Pass 4: Guarantee ZERO orphaned shots! Any remaining unused shot gets attached to its matching speaker's line or proportional host line
    const unusedShots = Array.from({ length: M }, (_, idx) => idx).filter(
      (idx) => !usedShots.has(idx),
    );
    for (const sIdx of unusedShots) {
      const sp = shots[sIdx]?.speaker;
      let hostLine =
        sp && sp !== 'narrator'
          ? lines.findIndex((l) => l.speaker === sp)
          : -1;
      if (hostLine < 0) {
        hostLine = Math.min(N - 1, Math.floor((sIdx / M) * N));
      }
      lineShotLists[hostLine].push(sIdx);
    }
  }

  const slices: ShotTimelineSlice[] = [];
  for (let lIdx = 0; lIdx < N; lIdx++) {
    const shotIndices = lineShotLists[lIdx];
    const lineDur = safeDurations[lIdx];
    const count = Math.max(1, shotIndices.length);
    const subDur = lineDur / count;
    for (let k = 0; k < shotIndices.length; k++) {
      slices.push({
        shotIndex: shotIndices[k],
        lineIndex: lIdx,
        startInLineSec: k * subDur,
        durationSec: subDur,
      });
    }
  }
  return slices;
}

export function resolveShotIndexForLine(
  lines: Array<{ line_id?: string; speaker?: SpeakerId }>,
  lineIndex: number,
  shots: Array<{ speaker?: SpeakerId; line_id?: string }>,
): number {
  if (shots.length === 0) return -1;
  if (shots.length === 1) return 0;
  const timeline = buildSceneShotTimeline(
    lines,
    shots,
    lines.map(() => 3.0),
  );
  const firstSlice = timeline.find((s) => s.lineIndex === lineIndex);
  return firstSlice ? firstSlice.shotIndex : 0;
}

export function buildVoiceFingerprint(
  provider: VoEngineProvider | 'upload',
  speaker: SpeakerId,
  voiceIdentifier: string,
): string {
  return `${provider}:${speaker}:${voiceIdentifier.trim()}`;
}

export interface GeminiVoiceOption {
  name: GeminiTtsVoiceName;
  gender: 'Pria' | 'Wanita' | 'Netral';
  tone: string;
}

export const GEMINI_TTS_VOICES: GeminiVoiceOption[] = [
  { name: 'Charon', gender: 'Pria', tone: 'Informatif, hangat, berwibawa (Narator)' },
  { name: 'Puck', gender: 'Pria', tone: 'Lincah, ceria, santai ala YouTuber' },
  { name: 'Fenrir', gender: 'Pria', tone: 'Antusias, ekspresif, tegas' },
  { name: 'Orus', gender: 'Pria', tone: 'Tegas, dalam, dramatis' },
  { name: 'Enceladus', gender: 'Pria', tone: 'Lembut, berbisik hangat, intim' },
  { name: 'Iapetus', gender: 'Pria', tone: 'Jernih, natural, storytelling santai' },
  { name: 'Umbriel', gender: 'Pria', tone: 'Kalem, tenang, misterius' },
  { name: 'Algieba', gender: 'Pria', tone: 'Halus, ramah, mudah didengar' },
  { name: 'Alnilam', gender: 'Pria', tone: 'Mantap, lugas, edukatif' },
  { name: 'Kore', gender: 'Wanita', tone: 'Tegas, jelas, profesional' },
  { name: 'Zephyr', gender: 'Wanita', tone: 'Cerah, ramah, energik' },
  { name: 'Aoede', gender: 'Wanita', tone: 'Ringan, mengalir, bersahabat' },
  { name: 'Leda', gender: 'Wanita', tone: 'Muda, ekspresif, ceria' },
  { name: 'Despina', gender: 'Wanita', tone: 'Lembut, hangat, halus' },
  { name: 'Sulafat', gender: 'Wanita', tone: 'Hangat, ramah, storyteller akrab' },
  { name: 'Laomedeia', gender: 'Wanita', tone: 'Riang, bersemangat, hidup' },
  { name: 'Vindemiatrix', gender: 'Wanita', tone: 'Tenang, lembut, reflektif' },
];

export const GEMINI_EXPRESSION_TAGS = [
  { tag: '<gasp>', label: 'Kaget / Takjub' },
  { tag: '<chuckle>', label: 'Kekeh Hangat' },
  { tag: '<cheer>', label: 'Antusias / Kagum' },
  { tag: '<pff>', label: 'Heran Ringan' },
  { tag: '<tsk>', label: 'Decak / Unik' },
  { tag: '<laugh>', label: 'Tawa Ringan' },
  { tag: '<breath>', label: 'Tarik Napas' },
] as const;

const CLIENT_VO_EXPRESSION_TAG_REGEX =
  /\s*<(?:gasp|chuckle|cheer|pff|tsk|laugh|breath|sigh|cough|giggle|whisper|snicker|hmph|groan|yawn|applause|cry|sob|pant|throat[\s_-]?clear)>\s*/gi;

export function stripVoExpressionTags(raw: string | undefined): string {
  return String(raw || '')
    .replace(CLIENT_VO_EXPRESSION_TAG_REGEX, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function hasVoExpressionTags(raw: string | undefined): boolean {
  CLIENT_VO_EXPRESSION_TAG_REGEX.lastIndex = 0;
  return CLIENT_VO_EXPRESSION_TAG_REGEX.test(String(raw || ''));
}

export function getVoProviderLabel(provider: VoEngineProvider | string): string {
  if (provider === 'elevenlabs') return 'ElevenLabs';
  if (provider === 'gemini_tts' || provider === 'gemini_preview') {
    return 'Gemini Speech';
  }
  return 'Edge-TTS';
}

export function buildDefaultGeminiStyleInstruction(
  project: Pick<StoryProject, 'language' | 'project_title' | 'delivery_style' | 'story_idea'>,
): string {
  const lang = project.language || 'id';
  const interjectionsByLang: Record<StoryLanguage, string> = {
    id: '"Wah", "Eh", "Hah?"',
    en: '"Whoa", "Wait", "Huh?"',
    ru: '"Ого", "Погоди", "Что?"',
    ar: '"واو", "لحظة", "حقاً؟"',
    de: '"Wow", "Moment", "Echt?"',
  };
  const langNameByCode: Record<StoryLanguage, string> = {
    id: 'Indonesian (Bahasa Indonesia)',
    en: 'English',
    ru: 'Russian',
    ar: 'Arabic',
    de: 'German',
  };
  const topic =
    (project.project_title || '').trim().slice(0, 65) ||
    (project.delivery_style === 'education'
      ? 'Sejarah penemuan'
      : 'Cerita unik & inspiratif');
  return `Warm, relaxed and friendly, like chatting with a friend. Natural pace, a smile in the voice. Tone fits a "${topic}" faceless YouTube video. Talk to the listener like a person, not a lecture: vary pitch and pace, sound excited at discoveries, amused at funny parts, serious at sad parts. Keep the energy up with a smile in the voice. Never sigh or sound tired unless a tag asks for it. Lean into interjections like ${interjectionsByLang[lang]}. Pause briefly at "...". Speak in natural, conversational ${langNameByCode[lang]}. Perform the expression tags in angle brackets as sounds, never read them aloud.`;
}

export function getDefaultGeminiVoiceForSpeaker(
  speaker: SpeakerId,
): GeminiTtsVoiceName {
  switch (speaker) {
    case 'narrator':
      return 'Charon';
    case 'char_a':
      return 'Puck';
    case 'char_b':
      return 'Aoede';
    case 'char_c':
      return 'Fenrir';
    case 'char_d':
      return 'Zephyr';
    case 'char_e':
      return 'Orus';
    case 'char_f':
      return 'Kore';
    case 'char_g':
      return 'Alnilam';
    case 'char_h':
      return 'Leda';
    default:
      return 'Charon';
  }
}

export function getSpeakerVoProvider(
  project: StoryProject,
  speaker: SpeakerId,
): VoEngineProvider {
  const globalDefault: VoEngineProvider =
    project.vo_provider === 'elevenlabs'
      ? 'elevenlabs'
      : project.vo_provider === 'gemini_tts'
        ? 'gemini_tts'
        : 'edge_tts';
  if (speaker === 'narrator') {
    const p = project.narrator_voice?.vo_provider;
    return p === 'elevenlabs' || p === 'edge_tts' || p === 'gemini_tts'
      ? p
      : globalDefault;
  }
  const ch = project.characters.find((c) => c.id === speaker);
  const p = ch?.vo_provider;
  return p === 'elevenlabs' || p === 'edge_tts' || p === 'gemini_tts'
    ? p
    : globalDefault;
}

export function getExpectedCharacterVoiceId(
  project: StoryProject,
  speaker: SpeakerId,
  provider: VoEngineProvider = getSpeakerVoProvider(project, speaker),
): string {
  if (provider === 'elevenlabs') {
    return (project.voices[speaker] || '').trim();
  }
  if (provider === 'gemini_tts') {
    if (speaker === 'narrator') {
      return (
        project.narrator_voice?.gemini_voice ||
        getDefaultGeminiVoiceForSpeaker('narrator')
      ).trim();
    }
    const ch = project.characters.find((c) => c.id === speaker);
    return (
      ch?.gemini_voice || getDefaultGeminiVoiceForSpeaker(speaker)
    ).trim();
  }
  const lang = project.language || 'id';
  if (speaker === 'narrator') {
    return (
      project.narrator_voice?.edge_voice ||
      getDefaultEdgeProfileForSpeaker(lang, 'narrator').voice
    ).trim();
  }
  const ch = project.characters.find((c) => c.id === speaker);
  return (
    ch?.edge_voice ||
    getDefaultEdgeProfileForSpeaker(lang, speaker).voice
  ).trim();
}

export function getLineVoiceMismatchReason(
  line: {
    speaker: SpeakerId;
    audio_url?: string;
    tts_provider?: string;
    rendered_voice?: string;
    audio_locked?: boolean;
  },
  project: StoryProject,
): string | null {
  if (!line.audio_url) return null;
  if (!line.rendered_voice || line.tts_provider === 'upload') return null;

  const expectedProvider = getSpeakerVoProvider(project, line.speaker);
  const parts = line.rendered_voice.split(':');
  const renderedProviderRaw = parts[0];
  const renderedProvider: VoEngineProvider =
    renderedProviderRaw === 'elevenlabs' ||
    renderedProviderRaw === 'edge_tts' ||
    renderedProviderRaw === 'gemini_tts'
      ? renderedProviderRaw
      : line.tts_provider === 'elevenlabs' ||
          line.tts_provider === 'edge_tts' ||
          line.tts_provider === 'gemini_tts'
        ? line.tts_provider
        : expectedProvider;
  const renderedSpeaker = parts[1];
  const renderedVoiceId = parts.slice(2).join(':');
  const targetLabel =
    line.speaker === 'narrator' ? 'NARATOR' : line.speaker.toUpperCase();

  if (renderedSpeaker && renderedSpeaker !== line.speaker) {
    const renderedLabel =
      renderedSpeaker === 'narrator' ? 'NARATOR' : renderedSpeaker.toUpperCase();
    return `Audio dirender untuk ${renderedLabel}, padahal pembicara baris ini ${targetLabel}`;
  }
  if (!line.audio_locked && renderedProvider !== expectedProvider) {
    return `Audio memakai ${getVoProviderLabel(renderedProvider)}, sedangkan profil ${targetLabel} sekarang memakai ${getVoProviderLabel(expectedProvider)}`;
  }
  const expectedVoice = getExpectedCharacterVoiceId(
    project,
    line.speaker,
    renderedProvider,
  );
  if (renderedVoiceId && expectedVoice && renderedVoiceId !== expectedVoice) {
    return `Audio masih memakai suara lama (${renderedVoiceId}), berbeda dengan suara terkunci ${targetLabel} (${expectedVoice})`;
  }
  return null;
}

export function collectVoiceMismatchLines(
  project: StoryProject,
  sceneIds?: string[],
): Array<{
  sceneId: string;
  lineId: string;
  speaker: SpeakerId;
  reason: string;
}> {
  const issues: Array<{
    sceneId: string;
    lineId: string;
    speaker: SpeakerId;
    reason: string;
  }> = [];

  if (project.hook_tts.text.trim() && project.hook_tts.audio_url) {
    const hookReason = getLineVoiceMismatchReason(project.hook_tts, project);
    if (hookReason) {
      issues.push({
        sceneId: 'HOOK',
        lineId: 'hook_tts',
        speaker: project.hook_tts.speaker,
        reason: hookReason,
      });
    }
  }

  const allowed = sceneIds ? new Set(sceneIds) : null;
  for (const scene of project.scenes) {
    if (allowed && !allowed.has(scene.scene_id)) continue;
    for (const line of scene.lines) {
      const reason = getLineVoiceMismatchReason(line, project);
      if (reason) {
        issues.push({
          sceneId: scene.scene_id,
          lineId: line.line_id,
          speaker: line.speaker,
          reason,
        });
      }
    }
  }
  return issues;
}

export function computeProjectMetrics(project: StoryProject) {
  const totalScenes = project.scenes.length;
  const mainScenes = project.scenes.filter((s) => s.track === 'main_spine').length;
  const detourScenes = project.scenes.filter((s) => s.track === 'detour').length;
  const imagesReady = project.scenes.filter(
    (s) => getSceneUploadedImages(s).length > 0,
  ).length;
  const totalUploadedImages = project.scenes.reduce(
    (sum, s) => sum + getSceneUploadedImages(s).length,
    0,
  );
  const allLines = project.scenes.flatMap((s) => s.lines);
  const totalLines = allLines.length;
  const audioReady = allLines.filter((l) => Boolean(l.audio_url)).length;
  const estimatedDurationSec = Math.round(
    allLines.reduce(
      (sum, l) => sum + (l.duration_sec ?? estimateLineDuration(l.text)),
      0,
    ),
  );
  const dnaLockedCount = project.characters.filter((c) => Boolean(c.dna_locked)).length;
  const voiceLockedCount = project.characters.filter((c) => Boolean(c.voice_locked)).length;
  const locations = project.locations || [];
  const locationLockedCount = locations.filter((l) => Boolean(l.dna_locked)).length;

  return {
    totalScenes,
    mainScenes,
    detourScenes,
    imagesReady,
    totalUploadedImages,
    totalLines,
    audioReady,
    estimatedDurationSec,
    dnaLockedCount,
    voiceLockedCount,
    totalCharacters: project.characters.length,
    locationLockedCount,
    totalLocations: locations.length,
  };
}

const GENERIC_NAME_STOPWORDS = new Set([
  'ibu',
  'pak',
  'bapak',
  'mas',
  'mbak',
  'mba',
  'bang',
  'abang',
  'kak',
  'kakak',
  'dek',
  'dik',
  'adik',
  'adek',
  'nak',
  'om',
  'tante',
  'oma',
  'opa',
  'kakek',
  'nenek',
  'dok',
  'dokter',
  'bos',
  'narator',
  'kamu',
  'kau',
  'lo',
  'lu',
  'tokoh',
  'pemilik',
  'utama',
  'pendukung',
  'lama',
  'baru',
  'yang',
  'dan',
  'di',
  'ke',
  'ku',
  'mu',
  'ya',
  'si',
  'ni',
  'tu',
  'eh',
  'oh',
  'ah',
  'ha',
  'ok',
  'al',
  'el',
  'an',
  'in',
  'on',
  'of',
  'to',
  'at',
  'by',
  'no',
  'so',
  'up',
  'or',
  'is',
  'it',
  'dari',
  'the',
  'old',
  'new',
  'man',
  'woman',
]);

const TITLE_SAPAAN_GROUPS: string[][] = [
  ['pak', 'bapak', 'ayah', 'papa', 'papi', 'abi'],
  ['bu', 'ibu', 'mama', 'mami', 'bunda', 'umi', 'emak', 'mak'],
  ['mas', 'kang', 'aa'],
  ['mbak', 'mba', 'teh', 'teteh', 'neng'],
  ['bang', 'abang'],
  ['kak', 'kakak'],
  ['dek', 'dik', 'adik', 'adek'],
  ['nak', 'anak'],
  ['om', 'paman'],
  ['tante', 'bibi', 'bulek'],
  ['kakek', 'opa', 'eyang', 'mbah', 'aki'],
  ['nenek', 'oma', 'nini'],
  ['dok', 'dokter'],
  ['ustadz', 'ustad'],
  ['bos', 'atasan', 'manajer'],
  ['guru', 'dosen'],
  ['teman', 'temen', 'sahabat', 'sobat', 'sob', 'bro', 'sis', 'cuy', 'bray', 'bestie'],
  ['pacar', 'sayang', 'say', 'beb', 'suami', 'istri', 'pasangan'],
];

const DIRECT_CONVERSATIONAL_SAPAAN = [
  'kamu',
  'kau',
  'engkau',
  'anda',
  'lo',
  'lu',
  'elu',
  'situ',
  'sampean',
  'dikau',
  'kalian',
  'pak',
  'bapak',
  'bu',
  'ibu',
  'mas',
  'mbak',
  'mba',
  'bang',
  'abang',
  'kak',
  'kakak',
  'dek',
  'dik',
  'adik',
  'adek',
  'nak',
  'om',
  'tante',
  'oma',
  'opa',
  'kakek',
  'nenek',
  'bos',
  'dok',
  'dokter',
  'prof',
  'ustadz',
  'ustad',
  'bro',
  'sis',
  'cuy',
  'bray',
  'bestie',
  'gan',
  'say',
  'sayang',
  'beb',
];

function hasWholeWord(haystack: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
}

function getCharacterNameTokens(char: CharacterMeta): string[] {
  return (char.name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !GENERIC_NAME_STOPWORDS.has(t));
}

function matchCharacterByNameOrRoleSapaan(
  chars: CharacterMeta[],
  text: string,
  excludeId?: CharacterSlotId,
): CharacterSlotId[] {
  const lowered = text.toLowerCase();
  if (!lowered.trim()) return [];
  const matched: CharacterSlotId[] = [];

  for (const ch of chars) {
    if (!ch || !ch.id || ch.id === excludeId) continue;
    if (hasWholeWord(lowered, ch.id)) {
      matched.push(ch.id);
      continue;
    }
    const nameTokens = getCharacterNameTokens(ch);
    if (nameTokens.some((tok) => hasWholeWord(lowered, tok))) {
      matched.push(ch.id);
    }
  }

  // Match relational/title sapaan (e.g., "Pak", "Bu", "Kak", "Mas", "Dok", "Bro") against generated character name/role
  const charMetaTextMap = new Map<CharacterSlotId, string>();
  for (const ch of chars) {
    if (!ch || !ch.id || ch.id === excludeId) continue;
    charMetaTextMap.set(
      ch.id,
      `${ch.name || ''} ${ch.role || ''}`.toLowerCase(),
    );
  }

  for (const group of TITLE_SAPAAN_GROUPS) {
    const mentionedInVo = group.some((term) => hasWholeWord(lowered, term));
    if (!mentionedInVo) continue;
    const roleMatches = chars.filter((ch) => {
      if (!ch || !ch.id || ch.id === excludeId) return false;
      const metaText = charMetaTextMap.get(ch.id) || '';
      return group.some((term) => hasWholeWord(metaText, term));
    });
    if (roleMatches.length === 1 && !matched.includes(roleMatches[0].id)) {
      matched.push(roleMatches[0].id);
    }
  }

  return matched;
}

function findDetectedSapaanTerms(text: string): string[] {
  const lowered = text.toLowerCase();
  if (!lowered.trim()) return [];
  return DIRECT_CONVERSATIONAL_SAPAAN.filter((term) =>
    hasWholeWord(lowered, term),
  );
}

export function resolveSceneCharacterIds(
  project: StoryProject,
  scene: StoryScene,
): CharacterSlotId[] {
  const validIds = new Set<CharacterSlotId>(ALL_CHARACTER_SLOT_IDS);

  // Respect explicit per-scene character cast selection when configured
  if (Array.isArray(scene.cast_ids) && scene.cast_ids.length > 0) {
    const filtered = scene.cast_ids.filter((id) => validIds.has(id));
    if (filtered.length > 0) return filtered;
  }

  const matched = new Set<CharacterSlotId>();

  // 1. Include visual characters who speak in this scene or added shots (never 'narrator')
  for (const line of scene.lines || []) {
    if (line && line.speaker !== 'narrator' && validIds.has(line.speaker)) {
      matched.add(line.speaker);
    }
  }
  for (const extra of scene.extra_images || []) {
    if (extra && extra.speaker && validIds.has(extra.speaker)) {
      matched.add(extra.speaker);
    }
  }

  // 2. Detect visually present characters from VO lines, badge, image_prompt, and added shot captions
  const voAndVisualText = [
    ...(scene.lines || []).map((l) => l.text || ''),
    scene.badge || '',
    scene.image_prompt || '',
    ...(scene.extra_images || []).map((ex) => ex.caption || ''),
  ].join(' ');
  const allChars = (project.characters || []).filter(
    (c): c is CharacterMeta => Boolean(c && validIds.has(c.id)),
  );
  for (const id of matchCharacterByNameOrRoleSapaan(allChars, voAndVisualText)) {
    matched.add(id);
  }

  const ordered = (project.characters || [])
    .map((c) => c.id)
    .filter((id) => matched.has(id));

  return ordered.length > 0 ? ordered : ['char_a'];
}

export function resolveSceneLocation(
  project: StoryProject,
  scene: StoryScene,
): LocationMeta | undefined {
  const locations = project.locations || [];
  if (locations.length === 0) return undefined;

  // 1. Respect explicit scene.location_id if valid
  if (scene.location_id) {
    const exact = locations.find((l) => l.id === scene.location_id);
    if (exact) return exact;
  }

  // 2. Smart keyword match against scene badge + image_prompt + VO lines
  const haystack = [
    scene.badge || '',
    scene.image_prompt || '',
    ...(scene.lines || []).map((l) => l.text || ''),
  ]
    .join(' ')
    .toLowerCase();

  let bestLoc: LocationMeta | undefined;
  let bestScore = 0;
  for (const loc of locations) {
    const tokens = (loc.name || '')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 3 && !GENERIC_NAME_STOPWORDS.has(t));
    let score = 0;
    for (const token of tokens) {
      if (hasWholeWord(haystack, token)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestLoc = loc;
    }
  }

  return bestLoc || locations[0];
}

export function stripClothingFromCharacterDna(rawDna: string): string {
  const input = String(rawDna || '').trim();
  if (!input) return '';

  const rawSentences = input
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const clothingWordPattern =
    /\b(camisole|spaghetti[- ]strap|tank[- ]?top|singlet|undershirt|t-shirt|tshirt|tee|shirt|overshirt|flannel|turtleneck|pullover|knitwear|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|vest|suit|tuxedo|outerwear|parka|windbreaker|uniform|apron|dress|gown|skirt|midi[- ]skirt|mini[- ]skirt|maxi[- ]skirt|pleated[- ]skirt|denim[- ]skirt|pants|trousers|jeans|shorts|culottes|chinos|slacks|khakis|joggers|sweatpants|leggings|socks|shoes|sneakers|boots|heels|sandals|flip[- ]flops?|loafers?|flats|slip-?ons?|slippers|brassiere|bra|lingerie|outfit|attire|garment|clothing|clothes|costume|apparel|crop[- ]top|tube[- ]top|sleeveless[- ]top|polo[- ]?shirt|polo|button-?(?:down|up)|collared|necktie|bowtie|handbag|tote[- ]bag|sling[- ]bag|crossbody|backpack|purse|clutch|belt|wristwatch|watch|bracelet|necklace|earrings|sunglasses|cap|hat|beanie|sarong|kebaya|batik|koko|gamis)\b/i;

  const dressedLeadPattern =
    /^(?:and\s+)?(?:she\s+is\s+|he\s+is\s+|they\s+are\s+|is\s+)?(?:dressed\s+in|clad\s+in|wearing|paired\s+with)\s+(?:a|an|the)?\s*(?:simple|casual|formal|fitted|form-fitting|loose|plain|white|black|red|blue|green|olive|mustard|yellow|cream|beige|brown|navy|gray|grey|dark|light|[a-z-]+\s+){0,4}(?:camisole|spaghetti|tank|singlet|shirt|t-shirt|tee|overshirt|flannel|turtleneck|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|dress|skirt|pants|trousers|jeans|shorts|culottes|chinos|shoes|sneakers|sandals|uniform|apron|outfit|attire|garment|top|footwear|batik|koko|gamis)\b/i;

  const styleWrapperPattern =
    /^(?:the\s+overall\s+(?:art\s+|visual\s+)?style\s+is|overall\s+style\s+is|art\s+style\s+is|visual\s+style\s+is|rendered\s+in\s+(?:a|an)\s+(?:crisp|clean|2d|3d|realistic|digital)|consistent\s+with\s+a\s+crisp)/i;

  const facialIdentityKeywordPattern =
    /\b(face|facial|jawline|cheek|chin|eyes?|eyebrows?|nose|lips?|mouth|ears?|skin\s*tone|complexion|hair|hairstyle|bangs|fringe|ponytail|bun|bob|hijab|headscarf|eyeglasses|glasses|spectacles|age|years?\s+old|build|frame|posture|beard|mustache|stubble|freckles|mole)\b/i;

  const kept: string[] = [];

  for (const sentence of rawSentences) {
    if (styleWrapperPattern.test(sentence)) {
      continue;
    }

    let cleaned = sentence
      .replace(
        /,?\s*\b(?:and\s+)?(?:she\s+is\s+|he\s+is\s+|they\s+are\s+|is\s+)?(?:dressed\s+in|clad\s+in|wearing|paired\s+with)\s+(?:a|an|the)?[^.!?]*?\b(?:camisole|spaghetti[- ]strap|tank[- ]?top|singlet|undershirt|t-shirt|tshirt|tee|shirt|overshirt|flannel|turtleneck|pullover|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|vest|suit|outerwear|parka|windbreaker|uniform|apron|dress|gown|skirt|pants|trousers|jeans|shorts|culottes|chinos|slacks|shoes|sneakers|boots|sandals|slippers|heels|loafers|flats|outfit|attire|garment|clothing|clothes|costume|top|footwear|handbag|backpack|watch|bracelet|necklace|belt|batik|koko|gamis|kebaya|sarong|scarf)\b[^.!?]*/gi,
        '',
      )
      .replace(
        /,?\s*\b(?:with|in)\s+(?:a|an|the)?[^,.;!?]*?\b(?:camisole|spaghetti[- ]strap|tank[- ]?top|singlet|t-shirt|tshirt|shirt|blouse|sweater|hoodie|jacket|coat|dress|skirt|pants|trousers|jeans|culottes|shoes|sneakers|sandals|slippers|heels|uniform|apron|outfit|attire|handbag|backpack|watch|belt)\b[^,.;!?]*/gi,
        '',
      )
      .replace(/\s+,/g, ',')
      .replace(/,\s*([.!?])/g, '$1')
      .trim();

    if (!cleaned || /^[.!?]+$/.test(cleaned)) continue;

    if (dressedLeadPattern.test(cleaned)) {
      continue;
    }

    if (clothingWordPattern.test(cleaned)) {
      if (!facialIdentityKeywordPattern.test(cleaned)) {
        continue;
      }
      const prunedChunks = cleaned
        .split(/,\s*/)
        .map((chunk) => chunk.trim())
        .filter(
          (chunk) =>
            chunk &&
            (!clothingWordPattern.test(chunk) ||
              facialIdentityKeywordPattern.test(chunk)),
        );
      cleaned = prunedChunks.join(', ').replace(/,\s*([.!?])$/, '$1').trim();
      if (!cleaned || /^[.!?]+$/.test(cleaned)) continue;
    }

    if (!/[.!?]$/.test(cleaned)) {
      cleaned = `${cleaned}.`;
    }
    kept.push(cleaned);
  }

  const result = kept.join(' ').replace(/\s{2,}/g, ' ').trim();
  return result || input;
}

const STRAY_ACTION_GARMENT_TERMS =
  '(?:t-?shirt|tee|shirt|overshirt|flannel|turtleneck|pullover|knitwear|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|vest|suit|outerwear|parka|windbreaker|polo|button-?(?:down|up)|dress|skirt|pants|trousers|jeans|shorts|chinos|slacks|uniform|apron|batik|koko|gamis|kebaya|sarong|sneakers|loafers|boots|sandals|heels|outfit|attire)';

export function stripStrayClothingFromAction(actionText: string): string {
  const input = String(actionText || '').trim();
  if (!input) return '';
  const cleaned = input
    .replace(
      new RegExp(
        `,?\\s*\\b(?:wearing|dressed\\s+in|clad\\s+in)\\s+(?:a|an|the|his|her|their)?[^,.;!?]{0,75}\\b${STRAY_ACTION_GARMENT_TERMS}\\b(?:\\s+(?:over|under|with|and|paired\\s+with)\\s+[^,.;!?]{0,55}\\b${STRAY_ACTION_GARMENT_TERMS}\\b)?`,
        'gi',
      ),
      '',
    )
    .replace(
      new RegExp(
        `,?\\s*\\bin\\s+(?:a|an|his|her|their)\\s+(?:[a-z-]+\\s+){0,4}${STRAY_ACTION_GARMENT_TERMS}\\b(?:\\s+(?:over|under|and|with)\\s+(?:a|an|his|her|their)?\\s*(?:[a-z-]+\\s+){0,3}${STRAY_ACTION_GARMENT_TERMS}\\b)?`,
        'gi',
      ),
      '',
    )
    .replace(/\s+,/g, ',')
    .replace(/,\s*,+/g, ',')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^,\s*/, '')
    .replace(/,\s*\./g, '.')
    .trim();
  return cleaned || input;
}

export function stripCameraStarePhrases(text: string): string {
  const input = String(text || '').trim();
  if (!input) return '';
  return input
    .replace(
      /\b(?:looking|staring|gazing|smiling|glancing|peering|talking|speaking)\s+(?:directly\s+|straight\s+)?(?:at|into|toward|towards)\s+(?:the\s+)?(?:camera(?:\s+lens)?|lens|viewer)\b/gi,
      'looking candidly off-camera',
    )
    .replace(
      /\b(?:direct\s+eye\s+contact\s+with\s+(?:the\s+)?(?:camera|lens|viewer)|facing\s+(?:directly\s+)?(?:the\s+)?(?:camera|viewer)|posed\s+for\s+(?:the\s+)?camera)\b/gi,
      'candid three-quarter angle off-camera',
    )
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function hasCameraStarePhrase(text: string): boolean {
  const input = String(text || '').trim();
  if (!input) return false;
  return /\b(?:(?:looking|staring|gazing|smiling|glancing|peering|talking|speaking)\s+(?:directly\s+|straight\s+)?(?:at|into|toward|towards)\s+(?:the\s+)?(?:camera(?:\s+lens)?|lens|viewer)|direct\s+eye\s+contact\s+with\s+(?:the\s+)?(?:camera|lens|viewer)|facing\s+(?:directly\s+)?(?:the\s+)?(?:camera|viewer)|posed\s+for\s+(?:the\s+)?camera)\b/i.test(
    input,
  );
}

export function hasStrayClothingInAction(text: string): boolean {
  const input = String(text || '').trim();
  if (!input) return false;
  const re1 = new RegExp(
    `\\b(?:wearing|dressed\\s+in|clad\\s+in)\\s+(?:a|an|the|his|her|their)?[^,.;!?]{0,75}\\b${STRAY_ACTION_GARMENT_TERMS}\\b`,
    'i',
  );
  const re2 = new RegExp(
    `\\bin\\s+(?:a|an|his|her|their)\\s+(?:[a-z-]+\\s+){0,4}${STRAY_ACTION_GARMENT_TERMS}\\b`,
    'i',
  );
  return re1.test(input) || re2.test(input);
}

export function extractOutfitFromCharacterDna(rawDna: string): string {
  const input = String(rawDna || '').trim();
  if (!input) return '';

  const outfitKeywordPattern =
    /\b(wearing|dressed\s+in|clad\s+in|paired\s+with|t-shirt|tshirt|tee|shirt|overshirt|flannel|turtleneck|pullover|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|vest|suit|outerwear|parka|windbreaker|polo|button-?(?:down|up)|uniform|apron|dress|gown|skirt|pants|trousers|jeans|shorts|culottes|chinos|slacks|leggings|socks|shoes|sneakers|boots|heels|sandals|slippers|loafers?|flats|footwear|handbag|tote|backpack|purse|belt|wristwatch|watch|bracelet|necklace|earrings|accessories|outfit|attire|kebaya|sarong|batik|koko|gamis)\b/i;

  const sentences = input
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const matchedSentences: string[] = [];
  for (const s of sentences) {
    const wearingMatch = s.match(
      /\b(?:wearing|dressed\s+in|clad\s+in)\s+[^.!?]+/i,
    );
    if (wearingMatch && outfitKeywordPattern.test(wearingMatch[0])) {
      matchedSentences.push(wearingMatch[0].trim());
    } else if (outfitKeywordPattern.test(s)) {
      matchedSentences.push(s.replace(/[.!?]+$/, '').trim());
    }
  }

  return matchedSentences.join('; ').trim();
}

const CANONICAL_CHAR_ORDER: CharacterSlotId[] = [...ALL_CHARACTER_SLOT_IDS];

const SCREEN_SIDE_RANK: Record<CharacterScreenSide, number> = {
  far_left: 0,
  left: 1,
  center_left: 2,
  center: 3,
  center_right: 4,
  right: 5,
  far_right: 6,
  bg_center: 7,
};

export function resolveSceneCharacterBlocking(
  project: StoryProject,
  scene: StoryScene,
  castIdsOverride?: CharacterSlotId[],
): Record<CharacterSlotId, CharacterScreenSide> {
  const castIds = Array.from(
    new Set(
      castIdsOverride && castIdsOverride.length > 0
        ? castIdsOverride
        : resolveSceneCharacterIds(project, scene),
    ),
  );
  const result: Partial<Record<CharacterSlotId, CharacterScreenSide>> = {};

  // 1. Respect explicit positions locked on this scene
  if (scene.character_positions && typeof scene.character_positions === 'object') {
    for (const id of castIds) {
      const side = scene.character_positions[id];
      if (isValidStagePosition(side)) {
        result[id] = side;
      }
    }
  }

  // 2. Inherit locked screen-side continuity from the closest preceding scene in the SAME location
  const allScenes = project.scenes || [];
  const sceneIdx = allScenes.findIndex((s) => s.scene_id === scene.scene_id);
  const curLoc = (scene.location_id || '').trim();
  if (sceneIdx > 0 && curLoc) {
    for (let i = sceneIdx - 1; i >= 0; i -= 1) {
      const prev = allScenes[i];
      if ((prev.location_id || '').trim() !== curLoc) break;
      const prevMap = prev.character_positions;
      if (prevMap && typeof prevMap === 'object') {
        for (const id of castIds) {
          if (!result[id]) {
            const inherited = prevMap[id];
            if (isValidStagePosition(inherited)) {
              result[id] = inherited;
            }
          }
        }
      }
      if (castIds.every((id) => Boolean(result[id]))) break;
    }
  }

  // 3. Assign deterministic adaptive left-to-right stage zones matching the exact number of characters
  const sortedCanonical = [...castIds].sort(
    (a, b) => CANONICAL_CHAR_ORDER.indexOf(a) - CANONICAL_CHAR_ORDER.indexOf(b),
  );
  const unassigned = sortedCanonical.filter((id) => !result[id]);
  if (unassigned.length > 0) {
    const usedSides = new Set(Object.values(result));
    const preferredOrder = getDefaultStageOrderForCount(castIds.length);
    const available = preferredOrder.filter((s) => !usedSides.has(s));
    const fallbackPool = ALL_STAGE_POSITIONS.filter((s) => !usedSides.has(s));
    let fallbackIdx = 0;
    for (const id of unassigned) {
      result[id] =
        available.shift() ||
        fallbackPool.shift() ||
        preferredOrder[fallbackIdx++ % preferredOrder.length];
    }
  }

  return result as Record<CharacterSlotId, CharacterScreenSide>;
}

export function sortCastIdsLeftToRight(
  castIds: CharacterSlotId[],
  blockingMap: Partial<Record<CharacterSlotId, CharacterScreenSide>>,
): CharacterSlotId[] {
  return [...castIds].sort((a, b) => {
    const sideA = blockingMap[a] || 'center';
    const sideB = blockingMap[b] || 'center';
    const diff = (SCREEN_SIDE_RANK[sideA] ?? 3) - (SCREEN_SIDE_RANK[sideB] ?? 3);
    if (diff !== 0) return diff;
    return CANONICAL_CHAR_ORDER.indexOf(a) - CANONICAL_CHAR_ORDER.indexOf(b);
  });
}

export function formatSceneBlockingInstruction(
  project: StoryProject,
  scene: StoryScene,
  castIdsOverride?: CharacterSlotId[],
  activeSpeaker?: CharacterSlotId,
): string {
  const allChars = project.characters || [];
  const castIds =
    castIdsOverride && castIdsOverride.length > 0
      ? castIdsOverride
      : resolveSceneCharacterIds(project, scene);
  if (castIds.length === 0) return '';

  const blocking = resolveSceneCharacterBlocking(project, scene, castIds);
  const ordered = sortCastIdsLeftToRight(castIds, blocking);
  const sideLabels: Record<CharacterScreenSide, string> = {
    far_left: "FAR-LEFT OF FRAME (outermost viewer's left)",
    left: "FRAME LEFT (viewer's left side)",
    center_left: 'CENTER-LEFT OF FRAME',
    center: 'FRAME CENTER',
    center_right: 'CENTER-RIGHT OF FRAME',
    right: "FRAME RIGHT (viewer's right side)",
    far_right: "FAR-RIGHT OF FRAME (outermost viewer's right)",
    bg_center: 'MID-BACKGROUND CENTER (clearly visible slightly behind front row)',
  };

  const lines = ordered.map((id, idx) => {
    const ch = allChars.find((c) => c.id === id);
    const label = ch ? `${id.toUpperCase()} (${ch.name})` : id.toUpperCase();
    const side = blocking[id] || 'center';
    const speakingTag = activeSpeaker === id ? ' [SPEAKING]' : '';
    const isLeftSide = side === 'far_left' || side === 'left' || side === 'center_left';
    const isRightSide = side === 'far_right' || side === 'right' || side === 'center_right';
    const facingHint =
      ordered.length > 1
        ? side === 'bg_center'
          ? ' — positioned naturally in the mid-background center behind the front conversation, clearly recognizable without crowding'
          : isLeftSide
            ? ` — position #${idx + 1} of ${ordered.length} from left to right, body/gaze angled RIGHT toward companions`
            : isRightSide
              ? ` — position #${idx + 1} of ${ordered.length} from left to right, body/gaze angled LEFT toward companions`
              : ` — position #${idx + 1} of ${ordered.length} in the CENTER between companions`
        : ' — positioned steadily on this side of frame without mirroring across shots';
    return `- ${sideLabels[side]}: ${label}${speakingTag}${facingHint}`;
  });

  const groupSpacingNote =
    ordered.length >= 4
      ? ` MULTI-CHARACTER ENSEMBLE STAGING (${ordered.length} main characters): Use a natural wide/medium-wide composition with staggered foreground/midground depth so all ${ordered.length} characters are clearly spaced left-to-right with zero overlapping faces or merged bodies.`
      : '';

  const pairSummary =
    ordered.length >= 2
      ? `STRICT 180-DEGREE AXIS RULE: NEVER cross the 180-degree camera line or swap/mirror left-right character placement across Shot 1, Shot 2, Shot 3, or consecutive scenes at this location (${ordered
          .map((id) => `${id.toUpperCase()}=${(blocking[id] || 'center').toUpperCase()}`)
          .join(' | ')}).${groupSpacingNote}`
      : `STRICT SCREEN-SIDE & MIRRORING LOCK: Keep ${ordered[0].toUpperCase()} consistently oriented without horizontal mirroring across shots.`;

  return `${lines.join('\n')}\n${pairSummary}\nSTRICT ACCESSORY LEFT/RIGHT SIDE LOCK: Preserve the EXACT anatomical left/right body side of every accessory, wristwatch, bag strap/shoulder, hair clip, glasses, pin/badge, facial mark, and handheld prop defined in [LOCKED CHARACTER DNA] — NEVER flip watch wrist, bag shoulder, hair accessory side, or hand holding an object between shots.`;
}

export const SHOT_EXPRESSION_OPTIONS: Array<{
  id: ShotExpressionPreset;
  label: string;
  promptText: string;
}> = [
  {
    id: 'auto',
    label: 'Otomatis (Sesuai VO)',
    promptText: '',
  },
  {
    id: 'tenang',
    label: 'Tenang',
    promptText:
      'calm, relaxed and attentive look, natural believable emotion',
  },
  {
    id: 'gembira',
    label: 'Gembira',
    promptText:
      'casual and upbeat look, warm natural smile, believable emotion',
  },
  {
    id: 'excited',
    label: 'Excited / Semangat',
    promptText:
      'enthusiastic, bright-eyed and energized expression, genuine candid excitement',
  },
  {
    id: 'puas_sinis',
    label: 'Puas / Sinis',
    promptText:
      'confident wry smirk, playful teasing or knowing expression, subtle authentic emotion',
  },
  {
    id: 'bangkit_tegas',
    label: 'Bangkit / Tegas',
    promptText:
      'determined, focused and resolute expression, quiet inner conviction',
  },
  {
    id: 'penasaran',
    label: 'Penasaran',
    promptText:
      'curious, intrigued and thoughtful expression, attentive gaze with subtle raised brows',
  },
  {
    id: 'kaget',
    label: 'Kaget',
    promptText:
      'startled shock: wide eyes, raised eyebrows, open mouth in a sharp gasp, tense raised shoulders and expressive startled reaction',
  },
  {
    id: 'sedih_haru',
    label: 'Sedih / Haru',
    promptText:
      'quietly moved, reflective and gentle emotional look, subtle authentic vulnerability',
  },
  {
    id: 'serius_fokus',
    label: 'Serius / Fokus',
    promptText:
      'deeply absorbed, serious and concentrated expression, unposed candid emotion',
  },
];

export const SHOT_CAMERA_FRAMING_OPTIONS: Array<{
  id: ShotCameraFraming;
  label: string;
  shortShot: string;
}> = [
  {
    id: 'auto',
    label: 'Otomatis (Variasi Kamera Hidup)',
    shortShot: 'medium',
  },
  {
    id: 'over_the_shoulder',
    label: 'Over-the-Shoulder (OTS Bahu Blur)',
    shortShot: 'over-the-shoulder medium',
  },
  {
    id: 'foreground_frame',
    label: 'Foreground Frame (Bokeh Orang Depan)',
    shortShot: 'medium through foreground blur',
  },
  {
    id: 'medium',
    label: 'Medium Candid (35mm Natural)',
    shortShot: 'medium',
  },
  {
    id: 'two_shot_candid',
    label: 'Two-Shot Interaksi & Prop',
    shortShot: 'medium two-shot',
  },
  {
    id: 'wide_establishing',
    label: 'Wide Establishing (Ruang + Banyak Figuran)',
    shortShot: 'wide establishing',
  },
  {
    id: 'close_up',
    label: 'Close-Up Reaksi Emosi',
    shortShot: 'medium close-up',
  },
  {
    id: 'prop_insert',
    label: 'Close-Up Benda / Aksi Tangan',
    shortShot: 'tight close-up insert',
  },
  {
    id: 'whiteboard_diagram',
    label: 'Diagram Papan Tulis (Edukasi)',
    shortShot: 'medium beside visual diagram board',
  },
  {
    id: 'concept_illustration',
    label: 'Ilustrasi Konsep / Sains (Cutaway)',
    shortShot: 'macro conceptual visual cutaway',
  },
  {
    id: 'low_angle',
    label: 'Low Angle (Kamera Bawah, Kesan Kuat)',
    shortShot: 'low-angle shot from below looking up at the subject, dramatic night lighting',
  },
  {
    id: 'high_angle',
    label: 'High Angle (Dari Atas, Subjek Terlihat Kecil)',
    shortShot: 'high-angle overhead shot looking down, subject small within the wet street',
  },
  {
    id: 'tracking_follow',
    label: 'Tracking Follow (Kamera Mengikuti Subjek)',
    shortShot: 'tracking shot following the subject from behind at the same walking pace, reflections on wet ground',
  },
  {
    id: 'dutch_angle',
    label: 'Dutch Angle (Miring, Tegang / Misteri)',
    shortShot: 'dutch angle with tilted horizon, tense mysterious mood',
  },
  {
    id: 'back_shot',
    label: 'Back Shot (Subjek Membelakangi Kamera)',
    shortShot: 'back view of the subject walking away from camera, light beam on the ground ahead',
  },
  {
    id: 'extreme_close_up',
    label: 'Extreme Close-Up (Detail Cahaya / Benda)',
    shortShot: 'extreme close-up on a detail, flashlight beam or object, shallow depth of field',
  },
];

export function inferLocaleAndCrowdDefaults(
  project: StoryProject,
  location?: LocationMeta,
): {
  timeAndPlace: string;
  people: string;
  clothing: string;
  isPrivateRoom: boolean;
  countryLabel: string;
} {
  const lang = project.language || 'id';
  const locName = (location?.name || '').trim();
  const envText = `${locName} ${location?.environment_dna || ''} ${project.story_idea || ''} ${project.project_title || ''}`.toLowerCase();

  const isHistorical =
    /\b(kerajaan|majapahit|sriwijaya|kolonial|zaman dulu|masa lalu|abad\s+\d+|19\d\d|18\d\d|ancient|medieval|folklore|legenda|cerita rakyat|dynasty|kingdom|historical)\b/i.test(
      envText,
    );
  const eraPhrase = isHistorical
    ? 'historically authentic period matching the story era'
    : 'present day, 2020s';

  const isPrivateRoom =
    /\b(bedroom|kamar tidur|kamar kos|kamar pribadi|bathroom|kamar mandi|private study|ruang tamu rumah|living room at home|dapur rumah|home kitchen)\b/i.test(
      `${locName} ${location?.environment_dna || ''}`,
    ) &&
    !/\b(classroom|kelas|school|sekolah|campus|kampus|cafe|kafe|market|pasar|street|jalan|office|kantor|hospital|rumah sakit|bookstore|toko|restaurant|warung|station|stasiun|hall|aula|lab|laboratorium)\b/i.test(
      `${locName} ${location?.environment_dna || ''}`,
    );

  // Country & natural local people profile
  const isIndonesian =
    lang === 'id' ||
    /\b(indonesia|indonesian|jakarta|bandung|surabaya|jogja|yogyakarta|sma|smp|sd|warung|angkringan|kampus|kos|pesantren|nusantara|batik)\b/i.test(
      envText,
    );

  let countryLabel = 'Indonesian';
  let peopleDesc =
    'Except the locked main character(s) in the reference, everyone has the natural look of Indonesian people in a real photo taken in Indonesia: varied Southeast Asian features, natural skin texture, skin tones from light tan to deep brown, dark hair, believable clothes that fit the time and place of the story, natural human anatomy and proportions';

  if (!isIndonesian) {
    if (lang === 'ar') {
      countryLabel = 'Middle Eastern';
      peopleDesc =
        'Except the locked main character(s) in the reference, everyone has the natural look of ordinary local people matching the setting: authentic regional features, natural skin texture, believable everyday clothes matching the time and place, natural human anatomy and proportions';
    } else if (lang === 'de') {
      countryLabel = 'German';
      peopleDesc =
        'Except the locked main character(s) in the reference, everyone has the natural look of ordinary everyday people in Germany: varied authentic features, natural skin texture, believable contemporary clothes matching the time and place, natural human anatomy and proportions';
    } else if (lang === 'ru') {
      countryLabel = 'Russian';
      peopleDesc =
        'Except the locked main character(s) in the reference, everyone has the natural look of ordinary everyday people matching the setting: varied authentic features, natural skin texture, believable contemporary clothes matching the time and place, natural human anatomy and proportions';
    } else {
      countryLabel = 'local everyday';
      peopleDesc =
        'Except the locked main character(s) in the reference, everyone has the natural unretouched look of ordinary everyday people who genuinely belong to this country and setting: varied realistic features, natural skin texture, believable clothes matching the time and place, natural human anatomy and proportions';
    }
  }

  // Context-aware everyday crowd clothing rule
  let inferredClothing = isHistorical
    ? `Ordinary people here wear historically accurate everyday clothing matching the ${countryLabel} setting and era`
    : `Ordinary people here wear contemporary everyday ${countryLabel} clothes fitting the real setting; traditional or ceremonial costume only if the subject explicitly calls for it`;

  if (!isHistorical) {
    if (
      /\b(sma|high school|sekolah menengah atas|ruang kelas|classroom|kelas\s+\d+|murid|siswa)\b/i.test(
        envText,
      ) &&
      isIndonesian
    ) {
      inferredClothing =
        'Ordinary people here wear: Indonesian high school white and grey uniform shirts with school badges (seragam putih abu-abu) and teachers wear modest batik or neat collared shirts. Contemporary everyday clothes; traditional or ceremonial costume only if the subject says so';
    } else if (/\b(smp|junior high|sekolah menengah pertama)\b/i.test(envText) && isIndonesian) {
      inferredClothing =
        'Ordinary people here wear: Indonesian junior high school white and navy-blue uniform shirts with school badges (seragam putih biru). Contemporary everyday clothes; traditional or ceremonial costume only if the subject says so';
    } else if (/\b(kampus|university|college|kuliah|mahasiswa|library|perpustakaan|lab|laboratorium)\b/i.test(envText)) {
      inferredClothing = `Ordinary people here wear: contemporary ${countryLabel} university student casual attire (collared shirts, plain tees, light jackets, modest hijabs, canvas backpacks). Contemporary everyday clothes; traditional or ceremonial costume only if the subject says so`;
    } else if (/\b(kantor|office|meeting room|ruang rapat|coworking|perusahaan|bank)\b/i.test(envText)) {
      inferredClothing = isIndonesian
        ? 'Ordinary people here wear: contemporary Indonesian office attire (neat collared shirts, modern batik shirts, modest blouses, ID lanyards, trousers). Contemporary everyday clothes; traditional or ceremonial costume only if the subject says so'
        : 'Ordinary people here wear: contemporary smart-casual office attire (neat shirts, blouses, blazers, lanyards). Contemporary everyday clothes; traditional or ceremonial costume only if the subject says so';
    } else if (/\b(rumah sakit|hospital|klinik|clinic|puskesmas|dokter|apotek)\b/i.test(envText)) {
      inferredClothing = `Ordinary people here wear: ${countryLabel} medical staff in crisp white coats or scrubs and patients/visitors in contemporary everyday clothes; traditional or ceremonial costume only if the subject says so`;
    } else if (/\b(kafe|cafe|coffee|kopi|warung|restoran|restaurant|toko|bookstore|mall|pasar|market|stasiun|station|jalan|street|taman|park)\b/i.test(envText)) {
      inferredClothing = `Ordinary people here wear: contemporary everyday ${countryLabel} casual street wear (plain t-shirts, cotton shirts, light overshirts, modest hijabs, casual trousers, everyday bags). Contemporary everyday clothes; traditional or ceremonial costume only if the subject says so`;
    }
  }

  const settingLabel = locName || 'a real everyday location';
  const defaultTimeAndPlace = `${settingLabel} (${countryLabel} setting), ${eraPhrase}`;

  return {
    timeAndPlace: (project.flow_region_era || '').trim() || defaultTimeAndPlace,
    people: peopleDesc,
    clothing: (project.flow_crowd_clothing || '').trim() || inferredClothing,
    isPrivateRoom,
    countryLabel,
  };
}

function inferAutoShotFraming(params: {
  project: StoryProject;
  scene: StoryScene;
  shotIdx: number;
  totalShots: number;
  actionText: string;
  voText: string;
  castCount: number;
  isVisiblySpeaking: boolean;
  isPrivateRoom: boolean;
}): Exclude<ShotCameraFraming, 'auto'> {
  const {
    project,
    scene,
    shotIdx,
    actionText,
    voText,
    castCount,
    isVisiblySpeaking,
    isPrivateRoom,
  } = params;

  const combined = `${actionText} ${voText} ${scene.badge || ''}`.toLowerCase();
  const sceneIdx = Math.max(
    0,
    (project.scenes || []).findIndex((s) => s.scene_id === scene.scene_id),
  );
  const beatSeed = sceneIdx * 3 + shotIdx;

  // 1. Detect educational whiteboard / board visual diagram shot across all story modes
  const hasBoardCue =
    /\b(papan tulis|whiteboard|blackboard|chalkboard|sketsa|menggambar di papan|pointing at.*board|drawing.*diagram|skema di papan|catatan skema)\b/i.test(
      combined,
    );
  const hasTeacherOrHost =
    /\b(guru|pak\s+\w+|bu\s+\w+|dosen|teacher|professor|mentor|pengajar|spidol|marker|kapur)\b/i.test(
      combined,
    );
  const hasConceptDiscussion =
    /\b(medan magnet|gaya medan magnet|garis gaya|domain magnet|kutub magnet|induksi magnet|listrik statis|arus listrik|gravitasi|atom|molekul|elektron|partikel|reaksi kimia|sel darah|pembuluh darah|jantung|otak|neuron|sinapsis|fotosintesis|ekosistem|siklus air|gelombang|frekuensi|cahaya|lensa|teleskop|mikroskop|gerakan termal|tektonik|cara kerja|mekanisme|penampang|irisan melintang|magnetic field|magnetic domain|field lines|gravity|atomic|electric current|molecule|blood cell|circuit|diagram|physics|science|fenomena|petir|muatan listrik)\b/i.test(
      combined,
    );

  if (
    hasBoardCue ||
    (hasTeacherOrHost &&
      hasConceptDiscussion &&
      shotIdx === 0)
  ) {
    return 'whiteboard_diagram';
  }

  // 2. Universal scientific / educational / conceptual cutaway illustration across ALL story modes
  const hasCutawayOrMicroScience =
    /\b(medan magnet|gaya medan|garis gaya|domain magnet|gerakan termal|partikel|elektron|atom|molekul|pembuluh darah|sel darah|neuron|sinapsis|gelombang elektromagnet|gaya gravitasi|medan magnet bumi|arus listrik|rangkaian listrik|reaksi kimia|fotosintesis|siklus air|muatan listrik|kutub utara|kutub selatan|penampang|irisan melintang|cutaway|visualization|illustration of|microscopic|cross-section|magnetic domain|magnetic field|magnetic flux|field lines|atomic structure|thermal motion)\b/i.test(
      combined,
    );
  const explicitHumanAction =
    /\b(menulis|mencatat|mengangkat tangan|berdiri|tersenyum|melirik|menatap|memegang|menggosok|tas|ransel|writing|smiling|holding|packing|gesturing)\b/i.test(
      combined,
    );
  if (
    hasCutawayOrMicroScience &&
    (shotIdx >= 1 || !explicitHumanAction)
  ) {
    return 'concept_illustration';
  }
  if (
    hasConceptDiscussion &&
    shotIdx >= 1 &&
    project.delivery_style !== 'story'
  ) {
    return 'concept_illustration';
  }

  // 3. Explicit prop/hands insert cue
  if (
    /\b(close-?up.*hand|tangan.*memegang|gosok.*sendok|paku besi|magnet kulkas|zipping|packing.*books|detail.*benda|insert shot)\b/i.test(
      combined,
    ) &&
    castCount <= 1
  ) {
    return 'prop_insert';
  }

  // 4. Wide establishing beat on opening scene or explicit wide/room/crowd cue
  if (
    (!isPrivateRoom &&
      /\b(wide shot|establishing|seluruh kelas|barisan|upacara|suasana kelas|suasana ruang|ruangan ramai|penuh siswa|crowd)\b/i.test(
        combined,
      )) ||
    (!isPrivateRoom && sceneIdx === 0 && shotIdx === 0 && castCount >= 1)
  ) {
    return 'wide_establishing';
  }

  // 5. Dynamic film-camera rotation across consecutive shots (inspired by real cinema / reference screenshots!)
  if (castCount >= 2) {
    const multiCycle: Array<Exclude<ShotCameraFraming, 'auto'>> = isPrivateRoom
      ? ['over_the_shoulder', 'two_shot_candid', 'medium', 'over_the_shoulder', 'close_up']
      : [
          'over_the_shoulder',
          'foreground_frame',
          'two_shot_candid',
          'medium',
          'foreground_frame',
          'wide_establishing',
        ];
    return multiCycle[beatSeed % multiCycle.length];
  }

  const soloCycle: Array<Exclude<ShotCameraFraming, 'auto'>> = isPrivateRoom
    ? ['medium', 'close_up', 'medium', 'prop_insert']
    : isVisiblySpeaking
      ? ['foreground_frame', 'medium', 'over_the_shoulder', 'close_up']
      : ['foreground_frame', 'medium', 'wide_establishing', 'close_up'];
  return soloCycle[beatSeed % soloCycle.length];
}

type VoEmotionalMood =
  | 'shock'
  | 'excited'
  | 'joy'
  | 'angry'
  | 'sad'
  | 'smirk'
  | 'curious'
  | 'serious'
  | 'calm';

function detectVoEmotionalMood(
  voText: string,
  actionText: string,
  explicitExpr?: ShotExpressionPreset,
): VoEmotionalMood {
  if (explicitExpr && explicitExpr !== 'auto') {
    switch (explicitExpr) {
      case 'kaget':
        return 'shock';
      case 'excited':
        return 'excited';
      case 'gembira':
        return 'joy';
      case 'bangkit_tegas':
        return 'angry';
      case 'sedih_haru':
        return 'sad';
      case 'puas_sinis':
        return 'smirk';
      case 'penasaran':
        return 'curious';
      case 'serius_fokus':
        return 'serious';
      case 'tenang':
        return 'calm';
    }
  }

  const combined = `${voText} ${actionText}`.toLowerCase();
  if (
    /<\s*gasp\s*>|\b(kaget|terkejut|hah\?|seriusan|waduh|astaga|whoa+|woah+|omg|yikes|no\s+way|shocked|startled|surprised|flinch(?:ing|ed)?|terrified|scared|panic(?:ked|king)?|thunder(?:bolt|clap)?|lightning|petir|kilat|guntur|halilintar|gelegar|geledek)\b/i.test(
      combined,
    )
  ) {
    return 'shock';
  }
  if (
    /<\s*cheer\s*>|\b(semangat|excited|thrilled|amazing|incredible|awesome|woohoo|yes!|mantap|keren\s+banget|luar\s+biasa)\b/i.test(
      combined,
    )
  ) {
    return 'excited';
  }
  if (
    /<\s*(?:laugh|chuckle)\s*>|\b(ketawa|tertawa|lucu|ngakak|nyengir|gembira|senang|haha+|hehe+|hilarious|laughing|smiling|happy|upbeat|grinning)\b/i.test(
      combined,
    )
  ) {
    return 'joy';
  }
  if (
    /\b(marah|kesal|geram|bentak|angry|furious|mad|annoyed|frustrated|tegas|bangkit|tekad|pantang|bandel|bertahan|determined|resolute|firm)\b/i.test(
      combined,
    )
  ) {
    return 'angry';
  }
  if (
    /<\s*breath\s*>|\b(sedih|haru|kecewa|menangis|nangis|air\s+mata|sunyi|rindu|pilu|sad|crying|tears|sob(?:bing)?|somber|heartbroken|sorry|it'?s\s+okay|i'?ve\s+got\s+you|take\s+a\s+breath|comforting)\b/i.test(
      combined,
    )
  ) {
    return 'sad';
  }
  if (
    /<\s*(?:pff|tsk)\s*>|\b(nyeletuk|sinis|pede|yakin|bangga|smirk|teasing|confident|wry|sarcastic|sombong)\b/i.test(
      combined,
    )
  ) {
    return 'smirk';
  }
  if (
    /\b(kenapa|mengapa|bagaimana|apa\s+yang\s+terjadi|penasaran|heran|bingung|curious|puzzled|confused|wondering|weird|strange)\b|\?/.test(
      combined,
    )
  ) {
    return 'curious';
  }
  if (
    /\b(serius|fokus|rahasia|hati-hati|listen|careful|truth|secret|focused|serious)\b/i.test(
      combined,
    )
  ) {
    return 'serious';
  }
  return 'calm';
}

function inferAutoExpression(
  voText: string,
  actionText: string,
  isVisiblySpeaking: boolean,
  isNarratorOnly: boolean,
): string {
  const mood = detectVoEmotionalMood(voText, actionText);
  switch (mood) {
    case 'shock':
      return 'startled shock: wide eyes, raised eyebrows, open mouth in a sharp gasp, tense raised shoulders and expressive startled reaction';
    case 'excited':
      return 'bright-eyed excitement, lifted eyebrows, energetic animated smile and expressive leaning-in posture';
    case 'joy':
      return 'warm genuine laughter or bright smile, crinkled happy eyes, relaxed joyful facial acting';
    case 'angry':
      return 'sharp furrowed brows, intense focused eyes, firm set jaw and urgent expressive conviction';
    case 'sad':
      return 'deeply moved and tender emotional look, softened worried brows, genuine vulnerability or gentle comforting warmth';
    case 'smirk':
      return 'confident wry smirk, one raised brow, playful knowing facial acting';
    case 'curious':
      return 'curious intrigued expression, subtly tilted head, raised brows and attentive searching eyes';
    case 'serious':
      return 'earnest serious focus, steady brows and emotionally grounded expression';
    case 'calm':
    default:
      if (isNarratorOnly) {
        return 'absorbed candid expression matching the moment, natural believable emotion';
      }
      return isVisiblySpeaking
        ? 'lively expressive conversational facial acting matching the spoken emotion'
        : 'attentive expressive reaction matching the moment, natural emotion';
  }
}

function inferVoVisualDrama(
  voText: string,
  actionText: string,
): {
  visualEventCue: string;
  weatherOverrideCue: string;
  hasDramaticWeather: boolean;
} {
  const vo = String(voText || '');
  const action = String(actionText || '');
  const events: string[] = [];
  let weatherOverrideCue = '';
  let hasDramaticWeather = false;

  const voHasLightning =
    /\b(thunder(?:bolt|clap|storm)?|lightning|petir|kilat|guntur|halilintar|geledek|gelegar)\b/i.test(
      vo,
    );
  const actionHasLightning =
    /\b(lightning|thunderbolt|petir|kilat|flash\s+of\s+light)\b/i.test(action);
  if (voHasLightning) {
    hasDramaticWeather = true;
    weatherOverrideCue =
      'dramatic dark storm clouds outside with a bright jagged white-blue lightning bolt tearing across the sky and casting a sudden sharp flash of illumination across the scene and wet surfaces';
    if (!actionHasLightning) {
      events.push(
        'A bright jagged lightning bolt cracks vividly across the dark stormy sky in the background, casting a sudden bright electric flash over the wet street and characters',
      );
    }
  }

  const voHasWindStorm =
    /\b(wind|gust|gale|storm|typhoon|angin\s+kencang|badai|topan)\b/i.test(vo);
  const actionHasWind = /\b(wind|gust|whipping|blowing|angin)\b/i.test(action);
  if (voHasWindStorm && !actionHasWind) {
    hasDramaticWeather = true;
    events.push(
      'Strong stormy gusts whip the rain diagonally and flutter hair and clothing hems naturally',
    );
  }

  const voHasPhoneNotif =
    /\b(phone\s+rang|ringing|texted|message|notification|notif|berdering|bunyi\s+hp|chat\s+masuk)\b/i.test(
      vo,
    );
  const actionHasPhone = /\b(phone|smartphone|screen|handphone|hp)\b/i.test(
    action,
  );
  if (voHasPhoneNotif && !actionHasPhone) {
    events.push(
      'One character glances urgently at a lit smartphone screen held in hand',
    );
  }

  return {
    visualEventCue: events.join('. '),
    weatherOverrideCue,
    hasDramaticWeather,
  };
}

export type ConcreteSeatingPosture = Exclude<
  SeatingPosturePreset,
  'auto' | 'free'
>;

export const SEATING_POSTURE_OPTIONS: Array<{
  id: SeatingPosturePreset;
  label: string;
  shortLabel: string;
}> = [
  {
    id: 'auto',
    label: 'Otomatis (Samakan Mayoritas & Perabot)',
    shortLabel: 'Otomatis',
  },
  {
    id: 'seated_chairs',
    label: 'Duduk di Kursi / Sofa & Meja (Anti Lesehan)',
    shortLabel: 'Duduk Kursi/Sofa',
  },
  {
    id: 'seated_floor',
    label: 'Duduk Lesehan / Karpet / Tikar',
    shortLabel: 'Lesehan / Karpet',
  },
  {
    id: 'standing',
    label: 'Berdiri / Berjalan',
    shortLabel: 'Berdiri',
  },
  {
    id: 'counter_table',
    label: 'Di Depan / Balik Meja Konter',
    shortLabel: 'Meja Konter',
  },
  {
    id: 'free',
    label: 'Bebas Sesuai Tiap Adegan',
    shortLabel: 'Bebas',
  },
];

export const SEATING_POSTURE_LABELS: Record<ConcreteSeatingPosture, string> = {
  seated_chairs: 'Duduk di Kursi / Sofa',
  seated_floor: 'Duduk Lesehan / Karpet',
  standing: 'Berdiri / Berjalan',
  counter_table: 'Di Meja Konter',
};

export function detectExplicitPostureInText(
  text: string,
): ConcreteSeatingPosture | null {
  const input = String(text || '').trim();
  if (!input) return null;

  if (
    /\b(?:sit(?:ting|s)?\s+(?:together\s+|side\s+by\s+side\s+)?(?:cross-?legged|on\s+(?:the\s+|a\s+)?(?:woven\s+|jute\s+|braided\s+|patterned\s+|wooden\s+|floor\s+)?(?:floor|floorboards|rug|carpet|mat|tatami|ground|grass|floor\s+cushions?|cushions?|bean\s*bags?))|seated\s+(?:together\s+|side\s+by\s+side\s+)?(?:cross-?legged|on\s+(?:the\s+|a\s+)?(?:woven\s+|jute\s+|braided\s+|patterned\s+|wooden\s+|floor\s+)?(?:floor|floorboards|rug|carpet|mat|tatami|ground|grass|floor\s+cushions?|cushions?))|cross-?legged\s+(?:together\s+)?on\s+(?:the\s+|a\s+)?(?:woven\s+|jute\s+)?(?:floor|rug|carpet|mat)|kneel(?:ing)?\s+on\s+(?:the\s+|a\s+)?(?:floor|rug|carpet|mat)|lesehan|duduk\s+(?:di\s+)?(?:lantai|karpet|tikar|lesehan))\b/i.test(
      input,
    )
  ) {
    return 'seated_floor';
  }

  if (
    /\b(?:(?:stand(?:ing|s)?|lean(?:ing|s)?|perched|wait(?:ing)?|chat(?:ting)?|talk(?:ing)?)\s+(?:at|behind|across|beside|against|over)\s+(?:the\s+|a\s+)?(?:wooden\s+|shop\s+|cafe\s+|bookshop\s+|cashier\s+|front\s+|service\s+)?(?:counter|bar|checkout\s+desk|reception\s+desk|register)|behind\s+the\s+(?:shop\s+|wooden\s+|cafe\s+)?counter|leaning\s+on\s+(?:the\s+|a\s+)?(?:wooden\s+|shop\s+)?counter)\b/i.test(
      input,
    )
  ) {
    return 'counter_table';
  }

  if (
    /\b(?:sit(?:ting|s)?\s+(?:comfortably\s+|upright\s+|together\s+)?(?:in|on|at|around)\s+(?:their\s+|the\s+|two\s+|a\s+)?(?:wooden\s+|vintage\s+|cozy\s+|cushioned\s+|upholstered\s+|reading\s+|dining\s+|classroom\s+|office\s+|cafe\s+|wicker\s+|plastic\s+)?(?:armchairs?|chairs?|sofas?|couches?|settees?|benches?|stools?|booths?|desks?|coffee\s+tables?|reading\s+tables?|dining\s+tables?|tables?)|seated\s+(?:comfortably\s+|upright\s+|together\s+)?(?:in|on|at|around)\s+(?:their\s+|the\s+|two\s+|a\s+)?(?:wooden\s+|vintage\s+|cozy\s+|cushioned\s+|upholstered\s+|reading\s+|dining\s+|classroom\s+|office\s+|cafe\s+)?(?:armchairs?|chairs?|sofas?|couches?|settees?|benches?|stools?|booths?|desks?|coffee\s+tables?|reading\s+tables?|dining\s+tables?|tables?)|around\s+(?:a|the)\s+(?:low\s+)?(?:wooden\s+)?(?:coffee\s+table|reading\s+table|dining\s+table|cafe\s+table)|duduk\s+di\s+(?:kursi|sofa|bangku|meja))\b/i.test(
      input,
    )
  ) {
    return 'seated_chairs';
  }

  if (
    /\b(?:stand(?:ing|s)?\s+(?:together|side\s+by\s+side|face\s+to\s+face|opposite|near|by|in\s+front\s+of|beside|between|in\s+the\s+aisle|among|under|on\s+the\s+sidewalk|upright)|walk(?:ing|s)?\s+(?:together|along|down|past|through|toward|towards)|stroll(?:ing|s)?|berdiri|berjalan)\b/i.test(
      input,
    )
  ) {
    return 'standing';
  }

  return null;
}

export function inferLocationCanonicalPosture(
  project: StoryProject,
  loc: LocationMeta | undefined,
): ConcreteSeatingPosture | null {
  if (!loc) return null;
  if (loc.posture_locked === false || loc.seating_posture === 'free') {
    return null;
  }
  if (
    loc.seating_posture &&
    loc.seating_posture !== 'auto'
  ) {
    return loc.seating_posture;
  }

  const counts: Record<ConcreteSeatingPosture, number> = {
    seated_chairs: 0,
    seated_floor: 0,
    standing: 0,
    counter_table: 0,
  };

  for (const sc of project.scenes || []) {
    const resolved = resolveSceneLocation(project, sc);
    if (!resolved || resolved.id !== loc.id) continue;
    const mainDetected = detectExplicitPostureInText(sc.image_prompt || '');
    if (mainDetected) counts[mainDetected] += 1;
    for (const ex of sc.extra_images || []) {
      const exDetected = detectExplicitPostureInText(ex.caption || '');
      if (exDetected) counts[exDetected] += 1;
    }
  }

  const envText = `${loc.name || ''} ${loc.environment_dna || ''}`;
  const hasChairFurniture =
    /\b(armchairs?|chairs?|sofas?|couches?|settees?|benches?|stools?|booths?|classroom\s+desks?|student\s+desks?|dining\s+table|coffee\s+table|reading\s+table|cafe\s+table|office\s+desk)\b/i.test(
      envText,
    );
  const hasFloorOnlyFurniture =
    /\b(lesehan|tatami|floor\s+cushions?|tikar|karpet\s+lesehan|low\s+floor\s+table)\b/i.test(
      envText,
    ) && !hasChairFurniture;
  const hasCounterOnly =
    /\b(shop\s+counter|wooden\s+counter|cashier\s+counter|checkout\s+counter|reception\s+desk|service\s+counter)\b/i.test(
      envText,
    ) && !hasChairFurniture;

  const entries = (
    Object.entries(counts) as Array<[ConcreteSeatingPosture, number]>
  ).sort((a, b) => b[1] - a[1]);

  if (entries[0][1] > 0) {
    // If tied between chairs and floor, prefer chairs when the room actually has chairs/armchairs/sofas
    if (
      counts.seated_chairs > 0 &&
      counts.seated_chairs === counts.seated_floor &&
      hasChairFurniture
    ) {
      return 'seated_chairs';
    }
    return entries[0][0];
  }

  if (hasChairFurniture) return 'seated_chairs';
  if (hasFloorOnlyFurniture) return 'seated_floor';
  if (hasCounterOnly) return 'counter_table';
  return null;
}

export function resolveSceneEffectivePosture(
  project: StoryProject,
  scene: StoryScene,
  loc: LocationMeta | undefined,
): ConcreteSeatingPosture | null {
  if (scene.seating_posture === 'free') return null;
  if (
    scene.seating_posture &&
    scene.seating_posture !== 'auto'
  ) {
    return scene.seating_posture;
  }
  return inferLocationCanonicalPosture(project, loc);
}

export function enforceSeatingPostureInAction(
  rawText: string,
  lockedPosture: ConcreteSeatingPosture | null,
): string {
  const input = String(rawText || '').trim();
  if (!input || !lockedPosture) return input;

  let out = input;
  if (lockedPosture === 'seated_chairs') {
    out = out
      .replace(
        /\b(?:sitting|seated|sits)\s+(?:together\s+|side\s+by\s+side\s+)?cross-?legged\s+on\s+(?:a|the)\s+(?:woven\s+|jute\s+|braided\s+|patterned\s+|wooden\s+|floor\s+)?(?:rug|carpet|mat|floor|floorboards|ground|tatami)\b/gi,
        'seated comfortably in their chairs beside the table',
      )
      .replace(
        /\b(?:sitting|seated|sits)\s+(?:together\s+|side\s+by\s+side\s+|comfortably\s+)?on\s+(?:a|the)\s+(?:woven\s+|jute\s+|braided\s+|patterned\s+|wooden\s+|floor\s+)?(?:rug|carpet|mat|floor|floorboards|ground|floor\s+cushions?|cushions?)\b/gi,
        'seated comfortably in their chairs beside the table',
      )
      .replace(
        /\bcross-?legged\s+(?:together\s+)?on\s+(?:a|the)\s+(?:woven\s+|jute\s+|braided\s+)?(?:rug|carpet|mat|floor)\b/gi,
        'seated upright in their chairs',
      )
      .replace(
        /\b(?:kneeling|crouching|lounging)\s+(?:together\s+)?on\s+(?:a|the)\s+(?:woven\s+|jute\s+)?(?:rug|carpet|mat|floor)\b/gi,
        'seated in their chairs beside the table',
      )
      .replace(
        /\b(?:spread\s+out\s+|resting\s+|lying\s+|open\s+)?on\s+(?:a|the)\s+(?:woven\s+|jute\s+)?(?:rug|carpet|mat|floor)\s+between\s+them\b/gi,
        'open on the wooden table between them',
      );
  } else if (lockedPosture === 'seated_floor') {
    out = out.replace(
      /\b(?:sitting|seated|sits)\s+(?:comfortably\s+|upright\s+|together\s+)?(?:in|on)\s+(?:their\s+|the\s+|two\s+|a\s+)?(?:vintage\s+|cozy\s+|wooden\s+|cushioned\s+|upholstered\s+)?(?:armchairs?|chairs?|sofas?|couches?|stools?|benches?)\b/gi,
      'seated comfortably on the floor rug',
    );
  } else if (lockedPosture === 'standing') {
    out = out.replace(
      /\b(?:sitting|seated|sits)\s+(?:cross-?legged\s+)?(?:comfortably\s+|upright\s+|together\s+)?(?:in|on|at)\s+(?:their\s+|the\s+|two\s+|a\s+)?(?:vintage\s+|cozy\s+|wooden\s+|woven\s+|jute\s+)?(?:armchairs?|chairs?|sofas?|couches?|rug|carpet|mat|floor)\b/gi,
      'standing naturally upright',
    );
  } else if (lockedPosture === 'counter_table') {
    out = out.replace(
      /\b(?:sitting|seated|sits)\s+(?:cross-?legged\s+)?(?:together\s+)?on\s+(?:a|the)\s+(?:woven\s+|jute\s+)?(?:rug|carpet|mat|floor)\b/gi,
      'standing at the wooden counter',
    );
  }

  return out.replace(/\s{2,}/g, ' ').trim();
}

function getPosturePromptDirectives(
  posture: ConcreteSeatingPosture | null,
): {
  actionAnchor: string;
  lockDirective: string;
  avoidExtra: string;
} | null {
  if (!posture) return null;
  switch (posture) {
    case 'seated_chairs':
      return {
        actionAnchor:
          'Main character(s) remain seated comfortably upright on chairs/armchairs around the table with feet on the floor (NOT sitting on the floor or rug)',
        lockDirective:
          'STRICT SEATING & POSTURE LOCK (SAME ACROSS EVERY SCENE AT THIS LOCATION): Characters MUST remain seated upright on chairs/armchairs/sofa around the table with feet resting on the floor — NEVER sitting cross-legged, NEVER sitting on the floor, jute rug, carpet, or mat, and NEVER standing up mid-conversation.',
        avoidExtra:
          'sitting on floor, sitting cross-legged, sitting on rug, sitting on jute rug, sitting on carpet, floor seating, kneeling on floor, crouching on floor, lesehan',
      };
    case 'seated_floor':
      return {
        actionAnchor:
          'Main character(s) remain seated comfortably on the floor rug/mat (NOT in chairs or standing)',
        lockDirective:
          'STRICT SEATING & POSTURE LOCK (SAME ACROSS EVERY SCENE AT THIS LOCATION): Characters MUST remain seated comfortably on the floor rug/mat — NEVER suddenly seated on chairs/armchairs/sofas or standing up.',
        avoidExtra:
          'sitting on chairs, sitting in armchairs, seated on sofa, seated on bench, standing up',
      };
    case 'standing':
      return {
        actionAnchor:
          'Main character(s) remain standing naturally upright (NOT seated on chairs or floor)',
        lockDirective:
          'STRICT SEATING & POSTURE LOCK (SAME ACROSS EVERY SCENE AT THIS LOCATION): Characters MUST remain standing upright — NEVER suddenly sitting on chairs/sofas or sitting on the floor/rug.',
        avoidExtra:
          'sitting on floor, sitting cross-legged, sitting on rug, sitting on chairs, seated in armchairs',
      };
    case 'counter_table':
      return {
        actionAnchor:
          'Main character(s) remain positioned at the counter/table (NOT sitting on the floor or rug)',
        lockDirective:
          'STRICT SEATING & POSTURE LOCK (SAME ACROSS EVERY SCENE AT THIS LOCATION): Characters MUST remain positioned at the counter/table — NEVER sitting on the floor, rug, or moving away to floor seating.',
        avoidExtra:
          'sitting on floor, sitting cross-legged, sitting on rug, sitting on carpet, floor seating',
      };
  }
}

export function buildFlowPromptWithDna(
  project: StoryProject,
  scene: StoryScene,
  shotOverride?: {
    shotIndex: number;
    totalShots: number;
    caption?: string;
    cameraMotion?: CameraMotion;
    speaker?: CharacterSlotId;
    lineIndex?: number;
    pairedLineText?: string;
    pairedLineSpeaker?: SpeakerId;
    expression?: ShotExpressionPreset;
    shotFraming?: ShotCameraFraming;
    comicBgMode?: ComicBackgroundMode;
    samePoseReaction?: boolean;
  },
): string {
  const rawStyleAnchor = (
    project.visual_style_anchor ||
    DEFAULT_VISUAL_STYLE_ANCHOR
  ).trim();
  const styleAnchor = normalizeVisualStyleAnchorForFlow(rawStyleAnchor);
  const continuityNote = resolveContinuityNote(styleAnchor);
  const isRealisticStyle = isRealisticStyleAnchor(styleAnchor);

  const allChars = project.characters || [];
  const castIds = resolveSceneCharacterIds(project, scene);
  const sceneLines = scene.lines || [];
  const totalShots = Math.max(1, shotOverride?.totalShots || 1);
  const shotIdx = Math.max(0, shotOverride?.shotIndex || 0);

  // Pair this specific shot with its corresponding VO line(s)
  const resolvedLineIdx =
    typeof shotOverride?.lineIndex === 'number'
      ? Math.max(0, Math.min(sceneLines.length - 1, shotOverride.lineIndex))
      : Math.max(0, Math.min(sceneLines.length - 1, shotIdx));
  const pairedLine =
    shotOverride?.pairedLineText !== undefined
      ? {
          speaker:
            shotOverride.pairedLineSpeaker ||
            sceneLines[resolvedLineIdx]?.speaker ||
            'narrator',
          text: shotOverride.pairedLineText,
        }
      : sceneLines[resolvedLineIdx];

  const pairedLines =
    totalShots > 1 && pairedLine ? [pairedLine] : sceneLines;

  const visualDialogueSpeakers = Array.from(
    new Set(
      sceneLines
        .map((l) => l.speaker)
        .filter((sp): sp is CharacterSlotId => sp !== 'narrator'),
    ),
  );
  const isDialogueScene = visualDialogueSpeakers.length >= 2;
  const firstVisualSpeaker = visualDialogueSpeakers[0];
  const pairedVisualSpeaker =
    pairedLine && pairedLine.speaker !== 'narrator'
      ? (pairedLine.speaker as CharacterSlotId)
      : undefined;
  const activeSpeaker: CharacterSlotId | undefined =
    shotOverride?.speaker ||
    pairedVisualSpeaker ||
    (shotIdx > 0 ? undefined : scene.primary_speaker) ||
    firstVisualSpeaker;

  const isNarratorOnlyShot =
    pairedLines.length > 0 && pairedLines.every((l) => l.speaker === 'narrator');
  const isVisiblySpeakingOnScreen =
    Boolean(activeSpeaker) &&
    !isNarratorOnlyShot &&
    (Boolean(pairedVisualSpeaker) ||
      isDialogueScene ||
      Boolean(shotOverride?.speaker));

  const sanitizeStyleBleed = (text: string): string => {
    let cleaned = String(text || '').trim();
    if (!cleaned) return '';
    const lowerAnchor = styleAnchor.toLowerCase();
    const isMangaStyle =
      /\b(manga|monochrome|screentone|doujin|sketch|stickman)\b/.test(
        lowerAnchor,
      );
    if (!isMangaStyle) {
      cleaned = cleaned
        .replace(/,?\s*\bmanga-style\s+cross-hatching\s+shadows?\b/gi, '')
        .replace(/,?\s*\bcross-hatching\s+shadows?\b/gi, '')
        .replace(/,?\s*\bmonochrome\s+manga\b/gi, '');
    }
    if (isRealisticStyle) {
      cleaned = cleaned
        .replace(
          /\bwarm\s+3000k\s+hanging\s+edison\s+bulbs\s+casting\s+amber\s+pools\s+of\s+light\b/gi,
          'ordinary warm practical pendant lamps with soft natural falloff',
        )
        .replace(
          /\bhanging\s+edison\s+bulbs\s+casting\s+amber\s+pools\s+of\s+light\b/gi,
          'ordinary warm practical pendant lamps with soft natural falloff',
        )
        .replace(/\b3000k\s+hanging\s+edison\s+bulbs\b/gi, 'ordinary practical pendant lamps')
        .replace(/\bhanging\s+edison\s+bulbs\b/gi, 'simple practical hanging bulbs')
        .replace(/\bedison\s+bulbs\b/gi, 'ordinary warm bulbs')
        .replace(/\bcasting\s+amber\s+pools\s+of\s+light\b/gi, 'giving soft natural room light')
        .replace(/\bamber\s+pools\s+of\s+light\b/gi, 'soft natural warm light')
        .replace(/\bdust\s+motes\s+visible\s+in\s+the\s+air\b/gi, 'ordinary still indoor air')
        .replace(/\bfloating\s+dust\s+motes\b/gi, 'still indoor air')
        .replace(/\bdust\s+motes\b/gi, 'subtle ambient air')
        .replace(/\bwarm\s+late\s+afternoon\s+golden\s+sunlight\b/gi, 'soft natural late afternoon daylight')
        .replace(/\blate\s+afternoon\s+golden\s+sunlight\b/gi, 'soft natural late afternoon daylight')
        .replace(/\bgolden\s+window\s+light\b/gi, 'soft natural window daylight')
        .replace(/\bgolden\s+sunbeams\b/gi, 'soft afternoon daylight')
        .replace(/\bgolden\s+sunlight\b/gi, 'soft natural daylight')
        .replace(/\bvolumetric\s+(?:god\s+)?rays\b/gi, 'natural directional daylight')
        .replace(/\bcinematic\s+rim\s+light\b/gi, 'soft natural edge light')
        .replace(/\b(?:hyper-?realistic|ultra-?realistic)\b/gi, 'natural unretouched 35mm film');
    }
    return cleaned
      .replace(/\.{2,}/g, '.')
      .replace(/,\s*,+/g, ',')
      .replace(/\s{2,}/g, ' ')
      .trim();
  };

  const pairedVoText = (pairedLines || [])
    .map((l) => l.text || '')
    .join(' ');
  const shotCaptionForCast = (shotOverride?.caption || '').trim();
  const shotTextForCastScan = [
    pairedVoText,
    shotCaptionForCast,
    shotIdx === 0 ? scene.image_prompt || '' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const voMentionedIds = new Set<CharacterSlotId>(castIds);
  const autoAddedFromVo: CharacterSlotId[] = [];

  for (const matchedId of matchCharacterByNameOrRoleSapaan(
    allChars,
    shotTextForCastScan,
    activeSpeaker,
  )) {
    if (!voMentionedIds.has(matchedId)) {
      voMentionedIds.add(matchedId);
      autoAddedFromVo.push(matchedId);
    }
  }

  const detectedSapaanTerms =
    !isNarratorOnlyShot && project.delivery_style !== 'education'
      ? findDetectedSapaanTerms(pairedVoText)
      : [];

  if (detectedSapaanTerms.length > 0 && voMentionedIds.size <= 1) {
    const otherSceneSpeaker = (scene.lines || [])
      .map((l) => l.speaker)
      .find(
        (sp): sp is CharacterSlotId =>
          sp !== 'narrator' && !voMentionedIds.has(sp),
      );
    let inferredPartner: CharacterSlotId | undefined = otherSceneSpeaker;

    if (!inferredPartner) {
      const sceneIdx = (project.scenes || []).findIndex(
        (s) => s.scene_id === scene.scene_id,
      );
      const neighborScenes = [
        sceneIdx > 0 ? project.scenes[sceneIdx - 1] : undefined,
        sceneIdx >= 0 && sceneIdx + 1 < project.scenes.length
          ? project.scenes[sceneIdx + 1]
          : undefined,
      ];
      for (const ns of neighborScenes) {
        if (!ns) continue;
        const candidate = [
          ...(ns.cast_ids || []),
          ...(ns.lines || []).map((l) => l.speaker),
        ].find(
          (id): id is CharacterSlotId =>
            id !== 'narrator' &&
            !voMentionedIds.has(id as CharacterSlotId) &&
            allChars.some((c) => c.id === id),
        );
        if (candidate) {
          inferredPartner = candidate;
          break;
        }
      }
    }

    if (!inferredPartner) {
      inferredPartner = allChars.find(
        (c) => c && c.id && !voMentionedIds.has(c.id),
      )?.id;
    }

    if (inferredPartner) {
      voMentionedIds.add(inferredPartner);
      autoAddedFromVo.push(inferredPartner);
    }
  }
  const effectiveCastIds = Array.from(
    new Set([
      ...castIds,
      ...autoAddedFromVo,
      ...(activeSpeaker ? [activeSpeaker] : []),
    ]),
  );

  const blockingLockedActive =
    project.auto_inject_locked_blocking !== false &&
    scene.blocking_locked !== false;
  const sceneBlockingMap = resolveSceneCharacterBlocking(
    project,
    scene,
    effectiveCastIds,
  );
  const prioritizedCastIds = sortCastIdsLeftToRight(
    effectiveCastIds,
    sceneBlockingMap,
  );

  const getCharDisplayName = (id: CharacterSlotId): string => {
    const ch = allChars.find((c) => c && c.id === id);
    const rawName = (ch?.name || '').trim();
    if (!rawName) return id.toUpperCase();
    return rawName.charAt(0).toUpperCase() + rawName.slice(1);
  };

  const sceneLocation = resolveSceneLocation(project, scene);
  const locationLockedActive =
    project.auto_inject_locked_location !== false &&
    Boolean(
      sceneLocation &&
        sceneLocation.dna_locked &&
        sceneLocation.environment_dna.trim(),
    );

  const localeDefaults = inferLocaleAndCrowdDefaults(project, sceneLocation);
  const includeExtras =
    project.flow_include_extras !== false && !localeDefaults.isPrivateRoom;

  const formatStagePositionForPrompt = (
    side: CharacterScreenSide,
  ): { short: string; facing: string; bracket: string } => {
    switch (side) {
      case 'far_left':
        return {
          short: "viewer's far-left",
          facing: 'viewer-far-left, angled right',
          bracket: 'FAR-LEFT',
        };
      case 'left':
        return {
          short: "viewer's left",
          facing: 'viewer-left, facing right',
          bracket: 'LEFT',
        };
      case 'center_left':
        return {
          short: "viewer's center-left",
          facing: 'viewer-center-left, angled right',
          bracket: 'CENTER-LEFT',
        };
      case 'center_right':
        return {
          short: "viewer's center-right",
          facing: 'viewer-center-right, angled left',
          bracket: 'CENTER-RIGHT',
        };
      case 'right':
        return {
          short: "viewer's right",
          facing: 'viewer-right, facing left',
          bracket: 'RIGHT',
        };
      case 'far_right':
        return {
          short: "viewer's far-right",
          facing: 'viewer-far-right, angled left',
          bracket: 'FAR-RIGHT',
        };
      case 'bg_center':
        return {
          short: 'mid-background center',
          facing: 'mid-background center',
          bracket: 'BG-CENTER',
        };
      case 'center':
      default:
        return {
          short: 'frame center',
          facing: 'center',
          bracket: 'CENTER',
        };
    }
  };

  const summarizeGarmentAnchor = (outfitProse: string): string => {
    const cleaned = String(outfitProse || '')
      .replace(/^(?:wearing|dressed\s+in|clad\s+in)\s+/i, '')
      .trim();
    if (!cleaned) return '';
    const firstChunk = cleaned.split(/[.;,]/)[0]?.trim() || cleaned;
    const rawSlice =
      firstChunk.length <= 64
        ? firstChunk
        : firstChunk.slice(0, 61).replace(/\s+\S*$/, '').trim();
    return rawSlice
      .replace(
        /(?:\s+\b(?:over|under|with|and|in|on|at|to|from|a|an|the|of|paired|styled|layered)\b)+$/i,
        '',
      )
      .trim();
  };

  const resolveInternalTokens = (raw: string): string => {
    let text = raw
      .replace(
        /^(?:9:16\s+vertical\s+portrait(?:\s+panel)?|16:9\s+widescreen(?:\s+cinematic)?(?:\s+panel)?)\s*,?\s*/i,
        '',
      )
      .trim();

    const seenChar = new Set<string>();
    for (const ch of allChars) {
      if (!ch?.id) continue;
      const name = getCharDisplayName(ch.id);
      const side = sceneBlockingMap[ch.id];
      const sidePhrase =
        blockingLockedActive && prioritizedCastIds.length > 1 && side
          ? ` (on ${formatStagePositionForPrompt(side).short})`
          : '';
      const idWithParen = new RegExp(
        `\\b${ch.id}\\s*\\([^)]*\\)`,
        'gi',
      );
      text = text.replace(idWithParen, () => {
        const first = !seenChar.has(ch.id);
        seenChar.add(ch.id);
        return first ? `${name}${sidePhrase}` : name;
      });
      const bareId = new RegExp(`\\b${ch.id}\\b`, 'gi');
      text = text.replace(bareId, () => {
        const first = !seenChar.has(ch.id);
        seenChar.add(ch.id);
        return first ? `${name}${sidePhrase}` : name;
      });
    }

    if (sceneLocation) {
      const locIdRe = new RegExp(
        `\\b(?:at|in|inside)\\s+${sceneLocation.id}(?:\\s*\\([^)]*\\))?\\b`,
        'gi',
      );
      text = text.replace(locIdRe, 'in this setting');
      const bareLocRe = new RegExp(
        `\\b${sceneLocation.id}(?:\\s*\\([^)]*\\))?\\b`,
        'gi',
      );
      text = text.replace(bareLocRe, 'the setting');
    }

    return text
      .replace(/\s{2,}/g, ' ')
      .replace(/\.{2,}/g, '.')
      .trim();
  };

  const formatOutfitProse = (rawOutfit: string): string => {
    return sanitizeStyleBleed(rawOutfit)
      .replace(/^outfit\s*:\s*/i, '')
      .replace(/\b(?:TOP|BOTTOM|FOOTWEAR|ACCESSORIES)\s*:\s*/gi, '')
      .replace(/\s*;\s*/g, ', ')
      .replace(/\s*,\s*,+/g, ', ')
      .replace(/\.+$/g, '')
      .trim();
  };

  const stripEmbeddedOutfit = (bible: string): string => {
    const withoutBlocks = sanitizeStyleBleed(bible)
      .replace(/\s*\.?\s*\bOutfit\s*:\s*[\s\S]*$/i, '')
      .replace(/\s*\.?\s*\bTOP\s*:\s*[\s\S]*$/i, '')
      .trim();
    const faceOnly = stripClothingFromCharacterDna(withoutBlocks);
    return faceOnly.replace(/\.+$/g, '').trim();
  };

  const extractAccessoriesAnchor = (
    rawOutfitSpec: string,
    faceBible: string,
  ): string => {
    const pieces: string[] = [];
    const seen = new Set<string>();
    const pushUnique = (val: string) => {
      const cleaned = val
        .replace(/^accessories\s*:\s*/i, '')
        .replace(/\.+$/g, '')
        .trim();
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      pieces.push(cleaned);
    };

    const explicitAccMatch = rawOutfitSpec.match(
      /\bACCESSORIES\s*:\s*([^.\n;]+(?:[.,][^.\n;]+)?)/i,
    );
    if (explicitAccMatch?.[1]) {
      pushUnique(explicitAccMatch[1]);
    }

    const accessoryTermRegex =
      /\b(eyeglasses|glasses|spectacles|frames?|wristwatch|watch|bracelet|bangle|necklace|pendant|earrings?|studs?|ring|bag|backpack|tote|sling[- ]?bag|crossbody|satchel|purse|clutch|belt|hair\s*clip|hairpin|ribbon|headband|scrunchie|cap|hat|beanie|scarf|lanyard|badge|pin|brooch|tie|necktie|bowtie|hijab|headscarf|sunglasses)\b/i;

    const scanChunks = `${rawOutfitSpec}, ${faceBible}`
      .split(/[;\n]+|(?<=[.!?])\s+/)
      .flatMap((part) => part.split(/,\s*/))
      .map((s) => s.trim())
      .filter(Boolean);

    for (const chunk of scanChunks) {
      if (accessoryTermRegex.test(chunk)) {
        const cleaned = chunk
          .replace(/\b(?:TOP|BOTTOM|FOOTWEAR|ACCESSORIES)\s*:\s*/gi, '')
          .trim();
        if (cleaned.length >= 4 && cleaned.length <= 140) {
          pushUnique(cleaned);
        }
      }
    }

    if (pieces.length === 0) {
      return 'no extra accessories (do NOT invent eyeglasses, wristwatch, bags, jewelry, or hats)';
    }
    return pieces.slice(0, 4).join(', ');
  };

  // Pre-compute character DNA & locked outfit entries so we know if locked outfits are active
  // before sanitizing actionSentence AND can bind exact garment & accessory anchors to left-to-right blocking!
  const useDna = project.auto_inject_locked_dna !== false;
  let anyOutfitLocked = false;
  const charMetaById = new Map<
    CharacterSlotId,
    {
      name: string;
      side: CharacterScreenSide;
      faceAndBody: string;
      outfitProse: string;
      garmentAnchor: string;
      accessoriesAnchor: string;
      isOutfitLocked: boolean;
      isDnaLocked: boolean;
    }
  >();

  for (const id of prioritizedCastIds) {
    const ch = allChars.find((c) => c && c.id === id);
    if (!ch) continue;
    const name = getCharDisplayName(id);
    const side = sceneBlockingMap[id] || 'center';
    const isDnaLocked = Boolean(
      useDna && (ch.dna_locked || (ch.reference_sheet_url && ch.visual_bible?.trim())),
    );
    const isOutfitLocked = Boolean(isDnaLocked && ch.outfit_locked !== false);
    const lockedOutfitSpec = isOutfitLocked
      ? (ch.outfit_dna || '').trim() ||
        extractOutfitFromCharacterDna(ch.visual_bible || '')
      : '';
    const outfitProse = lockedOutfitSpec
      ? formatOutfitProse(lockedOutfitSpec)
      : '';
    if (isOutfitLocked && outfitProse) {
      anyOutfitLocked = true;
    }
    const rawCleanFace = isDnaLocked
      ? outfitProse
        ? stripEmbeddedOutfit(ch.visual_bible || '')
        : sanitizeStyleBleed(ch.visual_bible || '').replace(/\.+$/g, '').trim()
      : '';
    const faceAndBody =
      rawCleanFace ||
      (isDnaLocked
        ? sanitizeStyleBleed(ch.visual_bible || '').replace(/\.+$/g, '').trim()
        : '');
    const accessoriesAnchor = isDnaLocked
      ? extractAccessoriesAnchor(lockedOutfitSpec || outfitProse, faceAndBody)
      : '';
    charMetaById.set(id, {
      name,
      side,
      faceAndBody,
      outfitProse,
      garmentAnchor: summarizeGarmentAnchor(outfitProse),
      accessoriesAnchor,
      isOutfitLocked: Boolean(isOutfitLocked && outfitProse),
      isDnaLocked,
    });
  }

  const resolvedPosture: ConcreteSeatingPosture | null =
    locationLockedActive
      ? resolveSceneEffectivePosture(project, scene, sceneLocation)
      : null;

  const rawAction = sanitizeStyleBleed(scene.image_prompt || '');
  const shotNote = sanitizeStyleBleed(shotOverride?.caption || '');
  let rawResolvedAction =
    shotIdx > 0
      ? shotNote
        ? resolveInternalTokens(shotNote)
        : shotOverride?.pairedLineText?.trim()
          ? `Follow-up beat in the same setting, the characters react to this moment: "${shotOverride.pairedLineText.trim()}"`
          : `Follow-up candid angle in the same setting continuing from Shot 1: ${resolveInternalTokens(rawAction || 'characters continuing their conversation naturally')}`
      : resolveInternalTokens(
          rawAction || 'Candid everyday storytelling moment in the setting.',
        );

  if (anyOutfitLocked) {
    rawResolvedAction = stripStrayClothingFromAction(rawResolvedAction);
  }
  if (resolvedPosture) {
    rawResolvedAction = enforceSeatingPostureInAction(
      rawResolvedAction,
      resolvedPosture,
    );
  }
  rawResolvedAction = stripCameraStarePhrases(rawResolvedAction);

  const actionSentence = rawResolvedAction
    ? rawResolvedAction.charAt(0).toUpperCase() +
      rawResolvedAction.slice(1).replace(/\.?$/, '')
    : 'Candid everyday moment in the setting';

  // Resolve shot framing (explicit user choice OR dynamic auto cinematography)
  const requestedFraming: ShotCameraFraming =
    shotOverride?.shotFraming || scene.shot_framing || 'auto';
  const resolvedFraming: Exclude<ShotCameraFraming, 'auto'> =
    requestedFraming !== 'auto'
      ? requestedFraming
      : inferAutoShotFraming({
          project,
          scene,
          shotIdx,
          totalShots,
          actionText: actionSentence,
          voText: pairedVoText,
          castCount: prioritizedCastIds.length,
          isVisiblySpeaking: isVisiblySpeakingOnScreen,
          isPrivateRoom: localeDefaults.isPrivateRoom,
        });

  const framingPreset =
    SHOT_CAMERA_FRAMING_OPTIONS.find((f) => f.id === resolvedFraming) ||
    SHOT_CAMERA_FRAMING_OPTIONS[3];

  // Resolve expression & emotional mood (explicit dropdown choice OR inferred from VO/action including <gasp>/<laugh> tags)
  const requestedExpression: ShotExpressionPreset =
    shotOverride?.expression || scene.expression || 'auto';
  const expressionPreset = SHOT_EXPRESSION_OPTIONS.find(
    (e) => e.id === requestedExpression,
  );
  const resolvedMood = detectVoEmotionalMood(
    pairedVoText,
    actionSentence,
    requestedExpression,
  );
  const voDrama =
    resolvedFraming === 'concept_illustration'
      ? { visualEventCue: '', weatherOverrideCue: '', hasDramaticWeather: false }
      : inferVoVisualDrama(pairedVoText, actionSentence);

  const baseExpression =
    expressionPreset && expressionPreset.id !== 'auto' && expressionPreset.promptText
      ? expressionPreset.promptText
      : inferAutoExpression(
          pairedVoText,
          actionSentence,
          isVisiblySpeakingOnScreen,
          isNarratorOnlyShot,
        );
  const resolvedExpression =
    resolvedFraming === 'concept_illustration'
      ? baseExpression
      : `${baseExpression.replace(/\.+$/g, '')}; candid off-camera eye focus, never staring into the camera lens`;

  // Build strict LEFT-TO-RIGHT spatial frame anchor (binding position + top garment)
  const frameLayoutParts: string[] = [];
  if (
    resolvedFraming !== 'concept_illustration' &&
    blockingLockedActive &&
    prioritizedCastIds.length >= 2
  ) {
    for (const id of prioritizedCastIds) {
      const meta = charMetaById.get(id);
      if (!meta) continue;
      const posInfo = formatStagePositionForPrompt(meta.side);
      const anchor = meta.garmentAnchor ? ` (${meta.garmentAnchor})` : '';
      frameLayoutParts.push(`[${posInfo.bracket}] ${meta.name}${anchor}`);
    }
  }
  const frameLayoutAnchor =
    frameLayoutParts.length >= 2
      ? `STRICT LEFT-TO-RIGHT FRAME LAYOUT (never flip or mirror): ${frameLayoutParts.join(' | ')}`
      : '';

  // Build emotion-aware speaking vs. listening acting cue (never freeze shocked/dramatic characters into calm chat!)
  const getSpeakerListenerActing = (
    mood: VoEmotionalMood,
    speakerLabel: string,
    listenerLabel: string,
  ): string => {
    switch (mood) {
      case 'shock':
        return `${speakerLabel} is visibly startled and gasping in shock toward ${listenerLabel} — wide eyes, raised brows, open gasp, hunched startled shoulders and protective raised hand/clutching chest — while ${listenerLabel} reacts with alert concern, leaning slightly in or reaching out reassuringly (NOT stiffly calm!); neither looks into the camera lens`;
      case 'excited':
        return `${speakerLabel} is speaking with energetic animated hand gestures and bright eyes toward ${listenerLabel}, while ${listenerLabel} leans in eagerly with an engaged expressive face; neither looks into the camera lens`;
      case 'joy':
        return `${speakerLabel} is laughing or beaming warmly toward ${listenerLabel} with crinkled happy eyes and lively posture, while ${listenerLabel} shares an amused warm smile; neither looks into the camera lens`;
      case 'angry':
        return `${speakerLabel} is speaking intensely with furrowed brows and urgent emphatic gestures toward ${listenerLabel}, while ${listenerLabel} reacts with tense guarded posture and serious furrowed brows; neither looks into the camera lens`;
      case 'sad':
        return `${speakerLabel} looks visibly moved or worried with softened brows and vulnerable expression toward ${listenerLabel}, while ${listenerLabel} responds with gentle comforting concern; neither looks into the camera lens`;
      case 'smirk':
        return `${speakerLabel} speaks with a playful knowing smirk and raised brow toward ${listenerLabel}, while ${listenerLabel} reacts with curious or wryly amused expression; neither looks into the camera lens`;
      case 'curious':
        return `${speakerLabel} asks inquisitively with tilted head and raised brow toward ${listenerLabel}, while ${listenerLabel} reacts thoughtfully with attentive focus; neither looks into the camera lens`;
      case 'serious':
        return `${speakerLabel} speaks earnestly with focused serious gaze toward ${listenerLabel}, while ${listenerLabel} listens intently with grave attentive posture; neither looks into the camera lens`;
      case 'calm':
      default:
        return `${speakerLabel} is speaking naturally with expressive facial acting and lively gesture toward ${listenerLabel}, while ${listenerLabel} listens with responsive attentive eye contact; neither looks into the camera lens`;
    }
  };

  let interactionCue = '';
  if (resolvedFraming === 'concept_illustration') {
    interactionCue =
      'Pure visual educational cutaway illustrating the physical/scientific phenomenon clearly with shapes, arrows, and natural motion—no readable text or labels.';
  } else if (isVisiblySpeakingOnScreen && activeSpeaker) {
    const speakerName = getCharDisplayName(activeSpeaker);
    const speakerSide = sceneBlockingMap[activeSpeaker];
    const speakerSideText =
      blockingLockedActive && prioritizedCastIds.length > 1 && speakerSide
        ? ` (on ${formatStagePositionForPrompt(speakerSide).short})`
        : '';
    if (prioritizedCastIds.length > 1) {
      const listenerNames = prioritizedCastIds
        .filter((id) => id !== activeSpeaker)
        .map((id) => {
          const nm = getCharDisplayName(id);
          const sd = sceneBlockingMap[id];
          return blockingLockedActive && sd
            ? `${nm} (on ${formatStagePositionForPrompt(sd).short})`
            : nm;
        })
        .join(' and ');
      interactionCue = getSpeakerListenerActing(
        resolvedMood,
        `${speakerName}${speakerSideText}`,
        listenerNames,
      );
    } else if (detectedSapaanTerms.length > 0) {
      interactionCue = `${speakerName} reacts expressively toward an off-edge conversation partner in a natural three-quarter frame, eyes angled off-camera away from the lens`;
    } else {
      interactionCue = `${speakerName} shows clear ${resolvedMood === 'shock' ? 'startled shock and reactive body language' : 'expressive candid emotion'} angled naturally toward nearby props or off-camera space rather than at the camera lens`;
    }
  } else if (isNarratorOnlyShot) {
    interactionCue =
      resolvedMood === 'shock'
        ? 'Candid reactive moment with startled wide-eyed expressions and tense body language—nobody looks into the camera lens'
        : 'Candid unposed observational moment with genuine natural facial acting—nobody poses or looks into the camera lens';
  } else if (prioritizedCastIds.length === 1) {
    const soloName = getCharDisplayName(prioritizedCastIds[0]);
    interactionCue = `${soloName} shows clear emotional facial acting in a natural three-quarter angle, gaze directed off-camera toward the object or surroundings—never posing or looking at the camera lens`;
  } else if (prioritizedCastIds.length >= 2) {
    interactionCue =
      'Expressive candid emotional interaction between the characters with eye contact directed toward each other or the event—nobody looking at the camera lens';
  }

  // Build dynamic cinema/comic composition instruction adapted to style
  let compositionInstruction = '';
  let visualDiagramCue = '';
  const mediumStyleTag = isRealisticStyle ? '35mm cinema' : 'dynamic storytelling';
  const lensDetailTag = isRealisticStyle ? '35mm film' : 'dynamic';
  const bgCrowdPhrase = includeExtras
    ? 'one to three main people in sharp focus, natural background extras and everyday people softly out of focus in the background'
    : 'one to three main people in sharp focus, natural lived-in background softly out of focus';

  if (resolvedFraming === 'over_the_shoulder') {
    compositionInstruction = `Over-the-shoulder ${mediumStyleTag} composition: foreground shoulder and side of head softly blurred on one frame edge creating real depth, sharp focus on the reacting/speaking character in midground (${bgCrowdPhrase}), candid gaze away from the lens`;
  } else if (resolvedFraming === 'foreground_frame') {
    compositionInstruction = `Layered ${lensDetailTag} shoot-through composition: softly out-of-focus foreground people/shoulders/room edge framing the left or right foreground edge, crisp sharp focus on the main subject in midground (${bgCrowdPhrase}), natural candid gaze away from the lens`;
  } else if (resolvedFraming === 'wide_establishing') {
    compositionInstruction = `Wide establishing ${lensDetailTag} shot showing the full real environment with natural spatial depth, ${includeExtras ? 'multiple believable local background people going about ordinary activity throughout the space' : 'authentic lived-in details throughout the room'}, main character(s) integrated naturally in the space`;
  } else if (resolvedFraming === 'two_shot_candid') {
    compositionInstruction = `Asymmetric candid two-shot/group interaction around a real physical prop or event, subtle out-of-focus foreground edge depth, ${bgCrowdPhrase}, never stiff symmetrical side-by-side posing`;
  } else if (resolvedFraming === 'close_up') {
    compositionInstruction = `Intimate ${lensDetailTag} medium close-up capturing vivid facial expression and off-camera eye focus, shallow depth of field melting background ${includeExtras ? 'and distant background people ' : ''}into soft depth, gaze directed off-camera toward partner or prop`;
  } else if (resolvedFraming === 'prop_insert') {
    compositionInstruction = `Tight ${lensDetailTag} close-up focusing sharply on hands interacting with the key physical object/prop mentioned in the action, shallow depth of field softly blurring the surroundings`;
  } else if (resolvedFraming === 'whiteboard_diagram') {
    compositionInstruction = `Medium ${lensDetailTag} shot framing the speaker/teacher in sharp focus beside a real whiteboard/chalkboard or sketchpad displaying a clean hand-drawn visual diagram of the explained concept, ${includeExtras ? 'room details and listeners softly out of focus in the foreground/background' : 'authentic room details softly out of focus'}`;
    visualDiagramCue = `Clean hand-drawn visual diagram sketched on the whiteboard/board illustrating the concept visually (e.g. curved field lines, directional arrows, particles, cross-section shapes) — PURE VISUAL LINES AND SYMBOLS ONLY with ZERO readable letters, words, or garbled text`;
  } else if (resolvedFraming === 'concept_illustration') {
    compositionInstruction = `Clean high-craft educational visual cutaway / macro diagram visualization illustrating the invisible scientific or conceptual mechanism directly (clear directional flow, field curves, aligned particles/domains, or physical cross-section), uncluttered focal clarity, zero text or labels`;
    visualDiagramCue = `Dedicated conceptual visual explanation depicting "${actionSentence}" using clear physical/scientific visual metaphors (arrows, field flux lines, macro metallic/organic structure, clean lighting) — ZERO text, ZERO letters, ZERO numbers, ZERO watermarks`;
  } else {
    compositionInstruction = `Candid diagonal ${lensDetailTag} medium shot with natural foreground-to-background depth, ${bgCrowdPhrase}, unposed gaze away from the camera lens`;
  }

  if (frameLayoutAnchor) {
    compositionInstruction = `${frameLayoutAnchor}. ${compositionInstruction}`;
  }

  // Build subject descriptions & explicit locked main-character face, clothing & accessories summary
  const subjectEntries: string[] = [];
  const lockedFaceEntries: string[] = [];
  const lockedMainClothingEntries: string[] = [];
  const lockedAccessoriesEntries: string[] = [];

  if (resolvedFraming !== 'concept_illustration' && prioritizedCastIds.length > 0) {
    for (const id of prioritizedCastIds) {
      const meta = charMetaById.get(id);
      if (!meta) continue;
      const isTalker = isVisiblySpeakingOnScreen && activeSpeaker === id;
      const sideText =
        blockingLockedActive && prioritizedCastIds.length > 1
          ? formatStagePositionForPrompt(meta.side).facing
          : '';
      const talkText = isTalker
        ? 'speaking'
        : prioritizedCastIds.length > 1 && isVisiblySpeakingOnScreen
          ? 'listening, mouth closed'
          : '';
      const metaTags = [sideText, talkText].filter(Boolean).join(', ');
      const header = metaTags ? `${meta.name} (${metaTags})` : meta.name;

      if (!meta.isDnaLocked) {
        subjectEntries.push(header);
        continue;
      }

      if (meta.faceAndBody) {
        lockedFaceEntries.push(`${meta.name} (${id.toUpperCase()}): ${meta.faceAndBody}`);
      }
      if (meta.isOutfitLocked && meta.outfitProse) {
        lockedMainClothingEntries.push(`${meta.name} wears ${meta.outfitProse}`);
      }
      if (meta.accessoriesAnchor) {
        lockedAccessoriesEntries.push(`${meta.name}: ${meta.accessoriesAnchor}`);
      }

      const detailParts = [
        meta.faceAndBody
          ? `LOCKED FACE & IDENTITY (100% MATCH ATTACHED CHARACTER REFERENCE / RECURRING CHARACTER): ${meta.faceAndBody}`
          : '',
        meta.outfitProse
          ? `EXACT LOCKED OUTFIT (DO NOT CHANGE OR SWAP LAYERS): ${meta.outfitProse}`
          : '',
        meta.accessoriesAnchor
          ? `EXACT ACCESSORIES: ${meta.accessoriesAnchor}`
          : '',
      ].filter(Boolean);

      subjectEntries.push(
        detailParts.length > 0 ? `${header}: ${detailParts.join('; ')}` : header,
      );
    }
  }

  const combinedFaceLockField =
    lockedFaceEntries.length > 0
      ? `STRICT FACE & IDENTITY LOCK (100% MATCH ATTACHED CHARACTER REFERENCE & RECURRING CAST — preserve exact facial structure, jawline, eyes, eyebrows, nose, lips, skin tone, apparent age, permanent eyeglasses/facial marks, and fixed hairstyle or hijab for every listed main character; NEVER substitute generic faces or morph/swap identities across added shots or close-ups): ${lockedFaceEntries.join(' | ')}`
      : '';

  const combinedClothingField =
    lockedMainClothingEntries.length > 0
      ? `MAIN CHARACTERS (100% LOCKED WARDROBE — ZERO garment swaps, ZERO color changes, ZERO added or removed jackets/blazers/cardigans/turtlenecks/overshirts; match the attached Character Reference photo and these exact specs): ${lockedMainClothingEntries.join('; ')}. ${includeExtras ? `Background extras only: ${localeDefaults.clothing}` : 'No other people present'}`
      : localeDefaults.clothing;

  const combinedAccessoriesField =
    lockedAccessoriesEntries.length > 0
      ? `STRICT ACCESSORIES & LEFT/RIGHT ANATOMY LOCK (NEVER flip watch wrist, bag shoulder, hair clip side, or add/remove eyeglasses or jewelry): ${lockedAccessoriesEntries.join('; ')}`
      : '';

  // Setting & Weather
  const isWeatherLocked = Boolean(
    locationLockedActive &&
      sceneLocation &&
      sceneLocation.weather_locked !== false &&
      (sceneLocation.weather_dna || '').trim(),
  );
  const envProse =
    locationLockedActive && sceneLocation
      ? sanitizeStyleBleed(sceneLocation.environment_dna || '')
          .replace(/\.+$/g, '')
          .trim()
      : sanitizeStyleBleed(sceneLocation?.name || '');
  const weatherProse = isWeatherLocked
    ? sanitizeStyleBleed(sceneLocation?.weather_dna || '')
        .replace(/\.+$/g, '')
        .trim()
    : '';
  const activePostureDirectives =
    resolvedFraming === 'concept_illustration' ||
    resolvedFraming === 'prop_insert'
      ? null
      : getPosturePromptDirectives(resolvedPosture);

  const rugGuardNote =
    resolvedPosture === 'seated_chairs' && /\b(rug|carpet|mat)\b/i.test(envProse)
      ? ' (floor rug stays purely decorative beneath the coffee table legs — characters sit strictly ON the chairs/armchairs, NEVER on the rug)'
      : '';

  const effectiveWeatherProse = voDrama.weatherOverrideCue
    ? weatherProse
      ? `${weatherProse}; RIGHT NOW: ${voDrama.weatherOverrideCue}`
      : voDrama.weatherOverrideCue
    : weatherProse;

  const comicBgMode: ComicBackgroundMode =
    shotOverride?.comicBgMode ||
    (shotIdx === 0 ? scene.comic_bg_mode : undefined) ||
    'auto';
  const comicBgOption = getComicBgModeOption(comicBgMode);
  const skipLocationForComicBg = shouldSkipFullLocationForComicBg(comicBgMode);
  const isSamePoseReaction = Boolean(shotIdx > 0 && shotOverride?.samePoseReaction);

  const settingProse = skipLocationForComicBg
    ? `COMIC FOCUS BACKGROUND (${comicBgOption.label}): ${comicBgOption.promptDirective}`
    : [
        comicBgOption.promptDirective
          ? `BACKGROUND TREATMENT: ${comicBgOption.promptDirective}`
          : '',
        envProse
          ? `STRICT LOCKED LOCATION (${sceneLocation?.name || 'same room'} — EXACT SAME room architecture, wall material/color, ceiling, windows, light fixtures/lamps, seating & furniture layout, and small tabletop props; NEVER move seated characters between chairs and floor or alter lamp/wall style): ${envProse}${rugGuardNote}`
          : '',
        effectiveWeatherProse ? `Locked light and weather: ${effectiveWeatherProse}` : '',
      ]
        .filter(Boolean)
        .join('. ');

  const lockedTimeAndPlace = skipLocationForComicBg
    ? `Minimalist comic panel focus (${comicBgOption.label}) — no full background scenery`
    : effectiveWeatherProse
      ? `${localeDefaults.timeAndPlace}; ${effectiveWeatherProse}`
      : localeDefaults.timeAndPlace;

  // Continuity guardrails
  const continuityParts: string[] = [];
  if (resolvedFraming !== 'concept_illustration' && lockedFaceEntries.length > 0) {
    continuityParts.push(
      'keep every main character\'s exact locked face shape, eyes, eyebrows, nose, lips, skin tone, apparent age, facial marks/eyeglasses, and fixed hairstyle or hijab 100% identical to the attached Character Reference & Karakter Tetap across every single shot, added shot, close-up, and variation',
    );
  }
  if (
    resolvedFraming !== 'concept_illustration' &&
    blockingLockedActive &&
    prioritizedCastIds.length >= 2
  ) {
    const posSummary = prioritizedCastIds
      .map(
        (id) =>
          `${getCharDisplayName(id)} on ${formatStagePositionForPrompt(sceneBlockingMap[id] || 'center').short}`,
      )
      .join(' and ');
    continuityParts.push(
      `180-degree camera axis strictly locked (${posSummary}); NEVER mirror or swap left/right positions across variations`,
    );
  }
  if (resolvedFraming !== 'concept_illustration' && anyOutfitLocked) {
    continuityParts.push(
      'keep exact locked garments, outerwear/inner layers, top/bottom colors, footwear, and exact left/right side of watch, bag strap, eyeglasses, hair clip, jewelry, and handheld props 100% identical across every single shot and batch',
    );
  }
  if (locationLockedActive && !skipLocationForComicBg) {
    continuityParts.push(
      'keep exact room architecture, walls, ceiling, lighting fixtures/lamps, seating/furniture layout, windows, and small tabletop props 100% consistent across all scenes at this location',
    );
  }
  if (isSamePoseReaction) {
    continuityParts.unshift(
      'SAME-POSE REACTION CONTINUITY (attach previous shot as reference in Flow/AI app): keep the EXACT SAME camera angle, framing, body posture, hands, outfit, and background as the previous shot — ONLY change the facial expression and subtle reaction cues (eyes, brows, mouth, blush/sweat drop/anger mark)',
    );
  }
  if (activePostureDirectives && !skipLocationForComicBg) {
    continuityParts.push(activePostureDirectives.actionAnchor);
  }
  if (resolvedFraming !== 'concept_illustration') {
    continuityParts.push(
      'strictly candid off-camera gaze — no character may stare or smile directly into the camera lens',
    );
  }

  // Comprehensive negative avoid list (anti-slop, anti-face-drift, anti-wardrobe-drift, anti-accessory-drift, anti-flip, anti-location-drift, anti-posture-jump, anti-camera-stare)
  const faceDriftAvoid =
    lockedFaceEntries.length > 0
      ? ', changed face, altered facial features, different face shape, different eyes or nose, wrong hairstyle, changed hair color, wrong or missing hijab, swapped character identities, inconsistent face across shots, generic replacement face, younger or older face age shift'
      : '';
  const baseAvoidList =
    resolvedFraming === 'concept_illustration'
      ? 'watermark, signature, subtitles, readable text, letters, numbers, labels, garbled typography, cartoon clipart, extra limbs, distorted objects, messy clutter, glossy cheap stock look'
      : isRealisticStyle
        ? `watermark, signature, subtitles, text, cartoon, illustration, extra limbs, distorted faces, real celebrities, deformed hands, extra fingers, merged bodies, crowded faces, plastic skin, ${resolvedMood === 'calm' ? 'exaggerated grimace, ' : 'blank expressionless face, '}foreign-looking faces, glossy CGI polish, oversaturated amber HDR glow, stiff symmetrical posing, looking at camera, direct eye contact with camera lens, staring at viewer, posed portrait smile, stock photo pose, changed outfit, different clothing color, changed jacket or shirt, added or removed blazer or cardigan, swapped turtleneck for collared shirt, swapped watch wrist, missing or added eyeglasses, flipped accessories, swapped left-right character positions, horizontally mirrored layout, changed room architecture, changed furniture or seating, changed lamps or wall color${faceDriftAvoid}`
        : `watermark, signature, subtitles, text, speech bubbles, extra limbs, distorted faces, deformed hands, extra fingers, merged bodies, crowded faces, stiff blank face, identical calm expressions, inconsistent character outfit, changed clothing, added or removed jacket, swapped accessories, missing eyeglasses, looking at camera, staring at viewer, swapped left-right character positions, changed room architecture, changed furniture or lamps${faceDriftAvoid}`;
  const avoidList = activePostureDirectives
    ? `${baseAvoidList}, ${activePostureDirectives.avoidExtra}`
    : baseAvoidList;

  const aspectRatioVal = project.aspect_ratio === '9:16' ? '9:16' : '16:9';
  const promptFormat: FlowPromptFormat =
    project.flow_prompt_format || (isRealisticStyle ? 'json' : 'narrative');

  const vividActionSentence = [
    voDrama.visualEventCue,
    actionSentence,
  ]
    .filter(Boolean)
    .join('. ');

  if (promptFormat === 'json') {
    const jsonStyle =
      resolvedFraming === 'concept_illustration'
        ? isRealisticStyle
          ? `A clean, high-detail photorealistic scientific educational visual illustration / macro visualization, crisp natural studio lighting, true-to-life material textures, clear visual storytelling, no text`
          : `${styleAnchor}, dedicated clean educational conceptual visual illustration / cutaway diagram showing the discussed phenomenon clearly, zero text`
        : isRealisticStyle
          ? `A photorealistic cinematic film still, natural light, true-to-life colors, 35mm lens, shallow depth of field, real locations, people, clothing and objects that match the story's own country and time, unretouched authentic skin texture, candid unposed photography, no text`
          : `${styleAnchor}, expressive emotional character acting, dynamic visual storytelling, no text`;

    const subjectField =
      resolvedFraming === 'concept_illustration'
        ? vividActionSentence
        : [
            frameLayoutAnchor,
            subjectEntries.length > 0
              ? `Main characters: ${subjectEntries.join(' | ')}`
              : '',
            `Moment: ${vividActionSentence}`,
          ]
            .filter(Boolean)
            .join('. ');

    const faceFidelityLead =
      lockedFaceEntries.length > 0
        ? `Main characters' exact faces, eyes, hair/hijab, skin tone, and age MUST strictly match the attached Character Reference & locked DNA (${lockedFaceEntries.map((e) => e.split(':')[0]).join(', ')}). `
        : '';

    const payload: Record<string, string> = {
      style: jsonStyle,
      subject: subjectField,
      ...(resolvedFraming !== 'concept_illustration' && combinedFaceLockField
        ? { face_lock: combinedFaceLockField }
        : {}),
      time_and_place: lockedTimeAndPlace,
      ...(resolvedFraming !== 'concept_illustration'
        ? {
            people: includeExtras
              ? `${faceFidelityLead}${localeDefaults.people}`
              : `${faceFidelityLead}Private scene with only the listed main character(s) present; authentic ${localeDefaults.countryLabel} features, natural skin texture, believable human anatomy and proportions`,
            clothing: combinedClothingField,
            ...(combinedAccessoriesField
              ? { accessories_lock: combinedAccessoriesField }
              : {}),
          }
        : {}),
      composition: compositionInstruction,
      action: [
        vividActionSentence,
        interactionCue,
        activePostureDirectives ? activePostureDirectives.actionAnchor : '',
      ]
        .filter(Boolean)
        .join('. '),
      ...(voDrama.visualEventCue ? { visual_event: voDrama.visualEventCue } : {}),
      ...(activePostureDirectives
        ? { posture_lock: activePostureDirectives.lockDirective }
        : {}),
      ...(resolvedFraming !== 'concept_illustration'
        ? { expression: resolvedExpression }
        : {}),
      ...(visualDiagramCue ? { visual_diagram: visualDiagramCue } : {}),
      setting: settingProse || lockedTimeAndPlace,
      shot: framingPreset.shortShot,
      ...(continuityParts.length > 0
        ? { continuity: continuityParts.join('; ') }
        : {}),
      text_in_image: 'none',
      aspect_ratio: aspectRatioVal,
      avoid: avoidList,
    };

    return JSON.stringify(payload, null, 2);
  }

  // Upgraded Narrative Prose Format (leads with vivid VO event + emotion, followed by clean locked character/face/outfit/location specs!)
  const aspectLead =
    aspectRatioVal === '9:16'
      ? '9:16 vertical portrait frame'
      : '16:9 widescreen frame';
  const sections: string[] = [
    `${aspectLead}, ${
      resolvedFraming === 'concept_illustration'
        ? isRealisticStyle
          ? 'clean photorealistic scientific educational visual illustration, crisp studio lighting, zero text'
          : `${styleAnchor}, dedicated clean educational conceptual visual illustration showing the explained phenomenon clearly, zero text`
        : styleAnchor
    }. Time & place: ${lockedTimeAndPlace}.`,
    `Scene & Action (${framingPreset.shortShot}): ${vividActionSentence}.${resolvedFraming !== 'concept_illustration' ? ` Expression & Emotion: ${resolvedExpression}.` : ''} ${interactionCue ? `${interactionCue}. ` : ''}${compositionInstruction}.${visualDiagramCue ? ` Visual diagram: ${visualDiagramCue}.` : ''}`,
  ];

  if (subjectEntries.length > 0) {
    sections.push(
      `${frameLayoutAnchor ? `${frameLayoutAnchor}\n` : ''}Subjects (viewer's left to right):\n${subjectEntries.map((e) => `- ${e}`).join('\n')}`,
    );
  }

  if (resolvedFraming !== 'concept_illustration') {
    if (combinedFaceLockField) {
      sections.push(`Face & Identity Lock: ${combinedFaceLockField}.`);
    }
    sections.push(
      `Clothing & Background People: ${combinedClothingField}. ${includeExtras ? localeDefaults.people : 'Private room with only the main character(s) present'}.`,
    );
    if (combinedAccessoriesField) {
      sections.push(`Accessories Lock: ${combinedAccessoriesField}.`);
    }
    if (activePostureDirectives) {
      sections.push(`Posture & Seating Lock: ${activePostureDirectives.lockDirective}`);
    }
  }

  if (settingProse) {
    sections.push(`Setting & lighting: ${settingProse}.`);
  }

  const closingNotes = [
    ...continuityParts,
    !isRealisticStyle ? continuityNote : '',
    `Avoid: ${avoidList}.`,
  ]
    .filter(Boolean)
    .join(' ');
  sections.push(`Continuity & Guardrails: ${closingNotes}`);

  return sections.join('\n\n');
}

export type VisualConsistencyCategory =
  | 'outfit'
  | 'blocking'
  | 'location'
  | 'gaze';

export interface VisualConsistencyIssue {
  category: VisualConsistencyCategory;
  severity: 'error' | 'warning';
  message: string;
}

export interface VisualConsistencyReport {
  totalIssues: number;
  byCategory: Record<VisualConsistencyCategory, number>;
  issues: VisualConsistencyIssue[];
  activeCharacterCount: number;
}

function collectAuditActiveCharacterIds(project: StoryProject): Set<CharacterSlotId> {
  const active = new Set<CharacterSlotId>();
  for (const scene of project.scenes || []) {
    for (const cid of resolveSceneCharacterIds(project, scene)) {
      active.add(cid);
    }
    for (const line of scene.lines || []) {
      if (line.speaker && line.speaker !== 'narrator') {
        active.add(line.speaker);
      }
    }
    for (const ex of scene.extra_images || []) {
      if (ex.speaker) {
        active.add(ex.speaker);
      }
    }
  }
  for (const ch of project.characters || []) {
    if (
      ch &&
      ((ch.visual_bible || '').trim().length > 0 ||
        (ch.outfit_dna || '').trim().length > 0)
    ) {
      active.add(ch.id);
    }
  }
  return active;
}

export function auditProjectVisualConsistency(
  project: StoryProject,
): VisualConsistencyReport {
  const issues: VisualConsistencyIssue[] = [];
  const activeCharIds = collectAuditActiveCharacterIds(project);
  const chars = project.characters || [];
  const locations = project.locations || [];
  const scenes = project.scenes || [];

  // 1. Global auto-inject switches
  if (project.auto_inject_locked_dna === false) {
    issues.push({
      category: 'outfit',
      severity: 'error',
      message: 'Auto-inject Lock DNA & Pakaian Karakter sedang nonaktif.',
    });
  }
  if (project.auto_inject_locked_blocking === false) {
    issues.push({
      category: 'blocking',
      severity: 'error',
      message: 'Auto-inject Lock Posisi Kiri-Kanan (180°) sedang nonaktif.',
    });
  }
  if (project.auto_inject_locked_location === false) {
    issues.push({
      category: 'location',
      severity: 'error',
      message: 'Auto-inject Lock Latar & Ruangan sedang nonaktif.',
    });
  }

  // 2. Character DNA & outfit audit
  for (const ch of chars) {
    if (!ch || !activeCharIds.has(ch.id)) continue;
    const label = ch.name || ch.id.toUpperCase();
    if (!ch.dna_locked) {
      issues.push({
        category: 'outfit',
        severity: 'error',
        message: `${label}: Lock DNA wajah & pakaian belum diaktifkan.`,
      });
    }
    if (ch.outfit_locked === false) {
      issues.push({
        category: 'outfit',
        severity: 'error',
        message: `${label}: Lock Pakaian (Outfit DNA) sedang terbuka.`,
      });
    }
    const outfitText = (ch.outfit_dna || '').trim();
    const bibleText = (ch.visual_bible || '').trim();
    if (!outfitText && bibleText) {
      issues.push({
        category: 'outfit',
        severity: 'warning',
        message: `${label}: Kolom Outfit DNA masih kosong (baju rentan berubah antar scene).`,
      });
    }
    if (outfitText && bibleText) {
      const strippedBible = stripClothingFromCharacterDna(bibleText);
      if (strippedBible !== bibleText && bibleText.length - strippedBible.length >= 16) {
        issues.push({
          category: 'outfit',
          severity: 'error',
          message: `${label}: Visual Bible masih mengandung teks baju yang bisa bentrok dengan Outfit DNA.`,
        });
      }
    }
  }

  // 3. Location & weather lock audit
  for (const loc of locations) {
    if (!loc) continue;
    const label = loc.name || loc.id;
    if (!loc.dna_locked) {
      issues.push({
        category: 'location',
        severity: 'error',
        message: `Lokasi "${label}": Lock DNA ruangan/arsitektur belum aktif.`,
      });
    }
    if ((loc.weather_dna || '').trim() && loc.weather_locked === false) {
      issues.push({
        category: 'location',
        severity: 'warning',
        message: `Lokasi "${label}": Lock cahaya & cuaca belum aktif.`,
      });
    }
  }

  // 4. Per-scene audit: stray outfit text, camera stare, missing location, posture conflicts, blocking flips/collisions
  const canonicalPairOrder = new Map<string, string>();
  const locIdSet = new Set(locations.map((l) => l.id));

  scenes.forEach((scene, sIdx) => {
    const sceneLabel = `Scene ${sIdx + 1}`;
    const castIds = resolveSceneCharacterIds(project, scene);
    const resolvedLoc = resolveSceneLocation(project, scene);
    const expectedPosture = resolveSceneEffectivePosture(
      project,
      scene,
      resolvedLoc,
    );

    if (locations.length > 0 && (!scene.location_id || !locIdSet.has(scene.location_id))) {
      issues.push({
        category: 'location',
        severity: 'error',
        message: `${sceneLabel}: Belum terhubung ke Lock Lokasi yang valid.`,
      });
    }

    if (hasStrayClothingInAction(scene.image_prompt || '')) {
      issues.push({
        category: 'outfit',
        severity: 'error',
        message: `${sceneLabel} (Shot 1): Prompt adegan menyebut baju terpisah yang berpotensi mengubah pakaian terkunci.`,
      });
    }
    if (hasCameraStarePhrase(scene.image_prompt || '')) {
      issues.push({
        category: 'gaze',
        severity: 'warning',
        message: `${sceneLabel} (Shot 1): Prompt mengandung instruksi menatap kamera.`,
      });
    }
    if (expectedPosture) {
      const detectedMainPosture = detectExplicitPostureInText(
        scene.image_prompt || '',
      );
      if (detectedMainPosture && detectedMainPosture !== expectedPosture) {
        issues.push({
          category: 'location',
          severity: 'error',
          message: `${sceneLabel} (Shot 1): Postur "${SEATING_POSTURE_LABELS[detectedMainPosture]}" bentrok dengan lock lokasi "${resolvedLoc?.name || 'Lokasi'}" (${SEATING_POSTURE_LABELS[expectedPosture]}).`,
        });
      }
    }

    (scene.extra_images || []).forEach((ex, exIdx) => {
      if (hasStrayClothingInAction(ex.caption || '')) {
        issues.push({
          category: 'outfit',
          severity: 'error',
          message: `${sceneLabel} (Shot ${exIdx + 2}): Caption shot menyebut baju terpisah yang berpotensi bentrok dengan Outfit DNA.`,
        });
      }
      if (hasCameraStarePhrase(ex.caption || '')) {
        issues.push({
          category: 'gaze',
          severity: 'warning',
          message: `${sceneLabel} (Shot ${exIdx + 2}): Caption shot mengandung instruksi menatap kamera.`,
        });
      }
      if (expectedPosture) {
        const detectedShotPosture = detectExplicitPostureInText(
          ex.caption || '',
        );
        if (detectedShotPosture && detectedShotPosture !== expectedPosture) {
          issues.push({
            category: 'location',
            severity: 'error',
            message: `${sceneLabel} (Shot ${exIdx + 2}): Postur "${SEATING_POSTURE_LABELS[detectedShotPosture]}" bentrok dengan lock lokasi "${resolvedLoc?.name || 'Lokasi'}" (${SEATING_POSTURE_LABELS[expectedPosture]}).`,
          });
        }
      }
    });

    if (castIds.length >= 2) {
      if (scene.blocking_locked === false) {
        issues.push({
          category: 'blocking',
          severity: 'error',
          message: `${sceneLabel}: Lock Posisi Kiri-Kanan tidak aktif untuk ${castIds.length} tokoh.`,
        });
      }
      const posMap = scene.character_positions || {};
      const missingPos = castIds.some((cid) => !posMap[cid]);
      if (missingPos) {
        issues.push({
          category: 'blocking',
          severity: 'warning',
          message: `${sceneLabel}: Posisi Kiri-Kanan tiap tokoh belum dikunci eksplisit.`,
        });
      } else {
        const used = castIds.map((cid) => posMap[cid]);
        if (new Set(used).size < used.length) {
          issues.push({
            category: 'blocking',
            severity: 'error',
            message: `${sceneLabel}: Ada 2 tokoh menumpuk di posisi layar yang sama.`,
          });
        }
      }

      const resolvedBlocking = resolveSceneCharacterBlocking(project, scene, castIds);
      const ordered = sortCastIdsLeftToRight(castIds, resolvedBlocking);
      const castKey = [...castIds].sort().join('+');
      const orderSig = ordered.join('>');
      const prevSig = canonicalPairOrder.get(castKey);
      if (!prevSig) {
        canonicalPairOrder.set(castKey, orderSig);
      } else if (prevSig !== orderSig) {
        issues.push({
          category: 'blocking',
          severity: 'error',
          message: `${sceneLabel}: Urutan posisi Kiri↔Kanan tokoh terbalik dibanding adegan sebelumnya.`,
        });
      }
    }
  });

  const byCategory: Record<VisualConsistencyCategory, number> = {
    outfit: 0,
    blocking: 0,
    location: 0,
    gaze: 0,
  };
  for (const item of issues) {
    byCategory[item.category] += 1;
  }

  return {
    totalIssues: issues.length,
    byCategory,
    issues,
    activeCharacterCount: activeCharIds.size,
  };
}

export function autoFixProjectVisualConsistency(
  project: StoryProject,
): StoryProject {
  const activeCharIds = collectAuditActiveCharacterIds(project);

  // 1. Lock & clean all active characters (extract outfit_dna if missing, strip conflicting clothes from visual_bible)
  const fixedCharacters: CharacterMeta[] = (project.characters || []).map((ch) => {
    if (!ch || !activeCharIds.has(ch.id)) return ch;
    const rawBible = (ch.visual_bible || '').trim();
    let outfitDna = (ch.outfit_dna || '').trim();
    if (!outfitDna && rawBible) {
      outfitDna = extractOutfitFromCharacterDna(rawBible);
    }
    const cleanedBible =
      outfitDna && rawBible
        ? stripClothingFromCharacterDna(
            rawBible
              .replace(/\s*\.?\s*\bOutfit\s*:\s*[\s\S]*$/i, '')
              .replace(/\s*\.?\s*\bTOP\s*:\s*[\s\S]*$/i, '')
              .trim(),
          )
        : rawBible;

    return {
      ...ch,
      visual_bible: cleanedBible || rawBible,
      outfit_dna: outfitDna,
      dna_locked: true,
      outfit_locked: true,
    };
  });

  // 2. Lock all locations, weather DNA & canonical seating/posture per location
  const fixedLocations: LocationMeta[] = (project.locations || []).map((loc) => {
    const canonicalPosture = inferLocationCanonicalPosture(project, loc);
    return {
      ...loc,
      dna_locked: true,
      weather_locked: true,
      posture_locked: loc.seating_posture === 'free' ? false : true,
      ...(canonicalPosture && (!loc.seating_posture || loc.seating_posture === 'auto')
        ? { seating_posture: canonicalPosture }
        : {}),
    };
  });

  const projectWithFixedMeta: StoryProject = {
    ...project,
    auto_inject_locked_dna: true,
    auto_inject_locked_location: true,
    auto_inject_locked_blocking: true,
    characters: fixedCharacters,
    locations: fixedLocations,
  };

  // 3. Establish canonical consistent left-to-right stage order per cast combination
  const canonicalPositionsByCastKey = new Map<
    string,
    Partial<Record<CharacterSlotId, CharacterScreenSide>>
  >();

  const fixedScenes: StoryScene[] = (project.scenes || []).map((scene) => {
    const resolvedLoc = resolveSceneLocation(projectWithFixedMeta, scene);
    const castIds = resolveSceneCharacterIds(projectWithFixedMeta, scene);
    const effectivePosture = resolveSceneEffectivePosture(
      projectWithFixedMeta,
      scene,
      resolvedLoc,
    );

    let nextPositions: Partial<Record<CharacterSlotId, CharacterScreenSide>> = {};
    if (castIds.length >= 2) {
      const castKey = [...castIds].sort().join('+');
      const existingCanonical = canonicalPositionsByCastKey.get(castKey);
      if (existingCanonical) {
        nextPositions = { ...existingCanonical };
      } else {
        const resolved = resolveSceneCharacterBlocking(
          projectWithFixedMeta,
          scene,
          castIds,
        );
        // Ensure zero slot collisions
        const usedSides = new Set<CharacterScreenSide>();
        const preferredOrder = getDefaultStageOrderForCount(castIds.length);
        const orderedCast = sortCastIdsLeftToRight(castIds, resolved);
        for (const cid of orderedCast) {
          const desired = resolved[cid];
          if (desired && !usedSides.has(desired)) {
            nextPositions[cid] = desired;
            usedSides.add(desired);
          } else {
            const free =
              preferredOrder.find((s) => !usedSides.has(s)) ||
              ALL_STAGE_POSITIONS.find((s) => !usedSides.has(s)) ||
              'center';
            nextPositions[cid] = free;
            usedSides.add(free);
          }
        }
        canonicalPositionsByCastKey.set(castKey, { ...nextPositions });
      }
    } else if (castIds.length === 1) {
      nextPositions[castIds[0]] =
        scene.character_positions?.[castIds[0]] || 'center';
    }

    const cleanedPrompt = enforceSeatingPostureInAction(
      stripCameraStarePhrases(
        stripStrayClothingFromAction(scene.image_prompt || ''),
      ),
      effectivePosture,
    );

    const cleanedExtras = (scene.extra_images || []).map((ex) => ({
      ...ex,
      caption: ex.caption
        ? enforceSeatingPostureInAction(
            stripCameraStarePhrases(stripStrayClothingFromAction(ex.caption)),
            effectivePosture,
          )
        : ex.caption,
    }));

    return {
      ...scene,
      location_id: resolvedLoc?.id || scene.location_id,
      cast_ids: castIds,
      image_prompt: cleanedPrompt,
      extra_images: cleanedExtras,
      character_positions: nextPositions,
      blocking_locked: true,
    };
  });

  return {
    ...projectWithFixedMeta,
    scenes: fixedScenes,
  };
}

export function buildCleanProjectJson(project: StoryProject) {
  return {
    project_title: project.project_title,
    ...(project.story_idea ? { story_idea: project.story_idea } : {}),
    narrative_mode: project.narrative_mode || 'auto',
    delivery_style: project.delivery_style || 'auto',
    include_narrator: project.include_narrator ?? true,
    channel_watermark: project.channel_watermark,
    visual_style_anchor: project.visual_style_anchor,
    aspect_ratio: project.aspect_ratio || '16:9',
    language: project.language || 'id',
    vo_provider: project.vo_provider || 'edge_tts',
    elevenlabs_model_id: project.elevenlabs_model_id,
    voice_speed: project.voice_speed ?? 0.88,
    voice_style_exaggeration: project.voice_style_exaggeration ?? 0.15,
    edge_tts_rate: project.edge_tts_rate ?? -8,
    edge_tts_pitch: project.edge_tts_pitch ?? 0,
    edge_tts_volume: project.edge_tts_volume ?? 0,
    auto_inject_locked_dna: project.auto_inject_locked_dna ?? true,
    auto_inject_locked_location: project.auto_inject_locked_location ?? true,
    auto_inject_locked_blocking: project.auto_inject_locked_blocking ?? true,
    flow_prompt_format: project.flow_prompt_format ?? 'json',
    flow_include_extras: project.flow_include_extras ?? true,
    ...(project.flow_region_era ? { flow_region_era: project.flow_region_era } : {}),
    ...(project.flow_crowd_clothing
      ? { flow_crowd_clothing: project.flow_crowd_clothing }
      : {}),
    ...(project.video_director ? { video_director: project.video_director } : {}),
    ...(project.video_bgm ? { video_bgm: project.video_bgm } : {}),
    ...(project.subtitle_style ? { subtitle_style: project.subtitle_style } : {}),
    voice_model_locked: project.voice_model_locked ?? false,
    hook_tts: {
      text: project.hook_tts.text,
      speaker: project.hook_tts.speaker,
      tts_notes: project.hook_tts.tts_notes,
      ...(project.hook_tts.edge_rate !== undefined
        ? { edge_rate: project.hook_tts.edge_rate }
        : {}),
      ...(project.hook_tts.edge_pitch !== undefined
        ? { edge_pitch: project.hook_tts.edge_pitch }
        : {}),
      ...(project.hook_tts.edge_volume !== undefined
        ? { edge_volume: project.hook_tts.edge_volume }
        : {}),
      ...(project.hook_tts.prosody_note
        ? { prosody_note: project.hook_tts.prosody_note }
        : {}),
    },
    voices: { ...project.voices },
    ...(project.narrator_voice ? { narrator_voice: project.narrator_voice } : {}),
    character_dna_locks: project.characters.map((c) => ({
      id: c.id,
      name: c.name,
      role: c.role,
      visual_bible: c.visual_bible,
      outfit_dna: c.outfit_dna || '',
      dna_locked: Boolean(c.dna_locked),
      outfit_locked: c.outfit_locked !== false,
    })),
    location_dna_locks: (project.locations || []).map((l) => ({
      id: l.id,
      name: l.name,
      environment_dna: l.environment_dna,
      weather_dna: l.weather_dna || '',
      weather_locked: l.weather_locked !== false,
      dna_locked: Boolean(l.dna_locked),
      ...(l.seating_posture ? { seating_posture: l.seating_posture } : {}),
      posture_locked: l.posture_locked !== false,
    })),
    voice_locks: project.characters.map((c) => ({
      id: c.id,
      vo_provider: getSpeakerVoProvider(project, c.id),
      voice_id: project.voices[c.id] || '',
      edge_voice: c.edge_voice || '',
      edge_rate: c.edge_rate ?? null,
      edge_pitch: c.edge_pitch ?? null,
      edge_volume: c.edge_volume ?? null,
      voice_style: c.voice_style,
      gemini_voice: c.gemini_voice,
      voice_locked: Boolean(c.voice_locked),
      stability: c.voice_stability ?? 0.55,
      similarity_boost: c.voice_similarity ?? 0.75,
      seed: c.voice_seed ?? null,
    })),
    scenes: project.scenes.map((scene) => ({
      scene_id: scene.scene_id,
      track: scene.track,
      image_file: scene.image_file,
      ...(scene.primary_speaker
        ? { primary_speaker: scene.primary_speaker }
        : {}),
      extra_images: (scene.extra_images || []).map((img) => ({
        id: img.id,
        image_file: img.image_file,
        caption: img.caption || '',
        camera_motion: img.camera_motion || scene.camera_motion,
        ...(img.speaker ? { speaker: img.speaker } : {}),
        ...(img.line_id ? { line_id: img.line_id } : {}),
        ...(img.expression ? { expression: img.expression } : {}),
        ...(img.shot_framing ? { shot_framing: img.shot_framing } : {}),
        ...(img.comic_bg_mode ? { comic_bg_mode: img.comic_bg_mode } : {}),
        ...(img.same_pose_reaction ? { same_pose_reaction: true } : {}),
        ...(img.speech_bubbles && img.speech_bubbles.length > 0
          ? { speech_bubbles: img.speech_bubbles }
          : {}),
        ...(img.is_text_card ? { is_text_card: true } : {}),
        ...(img.text_card_headline ? { text_card_headline: img.text_card_headline } : {}),
        ...(img.text_card_style ? { text_card_style: img.text_card_style } : {}),
      })),
      image_prompt: scene.image_prompt,
      camera_motion: scene.camera_motion,
      badge: scene.badge,
      ...(scene.expression ? { expression: scene.expression } : {}),
      ...(scene.shot_framing ? { shot_framing: scene.shot_framing } : {}),
      ...(scene.comic_bg_mode ? { comic_bg_mode: scene.comic_bg_mode } : {}),
      ...(scene.speech_bubbles && scene.speech_bubbles.length > 0
        ? { speech_bubbles: scene.speech_bubbles }
        : {}),
      ...(scene.seating_posture ? { seating_posture: scene.seating_posture } : {}),
      ...(scene.is_text_card ? { is_text_card: true } : {}),
      ...(scene.text_card_headline ? { text_card_headline: scene.text_card_headline } : {}),
      ...(scene.text_card_style ? { text_card_style: scene.text_card_style } : {}),
      ...(scene.character_positions && Object.keys(scene.character_positions).length > 0
        ? { character_positions: scene.character_positions }
        : {}),
      ...(scene.sfx_id
        ? {
            sfx_id: scene.sfx_id,
            sfx_timing: scene.sfx_timing || 'start',
            ...(scene.sfx_volume !== undefined
              ? { sfx_volume: scene.sfx_volume }
              : {}),
          }
        : {}),
      cast_ids: resolveSceneCharacterIds(project, scene),
      location_id: resolveSceneLocation(project, scene)?.id || '',
      lines: scene.lines.map((line) => ({
        line_id: line.line_id,
        speaker: line.speaker,
        text: line.text,
        audio_file: line.audio_file,
        audio_locked: Boolean(line.audio_locked),
        ...(line.edge_rate !== undefined ? { edge_rate: line.edge_rate } : {}),
        ...(line.edge_pitch !== undefined
          ? { edge_pitch: line.edge_pitch }
          : {}),
        ...(line.edge_volume !== undefined
          ? { edge_volume: line.edge_volume }
          : {}),
        ...(line.prosody_note ? { prosody_note: line.prosody_note } : {}),
      })),
      interactive_choice: scene.interactive_choice.enabled
        ? {
            enabled: true,
            prompt_question: scene.interactive_choice.prompt_question,
            options: scene.interactive_choice.options,
          }
        : { enabled: false, prompt_question: '', options: [] },
    })),
    telegram: project.telegram,
  };
}

export function buildPathSceneSequence(
  scenes: StoryScene[],
  choiceMap: Record<string, string>,
): StoryScene[] {
  const byId = new Map(scenes.map((s) => [s.scene_id, s]));
  const mainSpines = scenes.filter((s) => s.track === 'main_spine');
  const ordered: StoryScene[] = [];
  const visited = new Set<string>();

  for (const main of mainSpines) {
    if (visited.has(main.scene_id)) continue;
    ordered.push(main);
    visited.add(main.scene_id);

    if (main.interactive_choice.enabled && main.interactive_choice.options.length > 0) {
      const selectedOptionId = choiceMap[main.scene_id];
      const opt = main.interactive_choice.options.find(
        (o) => o.option_id === selectedOptionId,
      );
      if (opt && opt.detour_scene_id) {
        const detour = byId.get(opt.detour_scene_id);
        if (detour && !visited.has(detour.scene_id)) {
          ordered.push(detour);
          visited.add(detour.scene_id);
        }
      }
    }
  }

  return ordered;
}

export function buildAndroidKotlinModels(project: StoryProject): string {
  const safeTitle = project.project_title.replace(/"/g, '\\"');
  const safeWatermark = project.channel_watermark.replace(/"/g, '\\"');
  const safeStyle = project.visual_style_anchor.replace(/"/g, '\\"');
  return `package com.alurstudio.pipeline.model

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

/**
 * Model data project.json terbaru untuk: "${safeTitle}"
 * Sinkron penuh dengan fitur AlurStudio: Multi-Shot per VO, Face-Only DNA, Location Lock,
 * Edge-TTS / ElevenLabs Auto-Prosody, SFX & Smooth Transitions.
 * Siap dipakai bersama Kotlinx Serialization + Jetpack Compose di Android Studio.
 */
@Serializable
data class StoryProject(
    @SerialName("project_title") val projectTitle: String,
    @SerialName("story_idea") val storyIdea: String? = null,
    @SerialName("narrative_mode") val narrativeMode: String = "${project.narrative_mode || 'auto'}",
    @SerialName("include_narrator") val includeNarrator: Boolean = ${project.include_narrator ?? true},
    @SerialName("channel_watermark") val channelWatermark: String = "${safeWatermark}",
    @SerialName("visual_style_anchor") val visualStyleAnchor: String = "${safeStyle}",
    @SerialName("aspect_ratio") val aspectRatio: String = "${project.aspect_ratio || '16:9'}",
    val language: String = "${project.language || 'id'}",
    @SerialName("vo_provider") val voProvider: String = "${project.vo_provider || 'edge_tts'}",
    @SerialName("elevenlabs_model_id") val elevenlabsModelId: String = "${project.elevenlabs_model_id}",
    @SerialName("hook_tts") val hookTts: HookTts,
    val voices: Map<String, String>,
    @SerialName("narrator_voice") val narratorVoice: NarratorVoiceConfig? = null,
    @SerialName("character_dna_locks") val characterDnaLocks: List<CharacterDnaLock> = emptyList(),
    @SerialName("location_dna_locks") val locationDnaLocks: List<LocationDnaLock> = emptyList(),
    @SerialName("voice_locks") val voiceLocks: List<VoiceLockConfig> = emptyList(),
    val scenes: List<StoryScene>,
    val telegram: TelegramEnvConfig
)

@Serializable
data class NarratorVoiceConfig(
    @SerialName("vo_provider") val voProvider: String? = null,
    @SerialName("edge_voice") val edgeVoice: String = "",
    @SerialName("voice_id") val voiceId: String = "",
    @SerialName("voice_style") val voiceStyle: String = "",
    @SerialName("edge_rate") val edgeRate: Int? = null,
    @SerialName("edge_pitch") val edgePitch: Int? = null,
    @SerialName("edge_volume") val edgeVolume: Int? = null,
    @SerialName("voice_locked") val voiceLocked: Boolean = false
)

@Serializable
data class CharacterDnaLock(
    val id: String,
    val name: String,
    val role: String,
    @SerialName("visual_bible") val visualBible: String,
    @SerialName("dna_locked") val dnaLocked: Boolean = false
)

@Serializable
data class LocationDnaLock(
    val id: String,
    val name: String,
    @SerialName("environment_dna") val environmentDna: String,
    @SerialName("dna_locked") val dnaLocked: Boolean = false
)

@Serializable
data class VoiceLockConfig(
    val id: String,
    @SerialName("vo_provider") val voProvider: String? = null,
    @SerialName("voice_id") val voiceId: String,
    @SerialName("edge_voice") val edgeVoice: String = "",
    @SerialName("edge_rate") val edgeRate: Int? = null,
    @SerialName("edge_pitch") val edgePitch: Int? = null,
    @SerialName("edge_volume") val edgeVolume: Int? = null,
    @SerialName("voice_style") val voiceStyle: String,
    @SerialName("gemini_voice") val geminiVoice: String,
    @SerialName("voice_locked") val voiceLocked: Boolean = false,
    val stability: Double = 0.55,
    @SerialName("similarity_boost") val similarityBoost: Double = 0.75,
    val seed: Int? = null
)

@Serializable
data class HookTts(
    val text: String,
    val speaker: String,
    @SerialName("tts_notes") val ttsNotes: String,
    @SerialName("edge_rate") val edgeRate: Int? = null,
    @SerialName("edge_pitch") val edgePitch: Int? = null,
    @SerialName("edge_volume") val edgeVolume: Int? = null,
    @SerialName("prosody_note") val prosodyNote: String? = null
)

@Serializable
data class SceneImageFrame(
    val id: String,
    @SerialName("image_file") val imageFile: String,
    val caption: String = "",
    @SerialName("camera_motion") val cameraMotion: String = "slow_zoom_in",
    val speaker: String? = null,
    @SerialName("line_id") val lineId: String? = null
)

@Serializable
data class StoryScene(
    @SerialName("scene_id") val sceneId: String,
    val track: String, // "main_spine" | "detour"
    @SerialName("image_file") val imageFile: String,
    @SerialName("primary_speaker") val primarySpeaker: String? = null,
    @SerialName("extra_images") val extraImages: List<SceneImageFrame> = emptyList(),
    @SerialName("image_prompt") val imagePrompt: String,
    @SerialName("camera_motion") val cameraMotion: String,
    val badge: String,
    @SerialName("sfx_id") val sfxId: String? = null,
    @SerialName("sfx_timing") val sfxTiming: String? = null,
    @SerialName("sfx_volume") val sfxVolume: Double? = null,
    @SerialName("cast_ids") val castIds: List<String> = emptyList(),
    @SerialName("location_id") val locationId: String = "",
    val lines: List<VoiceLine>,
    @SerialName("interactive_choice") val interactiveChoice: InteractiveChoice? = null
)

@Serializable
data class VoiceLine(
    @SerialName("line_id") val lineId: String,
    val speaker: String,
    val text: String,
    @SerialName("audio_file") val audioFile: String,
    @SerialName("audio_locked") val audioLocked: Boolean = false,
    @SerialName("edge_rate") val edgeRate: Int? = null,
    @SerialName("edge_pitch") val edgePitch: Int? = null,
    @SerialName("edge_volume") val edgeVolume: Int? = null,
    @SerialName("prosody_note") val prosodyNote: String? = null
)

@Serializable
data class InteractiveChoice(
    val enabled: Boolean = false,
    @SerialName("prompt_question") val promptQuestion: String = "",
    val options: List<ChoiceOption> = emptyList()
)

@Serializable
data class ChoiceOption(
    @SerialName("option_id") val optionId: String,
    val label: String,
    @SerialName("detour_scene_id") val detourSceneId: String,
    @SerialName("merges_back_to") val mergesBackTo: String
)

@Serializable
data class TelegramEnvConfig(
    @SerialName("bot_token_env") val botTokenEnv: String = "TELEGRAM_BOT_TOKEN",
    @SerialName("chat_id_env") val chatIdEnv: String = "TELEGRAM_CHAT_ID"
)`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.round(seconds % 60);
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function isMetaClosingCtaLine(
  lineText: string,
  storyCta?: string,
): boolean {
  const cleanLine = (lineText || '').trim().toLowerCase();
  if (!cleanLine) return false;
  const cleanCta = (storyCta || '').trim().toLowerCase();
  if (cleanCta && (cleanLine === cleanCta || cleanLine.includes(cleanCta) || cleanCta.includes(cleanLine))) {
    return true;
  }
  return /(ramein dulu|ramein nih|like,\s*komen|komen,\s*(?:dan|sama)\s*share|biar (?:gue|aku|kami) gas bikinin episode|lanjut(?:in|kan) ke episode|tulis di kolom komentar)/i.test(
    cleanLine,
  );
}

export function getActiveCharacterIdsInProject(
  project: Pick<StoryProject, 'scenes' | 'hook_tts'>,
): Set<CharacterSlotId> {
  const used = new Set<CharacterSlotId>();
  const validSlots = new Set<CharacterSlotId>(ALL_CHARACTER_SLOT_IDS);
  const hookSp = project.hook_tts?.speaker;
  if (hookSp && hookSp !== 'narrator' && validSlots.has(hookSp)) {
    used.add(hookSp);
  }
  for (const sc of project.scenes || []) {
    if (sc.primary_speaker && validSlots.has(sc.primary_speaker)) {
      used.add(sc.primary_speaker);
    }
    for (const cid of sc.cast_ids || []) {
      if (validSlots.has(cid)) used.add(cid);
    }
    for (const ln of sc.lines || []) {
      if (ln.speaker !== 'narrator' && validSlots.has(ln.speaker)) {
        used.add(ln.speaker);
      }
    }
    for (const ex of sc.extra_images || []) {
      if (ex.speaker && validSlots.has(ex.speaker)) {
        used.add(ex.speaker);
      }
    }
  }
  return used;
}

export function buildEpisodeRecapFromProject(
  project: StoryProject,
  episodeNumber?: number,
): SequelEpisodeRecap | null {
  const scenes = Array.isArray(project.scenes) ? project.scenes : [];
  if (scenes.length === 0) return null;

  const epNum = Math.max(
    1,
    episodeNumber || project.active_series?.current_episode || 1,
  );
  const epMeta = project.active_series?.episodes?.find(
    (e) => e.episode_number === epNum,
  );
  const epTitle =
    epMeta?.episode_title || project.project_title || `Episode ${epNum}`;

  const mainScenes = scenes.filter((s) => s.track === 'main_spine');
  const orderedScenes = mainScenes.length > 0 ? mainScenes : scenes;
  const usedCharIds = getActiveCharacterIdsInProject(project);

  const charNameMap = new Map<string, string>();
  const castNames: string[] = [];
  for (const ch of project.characters || []) {
    const cleanName = (ch.name || '').trim();
    if (!cleanName || /^Tokoh\s+[A-D]$/i.test(cleanName)) continue;
    charNameMap.set(ch.id, cleanName);
    // Include characters that actually appeared in the episode (or char_a/char_b as core leads)
    if (
      usedCharIds.size === 0 ||
      usedCharIds.has(ch.id) ||
      ch.id === 'char_a' ||
      ch.id === 'char_b'
    ) {
      castNames.push(
        `${ch.id}: ${cleanName}${ch.role?.trim() ? ` (${ch.role.trim()})` : ''}`,
      );
    }
  }

  const locNameMap = new Map<string, string>();
  const allLocations: Array<{ id: string; name: string }> = [];
  for (const loc of project.locations || []) {
    const cleanLocName = (loc.name || '').trim();
    if (loc.id && cleanLocName) {
      locNameMap.set(loc.id, cleanLocName);
      allLocations.push({ id: loc.id, name: cleanLocName });
    }
  }

  const lastScene = orderedScenes[orderedScenes.length - 1];
  const lastLoc = (project.locations || []).find(
    (l) => l.id === lastScene?.location_id,
  );

  // Capture ALL scenes and key dialogue lines (filtering out closing social CTA line)
  const keyEventsSummary = orderedScenes
    .map((sc, idx) => {
      const label = (sc.badge || `Adegan ${idx + 1}`).trim();
      const locLabel = sc.location_id ? locNameMap.get(sc.location_id) : '';
      const storyLines = (sc.lines || []).filter(
        (ln, lnIdx) =>
          !(
            idx === orderedScenes.length - 1 &&
            lnIdx === (sc.lines?.length || 0) - 1 &&
            isMetaClosingCtaLine(ln.text, project.story_cta)
          ),
      );
      const compactLines = storyLines
        .map((ln) => {
          const spLabel =
            ln.speaker === 'narrator'
              ? 'Narator'
              : charNameMap.get(ln.speaker) || ln.speaker;
          const cleanTxt = (ln.text || '').trim().slice(0, 140);
          return cleanTxt ? `${spLabel}: "${cleanTxt}"` : '';
        })
        .filter(Boolean)
        .join(' | ');
      const header = locLabel ? `[${label} @ ${locLabel}]` : `[${label}]`;
      return compactLines ? `${header} ${compactLines}` : header;
    })
    .join('\n')
    .slice(0, 2400);

  const tailScenes = orderedScenes.slice(-2);
  const finalSceneDialogue = tailScenes
    .map((sc, tailIdx) => {
      const isVeryLastScene = tailIdx === tailScenes.length - 1;
      const locLabel = sc.location_id ? locNameMap.get(sc.location_id) : '';
      const scLines = sc.lines || [];
      const dramaticLines = scLines.filter(
        (ln, lnIdx) =>
          !(
            isVeryLastScene &&
            lnIdx === scLines.length - 1 &&
            isMetaClosingCtaLine(ln.text, project.story_cta)
          ),
      );
      const linesToRender =
        dramaticLines.length > 0 ? dramaticLines : scLines;
      const linesTxt = linesToRender
        .map((ln) => {
          const spLabel =
            ln.speaker === 'narrator'
              ? 'Narator'
              : charNameMap.get(ln.speaker) || ln.speaker;
          return `  - ${spLabel}: "${(ln.text || '').trim()}"`;
        })
        .join('\n');
      return `[${sc.badge || sc.scene_id}${locLabel ? ` — Lokasi: ${locLabel}` : ''}]\n${linesTxt}`;
    })
    .join('\n')
    .slice(0, 1600);

  const hookText = (project.hook_tts?.text || '').trim().slice(0, 260);

  return {
    episode_number: epNum,
    episode_title: epTitle,
    ...(lastLoc?.id ? { ending_location_id: lastLoc.id } : {}),
    ending_location_name: lastLoc?.name?.trim() || undefined,
    ...(allLocations.length > 0 ? { all_locations: allLocations } : {}),
    ...(hookText ? { hook_tts_text: hookText } : {}),
    ending_scene_badges: tailScenes
      .map((s) => (s.badge || s.scene_id).trim())
      .filter(Boolean),
    key_events_summary: keyEventsSummary,
    final_scene_dialogue: finalSceneDialogue,
    cast_names: castNames,
  };
}

export function formatEpisodeRecapText(recap: SequelEpisodeRecap): string {
  const parts: string[] = [
    `Episode ${recap.episode_number} (${recap.episode_title})`,
  ];
  if (recap.cast_names.length > 0) {
    parts.push(
      `Tokoh Aktif Episode ${recap.episode_number} (NAMA WAJIB SAMA PERSIS — DILARANG pakai nama draf lama): ${recap.cast_names.join(' | ')}`,
    );
  }
  if (recap.ending_location_name) {
    parts.push(
      `Lokasi Terakhir Episode ${recap.episode_number} (POSISI AWAL ADEGAN 1 EPISODE BERIKUTNYA jika <= 1 hari): ${recap.ending_location_name}${recap.ending_location_id ? ` [${recap.ending_location_id}]` : ''}`,
    );
  }
  if (recap.all_locations && recap.all_locations.length > 0) {
    parts.push(
      `Semua Lokasi Episode ${recap.episode_number}: ${recap.all_locations.map((l) => `${l.id}: ${l.name}`).join(' | ')}`,
    );
  }
  if (recap.hook_tts_text) {
    parts.push(`Pembuka Episode ${recap.episode_number}: "${recap.hook_tts_text}"`);
  }
  if (recap.key_events_summary) {
    parts.push(
      `Kronologi Lengkap Naskah Episode ${recap.episode_number} (JANGAN DILUPAKAN):\n${recap.key_events_summary}`,
    );
  }
  if (recap.final_scene_dialogue) {
    parts.push(
      `Adegan & Dialog Dramatis Terakhir Episode ${recap.episode_number} (ADEGAN 1 EPISODE BERIKUTNYA WAJIB LANJUT LANGSUNG DARI DETIK/MOMEN INI — abaikan CTA sosmed):\n${recap.final_scene_dialogue}`,
    );
  }
  return parts.join('\n');
}

export function detectSequelMultiDayGap(text: string): boolean {
  const sample = (text || '').toLowerCase();
  if (!sample.trim()) return false;
  return /\b(lebih dari sehari|lebih dari 1 hari|selang sehari|keesokan harinya|keesokan pagi|keesokan siang|keesokan malam|esok hari|esok paginya|hari berikutnya|hari selanjutnya|besoknya|besok pagi|besok siang|besok malam|lusa|dua hari kemudian|tiga hari kemudian|empat hari kemudian|lima hari kemudian|beberapa hari kemudian|\d+\s+hari\s+(?:kemudian|berikutnya|berselang|lalu)|seminggu kemudian|sepekan kemudian|minggu depan|minggu berikutnya|dua minggu kemudian|sebulan kemudian|bulan depan|bulan berikutnya|setahun kemudian|tahun depan|tahun berikutnya|bertahun-tahun|next day|the next morning|the following day|days later|weeks later|months later|years later|a week later|a month later|a year later)\b/i.test(
    sample,
  );
}

export function buildEpisodeStoryIdeaPrompt(
  seriesTitle: string,
  seriesPremise: string,
  episodes: StoryIdeaEpisode[],
  episodeNumber: number,
  episodeRecaps?: Record<number, SequelEpisodeRecap>,
  timeGap?: SequelTimeGapMode,
): string {
  const total = episodes.length;
  const current =
    episodes.find((e) => e.episode_number === episodeNumber) || episodes[0];
  if (!current) return seriesPremise;

  const prevEpNum = current.episode_number - 1;
  const prevRecap = prevEpNum >= 1 ? episodeRecaps?.[prevEpNum] : undefined;

  // Prefer REAL generated episode recaps over stale pre-generation roadmap summaries
  const previousSummary = episodes
    .filter((e) => e.episode_number < current.episode_number)
    .map((e) => {
      const recapForEp = episodeRecaps?.[e.episode_number];
      if (recapForEp) {
        // Real script recap already exists for this episode — avoid duplicating stale pre-gen summary
        if (e.episode_number === prevEpNum) {
          return `- Ep ${e.episode_number} (${e.episode_title}): [Lihat Naskah Nyata Episode ${e.episode_number} di bawah — WAJIB dijadikan patokan utama!]`;
        }
        return `- Ep ${e.episode_number} (${e.episode_title}) [Ringkasan Nyata]: ${recapForEp.key_events_summary.replace(/\n+/g, ' ').slice(0, 260)}`;
      }
      const hookNote = e.cliffhanger_hook
        ? ` [Ending/Cliffhanger: ${e.cliffhanger_hook}]`
        : '';
      return `- Ep ${e.episode_number} (${e.episode_title}): ${e.summary}${hookNote}`;
    })
    .join('\n');

  const isMultiDay =
    current.episode_number > 1 &&
    (timeGap === 'multi_day' ||
      (timeGap !== 'same_day' &&
        detectSequelMultiDayGap(`${current.episode_title} ${current.summary}`)));

  const isFinal = current.episode_number >= total;
  const parts = [
    `[SERI SEKUEL: "${seriesTitle}" — EPISODE ${current.episode_number} DARI ${total}]`,
    `Judul Episode ${current.episode_number}: ${current.episode_title}`,
  ];

  if (current.episode_number <= 1 || !prevRecap) {
    parts.push(`Garis Besar Seri: ${seriesPremise}`);
  } else {
    parts.push(
      `Garis Besar Seri (referensi tema besar — JANGAN pernah mengganti nama tokoh atau meloncati kejadian nyata Episode ${prevEpNum}): ${seriesPremise}`,
    );
  }

  if (previousSummary) {
    parts.push(
      `Riwayat Episode Sebelumnya:\n${previousSummary}`,
    );
  }
  if (prevRecap) {
    parts.push(
      `JEMBATAN NYATA DARI NASKAH AKHIR EPISODE ${prevRecap.episode_number} (SUMBER KEBENARAN UTAMA — ADEGAN 1 WAJIB MENYAMBUNG LANGSUNG DARI SINI, NAMA TOKOH & KEJADIAN NYATA SELALU MENGALAHKAN GARIS BESAR LAMA):\n${formatEpisodeRecapText(prevRecap)}`,
    );
  }
  if (current.episode_number > 1) {
    parts.push(
      isMultiDay
        ? `Kesinambungan Waktu, Pakaian & Tempat (> 1 HARI): Episode ${current.episode_number} berjarak lebih dari 1 hari dari Episode ${prevEpNum}. WAJIB tetap sambung langsung akibat cliffhanger Episode ${prevEpNum} dengan nama, wajah, rambut & hubungan tokoh 100% sama persis; pakaian lengkap & tempat baru diperbolehkan sesuai situasi.`
        : `Kesinambungan Waktu, Pakaian & Tempat (WAJIB TERKUNCI <= 1 HARI): Episode ${current.episode_number} adalah lanjutan LANGSUNG (detik/menit/jam yang sama, <= 1 hari) dari akhir Episode ${prevEpNum}! DILARANG melompat ke hari lain atau mengganti alur jadi cerita baru! Pertahankan PAKAIAN LENGKAP (atasan, celana/rok, sepatu/sandal, aksesoris) & TEMPAT/LOKASI yang sama persis dengan Episode ${prevEpNum}, dan buka Adegan 1 tepat di lokasi & situasi terakhir Episode ${prevEpNum}!`,
    );
  }
  parts.push(
    prevRecap
      ? `Target Arah Alur Episode ${current.episode_number} (adaptasikan agar mulus dengan akhir nyata Episode ${prevEpNum} dan pakai HANYA nama tokoh terkunci dari Episode ${prevEpNum}): ${current.summary}`
      : `Fokus Alur Episode ${current.episode_number}: ${current.summary}`,
  );
  if (current.cliffhanger_hook) {
    parts.push(
      isFinal
        ? `Penutup / Resolusi Akhir Seri: ${current.cliffhanger_hook}`
        : `Penutup / Cliffhanger Menuju Episode ${current.episode_number + 1}: ${current.cliffhanger_hook}`,
    );
  }
  return parts.join('\n\n');
}

const HASHTAG_TITLE_STOPWORDS = new Set([
  'episode',
  'ep',
  'seri',
  'sekuel',
  'part',
  'bagian',
  'dari',
  'yang',
  'dan',
  'atau',
  'di',
  'ke',
  'pada',
  'untuk',
  'dengan',
  'dalam',
  'tentang',
  'menuju',
  'kembali',
  'saat',
  'ketika',
  'bukan',
  'hanya',
  'the',
  'and',
  'of',
  'to',
  'in',
  'on',
  'for',
  'proyek',
  'cerita',
  'baru',
  'kosong',
]);

function normalizeHashtagToken(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^#+/, '')
    .replace(/[^\p{L}\p{N}_]/gu, '');
  if (!cleaned) return '';
  return `#${cleaned}`;
}

export function buildStoryHashtags(
  project: StoryProject,
  customRoutineInput = '',
): [string, string, string] {
  const lang: StoryLanguage = project.language || 'id';
  const isEdu = project.delivery_style === 'education';
  const combinedPlot = [
    project.active_series?.series_title || '',
    project.project_title || '',
    project.story_summary_localized || project.story_idea || '',
    ...(project.scenes || []).map((s) => s.badge || ''),
  ]
    .join(' ')
    .toLowerCase();

  // 1. Hashtag utama sesuai alur cerita spesifik (mendukung Unicode aksara Latin, Kiril, Arab)
  let plotTag = '';
  const sourceTitle =
    project.active_series?.series_title?.trim() ||
    project.project_title?.trim() ||
    '';
  const titleWords = sourceTitle
    .replace(/(?:episode|folgen?|ep\.?|серия|الحلقة)\s*\d+/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !HASHTAG_TITLE_STOPWORDS.has(w.toLowerCase()));

  if (titleWords.length >= 2) {
    const pascal = titleWords
      .slice(0, 2)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join('');
    if (pascal.length >= 4 && pascal.length <= 26) {
      plotTag = `#${pascal}`;
    }
  } else if (titleWords.length === 1 && titleWords[0].length >= 3) {
    plotTag = `#${titleWords[0].charAt(0).toUpperCase() + titleWords[0].slice(1).toLowerCase()}`;
  }

  if (!plotTag) {
    if (lang === 'en') {
      plotTag = isEdu ? '#VisualLearning' : '#ShortStory';
    } else if (lang === 'de') {
      plotTag = isEdu ? '#WissenKompakt' : '#Kurzgeschichte';
    } else if (lang === 'ru') {
      plotTag = isEdu ? '#НаукаПросто' : '#КороткаяИстория';
    } else if (lang === 'ar') {
      plotTag = isEdu ? '#معلومة_مرئية' : '#قصة_قصيرة';
    } else if (/\b(cinta|rindu|mantan|hati|nikah|pacar|jodoh|lamaran|halte)\b/.test(combinedPlot)) {
      plotTag = '#KisahCinta';
    } else if (/\b(horor|hantu|misteri|angker|mistis|teror|gelap|kuburan)\b/.test(combinedPlot)) {
      plotTag = '#CeritaMisteri';
    } else if (/\b(kantor|bos|kerja|rekan|karier|gaji|lembur|resign)\b/.test(combinedPlot)) {
      plotTag = '#DramaKantor';
    } else if (/\b(ibu|ayah|keluarga|anak|rumah|orang tua|adik|kakak)\b/.test(combinedPlot)) {
      plotTag = '#KisahKeluarga';
    } else if (/\b(sejarah|sains|fakta|kesehatan|otak|tubuh|belajar|tips|ilmu|magnet|fisika)\b/.test(combinedPlot)) {
      plotTag = '#FaktaMenarik';
    } else if (/\b(sekolah|kampus|kuliah|kelas|teman|sahabat|siswa)\b/.test(combinedPlot)) {
      plotTag = '#CeritaKampus';
    } else {
      plotTag = isEdu ? '#EdukasiVisual' : '#AlurCerita';
    }
  }

  // 2. Parse custom hashtags ("yang biasa kita pakai") jika diisi user
  const customTags = customRoutineInput
    .split(/[\s,]+/)
    .map((t) => normalizeHashtagToken(t))
    .filter((t) => t.length >= 3);

  // 3. Kumpulkan tepat 3 hashtag unik sesuai bahasa video: alur + kebiasaan rutin
  let routineDefaults: string[];
  if (lang === 'en') {
    routineDefaults = isEdu
      ? ['#LearnOnShorts', '#ScienceExplained', '#QuickFacts']
      : project.active_series
        ? ['#StorySeries', '#ShortDrama', '#Storytime']
        : ['#ShortFilm', '#Storytelling', '#MustWatch'];
  } else if (lang === 'de') {
    routineDefaults = isEdu
      ? ['#WissenToGo', '#LernenMitSpaß', '#FaktenCheck']
      : project.active_series
        ? ['#MiniSerie', '#Kurzfilm', '#Geschichte']
        : ['#Kurzfilm', '#Alltagsgeschichte', '#Drama'];
  } else if (lang === 'ru') {
    routineDefaults = isEdu
      ? ['#УчимсяВместе', '#ИнтересныеФакты', '#НаукаВидео']
      : project.active_series
        ? ['#МиниСериал', '#КороткоеКино', '#История']
        : ['#КороткоеКино', '#ЖизненнаяИстория', '#Драма'];
  } else if (lang === 'ar') {
    routineDefaults = isEdu
      ? ['#تعلم_بذكاء', '#حقائق_علمية', '#معرفة']
      : project.active_series
        ? ['#سلسلة_قصص', '#فيلم_قصير', '#حكاية']
        : ['#فيلم_قصير', '#دراما_قصيرة', '#قصص'];
  } else {
    routineDefaults = isEdu
      ? ['#EdukasiSeru', '#FaktaUnik', '#BelajarBareng']
      : project.active_series
        ? ['#SeriSekuel', '#CeritaPendek', '#KisahKita']
        : ['#CeritaPendek', '#DramaPendek', '#KisahKita'];
  }

  const picked: string[] = [];
  const seenLower = new Set<string>();
  const tryAdd = (tag: string) => {
    const norm = normalizeHashtagToken(tag);
    if (!norm) return;
    const key = norm.toLowerCase();
    if (seenLower.has(key)) return;
    seenLower.add(key);
    picked.push(norm);
  };

  tryAdd(plotTag);
  for (const ct of customTags) {
    if (picked.length >= 3) break;
    tryAdd(ct);
  }
  for (const def of routineDefaults) {
    if (picked.length >= 3) break;
    tryAdd(def);
  }

  const fallbackPool: Record<StoryLanguage, [string, string]> = {
    id: ['#CeritaPendek', '#ShortsIndonesia'],
    en: ['#ShortsVideo', '#Storytime'],
    de: ['#Kurzvideo', '#ShortsDE'],
    ru: ['#КороткоеВидео', '#Истории'],
    ar: ['#فيديو_قصير', '#ريلز'],
  };
  const [fb1, fb2] = fallbackPool[lang] || fallbackPool.id;
  while (picked.length < 3) {
    tryAdd(picked.length === 1 ? fb1 : fb2);
  }

  return [picked[0], picked[1], picked[2]];
}

export function buildStoryCtaText(
  project: StoryProject,
  preferGenerated = true,
): string {
  const customCta = (project.story_cta || '').trim();
  if (preferGenerated && customCta) {
    return customCta;
  }

  const lang: StoryLanguage = project.language || 'id';
  const isEdu = project.delivery_style === 'education';
  const series = project.active_series;
  const ideaText = (project.story_idea || '').trim();
  const titleText = (project.project_title || '').trim();
  const epFromText = ideaText.match(/\[SERI SEKUEL:[^\]]*EPISODE\s*(\d+)\s*DARI\s*(\d+)\]/i);

  const hasMultiEpisodeSeries =
    Boolean(series && Array.isArray(series.episodes) && series.episodes.length >= 2) ||
    Boolean(epFromText && Number(epFromText[2]) >= 2);

  const currentEp = series?.current_episode || (epFromText ? Number(epFromText[1]) : 1);
  const totalEp = series?.total_episodes || (epFromText ? Number(epFromText[2]) : 1);
  const isSequelPendingNext = hasMultiEpisodeSeries && currentEp < totalEp;
  const isSequelFinale = hasMultiEpisodeSeries && currentEp >= totalEp;

  const mainCharName = (project.characters?.[0]?.name || '').trim();
  const hasRealCharName =
    Boolean(mainCharName) && !/^tokoh\s+[a-d]$/i.test(mainCharName);

  if (lang !== 'id') {
    const actorEn = hasRealCharName ? mainCharName : 'them';
    if (lang === 'en') {
      if (isSequelPendingNext) {
        const nextEp = currentEp + 1;
        return isEdu
          ? `Episode ${nextEp} dives even deeper into this topic! Save and share this video so we can release the next part right away.`
          : `Wait—we can't just leave it hanging like that, right? Blow up the likes, comments, and shares first, and once this pops off we'll drop Episode ${nextEp}!`;
      }
      if (isSequelFinale) {
        return isEdu
          ? `That wraps up "${series?.series_title || titleText}". Which takeaway stood out the most to you? Share your thoughts in the comments!`
          : `And that's a wrap on the series! Be honest—did that ending satisfy you, or do you want another season? Drop your take in the comments!`;
      }
      if (isEdu) {
        return 'What are your thoughts or experiences with this topic? Share your questions in the comments so we can discuss them together!';
      }
      return `Be honest—if you were in ${actorEn}'s shoes right there, what would you have done? Drop your take in the comments and tag a friend who needs to see this!`;
    }
    if (lang === 'de') {
      if (isSequelPendingNext) {
        const nextEp = currentEp + 1;
        return isEdu
          ? `In Folge ${nextEp} gehen wir noch tiefer ins Detail! Speichere und teile das Video, damit der nächste Teil bald erscheint.`
          : `Krasses Ende, oder? Mach diesen Beitrag erst richtig groß—liken, kommentieren und teilen, dann hauen wir sofort Folge ${nextEp} raus!`;
      }
      return isEdu
        ? 'Wie siehst du dieses Thema? Schreib deine Gedanken oder Fragen gern in die Kommentare!'
        : `Mal ehrlich: Was hättest du an ${hasRealCharName ? mainCharName + 's' : 'deren'} Stelle getan? Schreib es in die Kommentare!`;
    }
    if (lang === 'ru') {
      if (isSequelPendingNext) {
        const nextEp = currentEp + 1;
        return isEdu
          ? `В серии ${nextEp} мы разберём эту тему ещё глубже! Сохраните и поделитесь видео, чтобы следующая часть вышла быстрее.`
          : `Ну и концовка! Давайте сначала раскачаем этот пост лайками, комментариями и репостами — и сразу выкладываем ${nextEp}-ю серию!`;
      }
      return isEdu
        ? 'Что вы думаете об этой теме? Поделитесь своим мнением или вопросами в комментариях!'
        : 'Честно, а как бы ты поступил на этом месте? Напиши своё мнение в комментариях!';
    }
    if (lang === 'ar') {
      if (isSequelPendingNext) {
        const nextEp = currentEp + 1;
        return isEdu
          ? `في الحلقة ${nextEp} سنكمل هذا الموضوع بتفاصيل أهم! احفظ الفيديو وشاركه ليصدر الجزء القادم قريباً.`
          : `نهاية مشوقة، صح؟ ادعموا هذا المنشور بالإعجاب والتعليق والمشاركة أولاً، وبمجرد أن يتفاعل الجميع سننزل الحلقة ${nextEp} فوراً!`;
      }
      return isEdu
        ? 'ما رأيكم في هذا الموضوع؟ شاركونا تجاربكم أو أسئلتكم في التعليقات!'
        : 'بصراحة، لو كنت في هذا الموقف ماذا كنت ستفعل؟ اكتب رأيك في التعليقات!';
    }
  }

  const actorRef = hasRealCharName ? mainCharName : 'dia';

  if (isSequelPendingNext) {
    const nextEp = currentEp + 1;
    if (isEdu) {
      return `Pembahasan di Episode ${nextEp} nanti bakal jauh lebih seru dan penting! Yuk simpan dan bagikan video ini dulu agar kelanjutannya bisa segera kita rilis bersama.`;
    }
    return `Waduh, gantung parah gak tuh kelanjutannya? Ramein dulu postingan ini—like, komen, sama share sebanyak-banyaknya ya, kalo udah rame baru kita gas bikinin Episode ${nextEp}-nya!`;
  }

  if (isSequelFinale) {
    if (isEdu) {
      return `Demikian rangkaian pembahasan seri "${series?.series_title || titleText}". Menurut Bapak/Ibu dan teman-teman, bagian mana yang paling bermanfaat? Yuk bagikan pendapat Anda di kolom komentar!`;
    }
    return `Akhirnya tamat juga nih serinya! Menurut lo gimana ending-nya—udah puas atau masih pengen ada lanjutan? Spill pendapat lo di kolom komentar ya!`;
  }

  const combined = `${titleText} ${ideaText} ${(project.scenes || []).map((s) => s.badge || '').join(' ')}`.toLowerCase();

  if (isEdu) {
    if (/\b(kesehatan|tubuh|otak|penyakit|tidur|makan|dokter|medis|gizi)\b/.test(combined)) {
      return 'Menurut teman-teman dan Bapak/Ibu, kebiasaan mana yang paling sering disepelekan di sekitar kita? Yuk tulis pengalaman atau pertanyaan Anda di kolom komentar ya.';
    }
    return 'Bagaimana pendapat Bapak/Ibu dan teman-teman mengenai pembahasan ini? Silakan tulis pengalaman atau pertanyaan Anda di kolom komentar agar bisa kita diskusikan bersama.';
  }

  if (/\b(cinta|rindu|mantan|nikah|pacar|jodoh|lamaran|selingkuh|hati)\b/.test(combined)) {
    return `Jujur nih, kalo lo ada di posisi ${actorRef}, lo bakal maafin atau langsung cabut aja? Spill pendapat lo di kolom komentar, sekalian tag temen lo yang relate banget!`;
  }
  if (/\b(horor|hantu|misteri|angker|mistis|teror|gelap|kuburan|setan)\b/.test(combined)) {
    return `Serem banget gak tuh? Kalo lo ngalamin kejadian kayak ${actorRef} barusan, lo bakal langsung kabur atau nekat nyari tau asalnya? Tulis di komentar ya!`;
  }
  if (/\b(kantor|bos|kerja|rekan|gaji|lembur|resign|kurir|ceo|bisnis|utang)\b/.test(combined)) {
    return `Kalo lo ketemu situasi kayak ${actorRef} gini, lo tim hadapin langsung atau tim senyumin aja nih? Coba ramein di kolom komentar ya!`;
  }
  if (/\b(ibu|ayah|keluarga|anak|rumah|orang tua|adik|kakak|tetangga)\b/.test(combined)) {
    return `Menurut lo siapa yang paling bener di kejadian ini? Coba spill pendapat lo di kolom komentar, sekalian tag temen lo yang wajib nonton cerita ini!`;
  }
  return `Gimana menurut lo soal nasib ${actorRef} di cerita barusan? Kalo lo ada di posisi itu bakal ngapain tuh? Coba spill di kolom komentar ya!`;
}

export function applyTranslatedScriptToProject(
  project: StoryProject,
  translated: {
    project_title: string;
    story_summary?: string;
    story_cta?: string;
    hook_tts?: {
      text?: string;
      tts_notes?: string;
      edge_rate?: number;
      edge_pitch?: number;
      edge_volume?: number;
      prosody_note?: string;
    };
    characters?: Array<{ id: string; name: string; role: string; voice_style: string }>;
    scenes?: Array<{
      scene_id: string;
      badge: string;
      lines: Array<{
        line_id: string;
        text: string;
        edge_rate?: number;
        edge_pitch?: number;
        edge_volume?: number;
        prosody_note?: string;
      }>;
      interactive_choice?: {
        prompt_question: string;
        options: Array<{ option_id: string; label: string }>;
      };
    }>;
  },
  targetLanguage: StoryLanguage,
): StoryProject {
  const meta = getLanguageMeta(targetLanguage);
  const charMap = new Map(
    (translated.characters || []).map((c) => [c.id, c]),
  );
  const sceneMap = new Map(
    (translated.scenes || []).map((s) => [s.scene_id, s]),
  );

  const translatedCharacters = project.characters.map((c) => {
    const t = charMap.get(c.id);
    if (!t) return c;
    return {
      ...c,
      name: t.name || c.name,
      role: t.role || c.role,
      voice_style: t.voice_style || c.voice_style,
    };
  });

  // Always force-sync Edge-TTS voices whose locale does not match targetLanguage so English text is never read by an Indonesian voice
  const { characters: nextCharacters } = syncCharactersEdgeVoicesForLanguage(
    translatedCharacters,
    targetLanguage,
    { forceLocaleMatch: true },
  );
  const { narratorVoice: nextNarratorVoice } = syncNarratorEdgeVoiceForLanguage(
    project.narrator_voice,
    targetLanguage,
    { forceLocaleMatch: true },
  );

  const nextScenes = project.scenes.map((scene) => {
    const ts = sceneMap.get(scene.scene_id);
    if (!ts) return scene;
    const lineObjMap = new Map((ts.lines || []).map((l) => [l.line_id, l]));
    const optMap = new Map(
      (ts.interactive_choice?.options || []).map((o) => [
        o.option_id,
        o.label,
      ]),
    );

    return {
      ...scene,
      badge: ts.badge || scene.badge,
      lines: scene.lines.map((line) => {
        const tl = lineObjMap.get(line.line_id);
        return {
          ...line,
          text: tl?.text || line.text,
          edge_rate: tl?.edge_rate ?? line.edge_rate,
          edge_pitch: tl?.edge_pitch ?? line.edge_pitch,
          edge_volume: tl?.edge_volume ?? line.edge_volume,
          prosody_note: tl?.prosody_note ?? line.prosody_note,
          audio_url: undefined,
          duration_sec: undefined,
          rendered_voice: undefined,
          audio_locked: false,
        };
      }),
      interactive_choice: scene.interactive_choice.enabled
        ? {
            ...scene.interactive_choice,
            prompt_question:
              ts.interactive_choice?.prompt_question ||
              scene.interactive_choice.prompt_question,
            options: scene.interactive_choice.options.map((o) => ({
              ...o,
              label: optMap.get(o.option_id) || o.label,
            })),
          }
        : scene.interactive_choice,
    };
  });

  const nextModel =
    !project.voice_model_locked && targetLanguage !== 'en'
      ? 'eleven_flash_v2_5'
      : project.elevenlabs_model_id;

  const nextProjectTitle = translated.project_title || project.project_title;
  const nextGeminiStyle = project.gemini_tts_style
    ? buildDefaultGeminiStyleInstruction({
        language: targetLanguage,
        project_title: nextProjectTitle,
        delivery_style: project.delivery_style,
        story_idea: project.story_idea,
      })
    : undefined;

  return {
    ...project,
    language: targetLanguage,
    voice_speed: meta.defaultSpeed,
    elevenlabs_model_id: nextModel,
    project_title: nextProjectTitle,
    story_summary_localized:
      typeof translated.story_summary === 'string' && translated.story_summary.trim()
        ? translated.story_summary.trim()
        : undefined,
    ...(nextGeminiStyle ? { gemini_tts_style: nextGeminiStyle } : {}),
    story_cta:
      typeof translated.story_cta === 'string' && translated.story_cta.trim()
        ? translated.story_cta.trim()
        : undefined,
    narrator_voice: nextNarratorVoice,
    hook_tts: {
      ...project.hook_tts,
      text: translated.hook_tts?.text || project.hook_tts.text,
      tts_notes:
        translated.hook_tts?.tts_notes || project.hook_tts.tts_notes,
      edge_rate:
        translated.hook_tts?.edge_rate ?? project.hook_tts.edge_rate,
      edge_pitch:
        translated.hook_tts?.edge_pitch ?? project.hook_tts.edge_pitch,
      edge_volume:
        translated.hook_tts?.edge_volume ?? project.hook_tts.edge_volume,
      prosody_note:
        translated.hook_tts?.prosody_note ?? project.hook_tts.prosody_note,
      audio_url: undefined,
      duration_sec: undefined,
      rendered_voice: undefined,
    },
    characters: nextCharacters,
    scenes: nextScenes,
  };
}

function escapeRegExpClient(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isGenericCharPlaceholder(name: string): boolean {
  const trimmed = String(name || '').trim();
  if (trimmed.length < 2) return true;
  return /^(?:tokoh\s*[a-d]|char_[a-d]|tokoh utama.*|narator.*|narrator.*|kamu|saya|aku|gue|gw|you|me|character\s*[a-d]|pendamping.*)$/i.test(
    trimmed,
  );
}

export function replaceCharacterNameInProjectScript(
  project: StoryProject,
  renamePairs: Array<{ from: string; to: string }>,
): { project: StoryProject; replacements: number } {
  const activeNamesLower = new Set(
    project.characters
      .map((c) => c.name.trim().toLowerCase())
      .filter(Boolean),
  );
  const validPairs = renamePairs
    .map((p) => ({ from: p.from.trim(), to: p.to.trim() }))
    .filter(
      (p) =>
        p.from &&
        p.to &&
        p.from.toLowerCase() !== p.to.toLowerCase() &&
        !isGenericCharPlaceholder(p.from) &&
        !activeNamesLower.has(p.from.toLowerCase()),
    );

  if (validPairs.length === 0) {
    return { project, replacements: 0 };
  }

  let replacements = 0;
  const rewrite = (raw: string): string => {
    let out = raw;
    for (const pair of validPairs) {
      const pattern = new RegExp(
        `(?<![\\p{L}\\p{N}_])${escapeRegExpClient(pair.from)}(?![\\p{L}\\p{N}_])`,
        'giu',
      );
      out = out.replace(pattern, () => {
        replacements += 1;
        return pair.to;
      });
    }
    return out;
  };

  const nextTitle = rewrite(project.project_title || '');
  const nextCta = project.story_cta ? rewrite(project.story_cta) : project.story_cta;
  const nextHookText = rewrite(project.hook_tts.text || '');
  const hookChanged = nextHookText !== project.hook_tts.text;

  const nextScenes = project.scenes.map((scene) => ({
    ...scene,
    badge: rewrite(scene.badge || ''),
    lines: scene.lines.map((line) => {
      const nextText = rewrite(line.text || '');
      if (nextText === line.text) return line;
      return {
        ...line,
        text: nextText,
        audio_url: undefined,
        duration_sec: undefined,
        rendered_voice: undefined,
        audio_locked: false,
      };
    }),
    interactive_choice: scene.interactive_choice.enabled
      ? {
          ...scene.interactive_choice,
          prompt_question: rewrite(scene.interactive_choice.prompt_question || ''),
          options: scene.interactive_choice.options.map((opt) => ({
            ...opt,
            label: rewrite(opt.label || ''),
          })),
        }
      : scene.interactive_choice,
  }));

  if (replacements === 0) {
    return { project, replacements: 0 };
  }

  return {
    replacements,
    project: {
      ...project,
      project_title: nextTitle,
      story_cta: nextCta,
      hook_tts: hookChanged
        ? {
            ...project.hook_tts,
            text: nextHookText,
            audio_url: undefined,
            duration_sec: undefined,
            rendered_voice: undefined,
          }
        : project.hook_tts,
      scenes: nextScenes,
    },
  };
}

export interface CharacterScriptMismatch {
  sceneId: string;
  sceneIndex: number;
  lineId?: string;
  speakerId?: SpeakerId;
  speakerName: string;
  foundName: string;
  reason: string;
}

const COMMON_NON_NAME_WORDS = new Set([
  'bukan', 'cuma', 'hanya', 'tahu', 'tau', 'lagi', 'baru', 'sudah', 'udah',
  'juga', 'punya', 'jadi', 'bisa', 'mau', 'akan', 'pernah', 'sangat', 'memang',
  'emang', 'sendiri', 'masih', 'belum', 'tidak', 'nggak', 'enggak', 'gak', 'ga',
  'aja', 'saja', 'kok', 'nih', 'tuh', 'deh', 'dong', 'kan', 'yah', 'nah',
  'kalau', 'kalo', 'karena', 'soal', 'waktu', 'saat', 'hari', 'malam', 'pagi',
  'siang', 'sore', 'tadi', 'nanti', 'besok', 'kemarin', 'sekarang', 'dulu',
  'orang', 'teman', 'anak', 'ayah', 'ibu', 'bapak', 'mama', 'papa', 'kakak',
  'adik', 'mas', 'mbak', 'bang', 'pak', 'bu', 'dokter', 'guru', 'bos', 'ketua',
  'yang', 'dan', 'atau', 'tapi', 'tetapi', 'dengan', 'untuk', 'dari', 'dalam',
  'ini', 'itu', 'sini', 'situ', 'sana', 'apa', 'siapa', 'mana', 'kenapa',
  'the', 'this', 'that', 'just', 'only', 'not', 'here', 'there', 'from', 'very',
  'sure', 'ready', 'sorry', 'back', 'fine', 'good', 'okay', 'still', 'never',
  'always', 'really', 'actually', 'honestly', 'literally', 'totally', 'happy',
  'utama', 'cerita', 'adegan', 'jalur', 'awal', 'akhir', 'baru', 'lama',
]);

function matchesCharacterName(candidate: string, officialName: string): boolean {
  const c = candidate.trim().toLowerCase();
  const o = officialName.trim().toLowerCase();
  if (!c || !o) return false;
  if (c === o) return true;
  const officialParts = o.split(/[\s-]+/).filter((p) => p.length >= 2);
  return officialParts.includes(c);
}

export function detectCharacterScriptMismatches(
  project: StoryProject,
): CharacterScriptMismatch[] {
  const mismatches: CharacterScriptMismatch[] = [];
  const charById = new Map(project.characters.map((c) => [c.id, c]));
  const allOfficialNames = project.characters
    .map((c) => c.name.trim())
    .filter((n) => n && !isGenericCharPlaceholder(n));

  if (allOfficialNames.length === 0) return mismatches;

  const isAnyOfficialName = (candidate: string): boolean =>
    allOfficialNames.some((n) => matchesCharacterName(candidate, n));

  const seenKey = new Set<string>();
  const selfIntroRegexes: RegExp[] = [
    /\bnama\s+(?:gue|gw|aku|saya|ku|beta)\s*(?:itu\s+|adalah\s+)?[,:\-–]?\s*([A-ZÀ-Ý][a-zà-ÿ'-]{2,18})\b/gu,
    /\bpanggil\s+(?:aja\s+|saja\s+)?(?:gue|gw|aku|saya)\s*[,:]?\s*([A-ZÀ-Ý][a-zà-ÿ'-]{2,18})\b/gu,
    /\b(?:kenalin|perkenalkan)[,\s]+(?:gue|gw|aku|saya)\s+([A-ZÀ-Ý][a-zà-ÿ'-]{2,18})\b/gu,
    /\b(?:my\s+name\s+is|call\s+me)\s+([A-Z][a-z'-]{2,18})\b/gu,
  ];

  const strayIntroNames = new Set<string>();

  project.scenes.forEach((scene, sceneIndex) => {
    for (const line of scene.lines) {
      if (line.speaker === 'narrator') continue;
      const char = charById.get(line.speaker);
      if (!char || isGenericCharPlaceholder(char.name)) continue;
      const cleanText = stripVoExpressionTags(line.text || '');

      for (const regex of selfIntroRegexes) {
        regex.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(cleanText)) !== null) {
          const found = (match[1] || '').trim();
          if (!found || COMMON_NON_NAME_WORDS.has(found.toLowerCase())) continue;
          if (!matchesCharacterName(found, char.name)) {
            const key = `${scene.scene_id}:${line.line_id}:${found.toLowerCase()}`;
            if (!seenKey.has(key)) {
              seenKey.add(key);
              strayIntroNames.add(found);
              const matchedOtherChar = project.characters.find(
                (other) => other.id !== char.id && matchesCharacterName(found, other.name),
              );
              mismatches.push({
                sceneId: scene.scene_id,
                sceneIndex,
                lineId: line.line_id,
                speakerId: line.speaker,
                speakerName: char.name,
                foundName: found,
                reason: matchedOtherChar
                  ? `Pembicara "${char.name}" memperkenalkan diri sebagai "${found}" (milik tokoh ${matchedOtherChar.name}).`
                  : `Pembicara "${char.name}" menyebut nama diri "${found}" yang tidak ada di daftar karakter.`,
              });
            }
          }
        }
      }
    }
  });

  // Also flag badges that contain any detected stray character name or "<Possessive/Action> <UnknownProperName>"
  const badgePattern =
    /\b(?:pengakuan|rahasia|keputusan|pilihan|kejutan|rencana|janji|tuduhan|pertemuan|reaksi|langkah|penyesalan|permintaan|jawaban|curhat|cerita|kisah|milik)\s+([A-ZÀ-Ý][a-zà-ÿ'-]{2,18})\b/gu;

  project.scenes.forEach((scene, sceneIndex) => {
    const badge = String(scene.badge || '').trim();
    if (!badge) return;

    for (const stray of strayIntroNames) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExpClient(stray)}(?![\\p{L}\\p{N}_])`, 'iu');
      if (re.test(badge)) {
        const key = `badge:${scene.scene_id}:${stray.toLowerCase()}`;
        if (!seenKey.has(key)) {
          seenKey.add(key);
          mismatches.push({
            sceneId: scene.scene_id,
            sceneIndex,
            speakerName: 'Judul Adegan',
            foundName: stray,
            reason: `Judul adegan "${badge}" memakai nama "${stray}" yang tidak sesuai daftar karakter.`,
          });
        }
      }
    }

    badgePattern.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = badgePattern.exec(badge)) !== null) {
      const found = (m[1] || '').trim();
      if (!found || COMMON_NON_NAME_WORDS.has(found.toLowerCase())) continue;
      if (!isAnyOfficialName(found)) {
        const key = `badge:${scene.scene_id}:${found.toLowerCase()}`;
        if (!seenKey.has(key)) {
          seenKey.add(key);
          mismatches.push({
            sceneId: scene.scene_id,
            sceneIndex,
            speakerName: 'Judul Adegan',
            foundName: found,
            reason: `Judul adegan "${badge}" menyebut "${found}" yang tidak cocok dengan daftar karakter.`,
          });
        }
      }
    }
  });

  return mismatches;
}

export interface VoSingleCharacterCollapseStatus {
  collapsed: boolean;
  soleSpeakerId?: CharacterSlotId;
  soleSpeakerName?: string;
  lineCount: number;
  activeCastNames: string[];
}

export function detectAllLinesSingleCharacterCollapse(
  project: StoryProject,
): VoSingleCharacterCollapseStatus {
  const namedCharacters = project.characters.filter(
    (c) => c.name.trim() && !isGenericCharPlaceholder(c.name),
  );
  const hasMultiCastScene = project.scenes.some(
    (s) => (s.cast_ids?.length || 0) >= 2,
  );
  const distinctLineSpeakers = new Set<CharacterSlotId>();
  let characterLineCount = 0;

  for (const scene of project.scenes) {
    for (const line of scene.lines) {
      if (
        line.speaker !== 'narrator' &&
        (ALL_CHARACTER_SLOT_IDS as readonly string[]).includes(line.speaker)
      ) {
        characterLineCount += 1;
        distinctLineSpeakers.add(line.speaker as CharacterSlotId);
      }
    }
  }

  const hasEnoughCast = namedCharacters.length >= 2 || hasMultiCastScene;
  const collapsed =
    hasEnoughCast &&
    characterLineCount >= 3 &&
    distinctLineSpeakers.size === 1;

  if (!collapsed) {
    return {
      collapsed: false,
      lineCount: characterLineCount,
      activeCastNames: namedCharacters.map((c) => c.name.trim()),
    };
  }

  const soleSpeakerId = Array.from(distinctLineSpeakers)[0];
  const soleChar = project.characters.find((c) => c.id === soleSpeakerId);

  return {
    collapsed: true,
    soleSpeakerId,
    soleSpeakerName: soleChar?.name?.trim() || soleSpeakerId.toUpperCase(),
    lineCount: characterLineCount,
    activeCastNames: namedCharacters.map((c) => c.name.trim()),
  };
}





