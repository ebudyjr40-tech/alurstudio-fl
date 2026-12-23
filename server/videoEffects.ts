import fs from 'fs';
import path from 'path';
import type {
  ConcreteDirectorThemeId,
  DirectorScreenElement,
  DirectorTitleCard,
  DirectorTransitionId,
  KineticCardStyleId,
  MicroSfxId,
  SubtitleFontPresetId,
  VideoDirectorSettings,
  VideoSubtitleStyle,
} from '../src/types/project';

export const VALID_DIRECTOR_TRANSITIONS = new Set<DirectorTransitionId>([
  'fade',
  'fadewhite',
  'wiperight',
  'wipeleft',
  'slideleft',
  'smoothleft',
  'circleopen',
  'dissolve',
]);

export const VALID_MICRO_SFX_IDS = new Set<MicroSfxId>([
  'whoosh',
  'pop',
  'sub_drop',
  'tap_soft',
  'air_soft',
  'metal_clang',
  'soft_sweep',
  'thud',
  'swish',
  'braam',
  'ding',
  'sparkle',
  'glitch',
]);

export const VALID_KINETIC_STYLES = new Set<KineticCardStyleId>([
  'glow_bar',
  'impact_box',
  'neon_split',
  'editorial',
  'stamp_flash',
  'minimal_underline',
  'cyber_frame',
  'warm_cinema',
  'science_grid',
  'comic_punch',
  'bold_banner',
  'typewriter_tag',
  'dramatic_fade',
  'clean_center',
]);

const THEME_ACCENT_HEX: Record<ConcreteDirectorThemeId, string> = {
  science: '#38BDF8',
  cinematic: '#F59E0B',
  comedy: '#FACC15',
  mystery: '#EF4444',
  documentary: '#10B981',
};

const FONT_PRESET_MAP: Record<
  SubtitleFontPresetId,
  { assFontName: string; bold: boolean; italic: boolean; spacing: number }
> = {
  poppins: { assFontName: 'Noto Sans', bold: true, italic: false, spacing: 0 },
  montserrat: { assFontName: 'Noto Sans Display', bold: true, italic: false, spacing: 1 },
  impact: { assFontName: 'Liberation Sans Narrow', bold: true, italic: false, spacing: 1 },
  anton: { assFontName: 'Liberation Sans Narrow', bold: true, italic: false, spacing: 2 },
  bebas: { assFontName: 'Liberation Sans Narrow', bold: true, italic: false, spacing: 3 },
  oswald: { assFontName: 'Liberation Sans Narrow', bold: true, italic: false, spacing: 1 },
  archivo_black: { assFontName: 'DejaVu Sans', bold: true, italic: false, spacing: 0 },
  russo_one: { assFontName: 'Liberation Sans', bold: true, italic: false, spacing: 2 },
  plus_jakarta: { assFontName: 'Noto Sans', bold: true, italic: false, spacing: 0 },
  fredoka: { assFontName: 'DejaVu Sans', bold: true, italic: false, spacing: 1 },
  playfair: { assFontName: 'Noto Serif Display', bold: true, italic: false, spacing: 0 },
  merriweather: { assFontName: 'Noto Serif', bold: true, italic: false, spacing: 0 },
  typewriter: { assFontName: 'JetBrains Mono', bold: true, italic: false, spacing: 0 },
  orbitron: { assFontName: 'DejaVu Sans Mono', bold: true, italic: false, spacing: 3 },
  pixel: { assFontName: 'Liberation Mono', bold: true, italic: false, spacing: 4 },
};

export function resolveConcreteTheme(
  director?: Partial<VideoDirectorSettings>,
  deliveryStyle?: string,
): ConcreteDirectorThemeId {
  const raw = director?.theme;
  if (
    raw === 'science' ||
    raw === 'cinematic' ||
    raw === 'comedy' ||
    raw === 'mystery' ||
    raw === 'documentary'
  ) {
    return raw;
  }
  const resolved = director?.resolved_theme;
  if (
    resolved === 'science' ||
    resolved === 'cinematic' ||
    resolved === 'comedy' ||
    resolved === 'mystery' ||
    resolved === 'documentary'
  ) {
    return resolved;
  }
  return deliveryStyle === 'education' ? 'science' : 'cinematic';
}

export function getThemeAccentHex(theme: ConcreteDirectorThemeId): string {
  return THEME_ACCENT_HEX[theme] || '#38BDF8';
}

export function normalizeTransitionId(raw: unknown): DirectorTransitionId {
  const s = String(raw || '').trim() as DirectorTransitionId;
  return VALID_DIRECTOR_TRANSITIONS.has(s) ? s : 'fade';
}

export function normalizeMicroSfxList(raw: unknown): MicroSfxId[] {
  if (!Array.isArray(raw)) return [];
  const out: MicroSfxId[] = [];
  for (const item of raw) {
    const id = String(item || '').trim() as MicroSfxId;
    if (VALID_MICRO_SFX_IDS.has(id) && !out.includes(id)) {
      out.push(id);
    }
  }
  return out.slice(0, 3);
}

export function normalizeKineticStyle(raw: unknown): KineticCardStyleId {
  const s = String(raw || '').trim() as KineticCardStyleId;
  return VALID_KINETIC_STYLES.has(s) ? s : 'glow_bar';
}

export function hexToAssColor(hex: string, alphaHex = '00'): string {
  const clean = String(hex || '#FFFFFF')
    .trim()
    .replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, 'F').slice(0, 6);
  const r = full.slice(0, 2).toUpperCase();
  const g = full.slice(2, 4).toUpperCase();
  const b = full.slice(4, 6).toUpperCase();
  const a = alphaHex.padStart(2, '0').slice(0, 2).toUpperCase();
  return `&H${a}${b}${g}${r}`;
}

export function hexToFfmpegColor(hex: string): string {
  const clean = String(hex || '#38BDF8')
    .trim()
    .replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.padEnd(6, 'F').slice(0, 6);
  return `0x${full.toUpperCase()}`;
}

export function formatAssTime(sec: number): string {
  const clamped = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalCs = Math.round(clamped * 100);
  const cs = totalCs % 100;
  const totalS = Math.floor(totalCs / 100);
  const s = totalS % 60;
  const totalM = Math.floor(totalS / 60);
  const m = totalM % 60;
  const h = Math.floor(totalM / 60);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

export function escapeAssText(txt: string): string {
  return String(txt || '')
    .replace(/\r\n/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/\{/g, '\\{')
    .replace(/\}/g, '\\}')
    .replace(/\n/g, '\\N');
}

export function buildFilmGradeFilter(
  theme: ConcreteDirectorThemeId,
  intensity: 'subtle' | 'normal' | 'dynamic' = 'normal',
): string {
  const mult = intensity === 'subtle' ? 0.55 : intensity === 'dynamic' ? 1.2 : 0.9;
  const clamp = (v: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, v)).toFixed(3);
  switch (theme) {
    case 'science':
      return `eq=contrast=${clamp(1 + 0.05 * mult, 1, 1.15)}:saturation=${clamp(1 + 0.08 * mult, 1, 1.2)}:brightness=0.01,colorbalance=rs=-0.02:bs=${clamp(0.04 * mult, 0, 0.08)},vignette=angle=PI/5.2`;
    case 'comedy':
      return `eq=contrast=${clamp(1 + 0.05 * mult, 1, 1.15)}:saturation=${clamp(1 + 0.14 * mult, 1, 1.25)}:brightness=0.02,colorbalance=rs=${clamp(0.03 * mult, 0, 0.06)}:gs=${clamp(0.02 * mult, 0, 0.04)}`;
    case 'mystery':
      return `eq=contrast=${clamp(1 + 0.12 * mult, 1, 1.22)}:saturation=${clamp(1 - 0.12 * mult, 0.78, 1)}:brightness=-0.03,colorbalance=bs=${clamp(0.06 * mult, 0, 0.1)}:rs=-0.03,vignette=angle=PI/3.8`;
    case 'documentary':
      return `eq=contrast=${clamp(1 + 0.06 * mult, 1, 1.14)}:saturation=${clamp(1 - 0.03 * mult, 0.9, 1.05)},vignette=angle=PI/5.5`;
    case 'cinematic':
    default:
      return `eq=contrast=${clamp(1 + 0.08 * mult, 1, 1.16)}:saturation=${clamp(1 + 0.04 * mult, 0.95, 1.15)},colorbalance=rs=${clamp(0.03 * mult, 0, 0.07)}:bs=${clamp(-0.02 * mult, -0.05, 0)}:bh=${clamp(0.02 * mult, 0, 0.05)},vignette=angle=PI/4.6`;
  }
}

// ============================================================
// Procedural Studio Micro-SFX Synthesizer (44.1kHz Stereo WAV)
// ============================================================
function writeStereoWav(filePath: string, samplesL: Float32Array, samplesR: Float32Array, sampleRate = 44100): void {
  const numSamples = samplesL.length;
  const blockAlign = 4;
  const byteRate = sampleRate * blockAlign;
  const dataSize = numSamples * blockAlign;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // stereo
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(byteRate, 28);
  buf.writeUInt16LE(blockAlign, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-0.98, Math.min(0.98, samplesL[i]));
    const r = Math.max(-0.98, Math.min(0.98, samplesR[i]));
    buf.writeInt16LE(Math.round(l * 32767), offset);
    buf.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (1664525 * s + 1013904223) >>> 0;
    return (s / 0xffffffff) * 2 - 1;
  };
}

export function ensureMicroSfxWav(
  microDir: string,
  sfxId: MicroSfxId | 'room_tone',
): string {
  const target = path.resolve(microDir, `micro_${sfxId}.wav`);
  if (fs.existsSync(target) && fs.statSync(target).size > 256) {
    return target;
  }

  const sr = 44100;
  const durMap: Record<MicroSfxId | 'room_tone', number> = {
    whoosh: 0.45,
    pop: 0.16,
    sub_drop: 0.72,
    tap_soft: 0.12,
    air_soft: 0.42,
    metal_clang: 0.62,
    soft_sweep: 0.48,
    thud: 0.32,
    swish: 0.34,
    braam: 1.05,
    ding: 0.68,
    sparkle: 0.62,
    glitch: 0.28,
    room_tone: 3.0,
  };
  const dur = durMap[sfxId] ?? 0.4;
  const n = Math.floor(sr * dur);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const rng = createRng(
    sfxId.split('').reduce((acc, ch) => acc * 31 + ch.charCodeAt(0), 1337),
  );

  let lpL = 0;
  let lpR = 0;
  let phase = 0;

  for (let i = 0; i < n; i++) {
    const t = i / sr;
    const p = i / Math.max(1, n - 1);
    const whiteL = rng();
    const whiteR = rng();

    let sL = 0;
    let sR = 0;

    if (sfxId === 'whoosh' || sfxId === 'swish' || sfxId === 'soft_sweep' || sfxId === 'air_soft') {
      const env = Math.sin(Math.PI * p) ** 1.6;
      const cutoff =
        sfxId === 'air_soft'
          ? 0.04 + 0.08 * Math.sin(Math.PI * p)
          : sfxId === 'swish'
            ? 0.06 + 0.26 * Math.sin(Math.PI * p)
            : 0.03 + 0.18 * Math.sin(Math.PI * p);
      lpL += cutoff * (whiteL - lpL);
      lpR += cutoff * (whiteR - lpR);
      const toneFreq = sfxId === 'soft_sweep' ? 220 + 320 * p : 140 + 260 * Math.sin(Math.PI * p);
      phase += (2 * Math.PI * toneFreq) / sr;
      const tone = Math.sin(phase) * 0.14;
      const gain = sfxId === 'air_soft' ? 0.42 : 0.65;
      sL = (lpL * 0.9 + tone) * env * gain;
      sR = (lpR * 0.9 + tone) * env * gain;
    } else if (sfxId === 'pop' || sfxId === 'tap_soft') {
      const env = Math.exp(-t * (sfxId === 'pop' ? 32 : 45)) * Math.min(1, t / 0.004);
      const freq = sfxId === 'pop' ? 340 + 520 * Math.exp(-t * 40) : 260 + 220 * Math.exp(-t * 50);
      phase += (2 * Math.PI * freq) / sr;
      const sig = (Math.sin(phase) * 0.8 + Math.sin(phase * 2) * 0.2) * env * (sfxId === 'pop' ? 0.72 : 0.52);
      sL = sig;
      sR = sig;
    } else if (sfxId === 'sub_drop' || sfxId === 'thud') {
      const env = Math.exp(-t * (sfxId === 'sub_drop' ? 4.2 : 11.5)) * Math.min(1, t / 0.008);
      const freq =
        sfxId === 'sub_drop'
          ? 125 * Math.exp(-t * 2.8) + 36
          : 115 * Math.exp(-t * 14) + 42;
      phase += (2 * Math.PI * freq) / sr;
      const punch = Math.sin(phase) * 0.85 + Math.sin(phase * 2) * 0.15;
      lpL += 0.08 * (whiteL - lpL);
      const click = lpL * Math.exp(-t * 35) * 0.35;
      sL = (punch + click) * env * 0.8;
      sR = (punch + click) * env * 0.8;
    } else if (sfxId === 'braam') {
      const env = Math.min(1, t / 0.06) * Math.exp(-Math.max(0, t - 0.18) * 2.6);
      const f = 58 + 8 * Math.exp(-t * 3);
      const sig =
        (Math.sin(2 * Math.PI * f * t) * 0.55 +
          Math.sin(2 * Math.PI * f * 2 * t) * 0.32 +
          Math.sin(2 * Math.PI * f * 3 * t) * 0.18 +
          Math.sin(2 * Math.PI * f * 4 * t) * 0.1) *
        env *
        0.72;
      sL = Math.tanh(sig * 1.4) * 0.72;
      sR = Math.tanh(sig * 1.4) * 0.72;
    } else if (sfxId === 'metal_clang') {
      const env = Math.min(1, t / 0.003) * Math.exp(-t * 6.5);
      const sig =
        (Math.sin(2 * Math.PI * 612 * t) * 0.4 +
          Math.sin(2 * Math.PI * 1185 * t) * 0.32 +
          Math.sin(2 * Math.PI * 1940 * t) * 0.22 +
          Math.sin(2 * Math.PI * 2890 * t) * 0.15) *
        env *
        0.55;
      sL = sig;
      sR = sig * 0.96;
    } else if (sfxId === 'ding') {
      const env = Math.min(1, t / 0.005) * Math.exp(-t * 5.2);
      const sig =
        (Math.sin(2 * Math.PI * 1046.5 * t) * 0.65 +
          Math.sin(2 * Math.PI * 2093 * t) * 0.28 +
          Math.sin(2 * Math.PI * 3136 * t) * 0.12) *
        env *
        0.52;
      sL = sig;
      sR = sig;
    } else if (sfxId === 'sparkle') {
      const notes = [880, 1174.66, 1396.91, 1760];
      let sig = 0;
      for (let k = 0; k < notes.length; k++) {
        const dt = t - k * 0.065;
        if (dt >= 0) {
          sig +=
            Math.sin(2 * Math.PI * notes[k] * dt) *
            Math.min(1, dt / 0.006) *
            Math.exp(-dt * 8.5) *
            0.28;
        }
      }
      sL = sig;
      sR = sig;
    } else if (sfxId === 'glitch') {
      const gate = Math.floor(t * 48) % 2 === 0 ? 1 : 0.15;
      const env = Math.sin(Math.PI * p) * gate;
      const freq = 180 + (Math.floor(t * 60) % 5) * 290;
      const sq = Math.sin(2 * Math.PI * freq * t) >= 0 ? 1 : -1;
      sL = (sq * 0.35 + whiteL * 0.45) * env * 0.48;
      sR = (sq * 0.35 + whiteR * 0.45) * env * 0.48;
    } else {
      // room_tone: ultra-gentle warm pink-ish room floor
      lpL += 0.025 * (whiteL - lpL);
      lpR += 0.025 * (whiteR - lpR);
      const fade = Math.min(1, t / 0.25) * Math.min(1, (dur - t) / 0.25);
      sL = lpL * 0.055 * fade;
      sR = lpR * 0.055 * fade;
    }

    L[i] = sL;
    R[i] = sR;
  }

  writeStereoWav(target, L, R, sr);
  return target;
}

// ============================================================
// Karaoke Subtitles + Screen Elements + Kinetic Title Cards (.ASS)
// ============================================================
export interface SegmentAssLineTiming {
  start: number;
  end: number;
  text: string;
}

export interface SegmentShotTextCardWindow {
  start: number;
  end: number;
  headline: string;
  subtitle?: string;
  style: KineticCardStyleId;
}

export interface BuildSegmentAssOptions {
  outW: number;
  outH: number;
  isVertical: boolean;
  segDur: number;
  language: string;
  theme: ConcreteDirectorThemeId;
  badgeText?: string;
  watermarkText?: string;
  subtitleStyle?: Partial<VideoSubtitleStyle>;
  showSubtitles: boolean;
  lines: SegmentAssLineTiming[];
  screenElement?: DirectorScreenElement;
  titleCard?: DirectorTitleCard;
  shotTextCards?: SegmentShotTextCardWindow[];
  suppressBadgeOnElement?: boolean;
}

function splitWordsIntoChunks(words: string[], wordsPerView: number): string[][] {
  if (words.length === 0) return [];
  if (!wordsPerView || wordsPerView <= 0 || words.length <= wordsPerView) {
    return [words];
  }
  const chunks: string[][] = [];
  for (let i = 0; i < words.length; i += wordsPerView) {
    chunks.push(words.slice(i, i + wordsPerView));
  }
  // Avoid orphan 1-word final chunk when previous chunk can absorb or balance cleanly
  if (chunks.length >= 2 && chunks[chunks.length - 1].length === 1 && wordsPerView >= 3) {
    const prev = chunks[chunks.length - 2];
    const last = chunks[chunks.length - 1];
    if (prev.length >= 3) {
      last.unshift(prev.pop()!);
    }
  }
  return chunks;
}

function resolveElementAccentHex(
  accent: DirectorScreenElement['accent'] | undefined,
  themeHex: string,
): string {
  if (accent === 'red') return '#EF4444';
  if (accent === 'cyan') return '#38BDF8';
  if (accent === 'amber') return '#F59E0B';
  if (accent === 'emerald') return '#10B981';
  return themeHex;
}

function appendKineticCardEvents(
  events: string[],
  card: {
    start: number;
    end: number;
    text: string;
    subtitle?: string;
    style: KineticCardStyleId;
  },
  outW: number,
  outH: number,
  themeHex: string,
): void {
  const startStr = formatAssTime(card.start);
  const endStr = formatAssTime(card.end);
  const cx = Math.round(outW * 0.5);
  const cy = Math.round(outH * 0.48);
  const accentAss = hexToAssColor(themeHex, '00');
  const accentSoftAss = hexToAssColor(themeHex, '55');
  const headlineRaw = card.text.trim().slice(0, 48).toUpperCase();
  if (!headlineRaw) return;
  const headline = escapeAssText(headlineRaw);
  const subtitle = card.subtitle ? escapeAssText(card.subtitle.trim().slice(0, 64)) : '';

  const barW = Math.round(outW * 0.34);
  const barY = cy + (outW > outH ? 58 : 70);
  const tilt =
    card.style === 'stamp_flash' || card.style === 'comic_punch' ? '\\frz-4' : '';

  // Subtle top/bottom dark vignette card plate for bold legibility
  const boxW = Math.round(outW * 0.78);
  const boxH = Math.round(outH * (subtitle ? 0.28 : 0.21));
  if (
    card.style === 'impact_box' ||
    card.style === 'cyber_frame' ||
    card.style === 'bold_banner'
  ) {
    const x1 = -Math.round(boxW / 2);
    const y1 = -Math.round(boxH / 2);
    const x2 = Math.round(boxW / 2);
    const y2 = Math.round(boxH / 2);
    events.push(
      `Dialogue: 6,${startStr},${endStr},KineticBg,,0,0,0,,{\\an5\\pos(${cx},${cy})\\fad(140,160)\\1c&H0F172A&\\1a&H38&\\3c${accentAss}\\bord3\\p1}m ${x1} ${y1} l ${x2} ${y1} ${x2} ${y2} ${x1} ${y2}{\\p0}`,
    );
  }

  // Glow halo behind headline
  events.push(
    `Dialogue: 7,${startStr},${endStr},KineticTitle,,0,0,0,,{\\an5\\pos(${cx},${cy})${tilt}\\fad(130,150)\\1c${accentAss}\\3c${accentSoftAss}\\bord12\\blur8\\fscx92\\fscy92\\t(0,170,\\fscx103\\fscy103)\\t(170,280,\\fscx100\\fscy100)}${headline}`,
  );
  // Main crisp white headline
  events.push(
    `Dialogue: 8,${startStr},${endStr},KineticTitle,,0,0,0,,{\\an5\\pos(${cx},${cy})${tilt}\\fad(130,150)\\1c&HFFFFFF&\\3c&H09090B&\\bord4\\shad3\\fscx92\\fscy92\\t(0,170,\\fscx103\\fscy103)\\t(170,280,\\fscx100\\fscy100)}${headline}`,
  );

  // Horizontal glowing accent bar under headline (matches the reference video's signature cyan bar!)
  const halfBar = Math.round(barW / 2);
  events.push(
    `Dialogue: 8,${startStr},${endStr},KineticBg,,0,0,0,,{\\an5\\pos(${cx},${barY})\\fad(160,150)\\1c${accentAss}\\bord0\\blur2\\fscx10\\t(0,220,\\fscx100)\\p1}m ${-halfBar} -3 l ${halfBar} -3 ${halfBar} 3 ${-halfBar} 3{\\p0}`,
  );

  if (subtitle) {
    events.push(
      `Dialogue: 8,${startStr},${endStr},KineticSub,,0,0,0,,{\\an5\\pos(${cx},${barY + 36})\\fad(180,150)\\1c&HE2E8F0&\\3c&H09090B&\\bord3}${subtitle}`,
    );
  }
}

export function buildSegmentAssContent(opts: BuildSegmentAssOptions): string {
  const {
    outW,
    outH,
    isVertical,
    segDur,
    language,
    theme,
    badgeText,
    watermarkText,
    subtitleStyle,
    showSubtitles,
    lines,
    screenElement,
    titleCard,
    shotTextCards,
    suppressBadgeOnElement,
  } = opts;

  const themeHex = getThemeAccentHex(theme);
  const subCfg: VideoSubtitleStyle = {
    enabled: subtitleStyle?.enabled ?? showSubtitles,
    size_percent: Math.max(40, Math.min(130, Number(subtitleStyle?.size_percent ?? 70))),
    outline_percent: Math.max(0, Math.min(50, Number(subtitleStyle?.outline_percent ?? 20))),
    text_color: subtitleStyle?.text_color || '#FFFFFF',
    active_word_color: subtitleStyle?.follow_theme_color
      ? themeHex
      : subtitleStyle?.active_word_color || '#FACC15',
    follow_theme_color: subtitleStyle?.follow_theme_color ?? true,
    outline_color: subtitleStyle?.outline_color || '#000000',
    words_per_view: (subtitleStyle?.words_per_view ?? 3) as 2 | 3 | 4 | 5 | 0,
    font_preset: (subtitleStyle?.font_preset || 'poppins') as SubtitleFontPresetId,
    uppercase: Boolean(subtitleStyle?.uppercase),
    dark_background: Boolean(subtitleStyle?.dark_background),
    pop_animation: subtitleStyle?.pop_animation ?? true,
    position_x: Math.max(8, Math.min(92, Number(subtitleStyle?.position_x ?? 50))),
    position_y: Math.max(10, Math.min(93, Number(subtitleStyle?.position_y ?? 86))),
  };

  const presetMeta = FONT_PRESET_MAP[subCfg.font_preset] || FONT_PRESET_MAP.poppins;
  const assFontName =
    language === 'ar' ? 'Noto Naskh Arabic' : presetMeta.assFontName;
  const uiFontName = language === 'ar' ? 'Noto Naskh Arabic' : 'Noto Sans';

  // Compute proportional pixel sizes cleanly for 1280x720 and 720x1280
  const baseSubPx = isVertical ? 46 : 48;
  const subFontSize = Math.max(20, Math.round((baseSubPx * subCfg.size_percent) / 70));
  const subOutline = Math.max(
    0,
    Math.round(((subFontSize * 0.14) * subCfg.outline_percent) / 20),
  );
  const subShadow = subCfg.dark_background ? 0 : Math.max(2, Math.round(subOutline * 0.55));
  const subBorderStyle = subCfg.dark_background ? 3 : 1;

  const primaryAss = hexToAssColor(subCfg.text_color, '00');
  const activeAss = hexToAssColor(subCfg.active_word_color, '00');
  const outlineAss = subCfg.dark_background
    ? '&H3809090B'
    : hexToAssColor(subCfg.outline_color, '00');
  const backAss = subCfg.dark_background ? '&H3809090B' : '&H64000000';

  const events: string[] = [];
  const segEndStr = formatAssTime(Math.max(0.5, segDur));

  // 1. Optional corner context badge (hidden cleanly if character nameplate/fact card occupies top-left)
  const hasTopLeftElement =
    Boolean(screenElement) &&
    (screenElement?.kind === 'character_name' || screenElement?.kind === 'fact_card');
  if (badgeText && badgeText.trim() && !(suppressBadgeOnElement && hasTopLeftElement)) {
    const cleanBadge = escapeAssText(badgeText.trim().slice(0, isVertical ? 40 : 58));
    events.push(`Dialogue: 1,0:00:00.00,${segEndStr},Badge,,0,0,0,,${cleanBadge}`);
  }

  // 2. Channel watermark (top-right)
  if (watermarkText && watermarkText.trim()) {
    const cleanWm = escapeAssText(watermarkText.trim().slice(0, isVertical ? 34 : 48));
    events.push(`Dialogue: 1,0:00:00.00,${segEndStr},Watermark,,0,0,0,,${cleanWm}`);
  }

  // 3. Per-shot "Jadikan teks" full-screen kinetic cards
  const blockedSubWindows: Array<{ start: number; end: number }> = [];
  if (Array.isArray(shotTextCards)) {
    for (const stc of shotTextCards) {
      appendKineticCardEvents(
        events,
        {
          start: stc.start,
          end: stc.end,
          text: stc.headline,
          subtitle: stc.subtitle,
          style: stc.style,
        },
        outW,
        outH,
        themeHex,
      );
      blockedSubWindows.push({ start: stc.start, end: stc.end });
    }
  }

  // 4. AI Director brief break kinetic title card at scene intro (if not overlapping shot text card)
  if (titleCard && titleCard.text.trim() && segDur >= 2.2) {
    const cardDur = Math.min(1.65, Math.max(0.95, titleCard.duration_sec ?? 1.25));
    const overlapsShotCard = blockedSubWindows.some((w) => w.start < cardDur);
    if (!overlapsShotCard) {
      appendKineticCardEvents(
        events,
        {
          start: 0.08,
          end: cardDur,
          text: titleCard.text,
          subtitle: titleCard.subtitle,
          style: normalizeKineticStyle(titleCard.style),
        },
        outW,
        outH,
        themeHex,
      );
    }
  }

  // 5. AI Director Screen Elements (Nameplates, Tilted Stamps, Editorial Fact Cards, Keywords)
  if (screenElement && screenElement.title.trim()) {
    const elStart = titleCard ? Math.min(segDur * 0.4, 1.35) : 0.22;
    const elEnd = Math.min(segDur - 0.15, elStart + (screenElement.kind === 'fact_card' ? 4.2 : 3.2));
    if (elEnd > elStart + 0.5) {
      const sStr = formatAssTime(elStart);
      const eStr = formatAssTime(elEnd);
      const elAccentHex = resolveElementAccentHex(screenElement.accent, themeHex);
      const elAccentAss = hexToAssColor(elAccentHex, '00');
      const titleEsc = escapeAssText(screenElement.title.trim().slice(0, 36).toUpperCase());
      const subEsc = screenElement.subtitle
        ? escapeAssText(screenElement.subtitle.trim().slice(0, 68))
        : '';

      if (screenElement.kind === 'character_name') {
        const bx = 30;
        const by = 30;
        const cardW = Math.min(outW - 60, Math.max(260, titleEsc.length * 17 + 90));
        const cardH = subEsc ? 76 : 50;
        // Dark editorial card + vertical accent strip
        events.push(
          `Dialogue: 4,${sStr},${eStr},KineticBg,,0,0,0,,{\\an7\\move(${bx - 35},${by},${bx},${by},0,220)\\fad(180,220)\\1c&H14171F&\\1a&H1E&\\bord0\\p1}m 0 0 l ${cardW} 0 ${cardW} ${cardH} 0 ${cardH}{\\p0}`,
        );
        events.push(
          `Dialogue: 5,${sStr},${eStr},KineticBg,,0,0,0,,{\\an7\\move(${bx - 35},${by},${bx},${by},0,220)\\fad(180,220)\\1c${elAccentAss}\\bord0\\p1}m 0 0 l 7 0 7 ${cardH} 0 ${cardH}{\\p0}`,
        );
        events.push(
          `Dialogue: 6,${sStr},${eStr},ElemTitle,,0,0,0,,{\\an7\\move(${bx - 16},${by + 10},${bx + 20},${by + 10},0,220)\\fad(180,220)\\1c&HFFFFFF&\\bord0}${titleEsc}`,
        );
        if (subEsc) {
          events.push(
            `Dialogue: 6,${sStr},${eStr},ElemSub,,0,0,0,,{\\an7\\move(${bx - 16},${by + 42},${bx + 20},${by + 42},0,220)\\fad(220,220)\\1c&HCBD5E1&\\bord0}${subEsc}`,
          );
        }
      } else if (screenElement.kind === 'stamp') {
        const sx = Math.round(outW * (isVertical ? 0.5 : 0.77));
        const sy = Math.round(outH * (isVertical ? 0.22 : 0.26));
        events.push(
          `Dialogue: 6,${sStr},${eStr},StampText,,0,0,0,,{\\an5\\pos(${sx},${sy})\\frz-7\\fad(90,220)\\1c${elAccentAss}\\3c&H1409090B&\\bord5\\fscx145\\fscy145\\t(0,130,\\fscx100\\fscy100)}${titleEsc}`,
        );
      } else if (screenElement.kind === 'fact_card') {
        const bx = 28;
        const by = 28;
        const cardW = Math.min(outW - 56, isVertical ? 480 : 440);
        const bodyLines = (subEsc || titleEsc).match(/.{1,38}(\s|$)/g) || [subEsc || titleEsc];
        const wrappedBody = bodyLines.map((s) => s.trim()).filter(Boolean).slice(0, 3).join('\\N');
        const cardH = 44 + Math.max(1, bodyLines.length) * 26;
        events.push(
          `Dialogue: 4,${sStr},${eStr},KineticBg,,0,0,0,,{\\an7\\pos(${bx},${by})\\fad(180,220)\\1c&H0F172A&\\1a&H1C&\\3c${elAccentAss}\\bord2\\p1}m 0 0 l ${cardW} 0 ${cardW} ${cardH} 0 ${cardH}{\\p0}`,
        );
        events.push(
          `Dialogue: 6,${sStr},${eStr},ElemBadge,,0,0,0,,{\\an7\\pos(${bx + 14},${by + 10})\\fad(180,220)\\1c${elAccentAss}\\bord0}${titleEsc}`,
        );
        events.push(
          `Dialogue: 6,${sStr},${eStr},ElemSub,,0,0,0,,{\\an7\\pos(${bx + 14},${by + 38})\\fad(200,220)\\1c&HF1F5F9&\\bord0}${wrappedBody}`,
        );
      } else {
        // keyword / stat_number pop-up callout
        const kx = Math.round(outW * 0.5);
        const ky = Math.round(outH * (isVertical ? 0.24 : 0.22));
        events.push(
          `Dialogue: 6,${sStr},${eStr},KeywordPop,,0,0,0,,{\\an5\\pos(${kx},${ky})\\fad(110,200)\\1c${elAccentAss}\\3c&H09090B&\\bord5\\shad3\\fscx85\\fscy85\\t(0,140,\\fscx106\\fscy106)\\t(140,240,\\fscx100\\fscy100)}${titleEsc}`,
        );
        if (subEsc) {
          events.push(
            `Dialogue: 6,${sStr},${eStr},ElemSub,,0,0,0,,{\\an5\\pos(${kx},${ky + 42})\\fad(140,200)\\1c&HFFFFFF&\\3c&H09090B&\\bord3}${subEsc}`,
          );
        }
      }
    }
  }

  // 6. Word-by-Word Karaoke Subtitles (precise timing + custom position + active word highlight!)
  if (showSubtitles && subCfg.enabled && lines.length > 0) {
    const posX = Math.round((outW * subCfg.position_x) / 100);
    const posY = Math.round((outH * subCfg.position_y) / 100);
    const posTag = `\\an5\\pos(${posX},${posY})`;

    for (const line of lines) {
      const rawClean = String(line.text || '').replace(/\s+/g, ' ').trim();
      if (!rawClean) continue;
      const displayLine = subCfg.uppercase ? rawClean.toUpperCase() : rawClean;
      const words = displayLine.split(' ').filter(Boolean);
      if (words.length === 0) continue;

      // Active speech window excludes trailing 0.35s breath pause so highlight finishes naturally
      const lineDur = Math.max(0.4, line.end - line.start);
      const speechDur = Math.max(0.35, lineDur - Math.min(0.35, lineDur * 0.16));
      const chunks = splitWordsIntoChunks(words, subCfg.words_per_view);

      // Weight each word by character length (+2 base for short words) for realistic speech pacing
      const allWeights = chunks.map((chunk) =>
        chunk.map((w) => Math.max(2, w.replace(/[^a-zA-Z0-9\u0600-\u06FF\u0400-\u04FF]/g, '').length + 1.5)),
      );
      const totalWeight = allWeights
        .flat()
        .reduce((sum, w) => sum + w, 0);

      let cursor = line.start;
      for (let cIdx = 0; cIdx < chunks.length; cIdx++) {
        const chunk = chunks[cIdx];
        const weights = allWeights[cIdx];
        const chunkWeight = weights.reduce((a, b) => a + b, 0);
        const chunkDur = (chunkWeight / Math.max(1, totalWeight)) * speechDur;
        const chunkStart = cursor;
        const chunkEnd = cIdx === chunks.length - 1 ? line.end - 0.04 : cursor + chunkDur;

        // If full-sentence mode (words_per_view === 0), wrap cleanly to 2 lines
        if (subCfg.words_per_view === 0) {
          const maxChars = isVertical ? 28 : 50;
          const wrappedLines: string[] = [];
          let cur = '';
          for (const w of chunk) {
            if ((cur ? `${cur} ${w}` : w).length > maxChars && cur) {
              wrappedLines.push(cur);
              cur = w;
            } else {
              cur = cur ? `${cur} ${w}` : w;
            }
          }
          if (cur) wrappedLines.push(cur);
          const popTag = subCfg.pop_animation
            ? '\\fscx92\\fscy92\\t(0,110,\\fscx103\\fscy103)\\t(110,190,\\fscx100\\fscy100)'
            : '';
          events.push(
            `Dialogue: 3,${formatAssTime(chunkStart)},${formatAssTime(chunkEnd)},Sub,,0,0,0,,{${posTag}${popTag}}${escapeAssText(wrappedLines.join('\n'))}`,
          );
          cursor += chunkDur;
          continue;
        }

        // Karaoke word-by-word highlight within this 2–5 word chunk
        let wordCursor = chunkStart;
        for (let wIdx = 0; wIdx < chunk.length; wIdx++) {
          const wDur = (weights[wIdx] / Math.max(1, chunkWeight)) * (chunkEnd - chunkStart);
          const wStart = wordCursor;
          const wEnd = wIdx === chunk.length - 1 ? chunkEnd : wordCursor + wDur;

          const popTag =
            subCfg.pop_animation && wIdx === 0
              ? '\\fscx90\\fscy90\\t(0,100,\\fscx106\\fscy106)\\t(100,180,\\fscx100\\fscy100)'
              : '';

          const styledLine = chunk
            .map((word, idx) => {
              const esc = escapeAssText(word);
              if (idx === wIdx) {
                return `{\\1c${activeAss}}${esc}{\\1c${primaryAss}}`;
              }
              return esc;
            })
            .join(' ');

          events.push(
            `Dialogue: 3,${formatAssTime(wStart)},${formatAssTime(wEnd)},Sub,,0,0,0,,{${posTag}${popTag}}${styledLine}`,
          );
          wordCursor += wDur;
        }
        cursor += chunkDur;
      }
    }
  }

  if (events.length === 0) return '';

  const boldFlag = presetMeta.bold ? -1 : 0;
  const italicFlag = presetMeta.italic ? -1 : 0;
  const kineticTitleSize = isVertical ? 64 : 74;
  const kineticSubSize = isVertical ? 26 : 28;

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${outW}`,
    `PlayResY: ${outH}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: Badge,${uiFontName},${isVertical ? 19 : 21},&H00FFFFFF,&H000000FF,&H380F172A,&H380F172A,-1,0,0,0,100,100,0,0,3,${isVertical ? 8 : 9},0,7,24,24,24,1`,
    `Style: Watermark,${uiFontName},${isVertical ? 16 : 18},&H28FFFFFF,&H000000FF,&H800F172A,&H800F172A,-1,0,0,0,100,100,0,0,3,${isVertical ? 6 : 7},0,9,24,24,24,1`,
    `Style: Sub,${assFontName},${subFontSize},${primaryAss},${activeAss},${outlineAss},${backAss},${boldFlag},${italicFlag},0,0,100,100,${presetMeta.spacing},0,${subBorderStyle},${subOutline},${subShadow},5,24,24,24,1`,
    `Style: KineticTitle,${uiFontName},${kineticTitleSize},&H00FFFFFF,&H00FFFFFF,&H0009090B,&H80000000,-1,0,0,0,100,100,2,0,1,4,3,5,24,24,24,1`,
    `Style: KineticSub,${uiFontName},${kineticSubSize},&H00E2E8F0,&H00FFFFFF,&H0009090B,&H80000000,-1,0,0,0,100,100,1,0,1,3,1,5,24,24,24,1`,
    `Style: KineticBg,${uiFontName},20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
    `Style: ElemTitle,${uiFontName},${isVertical ? 26 : 28},&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,1,0,1,0,0,7,0,0,0,1`,
    `Style: ElemSub,${uiFontName},${isVertical ? 19 : 20},&H00CBD5E1,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
    `Style: ElemBadge,${uiFontName},${isVertical ? 18 : 19},&H0038BDF8,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,2,0,1,0,0,7,0,0,0,1`,
    `Style: StampText,${uiFontName},${isVertical ? 46 : 52},&H004444EF,&H00FFFFFF,&H0009090B,&H64000000,-1,0,0,0,100,100,3,0,1,5,3,5,24,24,24,1`,
    `Style: KeywordPop,${uiFontName},${isVertical ? 44 : 50},&H00F8BD38,&H00FFFFFF,&H0009090B,&H64000000,-1,0,0,0,100,100,2,0,1,5,3,5,24,24,24,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

export interface GlobalPostAssOptions {
  outW: number;
  outH: number;
  isVertical: boolean;
  totalDuration: number;
  language: string;
  theme: ConcreteDirectorThemeId;
  hookCoverEnabled: boolean;
  hookCoverTitle?: string;
  hookCoverSubtitle?: string;
  followCtaEnabled: boolean;
  followCtaQuestion?: string;
  followCtaButton?: string;
}

export function buildGlobalPostAssContent(opts: GlobalPostAssOptions): string {
  const {
    outW,
    outH,
    isVertical,
    totalDuration,
    language,
    theme,
    hookCoverEnabled,
    hookCoverTitle,
    hookCoverSubtitle,
    followCtaEnabled,
    followCtaQuestion,
    followCtaButton,
  } = opts;

  const events: string[] = [];
  const themeHex = getThemeAccentHex(theme);
  const accentAss = hexToAssColor(themeHex, '00');
  const uiFontName = language === 'ar' ? 'Noto Naskh Arabic' : 'Noto Sans';

  // 1. Opening YouTube/TikTok Hook Cover Title (0:00 – 2.3s)
  if (hookCoverEnabled && hookCoverTitle && hookCoverTitle.trim() && totalDuration >= 2.2) {
    const coverEnd = Math.min(2.35, totalDuration * 0.45);
    const sStr = formatAssTime(0.05);
    const eStr = formatAssTime(coverEnd);
    const cx = Math.round(outW * 0.5);
    const topY = Math.round(outH * (isVertical ? 0.24 : 0.28));

    const maxChars = isVertical ? 22 : 34;
    const rawWords = hookCoverTitle.trim().toUpperCase().split(/\s+/);
    const lines: string[] = [];
    let cur = '';
    for (const w of rawWords) {
      if ((cur ? `${cur} ${w}` : w).length > maxChars && cur) {
        lines.push(cur);
        cur = w;
      } else {
        cur = cur ? `${cur} ${w}` : w;
      }
    }
    if (cur) lines.push(cur);
    const wrappedHeadline = escapeAssText(lines.slice(0, 3).join('\n'));

    // Subtle dark gradient band behind hook cover title
    const bandH = Math.round(outH * (isVertical ? 0.34 : 0.42));
    events.push(
      `Dialogue: 5,${sStr},${eStr},PostBg,,0,0,0,,{\\an7\\pos(0,0)\\fad(80,260)\\1c&H09090B&\\1a&H58&\\bord0\\p1}m 0 0 l ${outW} 0 ${outW} ${bandH} 0 ${bandH}{\\p0}`,
    );
    events.push(
      `Dialogue: 7,${sStr},${eStr},HookTitle,,0,0,0,,{\\an5\\pos(${cx},${topY})\\fad(100,260)\\1c&HFFFFFF&\\3c&H09090B&\\bord6\\shad4\\fscx92\\fscy92\\t(0,180,\\fscx103\\fscy103)\\t(180,300,\\fscx100\\fscy100)}${wrappedHeadline}`,
    );

    if (hookCoverSubtitle && hookCoverSubtitle.trim()) {
      const subEsc = escapeAssText(hookCoverSubtitle.trim().toUpperCase().slice(0, 56));
      const subY = topY + Math.round(lines.slice(0, 3).length * (isVertical ? 32 : 34) + 36);
      events.push(
        `Dialogue: 7,${sStr},${eStr},HookSub,,0,0,0,,{\\an5\\pos(${cx},${subY})\\fad(140,260)\\1c${accentAss}\\3c&H09090B&\\bord4}${subEsc}`,
      );
    }
  }

  // 2. Animated + FOLLOW CTA End-Screen (last 3.0 seconds)
  if (followCtaEnabled && totalDuration >= 4.0) {
    const ctaStart = Math.max(0.5, totalDuration - 3.0);
    const sStr = formatAssTime(ctaStart);
    const eStr = formatAssTime(totalDuration);
    const cx = Math.round(outW * 0.5);
    const cy = Math.round(outH * 0.5);
    const qText = escapeAssText(
      (followCtaQuestion?.trim() || 'SUDAH PAHAM CERITANYA?').toUpperCase().slice(0, 48),
    );
    const btnText = escapeAssText(
      (followCtaButton?.trim() || '+ FOLLOW').toUpperCase().slice(0, 22),
    );

    // Translucent dark spotlight panel
    const panelW = Math.round(outW * (isVertical ? 0.84 : 0.56));
    const panelH = Math.round(outH * (isVertical ? 0.24 : 0.36));
    const px1 = -Math.round(panelW / 2);
    const py1 = -Math.round(panelH / 2);
    const px2 = Math.round(panelW / 2);
    const py2 = Math.round(panelH / 2);
    events.push(
      `Dialogue: 6,${sStr},${eStr},PostBg,,0,0,0,,{\\an5\\pos(${cx},${cy})\\fad(220,180)\\1c&H0B1120&\\1a&H28&\\3c${accentAss}\\bord2\\p1}m ${px1} ${py1} l ${px2} ${py1} ${px2} ${py2} ${px1} ${py2}{\\p0}`,
    );

    // Question headline
    events.push(
      `Dialogue: 7,${sStr},${eStr},CtaTitle,,0,0,0,,{\\an5\\pos(${cx},${cy - 44})\\fad(220,180)\\1c&HFFFFFF&\\3c&H09090B&\\bord3}${qText}`,
    );

    // Pulsing CTA button backdrop
    const btnW = isVertical ? 260 : 280;
    const btnH = 58;
    const bx1 = -Math.round(btnW / 2);
    const by1 = -Math.round(btnH / 2);
    const bx2 = Math.round(btnW / 2);
    const by2 = Math.round(btnH / 2);
    const btnY = cy + 36;
    events.push(
      `Dialogue: 7,${sStr},${eStr},PostBg,,0,0,0,,{\\an5\\pos(${cx},${btnY})\\fad(260,180)\\1c${accentAss}\\bord0\\fscx95\\fscy95\\t(200,550,\\fscx108\\fscy108)\\t(550,950,\\fscx98\\fscy98)\\t(950,1350,\\fscx108\\fscy108)\\t(1350,1750,\\fscx100\\fscy100)\\p1}m ${bx1} ${by1} l ${bx2} ${by1} ${bx2} ${by2} ${bx1} ${by2}{\\p0}`,
    );
    events.push(
      `Dialogue: 8,${sStr},${eStr},CtaBtn,,0,0,0,,{\\an5\\pos(${cx},${btnY})\\fad(260,180)\\1c&H09090B&\\bord0\\fscx95\\fscy95\\t(200,550,\\fscx108\\fscy108)\\t(550,950,\\fscx98\\fscy98)\\t(950,1350,\\fscx108\\fscy108)\\t(1350,1750,\\fscx100\\fscy100)}${btnText}`,
    );
  }

  if (events.length === 0) return '';

  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${outW}`,
    `PlayResY: ${outH}`,
    'WrapStyle: 2',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    `Style: PostBg,${uiFontName},20,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1`,
    `Style: HookTitle,${uiFontName},${isVertical ? 54 : 60},&H00FFFFFF,&H00FFFFFF,&H0009090B,&H80000000,-1,0,0,0,100,100,1,0,1,6,4,5,24,24,24,1`,
    `Style: HookSub,${uiFontName},${isVertical ? 26 : 30},&H00F8BD38,&H00FFFFFF,&H0009090B,&H80000000,-1,0,0,0,100,100,2,0,1,4,2,5,24,24,24,1`,
    `Style: CtaTitle,${uiFontName},${isVertical ? 32 : 36},&H00FFFFFF,&H00FFFFFF,&H0009090B,&H80000000,-1,0,0,0,100,100,1,0,1,3,2,5,24,24,24,1`,
    `Style: CtaBtn,${uiFontName},${isVertical ? 30 : 32},&H0009090B,&H0009090B,&H00FFFFFF,&H00000000,-1,0,0,0,100,100,2,0,1,0,0,5,24,24,24,1`,
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}
