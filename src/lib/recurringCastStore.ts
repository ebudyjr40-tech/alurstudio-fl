import type {
  CharacterMeta,
  CharacterSlotId,
  StoryProject,
  VoEngineProvider,
} from '../types/project';
import {
  replaceCharacterNameInProjectScript,
  stripClothingFromCharacterDna,
} from './projectHelpers';

const RECURRING_CAST_STORAGE_KEY = 'alurstudio_recurring_cast_v1';

export interface RecurringCharacterSlot {
  id: CharacterSlotId;
  pinned: boolean;
  name: string;
  role: string;
  visual_bible: string;
  outfit_dna?: string;
  outfit_locked?: boolean;
  reference_sheet_url?: string;
  voice_style: string;
  gemini_voice: CharacterMeta['gemini_voice'];
  vo_provider?: VoEngineProvider;
  voice_id: string;
  voice_stability: number;
  voice_similarity: number;
  voice_seed?: number;
  edge_voice?: string;
  edge_rate?: number;
  edge_pitch?: number;
  edge_volume?: number;
}

export interface RecurringCastConfig {
  enabled: boolean;
  slots: Record<CharacterSlotId, RecurringCharacterSlot>;
}

const SLOT_ORDER: CharacterSlotId[] = [
  'char_a',
  'char_b',
  'char_c',
  'char_d',
  'char_e',
  'char_f',
  'char_g',
  'char_h',
];

export function createDefaultRecurringCast(): RecurringCastConfig {
  return {
    enabled: true,
    slots: {
      char_a: {
        id: 'char_a',
        pinned: false,
        name: 'Tokoh Utama',
        role: 'Main Karakter Utama',
        visual_bible: '',
        voice_style: 'Tenang, reflektif, ekspresif saat berdialog',
        gemini_voice: 'Charon',
        voice_id: 'JBFqnCBsd6RMkjVDRZzb',
        voice_stability: 0.6,
        voice_similarity: 0.78,
        voice_seed: 1024,
        edge_voice: 'id-ID-ArdiNeural',
      },
      char_b: {
        id: 'char_b',
        pinned: false,
        name: '',
        role: 'Pendamping Utama Tetap',
        visual_bible: '',
        voice_style: 'Hangat dan ekspresif',
        gemini_voice: 'Kore',
        voice_id: 'EXAVITQu4vr4xnSDxMaL',
        voice_stability: 0.58,
        voice_similarity: 0.78,
        voice_seed: 2048,
        edge_voice: 'id-ID-GadisNeural',
      },
      char_c: {
        id: 'char_c',
        pinned: false,
        name: '',
        role: 'Tokoh Pendukung Tetap 1',
        visual_bible: '',
        voice_style: 'Dewasa dan tegas',
        gemini_voice: 'Fenrir',
        voice_id: 'nPczCjzI2devNBz1zQrb',
        voice_stability: 0.56,
        voice_similarity: 0.76,
        voice_seed: 3072,
        edge_voice: 'id-ID-ArdiNeural',
        edge_pitch: -6,
        edge_rate: -4,
      },
      char_d: {
        id: 'char_d',
        pinned: false,
        name: '',
        role: 'Tokoh Pendukung Tetap 2',
        visual_bible: '',
        voice_style: 'Jelas dan berwibawa',
        gemini_voice: 'Zephyr',
        voice_id: 'pFZP5JQG7iQjIQuC4Bku',
        voice_stability: 0.6,
        voice_similarity: 0.76,
        voice_seed: 4096,
        edge_voice: 'id-ID-GadisNeural',
        edge_pitch: 5,
        edge_rate: 2,
      },
      char_e: {
        id: 'char_e',
        pinned: false,
        name: '',
        role: 'Tokoh Utama / Pendukung 5',
        visual_bible: '',
        voice_style: 'Energik, ramah dan cepat akrab',
        gemini_voice: 'Puck',
        voice_id: 'TX3LPaxmHKxFdv7VOQHJ',
        voice_stability: 0.58,
        voice_similarity: 0.76,
        voice_seed: 5120,
        edge_voice: 'id-ID-ArdiNeural',
        edge_pitch: 3,
        edge_rate: 2,
      },
      char_f: {
        id: 'char_f',
        pinned: false,
        name: '',
        role: 'Tokoh Utama / Pendukung 6',
        visual_bible: '',
        voice_style: 'Lembut, cerdas dan tenang',
        gemini_voice: 'Aoede',
        voice_id: 'Xb7hH8MSUJpSbSDYk0k2',
        voice_stability: 0.6,
        voice_similarity: 0.76,
        voice_seed: 6144,
        edge_voice: 'id-ID-GadisNeural',
        edge_pitch: -4,
        edge_rate: -2,
      },
      char_g: {
        id: 'char_g',
        pinned: false,
        name: '',
        role: 'Tokoh Utama / Pendukung 7',
        visual_bible: '',
        voice_style: 'Dalam, mantap dan berkarakter',
        gemini_voice: 'Orus',
        voice_id: 'cjVigY5qzO86Huf0OWal',
        voice_stability: 0.62,
        voice_similarity: 0.76,
        voice_seed: 7168,
        edge_voice: 'id-ID-ArdiNeural',
        edge_pitch: -8,
        edge_rate: -4,
      },
      char_h: {
        id: 'char_h',
        pinned: false,
        name: '',
        role: 'Tokoh Utama / Pendukung 8',
        visual_bible: '',
        voice_style: 'Ceria, ekspresif dan lincah',
        gemini_voice: 'Leda',
        voice_id: 'cgSgspJ2msm6clMCkdW9',
        voice_stability: 0.58,
        voice_similarity: 0.76,
        voice_seed: 8192,
        edge_voice: 'id-ID-GadisNeural',
        edge_pitch: 7,
        edge_rate: 3,
      },
    },
  };
}

export function loadRecurringCast(): RecurringCastConfig {
  const defaults = createDefaultRecurringCast();
  try {
    const raw = localStorage.getItem(RECURRING_CAST_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<RecurringCastConfig>;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const mergedSlots = { ...defaults.slots };
    for (const id of SLOT_ORDER) {
      const incoming = parsed.slots?.[id];
      if (incoming && typeof incoming === 'object') {
        mergedSlots[id] = {
          ...defaults.slots[id],
          ...incoming,
          id,
          pinned: Boolean(incoming.pinned),
          name: typeof incoming.name === 'string' ? incoming.name : defaults.slots[id].name,
          role: typeof incoming.role === 'string' ? incoming.role : defaults.slots[id].role,
          visual_bible:
            typeof incoming.visual_bible === 'string'
              ? stripClothingFromCharacterDna(incoming.visual_bible)
              : '',
          outfit_dna:
            typeof incoming.outfit_dna === 'string'
              ? incoming.outfit_dna.trim()
              : '',
          outfit_locked:
            typeof incoming.outfit_locked === 'boolean'
              ? incoming.outfit_locked
              : Boolean(
                  typeof incoming.outfit_dna === 'string' &&
                    incoming.outfit_dna.trim(),
                ),
          reference_sheet_url:
            typeof incoming.reference_sheet_url === 'string' &&
            incoming.reference_sheet_url.trim()
              ? incoming.reference_sheet_url.trim()
              : undefined,
          voice_style:
            typeof incoming.voice_style === 'string'
              ? incoming.voice_style
              : defaults.slots[id].voice_style,
          gemini_voice:
            typeof incoming.gemini_voice === 'string' && incoming.gemini_voice.trim()
              ? (incoming.gemini_voice.trim() as CharacterMeta['gemini_voice'])
              : defaults.slots[id].gemini_voice,
          vo_provider:
            incoming.vo_provider === 'elevenlabs' ||
            incoming.vo_provider === 'edge_tts' ||
            incoming.vo_provider === 'gemini_tts'
              ? incoming.vo_provider
              : undefined,
          voice_id:
            typeof incoming.voice_id === 'string' && incoming.voice_id.trim()
              ? incoming.voice_id.trim()
              : defaults.slots[id].voice_id,
          edge_voice:
            typeof incoming.edge_voice === 'string' && incoming.edge_voice.trim()
              ? incoming.edge_voice.trim()
              : defaults.slots[id].edge_voice,
        };
      }
    }

    return {
      enabled: parsed.enabled !== false,
      slots: mergedSlots,
    };
  } catch {
    return defaults;
  }
}

export function saveRecurringCast(config: RecurringCastConfig): void {
  try {
    const sanitizedSlots = { ...config.slots };
    for (const id of SLOT_ORDER) {
      if (sanitizedSlots[id]) {
        sanitizedSlots[id] = {
          ...sanitizedSlots[id],
          visual_bible: sanitizedSlots[id].visual_bible
            ? stripClothingFromCharacterDna(sanitizedSlots[id].visual_bible)
            : '',
          outfit_dna: (sanitizedSlots[id].outfit_dna || '').trim(),
          outfit_locked:
            typeof sanitizedSlots[id].outfit_locked === 'boolean'
              ? sanitizedSlots[id].outfit_locked
              : Boolean((sanitizedSlots[id].outfit_dna || '').trim()),
        };
      }
    }
    localStorage.setItem(
      RECURRING_CAST_STORAGE_KEY,
      JSON.stringify({ ...config, slots: sanitizedSlots }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function getPinnedRecurringSlots(
  config: RecurringCastConfig,
): RecurringCharacterSlot[] {
  return SLOT_ORDER.map((id) => config.slots[id]).filter(
    (slot) => slot.pinned && (slot.name.trim().length > 0 || slot.visual_bible.trim().length > 0),
  );
}

export function applyRecurringCastToProject(
  project: StoryProject,
  config: RecurringCastConfig = loadRecurringCast(),
): StoryProject {
  if (!config.enabled) return project;
  const pinnedSlots = getPinnedRecurringSlots(config);
  if (pinnedSlots.length === 0) return project;

  const pinnedMap = new Map(pinnedSlots.map((s) => [s.id, s]));
  const nextVoices = { ...project.voices };
  const renamePairs: Array<{ from: string; to: string }> = [];

  const nextCharacters = project.characters.map((ch) => {
    const slot = pinnedMap.get(ch.id);
    if (!slot) return ch;
    const nextName = slot.name.trim() || ch.name;
    if (
      ch.name.trim() &&
      nextName &&
      ch.name.trim().toLowerCase() !== nextName.toLowerCase()
    ) {
      renamePairs.push({ from: ch.name.trim(), to: nextName });
    }
    if (slot.voice_id.trim()) {
      nextVoices[ch.id] = slot.voice_id.trim();
    }
    const slotOutfit = (slot.outfit_dna || '').trim();
    const shouldApplyLockedOutfit =
      slot.outfit_locked !== false && slotOutfit.length > 0;
    return {
      ...ch,
      name: nextName,
      role: slot.role.trim() || ch.role,
      visual_bible:
        stripClothingFromCharacterDna(slot.visual_bible.trim()) ||
        stripClothingFromCharacterDna(ch.visual_bible),
      outfit_dna: shouldApplyLockedOutfit ? slotOutfit : ch.outfit_dna || '',
      outfit_locked: shouldApplyLockedOutfit ? true : ch.outfit_locked ?? true,
      reference_sheet_url: slot.reference_sheet_url || ch.reference_sheet_url,
      voice_style: slot.voice_style.trim() || ch.voice_style,
      gemini_voice: slot.gemini_voice || ch.gemini_voice,
      vo_provider: slot.vo_provider ?? ch.vo_provider,
      dna_locked: true,
      voice_locked: true,
      voice_stability: slot.voice_stability ?? ch.voice_stability ?? 0.6,
      voice_similarity: slot.voice_similarity ?? ch.voice_similarity ?? 0.78,
      voice_seed: slot.voice_seed ?? ch.voice_seed,
      edge_voice: slot.edge_voice?.trim() || ch.edge_voice,
      edge_rate: slot.edge_rate ?? ch.edge_rate,
      edge_pitch: slot.edge_pitch ?? ch.edge_pitch,
      edge_volume: slot.edge_volume ?? ch.edge_volume,
    };
  });

  const existingIdSet = new Set(nextCharacters.map((c) => c.id));
  for (const slot of pinnedSlots) {
    if (existingIdSet.has(slot.id)) continue;
    if (slot.voice_id.trim()) {
      nextVoices[slot.id] = slot.voice_id.trim();
    }
    const slotOutfit = (slot.outfit_dna || '').trim();
    const shouldApplyLockedOutfit =
      slot.outfit_locked !== false && slotOutfit.length > 0;
    nextCharacters.push({
      id: slot.id,
      name: slot.name.trim() || slot.id.toUpperCase(),
      role: slot.role.trim() || 'Tokoh Utama Tambahan',
      visual_bible: stripClothingFromCharacterDna(slot.visual_bible.trim()),
      outfit_dna: shouldApplyLockedOutfit ? slotOutfit : '',
      outfit_locked: true,
      reference_sheet_url: slot.reference_sheet_url,
      voice_style: slot.voice_style.trim(),
      gemini_voice: slot.gemini_voice,
      vo_provider: slot.vo_provider,
      dna_locked: true,
      voice_locked: true,
      voice_stability: slot.voice_stability ?? 0.6,
      voice_similarity: slot.voice_similarity ?? 0.78,
      voice_seed: slot.voice_seed,
      edge_voice: slot.edge_voice?.trim(),
      edge_rate: slot.edge_rate,
      edge_pitch: slot.edge_pitch,
      edge_volume: slot.edge_volume,
    });
  }

  const baseUpdated: StoryProject = {
    ...project,
    voices: nextVoices,
    characters: nextCharacters,
  };

  if (renamePairs.length > 0 && project.scenes.length > 0) {
    return replaceCharacterNameInProjectScript(baseUpdated, renamePairs).project;
  }

  return baseUpdated;
}
