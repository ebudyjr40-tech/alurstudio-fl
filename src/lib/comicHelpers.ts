import type {
  CameraMotion,
  CharacterSlotId,
  ComicBackgroundMode,
  SceneImageFrame,
  ShotCameraFraming,
  ShotExpressionPreset,
  SpeechBubbleItem,
  SpeechBubbleStyle,
  SpeechBubbleTail,
  StoryProject,
  StoryScene,
} from '../types/project';

export interface ComicBgModeOption {
  id: ComicBackgroundMode;
  label: string;
  shortLabel: string;
  promptDirective: string;
  skipFullLocation: boolean;
}

export const COMIC_BG_MODE_OPTIONS: ComicBgModeOption[] = [
  {
    id: 'auto',
    label: 'Otomatis (Ikut Latar)',
    shortLabel: 'Auto',
    promptDirective: '',
    skipFullLocation: false,
  },
  {
    id: 'full_scene',
    label: 'Latar Penuh (Ruangan/Lokasi)',
    shortLabel: 'Penuh',
    promptDirective:
      'Full detailed environment background matching the locked location while keeping main character faces crisp and readable.',
    skipFullLocation: false,
  },
  {
    id: 'plain_white',
    label: 'Latar Putih Polos (Fokus Ekspresi)',
    shortLabel: 'Putih Polos',
    promptDirective:
      'Pure clean solid white minimalist background with ZERO room details, ZERO furniture, and ZERO background clutter — put 100% visual focus directly on the character upper body, face, eyes, hair, and expressive acting (classic reaction cut).',
    skipFullLocation: true,
  },
  {
    id: 'speed_lines',
    label: 'Garis Kecepatan / Action (Abu-Abu)',
    shortLabel: 'Speed Line',
    promptDirective:
      'Dynamic grey radial speed-line background (drawn in the visual style of the project) with strong high-energy motion burst radiating behind the character, ZERO room furniture or scenery clutter — high-impact comedic or shocked reaction panel.',
    skipFullLocation: true,
  },
  {
    id: 'soft_blur',
    label: 'Latar Blur Lembut (Fokus Wajah)',
    shortLabel: 'Blur Lembut',
    promptDirective:
      'Very softly blurred out-of-focus pastel/ambient bokeh background hinting faintly at the scene colors with no sharp background objects — keep the character face and eyes razor-sharp as the sole focal point.',
    skipFullLocation: false,
  },
  {
    id: 'monochrome_accent',
    label: 'Hitam-Putih + 1 Warna Aksen (Dramatis)',
    shortLabel: 'Mono Aksen',
    promptDirective:
      'Stylized dramatic black-and-white monochrome treatment (in the visual style of the project) with crisp dark hatching and only ONE subtle selective accent color (such as soft blush, red anger cue, or cool blue lighting), minimal plain shaded background, intense emotional focus on the character face.',
    skipFullLocation: true,
  },
  {
    id: 'chibi_gag',
    label: 'Mode Chibi + Latar Minimal (Komedi)',
    shortLabel: 'Chibi Gag',
    promptDirective:
      'Playful sudden CHIBI super-deformed comedic gag reaction (rendered in the visual style of the project) (big expressive head, exaggerated funny facial reaction, tiny body, keeping recognizable hair/glasses/outfit colors and locked identity cues) on a plain minimal soft grey or pale pink background with simple comic radial impact lines.',
    skipFullLocation: true,
  },
];

export function getComicBgModeOption(
  mode?: ComicBackgroundMode,
): ComicBgModeOption {
  return (
    COMIC_BG_MODE_OPTIONS.find((opt) => opt.id === mode) ||
    COMIC_BG_MODE_OPTIONS[0]
  );
}

export function shouldSkipFullLocationForComicBg(
  mode?: ComicBackgroundMode,
): boolean {
  return getComicBgModeOption(mode).skipFullLocation;
}

export const SPEECH_BUBBLE_STYLE_OPTIONS: Array<{
  id: SpeechBubbleStyle;
  label: string;
}> = [
  { id: 'round', label: 'Oval Dialog' },
  { id: 'shout', label: 'Teriak Bergerigi' },
  { id: 'thought', label: 'Pikiran / Bisik' },
  { id: 'tag', label: 'Label Pop-in' },
];

export const SPEECH_BUBBLE_TAIL_OPTIONS: Array<{
  id: SpeechBubbleTail;
  label: string;
}> = [
  { id: 'bottom', label: 'Bawah' },
  { id: 'bottom_left', label: 'Bawah Kiri' },
  { id: 'bottom_right', label: 'Bawah Kanan' },
  { id: 'top', label: 'Atas' },
  { id: 'left', label: 'Kiri' },
  { id: 'right', label: 'Kanan' },
  { id: 'none', label: 'Tanpa Ekor' },
];

export function normalizeSpeechBubbles(
  raw: unknown,
): SpeechBubbleItem[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const validStyles = new Set<SpeechBubbleStyle>([
    'round',
    'shout',
    'thought',
    'tag',
  ]);
  const validTails = new Set<SpeechBubbleTail>([
    'bottom',
    'bottom_left',
    'bottom_right',
    'top',
    'left',
    'right',
    'none',
  ]);

  const cleaned: SpeechBubbleItem[] = [];
  for (let i = 0; i < Math.min(12, raw.length); i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<SpeechBubbleItem>;
    const text = typeof obj.text === 'string' ? obj.text.slice(0, 220) : '';
    cleaned.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim()
          : `bub_${i + 1}`,
      text,
      style:
        obj.style && validStyles.has(obj.style) ? obj.style : 'round',
      tail: obj.tail && validTails.has(obj.tail) ? obj.tail : 'bottom',
      x:
        typeof obj.x === 'number' && Number.isFinite(obj.x)
          ? Math.max(8, Math.min(92, Math.round(obj.x * 10) / 10))
          : 50,
      y:
        typeof obj.y === 'number' && Number.isFinite(obj.y)
          ? Math.max(8, Math.min(92, Math.round(obj.y * 10) / 10))
          : 22,
      font_size:
        typeof obj.font_size === 'number' && Number.isFinite(obj.font_size)
          ? Math.max(10, Math.min(44, Math.round(obj.font_size)))
          : 18,
      delay_sec:
        typeof obj.delay_sec === 'number' && Number.isFinite(obj.delay_sec)
          ? Math.max(0, Math.min(12, Math.round(obj.delay_sec * 10) / 10))
          : 0,
      ...(typeof obj.bg_color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(obj.bg_color)
        ? { bg_color: obj.bg_color }
        : {}),
      ...(typeof obj.text_color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(obj.text_color)
        ? { text_color: obj.text_color }
        : {}),
    });
  }
  return cleaned.length > 0 ? cleaned : undefined;
}

function splitClauseForFastCut(text: string): string[] {
  const clean = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  const rawParts = clean
    .split(/(?<=[.?!…])\s+|,\s+(?=\S{6,})/)
    .map((p) => p.trim())
    .filter((p) => p.length >= 3);
  if (rawParts.length <= 1) return [clean];
  // Merge tiny fragments so every beat feels punchy
  const merged: string[] = [];
  for (const part of rawParts) {
    if (merged.length > 0 && (part.length < 10 || merged[merged.length - 1].length < 10)) {
      merged[merged.length - 1] = `${merged[merged.length - 1]} ${part}`;
    } else {
      merged.push(part);
    }
  }
  return merged;
}

export function buildFastCutExtrasForScene(
  project: StoryProject,
  scene: StoryScene,
  makeShotFilePath: (shotNumber: number) => string,
  defaultSpeaker?: CharacterSlotId,
): {
  primaryPatch: Partial<StoryScene>;
  nextExtras: SceneImageFrame[];
  createdCount: number;
} {
  const MAX_TOTAL_SHOTS = 8;
  const beats: Array<{
    text: string;
    line_id: string;
    speaker?: CharacterSlotId;
  }> = [];

  for (const ln of scene.lines || []) {
    const sp =
      ln.speaker && ln.speaker !== 'narrator'
        ? (ln.speaker as CharacterSlotId)
        : defaultSpeaker;
    const clauses = splitClauseForFastCut(ln.text || '');
    if (clauses.length === 0) {
      beats.push({ text: scene.badge || 'Beat visual', line_id: ln.line_id, speaker: sp });
    } else {
      for (const cl of clauses) {
        beats.push({ text: cl, line_id: ln.line_id, speaker: sp });
      }
    }
  }

  // Guarantee at least 3 fast-cut beats even on a single short line
  if (beats.length < 3) {
    const firstLine = scene.lines?.[0];
    const baseText = (firstLine?.text || scene.image_prompt || scene.badge || 'Momen cerita')
      .replace(/<[^>]+>/g, ' ')
      .trim();
    const baseSp =
      firstLine && firstLine.speaker !== 'narrator'
        ? (firstLine.speaker as CharacterSlotId)
        : defaultSpeaker;
    while (beats.length < 3) {
      beats.push({
        text:
          beats.length === 1
            ? `Close-up reaction to: ${baseText}`
            : `Detail / cutaway punchline: ${baseText}`,
        line_id: firstLine?.line_id || '',
        speaker: baseSp,
      });
    }
  }

  const trimmedBeats = beats.slice(0, MAX_TOTAL_SHOTS);
  const framingCycle: ShotCameraFraming[] = [
    'medium',
    'close_up',
    'medium',
    'prop_insert',
    'close_up',
    'two_shot_candid',
    'close_up',
    'medium',
  ];
  const motionCycle: CameraMotion[] = [
    'slow_zoom_in',
    'slow_zoom_out',
    'pan_right',
    'slow_zoom_in',
    'pan_left',
    'slow_zoom_out',
  ];

  const pickBgMode = (idx: number, beatText: string): ComicBackgroundMode => {
    const hasShout = /!|\?\!|hah|woi|aduh|astaga|apaan|kaget/i.test(beatText);
    const hasShock = /\?|eh+|lho|kok|beneran/i.test(beatText);
    if (idx === 0) return 'full_scene';
    if (hasShout && idx >= trimmedBeats.length - 2) return 'speed_lines';
    if (hasShout) return 'chibi_gag';
    if (hasShock) return 'plain_white';
    const cycle: ComicBackgroundMode[] = [
      'soft_blur',
      'plain_white',
      'speed_lines',
      'full_scene',
    ];
    return cycle[idx % cycle.length];
  };

  const pickExpression = (idx: number, beatText: string): ShotExpressionPreset => {
    if (/!|\?\!|marah|ngamuk|kesal|hah/i.test(beatText)) return 'bangkit_tegas';
    if (/\b(kaget|syok|waduh|astaga|eh+|serius\?)\b/i.test(beatText)) return 'kaget';
    if (/\b(haha|wkwk|lucu|senang|senyum|imut|sayang)\b/i.test(beatText)) return 'gembira';
    if (/\b(sedih|nangis|capek|kecewa|lemah)\b/i.test(beatText)) return 'sedih_haru';
    return idx % 2 === 1 ? 'penasaran' : 'auto';
  };

  const existingExtras = [...(scene.extra_images || [])];
  const targetExtrasCount = trimmedBeats.length - 1;
  const nextExtras: SceneImageFrame[] = [];

  for (let i = 0; i < targetExtrasCount; i++) {
    const shotNum = i + 2;
    const beat = trimmedBeats[i + 1];
    const existing = existingExtras[i];
    const framing =
      beat.text.toLowerCase().includes('cutaway')
        ? 'prop_insert'
        : framingCycle[shotNum - 1] || 'close_up';
    const bgMode = pickBgMode(shotNum - 1, beat.text);
    const expression = pickExpression(shotNum - 1, beat.text);

    const speakerChar = beat.speaker
      ? project.characters.find((c) => c.id === beat.speaker)
      : undefined;
    const speakerLabel = speakerChar?.name || 'the active character';
    const framingLabel = framing.replace(/_/g, ' ');
    const cleanBeatText = beat.text.replace(/\s+/g, ' ').trim().slice(0, 140);
    const existingCap = existing?.caption?.trim() || '';
    const isOldPlaceholder = /^Fast-cut\s+beat\s*\(\d+\/\d+\)\s*:/i.test(existingCap);

    nextExtras.push({
      ...(existing || {
        id: `fc_${Date.now().toString().slice(-5)}_${shotNum}`,
        image_file: makeShotFilePath(shotNum),
      }),
      caption:
        existingCap && !isOldPlaceholder
          ? existingCap
          : `Fresh ${framingLabel} shot focusing on ${speakerLabel} actively speaking and performing the action for: "${cleanBeatText}". Use a distinct pose, gesture, and camera angle — do NOT copy the previous shot.`,
      camera_motion: existing?.camera_motion || motionCycle[i % motionCycle.length],
      ...(beat.speaker ? { speaker: existing?.speaker || beat.speaker } : {}),
      ...(beat.line_id ? { line_id: beat.line_id } : {}),
      shot_framing: existing?.shot_framing || framing,
      comic_bg_mode: existing?.comic_bg_mode || bgMode,
      expression: existing?.expression || expression,
    });
  }

  // Keep any extra slots that already have uploaded images beyond trimmedBeats
  for (let i = targetExtrasCount; i < existingExtras.length; i++) {
    if (existingExtras[i].image_url) {
      nextExtras.push(existingExtras[i]);
    }
  }

  const aspectLabel = project.aspect_ratio === '9:16' ? 'medium' : 'two_shot_candid';
  return {
    primaryPatch: {
      shot_framing: scene.shot_framing || aspectLabel,
      comic_bg_mode: scene.comic_bg_mode || 'full_scene',
    },
    nextExtras,
    createdCount: nextExtras.length + 1,
  };
}

function wrapBubbleTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4,
): string[] {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const test = current ? `${current} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !current) {
      current = test;
    } else {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function drawSpikyBurstPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  spikes = 18,
) {
  ctx.beginPath();
  for (let i = 0; i < spikes * 2; i++) {
    const angle = (i / (spikes * 2)) * Math.PI * 2;
    const isOuter = i % 2 === 0;
    const factor = isOuter ? 1.18 : 0.92;
    const px = cx + Math.cos(angle) * rx * factor;
    const py = cy + Math.sin(angle) * ry * factor;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

export function drawSpeechBubblesOnCanvas(
  ctx: CanvasRenderingContext2D,
  bubbles: SpeechBubbleItem[] | undefined,
  outW: number,
  outH: number,
  elapsedSec: number,
  isVertical: boolean,
): void {
  if (!bubbles || bubbles.length === 0) return;
  const scaleBase = isVertical ? outW / 360 : outH / 420;

  for (const bub of bubbles) {
    const txt = (bub.text || '').trim();
    if (!txt) continue;
    const delay = bub.delay_sec || 0;
    if (elapsedSec < delay) continue;

    const sinceShow = elapsedSec - delay;
    const popScale =
      sinceShow < 0.16 ? 0.65 + (sinceShow / 0.16) * 0.43 : sinceShow < 0.24 ? 1.08 - ((sinceShow - 0.16) / 0.08) * 0.08 : 1.0;

    const fontSize = Math.round((bub.font_size || 18) * scaleBase * 0.95);
    const padX = Math.round(fontSize * 0.85);
    const padY = Math.round(fontSize * 0.55);
    const maxBoxW = outW * (bub.style === 'tag' ? 0.46 : 0.64);

    ctx.save();
    ctx.font = `${bub.style === 'shout' ? '900' : '700'} ${fontSize}px "Plus Jakarta Sans", "Inter", system-ui, sans-serif`;
    const lines = wrapBubbleTextLines(ctx, txt, maxBoxW - padX * 2, 4);
    const textW = Math.max(
      fontSize * 1.6,
      ...lines.map((ln) => ctx.measureText(ln).width),
    );
    const lineH = Math.round(fontSize * 1.24);
    const boxW = Math.min(maxBoxW, textW + padX * 2);
    const boxH = lines.length * lineH + padY * 2;

    const cx = (bub.x / 100) * outW;
    const cy = (bub.y / 100) * outH;
    const bgColor = bub.bg_color || '#FFFFFF';
    const textColor = bub.text_color || '#0F172A';
    const strokeW = Math.max(2, Math.round(scaleBase * 1.8));

    ctx.translate(cx, cy);
    ctx.scale(popScale, popScale);
    ctx.shadowColor = 'rgba(15, 23, 42, 0.22)';
    ctx.shadowBlur = Math.round(scaleBase * 6);
    ctx.shadowOffsetY = Math.round(scaleBase * 2);

    ctx.fillStyle = bgColor;
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = strokeW;

    if (bub.style === 'shout') {
      drawSpikyBurstPath(ctx, 0, 0, boxW * 0.56, boxH * 0.62, 18);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.stroke();
    } else {
      const rx = -boxW / 2;
      const ry = -boxH / 2;
      const radius =
        bub.style === 'tag'
          ? Math.round(fontSize * 0.45)
          : Math.round(Math.min(boxH * 0.48, fontSize * 1.15));

      if (bub.style === 'thought') {
        ctx.setLineDash([Math.round(scaleBase * 5), Math.round(scaleBase * 3)]);
      }

      drawRoundedRectPath(ctx, rx, ry, boxW, boxH, radius);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw crisp comic tail
      if (bub.style !== 'tag' && bub.tail !== 'none') {
        const tailLen = Math.round(fontSize * 0.72);
        const tailW = Math.round(fontSize * 0.42);
        ctx.beginPath();
        if (bub.tail === 'bottom') {
          ctx.moveTo(-tailW * 0.6, boxH / 2 - 2);
          ctx.lineTo(0, boxH / 2 + tailLen);
          ctx.lineTo(tailW * 0.6, boxH / 2 - 2);
        } else if (bub.tail === 'bottom_left') {
          ctx.moveTo(-boxW * 0.28, boxH / 2 - 2);
          ctx.lineTo(-boxW * 0.38, boxH / 2 + tailLen);
          ctx.lineTo(-boxW * 0.12, boxH / 2 - 2);
        } else if (bub.tail === 'bottom_right') {
          ctx.moveTo(boxW * 0.12, boxH / 2 - 2);
          ctx.lineTo(boxW * 0.38, boxH / 2 + tailLen);
          ctx.lineTo(boxW * 0.28, boxH / 2 - 2);
        } else if (bub.tail === 'top') {
          ctx.moveTo(-tailW * 0.6, -boxH / 2 + 2);
          ctx.lineTo(0, -boxH / 2 - tailLen);
          ctx.lineTo(tailW * 0.6, -boxH / 2 + 2);
        } else if (bub.tail === 'left') {
          ctx.moveTo(-boxW / 2 + 2, -tailW * 0.5);
          ctx.lineTo(-boxW / 2 - tailLen, 0);
          ctx.lineTo(-boxW / 2 + 2, tailW * 0.5);
        } else if (bub.tail === 'right') {
          ctx.moveTo(boxW / 2 - 2, -tailW * 0.5);
          ctx.lineTo(boxW / 2 + tailLen, 0);
          ctx.lineTo(boxW / 2 - 2, tailW * 0.5);
        }
        ctx.closePath();
        ctx.fillStyle = bgColor;
        ctx.fill();
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = strokeW;
        ctx.stroke();

        // Hide inner seam line
        ctx.beginPath();
        if (bub.tail === 'bottom' || bub.tail === 'bottom_left' || bub.tail === 'bottom_right') {
          const sx =
            bub.tail === 'bottom_left'
              ? -boxW * 0.2
              : bub.tail === 'bottom_right'
                ? boxW * 0.2
                : 0;
          ctx.moveTo(sx - tailW * 0.5, boxH / 2 - 2);
          ctx.lineTo(sx + tailW * 0.5, boxH / 2 - 2);
        } else if (bub.tail === 'top') {
          ctx.moveTo(-tailW * 0.5, -boxH / 2 + 2);
          ctx.lineTo(tailW * 0.5, -boxH / 2 + 2);
        } else if (bub.tail === 'left') {
          ctx.moveTo(-boxW / 2 + 2, -tailW * 0.45);
          ctx.lineTo(-boxW / 2 + 2, tailW * 0.45);
        } else if (bub.tail === 'right') {
          ctx.moveTo(boxW / 2 - 2, -tailW * 0.45);
          ctx.lineTo(boxW / 2 - 2, tailW * 0.45);
        }
        ctx.strokeStyle = bgColor;
        ctx.lineWidth = strokeW + 2;
        ctx.stroke();
      }
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = textColor;
    const startY = -((lines.length - 1) * lineH) / 2;
    lines.forEach((ln, idx) => {
      ctx.fillText(ln, 0, startY + idx * lineH);
    });
    ctx.restore();
  }
}
