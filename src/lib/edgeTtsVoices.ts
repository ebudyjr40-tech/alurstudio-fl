import type {
  CharacterMeta,
  EdgeTtsVoiceOption,
  NarratorVoiceConfig,
  SpeakerId,
  StoryLanguage,
} from '../types/project';

export const CURATED_EDGE_VOICES_BY_LANG: Record<
  StoryLanguage,
  EdgeTtsVoiceOption[]
> = {
  id: [
    {
      shortName: 'id-ID-ArdiNeural',
      friendlyName: 'Ardi (Indonesia · Pria)',
      gender: 'Male',
      locale: 'id-ID',
      language: 'id',
      curated: true,
      styleHint: 'Narator hangat, jelas & natural',
    },
    {
      shortName: 'id-ID-GadisNeural',
      friendlyName: 'Gadis (Indonesia · Wanita)',
      gender: 'Female',
      locale: 'id-ID',
      language: 'id',
      curated: true,
      styleHint: 'Ramah, lembut & ekspresif',
    },
    {
      shortName: 'ms-MY-OsmanNeural',
      friendlyName: 'Osman (Serumpun Melayu · Pria)',
      gender: 'Male',
      locale: 'ms-MY',
      language: 'ms',
      curated: true,
      styleHint: 'Alternatif suara pria dewasa',
    },
    {
      shortName: 'ms-MY-YasminNeural',
      friendlyName: 'Yasmin (Serumpun Melayu · Wanita)',
      gender: 'Female',
      locale: 'ms-MY',
      language: 'ms',
      curated: true,
      styleHint: 'Alternatif suara wanita lembut',
    },
  ],
  en: [
    {
      shortName: 'en-US-AndrewMultilingualNeural',
      friendlyName: 'Andrew Multilingual (US · Male)',
      gender: 'Male',
      locale: 'en-US',
      language: 'en',
      curated: true,
      styleHint: 'Warm, confident storyteller',
    },
    {
      shortName: 'en-US-AvaMultilingualNeural',
      friendlyName: 'Ava Multilingual (US · Female)',
      gender: 'Female',
      locale: 'en-US',
      language: 'en',
      curated: true,
      styleHint: 'Expressive, caring narrator',
    },
    {
      shortName: 'en-US-BrianMultilingualNeural',
      friendlyName: 'Brian Multilingual (US · Male)',
      gender: 'Male',
      locale: 'en-US',
      language: 'en',
      curated: true,
      styleHint: 'Deep, calm & steady',
    },
    {
      shortName: 'en-US-EmmaMultilingualNeural',
      friendlyName: 'Emma Multilingual (US · Female)',
      gender: 'Female',
      locale: 'en-US',
      language: 'en',
      curated: true,
      styleHint: 'Cheerful, clear everyday tone',
    },
    {
      shortName: 'en-US-GuyNeural',
      friendlyName: 'Guy (US · Male)',
      gender: 'Male',
      locale: 'en-US',
      language: 'en',
      curated: true,
      styleHint: 'Passionate conversational',
    },
    {
      shortName: 'en-US-AriaNeural',
      friendlyName: 'Aria (US · Female)',
      gender: 'Female',
      locale: 'en-US',
      language: 'en',
      curated: true,
      styleHint: 'Natural dialogue voice',
    },
    {
      shortName: 'en-GB-RyanNeural',
      friendlyName: 'Ryan (UK · Male)',
      gender: 'Male',
      locale: 'en-GB',
      language: 'en',
      curated: true,
      styleHint: 'British calm narrative',
    },
    {
      shortName: 'en-GB-SoniaNeural',
      friendlyName: 'Sonia (UK · Female)',
      gender: 'Female',
      locale: 'en-GB',
      language: 'en',
      curated: true,
      styleHint: 'British warm clear',
    },
  ],
  ru: [
    {
      shortName: 'ru-RU-DmitryNeural',
      friendlyName: 'Dmitry (Rusia · Pria)',
      gender: 'Male',
      locale: 'ru-RU',
      language: 'ru',
      curated: true,
      styleHint: 'Narator hangat & berwibawa',
    },
    {
      shortName: 'ru-RU-SvetlanaNeural',
      friendlyName: 'Svetlana (Rusia · Wanita)',
      gender: 'Female',
      locale: 'ru-RU',
      language: 'ru',
      curated: true,
      styleHint: 'Halus, jelas & ekspresif',
    },
  ],
  ar: [
    {
      shortName: 'ar-SA-HamedNeural',
      friendlyName: 'Hamed (Arab Saudi · Pria)',
      gender: 'Male',
      locale: 'ar-SA',
      language: 'ar',
      curated: true,
      styleHint: 'Fusha tenang & berwibawa',
    },
    {
      shortName: 'ar-SA-ZariyahNeural',
      friendlyName: 'Zariyah (Arab Saudi · Wanita)',
      gender: 'Female',
      locale: 'ar-SA',
      language: 'ar',
      curated: true,
      styleHint: 'Jelas, lembut & elegan',
    },
    {
      shortName: 'ar-EG-ShakirNeural',
      friendlyName: 'Shakir (Mesir · Pria)',
      gender: 'Male',
      locale: 'ar-EG',
      language: 'ar',
      curated: true,
      styleHint: 'Ekspresif & dramatis',
    },
    {
      shortName: 'ar-EG-SalmaNeural',
      friendlyName: 'Salma (Mesir · Wanita)',
      gender: 'Female',
      locale: 'ar-EG',
      language: 'ar',
      curated: true,
      styleHint: 'Hangat & dekat di telinga',
    },
  ],
  de: [
    {
      shortName: 'de-DE-ConradNeural',
      friendlyName: 'Conrad (Jerman · Pria)',
      gender: 'Male',
      locale: 'de-DE',
      language: 'de',
      curated: true,
      styleHint: 'Narator tenang & sinematik',
    },
    {
      shortName: 'de-DE-KatjaNeural',
      friendlyName: 'Katja (Jerman · Wanita)',
      gender: 'Female',
      locale: 'de-DE',
      language: 'de',
      curated: true,
      styleHint: 'Hangat & alami',
    },
    {
      shortName: 'de-DE-KillianNeural',
      friendlyName: 'Killian (Jerman · Pria)',
      gender: 'Male',
      locale: 'de-DE',
      language: 'de',
      curated: true,
      styleHint: 'Dialog santai & muda',
    },
    {
      shortName: 'de-DE-AmalaNeural',
      friendlyName: 'Amala (Jerman · Wanita)',
      gender: 'Female',
      locale: 'de-DE',
      language: 'de',
      curated: true,
      styleHint: 'Jelas & ekspresif',
    },
  ],
};

export interface EdgeSpeakerDefault {
  voice: string;
  pitch?: number;
  rate?: number;
}

const DEFAULT_EDGE_SPEAKERS: Record<
  StoryLanguage,
  Record<SpeakerId, EdgeSpeakerDefault>
> = {
  id: {
    narrator: { voice: 'id-ID-ArdiNeural', pitch: -1, rate: -2 },
    char_a: { voice: 'id-ID-ArdiNeural' },
    char_b: { voice: 'id-ID-GadisNeural' },
    char_c: { voice: 'id-ID-ArdiNeural', pitch: -5, rate: 0 },
    char_d: { voice: 'id-ID-GadisNeural', pitch: 4, rate: 2 },
    char_e: { voice: 'id-ID-ArdiNeural', pitch: 3, rate: 2 },
    char_f: { voice: 'id-ID-GadisNeural', pitch: -4, rate: -2 },
    char_g: { voice: 'id-ID-ArdiNeural', pitch: -8, rate: -4 },
    char_h: { voice: 'id-ID-GadisNeural', pitch: 7, rate: 3 },
  },
  en: {
    narrator: { voice: 'en-US-BrianMultilingualNeural', pitch: -1, rate: -2 },
    char_a: { voice: 'en-US-AndrewMultilingualNeural' },
    char_b: { voice: 'en-US-AvaMultilingualNeural' },
    char_c: { voice: 'en-US-GuyNeural' },
    char_d: { voice: 'en-US-EmmaMultilingualNeural' },
    char_e: { voice: 'en-GB-RyanNeural' },
    char_f: { voice: 'en-GB-SoniaNeural' },
    char_g: { voice: 'en-US-ChristopherNeural' },
    char_h: { voice: 'en-US-JennyNeural' },
  },
  ru: {
    narrator: { voice: 'ru-RU-DmitryNeural', pitch: -2, rate: -2 },
    char_a: { voice: 'ru-RU-DmitryNeural' },
    char_b: { voice: 'ru-RU-SvetlanaNeural' },
    char_c: { voice: 'ru-RU-DmitryNeural', pitch: -6, rate: 0 },
    char_d: { voice: 'ru-RU-SvetlanaNeural', pitch: 4, rate: 2 },
    char_e: { voice: 'ru-RU-DmitryNeural', pitch: 4, rate: 2 },
    char_f: { voice: 'ru-RU-SvetlanaNeural', pitch: -4, rate: -2 },
    char_g: { voice: 'ru-RU-DmitryNeural', pitch: -9, rate: -4 },
    char_h: { voice: 'ru-RU-SvetlanaNeural', pitch: 7, rate: 3 },
  },
  ar: {
    narrator: { voice: 'ar-SA-HamedNeural', pitch: -1, rate: -2 },
    char_a: { voice: 'ar-SA-HamedNeural' },
    char_b: { voice: 'ar-SA-ZariyahNeural' },
    char_c: { voice: 'ar-EG-ShakirNeural' },
    char_d: { voice: 'ar-EG-SalmaNeural' },
    char_e: { voice: 'ar-SA-HamedNeural', pitch: 3, rate: 2 },
    char_f: { voice: 'ar-SA-ZariyahNeural', pitch: -3, rate: -2 },
    char_g: { voice: 'ar-EG-ShakirNeural', pitch: -5, rate: -3 },
    char_h: { voice: 'ar-EG-SalmaNeural', pitch: 5, rate: 2 },
  },
  de: {
    narrator: { voice: 'de-DE-ConradNeural', pitch: -1, rate: -2 },
    char_a: { voice: 'de-DE-ConradNeural' },
    char_b: { voice: 'de-DE-KatjaNeural' },
    char_c: { voice: 'de-DE-KillianNeural' },
    char_d: { voice: 'de-DE-AmalaNeural' },
    char_e: { voice: 'de-DE-ConradNeural', pitch: 3, rate: 2 },
    char_f: { voice: 'de-DE-KatjaNeural', pitch: -4, rate: -2 },
    char_g: { voice: 'de-DE-KillianNeural', pitch: -6, rate: -3 },
    char_h: { voice: 'de-DE-AmalaNeural', pitch: 5, rate: 3 },
  },
};

export const EDGE_PROSODY_PRESETS = [
  {
    id: 'calm_story',
    label: 'Narasi Tenang',
    desc: 'Pelan & menyentuh untuk cerita reflektif',
    rate: -10,
    pitch: -2,
    volume: 0,
  },
  {
    id: 'natural_story',
    label: 'Storytelling Alami',
    desc: 'Rekomendasi — luwes, tidak kaku & pas didengar',
    rate: -2,
    pitch: 0,
    volume: 0,
  },
  {
    id: 'warm_dialogue',
    label: 'Dialog Santai',
    desc: 'Ritme obrolan sehari-hari yang hidup',
    rate: 2,
    pitch: 1,
    volume: 4,
  },
  {
    id: 'deep_dramatic',
    label: 'Dramatis Berat',
    desc: 'Lebih berwibawa untuk adegan tegang',
    rate: -8,
    pitch: -6,
    volume: 8,
  },
] as const;

export function getDefaultEdgeProfileForSpeaker(
  language: StoryLanguage,
  speaker: SpeakerId,
): EdgeSpeakerDefault {
  const langMap = DEFAULT_EDGE_SPEAKERS[language] || DEFAULT_EDGE_SPEAKERS.id;
  return langMap[speaker] || langMap.narrator || langMap.char_a;
}

export function doesEdgeVoiceMatchLanguage(
  voiceName: string | undefined,
  language: StoryLanguage,
): boolean {
  const clean = (voiceName || '').trim().toLowerCase();
  if (!clean) return false;
  const prefix = `${language.toLowerCase()}-`;
  return clean.startsWith(prefix);
}

export function syncCharactersEdgeVoicesForLanguage(
  characters: CharacterMeta[],
  language: StoryLanguage,
  options?: { forceLocaleMatch?: boolean },
): { characters: CharacterMeta[]; updatedCount: number } {
  const forceLocaleMatch = Boolean(options?.forceLocaleMatch);
  let updatedCount = 0;
  const nextCharacters = characters.map((char) => {
    const matchesLocale = doesEdgeVoiceMatchLanguage(char.edge_voice, language);
    if (char.voice_locked && (!forceLocaleMatch || matchesLocale)) {
      return char;
    }
    if (matchesLocale && char.edge_voice) {
      return char;
    }
    const def = getDefaultEdgeProfileForSpeaker(language, char.id);
    updatedCount += 1;
    return {
      ...char,
      edge_voice: def.voice,
      edge_pitch: def.pitch,
      edge_rate: def.rate,
    };
  });
  return { characters: nextCharacters, updatedCount };
}

export function syncNarratorEdgeVoiceForLanguage(
  narratorVoice: NarratorVoiceConfig | undefined,
  language: StoryLanguage,
  options?: { forceLocaleMatch?: boolean },
): { narratorVoice: NarratorVoiceConfig; updated: boolean } {
  const forceLocaleMatch = Boolean(options?.forceLocaleMatch);
  const base: NarratorVoiceConfig = narratorVoice || {
    name: 'Narator (Pencerita)',
    voice_style: 'Narator hangat, berwibawa, tenang & jelas di luar tokoh',
    gemini_voice: 'Charon',
  };
  const matchesLocale = doesEdgeVoiceMatchLanguage(base.edge_voice, language);
  if (base.voice_locked && (!forceLocaleMatch || matchesLocale)) {
    return { narratorVoice: base, updated: false };
  }
  if (matchesLocale && base.edge_voice) {
    return { narratorVoice: base, updated: false };
  }
  const def = getDefaultEdgeProfileForSpeaker(language, 'narrator');
  return {
    narratorVoice: {
      ...base,
      edge_voice: def.voice,
      edge_pitch: def.pitch,
      edge_rate: def.rate,
    },
    updated: true,
  };
}

export function clampEdgeRate(val: unknown, fallback = -8): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(-50, Math.min(100, Math.round(num)));
}

export function clampEdgePitch(val: unknown, fallback = 0): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(-50, Math.min(50, Math.round(num)));
}

export function clampEdgeVolume(val: unknown, fallback = 0): number {
  const num = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
  return Math.max(-50, Math.min(50, Math.round(num)));
}

export function formatEdgeRate(val: number): string {
  const n = clampEdgeRate(val, 0);
  return `${n >= 0 ? '+' : ''}${n}%`;
}

export function formatEdgePitch(val: number): string {
  const n = clampEdgePitch(val, 0);
  return `${n >= 0 ? '+' : ''}${n}Hz`;
}

export function formatEdgeVolume(val: number): string {
  const n = clampEdgeVolume(val, 0);
  return `${n >= 0 ? '+' : ''}${n}%`;
}

export function getEdgeSampleSentence(language: StoryLanguage, name: string): string {
  const cleanName = name.trim() || 'Narator';
  switch (language) {
    case 'en':
      return `Hello, this is ${cleanName}. Let's listen closely to how this story unfolds.`;
    case 'ru':
      return `Привет, это ${cleanName}. Послушай, как начинается эта история.`;
    case 'ar':
      return `مرحباً، معكم ${cleanName}. استمعوا جيداً إلى تفاصيل هذه القصة.`;
    case 'de':
      return `Hallo, hier spricht ${cleanName}. Hör gut zu, wie diese Geschichte weitergeht.`;
    case 'id':
    default:
      return `Halo, ini suara ${cleanName}. Dengarkan baik-baik bagaimana kisah ini dimulai.`;
  }
}
