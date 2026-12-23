import type {
  ConcreteDirectorThemeId,
  DirectorThemeId,
  DirectorTransitionId,
  KineticCardStyleId,
  MicroSfxId,
  SubtitleFontPresetId,
  VideoBgmConfig,
  VideoDirectorSettings,
  VideoSubtitleStyle,
} from '../types/project';

export interface DirectorThemeMeta {
  id: ConcreteDirectorThemeId;
  label: string;
  accentHex: string;
  secondaryHex: string;
  badgeText: string;
  filmGradeDesc: string;
}

export const DIRECTOR_THEMES: Record<ConcreteDirectorThemeId, DirectorThemeMeta> = {
  science: {
    id: 'science',
    label: 'Sains / Edukasi',
    accentHex: '#38BDF8',
    secondaryHex: '#0EA5E9',
    badgeText: 'Tema Sains / Edukasi',
    filmGradeDesc: 'Jernih, kontras bersih, aksen biru cyan',
  },
  cinematic: {
    id: 'cinematic',
    label: 'Sinematik Drama',
    accentHex: '#F59E0B',
    secondaryHex: '#EA580C',
    badgeText: 'Tema Sinematik Drama',
    filmGradeDesc: 'Hangat filmis, bayangan dalam, vignette halus',
  },
  comedy: {
    id: 'comedy',
    label: 'Komedi & Seru',
    accentHex: '#FACC15',
    secondaryHex: '#22C55E',
    badgeText: 'Tema Komedi & Seru',
    filmGradeDesc: 'Cerah, warna hidup, tempo cepat',
  },
  mystery: {
    id: 'mystery',
    label: 'Misteri & Thriller',
    accentHex: '#EF4444',
    secondaryHex: '#A855F7',
    badgeText: 'Tema Misteri & Thriller',
    filmGradeDesc: 'Kontras tajam, nuansa dingin, vignette gelap',
  },
  documentary: {
    id: 'documentary',
    label: 'Dokumenter & Fakta',
    accentHex: '#10B981',
    secondaryHex: '#14B8A6',
    badgeText: 'Tema Dokumenter & Fakta',
    filmGradeDesc: 'Editorial natural, bersih, aksen hijau zamrud',
  },
};

export const DIRECTOR_THEME_OPTIONS: Array<{ value: DirectorThemeId; label: string }> = [
  { value: 'auto', label: 'Otomatis (AI pilih)' },
  { value: 'science', label: 'Sains / Edukasi (Cyan)' },
  { value: 'cinematic', label: 'Sinematik Drama (Amber)' },
  { value: 'comedy', label: 'Komedi & Seru (Kuning)' },
  { value: 'mystery', label: 'Misteri & Thriller (Merah)' },
  { value: 'documentary', label: 'Dokumenter & Fakta (Zamrud)' },
];

export const DIRECTOR_TRANSITION_LABELS: Record<DirectorTransitionId, string> = {
  fade: 'pudar',
  fadewhite: 'cahaya',
  wiperight: 'sapu',
  wipeleft: 'geser',
  slideleft: 'luncur',
  smoothleft: 'halus',
  circleopen: 'zoom',
  dissolve: 'lebur',
};

export const MICRO_SFX_LABELS: Record<MicroSfxId, string> = {
  whoosh: 'whoosh',
  pop: 'pop',
  sub_drop: 'sub drop',
  tap_soft: 'tap soft',
  air_soft: 'air soft',
  metal_clang: 'metal clang',
  soft_sweep: 'soft sweep',
  thud: 'thud',
  swish: 'swish',
  braam: 'braam',
  ding: 'ding',
  sparkle: 'sparkle',
  glitch: 'glitch',
};

export const KINETIC_CARD_STYLES: Array<{ id: KineticCardStyleId; label: string }> = [
  { id: 'glow_bar', label: 'Glow & Garis Aksen' },
  { id: 'impact_box', label: 'Kotak Penekanan' },
  { id: 'neon_split', label: 'Neon Split' },
  { id: 'editorial', label: 'Editorial Bersih' },
  { id: 'stamp_flash', label: 'Stempel Miring' },
  { id: 'minimal_underline', label: 'Minimal Garis Bawah' },
  { id: 'cyber_frame', label: 'Bingkai Sains' },
  { id: 'warm_cinema', label: 'Sinema Hangat' },
  { id: 'science_grid', label: 'Label Sains' },
  { id: 'comic_punch', label: 'Pop Komik' },
  { id: 'bold_banner', label: 'Banner Tebal' },
  { id: 'typewriter_tag', label: 'Mesin Tik' },
  { id: 'dramatic_fade', label: 'Dramatis Gelap' },
  { id: 'clean_center', label: 'Tengah Minimalis' },
];

export interface SubtitleFontPresetMeta {
  id: SubtitleFontPresetId;
  label: string;
  previewFontFamily: string;
  previewWeight: number;
  previewItalic?: boolean;
  previewLetterSpacing?: string;
  assFontName: string;
  assBold: boolean;
  assItalic: boolean;
  assSpacing: number;
}

export const SUBTITLE_FONT_PRESETS: SubtitleFontPresetMeta[] = [
  {
    id: 'poppins',
    label: 'Poppins',
    previewFontFamily: 'ui-sans-serif, system-ui, -apple-system, sans-serif',
    previewWeight: 800,
    assFontName: 'Noto Sans',
    assBold: true,
    assItalic: false,
    assSpacing: 0,
  },
  {
    id: 'montserrat',
    label: 'Montserrat',
    previewFontFamily: 'ui-sans-serif, system-ui, sans-serif',
    previewWeight: 900,
    previewLetterSpacing: '0.02em',
    assFontName: 'Noto Sans Display',
    assBold: true,
    assItalic: false,
    assSpacing: 1,
  },
  {
    id: 'impact',
    label: 'Impact',
    previewFontFamily: 'Impact, Haettenschweiler, "Arial Narrow Bold", sans-serif',
    previewWeight: 900,
    previewLetterSpacing: '0.03em',
    assFontName: 'Liberation Sans Narrow',
    assBold: true,
    assItalic: false,
    assSpacing: 1,
  },
  {
    id: 'anton',
    label: 'Anton',
    previewFontFamily: '"Arial Narrow", Impact, sans-serif',
    previewWeight: 900,
    previewLetterSpacing: '0.04em',
    assFontName: 'Liberation Sans Narrow',
    assBold: true,
    assItalic: false,
    assSpacing: 2,
  },
  {
    id: 'bebas',
    label: 'BEBAS NEUE',
    previewFontFamily: '"Arial Narrow", sans-serif',
    previewWeight: 800,
    previewLetterSpacing: '0.08em',
    assFontName: 'Liberation Sans Narrow',
    assBold: true,
    assItalic: false,
    assSpacing: 3,
  },
  {
    id: 'oswald',
    label: 'Oswald',
    previewFontFamily: '"Arial Narrow", system-ui, sans-serif',
    previewWeight: 700,
    previewLetterSpacing: '0.03em',
    assFontName: 'Liberation Sans Narrow',
    assBold: true,
    assItalic: false,
    assSpacing: 1,
  },
  {
    id: 'archivo_black',
    label: 'Archivo Black',
    previewFontFamily: '"Arial Black", ui-sans-serif, sans-serif',
    previewWeight: 900,
    assFontName: 'DejaVu Sans',
    assBold: true,
    assItalic: false,
    assSpacing: 0,
  },
  {
    id: 'russo_one',
    label: 'Russo One',
    previewFontFamily: '"Arial Black", system-ui, sans-serif',
    previewWeight: 900,
    previewLetterSpacing: '0.03em',
    assFontName: 'Liberation Sans',
    assBold: true,
    assItalic: false,
    assSpacing: 2,
  },
  {
    id: 'plus_jakarta',
    label: 'Plus Jakarta',
    previewFontFamily: 'ui-sans-serif, system-ui, sans-serif',
    previewWeight: 700,
    assFontName: 'Noto Sans',
    assBold: true,
    assItalic: false,
    assSpacing: 0,
  },
  {
    id: 'fredoka',
    label: 'Fredoka',
    previewFontFamily: 'ui-rounded, "Hiragino Maru Gothic ProN", system-ui, sans-serif',
    previewWeight: 800,
    assFontName: 'DejaVu Sans',
    assBold: true,
    assItalic: false,
    assSpacing: 1,
  },
  {
    id: 'playfair',
    label: 'Playfair',
    previewFontFamily: 'Georgia, "Times New Roman", serif',
    previewWeight: 800,
    assFontName: 'Noto Serif Display',
    assBold: true,
    assItalic: false,
    assSpacing: 0,
  },
  {
    id: 'merriweather',
    label: 'Merriweather',
    previewFontFamily: 'Georgia, Cambria, serif',
    previewWeight: 700,
    assFontName: 'Noto Serif',
    assBold: true,
    assItalic: false,
    assSpacing: 0,
  },
  {
    id: 'typewriter',
    label: 'Mesin Tik',
    previewFontFamily: 'ui-monospace, "Courier New", monospace',
    previewWeight: 700,
    assFontName: 'JetBrains Mono',
    assBold: true,
    assItalic: false,
    assSpacing: 0,
  },
  {
    id: 'orbitron',
    label: 'Orbitron',
    previewFontFamily: 'ui-monospace, SFMono-Regular, monospace',
    previewWeight: 800,
    previewLetterSpacing: '0.08em',
    assFontName: 'DejaVu Sans Mono',
    assBold: true,
    assItalic: false,
    assSpacing: 3,
  },
  {
    id: 'pixel',
    label: 'Pixel',
    previewFontFamily: 'ui-monospace, monospace',
    previewWeight: 900,
    previewLetterSpacing: '0.12em',
    assFontName: 'Liberation Mono',
    assBold: true,
    assItalic: false,
    assSpacing: 4,
  },
];

export const DEFAULT_VIDEO_DIRECTOR_SETTINGS: VideoDirectorSettings = {
  enabled: true,
  intensity: 'normal',
  theme: 'auto',
  resolved_theme: 'science',
  effect_volume: 'normal',
  enable_micro_sfx: true,
  enable_transitions_motion: true,
  enable_film_grade: true,
  enable_title_cards: true,
  enable_progress_bar: true,
  enable_screen_elements: true,
  enable_follow_cta: true,
  follow_cta_question: 'SUDAH PAHAM CERITANYA?',
  follow_cta_button: '+ FOLLOW',
  enable_hook_cover: true,
  hook_cover_title: '',
  hook_cover_subtitle: '',
  enable_loudnorm_tiktok: true,
  plan_items: [],
};

export const DEFAULT_VIDEO_BGM_CONFIG: VideoBgmConfig = {
  prompt: '',
  volume: 15,
  auto_ducking: true,
};

export const DEFAULT_VIDEO_SUBTITLE_STYLE: VideoSubtitleStyle = {
  enabled: true,
  size_percent: 70,
  outline_percent: 20,
  text_color: '#FFFFFF',
  active_word_color: '#38BDF8',
  follow_theme_color: true,
  outline_color: '#000000',
  words_per_view: 3,
  font_preset: 'poppins',
  uppercase: false,
  dark_background: false,
  pop_animation: true,
  position_x: 50,
  position_y: 86,
};

export function resolveEffectiveTheme(
  director?: Partial<VideoDirectorSettings>,
  deliveryStyle?: string,
): ConcreteDirectorThemeId {
  if (director?.theme && director.theme !== 'auto') {
    return director.theme;
  }
  if (director?.resolved_theme) {
    return director.resolved_theme;
  }
  if (deliveryStyle === 'education') {
    return 'science';
  }
  return 'cinematic';
}

export function getSubtitleFontMeta(presetId?: SubtitleFontPresetId): SubtitleFontPresetMeta {
  return (
    SUBTITLE_FONT_PRESETS.find((f) => f.id === presetId) || SUBTITLE_FONT_PRESETS[0]
  );
}
