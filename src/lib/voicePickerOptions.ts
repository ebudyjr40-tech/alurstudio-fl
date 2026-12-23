import type {
  EdgeTtsVoiceOption,
  ElevenLabsVoiceOption,
  StoryLanguage,
} from '../types/project';
import { CURATED_EDGE_VOICES_BY_LANG } from './edgeTtsVoices';
import {
  buildGenderSearchAliases,
  buildLocaleSearchAliases,
  type VoicePickerFilterTab,
  type VoicePickerGroup,
  type VoicePickerItem,
} from '../components/SearchableVoicePicker';

export function buildEdgeVoicePickerData(params: {
  activeLanguage: StoryLanguage;
  activeLangLabel: string;
  edgeVoices: EdgeTtsVoiceOption[];
  currentVoice?: string;
}): {
  groups: VoicePickerGroup[];
  filterTabs: VoicePickerFilterTab[];
} {
  const { activeLanguage, activeLangLabel, edgeVoices, currentVoice } = params;
  const curatedLangVoices = CURATED_EDGE_VOICES_BY_LANG[activeLanguage] || [];
  const curatedNamesSet = new Set(curatedLangVoices.map((v) => v.shortName));

  const liveSameLangVoices = edgeVoices.filter(
    (v) => v.language === activeLanguage && !curatedNamesSet.has(v.shortName),
  );
  const liveOtherLangVoices = edgeVoices.filter(
    (v) => v.language !== activeLanguage && !curatedNamesSet.has(v.shortName),
  );

  const toItem = (
    v: EdgeTtsVoiceOption,
    opts?: { curated?: boolean; includeLocalePrefix?: boolean; isSameLang?: boolean },
  ): VoicePickerItem => {
    const label = opts?.curated
      ? `★ ${v.friendlyName}`
      : opts?.includeLocalePrefix
        ? `[${v.locale}] ${v.friendlyName}`
        : v.friendlyName;
    const genderLabel =
      v.gender?.toLowerCase() === 'male'
        ? 'Pria'
        : v.gender?.toLowerCase() === 'female'
          ? 'Wanita'
          : v.gender || '';
    const sublabel = v.styleHint || (genderLabel ? `${genderLabel} · ${v.locale}` : v.locale);
    const searchText = [
      label,
      v.friendlyName,
      v.shortName,
      v.styleHint || '',
      v.locale,
      v.language,
      ...(v.personalities || []),
      buildGenderSearchAliases(v.gender),
      buildLocaleSearchAliases(v.locale),
      opts?.isSameLang ? 'aktif bahasa ini' : '',
    ]
      .join(' ')
      .toLowerCase();

    return {
      id: v.shortName,
      label,
      sublabel,
      code: v.shortName,
      gender: v.gender,
      badgeText: opts?.curated ? 'Rekomendasi' : undefined,
      badgeTone: opts?.curated ? 'emerald' : 'slate',
      searchText,
    };
  };

  const groups: VoicePickerGroup[] = [];

  if (
    currentVoice &&
    !curatedNamesSet.has(currentVoice) &&
    !edgeVoices.some((v) => v.shortName === currentVoice)
  ) {
    groups.push({
      id: 'custom_current',
      label: 'Suara Terpasang Saat Ini',
      items: [
        {
          id: currentVoice,
          label: currentVoice,
          sublabel: 'Kustom / Terpasang',
          code: currentVoice,
          searchText: currentVoice.toLowerCase(),
        },
      ],
    });
  }

  if (curatedLangVoices.length > 0) {
    groups.push({
      id: 'curated',
      label: `Rekomendasi Bahasa ${activeLangLabel}`,
      items: curatedLangVoices.map((v) =>
        toItem(v, { curated: true, isSameLang: true }),
      ),
    });
  }

  if (liveSameLangVoices.length > 0) {
    groups.push({
      id: 'same_lang',
      label: `Semua Suara Bahasa ${activeLangLabel}`,
      items: liveSameLangVoices.map((v) => toItem(v, { isSameLang: true })),
    });
  }

  if (liveOtherLangVoices.length > 0) {
    groups.push({
      id: 'other_lang',
      label: 'Bahasa Lain / Multilingual',
      items: liveOtherLangVoices.map((v) =>
        toItem(v, { includeLocalePrefix: true, isSameLang: false }),
      ),
    });
  }

  const sameLangIdSet = new Set([
    ...curatedLangVoices.map((v) => v.shortName),
    ...liveSameLangVoices.map((v) => v.shortName),
  ]);

  const filterTabs: VoicePickerFilterTab[] = [
    {
      id: 'active_lang',
      label: `Bahasa ${activeLangLabel}`,
      predicate: (item) => sameLangIdSet.has(item.id),
    },
    {
      id: 'male',
      label: 'Pria',
      predicate: (item) => (item.gender || '').toLowerCase() === 'male',
    },
    {
      id: 'female',
      label: 'Wanita',
      predicate: (item) => (item.gender || '').toLowerCase() === 'female',
    },
  ];

  return { groups, filterTabs };
}

export const ELEVENLABS_DEFAULT_PREMADE_VOICES: ElevenLabsVoiceOption[] = [
  {
    voice_id: 'onwK4e9ZLuTAKqWW03F9',
    name: 'Daniel',
    category: 'premade',
    gender: 'male',
    accent: 'British',
    description: 'Authoritative, warm storyteller narrator',
    freeTierSafe: true,
  },
  {
    voice_id: 'JBFqnCBsd6RMkjVDRZzb',
    name: 'George',
    category: 'premade',
    gender: 'male',
    accent: 'British',
    description: 'Warm, deep & calm male character',
    freeTierSafe: true,
  },
  {
    voice_id: 'EXAVITQu4vr4xnSDxMaL',
    name: 'Sarah',
    category: 'premade',
    gender: 'female',
    accent: 'American',
    description: 'Soft, expressive young adult woman',
    freeTierSafe: true,
  },
  {
    voice_id: 'nPczCjzI2devNBz1zQrb',
    name: 'Brian',
    category: 'premade',
    gender: 'male',
    accent: 'American',
    description: 'Deep, calm & authoritative male',
    freeTierSafe: true,
  },
  {
    voice_id: 'pFZP5JQG7iQjIQuC4Bku',
    name: 'Lily',
    category: 'premade',
    gender: 'female',
    accent: 'British',
    description: 'Warm, gentle female voice',
    freeTierSafe: true,
  },
];

export function buildElevenLabsVoicePickerData(params: {
  elVoices: ElevenLabsVoiceOption[];
  currentVoiceId?: string;
}): {
  groups: VoicePickerGroup[];
  filterTabs: VoicePickerFilterTab[];
} {
  const { elVoices, currentVoiceId } = params;
  const sourceVoices =
    elVoices.length > 0 ? elVoices : ELEVENLABS_DEFAULT_PREMADE_VOICES;

  const freeVoices = sourceVoices.filter((v) => v.freeTierSafe);
  const otherVoices = sourceVoices.filter((v) => !v.freeTierSafe);
  const freeSet = new Set(freeVoices.map((v) => v.voice_id));

  const toItem = (v: ElevenLabsVoiceOption): VoicePickerItem => {
    const genderLabel =
      v.gender?.toLowerCase() === 'male'
        ? 'Pria'
        : v.gender?.toLowerCase() === 'female'
          ? 'Wanita'
          : v.gender || '';
    const sublabel = [genderLabel, v.accent, v.description]
      .filter(Boolean)
      .join(' · ');
    const searchText = [
      v.name,
      v.voice_id,
      v.category,
      v.accent || '',
      v.description || '',
      buildGenderSearchAliases(v.gender),
      v.freeTierSafe ? 'gratis free premade' : 'library kustom berbayar',
    ]
      .join(' ')
      .toLowerCase();

    return {
      id: v.voice_id,
      label: v.freeTierSafe ? `[Gratis] ${v.name}` : `[${v.category}] ${v.name}`,
      sublabel: sublabel || undefined,
      code: v.voice_id,
      gender: v.gender,
      badgeText: v.freeTierSafe ? 'Gratis (Premade)' : v.category,
      badgeTone: v.freeTierSafe ? 'emerald' : 'amber',
      searchText,
    };
  };

  const groups: VoicePickerGroup[] = [];

  if (
    currentVoiceId &&
    currentVoiceId.trim() &&
    !sourceVoices.some((v) => v.voice_id === currentVoiceId.trim())
  ) {
    const trimmed = currentVoiceId.trim();
    groups.push({
      id: 'custom_id',
      label: 'Voice ID Terpasang',
      items: [
        {
          id: trimmed,
          label: trimmed,
          sublabel: 'Voice ID kustom',
          code: trimmed,
          searchText: trimmed.toLowerCase(),
        },
      ],
    });
  }

  if (freeVoices.length > 0) {
    groups.push({
      id: 'free_premade',
      label:
        elVoices.length > 0
          ? 'Suara Gratis (Premade — Aman Free Tier)'
          : 'Suara Gratis Bawaan (Premade — Klik Muat Ulang untuk Sinkron Akun)',
      items: freeVoices.map(toItem),
    });
  }

  if (otherVoices.length > 0) {
    groups.push({
      id: 'library_custom',
      label: 'Suara Library / Kustom Akun',
      items: otherVoices.map(toItem),
    });
  }

  const filterTabs: VoicePickerFilterTab[] = [
    {
      id: 'free',
      label: 'Gratis (Premade)',
      predicate: (item) => freeSet.has(item.id),
    },
    {
      id: 'male',
      label: 'Pria',
      predicate: (item) => (item.gender || '').toLowerCase() === 'male',
    },
    {
      id: 'female',
      label: 'Wanita',
      predicate: (item) => (item.gender || '').toLowerCase() === 'female',
    },
  ];

  return { groups, filterTabs };
}
