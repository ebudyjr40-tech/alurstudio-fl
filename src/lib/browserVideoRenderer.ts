import { ArrayBufferTarget, Muxer } from 'mp4-muxer';
import type {
  RenderResult,
  SpeechBubbleItem,
  StoryProject,
  StoryScene,
  VideoAspectRatio,
} from '../types/project';
import { drawSpeechBubblesOnCanvas } from './comicHelpers';
import {
  buildSceneShotTimeline,
  getLanguageMeta,
  getSceneUploadedImages,
  stripVoExpressionTags,
} from './projectHelpers';
import { isVideoMediaUrl } from './api';
import { AMBIENCE_SFX_IDS, getSfxAudioUrl, getSfxPreset } from './sfxLibrary';
import {
  DEFAULT_VIDEO_SUBTITLE_STYLE,
  DIRECTOR_THEMES,
  getSubtitleFontMeta,
  resolveEffectiveTheme,
} from './videoEffectsPresets';
import type { RenderProgressUpdate } from './api';

export interface BrowserRenderOptions {
  project: StoryProject;
  selectedSceneIds: string[];
  includeHook: boolean;
  showSubtitles: boolean;
  showBadge: boolean;
  showWatermark: boolean;
  includeSfx?: boolean;
  previewMaxSec?: number;
}

export interface BrowserRenderOutput {
  blob: Blob;
  resultMeta: Omit<RenderResult, 'videoUrl' | 'filename'>;
}

export interface BrowserRenderCapability {
  supported: boolean;
  videoCodec?: string;
  audioCodec?: string;
  reason?: string;
}

const VIDEO_CODEC_CANDIDATES = [
  'avc1.4d0020', // Main@L3.2
  'avc1.4d001f', // Main@L3.1
  'avc1.42001f', // Baseline@L3.1
  'avc1.640028', // High@L4.0
];

const AUDIO_CODEC_CANDIDATES = ['mp4a.40.2'];

export async function detectBrowserRenderCapability(
  aspectRatio: VideoAspectRatio = '16:9',
): Promise<BrowserRenderCapability> {
  if (
    typeof window === 'undefined' ||
    typeof VideoEncoder === 'undefined' ||
    typeof AudioEncoder === 'undefined' ||
    typeof VideoFrame === 'undefined' ||
    typeof AudioData === 'undefined' ||
    typeof OfflineAudioContext === 'undefined'
  ) {
    return {
      supported: false,
      reason: 'Browser ini belum mendukung WebCodecs MP4 (gunakan Chrome/Edge terbaru atau mode Server FFmpeg).',
    };
  }

  const width = aspectRatio === '9:16' ? 720 : 1280;
  const height = aspectRatio === '9:16' ? 1280 : 720;

  let chosenVideoCodec: string | undefined;
  for (const codec of VIDEO_CODEC_CANDIDATES) {
    try {
      const check = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate: 1_800_000,
        framerate: 30,
      });
      if (check.supported) {
        chosenVideoCodec = codec;
        break;
      }
    } catch {
      // try next codec
    }
  }

  if (!chosenVideoCodec) {
    return {
      supported: false,
      reason: 'Perangkat tidak mendukung encoder H.264 WebCodecs (gunakan mode Server FFmpeg).',
    };
  }

  let chosenAudioCodec: string | undefined;
  for (const codec of AUDIO_CODEC_CANDIDATES) {
    try {
      const check = await AudioEncoder.isConfigSupported({
        codec,
        sampleRate: 44100,
        numberOfChannels: 2,
        bitrate: 128_000,
      });
      if (check.supported) {
        chosenAudioCodec = codec;
        break;
      }
    } catch {
      // ignore
    }
  }

  if (!chosenAudioCodec) {
    return {
      supported: false,
      reason: 'Perangkat tidak mendukung encoder AAC WebCodecs (gunakan mode Server FFmpeg).',
    };
  }

  return {
    supported: true,
    videoCodec: chosenVideoCodec,
    audioCodec: chosenAudioCodec,
  };
}

interface PreparedShot {
  url: string;
  mediaType: 'image' | 'video';
  motion: string;
  speaker?: string;
  line_id?: string;
  is_text_card?: boolean;
  text_card_headline?: string;
  speech_bubbles?: SpeechBubbleItem[];
}

interface PreparedLine {
  line_id?: string;
  speaker?: string;
  text: string;
  audio_url?: string;
  audioBuffer?: AudioBuffer | null;
  durationSec: number;
  startInSeg: number;
  endInSeg: number;
}

interface PreparedSegment {
  id: string;
  badge: string;
  sfx_id?: string;
  sfx_timing?: 'start' | 'middle' | 'end';
  sfx_volume?: number;
  transition: string;
  cameraShake: boolean;
  lines: PreparedLine[];
  shots: PreparedShot[];
  shotSlices: Array<{ shot: PreparedShot; start: number; end: number; duration: number }>;
  startSec: number;
  endSec: number;
  durationSec: number;
}

function estimateSilentDuration(text: string): number {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(2.6, Math.min(8.5, Math.round(words * 0.36 * 10) / 10));
}

async function fetchAndDecodeAudio(
  ctx: BaseAudioContext,
  url: string | undefined,
  cache: Map<string, AudioBuffer | null>,
): Promise<AudioBuffer | null> {
  if (!url || !url.trim()) return null;
  const cleanUrl = url.trim();
  if (cache.has(cleanUrl)) {
    return cache.get(cleanUrl) ?? null;
  }
  try {
    const res = await fetch(cleanUrl);
    if (!res.ok) {
      cache.set(cleanUrl, null);
      return null;
    }
    const arrayBuf = await res.arrayBuffer();
    if (arrayBuf.byteLength < 128) {
      cache.set(cleanUrl, null);
      return null;
    }
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    cache.set(cleanUrl, decoded);
    return decoded;
  } catch {
    cache.set(cleanUrl, null);
    return null;
  }
}

async function loadImageAsset(
  url: string,
  cache: Map<string, HTMLImageElement | null>,
): Promise<HTMLImageElement | null> {
  if (!url) return null;
  if (cache.has(url)) return cache.get(url) ?? null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    const timer = window.setTimeout(() => {
      cache.set(url, null);
      resolve(null);
    }, 15_000);
    img.onload = () => {
      window.clearTimeout(timer);
      cache.set(url, img);
      resolve(img);
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      cache.set(url, null);
      resolve(null);
    };
    img.src = url;
  });
}

async function loadVideoAsset(
  url: string,
  cache: Map<string, HTMLVideoElement | null>,
): Promise<HTMLVideoElement | null> {
  if (!url) return null;
  if (cache.has(url)) return cache.get(url) ?? null;
  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    const timer = window.setTimeout(() => {
      cache.set(url, null);
      resolve(null);
    }, 20_000);
    video.onloadeddata = () => {
      window.clearTimeout(timer);
      cache.set(url, video);
      resolve(video);
    };
    video.onerror = () => {
      window.clearTimeout(timer);
      cache.set(url, null);
      resolve(null);
    };
    video.src = url;
    video.load();
  });
}

async function seekVideoElement(
  video: HTMLVideoElement,
  targetTime: number,
): Promise<void> {
  const dur = Number.isFinite(video.duration) && video.duration > 0.05 ? video.duration : 0;
  const safeTime = dur > 0 ? Math.max(0, targetTime % dur) : 0;
  if (Math.abs(video.currentTime - safeTime) <= 0.016 && video.readyState >= 2) {
    return;
  }
  await new Promise<void>((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      resolve();
    };
    const timer = window.setTimeout(finish, 900);
    video.addEventListener('seeked', finish, { once: true });
    try {
      video.currentTime = safeTime;
    } catch {
      finish();
    }
  });
}

function drawCoverMedia(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  outW: number,
  outH: number,
  motion: string,
  progress: number,
  cameraShake: boolean,
  elapsedInShot: number,
  blurForCard: boolean,
) {
  if (!srcW || !srcH) return;
  const p = Math.max(0, Math.min(1, progress));
  let scale = 1.0 + 0.08 * p;
  let panX = 0.5;
  let panY = 0.5;

  if (motion === 'slow_zoom_out') {
    scale = 1.08 - 0.08 * p;
  } else if (motion === 'pan_left') {
    scale = 1.08;
    panX = 1 - p;
  } else if (motion === 'pan_right') {
    scale = 1.08;
    panX = p;
  } else if (motion === 'static') {
    scale = 1.0;
  }

  if (cameraShake && elapsedInShot < 0.5) {
    const decay = Math.exp(-elapsedInShot * 7.5);
    panX = Math.max(0, Math.min(1, panX + Math.sin(elapsedInShot * 42) * 0.08 * decay));
    panY = Math.max(0, Math.min(1, panY + Math.cos(elapsedInShot * 37) * 0.06 * decay));
  }

  const coverRatio = Math.max(outW / srcW, outH / srcH);
  const drawW = srcW * coverRatio * scale;
  const drawH = srcH * coverRatio * scale;
  const maxShiftX = Math.max(0, drawW - outW);
  const maxShiftY = Math.max(0, drawH - outH);
  const dx = -maxShiftX * panX;
  const dy = -maxShiftY * panY;

  ctx.save();
  if (blurForCard) {
    ctx.filter = 'blur(18px) brightness(0.62) saturate(0.85)';
  }
  ctx.drawImage(source, dx, dy, drawW, drawH);
  ctx.restore();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 3,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const candidate = current ? `${current} ${w}` : w;
    if (ctx.measureText(candidate).width > maxWidth && current) {
      lines.push(current);
      current = w;
      if (lines.length >= maxLines - 1) {
        break;
      }
    } else {
      current = candidate;
    }
  }
  const consumedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
  const remainder = words.slice(consumedWords).join(' ');
  if (remainder) {
    lines.push(remainder);
  }
  return lines.slice(0, maxLines);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

async function encodeMixedAudioBuffer(
  audioBuffer: AudioBuffer,
  audioCodec: string,
  onProgress?: (pct: number) => void,
): Promise<{
  chunks: Array<{ chunk: EncodedAudioChunk; meta?: EncodedAudioChunkMetadata }>;
}> {
  const chunks: Array<{ chunk: EncodedAudioChunk; meta?: EncodedAudioChunkMetadata }> = [];
  let encoderErr: Error | null = null;
  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => {
      chunks.push({ chunk, meta });
    },
    error: (err) => {
      encoderErr = err instanceof Error ? err : new Error(String(err));
    },
  });

  audioEncoder.configure({
    codec: audioCodec,
    sampleRate: audioBuffer.sampleRate,
    numberOfChannels: 2,
    bitrate: 128_000,
  });

  const totalFrames = audioBuffer.length;
  const chunkSize = 1024 * 4;
  const left = audioBuffer.getChannelData(0);
  const right = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : left;

  for (let offset = 0; offset < totalFrames; offset += chunkSize) {
    if (encoderErr) throw encoderErr;
    const frames = Math.min(chunkSize, totalFrames - offset);
    const planar = new Float32Array(frames * 2);
    planar.set(left.subarray(offset, offset + frames), 0);
    planar.set(right.subarray(offset, offset + frames), frames);

    const data = new AudioData({
      format: 'f32-planar',
      sampleRate: audioBuffer.sampleRate,
      numberOfFrames: frames,
      numberOfChannels: 2,
      timestamp: Math.round((offset / audioBuffer.sampleRate) * 1_000_000),
      data: planar,
    });
    audioEncoder.encode(data);
    data.close();

    if (audioEncoder.encodeQueueSize > 16) {
      await audioEncoder.flush();
    }
    if (onProgress && (offset & (chunkSize * 16 - 1)) === 0) {
      onProgress(Math.min(1, offset / Math.max(1, totalFrames)));
    }
  }

  await audioEncoder.flush();
  audioEncoder.close();
  if (encoderErr) throw encoderErr;
  return { chunks };
}

export async function renderVideoInBrowserGpu(
  options: BrowserRenderOptions,
  onProgress?: (progress: RenderProgressUpdate) => void,
): Promise<BrowserRenderOutput> {
  const {
    project,
    selectedSceneIds,
    includeHook,
    showSubtitles,
    showBadge,
    showWatermark,
    includeSfx = true,
    previewMaxSec,
  } = options;

  const aspectRatio: VideoAspectRatio = project.aspect_ratio === '9:16' ? '9:16' : '16:9';
  const isVertical = aspectRatio === '9:16';
  const outW = isVertical ? 720 : 1280;
  const outH = isVertical ? 1280 : 720;
  const fps = 30;

  const cap = await detectBrowserRenderCapability(aspectRatio);
  if (!cap.supported || !cap.videoCodec || !cap.audioCodec) {
    throw new Error(cap.reason || 'WebCodecs GPU tidak tersedia di browser ini.');
  }

  const selectedSet = new Set(selectedSceneIds);
  const scenesToRender: StoryScene[] =
    selectedSet.size > 0
      ? selectedSceneIds
          .map((id) => project.scenes.find((s) => s.scene_id === id))
          .filter((s): s is StoryScene => Boolean(s))
      : project.scenes.filter((s) => s.track === 'main_spine');

  if (scenesToRender.length === 0) {
    throw new Error('Minimal 1 adegan diperlukan untuk render.');
  }

  onProgress?.({
    status: 'running',
    percent: 4,
    stageLabel: 'Mode Cepat (GPU): memuat gambar, klip video & audio VO...',
  });

  const sampleRate = 44100;
  const decodeCtx = new OfflineAudioContext(2, sampleRate, sampleRate);
  const audioCache = new Map<string, AudioBuffer | null>();
  const imageCache = new Map<string, HTMLImageElement | null>();
  const videoCache = new Map<string, HTMLVideoElement | null>();

  const rawDirector = project.video_director;
  const directorEnabled = Boolean(rawDirector?.enabled);
  const effectiveTheme = resolveEffectiveTheme(rawDirector, project.delivery_style);
  const themeMeta = DIRECTOR_THEMES[effectiveTheme];
  const langMeta = getLanguageMeta(project.language);
  const isRtl = project.language === 'ar';
  const subStyle = { ...DEFAULT_VIDEO_SUBTITLE_STYLE, ...(project.subtitle_style || {}) };
  const fontMeta = getSubtitleFontMeta(subStyle.font_preset);

  const planMap = new Map<string, { transition?: string; camera_shake?: boolean }>();
  if (Array.isArray(rawDirector?.plan_items)) {
    for (const item of rawDirector.plan_items) {
      if (item?.scene_id) {
        planMap.set(item.scene_id, {
          transition: item.transition,
          camera_shake: item.camera_shake,
        });
      }
    }
  }

  const segments: PreparedSegment[] = [];
  let cursor = 0;
  let audioLinesUsed = 0;
  let silentLinesCount = 0;
  let sfxUsedCount = 0;

  const pushRawSegment = async (spec: {
    id: string;
    badge: string;
    sfx_id?: string;
    sfx_timing?: 'start' | 'middle' | 'end';
    sfx_volume?: number;
    transition: string;
    cameraShake: boolean;
    rawLines: Array<{ line_id?: string; speaker?: string; text: string; audio_url?: string }>;
    rawShots: PreparedShot[];
  }) => {
    const lines: PreparedLine[] = [];
    let segDur = 0;
    for (const l of spec.rawLines.length > 0 ? spec.rawLines : [{ text: '' }]) {
      const buf = await fetchAndDecodeAudio(decodeCtx, l.audio_url, audioCache);
      let dur: number;
      if (buf) {
        audioLinesUsed += 1;
        dur = buf.duration + 0.42;
      } else {
        silentLinesCount += 1;
        dur = estimateSilentDuration(l.text);
      }
      lines.push({
        line_id: l.line_id,
        speaker: l.speaker,
        text: l.text,
        audio_url: l.audio_url,
        audioBuffer: buf,
        durationSec: dur,
        startInSeg: segDur,
        endInSeg: segDur + dur,
      });
      segDur += dur;
    }

    const shots = spec.rawShots;
    const shotSlices: PreparedSegment['shotSlices'] = [];
    if (shots.length > 0) {
      const timeline = buildSceneShotTimeline(
        lines.map((l) => ({ line_id: l.line_id, speaker: l.speaker as never })),
        shots.map((sh) => ({ speaker: sh.speaker as never, line_id: sh.line_id })),
        lines.map((l) => l.durationSec),
      );
      let sCursor = 0;
      for (const sl of timeline) {
        const sh = shots[sl.shotIndex] || shots[0];
        const prev = shotSlices[shotSlices.length - 1];
        if (prev && prev.shot.url === sh.url && prev.shot.motion === sh.motion) {
          prev.end += sl.durationSec;
          prev.duration += sl.durationSec;
        } else {
          shotSlices.push({
            shot: sh,
            start: sCursor,
            end: sCursor + sl.durationSec,
            duration: sl.durationSec,
          });
        }
        sCursor += sl.durationSec;
      }
      if (shotSlices.length > 0) {
        shotSlices[shotSlices.length - 1].end = segDur;
      }
    }

    segments.push({
      id: spec.id,
      badge: spec.badge,
      sfx_id: spec.sfx_id,
      sfx_timing: spec.sfx_timing,
      sfx_volume: spec.sfx_volume,
      transition: spec.transition,
      cameraShake: spec.cameraShake,
      lines,
      shots,
      shotSlices,
      startSec: cursor,
      endSec: cursor + segDur,
      durationSec: segDur,
    });
    cursor += segDur;
  };

  if (includeHook && project.hook_tts?.text?.trim()) {
    const firstUploaded = scenesToRender[0] ? getSceneUploadedImages(scenesToRender[0]) : [];
    const hookShots: PreparedShot[] = project.hook_tts.image_url
      ? [{
          url: project.hook_tts.image_url,
          mediaType: 'image',
          motion: 'slow_zoom_in',
          speaker: project.hook_tts.speaker,
        }]
      : firstUploaded[0]?.image_url
      ? [
          {
            url: firstUploaded[0].image_url,
            mediaType: isVideoMediaUrl(firstUploaded[0].image_url, firstUploaded[0].media_type)
              ? 'video'
              : 'image',
            motion: 'slow_zoom_in',
            speaker: project.hook_tts.speaker,
          },
        ]
      : [];
    await pushRawSegment({
      id: 'hook_intro',
      badge: langMeta.hookBadge,
      transition: 'fade',
      cameraShake: false,
      rawLines: [
        {
          line_id: 'hook_tts',
          speaker: project.hook_tts.speaker || 'char_a',
          text: project.hook_tts.text,
          audio_url: project.hook_tts.audio_url,
        },
      ],
      rawShots: hookShots,
    });
  }

  for (let i = 0; i < scenesToRender.length; i++) {
    const sc = scenesToRender[i];
    if (previewMaxSec && cursor >= previewMaxSec + 1.5) break;
    const uploaded = getSceneUploadedImages(sc);
    const preparedShots: PreparedShot[] = uploaded.map((u) => ({
      url: u.image_url!,
      mediaType: isVideoMediaUrl(u.image_url, u.media_type) ? 'video' : 'image',
      motion: u.camera_motion || sc.camera_motion || 'slow_zoom_in',
      speaker: u.speaker,
      line_id: u.line_id,
      is_text_card: u.is_text_card ?? (u.id === 'primary' ? sc.is_text_card : false),
      text_card_headline:
        u.text_card_headline ?? (u.id === 'primary' ? sc.text_card_headline : undefined),
      speech_bubbles:
        u.speech_bubbles ?? (u.id === 'primary' ? sc.speech_bubbles : undefined),
    }));
    const dirMeta = planMap.get(sc.scene_id);
    await pushRawSegment({
      id: sc.scene_id,
      badge: sc.badge || '',
      sfx_id: sc.sfx_id,
      sfx_timing: sc.sfx_timing,
      sfx_volume: sc.sfx_volume,
      transition: directorEnabled ? dirMeta?.transition || 'fade' : 'fade',
      cameraShake: Boolean(
        directorEnabled &&
          rawDirector?.enable_transitions_motion !== false &&
          dirMeta?.camera_shake,
      ),
      rawLines: sc.lines.map((l) => ({
        line_id: l.line_id,
        speaker: l.speaker,
        text: l.text,
        audio_url: l.audio_url,
      })),
      rawShots: preparedShots,
    });
    const loadPct = 4 + Math.round(((i + 1) / Math.max(1, scenesToRender.length)) * 14);
    onProgress?.({
      status: 'running',
      percent: loadPct,
      stageLabel: `Mode Cepat (GPU): menyiapkan aset adegan ${i + 1}/${scenesToRender.length}...`,
    });
  }

  // Preload all visual assets (images & video clips) in parallel batches
  const uniqueShots = new Map<string, 'image' | 'video'>();
  for (const seg of segments) {
    for (const sh of seg.shots) {
      uniqueShots.set(sh.url, sh.mediaType);
    }
  }
  await Promise.all(
    Array.from(uniqueShots.entries()).map(([url, kind]) =>
      kind === 'video' ? loadVideoAsset(url, videoCache) : loadImageAsset(url, imageCache),
    ),
  );

  // Preload SFX & BGM
  const sfxBuffers = new Map<string, AudioBuffer | null>();
  if (includeSfx) {
    const sfxIds = Array.from(
      new Set(segments.map((s) => s.sfx_id).filter((id): id is string => Boolean(id && id !== 'none'))),
    );
    await Promise.all(
      sfxIds.map(async (id) => {
        const url = getSfxAudioUrl(id);
        const buf = await fetchAndDecodeAudio(decodeCtx, url, audioCache);
        sfxBuffers.set(id, buf);
      }),
    );
  }
  const bgmUrl = project.video_bgm?.audio_url;
  const bgmBuffer = bgmUrl ? await fetchAndDecodeAudio(decodeCtx, bgmUrl, audioCache) : null;

  const totalDuration = previewMaxSec ? Math.min(previewMaxSec, cursor) : Math.max(0.5, cursor);
  const totalVideoFrames = Math.max(1, Math.ceil(totalDuration * fps));

  // 1. Offline Audio Mix (VO + SFX + BGM + soft peak limiter)
  onProgress?.({
    status: 'running',
    percent: 22,
    stageLabel: 'Mode Cepat (GPU): meracik audio VO, SFX & musik latar...',
  });

  const audioTotalSamples = Math.max(sampleRate, Math.ceil(totalDuration * sampleRate));
  const mixCtx = new OfflineAudioContext(2, audioTotalSamples, sampleRate);
  const masterComp = mixCtx.createDynamicsCompressor();
  masterComp.threshold.value = -10;
  masterComp.knee.value = 18;
  masterComp.ratio.value = 6;
  masterComp.attack.value = 0.005;
  masterComp.release.value = 0.12;
  masterComp.connect(mixCtx.destination);

  const voBus = mixCtx.createGain();
  voBus.gain.value = 1.0;
  voBus.connect(masterComp);

  const voIntervals: Array<{ start: number; end: number }> = [];
  for (const seg of segments) {
    for (const line of seg.lines) {
      if (!line.audioBuffer) continue;
      const absStart = seg.startSec + line.startInSeg;
      if (absStart >= totalDuration) continue;
      const src = mixCtx.createBufferSource();
      src.buffer = line.audioBuffer;
      src.connect(voBus);
      src.start(absStart);
      voIntervals.push({ start: absStart, end: absStart + line.audioBuffer.duration });
    }
  }

  // Schedule SFX with balanced gain & subtle ducking
  if (includeSfx) {
    for (const seg of segments) {
      if (!seg.sfx_id || seg.startSec >= totalDuration) continue;
      const sfxBuf = sfxBuffers.get(seg.sfx_id);
      if (!sfxBuf) continue;
      sfxUsedCount += 1;
      const preset = getSfxPreset(seg.sfx_id);
      const timing = seg.sfx_timing || 'start';
      const isAmbience = AMBIENCE_SFX_IDS.has(seg.sfx_id) && timing === 'start';
      const baseVol = Math.max(0.05, Math.min(1, seg.sfx_volume ?? preset?.defaultVolume ?? 0.34));
      const gainVal = isAmbience ? Math.min(0.28, baseVol * 0.42) : Math.min(0.65, baseVol * 0.65);

      const src = mixCtx.createBufferSource();
      src.buffer = sfxBuf;
      const g = mixCtx.createGain();
      g.gain.value = gainVal;
      src.connect(g);
      g.connect(masterComp);

      if (isAmbience) {
        src.loop = true;
        const stopAt = Math.min(totalDuration, seg.endSec);
        g.gain.setValueAtTime(0.001, seg.startSec);
        g.gain.linearRampToValueAtTime(gainVal, seg.startSec + 0.25);
        g.gain.setValueAtTime(gainVal, Math.max(seg.startSec + 0.3, stopAt - 0.35));
        g.gain.linearRampToValueAtTime(0.001, stopAt);
        src.start(seg.startSec);
        src.stop(stopAt);
      } else {
        let startAt = seg.startSec + 0.03;
        if (timing === 'middle') {
          startAt = seg.startSec + Math.max(0.1, seg.durationSec * 0.46 - Math.min(sfxBuf.duration, 2.0) * 0.35);
        } else if (timing === 'end') {
          startAt = seg.startSec + Math.max(0.1, seg.durationSec - Math.min(sfxBuf.duration, 1.4) - 0.12);
        }
        if (startAt < totalDuration) {
          src.start(startAt);
        }
      }
    }
  }

  // Schedule BGM with smooth auto-ducking during VO lines
  if (bgmBuffer) {
    const bgmSrc = mixCtx.createBufferSource();
    bgmSrc.buffer = bgmBuffer;
    bgmSrc.loop = true;
    const bgmGain = mixCtx.createGain();
    const userVolPct = Math.max(0, Math.min(100, Number(project.video_bgm?.volume ?? 15)));
    const fullGain = Math.max(0.02, Math.min(0.65, (userVolPct / 100) * 0.65));
    const duckGain = project.video_bgm?.auto_ducking !== false ? fullGain * 0.38 : fullGain;

    bgmGain.gain.setValueAtTime(0.001, 0);
    bgmGain.gain.linearRampToValueAtTime(fullGain, Math.min(0.8, totalDuration));
    if (project.video_bgm?.auto_ducking !== false) {
      for (const iv of voIntervals) {
        if (iv.start >= totalDuration) break;
        const s = Math.max(0.05, iv.start - 0.08);
        const e = Math.min(totalDuration - 0.1, iv.end + 0.18);
        if (e > s) {
          bgmGain.gain.setTargetAtTime(duckGain, s, 0.08);
          bgmGain.gain.setTargetAtTime(fullGain, e, 0.22);
        }
      }
    }
    const fadeStart = Math.max(0.1, totalDuration - 1.3);
    bgmGain.gain.setTargetAtTime(0.001, fadeStart, 0.35);

    bgmSrc.connect(bgmGain);
    bgmGain.connect(masterComp);
    bgmSrc.start(0);
    bgmSrc.stop(totalDuration);
  }

  const mixedAudioBuffer = await mixCtx.startRendering();

  // 2. Encode audio track ahead of muxing
  onProgress?.({
    status: 'running',
    percent: 28,
    stageLabel: 'Mode Cepat (GPU): mengompres audio AAC...',
  });
  const encodedAudio = await encodeMixedAudioBuffer(mixedAudioBuffer, cap.audioCodec);

  // 3. Setup MP4 Muxer + WebCodecs VideoEncoder
  const muxerTarget = new ArrayBufferTarget();
  const muxer = new Muxer({
    target: muxerTarget,
    video: {
      codec: 'avc',
      width: outW,
      height: outH,
      frameRate: fps,
    },
    audio: {
      codec: 'aac',
      numberOfChannels: 2,
      sampleRate,
    },
    fastStart: 'in-memory',
  });

  let videoEncodeErr: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      videoEncodeErr = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure({
    codec: cap.videoCodec,
    width: outW,
    height: outH,
    bitrate: isVertical ? 1_900_000 : 2_300_000,
    framerate: fps,
    latencyMode: 'quality',
    avc: { format: 'avc' },
  });

  const canvas = document.createElement('canvas');
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Browser tidak bisa membuat Canvas 2D untuk render video.');
  }

  const watermarkText = String(project.channel_watermark || '').trim();
  const crossfadeDur = directorEnabled && rawDirector?.enable_transitions_motion !== false ? 0.48 : 0.6;
  const needProgressBar = Boolean(directorEnabled && rawDirector?.enable_progress_bar !== false);
  const needHookCover = Boolean(directorEnabled && rawDirector?.enable_hook_cover);
  const needFollowCta = Boolean(
    directorEnabled && rawDirector?.enable_follow_cta !== false && !previewMaxSec,
  );
  const accentHex = themeMeta.accentHex;
  const subActiveColor = subStyle.follow_theme_color ? accentHex : subStyle.active_word_color || accentHex;

  const findSegmentAt = (t: number): PreparedSegment => {
    for (let i = 0; i < segments.length; i++) {
      if (t < segments[i].endSec || i === segments.length - 1) return segments[i];
    }
    return segments[segments.length - 1];
  };

  const renderShotLayer = async (
    seg: PreparedSegment,
    localTime: number,
    alpha = 1,
  ) => {
    const slices = seg.shotSlices;
    if (slices.length === 0) {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(0, 0, outW, outH);
      ctx.restore();
      return;
    }
    let sliceIdx = slices.length - 1;
    for (let k = 0; k < slices.length; k++) {
      if (localTime < slices[k].end || k === slices.length - 1) {
        sliceIdx = k;
        break;
      }
    }
    const curSlice = slices[sliceIdx];
    const drawSingleSlice = async (
      sl: PreparedSegment['shotSlices'][number],
      slAlpha: number,
      tInSeg: number,
    ) => {
      const sh = sl.shot;
      const elapsed = Math.max(0, tInSeg - sl.start);
      const prog = sl.duration > 0 ? elapsed / sl.duration : 0;
      ctx.save();
      ctx.globalAlpha = slAlpha;
      if (sh.mediaType === 'video') {
        const video = videoCache.get(sh.url);
        if (video && video.videoWidth > 0) {
          await seekVideoElement(video, elapsed);
          drawCoverMedia(
            ctx,
            video,
            video.videoWidth,
            video.videoHeight,
            outW,
            outH,
            'static',
            0,
            seg.cameraShake && sliceIdx === 0,
            elapsed,
            Boolean(sh.is_text_card),
          );
        } else {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, outW, outH);
        }
      } else {
        const img = imageCache.get(sh.url);
        if (img && img.naturalWidth > 0) {
          drawCoverMedia(
            ctx,
            img,
            img.naturalWidth,
            img.naturalHeight,
            outW,
            outH,
            sh.motion,
            prog,
            seg.cameraShake && sliceIdx === 0,
            elapsed,
            Boolean(sh.is_text_card),
          );
        } else {
          ctx.fillStyle = '#0f172a';
          ctx.fillRect(0, 0, outW, outH);
        }
      }
      if (sh.is_text_card) {
        const cardText = (sh.text_card_headline || seg.badge || 'MOMEN KUNCI')
          .trim()
          .toUpperCase()
          .slice(0, 48);
        ctx.save();
        ctx.fillStyle = 'rgba(2, 6, 23, 0.36)';
        ctx.fillRect(0, 0, outW, outH);
        const popScale = elapsed < 0.25 ? 0.88 + (elapsed / 0.25) * 0.14 : 1.0;
        ctx.translate(outW / 2, outH / 2);
        ctx.scale(popScale, popScale);
        ctx.font = `900 ${isVertical ? 48 : 54}px ${fontMeta.previewFontFamily}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const lines = wrapTextLines(ctx, cardText, outW * 0.8, 3);
        const lineH = isVertical ? 58 : 66;
        const startY = -((lines.length - 1) * lineH) / 2;
        ctx.lineWidth = 8;
        ctx.strokeStyle = 'rgba(9, 9, 11, 0.9)';
        ctx.fillStyle = '#FFFFFF';
        lines.forEach((ln, idx) => {
          ctx.strokeText(ln, 0, startY + idx * lineH);
          ctx.fillText(ln, 0, startY + idx * lineH);
        });
        ctx.fillStyle = accentHex;
        ctx.fillRect(-56, startY + (lines.length - 0.5) * lineH + 14, 112, 6);
        ctx.restore();
      }
      if (sh.speech_bubbles && sh.speech_bubbles.length > 0) {
        drawSpeechBubblesOnCanvas(
          ctx,
          sh.speech_bubbles,
          outW,
          outH,
          elapsed,
          isVertical,
        );
      }
      ctx.restore();
    };

    const elapsedInSlice = localTime - curSlice.start;
    const shotFade = Math.min(0.45, Math.max(0.2, curSlice.duration * 0.3));
    if (sliceIdx > 0 && elapsedInSlice < shotFade) {
      const prevSlice = slices[sliceIdx - 1];
      await drawSingleSlice(prevSlice, alpha, localTime);
      await drawSingleSlice(curSlice, alpha * (elapsedInSlice / shotFade), localTime);
    } else {
      await drawSingleSlice(curSlice, alpha, localTime);
    }
  };

  // Subtle film grade overlay matching AI Director theme
  const drawFilmGradeOverlay = () => {
    if (!directorEnabled || rawDirector?.enable_film_grade === false) return;
    ctx.save();
    if (effectiveTheme === 'science') {
      ctx.fillStyle = 'rgba(14, 165, 233, 0.04)';
      ctx.fillRect(0, 0, outW, outH);
    } else if (effectiveTheme === 'mystery') {
      ctx.fillStyle = 'rgba(15, 23, 42, 0.14)';
      ctx.fillRect(0, 0, outW, outH);
    } else if (effectiveTheme === 'cinematic') {
      ctx.fillStyle = 'rgba(245, 158, 11, 0.04)';
      ctx.fillRect(0, 0, outW, outH);
    }
    const grad = ctx.createRadialGradient(
      outW / 2,
      outH / 2,
      Math.min(outW, outH) * 0.35,
      outW / 2,
      outH / 2,
      Math.max(outW, outH) * 0.72,
    );
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, effectiveTheme === 'mystery' ? 'rgba(0,0,0,0.42)' : 'rgba(0,0,0,0.22)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, outW, outH);
    ctx.restore();
  };

  const drawBadgeAndWatermark = (seg: PreparedSegment) => {
    if (showBadge && seg.badge?.trim()) {
      ctx.save();
      const text = seg.badge.trim();
      ctx.font = `700 ${isVertical ? 22 : 20}px ui-sans-serif, system-ui, sans-serif`;
      const metrics = ctx.measureText(text);
      const padX = 16;
      const pillW = Math.min(outW * 0.62, metrics.width + padX * 2);
      const pillH = isVertical ? 42 : 38;
      const x = 24;
      const y = needProgressBar ? 28 : 22;
      drawRoundedRect(ctx, x, y, pillW, pillH, 8);
      ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
      ctx.fill();
      ctx.fillStyle = accentHex;
      ctx.fillRect(x, y + 6, 4, pillH - 12);
      ctx.fillStyle = '#FFFFFF';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(text, x + padX + 2, y + pillH / 2 + 1, pillW - padX * 2);
      ctx.restore();
    }

    if (showWatermark && watermarkText) {
      ctx.save();
      ctx.font = `600 ${isVertical ? 19 : 18}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      const x = outW - 24;
      const y = needProgressBar ? 30 : 24;
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(0,0,0,0.55)';
      ctx.strokeText(watermarkText, x, y);
      ctx.fillStyle = 'rgba(255,255,255,0.88)';
      ctx.fillText(watermarkText, x, y);
      ctx.restore();
    }
  };

  const drawSubtitleAt = (seg: PreparedSegment, localTime: number) => {
    if (!showSubtitles || subStyle.enabled === false) return;
    const line = seg.lines.find((l) => localTime >= l.startInSeg && localTime < l.endInSeg);
    if (!line || !line.text) return;
    const clean = stripVoExpressionTags(line.text).trim();
    if (!clean) return;
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length === 0) return;

    const wordsPerView = Math.max(2, Math.min(7, Number(subStyle.words_per_view || 3)));
    const relProgress =
      line.durationSec > 0 ? Math.max(0, Math.min(0.999, (localTime - line.startInSeg) / line.durationSec)) : 0;
    const activeWordGlobal = Math.floor(relProgress * words.length);
    const chunkStart = Math.floor(activeWordGlobal / wordsPerView) * wordsPerView;
    const chunkWords = words.slice(chunkStart, chunkStart + wordsPerView);
    const activeInChunk = activeWordGlobal - chunkStart;

    const fontPx = Math.round(
      (isVertical ? 34 : 30) * (Math.max(40, Math.min(130, subStyle.size_percent || 70)) / 70),
    );
    const outlinePx = Math.max(
      2,
      Math.round((subStyle.outline_percent ?? 20) * 0.22),
    );
    const posX = (Math.max(10, Math.min(90, subStyle.position_x ?? 50)) / 100) * outW;
    const posY = (Math.max(12, Math.min(92, subStyle.position_y ?? 86)) / 100) * outH;

    ctx.save();
    ctx.font = `${fontMeta.previewWeight} ${fontPx}px ${fontMeta.previewFontFamily}`;
    ctx.textBaseline = 'middle';
    ctx.direction = isRtl ? 'rtl' : 'ltr';

    const displayWords = subStyle.uppercase
      ? chunkWords.map((w) => w.toUpperCase())
      : chunkWords;
    const spaceW = ctx.measureText(' ').width;
    const wordWidths = displayWords.map((w) => ctx.measureText(w).width);
    const totalW =
      wordWidths.reduce((a, b) => a + b, 0) + spaceW * Math.max(0, displayWords.length - 1);

    if (subStyle.dark_background) {
      drawRoundedRect(
        ctx,
        posX - totalW / 2 - 18,
        posY - fontPx * 0.78,
        totalW + 36,
        fontPx * 1.56,
        12,
      );
      ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
      ctx.fill();
    }

    let cursorX = isRtl ? posX + totalW / 2 : posX - totalW / 2;
    ctx.textAlign = isRtl ? 'right' : 'left';
    ctx.lineJoin = 'round';
    ctx.lineWidth = outlinePx;
    ctx.strokeStyle = subStyle.outline_color || '#000000';

    for (let wIdx = 0; wIdx < displayWords.length; wIdx++) {
      const w = displayWords[wIdx];
      const wWidth = wordWidths[wIdx];
      const isActive = wIdx === activeInChunk;
      ctx.save();
      if (isActive && subStyle.pop_animation) {
        const cx = isRtl ? cursorX - wWidth / 2 : cursorX + wWidth / 2;
        ctx.translate(cx, posY);
        ctx.scale(1.08, 1.08);
        ctx.translate(-cx, -posY);
      }
      ctx.strokeText(w, cursorX, posY);
      ctx.fillStyle = isActive ? subActiveColor : subStyle.text_color || '#FFFFFF';
      ctx.fillText(w, cursorX, posY);
      ctx.restore();
      cursorX += isRtl ? -(wWidth + spaceW) : wWidth + spaceW;
    }
    ctx.restore();
  };

  const drawGlobalOverlays = (t: number) => {
    // Top progress bar
    if (needProgressBar && totalDuration > 0.5) {
      const barH = isVertical ? 7 : 5;
      ctx.fillStyle = 'rgba(0,0,0,0.4)';
      ctx.fillRect(0, 0, outW, barH);
      ctx.fillStyle = accentHex;
      ctx.fillRect(0, 0, outW * Math.min(1, t / totalDuration), barH);
    }

    // Hook cover title (0 – 2.3s)
    if (needHookCover && t < 2.35 && totalDuration >= 2.2) {
      const title = (rawDirector?.hook_cover_title || project.project_title || '')
        .trim()
        .toUpperCase();
      if (title) {
        const alpha = t < 0.15 ? t / 0.15 : t > 2.0 ? Math.max(0, (2.35 - t) / 0.35) : 1;
        ctx.save();
        ctx.globalAlpha = alpha;
        const grad = ctx.createLinearGradient(0, 0, 0, outH * 0.42);
        grad.addColorStop(0, 'rgba(9, 9, 11, 0.78)');
        grad.addColorStop(1, 'rgba(9, 9, 11, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, outW, outH * 0.42);

        ctx.font = `900 ${isVertical ? 46 : 52}px ui-sans-serif, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const lines = wrapTextLines(ctx, title, outW * 0.84, 3);
        const topY = outH * (isVertical ? 0.2 : 0.24);
        const lh = isVertical ? 54 : 60;
        ctx.lineWidth = 8;
        ctx.strokeStyle = 'rgba(9, 9, 11, 0.9)';
        ctx.fillStyle = '#FFFFFF';
        lines.forEach((ln, idx) => {
          ctx.strokeText(ln, outW / 2, topY + idx * lh);
          ctx.fillText(ln, outW / 2, topY + idx * lh);
        });
        const sub = (rawDirector?.hook_cover_subtitle || '').trim().toUpperCase();
        if (sub) {
          ctx.font = `800 ${isVertical ? 22 : 24}px ui-sans-serif, system-ui, sans-serif`;
          ctx.lineWidth = 5;
          ctx.fillStyle = accentHex;
          ctx.strokeText(sub, outW / 2, topY + lines.length * lh + 12);
          ctx.fillText(sub, outW / 2, topY + lines.length * lh + 12);
        }
        ctx.restore();
      }
    }

    // Follow CTA End-Screen (last 3.0s)
    if (needFollowCta && totalDuration >= 4.0 && t >= totalDuration - 3.0) {
      const rem = totalDuration - t;
      const inT = 3.0 - rem;
      const alpha = inT < 0.22 ? inT / 0.22 : rem < 0.18 ? rem / 0.18 : 1;
      const pulse = 1 + Math.sin(inT * 5.2) * 0.04;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
      const panelW = outW * (isVertical ? 0.84 : 0.56);
      const panelH = outH * (isVertical ? 0.24 : 0.34);
      const px = (outW - panelW) / 2;
      const py = (outH - panelH) / 2;
      drawRoundedRect(ctx, px, py, panelW, panelH, 16);
      ctx.fillStyle = 'rgba(11, 17, 32, 0.86)';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = accentHex;
      ctx.stroke();

      const qText = (rawDirector?.follow_cta_question || 'SUDAH PAHAM CERITANYA?').toUpperCase();
      ctx.font = `800 ${isVertical ? 26 : 30}px ui-sans-serif, system-ui, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(qText, outW / 2, outH / 2 - 36, panelW - 32);

      const btnW = isVertical ? 240 : 260;
      const btnH = 54;
      ctx.save();
      ctx.translate(outW / 2, outH / 2 + 34);
      ctx.scale(pulse, pulse);
      drawRoundedRect(ctx, -btnW / 2, -btnH / 2, btnW, btnH, 10);
      ctx.fillStyle = accentHex;
      ctx.fill();
      ctx.font = `900 ${isVertical ? 24 : 26}px ui-sans-serif, system-ui, sans-serif`;
      ctx.fillStyle = '#09090B';
      ctx.fillText((rawDirector?.follow_cta_button || '+ FOLLOW').toUpperCase(), 0, 1);
      ctx.restore();
      ctx.restore();
    }
  };

  // 4. Encode video frames with hardware-accelerated WebCodecs
  let lastReportedPct = 28;
  for (let f = 0; f < totalVideoFrames; f++) {
    if (videoEncodeErr) throw videoEncodeErr;
    const t = f / fps;
    const seg = findSegmentAt(t);
    const localTime = Math.max(0, t - seg.startSec);
    const segIdx = segments.indexOf(seg);

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, outW, outH);

    // Crossfade between consecutive segments
    if (segIdx > 0 && localTime < crossfadeDur) {
      const prevSeg = segments[segIdx - 1];
      const frac = localTime / crossfadeDur;
      if (seg.transition === 'fadewhite') {
        await renderShotLayer(prevSeg, prevSeg.durationSec - 0.02, 1);
        await renderShotLayer(seg, localTime, frac);
        ctx.save();
        ctx.fillStyle = `rgba(255,255,255,${Math.sin(frac * Math.PI) * 0.45})`;
        ctx.fillRect(0, 0, outW, outH);
        ctx.restore();
      } else {
        await renderShotLayer(prevSeg, prevSeg.durationSec - 0.02, 1);
        await renderShotLayer(seg, localTime, frac);
      }
    } else {
      await renderShotLayer(seg, localTime, 1);
    }

    drawFilmGradeOverlay();
    drawBadgeAndWatermark(seg);
    drawSubtitleAt(seg, localTime);
    drawGlobalOverlays(t);

    const frame = new VideoFrame(canvas, {
      timestamp: Math.round((f * 1_000_000) / fps),
      duration: Math.round(1_000_000 / fps),
    });
    const isKeyFrame = f % (fps * 2) === 0;
    videoEncoder.encode(frame, { keyFrame: isKeyFrame });
    frame.close();

    // Backpressure guard so memory stays flat even on 5-minute renders
    if (videoEncoder.encodeQueueSize > 8) {
      await videoEncoder.flush();
    } else if ((f & 15) === 15) {
      await new Promise<void>((r) => setTimeout(r, 0));
    }

    const pct = 30 + Math.round((f / totalVideoFrames) * 64);
    if (pct > lastReportedPct) {
      lastReportedPct = pct;
      onProgress?.({
        status: 'running',
        percent: pct,
        stageLabel: `Mode Cepat (GPU): merender frame ${f + 1}/${totalVideoFrames} (${seg.id})...`,
      });
    }
  }

  onProgress?.({
    status: 'running',
    percent: 96,
    stageLabel: 'Mode Cepat (GPU): memfinalisasi MP4 faststart...',
  });

  await videoEncoder.flush();
  videoEncoder.close();
  if (videoEncodeErr) throw videoEncodeErr;

  for (const item of encodedAudio.chunks) {
    muxer.addAudioChunk(item.chunk, item.meta);
  }

  muxer.finalize();
  const buffer = muxerTarget.buffer;
  const blob = new Blob([buffer], { type: 'video/mp4' });

  // Clean up temporary video elements
  videoCache.forEach((v) => {
    if (v) {
      v.pause();
      v.removeAttribute('src');
      v.load();
    }
  });

  return {
    blob,
    resultMeta: {
      durationSec: Math.round(totalDuration * 10) / 10,
      fileSizeBytes: blob.size,
      scenesRendered: segments.length,
      aspectRatio,
      audioLinesUsed,
      silentLinesCount,
      totalLinesRendered: audioLinesUsed + silentLinesCount,
      sfxUsedCount,
    },
  };
}
