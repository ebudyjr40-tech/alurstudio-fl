import { DEFAULT_VISUAL_STYLE_ANCHOR, stripForeignStyleTerms } from './visualStyles';
import type {
  CharacterMeta,
  CharacterSlotId,
  StoryProject,
  StoryScene,
} from '../types/project';
import type {
  CloudflareFluxModelId,
  CloudflareReferenceMeta,
} from './api';
import {
  getSceneImages,
  resolveSceneCharacterIds,
  resolveSceneLocation,
  stripClothingFromCharacterDna,
} from './projectHelpers';
import {
  getComicBgModeOption,
  shouldSkipFullLocationForComicBg,
} from './comicHelpers';

export type FluxResolutionMode = 'high' | 'standard';
export type ImageProviderId = 'cloudflare' | 'gemini';

export interface Flux2GenerationPrefs {
  provider: ImageProviderId;
  model: CloudflareFluxModelId;
  resolution: FluxResolutionMode;
  useRefSheets: boolean;
  useCloserFraming: boolean;
  useContinuityAnchor: boolean;
}

export const DEFAULT_FLUX2_PREFS: Flux2GenerationPrefs = {
  provider: 'cloudflare',
  model: '@cf/black-forest-labs/flux-2-klein-9b',
  resolution: 'high',
  useRefSheets: true,
  useCloserFraming: true,
  useContinuityAnchor: true,
};

const STORAGE_KEY = 'alurstudio.flux2.prefs.v1';
const VALID_MODELS = new Set<string>([
  '@cf/black-forest-labs/flux-2-klein-9b',
  '@cf/black-forest-labs/flux-2-dev',
  '@cf/black-forest-labs/flux-2-klein-4b',
]);

export function loadFlux2Prefs(): Flux2GenerationPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_FLUX2_PREFS;
    const parsed = JSON.parse(raw) as Partial<Flux2GenerationPrefs>;
    return {
      provider:
        parsed.provider === 'gemini' || parsed.provider === 'cloudflare'
          ? parsed.provider
          : DEFAULT_FLUX2_PREFS.provider,
      model:
        parsed.model && VALID_MODELS.has(parsed.model)
          ? parsed.model
          : DEFAULT_FLUX2_PREFS.model,
      resolution:
        parsed.resolution === 'standard' || parsed.resolution === 'high'
          ? parsed.resolution
          : DEFAULT_FLUX2_PREFS.resolution,
      useRefSheets:
        typeof parsed.useRefSheets === 'boolean'
          ? parsed.useRefSheets
          : DEFAULT_FLUX2_PREFS.useRefSheets,
      useCloserFraming:
        typeof parsed.useCloserFraming === 'boolean'
          ? parsed.useCloserFraming
          : DEFAULT_FLUX2_PREFS.useCloserFraming,
      useContinuityAnchor:
        typeof parsed.useContinuityAnchor === 'boolean'
          ? parsed.useContinuityAnchor
          : DEFAULT_FLUX2_PREFS.useContinuityAnchor,
    };
  } catch {
    return DEFAULT_FLUX2_PREFS;
  }
}

export function saveFlux2Prefs(prefs: Flux2GenerationPrefs): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota/privacy mode errors
  }
}

export function summarizeFluxText(raw: string | undefined, maxLen = 220): string {
  const clean = String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen).replace(/\s+\S*$/, '')}`;
}

export function replaceShotFileExt(
  filePath: string | undefined,
  newUrl: string,
  fallbackBase: string,
): string {
  const extMatch = newUrl.match(/\.(png|jpg|jpeg|webp)$/i);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'png';
  const cleanBase = (filePath || fallbackBase).replace(
    /\.(png|jpg|jpeg|webp|mp4|webm|mov|m4v)$/i,
    '',
  );
  return `${cleanBase}.${ext}`;
}

const DYNAMIC_ACTION_RE =
  /\b(kick|kicks|kicking|run|runs|running|sprint|sprints|sprinting|chase|chases|chasing|ball|soccer|football|walk|walks|walking|enter|enters|entering|door|doorway|hallway|stumble|stumbles|stumbling|collide|collision|crash|fall|falls|falling|trip|point|points|pointing|wave|waves|waving|lecture|lecturing|teach|teaching|board|whiteboard|chalkboard|explain|explaining|hold|holds|holding|grab|grabs|grabbing|throw|throws|throwing|pass|passes|passing|bounce|bounces|bouncing|roll|rolls|rolling|stray|edge|pavement|sidewalk|street|outside|runway|turn|turns|turning|tendang|lari|kejar|mengejar|bola|umpan|oper|operan|jalan|berjalan|melangkah|masuk|pintu|lorong|tabrak|tertabrak|jatuh|terpeleset|hampir|tunjuk|menunjuk|ajar|mengajar|papan|tulis|jelaskan|menjelaskan|pegang|memegang|lempar|melempar|pantul|menggelinding|trotoar|keluar|lapangan|menoleh)\b/i;

function hasDynamicActionCue(text: string): boolean {
  return DYNAMIC_ACTION_RE.test(text);
}

function cleanShotCaptionForVisual(raw: string | undefined): {
  text: string;
  isFastCutPlaceholder: boolean;
} {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { text: '', isFastCutPlaceholder: false };
  const fcMatch = trimmed.match(/^Fast-cut\s+beat\s*\(\d+\/\d+\)\s*:\s*/i);
  if (fcMatch) {
    return {
      text: trimmed.slice(fcMatch[0].length).trim(),
      isFastCutPlaceholder: true,
    };
  }
  return { text: trimmed, isFastCutPlaceholder: false };
}

function resolveShotSpeakerId(
  scene: StoryScene,
  shotIndex: number,
): CharacterSlotId | undefined {
  const shots = getSceneImages(scene);
  const activeShot = shots[shotIndex] || shots[0];
  if (activeShot?.speaker) return activeShot.speaker;
  const sceneLines = scene.lines || [];
  const matchedLine = activeShot?.line_id
    ? sceneLines.find((l) => l.line_id === activeShot.line_id)
    : sceneLines[Math.min(shotIndex, Math.max(0, sceneLines.length - 1))];
  if (matchedLine && matchedLine.speaker && matchedLine.speaker !== 'narrator') {
    return matchedLine.speaker as CharacterSlotId;
  }
  if (shotIndex === 0 && scene.primary_speaker) return scene.primary_speaker;
  return undefined;
}

export function buildFlux2CleanScenePrompt(
  project: StoryProject,
  scene: StoryScene,
  shotIndex: number,
  totalShots: number,
  preferCloserFraming: boolean,
  fallbackFlowPrompt: string,
): string {
  const shots = getSceneImages(scene);
  const activeShot = shots[shotIndex] || shots[0];
  const castIds = resolveSceneCharacterIds(project, scene);
  const charById = new Map(project.characters.map((c) => [c.id, c]));
  const location = resolveSceneLocation(project, scene);

  const explicitFraming =
    shotIndex === 0 ? scene.shot_framing : activeShot?.shot_framing;
  const comicBgMode =
    shotIndex === 0 ? scene.comic_bg_mode : activeShot?.comic_bg_mode;
  const comicBgOption = getComicBgModeOption(comicBgMode);
  const skipFullLocation = shouldSkipFullLocationForComicBg(comicBgMode);
  const isSamePoseReaction = Boolean(
    shotIndex > 0 && activeShot?.same_pose_reaction,
  );
  const isConcept = explicitFraming === 'concept_illustration';
  const isWideExplicit =
    explicitFraming === 'wide_establishing' ||
    explicitFraming === 'prop_insert' ||
    explicitFraming === 'whiteboard_diagram';

  const styleAnchor = summarizeFluxText(
    project.visual_style_anchor ||
      DEFAULT_VISUAL_STYLE_ANCHOR,
    240,
  );

  const sceneLines = scene.lines || [];
  const matchedLine = activeShot?.line_id
    ? sceneLines.find((l) => l.line_id === activeShot.line_id)
    : sceneLines[Math.min(shotIndex, Math.max(0, sceneLines.length - 1))];
  const lineText = summarizeFluxText(matchedLine?.text, 240);

  const activeSpeakerId = resolveShotSpeakerId(scene, shotIndex);
  const activeSpeakerChar = activeSpeakerId
    ? charById.get(activeSpeakerId)
    : undefined;
  const activeSpeakerName = activeSpeakerChar?.name || '';

  const shot1SpeakerId = resolveShotSpeakerId(scene, 0);
  const speakerChangedFromShot1 = Boolean(
    shotIndex > 0 &&
      activeSpeakerId &&
      shot1SpeakerId &&
      activeSpeakerId !== shot1SpeakerId,
  );

  const captionInfo =
    shotIndex > 0
      ? cleanShotCaptionForVisual(activeShot?.caption)
      : { text: '', isFastCutPlaceholder: false };

  const rawAction =
    shotIndex > 0 && captionInfo.text && !captionInfo.isFastCutPlaceholder
      ? captionInfo.text
      : shotIndex > 0 && lineText
        ? `Follow-up beat in the same setting, the characters react to this moment: "${lineText}"`
      : speakerChangedFromShot1 && activeSpeakerName
        ? `${activeSpeakerName} is the main focal character speaking and acting directly for this moment${lineText ? `: "${lineText}"` : ''}, shown in a fresh angle distinct from Shot 1.`
        : String(scene.image_prompt || captionInfo.text || '').trim();
  const cleanAction = summarizeFluxText(
    stripForeignStyleTerms(rawAction, project.visual_style_anchor || ''),
    500,
  );
  const isDynamicAction = hasDynamicActionCue(`${cleanAction} ${lineText}`);

  const rawExpression =
    shotIndex === 0 ? scene.expression : activeShot?.expression;
  const exprPart =
    rawExpression && rawExpression !== 'auto'
      ? `Expression mood: ${rawExpression.replace(/_/g, ' ')}.`
      : '';

  let framingCue = '';
  if (isConcept) {
    framingCue =
      'Clean educational conceptual illustration showing the subject clearly with zero text.';
  } else if (explicitFraming === 'prop_insert') {
    framingCue =
      'Tight prop/object close-up cutaway focusing squarely on the key object/ball/door/phone/detail mentioned in the action.';
  } else if (speakerChangedFromShot1 && activeSpeakerName && explicitFraming !== 'two_shot_candid') {
    framingCue = `Medium close-up or over-the-shoulder shot focused primarily on ${activeSpeakerName} speaking and gesturing clearly (do NOT keep the previous speaker alone as the focal subject).`;
  } else if (isDynamicAction && !isSamePoseReaction) {
    framingCue =
      'Dynamic action shot (medium-full or three-quarter body framing as needed) showing the full physical activity, body movement, gestures, and key props clearly while keeping character faces sharp and recognizable.';
  } else if (preferCloserFraming && !isWideExplicit && castIds.length >= 1) {
    framingCue =
      castIds.length >= 2
        ? 'Medium waist-up two-shot framing both characters clearly from the waist or mid-thigh up so their faces, eyes, hair, glasses, and expressions are large, crisp, and closely match the attached character reference images.'
        : 'Medium close-up chest-up or waist-up portrait framing the character prominently so the face, eyes, hair, and expression are large, sharp, and closely match the attached character reference image.';
  } else if (explicitFraming && explicitFraming !== 'auto') {
    framingCue = `Camera framing: ${explicitFraming.replace(/_/g, ' ')}.`;
  }

  const samePoseCue = isSamePoseReaction
    ? 'SAME-POSE REACTION SHOT: Keep the EXACT SAME camera angle, framing, body posture, hand position, outfit, and background as the previous shot reference image — ONLY change the facial expression and small reaction acting cue (eyes, eyebrows, mouth, slight blush/sweat emotion).'
    : shotIndex > 0
      ? 'NEW SHOT COMPOSITION: Create a completely fresh camera angle, distinct body poses, active hand gestures, and updated prop positions matching this beat — do NOT copy, repeat, or trace Shot 1.'
      : '';

  const speakerFocusCue =
    !isConcept && activeSpeakerName && explicitFraming !== 'prop_insert'
      ? `PRIMARY SPEAKER / FOCAL ACTION: ${activeSpeakerName} is the one speaking right now — make ${activeSpeakerName}'s pose, gesture, mouth expression, and gaze clearly match this spoken moment.`
      : '';

  // Put active speaker first so models prioritize the speaking character
  const orderedCastIds = activeSpeakerId
    ? [
        ...castIds.filter((cid) => cid === activeSpeakerId),
        ...castIds.filter((cid) => cid !== activeSpeakerId),
        ...(castIds.includes(activeSpeakerId) ? [] : [activeSpeakerId]),
      ]
    : castIds;

  const charLines =
    explicitFraming === 'prop_insert'
      ? []
      : orderedCastIds
          .map((cid, idx) => {
            const ch = charById.get(cid);
            if (!ch) return '';
            const rawSide = scene.character_positions?.[cid];
            const sideText =
              rawSide === 'left'
                ? 'left side of frame'
                : rawSide === 'right'
                  ? 'right side of frame'
                  : rawSide === 'center'
                    ? 'center of frame'
                    : orderedCastIds.length === 2
                      ? idx === 0
                        ? 'foreground/primary focus'
                        : 'secondary supporting side'
                      : 'frame';
            const hasLockedOutfit = Boolean(
              ch.dna_locked &&
                ch.outfit_locked !== false &&
                (ch.outfit_dna || '').trim(),
            );
            const faceSpec = summarizeFluxText(
              stripClothingFromCharacterDna(ch.visual_bible || ''),
              180,
            );
            const outfitSpec = hasLockedOutfit
              ? summarizeFluxText(ch.outfit_dna, 180)
              : '';
            const roleTag = cid === activeSpeakerId ? ' [ACTIVE SPEAKER]' : '';
            return `${ch.name}${roleTag} (${sideText})${faceSpec ? ` — face/hair: ${faceSpec}` : ''}${outfitSpec ? `; wearing exact outfit: ${outfitSpec}` : ''}.`;
          })
          .filter(Boolean);

  const locationPart = skipFullLocation
    ? `Background style: ${comicBgOption.promptDirective}`
    : [
        comicBgOption.promptDirective
          ? `Background treatment: ${comicBgOption.promptDirective}`
          : '',
        location
          ? `Setting: ${[
              location.name,
              summarizeFluxText(location.environment_dna, 240),
              location.weather_dna ? summarizeFluxText(location.weather_dna, 120) : '',
            ]
              .filter(Boolean)
              .join(' — ')}.`
          : '',
      ]
        .filter(Boolean)
        .join(' ');

  const shotNote =
    totalShots > 1
      ? `Visual beat ${shotIndex + 1} of ${totalShots} in the same scene.`
      : '';

  const sections = [
    `${project.aspect_ratio === '9:16' ? 'Vertical 9:16 portrait' : 'Widescreen 16:9'} illustration. ${styleAnchor}.`,
    samePoseCue,
    speakerFocusCue,
    framingCue,
    shotNote,
    cleanAction ? `Action: ${cleanAction}.` : '',
    lineText
      ? `MANDATORY VISIBLE ACTIVITY matching spoken VO (depict the exact physical action, props, and interaction described here, NOT a generic standing pose): "${lineText}".`
      : '',
    exprPart,
    !isConcept && charLines.length > 0
      ? `Characters in frame (candid off-camera gaze, interacting naturally): ${charLines.join(' ')}`
      : '',
    locationPart,
    'Leave clean uncluttered breathing room above characters and render ZERO text, ZERO speech bubbles, ZERO captions, and ZERO watermarks.',
  ].filter(Boolean);

  const built = sections.join(' ').replace(/\s{2,}/g, ' ').trim();
  return built.length >= 40 ? built : fallbackFlowPrompt;
}

export function buildFlux2ReferenceMetaForShot(
  project: StoryProject,
  scene: StoryScene,
  castIds: CharacterSlotId[],
  shotIndex: number,
  options: {
    useRefSheets: boolean;
    useContinuityAnchor: boolean;
    shot1UrlOverride?: string;
  },
): { meta: CloudflareReferenceMeta[]; labels: string[] } {
  const meta: CloudflareReferenceMeta[] = [];
  const labels: string[] = [];
  if (!options.useRefSheets) return { meta, labels };

  const charById = new Map(project.characters.map((c) => [c.id, c]));
  const activeSpeakerId = resolveShotSpeakerId(scene, shotIndex);
  const shot1SpeakerId = resolveShotSpeakerId(scene, 0);

  // Put active speaker first so they receive image 1 (strongest face/identity lock)
  const orderedCastIds = activeSpeakerId
    ? [
        ...castIds.filter((cid) => cid === activeSpeakerId),
        ...castIds.filter((cid) => cid !== activeSpeakerId),
        ...(castIds.includes(activeSpeakerId) ? [] : [activeSpeakerId]),
      ]
    : castIds;

  // Karakter utama dijadikan acuan gaya untuk semua figuran di frame.
  // Satu slot referensi disisakan untuk itu bila ada figuran.
  const mainChar =
    project.characters.find((c) => c.id === 'char_a' && c.reference_sheet_url?.trim()) ||
    project.characters.find((c) => Boolean(c.reference_sheet_url?.trim()));
  const mainStyleUrl = mainChar?.reference_sheet_url?.trim() || '';
  const sceneHasCrowd = project.flow_include_extras !== false;
  const shotFraming =
    shotIndex === 0 ? scene.shot_framing : scene.extra_images?.[shotIndex - 1]?.shot_framing;
  // Framing yang sengaja tidak memuat orang (benda, papan tulis, ilustrasi konsep) tidak perlu lock gaya.
  const framingHasPeople = !['prop_insert', 'whiteboard_diagram', 'concept_illustration'].includes(
    shotFraming || '',
  );
  const needsStyleLock = sceneHasCrowd && framingHasPeople && Boolean(mainStyleUrl);
  const castCap = needsStyleLock ? 3 : 4;

  orderedCastIds.forEach((cid, idx) => {
    if (meta.length >= castCap) return;
    const ch = charById.get(cid);
    const url = ch?.reference_sheet_url?.trim();
    if (!ch || !url) return;

    const rawSide = scene.character_positions?.[cid];
    const side =
      rawSide === 'left' || rawSide === 'right' || rawSide === 'center'
        ? rawSide
        : orderedCastIds.length === 2
          ? idx === 0
            ? 'left'
            : 'right'
          : '';
    const hasLockedOutfit = Boolean(
      ch.dna_locked &&
        ch.outfit_locked !== false &&
        (ch.outfit_dna || '').trim(),
    );

    meta.push({
      url,
      name: ch.name || cid.toUpperCase(),
      role: 'character',
      side,
      faceHint: summarizeFluxText(
        stripClothingFromCharacterDna(ch.visual_bible || ''),
        180,
      ),
      outfitHint: hasLockedOutfit ? summarizeFluxText(ch.outfit_dna, 180) : '',
    });
    labels.push(`img${meta.length}: ${ch.name}`);
  });

  const shots = getSceneImages(scene);
  const currentShot = shots[shotIndex];
  const explicitFraming =
    shotIndex === 0 ? scene.shot_framing : currentShot?.shot_framing;
  const comicBgMode =
    shotIndex === 0 ? scene.comic_bg_mode : currentShot?.comic_bg_mode;
  const skipFullLocation = shouldSkipFullLocationForComicBg(comicBgMode);
  const isSamePoseReaction = Boolean(
    shotIndex > 0 && currentShot?.same_pose_reaction,
  );
  const captionInfo =
    shotIndex > 0
      ? cleanShotCaptionForVisual(currentShot?.caption)
      : { text: '', isFastCutPlaceholder: false };
  const sceneLines = scene.lines || [];
  const matchedLine = currentShot?.line_id
    ? sceneLines.find((l) => l.line_id === currentShot.line_id)
    : sceneLines[Math.min(shotIndex, Math.max(0, sceneLines.length - 1))];
  const speakerChangedFromShot1 = Boolean(
    shotIndex > 0 &&
      activeSpeakerId &&
      shot1SpeakerId &&
      activeSpeakerId !== shot1SpeakerId,
  );
  // Anchor gaya dari Shot 1 dikirim untuk semua shot lanjutan, termasuk saat pembicara
  // berganti, agar gaya visual dan wajah tetap konsisten. Hanya framing yang memang
  // sengaja beda (prop, papan tulis, ilustrasi konsep) atau latar polos yang dilewati.
  const shouldSkipContinuityAnchor =
    skipFullLocation ||
    explicitFraming === 'prop_insert' ||
    explicitFraming === 'whiteboard_diagram' ||
    explicitFraming === 'concept_illustration';

  // If this is a same-pose reaction shot, prioritize attaching the immediately preceding shot FIRST!
  if (isSamePoseReaction && meta.length < 4) {
    const prevShotUrl = (
      shots[shotIndex - 1]?.image_url ||
      options.shot1UrlOverride ||
      scene.image_url ||
      ''
    ).trim();
    if (prevShotUrl) {
      meta.unshift({
        url: prevShotUrl,
        name: `Shot ${shotIndex} (${scene.badge || scene.scene_id})`,
        role: 'same_pose',
      });
      labels.unshift(`img1: Pose Shot ${shotIndex}`);
      // Keep max 4 refs total
      if (meta.length > 4) meta.length = 4;
      if (labels.length > 4) labels.length = 4;
      // Re-number labels nicely
      labels.forEach((lbl, idx) => {
        labels[idx] = lbl.replace(/^img\d+:/, `img${idx + 1}:`);
      });
    }
  } else if (
    options.useContinuityAnchor &&
    shotIndex > 0 &&
    !shouldSkipContinuityAnchor &&
    meta.length < 4
  ) {
    const anchorUrl = (
      options.shot1UrlOverride ||
      scene.image_url ||
      ''
    ).trim();
    if (anchorUrl) {
      meta.push({
        url: anchorUrl,
        name: `Shot 1 (${scene.badge || scene.scene_id})`,
        role: 'continuity',
      });
      labels.push(`img${meta.length}: Gaya Shot 1`);
    }
  }

  // Entri gaya selalu ditambahkan (meski sheet utama sudah ikut sebagai identitas),
  // supaya instruksi 'berlaku untuk semua figuran' tersampaikan secara eksplisit.
  if (needsStyleLock && meta.length < 4) {
    meta.push({
      url: mainStyleUrl,
      name: `Karakter Utama (${mainChar?.name || 'char_a'})`,
      role: 'continuity',
    });
    labels.push(`img${meta.length}: Gaya Karakter Utama`);
  }

  return { meta, labels };
}

export function buildCharacterSheetPromptSingle(
  project: StoryProject,
  ch: CharacterMeta,
): string {
  const style = (project.visual_style_anchor || '').trim();
  const hasLockedOutfit = Boolean(
    ch.dna_locked && ch.outfit_locked !== false && (ch.outfit_dna || '').trim(),
  );
  const face = hasLockedOutfit
    ? stripClothingFromCharacterDna(ch.visual_bible || '')
    : (ch.visual_bible || '').trim();
  const outfit = hasLockedOutfit
    ? ` Exact locked outfit: ${(ch.outfit_dna || '').trim()}.`
    : '';
  return `${style}. Clean single-character chest-up or waist-up reference portrait centered on a plain soft neutral grey studio background, facing slightly three-quarter forward with face, eyes, eyebrows, nose, hair silhouette, skin tone, and glasses/accessories clearly visible in sharp focus, calm natural smile, completely free of any text, title, banner, label, border, or watermark. Character ${ch.name}: ${face}.${outfit}`.trim();
}
