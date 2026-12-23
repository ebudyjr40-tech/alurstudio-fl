import 'dotenv/config';
import { keyPool, loadStoredEnv } from './server/keyPool';
import { cloudflareRunWithFailover, elevenLabsFetchWithFailover } from './server/failover';
import { NexabotError, submitNexabotVideo } from './server/nexabot';
import { registerSettingsRoutes } from './server/settingsRoutes';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import crypto from 'crypto';
import zlib from 'zlib';
import { createRequire } from 'module';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  VideoBgmConfig,
  VideoDirectorItem,
  VideoDirectorSettings,
  VideoSubtitleStyle,
} from './src/types/project';
import {
  buildFilmGradeFilter,
  buildGlobalPostAssContent,
  buildSegmentAssContent,
  ensureMicroSfxWav,
  getThemeAccentHex,
  hexToFfmpegColor,
  normalizeKineticStyle,
  normalizeMicroSfxList,
  normalizeTransitionId,
  resolveConcreteTheme,
  type SegmentShotTextCardWindow,
} from './server/videoEffects.ts';

const nodeRequire = createRequire(import.meta.url);

const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = process.cwd();
const WORKSPACE_DIR = path.resolve(ROOT_DIR, '.workspace');
const IMAGES_DIR = path.resolve(WORKSPACE_DIR, 'images');
const VIDEOS_DIR = path.resolve(WORKSPACE_DIR, 'videos');
const AUDIO_DIR = path.resolve(WORKSPACE_DIR, 'audio');
const SFX_DIR = path.resolve(WORKSPACE_DIR, 'sfx');
const REAL_SFX_DIR = path.resolve(SFX_DIR, 'real_v1');
const CUSTOM_SFX_DIR = path.resolve(SFX_DIR, 'custom');
const MICRO_SFX_DIR = path.resolve(SFX_DIR, 'micro_v1');
const BGM_DIR = path.resolve(WORKSPACE_DIR, 'bgm');
const RENDERS_DIR = path.resolve(WORKSPACE_DIR, 'renders');
const TMP_DIR = path.resolve(WORKSPACE_DIR, 'tmp');

for (const dir of [
  WORKSPACE_DIR,
  IMAGES_DIR,
  VIDEOS_DIR,
  AUDIO_DIR,
  SFX_DIR,
  REAL_SFX_DIR,
  CUSTOM_SFX_DIR,
  MICRO_SFX_DIR,
  BGM_DIR,
  RENDERS_DIR,
  TMP_DIR,
]) {
  fs.mkdirSync(dir, { recursive: true });
}

loadStoredEnv(WORKSPACE_DIR);
keyPool.init(WORKSPACE_DIR);

function getGeminiClient(apiVersion?: string): GoogleGenAI {
  const entry = keyPool.pick('gemini');
  const apiKey = entry?.value;
  if (!apiKey) {
    throw new Error(
      'Belum ada API key Gemini yang aktif. Tambahkan key di menu Setting Env.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isRetryableGeminiError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  return (
    raw.includes('503') ||
    raw.includes('500') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('INTERNAL') ||
    raw.includes('DEADLINE_EXCEEDED') ||
    lower.includes('high demand') ||
    lower.includes('overloaded') ||
    raw.includes('429') ||
    raw.includes('RESOURCE_EXHAUSTED') ||
    raw.includes('ECONNRESET') ||
    raw.includes('ECONNREFUSED') ||
    raw.includes('ETIMEDOUT') ||
    raw.includes('GEMINI_ATTEMPT_TIMEOUT') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('aborted') ||
    lower.includes('aborterror') ||
    lower.includes('socket hang up') ||
    lower.includes('fetch failed')
  );
}

/**
 * Jalankan panggilan Gemini dengan pindah ke key lain jika kena kuota (429)
 * atau key ditolak (401/403). Key bermasalah masuk cooldown di keyPool.
 */
async function withGeminiFailover<T>(fn: (ai: GoogleGenAI) => Promise<T>): Promise<T> {
  const tried: string[] = [];
  let lastErr: unknown = null;
  for (let i = 0; i < Math.max(1, keyPool.count('gemini')); i += 1) {
    const entry = keyPool.pick('gemini', tried);
    if (!entry?.value) break;
    tried.push(entry.id);
    const ai = new GoogleGenAI({
      apiKey: entry.value,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    try {
      const out = await fn(ai);
      keyPool.markOk('gemini', entry.id);
      return out;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        keyPool.markFailure('gemini', entry.id, msg, 10 * 60_000);
      } else if (/401|403|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
        keyPool.markFailure('gemini', entry.id, msg, 24 * 60 * 60_000);
      } else {
        throw err;
      }
    }
  }
  if (lastErr) throw lastErr;
  throw new Error('Tidak ada API key Gemini yang aktif. Tambahkan key di menu Setting Env.');
}

function formatGeminiError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  if (
    raw.includes('GEMINI_ATTEMPT_TIMEOUT') ||
    lower.includes('deadline_exceeded') ||
    lower.includes('timed out') ||
    (err instanceof Error && err.name === 'AbortError')
  ) {
    return 'Waktu tunggu respons model Gemini habis setelah mencoba cadangan model. Silakan klik lagi sebentar lagi.';
  }

  let parsedMessage = raw;
  let code: number | undefined;
  let status = '';

  try {
    const obj = JSON.parse(raw);
    if (obj?.error) {
      parsedMessage = obj.error.message || raw;
      code = obj.error.code;
      status = obj.error.status || '';
    }
  } catch {
    // Raw message is already plain text
  }

  if (
    code === 503 ||
    status === 'UNAVAILABLE' ||
    parsedMessage.toLowerCase().includes('high demand')
  ) {
    return 'Server model Gemini sedang mengalami lonjakan trafik sementara (503). Sistem sudah mencoba ulang dan cadangan model—mohon klik lagi beberapa detik kemudian.';
  }
  if (code === 429 || status === 'RESOURCE_EXHAUSTED') {
    return 'Batas kuota Gemini API sementara tercapai (429). Tunggu sebentar atau periksa paket API key di menu Setting Env.';
  }
  if (
    code === 403 ||
    status === 'PERMISSION_DENIED' ||
    parsedMessage.includes('API_KEY_INVALID')
  ) {
    return 'Kunci GEMINI_API_KEY tidak valid atau tidak memiliki izin. Silakan periksa di menu Setting Env.';
  }
  return parsedMessage || fallback;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const TEXT_MODEL_FALLBACK_CHAIN = [
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
] as const;

// Cek nama model yang tersedia di akun ini di AI Studio sebelum deploy.
const GEMINI_IMAGE_MODEL = 'gemini-3.1-flash-lite-image';

// Track temporary upstream 503/timeout spikes per model so subsequent requests route straight to a healthy model
const modelCooldownUntil = new Map<string, number>();

interface TextFallbackOptions {
  perAttemptTimeoutMs?: number;
  fastFallbackThinkingLevel?: ThinkingLevel;
  retryLastModel?: number;
  onFallbackModel?: (nextModel: string) => void;
}

async function generateTextWithFallback(
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  options?: TextFallbackOptions,
) {
  const ai = getGeminiClient('v1beta');
  let lastError: unknown;
  const now = Date.now();
  const attemptTimeoutMs = options?.perAttemptTimeoutMs ?? 60_000;

  // Prioritize models that are not currently in a 503/timeout cooldown
  const orderedModels = [...TEXT_MODEL_FALLBACK_CHAIN].sort((a, b) => {
    const aBusy = (modelCooldownUntil.get(a) ?? 0) > now ? 1 : 0;
    const bBusy = (modelCooldownUntil.get(b) ?? 0) > now ? 1 : 0;
    return aBusy - bBusy;
  });

  for (let mIdx = 0; mIdx < orderedModels.length; mIdx++) {
    const model = orderedModels[mIdx];
    const isLastModel = mIdx === orderedModels.length - 1;
    const maxAttempts = isLastModel ? (options?.retryLastModel ?? 2) : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const controller = new AbortController();
      const timeoutErr = new Error(
        `GEMINI_ATTEMPT_TIMEOUT (${model}, ${attemptTimeoutMs}ms)`,
      );
      let timer: ReturnType<typeof setTimeout> | null = null;

      try {
        const baseConfig = params.config;
        const resolvedConfig =
          baseConfig &&
          model === 'gemini-3.5-flash-lite' &&
          options?.fastFallbackThinkingLevel
            ? {
                ...baseConfig,
                thinkingConfig: {
                  ...baseConfig.thinkingConfig,
                  thinkingLevel: options.fastFallbackThinkingLevel,
                },
                abortSignal: controller.signal,
              }
            : {
                ...(baseConfig || {}),
                abortSignal: controller.signal,
              };

        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort(timeoutErr);
            reject(timeoutErr);
          }, attemptTimeoutMs);
        });

        const result = await Promise.race([
          ai.models.generateContent({
            ...params,
            model,
            config: resolvedConfig,
          }),
          timeoutPromise,
        ]);

        modelCooldownUntil.delete(model);
        return result;
      } catch (err) {
        lastError = err;
        if (!isRetryableGeminiError(err)) {
          break;
        }
        // Mark slow/overloaded model in cooldown for 90s so the next call fails over instantly
        modelCooldownUntil.set(model, Date.now() + 90_000);
        if (attempt < maxAttempts - 1) {
          await sleep(450 * (attempt + 1));
        } else if (!isLastModel) {
          options?.onFallbackModel?.(orderedModels[mIdx + 1]);
        }
      } finally {
        if (timer) {
          clearTimeout(timer);
        }
      }
    }
  }

  throw lastError;
}

const TTS_MODEL_FALLBACK_CHAIN = [
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
] as const;

const VO_EXPRESSION_TAG_REGEX =
  /\s*<(?:gasp|chuckle|cheer|pff|tsk|laugh|breath|sigh|cough|giggle|whisper|snicker|hmph|groan|yawn|applause|cry|sob|pant|throat[\s_-]?clear)>\s*/gi;

function stripVoExpressionTags(raw: string): string {
  return String(raw || '')
    .replace(VO_EXPRESSION_TAG_REGEX, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function hasVoExpressionTags(raw: string): boolean {
  VO_EXPRESSION_TAG_REGEX.lastIndex = 0;
  return VO_EXPRESSION_TAG_REGEX.test(String(raw || ''));
}

function escapeRegExpSafe(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isGenericCharacterPlaceholderServer(name: string): boolean {
  const trimmed = String(name || '').trim();
  if (trimmed.length < 2) return true;
  return /^(?:tokoh\s*[a-d]|char_[a-d]|tokoh utama.*|narator.*|narrator.*|kamu|saya|aku|gue|gw|you|me|character\s*[a-d]|pendamping.*)$/i.test(
    trimmed,
  );
}

function replaceCharacterNameInTextServer(
  text: string,
  oldName: string,
  newName: string,
): string {
  const src = String(text || '');
  const from = String(oldName || '').trim();
  const to = String(newName || '').trim();
  if (!src || !from || !to) return src;
  if (from.toLowerCase() === to.toLowerCase()) return src;
  if (isGenericCharacterPlaceholderServer(from)) return src;
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_])${escapeRegExpSafe(from)}(?![\\p{L}\\p{N}_])`,
    'giu',
  );
  return src.replace(pattern, to);
}

function buildDefaultGeminiStyleInstructionServer(
  langMeta: { code: string; name: string },
  topicLabel: string,
  deliveryStyle: 'auto' | 'story' | 'education',
): string {
  const interjectionsByLang: Record<string, string> = {
    id: '"Wah", "Eh", "Hah?"',
    en: '"Whoa", "Wait", "Huh?"',
    ru: '"Ого", "Погоди", "Что?"',
    ar: '"واو", "لحظة", "حقاً؟"',
    de: '"Wow", "Moment", "Echt?"',
  };
  const interjections = interjectionsByLang[langMeta.code] || interjectionsByLang.en;
  const cleanTopic =
    String(topicLabel || '').trim().slice(0, 70) ||
    (deliveryStyle === 'education'
      ? 'Sejarah penemuan & edukasi'
      : 'Cerita unik & inspiratif');
  const langDescriptor =
    langMeta.code === 'id'
      ? 'natural, conversational Indonesian (Bahasa Indonesia)'
      : `natural, conversational ${langMeta.name}`;
  return `Warm, relaxed and friendly, like chatting with a friend. Natural pace, a smile in the voice. Tone fits a "${cleanTopic}" faceless YouTube video. Talk to the listener like a person, not a lecture: vary pitch and pace, sound excited at discoveries, amused at funny parts, serious at sad parts. Keep the energy up with a smile in the voice. Never sigh or sound tired unless a tag asks for it. Lean into interjections like ${interjections}. Pause briefly at "...". Speak in ${langDescriptor}. Perform the expression tags in angle brackets as sounds, never read them aloud.`;
}

async function generateTtsWithFallback(
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  preferredModel?: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts',
) {
  const ai = getGeminiClient('v1beta');
  let lastError: unknown;
  const orderedModels =
    preferredModel === 'gemini-3.8-flash-lite-tts'
      ? (['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const)
      : TTS_MODEL_FALLBACK_CHAIN;

  for (const model of orderedModels) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const response = await ai.models.generateContent({
          ...params,
          model,
        });
        return { response, modelUsed: model };
      } catch (err) {
        lastError = err;
        if (!isRetryableGeminiError(err)) {
          throw err;
        }
        await sleep(700 * (attempt + 1));
      }
    }
  }

  throw lastError;
}

function sanitizeSlug(raw: string, fallback = 'item'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  return cleaned.length > 0 ? cleaned : fallback;
}

function resolveConfinedPath(baseDir: string, filename: string): string | null {
  if (!/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes('..')) {
    return null;
  }
  const resolved = path.resolve(baseDir, filename);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

function resolveImageSourcePath(imageUrl?: string): string | null {
  if (!imageUrl || typeof imageUrl !== 'string') return null;

  if (imageUrl.startsWith('/api/workspace/images/')) {
    const filename = imageUrl.slice('/api/workspace/images/'.length);
    const resolved = resolveConfinedPath(IMAGES_DIR, filename);
    return resolved && fs.existsSync(resolved) ? resolved : null;
  }

  if (imageUrl.startsWith('/src/assets/images/')) {
    const filename = imageUrl.slice('/src/assets/images/'.length);
    const devBase = path.resolve(ROOT_DIR, 'src/assets/images');
    const devResolved = resolveConfinedPath(devBase, filename);
    if (devResolved && fs.existsSync(devResolved)) return devResolved;

    const distBase = path.resolve(ROOT_DIR, 'dist/src/assets/images');
    const distResolved = resolveConfinedPath(distBase, filename);
    if (distResolved && fs.existsSync(distResolved)) return distResolved;
  }

  return null;
}

function resolveVisualSourcePath(
  mediaUrl?: string,
  hintType?: string,
): { path: string; kind: 'image' | 'video' } | null {
  if (!mediaUrl || typeof mediaUrl !== 'string') return null;
  const cleanUrl = mediaUrl.split('?')[0].split('#')[0].trim();
  if (!cleanUrl) return null;

  if (cleanUrl.startsWith('/api/workspace/videos/')) {
    const filename = cleanUrl.slice('/api/workspace/videos/'.length);
    const resolved = resolveConfinedPath(VIDEOS_DIR, filename);
    return resolved && fs.existsSync(resolved)
      ? { path: resolved, kind: 'video' }
      : null;
  }

  const imgPath = resolveImageSourcePath(cleanUrl);
  if (imgPath) {
    const lower = imgPath.toLowerCase();
    const isVideoExt =
      lower.endsWith('.mp4') ||
      lower.endsWith('.webm') ||
      lower.endsWith('.mov') ||
      lower.endsWith('.m4v');
    return {
      path: imgPath,
      kind: isVideoExt || hintType === 'video' ? 'video' : 'image',
    };
  }
  return null;
}

function resolveAudioSourcePath(audioUrl?: string): string | null {
  if (!audioUrl || typeof audioUrl !== 'string') return null;
  if (!audioUrl.startsWith('/api/workspace/audio/')) return null;
  const filename = audioUrl.slice('/api/workspace/audio/'.length);
  const resolved = resolveConfinedPath(AUDIO_DIR, filename);
  return resolved && fs.existsSync(resolved) ? resolved : null;
}

function runProcess(
  command: string,
  args: string[],
  timeoutMs = 120000,
  stageHint?: string,
  onProgressSec?: (elapsedMediaSec: number) => void,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let lastReportedSec = -1;
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      const hintLabel = stageHint ? ` (${stageHint})` : '';
      reject(
        new Error(
          `Proses ${command}${hintLabel} melebihi batas waktu (${Math.round(timeoutMs / 1000)} dtk).`,
        ),
      );
    }, timeoutMs);

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderr += text;
      if (stderr.length > 16000) {
        stderr = stderr.slice(-8000);
      }
      if (onProgressSec) {
        const matches = text.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g);
        if (matches && matches.length > 0) {
          const last = matches[matches.length - 1];
          const m = last.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
          if (m) {
            const sec =
              Number.parseInt(m[1], 10) * 3600 +
              Number.parseInt(m[2], 10) * 60 +
              Number.parseFloat(m[3]);
            if (Number.isFinite(sec) && sec - lastReportedSec >= 0.8) {
              lastReportedSec = sec;
              onProgressSec(sec);
            }
          }
        }
      }
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(
          new Error(
            `${command} gagal (kode ${code}): ${stderr.slice(-400) || 'kesalahan tidak diketahui'}`,
          ),
        );
      }
    });
  });
}

let cachedFfmpegBinary: string | null = null;
let cachedFfmpegSupportsDrawtext: boolean | null = null;
let cachedFfprobeBinary: string | null | undefined = undefined;

function ensureExecutablePermission(binPath: string): void {
  try {
    if (path.isAbsolute(binPath) && fs.existsSync(binPath)) {
      fs.chmodSync(binPath, 0o755);
    }
  } catch {
    // Ignore chmod failures on read-only mounts
  }
}

function getBundledFfmpegPath(): string | null {
  try {
    const p = nodeRequire('ffmpeg-static') as string | null | undefined;
    if (typeof p === 'string' && p.trim() && fs.existsSync(p)) {
      ensureExecutablePermission(p);
      return p;
    }
  } catch {
    // Optional bundled binary
  }
  return null;
}

async function checkBinaryAvailable(bin: string, timeoutMs = 12000): Promise<boolean> {
  try {
    await runProcess(bin, ['-version'], timeoutMs);
    return true;
  } catch {
    return false;
  }
}

async function checkFfmpegHasFilter(bin: string, filterName: string): Promise<boolean> {
  try {
    const { stdout } = await runProcess(bin, ['-hide_banner', '-filters'], 10000);
    return new RegExp(`\\b${filterName}\\b`).test(stdout);
  } catch {
    return false;
  }
}

async function resolveFfmpegBinary(): Promise<{ bin: string; supportsDrawtext: boolean } | null> {
  if (cachedFfmpegBinary && cachedFfmpegSupportsDrawtext !== null) {
    return {
      bin: cachedFfmpegBinary,
      supportsDrawtext: cachedFfmpegSupportsDrawtext,
    };
  }
  const bundled = getBundledFfmpegPath();
  // Prefer newer bundled FFmpeg 7.0.2 (ass + xfade + faster SIMD) over older distro 4.x builds
  const candidates = Array.from(
    new Set(
      [bundled, 'ffmpeg', '/usr/bin/ffmpeg'].filter(
        (c): c is string => typeof c === 'string' && c.length > 0,
      ),
    ),
  );

  let fallbackBin: string | null = null;
  let fallbackDrawtext = false;
  for (const cand of candidates) {
    if (!(await checkBinaryAvailable(cand, 12000))) continue;
    const [hasAss, hasXfade, hasDrawtext] = await Promise.all([
      checkFfmpegHasFilter(cand, 'ass'),
      checkFfmpegHasFilter(cand, 'xfade'),
      checkFfmpegHasFilter(cand, 'drawtext'),
    ]);
    if (hasAss && hasXfade) {
      cachedFfmpegBinary = cand;
      cachedFfmpegSupportsDrawtext = hasDrawtext;
      return { bin: cand, supportsDrawtext: hasDrawtext };
    }
    if (!fallbackBin) {
      fallbackBin = cand;
      fallbackDrawtext = hasDrawtext;
    }
  }
  if (fallbackBin) {
    cachedFfmpegBinary = fallbackBin;
    cachedFfmpegSupportsDrawtext = fallbackDrawtext;
    return { bin: fallbackBin, supportsDrawtext: fallbackDrawtext };
  }
  return null;
}

async function resolveFfprobeBinary(): Promise<string | null> {
  if (cachedFfprobeBinary !== undefined) return cachedFfprobeBinary;
  for (const cand of ['ffprobe', '/usr/bin/ffprobe']) {
    if (await checkBinaryAvailable(cand, 5000)) {
      cachedFfprobeBinary = cand;
      return cand;
    }
  }
  cachedFfprobeBinary = null;
  return null;
}

async function runFfmpeg(
  args: string[],
  timeoutMs = 120000,
  stageHint?: string,
  onProgressSec?: (elapsedMediaSec: number) => void,
): Promise<{ stdout: string; stderr: string }> {
  const resolved = await resolveFfmpegBinary();
  return runProcess(resolved?.bin || 'ffmpeg', args, timeoutMs, stageHint, onProgressSec);
}

async function probeMediaViaFfmpeg(
  filePath: string,
): Promise<{ durationSec?: number; width?: number; height?: number }> {
  const resolved = await resolveFfmpegBinary();
  const bin = resolved?.bin || 'ffmpeg';
  return new Promise((resolve) => {
    const child = spawn(bin, ['-hide_banner', '-i', filePath], {
      shell: false,
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve({});
    }, 10000);
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', () => {
      clearTimeout(timer);
      resolve({});
    });
    child.on('close', () => {
      clearTimeout(timer);
      const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
      let durationSec: number | undefined;
      if (durMatch) {
        const hrs = Number.parseInt(durMatch[1], 10);
        const mins = Number.parseInt(durMatch[2], 10);
        const secs = Number.parseFloat(durMatch[3]);
        const total = hrs * 3600 + mins * 60 + secs;
        if (Number.isFinite(total) && total > 0) {
          durationSec = total;
        }
      }
      const dimMatch = stderr.match(/Video:[^\n]*?,\s*(\d{2,5})x(\d{2,5})\b/);
      let width: number | undefined;
      let height: number | undefined;
      if (dimMatch) {
        const w = Number.parseInt(dimMatch[1], 10);
        const h = Number.parseInt(dimMatch[2], 10);
        if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
          width = w;
          height = h;
        }
      }
      resolve({ durationSec, width, height });
    });
  });
}

async function probeAudioDuration(filePath: string): Promise<number> {
  try {
    const ffprobeBin = await resolveFfprobeBinary();
    if (ffprobeBin) {
      const { stdout } = await runProcess(
        ffprobeBin,
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          filePath,
        ],
        10000,
      );
      const parsed = Number.parseFloat(stdout.trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(parsed * 10) / 10;
      }
    }
    const viaFfmpeg = await probeMediaViaFfmpeg(filePath);
    if (viaFfmpeg.durationSec && viaFfmpeg.durationSec > 0) {
      return Math.round(viaFfmpeg.durationSec * 10) / 10;
    }
  } catch {
    // Fallback below if probe fails
  }
  return 4.0;
}

async function probeMediaExactDuration(filePath: string): Promise<number> {
  try {
    const ffprobeBin = await resolveFfprobeBinary();
    if (ffprobeBin) {
      const { stdout } = await runProcess(
        ffprobeBin,
        [
          '-v',
          'error',
          '-show_entries',
          'format=duration',
          '-of',
          'default=noprint_wrappers=1:nokey=1',
          filePath,
        ],
        10000,
      );
      const parsed = Number.parseFloat(stdout.trim());
      if (Number.isFinite(parsed) && parsed > 0) {
        return Math.round(parsed * 1000) / 1000;
      }
    }
    const viaFfmpeg = await probeMediaViaFfmpeg(filePath);
    if (viaFfmpeg.durationSec && viaFfmpeg.durationSec > 0) {
      return Math.round(viaFfmpeg.durationSec * 1000) / 1000;
    }
  } catch {
    // Fallback below if probe fails
  }
  return 4.0;
}

async function probeVideoDimensions(
  filePath: string,
): Promise<{ width: number; height: number } | null> {
  try {
    const ffprobeBin = await resolveFfprobeBinary();
    if (ffprobeBin) {
      const { stdout } = await runProcess(
        ffprobeBin,
        [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'stream=width,height',
          '-of',
          'csv=p=0:s=x',
          filePath,
        ],
        10000,
      );
      const parts = stdout.trim().split('x');
      if (parts.length === 2) {
        const w = Number.parseInt(parts[0], 10);
        const h = Number.parseInt(parts[1], 10);
        if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
          return { width: w, height: h };
        }
      }
    }
    const viaFfmpeg = await probeMediaViaFfmpeg(filePath);
    if (viaFfmpeg.width && viaFfmpeg.height) {
      return { width: viaFfmpeg.width, height: viaFfmpeg.height };
    }
  } catch {
    // Fallback if stream dimensions unavailable
  }
  return null;
}

type ServerStoryLanguage = 'id' | 'en' | 'ru' | 'ar' | 'de';
type ServerNarrativeMode = 'auto' | 'third_person' | 'first_person' | 'pov';

const VALID_SFX_IDS = new Set([
  'whoosh_soft',
  'whoosh_fast',
  'camera_snap',
  'magic_sparkle',
  'notification_ping',
  'phone_ring',
  'door_knock',
  'door_creak',
  'footsteps_calm',
  'footsteps_run',
  'paper_flip',
  'typing_keys',
  'glass_clink',
  'coin_cash',
  'car_engine',
  'sword_clash',
  'punch_impact',
  'heartbeat_tense',
  'dramatic_hit',
  'suspense_riser',
  'chime_warm',
  'sad_violin_drone',
  'clock_tick',
  'rain_soft',
  'thunder_rumble',
  'wind_night',
  'crowd_cafe',
  'crickets_night',
  'record_scratch',
  'comedy_boing',
  'crowd_gasp',
  'applause_cheer',
]);

const AMBIENCE_SFX_IDS = new Set([
  'heartbeat_tense',
  'sad_violin_drone',
  'clock_tick',
  'rain_soft',
  'wind_night',
  'crowd_cafe',
  'crickets_night',
]);

const SFX_DEFAULT_VOLUME_MAP: Record<string, number> = {
  whoosh_soft: 0.34,
  whoosh_fast: 0.38,
  camera_snap: 0.38,
  magic_sparkle: 0.36,
  notification_ping: 0.38,
  phone_ring: 0.36,
  door_knock: 0.42,
  door_creak: 0.36,
  footsteps_calm: 0.34,
  footsteps_run: 0.38,
  paper_flip: 0.36,
  typing_keys: 0.32,
  glass_clink: 0.36,
  coin_cash: 0.38,
  car_engine: 0.36,
  sword_clash: 0.42,
  punch_impact: 0.44,
  heartbeat_tense: 0.28,
  dramatic_hit: 0.42,
  suspense_riser: 0.36,
  chime_warm: 0.34,
  sad_violin_drone: 0.24,
  clock_tick: 0.26,
  rain_soft: 0.24,
  thunder_rumble: 0.4,
  wind_night: 0.24,
  crowd_cafe: 0.22,
  crickets_night: 0.24,
  record_scratch: 0.4,
  comedy_boing: 0.38,
  crowd_gasp: 0.38,
  applause_cheer: 0.36,
};

const GITHUB_CC0_SFX_BASE =
  'https://raw.githubusercontent.com/Robj1925/free-sfx-library/main/';

const REAL_SFX_SOURCE_URLS: Record<string, string> = {
  whoosh_soft: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/air-whoosh.wav`,
  whoosh_fast: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/whoosh-for-whip-zoom.wav`,
  camera_snap: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/olympus-camera-shutter-click.wav`,
  magic_sparkle: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/magical-sparkle-shimmer.wav`,
  notification_ping: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/phone-notification-chime.wav`,
  phone_ring: 'https://actions.google.com/sounds/v1/alarms/phone_alerts_and_rings.ogg',
  door_knock: 'https://actions.google.com/sounds/v1/doors/knock_on_wooden_door.ogg',
  door_creak: `${GITHUB_CC0_SFX_BASE}sounds/jinglescript-sfx/door-creak.wav`,
  footsteps_calm: `${GITHUB_CC0_SFX_BASE}sounds/jinglescript-sfx/footstep-wood-1.wav`,
  footsteps_run: 'https://actions.google.com/sounds/v1/foley/walking_on_gravel.ogg',
  paper_flip: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/book-page-flip.wav`,
  typing_keys: `${GITHUB_CC0_SFX_BASE}sounds/barty-motion-graphics/typing/fs-447909-keyboard-typing.ogg`,
  glass_clink: `${GITHUB_CC0_SFX_BASE}sounds/jinglescript-sfx/glass-clink.wav`,
  coin_cash: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/cash-register-closing.wav`,
  car_engine: `${GITHUB_CC0_SFX_BASE}sounds/plinkfx/vehicle/car-horn-1.wav`,
  sword_clash: `${GITHUB_CC0_SFX_BASE}sounds/plinkfx/hit/sword-clash-1.wav`,
  punch_impact: `${GITHUB_CC0_SFX_BASE}sounds/jinglescript-sfx/punch-hit.wav`,
  heartbeat_tense: `${GITHUB_CC0_SFX_BASE}sounds/plinkfx/alert/heartbeat-1.wav`,
  dramatic_hit: `${GITHUB_CC0_SFX_BASE}sounds/barty-motion-graphics/impact/fs-222517-dramatic-hit.ogg`,
  suspense_riser: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/orchestral-tension-riser.wav`,
  chime_warm: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/warm-piano-bell.wav`,
  sad_violin_drone: `${GITHUB_CC0_SFX_BASE}sounds/redeclipse-ambience/loop_sad.ogg`,
  clock_tick: `${GITHUB_CC0_SFX_BASE}sounds/sfx-kit/time/time-clock.wav`,
  rain_soft: `${GITHUB_CC0_SFX_BASE}sounds/lavender-cc0-sounds/30-cc0-sfx-loops/rain.ogg`,
  thunder_rumble: `${GITHUB_CC0_SFX_BASE}sounds/lavender-cc0-sounds/100-cc0-sfx-2/sfx100v2_thunder_01.ogg`,
  wind_night: `${GITHUB_CC0_SFX_BASE}sounds/redeclipse-ambience/eerie_wind.ogg`,
  crowd_cafe: 'https://actions.google.com/sounds/v1/ambiences/coffee_shop.ogg',
  crickets_night: 'https://actions.google.com/sounds/v1/ambiences/warm_evening_outdoors.ogg',
  record_scratch: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/vinyl-scratch.wav`,
  comedy_boing: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/fail-party-horn-wah-wah.wav`,
  crowd_gasp: `${GITHUB_CC0_SFX_BASE}sounds/lavender-cc0-sounds/warfork-cc0/sounds/players/female/gasp.ogg`,
  applause_cheer: `${GITHUB_CC0_SFX_BASE}sounds/soundkit/sfx/crowd-clapping.wav`,
};

function isCustomSfxId(sfxId?: string): boolean {
  if (!sfxId) return false;
  return /^custom_[a-z0-9_-]+$/i.test(sfxId.trim());
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function normalizeSfxId(raw: unknown): string {
  const cleaned = String(raw || 'none').trim();
  if (VALID_SFX_IDS.has(cleaned) || isCustomSfxId(cleaned)) return cleaned;
  return 'none';
}

function normalizeSfxTiming(raw: unknown): 'start' | 'middle' | 'end' {
  const cleaned = String(raw || 'start').trim();
  if (cleaned === 'middle' || cleaned === 'end') return cleaned;
  return 'start';
}

function resolveNarrativeMode(raw?: unknown): ServerNarrativeMode {
  const mode = String(raw || 'auto').trim() as ServerNarrativeMode;
  if (mode === 'third_person' || mode === 'first_person' || mode === 'pov') return mode;
  return 'auto';
}

function buildNarrativeDirectionGuide(
  langMeta: { code: ServerStoryLanguage; name: string; pov: string },
  mode: ServerNarrativeMode,
): string {
  if (mode === 'pov') {
    return `Sudut pandang orang kedua / POV penonton (${langMeta.pov}). Ajak penonton merasa langsung berada di dalam adegan (visual tetap candid/alami mengikuti sudut aksi, jangan membuat tokoh menatap kaku ke lensa kamera).`;
  }
  if (mode === 'first_person') {
    const firstPronoun =
      langMeta.code === 'id'
        ? '"aku" / "saya"'
        : langMeta.code === 'en'
          ? '"I"'
          : langMeta.code === 'ru'
            ? '"я"'
            : langMeta.code === 'ar'
              ? '"أنا"'
              : '"ich"';
    return `Sudut pandang orang pertama (${firstPronoun}) sebagai tokoh utama (char_a) yang bercerita/menarasikan pengalamannya langsung, bukan POV "kamu". Tidak masalah tokoh utama merangkap sebagai narator untuk bagian narasi/pengalamannya—tampilkan tokoh tetap bergerak & bereaksi alami di dalam adegan tanpa menatap kamera. NAMUN untuk dialog lisan tokoh lain di dalam adegan, WAJIB tetap gunakan ID speaker tokoh masing-masing ("char_b".."char_f"), JANGAN menaruh ucapan lawan bicara ke "char_a"!`;
  }
  if (mode === 'third_person') {
    return `Sudut pandang orang ketiga sinematik (narator menceritakan nama-nama tokoh & dialog antar karakter secara objektif, JANGAN memanggil penonton dengan kata ${langMeta.pov} kecuali memang dialog langsung antar tokoh).`;
  }
  return `Mode Otomatis (Sesuaikan Alur Ide Cerita): PILIH sudut pandang paling alami untuk ide cerita ini — boleh orang ketiga sinematik, drama dialog multi-karakter penuh, orang pertama (tokoh utama boleh merangkap sebagai narator untuk kalimatnya sendiri sambil tetap beraktivitas alami tanpa menatap kamera — namun kalimat lawan bicara WAJIB tetap memakai "char_b".."char_f"), atau sesekali sapaan hangat. DILARANG memaksakan kata sapaan ${langMeta.pov} jika ide ceritanya lebih cocok memakai narasi orang ketiga atau dialog antar tokoh!`;
}

function writeStereoWav16(
  filePath: string,
  left: Float32Array,
  right: Float32Array,
  sampleRate = 44100,
): void {
  const numSamples = left.length;
  const dataSize = numSamples * 4;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(2, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const l = Math.max(-0.98, Math.min(0.98, left[i]));
    const r = Math.max(-0.98, Math.min(0.98, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), offset);
    buf.writeInt16LE(Math.round(r * 32767), offset + 2);
    offset += 4;
  }
  fs.writeFileSync(filePath, buf);
}

function ensureStorySfxAssets(sfxDir: string): void {
  fs.mkdirSync(sfxDir, { recursive: true });
  const markerPath = path.resolve(sfxDir, '.sfx_v3_ready');
  const needsRebuild = !fs.existsSync(markerPath);
  const sr = 44100;
  const createBuffers = (durationSec: number) => {
    const len = Math.max(1, Math.round(sr * durationSec));
    return { len, L: new Float32Array(len), R: new Float32Array(len) };
  };
  const normalizeStereo = (L: Float32Array, R: Float32Array, targetPeak = 0.94, drive = 1.4) => {
    // Soft saturation increases perceived loudness/punch before peak normalization
    if (drive > 1.0) {
      const invNorm = 1 / Math.tanh(drive);
      for (let i = 0; i < L.length; i++) {
        L[i] = Math.tanh(L[i] * drive) * invNorm;
        R[i] = Math.tanh(R[i] * drive) * invNorm;
      }
    }
    let peak = 0;
    for (let i = 0; i < L.length; i++) {
      const aL = Math.abs(L[i]);
      const aR = Math.abs(R[i]);
      if (aL > peak) peak = aL;
      if (aR > peak) peak = aR;
    }
    if (peak > 1e-5) {
      const gain = targetPeak / peak;
      for (let i = 0; i < L.length; i++) {
        L[i] = Math.max(-0.98, Math.min(0.98, L[i] * gain));
        R[i] = Math.max(-0.98, Math.min(0.98, R[i] * gain));
      }
    }
  };
  let seed = 133791;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };

  const specs: Array<{
    id: string;
    targetPeak?: number;
    drive?: number;
    build: () => { L: Float32Array; R: Float32Array };
  }> = [
    {
      id: 'whoosh_soft',
      targetPeak: 0.94,
      drive: 1.6,
      build: () => {
        const { len, L, R } = createBuffers(0.8);
        let lpL = 0;
        let lpR = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const norm = t / 0.8;
          const env = Math.sin(Math.PI * norm) ** 1.3;
          const cutoff = 0.08 + 0.34 * Math.sin(Math.PI * norm);
          lpL += cutoff * (nextRand() - lpL);
          lpR += cutoff * (nextRand() - lpR);
          const sub = Math.sin(2 * Math.PI * (110 + 190 * norm) * t) * 0.35;
          L[i] = (lpL * 1.1 + sub) * env;
          R[i] = (lpR * 1.1 + sub) * env;
        }
        return { L, R };
      },
    },
    {
      id: 'whoosh_fast',
      targetPeak: 0.95,
      drive: 1.8,
      build: () => {
        const { len, L, R } = createBuffers(0.45);
        let lpL = 0;
        let lpR = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const norm = t / 0.45;
          const env = Math.sin(Math.PI * norm) ** 0.9;
          const cutoff = 0.14 + 0.55 * Math.sin(Math.PI * norm);
          lpL += cutoff * (nextRand() - lpL);
          lpR += cutoff * (nextRand() - lpR);
          const sweep = Math.sin(2 * Math.PI * (180 + 520 * norm) * t) * 0.42;
          L[i] = (lpL * 1.2 + sweep) * env;
          R[i] = (lpR * 1.2 + sweep) * env;
        }
        return { L, R };
      },
    },
    {
      id: 'camera_snap',
      targetPeak: 0.94,
      drive: 1.5,
      build: () => {
        const { len, L, R } = createBuffers(0.48);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const c1 = t >= 0.02 ? (nextRand() * 0.85 + Math.sin(2 * Math.PI * 2100 * (t - 0.02)) * 0.55) * Math.exp(-(t - 0.02) * 70) : 0;
          const c2 = t >= 0.11 ? (nextRand() * 0.7 + Math.sin(2 * Math.PI * 1550 * (t - 0.11)) * 0.48) * Math.exp(-(t - 0.11) * 58) : 0;
          const mech = t >= 0.14 ? Math.sin(2 * Math.PI * 320 * (t - 0.14)) * Math.exp(-(t - 0.14) * 28) * 0.4 : 0;
          const sig = c1 + c2 + mech;
          L[i] = sig;
          R[i] = sig;
        }
        return { L, R };
      },
    },
    {
      id: 'magic_sparkle',
      targetPeak: 0.92,
      drive: 1.3,
      build: () => {
        const { len, L, R } = createBuffers(1.6);
        const freqs = [880, 1174.66, 1396.91, 1760, 2093, 2637.02];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          let sL = 0;
          let sR = 0;
          freqs.forEach((f, idx) => {
            const t0 = idx * 0.085;
            if (t >= t0) {
              const dt = t - t0;
              const att = dt < 0.01 ? dt / 0.01 : 1;
              const shim = 1 + 0.15 * Math.sin(2 * Math.PI * 12 * dt);
              const val = (Math.sin(2 * Math.PI * f * dt) + 0.3 * Math.sin(4 * Math.PI * f * dt)) * Math.exp(-dt * 3.2) * att * shim;
              sL += val * (idx % 2 === 0 ? 1.0 : 0.75);
              sR += val * (idx % 2 === 0 ? 0.75 : 1.0);
            }
          });
          L[i] = sL;
          R[i] = sR;
        }
        return { L, R };
      },
    },
    {
      id: 'notification_ping',
      targetPeak: 0.92,
      drive: 1.3,
      build: () => {
        const { len, L, R } = createBuffers(0.9);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const n1 = Math.sin(2 * Math.PI * 1046.5 * t) * Math.exp(-t * 7.5) * (t < 0.006 ? t / 0.006 : 1);
          const t2 = Math.max(0, t - 0.11);
          const n2 =
            t >= 0.11
              ? (Math.sin(2 * Math.PI * 1318.5 * t2) * 0.8 + Math.sin(2 * Math.PI * 2637 * t2) * 0.25) *
                Math.exp(-t2 * 6.0) *
                (t2 < 0.006 ? t2 / 0.006 : 1)
              : 0;
          const sig = n1 * 0.7 + n2 * 0.85;
          L[i] = sig * 0.96;
          R[i] = sig * 1.0;
        }
        return { L, R };
      },
    },
    {
      id: 'phone_ring',
      targetPeak: 0.92,
      drive: 1.5,
      build: () => {
        const { len, L, R } = createBuffers(1.9);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const burst = (t >= 0.05 && t <= 0.65) || (t >= 1.05 && t <= 1.65);
          if (!burst) continue;
          const ringMod = Math.sin(2 * Math.PI * 22 * t) > 0 ? 1 : 0.35;
          const carrier = Math.sin(2 * Math.PI * 980 * t) * 0.55 + Math.sin(2 * Math.PI * 1320 * t) * 0.45;
          const buzz = Math.sin(2 * Math.PI * 165 * t) * 0.3;
          const sig = (carrier * ringMod + buzz) * 0.8;
          L[i] = sig;
          R[i] = sig * 0.94;
        }
        return { L, R };
      },
    },
    {
      id: 'door_knock',
      targetPeak: 0.95,
      drive: 1.7,
      build: () => {
        const { len, L, R } = createBuffers(1.15);
        const hits = [0.04, 0.27, 0.50];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          let s = 0;
          for (const h of hits) {
            if (t >= h) {
              const dt = t - h;
              const thump = Math.sin(2 * Math.PI * (165 - 70 * Math.min(1, dt * 12)) * dt) * Math.exp(-dt * 20);
              const wood = Math.sin(2 * Math.PI * 440 * dt) * Math.exp(-dt * 38) * 0.48;
              const click = nextRand() * Math.exp(-dt * 75) * 0.35;
              s += thump + wood + click;
            }
          }
          L[i] = s;
          R[i] = s * 0.95;
        }
        return { L, R };
      },
    },
    {
      id: 'door_creak',
      targetPeak: 0.92,
      drive: 1.6,
      build: () => {
        const { len, L, R } = createBuffers(1.45);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.sin(Math.PI * (t / 1.45)) ** 0.7;
          const baseFreq = 260 + 130 * Math.sin(2 * Math.PI * 0.7 * t) + 45 * Math.sin(2 * Math.PI * 7.5 * t);
          const pulse = Math.pow(Math.max(0, Math.sin(2 * Math.PI * 18 * t)), 3) + 0.25;
          const wood = Math.sin(2 * Math.PI * baseFreq * t) + 0.5 * Math.sin(2 * Math.PI * (baseFreq * 2.02) * t);
          const sig = wood * pulse * env * 0.5;
          L[i] = sig;
          R[i] = sig * 0.9;
        }
        return { L, R };
      },
    },
    {
      id: 'footsteps_calm',
      targetPeak: 0.92,
      drive: 1.5,
      build: () => {
        const { len, L, R } = createBuffers(1.95);
        const steps = [0.05, 0.52, 0.99, 1.46];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          let sL = 0;
          let sR = 0;
          steps.forEach((st, idx) => {
            if (t >= st) {
              const dt = t - st;
              const heel = Math.sin(2 * Math.PI * 122 * dt) * Math.exp(-dt * 22);
              const tap = Math.sin(2 * Math.PI * 330 * dt) * Math.exp(-dt * 38) * 0.45;
              const grit = nextRand() * Math.exp(-dt * 45) * 0.45;
              const val = heel + tap + grit;
              sL += val * (idx % 2 === 0 ? 1.0 : 0.75);
              sR += val * (idx % 2 === 0 ? 0.75 : 1.0);
            }
          });
          L[i] = sL;
          R[i] = sR;
        }
        return { L, R };
      },
    },
    {
      id: 'footsteps_run',
      targetPeak: 0.94,
      drive: 1.7,
      build: () => {
        const { len, L, R } = createBuffers(1.8);
        const steps = [0.04, 0.26, 0.48, 0.70, 0.92, 1.14, 1.36, 1.58];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          let sL = 0;
          let sR = 0;
          steps.forEach((st, idx) => {
            if (t >= st) {
              const dt = t - st;
              const thump = Math.sin(2 * Math.PI * 145 * dt) * Math.exp(-dt * 28);
              const slap = nextRand() * Math.exp(-dt * 52) * 0.65;
              const val = thump + slap;
              sL += val * (idx % 2 === 0 ? 1.0 : 0.7);
              sR += val * (idx % 2 === 0 ? 0.7 : 1.0);
            }
          });
          L[i] = sL;
          R[i] = sR;
        }
        return { L, R };
      },
    },
    {
      id: 'paper_flip',
      targetPeak: 0.92,
      drive: 1.5,
      build: () => {
        const { len, L, R } = createBuffers(0.6);
        let prev = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const n = nextRand();
          const hp = n - prev * 0.78;
          prev = n;
          const burst1 = Math.exp(-((t - 0.14) ** 2) / 0.0028);
          const burst2 = Math.exp(-((t - 0.34) ** 2) / 0.005) * 0.85;
          const sig = hp * (burst1 + burst2);
          L[i] = sig;
          R[i] = sig * 0.92;
        }
        return { L, R };
      },
    },
    {
      id: 'typing_keys',
      targetPeak: 0.9,
      drive: 1.5,
      build: () => {
        const { len, L, R } = createBuffers(1.8);
        const clicks = [0.06, 0.16, 0.25, 0.38, 0.46, 0.57, 0.72, 0.83, 0.94, 1.05, 1.19, 1.31, 1.46, 1.62];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          let sL = 0;
          let sR = 0;
          clicks.forEach((ck, idx) => {
            if (t >= ck) {
              const dt = t - ck;
              const f = idx === clicks.length - 1 ? 1150 : 1850 + (idx % 4) * 280;
              const val = (Math.sin(2 * Math.PI * f * dt) * 0.55 + nextRand() * 0.7) * Math.exp(-dt * 125);
              sL += val * (idx % 2 === 0 ? 0.95 : 0.78);
              sR += val * (idx % 2 === 0 ? 0.78 : 0.95);
            }
          });
          L[i] = sL;
          R[i] = sR;
        }
        return { L, R };
      },
    },
    {
      id: 'glass_clink',
      targetPeak: 0.92,
      drive: 1.3,
      build: () => {
        const { len, L, R } = createBuffers(1.1);
        const hits = [0.05, 0.21];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          let s = 0;
          hits.forEach((h, idx) => {
            if (t >= h) {
              const dt = t - h;
              const amp = idx === 0 ? 0.9 : 0.55;
              const ring =
                (Math.sin(2 * Math.PI * 2420 * dt) * 0.7 +
                  Math.sin(2 * Math.PI * 3780 * dt) * 0.45 +
                  Math.sin(2 * Math.PI * 5210 * dt) * 0.2) *
                Math.exp(-dt * 7.5);
              s += ring * amp;
            }
          });
          L[i] = s;
          R[i] = s * 0.96;
        }
        return { L, R };
      },
    },
    {
      id: 'coin_cash',
      targetPeak: 0.93,
      drive: 1.4,
      build: () => {
        const { len, L, R } = createBuffers(1.1);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const drawer = t >= 0.02 ? nextRand() * Math.exp(-(t - 0.02) * 45) * 0.5 : 0;
          const c1 = t >= 0.1 ? (Math.sin(2 * Math.PI * 1975.5 * (t - 0.1)) + 0.3 * Math.sin(2 * Math.PI * 3951 * (t - 0.1))) * Math.exp(-(t - 0.1) * 9) : 0;
          const c2 = t >= 0.2 ? (Math.sin(2 * Math.PI * 2637.02 * (t - 0.2)) + 0.35 * Math.sin(2 * Math.PI * 5274 * (t - 0.2))) * Math.exp(-(t - 0.2) * 6.5) : 0;
          const sig = drawer + c1 * 0.75 + c2 * 0.9;
          L[i] = sig;
          R[i] = sig;
        }
        return { L, R };
      },
    },
    {
      id: 'car_engine',
      targetPeak: 0.92,
      drive: 1.6,
      build: () => {
        const { len, L, R } = createBuffers(1.8);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.min(1, t / 0.15) * Math.min(1, (1.8 - t) / 0.25);
          const rpm = 72 + (t < 0.85 ? 25 * Math.sin(Math.PI * (t / 0.85)) : 0);
          const rumble =
            Math.sin(2 * Math.PI * rpm * t) * 0.6 +
            Math.sin(2 * Math.PI * rpm * 2 * t) * 0.4 +
            Math.sin(2 * Math.PI * rpm * 3 * t) * 0.22;
          const hornOn = (t >= 0.92 && t <= 1.08) || (t >= 1.16 && t <= 1.38);
          const horn = hornOn
            ? (Math.sin(2 * Math.PI * 440 * t) * 0.55 + Math.sin(2 * Math.PI * 554.37 * t) * 0.55)
            : 0;
          const sig = rumble * 0.55 * env + horn * 0.85;
          L[i] = sig;
          R[i] = sig * 0.94;
        }
        return { L, R };
      },
    },
    {
      id: 'sword_clash',
      targetPeak: 0.95,
      drive: 1.8,
      build: () => {
        const { len, L, R } = createBuffers(1.25);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const scrape = nextRand() * Math.exp(-t * 24) * 0.85;
          const metal =
            (Math.sin(2 * Math.PI * 1680 * t) * 0.65 +
              Math.sin(2 * Math.PI * 2890 * t) * 0.5 +
              Math.sin(2 * Math.PI * 4320 * t) * 0.35 +
              Math.sin(2 * Math.PI * 6120 * t) * 0.2) *
            Math.exp(-t * 4.2);
          const impact = Math.sin(2 * Math.PI * 120 * t) * Math.exp(-t * 18) * 0.6;
          const sig = scrape + metal + impact;
          L[i] = sig;
          R[i] = sig * 0.95;
        }
        return { L, R };
      },
    },
    {
      id: 'punch_impact',
      targetPeak: 0.96,
      drive: 2.0,
      build: () => {
        const { len, L, R } = createBuffers(0.75);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const attack = t < 0.004 ? t / 0.004 : 1;
          const sub = Math.sin(2 * Math.PI * (140 * Math.exp(-t * 16) + 42) * t) * Math.exp(-t * 8.5);
          const crack = nextRand() * Math.exp(-t * 42) * 0.8;
          const sig = (sub * 0.95 + crack) * attack;
          L[i] = sig;
          R[i] = sig;
        }
        return { L, R };
      },
    },
    {
      id: 'heartbeat_tense',
      targetPeak: 0.94,
      drive: 1.6,
      build: () => {
        const { len, L, R } = createBuffers(1.85);
        const beats = [0.05, 0.28, 0.95, 1.18];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          let s = 0;
          beats.forEach((b, idx) => {
            if (t >= b) {
              const dt = t - b;
              const amp = idx % 2 === 0 ? 0.95 : 0.72;
              const freq = idx % 2 === 0 ? 68 : 56;
              const sub = Math.sin(2 * Math.PI * freq * dt) * Math.exp(-dt * 9.5);
              const overtone = Math.sin(2 * Math.PI * (freq * 2.2) * dt) * Math.exp(-dt * 20) * 0.65;
              s += (sub + overtone) * amp;
            }
          });
          L[i] = s;
          R[i] = s;
        }
        return { L, R };
      },
    },
    {
      id: 'dramatic_hit',
      targetPeak: 0.96,
      drive: 1.9,
      build: () => {
        const { len, L, R } = createBuffers(1.75);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const attack = t < 0.005 ? t / 0.005 : 1;
          const sub = Math.sin(2 * Math.PI * (90 * Math.exp(-t * 1.4) + 38) * t) * Math.exp(-t * 1.8);
          const mid = Math.sin(2 * Math.PI * 175 * t) * Math.exp(-t * 4.2) * 0.55;
          const brass = Math.sin(2 * Math.PI * 110 * t) * Math.exp(-t * 2.6) * 0.35;
          const transient = nextRand() * Math.exp(-t * 28) * 0.65;
          const sig = (sub * 0.9 + mid + brass + transient) * attack;
          L[i] = sig;
          R[i] = sig;
        }
        return { L, R };
      },
    },
    {
      id: 'suspense_riser',
      targetPeak: 0.93,
      drive: 1.6,
      build: () => {
        const { len, L, R } = createBuffers(2.4);
        let lp = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const norm = t / 2.4;
          const env = (norm ** 1.7) * Math.min(1, (2.4 - t) / 0.08);
          const freq = 90 + 620 * (norm ** 2);
          lp += (0.04 + 0.35 * norm) * (nextRand() - lp);
          const synth = Math.sin(2 * Math.PI * freq * t) * 0.6 + Math.sin(2 * Math.PI * freq * 1.5 * t) * 0.35;
          const sig = (synth + lp * 0.75) * env;
          L[i] = sig;
          R[i] = sig * 0.95;
        }
        return { L, R };
      },
    },
    {
      id: 'chime_warm',
      targetPeak: 0.92,
      drive: 1.3,
      build: () => {
        const { len, L, R } = createBuffers(1.7);
        const notes = [
          { t0: 0.0, f: 523.25 },
          { t0: 0.14, f: 659.25 },
          { t0: 0.28, f: 783.99 },
          { t0: 0.44, f: 1046.5 },
        ];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          let s = 0;
          for (const n of notes) {
            if (t >= n.t0) {
              const dt = t - n.t0;
              const att = dt < 0.01 ? dt / 0.01 : 1;
              s += (Math.sin(2 * Math.PI * n.f * dt) + Math.sin(2 * Math.PI * n.f * 2 * dt) * 0.28) * Math.exp(-dt * 2.5) * att;
            }
          }
          L[i] = s * 0.92;
          R[i] = s * 1.0;
        }
        return { L, R };
      },
    },
    {
      id: 'sad_violin_drone',
      targetPeak: 0.88,
      drive: 1.35,
      build: () => {
        const { len, L, R } = createBuffers(3.2);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const fade = Math.min(1, t / 0.4) * Math.min(1, (3.2 - t) / 0.45);
          const vib = 1 + 0.008 * Math.sin(2 * Math.PI * 5.2 * t);
          const f1 = 220 * vib;
          const f2 = 261.63 * vib;
          const f3 = 329.63 * vib;
          const str =
            Math.sin(2 * Math.PI * f1 * t) * 0.5 +
            Math.sin(2 * Math.PI * f2 * t) * 0.38 +
            Math.sin(2 * Math.PI * f3 * t) * 0.3 +
            Math.sin(4 * Math.PI * f1 * t) * 0.18;
          L[i] = str * fade;
          R[i] = str * fade * 0.94;
        }
        return { L, R };
      },
    },
    {
      id: 'clock_tick',
      targetPeak: 0.92,
      drive: 1.5,
      build: () => {
        const { len, L, R } = createBuffers(2.0);
        const ticks = [0.05, 0.55, 1.05, 1.55];
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          let s = 0;
          ticks.forEach((tk, idx) => {
            if (t >= tk) {
              const dt = t - tk;
              const f = idx % 2 === 0 ? 1850 : 1420;
              s += (Math.sin(2 * Math.PI * f * dt) * 0.78 + nextRand() * 0.52) * Math.exp(-dt * 95);
            }
          });
          L[i] = s;
          R[i] = s;
        }
        return { L, R };
      },
    },
    {
      id: 'rain_soft',
      targetPeak: 0.88,
      drive: 1.4,
      build: () => {
        const { len, L, R } = createBuffers(3.2);
        let lpL = 0;
        let lpR = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const fade = Math.min(1, t / 0.25) * Math.min(1, (3.2 - t) / 0.3);
          lpL += 0.22 * (nextRand() - lpL);
          lpR += 0.22 * (nextRand() - lpR);
          const drop = (i % 977 === 0 ? 0.45 : 0) + (i % 1613 === 0 ? 0.38 : 0);
          L[i] = (lpL * 0.72 + drop * 0.38) * fade;
          R[i] = (lpR * 0.72 + drop * 0.38) * fade;
        }
        return { L, R };
      },
    },
    {
      id: 'thunder_rumble',
      targetPeak: 0.95,
      drive: 1.8,
      build: () => {
        const { len, L, R } = createBuffers(2.6);
        let lpL = 0;
        let lpR = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const crack = t >= 0.03 ? nextRand() * Math.exp(-(t - 0.03) * 14) * 0.75 : 0;
          const rumbleEnv = Math.min(1, t / 0.12) * Math.exp(-t * 1.1);
          lpL += 0.045 * (nextRand() - lpL);
          lpR += 0.045 * (nextRand() - lpR);
          const sub = Math.sin(2 * Math.PI * (48 + 18 * Math.sin(2 * Math.PI * 2.1 * t)) * t) * 0.5;
          L[i] = (lpL * 1.2 + sub) * rumbleEnv + crack;
          R[i] = (lpR * 1.2 + sub) * rumbleEnv + crack * 0.92;
        }
        return { L, R };
      },
    },
    {
      id: 'wind_night',
      targetPeak: 0.88,
      drive: 1.4,
      build: () => {
        const { len, L, R } = createBuffers(3.2);
        let lpL = 0;
        let lpR = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const fade = Math.min(1, t / 0.3) * Math.min(1, (3.2 - t) / 0.35);
          const gust = 0.04 + 0.05 * Math.sin(2 * Math.PI * 0.45 * t);
          lpL += gust * (nextRand() - lpL);
          lpR += gust * (nextRand() - lpR);
          const howl = Math.sin(2 * Math.PI * (240 + 55 * Math.sin(2 * Math.PI * 0.35 * t)) * t) * 0.14;
          L[i] = (lpL * 0.85 + howl) * fade;
          R[i] = (lpR * 0.85 + howl * 0.88) * fade;
        }
        return { L, R };
      },
    },
    {
      id: 'crowd_cafe',
      targetPeak: 0.86,
      drive: 1.45,
      build: () => {
        const { len, L, R } = createBuffers(3.2);
        let lpL = 0;
        let lpR = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const fade = Math.min(1, t / 0.25) * Math.min(1, (3.2 - t) / 0.3);
          const chatterMod = 0.45 + 0.4 * Math.sin(2 * Math.PI * 2.3 * t) * Math.cos(2 * Math.PI * 1.1 * t);
          lpL += 0.14 * (nextRand() - lpL);
          lpR += 0.14 * (nextRand() - lpR);
          const clink = (i % 31121 < 900 ? Math.sin(2 * Math.PI * 2350 * t) * Math.exp(-((i % 31121) / sr) * 18) * 0.28 : 0);
          L[i] = (lpL * 0.9 * chatterMod + clink) * fade;
          R[i] = (lpR * 0.9 * chatterMod + clink * 0.7) * fade;
        }
        return { L, R };
      },
    },
    {
      id: 'crickets_night',
      targetPeak: 0.9,
      drive: 1.4,
      build: () => {
        const { len, L, R } = createBuffers(3.0);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const fade = Math.min(1, t / 0.2) * Math.min(1, (3.0 - t) / 0.25);
          const cycle = t % 0.75;
          const chirpBurst =
            cycle < 0.24 ? Math.pow(Math.max(0, Math.sin(2 * Math.PI * 28 * cycle)), 2) : 0;
          const carrier1 = Math.sin(2 * Math.PI * 4180 * t) * 0.65 + Math.sin(2 * Math.PI * 4230 * t) * 0.45;
          const cycle2 = (t + 0.38) % 0.88;
          const chirp2 = cycle2 < 0.2 ? Math.pow(Math.max(0, Math.sin(2 * Math.PI * 24 * cycle2)), 2) : 0;
          const carrier2 = Math.sin(2 * Math.PI * 3890 * t) * 0.5;
          L[i] = (carrier1 * chirpBurst * 0.8 + carrier2 * chirp2 * 0.5) * fade;
          R[i] = (carrier1 * chirpBurst * 0.55 + carrier2 * chirp2 * 0.8) * fade;
        }
        return { L, R };
      },
    },
    {
      id: 'record_scratch',
      targetPeak: 0.95,
      drive: 1.8,
      build: () => {
        const { len, L, R } = createBuffers(0.65);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.sin(Math.PI * (t / 0.65)) ** 0.5;
          const sweep = 950 * Math.exp(-t * 4.5) + 120 * Math.sin(2 * Math.PI * 19 * t);
          const grit = nextRand() * 0.55;
          const sig = (Math.sin(2 * Math.PI * sweep * t) * 0.8 + grit) * env;
          L[i] = sig;
          R[i] = sig * 0.94;
        }
        return { L, R };
      },
    },
    {
      id: 'comedy_boing',
      targetPeak: 0.94,
      drive: 1.6,
      build: () => {
        const { len, L, R } = createBuffers(0.95);
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.exp(-t * 3.1) * (t < 0.008 ? t / 0.008 : 1);
          const freq = 220 + 185 * (1 - Math.exp(-t * 6)) + 58 * Math.sin(2 * Math.PI * 15 * t) * Math.exp(-t * 2.2);
          const sig = (Math.sin(2 * Math.PI * freq * t) + 0.35 * Math.sin(4 * Math.PI * freq * t)) * env;
          L[i] = sig;
          R[i] = sig;
        }
        return { L, R };
      },
    },
    {
      id: 'crowd_gasp',
      targetPeak: 0.92,
      drive: 1.5,
      build: () => {
        const { len, L, R } = createBuffers(1.1);
        let lpL = 0;
        let lpR = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const env = Math.min(1, t / 0.09) * Math.exp(-Math.max(0, t - 0.14) * 3.2);
          lpL += 0.28 * (nextRand() - lpL);
          lpR += 0.28 * (nextRand() - lpR);
          const voice1 = Math.sin(2 * Math.PI * (340 + 160 * Math.exp(-t * 4)) * t) * 0.32;
          const voice2 = Math.sin(2 * Math.PI * (520 + 210 * Math.exp(-t * 5)) * t) * 0.26;
          L[i] = (lpL * 1.1 + voice1 + voice2) * env;
          R[i] = (lpR * 1.1 + voice1 * 0.9 + voice2 * 1.05) * env;
        }
        return { L, R };
      },
    },
    {
      id: 'applause_cheer',
      targetPeak: 0.93,
      drive: 1.55,
      build: () => {
        const { len, L, R } = createBuffers(2.6);
        let prev = 0;
        for (let i = 0; i < len; i++) {
          const t = i / sr;
          const fade = Math.min(1, t / 0.2) * Math.min(1, (2.6 - t) / 0.45);
          const n = nextRand();
          const hp = n - prev * 0.55;
          prev = n;
          const clapMod = 0.55 + 0.45 * Math.abs(Math.sin(2 * Math.PI * 11 * t) * Math.cos(2 * Math.PI * 7 * t));
          const cheer = Math.sin(2 * Math.PI * 440 * t) * 0.14 + Math.sin(2 * Math.PI * 554 * t) * 0.12;
          L[i] = (hp * clapMod * 0.95 + cheer) * fade;
          R[i] = (nextRand() * clapMod * 0.85 + cheer) * fade;
        }
        return { L, R };
      },
    },
  ];

  for (const spec of specs) {
    const outPath = path.resolve(sfxDir, `${spec.id}.wav`);
    if (!needsRebuild && fs.existsSync(outPath)) continue;
    const { L, R } = spec.build();
    normalizeStereo(L, R, spec.targetPeak ?? 0.94, spec.drive ?? 1.4);
    writeStereoWav16(outPath, L, R, sr);
  }
  if (needsRebuild) {
    fs.writeFileSync(markerPath, 'v3\n', 'utf-8');
  }
}

const inFlightRealSfxDownloads = new Map<string, Promise<string | null>>();

function getCustomSfxMetaPath(): string {
  return path.resolve(CUSTOM_SFX_DIR, '_index.json');
}

function readCustomSfxMetadata(): Record<string, string> {
  const metaPath = getCustomSfxMetaPath();
  if (!fs.existsSync(metaPath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf-8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCustomSfxMetadata(meta: Record<string, string>): void {
  fs.mkdirSync(CUSTOM_SFX_DIR, { recursive: true });
  fs.writeFileSync(getCustomSfxMetaPath(), JSON.stringify(meta, null, 2), 'utf-8');
}

function listCustomSfxItems(): Array<{
  id: string;
  label: string;
  filename: string;
  url: string;
  sizeBytes: number;
}> {
  fs.mkdirSync(CUSTOM_SFX_DIR, { recursive: true });
  const meta = readCustomSfxMetadata();
  const files = fs
    .readdirSync(CUSTOM_SFX_DIR)
    .filter((f) => /^custom_[a-z0-9_-]+\.wav$/i.test(f));
  return files
    .map((filename) => {
      const id = filename.replace(/\.wav$/i, '');
      const fullPath = path.resolve(CUSTOM_SFX_DIR, filename);
      const stat = fs.statSync(fullPath);
      const fallbackLabel = id
        .replace(/^custom_/i, '')
        .replace(/_[0-9a-f]{4,}$/i, '')
        .replace(/[_-]+/g, ' ')
        .trim();
      return {
        id,
        label: meta[id] || (fallbackLabel ? fallbackLabel : id),
        filename,
        url: `/api/workspace/sfx/${id}.wav`,
        sizeBytes: stat.size,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

async function ensureRealSfxFile(sfxId: string): Promise<string | null> {
  const cleaned = normalizeSfxId(sfxId);
  if (cleaned === 'none') return null;

  if (isCustomSfxId(cleaned)) {
    const customPath = resolveConfinedPath(CUSTOM_SFX_DIR, `${cleaned}.wav`);
    return customPath && fs.existsSync(customPath) ? customPath : null;
  }

  const realTarget = resolveConfinedPath(REAL_SFX_DIR, `${cleaned}.wav`);
  if (!realTarget) return null;
  if (fs.existsSync(realTarget)) {
    try {
      if (fs.statSync(realTarget).size > 2048) {
        return realTarget;
      }
    } catch {
      // re-fetch if corrupted
    }
  }

  const sourceUrl = REAL_SFX_SOURCE_URLS[cleaned];
  if (!sourceUrl) return null;

  const existingPromise = inFlightRealSfxDownloads.get(cleaned);
  if (existingPromise) return existingPromise;

  const downloadTask = (async (): Promise<string | null> => {
    const tmpRawPath = path.resolve(
      TMP_DIR,
      `sfx_dl_${cleaned}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    );
    const tmpOutWav = `${tmpRawPath}_norm.wav`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 14000);
      const resp = await fetch(sourceUrl, {
        signal: controller.signal,
        headers: { 'User-Agent': 'StoryFlowStudio/1.0' },
      });
      clearTimeout(timeout);
      if (!resp.ok) return null;

      const arrBuf = await resp.arrayBuffer();
      if (arrBuf.byteLength < 512) return null;
      fs.writeFileSync(tmpRawPath, Buffer.from(arrBuf));

      const isAmb = AMBIENCE_SFX_IDS.has(cleaned);
      const maxDur = isAmb ? 9.5 : 3.2;
      const fadeOutStart = isAmb ? 8.8 : 2.75;
      const afChain = isAmb
        ? `aresample=44100,aformat=channel_layouts=stereo,highpass=f=65,atrim=0:${maxDur},afade=t=in:st=0:d=0.25,afade=t=out:st=${fadeOutStart}:d=0.6,loudnorm=I=-21:TP=-2.5:LRA=11,alimiter=limit=0.85`
        : `aresample=44100,aformat=channel_layouts=stereo,highpass=f=55,atrim=0:${maxDur},afade=t=out:st=${fadeOutStart}:d=0.4,loudnorm=I=-17:TP=-2:LRA=11,alimiter=limit=0.88`;

      try {
        await runFfmpeg([
          '-y',
          '-i',
          tmpRawPath,
          '-vn',
          '-af',
          afChain,
          '-ar',
          '44100',
          '-ac',
          '2',
          '-c:a',
          'pcm_s16le',
          tmpOutWav,
        ]);
      } catch {
        // Simpler fallback filter if loudnorm fails on very short clips (<0.4s)
        await runFfmpeg([
          '-y',
          '-i',
          tmpRawPath,
          '-vn',
          '-af',
          `aresample=44100,aformat=channel_layouts=stereo,highpass=f=55,atrim=0:${maxDur},alimiter=limit=0.86`,
          '-ar',
          '44100',
          '-ac',
          '2',
          '-c:a',
          'pcm_s16le',
          tmpOutWav,
        ]);
      }

      if (fs.existsSync(tmpOutWav) && fs.statSync(tmpOutWav).size > 2048) {
        fs.mkdirSync(REAL_SFX_DIR, { recursive: true });
        fs.renameSync(tmpOutWav, realTarget);
        return realTarget;
      }
      return null;
    } catch (err) {
      console.warn(`Gagal mengunduh SFX asli (${cleaned}), pakai fallback lokal:`, (err as Error)?.message || err);
      return null;
    } finally {
      try {
        if (fs.existsSync(tmpRawPath)) fs.unlinkSync(tmpRawPath);
      } catch {}
      try {
        if (fs.existsSync(tmpOutWav)) fs.unlinkSync(tmpOutWav);
      } catch {}
      inFlightRealSfxDownloads.delete(cleaned);
    }
  })();

  inFlightRealSfxDownloads.set(cleaned, downloadTask);
  return downloadTask;
}

function resolveSfxSourcePath(sfxId?: string): string | null {
  if (!sfxId || sfxId === 'none') return null;
  const cleaned = normalizeSfxId(sfxId);
  if (cleaned === 'none') return null;
  if (isCustomSfxId(cleaned)) {
    const customPath = resolveConfinedPath(CUSTOM_SFX_DIR, `${cleaned}.wav`);
    return customPath && fs.existsSync(customPath) ? customPath : null;
  }
  const realPath = resolveConfinedPath(REAL_SFX_DIR, `${cleaned}.wav`);
  if (realPath && fs.existsSync(realPath)) return realPath;
  const fallback = resolveConfinedPath(SFX_DIR, `${cleaned}.wav`);
  return fallback && fs.existsSync(fallback) ? fallback : null;
}

async function resolveSfxSourcePathAsync(sfxId?: string): Promise<string | null> {
  if (!sfxId || sfxId === 'none') return null;
  const cleaned = normalizeSfxId(sfxId);
  if (cleaned === 'none') return null;
  const realPath = await ensureRealSfxFile(cleaned);
  if (realPath && fs.existsSync(realPath)) return realPath;
  return resolveSfxSourcePath(cleaned);
}

const STORY_LANGUAGE_CONFIG: Record<
  ServerStoryLanguage,
  {
    code: ServerStoryLanguage;
    name: string;
    pov: string;
    hookBadge: string;
    toneGuide: string;
    rtl: boolean;
  }
> = {
  id: {
    code: 'id',
    name: 'Bahasa Indonesia',
    pov: '"kamu"',
    hookBadge: 'HOOK PEMBUKA',
    toneGuide:
      'Bahasa Indonesia LISAN yang fleksibel & terdengar seperti manusia betulan mengobrol (BUKAN bahasa tulisan novel/buku pelajaran yang kaku!). Sesuaikan dengan konteks cerita: (1) Jika alur non-formal/santai/komedi/keluarga/isekai/sehari-hari, gunakan percakapan santai alami ("aku/kamu" atau "gue/lo" jika akrab/kocak, "udah", "gak/nggak", "aja", "nih", "sih", "dong", "kok", "lho", "kan", "kayaknya", "beneran", "bentar"); (2) Jika alur formal/kantor/CEO/kerajaan/resmi, pakai norma sopan yang sesuai ("saya/Anda", "Pak/Bu", "Yang Mulia") TAPI tetap luwes dan mengalir saat diucapkan lisan, tidak kaku seperti surat dinas. DILARANG KERAS frasa klise kaku seperti "namun entah mengapa", "firasatku mengatakan", "seolah tak pernah ada habisnya", "dengan pena di tanganku", "alangkah baiknya", "oleh karena itu", atau "sedang melakukan".',
    rtl: false,
  },
  en: {
    code: 'en',
    name: 'English',
    pov: '"you"',
    hookBadge: 'OPENING HOOK',
    toneGuide:
      'Natural spoken English that sounds like a real person talking out loud—use natural contractions ("I\'m", "don\'t", "can\'t", "wait a second") and casual conversational rhythm for everyday/comedy/modern stories, or warm, human-sounding polite speech for formal/professional/historical settings (never stiff textbook prose).',
    rtl: false,
  },
  ru: {
    code: 'ru',
    name: 'Russian (Русский)',
    pov: '"ты"',
    hookBadge: 'ВСТУПЛЕНИЕ',
    toneGuide:
      'Живая разговорная русская речь: непринуждённая и естественная для бытовых и комедийных сцен, либо уважительная ("Вы"), но тёплая и человечная для официальных сцен — без канцелярита и книжных штампов.',
    rtl: false,
  },
  ar: {
    code: 'ar',
    name: 'Arabic (العربية)',
    pov: '"أنت"',
    hookBadge: 'البداية',
    toneGuide:
      'لغة عربية سلسة وحيوية تناسب الإلقاء الصوتي الطبيعي؛ بسيطة وقريبة من الحديث اليومي في المواقف العادية، ومهذبة ومرنة في المواقف الرسمية بعيداً عن التكلف والجمود.',
    rtl: true,
  },
  de: {
    code: 'de',
    name: 'German (Deutsch)',
    pov: '"du"',
    hookBadge: 'EINSTIEG',
    toneGuide:
      'Natürliches, gesprochenes Deutsch mit lebendigen Partikeln ("mal", "halt", "eben", "echt") im Alltag und lockerem Ton, bzw. höflichem ("Sie") aber menschlich-flüssigem Ton in formellen Szenen — kein steifes Papierdeutsch.',
    rtl: false,
  },
};

function resolveStoryLanguage(raw?: unknown): ServerStoryLanguage {
  const code = String(raw || 'id').toLowerCase() as ServerStoryLanguage;
  return code in STORY_LANGUAGE_CONFIG ? code : 'id';
}

function buildStrictTargetLanguageLock(
  langMeta: (typeof STORY_LANGUAGE_CONFIG)[ServerStoryLanguage],
): string {
  if (langMeta.code === 'id') return '';
  return `=== CRITICAL OUTPUT LANGUAGE LOCK: ${langMeta.name.toUpperCase()} (${langMeta.code.toUpperCase()}) ONLY ===
1. EVEN IF the user's story idea, episode recap, character names, or these instructions contain Indonesian text, 100% of ALL viewer-facing story & VO fields ("project_title", "story_cta", "hook_tts.text", "scenes[].badge", EVERY "scenes[].lines[].text", "interactive_choice.prompt_question", and "interactive_choice.options[].label") MUST BE WRITTEN STRICTLY IN ${langMeta.name} (${langMeta.code.toUpperCase()}).
2. ZERO Indonesian words, particles, or sentences (NO "yang", "nggak", "udah", "kalo", "banget", "sih", "nih", "dong", "gue", "lo", "aku", "kamu") are allowed anywhere in the VO lines, hook, badge, title, or CTA!
3. GRAMMAR & VERB ACCURACY (CRITICAL): Every sentence must sound like a native ${langMeta.name} speaker talking out loud—use accurate verb tenses, natural subject-verb agreement, authentic phrasal verbs, and idiomatic everyday expressions. NEVER write stiff word-for-word literal translations from Indonesian!
=================================================================\n\n`;
}

const INDONESIAN_BLEED_MARKERS = new Set([
  'yang', 'tidak', 'nggak', 'gak', 'udah', 'sudah', 'karena', 'dengan', 'untuk',
  'saya', 'kamu', 'aku', 'gue', 'gua', 'banget', 'bisa', 'jadi', 'kalau', 'kalo',
  'tapi', 'tetapi', 'dari', 'dalam', 'akan', 'juga', 'atau', 'mereka', 'kita',
  'kami', 'saja', 'aja', 'nih', 'sih', 'dong', 'lho', 'kok', 'bang', 'pak', 'bu',
  'mbak', 'mas', 'biar', 'buat', 'kayak', 'kayaknya', 'beneran', 'bentar', 'terus',
  'lagi', 'masih', 'belum', 'jangan', 'harus', 'semua', 'cuma', 'hanya', 'waktu',
]);

function detectIndonesianBleedInVoLines(
  langCode: ServerStoryLanguage,
  texts: string[],
): boolean {
  if (langCode === 'id') return false;
  const combined = texts.join(' ').toLowerCase();
  const tokens = combined.match(/[a-z]{2,}/g) || [];
  if (tokens.length < 12) return false;
  let idHits = 0;
  for (const tok of tokens) {
    if (INDONESIAN_BLEED_MARKERS.has(tok)) idHits += 1;
  }
  const ratio = idHits / tokens.length;
  return idHits >= 6 && ratio >= 0.09;
}

function buildVoLanguageToneGuide(
  langMeta: (typeof STORY_LANGUAGE_CONFIG)[ServerStoryLanguage],
  deliveryStyle: 'auto' | 'story' | 'education',
): string {
  const isId = langMeta.code === 'id';
  if (deliveryStyle === 'education') {
    return isId
      ? 'WAJIB GAYA BAHASA PENDIDIKAN (SOPAN & MENDIDIK): Gunakan kata-kata yang sopan, santun, ramah, jelas, dan bernilai mendidik (sapaan hangat seperti "kita", "teman-teman", "Anda", atau "Bapak/Ibu"). DILARANG memakai bahasa kasar, slang jalanan, "gue/lo", atau celetukan asbun yang kurang sopan! Tetap gunakan kalimat lisan yang mengalir enak didengar saat dibacakan VO, bukan kalimat kaku seperti surat resmi.'
      : `EDUCATIONAL POLITE TONE REQUIRED: Use respectful, warm, well-spoken, and educational language appropriate for teaching/explaining to viewers (no crude slang or flippant jokes), while keeping spoken rhythm natural and engaging for voice-over. Base guide: ${langMeta.toneGuide}`;
  }
  if (deliveryStyle === 'story') {
    return isId
      ? 'WAJIB GAYA VO CERITA (ANAK ZAMAN SEKARANG — SANTAI, SUPEL, ASBUN): Untuk narasi maupun dialog VO, pakai gaya bicara senatural anak zaman sekarang yang santai, supel, akrab, ceplas-ceplos, ekspresif, dan agak asbun (spontan lucu/nyeleneh tapi tetap nyambung dan sopan wajar)! Pakai kosakata ngobrol masa kini yang enak dibaca TTS seperti "aku/kamu" atau "gue/lo" (saat akrab/kocak), "nih, sih, dong, kok, lho, kan, tuh, bentar, seriusan, jujur aja, kepikiran nggak sih, vibes-nya, auto panik, ya kali, masa iya sih, gila sih, santai aja, beneran, kayaknya, udah, nggak/gak, aja". HINDARI singkatan SMS yang susah dibaca TTS ("udh/g/bgt/yg") dan DILARANG kalimat novel/buku pelajaran yang kaku!'
      : `MODERN CASUAL STORYTELLING TONE REQUIRED: Write all VO narration and dialogue like a warm, outgoing, relatable young modern creator talking casually and spontaneously—lively, witty, conversational, and expressive (never stiff textbook or formal prose). Base guide: ${langMeta.toneGuide}`;
  }
  return isId
    ? `SESUAIKAN GAYA BAHASA OTOMATIS: (1) Jika isi konten bersifat PENDIDIKAN/EDUKASI/KESEHATAN/RELIGI/PELAJARAN -> WAJIB gunakan kata yang SOPAN, santun, ramah, dan mendidik ("kita/Anda/teman-teman", tanpa "gue/lo" atau asbun); (2) Jika isi konten bersifat CERITA/DRAMA/KOMEDI/HIBURAN -> buat VO senatural anak zaman sekarang yang SANTAI, SUPEL, akrab, dan agak ASBUN ("nih, sih, kok, bentar, seriusan, ya kali, auto, kayaknya, udah, nggak/gak, aja"). Tetap hindari bahasa novel kaku!`
    : `AUTO TONE BY CONTENT: (1) If educational/instructional/serious -> keep wording polite, respectful, and clear; (2) If story/comedy/everyday drama -> make VO naturally casual, outgoing, modern, and spontaneously witty. Base guide: ${langMeta.toneGuide}`;
}

function findSystemFont(language: ServerStoryLanguage = 'id'): string | null {
  const candidates =
    language === 'ar'
      ? [
          '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Bold.ttf',
          '/usr/share/fonts/truetype/noto/NotoNaskhArabic-Regular.ttf',
          '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
        ]
      : [
          '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
          '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
          '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
          '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
          '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
          '/usr/share/fonts/TTF/DejaVuSans-Bold.ttf',
        ];
  for (const fontPath of candidates) {
    if (fs.existsSync(fontPath)) {
      return fontPath;
    }
  }
  return null;
}

function escapeFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function wrapTextLines(text: string, maxChars = 54): string {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 3).join('\n');
}

const EDGE_TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const EDGE_WSS_URL = `wss://api.msedgeservices.com/tts/cognitiveservices/websocket/v1?Ocp-Apim-Subscription-Key=${EDGE_TRUSTED_CLIENT_TOKEN}`;
const EDGE_CHROMIUM_VERSION = '143.0.3650.75';
const EDGE_CHROMIUM_MAJOR = EDGE_CHROMIUM_VERSION.split('.')[0];
const EDGE_SEC_MS_GEC_VERSION = `1-${EDGE_CHROMIUM_VERSION}`;
let edgeClockSkewSeconds = 0;

interface ServerEdgeVoice {
  shortName: string;
  friendlyName: string;
  gender: string;
  locale: string;
  language: string;
  personalities: string[];
}

type ServerCharacterSlotId =
  | 'char_a'
  | 'char_b'
  | 'char_c'
  | 'char_d'
  | 'char_e'
  | 'char_f'
  | 'char_g'
  | 'char_h';

const ALL_SERVER_CHAR_SLOTS: readonly ServerCharacterSlotId[] = [
  'char_a',
  'char_b',
  'char_c',
  'char_d',
  'char_e',
  'char_f',
];

const SERVER_CHAR_SLOT_SET = new Set<string>(ALL_SERVER_CHAR_SLOTS);

function resolveServerSpeakerToken(
  raw: unknown,
  characters: Array<{ id?: string; name?: string }> = [],
  opts: { allowNarrator?: boolean } = {},
): 'narrator' | ServerCharacterSlotId | null {
  const allowNarrator = opts.allowNarrator !== false;
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  if (SERVER_CHAR_SLOT_SET.has(lower)) {
    return lower as ServerCharacterSlotId;
  }
  if (
    allowNarrator &&
    (lower === 'narrator' ||
      lower === 'narator' ||
      lower === 'pencerita' ||
      lower === 'voiceover' ||
      lower === 'vo')
  ) {
    return 'narrator';
  }

  // Handle formatted/uppercase tokens like "CHAR_B", "char_b (Tono)", "CHAR_B · Tono", "char-b"
  const slotMatch = lower.match(/\bchar[\s_-]*([a-h])\b/i);
  if (slotMatch?.[1]) {
    const candidate = `char_${slotMatch[1].toLowerCase()}`;
    if (SERVER_CHAR_SLOT_SET.has(candidate)) {
      return candidate as ServerCharacterSlotId;
    }
  }

  // Handle "Tokoh B", "Character B", or bare letter "B"
  const labelMatch = lower.match(/^(?:tokoh|character|karakter|speaker|pembicara)?\s*([a-h])$/i);
  if (labelMatch?.[1]) {
    const candidate = `char_${labelMatch[1].toLowerCase()}`;
    if (SERVER_CHAR_SLOT_SET.has(candidate)) {
      return candidate as ServerCharacterSlotId;
    }
  }

  // Match against character names (exact match first, then unique first-word match)
  const cleanCandidate = lower
    .replace(/\s*\([^)]*\)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const matchedExact = characters.find((c) => {
    const id = typeof c?.id === 'string' ? c.id.trim().toLowerCase() : '';
    const name = typeof c?.name === 'string' ? c.name.trim().toLowerCase() : '';
    return SERVER_CHAR_SLOT_SET.has(id) && name.length >= 2 && name === cleanCandidate;
  });
  if (matchedExact?.id) {
    return matchedExact.id.trim().toLowerCase() as ServerCharacterSlotId;
  }

  const firstWordMatches = characters.filter((c) => {
    const id = typeof c?.id === 'string' ? c.id.trim().toLowerCase() : '';
    const name = typeof c?.name === 'string' ? c.name.trim().toLowerCase() : '';
    if (!SERVER_CHAR_SLOT_SET.has(id) || name.length < 2) return false;
    const parts = name.split(/[\s-]+/).filter((p) => p.length >= 2);
    return parts.includes(cleanCandidate);
  });
  if (firstWordMatches.length === 1 && firstWordMatches[0]?.id) {
    return firstWordMatches[0].id.trim().toLowerCase() as ServerCharacterSlotId;
  }

  return null;
}

const SERVER_EDGE_DEFAULT_PROFILES: Record<
  ServerStoryLanguage,
  Record<'narrator' | ServerCharacterSlotId, { voice: string; pitch?: number; rate?: number }>
> = {
  id: {
    narrator: { voice: 'id-ID-ArdiNeural', pitch: -1, rate: -2 },
    char_a: { voice: 'id-ID-ArdiNeural' },
    char_b: { voice: 'id-ID-GadisNeural' },
    char_c: { voice: 'id-ID-ArdiNeural', pitch: -5, rate: 0 },
    char_d: { voice: 'id-ID-GadisNeural', pitch: 4, rate: 2 },
    char_e: { voice: 'id-ID-ArdiNeural', pitch: 4, rate: 4 },
    char_f: { voice: 'id-ID-GadisNeural', pitch: -4, rate: -2 },
    char_g: { voice: 'id-ID-ArdiNeural', pitch: -8, rate: -4 },
    char_h: { voice: 'id-ID-GadisNeural', pitch: 7, rate: 4 },
  },
  en: {
    narrator: { voice: 'en-US-BrianMultilingualNeural', pitch: -1, rate: -2 },
    char_a: { voice: 'en-US-AndrewMultilingualNeural' },
    char_b: { voice: 'en-US-AvaMultilingualNeural' },
    char_c: { voice: 'en-US-GuyNeural' },
    char_d: { voice: 'en-US-EmmaMultilingualNeural' },
    char_e: { voice: 'en-US-ChristopherNeural' },
    char_f: { voice: 'en-US-JennyNeural' },
    char_g: { voice: 'en-GB-RyanNeural' },
    char_h: { voice: 'en-GB-SoniaNeural' },
  },
  ru: {
    narrator: { voice: 'ru-RU-DmitryNeural', pitch: -2, rate: -2 },
    char_a: { voice: 'ru-RU-DmitryNeural' },
    char_b: { voice: 'ru-RU-SvetlanaNeural' },
    char_c: { voice: 'ru-RU-DmitryNeural', pitch: -6, rate: 0 },
    char_d: { voice: 'ru-RU-SvetlanaNeural', pitch: 4, rate: 2 },
    char_e: { voice: 'ru-RU-DmitryNeural', pitch: 4, rate: 4 },
    char_f: { voice: 'ru-RU-SvetlanaNeural', pitch: -4, rate: -2 },
    char_g: { voice: 'ru-RU-DmitryNeural', pitch: -9, rate: -4 },
    char_h: { voice: 'ru-RU-SvetlanaNeural', pitch: 7, rate: 4 },
  },
  ar: {
    narrator: { voice: 'ar-SA-HamedNeural', pitch: -1, rate: -2 },
    char_a: { voice: 'ar-SA-HamedNeural' },
    char_b: { voice: 'ar-SA-ZariyahNeural' },
    char_c: { voice: 'ar-EG-ShakirNeural' },
    char_d: { voice: 'ar-EG-SalmaNeural' },
    char_e: { voice: 'ar-AE-HamdanNeural' },
    char_f: { voice: 'ar-AE-FatimaNeural' },
    char_g: { voice: 'ar-SA-HamedNeural', pitch: -6, rate: -2 },
    char_h: { voice: 'ar-SA-ZariyahNeural', pitch: 5, rate: 3 },
  },
  de: {
    narrator: { voice: 'de-DE-ConradNeural', pitch: -1, rate: -2 },
    char_a: { voice: 'de-DE-ConradNeural' },
    char_b: { voice: 'de-DE-KatjaNeural' },
    char_c: { voice: 'de-DE-KillianNeural' },
    char_d: { voice: 'de-DE-AmalaNeural' },
    char_e: { voice: 'de-DE-FlorianMultilingualNeural' },
    char_f: { voice: 'de-DE-SeraphinaMultilingualNeural' },
    char_g: { voice: 'de-AT-JonasNeural' },
    char_h: { voice: 'de-AT-IngridNeural' },
  },
};

let edgeVoiceCache: { fetchedAt: number; voices: ServerEdgeVoice[] } | null = null;

function generateEdgeSecMsGec(): string {
  let ticks = Math.floor(Date.now() / 1000 + edgeClockSkewSeconds) + 11644473600;
  ticks -= ticks % 300;
  ticks *= 1e7;
  return crypto
    .createHash('sha256')
    .update(`${ticks.toFixed(0)}${EDGE_TRUSTED_CLIENT_TOKEN}`, 'ascii')
    .digest('hex')
    .toUpperCase();
}

function escapeXmlForSsml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function prepareEdgeTtsScript(rawText: string): string {
  return rawText
    // Remove markdown emphasis markers so TTS never reads "asterisk"
    .replace(/[*_`~]+/g, '')
    // Convert typographic dashes into natural spoken comma pauses
    .replace(/\s*[—–]\s*/g, ', ')
    // Normalize Unicode ellipsis & curly quotes
    .replace(/…/g, '...')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    // Strip non-printable control characters
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatEdgeVoiceSsmlName(shortOrFull: string): { voiceFull: string; xmlLang: string } {
  const cleaned = shortOrFull.trim() || 'id-ID-ArdiNeural';
  if (cleaned.startsWith('Microsoft Server Speech Text to Speech Voice')) {
    const langMatch = cleaned.match(/\(([^,]+),/);
    return { voiceFull: cleaned, xmlLang: langMatch?.[1] || 'en-US' };
  }
  const match = /^([a-z]{2,})-([A-Za-z]{2,}(?:-[A-Za-z]+)?)-(.+Neural)$/.exec(cleaned);
  if (match) {
    const [, lang, region, name] = match;
    const locale = `${lang}-${region}`;
    return {
      voiceFull: `Microsoft Server Speech Text to Speech Voice (${locale}, ${name})`,
      xmlLang: locale,
    };
  }
  return {
    voiceFull: `Microsoft Server Speech Text to Speech Voice (id-ID, ArdiNeural)`,
    xmlLang: 'id-ID',
  };
}

function splitTextForEdgeChunks(text: string, maxChars = 1800): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    const slice = remaining.slice(0, maxChars);
    let splitAt = Math.max(
      slice.lastIndexOf('. '),
      slice.lastIndexOf('! '),
      slice.lastIndexOf('? '),
      slice.lastIndexOf('؟ '),
      slice.lastIndexOf(', '),
    );
    if (splitAt > maxChars * 0.35) {
      splitAt += 1;
    } else {
      splitAt = slice.lastIndexOf(' ');
      if (splitAt <= 0) splitAt = maxChars;
    }
    const head = remaining.slice(0, splitAt).trim();
    if (head) chunks.push(head);
    remaining = remaining.slice(splitAt).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

async function synthesizeEdgeChunk(opts: {
  text: string;
  voiceFull: string;
  xmlLang: string;
  rate: string;
  pitch: string;
  volume: string;
}): Promise<Buffer> {
  const { default: WebSocket } = await import('ws');
  const runOnce = () =>
    new Promise<Buffer>((resolve, reject) => {
      const connId = crypto.randomBytes(16).toString('hex');
      const muid = crypto.randomBytes(16).toString('hex').toUpperCase();
      const url = `${EDGE_WSS_URL}&Sec-MS-GEC=${generateEdgeSecMsGec()}&Sec-MS-GEC-Version=${EDGE_SEC_MS_GEC_VERSION}&ConnectionId=${connId}`;
      const audioChunks: Buffer[] = [];
      let settled = false;

      const ws = new WebSocket(url, {
        headers: {
          Pragma: 'no-cache',
          'Cache-Control': 'no-cache',
          Origin: 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
          'User-Agent': `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${EDGE_CHROMIUM_MAJOR}.0.0.0 Safari/537.36 Edg/${EDGE_CHROMIUM_MAJOR}.0.0.0`,
          'Accept-Encoding': 'gzip, deflate, br, zstd',
          'Accept-Language': 'en-US,en;q=0.9',
          Cookie: `muid=${muid};`,
        },
        handshakeTimeout: 10000,
      });

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          ws.terminate();
        } catch {
          // Ignore terminate errors
        }
        reject(new Error('Koneksi Edge-TTS melebihi batas waktu (15 detik).'));
      }, 15000);

      const finish = (err?: Error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
            ws.close();
          }
        } catch {
          // Ignore close errors
        }
        if (err) {
          reject(err);
        } else if (audioChunks.length === 0) {
          reject(new Error('Edge-TTS tidak mengembalikan data audio. Periksa nama suara atau teks.'));
        } else {
          resolve(Buffer.concat(audioChunks));
        }
      };

      ws.on('open', () => {
        const ts = new Date()
          .toUTCString()
          .replace('GMT', 'GMT+0000 (Coordinated Universal Time)');
        ws.send(
          `X-Timestamp:${ts}\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n{"context":{"synthesis":{"audio":{"metadataoptions":{"sentenceBoundaryEnabled":"false","wordBoundaryEnabled":"false"},"outputFormat":"audio-24khz-48kbitrate-mono-mp3"}}}}\r\n`,
        );
        const escaped = escapeXmlForSsml(opts.text);
        const ssml = `<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='${opts.xmlLang}'><voice name='${opts.voiceFull}'><prosody pitch='${opts.pitch}' rate='${opts.rate}' volume='${opts.volume}'>${escaped}</prosody></voice></speak>`;
        ws.send(
          `X-RequestId:${connId}\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:${ts}Z\r\nPath:ssml\r\n\r\n${ssml}`,
        );
      });

      ws.on('message', (data: Buffer, isBinary: boolean) => {
        if (isBinary) {
          if (data.length < 2) return;
          const headerLen = data.readUInt16BE(0);
          if (headerLen + 2 > data.length) return;
          const headerStr = data.subarray(2, headerLen + 2).toString('utf8');
          if (
            headerStr.includes('Path:audio') &&
            headerStr.includes('Content-Type:audio/mpeg')
          ) {
            const payload = data.subarray(headerLen + 2);
            if (payload.length > 0) {
              audioChunks.push(Buffer.from(payload));
            }
          }
        } else {
          const textMsg = data.toString('utf8');
          if (textMsg.includes('Path:turn.end')) {
            finish();
          }
        }
      });

      ws.on('unexpected-response', (_req, response) => {
        const statusCode = response.statusCode || 500;
        const serverDate = response.headers?.date;
        if (statusCode === 403 && typeof serverDate === 'string') {
          const parsedMs = new Date(serverDate).getTime();
          if (Number.isFinite(parsedMs)) {
            edgeClockSkewSeconds = parsedMs / 1000 - Date.now() / 1000;
          }
        }
        const err = new Error(`EDGE_WSS_HTTP_${statusCode}`) as Error & { statusCode?: number };
        err.statusCode = statusCode;
        finish(err);
      });

      ws.on('error', (err) => {
        finish(err instanceof Error ? err : new Error(String(err)));
      });

      ws.on('close', (code) => {
        if (!settled) {
          if (audioChunks.length > 0) {
            finish();
          } else {
            finish(new Error(`Koneksi Edge-TTS ditutup sebelum audio selesai (${code}).`));
          }
        }
      });
    });

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      return await runOnce();
    } catch (err) {
      lastErr = err;
      const statusCode = (err as { statusCode?: number })?.statusCode;
      const msg = err instanceof Error ? err.message.toLowerCase() : '';
      const isTransient =
        statusCode === 403 ||
        msg.includes('batas waktu') ||
        msg.includes('ditutup sebelum') ||
        msg.includes('econnreset') ||
        msg.includes('etimedout') ||
        msg.includes('socket hang up');
      if (!isTransient || attempt === 2) {
        throw err;
      }
      await sleep(350 * (attempt + 1));
    }
  }
  throw lastErr;
}

async function synthesizeEdgeTtsBuffer(opts: {
  text: string;
  voice: string;
  rateOffset: number;
  pitchOffset: number;
  volumeOffset: number;
}): Promise<Buffer> {
  const prepared = prepareEdgeTtsScript(opts.text);
  if (!prepared) {
    throw new Error('Teks narasi kosong setelah dibersihkan.');
  }
  const { voiceFull, xmlLang } = formatEdgeVoiceSsmlName(opts.voice);
  const safeRate = Math.max(-50, Math.min(100, Math.round(opts.rateOffset)));
  const safePitch = Math.max(-50, Math.min(50, Math.round(opts.pitchOffset)));
  const safeVolume = Math.max(-50, Math.min(50, Math.round(opts.volumeOffset)));
  const rateStr = `${safeRate >= 0 ? '+' : ''}${safeRate}%`;
  const pitchStr = `${safePitch >= 0 ? '+' : ''}${safePitch}Hz`;
  const volumeStr = `${safeVolume >= 0 ? '+' : ''}${safeVolume}%`;

  const chunks = splitTextForEdgeChunks(prepared, 1800);
  const mp3Parts: Buffer[] = [];
  for (const chunk of chunks) {
    const part = await synthesizeEdgeChunk({
      text: chunk,
      voiceFull,
      xmlLang,
      rate: rateStr,
      pitch: pitchStr,
      volume: volumeStr,
    });
    mp3Parts.push(part);
  }
  return Buffer.concat(mp3Parts);
}

function stripClothingFromCharacterDna(rawDna: string): string {
  const input = String(rawDna || '').trim();
  if (!input) return '';

  const rawSentences = input
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const clothingWordPattern =
    /\b(camisole|spaghetti[- ]strap|tank[- ]?top|singlet|undershirt|t-shirt|tshirt|tee|shirt|overshirt|flannel|turtleneck|pullover|knitwear|outerwear|parka|windbreaker|polo|button-?(?:down|up)|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|vest|suit|tuxedo|uniform|apron|dress|gown|skirt|midi[- ]skirt|mini[- ]skirt|maxi[- ]skirt|pleated[- ]skirt|denim[- ]skirt|pants|trousers|jeans|shorts|culottes|chinos|slacks|khakis|joggers|sweatpants|leggings|socks|shoes|sneakers|boots|heels|sandals|flip[- ]flops?|loafers?|flats|slip-?ons?|slippers|brassiere|bra|lingerie|outfit|attire|garment|clothing|clothes|costume|apparel|crop[- ]top|tube[- ]top|sleeveless[- ]top|polo[- ]shirt|collared|necktie|bowtie|batik|koko|gamis|handbag|tote[- ]bag|sling[- ]bag|crossbody|backpack|purse|clutch|belt|wristwatch|watch|bracelet|necklace|earrings|sunglasses|cap|hat|beanie|sarong|kebaya)\b/i;

  const dressedLeadPattern =
    /^(?:and\s+)?(?:she\s+is\s+|he\s+is\s+|they\s+are\s+|is\s+)?(?:dressed\s+in|clad\s+in|wearing|paired\s+with)\s+(?:a|an|the)?\s*(?:simple|casual|formal|fitted|form-fitting|loose|plain|white|black|red|blue|green|olive|mustard|navy|cream|beige|brown|grey|gray|dark|light|[a-z-]+\s+){0,4}(?:camisole|spaghetti|tank|singlet|shirt|overshirt|flannel|turtleneck|t-shirt|tee|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|vest|dress|skirt|pants|trousers|jeans|shorts|culottes|chinos|shoes|sneakers|sandals|uniform|apron|outfit|attire|garment|top|footwear)\b/i;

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
        /,?\s*\b(?:and\s+)?(?:she\s+is\s+|he\s+is\s+|they\s+are\s+|is\s+)?(?:dressed\s+in|clad\s+in|wearing|paired\s+with)\s+(?:a|an|the)?[^.!?]*?\b(?:camisole|spaghetti[- ]strap|tank[- ]?top|singlet|undershirt|t-shirt|tshirt|tee|shirt|overshirt|flannel|turtleneck|pullover|knitwear|outerwear|parka|windbreaker|polo|button-?(?:down|up)|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|vest|suit|uniform|apron|dress|gown|skirt|pants|trousers|jeans|shorts|culottes|chinos|slacks|shoes|sneakers|boots|sandals|slippers|heels|loafers|flats|outfit|attire|garment|clothing|clothes|costume|top|footwear|batik|koko|gamis|handbag|backpack|watch|wristwatch|bracelet|necklace|earrings|belt)\b[^.!?]*/gi,
        '',
      )
      .replace(
        /,?\s*\b(?:with|in)\s+(?:a|an|the)?[^,.;!?]*?\b(?:camisole|spaghetti[- ]strap|tank[- ]?top|singlet|t-shirt|tshirt|tee|shirt|overshirt|flannel|turtleneck|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|vest|dress|skirt|pants|trousers|jeans|culottes|chinos|shoes|sneakers|sandals|slippers|heels|uniform|apron|outfit|attire|handbag|backpack|watch|wristwatch|belt)\b[^,.;!?]*/gi,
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
      // Preserve facial/hair clauses while pruning purely garment-only comma chunks
      const prunedChunks = cleaned
        .split(/,\s*/)
        .map((chunk) => chunk.trim())
        .filter((chunk) => chunk && (!clothingWordPattern.test(chunk) || facialIdentityKeywordPattern.test(chunk)));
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

const SERVER_STRAY_GARMENT_TERMS =
  '(?:camisole|tank[- ]?top|singlet|undershirt|t-?shirt|tee|shirt|overshirt|flannel|turtleneck|blouse|sweater|hoodie|cardigan|jacket|coat|blazer|vest|suit|uniform|apron|dress|gown|skirt|pants|trousers|jeans|shorts|culottes|chinos|slacks|khakis|shoes|sneakers|boots|heels|sandals|loafers|flats|outfit|attire|garment|clothing|clothes|costume|button-?(?:down|up)|collared\\s+shirt|polo\\s+shirt|batik|koko|gamis|knitwear|pullover|outerwear|parka|windbreaker|scarf|necktie|bowtie)';

function sanitizeActionPromptServer(rawText: string): string {
  const input = String(rawText || '').trim();
  if (!input) return '';
  let out = input
    .replace(
      new RegExp(
        `,?\\s*\\b(?:while\\s+)?(?:she\\s+is\\s+|he\\s+is\\s+|they\\s+are\\s+|is\\s+)?(?:dressed\\s+in|clad\\s+in|wearing|sporting|in\\s+(?:a|an|her|his|their))\\s+(?:a|an|the|her|his|their)?[^.;!?]*?\\b${SERVER_STRAY_GARMENT_TERMS}\\b[^.;!?]*`,
        'gi',
      ),
      '',
    )
    .replace(
      new RegExp(
        `,?\\s*\\b(?:paired|styled|layered|matched)\\s+with\\s+(?:a|an|the|her|his|their)?[^.;!?]*?\\b${SERVER_STRAY_GARMENT_TERMS}\\b[^.;!?]*`,
        'gi',
      ),
      '',
    )
    .replace(
      /,?\s*\b(?:looking|staring|gazing|smiling|glancing)\s+(?:directly\s+|straight\s+)?(?:at|into|toward|towards)\s+(?:the\s+)?(?:camera(?:\s+lens)?|lens|viewer)\b/gi,
      '',
    )
    .replace(
      /,?\s*\b(?:making\s+)?direct\s+eye\s+contact\s+with\s+(?:the\s+)?(?:camera(?:\s+lens)?|viewer|lens)\b/gi,
      '',
    )
    .replace(
      /,?\s*\bwith\s+a\s+(?:slow\s+zoom\s+(?:in|out)|pan\s+(?:left|right)|static\s+camera)\b/gi,
      '',
    )
    .replace(/\s+,/g, ',')
    .replace(/,\s*,+/g, ',')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/\s{2,}/g, ' ')
    .replace(/^[,;:\s-]+/, '')
    .trim();
  return out || input;
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: '35mb' }));
  registerSettingsRoutes(app);

  // NEXABOT: kirim job video (t2v). Status & hasil menyusul setelah endpoint polling terdokumentasi.
  app.post('/api/nexabot/video', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, unknown>;
      const result = await submitNexabotVideo({
        prompt: String(body.prompt || ''),
        duration: Number(body.duration ?? 8),
        mode: 't2v',
        model: typeof body.model === 'string' ? body.model : 'omni_flash',
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, jobId: result.jobId, status: result.status });
    } catch (err) {
      if (err instanceof NexabotError) {
        const code = err.httpStatus >= 400 && err.httpStatus < 600 ? err.httpStatus : 500;
        res.status(code).json({ error: err.message, upstreamStatus: err.httpStatus });
        return;
      }
      res.status(500).json({ error: err instanceof Error ? err.message : 'Gagal mengirim job NEXABOT.' });
    }
  });

  let ffmpegReady = false;
  let ffmpegInFlightCheck: Promise<boolean> | null = null;
  const ensureFfmpegReady = async (): Promise<boolean> => {
    if (ffmpegReady) return true;
    if (ffmpegInFlightCheck) return ffmpegInFlightCheck;
    ffmpegInFlightCheck = (async () => {
      try {
        const resolved = await resolveFfmpegBinary();
        const ok = Boolean(resolved);
        if (ok) {
          ffmpegReady = true;
        }
        return ok;
      } catch {
        return false;
      } finally {
        ffmpegInFlightCheck = null;
      }
    })();
    return ffmpegInFlightCheck;
  };

  let sfxAssetsReady = false;
  const ensureSfxOnce = () => {
    if (sfxAssetsReady) return;
    ensureStorySfxAssets(SFX_DIR);
    sfxAssetsReady = true;
  };
  const sfxInitPromise = new Promise<void>((resolve) => {
    setImmediate(() => {
      try {
        ensureSfxOnce();
      } catch (err) {
        console.error('Gagal menyiapkan aset SFX default:', err);
      }
      resolve();
    });
  });

  // 0. Instant health check endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    if (!ffmpegReady) {
      void ensureFfmpegReady();
    }
    res.json({
      ok: true,
      ffmpegAvailable: ffmpegReady,
    });
  });

  const resolveElevenLabsApiKey = (): string => {
    return keyPool.pick('elevenlabs')?.value || '';
  };

  const maskApiKeyPreview = (key: string): string => {
    if (!key) return '';
    if (key.length <= 10) return `${key.slice(0, 3)}*** (${key.length} kar)`;
    return `${key.slice(0, 6)}...${key.slice(-4)} (${key.length} kar)`;
  };

  const parseElevenLabsUpstreamError = (
    status: number,
    rawBody: string,
  ): {
    errorStatus: string;
    detailMessage: string;
    friendlyError: string;
  } => {
    let errorStatus = '';
    let errorCode = '';
    let detailMessage = '';
    try {
      const parsed = JSON.parse(rawBody);
      const detail = parsed?.detail;
      if (detail && typeof detail === 'object') {
        errorStatus = typeof detail.status === 'string' ? detail.status : '';
        errorCode = typeof detail.code === 'string' ? detail.code : '';
        detailMessage = typeof detail.message === 'string' ? detail.message : '';
      } else if (typeof detail === 'string') {
        detailMessage = detail;
      } else if (typeof parsed?.message === 'string') {
        detailMessage = parsed.message;
      }
    } catch {
      detailMessage = rawBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);
    }

    const combinedCode = (errorStatus || errorCode).toLowerCase();
    const msgLower = detailMessage.toLowerCase();

    if (
      combinedCode === 'detected_unusual_activity' ||
      msgLower.includes('unusual activity detected') ||
      msgLower.includes('free tier usage disabled')
    ) {
      return {
        errorStatus: errorStatus || 'detected_unusual_activity',
        detailMessage,
        friendlyError: `Ditolak ElevenLabs (${status}: detected_unusual_activity) — BUKAN karena API Key salah. Akun Free Tier ElevenLabs memblokir akses dari IP server cloud bersama (Cloud Run / AI Studio). Detail asli: "${detailMessage || 'Unusual activity detected'}". Solusi: gunakan Edge-TTS (Gratis) untuk tokoh terkait, atau gunakan paket berbayar ElevenLabs (Starter+) agar IP server cloud diizinkan.`,
      };
    }

    if (
      combinedCode === 'missing_permissions' ||
      msgLower.includes('missing the permission') ||
      msgLower.includes('missing permission')
    ) {
      return {
        errorStatus: errorStatus || 'missing_permissions',
        detailMessage,
        friendlyError: `API Key ElevenLabs terbaca valid, tetapi izin (Permissions) pada key baru belum dicentang (${detailMessage || 'missing_permissions'}). Buka dashboard ElevenLabs > API Keys > ubah/buat key dengan izin "Text to Speech = Access", "Voices = Read", dan "User = Read" (atau pilih Unrestricted).`,
      };
    }

    if (combinedCode === 'api_key_id_used_as_api_key') {
      return {
        errorStatus: 'api_key_id_used_as_api_key',
        detailMessage,
        friendlyError:
          'ELEVENLABS_API_KEY di menu Setting Env masih berupa Key ID, bukan Secret API Key. Buka ElevenLabs > API Keys, buat/rotate key baru, lalu salin Secret Key yang diawali "sk_..." ke menu Setting Env.',
      };
    }

    if (
      combinedCode === 'invalid_api_key' ||
      msgLower.includes('invalid api key') ||
      msgLower.includes('invalid_api_key')
    ) {
      return {
        errorStatus: errorStatus || 'invalid_api_key',
        detailMessage,
        friendlyError: `ElevenLabs menolak API key ini (invalid_api_key: ${detailMessage || 'kunci tidak cocok'}). Pastikan Secret "ELEVENLABS_API_KEY" di menu Setting Env diawali "sk_..." secara utuh tanpa spasi/tanda kutip, dan sudah me-restart preview server setelah mengubah Secrets.`,
      };
    }

    if (
      msgLower.includes('creator tier') ||
      msgLower.includes('paid_plan_required') ||
      combinedCode === 'paid_plan_required' ||
      combinedCode === 'voice_not_allowed'
    ) {
      return {
        errorStatus: errorStatus || 'paid_plan_required',
        detailMessage,
        friendlyError:
          'Suara (voice_id) ini termasuk Voice Library berbayar yang memerlukan paket Creator ElevenLabs. Klik "Pasang Suara Gratis Otomatis" agar memakai suara Premade gratis yang diizinkan di Free Tier.',
      };
    }

    if (combinedCode === 'voice_not_found') {
      return {
        errorStatus: 'voice_not_found',
        detailMessage,
        friendlyError:
          'voice_id tidak ditemukan di akun ElevenLabs Anda. Klik "Muat Suara Akun" atau "Pasang Suara Gratis Otomatis".',
      };
    }

    if (combinedCode === 'quota_exceeded' || msgLower.includes('quota')) {
      return {
        errorStatus: errorStatus || 'quota_exceeded',
        detailMessage,
        friendlyError: `Kuota karakter akun ElevenLabs telah habis (${detailMessage || 'quota_exceeded'}). Periksa sisa kredit di dashboard ElevenLabs atau pakai Edge-TTS.`,
      };
    }

    if (status === 401) {
      return {
        errorStatus: errorStatus || errorCode || 'unauthorized_401',
        detailMessage,
        friendlyError: `ElevenLabs menolak permintaan (401${errorStatus || errorCode ? ` · ${errorStatus || errorCode}` : ''}): ${detailMessage || rawBody.slice(0, 200)}`,
      };
    }

    return {
      errorStatus: errorStatus || errorCode || `http_${status}`,
      detailMessage,
      friendlyError: detailMessage
        ? `ElevenLabs (${status}): ${detailMessage}`
        : `ElevenLabs API error (${status}): ${rawBody.slice(0, 220)}`,
    };
  };

  // 1. Configuration readiness check (booleans only, never exposes secrets)
  app.get('/api/config/status', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const isFfmpegReady = await ensureFfmpegReady();
    res.json({
      geminiConfigured: keyPool.hasAny('gemini'),
      geminiImageConfigured: keyPool.hasAny('gemini'),
      geminiKeyCount: keyPool.count('gemini'),
      elevenLabsKeyCount: keyPool.count('elevenlabs'),
      cloudflareKeyCount: keyPool.count('cloudflare'),
      elevenLabsConfigured: Boolean(resolveElevenLabsApiKey()),
      telegramConfigured: Boolean(
        process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID,
      ),
      ffmpegAvailable: isFfmpegReady,
      metaConfigured: Boolean(
        process.env.META_ACCESS_TOKEN &&
          (process.env.META_FB_PAGE_ID || process.env.META_IG_USER_ID),
      ),
      youtubeOAuthConfigured: Boolean(
        process.env.YOUTUBE_CLIENT_ID && process.env.YOUTUBE_CLIENT_SECRET,
      ),
      youtubeTokenConfigured: Boolean(process.env.YOUTUBE_ACCESS_TOKEN),
      cloudflareConfigured: keyPool.hasAny('cloudflare'),
    });
  });

  // 2. Serve strictly confined workspace assets (images, audio, renders, sfx)
  const serveMp4WithSafeRanges = (
    req: Request,
    res: Response,
    filePath: string,
    attachmentName?: string,
  ) => {
    const stat = fs.statSync(filePath);
    const totalSize = stat.size;
    const ext = path.extname(filePath).toLowerCase();
    const videoContentType =
      ext === '.webm'
        ? 'video/webm'
        : ext === '.mov'
          ? 'video/quicktime'
          : 'video/mp4';
    res.setHeader('Content-Type', videoContentType);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader(
      'Access-Control-Expose-Headers',
      'Content-Range, Accept-Ranges, Content-Length',
    );
    res.setHeader('Cache-Control', 'no-store');
    if (attachmentName) {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${attachmentName}"`,
      );
    }

    if (req.method === 'HEAD') {
      res.setHeader('Content-Length', String(totalSize));
      res.status(200).end();
      return;
    }

    const MAX_CHUNK_BYTES = 4 * 1024 * 1024;
    const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range.trim() : '';
    if (rangeHeader) {
      const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
      if (!m) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.status(416).end();
        return;
      }
      let start = m[1] ? Number.parseInt(m[1], 10) : 0;
      let requestedEnd = m[2] ? Number.parseInt(m[2], 10) : totalSize - 1;
      if (!m[1] && m[2]) {
        // Suffix byte range bytes=-N
        const suffixLen = Number.parseInt(m[2], 10);
        start = Math.max(0, totalSize - suffixLen);
        requestedEnd = totalSize - 1;
      }
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(requestedEnd) ||
        start < 0 ||
        start >= totalSize ||
        requestedEnd < start
      ) {
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.status(416).end();
        return;
      }
      const end = Math.min(totalSize - 1, requestedEnd, start + MAX_CHUNK_BYTES - 1);
      const chunkLen = end - start + 1;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(chunkLen));
      const stream = fs.createReadStream(filePath, { start, end });
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.end();
      });
      stream.pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(totalSize));
    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).end();
      else res.end();
    });
    stream.pipe(res);
  };

  app.get('/api/workspace/:bucket/:filename', async (req: Request, res: Response) => {
    const bucket = String(req.params.bucket || '');
    const filename = String(req.params.filename || '');
    const dirMap: Record<string, string> = {
      images: IMAGES_DIR,
      videos: VIDEOS_DIR,
      audio: AUDIO_DIR,
      renders: RENDERS_DIR,
      sfx: SFX_DIR,
      bgm: BGM_DIR,
    };
    const baseDir = dirMap[bucket];
    if (!baseDir) {
      res.status(400).json({ error: 'Kategori aset tidak valid.' });
      return;
    }
    if (bucket === 'sfx' && filename.endsWith('.wav')) {
      const sfxId = filename.slice(0, -4);
      const resolvedSfx = await resolveSfxSourcePathAsync(sfxId);
      if (!resolvedSfx || !fs.existsSync(resolvedSfx)) {
        res.status(404).json({ error: 'File SFX tidak ditemukan.' });
        return;
      }
      res.setHeader('Content-Type', 'audio/wav');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.sendFile(resolvedSfx);
      return;
    }
    const resolved = resolveConfinedPath(baseDir, filename);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File tidak ditemukan.' });
      return;
    }
    if (
      (bucket === 'renders' && filename.endsWith('.mp4')) ||
      bucket === 'videos'
    ) {
      serveMp4WithSafeRanges(req, res, resolved);
      return;
    }
    res.sendFile(resolved);
  });

  // 2a-sfx. Custom SFX upload, list, delete & AI auto-assign matching script/VO
  app.get('/api/sfx/custom', (_req: Request, res: Response) => {
    try {
      res.json({ ok: true, items: listCustomSfxItems() });
    } catch (err) {
      res.status(500).json({ error: (err as Error)?.message || 'Gagal memuat daftar SFX kustom.' });
    }
  });

  app.post('/api/sfx/custom', async (req: Request, res: Response) => {
    try {
      const { filename, label, dataUrl } = req.body || {};
      if (typeof dataUrl !== 'string' || !dataUrl.includes('base64,')) {
        res.status(400).json({ error: 'Format file audio tidak valid (butuhkan dataUrl base64).' });
        return;
      }
      const b64 = dataUrl.slice(dataUrl.indexOf('base64,') + 7);
      const buf = Buffer.from(b64, 'base64');
      if (buf.length < 256 || buf.length > 12 * 1024 * 1024) {
        res.status(400).json({ error: 'Ukuran file SFX harus antara 1 KB sampai 12 MB.' });
        return;
      }
      const rawLabel = String(label || filename || 'SFX Kustom')
        .replace(/\.[a-z0-9]{2,5}$/i, '')
        .trim()
        .slice(0, 60);
      const slug = rawLabel
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 28) || 'audio';
      const uniqueHex = crypto.randomBytes(3).toString('hex');
      const sfxId = `custom_${slug}_${uniqueHex}`;
      const targetWav = resolveConfinedPath(CUSTOM_SFX_DIR, `${sfxId}.wav`);
      if (!targetWav) {
        res.status(400).json({ error: 'Nama file SFX tidak valid.' });
        return;
      }

      const tmpUpload = path.resolve(TMP_DIR, `upload_${sfxId}_${Date.now()}`);
      fs.writeFileSync(tmpUpload, buf);
      try {
        await runFfmpeg([
          '-y',
          '-i',
          tmpUpload,
          '-vn',
          '-af',
          'aresample=44100,aformat=channel_layouts=stereo,highpass=f=50,atrim=0:12,alimiter=limit=0.88',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-c:a',
          'pcm_s16le',
          targetWav,
        ]);
      } finally {
        try {
          if (fs.existsSync(tmpUpload)) fs.unlinkSync(tmpUpload);
        } catch {}
      }

      const meta = readCustomSfxMetadata();
      meta[sfxId] = rawLabel || sfxId;
      writeCustomSfxMetadata(meta);
      const stat = fs.statSync(targetWav);
      res.json({
        ok: true,
        item: {
          id: sfxId,
          label: meta[sfxId],
          filename: `${sfxId}.wav`,
          url: `/api/workspace/sfx/${sfxId}.wav`,
          sizeBytes: stat.size,
        },
      });
    } catch (err) {
      res.status(500).json({
        error: `Gagal mengunggah SFX kustom: ${(err as Error)?.message || err}`,
      });
    }
  });

  app.delete('/api/sfx/custom/:id', (req: Request, res: Response) => {
    try {
      const sfxId = String(req.params.id || '').trim();
      if (!isCustomSfxId(sfxId)) {
        res.status(400).json({ error: 'ID SFX kustom tidak valid.' });
        return;
      }
      const targetWav = resolveConfinedPath(CUSTOM_SFX_DIR, `${sfxId}.wav`);
      if (targetWav && fs.existsSync(targetWav)) {
        fs.unlinkSync(targetWav);
      }
      const meta = readCustomSfxMetadata();
      if (meta[sfxId]) {
        delete meta[sfxId];
        writeCustomSfxMetadata(meta);
      }
      res.json({ ok: true, id: sfxId });
    } catch (err) {
      res.status(500).json({ error: (err as Error)?.message || 'Gagal menghapus SFX kustom.' });
    }
  });

  app.post('/api/gemini/auto-assign-sfx', async (req: Request, res: Response) => {
    try {
      const { scenes, locations, customSfx } = req.body || {};
      if (!Array.isArray(scenes) || scenes.length === 0) {
        res.status(400).json({ error: 'Daftar adegan kosong.' });
        return;
      }

      const locMap = new Map<string, string>();
      if (Array.isArray(locations)) {
        for (const loc of locations) {
          if (loc?.id) {
            locMap.set(String(loc.id), `${loc.name || ''} (${String(loc.environment_dna || '').slice(0, 120)})`);
          }
        }
      }

      const customItems: Array<{ id: string; label: string }> = Array.isArray(customSfx)
        ? customSfx
            .filter((x: { id?: string }) => isCustomSfxId(x?.id))
            .map((x: { id: string; label?: string }) => ({
              id: String(x.id).trim(),
              label: String(x.label || x.id).trim(),
            }))
        : listCustomSfxItems().map((x) => ({ id: x.id, label: x.label }));

      const presetCatalog = [
        'none (tanpa SFX — pilih ini bila adegan dialog tenang lebih enak fokus penuh ke suara VO)',
        'whoosh_soft (transisi halus / pindah lokasi / lompatan waktu)',
        'whoosh_fast (transisi cepat / cut tajam / aksi mendadak)',
        'camera_snap (klik kamera / masuk kilas balik / foto)',
        'magic_sparkle (kilau ajaib / transformasi / fantasi)',
        'notification_ping (notifikasi pesan masuk / ide mendadak / tersadar)',
        'phone_ring (telepon berdering / panggilan masuk)',
        'door_knock (ketukan pintu kayu / tamu datang)',
        'door_creak (pintu berderit / membuka ruangan misterius)',
        'footsteps_calm (langkah kaki berjalan santai / mendekat)',
        'footsteps_run (langkah cepat / berlari tergesa)',
        'paper_flip (membuka buku, halaman, surat, berkas, amplop)',
        'typing_keys (mengetik keyboard laptop / bekerja di meja)',
        'glass_clink (dentingan gelas / cangkir kopi / makan minum)',
        'coin_cash (suara koin / mesin kasir / bayar / transaksi)',
        'car_engine (klakson mobil / kendaraan di jalan)',
        'sword_clash (benturan pedang / aksi duel)',
        'punch_impact (gebrakan meja / pukulan / benturan fisik)',
        'heartbeat_tense (detak jantung tegang / gugup / cemas — ambience)',
        'dramatic_hit (hentakan plot twist / fakta mengejutkan / pengakuan besar)',
        'suspense_riser (naikan ketegangan menjelang klimaks / rahasia)',
        'chime_warm (kilau hangat / lega / akhir haru yang tulus)',
        'sad_violin_drone (suasana haru / sedih mendalam — ambience)',
        'clock_tick (detik jam / menunggu / batas waktu — ambience)',
        'rain_soft (rintik hujan di luar — ambience)',
        'thunder_rumble (guntur menggelegar / badai)',
        'wind_night (angin malam sunyi / misteri — ambience)',
        'crowd_cafe (suasana kafe / pasar / tempat ramai — ambience)',
        'crickets_night (suasana malam tenang / jangkrik / hening canggung — ambience)',
        'record_scratch (henti mendadak karena celetukan absurd / kaget lucu)',
        'comedy_boing (momen konyol / gagal kocak)',
        'crowd_gasp (reaksi kaget / terkesiap)',
        'applause_cheer (tepuk tangan / sorakan kemenangan / akhir sukses)',
        ...customItems.map((c) => `${c.id} (SFX Kustom User: ${c.label})`),
      ].join('\n- ');

      const sceneSummary = scenes
        .map(
          (
            sc: {
              scene_id?: string;
              badge?: string;
              location_id?: string;
              image_prompt?: string;
              lines?: Array<{ speaker?: string; text?: string }>;
            },
            idx: number,
          ) => {
            const locText = sc.location_id ? locMap.get(sc.location_id) || sc.location_id : '';
            const voText = Array.isArray(sc.lines)
              ? sc.lines
                  .map((l, li) => `  L${li + 1} [${l.speaker || 'narrator'}]: ${String(l.text || '')}`)
                  .join('\n')
              : '';
            return `Adegan ${idx + 1} | scene_id="${sc.scene_id}" | Badge: "${sc.badge || ''}"${locText ? ` | Lokasi: ${locText}` : ''}\n  Visual: ${String(sc.image_prompt || '').slice(0, 220)}\n  Naskah VO:\n${voText}`;
          },
        )
        .join('\n\n');

      const prompt = `Anda adalah Sound Designer film profesional. Tugas Anda adalah menempatkan SFX (efek suara asli) secara PRESISI, REALISTIS, dan TIDAK BERISIK agar mendukung emosi & kejadian di naskah VO tanpa pernah menutupi suara narasi/dialog.

Daftar SFX Resmi yang Tersedia (WAJIB pilih persis ID-nya):
- ${presetCatalog}

ATURAN PENEMPATAN SOUND DESIGN PROFESIONAL:
1. COCOKKAN 100% DENGAN NASKAH VO & AKSI ADEGAN:
   - Jika VO/visual menyebut buka buku/surat/dokumen/halaman -> "paper_flip"
   - Jika menyebut ketuk pintu / buka pintu -> "door_knock" atau "door_creak"
   - Jika menyebut HP berdering / notif pesan / teringat ide -> "phone_ring" atau "notification_ping"
   - Jika menyebut kafe/kopi/cangkir/gelas -> "glass_clink" atau "crowd_cafe"
   - Jika menyebut hujan / petir / malam sunyi -> "rain_soft" / "thunder_rumble" / "crickets_night" / "wind_night"
   - Jika ada pengakuan mengejutkan / plot twist / fakta tak terduga -> "dramatic_hit" atau "suspense_riser"
   - Jika ada momen lega / haru / penutup hangat -> "chime_warm" atau "sad_violin_drone"
   - Jika ada langkah mendekat / lari -> "footsteps_calm" / "footsteps_run"
2. JANGAN SPAM SFX DI SEMUA ADEGAN:
   - Sekitar 60%–80% adegan saja yang diberi SFX nyata, dan pilih "none" untuk adegan dialog tenang yang lebih kuat tanpa efek suara (atau beri transisi halus "whoosh_soft" hanya saat benar-benar pindah tempat/waktu).
   - Jangan mengulang SFX yang sama persis di 2 adegan berurutan kecuali memang ambience ruangan/hujan yang berlanjut di lokasi sama.
3. PENEMPATAN WAKTU ("sfx_timing"):
   - "start": untuk ambience ruangan/hujan/malam, transisi masuk adegan, ketukan pintu/telepon di awal, atau reaksi pembuka.
   - "middle": untuk aksi yang terjadi di tengah dialog (buka buku, taruh gelas, plot twist di kalimat kedua, gebrakan meja).
   - "end": untuk penutup momen, kilau haru akhir, tepuk tangan, atau punchline komedi di ujung adegan.
4. VOLUME HALUS ANTI-MENUTUPI-VO ("sfx_volume"):
   - Ambience (hujan, kafe, angin, detak jantung, jangkrik, biola sedih, jam): 0.20 sampai 0.28.
   - Aksi & transisi halus: 0.30 sampai 0.38.
   - Aksen kuat (ketuk pintu, plot twist, guntur): 0.36 sampai 0.44 (JANGAN melebihi 0.45!).

Daftar Adegan Proyek:
${sceneSummary}

Kembalikan JSON berisi array "assignments" untuk SEMUA adegan di atas.`;

      const response = await generateTextWithFallback({
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              assignments: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene_id: { type: Type.STRING },
                    sfx_id: { type: Type.STRING },
                    sfx_timing: { type: Type.STRING },
                    sfx_volume: { type: Type.NUMBER },
                    reason: { type: Type.STRING },
                  },
                  required: ['scene_id', 'sfx_id', 'sfx_timing', 'sfx_volume', 'reason'],
                },
              },
            },
            required: ['assignments'],
          },
        },
      });

      const rawText = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(rawText || '{}');
      const rawAssignments = Array.isArray(parsed?.assignments) ? parsed.assignments : [];

      const validCustomIds = new Set(customItems.map((c) => c.id));
      const normalized = rawAssignments.map(
        (item: {
          scene_id?: string;
          sfx_id?: string;
          sfx_timing?: string;
          sfx_volume?: number;
          reason?: string;
        }) => {
          const rawId = String(item?.sfx_id || 'none').trim();
          const sfxId =
            VALID_SFX_IDS.has(rawId) || validCustomIds.has(rawId) ? rawId : 'none';
          const defaultVol = SFX_DEFAULT_VOLUME_MAP[sfxId] ?? 0.34;
          const numericVol =
            typeof item?.sfx_volume === 'number' && Number.isFinite(item.sfx_volume)
              ? Math.max(0.15, Math.min(0.48, Number(item.sfx_volume.toFixed(2))))
              : defaultVol;
          return {
            scene_id: String(item?.scene_id || '').trim(),
            sfx_id: sfxId,
            sfx_timing: normalizeSfxTiming(item?.sfx_timing),
            sfx_volume: sfxId === 'none' ? undefined : numericVol,
            reason: String(item?.reason || '').trim(),
          };
        },
      );

      // Warm real SFX audio cache in background for all assigned presets so preview & render are instant!
      const uniqueAssigned = Array.from(
        new Set(
          normalized
            .map((a: { sfx_id: string }) => a.sfx_id)
            .filter((id: string) => id && id !== 'none' && VALID_SFX_IDS.has(id)),
        ),
      ) as string[];
      void Promise.allSettled(uniqueAssigned.map((id) => ensureRealSfxFile(id)));

      res.json({ ok: true, assignments: normalized });
    } catch (err) {
      res.status(500).json({
        error: `Gagal memasang SFX otomatis: ${(err as Error)?.message || err}`,
      });
    }
  });

  // 2a-bgm. Upload custom BGM (MP3/WAV/M4A) + Gemini FlowMusic Prompt + AI Director Effects Planner
  app.post('/api/bgm/upload', async (req: Request, res: Response) => {
    try {
      const { filename, dataUrl } = (req.body ?? {}) as {
        filename?: string;
        dataUrl?: string;
      };
      if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.includes('base64,')) {
        res.status(400).json({ error: 'File musik latar tidak valid.' });
        return;
      }
      const isFfmpegReady = await ensureFfmpegReady();
      if (!isFfmpegReady) {
        res.status(500).json({ error: 'FFmpeg tidak tersedia untuk memproses file musik.' });
        return;
      }
      const base64Part = dataUrl.split('base64,')[1] || '';
      const rawBuf = Buffer.from(base64Part, 'base64');
      if (rawBuf.length < 512 || rawBuf.length > 35 * 1024 * 1024) {
        res.status(400).json({ error: 'Ukuran file musik harus antara 1 KB hingga 35 MB.' });
        return;
      }
      const bgmId = `bgm_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      const extMatch = String(filename || 'bgm.mp3').match(/\.([a-zA-Z0-9]{2,5})$/);
      const srcExt = extMatch ? extMatch[1].toLowerCase() : 'mp3';
      const tmpIn = path.resolve(TMP_DIR, `${bgmId}_in.${srcExt}`);
      const targetName = `${bgmId}.mp3`;
      const targetPath = resolveConfinedPath(BGM_DIR, targetName);
      if (!targetPath) {
        res.status(400).json({ error: 'Nama file musik tidak valid.' });
        return;
      }
      fs.writeFileSync(tmpIn, rawBuf);
      try {
        await runFfmpeg(
          [
            '-y',
            '-i',
            tmpIn,
            '-vn',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-b:a',
            '160k',
            '-c:a',
            'libmp3lame',
            targetPath,
          ],
          90000,
          'konversi musik latar BGM',
        );
      } catch {
        const wavName = `${bgmId}.wav`;
        const wavPath = resolveConfinedPath(BGM_DIR, wavName)!;
        await runFfmpeg(
          ['-y', '-i', tmpIn, '-vn', '-ar', '44100', '-ac', '2', '-c:a', 'pcm_s16le', wavPath],
          90000,
          'konversi musik latar BGM (WAV)',
        );
        const dur = await probeAudioDuration(wavPath);
        res.json({
          ok: true,
          bgmId,
          filename: String(filename || wavName),
          audioUrl: `/api/workspace/bgm/${wavName}`,
          durationSec: Math.round(dur * 10) / 10,
        });
        return;
      } finally {
        fs.rmSync(tmpIn, { force: true });
      }
      const durationSec = await probeAudioDuration(targetPath);
      res.json({
        ok: true,
        bgmId,
        filename: String(filename || targetName),
        audioUrl: `/api/workspace/bgm/${targetName}`,
        durationSec: Math.round(durationSec * 10) / 10,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Gagal mengunggah musik latar.',
      });
    }
  });

  app.post('/api/gemini/generate-bgm-prompt', async (req: Request, res: Response) => {
    try {
      const { projectTitle, storyIdea, deliveryStyle, theme, scenesSummary, language } =
        (req.body ?? {}) as {
          projectTitle?: string;
          storyIdea?: string;
          deliveryStyle?: string;
          theme?: string;
          scenesSummary?: string;
          language?: string;
        };
      const ai = getGeminiClient();
      const inputPrompt = [
        'Buatkan 1 prompt musik latar (backsound instrumental, TANPA VOKAL / NO VOCALS) yang siap tempel langsung ke FlowMusic / Suno / Udio.',
        `Judul video: ${projectTitle || 'Cerita Pendek'}`,
        storyIdea ? `Premis/ide: ${storyIdea}` : '',
        `Gaya penyampaian: ${deliveryStyle || 'story'}`,
        `Tema visual: ${theme || 'auto'}`,
        `Bahasa narasi: ${language || 'id'}`,
        scenesSummary ? `Ringkasan adegan:\n${scenesSummary.slice(0, 1400)}` : '',
        '',
        'Aturan:',
        '- Tulis prompt dalam bahasa Inggris yang ringkas, padat, musikal (35–65 kata) agar hasil AI music generator paling akurat.',
        '- WAJIB instrumental only, no vocals, no singing, loop-friendly, suitable as subtle background bed under voiceover.',
        '- Sebutkan genre/mood, BPM (misal 92-108 BPM), instrumen spesifik (misal warm marimba, light plucked acoustic guitar, soft synth pad, subtle lo-fi percussion), dan suasana dinamis namun tidak mengganggu suara narator.',
        '- Keluarkan HANYA teks prompt-nya saja tanpa tanda kutip dan tanpa penjelasan tambahan.',
      ]
        .filter(Boolean)
        .join('\n');

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: inputPrompt,
        generation_config: { thinking_level: 'low' },
        store: false,
      });
      const promptText = String(interaction.output_text || '')
        .replace(/^["'`]+|["'`]+$/g, '')
        .trim();
      if (!promptText) {
        throw new Error('Gemini tidak mengembalikan prompt backsound.');
      }
      res.json({ ok: true, prompt: promptText });
    } catch (err) {
      res.status(500).json({
        error: formatGeminiError(err, 'Gagal membuat prompt backsound dengan Gemini.'),
      });
    }
  });

  app.post('/api/gemini/plan-director-effects', async (req: Request, res: Response) => {
    try {
      const {
        projectTitle,
        storyIdea,
        deliveryStyle,
        language,
        intensity,
        theme,
        characters,
        scenes,
      } = (req.body ?? {}) as {
        projectTitle?: string;
        storyIdea?: string;
        deliveryStyle?: string;
        language?: string;
        intensity?: string;
        theme?: string;
        characters?: Array<{ id?: string; name?: string; role?: string }>;
        scenes?: Array<{
          scene_id: string;
          badge?: string;
          lines?: Array<{ speaker?: string; text?: string }>;
        }>;
      };

      if (!Array.isArray(scenes) || scenes.length === 0) {
        res.status(400).json({ error: 'Minimal 1 adegan diperlukan untuk menyusun efek otomatis.' });
        return;
      }

      const ai = getGeminiClient();
      const charText = (characters || [])
        .map((c) => `- ${c.id}: ${c.name || 'Karakter'} (${c.role || 'Peran'})`)
        .join('\n');
      const sceneText = scenes
        .map((sc, idx) => {
          const linesStr = (sc.lines || [])
            .map((l) => `[${l.speaker || 'narrator'}] ${String(l.text || '').slice(0, 160)}`)
            .join(' | ');
          return `#${idx + 1} (${sc.scene_id}) Badge="${sc.badge || ''}" :: ${linesStr}`;
        })
        .join('\n');

      const promptText = `Kamu adalah Sutradara Motion Graphics & Sound Designer AI kelas kreator viral (gaya video edukasi/storytelling modern seperti Reels/TikTok/YouTube).
Susun rencana efek video otomatis untuk seluruh adegan proyek ini.

Judul: ${projectTitle || 'Cerita'}
Ide: ${storyIdea || '-'}
Mode: ${deliveryStyle || 'story'}
Bahasa: ${language || 'id'}
Intensitas efek diminta: ${intensity || 'normal'} (subtle = jarang & halus, normal = seimbang & hidup, dynamic = rapat & energik)
Tema diminta: ${theme || 'auto'} (jika "auto", pilih paling cocok dari: science, cinematic, comedy, mystery, documentary)

Daftar Karakter:
${charText || '(tidak ada daftar khusus)'}

Daftar Adegan (WAJIB buatkan 1 item untuk SETIAP scene_id secara berurutan):
${sceneText}

Panduan penyusunan:
1. "resolved_theme": pilih 1 dari ["science", "cinematic", "comedy", "mystery", "documentary"].
2. "hook_cover_title": judul hook singkat dan memancing klik (max 7 kata, bahasa sesuai narasi) untuk 2 detik pembuka.
3. "hook_cover_subtitle": subjudul singkat 3-5 kata (misal "PEMBAHASAN ANAK SEKOLAH SMA" atau "KISAH NYATA PENUH KEJUTAN").
4. "follow_cta_question": pertanyaan penutup 3-6 kata untuk 3 detik terakhir (misal "SUDAH PAHAM SAINS MAGNET?" atau "SETUJU DENGAN AKHIRNYA?").
5. Untuk setiap adegan di "items":
   - "scene_id": sama persis dengan input.
   - "mood_emoji": 1 emoji suasana (misal "🤩", "🤔", "😮", "😂", "🔥", "⚡", "😊", "🧐").
   - "energy": angka bulat 1 sampai 5 (intensitas adegan).
   - "transition": variasikan secara natural dari ["fade", "fadewhite", "wiperight", "wipeleft", "slideleft", "smoothleft", "circleopen", "dissolve"] (jangan monoton fade terus!).
   - "room_ambience": true jika suasana ruangan/kelas/kafe/rumah terasa hidup.
   - "micro_sfx": 1-2 micro sound effect dari ["whoosh", "pop", "sub_drop", "tap_soft", "air_soft", "metal_clang", "soft_sweep", "thud", "swish", "braam", "ding", "sparkle", "glitch"] yang sinkron dengan transisi/emosi adegan.
   - "camera_shake": true HANYA pada 15-25% adegan klimaks/kaget/penting.
   - "title_card": isi HANYA pada 35-55% adegan kunci (bukan semua adegan!) berupa 2-3 kata punchy berhuruf besar (contoh: "LOGAM BIASA", "DOMAIN MAGNETIK", "TAPI TUNGGU DULU", "KEAJAIBAN FISIKA") + pilih style dari ["glow_bar", "impact_box", "neon_split", "editorial", "stamp_flash", "minimal_underline", "cyber_frame", "warm_cinema", "science_grid", "comic_punch", "bold_banner", "typewriter_tag", "dramatic_fade", "clean_center"]. Jika adegan biasa, kosongkan (jangan sertakan field title_card).
   - "screen_element": isi pada 40-65% adegan penting:
     * Kemunculan PERTAMA tiap karakter utama -> kind="character_name", title=NAMA KARAKTER, subtitle=PERAN SINGKAT (misal "Guru Fisika SMA", "Murid Jenius").
     * Momen kaget/ironi/punchline -> kind="stamp", title=1-2 kata tajam (misal "BESI BIASA", "ABSURD", "LUAR BIASA"), accent="red" atau "amber".
     * Momen fakta penting/ilmu -> kind="fact_card", title="FAKTA", subtitle=ringkasan 1 kalimat singkat (max 60 karakter).
     * Momen istilah kunci/angka -> kind="keyword" atau "stat_number", title=istilah/angka kunci.
     * Jika adegan tidak perlu elemen tambahan, kosongkan.
`;

      const interaction = await ai.interactions.create({
        model: 'gemini-4-hydrogen',
        input: promptText,
        generation_config: { thinking_level: 'low' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              resolved_theme: { type: 'string' },
              hook_cover_title: { type: 'string' },
              hook_cover_subtitle: { type: 'string' },
              follow_cta_question: { type: 'string' },
              items: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    scene_id: { type: 'string' },
                    mood_emoji: { type: 'string' },
                    energy: { type: 'integer' },
                    transition: { type: 'string' },
                    room_ambience: { type: 'boolean' },
                    micro_sfx: { type: 'array', items: { type: 'string' } },
                    camera_shake: { type: 'boolean' },
                    title_card: {
                      type: 'object',
                      properties: {
                        text: { type: 'string' },
                        subtitle: { type: 'string' },
                        style: { type: 'string' },
                        duration_sec: { type: 'number' },
                      },
                      required: ['text', 'style'],
                    },
                    screen_element: {
                      type: 'object',
                      properties: {
                        kind: { type: 'string' },
                        title: { type: 'string' },
                        subtitle: { type: 'string' },
                        accent: { type: 'string' },
                      },
                      required: ['kind', 'title'],
                    },
                  },
                  required: ['scene_id', 'transition', 'micro_sfx'],
                },
              },
            },
            required: ['resolved_theme', 'items'],
          },
        },
      });

      const rawJson = String(interaction.output_text || '').trim();
      const parsed = JSON.parse(rawJson || '{}') as {
        resolved_theme?: string;
        hook_cover_title?: string;
        hook_cover_subtitle?: string;
        follow_cta_question?: string;
        items?: Array<Record<string, unknown>>;
      };

      const resolvedTheme = resolveConcreteTheme(
        {
          theme: theme === 'auto' ? 'auto' : (theme as VideoDirectorSettings['theme']),
          resolved_theme: parsed.resolved_theme as VideoDirectorSettings['resolved_theme'],
        },
        deliveryStyle,
      );

      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      const itemByScene = new Map<string, Record<string, unknown>>();
      for (const it of rawItems) {
        const sid = String(it?.scene_id || '').trim();
        if (sid && !itemByScene.has(sid)) {
          itemByScene.set(sid, it);
        }
      }

      const fallbackTransitions = ['fade', 'fadewhite', 'wiperight', 'circleopen', 'slideleft', 'dissolve'] as const;
      const validKinds = new Set(['character_name', 'stamp', 'fact_card', 'keyword', 'stat_number']);
      const validAccents = new Set(['theme', 'red', 'cyan', 'amber', 'emerald']);

      const normalizedItems: VideoDirectorItem[] = scenes.map((sc, idx) => {
        const raw = itemByScene.get(sc.scene_id) || {};
        const microList = normalizeMicroSfxList(raw.micro_sfx);
        const rawCard = raw.title_card as Record<string, unknown> | undefined;
        const cardText = rawCard && typeof rawCard.text === 'string' ? rawCard.text.trim() : '';
        const rawEl = raw.screen_element as Record<string, unknown> | undefined;
        const elKind = rawEl && typeof rawEl.kind === 'string' && validKinds.has(rawEl.kind) ? rawEl.kind : '';
        const elTitle = rawEl && typeof rawEl.title === 'string' ? rawEl.title.trim() : '';

        return {
          scene_id: sc.scene_id,
          mood_emoji:
            typeof raw.mood_emoji === 'string' && raw.mood_emoji.trim()
              ? raw.mood_emoji.trim().slice(0, 4)
              : '✨',
          energy: Math.max(1, Math.min(5, Math.round(Number(raw.energy || 3)))),
          transition: raw.transition
            ? normalizeTransitionId(raw.transition)
            : fallbackTransitions[idx % fallbackTransitions.length],
          room_ambience: raw.room_ambience !== false,
          micro_sfx: microList.length > 0 ? microList : [idx === 0 ? 'sub_drop' : 'whoosh'],
          camera_shake: Boolean(raw.camera_shake),
          ...(cardText
            ? {
                title_card: {
                  text: cardText.slice(0, 44),
                  ...(typeof rawCard?.subtitle === 'string' && rawCard.subtitle.trim()
                    ? { subtitle: rawCard.subtitle.trim().slice(0, 64) }
                    : {}),
                  style: normalizeKineticStyle(rawCard?.style),
                  duration_sec:
                    typeof rawCard?.duration_sec === 'number' && Number.isFinite(rawCard.duration_sec)
                      ? Math.max(0.9, Math.min(2.0, rawCard.duration_sec))
                      : 1.25,
                },
              }
            : {}),
          ...(elKind && elTitle
            ? {
                screen_element: {
                  kind: elKind as NonNullable<VideoDirectorItem['screen_element']>['kind'],
                  title: elTitle.slice(0, 42),
                  ...(typeof rawEl?.subtitle === 'string' && rawEl.subtitle.trim()
                    ? { subtitle: rawEl.subtitle.trim().slice(0, 72) }
                    : {}),
                  accent:
                    typeof rawEl?.accent === 'string' && validAccents.has(rawEl.accent)
                      ? (rawEl.accent as NonNullable<VideoDirectorItem['screen_element']>['accent'])
                      : 'theme',
                },
              }
            : {}),
        };
      });

      const sfxCount = normalizedItems.reduce((sum, it) => sum + it.micro_sfx.length, 0);
      const elementCount = normalizedItems.filter((it) => Boolean(it.screen_element)).length;
      const cardCount = normalizedItems.filter((it) => Boolean(it.title_card)).length;

      res.json({
        ok: true,
        resolved_theme: resolvedTheme,
        hook_cover_title: String(parsed.hook_cover_title || projectTitle || '').trim().slice(0, 72),
        hook_cover_subtitle: String(parsed.hook_cover_subtitle || '').trim().slice(0, 60),
        follow_cta_question: String(parsed.follow_cta_question || 'SUDAH PAHAM CERITANYA?').trim().slice(0, 56),
        plan_summary: `${sfxCount} sound effect · ${elementCount} elemen layar · ${cardCount} kartu teks beranimasi`,
        items: normalizedItems,
      });
    } catch (err) {
      res.status(500).json({
        error: formatGeminiError(err, 'Gagal menyusun efek otomatis dengan Sutradara AI.'),
      });
    }
  });

  // 2a. Check which workspace asset URLs still exist on disk (detects ephemeral restarts)
  app.post('/api/workspace/check-assets', (req: Request, res: Response) => {
    const urls = Array.isArray(req.body?.urls) ? req.body.urls : [];
    const dirMap: Record<string, string> = {
      images: IMAGES_DIR,
      videos: VIDEOS_DIR,
      audio: AUDIO_DIR,
      renders: RENDERS_DIR,
      sfx: SFX_DIR,
      bgm: BGM_DIR,
    };
    const missing: string[] = [];

    for (const raw of urls) {
      if (typeof raw !== 'string') continue;
      const match = raw.match(/^\/api\/workspace\/(images|videos|audio|renders|sfx|bgm)\/([^/?#]+)$/);
      if (!match) continue;
      if (match[1] === 'sfx') {
        const sfxId = match[2].replace(/\.wav$/i, '');
        if (VALID_SFX_IDS.has(sfxId)) continue;
        const resolvedSfx = resolveSfxSourcePath(sfxId);
        if (!resolvedSfx || !fs.existsSync(resolvedSfx)) {
          missing.push(raw);
        }
        continue;
      }
      const baseDir = dirMap[match[1]];
      const resolved = resolveConfinedPath(baseDir, match[2]);
      if (!resolved || !fs.existsSync(resolved)) {
        missing.push(raw);
      }
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({ missing });
  });

  // 2b. Dedicated MP4 attachment download route with safe Range chunking for mobile & Cloud Run
  app.get('/api/video/download/:filename', (req: Request, res: Response) => {
    const filename = String(req.params.filename || '');
    if (!filename.endsWith('.mp4')) {
      res.status(400).json({ error: 'File MP4 tidak valid.' });
      return;
    }
    const resolved = resolveConfinedPath(RENDERS_DIR, filename);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File video hasil render tidak ditemukan.' });
      return;
    }
    serveMp4WithSafeRanges(req, res, resolved, `AlurStudio_${filename}`);
  });

  // 2c. Gemini API: Smart Story Idea Brainstormer (fast low-thinking prompt + resilient parser + async long-poll job queue)
  function parseIdeaJsonArray(rawInput: string): unknown[] {
    const cleaned = rawInput
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    if (!cleaned) return [];

    try {
      const direct = JSON.parse(cleaned);
      if (Array.isArray(direct)) return direct;
      if (direct && typeof direct === 'object' && Array.isArray((direct as { ideas?: unknown }).ideas)) {
        return (direct as { ideas: unknown[] }).ideas;
      }
    } catch {
      // Fall back to array slice / partial object recovery below
    }

    const firstBracket = cleaned.indexOf('[');
    const lastBracket = cleaned.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      try {
        const sliced = JSON.parse(cleaned.slice(firstBracket, lastBracket + 1));
        if (Array.isArray(sliced)) return sliced;
      } catch {
        // Recover complete JSON objects even if the trailing item was truncated
      }
    }

    const recovered: unknown[] = [];
    let depth = 0;
    let inString = false;
    let escapeNext = false;
    let objStart = -1;

    for (let i = 0; i < cleaned.length; i++) {
      const ch = cleaned[i];
      if (escapeNext) {
        escapeNext = false;
        continue;
      }
      if (inString) {
        if (ch === '\\') escapeNext = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === '{') {
        if (depth === 0) objStart = i;
        depth += 1;
      } else if (ch === '}' && depth > 0) {
        depth -= 1;
        if (depth === 0 && objStart !== -1) {
          const slice = cleaned.slice(objStart, i + 1);
          objStart = -1;
          try {
            const parsedObj = JSON.parse(slice);
            if (parsedObj && typeof parsedObj === 'object') {
              recovered.push(parsedObj);
            }
          } catch {
            // Skip malformed fragment
          }
        }
      }
    }
    return recovered;
  }

  async function executeStoryIdeaGeneration(
    rawBody: Record<string, unknown>,
    onStage?: (stageLabel: string) => void,
  ) {
    const {
      category = 'all',
      language: rawLanguage = 'id',
      narrativeMode: rawNarrativeMode = 'auto',
      deliveryStyle: rawDeliveryStyle = 'auto',
      seriesMode: rawSeriesMode = 'standalone',
      episodeCount: rawEpisodeCount = 3,
      customKeyword = '',
      excludeTitles = [],
      recurringCastSummary = '',
    } = rawBody ?? {};

    const langCode = resolveStoryLanguage(rawLanguage);
    const langMeta = STORY_LANGUAGE_CONFIG[langCode];
    const narrativeMode = resolveNarrativeMode(rawNarrativeMode);
    const deliveryStyle =
      rawDeliveryStyle === 'story' || rawDeliveryStyle === 'education'
        ? rawDeliveryStyle
        : 'auto';
    const isSequelSeries = rawSeriesMode === 'sequel';
    const epCount = Math.max(2, Math.min(6, Math.round(Number(rawEpisodeCount) || 3)));
    const targetIdeaCount = isSequelSeries ? 4 : 6;

    const categoryMap: Record<string, string> = {
      all: `CAMPURAN BERAGAM GENRE (${targetIdeaCount} ide bergantian: Komedi Pecah, Satir Pemerintahan ID/US/Prancis, Cerita Rakyat Nusantara 0-ke-Finish, Motivasi, Religi Islami, Health Talking, Fakta Unik, Edukasi, CEO Menyamar, Isekai OP, Pinggir Jurang)`,
      undercover_ceo: 'CEO Menyamar — bos konglomerat menyamar jadi pekerja/warga biasa untuk menguji karakter orang sekitar, diremehkan lalu mengungkap jati diri di klimaks',
      isekai_op: 'Isekai Overpower — tokoh berpindah ke dunia fantasi dengan skill tersembunyi super kuat, diremehkan di awal lalu membalikkan keadaan telak',
      political_satire: 'Satir Pemerintahan Realita Nyata (Indonesia, US, Prancis) — komedi satir tajam terinspirasi realita birokrasi, kampanye, dan kesenjangan elite vs warga',
      cliffhanger: 'Cerita Pinggir Jurang — ketegangan hidup-mati detik terakhir di tepi tebing/jembatan/jurang atau dilema pengkhianatan berisiko ekstrem',
      comedy: 'Komedi Pecah Anti-Garing — komedi situasi sehari-hari (kantor, kosan, kondangan, grup WA, warung, kencan, pos ronda) yang dieskalasi liar dengan deadpan & punchline nendang (NO lawakan bapak-bapak/salah paham klise)',
      folklore: 'Cerita Rakyat Indonesia (Nusantara) Utuh dari Titik 0 hingga Finish — legenda rakyat Nusantara lengkap kronologis dari awal sebelum konflik hingga akhir tuntas',
      motivation: 'Motivasi Membumi — kisah realistis tokoh jatuh terpuruk lalu bangkit lewat langkah kecil konsisten hingga bukti perubahan hidup (tanpa kata mutiara kosong)',
      islamic: 'Religi Islami Menyentuh — hikmah keimanan nyata: sedekah di masa sempit, amanah, bakti orang tua, taubat tulus, atau teladan ulama tanpa nada menggurui',
      health_talking: 'Health Talking — edukasi kesehatan sehari-hari (bisa dialog organ tubuh curhat atau kasus kebiasaan begadang/gula/asam lambung) dengan solusi praktis',
      unique_facts: 'Fakta Unik Nyata — kisah di balik fakta sejarah, alam, atau fenomena dunia mengejutkan yang benar-benar faktual',
      education: 'Edukasi Cerdas — penjelasan sains, psikologi, keuangan, teknologi, atau sejarah lewat analogi visual konkret dan studi kasus',
      romance: 'Drama Percintaan — kisah cinta haru, rindu tertunda, atau pertemuan tak terduga',
      adventure: 'Petualangan — ekspedisi alam liar, penjelajahan misterius, atau survival',
      mystery: 'Misteri — teka-teki rahasia, investigasi kasus ganjil, dan plot twist',
      family: 'Drama Keluarga — perjuangan orang tua & anak, persahabatan tulus, nilai kemanusiaan',
      fantasy: 'Fantasi / Sci-Fi — dunia paralel, magis, atau time travel yang menyentuh',
    };

    const catKey = String(category);
    const selectedCategoryDesc = categoryMap[catKey] || categoryMap.all;
    const strictCategoryRule =
      catKey !== 'all' && categoryMap[catKey]
        ? `\nWAJIB: Semua ${targetIdeaCount} ide HARUS masuk kategori ini (jangan campur genre lain).`
        : '';

    const categorySpecificRules: string[] = [];
    if (catKey === 'comedy') {
      categorySpecificRules.push(
        `ATURAN KOMEDI PECAH: Hindari tebak-tebakan receh/plesetan garing/ending ceramah moral. Ambil situasi harian relatable lalu eskalasi liar memakai teknik komedi situasi: kebohongan kecil makin kepepet, salah baca situasi tapi nyambung, tokoh panik vs deadpan santai, gengsi sok kaya bumerang, dendam sepele kelewat niat, twist balik badan. Akhiri dengan punchline tajam.`,
      );
    } else if (catKey === 'political_satire') {
      categorySpecificRules.push(
        `ATURAN SATIR POLITIK: Variasikan latar realita INDONESIA (jalan mulus mendadak rute pejabat, proyek digital tumbang, no viral no justice, rapat hotel mewah), AMERIKA SERIKAT / US (senator gagap AI, warga takut biaya ambulans, shutdown politik, lobi korporasi), dan PRANCIS (dekrit pintas picu mogok/sampah, elit boros energi, birokrasi 7 loket). Cantumkan negara latarnya jelas dengan ironi cerdas.`,
      );
    } else if (catKey === 'folklore') {
      categorySpecificRules.push(
        `ATURAN CERITA RAKYAT NUSANTARA: Pilih legenda Nusantara asli berbeda (cth: Timun Mas, Malin Kundang, Danau Toba, Sangkuriang, Roro Jonggrang, Keong Mas, Batu Menangis, Lutung Kasarung, dll). Rangkum kronologis utuh dari TITIK 0 (asal mula sebelum konflik) -> konflik tengah -> FINISH TUNTAS.`,
      );
    } else if (catKey === 'motivation') {
      categorySpecificRules.push(
        `ATURAN MOTIVASI: Wajib cerita realistis tokoh dengan masalah konkret (utang, gagal, diremehkan), titik hampir menyerah, konsistensi kecil, hingga hasil perubahan nyata.`,
      );
    } else if (catKey === 'islamic') {
      categorySpecificRules.push(
        `ATURAN RELIGI ISLAMI: Kisah hikmah Islami hangat tentang sedekah sempit, menjaga amanah, bakti orang tua, atau kekuatan doa tanpa menggurui.`,
      );
    } else if (catKey === 'health_talking') {
      categorySpecificRules.push(
        `ATURAN HEALTH TALKING: Kemas jadi dialog seru (mis. organ tubuh bicara dengan pemiliknya) atau kasus kebiasaan harian beserta solusi aman.`,
      );
    } else if (catKey === 'unique_facts') {
      categorySpecificRules.push(
        `ATURAN FAKTA UNIK: Berbasis fakta nyata/sejarah/sains akurat (tanpa hoaks), dibangun seperti misteri hingga fakta puncak terungkap.`,
      );
    } else if (catKey === 'education') {
      categorySpecificRules.push(
        `ATURAN EDUKASI: Jelaskan konsep nyata (psikologi, sains, keuangan, sejarah, teknologi) lewat pemantik penasaran, analogi konkret, dan kesimpulan praktis.`,
      );
    }

    const categoryRuleBlock =
      categorySpecificRules.length > 0 ? `\n${categorySpecificRules.join('\n')}` : '';

    const excludedList: string[] = Array.isArray(excludeTitles)
      ? excludeTitles
          .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
          .map((t) => t.trim())
          .slice(0, 25)
      : [];

    const cleanKeyword =
      typeof customKeyword === 'string' ? customKeyword.trim().slice(0, 120) : '';
    const cleanCast =
      typeof recurringCastSummary === 'string' ? recurringCastSummary.trim().slice(0, 200) : '';

    const excludeSection =
      excludedList.length > 0
        ? `\nHindari mengulang tema/judul mirip dengan daftar ini: ${excludedList.join(' | ')}`
        : '';

    const keywordSection = cleanKeyword ? `\nKata kunci kreator: "${cleanKeyword}"` : '';
    const castSection = cleanCast
      ? `\nKarakter Tetap: ${cleanCast} (libatkan konsisten di sepanjang cerita).`
      : `\nGunakan nama tokoh utama yang konsisten di dalam setiap ide (dan berbeda antar ide).`;

    const deliveryStyleRule =
      deliveryStyle === 'story'
        ? `\nMODE PEMBAWAAN WAJIB: CERITA ("story") — tokoh mengalami/berperan langsung dalam kejadian nyata dengan gaya obrolan VO santai, supel, akrab, asbun khas anak zaman sekarang (bukan ceramah/kuliah); isi "suggested_delivery_style": "story".`
        : deliveryStyle === 'education'
          ? `\nMODE PEMBAWAAN WAJIB: PENDIDIKAN ("education") — tokoh/host/mentor membedah konsep & memberi pelajaran ke penonton dengan bahasa yang SOPAN, santun, ramah, dan mendidik pakai analogi & studi kasus; isi "suggested_delivery_style": "education".`
          : `\nMODE PEMBAWAAN (OTOMATIS): Pilih tiap ide paling kuat "story" (tokoh mengalami langsung, gaya santai/supel/asbun) atau "education" (host/pengajar membedah pelajaran dengan kata sopan & mendidik) pada "suggested_delivery_style".`;

    const diversitySalt = Math.random().toString(36).slice(2, 8);
    const ideaLangLock =
      langCode !== 'id'
        ? `STRICT OUTPUT LANGUAGE LOCK: Write 100% of "title", "premise", "hook_teaser"${isSequelSeries ? ', "episodes[].episode_title", "episodes[].summary", and "episodes[].cliffhanger_hook"' : ''} strictly in natural, idiomatic ${langMeta.name} (${langMeta.code.toUpperCase()}) with accurate native verbs and phrasing—ZERO Indonesian words!\n`
        : '';

    const prompt = isSequelSeries
      ? `${ideaLangLock}Sutradara & showrunner serial video YouTube storytelling bersambung. Kode variasi: ${diversitySalt}
Kategori: ${selectedCategoryDesc}${strictCategoryRule}${categoryRuleBlock}${deliveryStyleRule}
Bahasa output WAJIB: ${langMeta.name} (${langMeta.code})
Preferensi narasi: ${narrativeMode === 'auto' ? 'Bebas paling pas (dialog/orang ketiga/orang pertama/POV)' : narrativeMode}${keywordSection}${castSection}${excludeSection}

TUGAS SERI SEKUEL (${epCount} EPISODE PER IDE):
Buat tepat ${targetIdeaCount} konsep SERI CERITA BERSAMBUNG (sekuel ${epCount} episode berkesinambungan) dengan tokoh utama tetap yang sama di semua episodenya.
Setiap ide seri wajib berada dalam JSON Array valid dan berisi:
- "id": id singkat unik
- "genre": short genre label in ${langMeta.name}
- "title": judul utama seri besar 3-7 kata (${langMeta.name})
- "premise": 2-3 kalimat ringkasan alur besar seri dari Episode 1 hingga Episode ${epCount} termasuk nama tokoh inti (${langMeta.name})
- "hook_teaser": 1 kalimat hook pembuka seri bikin penonton langsung penasaran (${langMeta.name})
- "suggested_narrative_mode": "third_person" | "first_person" | "pov" | "auto"
- "suggested_delivery_style": "story" | "education"
- "episodes": array TEPAT ${epCount} episode berurutan:
  * "episode_number": 1 s.d. ${epCount}
  * "episode_title": judul episode singkat 3-6 kata (${langMeta.name})
  * "summary": 2-3 kalimat padat alur lengkap khusus episode tersebut dalam ${langMeta.name}. ATURAN KONTINUITAS WAJIB:
    - Episode 1 memperkenalkan tokoh (dengan nama tetap) & konflik.
    - Episode 2 s.d. ${epCount - 1} secara BAWAAN (DEFAULT) wajib menyambung LANGSUNG (detik/menit/jam yang sama, di lokasi & pakaian yang masih sama) dari akhir/cliffhanger episode sebelumnya dengan eskalasi konflik yang nyambung — HINDARI memulai Episode 2 dengan "Keesokan harinya..." / "The next day..." atau melompat ke minggu/tempat asing tanpa alasan mutlak!
    - Episode ${epCount} menjadi klimaks puncak & resolusi tuntas dari konflik yang dibangun sejak Episode 1.
    - Gunakan NAMA TOKOH YANG 100% SAMA PERSIS di seluruh "premise", "episodes[].episode_title", "episodes[].summary", dan "episodes[].cliffhanger_hook".
  * "cliffhanger_hook": 1 kalimat pancingan penutup ke episode berikutnya dalam ${langMeta.name} (untuk Episode ${epCount}, tulis kalimat klimaks/resolusi pamungkas seri)`
      : `${ideaLangLock}Sutradara & penulis cerita YouTube storytelling kreatif. Kode variasi: ${diversitySalt}
Kategori: ${selectedCategoryDesc}${strictCategoryRule}${categoryRuleBlock}${deliveryStyleRule}
Bahasa output WAJIB: ${langMeta.name} (${langMeta.code})
Preferensi narasi: ${narrativeMode === 'auto' ? 'Bebas paling pas (dialog/orang ketiga/orang pertama/POV)' : narrativeMode}${keywordSection}${castSection}${excludeSection}

TUGAS: Buat tepat ${targetIdeaCount} ide cerita berbeda latar, tokoh, & konfliknya dalam JSON Array valid. Tiap item berisi:
- "id": id singkat unik
- "genre": short genre label in ${langMeta.name}
- "title": judul memancing penasaran 4-8 kata (${langMeta.name})
- "premise": 2-3 kalimat padat & utuh dari titik awal, konflik/pelajaran inti, hingga klimaks/akhir (${langMeta.name})
- "hook_teaser": 1 kalimat pembuka pendek bikin penasaran (${langMeta.name})
- "suggested_narrative_mode": "third_person" | "first_person" | "pov" | "auto"
- "suggested_delivery_style": "story" | "education"`;

    onStage?.(
      isSequelSeries
        ? `Meracik ${targetIdeaCount} seri sekuel (${epCount} episode/seri) dengan Gemini AI...`
        : 'Meracik 6 ide cerita segar dengan Gemini AI...',
    );

    const itemProperties: Record<string, unknown> = {
      id: { type: Type.STRING },
      genre: { type: Type.STRING },
      title: { type: Type.STRING },
      premise: { type: Type.STRING },
      hook_teaser: { type: Type.STRING },
      suggested_narrative_mode: { type: Type.STRING },
      suggested_delivery_style: { type: Type.STRING },
    };
    const itemRequired = [
      'id',
      'genre',
      'title',
      'premise',
      'hook_teaser',
      'suggested_narrative_mode',
      'suggested_delivery_style',
    ];

    if (isSequelSeries) {
      itemProperties.episodes = {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            episode_number: { type: Type.INTEGER },
            episode_title: { type: Type.STRING },
            summary: { type: Type.STRING },
            cliffhanger_hook: { type: Type.STRING },
          },
          required: ['episode_number', 'episode_title', 'summary', 'cliffhanger_hook'],
        },
      };
      itemRequired.push('episodes');
    }

    const response = await generateTextWithFallback(
      {
        contents: prompt,
        config: {
          thinkingConfig: {
            thinkingLevel: ThinkingLevel.LOW,
          },
          maxOutputTokens: isSequelSeries ? 6144 : 4096,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: itemProperties,
              required: itemRequired,
            },
          },
        },
      },
      {
        perAttemptTimeoutMs: isSequelSeries ? 22_000 : 18_000,
        fastFallbackThinkingLevel: ThinkingLevel.MINIMAL,
        retryLastModel: 2,
        onFallbackModel: (nextModel) => {
          onStage?.(`Model utama lambat/padat, beralih ke cadangan cepat (${nextModel})...`);
        },
      },
    );

    const parsed = parseIdeaJsonArray(response.text ?? '[]');
    const validModes = new Set(['auto', 'third_person', 'first_person', 'pov']);

    const ideas = parsed
      .filter(
        (item): item is {
          id?: string;
          genre?: string;
          title?: string;
          premise?: string;
          hook_teaser?: string;
          suggested_narrative_mode?: string;
          suggested_delivery_style?: string;
          episodes?: Array<{
            episode_number?: number;
            episode_title?: string;
            summary?: string;
            cliffhanger_hook?: string;
          }>;
        } =>
          Boolean(
            item &&
              typeof item === 'object' &&
              typeof (item as { title?: string }).title === 'string' &&
              (item as { title: string }).title.trim().length > 0 &&
              typeof (item as { premise?: string }).premise === 'string' &&
              (item as { premise: string }).premise.trim().length > 0,
          ),
      )
      .slice(0, 8)
      .map((item, idx) => {
        const normalizedEpisodes =
          isSequelSeries && Array.isArray(item.episodes)
            ? item.episodes
                .filter(
                  (ep) =>
                    ep &&
                    typeof ep === 'object' &&
                    typeof ep.summary === 'string' &&
                    ep.summary.trim().length > 0,
                )
                .map((ep, epIdx) => ({
                  episode_number:
                    typeof ep.episode_number === 'number' && ep.episode_number > 0
                      ? Math.round(ep.episode_number)
                      : epIdx + 1,
                  episode_title: String(
                    ep.episode_title || `Episode ${epIdx + 1}`,
                  ).trim(),
                  summary: String(ep.summary || '').trim(),
                  cliffhanger_hook: String(ep.cliffhanger_hook || '').trim(),
                }))
                .sort((a, b) => a.episode_number - b.episode_number)
                .map((ep, epIdx) => ({
                  ...ep,
                  episode_number: epIdx + 1,
                }))
            : undefined;

        return {
          id:
            typeof item.id === 'string' && item.id.trim()
              ? item.id.trim()
              : `idea_${Date.now()}_${idx + 1}`,
          genre: String(item.genre || 'Storytelling').trim(),
          title: String(item.title || '').trim(),
          premise: String(item.premise || '').trim(),
          hook_teaser: String(item.hook_teaser || '').trim(),
          suggested_narrative_mode: validModes.has(
            String(item.suggested_narrative_mode || ''),
          )
            ? (String(item.suggested_narrative_mode) as
                | 'auto'
                | 'third_person'
                | 'first_person'
                | 'pov')
            : 'auto',
          suggested_delivery_style:
            item.suggested_delivery_style === 'story' ||
            item.suggested_delivery_style === 'education'
              ? item.suggested_delivery_style
              : deliveryStyle !== 'auto'
                ? deliveryStyle
                : 'story',
          ...(normalizedEpisodes && normalizedEpisodes.length > 0
            ? { episodes: normalizedEpisodes }
            : {}),
        };
      });

    if (ideas.length === 0) {
      throw new Error('Gemini tidak mengembalikan daftar ide cerita.');
    }

    return { ideas };
  }

  interface IdeaGenJobRecord {
    jobId: string;
    status: 'running' | 'completed' | 'failed';
    stageLabel: string;
    createdAt: number;
    result?: { ideas: unknown[] };
    error?: string;
    statusCode?: number;
  }
  const ideaGenJobs = new Map<string, IdeaGenJobRecord>();
  const ideaJobWaiters = new Map<string, Set<() => void>>();

  const notifyIdeaJobWaiters = (jobId: string) => {
    const waiters = ideaJobWaiters.get(jobId);
    if (!waiters || waiters.size === 0) return;
    ideaJobWaiters.delete(jobId);
    for (const wake of waiters) {
      try {
        wake();
      } catch {
        // Ignore waiter errors
      }
    }
  };

  const pruneIdeaGenJobs = () => {
    const cutoff = Date.now() - 20 * 60 * 1000;
    for (const [id, job] of ideaGenJobs.entries()) {
      if (job.createdAt < cutoff) {
        ideaGenJobs.delete(id);
        ideaJobWaiters.delete(id);
      }
    }
  };

  app.post('/api/gemini/generate-ideas/start', (req: Request, res: Response) => {
    pruneIdeaGenJobs();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const jobId = `ideas_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const job: IdeaGenJobRecord = {
      jobId,
      status: 'running',
      stageLabel: 'Menghubungkan ke Gemini AI...',
      createdAt: Date.now(),
    };
    ideaGenJobs.set(jobId, job);

    void (async () => {
      try {
        const result = await executeStoryIdeaGeneration(body, (stageLabel) => {
          job.stageLabel = stageLabel;
          notifyIdeaJobWaiters(jobId);
        });
        job.status = 'completed';
        job.stageLabel = '6 ide cerita siap dipilih.';
        job.result = result;
        notifyIdeaJobWaiters(jobId);
      } catch (err) {
        job.status = 'failed';
        job.statusCode = isRetryableGeminiError(err) ? 429 : 500;
        job.error = formatGeminiError(
          err,
          'Gagal menghasilkan ide cerita lewat Gemini AI.',
        );
        notifyIdeaJobWaiters(jobId);
      }
    })();

    res.json({
      jobId,
      status: job.status,
      stageLabel: job.stageLabel,
    });
  });

  app.get('/api/gemini/generate-ideas/status/:jobId', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const jobId = String(req.params.jobId || '').trim();
    const job = ideaGenJobs.get(jobId);
    if (!job) {
      res.status(404).json({
        error: 'Sesi generate ide tidak ditemukan atau kedaluwarsa. Silakan klik Generate ulang.',
      });
      return;
    }

    const sendPayload = () => {
      if (res.writableEnded) return;
      const latest = ideaGenJobs.get(jobId) || job;
      res.json({
        jobId: latest.jobId,
        status: latest.status,
        stageLabel: latest.stageLabel,
        ...(latest.result ? { result: latest.result } : {}),
        ...(latest.error ? { error: latest.error } : {}),
        ...(latest.statusCode ? { statusCode: latest.statusCode } : {}),
      });
    };

    const rawWait = Number(req.query.wait);
    const waitMs =
      Number.isFinite(rawWait) && rawWait > 0
        ? Math.min(18000, Math.round(rawWait))
        : 0;
    const sinceStage =
      typeof req.query.sinceStage === 'string' ? req.query.sinceStage : undefined;

    if (
      waitMs <= 0 ||
      job.status === 'completed' ||
      job.status === 'failed' ||
      (sinceStage !== undefined && job.stageLabel !== sinceStage)
    ) {
      sendPayload();
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const set = ideaJobWaiters.get(jobId);
      if (set) {
        set.delete(wake);
        if (set.size === 0) ideaJobWaiters.delete(jobId);
      }
      res.off('close', onClose);
    };
    const wake = () => {
      if (settled) return;
      settled = true;
      cleanup();
      sendPayload();
    };
    const onClose = () => {
      if (settled) return;
      settled = true;
      cleanup();
    };

    let set = ideaJobWaiters.get(jobId);
    if (!set) {
      set = new Set();
      ideaJobWaiters.set(jobId, set);
    }
    set.add(wake);
    res.on('close', onClose);
    timer = setTimeout(wake, waitMs);
  });

  // Susun rangkaian sekuel (judul seri + N episode) dari ide yang ditulis sendiri.
  app.post('/api/gemini/series-from-idea', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const idea = String(body.idea || '').trim();
      if (idea.length < 10) {
        res.status(400).json({ error: 'Tulis ide cerita minimal 10 karakter.' });
        return;
      }
      const epCount = Math.min(5, Math.max(2, Math.round(Number(body.episodeCount) || 3)));
      const langCode = resolveStoryLanguage(String(body.language || 'id'));
      const langMeta = STORY_LANGUAGE_CONFIG[langCode];

      const prompt = `Kamu penulis seri sekuel YouTube storytelling. Susun rangkaian TEPAT ${epCount} episode berurutan dari ide berikut.
Bahasa output WAJIB: ${langMeta.name} (${langMeta.code}).

IDE:
${idea}

Keluarkan HANYA objek JSON dengan field:
- "title": judul seri singkat 3-6 kata
- "premise": 2-3 kalimat alur besar seri dari Episode 1 sampai Episode ${epCount}, termasuk nama tokoh inti
- "hook_teaser": 1 kalimat pancingan pembuka seri
- "episodes": array TEPAT ${epCount} item, masing-masing berisi:
  * "episode_number": 1 s.d. ${epCount}
  * "episode_title": judul episode 3-6 kata
  * "summary": 2-3 kalimat alur episode tersebut
  * "cliffhanger_hook": 1 kalimat penutup yang memancing episode berikutnya (untuk episode ${epCount}, tulis klimaks/resolusi)

ATURAN KONTINUITAS:
- Episode 1 memperkenalkan tokoh dan konflik dari ide.
- Episode 2 s.d. ${epCount - 1} menyambung langsung dari cliffhanger episode sebelumnya, dengan konflik yang makin naik.
- Episode ${epCount} adalah klimaks dan penyelesaian konflik.
- Nama tokoh harus sama persis di semua field.`;

      const response = await generateTextWithFallback(
        {
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            maxOutputTokens: 6144,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                premise: { type: Type.STRING },
                hook_teaser: { type: Type.STRING },
                episodes: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      episode_number: { type: Type.INTEGER },
                      episode_title: { type: Type.STRING },
                      summary: { type: Type.STRING },
                      cliffhanger_hook: { type: Type.STRING },
                    },
                    required: ['episode_number', 'episode_title', 'summary', 'cliffhanger_hook'],
                  },
                },
              },
              required: ['title', 'premise', 'hook_teaser', 'episodes'],
            },
          },
        },
        {
          perAttemptTimeoutMs: 22_000,
          fastFallbackThinkingLevel: ThinkingLevel.MINIMAL,
          retryLastModel: 2,
        },
      );

      const cleaned = String(response.text ?? '{}')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '');
      const parsed = JSON.parse(cleaned) as {
        title?: string;
        premise?: string;
        hook_teaser?: string;
        episodes?: Array<{ episode_number?: number; episode_title?: string; summary?: string; cliffhanger_hook?: string }>;
      };
      const episodes = (Array.isArray(parsed.episodes) ? parsed.episodes : [])
        .filter((ep) => ep && typeof ep.summary === 'string' && ep.summary.trim().length > 0)
        .slice(0, epCount)
        .map((ep, idx) => ({
          episode_number: idx + 1,
          episode_title: String(ep.episode_title || `Episode ${idx + 1}`).trim(),
          summary: String(ep.summary || '').trim(),
          cliffhanger_hook: String(ep.cliffhanger_hook || '').trim(),
        }));
      if (episodes.length < 2) {
        res.status(502).json({ error: 'Gemini belum menyusun rangkaian yang lengkap. Coba lagi.' });
        return;
      }

      res.json({
        series: {
          title: String(parsed.title || 'Seri Tanpa Judul').trim().slice(0, 80),
          premise: String(parsed.premise || '').trim(),
          hook_teaser: String(parsed.hook_teaser || '').trim(),
          episodes,
        },
      });
    } catch (err) {
      const message = formatGeminiError(err, 'Gagal menyusun rangkaian sekuel dari ide.');
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // Terjemahan teks prompt gambar (ID <-> EN). Nama tag (CHAR_A, dst) dibiarkan.
  app.post('/api/gemini/translate-text', async (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const text = String(body.text || '').trim();
      if (!text) {
        res.status(400).json({ error: 'Teks kosong.' });
        return;
      }
      if (text.length > 4000) {
        res.status(400).json({ error: 'Teks terlalu panjang (maks. 4000 karakter).' });
        return;
      }
      const targetName = body.target === 'en' ? 'English' : 'Bahasa Indonesia';
      const prompt = `Translate the text below into ${targetName}.
Rules:
- Keep character tags (CHAR_A, CHAR_B, ...), character names, place names, and numbers exactly as written.
- Keep it a short visual description for an image generator: same meaning, no added details.
- Output ONLY the translation. No quotes, no explanation.

TEXT:
${text}`;
      const response = await generateTextWithFallback(
        {
          contents: prompt,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            maxOutputTokens: 1024,
          },
        },
        {
          perAttemptTimeoutMs: 15_000,
          fastFallbackThinkingLevel: ThinkingLevel.MINIMAL,
          retryLastModel: 1,
        },
      );
      const out = String(response.text || '').trim().replace(/^["']|["']$/g, '');
      if (!out) {
        res.status(502).json({ error: 'Terjemahan kosong. Coba lagi.' });
        return;
      }
      res.json({ text: out });
    } catch (err) {
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({
        error: formatGeminiError(err, 'Gagal menerjemahkan teks.'),
      });
    }
  });

  app.post('/api/gemini/generate-ideas', async (req: Request, res: Response) => {
    try {
      const result = await executeStoryIdeaGeneration((req.body ?? {}) as Record<string, unknown>);
      res.json(result);
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal menghasilkan ide cerita lewat Gemini AI.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 3. Gemini API: Generate structured storytelling project.json (sync & async background job to survive mobile/proxy timeouts)
  class StoryGenValidationError extends Error {
    statusCode = 400;
  }

  const executeStoryGeneration = async (
    rawBody: Record<string, unknown>,
    onStage?: (stageLabel: string, percent?: number) => void,
  ) => {
    const {
      idea,
      watermark = 'youtube.com/@adiyogald',
      language: rawLanguage = 'id',
      narrativeMode: rawNarrativeMode = 'auto',
      deliveryStyle: rawDeliveryStyle = 'auto',
      includeNarrator: rawIncludeNarrator = true,
      mainSceneCount = 4,
      includeDetour = true,
      aspectRatio = '16:9',
      visualStyleAnchor = '',
      characters = [],
      locations = [],
      customCharacters = '',
      customLocations = '',
      activeSeries = null,
      geminiExpressiveTags = false,
      preferredVoProvider = 'edge_tts',
    } = rawBody ?? {};
    const useExpressiveTags =
      geminiExpressiveTags === true || preferredVoProvider === 'gemini_tts';
    const useNarrator = rawIncludeNarrator !== false;
    const deliveryStyle =
      rawDeliveryStyle === 'story' || rawDeliveryStyle === 'education'
        ? rawDeliveryStyle
        : 'auto';
    const deliveryStyleGuide =
      deliveryStyle === 'story'
        ? 'MODE CERITA (IKUT BERPERAN / ROLEPLAY): Tokoh-tokoh mengalami langsung kejadian, konflik, eksperimen, atau dialognya di dalam alur peristiwa (JANGAN dijadikan gaya ceramah/presentasi kelas).'
        : deliveryStyle === 'education'
          ? 'MODE PENDIDIKAN (MEMBERI PELAJARAN / HOST & PENGAJAR): Tokoh utama (char_a) berperan aktif sebagai pengajar, host edukasi, dokter/ahli, atau mentor yang membedah konsep/fakta/hikmah langsung dengan contoh visual nyata, analogi sehari-hari, sebab-akibat yang jelas, dan kesimpulan pelajaran yang siap dipraktikkan. KHUSUS NARATOR: Narator ("narrator") HANYA boleh muncul di pembuka (hook_tts & scene_01_main) dan di penutup (adegan main_spine terakhir) — adegan tengah WAJIB memakai char_a..char_d tanpa narrator! KHUSUS GAMBAR: Minimal 85%+ prompt gambar wajib menampilkan visual pelajaran (ilustrasi konsep/mekanisme, anatomi/cross-section, perbandingan visual sebelum-sesudah, eksperimen, atau host memperagakan alat peraga — hindari gambar basa-basi non-pendidikan!).'
          : 'Otomatis: ikuti sifat Ide Cerita (roleplay kisah jika berupa drama/alur tokoh, atau pembawaan host/pengajar edukatif jika berupa penjelasan konsep/fakta/pelajaran).';
    const resolvedRatio = aspectRatio === '9:16' ? '9:16' : '16:9';
    const framingPromptNote =
      resolvedRatio === '9:16'
        ? '9:16 vertical portrait framing (YouTube Shorts / IG Reels / Stories)'
        : '16:9 widescreen cinematic framing';

    const resolvedStyleAnchor =
      typeof visualStyleAnchor === 'string' && visualStyleAnchor.trim().length > 0
        ? visualStyleAnchor.trim()
        : '2D digital comic illustration, crisp bold black outlines, vibrant warm colors, no text bubbles, hand-drawn aesthetic';

    if (typeof idea !== 'string' || idea.trim().length < 10) {
      throw new StoryGenValidationError('Mohon masukkan ide cerita minimal 10 karakter.');
    }

    onStage?.('Menyusun struktur naskah & dialog dengan Gemini...', 18);

    const langCode = resolveStoryLanguage(rawLanguage);
    const langMeta = STORY_LANGUAGE_CONFIG[langCode];
    const narrativeMode = resolveNarrativeMode(rawNarrativeMode);
    const narrativeGuide = buildNarrativeDirectionGuide(langMeta, narrativeMode);
    const voToneGuide = buildVoLanguageToneGuide(langMeta, deliveryStyle);

    const trimmedIdeaStr = idea.trim();
    const epTagMatch = trimmedIdeaStr.match(/\[SERI SEKUEL:[^\]]*EPISODE\s*(\d+)\s*DARI\s*(\d+)\]/i);
    const seriesObj =
      activeSeries && typeof activeSeries === 'object'
        ? (activeSeries as {
            series_title?: unknown;
            series_premise?: unknown;
            current_episode?: unknown;
            total_episodes?: unknown;
            cliffhanger_hook?: unknown;
            previous_episode_cliffhanger?: unknown;
            previous_episode_recap?: unknown;
            previous_ending_location_id?: unknown;
            previous_ending_location_name?: unknown;
            sequel_time_gap?: unknown;
          })
        : null;
    const seriesTotalEp = seriesObj
      ? Math.max(1, Number(seriesObj.total_episodes) || 1)
      : epTagMatch
        ? Math.max(1, Number(epTagMatch[2]) || 1)
        : 1;
    const seriesCurrentEp = seriesObj
      ? Math.max(1, Number(seriesObj.current_episode) || 1)
      : epTagMatch
        ? Math.max(1, Number(epTagMatch[1]) || 1)
        : 1;
    const isSequelPendingNext = seriesTotalEp >= 2 && seriesCurrentEp < seriesTotalEp;
    const isSequelFinale = seriesTotalEp >= 2 && seriesCurrentEp >= seriesTotalEp;
    const nextEpisodeNum = seriesCurrentEp + 1;
    const prevEpisodeNum = Math.max(1, seriesCurrentEp - 1);
    const prevEpRecapStr =
      seriesObj && typeof seriesObj.previous_episode_recap === 'string'
        ? seriesObj.previous_episode_recap.trim()
        : '';
    const prevEpCliffStr =
      seriesObj && typeof seriesObj.previous_episode_cliffhanger === 'string'
        ? seriesObj.previous_episode_cliffhanger.trim()
        : '';
    const prevEndingLocId =
      seriesObj && typeof seriesObj.previous_ending_location_id === 'string'
        ? seriesObj.previous_ending_location_id.trim()
        : '';
    const prevEndingLocName =
      seriesObj && typeof seriesObj.previous_ending_location_name === 'string'
        ? seriesObj.previous_ending_location_name.trim()
        : '';
    const sequelTimeGap =
      seriesObj?.sequel_time_gap === 'multi_day'
        ? 'multi_day'
        : 'same_day';
    const isContinuingSequelEp = seriesTotalEp >= 2 && seriesCurrentEp > 1;
    const lockedNamePairs = Array.isArray(characters)
      ? characters
          .filter(
            (c: unknown): c is { id: string; name: string; dna_locked?: boolean } =>
              Boolean(
                c &&
                  typeof c === 'object' &&
                  'dna_locked' in c &&
                  (c as { dna_locked?: boolean }).dna_locked &&
                  'name' in c &&
                  typeof (c as { name?: unknown }).name === 'string' &&
                  String((c as { name?: string }).name).trim().length > 0,
              ),
          )
          .map((c) => `${c.id} = "${c.name.trim()}"`)
      : [];
    const sequelOutfitAndLocationRule =
      sequelTimeGap === 'multi_day'
        ? `\n   - JARAK WAKTU > 1 HARI (BOLEH GANTI PAKAIAN & TEMPAT): Karena Episode ${seriesCurrentEp} berjarak lebih dari sehari dari Episode ${prevEpisodeNum}, pertahankan 100% nama, wajah, rambut/hijab & ciri fisik tokoh, tetapi BOLEH membuat pakaian lengkap (atasan, celana/rok, sepatu/sandal, aksesoris) & tempat/lokasi baru yang logis untuk kelanjutan langsung akibat Episode ${prevEpisodeNum}.`
        : `\n   - WAJIB KUNCI PAKAIAN LENGKAP & TEMPAT (LANJUTAN DEKAT <= 1 HARI): Karena Episode ${seriesCurrentEp} masih bersambung langsung (tidak berjarak lebih dari sehari dari Episode ${prevEpisodeNum}), seluruh tokoh DILARANG berganti pakaian (atasan, celana/rok, sepatu/sandal & aksesoris WAJIB 100% sama dengan LOCKED FULL OUTFIT episode sebelumnya) DAN pertahankan latar tempat/lokasi terkunci dari Episode ${prevEpisodeNum}${prevEndingLocName ? ` (WAJIB mulai "scene_01_main" di lokasi akhir Episode ${prevEpisodeNum}: "${prevEndingLocName}"${prevEndingLocId ? ` [${prevEndingLocId}]` : ''})` : ''}! Jangan menciptakan lokasi baru di awal jika lokasi terkunci masih dipakai!`;
    const sequelBridgeRule = isContinuingSequelEp
      ? `\n13. JEMBATAN KESINAMBUNGAN SEKUEL (EPISODE ${prevEpisodeNum} -> EPISODE ${seriesCurrentEp} — ANTI-MELENCENG & KUNCI NAMA TOKOH):\n   - Ini adalah EPISODE ${seriesCurrentEp} lanjutan LANGSUNG dari Episode ${prevEpisodeNum}.${prevEpCliffStr ? ` Target cliffhanger akhir Episode ${prevEpisodeNum}: "${prevEpCliffStr}".` : ''}\n   - ATURAN ADEGAN 1 ("hook_tts" & "scene_01_main"): WAJIB melanjutkan DETIK/MOMEN & KONFLIK TERAKHIR Episode ${prevEpisodeNum} secara natural dan langsung — DILARANG KERAS membuka cerita dengan sub-konflik baru yang terasa asing, melompat ke latar/waktu acak, atau mengulang perkenalan tokoh dari nol!\n   - ATURAN MUTLAK NAMA TOKOH:${lockedNamePairs.length > 0 ? ` Nama resmi yang WAJIB dipakai adalah ${lockedNamePairs.join(', ')}.` : ''} JIKA di Garis Besar Seri atau ringkasan rencana lama ada nama lama/berbeda, ABAIKAN nama lama itu dan PAKAI 100% nama pada Daftar Tokoh terkunci saat ini di seluruh dialog, narasi, sapaan, badge, dan judul!${sequelOutfitAndLocationRule}${prevEpRecapStr ? `\n   - Naskah Nyata Akhir Episode ${prevEpisodeNum} (PATOKAN UTAMA):\n${prevEpRecapStr}` : ''}`
      : '';

    const isTargetId = langCode === 'id';
    const strictLangBanner = buildStrictTargetLanguageLock(langMeta);

    const ctaStyleRule =
      deliveryStyle === 'education'
        ? isTargetId
          ? 'Gunakan bahasa INDONESIA SOPAN, santun, ramah, dan mendidik (pakai sapaan "teman-teman/Bapak-Ibu/Anda", DILARANG memakai bahasa gaul/asbun/lo-gue).'
          : `Write the CTA strictly in polite, warm, respectful educational ${langMeta.name} (natural spoken phrasing with accurate verbs, no crude slang).`
        : isTargetId
          ? 'WAJIB gunakan BAHASA SANTAI GAUL SEHARI-HARI (gaya ngobrol akrab seperti "lo/gue", "spill", "ramein", "nih", "tuh", "gak sih" — jangan kaku seperti penyiar resmi!).'
          : `Write the CTA strictly in natural, casual, everyday spoken ${langMeta.name} (friendly, witty, idiomatic, with natural contractions and accurate verbs—NEVER in Indonesian).`;

    const ctaScenarioGuide = isSequelPendingNext
      ? deliveryStyle === 'education'
        ? isTargetId
          ? `MODE SERI SEKUEL (EPISODE ${seriesCurrentEp}/${seriesTotalEp} — BERSAMBUNG KE EPISODE ${nextEpisodeNum}): Tutup adegan "main_spine" PALING TERAKHIR dengan 1 baris VO CTA yang menyambung mulus ke cliffhanger episode ini, mengajak penonton menyimpan/membagikan video ini lebih dulu supaya pembahasan Episode ${nextEpisodeNum} bisa segera diterbitkan (bukan sekadar basa-basi umum).`
          : `SEQUEL SERIES MODE (EPISODE ${seriesCurrentEp}/${seriesTotalEp} — CONTINUING TO EPISODE ${nextEpisodeNum}): End the FINAL "main_spine" scene's last VO line with a polite educational CTA in ${langMeta.name} tying into this cliffhanger and inviting viewers to save and share so Episode ${nextEpisodeNum} drops soon.`
        : isTargetId
          ? `MODE SERI SEKUEL (EPISODE ${seriesCurrentEp}/${seriesTotalEp} — BERSAMBUNG KE EPISODE ${nextEpisodeNum}): Tutup baris VO TERAKHIR pada adegan "main_spine" PALING TERAKHIR dengan 1 kalimat CTA santai gaul sehari-hari yang nyambung langsung ke cliffhanger cerita dengan vibe "POSTINGAN INI HARUS RAMAI DULU BARU DIBUATKAN LANJUTANNYA"! Contoh gaya (variasikan sesuai isi alur, jangan kaku menyalin persis): "Waduh, gantung parah gak tuh ending-nya? Ramein dulu nih postingan—like, komen, sama share yang banyak, kalo udah rame baru gue gas bikinin Episode ${nextEpisodeNum}-nya!"`
          : `SEQUEL SERIES MODE (EPISODE ${seriesCurrentEp}/${seriesTotalEp} — CONTINUING TO EPISODE ${nextEpisodeNum}): End the FINAL "main_spine" scene's last VO line with 1 casual, energetic spoken CTA strictly in ${langMeta.name} tying into the cliffhanger with the vibe "blow this post up first and I'll drop the next part!" (e.g. in English: "Wait—we can't leave it hanging like that, right? Blow up the likes, comments, and shares first, and once this pops off I'll drop Episode ${nextEpisodeNum} right away!" — adapt naturally to ${langMeta.name}).`
      : isSequelFinale
        ? deliveryStyle === 'education'
          ? isTargetId
            ? `MODE PENUTUP SERI SEKUEL (EPISODE FINAL ${seriesCurrentEp}/${seriesTotalEp}): Tutup baris VO terakhir dengan CTA sopan mengajak penonton menuliskan bagian pelajaran paling bermanfaat di kolom komentar sesuai isi materi.`
            : `SEQUEL FINALE MODE (FINAL EPISODE ${seriesCurrentEp}/${seriesTotalEp}): End the final VO line with a warm educational CTA in ${langMeta.name} asking viewers which takeaway helped them most in the comments.`
          : isTargetId
            ? `MODE PENUTUP SERI SEKUEL (EPISODE FINAL ${seriesCurrentEp}/${seriesTotalEp}): Tutup baris VO terakhir dengan CTA santai gaul sehari-hari menanyakan reaksi penonton soal ending seri ini (apakah puas atau pengen ada musim/kelanjutan baru) agar kolom komentar ramai.`
            : `SEQUEL FINALE MODE (FINAL EPISODE ${seriesCurrentEp}/${seriesTotalEp}): End the final VO line with a lively, casual CTA in ${langMeta.name} asking viewers how they feel about the ending and whether they want a new season in the comments.`
        : deliveryStyle === 'education'
          ? isTargetId
            ? `MODE NON-SEKUEL PENDIDIKAN: Tutup baris VO terakhir pada adegan "main_spine" PALING TERAKHIR dengan 1 kalimat CTA sopan yang mengajak interaksi langsung dengan penonton terkait topik pelajaran ini (misal menanyakan kebiasaan/pengalaman mereka di kolom komentar).`
            : `STANDALONE EDUCATIONAL MODE: End the FINAL "main_spine" scene's last VO line with 1 polite educational CTA in ${langMeta.name} inviting viewers to share their own experience or question about this topic in the comments.`
          : isTargetId
            ? `MODE NON-SEKUEL (CERITA LEPAS — INTERAKSI PENONTON): Tutup baris VO TERAKHIR pada adegan "main_spine" PALING TERAKHIR dengan 1 kalimat CTA santai gaul sehari-hari yang memancing INTERAKSI NYATA DENGAN PENONTON sesuai konflik/dilema cerita (JANGAN menyuruh tunggu part 2! Ajak penonton beropini, memilih kubu, membayangkan "kalo lo di posisi tokoh bakal ngapain", atau tag teman yang relate — contoh gaya: "Jujur deh, kalo lo ada di posisi Raka barusan, lo bakal tetep maafin atau langsung cabut? Spill di kolom komentar, tag juga temen lo yang kelakuannya mirip gini!").`
            : `STANDALONE STORY MODE (VIEWER INTERACTION): End the FINAL "main_spine" scene's last VO line with 1 casual, engaging spoken CTA strictly in ${langMeta.name} sparking real viewer interaction tied to the story's dilemma (DO NOT ask them to wait for Part 2! Ask what they would do in the character's shoes, which side they'd pick, or who they'd tag — e.g. in English: "Be honest—if you were in his shoes right there, would you have forgiven them or walked straight out? Drop your take in the comments and tag a friend who'd do the same!" — adapt naturally to ${langMeta.name}).`;

    const fullCtaDirection = `${ctaScenarioGuide} ${ctaStyleRule} Also put a matching clean CTA in ${langMeta.name} into root JSON field "story_cta".`;

      const clampedScenes = Math.max(3, Math.min(30, Number(mainSceneCount) || 4));
      const minMainScenes =
        clampedScenes <= 5
          ? Math.max(3, clampedScenes - 1)
          : Math.max(4, Math.floor(clampedScenes * 0.9));
      const maxMainScenes = Math.min(35, clampedScenes + 4);
      const linesPerSceneGuide =
        clampedScenes >= 10
          ? '2 baris VO/dialog padat (masing-masing 12-18 kata)'
          : '2-3 baris VO/dialog (masing-masing 12-22 kata)';

      const cleanCustomChars =
        typeof customCharacters === 'string' ? customCharacters.trim() : '';
      const cleanCustomLocs =
        typeof customLocations === 'string' ? customLocations.trim() : '';

      const charSummary = Array.isArray(characters) && characters.length > 0
        ? characters
            .map(
              (c: {
                id?: string;
                name?: string;
                role?: string;
                visual_bible?: string;
                outfit_dna?: string;
                dna_locked?: boolean;
                outfit_locked?: boolean;
              }) => {
                if (c.dna_locked) {
                  const lockedOutfit =
                    c.outfit_locked !== false && typeof c.outfit_dna === 'string' && c.outfit_dna.trim()
                      ? c.outfit_dna.trim()
                      : '';
                  const cleanedLockedBible = stripClothingFromCharacterDna(c.visual_bible || '');
                  const hasBible = Boolean(cleanedLockedBible);
                  if (lockedOutfit) {
                    return `- ${c.id} [KARAKTER & PAKAIAN LENGKAP TERKUNCI - WAJIB WAJAH, RAMBUT, TELINGA, BADAN + PAKAIAN LENGKAP 100% IDENTIK]: Nama = "${c.name || c.id}" | Peran = "${c.role || 'Tokoh Cerita'}" | DNA Fisik Baku = ${cleanedLockedBible || c.visual_bible || ''} | LOCKED FULL OUTFIT (ATASAN, CELANA/ROK, SEPATU/SANDAL & AKSESORIS): ${lockedOutfit}`;
                  }
                  return hasBible
                    ? `- ${c.id} [KARAKTER TETAP TERKUNCI - WAJIB WAJAH, RAMBUT, TELINGA & DETAIL BADAN PERSIS; PAKAIAN BARU WAJIB LENGKAP 4 BAGIAN]: Nama = "${c.name || c.id}" | Peran = "${c.role || 'Tokoh Cerita'}" | DNA Fisik Baku (Tanpa Baju) = ${cleanedLockedBible}`
                    : `- ${c.id} [KARAKTER TETAP TERKUNCI - WAJIB DIPAKAI NAMA & PERANNYA]: Nama = "${c.name || c.id}" | Peran = "${c.role || 'Tokoh Cerita'}" | (Buatkan visual_bible + outfit_dna Bahasa Inggris spesifik: wajah, rambut, telinga, detail badan + atasan, celana/rok, sepatu/sandal & aksesoris sesuai alur cerita ini)`;
                }
                return `- ${c.id} [SLOT BEBAS]: Ciptakan tokoh baru yang 100% sesuai Ide Cerita${cleanCustomChars ? ' & Permintaan Nama Tokoh Kustom' : ''}`;
              },
            )
            .join('\n')
        : `${useNarrator ? '- narrator: Narator / Pencerita di luar tokoh (khusus kalimat narasi/deskripsi suasana orang ketiga — BUKAN tokoh cerita)\n' : ''}- char_a: Tokoh Utama Cerita (ciptakan nama baru sesuai Ide Cerita${cleanCustomChars ? ' & Permintaan Nama Tokoh' : ''})
- char_b: Tokoh Pendamping 1 (ciptakan nama baru sesuai Ide Cerita${cleanCustomChars ? ' & Permintaan Nama Tokoh' : ''})
- char_c: Tokoh Pendamping 2 (ciptakan nama baru sesuai Ide Cerita)
- char_d: Tokoh Pendamping 3 (ciptakan nama baru sesuai Ide Cerita)
- (Opsional jika Ide Cerita membutuhkan lebih dari 4 tokoh utama/berbicara: tambahkan otomatis "char_e", "char_f", "char_g", hingga "char_h" di array "characters[]")`;

      const locSummary = Array.isArray(locations) && locations.length > 0
        ? locations
            .map(
              (l: {
                id?: string;
                name?: string;
                environment_dna?: string;
                weather_dna?: string;
                dna_locked?: boolean;
                weather_locked?: boolean;
              }) =>
                l.dna_locked
                  ? `- ${l.id} [LATAR & PROPS TERKUNCI - WAJIB KONSISTEN]: ${l.name} | DNA Bangunan, Jendela, Lampu, Perabot & Benda Kecil Baku: ${l.environment_dna || ''}${l.weather_locked !== false && typeof l.weather_dna === 'string' && l.weather_dna.trim() ? ` | LOCKED WEATHER, SKY & ATMOSPHERE: ${l.weather_dna.trim()}` : ''}`
                  : `- ${l.id}: ${l.name}`,
            )
            .join('\n')
        : `(Mode Cerita Baru — buatkan 2 sampai 4 lokasi utama yang 100% sesuai Ide Cerita${cleanCustomLocs ? ' & Permintaan Nama Tempat' : ''} dengan ID loc_1, loc_2, loc_3, dst.)`;

      const sfxListText = Array.from(VALID_SFX_IDS).join(', ') + ', none';

      const systemInstruction = `${strictLangBanner}Kamu adalah sutradara & penulis naskah video storytelling (${framingPromptNote}) dengan gaya visual target: "${resolvedStyleAnchor}".
BAHASA OUTPUT WAJIB: ${langMeta.name} (${langMeta.code.toUpperCase()}) — SELURUH NASKAH VO, DIALOG, HOOK, JUDUL, BADGE & CTA WAJIB 100% DALAM ${langMeta.name}!
SUDUT PANDANG CERITA: ${narrativeGuide}
FORMAT PEMBAWAAN NASKAH: ${deliveryStyleGuide}
GAYA BAHASA & NADA VO WAJIB: ${voToneGuide}

Aturan WAJIB:
1. JUMLAH ADEGAN HARUS MEMENUHI TARGET ALUR CERITA (KRUSIAL):
   - Target user adalah sekitar ${clampedScenes} adegan jalur utama ("main_spine").
   - WAJIB menghasilkan MINIMAL ${minMainScenes} hingga ${maxMainScenes} adegan jalur utama ("main_spine") di dalam array "scenes".
   - DILARANG KERAS meringkas cerita menjadi hanya 3-5 adegan jika targetnya ${clampedScenes}! Uraikan alur cerita secara bertahap: pembukaan, pengembangan masalah, interaksi antar tokoh, titik balik, klimaks, dan penutup agar jumlah adegan utama benar-benar mencapai sekitar ${clampedScenes} adegan.
   - Beri ID berurutan: scene_01_main, scene_02_main, ... scene_${String(clampedScenes).padStart(2, '0')}_main.${includeDetour ? '\n   - DITAMBAH 2 adegan cabang detour di awal setelah adegan pertama: scene_01_opt_a dan scene_01_opt_b (track = "detour", merges_back_to = "scene_02_main").' : ''}
2. PEMISAHAN BAHASA NASKAH vs PROMPT VISUAL:
   - Seluruh teks cerita untuk penonton — "project_title", "hook_tts.text", "hook_tts.tts_notes", "characters[].name", "characters[].role", "characters[].voice_style", "locations[].name", "scenes[].badge", semua "scenes[].lines[].text", serta "interactive_choice.prompt_question" & "options[].label" — WAJIB 100% dalam bahasa ${langMeta.name} yang natural dan ekspresif.
   - "visual_style_anchor", "characters[].visual_bible", "locations[].environment_dna", "locations[].weather_dna", semua "scenes[].image_prompt" (komposisi ${framingPromptNote}), dan SEMUA "dialogue_shots[].caption" WAJIB 100% dalam BAHASA INGGRIS deskriptif (DILARANG menulis bahasa Indonesia, teks watermark/logo channel, atau gelembung teks) mengikuti gaya visual: "${resolvedStyleAnchor}".
   - SUDUT KAMERA CANDID & TATAPAN ALAMI (ANTI-MENATAP-KAMERA — KRUSIAL):
     * Dalam SEMUA "scenes[].image_prompt" dan "dialogue_shots[].caption", DILARANG membuat tokoh menatap lurus ke lensa kamera atau berpose seperti presenter/pasfoto (JANGAN tulis frasa seperti "looking at camera", "looking at the viewer", "facing camera", "making eye contact with the camera").
     * Arahkan pandangan mata & posisi tubuh tokoh secara ALAMI DAN CANDID layaknya adegan film/komik nyata: menatap lawan bicara, fokus melihat benda/pekerjaan yang sedang disentuh, sudut serong 3/4 (*three-quarter angle*), tampak samping (*side profile*), *over-the-shoulder*, atau menatap ke luar bingkai (*looking off-frame thoughtfully*).
     * Apabila tokoh utama ("char_a") juga merangkap sebagai narator/pencerita (baik di mode "Tanpa Narator" maupun sudut pandang orang pertama/self-narrated), HAL ITU SANGAT ALAMI DAN BOLEH: cukup tampilkan tokoh sedang beraktivitas, berjalan, mengamati sekitar, atau bereaksi secara jujur di dalam adegan sementara suara narasinya mengalun — JANGAN memaksanya menengok atau menatap kamera!
   - Field "visual_style_anchor" pada JSON output WAJIB tepat: "${resolvedStyleAnchor}".
3. PATUHI IDE CERITA, ALUR UTUH 0-SAMPAI-FINISH, KARAKTER TETAP & PENAMAAN USER:
   - 100% alur, karakter, lokasi, dan dialog WAJIB mengikuti "Ide Cerita" user.
   - ALUR UTUH DARI TITIK 0 HINGGA FINISH (KRUSIAL UNTUK CERITA RAKYAT / LEGENDA / BIOGRAFI): Apabila ide mengangkat Cerita Rakyat Indonesia atau kisah berurutan dari awal, WAJIB mulai dari TITIK 0 (latar asal-usul tokoh & awal mula masalah sebelum konflik inti — misal Timun Mas wajib dimulai dari kesepian Mbok Srini yang belum punya anak hingga membuat perjanjian dengan Buto Ijo) lalu terus mengalir bertahap hingga FINISH TUNTAS (klimaks terakhir & penyelesaian penuh — misal Timun Mas melempar bungkusan terakhir yang menenggelamkan Buto Ijo, lalu selamat pulang kembali ke desa bersama ibunya). Jangan memotong akhir cerita sebelum benar-benar tuntas!
   - Slot [KARAKTER & PAKAIAN LENGKAP TERKUNCI]: WAJIB pertahankan 100% WAJAH, RAMBUT/HIJAB, TELINGA, BADAN dari DNA Fisik Baku DAN 100% ATASAN, BAWAHAN, SEPATU/SANDAL & AKSESORIS (termasuk sisi kiri/kanan) dari LOCKED FULL OUTFIT — DILARANG KERAS mengganti warna baju, menambah/melepas jaket, atau menulis pakaian berbeda di "visual_bible" maupun di "scenes[].image_prompt" / "dialogue_shots[].caption"!
   - Slot [KARAKTER TETAP TERKUNCI] tanpa LOCKED FULL OUTFIT: pertahankan 100% wajah, rambut/hijab, telinga, dan detail badan di "characters[].visual_bible" (TANPA baju), lalu ciptakan TEPAT SATU pakaian lengkap 4 bagian + aksesoris ke dalam "characters[].outfit_dna" saja (JANGAN mengulang atau mengarang baju berbeda di tiap "scenes[].image_prompt"!).
   - KONSISTENSI MUTLAK NAMA & PEMBICARA KARAKTER (ANTI-TUKAR NAMA / ANTI-NAMA NYASAR — KRUSIAL):
     * Untuk setiap slot [KARAKTER TETAP TERKUNCI] (misal ${lockedNamePairs.length > 0 ? lockedNamePairs.join(', ') : 'char_a, char_b'}), WAJIB pakai NAMA RESMI slot tersebut secara 100% konsisten di "characters[].name", "project_title", "hook_tts.text", "scenes[].badge", semua "scenes[].lines[].text" (termasuk saat tokoh memperkenalkan diri, dipanggil lawan bicara, atau disebut di narasi), "interactive_choice", dan "story_cta"!
     * DILARANG KERAS menaruh dialog milik karakter lain bernama berbeda ke dalam slot tokoh terkunci (contoh FATAL yang DILARANG: speaker "char_b" bernama "kori", tetapi dialognya mengatakan "nama gue, Rian" atau badge adegannya "Pengakuan Rian")!
     * Jika Ide Cerita menyebut nama lain yang berbenturan dengan peran slot terkunci, GANTI nama dari ide cerita itu memakai NAMA RESMI slot terkunci — ATAU jika cerita benar-benar butuh tokoh tambahan baru yang terpisah, letakkan tokoh baru itu pada slot [SLOT BEBAS] ("char_c" s/d "char_f") beserta "characters[].name" yang tepat, JANGAN pernah menumpuknya di slot terkunci!
     * Pastikan pula panggilan gender/sapaan (Mas/Mbak/Pak/Bu/Kak) dan setiap perkenalan nama diri di dalam dialog 100% cocok dengan "name" & peran milik "speaker" baris tersebut!
   - Jangan pernah memaksakan sudut pandang "kamu" jika mode cerita tidak meminta POV.
${useNarrator ? `4. PEMISAHAN TEGAS NARATOR ("narrator") vs DIALOG KARAKTER ("char_a".."char_f") (KRUSIAL):
   - "narrator" adalah PENCERITA / NARATOR di luar tokoh cerita (suara tersendiri, bukan karakter visual).
   - Gunakan speaker: "narrator" untuk kalimat narasi orang ketiga, keterangan peristiwa, perpindahan waktu/suasana, atau aksi deskriptif (contoh: "Tak lama kemudian, cahaya biru merah sirene polisi menerobos masuk ke dalam lorong stasiun radio.").
   - Gunakan speaker: "char_a" s/d "char_f" (HURUF KECIL PERSIS, sesuaikan dengan tokoh yang BENAR-BENAR berbicara di "characters[]") HANYA apabila tokoh tersebut mengucapkan dialog lisan (atau monolog sudut pandang orang pertama/POV, atau penjelasan pengajar oleh tokoh itu). JANGAN pernah menumpuk seluruh dialog antar tokoh atau kalimat balasan lawan bicara ke "char_a"! Jika dua tokoh atau lebih berdialog dalam satu adegan, setiap giliran bicara WAJIB berganti memakai ID slot tokoh masing-masing ("char_a", "char_b", "char_c", dst. secara eksplisit — jangan pernah menulis nama tokoh atau huruf besar di field "speaker"). JANGAN pula memasukkan kalimat narasi deskriptif orang ketiga murni ke "char_a" bila memakai narator terpisah!
   - Untuk "hook_tts.speaker": gunakan "narrator" untuk hook narasi/pencerita, atau "char_a" khusus bila hook benar-benar ucapan orang pertama sang tokoh utama.
   - Field "primary_speaker", "cast_ids[]", dan "dialogue_shots[].speaker" HANYA boleh memakai ID tokoh visual ("char_a".."char_f") — JANGAN pernah memasukkan "narrator" ke "primary_speaker", "cast_ids", atau "characters[]"!${deliveryStyle === 'education' ? `
   - ATURAN KHUSUS MODE PENDIDIKAN UNTUK NARATOR (WAJIB DIPATUHI):
     * "narrator" HANYA BOLEH digunakan DI DEPAN (pada "hook_tts" dan/atau adegan pembuka "scene_01_main") serta DI AKHIR (pada adegan "main_spine" PALING TERAKHIR sebagai penutup/kesimpulan)!
     * Pada SELURUH adegan inti tengah ("scene_02_main" sampai adegan sebelum terakhir, serta adegan cabang detour), DILARANG KERAS memakai speaker: "narrator"! Gunakan HANYA suara tokoh ("char_a" sebagai Pengajar/Host/Ahli dan "char_b".."char_f" sebagai Penanya/Murid/Rekan) untuk mengajar, membedah materi, dan memberi contoh nyata secara langsung.` : ''}` : `4. MODE TANPA NARATOR / FULL DIALOG & MONOLOG TOKOH (KRUSIAL):
   - USER MEMILIH TANPA NARATOR! DILARANG KERAS memakai speaker: "narrator" pada baris VO mana pun maupun pada "hook_tts.speaker"!
   - PEMBAGIAN PEMBICARA WAJIB ADIL & AKURAT (ANTI-MONOPOLI "char_a"):
     * JANGAN PERNAH menaruh semua baris percakapan ke "char_a"! Setiap giliran bicara milik lawan bicara / tokoh pendamping / murid / penanya WAJIB memakai ID slot tokoh tersebut ("char_b", "char_c", "char_d", ... sesuai "characters[]", HURUF KECIL PERSIS).
     * Seluruh alur cerita dan perpindahan situasi diceritakan secara alami lewat dialog bergantian antar tokoh ("char_a" ↔ "char_b" ↔ "char_c"...) — "char_a" hanya berbicara untuk kalimat milik "char_a" sendiri (atau monolog/pengamatan internal singkat jika tokoh utama sedang sendirian).
   - Untuk "hook_tts.speaker": WAJIB memakai ID tokoh visual yang benar-benar mengucapkan hook tersebut ("char_a".."char_f").
   - Field "primary_speaker", "cast_ids[]", dan "dialogue_shots[].speaker" hanya memakai ID tokoh visual ("char_a".."char_f").`}
   - SINKRONISASI SUARA = GAMBAR (WAJIB 1 PROMPT PER BARIS VO — ANTI MELENCENG DARI VO):
     * ATURAN KETAT BARIS-KE-GAMBAR:
       1) "image_prompt" utama (Shot 1) WAJIB menggambarkan HANYA momen pada baris VO ke-1 ("lines[0]")! DILARANG melompat ke isi/kejutan di "lines[1]" atau "lines[2]" pada "image_prompt" Shot 1 (kecuali adegan memang hanya 1 baris VO).
       2) Setiap benda konkret, lokasi spesifik, cuaca/waktu, aksi tokoh, dan ekspresi emosi yang disebut pada "lines[0]" WAJIB tampak jelas di "image_prompt" (jangan mengarang benda/aktivitas lain yang bertentangan dengan VO!).
       3) PERLUAS SHOOT AGAR HIDUP (WAJIB 2–4 SHOT PER ADEGAN): Isi "dialogue_shots" sebanyak minimal 2 hingga 4 shot berurutan (dan bila "lines.length >= 2", minimal TEPAT "lines.length" item dengan "line_index" berurutan 0, 1, 2... + sisipan shot cutaway/reaksi/ilustrasi konsep bila diperlukan!). Setiap item "dialogue_shots" WAJIB memiliki "shot_framing" bervariasi agar adegan terasa seperti film sungguhan: kombinasikan "over_the_shoulder", "foreground_frame" (bahu/kepala figuran blur di depan), "two_shot_candid", "wide_establishing" (ramai figuran lokal), "close_up" (reaksi ekspresi kaget/tawa/haru), "prop_insert" (close-up benda/tangan), serta "whiteboard_diagram" / "concept_illustration" saat membahas konsep!
       4) Pada "dialogue_shots[].speaker", isi ID tokoh visual ("char_a".."char_f") yang berbicara di baris itu (atau tokoh utama adegan bila baris tersebut bertipe "narrator").
       5) WAJIB HADIRKAN LAWAN BICARA DARI VO (SEMUA KARAKTER TER-GENERATE & SAPAAN): Cek setiap baris VO terhadap SELURUH tokoh yang di-generate di "characters[]" maupun segala sapaan/kata ganti orang kedua (kamu, kau, engkau, Anda, lo/lu, kalian, Pak/Bapak, Bu/Ibu, Mas, Mbak, Kak/Kakak, Bang/Abang, Dik/Dek/Adik, Nak, Om, Tante, Nenek/Kakek/Oma/Opa, Dok/Dokter, Bos, Bro, Sis, Cuy, Bestie, Sayang, atau panggilan nama/peran apa pun). Apabila pembicara berbicara langsung kepada lawan bicara atau menyebut tokoh lain, WAJIB masukkan ID lawan bicara tersebut ke "cast_ids[]" DAN gambarkan seluruh tokoh terlibat berinteraksi nyata (bukan pembicara sendirian!).
   - ILUSTRASI KONSEP / PEMBAHASAN PENGETAHUAN DI SEMUA MODE CERITA (PENDIDIKAN, CERITA, & OTOMATIS):
     * Setiap kali VO di adegan mana pun membahas konsep sains, mekanisme benda, fakta sejarah/medis/teknologi, atau pelajaran (misalnya: "gaya medan magnet", "domain magnet berbaris rapi", "listrik", "gravitasi", "reaksi kimia", "sel darah", "cara kerja mesin", "petir/awan hujan"), WAJIB hadirkan:
       (a) "whiteboard_diagram" atau adegan diskusi/demo nyata (tokoh menunjuk diagram garis/panah murni di papan tulis/buku sketsa atau memperagakan benda peraga fisik — TANPA huruf/kata/angka terbaca!), DAN
       (b) minimal 1 shot khusus "concept_illustration" (cutaway/ilustrasi visual murni yang membentuk gambar fenomena itu secara jelas & hidup, misal garis gaya medan magnet melengkung dari kutub ke kutub atau partikel/domain tersusun rapi, serasi dengan gaya visual proyek, ZERO text/letters!).${deliveryStyle === 'education' ? `
   - PORSI GAMBAR PENDIDIKAN 85%+ (KHUSUS MODE PENDIDIKAN):
     * Di Mode Pendidikan, MINIMAL 85% dari seluruh "image_prompt" dan "dialogue_shots[].caption" WAJIB berupa VISUAL PELAJARAN / KONSEP EDUKASI dalam Bahasa Inggris yang memperlihatkan langsung isi materi yang sedang dibahas VO (kombinasikan "whiteboard_diagram", "concept_illustration", dan kelas/eksperimen hidup dengan figuran lokal blur).
     * JANGAN pernah menggambar "narrator figure" di dalam gambar — untuk baris milik "narrator" di awal/akhir, tampilkan objek utama pelajaran, ilustrasi konsep, atau tokoh utama bersama visual materi edukasinya.
     * DILARANG KERAS memperbanyak gambar non-pendidikan generik tanpa visual materi pelajaran!` : ''}
5. ATURAN GAYA BAHASA VO (PENDIDIKAN SOPAN vs CERITA SANTAI SUPEL ASBUN):
   - ${voToneGuide}
   - Naskah akan DIBACAKAN DENGAN SUARA (TTS / Voice Over), BUKAN dibaca dalam hati! Pastikan tanda baca (koma, titik, elipsis "...") pas agar pengucapannya natural.
   - ${deliveryStyle === 'education'
     ? 'KHUSUS PENDIDIKAN: Jaga seluruh kalimat narator maupun pengajar tetap SOPAN, ramah, dan mendidik (sapaan hormat "kita/Anda/teman-teman/Bapak-Ibu", hindari slang/asbun/gue-lo), tanpa terdengar kaku seperti membaca surat resmi.'
     : deliveryStyle === 'story'
       ? 'KHUSUS CERITA: Buat bagian VO (narasi & dialog) terdengar SANGAT NATURAL seperti anak zaman sekarang mengobrol — santai, supel, luwes, spontan, dan sedikit asbun yang menghibur! Contoh bagus: "Eh bentar deh, seriusan ini bosnya nyamar jadi kurir? Jujur aja, baru juga liat ekspresinya udah kebaca bakal ada drama nih."'
       : 'MODE OTOMATIS: Pastikan konten edukatif memakai kata sopan & mendidik, sementara konten cerita/hiburan memakai VO santai, supel, dan asbun khas anak zaman sekarang!'}
6. PENGATURAN NADA SUARA OTOMATIS PER BARIS (EDGE_RATE, EDGE_PITCH, EDGE_VOLUME):
   - Untuk "hook_tts" dan SETIAP baris di "scenes[].lines[]", tentukan parameter prosodi sesuai karakter ("voice_style"), emosi kalimat, dan situasi adegan:
     * "edge_rate": bilangan bulat -25 s/d 35 (persentase kecepatan bicara: renungan/sedih -10 s/d -3, obrolan santai sehari-hari -2 s/d +8, antusias/panik/kaget +8 s/d +22).
     * "edge_pitch": bilangan bulat -20 s/d 20 (Hz: berat/serius -10 s/d -2, obrolan netral -1 s/d 2, ceria/kaget/tegang +3 s/d +12).
     * "edge_volume": bilangan bulat -20 s/d 20 (%: bisikan/pelan -14 s/d -4, normal -2 s/d 4, tegas/lantang +5 s/d +14).
     * "prosody_note": catatan singkat Bahasa Indonesia maks 8 kata menjelaskan alasan nada (misal: "santai agak cepat penuh seloroh", "pelan sopan penuh penekanan").
7. SOUND EFFECT ASLI PENDUKUNG CERITA ("sfx_id", "sfx_timing") — SELEKTIF & SESUAI NASKAH VO:
   - Pilih 1 "sfx_id" yang BENAR-BENAR COCOK dengan bunyi nyata di naskah VO / aksi adegan dari daftar resmi ini: ${sfxListText} (misal buka buku/surat → "paper_flip", ketuk pintu → "door_knock", HP/pesan → "phone_ring"/"notification_ping", cangkir/gelas → "glass_clink", hujan → "rain_soft", kafe ramai → "crowd_cafe", fakta mengejutkan/plot twist → "dramatic_hit", haru/lega → "chime_warm").
   - PENTING: Gunakan "none" pada adegan dialog tenang yang lebih nyaman fokus penuh pada VO (jangan paksakan SFX di setiap adegan, cukup sekitar 60%–75% adegan yang memang punya momen suara konkret agar alami seperti film!).
   - Isi "sfx_timing": "start" (awal adegan/ambience/transisi), "middle" (aksi di tengah kalimat VO), atau "end" (akhir pukulan emosi/penutup).
8. KONSISTENSI DNA KARAKTER, PAKAIAN LENGKAP & LOKASI (WAJIB KUNCI ATASAN + BAWAHAN + SEPATU/SANDAL + AKSESORIS):
   - Setiap tokoh di "characters[]" ("char_a" s/d "char_d", dan boleh tambah "char_e" s/d "char_f" jika cerita punya >4 tokoh utama/berbicara) punya "visual_bible" DAN "outfit_dna" berbahasa Inggris super spesifik tanpa kata "or"/"atau".
   - Field "outfit_dna" WAJIB mengunci LENGKAP 4 bagian pakaian tokoh dari atas sampai bawah:
     1) TOP (baju/atasan + warna + bahan/potongan),
     2) BOTTOM (celana/rok persis: misalnya "straight-cut charcoal chino trousers" atau "knee-length navy pleated denim skirt" — jangan pernah dibiarkan kosong!),
     3) FOOTWEAR (sepatu/sandal persis: misalnya "clean white canvas low-top sneakers" atau "brown leather flat sandals"),
     4) ACCESSORIES & EXACT LEFT/RIGHT BODY SIDE (WAJIB sebut sisi kiri/kanan tubuh secara eksplisit untuk SETIAP aksesoris asimetris: misal "silver wristwatch strictly on LEFT wrist, brown canvas crossbody bag strap worn over RIGHT shoulder resting at LEFT hip, small gold hair clip pinned on LEFT side above temple, thin rectangular eyeglasses, name badge on LEFT chest", atau tulis "minimalist with no extra bags, watches, or jewelry").
   - Field "visual_bible" cukup mendeskripsikan WAJAH, USIA, RAMBUT/HIJAB, BENTUK TUBUH, dan KACAMATA/TANDA WAJAH (JANGAN menuliskan pakaian berbeda di visual_bible — seluruh pakaian WAJIB terkunci tunggal di "outfit_dna"!).
   - ANTI-GANTI-BAJU DI TIAP ADEGAN (KRUSIAL): Di dalam "scenes[].image_prompt" dan "dialogue_shots[].caption", DILARANG mengarang atau mengganti warna/jenis baju tokoh (misalnya tiba-tiba menyebut jaket kuning di Scene 1 lalu kemeja hijau di Scene 2)! Fokuskan "image_prompt" & "caption" HANYA pada aksi, pose, interaksi, ekspresi, benda/prop, dan sudut kamera — pakaian akan diinjeksikan otomatis secara konsisten 100% dari "outfit_dna"!
   - LOCK POSISI KARAKTER DI FRAME (ATURAN 180 DERAJAT — ANTI TUKAR KIRI↔KANAN): Dalam setiap adegan multi-tokoh, tetapkan posisi tetap tiap tokoh dari sudut pandang penonton (misalnya CHAR_A selalu di sisi KIRI frame menghadap kanan, CHAR_B selalu di sisi KANAN frame menghadap kiri) dan PERTAHANKAN posisi KIRI/TENGAH/KANAN tersebut secara 100% KONSISTEN pada Shot 1 ("image_prompt"), semua "dialogue_shots[]" (Shot 2, 3, dst.), maupun adegan berurutan di lokasi yang sama — JANGAN pernah membalik CHAR_A menjadi di kanan dan CHAR_B menjadi di kiri antar shot!
   - Array "locations" (loc_1..loc_N) WAJIB memiliki "environment_dna" DAN "weather_dna" berbahasa Inggris super detail tanpa kata "or"/"atau", dan tiap adegan wajib mereferensikan "location_id" valid:
     * "environment_dna" WAJIB memetakan cetak biru ruangan/tempat SECARA MIKRO-SPASIAL & NATURAL SEPERTI DUNIA NYATA: (a) jenis bangunan & arsitektur, warna & material plafon, dinding, dan lantai; (b) JENDELA lengkap (letak pasti di dinding kiri/kanan/belakang, bentuk, kusen, tirai/jalusi); (c) LAMPU & PENERANGAN WAJAR DUNIA NYATA (lampu plafon/neon/bohlam biasa yang realistis, titik letak persisnya, serta arah cahaya natural — KHUSUS gaya Realistic DILARANG memakai klise AI seperti "hanging Edison bulbs casting amber pools of light", "floating dust motes", atau "dramatic golden god rays"!); (d) TATA LETAK PERABOT dengan koordinat jelas (kiri/tengah/kanan/belakang); (e) POSISI BENDA KECIL / PROPS utama secara konsisten.
     * ANTI-RUANGAN-BERUBAH & ANTI-LOMPAT-POSTUR (KRUSIAL): Semua adegan yang memakai "location_id" sama WAJIB mempertahankan arsitektur dinding, plafon, jenis lampu, perabot utama, DAN POSTUR DUDUK/BERDIRI yang SAMA PERSIS! Jika tokoh di Scene 1 duduk di kursi/sofa mengelilingi meja (seated in armchairs/chairs around the table), maka Scene 2, 3, dst. di lokasi itu WAJIB tetap duduk di kursi/sofa tersebut (DILARANG KERAS tiba-tiba memindah tokoh jadi duduk lesehan di karpet/lantai "sitting cross-legged on the rug/floor" atau mengubah dinding/lampu kecuali naskah VO secara eksplisit menceritakan mereka pindah tempat!). Sebaliknya, jika memang sejak awal lesehan, pertahankan lesehan secara konsisten di semua adegan lokasi itu.
     * "weather_dna" WAJIB mengunci CUACA & CAHAYA ALAMI secara realistis dan natural (misal "Soft diffused late afternoon daylight through the window, neutral natural indoor shadows, dry calm atmosphere" atau "Steady tropical rain outside with overcast slate-gray sky, raindrops streaking window glass, damp pavement") — hindari efek cahaya HDR oranye/emas berlebihan khas gambar AI.
   - GAYA PENULISAN "image_prompt" & "dialogue_shots[].caption" SINEMATOGRAFI HIDUP, EKSPRESIF & ANTI-HAMBAR:
     * Tulis dalam bahasa Inggris sinematografi alami yang hidup (sebut karakter dengan NAMA ASLINYA, misal "Tono", "Windi", "Pak Guru" — BUKAN kode mentah "char_a"/"char_b"/"loc_2"!). JANGAN PERNAH menyelipkan istilah gerak video seperti "slow zoom in", "pan left", atau "camera pans" ke dalam deskripsi gambar diam!
     * WAJIB VISUALISASIKAN KEJADIAN & FENOMENA DI NASKAH VO: Jika VO menyebut kejadian/fenomena nyata (misal petir/thunder/lightning -> WAJIB gambar kilatan petir terang bercabang di langit & cahaya kilatnya menerangi wajah/sekitar; angin kencang -> rambut/pakaian/hujan tertiup miring; buku jatuh/gelas tumpah -> benda benar-benar terjatuh/tumpah; notifikasi HP -> layar menyala terlihat), tampilkan fenomena itu secara NYATA & DRAMATIS di adegan — JANGAN hanya menggambarkan dua orang berdiri tenang!
     * WAJIB EKSPRESI WAJAH & BAHASA TUBUH SPESIFIK SESUAI EMOSI VO / TAG (<gasp>, <laugh>, <cheer>, <pff>, <breath>): DILARANG menulis deskripsi datar/kaku seperti "stands upright on the left... stands upright on the right... calm expression". Jelaskan mikro-ekspresi wajah (mata terbelalak, alis terangkat/berkerut, senyum lebar, cengiran usil, cemberut, kaget dengan mulut ternganga) dan reaksi tubuh nyata (bahu menegang/terlonjak kaget, mencondongkan badan, menutup mulut, merangkul/menenangkan teman, menunjuk kaget ke luar/langit)!
     * WAJIB TATAPAN CANDID OFF-CAMERA: Arahkan pandangan tokoh ke lawan bicara, fenomena yang terjadi (misal kilatan petir di langit), objek/prop, atau ke ruang di luar bingkai — DILARANG KERAS menulis "looking at camera", "smiling at camera", atau pose potret menghadap lensa!
     * VARIASIKAN TEKNIK KAMERA ANTAR SHOT SEPERTI FILM NYATA (JANGAN mengulang pose berdiri/duduk sejajar dua orang di setiap shot!):
       - Over-the-Shoulder (OTS): kamera dari balik bahu blur lawan bicara/guru di sisi foreground menuju ekspresi kuat tokoh yang sedang menanggapi di midground.
       - Foreground Frame-Through (Bokeh Depan): kamera membidik di sela bahu/kepala/meja figuran yang blur di tepi foreground menuju tokoh utama yang tajam di tengah.
       - Wide Establishing Hidup: tampilkan sudut lebar lokasi dengan fenomena cuaca/aksi nyata serta figuran lokal biasa yang out-of-focus di latar belakang.
       - Medium Candid & Prop Action: tokoh melakukan aksi konkret & ekspresif dengan benda nyata atau bereaksi langsung terhadap peristiwa di sekelilingnya.
     * Sesuaikan reaksi pendengar dengan situasi (jika pembicara kaget karena petir, pendengar juga sigap menenangkan/menoleh; jika bercanda, pendengar tersenyum/tertawa alami — BUKAN wajah datar/pasif terus-menerus!).
9. Hook TTS kuat dan SANGAT SINGKAT (±1,8 detik, maksimal 7 kata, satu kalimat pendek) dalam bahasa ${langMeta.name} dengan gaya bahasa lisan alami (tidak kaku) sesuai ${narrativeGuide}.
10. Penamaan image_file: "assets/images/01_main.png", "assets/images/02a_detour.png", dst. Audio_file: "assets/audio/l_01.mp3", dst.
11. Setiap adegan memiliki ${linesPerSceneGuide} dan badge singkat bahasa ${langMeta.name}.
12. CTA PENUTUP SESUAI ALUR & MODE (WAJIB ADA DI ADEGAN TERAKHIR & FIELD "story_cta"):
    - ${fullCtaDirection}${useExpressiveTags ? `
13. TAG EKSPRESI VOKAL & STYLE INSTRUCTION GEMINI SPEECH (AI STUDIO TTS):
    - User mengaktifkan mode Naskah Ekspresif untuk Gemini Speech! Sisipkan tag ekspresi vokal dalam tanda kurung sudut secara ALAMI dan SPARING (1-2 tag pada momen emosional yang pas di beberapa baris VO, jangan berlebihan di setiap kalimat):
      * <gasp> (saat fakta mengejutkan / kagum / plot twist)
      * <chuckle> (saat ada hal lucu, hangat, atau ironi ringan)
      * <cheer> (saat antusias, takjub, atau momen membanggakan)
      * <pff> atau <tsk> (saat heran, menyindir halus, atau menanggapi hal unik)
      * <laugh> atau <breath> (saat tertawa ringan atau menarik napas sebelum klimaks)
    - Selipkan juga jeda alami "..." dan kata seru lisan natural (${langCode === 'id' ? '"Wah", "Eh", "Hah?"' : 'natural spoken interjections in ' + langMeta.name}) di tempat yang pas.
    - Isi juga field "gemini_tts_style" dalam Bahasa Inggris yang presisi sesuai topik/genre cerita ini dengan pola persis berikut (sesuaikan genre & bahasanya):
      "Warm, relaxed and friendly, like chatting with a friend. Natural pace, a smile in the voice. Tone fits a \\"<genre/topik cerita ini>\\" faceless YouTube video. Talk to the listener like a person, not a lecture: vary pitch and pace, sound excited at discoveries, amused at funny parts, serious at sad parts. Keep the energy up with a smile in the voice. Never sigh or sound tired unless a tag asks for it. Lean into interjections like ... Pause briefly at \\"...\\". Speak in natural, conversational ${langMeta.name}. Perform the expression tags in angle brackets as sounds, never read them aloud."` : ''}${sequelBridgeRule}`;

      const topSequelPromptBanner = isContinuingSequelEp
        ? `=== PRIORITAS #1: MODE LANJUTAN SEKUEL EPISODE ${seriesCurrentEp} DARI ${seriesTotalEp} (WAJIB DISAMBUNG LANGSUNG DARI EPISODE ${prevEpisodeNum}) ===
${lockedNamePairs.length > 0 ? `NAMA TOKOH RESMI TERKUNCI (ABAIKAN nama lama dari draf awal jika berbeda!): ${lockedNamePairs.join(' | ')}\n` : ''}${prevEndingLocName && sequelTimeGap === 'same_day' ? `POSISI PEMBUKA WAJIB ("scene_01_main" & "hook_tts"): LANGSUNG lanjutkan kejadian detik/momen terakhir Episode ${prevEpisodeNum} di "${prevEndingLocName}"${prevEndingLocId ? ` [${prevEndingLocId}]` : ''}, dengan PAKAIAN LENGKAP & TEMPAT TERKUNCI yang sama!\n` : ''}${prevEpRecapStr ? `NASKAH NYATA AKHIR EPISODE ${prevEpisodeNum} (JANGAN MELENCENG DARI SINI):\n${prevEpRecapStr}\n` : ''}=================================================================\n\n`
        : '';

      const lockedCastPromptBanner =
        lockedNamePairs.length > 0 && !isContinuingSequelEp
          ? `=== KONTRAK WAJIB NAMA TOKOH TERKUNCI (DILARANG GANTI NAMA / TUKAR PEMBICARA) ===
Nama resmi yang WAJIB dipakai di seluruh judul, badge adegan, dialog, sapaan, dan narasi: ${lockedNamePairs.join(' | ')}
ATURAN KERAS: Jika ada nama lain di Ide Cerita yang menempati peran tokoh terkunci, pakai NAMA RESMI di atas (jangan biarkan speaker terkunci memperkenalkan diri dengan nama lain!). Jika butuh tokoh tambahan baru, masukkan ke [SLOT BEBAS] ("char_c" s/d "char_f") dan pastikan speaker barisnya memakai ID slot tersebut.
=================================================================================\n\n`
          : '';

      const prompt = `${strictLangBanner}${topSequelPromptBanner}${lockedCastPromptBanner}Ide Cerita: ${idea.trim()}
Tipe & Gaya Visual Pilihan User (WAJIB DIPAKAI): ${resolvedStyleAnchor}
Gaya Penceritaan / Sudut Pandang: ${narrativeMode} (${narrativeGuide})
Format Pembawaan (Cerita vs Pendidikan): ${deliveryStyle} — ${deliveryStyleGuide}
Mode Narator VO: ${useNarrator ? 'DENGAN NARATOR ("narrator" untuk narasi orang ketiga + "char_a".."char_f" untuk dialog tokoh)' : 'TANPA NARATOR (100% dialog & monolog langsung oleh "char_a".."char_f", JANGAN gunakan "narrator")'}
TARGET OUTPUT LANGUAGE (MANDATORY FOR ALL VO LINES, HOOK, BADGE, TITLE & CTA): ${langMeta.name} (${langMeta.code.toUpperCase()})${!isTargetId ? ' — DO NOT WRITE ANY VO LINE IN INDONESIAN!' : ''}
Watermark Channel: ${String(watermark).trim()}
JUMLAH ADEGAN JALUR UTAMA YANG DIMINTA: tepat sekitar ${clampedScenes} adegan "main_spine" (MINIMAL ${minMainScenes} adegan utama — JANGAN dipersingkat menjadi 3 adegan!)${includeDetour ? ' + 2 adegan cabang detour (scene_01_opt_a & scene_01_opt_b)' : ''}
Sertakan Cabang Interaktif Detour-and-Merge: ${includeDetour ? 'YA (scene_01_opt_a dan scene_01_opt_b yang merges_back_to scene_02_main)' : 'TIDAK'}
${cleanCustomChars && !isContinuingSequelEp ? `Permintaan Nama Tokoh Kustom dari User: ${cleanCustomChars}\n` : ''}${cleanCustomLocs && !isContinuingSequelEp ? `Permintaan Nama Tempat / Lokasi Kustom dari User: ${cleanCustomLocs}\n` : ''}Daftar Tokoh:
${charSummary}
Daftar Latar Belakang / Lokasi:
${locSummary}

Hasilkan struktur proyek JSON lengkap dengan ${clampedScenes} adegan jalur utama yang bertahap dalam bahasa ${langMeta.name} (${langMeta.code.toUpperCase()}), prosodi suara per kalimat, shot multi-pembicara untuk adegan dialog, serta pilihan sfx_id pendukung cerita.`;

      const response = await generateTextWithFallback({
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          maxOutputTokens: 32768,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              project_title: { type: Type.STRING },
              story_cta: { type: Type.STRING },
              gemini_tts_style: { type: Type.STRING },
              visual_style_anchor: { type: Type.STRING },
              hook_tts: {
                type: Type.OBJECT,
                properties: {
                  text: { type: Type.STRING },
                  speaker: { type: Type.STRING },
                  tts_notes: { type: Type.STRING },
                  edge_rate: { type: Type.INTEGER },
                  edge_pitch: { type: Type.INTEGER },
                  edge_volume: { type: Type.INTEGER },
                  prosody_note: { type: Type.STRING },
                },
                required: ['text', 'speaker', 'tts_notes', 'edge_rate', 'edge_pitch', 'edge_volume', 'prosody_note'],
              },
              characters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    role: { type: Type.STRING },
                    visual_bible: { type: Type.STRING },
                    outfit_dna: { type: Type.STRING },
                    voice_style: { type: Type.STRING },
                  },
                  required: ['id', 'name', 'role', 'visual_bible', 'outfit_dna', 'voice_style'],
                },
              },
              locations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    environment_dna: { type: Type.STRING },
                    weather_dna: { type: Type.STRING },
                  },
                  required: ['id', 'name', 'environment_dna', 'weather_dna'],
                },
              },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene_id: { type: Type.STRING },
                    track: { type: Type.STRING },
                    image_file: { type: Type.STRING },
                    image_prompt: { type: Type.STRING },
                    primary_speaker: { type: Type.STRING },
                    camera_motion: { type: Type.STRING },
                    badge: { type: Type.STRING },
                    bgm_mood: { type: Type.STRING },
                    sfx_id: { type: Type.STRING },
                    sfx_timing: { type: Type.STRING },
                    location_id: { type: Type.STRING },
                    cast_ids: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    dialogue_shots: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          speaker: { type: Type.STRING },
                          line_index: { type: Type.INTEGER },
                          caption: { type: Type.STRING },
                          camera_motion: { type: Type.STRING },
                          shot_framing: { type: Type.STRING },
                        },
                        required: ['speaker', 'line_index', 'caption', 'camera_motion'],
                      },
                    },
                    lines: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          line_id: { type: Type.STRING },
                          speaker: { type: Type.STRING },
                          text: { type: Type.STRING },
                          audio_file: { type: Type.STRING },
                          edge_rate: { type: Type.INTEGER },
                          edge_pitch: { type: Type.INTEGER },
                          edge_volume: { type: Type.INTEGER },
                          prosody_note: { type: Type.STRING },
                        },
                        required: ['line_id', 'speaker', 'text', 'audio_file', 'edge_rate', 'edge_pitch', 'edge_volume', 'prosody_note'],
                      },
                    },
                    interactive_choice: {
                      type: Type.OBJECT,
                      properties: {
                        enabled: { type: Type.BOOLEAN },
                        prompt_question: { type: Type.STRING },
                        options: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              option_id: { type: Type.STRING },
                              label: { type: Type.STRING },
                              detour_scene_id: { type: Type.STRING },
                              merges_back_to: { type: Type.STRING },
                            },
                            required: [
                              'option_id',
                              'label',
                              'detour_scene_id',
                              'merges_back_to',
                            ],
                          },
                        },
                      },
                      required: ['enabled', 'prompt_question', 'options'],
                    },
                  },
                  required: [
                    'scene_id',
                    'track',
                    'image_file',
                    'image_prompt',
                    'primary_speaker',
                    'camera_motion',
                    'badge',
                    'sfx_id',
                    'sfx_timing',
                    'location_id',
                    'cast_ids',
                    'dialogue_shots',
                    'lines',
                    'interactive_choice',
                  ],
                },
              },
            },
            required: [
              'project_title',
              'story_cta',
              'visual_style_anchor',
              'hook_tts',
              'characters',
              'locations',
              'scenes',
            ],
          },
        },
      });

      const rawText = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      if (!rawText) {
        throw new Error('Gemini tidak mengembalikan respons JSON.');
      }

      const generated = JSON.parse(rawText);
      if (!generated || typeof generated !== 'object') {
        throw new Error('Format JSON dari Gemini tidak valid.');
      }

      const validVisualChars = new Set<string>(ALL_SERVER_CHAR_SLOTS);
      const validSpeakers = useNarrator
        ? new Set<string>(['narrator', ...ALL_SERVER_CHAR_SLOTS])
        : new Set<string>(ALL_SERVER_CHAR_SLOTS);
      const validMotions = new Set([
        'slow_zoom_in',
        'slow_zoom_out',
        'pan_left',
        'pan_right',
        'static',
      ]);
      const defaultGeminiVoices: Record<
        ServerCharacterSlotId,
        'Charon' | 'Kore' | 'Fenrir' | 'Zephyr' | 'Puck' | 'Aoede'
      > = {
        char_a: 'Charon',
        char_b: 'Kore',
        char_c: 'Fenrir',
        char_d: 'Zephyr',
        char_e: 'Puck',
        char_f: 'Aoede',
        char_g: 'Charon',
        char_h: 'Kore',
      };

      const lockedInputCharMap = new Map<
        string,
        {
          name?: string;
          role?: string;
          visual_bible?: string;
          outfit_dna?: string;
          dna_locked?: boolean;
          outfit_locked?: boolean;
        }
      >();
      if (Array.isArray(characters)) {
        for (const c of characters) {
          if (c && typeof c === 'object' && 'id' in c && typeof c.id === 'string') {
            lockedInputCharMap.set(c.id, c as {
              name?: string;
              role?: string;
              visual_bible?: string;
              outfit_dna?: string;
              dna_locked?: boolean;
              outfit_locked?: boolean;
            });
          }
        }
      }

      const generatedCharRoster: Array<{ id?: string; name?: string }> = Array.isArray(generated.characters)
        ? generated.characters
            .filter((c: unknown): c is { id?: string; name?: string } => Boolean(c && typeof c === 'object'))
            .map((c: { id?: string; name?: string }) => ({
              id: typeof c.id === 'string' ? c.id.trim().toLowerCase() : '',
              name: typeof c.name === 'string' ? c.name.trim() : '',
            }))
        : [];
      for (const [lid, lval] of lockedInputCharMap.entries()) {
        if (!generatedCharRoster.some((g) => g.id === lid)) {
          generatedCharRoster.push({ id: lid, name: lval.name || '' });
        }
      }

      const extraReferencedSlots = new Set<string>();
      for (const c of generatedCharRoster) {
        const cid = resolveServerSpeakerToken(c.id, generatedCharRoster, { allowNarrator: false });
        if (cid && (c.name || '').length > 0) {
          extraReferencedSlots.add(cid);
        }
      }
      if (Array.isArray(generated.scenes)) {
        for (const sc of generated.scenes) {
          if (!sc || typeof sc !== 'object') continue;
          const prim = resolveServerSpeakerToken(sc.primary_speaker, generatedCharRoster, { allowNarrator: false });
          if (prim) extraReferencedSlots.add(prim);
          if (Array.isArray(sc.cast_ids)) {
            for (const cid of sc.cast_ids) {
              const resCid = resolveServerSpeakerToken(cid, generatedCharRoster, { allowNarrator: false });
              if (resCid) extraReferencedSlots.add(resCid);
            }
          }
          if (Array.isArray(sc.lines)) {
            for (const ln of sc.lines) {
              const resSp = resolveServerSpeakerToken(ln?.speaker, generatedCharRoster, { allowNarrator: false });
              if (resSp) extraReferencedSlots.add(resSp);
            }
          }
          if (Array.isArray(sc.dialogue_shots)) {
            for (const ds of sc.dialogue_shots) {
              const resDs = resolveServerSpeakerToken(ds?.speaker, generatedCharRoster, { allowNarrator: false });
              if (resDs) extraReferencedSlots.add(resDs);
            }
          }
        }
      }

      const activeCharSlotIds: ServerCharacterSlotId[] = ALL_SERVER_CHAR_SLOTS.filter(
        (id, idx) => idx < 4 || lockedInputCharMap.has(id) || extraReferencedSlots.has(id),
      );

      const langProfiles = SERVER_EDGE_DEFAULT_PROFILES[langCode] || SERVER_EDGE_DEFAULT_PROFILES.id;
      const normalizedCharacters = activeCharSlotIds.map(
        (id) => {
          const found = Array.isArray(generated.characters)
            ? generated.characters.find(
                (c: { id?: string } | null | undefined) => c && c.id === id,
              )
            : null;
          const lockedIn = lockedInputCharMap.get(id);
          const preserveLockedName = Boolean(
            lockedIn?.dna_locked && typeof lockedIn.name === 'string' && lockedIn.name.trim(),
          );
          const preserveLockedRole = Boolean(
            lockedIn?.dna_locked && typeof lockedIn.role === 'string' && lockedIn.role.trim(),
          );
          const preserveLockedOutfit = Boolean(
            lockedIn?.dna_locked &&
              lockedIn.outfit_locked !== false &&
              typeof lockedIn.outfit_dna === 'string' &&
              lockedIn.outfit_dna.trim(),
          );
          const lockedInputBible = (lockedIn?.visual_bible || '').trim();
          const lockedFaceOnly = lockedInputBible
            ? stripClothingFromCharacterDna(lockedInputBible)
            : '';
          const foundOutfitStr =
            typeof found?.outfit_dna === 'string' && found.outfit_dna.trim()
              ? found.outfit_dna.trim()
              : '';
          const resolvedOutfitDna = preserveLockedOutfit
            ? String(lockedIn?.outfit_dna).trim()
            : foundOutfitStr;
          const resolvedVisualBible = lockedIn?.dna_locked
            ? lockedFaceOnly ||
              lockedInputBible ||
              stripClothingFromCharacterDna(found?.visual_bible || '') ||
              'Consistent daily storytelling character with locked facial features'
            : resolvedOutfitDna
              ? stripClothingFromCharacterDna(found?.visual_bible || '') ||
                found?.visual_bible ||
                'Indonesian daily storytelling character with consistent facial features'
              : found?.visual_bible ||
                lockedInputBible ||
                'Indonesian daily storytelling character with consistent face and outfit';
          const edgeProf = langProfiles[id] || langProfiles.char_a;
          return {
            id,
            name: preserveLockedName
              ? String(lockedIn?.name).trim()
              : found?.name || `Tokoh ${id.slice(-1).toUpperCase()}`,
            role: preserveLockedRole
              ? String(lockedIn?.role).trim()
              : found?.role ||
                (id === 'char_a'
                  ? narrativeMode === 'pov'
                    ? 'Tokoh Utama POV ("Kamu")'
                    : 'Tokoh Utama Cerita (bukan Narator)'
                  : 'Tokoh Cerita'),
            visual_bible: resolvedVisualBible,
            outfit_dna: resolvedOutfitDna,
            dna_locked: Boolean(
              lockedIn?.dna_locked || (resolvedVisualBible && resolvedVisualBible.trim().length > 0),
            ),
            outfit_locked: lockedIn?.dna_locked ? lockedIn.outfit_locked !== false : true,
            voice_style: found?.voice_style || 'Natural dan ekspresif',
            gemini_voice: defaultGeminiVoices[id],
            edge_voice: edgeProf.voice,
            ...(edgeProf.pitch !== undefined ? { edge_pitch: edgeProf.pitch } : {}),
            ...(edgeProf.rate !== undefined ? { edge_rate: edgeProf.rate } : {}),
          };
        },
      );

      const lockedInputLocMap = new Map<
        string,
        {
          id: string;
          name: string;
          environment_dna: string;
          weather_dna: string;
          weather_locked: boolean;
        }
      >();
      if (Array.isArray(locations)) {
        for (const l of locations) {
          if (
            l &&
            typeof l === 'object' &&
            'dna_locked' in l &&
            l.dna_locked &&
            'id' in l &&
            typeof l.id === 'string' &&
            'environment_dna' in l &&
            typeof l.environment_dna === 'string' &&
            l.environment_dna.trim()
          ) {
            const rawWeather =
              'weather_dna' in l && typeof l.weather_dna === 'string'
                ? l.weather_dna.trim()
                : '';
            const rawWeatherLocked =
              'weather_locked' in l && typeof l.weather_locked === 'boolean'
                ? l.weather_locked
                : true;
            lockedInputLocMap.set(l.id, {
              id: l.id,
              name:
                'name' in l && typeof l.name === 'string' && l.name.trim()
                  ? l.name.trim()
                  : l.id,
              environment_dna: l.environment_dna.trim(),
              weather_dna: rawWeather,
              weather_locked: rawWeatherLocked,
            });
          }
        }
      }

      const normalizedLocations = (
        Array.isArray(generated.locations) ? generated.locations : []
      )
        .filter((l: unknown): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
        .map((l: Record<string, unknown>, idx: number) => {
          const locId = String(l.id || `loc_${idx + 1}`).trim();
          const lockedLoc = lockedInputLocMap.get(locId);
          const generatedWeather = String(l.weather_dna || '').trim();
          const preserveLockedWeather = Boolean(
            lockedLoc && lockedLoc.weather_locked && lockedLoc.weather_dna,
          );
          return {
            id: locId,
            name: lockedLoc
              ? lockedLoc.name
              : String(l.name || `Lokasi ${idx + 1}`).trim(),
            environment_dna: lockedLoc
              ? lockedLoc.environment_dna
              : String(l.environment_dna || '').trim(),
            weather_dna: preserveLockedWeather
              ? lockedLoc!.weather_dna
              : generatedWeather || lockedLoc?.weather_dna || '',
            dna_locked: true,
            weather_locked: lockedLoc ? lockedLoc.weather_locked : true,
          };
        })
        .filter((l: { environment_dna: string }) => l.environment_dna.length > 0);

      for (const [locId, lockedLoc] of lockedInputLocMap.entries()) {
        if (!normalizedLocations.some((l: { id: string }) => l.id === locId)) {
          normalizedLocations.push({
            id: lockedLoc.id,
            name: lockedLoc.name,
            environment_dna: lockedLoc.environment_dna,
            weather_dna: lockedLoc.weather_dna,
            dna_locked: true,
            weather_locked: lockedLoc.weather_locked,
          });
        }
      }

      const validLocationIds = new Set(
        normalizedLocations.map((l: { id: string }) => l.id),
      );
      const fallbackLocId =
        isContinuingSequelEp &&
        sequelTimeGap === 'same_day' &&
        prevEndingLocId &&
        validLocationIds.has(prevEndingLocId)
          ? prevEndingLocId
          : normalizedLocations[0]?.id || 'loc_1';

      let rawScenesList: Record<string, unknown>[] = Array.isArray(generated.scenes)
        ? generated.scenes.filter((s: unknown): s is Record<string, unknown> =>
            Boolean(s && typeof s === 'object'),
          )
        : [];

      // Auto-continue if Gemini compressed a long request (e.g. 20 scenes) into too few main_spine scenes
      for (let contPass = 0; contPass < 2; contPass++) {
        const currentMainScenes = rawScenesList.filter((s) => s.track !== 'detour');
        if (currentMainScenes.length >= minMainScenes) break;

        const neededCount = Math.min(12, clampedScenes - currentMainScenes.length);
        if (neededCount <= 0) break;
        onStage?.(
          `Melanjutkan adegan ${currentMainScenes.length + 1}–${Math.min(clampedScenes, currentMainScenes.length + neededCount)}...`,
          55 + contPass * 18,
        );

        const lastScenesPreview = currentMainScenes
          .slice(-3)
          .map((s, i) => {
            const idxNum = Math.max(1, currentMainScenes.length - 3 + i + 1);
            const linesTxt = Array.isArray(s.lines)
              ? s.lines
                  .map((l: unknown) =>
                    typeof l === 'object' && l && 'text' in l ? String((l as { text: unknown }).text) : '',
                  )
                  .filter(Boolean)
                  .join(' ')
              : '';
            return `Adegan ${idxNum} (${String(s.badge || '')}): ${linesTxt}`;
          })
          .join('\n');

        const educationContRule =
          deliveryStyle === 'education'
            ? ` KHUSUS MODE PENDIDIKAN: (a) Setiap image_prompt & dialogue_shots[].caption WAJIB 85%+ berfokus pada visual demonstrasi/mekanisme/perbandingan/ilustrasi topik pendidikan yang dibahas VO (tanpa teks terbaca & jangan gambar basa-basi non-pendidikan!), (b) DILARANG memakai "narrator" di adegan tengah — "narrator" hanya boleh muncul di adegan PALING TERAKHIR saja sebagai penutup (atau tetap pakai char_a..char_f).`
            : '';

        const isFinalContPass = currentMainScenes.length + neededCount >= clampedScenes;
        const contCtaNote = isFinalContPass
          ? ` Karena ini bagian PENUTUP cerita, WAJIB tutup adegan terakhir pada baris VO paling akhir dengan CTA yang sesuai alur: ${ctaScenarioGuide} ${ctaStyleRule}`
          : '';

        const contSequelRule = isContinuingSequelEp
          ? `\nKONTINUITAS SEKUEL (EPISODE ${seriesCurrentEp}/${seriesTotalEp}): Wajib pertahankan nama tokoh resmi (${normalizedCharacters.map((c: { id: string; name: string }) => `${c.id}="${c.name}"`).join(', ')}) — DILARANG pakai nama lama!${sequelTimeGap === 'same_day' ? ` Pertahankan pakaian lengkap, detail ruangan/jendela/lampu/benda kecil & cuaca terkunci dari Episode ${prevEpisodeNum} di semua prompt gambar.` : ''}`
          : '';

        const contPrompt = `${strictLangBanner}${topSequelPromptBanner}${lockedCastPromptBanner}Lanjutkan cerita "${String(generated.project_title || 'Story')}" dari Ide Cerita: ${idea.trim()}
TARGET OUTPUT LANGUAGE FOR ALL VO LINES & BADGES: ${langMeta.name} (${langMeta.code.toUpperCase()})${!isTargetId ? ' — WRITE EVERY VO LINE AND BADGE STRICTLY IN ' + langMeta.name.toUpperCase() + ' WITH NATURAL ACCURATE VERBS (ZERO INDONESIAN)!' : ''}
Saat ini baru ada ${currentMainScenes.length} adegan jalur utama, sedangkan target yang diminta adalah ${clampedScenes} adegan jalur utama ("main_spine").
Daftar Tokoh & Pakaian Baku (WAJIB pakai nama resmi & ID speaker yang 100% sesuai — DILARANG membuat tokoh menyebut dirinya dengan nama lain!):
${normalizedCharacters.map((c: { id: string; name: string; role: string; outfit_dna?: string }) => `- ${c.id}: ${c.name} (${c.role})${c.outfit_dna ? ` | Outfit Baku: ${c.outfit_dna}` : ''}`).join('\n')}
Daftar Lokasi & Cuaca Terkunci:
${normalizedLocations.map((l: { id: string; name: string; environment_dna?: string; weather_dna?: string }) => `- ${l.id}: ${l.name}${l.environment_dna ? ` (${l.environment_dna.slice(0, 240)})` : ''}${l.weather_dna ? ` | Weather: ${l.weather_dna}` : ''}`).join('\n')}
Ringkasan adegan terakhir:
${lastScenesPreview}
${contSequelRule}

Tugasmu sekarang:
Buat TEPAT ${neededCount} adegan jalur utama LANJUTAN (semuanya track = "main_spine", interactive_choice.enabled = false) yang melanjutkan alur secara logis setelah adegan terakhir di atas DALAM BAHASA ${langMeta.name} (${langMeta.code.toUpperCase()}), dengan ${linesPerSceneGuide}, ${voToneGuide}, gaya visual "${resolvedStyleAnchor}", serta prosodi, dialogue_shots (PERLUAS menjadi 2–4 shot hidup per adegan bila perlu dengan variasi "shot_framing": over_the_shoulder, foreground_frame, close_up, wide_establishing, prop_insert, whiteboard_diagram, concept_illustration; WAJIB 1+ shot per baris VO dengan line_index: 0, 1, ... dan bila ada pembahasan konsep/sains/pengetahuan di mode apa pun WAJIB sisipkan 1 shot "concept_illustration" khusus konsep itu di samping shot penjelasannya; "image_prompt" HANYA untuk Shot 1 pada lines[0], setiap caption WAJIB memuat benda, lokasi, aksi & emosi persis sesuai lines[line_index]), dan sfx_id. Pastikan SEMUA image_prompt dan dialogue_shots[].caption memakai sudut pandang candid alami (3/4 angle, side profile, menatap lawan bicara/benda/kejadian atau off-frame — DILARANG menatap lensa kamera, sekalipun tokoh utama ikut merangkap narator!). DILARANG menumpuk semua baris dialog ke "char_a" — distribusikan "lines[].speaker" secara akurat ke tokoh yang benar-benar berbicara ("char_a", "char_b", "char_c", ..., "char_f" huruf kecil persis). ${useNarrator ? (deliveryStyle === 'education' ? 'KHUSUS MODE PENDIDIKAN: adegan tengah WAJIB memakai "char_a".."char_f" (Pengajar/Host & Penanya) — JANGAN pakai "narrator" di adegan tengah, kecuali maksimal di adegan penutup paling akhir!' : 'WAJIB pisahkan speaker: gunakan "narrator" untuk narasi orang ketiga/deskripsi suasana, dan gunakan "char_a".."char_f" HANYA untuk dialog yang benar-benar diucapkan tokoh (primary_speaker & cast_ids hanya char_a..char_f).') : 'MODE TANPA NARATOR: JANGAN gunakan "narrator" sama sekali! Gunakan HANYA speaker "char_a".."char_f" yang bergantian sesuai tokoh yang bicara (jangan semua char_a!).'}${educationContRule}${contCtaNote}`;

        try {
          const contResponse = await generateTextWithFallback({
            contents: contPrompt,
            config: {
              systemInstruction: `${strictLangBanner}Kamu adalah penulis skenario kelanjutan dalam bahasa ${langMeta.name} (${langMeta.code.toUpperCase()}). ${voToneGuide} Gunakan visual style "${resolvedStyleAnchor}". Jangan ulangi adegan yang sudah ada—langsung lanjutkan dengan ${neededCount} adegan baru ("main_spine") dengan SELURUH dialog & narasi 100% berbahasa ${langMeta.name}. KONSISTENSI VISUAL WAJIB: (1) JANGAN mengarang atau mengganti warna/jenis baju tokoh di dalam image_prompt atau dialogue_shots[].caption — pakaian sudah dikunci oleh outfit_dna, cukup tulis aksi, pose, prop, dan sudut kamera; (2) pertahankan arsitektur, perabot, dan pencahayaan yang sama persis untuk setiap location_id yang sama; (3) pastikan prompt gambar candid & sinematik dengan tatapan off-camera (DILARANG menulis tokoh menatap/tersenyum ke lensa kamera); (4) kapan pun ada penjelasan konsep/sains/fakta di mode cerita apa pun, sisipkan shot "concept_illustration" khusus membentuk visual konsep tersebut tanpa teks; (5) ANTI-MONOPOLI char_a: dalam adegan percakapan, baris lawan bicara WAJIB memakai "char_b".."char_f" (huruf kecil persis), JANGAN menumpuk semua baris VO di "char_a". ${useNarrator ? (deliveryStyle === 'education' ? 'MODE PENDIDIKAN: adegan isi tengah pakai char_a..char_f (tanpa narrator); narrator hanya boleh di penutup paling akhir jika perlu. Porsi visual wajib 85%+ gambar konsep/demonstrasi pendidikan.' : 'Pisahkan speaker "narrator" (narasi pencerita) dari "char_a".."char_f" (dialog tokoh).') : 'MODE TANPA NARATOR: DILARANG menggunakan "narrator"; seluruh kalimat wajib memakai "char_a".."char_f" sesuai siapa yang benar-benar bicara.'}${contSequelRule}`,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              maxOutputTokens: 32768,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  scenes: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        badge: { type: Type.STRING },
                        image_prompt: { type: Type.STRING },
                        primary_speaker: { type: Type.STRING },
                        camera_motion: { type: Type.STRING },
                        bgm_mood: { type: Type.STRING },
                        sfx_id: { type: Type.STRING },
                        sfx_timing: { type: Type.STRING },
                        location_id: { type: Type.STRING },
                        cast_ids: { type: Type.ARRAY, items: { type: Type.STRING } },
                        dialogue_shots: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              speaker: { type: Type.STRING },
                              line_index: { type: Type.INTEGER },
                              caption: { type: Type.STRING },
                              camera_motion: { type: Type.STRING },
                              shot_framing: { type: Type.STRING },
                            },
                            required: ['speaker', 'line_index', 'caption', 'camera_motion'],
                          },
                        },
                        lines: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            properties: {
                              speaker: { type: Type.STRING },
                              text: { type: Type.STRING },
                              edge_rate: { type: Type.INTEGER },
                              edge_pitch: { type: Type.INTEGER },
                              edge_volume: { type: Type.INTEGER },
                              prosody_note: { type: Type.STRING },
                            },
                            required: ['speaker', 'text', 'edge_rate', 'edge_pitch', 'edge_volume', 'prosody_note'],
                          },
                        },
                      },
                      required: [
                        'badge',
                        'image_prompt',
                        'primary_speaker',
                        'camera_motion',
                        'sfx_id',
                        'sfx_timing',
                        'location_id',
                        'cast_ids',
                        'dialogue_shots',
                        'lines',
                      ],
                    },
                  },
                },
                required: ['scenes'],
              },
            },
          });
          const contRaw = (contResponse.text ?? '')
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
          const contParsed = contRaw ? JSON.parse(contRaw) : null;
          if (contParsed && Array.isArray(contParsed.scenes) && contParsed.scenes.length > 0) {
            const addedMains = contParsed.scenes
              .filter((s: unknown): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
              .map((s: Record<string, unknown>) => ({ ...s, track: 'main_spine' }));
            rawScenesList = [...rawScenesList, ...addedMains];
          } else {
            break;
          }
        } catch {
          break;
        }
      }

      // Order scenes cleanly: scene_01_main -> detours (if enabled) -> scene_02_main .. scene_NN_main
      const mainRawList = rawScenesList.filter((s) => s.track !== 'detour');
      const detourRawList = includeDetour
        ? rawScenesList.filter((s) => s.track === 'detour').slice(0, 2)
        : [];

      const orderedRawEntries: Array<{
        raw: Record<string, unknown>;
        canonicalId: string;
        canonicalTrack: 'main_spine' | 'detour';
        canonicalImageFile: string;
        mainIndex?: number;
      }> = [];

      mainRawList.forEach((rawMain, mIdx) => {
        const num = String(mIdx + 1).padStart(2, '0');
        orderedRawEntries.push({
          raw: rawMain,
          canonicalId: `scene_${num}_main`,
          canonicalTrack: 'main_spine',
          canonicalImageFile: `assets/images/${num}_main.png`,
          mainIndex: mIdx,
        });
        if (mIdx === 0 && detourRawList.length > 0) {
          detourRawList.forEach((rawDetour, dIdx) => {
            const letter = dIdx === 0 ? 'opt_a' : 'opt_b';
            orderedRawEntries.push({
              raw: rawDetour,
              canonicalId: `scene_01_${letter}`,
              canonicalTrack: 'detour',
              canonicalImageFile: `assets/images/01_${letter}.png`,
            });
          });
        }
      });

      const normalizedScenes = orderedRawEntries.map((entry, idx) => {
        const s = entry.raw;
        const track = entry.canonicalTrack;
        const sceneIdSafe = entry.canonicalId;
        const motion = validMotions.has(String(s.camera_motion))
          ? String(s.camera_motion)
          : 'slow_zoom_in';
        const rawLines = Array.isArray(s.lines) ? s.lines : [];
        const resolvedPrimaryChar = resolveServerSpeakerToken(s.primary_speaker, normalizedCharacters, {
          allowNarrator: false,
        });
        const fallbackCharacterSpeaker: ServerCharacterSlotId =
          resolvedPrimaryChar && resolvedPrimaryChar !== 'narrator'
            ? resolvedPrimaryChar
            : 'char_a';
        const isEducationMiddleScene =
          deliveryStyle === 'education' &&
          (track === 'detour' ||
            (track === 'main_spine' &&
              mainRawList.length >= 3 &&
              typeof entry.mainIndex === 'number' &&
              entry.mainIndex > 0 &&
              entry.mainIndex < mainRawList.length - 1));
        const defaultLineSpeaker =
          useNarrator && !isEducationMiddleScene ? 'narrator' : fallbackCharacterSpeaker;
        const lines = rawLines
          .filter((l: unknown): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
          .map((l: Record<string, unknown>, lIdx: number) => {
            const lineId = `l_${sceneIdSafe.replace('scene_', '')}_${lIdx + 1}`;
            const eRate = clampInt(l.edge_rate, -35, 45, 0);
            const ePitch = clampInt(l.edge_pitch, -25, 25, 0);
            const eVol = clampInt(l.edge_volume, -25, 25, 0);
            let resolvedSpeaker =
              resolveServerSpeakerToken(l.speaker, normalizedCharacters, {
                allowNarrator: useNarrator,
              }) || defaultLineSpeaker;
            let cleanedLineText = String(l.text || '');
            // Check inline speaker prefix like "Tono: ..." or "[char_b] ..." if speaker collapsed or differs
            const inlinePrefixMatch = cleanedLineText.match(/^\s*(?:\[([^\]]{2,32})\]|([A-Za-zÀ-ÿ0-9_ ]{2,24})\s*:)\s+(.+)$/s);
            if (inlinePrefixMatch) {
              const prefixToken = inlinePrefixMatch[1] || inlinePrefixMatch[2] || '';
              const prefixSpeaker = resolveServerSpeakerToken(prefixToken, normalizedCharacters, {
                allowNarrator: useNarrator,
              });
              if (prefixSpeaker) {
                resolvedSpeaker = prefixSpeaker;
                cleanedLineText = inlinePrefixMatch[3].trim();
              }
            }
            // In education mode, keep narrator strictly at the opening (scene 1) & closing (last main scene)
            if (isEducationMiddleScene && resolvedSpeaker === 'narrator') {
              resolvedSpeaker = fallbackCharacterSpeaker;
            }
            return {
              line_id: lineId,
              speaker: resolvedSpeaker,
              text: cleanedLineText,
              audio_file: `assets/audio/${lineId}.mp3`,
              ...(eRate !== 0 ? { edge_rate: eRate } : {}),
              ...(ePitch !== 0 ? { edge_pitch: ePitch } : {}),
              ...(eVol !== 0 ? { edge_volume: eVol } : {}),
              ...(typeof l.prosody_note === 'string' && l.prosody_note.trim()
                ? { prosody_note: l.prosody_note.trim() }
                : {}),
            };
          });

        const rawChoice = (s.interactive_choice && typeof s.interactive_choice === 'object'
          ? s.interactive_choice
          : {}) as Record<string, unknown>;
        const rawCastIds = Array.isArray(s.cast_ids)
          ? Array.from(
              new Set(
                s.cast_ids
                  .map((id) =>
                    resolveServerSpeakerToken(id, normalizedCharacters, { allowNarrator: false }),
                  )
                  .filter((id): id is ServerCharacterSlotId => Boolean(id)),
              ),
            )
          : [];
        const fallbackVisualLines = lines
          .map((l) => l.speaker)
          .filter((sp) => validVisualChars.has(sp));
        const fallbackCastIds = Array.from(
          new Set(fallbackVisualLines.length > 0 ? fallbackVisualLines : ['char_a']),
        );
        const rawLocId = String(s.location_id || '').trim();
        const locationId = validLocationIds.has(rawLocId)
          ? rawLocId
          : fallbackLocId;

        const firstVisualSpeaker = fallbackVisualLines[0] || 'char_a';
        const scenePrimarySpeaker = resolvedPrimaryChar || firstVisualSpeaker;

        // Map dialogue_shots into Shot 1 + extra_images so every VO line in multi-line scenes has its own visual prompt
        const rawDialogueShots = Array.isArray(s.dialogue_shots)
          ? s.dialogue_shots.filter((ds: unknown): ds is Record<string, unknown> =>
              Boolean(ds && typeof ds === 'object' && typeof (ds as { caption?: unknown }).caption === 'string'),
            )
          : [];

        const validShotFramings = new Set([
          'over_the_shoulder',
          'foreground_frame',
          'medium',
          'two_shot_candid',
          'wide_establishing',
          'low_angle',
          'high_angle',
          'tracking_follow',
          'dutch_angle',
          'back_shot',
          'extreme_close_up',
          'close_up',
          'prop_insert',
          'whiteboard_diagram',
          'concept_illustration',
        ]);
        const normalizeFraming = (rawFraming: unknown): string | undefined => {
          const val = String(rawFraming || '').trim().toLowerCase();
          return validShotFramings.has(val) ? val : undefined;
        };

        let finalPrimarySpeaker = scenePrimarySpeaker;
        let finalPrimaryFraming: string | undefined = undefined;
        let finalImagePrompt = String(s.image_prompt || '');
        const extraImages: Array<{
          id: string;
          image_file: string;
          caption: string;
          camera_motion: string;
          speaker?: string;
          line_id?: string;
          shot_framing?: string;
        }> = [];
        const coveredLineIndices = new Set<number>([0]);

        if (rawDialogueShots.length >= 1) {
          const maxLineIdx = Math.max(0, lines.length - 1);
          const firstDs =
            rawDialogueShots.find(
              (ds) =>
                typeof ds.line_index === 'number' &&
                clampInt(ds.line_index, 0, maxLineIdx, 0) === 0,
            ) || rawDialogueShots[0];
          const firstDsSpeaker = resolveServerSpeakerToken(firstDs.speaker, normalizedCharacters, {
            allowNarrator: false,
          });
          if (firstDsSpeaker) {
            finalPrimarySpeaker = firstDsSpeaker;
          }
          finalPrimaryFraming = normalizeFraming(firstDs.shot_framing);
          const firstCap = String(firstDs.caption || '').trim();
          if (firstCap && (!finalImagePrompt || (lines.length >= 2 && firstCap.length > 25 && finalImagePrompt.length < 25))) {
            finalImagePrompt = firstCap;
          }
          // If Gemini assigned distinct speakers in dialogue_shots while lines[] collapsed to 1 speaker, sync shot speakers -> lines[]
          const allLinesSameSingleSpeaker =
            lines.length >= 2 && new Set(lines.map((ln) => ln.speaker)).size === 1;
          if (allLinesSameSingleSpeaker) {
            const shotSpeakersByLineIdx = new Map<number, ServerCharacterSlotId>();
            for (const ds of rawDialogueShots) {
              const li =
                typeof ds.line_index === 'number' && Number.isFinite(ds.line_index)
                  ? clampInt(ds.line_index, 0, maxLineIdx, -1)
                  : -1;
              const dsSp = resolveServerSpeakerToken(ds.speaker, normalizedCharacters, {
                allowNarrator: false,
              });
              if (li >= 0 && dsSp && dsSp !== 'narrator' && !shotSpeakersByLineIdx.has(li)) {
                shotSpeakersByLineIdx.set(li, dsSp);
              }
            }
            if (new Set(shotSpeakersByLineIdx.values()).size >= 2) {
              for (const [li, sp] of shotSpeakersByLineIdx.entries()) {
                if (lines[li]) {
                  lines[li].speaker = sp;
                }
              }
            }
          }
          for (let dIdx = 0; dIdx < rawDialogueShots.length; dIdx++) {
            const ds = rawDialogueShots[dIdx];
            if (ds === firstDs) continue;
            const cap = String(ds.caption || '').trim();
            if (!cap) continue;
            const fallbackLineIdx = Math.min(maxLineIdx, extraImages.length + 1);
            const rawLineIdx =
              typeof ds.line_index === 'number' && Number.isFinite(ds.line_index)
                ? clampInt(ds.line_index, 0, maxLineIdx, fallbackLineIdx)
                : fallbackLineIdx;
            const dsFraming = normalizeFraming(ds.shot_framing);
            const isExtraCutaway =
              Boolean(dsFraming) ||
              lines.length === 1 ||
              extraImages.length < 3;
            if ((rawLineIdx === 0 || coveredLineIndices.has(rawLineIdx)) && !isExtraCutaway) {
              continue;
            }
            if (extraImages.length >= 4) continue;
            coveredLineIndices.add(rawLineIdx);
            const lineSpeaker = lines[rawLineIdx]?.speaker;
            const resolvedDsSpeaker = resolveServerSpeakerToken(ds.speaker, normalizedCharacters, {
              allowNarrator: false,
            });
            const dsSpeaker =
              resolvedDsSpeaker ||
              (lineSpeaker && validVisualChars.has(lineSpeaker)
                ? lineSpeaker
                : finalPrimarySpeaker);
            const dsMotion = validMotions.has(String(ds.camera_motion))
              ? String(ds.camera_motion)
              : validMotions.has(motion)
                ? motion
                : 'slow_zoom_in';
            const shotNum = extraImages.length + 2;
            extraImages.push({
              id: `${sceneIdSafe}_shot_${shotNum}`,
              image_file: `assets/images/${sceneIdSafe}_shot_${shotNum}.png`,
              caption: cap,
              camera_motion: dsMotion,
              speaker: dsSpeaker,
              ...(lines[rawLineIdx]?.line_id ? { line_id: lines[rawLineIdx].line_id } : {}),
              ...(dsFraming ? { shot_framing: dsFraming } : {}),
            });
          }
        }

        // Safeguard: if scene has >= 2 VO lines, ensure each subsequent VO line (1..N-1) has a dedicated shot prompt
        if (lines.length >= 2) {
          const fallbackMotions = ['slow_zoom_out', 'pan_right', 'pan_left', 'slow_zoom_in'];
          for (let lIdx = 1; lIdx < lines.length; lIdx++) {
            if (coveredLineIndices.has(lIdx)) continue;
            const ln = lines[lIdx];
            const dsSpeaker = validVisualChars.has(ln.speaker) ? ln.speaker : finalPrimarySpeaker;
            const charObj = normalizedCharacters.find((c: { id: string }) => c.id === dsSpeaker);
            const charLabel = charObj ? `${dsSpeaker.toUpperCase()} (${charObj.name})` : dsSpeaker.toUpperCase();
            const shotNum = extraImages.length + 2;
            const cleanLineSnippet = String(ln.text || '')
              .replace(/<[^>]+>/g, ' ')
              .replace(/\s+/g, ' ')
              .trim()
              .slice(0, 110);
            extraImages.push({
              id: `${sceneIdSafe}_shot_${shotNum}`,
              image_file: `assets/images/${sceneIdSafe}_shot_${shotNum}.png`,
              caption: `Expressive candid reaction shot focused on ${charLabel} responding with vivid emotion and natural body language to the moment${cleanLineSnippet ? ` ("${cleanLineSnippet}")` : ''}, visibly showing any storm/environmental event or prop interaction in the same locked location.`,
              camera_motion: fallbackMotions[(lIdx - 1) % fallbackMotions.length],
              speaker: dsSpeaker,
              line_id: ln.line_id,
            });
          }
        }

        finalImagePrompt = sanitizeActionPromptServer(finalImagePrompt);
        for (const ex of extraImages) {
          ex.caption = sanitizeActionPromptServer(ex.caption);
        }

        const isDetourHost =
          includeDetour &&
          sceneIdSafe === 'scene_01_main' &&
          detourRawList.length >= 2 &&
          mainRawList.length >= 2;

        const normalizedOptions =
          isDetourHost && Array.isArray(rawChoice.options) && rawChoice.options.length > 0
            ? rawChoice.options
                .filter((o: unknown): o is Record<string, unknown> => Boolean(o && typeof o === 'object'))
                .slice(0, 2)
                .map((o: Record<string, unknown>, oIdx: number) => ({
                  option_id: String(o.option_id || `opt_${oIdx + 1}`),
                  label: String(o.label || `Pilihan ${oIdx + 1}`),
                  detour_scene_id: oIdx === 0 ? 'scene_01_opt_a' : 'scene_01_opt_b',
                  merges_back_to: 'scene_02_main',
                }))
            : isDetourHost
              ? [
                  {
                    option_id: 'opt_1',
                    label: 'Pilihan A',
                    detour_scene_id: 'scene_01_opt_a',
                    merges_back_to: 'scene_02_main',
                  },
                  {
                    option_id: 'opt_2',
                    label: 'Pilihan B',
                    detour_scene_id: 'scene_01_opt_b',
                    merges_back_to: 'scene_02_main',
                  },
                ]
              : [];

        return {
          scene_id: sceneIdSafe,
          track,
          image_file: entry.canonicalImageFile,
          image_prompt: finalImagePrompt,
          primary_speaker: finalPrimarySpeaker,
          ...(finalPrimaryFraming ? { shot_framing: finalPrimaryFraming } : {}),
          ...(extraImages.length > 0 ? { extra_images: extraImages } : {}),
          camera_motion: motion,
          badge: String(s.badge || `Adegan ${idx + 1}`),
          bgm_mood: String(s.bgm_mood || 'Musik latar cerita lembut'),
          ...(() => {
            const normSfx = normalizeSfxId(s.sfx_id);
            if (normSfx === 'none') return {};
            return {
              sfx_id: normSfx,
              sfx_timing: normalizeSfxTiming(s.sfx_timing),
              sfx_volume: SFX_DEFAULT_VOLUME_MAP[normSfx] ?? 0.34,
            };
          })(),
          cast_ids: rawCastIds.length > 0 ? rawCastIds : fallbackCastIds,
          location_id: locationId,
          lines,
          interactive_choice: {
            enabled: isDetourHost && normalizedOptions.length > 0,
            prompt_question: isDetourHost
              ? String(rawChoice.prompt_question || 'Apa keputusan selanjutnya?')
              : '',
            options: normalizedOptions,
          },
        };
      });

      onStage?.('Menyusun DNA karakter, lokasi & prosodi suara...', 92);

      const finalPayload = {
        project_title: String(generated.project_title || (isTargetId ? 'Cerita Video Baru' : 'New Story Video')),
        ...(typeof generated.story_cta === 'string' && generated.story_cta.trim()
          ? { story_cta: generated.story_cta.trim() }
          : {}),
        channel_watermark: String(watermark).trim() || 'youtube.com/@adiyogald',
        visual_style_anchor: resolvedStyleAnchor,
        narrative_mode: narrativeMode,
        delivery_style: deliveryStyle,
        include_narrator: useNarrator,
        elevenlabs_model_id:
          langCode === 'en' ? 'eleven_multilingual_v2' : 'eleven_flash_v2_5',
        auto_inject_locked_dna: true,
        auto_inject_locked_location: true,
        hook_tts: {
          text: String(generated.hook_tts?.text || ''),
          speaker:
            resolveServerSpeakerToken(generated.hook_tts?.speaker, normalizedCharacters, {
              allowNarrator: useNarrator,
            }) || (useNarrator ? 'narrator' : 'char_a'),
          tts_notes: String(
            generated.hook_tts?.tts_notes ||
              (isTargetId
                ? 'jeda singkat setelah kalimat pertama, intonasi lisan natural memancing rasa penasaran'
                : 'Brief pause after the opening beat, natural engaging spoken intonation'),
          ),
          edge_rate: clampInt(generated.hook_tts?.edge_rate, -35, 45, -2),
          edge_pitch: clampInt(generated.hook_tts?.edge_pitch, -25, 25, 0),
          edge_volume: clampInt(generated.hook_tts?.edge_volume, -25, 25, 2),
          ...(typeof generated.hook_tts?.prosody_note === 'string' && generated.hook_tts.prosody_note.trim()
            ? { prosody_note: generated.hook_tts.prosody_note.trim() }
            : {}),
        },
        voices: {
          narrator: 'onwK4e9ZLuTAKqWW03F9',
          char_a: 'JBFqnCBsd6RMkjVDRZzb',
          char_b: 'EXAVITQu4vr4xnSDxMaL',
          char_c: 'nPczCjzI2devNBz1zQrb',
          char_d: 'pFZP5JQG7iQjIQuC4Bku',
          char_e: 'TX3LPaxmHKxFdv7VOQHJ',
          char_f: 'Xb7hH8MSUJpSbSDYk0k2',
          char_g: 'cjVigY5qzO86Huf0OWal',
          char_h: 'cgSgspJ2msm6clMCkdW9',
        },
        narrator_voice: {
          name: isTargetId ? 'Narator (Pencerita)' : 'Narrator',
          voice_style: 'Warm, conversational, natural storyteller narration',
          gemini_voice: 'Charon' as const,
          voice_locked: false,
          voice_stability: 0.65,
          voice_similarity: 0.85,
          voice_speed: 0.88,
          voice_seed: 1001,
          edge_voice: langProfiles.narrator.voice,
          edge_rate: langProfiles.narrator.rate ?? -2,
          edge_pitch: langProfiles.narrator.pitch ?? -1,
          edge_volume: 0,
        },
        language: langCode,
        vo_provider:
          preferredVoProvider === 'gemini_tts'
            ? ('gemini_tts' as const)
            : preferredVoProvider === 'elevenlabs'
              ? ('elevenlabs' as const)
              : ('edge_tts' as const),
        gemini_tts_model: 'gemini-3.8-flash-tts' as const,
        gemini_expressive_tags: useExpressiveTags,
        gemini_tts_style:
          typeof generated.gemini_tts_style === 'string' &&
          generated.gemini_tts_style.trim().length > 20
            ? generated.gemini_tts_style.trim()
            : buildDefaultGeminiStyleInstructionServer(
                langMeta,
                String(generated.project_title || idea).trim(),
                deliveryStyle,
              ),
        voice_speed: 0.92,
        voice_style_exaggeration: 0.15,
        edge_tts_rate: -2,
        edge_tts_pitch: 0,
        edge_tts_volume: 0,
        characters: normalizedCharacters,
        locations: normalizedLocations,
        scenes: normalizedScenes,
        telegram: {
          bot_token_env: 'TELEGRAM_BOT_TOKEN',
          chat_id_env: 'TELEGRAM_CHAT_ID',
        },
      };

      // Safety net 0: If Gemini collapsed ALL or nearly all character VO lines onto a single character (typically char_a)
      // in a multi-character project, automatically run a lightweight speaker-turn rebalance pass before returning.
      const nonNarratorLines = finalPayload.scenes.flatMap((sc) =>
        sc.lines.filter((ln) => ln.speaker !== 'narrator' && ln.text.trim().length > 0),
      );
      const distinctLineChars = new Set(nonNarratorLines.map((ln) => ln.speaker));
      const namedCharactersCount = normalizedCharacters.filter(
        (c) => c.name.trim() && !isGenericCharacterPlaceholderServer(c.name),
      ).length;
      const multiCastScenesCount = finalPayload.scenes.filter(
        (sc) => Array.isArray(sc.cast_ids) && new Set(sc.cast_ids).size >= 2,
      ).length;
      const multiLineCharScenesCount = finalPayload.scenes.filter(
        (sc) => sc.lines.filter((ln) => ln.speaker !== 'narrator').length >= 2,
      ).length;
      if (
        nonNarratorLines.length >= 3 &&
        distinctLineChars.size <= 1 &&
        (namedCharactersCount >= 2 || multiCastScenesCount >= 1) &&
        multiLineCharScenesCount >= 1
      ) {
        try {
          onStage?.('Menyeimbangkan pembagian pembicara dialog antar tokoh...', 94);
          const charRosterDesc = normalizedCharacters
            .filter((c) => c.name.trim())
            .map((c) => `- ${c.id}: ${c.name} (${c.role})`)
            .join('\n');
          const compactScenesForSpeakerFix = finalPayload.scenes.map((sc) => ({
            scene_id: sc.scene_id,
            badge: sc.badge,
            cast_ids: sc.cast_ids,
            visual_context: String(sc.image_prompt || '').slice(0, 220),
            lines: sc.lines.map((ln) => ({
              line_id: ln.line_id,
              current_speaker: ln.speaker,
              text: ln.text,
            })),
          }));
          const rebalanceRes = await generateTextWithFallback({
            contents: `You are a dialogue continuity supervisor. Previously, ALL VO lines in this multi-character story collapsed onto a single speaker ("${Array.from(distinctLineChars)[0] || 'char_a'}").
Fix the "speaker" of each line so every spoken line belongs to the character who ACTUALLY says it!

CHARACTERS:
${charRosterDesc}
${useNarrator ? '- narrator: Third-person storyteller outside the scene (ONLY for pure descriptive narration, never spoken dialogue)' : '(NO NARRATOR MODE: NEVER use "narrator" — only char_a..char_f)'}

RULES:
1. In two-person or multi-person scenes, alternate speakers naturally according to who initiates and who replies (e.g., if Line 1 says "Come on..." and Line 2 replies "Honestly...", they MUST be different speakers: e.g. char_a and char_b!).
2. Keep first-person narration/inner thoughts on the protagonist (usually char_a) ONLY when that character is genuinely narrating or speaking, and assign every reply/question/comment by other characters to char_b..char_f.
3. Return EVERY line_id with exact lowercase speaker ("char_a".."char_f"${useNarrator ? ' or "narrator"' : ''}).

SCENES:
${JSON.stringify(compactScenesForSpeakerFix)}`,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              maxOutputTokens: 8192,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  lines: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        line_id: { type: Type.STRING },
                        speaker: { type: Type.STRING },
                      },
                      required: ['line_id', 'speaker'],
                    },
                  },
                },
                required: ['lines'],
              },
            },
          });
          const rebRaw = (rebalanceRes.text ?? '')
            .trim()
            .replace(/^```(?:json)?\s*/i, '')
            .replace(/\s*```$/i, '')
            .trim();
          const rebParsed = JSON.parse(rebRaw || '{}');
          if (Array.isArray(rebParsed?.lines)) {
            const fixedMap = new Map<string, 'narrator' | ServerCharacterSlotId>();
            for (const item of rebParsed.lines) {
              const lid = String(item?.line_id || '').trim();
              const sp = resolveServerSpeakerToken(item?.speaker, normalizedCharacters, {
                allowNarrator: useNarrator,
              });
              if (lid && sp) {
                fixedMap.set(lid, sp);
              }
            }
            const fixedVisualCount = new Set(
              Array.from(fixedMap.values()).filter((sp) => sp !== 'narrator'),
            ).size;
            if (fixedVisualCount >= 2) {
              finalPayload.scenes = finalPayload.scenes.map((sc) => {
                const updatedLines = sc.lines.map((ln) => {
                  const nextSp = fixedMap.get(ln.line_id);
                  return nextSp ? { ...ln, speaker: nextSp } : ln;
                });
                const lineSpById = new Map(updatedLines.map((ln) => [ln.line_id, ln.speaker]));
                const updatedExtras = Array.isArray(sc.extra_images)
                  ? sc.extra_images.map((ex) => {
                      if (!ex.line_id) return ex;
                      const mappedSp = lineSpById.get(ex.line_id);
                      return mappedSp && mappedSp !== 'narrator'
                        ? { ...ex, speaker: mappedSp }
                        : ex;
                    })
                  : sc.extra_images;
                const firstVisual = updatedLines.find((ln) => ln.speaker !== 'narrator')?.speaker;
                return {
                  ...sc,
                  ...(firstVisual ? { primary_speaker: firstVisual } : {}),
                  lines: updatedLines,
                  ...(updatedExtras ? { extra_images: updatedExtras } : {}),
                };
              });
            }
          }
        } catch (rebErr) {
          console.warn('[story-gen] Speaker rebalance guard skipped:', rebErr);
        }
      }

      // Safety net: if a non-Indonesian target language still leaked Indonesian VO text, auto-localize cleanly with natural native verbs
      const allVoSamples: string[] = [
        finalPayload.hook_tts.text,
        ...finalPayload.scenes.flatMap((s: { lines: Array<{ text: string }> }) =>
          s.lines.map((l) => l.text),
        ),
      ].filter(Boolean);
      if (detectIndonesianBleedInVoLines(langCode, allVoSamples)) {
        try {
          onStage?.(`Menyelaraskan bahasa naskah & VO ke ${langMeta.name}...`, 96);
          const localized = await localizeProjectScriptWithGemini(finalPayload, langCode);
          if (localized.project_title) {
            finalPayload.project_title = localized.project_title;
          }
          if (localized.story_cta) {
            finalPayload.story_cta = localized.story_cta;
          }
          if (localized.hook_tts?.text) {
            finalPayload.hook_tts = {
              ...finalPayload.hook_tts,
              text: localized.hook_tts.text,
              tts_notes: localized.hook_tts.tts_notes || finalPayload.hook_tts.tts_notes,
              edge_rate: clampInt(localized.hook_tts.edge_rate, -35, 45, finalPayload.hook_tts.edge_rate),
              edge_pitch: clampInt(localized.hook_tts.edge_pitch, -25, 25, finalPayload.hook_tts.edge_pitch),
              edge_volume: clampInt(localized.hook_tts.edge_volume, -25, 25, finalPayload.hook_tts.edge_volume),
              ...(localized.hook_tts.prosody_note ? { prosody_note: localized.hook_tts.prosody_note } : {}),
            };
          }
          const locSceneMap = new Map(
            (localized.scenes || []).map((s: { scene_id: string }) => [s.scene_id, s]),
          );
          finalPayload.scenes = finalPayload.scenes.map((sc: any) => {
            const locSc: any = locSceneMap.get(sc.scene_id);
            if (!locSc) return sc;
            const locLineMap = new Map(
              (Array.isArray(locSc.lines) ? locSc.lines : []).map((l: { line_id: string }) => [l.line_id, l]),
            );
            const locOptMap = new Map(
              (Array.isArray(locSc.interactive_choice?.options)
                ? locSc.interactive_choice.options
                : []
              ).map((o: { option_id: string; label: string }) => [o.option_id, o.label]),
            );
            return {
              ...sc,
              badge: locSc.badge || sc.badge,
              lines: sc.lines.map((line: any) => {
                const ll: any = locLineMap.get(line.line_id);
                return ll?.text
                  ? {
                      ...line,
                      text: ll.text,
                      edge_rate: clampInt(ll.edge_rate, -35, 45, line.edge_rate),
                      edge_pitch: clampInt(ll.edge_pitch, -25, 25, line.edge_pitch),
                      edge_volume: clampInt(ll.edge_volume, -25, 25, line.edge_volume),
                      ...(ll.prosody_note ? { prosody_note: ll.prosody_note } : {}),
                    }
                  : line;
              }),
              ...(sc.interactive_choice?.enabled && locSc.interactive_choice
                ? {
                    interactive_choice: {
                      ...sc.interactive_choice,
                      prompt_question:
                        locSc.interactive_choice.prompt_question ||
                        sc.interactive_choice.prompt_question,
                      options: sc.interactive_choice.options.map((o: any) => ({
                        ...o,
                        label: locOptMap.get(o.option_id) || o.label,
                      })),
                    },
                  }
                : {}),
            };
          });
        } catch (localizeErr) {
          console.warn('[story-gen] Auto-localization safety net skipped:', localizeErr);
        }
      }

      // Safety net 2: If Gemini invented a different name on a locked character slot (e.g. generated "Rian" on locked char_b "kori"),
      // automatically reconcile every occurrence of the stray generated name across title, badges, VO lines, hook, choices, and prompts!
      const officialCharNamesLower = new Set(
        normalizedCharacters
          .map((c: { name: string }) => String(c.name || '').trim().toLowerCase())
          .filter(Boolean),
      );
      const lockedDriftReplacements: Array<{ from: string; to: string }> = [];
      for (const id of activeCharSlotIds) {
        const lockedIn = lockedInputCharMap.get(id);
        const lockedName =
          lockedIn?.dna_locked && typeof lockedIn.name === 'string'
            ? lockedIn.name.trim()
            : '';
        if (!lockedName || isGenericCharacterPlaceholderServer(lockedName)) continue;
        const found = Array.isArray(generated.characters)
          ? generated.characters.find(
              (c: { id?: string; name?: string } | null | undefined) => c && c.id === id,
            )
          : null;
        const generatedName = typeof found?.name === 'string' ? found.name.trim() : '';
        if (
          generatedName &&
          !isGenericCharacterPlaceholderServer(generatedName) &&
          generatedName.toLowerCase() !== lockedName.toLowerCase() &&
          !officialCharNamesLower.has(generatedName.toLowerCase())
        ) {
          lockedDriftReplacements.push({ from: generatedName, to: lockedName });
        }
      }
      if (lockedDriftReplacements.length > 0) {
        const applyNameFixes = (rawText: string): string => {
          let out = rawText;
          for (const pair of lockedDriftReplacements) {
            out = replaceCharacterNameInTextServer(out, pair.from, pair.to);
          }
          return out;
        };
        finalPayload.project_title = applyNameFixes(finalPayload.project_title);
        if (typeof finalPayload.story_cta === 'string') {
          finalPayload.story_cta = applyNameFixes(finalPayload.story_cta);
        }
        finalPayload.hook_tts = {
          ...finalPayload.hook_tts,
          text: applyNameFixes(finalPayload.hook_tts.text),
        };
        finalPayload.scenes = finalPayload.scenes.map((sc: any) => ({
          ...sc,
          badge: applyNameFixes(sc.badge),
          image_prompt: applyNameFixes(sc.image_prompt),
          ...(Array.isArray(sc.extra_images)
            ? {
                extra_images: sc.extra_images.map((ex: any) => ({
                  ...ex,
                  caption: typeof ex.caption === 'string' ? applyNameFixes(ex.caption) : ex.caption,
                })),
              }
            : {}),
          lines: sc.lines.map((ln: any) => ({
            ...ln,
            text: applyNameFixes(ln.text),
          })),
          ...(sc.interactive_choice?.enabled
            ? {
                interactive_choice: {
                  ...sc.interactive_choice,
                  prompt_question: applyNameFixes(sc.interactive_choice.prompt_question || ''),
                  options: (sc.interactive_choice.options || []).map((opt: any) => ({
                    ...opt,
                    label: applyNameFixes(opt.label || ''),
                  })),
                },
              }
            : {}),
        }));
      }

      return finalPayload;
  };

  interface StoryGenJobRecord {
    jobId: string;
    status: 'queued' | 'running' | 'completed' | 'failed';
    percent: number;
    stageLabel: string;
    createdAt: number;
    result?: Record<string, unknown>;
    error?: string;
    statusCode?: number;
  }
  const storyGenJobs = new Map<string, StoryGenJobRecord>();

  const pruneStoryGenJobs = () => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [id, job] of storyGenJobs.entries()) {
      if (job.createdAt < cutoff) storyGenJobs.delete(id);
    }
  };

  app.post('/api/gemini/generate-story/start', (req: Request, res: Response) => {
    pruneStoryGenJobs();
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (typeof body.idea !== 'string' || body.idea.trim().length < 10) {
      res.status(400).json({ error: 'Mohon masukkan ide cerita minimal 10 karakter.' });
      return;
    }

    const jobId = `story_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const job: StoryGenJobRecord = {
      jobId,
      status: 'running',
      percent: 8,
      stageLabel: 'Menyusun naskah & adegan cerita dengan Gemini...',
      createdAt: Date.now(),
    };
    storyGenJobs.set(jobId, job);

    void (async () => {
      try {
        const result = await executeStoryGeneration(body, (stageLabel, percent) => {
          job.stageLabel = stageLabel;
          if (typeof percent === 'number') job.percent = percent;
        });
        job.status = 'completed';
        job.percent = 100;
        job.stageLabel = 'Naskah cerita selesai dibuat.';
        job.result = result;
      } catch (err) {
        job.status = 'failed';
        job.percent = 100;
        if (err instanceof StoryGenValidationError) {
          job.statusCode = 400;
          job.error = err.message;
        } else {
          job.statusCode = isRetryableGeminiError(err) ? 429 : 500;
          job.error = formatGeminiError(err, 'Gagal membuat struktur cerita via Gemini.');
        }
      }
    })();

    res.json({
      jobId,
      status: job.status,
      percent: job.percent,
      stageLabel: job.stageLabel,
    });
  });

  app.get('/api/gemini/generate-story/status/:jobId', (req: Request, res: Response) => {
    const job = storyGenJobs.get(String(req.params.jobId || ''));
    if (!job) {
      res.status(404).json({ error: 'Sesi pembuatan cerita tidak ditemukan atau kedaluwarsa. Silakan klik Generate ulang.' });
      return;
    }
    res.json({
      jobId: job.jobId,
      status: job.status,
      percent: job.percent,
      stageLabel: job.stageLabel,
      ...(job.status === 'completed' ? { result: job.result } : {}),
      ...(job.status === 'failed'
        ? { error: job.error, statusCode: job.statusCode }
        : {}),
    });
  });

  app.post('/api/gemini/generate-story', async (req: Request, res: Response) => {
    try {
      const payload = await executeStoryGeneration((req.body ?? {}) as Record<string, unknown>);
      res.json(payload);
    } catch (err) {
      if (err instanceof StoryGenValidationError) {
        res.status(400).json({ error: err.message });
        return;
      }
      const message = formatGeminiError(
        err,
        'Gagal membuat struktur cerita via Gemini.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  async function localizeProjectScriptWithGemini(
    project: Record<string, any>,
    targetLanguage: unknown,
  ) {
    const langCode = resolveStoryLanguage(targetLanguage);
    const langMeta = STORY_LANGUAGE_CONFIG[langCode];
    const narrativeMode = resolveNarrativeMode(project.narrative_mode);
    const narrativeGuide = buildNarrativeDirectionGuide(langMeta, narrativeMode);

    const payloadToTranslate = {
      project_title: String(project.project_title || ''),
      story_summary: String(
        project.story_summary_localized || project.story_idea || project.project_title || '',
      ),
      story_cta: String(project.story_cta || ''),
      hook_tts: {
        text: String(project.hook_tts?.text || ''),
        tts_notes: String(project.hook_tts?.tts_notes || ''),
      },
      characters: (Array.isArray(project.characters) ? project.characters : []).map(
        (c: { id: string; name: string; role: string; voice_style: string }) => ({
          id: c.id,
          name: c.name,
          role: c.role,
          voice_style: c.voice_style,
        }),
      ),
      scenes: (Array.isArray(project.scenes) ? project.scenes : []).map(
        (s: {
          scene_id: string;
          badge: string;
          lines: Array<{ line_id: string; speaker?: string; text: string }>;
          interactive_choice?: {
            enabled?: boolean;
            prompt_question?: string;
            options?: Array<{ option_id: string; label: string }>;
          };
        }) => ({
          scene_id: s.scene_id,
          badge: s.badge || '',
          lines: (Array.isArray(s.lines) ? s.lines : []).map((l) => ({
            line_id: l.line_id,
            speaker: l.speaker || 'char_a',
            text: l.text || '',
          })),
          ...(s.interactive_choice?.enabled
            ? {
                interactive_choice: {
                  prompt_question: s.interactive_choice.prompt_question || '',
                  options: (s.interactive_choice.options || []).map((o) => ({
                    option_id: o.option_id,
                    label: o.label,
                  })),
                },
              }
            : {}),
        }),
      ),
    };

    const projectDeliveryStyle =
      project.delivery_style === 'story' || project.delivery_style === 'education'
        ? project.delivery_style
        : 'auto';
    const voToneGuide = buildVoLanguageToneGuide(langMeta, projectDeliveryStyle);

    const response = await generateTextWithFallback({
      contents: `You are a native ${langMeta.name} voice-over script adapter and localization director.
Adapt and localize 100% of the storytelling script below into natural, spoken ${langMeta.name} (${langMeta.code.toUpperCase()}).

MANDATORY RULES:
1. PRESERVE ALL IDs EXACTLY: Keep every "characters[].id", "scenes[].scene_id", "lines[].line_id", and "options[].option_id" identical. Do NOT drop, merge, or add any items. Keep character proper names consistent across every scene.
2. NATURAL VERBS, TENSES & NATIVE GRAMMAR (CRITICAL):
   - Use completely accurate verb tenses, verb conjugations, subject-verb agreement, natural phrasal verbs, and idiomatic spoken expressions in ${langMeta.name}.
   - NEVER do stiff word-for-word literal translations! Rewrite each VO line so it sounds 100% like a real native ${langMeta.name} speaker performing the scene naturally out loud for TTS voice-over (with natural contractions, pauses via commas/ellipses, and clean punctuation).
   - Keep line length roughly similar to the source so video pacing stays tight.
3. ZERO SOURCE-LANGUAGE LEAKAGE: Every single word in "project_title", "story_summary" (a crisp 1–2 sentence synopsis for YouTube/Instagram/Telegram descriptions), "story_cta", "hook_tts.text", "scenes[].badge", ALL "scenes[].lines[].text", and "interactive_choice" MUST be in ${langMeta.name} (${langMeta.code.toUpperCase()}). Leave ZERO untranslated sentences from the original language.
4. PRESERVE VOCAL EXPRESSION TAGS: If any source line contains Gemini Speech angle-bracket expression tags like <gasp>, <chuckle>, <cheer>, <pff>, <tsk>, <laugh>, or <breath>, KEEP those exact English angle-bracket tags at the matching emotional beat in the translated line (never translate the tag word inside <...>).
5. NARRATIVE & TONE: Follow this project's perspective (${narrativeGuide}; ${project.include_narrator === false ? 'No separate narrator — all lines spoken by characters' : 'Narrator + character dialogue'}) and voice tone: ${voToneGuide}
6. PROSODY TUNING: For "hook_tts" and each item in "lines[]", provide accurate spoken prosody ("edge_rate" -25..35, "edge_pitch" -20..20, "edge_volume" -20..20, "prosody_note") matching the emotion and delivery in ${langMeta.name}.
7. Return valid JSON matching the exact schema.

Source script JSON:
${JSON.stringify(payloadToTranslate)}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
        maxOutputTokens: 32768,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            project_title: { type: Type.STRING },
            story_summary: { type: Type.STRING },
            story_cta: { type: Type.STRING },
            hook_tts: {
              type: Type.OBJECT,
              properties: {
                text: { type: Type.STRING },
                tts_notes: { type: Type.STRING },
                edge_rate: { type: Type.INTEGER },
                edge_pitch: { type: Type.INTEGER },
                edge_volume: { type: Type.INTEGER },
                prosody_note: { type: Type.STRING },
              },
              required: ['text', 'tts_notes', 'edge_rate', 'edge_pitch', 'edge_volume', 'prosody_note'],
            },
            characters: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  name: { type: Type.STRING },
                  role: { type: Type.STRING },
                  voice_style: { type: Type.STRING },
                },
                required: ['id', 'name', 'role', 'voice_style'],
              },
            },
            scenes: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  scene_id: { type: Type.STRING },
                  badge: { type: Type.STRING },
                  lines: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        line_id: { type: Type.STRING },
                        text: { type: Type.STRING },
                        edge_rate: { type: Type.INTEGER },
                        edge_pitch: { type: Type.INTEGER },
                        edge_volume: { type: Type.INTEGER },
                        prosody_note: { type: Type.STRING },
                      },
                      required: ['line_id', 'text', 'edge_rate', 'edge_pitch', 'edge_volume', 'prosody_note'],
                    },
                  },
                  interactive_choice: {
                    type: Type.OBJECT,
                    properties: {
                      prompt_question: { type: Type.STRING },
                      options: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            option_id: { type: Type.STRING },
                            label: { type: Type.STRING },
                          },
                          required: ['option_id', 'label'],
                        },
                      },
                    },
                  },
                },
                required: ['scene_id', 'badge', 'lines'],
              },
            },
          },
          required: ['project_title', 'story_summary', 'story_cta', 'hook_tts', 'characters', 'scenes'],
        },
      },
    });

    const raw = (response.text ?? '')
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const parsed = JSON.parse(raw || '{}');
    if (!parsed?.project_title || !Array.isArray(parsed?.scenes)) {
      throw new Error('Gemini tidak mengembalikan hasil terjemahan yang valid.');
    }
    return parsed;
  }

  // 3b. Gemini API: Translate / localize an existing project script into ID/EN/RU/AR/DE (keeps DNA & images 100% intact)
  app.post('/api/gemini/translate-project', async (req: Request, res: Response) => {
    try {
      const { project, targetLanguage } = req.body ?? {};
      if (!project || !Array.isArray(project.scenes)) {
        res.status(400).json({ error: 'Data proyek tidak lengkap untuk diterjemahkan.' });
        return;
      }

      const parsed = await localizeProjectScriptWithGemini(project, targetLanguage);
      res.json(parsed);
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal menerjemahkan naskah proyek via Gemini.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 3c. Gemini API: Generate native-language social captions (Telegram, Instagram/Facebook, YouTube) & 3 hashtags strictly matching video language
  app.post('/api/gemini/generate-social-captions', async (req: Request, res: Response) => {
    try {
      const { project, routineHashtags = '', aspectRatio = '16:9' } = req.body ?? {};
      if (!project || typeof project !== 'object') {
        res.status(400).json({ error: 'Data proyek tidak valid.' });
        return;
      }

      const langCode = resolveStoryLanguage(project.language);
      const langMeta = STORY_LANGUAGE_CONFIG[langCode];
      const deliveryStyle =
        project.delivery_style === 'story' || project.delivery_style === 'education'
          ? project.delivery_style
          : 'auto';
      const isShorts = aspectRatio === '9:16' || project.aspect_ratio === '9:16';

      const scenesSnippet = (Array.isArray(project.scenes) ? project.scenes : [])
        .slice(0, 6)
        .map(
          (s: { badge?: string; lines?: Array<{ text?: string }> }, i: number) =>
            `${i + 1}. ${String(s.badge || '')}: ${(s.lines || []).map((l) => l.text || '').join(' ').slice(0, 140)}`,
        )
        .join('\n');

      const seriesInfo = project.active_series
        ? `Series: "${project.active_series.series_title}" Episode ${project.active_series.current_episode}/${project.active_series.total_episodes}`
        : 'Standalone video (single episode)';

      const response = await generateTextWithFallback({
        contents: `You are a bilingual social media copywriter specializing in viral ${langMeta.name} (${langMeta.code.toUpperCase()}) content for Telegram, Instagram/Facebook Reels, and YouTube${isShorts ? ' Shorts' : ''}.

Write platform-native captions, CTA, YouTube title/description, and 3 hashtags STRICTLY 100% in ${langMeta.name} (${langMeta.code.toUpperCase()})!
CRITICAL RULE: Even if some reference notes below are in Indonesian or English, EVERY SINGLE WORD of your output (telegram_caption, meta_caption, youtube_title, youtube_description, cta, and hashtags) MUST be written naturally in ${langMeta.name} (${langMeta.code.toUpperCase()}) — ZERO Indonesian or wrong-language words unless ${langMeta.code === 'id'}!

Project Context:
- Target Language: ${langMeta.name} (${langMeta.code.toUpperCase()})
- Title: ${String(project.project_title || '')}
- Summary / Idea: ${String(project.story_summary_localized || project.story_idea || '')}
- Delivery Style: ${deliveryStyle === 'education' ? 'Educational / polite informative tone' : 'Engaging conversational storytelling tone'}
- ${seriesInfo}
- Channel Watermark: ${String(project.channel_watermark || '')}
- Hook: ${String(project.hook_tts?.text || '')}
- Existing CTA reference: ${String(project.story_cta || '')}
- Optional user routine hashtags to weave in if compatible with ${langMeta.name}: ${String(routineHashtags || '')}
- Key scenes:
${scenesSnippet}

Requirements:
1. "cta": 1–2 punchy sentences inviting comments/shares in natural ${langMeta.name} (${deliveryStyle === 'education' ? 'warm polite educational invite' : 'casual intriguing discussion question'}).
2. "hashtags": Array of EXACTLY 3 concise hashtags without spaces (starting with "#", e.g. #MagneticField #ScienceExplained #LearnPhysics, or using ${langMeta.name} script/words fitting the story + routine). Do NOT output #CeritaPendek or #ShortsIndonesia when target language is not Indonesian!
3. "telegram_caption": Crisp Telegram share caption in ${langMeta.name} including the title, short teaser, CTA, and the 3 hashtags.
4. "meta_caption": Engaging Instagram Reels / Facebook caption in ${langMeta.name} (hook line + short context + CTA + the 3 hashtags).
5. "youtube_title": Catchy clickable YouTube title in ${langMeta.name} (<= 92 chars).
6. "youtube_description": Well-structured YouTube description in ${langMeta.name} (2–3 sentences summary + CTA + channel + the 3 hashtags${isShorts ? ' + #Shorts' : ''}).

Return JSON matching the exact schema.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              telegram_caption: { type: Type.STRING },
              meta_caption: { type: Type.STRING },
              youtube_title: { type: Type.STRING },
              youtube_description: { type: Type.STRING },
              cta: { type: Type.STRING },
              hashtags: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: [
              'telegram_caption',
              'meta_caption',
              'youtube_title',
              'youtube_description',
              'cta',
              'hashtags',
            ],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      if (!parsed?.meta_caption || !parsed?.youtube_title) {
        throw new Error('Gemini tidak mengembalikan caption sosial yang lengkap.');
      }
      res.json(parsed);
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal membuat caption & hashtag sesuai bahasa video.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 4. Gemini API: Generate 3 Hook TTS variations
  app.post('/api/gemini/refine-hook', async (req: Request, res: Response) => {
    try {
      const { projectTitle, currentHook, scenesSummary, language, narrativeMode: rawNarrativeMode, deliveryStyle: rawDeliveryStyle = 'auto', includeNarrator: rawIncludeNarrator = true } = req.body ?? {};
      const useNarrator = rawIncludeNarrator !== false;
      const langCode = resolveStoryLanguage(language);
      const langMeta = STORY_LANGUAGE_CONFIG[langCode];
      const narrativeMode = resolveNarrativeMode(rawNarrativeMode);
      const narrativeGuide = buildNarrativeDirectionGuide(langMeta, narrativeMode);
      const deliveryStyle =
        rawDeliveryStyle === 'story' || rawDeliveryStyle === 'education'
          ? rawDeliveryStyle
          : 'auto';
      const voToneGuide = buildVoLanguageToneGuide(langMeta, deliveryStyle);

      const response = await generateTextWithFallback({
        contents: `${buildStrictTargetLanguageLock(langMeta)}Judul Video: ${String(projectTitle || '')}
Hook saat ini: ${String(currentHook || '')}
Ringkasan adegan: ${String(scenesSummary || '')}
Bahasa Target WAJIB: ${langMeta.name} (${langMeta.code.toUpperCase()})
Gaya Penceritaan: ${narrativeGuide}
Mode Pembawaan: ${deliveryStyle}
Mode Narator: ${useNarrator ? 'Dengan Narator / Pencerita' : 'TANPA NARATOR — wajib diucapkan langsung oleh tokoh utama (orang pertama/dialog tokoh)'}
Gaya Bahasa VO: ${voToneGuide}

Buatkan 3 variasi Hook TTS (±1,8 detik, maksimal 7 kata, satu kalimat pendek) 100% dalam bahasa ${langMeta.name} (${langMeta.code.toUpperCase()}) dengan verb dan tata bahasa yang natural seperti penutur asli, sesuai gaya penceritaan, mode pembawaan, dan panduan gaya bahasa di atas yang sangat kuat menahan retensi penonton YouTube, dengan ritme baca alami dan jeda natural (koma/elipsis), lengkap dengan catatan intonasi TTS.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                angle: { type: Type.STRING },
                text: { type: Type.STRING },
                tts_notes: { type: Type.STRING },
              },
              required: ['angle', 'text', 'tts_notes'],
            },
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '[]').trim());
      // Hook harus pendek (±1,8 detik). Buang variasi yang masih terlalu panjang.
      const wordCountOf = (t: string) => String(t || '').trim().split(/\s+/).filter(Boolean).length;
      const shortOnes = parsed.filter((h: { text: string }) => wordCountOf(h.text) <= 8);
      res.json({ hooks: shortOnes.length > 0 ? shortOnes : parsed });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal membuat variasi hook TTS.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5. Gemini API: Audit VO-to-Image Prompt Synchronization
  app.post('/api/gemini/audit-sync', async (req: Request, res: Response) => {
    try {
      const { project } = req.body ?? {};
      if (!project || !Array.isArray(project.scenes)) {
        res.status(400).json({ error: 'Data proyek tidak lengkap.' });
        return;
      }

      const rosterChars = Array.isArray(project.characters)
        ? project.characters.map((c: { id?: string; name?: string; role?: string }) => ({
            id: c.id,
            name: c.name,
            role: c.role,
          }))
        : [];

      const condensed = project.scenes.map(
        (s: {
          scene_id: string;
          badge: string;
          cast_ids?: string[];
          image_prompt: string;
          extra_images?: Array<{ caption?: string; speaker?: string; line_id?: string }>;
          lines: { line_id?: string; speaker: string; text: string }[];
        }) => ({
          scene_id: s.scene_id,
          badge: s.badge,
          cast_ids: Array.isArray(s.cast_ids) ? s.cast_ids : [],
          shot_1_image_prompt: s.image_prompt,
          extra_shots: Array.isArray(s.extra_images)
            ? s.extra_images.map((ex, idx) => ({
                shot_index: idx + 1,
                caption: ex.caption || '',
                speaker: ex.speaker || '',
                line_id: ex.line_id || '',
              }))
            : [],
          lines: s.lines.map((l, idx) => `${idx + 1}. [${l.speaker}] ${l.text}`),
        }),
      );

      const response = await generateTextWithFallback({
        contents: `Periksa keselarasan 100% antara teks voice over (narasi/dialog) dan prompt gambar Google Flow (baik Shot 1 maupun extra_shots Shot 2, 3, dst. jika ada) untuk setiap adegan berikut.
Visual Style Anchor: ${String(project.visual_style_anchor || '')}
Daftar Tokoh Proyek: ${JSON.stringify(rosterChars)}
Adegan: ${JSON.stringify(condensed)}

Aturan Audit Ketat:
1. CEK KEHADIRAN LAWAN BICARA DARI DAFTAR TOKOH & SAPAAN VO (KRUSIAL): Periksa Naskah VO terhadap SELURUH karakter di Daftar Tokoh Proyek (nama, nama panggilan, maupun perannya) serta segala kata ganti/sapaan langsung ("kamu", "kau", "engkau", "Anda", "lo/lu", "kalian", "Pak/Bapak", "Bu/Ibu", "Mas", "Mbak", "Kak/Kakak", "Bang/Abang", "Dik/Dek/Adik", "Nak", "Om", "Tante", "Dok/Dokter", "Bos", "Bro", "Sis", "Cuy", "Sayang", dll.). Apabila VO menyapa atau menyebut lawan bicara tersebut tetapi prompt gambar menampilkan pembicara sendirian, WAJIB tandai "needs_revision", sertakan seluruh ID tokoh yang wajib hadir di "suggested_cast_ids", dan perbaiki "suggested_image_prompt" agar menampilkan interaksi nyata antar tokoh!
2. Jika adegan memiliki extra_shots (multi-shot): Shot 1 ("shot_1_image_prompt") WAJIB cocok khusus dengan baris VO ke-1 ("lines[0]"), dan setiap extra shot ke-(k+1) ("shot_index": k) WAJIB cocok khusus dengan baris VO ke-(k+1)! Jangan sampai Shot 1 justru menggambarkan kejadian baris VO ke-2, atau Shot 2 mengulang Shot 1.
3. Jika adegan hanya punya 1 shot (extra_shots kosong): "shot_1_image_prompt" harus merangkum benda, lokasi, aksi, dan emosi utama dari seluruh baris VO tanpa ada detail yang bertentangan.
4. Periksa setiap benda konkret, cuaca/waktu, tempat, aksi, ekspresi, dan pembicara. Jika ada benda/aksi penting di VO yang hilang atau salah di prompt gambar, tandai "needs_revision"!
5. Untuk setiap item "needs_revision", tuliskan penjelasan singkat masalah ketidaksinkronannya di "issue" (Bahasa Indonesia), berikan "suggested_image_prompt" (Bahasa Inggris sesuai Visual Style Anchor, candid & tidak menatap lensa kamera) yang 100% cocok dengan VO, isi "suggested_cast_ids" jika pemerannya perlu dilengkapi, dan jika adegan punya extra_shots, isi juga "suggested_shot_captions" berisi perbaikan caption untuk masing-masing shot_index.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              overall_summary: { type: Type.STRING },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene_id: { type: Type.STRING },
                    status: { type: Type.STRING },
                    issue: { type: Type.STRING },
                    suggested_image_prompt: { type: Type.STRING },
                    suggested_cast_ids: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    suggested_shot_captions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          shot_index: { type: Type.INTEGER },
                          caption: { type: Type.STRING },
                        },
                        required: ['shot_index', 'caption'],
                      },
                    },
                  },
                  required: ['scene_id', 'status', 'issue', 'suggested_image_prompt'],
                },
              },
            },
            required: ['overall_summary', 'items'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal menjalankan audit sinkronisasi VO & gambar.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5b. Gemini API (Free Tier): Regenerate Google Flow image prompt for a scene with Locked Character & Location DNA + Active Speaker Focus
  app.post('/api/gemini/regenerate-flow-prompt', async (req: Request, res: Response) => {
    try {
      const {
        scene,
        visualStyleAnchor = '',
        aspectRatio = '16:9',
        deliveryStyle: rawDeliveryStyle = 'auto',
        characters = [],
        location = null,
        primarySpeaker,
        blockingSpec = '',
        expandShots = false,
        targetShotCount = 0,
      } = req.body ?? {};
      const resolvedRatio = aspectRatio === '9:16' ? '9:16 vertical portrait' : '16:9 widescreen';
      const isEducationDelivery = rawDeliveryStyle === 'education';
      const cleanedBlockingSpec = typeof blockingSpec === 'string' ? blockingSpec.trim() : '';

      if (!scene || typeof scene !== 'object') {
        res.status(400).json({ error: 'Data adegan wajib diisi.' });
        return;
      }

      const safeChars = Array.isArray(characters) ? characters : [];
      const rawActiveSpeaker =
        typeof primarySpeaker === 'string' && primarySpeaker.trim()
          ? primarySpeaker.trim()
          : typeof scene.primary_speaker === 'string' && scene.primary_speaker.trim()
            ? scene.primary_speaker.trim()
            : '';
      const activeSpeaker = rawActiveSpeaker === 'narrator' ? '' : rawActiveSpeaker;
      const castSet = new Set<string>(
        Array.isArray(scene.cast_ids) && scene.cast_ids.length > 0
          ? scene.cast_ids.map((id: unknown) => String(id)).filter((id: string) => id !== 'narrator')
          : [],
      );
      if (activeSpeaker) castSet.add(activeSpeaker);

      const rawCharsForPrompt = safeChars.filter((c: { id?: string; name?: string }) =>
        Boolean(c && c.id && (castSet.has(c.id) || (c.name && c.name.trim()))),
      );
      const charsForPrompt = rawCharsForPrompt.length > 0 ? rawCharsForPrompt : safeChars;

      const dnaBlock = charsForPrompt
        .map(
          (c: {
            id?: string;
            name?: string;
            visual_bible?: string;
            outfit_dna?: string;
            dna_locked?: boolean;
            outfit_locked?: boolean;
          }) => {
            const cid = String(c.id || '');
            const tag = castSet.has(cid)
              ? '[TERPILIH DI SCENE]'
              : '[TOKOH CERITA LAIN — WAJIB HADIRKAN BILA DISEBUT/DIAJAK BICARA DI VO]';
            const isOutfitLocked = Boolean(c.dna_locked && c.outfit_locked !== false);
            const facePrefix = c.dna_locked
              ? '[LOCKED FACE, HAIR/HIJAB, AGE, SKIN TONE & BODY — WAJIB 100% IDENTIK DENGAN KARAKTER TETAP / REFERENSI]'
              : '[CIRI WAJAH & TUBUH]';
            const outfitLine =
              isOutfitLocked && typeof c.outfit_dna === 'string' && c.outfit_dna.trim()
                ? ` | LOCKED FULL OUTFIT (WAJIB SAMA ATASAN, CELANA/ROK, SEPATU/SANDAL & AKSESORIS): ${c.outfit_dna.trim()}`
                : '';
            return `- ${cid.toUpperCase()} (${c.name}) ${tag} ${facePrefix}: ${c.visual_bible || ''}${outfitLine}`;
          },
        )
        .join('\n');

      const locObj =
        location && typeof location === 'object'
          ? (location as {
              id?: string;
              name?: string;
              environment_dna?: string;
              weather_dna?: string;
              dna_locked?: boolean;
              weather_locked?: boolean;
              seating_posture?: string;
            })
          : null;
      const isMangaAnchor = /\b(manga|monochrome|screentone|doujin|sketch|stickman)\b/i.test(
        String(visualStyleAnchor || ''),
      );
      const cleanedEnvDna = locObj?.environment_dna
        ? isMangaAnchor
          ? locObj.environment_dna
          : locObj.environment_dna
              .replace(/,?\s*\bmanga-style\s+cross-hatching\s+shadows?\b/gi, '')
              .replace(/,?\s*\bcross-hatching\s+shadows?\b/gi, '')
              .trim()
        : '';
      const cleanedWeatherDna =
        locObj?.weather_locked !== false && typeof locObj?.weather_dna === 'string'
          ? locObj.weather_dna.trim()
          : '';
      const lockedPostureRule =
        locObj?.seating_posture === 'seated_chairs'
          ? ' | LOCKED POSTURE: STRICTLY SEATED IN CHAIRS/ARMCHAIRS/SOFA AROUND TABLE (NEVER sitting on the floor, rug, or cross-legged!)'
          : locObj?.seating_posture === 'seated_floor'
            ? ' | LOCKED POSTURE: STRICTLY SEATED ON FLOOR RUG/MAT (NEVER sitting on chairs or standing!)'
            : locObj?.seating_posture === 'standing'
              ? ' | LOCKED POSTURE: STRICTLY STANDING UPRIGHT (NEVER sitting on chairs or floor!)'
              : locObj?.seating_posture === 'counter_table'
                ? ' | LOCKED POSTURE: STRICTLY AT COUNTER/TABLE (NEVER sitting on the floor or rug!)'
                : '';
      const locationBlock =
        locObj && cleanedEnvDna
          ? `${String(locObj.id || 'LOC_1').toUpperCase()} (${locObj.name || 'Lokasi'})${locObj.dna_locked ? ' [LOCKED MICRO-PROP & BACKGROUND DNA - WAJIB PERSIS 100%]' : ''}: ${cleanedEnvDna}${cleanedWeatherDna ? ` | LOCKED WEATHER, SKY & ATMOSPHERE (${locObj.dna_locked ? 'WAJIB PERSIS 100%' : 'REFERENSI'}): ${cleanedWeatherDna}` : ''}${lockedPostureRule}`
          : '(Tidak ada DNA lokasi khusus)';

      const extraShots = Array.isArray(scene.extra_shots) ? scene.extra_shots : [];
      const sceneLines = Array.isArray(scene.lines) ? scene.lines : [];
      const requestedExpand = Boolean(expandShots);
      const existingTotalShots = 1 + extraShots.length;
      const desiredTotalShots = requestedExpand
        ? Math.max(
            Math.min(4, Math.max(2, sceneLines.length + 1)),
            Math.min(4, Number(targetShotCount) || existingTotalShots || 3),
          )
        : existingTotalShots;
      const desiredExtraCount = requestedExpand
        ? Math.max(1, desiredTotalShots - 1)
        : extraShots.length;
      const hasMultiShots = requestedExpand || (extraShots.length > 0 && sceneLines.length >= 1);

      const linesText = sceneLines
        .map((l: { speaker?: string; text?: string }, idx: number) =>
          `Baris ${idx + 1} [${String(l.speaker || 'narrator') === 'narrator' ? 'NARATOR (OFF-SCREEN)' : String(l.speaker || '').toUpperCase()}]: ${l.text}`,
        )
        .join('\n');

      const multiShotPlanNote = hasMultiShots
        ? `\nPEMBAGIAN SHOT KETAT (ADEGAN INI MEMILIKI ${1 + desiredExtraCount} SHOT HIDUP):
- Shot 1 ("image_prompt") menggambarkan momen pembuka / Baris 1 VO dengan sudut establishing atau OTS yang kuat!${
            requestedExpand
              ? `\n- Buat TEPAT ${desiredExtraCount} item "shot_captions" (shot_index 1..${desiredExtraCount}) untuk Shot 2..${1 + desiredExtraCount}, masing-masing memiliki "shot_framing" BERBEDA ("over_the_shoulder", "foreground_frame", "close_up", "wide_establishing", "prop_insert", "whiteboard_diagram", atau "concept_illustration") dan "camera_motion" ("slow_zoom_in", "slow_zoom_out", "pan_left", "pan_right", "static").\n- WAJIB ILUSTRASI KONSEP: Jika VO/adegan membahas konsep, sains, mekanisme, fakta kesehatan/sejarah, atau cara kerja benda (seperti medan magnet, domain magnetik, listrik, atom, gravitasi, proses biologis, dll.) — di mode CERITA maupun PENDIDIKAN — salah satu shot WAJIB memakai "shot_framing": "concept_illustration" yang membentuk gambar ilustrasi konsep itu secara langsung & memukau (tanpa teks!) di samping shot tokoh membahas/menggambarnya ("whiteboard_diagram" / "over_the_shoulder")!`
              : `\n${extraShots
                  .map((ex: { line_id?: string; speaker?: string }, idx: number) => {
                    const shotNum = idx + 2;
                    const matchedIdx = ex.line_id
                      ? sceneLines.findIndex((l: { line_id?: string }) => l.line_id === ex.line_id)
                      : idx + 1;
                    const lineIdx =
                      matchedIdx >= 0
                        ? matchedIdx
                        : Math.min(idx + 1, Math.max(0, sceneLines.length - 1));
                    const lineObj = sceneLines[lineIdx];
                    const lineSpeakerLabel =
                      String(lineObj?.speaker || ex.speaker || 'narrator') === 'narrator'
                        ? 'NARATOR (OFF-SCREEN)'
                        : String(lineObj?.speaker || ex.speaker || '').toUpperCase();
                    return `- Shot ${shotNum} (shot_captions item shot_index=${idx + 1}) menggambarkan Baris ${lineIdx + 1} VO [${lineSpeakerLabel}]: "${String(lineObj?.text || '')}" dengan sudut kamera berbeda dari Shot 1 (boleh pakai "concept_illustration" bila baris VO menjelaskan konsep/fenomena tak kasatmata!).`;
                  })
                  .join('\n')}`
          }`
        : '';

      const firstLineSpeaker = String(sceneLines[0]?.speaker || '');
      const isFirstLineNarratorOnly =
        hasMultiShots
          ? firstLineSpeaker === 'narrator'
          : sceneLines.length > 0 &&
            sceneLines.every((l: { speaker?: string }) => String(l.speaker || '') === 'narrator');

      const speakerFocusInstruction = activeSpeaker
        ? isFirstLineNarratorOnly
          ? `\nCATATAN PEMBICARA SHOT 1 (NARATOR OFF-SCREEN): Suara yang terdengar adalah narator off-screen, bukan dialog lisan dari mulut tokoh di layar. Tampilkan ${activeSpeaker.toUpperCase()} sedang beraktivitas/bereaksi alami secara candid (sudut three-quarter/side profile/over-the-shoulder, TIDAK membuka mulut seolah sedang berpidato ke kamera) sesuai cerita narator.`
          : `\nFOKUS PEMBICARA & LAWAN BICARA (WAJIB SINKRON VO = GAMBAR): Dalam shot ini yang berbicara adalah ${activeSpeaker.toUpperCase()}. Cek apakah VO menyapa atau menyebut tokoh dari daftar tokoh (nama, panggilan, atau perannya) ATAU memakai sapaan/kata ganti orang kedua apa pun ("kamu", "kau", "Anda", "lo/lu", "kalian", "Pak/Bu", "Mas/Mbak", "Kak/Bang/Dek", "Nak", "Om/Tante", "Dok/Bos", "Bro/Sis/Cuy/Sayang", dll.): jika YA, WAJIB tampilkan ${activeSpeaker.toUpperCase()} BERSAMA lawan bicara yang sesuai berinteraksi tatap muka / sudut three-quarter / over-the-shoulder (DILARANG menggambar ${activeSpeaker.toUpperCase()} duduk/berdiri sendirian!). Jika memang murni monolog seorang diri tanpa sapaan ke lawan bicara, tampilkan candid natural tanpa menatap lensa kamera.`
        : '';
      const educationFlowRule = isEducationDelivery
        ? `\nMODE PENDIDIKAN (WAJIB VISUAL PENGAJARAN, DIAGRAM PAPAN TULIS & ILUSTRASI KONSEP): Utamakan visual yang langsung memperagakan/mengilustrasikan isi pelajaran pada Naskah Voice Over di atas: (a) pengajar/tokoh menunjuk diagram visual murni di papan tulis/buku (mis. garis gaya medan magnet, arah panah, skema visual — TANPA huruf/teks terbaca!), (b) cutaway/ilustrasi makro ilmiah jika VO menjelaskan proses tak kasatmata (mis. domain magnet/partikel/sel/atom, tanpa teks), atau (c) demonstrasi alat peraga nyata bersama pendengar/murid lokal yang hidup di latar belakang. HINDARI adegan basa-basi non-pendidikan!`
        : `\nILUSTRASI KONSEP UNIVERSAL (UNTUK SEMUA GENRE CERITA): Setiap kali VO di adegan ini membahas atau menjelaskan suatu konsep, sains, fakta, teknologi, anatomi, sejarah, atau mekanisme (misalnya "medan magnet", "gaya tarik", "gravitasi", "kelistrikan", "atom", "psikologi"), WAJIB buat pasangan visual lengkap: tokoh berdiskusi/menunjuk sketsa di papan tulis atau alat peraga ("whiteboard_diagram") DAN shot ilustrasi konsep khusus ("concept_illustration") yang membentuk visual konsep itu secara jelas & memukau tanpa teks!`;

      const response = await generateTextWithFallback({
        contents: `Buatkan deskripsi adegan (scene action & composition) berbahasa Inggris untuk Google Flow yang sangat detail, sinematografis, hidup seperti film nyata (${resolvedRatio}), 100% SINKRON DENGAN SETIAP DETAIL NASKAH VOICE OVER, dan KONSISTEN dengan Lock DNA Karakter DAN Lock DNA Latar Belakang berikut.

Visual Style Anchor (WAJIB IKUTI GAYA INI 100%): ${String(visualStyleAnchor)}
Latar Belakang / Bangunan Terkunci untuk Adegan Ini:
${locationBlock}

Daftar Lengkap Tokoh Cerita & DNA Visual Terkunci:
${dnaBlock}
${cleanedBlockingSpec ? `\nLOCK POSISI KARAKTER (ATURAN 180 DERAJAT) & SISI AKSESORIS (WAJIB DIPATUHI 100% DI SHOT 1 & SEMUA SHOT LANJUTAN):\n${cleanedBlockingSpec}\n` : ''}
Badge Adegan: ${String(scene.badge || '')}
Gerakan Kamera: ${String(scene.camera_motion || 'slow_zoom_in')}
Naskah Voice Over Adegan:
${linesText}
${multiShotPlanNote}${speakerFocusInstruction}${educationFlowRule}

Aturan WAJIB (SINKRON VO + EKSPRESI TAJAM + FENOMENA NYATA + KAMERA HIDUP + ANTI-HAMBAR):
1. KESESUAIAN 100% DENGAN VO, KARAKTER TER-GENERATE & SAPAAN LAWAN BICARA (KRUSIAL):
   - Baca Naskah VO kata demi kata termasuk tag emosi (<gasp>, <laugh>, <cheer>, <pff>, <breath>)! Cek apakah pembicara menyebut salah satu tokoh dari Daftar Lengkap Tokoh Cerita (baik nama lengkap, panggilan, maupun perannya), ATAU menyapa langsung seseorang dengan kata ganti/sapaan apa pun ("kamu", "kau", "Anda", "lo/lu", "kalian", "Pak/Bapak", "Bu/Ibu", "Mas", "Mbak", "Kak/Kakak", "Bang/Abang", "Dik/Dek/Adik", "Nak", "Om", "Tante", "Kakek/Nenek/Oma/Opa", "Dok/Dokter", "Bos", "Bro/Sis/Cuy/Bestie/Sayang", dll.). Jika YA, LAWAN BICARA YANG SESUAI WAJIB HADIR SECARA FISIK DI DALAM FRAME!
   - VISUALISASIKAN SUMBER KEJADIAN & EMOSI VO (JANGAN HAMBAR!): Bila VO menyebut petir/guntur ("thunder"/"lightning"/"petir"/"<gasp>"), WAJIB gambarkan kilatan petir menyambar tajam di langit gelap latar belakang + kilat cahaya menerangi wajah dan genangan air! Bila VO menyebut reaksi kaget/senang/sedih/marah, lukiskan MIMIK WAJAH SPESIFIK (mata terbelalak, mulut menganga terkesiap, bahu terlonjak, tangan terangkat melindungi dada, atau tertawa lepas/alis mengerut tajam) dan REAKSI NYATA LAWAN BICARA (misal sigap condong menenangkan dengan wajah cemas, bukan diam kaku bermulut datar!).
2. Sebut setiap tokoh yang hadir dengan NAMA ASLINYA secara natural (misal "Tono", "Windi" — JANGAN menulis kode mentah seperti "char_a", "char_b", atau "loc_2" di dalam "image_prompt" maupun "shot_captions"!). ANTI-GANTI-BAJU & ANTI-HAMBAR: JANGAN menuliskan deskripsi pakaian/warna baju baru, JANGAN menuliskan kata gerak kamera ("slow zoom in"/"pan left"), dan JANGAN hanya menulis kalimat pasif seperti "Yuni stands on the left, Tono stands on the right" karena lock posisi & baju diinjeksikan otomatis—fokuskan 100% teks pada AKSI DRAMATIS, MIMIK WAJAH, BAHASA TUBUH, FENOMENA LATAR (petir/hujan/cahaya), dan PROP!
2b. TEKNIK PENGAMBILAN GAMBAR HIDUP & LOCK 180°: Pertahankan posisi kiri/kanan setiap tokoh sesuai LOCK POSISI KARAKTER, TETAPI buat setiap shot terasa seperti adegan film/komik sungguhan dengan variasi kedalaman nyata:
    - Over-the-shoulder (bahu/kepala lawan bicara blur di foreground, fokus tajam ke mimik wajah emosional pembicara/pendengar di midground);
    - Foreground shoot-through (dibingkai sela bahu/meja/orang lain yang blur di foreground, tokoh utama tajam di tengah);
    - Wide establishing atau diagonal medium shot yang memperlihatkan ruang nyata, kejadian cuaca/petir di belakang, dan figuran lokal biasa yang out-of-focus di latar belakang jika berada di ruang publik;
    - Concept illustration / whiteboard diagram saat membahas ilmu, fenomena fisika/medis/sejarah, atau cara kerja benda (di semua jenis cerita!).
    - HINDARI pose kaku dua orang berdiri sejajar seperti manekin dengan wajah datar!
3. Latar belakang, arsitektur dinding/plafon, jendela, jenis lampu, perabot (kursi/meja), POSTUR DUDUK/BERDIRI (jika terkunci di kursi/sofa DILARANG pindah lesehan ke lantai/karpet!), benda kecil/props, dan cuaca mengikuti Latar Belakang & Cuaca Terkunci 100% persis—JANGAN mengubah bentuk ruangan, posisi tempat duduk, atau gaya lampu dari lokasi terkunci (kecuali bila VO menuntut kilatan petir sesaat di langit luar, tambahkan petir itu secara dramatis tanpa mengubah bangunan!). KHUSUS gaya Realistic / 35mm film: hindari klise AI seperti "Edison bulbs casting amber pools", "floating dust motes", atau cahaya emas/oranye HDR — gunakan pencahayaan alami dunia nyata.
4. TATAPAN & SUDUT CANDID ALAMI (TERMASUK SHOT SOLO): Pastikan tokoh selalu melihat ke lawan bicara, kilatan petir/kejadian, objek/buku/papan tulis, atau ke arah luar bingkai secara natural. DILARANG KERAS menulis "looking at camera", "smiling at camera", "looking at viewer", atau "facing camera".
5. Jika DNA masih berbahasa Indonesia, terjemahkan ke bahasa Inggris fotografi alami tanpa kata ambigu ("or").
6. Kembalikan JSON berisi:
   - "present_cast_ids": array ID tokoh yang benar-benar hadir secara visual di frame (misal ["char_a", "char_b"] — WAJIB sertakan lawan bicara jika VO menyapanya!).
   - "shot_framing": teknik kamera Shot 1 ("over_the_shoulder", "foreground_frame", "medium", "two_shot_candid", "wide_establishing", "close_up", "low_angle", "high_angle", "tracking_follow", "dutch_angle", "back_shot", "extreme_close_up", "prop_insert", "whiteboard_diagram", atau "concept_illustration").
   - "image_prompt": 1–2 kalimat bahasa Inggris sinematografis yang HIDUP, EKSPRESIF & DRAMATIS (fokus pada mimik wajah spesifik, bahasa tubuh reaktif, benda/fenomena nyata seperti kilatan petir di langit atau alat peraga, dan sudut framing; JANGAN mengulang daftar DNA/pakaian/rasio aspek atau menulis "slow zoom in")${hasMultiShots ? `
   - "shot_captions": ${desiredExtraCount} item berurutan (shot_index 1..${desiredExtraCount}) masing-masing berisi "shot_index", "caption" (1–2 kalimat bahasa Inggris hidup, ekspresif & berbeda sudut kamera, atau visualisasi konsep murni bila "concept_illustration"), "speaker" ("char_a".."char_f"), "shot_framing", dan "camera_motion" ("slow_zoom_in"|"slow_zoom_out"|"pan_left"|"pan_right"|"static")` : ''}.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              present_cast_ids: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              shot_framing: { type: Type.STRING },
              image_prompt: { type: Type.STRING },
              ...(hasMultiShots
                ? {
                    shot_captions: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          shot_index: { type: Type.INTEGER },
                          caption: { type: Type.STRING },
                          speaker: { type: Type.STRING },
                          shot_framing: { type: Type.STRING },
                          camera_motion: { type: Type.STRING },
                        },
                        required: ['shot_index', 'caption', 'shot_framing', 'camera_motion'],
                      },
                    },
                  }
                : {}),
            },
            required: hasMultiShots
              ? ['present_cast_ids', 'image_prompt', 'shot_captions']
              : ['present_cast_ids', 'image_prompt'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      if (!parsed?.image_prompt) {
        throw new Error('Gemini tidak mengembalikan image_prompt.');
      }

      const validCharIds = new Set<string>(ALL_SERVER_CHAR_SLOTS);
      const validFramings = new Set<string>([
        'over_the_shoulder',
        'foreground_frame',
        'medium',
        'two_shot_candid',
        'wide_establishing',
        'low_angle',
        'high_angle',
        'tracking_follow',
        'dutch_angle',
        'back_shot',
        'extreme_close_up',
        'close_up',
        'prop_insert',
        'whiteboard_diagram',
        'concept_illustration',
      ]);
      const validMotionSet = new Set<string>([
        'slow_zoom_in',
        'slow_zoom_out',
        'pan_left',
        'pan_right',
        'static',
      ]);
      const normalizedPresentCast = Array.isArray(parsed.present_cast_ids)
        ? Array.from(
            new Set(
              parsed.present_cast_ids
                .map((id: unknown) => String(id).trim().toLowerCase())
                .filter((id: string) => validCharIds.has(id)),
            ),
          )
        : [];
      const primaryFraming =
        typeof parsed.shot_framing === 'string' &&
        validFramings.has(parsed.shot_framing.trim().toLowerCase())
          ? parsed.shot_framing.trim().toLowerCase()
          : undefined;

      res.json({
        image_prompt: sanitizeActionPromptServer(String(parsed.image_prompt).trim()),
        ...(primaryFraming ? { shot_framing: primaryFraming } : {}),
        ...(normalizedPresentCast.length > 0
          ? { present_cast_ids: normalizedPresentCast }
          : {}),
        ...(Array.isArray(parsed.shot_captions)
          ? {
              shot_captions: parsed.shot_captions
                .filter((sc: unknown): sc is Record<string, unknown> =>
                  Boolean(sc && typeof sc === 'object' && typeof (sc as { caption?: unknown }).caption === 'string'),
                )
                .map((sc: Record<string, unknown>) => {
                  const sp = String(sc.speaker || '').trim().toLowerCase();
                  const fr = String(sc.shot_framing || '').trim().toLowerCase();
                  const mo = String(sc.camera_motion || '').trim();
                  return {
                    shot_index: Number(sc.shot_index) || 1,
                    caption: sanitizeActionPromptServer(String(sc.caption || '').trim()),
                    ...(validCharIds.has(sp) ? { speaker: sp } : {}),
                    ...(validFramings.has(fr) ? { shot_framing: fr } : {}),
                    ...(validMotionSet.has(mo) ? { camera_motion: mo } : {}),
                  };
                }),
            }
          : {}),
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal membuat ulang prompt Google Flow.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5b-2. Gemini API (Free Tier): Suggest best cinematic framing, beat & camera motion for additional shot (Shot 2, 3, ...) in a scene
  app.post('/api/gemini/suggest-shot', async (req: Request, res: Response) => {
    try {
      const {
        scene,
        shotNumber = 2,
        totalShots = 2,
        visualStyleAnchor = '',
        deliveryStyle: rawDeliveryStyle = 'auto',
        previousShots = [],
        characters = [],
        location,
        targetSpeaker,
        targetLineIndex,
        targetLineText,
        blockingSpec = '',
      } = req.body ?? {};
      const isEducationDelivery = rawDeliveryStyle === 'education';
      const cleanedBlockingSpec = typeof blockingSpec === 'string' ? blockingSpec.trim() : '';
      const cleanedStyleAnchor = typeof visualStyleAnchor === 'string' ? visualStyleAnchor.trim() : '';

      if (!scene || !scene.scene_id) {
        res.status(400).json({ error: 'Data adegan tidak lengkap.' });
        return;
      }

      const safeShotNum = Math.max(2, Math.min(12, Number(shotNumber) || 2));
      const safeTotalShots = Math.max(safeShotNum, Math.min(12, Number(totalShots) || safeShotNum));

      const castIds: string[] = Array.isArray(scene.cast_ids) && scene.cast_ids.length > 0
        ? scene.cast_ids.map((id: unknown) => String(id)).filter((id: string) => id !== 'narrator')
        : Array.from(
            new Set(
              (Array.isArray(scene.lines) ? scene.lines : [])
                .map((l: { speaker?: string }) => String(l.speaker || ''))
                .filter((sp: string) => sp && sp !== 'narrator'),
            ),
          );

      const safeLines = Array.isArray(scene.lines) ? scene.lines : [];
      const maxSuggestLineIdx = Math.max(0, safeLines.length - 1);
      const rawSuggestLineIdx =
        typeof targetLineIndex === 'number' && Number.isFinite(targetLineIndex)
          ? Math.max(0, Math.floor(targetLineIndex))
          : safeShotNum - 1;
      const resolvedLineIdx = Math.min(rawSuggestLineIdx, maxSuggestLineIdx);
      const targetLineObj = safeLines[resolvedLineIdx] || null;
      const resolvedLineText =
        typeof targetLineText === 'string' && targetLineText.trim()
          ? targetLineText.trim()
          : String(targetLineObj?.text || '').trim();

      const candidateLineSpeaker = targetLineObj?.speaker || '';
      const rawTargetSpeaker =
        typeof targetSpeaker === 'string' && targetSpeaker.trim()
          ? targetSpeaker.trim()
          : candidateLineSpeaker;
      const resolvedTargetSpeaker = rawTargetSpeaker === 'narrator' ? '' : rawTargetSpeaker;

      const castSpec = (Array.isArray(characters) ? characters : [])
        .filter((c: { id?: string; name?: string }) => Boolean(c && (castIds.includes(String(c.id)) || String(c.id) === resolvedTargetSpeaker || (c.name && c.name.trim()))))
        .map(
          (c: {
            id: string;
            name: string;
            visual_bible: string;
            outfit_dna?: string;
            dna_locked?: boolean;
            outfit_locked?: boolean;
          }) => {
            const isSelected = castIds.includes(String(c.id)) || String(c.id) === resolvedTargetSpeaker;
            const lockedFaceTag = c.dna_locked
              ? '[LOCKED FACE, HAIR/HIJAB, AGE, SKIN TONE & BODY — 100% WAJIB SAMA DENGAN KARAKTER TETAP]'
              : '[CIRI WAJAH]';
            const lockedOutfit =
              c.dna_locked && c.outfit_locked !== false && typeof c.outfit_dna === 'string' && c.outfit_dna.trim()
                ? ` | LOCKED OUTFIT (ATASAN, CELANA/ROK, SEPATU/SANDAL & AKSESORIS): ${c.outfit_dna.trim()}`
                : '';
            return `- ${String(c.id).toUpperCase()} (${c.name}) ${isSelected ? '[TERPILIH]' : '[TOKOH LAIN — SERTAKAN BILA DISEBUT/DIAJAK BICARA DI VO]'} ${lockedFaceTag}: ${c.visual_bible}${lockedOutfit}`;
          },
        )
        .join('\n');

      const locationWeatherNote =
        location &&
        typeof location === 'object' &&
        location.weather_locked !== false &&
        typeof location.weather_dna === 'string' &&
        location.weather_dna.trim()
          ? ` | LOCKED WEATHER & SKY: ${location.weather_dna.trim()}`
          : '';
      const locationPostureNote =
        location && typeof location === 'object'
          ? location.seating_posture === 'seated_chairs'
            ? ' | LOCKED POSTURE: STRICTLY SEATED IN CHAIRS/ARMCHAIRS AROUND TABLE (NEVER sitting on floor/rug/cross-legged!)'
            : location.seating_posture === 'seated_floor'
              ? ' | LOCKED POSTURE: STRICTLY SEATED ON FLOOR RUG/MAT (NEVER sitting on chairs or standing!)'
              : location.seating_posture === 'standing'
                ? ' | LOCKED POSTURE: STRICTLY STANDING UPRIGHT (NEVER sitting on chairs or floor!)'
                : location.seating_posture === 'counter_table'
                  ? ' | LOCKED POSTURE: STRICTLY AT COUNTER/TABLE (NEVER sitting on floor/rug!)'
                  : ''
          : '';
      const locationSpec =
        location && typeof location === 'object' && location.environment_dna
          ? `${String(location.id || 'LOC_1').toUpperCase()} (${location.name || 'Lokasi'}): ${location.environment_dna}${locationWeatherNote}${locationPostureNote}`
          : 'Tetap gunakan bangunan, dinding, lantai, jendela, lampu, posisi perabot/benda kecil, postur duduk/berdiri, dan cuaca yang sama persis dengan Shot 1.';

      const linesText = (Array.isArray(scene.lines) ? scene.lines : [])
        .map(
          (l: { speaker?: string; text?: string }, idx: number) =>
            `${idx + 1}. [${String(l.speaker || 'narrator') === 'narrator' ? 'NARATOR (OFF-SCREEN)' : String(l.speaker || '').toUpperCase()}] ${l.text || ''}`,
        )
        .join('\n');

      const prevShotsText = (Array.isArray(previousShots) ? previousShots : [])
        .map(
          (ps: { shotNumber?: number; caption?: string; camera_motion?: string }, idx: number) =>
            `- Shot ${ps.shotNumber || idx + 1} (${ps.camera_motion || scene.camera_motion || 'slow_zoom_in'}): ${ps.caption || scene.image_prompt || '(establishing shot)'}`,
        )
        .join('\n');

      const validMotions = ['slow_zoom_in', 'slow_zoom_out', 'pan_left', 'pan_right', 'static'];
      const speakerHint = resolvedTargetSpeaker
        ? `\nFOKUS PEMBICARA SHOT INI (WAJIB): Shot ke-${safeShotNum} mengiringi suara ${resolvedTargetSpeaker.toUpperCase()}.`
        : '';
      const lineFocusHint = resolvedLineText
        ? `\nFOKUS BARIS VO KE-${resolvedLineIdx + 1} YANG WAJIB DIGAMBARKAN SHOT ${safeShotNum}: "${resolvedLineText}"\nJANGAN mengulang komposisi Shot 1 — tampilkan secara spesifik benda, aksi, sudut pandang, ekspresi, SERTA lawan bicara bila baris VO menyapa/menyebut tokoh dari daftar (nama/panggilan/peran) atau memakai sapaan langsung ("kamu", "kau", "Anda", "lo/lu", "Pak/Bu", "Mas/Mbak", "Kak/Bang/Dek", "Bro/Sis/Cuy/Sayang", dll.)!`
        : '';
      const educationShotHint = isEducationDelivery
        ? `\nATURAN MODE PENDIDIKAN (WAJIB): Shot ${safeShotNum} HARUS menyorot visual edukatif konkret yang sedang dijelaskan di baris VO ke-${resolvedLineIdx + 1} (seperti close-up objek/alat peraga, penampang ilmiah/medis "concept_illustration", sketsa papan tulis "whiteboard_diagram", atau demonstrasi konsep tanpa teks/huruf/label terbaca) — hindari gambar basa-basi non-pendidikan!`
        : `\nILUSTRASI KONSEP UNIVERSAL: Jika baris VO ke-${resolvedLineIdx + 1} membahas/menjelaskan suatu konsep ilmiah, fisika, medis, teknologi, sejarah, atau mekanisme kerja benda (misal medan magnet, domain magnetik, gaya tarik, partikel, atom, arus listrik, dll.), Shot ${safeShotNum} BOLEH dijadikan shot ilustrasi konsep ("shot_framing": "concept_illustration") atau diagram papan tulis ("whiteboard_diagram") yang langsung membentuk gambar konsep itu tanpa teks!`;

      const response = await generateTextWithFallback({
        contents: `Anda adalah sutradara storyboard & sinematografer profesional untuk video cerita visual di Google Flow.

Rancang pengaturan SHOT LANJUTAN terbaik untuk:
- Adegan: ${scene.scene_id} (${scene.badge || ''})
- Shot ke-${safeShotNum} dari total ${safeTotalShots} shot pada adegan yang SAMA
${cleanedStyleAnchor ? `- Gaya Visual Terkunci: ${cleanedStyleAnchor}\n` : ''}- Prompt dasar Shot 1: ${scene.image_prompt || '(belum diisi)'}

Shot sebelumnya pada adegan ini (JANGAN diulang komposisi/sudutnya):
${prevShotsText || `- Shot 1 (${scene.camera_motion || 'slow_zoom_in'}): ${scene.image_prompt || scene.badge}`}

Naskah VO / dialog adegan ini:
${linesText || '(hanya narasi singkat)'}
${speakerHint}${lineFocusHint}${educationShotHint}

Daftar tokoh cerita (LOCK FACE & IDENTITY: JANGAN ubah wajah, bentuk mata/hidung/bibir, warna kulit, usia, gaya rambut/hijab, kacamata, pakaian, atau sisi kiri-kanan aksesoris!):
${castSpec || '- CHAR_A'}
${cleanedBlockingSpec ? `\nLOCK POSISI KIRI/KANAN KARAKTER (ATURAN 180 DERAJAT — WAJIB SAMA PERSIS DENGAN SHOT 1):\n${cleanedBlockingSpec}\n` : ''}
Latar Belakang, Detail Ruangan & Cuaca Terkunci (WAJIB dinding, lantai, jendela, lampu, posisi perabot/benda kecil seperti pensil/buku/cangkir, serta cuaca SAMA persis):
${locationSpec}

ATURAN WAJIB:
1. "caption" harus ditulis dalam bahasa Inggris fotografi/sinematografi yang HIDUP, EKSPRESIF & TIDAK HAMBAR (1–2 kalimat, sekitar 20–38 kata) — sebut setiap tokoh yang hadir dengan NAMA ASLINYA yang sesuai daftar di atas (JANGAN menulis kode mentah seperti "char_a", "char_b", atau "loc_2"!), JANGAN mengganti ciri wajah/rambut/hijab/kacamata atau pakaian/warna baju tokoh (Face Lock & Outfit DNA Terkunci diinjeksikan otomatis!), JANGAN menyelipkan kata gerakan kamera ("slow zoom in"), dan JANGAN menuliskan klise AI seperti "golden window light", "Edison bulbs", "dust motes", atau "photorealistic".
2. WAJIB menggambarkan secara spesifik MIMIK WAJAH EMOSIONAL, BAHASA TUBUH REAKTIF, serta SUMBER KEJADIAN pada baris VO ke-${resolvedLineIdx + 1} (termasuk tag <gasp>/<laugh>/<cheer>/<breath> dan fenomena alam seperti kilatan petir di langit jika disebut VO, atau visualisasi konsep/medan magnet tanpa teks jika VO membahas konsep) dengan komposisi kamera yang BENAR-BENAR BERBEDA dari shot sebelumnya (over_the_shoulder, foreground_frame, close_up, wide_establishing, prop_insert, whiteboard_diagram, atau concept_illustration — hindari pose berdiri kaku bermimik datar!). Bedakan jelas ekspresi pembicara dan reaksi emosional pendengar (misal sigap menenangkan dengan wajah cemas jika pembicara baru kaget, bukan pasif bermulut datar).
3. SUDUT & TATAPAN CANDID ALAMI (ANTI-MENATAP-KAMERA): Arahkan pandangan tokoh ke lawan bicara, ke benda/fenomena/aksi yang sedang terjadi, atau ke luar bingkai. DILARANG membuat tokoh menatap atau tersenyum langsung ke kamera ("looking at camera"/"smiling at camera"/"facing viewer").
4. ATURAN 180 DERAJAT, LOCK RUANGAN & LOCK POSTUR (KRUSIAL): Pertahankan POSISI FRAME KIRI/TENGAH/KANAN tiap tokoh 100% SAMA dengan Shot 1 & LOCK POSISI di atas (JANGAN pernah membalik tokoh yang sebelumnya di kiri menjadi di kanan atau sebaliknya!), pertahankan POSTUR DUDUK/BERDIRI yang sama dengan Shot 1 (jika di Shot 1 duduk di kursi/sofa, JANGAN pindah jadi duduk lesehan di lantai/karpet!), serta pertahankan ruangan, dinding, jenis lampu, perabot, dan cuaca yang SAMA persis dengan lokasi terkunci!
5. Pilih "camera_motion" terbaik dari: slow_zoom_in, slow_zoom_out, pan_left, pan_right, static.
6. Pilih "shot_framing" paling tepat dari: over_the_shoulder, foreground_frame, medium, two_shot_candid, wide_establishing, close_up, prop_insert, low_angle, high_angle, tracking_follow, dutch_angle, back_shot, extreme_close_up, whiteboard_diagram, concept_illustration.
7. Isi "speaker" dengan ID tokoh visual ("char_a".."char_f") yang berbicara/menjadi fokus utama pada shot ini (kosongkan "" hanya jika murni visual tanpa tokoh, misal "concept_illustration").
8. Isi "present_cast_ids" dengan array seluruh ID tokoh visual ("char_a".."char_f") yang tampak di shot ini agar Face Lock & Outfit Lock mereka ikut tersuntik 100% (WAJIB sertakan lawan bicara jika VO menyapa/menyebut mereka!).
9. Kembalikan JSON dengan field "caption", "camera_motion", "shot_framing", "speaker", dan "present_cast_ids".`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              caption: { type: Type.STRING },
              camera_motion: { type: Type.STRING },
              shot_framing: { type: Type.STRING },
              speaker: { type: Type.STRING },
              present_cast_ids: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['caption', 'camera_motion', 'shot_framing', 'present_cast_ids'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      const caption =
        typeof parsed?.caption === 'string'
          ? sanitizeActionPromptServer(parsed.caption.trim())
          : '';
      const motion = validMotions.includes(parsed?.camera_motion)
        ? parsed.camera_motion
        : validMotions[(safeShotNum - 1) % 4];

      const validFramings = new Set([
        'over_the_shoulder',
        'foreground_frame',
        'medium',
        'two_shot_candid',
        'wide_establishing',
        'low_angle',
        'high_angle',
        'tracking_follow',
        'dutch_angle',
        'back_shot',
        'extreme_close_up',
        'close_up',
        'prop_insert',
        'whiteboard_diagram',
        'concept_illustration',
      ]);
      const rawSuggestedFraming = String(parsed?.shot_framing || '').trim().toLowerCase();
      const suggestedFraming = validFramings.has(rawSuggestedFraming)
        ? rawSuggestedFraming
        : undefined;

      const validCharSlotSet = new Set<string>(ALL_SERVER_CHAR_SLOTS);
      const rawParsedSpeaker = String(parsed?.speaker || '').trim().toLowerCase();
      const resolvedSuggestSpeaker = validCharSlotSet.has(rawParsedSpeaker)
        ? rawParsedSpeaker
        : validCharSlotSet.has(resolvedTargetSpeaker.toLowerCase())
          ? resolvedTargetSpeaker.toLowerCase()
          : undefined;
      const normalizedPresentCast = Array.from(
        new Set<string>([
          ...(Array.isArray(parsed?.present_cast_ids)
            ? parsed.present_cast_ids
                .map((id: unknown) => String(id).trim().toLowerCase())
                .filter((id: string) => validCharSlotSet.has(id))
            : []),
          ...(resolvedSuggestSpeaker ? [resolvedSuggestSpeaker] : []),
        ]),
      );

      if (!caption) {
        throw new Error('Gemini tidak mengembalikan deskripsi shot.');
      }

      res.json({
        caption,
        camera_motion: motion,
        ...(suggestedFraming ? { shot_framing: suggestedFraming } : {}),
        ...(resolvedSuggestSpeaker ? { speaker: resolvedSuggestSpeaker } : {}),
        ...(normalizedPresentCast.length > 0
          ? { present_cast_ids: normalizedPresentCast }
          : {}),
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal menyusun saran sudut kamera shot lanjutan dari Gemini.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5b-2. Gemini API Vision (Free Tier): Inspect uploaded scene images in display order (Shot 1 first) & rewrite VO script + prosody
  app.post('/api/gemini/rewrite-vo-from-images', async (req: Request, res: Response) => {
    try {
      const {
        projectTitle = '',
        language: rawLanguage = 'id',
        narrativeMode: rawNarrativeMode = 'auto',
        deliveryStyle: rawDeliveryStyle = 'auto',
        includeNarrator: rawIncludeNarrator = true,
        scene,
        imageUrls = [],
        characters = [],
        previousSceneSummary = '',
        nextSceneSummary = '',
      } = req.body ?? {};
      const useNarrator = rawIncludeNarrator !== false;
      const deliveryStyle =
        rawDeliveryStyle === 'story' || rawDeliveryStyle === 'education'
          ? rawDeliveryStyle
          : 'auto';

      if (!scene || typeof scene !== 'object') {
        res.status(400).json({ error: 'Data adegan tidak lengkap.' });
        return;
      }

      const rawUrls: string[] = Array.isArray(imageUrls)
        ? imageUrls
            .filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0)
            .slice(0, 8)
        : [];

      if (rawUrls.length === 0) {
        res.status(400).json({
          error: 'Belum ada gambar yang diunggah pada adegan ini untuk dianalisis AI.',
        });
        return;
      }

      const mimeFromExt = (filePath: string): string => {
        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.png') return 'image/png';
        if (ext === '.webp') return 'image/webp';
        return 'image/jpeg';
      };

      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [];

      const extractVideoPreviewFrame = async (videoPath: string): Promise<Buffer | null> => {
        const resolvedFfmpeg = await resolveFfmpegBinary();
        if (!resolvedFfmpeg?.bin) return null;
        return new Promise((resolve) => {
          const proc = spawn(
            resolvedFfmpeg.bin,
            [
              '-y',
              '-loglevel',
              'error',
              '-ss',
              '0.5',
              '-i',
              videoPath,
              '-frames:v',
              '1',
              '-vf',
              'scale=768:-2',
              '-f',
              'image2',
              '-c:v',
              'mjpeg',
              'pipe:1',
            ],
            { stdio: ['ignore', 'pipe', 'ignore'] },
          );
          const chunks: Buffer[] = [];
          const timer = setTimeout(() => {
            try {
              proc.kill('SIGKILL');
            } catch {
              // ignore
            }
            resolve(null);
          }, 12000);
          proc.stdout.on('data', (c: Buffer) => chunks.push(c));
          proc.on('error', () => {
            clearTimeout(timer);
            resolve(null);
          });
          proc.on('close', (code) => {
            clearTimeout(timer);
            const buf = Buffer.concat(chunks);
            resolve(code === 0 && buf.length > 256 ? buf : null);
          });
        });
      };

      let loadedImageCount = 0;
      for (let i = 0; i < rawUrls.length; i++) {
        const resolvedVis = resolveVisualSourcePath(rawUrls[i]);
        if (!resolvedVis) continue;
        let buf: Buffer | null = null;
        let mimeType = mimeFromExt(resolvedVis.path);
        if (resolvedVis.kind === 'video') {
          buf = await extractVideoPreviewFrame(resolvedVis.path);
          mimeType = 'image/jpeg';
        } else {
          buf = await fs.promises.readFile(resolvedVis.path);
        }
        if (!buf || buf.length === 0) continue;
        loadedImageCount += 1;
        parts.push({
          text: `${resolvedVis.kind === 'video' ? 'CUPLIKAN VIDEO' : 'GAMBAR'} SHOT ${loadedImageCount} (${
            loadedImageCount === 1
              ? 'VISUAL PERTAMA YANG TAMPIL DI LAYAR — NARASIKAN PERTAMA KALI'
              : `URUTAN TAMPIL KE-${loadedImageCount}`
          }):`,
        });
        parts.push({
          inlineData: {
            mimeType,
            data: buf.toString('base64'),
          },
        });
      }

      if (loadedImageCount === 0) {
        res.status(400).json({
          error: 'File gambar yang diunggah tidak ditemukan di server. Mohon unggah ulang gambar.',
        });
        return;
      }

      const langCode = resolveStoryLanguage(rawLanguage);
      const langMeta = STORY_LANGUAGE_CONFIG[langCode];
      const narrativeMode = resolveNarrativeMode(rawNarrativeMode);
      const narrativeGuide = buildNarrativeDirectionGuide(langMeta, narrativeMode);
      const voToneGuide = buildVoLanguageToneGuide(langMeta, deliveryStyle);

      const validSpeakers = useNarrator
        ? new Set<string>(['narrator', ...ALL_SERVER_CHAR_SLOTS])
        : new Set<string>(ALL_SERVER_CHAR_SLOTS);
      const charBlock = Array.isArray(characters) && characters.length > 0
        ? (useNarrator
            ? `- narrator: Narator (Pencerita off-screen untuk narasi deskriptif orang ketiga)\n`
            : '') +
          characters
            .map(
              (c: { id?: string; name?: string; role?: string; voice_style?: string }) =>
                `- ${c.id}: ${c.name || c.id} (${c.role || 'Tokoh'}${c.voice_style ? ` | gaya suara: ${c.voice_style}` : ''})`,
            )
            .join('\n')
        : `${useNarrator ? '- narrator: Narator (Pencerita off-screen untuk narasi orang ketiga)\n' : ''}- char_a: Tokoh Utama Cerita\n- char_b: Tokoh Pendamping 1\n- char_c: Tokoh Pendamping 2\n- char_d: Tokoh Pendamping 3`;

      const currentVoBlock = Array.isArray(scene.lines) && scene.lines.length > 0
        ? scene.lines
            .map((l: { speaker?: string; text?: string }, idx: number) => `${idx + 1}. [${l.speaker || 'narrator'}] ${l.text || ''}`)
            .join('\n')
        : '(Belum ada naskah VO)';

      const targetLinesHint =
        loadedImageCount === 1
          ? 'Tepat 2 sampai 3 baris VO/dialog (14-24 kata per baris) yang fokus menarasikan momen, ekspresi, latar, dan dialog dari GAMBAR SHOT 1 tersebut.'
          : `Buat TEPAT ${Math.min(loadedImageCount + 1, Math.max(loadedImageCount, 2))} sampai ${Math.min(loadedImageCount * 2, 6)} baris VO/dialog (minimal ${loadedImageCount} baris, masing-masing 12-24 kata) yang MENGIKUTI URUTAN GAMBAR secara ketat: baris awal membahas GAMBAR SHOT 1, diikuti GAMBAR SHOT 2${loadedImageCount >= 3 ? ', lalu GAMBAR SHOT 3, dst.' : '.'} Jika di Shot berbeda terlihat karakter berbeda yang berbicara, ubah "speaker" ke tokoh yang tampil di shot tersebut!`;

      parts.push({
        text: `Kamu adalah sutradara & penulis naskah Voice Over (VO) profesional untuk video storytelling.

TUGAS UTAMA:
Lihat dan amati LANGSUNG ${loadedImageCount} gambar yang baru saja diunggah di atas secara berurutan (Gambar Shot 1 adalah yang PERTAMA TAMPIL di layar, diikuti Shot 2, dst.).
Lalu TULIS ULANG naskah VO/dialog adegan ini agar 100% sesuai dengan apa yang BENAR-BENAR TERLIHAT di dalam gambar (ekspresi wajah, pose/aksi tokoh yang tampak berbicara, benda yang dipegang, suasana tempat, dan perkembangan dari Shot 1 ke shot berikutnya), sambil tetap menyambung secara alami dengan alur cerita.

INFO PROYEK & KONTINUITAS:
- Judul Proyek: ${String(projectTitle || 'Cerita Video')}
- Bahasa Output WAJIB: ${langMeta.name} (${langMeta.code.toUpperCase()})
- Mode Pembawaan: ${deliveryStyle}
- Gaya Penceritaan / Sudut Pandang: ${narrativeGuide}
- Gaya bahasa & ritme VO: ${voToneGuide}
- ID Adegan: ${String(scene.scene_id || '')} (${scene.track === 'detour' ? 'Cabang Detour' : 'Jalur Utama'})
- Badge Adegan Saat Ini: ${String(scene.badge || '')}
${previousSceneSummary ? `- Konteks Adegan Sebelumnya (agar nyambung): ${String(previousSceneSummary)}\n` : ''}${nextSceneSummary ? `- Konteks Adegan Berikutnya (agar alur mulus): ${String(nextSceneSummary)}\n` : ''}
Daftar Tokoh & Kode Speaker:
${charBlock}

Naskah VO Lama (hanya sebagai referensi alur cerita — UTAMAKAN APA YANG TERLIHAT DI GAMBAR!):
${currentVoBlock}

ATURAN WAJIB:
1. GAMBAR PERTAMA = PERTAMA TAMPIL: Baris 1 WAJIB membahas visual/pembicara di GAMBAR SHOT 1. Jika ada Shot 2, 3, dst., lanjutkan urutan gambar satu per satu secara kronologis sehingga suara = gambar karakter!
2. AKURASI VISUAL: Masukkan detail ekspresi wajah, gestur, atau benda nyata yang tampak pada gambar ke dalam narasi/dialog.
3. GAYA BAHASA VO (PENDIDIKAN SOPAN vs CERITA SANTAI SUPEL ASBUN): ${voToneGuide}
4. JUMLAH BARIS: ${targetLinesHint}
5. KODE SPEAKER & MODE NARATOR: ${useNarrator ? 'Field "speaker" hanya boleh memakai "narrator" atau ID tokoh yang tersedia ("char_a".."char_f"). Gunakan "narrator" untuk kalimat narasi deskriptif orang ketiga, dan gunakan ID tokoh HANYA ketika tokoh tersebut benar-benar berbicara langsung.' : 'MODE TANPA NARATOR AKTIF: Field "speaker" HANYA boleh memakai ID tokoh ("char_a".."char_f"). DILARANG KERAS memakai "narrator" — tulis semua baris sebagai dialog atau monolog langsung tokoh yang tampak di gambar.'}
6. PROSODI OTOMATIS PER BARIS: Untuk tiap baris, sertakan "edge_rate" (-25..35), "edge_pitch" (-20..20), "edge_volume" (-20..20), dan "prosody_note" singkat sesuai emosi visual & gaya bicara karakter tersebut.
7. RITME TTS ALAMI: Tulis 100% dalam bahasa ${langMeta.name} dengan tanda baca lega (koma, titik, elipsis "...") dan ikuti sudut pandang proyek.
8. Kembalikan juga "visual_summary" singkat (1 kalimat Bahasa Indonesia) dan "badge" singkat bahasa ${langMeta.name}.

Kembalikan JSON sesuai skema.`,
      });

      const response = await generateTextWithFallback({
        contents: { parts },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              visual_summary: { type: Type.STRING },
              badge: { type: Type.STRING },
              lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    speaker: { type: Type.STRING },
                    text: { type: Type.STRING },
                    edge_rate: { type: Type.INTEGER },
                    edge_pitch: { type: Type.INTEGER },
                    edge_volume: { type: Type.INTEGER },
                    prosody_note: { type: Type.STRING },
                  },
                  required: ['speaker', 'text', 'edge_rate', 'edge_pitch', 'edge_volume', 'prosody_note'],
                },
              },
            },
            required: ['visual_summary', 'badge', 'lines'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      type RawVisionLine = {
        speaker?: string;
        text?: string;
        edge_rate?: number;
        edge_pitch?: number;
        edge_volume?: number;
        prosody_note?: string;
      };
      const rawLines: unknown[] = Array.isArray(parsed?.lines) ? parsed.lines : [];
      const cleanedLines = rawLines
        .filter(
          (l): l is RawVisionLine & { text: string } =>
            Boolean(
              l &&
                typeof l === 'object' &&
                typeof (l as { text?: string }).text === 'string' &&
                (l as { text: string }).text.trim().length > 0,
            ),
        )
        .map((l) => {
          const eRate = clampInt(l.edge_rate, -35, 45, 0);
          const ePitch = clampInt(l.edge_pitch, -25, 25, 0);
          const eVol = clampInt(l.edge_volume, -25, 25, 0);
          const resolvedVisionSpeaker = resolveServerSpeakerToken(
            l.speaker,
            Array.isArray(characters) ? characters : [],
            { allowNarrator: useNarrator },
          );
          return {
            speaker: resolvedVisionSpeaker || (useNarrator ? 'narrator' : 'char_a'),
            text: String(l.text).trim(),
            ...(eRate !== 0 ? { edge_rate: eRate } : {}),
            ...(ePitch !== 0 ? { edge_pitch: ePitch } : {}),
            ...(eVol !== 0 ? { edge_volume: eVol } : {}),
            ...(typeof l.prosody_note === 'string' && l.prosody_note.trim()
              ? { prosody_note: l.prosody_note.trim() }
              : {}),
          };
        });

      if (cleanedLines.length === 0) {
        throw new Error('Gemini tidak mengembalikan baris naskah VO dari gambar.');
      }

      res.json({
        visual_summary:
          typeof parsed?.visual_summary === 'string'
            ? parsed.visual_summary.trim()
            : `AI menganalisis ${loadedImageCount} gambar berurutan mulai dari Shot 1.`,
        badge:
          typeof parsed?.badge === 'string' && parsed.badge.trim().length > 0
            ? parsed.badge.trim()
            : String(scene.badge || ''),
        lines: cleanedLines,
        analyzed_image_count: loadedImageCount,
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal membaca gambar dan menulis ulang naskah VO via Gemini Vision.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5b-3. Gemini API: Analyze & calibrate per-line Edge-TTS Rate, Pitch, and Volume based on character speaking style & text emotion
  app.post('/api/gemini/analyze-vo-prosody', async (req: Request, res: Response) => {
    try {
      const { project } = req.body ?? {};
      if (!project || !Array.isArray(project.scenes)) {
        res.status(400).json({ error: 'Data proyek tidak lengkap untuk analisis intonasi.' });
        return;
      }

      const charSummary = [
        `- narrator: Narator / Pencerita (Di luar tokoh | Gaya bicara khas: ${String(project.narrator_voice?.voice_style || 'Hangat, tenang, jelas sebagai pencerita')})`,
        ...(Array.isArray(project.characters) ? project.characters : []).map(
          (c: { id?: string; name?: string; role?: string; voice_style?: string }) =>
            `- ${c.id}: ${c.name || c.id} (${c.role || 'Tokoh'}) | Gaya bicara khas: ${c.voice_style || 'Natural'}`,
        ),
      ].join('\n');

      const linesPayload: Array<{
        line_id: string;
        scene_badge: string;
        speaker: string;
        text: string;
      }> = [];
      for (const s of project.scenes) {
        if (!s || !Array.isArray(s.lines)) continue;
        for (const l of s.lines) {
          if (!l || !l.line_id || !String(l.text || '').trim()) continue;
          linesPayload.push({
            line_id: String(l.line_id),
            scene_badge: String(s.badge || s.scene_id || ''),
            speaker: String(l.speaker || 'narrator'),
            text: String(l.text),
          });
        }
      }

      const response = await generateTextWithFallback({
        contents: `Anda adalah pengarah suara (Voice Director) profesional untuk produksi audio drama / storytelling.

Tugas Anda: tentukan pengaturan kecepatan ("edge_rate" -35 s/d +45 %), nada tinggi-rendah ("edge_pitch" -25 s/d +25 Hz), dan volume ("edge_volume" -25 s/d +25 %) untuk Hook Pembuka dan SETIAP baris dialog/narasi di bawah, disesuaikan dengan:
1. Gaya bicara khas karakter/narator yang mengucapkannya ("speaker"),
2. Emosi, tanda baca, ketegangan, atau suasana kalimat ("text" dan konteks "scene_badge").

Profil Narator & Karakter:
${charSummary}

Hook Pembuka:
- speaker: ${String(project.hook_tts?.speaker || 'narrator')}
- text: ${String(project.hook_tts?.text || '')}

Daftar Baris Naskah:
${JSON.stringify(linesPayload)}

Panduan Kalibrasi Dinamis (jaga agar tempo tetap mengalir alami seperti obrolan manusia, jangan terlalu lambat sampai kaku):
- Obrolan santai / sehari-hari / dialog natural: edge_rate -2 s/d +8, edge_pitch -2 s/d +4, edge_volume -2 s/d +4
- Narasi tenang / renungan / sedih / haru: edge_rate -8 s/d -2, edge_pitch -5 s/d 0, edge_volume -6 s/d 0
- Bisikan rahasia / gugup / ragu: edge_rate -6 s/d +4, edge_pitch -3 s/d +4, edge_volume -14 s/d -5
- Dialog tegas / berwibawa / marah tenang: edge_rate -2 s/d +6, edge_pitch -10 s/d -3, edge_volume +4 s/d +14
- Dialog panik / kaget / antusias / komedi cepat: edge_rate +8 s/d +22, edge_pitch +4 s/d +14, edge_volume +4 s/d +12
- Serta "prosody_note" singkat Bahasa Indonesia (maks 7 kata).

Kembalikan JSON sesuai skema.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              hook_tts: {
                type: Type.OBJECT,
                properties: {
                  edge_rate: { type: Type.INTEGER },
                  edge_pitch: { type: Type.INTEGER },
                  edge_volume: { type: Type.INTEGER },
                  prosody_note: { type: Type.STRING },
                },
                required: ['edge_rate', 'edge_pitch', 'edge_volume', 'prosody_note'],
              },
              lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    line_id: { type: Type.STRING },
                    edge_rate: { type: Type.INTEGER },
                    edge_pitch: { type: Type.INTEGER },
                    edge_volume: { type: Type.INTEGER },
                    prosody_note: { type: Type.STRING },
                  },
                  required: ['line_id', 'edge_rate', 'edge_pitch', 'edge_volume', 'prosody_note'],
                },
              },
            },
            required: ['hook_tts', 'lines'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      const normalizedLines = (Array.isArray(parsed?.lines) ? parsed.lines : []).map(
        (l: Record<string, unknown>) => ({
          line_id: String(l.line_id || ''),
          edge_rate: clampInt(l.edge_rate, -35, 45, 0),
          edge_pitch: clampInt(l.edge_pitch, -25, 25, 0),
          edge_volume: clampInt(l.edge_volume, -25, 25, 0),
          prosody_note: String(l.prosody_note || '').trim(),
        }),
      );

      res.json({
        hook_tts: {
          edge_rate: clampInt(parsed?.hook_tts?.edge_rate, -35, 45, -4),
          edge_pitch: clampInt(parsed?.hook_tts?.edge_pitch, -25, 25, 0),
          edge_volume: clampInt(parsed?.hook_tts?.edge_volume, -25, 25, 2),
          prosody_note: String(parsed?.hook_tts?.prosody_note || '').trim(),
        },
        lines: normalizedLines,
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal menganalisis intonasi Rate/Pitch/Volume VO via Gemini.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5b-4. Gemini API: Separate misclassified third-person narration lines from character dialogue into "narrator"
  app.post('/api/gemini/separate-narrator', async (req: Request, res: Response) => {
    try {
      const { project } = req.body ?? {};
      if (!project || !Array.isArray(project.scenes)) {
        res.status(400).json({ error: 'Data proyek tidak lengkap untuk memisahkan narator.' });
        return;
      }

      const sepCharacters: Array<{ id?: string; name?: string; role?: string }> = Array.isArray(project.characters)
        ? project.characters
        : [];
      const charSummary = sepCharacters
        .map(
          (c) =>
            `- ${c.id}: ${c.name || c.id} (${c.role || 'Tokoh'})`,
        )
        .join('\n');

      const linesPayload: Array<{
        line_id: string;
        scene_id: string;
        scene_badge: string;
        cast_ids: string[];
        scene_visual_hint: string;
        current_speaker: string;
        text: string;
      }> = [];
      for (const s of project.scenes) {
        if (!s || !Array.isArray(s.lines)) continue;
        for (const l of s.lines) {
          if (!l || !l.line_id || !String(l.text || '').trim()) continue;
          linesPayload.push({
            line_id: String(l.line_id),
            scene_id: String(s.scene_id || ''),
            scene_badge: String(s.badge || s.scene_id || ''),
            cast_ids: Array.isArray(s.cast_ids) ? s.cast_ids.map(String) : [],
            scene_visual_hint: String(s.image_prompt || '').slice(0, 180),
            current_speaker: String(l.speaker || 'char_a'),
            text: String(l.text),
          });
        }
      }

      const useNarrator = project.include_narrator !== false;
      if (linesPayload.length === 0) {
        res.json({
          hook_speaker: useNarrator
            ? String(project.hook_tts?.speaker || 'narrator')
            : project.hook_tts?.speaker && project.hook_tts.speaker !== 'narrator'
              ? String(project.hook_tts.speaker)
              : 'char_a',
          lines: [],
        });
        return;
      }

      const validSpeakers = useNarrator
        ? new Set<string>(['narrator', ...ALL_SERVER_CHAR_SLOTS])
        : new Set<string>(ALL_SERVER_CHAR_SLOTS);

      const response = await generateTextWithFallback({
        contents: `Anda adalah editor naskah skenario film/audio drama profesional.

TUGAS UTAMA:
${useNarrator ? `Periksa Hook Pembuka dan setiap baris naskah di bawah. Sebelumnya banyak baris narasi pencerita atau dialog tokoh ikut terlabel pada satu tokoh saja (misalnya semua jadi char_a). Pisahkan dengan tegas mana yang merupakan suara **Narator** ("narrator") dan mana yang benar-benar diucapkan oleh masing-masing **Karakter** ("char_a".."char_f")!

Aturan Klasifikasi:
1. Gunakan **"narrator"** apabila kalimat berisi:
   - Narasi pencerita orang ketiga (contoh: "Tak lama kemudian, cahaya biru merah sirene polisi menerobos masuk ke dalam lorong stasiun radio.").
   - Deskripsi suasana, aksi tokoh dari luar ("Ia pun menoleh ke arah pintu...", "Bram terdiam sejenak sambil menatap mikrofon."), transisi waktu/tempat, atau kalimat pengantar cerita yang bukan dialog lisan tokoh.
2. Distribusikan secara akurat ke ID karakter visual ("char_a".."char_f" sesuai daftar & cast_ids adegan) apabila kalimat berisi ucapan dialog langsung:
   - JANGAN menumpuk percakapan dua arah pada "char_a" saja! Jika dalam 1 adegan ada 2 baris percakapan (misalnya baris 1 mengajak/bertanya "Come on..." dan baris 2 membalas "Honestly..."), pastikan penanya dan penjawab memakai ID tokoh masing-masing (mis. char_a lalu char_b).
   - Perhatikan sapaan, gender, peran, isi kalimat, dan "scene_visual_hint".
3. Untuk Hook Pembuka: gunakan "narrator" jika hook berupa narasi/teaser pencerita, atau pertahankan "char_a" jika jelas merupakan kalimat lisan tokoh utama ("aku/kamu").` : `Proyek ini menggunakan mode **TANPA NARATOR** (Full Tokoh). Periksa Hook Pembuka dan setiap baris naskah di bawah, pastikan TIDAK ADA baris yang memakai "narrator" dan distribusikan SELURUH baris secara akurat ke tokoh **"char_a".."char_f"** yang benar-benar mengucapkannya (JANGAN menumpuk semua baris percakapan ke "char_a" saja! Dalam adegan dialog 2 tokoh seperti tanya-jawab atau saling menanggapi, bedakan speaker antara pembicara dan lawan bicara sesuai alur kalimat & cast_ids adegan).`}

Mode Penceritaan Proyek: ${String(project.narrative_mode || 'auto')}
Daftar Karakter Visual:
${charSummary}

Hook Pembuka:
- current_speaker: ${String(project.hook_tts?.speaker || (useNarrator ? 'narrator' : 'char_a'))}
- text: ${String(project.hook_tts?.text || '')}

Daftar Baris Adegan:
${JSON.stringify(linesPayload)}

Kembalikan JSON sesuai skema dengan tepat jumlah baris yang sama (${linesPayload.length} item), memakai ID huruf kecil persis ("char_a".."char_f"${useNarrator ? ' atau "narrator"' : ''}).`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              hook_speaker: { type: Type.STRING },
              lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    line_id: { type: Type.STRING },
                    speaker: { type: Type.STRING },
                    reason: { type: Type.STRING },
                  },
                  required: ['line_id', 'speaker', 'reason'],
                },
              },
            },
            required: ['hook_speaker', 'lines'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');

      const resolvedHookSpeaker = resolveServerSpeakerToken(parsed?.hook_speaker, sepCharacters, {
        allowNarrator: useNarrator,
      });
      const hookSpeaker = resolvedHookSpeaker || (useNarrator ? 'narrator' : 'char_a');

      const originalMap = new Map(linesPayload.map((item) => [item.line_id, item.current_speaker]));
      const classifiedLines = (Array.isArray(parsed?.lines) ? parsed.lines : [])
        .filter((item: unknown): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item: Record<string, unknown>) => {
          const lineId = String(item.line_id || '');
          const candidate = resolveServerSpeakerToken(item.speaker, sepCharacters, {
            allowNarrator: useNarrator,
          });
          const rawOrig = originalMap.get(lineId);
          const origResolved = resolveServerSpeakerToken(rawOrig, sepCharacters, {
            allowNarrator: useNarrator,
          });
          const fallbackSp =
            origResolved && validSpeakers.has(origResolved)
              ? origResolved
              : useNarrator
                ? 'narrator'
                : 'char_a';
          return {
            line_id: lineId,
            speaker: candidate || fallbackSp,
            reason: typeof item.reason === 'string' ? item.reason.trim() : '',
          };
        })
        .filter((item: { line_id: string }) => Boolean(item.line_id));

      res.json({
        hook_speaker: hookSpeaker,
        lines: classifiedLines,
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal memisahkan narasi dan dialog karakter lewat Gemini AI.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5b-5. Gemini API: Sync & repair character-name / speaker mismatches across title, badges, hook, and VO script
  app.post('/api/gemini/sync-character-script', async (req: Request, res: Response) => {
    try {
      const { project } = req.body ?? {};
      if (!project || !Array.isArray(project.scenes)) {
        res.status(400).json({ error: 'Data proyek tidak lengkap untuk menyelaraskan karakter dan naskah.' });
        return;
      }

      const langCode = resolveStoryLanguage(project.language);
      const langMeta = STORY_LANGUAGE_CONFIG[langCode];
      const useNarrator = project.include_narrator !== false;
      const validSpeakers = useNarrator
        ? new Set<string>(['narrator', ...ALL_SERVER_CHAR_SLOTS])
        : new Set<string>(ALL_SERVER_CHAR_SLOTS);

      const charsList = (Array.isArray(project.characters) ? project.characters : []).map(
        (c: { id?: string; name?: string; role?: string; visual_bible?: string }) => ({
          id: String(c.id || ''),
          name: String(c.name || c.id || '').trim(),
          role: String(c.role || '').trim(),
          visual_hint: String(c.visual_bible || '').slice(0, 140),
        }),
      );

      const scenesPayload = project.scenes.map((s: any) => ({
        scene_id: String(s.scene_id || ''),
        badge: String(s.badge || ''),
        cast_ids: Array.isArray(s.cast_ids) ? s.cast_ids.map(String) : [],
        visual_context: String(s.image_prompt || '').slice(0, 180),
        lines: (Array.isArray(s.lines) ? s.lines : []).map((l: any) => ({
          line_id: String(l.line_id || ''),
          speaker: String(l.speaker || 'char_a'),
          text: String(l.text || ''),
        })),
      }));

      const prompt = `Kamu adalah editor kesinambungan naskah (script continuity supervisor) profesional.

TUGAS UTAMA:
Audit dan perbaiki SEMUA ketidaksesuaian antara DAFTAR KARAKTER RESMI di bawah dengan judul proyek, badge adegan, Hook Pembuka, serta seluruh baris VO (baik nama yang disebut di teks maupun pemilihan ID speaker)!

DAFTAR KARAKTER RESMI (SATU-SATUNYA PATOKAN KEBENARAN):
${charsList.map((c: { id: string; name: string; role: string; visual_hint: string }) => `- ${c.id} = "${c.name}" (${c.role || 'Tokoh'})${c.visual_hint ? ` | Visual: ${c.visual_hint}` : ''}`).join('\n')}
${useNarrator ? '- narrator = Narator / Pencerita di luar tokoh cerita' : '(Mode Tanpa Narator — DILARANG memakai speaker "narrator")'}

ATURAN PERBAIKAN KETAT:
1. NAMA DI DIALOG / BADGE / JUDUL WAJIB 100% COCOK DENGAN KARAKTER RESMI:
   - Jika speaker "char_b" bernama "${charsList.find((c: { id: string }) => c.id === 'char_b')?.name || 'char_b'}", tetapi teksnya menyebut dirinya dengan nama nyasar/lama (contoh: speaker "kori" malah bilang "nama gue, Rian" atau badge adegan menulis "Pengakuan Rian"), perbaiki menjadi nama resmi karakter tersebut (atau jika nama yang disebut sebenarnya milik slot karakter resmi lain, pindahkan "speaker" ke ID slot yang benar!).
   - Jika ada nama asing/nyasar di "project_title", "story_cta", "hook_tts.text", "scenes[].badge", atau "scenes[].lines[].text" yang sebenarnya merujuk ke salah satu tokoh resmi di atas, ganti nama nyasar tersebut dengan nama resmi yang tepat!
2. PERBAIKI SPEAKER YANG TERTUKAR ATAU MENUMPUK DI "char_a" (KRUSIAL):
   - Periksa alur tanya-jawab & giliran bicara antar baris: jika sebelumnya semua baris menumpuk di "char_a", atau baris 1 mengajak/bertanya pada lawan bicara dan baris 2 menjawab/menanggapi (misalnya "Come on..." lalu "Honestly..."), pisahkan "speaker" baris balasan tersebut ke lawan bicaranya ("char_b".."char_f" huruf kecil persis) sesuai cast_ids dan konteks adegan!
   - Pastikan sapaan/panggilan (mis. Mas/Mbak/Pak/Bu/Kak/namanya) konsisten dengan nama & peran tokoh resmi!
3. PERTAHANKAN GAYA, BAHASA, DAN TAG EKSPRESI:
   - Pertahankan 100% bahasa asli proyek: ${langMeta.name} (${langMeta.code.toUpperCase()}).
   - PERTAHANKAN semua tag ekspresi dalam kurung sudut seperti <gasp>, <chuckle>, <cheer>, <pff>, <tsk>, <laugh>, <breath> dan tanda jeda "..." persis di tempatnya!
   - JANGAN mengubah teks baris yang sudah benar dan konsisten — fokus perbaiki nama yang salah serta speaker yang tertukar atau menumpuk di satu tokoh!

DATA PROYEK SAAT INI:
- project_title: ${JSON.stringify(String(project.project_title || ''))}
- story_cta: ${JSON.stringify(String(project.story_cta || ''))}
- hook_tts: ${JSON.stringify({ speaker: String(project.hook_tts?.speaker || (useNarrator ? 'narrator' : 'char_a')), text: String(project.hook_tts?.text || '') })}
- scenes: ${JSON.stringify(scenesPayload)}

Kembalikan JSON sesuai skema dengan daftar adegan & baris yang sama persis ID-nya, plus "summary" singkat (1 kalimat Bahasa Indonesia menjelaskan apa saja yang diperbaiki).`;

      const response = await generateTextWithFallback({
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          maxOutputTokens: 32768,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              project_title: { type: Type.STRING },
              story_cta: { type: Type.STRING },
              hook_tts_speaker: { type: Type.STRING },
              hook_tts_text: { type: Type.STRING },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene_id: { type: Type.STRING },
                    badge: { type: Type.STRING },
                    lines: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          line_id: { type: Type.STRING },
                          speaker: { type: Type.STRING },
                          text: { type: Type.STRING },
                        },
                        required: ['line_id', 'speaker', 'text'],
                      },
                    },
                  },
                  required: ['scene_id', 'badge', 'lines'],
                },
              },
            },
            required: ['summary', 'project_title', 'hook_tts_speaker', 'hook_tts_text', 'scenes'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');

      const sanitizedScenes = (Array.isArray(parsed?.scenes) ? parsed.scenes : [])
        .filter((s: unknown): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
        .map((s: Record<string, unknown>) => ({
          scene_id: String(s.scene_id || ''),
          badge: String(s.badge || ''),
          lines: (Array.isArray(s.lines) ? s.lines : [])
            .filter((l: unknown): l is Record<string, unknown> => Boolean(l && typeof l === 'object'))
            .map((l: Record<string, unknown>) => {
              const resolvedSp = resolveServerSpeakerToken(l.speaker, charsList, {
                allowNarrator: useNarrator,
              });
              return {
                line_id: String(l.line_id || ''),
                speaker: resolvedSp || (useNarrator ? 'narrator' : 'char_a'),
                text: String(l.text || ''),
              };
            })
            .filter((l: { line_id: string }) => Boolean(l.line_id)),
        }))
        .filter((s: { scene_id: string }) => Boolean(s.scene_id));

      const resolvedSyncHookSpeaker = resolveServerSpeakerToken(parsed?.hook_tts_speaker, charsList, {
        allowNarrator: useNarrator,
      });

      res.json({
        summary:
          typeof parsed?.summary === 'string' && parsed.summary.trim()
            ? parsed.summary.trim()
            : 'Nama karakter dan pembicara pada naskah telah diselaraskan.',
        project_title:
          typeof parsed?.project_title === 'string' && parsed.project_title.trim()
            ? parsed.project_title.trim()
            : String(project.project_title || ''),
        story_cta:
          typeof parsed?.story_cta === 'string'
            ? parsed.story_cta.trim()
            : String(project.story_cta || ''),
        hook_tts_speaker:
          resolvedSyncHookSpeaker ||
          String(project.hook_tts?.speaker || (useNarrator ? 'narrator' : 'char_a')),
        hook_tts_text:
          typeof parsed?.hook_tts_text === 'string' && parsed.hook_tts_text.trim()
            ? parsed.hook_tts_text.trim()
            : String(project.hook_tts?.text || ''),
        scenes: sanitizedScenes,
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal menyelaraskan karakter dan naskah lewat Gemini AI.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5c. Gemini API (Free Tier): Upgrade Character Visual DNA into unambiguous English specs for Google Flow
  app.post('/api/gemini/refine-character-dna', async (req: Request, res: Response) => {
    try {
      const {
        projectTitle = '',
        visualStyleAnchor = '',
        faceOnly = false,
        characters = [],
      } = req.body ?? {};

      if (!Array.isArray(characters) || characters.length === 0) {
        res.status(400).json({ error: 'Daftar tokoh tidak boleh kosong.' });
        return;
      }

      const charList = characters
        .map(
          (c: { id?: string; name?: string; role?: string; visual_bible?: string; outfit_dna?: string }) =>
            `- id: "${c.id}", name: "${c.name}", role: "${c.role}", current_dna: "${c.visual_bible || ''}", current_outfit: "${c.outfit_dna || ''}"`,
        )
        .join('\n');

      const dnaPrompt = faceOnly
        ? `Ubah dan perkuat deskripsi DNA FISIK KARAKTER TETAP berikut menjadi spesifikasi BAHASA INGGRIS yang ultra-spesifik, terkunci, dan bebas ambiguitas untuk dipakai lintas video.

Judul / Konteks: ${String(projectTitle)}
Gaya Visual Pilihan: ${String(visualStyleAnchor)}
Daftar Tokoh:
${charList}

Aturan WAJIB (KHUSUS WAJAH, RAMBUT, TELINGA & DETAIL BADAN — TANPA PAKAIAN):
1. Pertahankan ciri tokoh dari current_dna, tetapi FOKUS 100% HANYA pada detail fisik permanen dalam 1 paragraf padat berbahasa Inggris: ethnicity & exact age, skin tone, body build/frame & shoulder/neck proportions, face shape & jawline, eye shape/color, eyebrow shape, nose/lips, ears/earlobe shape (or bare ears), facial marks/facial hair/glasses if any, serta ONE single fixed hairstyle or ONE fixed base hijab color+style (DILARANG keras menulis kata "or" / "atau").
2. DILARANG KERAS menyertakan deskripsi pakaian, baju, camisole, tank top, spaghetti strap, kaus, kemeja, jaket, gaun, celana, rok, sepatu, sandal, atau gaya rendering ("The overall style is...")! Pakaian dan gaya gambar akan mengikuti alur cerita & gaya visual masing-masing proyek baru.
3. Kembalikan JSON dengan array "characters" berisi { "id", "visual_bible", "outfit_dna": "" } untuk semua tokoh.`
        : `Ubah dan perkuat deskripsi DNA visual + PAKAIAN LENGKAP karakter berikut menjadi spesifikasi BAHASA INGGRIS yang ultra-spesifik, terkunci, dan bebas ambiguitas untuk dipakai di Google Flow agar wajah, rambut/hijab, atasan, celana/rok, sepatu/sandal, dan aksesoris karakter 100% SAMA di setiap adegan proyek ini.

Judul Proyek: ${String(projectTitle)}
Gaya Visual: ${String(visualStyleAnchor)}
Daftar Tokoh:
${charList}

Aturan WAJIB:
1. Pada "visual_bible": Pertahankan inti fisik karakter dari current_dna, lalu lengkapi menjadi 1 paragraf deskriptif padat berbahasa Inggris KHUSUS FISIK PERMANEN SAJA (TANPA pakaian/sepatu/tas!): ethnicity & exact age, skin tone, body build/frame, face shape, eyes, eyebrows, nose, lips, ears, facial hair/moles/permanent eyeglasses frame shape+color, serta ONE single fixed hairstyle or ONE fixed hijab color+style (DILARANG menulis kata "or" / "atau", dan JANGAN menulis pakaian di visual_bible agar tidak bentrok dengan outfit_dna!).
2. Pada "outfit_dna": Tulis khusus spesifikasi PAKAIAN LENGKAP & AKSESORIS TERKUNCI (1 kalimat padat bahasa Inggris tanpa kata "or"/"atau") yang WAJIB memuat ke-4 unsur ini secara konkret dan 100% mempertahankan current_outfit jika sudah diisi:
   - TOP (exact top garment, layering if any, cut, fabric & color),
   - BOTTOM (exact lower garment: e.g. straight dark charcoal trousers / knee-length denim skirt / high-waisted cream culottes),
   - FOOTWEAR (exact shoes or sandals: e.g. white canvas sneakers / brown leather flat sandals / black leather loafers),
   - ACCESSORIES & EXACT LEFT/RIGHT SIDE (WAJIB kunci sisi kiri/kanan tubuh secara eksplisit untuk setiap aksesoris asimetris: e.g. "thin black rectangular eyeglasses, silver wristwatch strictly on LEFT wrist, brown canvas crossbody bag strap worn over RIGHT shoulder resting at LEFT hip, small gold hair clip pinned on LEFT side above temple", OR explicitly "no extra bag, watch, or jewelry").
   (Jika current_outfit belum menyebutkan celana/rok, sepatu/sandal, atau sisi kiri/kanan aksesoris, ciptakan pasangan & sisi tubuh yang 100% pasti dan kunci permanen agar tidak berubah atau terbalik antar shot!)
3. Pastikan setiap tokoh punya warna atasan, bawahan, dan siluet yang berbeda kontras satu sama lain agar Google Flow tidak tertukar antar tokoh.
4. Kembalikan JSON dengan array "characters" berisi { "id", "visual_bible", "outfit_dna" } untuk semua tokoh.`;

      const response = await generateTextWithFallback({
        contents: dnaPrompt,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              characters: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    visual_bible: { type: Type.STRING },
                    outfit_dna: { type: Type.STRING },
                  },
                  required: ['id', 'visual_bible', 'outfit_dna'],
                },
              },
            },
            required: ['characters'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      const items = Array.isArray(parsed?.characters) ? parsed.characters : [];
      if (items.length === 0) {
        throw new Error('Gemini tidak mengembalikan DNA karakter.');
      }

      res.json({
        characters: items.map((c: { id?: string; visual_bible?: string; outfit_dna?: string }) => {
          const rawBible = String(c.visual_bible || '').trim();
          const rawOutfit = String(c.outfit_dna || '').trim();
          return {
            id: String(c.id || ''),
            visual_bible: stripClothingFromCharacterDna(rawBible),
            outfit_dna: faceOnly ? '' : rawOutfit,
          };
        }),
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal memperkuat DNA visual karakter.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5c-2. Gemini API Vision (Free Tier): Analyze uploaded Character Sheet image and generate locked English Visual DNA
  app.post('/api/gemini/character-dna-from-sheet', async (req: Request, res: Response) => {
    try {
      const {
        slotId = 'char_a',
        name = '',
        role = '',
        visualStyleAnchor = '',
        imageUrl = '',
        dataUrl = '',
      } = req.body ?? {};

      let mimeType = 'image/png';
      let base64Data = '';

      if (typeof imageUrl === 'string' && imageUrl.trim().length > 0) {
        const srcPath = resolveImageSourcePath(imageUrl.trim());
        if (srcPath) {
          const ext = path.extname(srcPath).toLowerCase();
          mimeType =
            ext === '.png'
              ? 'image/png'
              : ext === '.webp'
                ? 'image/webp'
                : 'image/jpeg';
          const buf = await fs.promises.readFile(srcPath);
          base64Data = buf.toString('base64');
        }
      }

      if (!base64Data && typeof dataUrl === 'string' && dataUrl.trim().length > 0) {
        const match = dataUrl
          .trim()
          .match(/^data:(image\/(png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
        if (!match) {
          res.status(400).json({
            error: 'Format gambar karakter sheet harus PNG, JPG, atau WEBP yang valid.',
          });
          return;
        }
        mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
        base64Data = match[3];
      }

      if (!base64Data) {
        res.status(400).json({
          error: 'Gambar karakter sheet belum diunggah atau file tidak ditemukan.',
        });
        return;
      }

      const response = await generateTextWithFallback({
        contents: {
          parts: [
            {
              inlineData: {
                mimeType,
                data: base64Data,
              },
            },
            {
              text: `Kamu adalah Character Designer & Prompt Engineer untuk Google Flow.

Amati GAMBAR CHARACTER SHEET yang baru saja diunggah di atas secara teliti (baik tampilan satu pose, turnaround multi-sudut, maupun lembar ekspresi).

Info Slot Karakter Saat Ini:
- Slot ID: ${String(slotId).toUpperCase()}
- Nama yang diisi user (jika ada): ${String(name || '(belum diisi)')}
- Peran yang diisi user (jika ada): ${String(role || '(belum diisi)')}
- Acuan Gaya Visual Proyek: ${String(visualStyleAnchor || '2D digital comic illustration, crisp bold black outlines, vibrant warm colors, no text bubbles, hand-drawn aesthetic')}

TUGAS UTAMA (PISAHKAN SECARA PRESISI: 1) DNA FISIK PERMANEN + 2) DNA PAKAIAN LENGKAP & AKSESORIS):
Amati foto/character sheet di atas dan ekstrak DUA kolom terpisah berbahasa INGGRIS yang 100% akurat sesuai gambar agar wajah, pakaian, dan aksesoris karakter TIDAK PERNAH BERUBAH atau bentrok dengan foto referensi di Google Flow!

ATURAN WAJIB:
1. "visual_bible" (KHUSUS WAJAH, RAMBUT/HIJAB, TELINGA, BADAN & KACAMATA — TANPA PAKAIAN):
   - 1 paragraf padat berbahasa Inggris (35–65 kata) tanpa kata "or" / "atau".
   - Apparent age range, gender, ethnicity & exact skin tone
   - Body build/frame, posture, neck & shoulder proportions
   - Face shape, jawline, cheek structure, eye shape/color, eyebrow shape, nose & lip shape
   - Ear shape/visibility, facial marks/facial hair/exact eyeglasses frame shape & color if wearing
   - Exact single hairstyle (cut, parting, length, hair color) OR exact hijab shape & color
   - JANGAN menuliskan baju/celana/sepatu/jam tangan/tas di "visual_bible" (taruh semuanya di "outfit_dna"!).
   - JANGAN menulis kalimat penutup tentang gaya gambar ("The overall style is...").
2. "outfit_dna" (KHUSUS PAKAIAN LENGKAP & AKSESORIS PERSIS SEPERTI DI FOTO CHARACTER SHEET):
   - 1 kalimat terstruktur padat berbahasa Inggris tanpa kata "or" / "atau" memuat 4 bagian:
     * TOP: exact color, fabric, cut, and layering visible on the character sheet (e.g. "olive-green button-up collared shirt with rolled cuffs" or "cream knit open cardigan layered over a plain white crew-neck cotton tee")
     * BOTTOM: exact pants/jeans/skirt color & cut visible in the image (if cropped half-body, specify one clean matching everyday trouser/jeans that fits naturally)
     * FOOTWEAR: exact shoes/sandals visible in the image (if cropped above feet, specify one clean matching everyday footwear)
     * ACCESSORIES & EXACT LEFT/RIGHT BODY SIDE: every accessory visible (glasses frame, wristwatch strap/dial & strictly LEFT or RIGHT wrist, watch/bracelet/ring side, bag strap shoulder, hair clip side, badge chest side; or "no extra bag, watch, or jewelry" if none visible).
3. "summary_id": Tulis 1–2 kalimat ringkas dalam Bahasa Indonesia menjelaskan ciri wajah, pakaian utama & aksesoris yang terbaca dari character sheet ini.
4. "suggested_name": Jika di dalam gambar character sheet tertulis nama karakter, tuliskan namanya. Jika tidak ada teks nama di gambar, kembalikan string kosong "".
5. "suggested_role": Ringkasan singkat 3–6 kata kesan wajah/karakter dalam Bahasa Indonesia (misal: "Pemuda ramah berkacamata tipis").

Kembalikan JSON sesuai skema.`,
            },
          ],
        },
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              visual_bible: { type: Type.STRING },
              outfit_dna: { type: Type.STRING },
              summary_id: { type: Type.STRING },
              suggested_name: { type: Type.STRING },
              suggested_role: { type: Type.STRING },
            },
            required: ['visual_bible', 'outfit_dna', 'summary_id', 'suggested_name', 'suggested_role'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      const rawVisualBible =
        typeof parsed?.visual_bible === 'string' ? parsed.visual_bible.trim() : '';
      const visualBible = stripClothingFromCharacterDna(rawVisualBible);
      const outfitDna =
        typeof parsed?.outfit_dna === 'string' ? parsed.outfit_dna.trim() : '';

      if (!visualBible) {
        throw new Error('Gemini tidak mengembalikan DNA visual dari karakter sheet.');
      }

      res.json({
        visual_bible: visualBible,
        outfit_dna: outfitDna,
        summary_id:
          typeof parsed?.summary_id === 'string' ? parsed.summary_id.trim() : '',
        suggested_name:
          typeof parsed?.suggested_name === 'string'
            ? parsed.suggested_name.trim()
            : '',
        suggested_role:
          typeof parsed?.suggested_role === 'string'
            ? parsed.suggested_role.trim()
            : '',
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal menganalisis karakter sheet dan membuat DNA Visual via Gemini Vision.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5d. Gemini API (Free Tier): Extract/upgrade Location/Background DNA into unambiguous English specs & auto-map every scene
  app.post('/api/gemini/refine-location-dna', async (req: Request, res: Response) => {
    try {
      const {
        projectTitle = '',
        visualStyleAnchor = '',
        locations = [],
        scenes = [],
      } = req.body ?? {};

      if (!Array.isArray(scenes) || scenes.length === 0) {
        res.status(400).json({ error: 'Daftar adegan tidak boleh kosong.' });
        return;
      }

      const locList =
        Array.isArray(locations) && locations.length > 0
          ? locations
              .map(
                (l: {
                  id?: string;
                  name?: string;
                  environment_dna?: string;
                  weather_dna?: string;
                  dna_locked?: boolean;
                  weather_locked?: boolean;
                }) =>
                  `- id: "${l.id}", name: "${l.name}", locked: ${Boolean(l.dna_locked)}, weather_locked: ${l.weather_locked !== false}, current_dna: "${l.environment_dna || ''}", current_weather: "${l.weather_dna || ''}"`,
              )
              .join('\n')
          : '(Belum ada daftar lokasi — ekstrak 2 sampai 4 lokasi utama yang paling sering muncul di seluruh adegan cerita!)';

      const sceneSummary = scenes
        .map(
          (s: { scene_id?: string; badge?: string; image_prompt?: string; text_summary?: string }) =>
            `- ${s.scene_id} | Badge: "${s.badge || ''}" | Prompt: "${String(s.image_prompt || '').slice(0, 180)}" | VO: "${String(s.text_summary || '').slice(0, 180)}"`,
        )
        .join('\n');

      const response = await generateTextWithFallback({
        contents: `Analisis seluruh adegan cerita berikut, lalu susun / perkuat daftar DNA Latar Belakang, Detail Ruangan Mikro-Spasial & Cuaca Terkunci dalam BAHASA INGGRIS yang super spesifik & terkunci, sekaligus petakan setiap adegan ke ID lokasi yang tepat agar bangunan, warna dinding, lantai, jendela, lampu, posisi perabot hingga benda-benda kecil (seperti posisi pensil, cangkir, buku catatan) serta cuaca 100% KONSISTEN di Google Flow!

Judul Proyek: ${String(projectTitle)}
Gaya Visual: ${String(visualStyleAnchor)}
Daftar Lokasi Saat Ini:
${locList}

Daftar Adegan Cerita:
${sceneSummary}

Aturan WAJIB:
1. Buat 2 sampai 4 lokasi inti yang merangkum seluruh latar cerita (gunakan ID "loc_1", "loc_2", "loc_3", dst.). Gabungkan adegan yang berada di bangunan/ruangan yang sama ke SATU location_id yang sama!
2. Untuk setiap lokasi, tulis:
   - "environment_dna" dalam BAHASA INGGRIS yang super detail, konkret, dan bebas kata "or" (sekitar 110–170 kata): WAJIB mencakup (a) jenis bangunan & arsitektur budaya, plafon, cat dinding & material lantai; (b) JENDELA lengkap (letak di dinding kiri/kanan/belakang, bentuk persegi/lengkung, warna kusen, tirai/jalusi, kaca terbuka/tertutup); (c) LAMPU & PENERANGAN lengkap (jenis lampu gantung/dinding/meja, posisi persis, warna cahaya misal 3000K warm filament atau 5500K cool daylight, serta arah jatuhnya cahaya & bayangan); (d) TATA LETAK PERABOT utama berkoordinat kiri/tengah/kanan/belakang (meja, kursi, etalase, lemari, pintu); (e) INVENTARIS & POSISI BENDA KECIL/MIKRO-PROPS di permukaan meja/rak/dinding (misal buku catatan terbuka di kiri-tengah meja, pensil kayu kuning #2 tergeletak menyerong 45 derajat di sebelah kanan laptop atau di dalam gelas keramik bergaris, botol minum, jam dinding, bingkai poster, alat kerja, keset lantai); serta (f) tegaskan "NO people, NO characters inside the empty environment" dan larangan drift budaya yang tidak sesuai (misal "strictly Indonesian neighborhood architecture — NO Japanese ramen shop, NO noren curtains, NO kanji signs").
   - "weather_dna" dalam BAHASA INGGRIS yang konkret & bebas kata "or" (sekitar 20–35 kata): kunci cuaca, kondisi langit/awan, arah & warna sinar matahari atau intensitas hujan/angin, kondisi permukaan basah/kering, dan waktu hari yang terlihat dari jendela/luar ruangan.
3. Isi array "scene_locations" berisi pemetaan { "scene_id", "location_id" } untuk SETIAP scene_id yang ada di Daftar Adegan Cerita di atas.`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              locations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    name: { type: Type.STRING },
                    environment_dna: { type: Type.STRING },
                    weather_dna: { type: Type.STRING },
                  },
                  required: ['id', 'name', 'environment_dna', 'weather_dna'],
                },
              },
              scene_locations: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    scene_id: { type: Type.STRING },
                    location_id: { type: Type.STRING },
                  },
                  required: ['scene_id', 'location_id'],
                },
              },
            },
            required: ['locations', 'scene_locations'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      const locs = Array.isArray(parsed?.locations) ? parsed.locations : [];
      const sceneLocs = Array.isArray(parsed?.scene_locations)
        ? parsed.scene_locations
        : [];
      if (locs.length === 0) {
        throw new Error('Gemini tidak mengembalikan DNA lokasi.');
      }

      res.json({
        locations: locs.map(
          (l: { id?: string; name?: string; environment_dna?: string; weather_dna?: string }, idx: number) => ({
            id: String(l.id || `loc_${idx + 1}`).trim(),
            name: String(l.name || `Lokasi ${idx + 1}`).trim(),
            environment_dna: String(l.environment_dna || '').trim(),
            weather_dna: String(l.weather_dna || '').trim(),
          }),
        ),
        scene_locations: sceneLocs.map((m: { scene_id?: string; location_id?: string }) => ({
          scene_id: String(m.scene_id || '').trim(),
          location_id: String(m.location_id || '').trim(),
        })),
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal memperkuat DNA latar belakang & pemetaan lokasi.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 5e. Gemini API (Free Tier): Regenerate a single Location DNA prompt when the user edits a place name
  app.post('/api/gemini/regenerate-single-location-dna', async (req: Request, res: Response) => {
    try {
      const {
        projectTitle = '',
        storyIdea = '',
        visualStyleAnchor = '',
        location = {},
        sceneContextSummary = '',
      } = req.body ?? {};

      const locId = String(location?.id || '').trim();
      const locName = String(location?.name || '').trim();
      const previousDna = String(location?.environment_dna || '').trim();
      const previousWeather = String(location?.weather_dna || '').trim();

      if (!locName) {
        res.status(400).json({ error: 'Nama tempat/lokasi tidak boleh kosong sebelum regenerate prompt.' });
        return;
      }

      const response = await generateTextWithFallback({
        contents: `Kamu adalah Environment Art Director & Set Decorator untuk Google Flow. Tugasmu menulis ulang SATU "environment_dna" (cetak biru lokasi mikro-spasial super rinci) DAN SATU "weather_dna" (lock cuaca & langit) dalam BAHASA INGGRIS yang super detail, konkret, dan konsisten untuk lokasi berikut.

Judul Proyek: ${String(projectTitle)}
Ide Cerita: ${String(storyIdea).slice(0, 400)}
Gaya Visual Proyek: ${String(visualStyleAnchor)}
ID Lokasi: ${locId || 'loc_1'}
Nama Tempat / Lokasi Baru (PRIORITAS UTAMA): "${locName}"
DNA Ruangan Lama (hanya referensi jika masih relevan — ABAIKAN total jika pengguna mengganti nama lokasi ke tempat yang berbeda): "${previousDna}"
DNA Cuaca Lama (referensi jika relevan): "${previousWeather}"
Konteks Adegan yang Memakai Lokasi Ini:
${String(sceneContextSummary || '(Belum ada ringkasan adegan)')}

Aturan WAJIB:
1. PATUHI 100% "Nama Tempat / Lokasi Baru" ("${locName}"). Jika pengguna mengubah dari "Bengkel" menjadi "Kafe Bambu Pinggir Pantai" atau "Kamar Tidur Kos", maka prompt baru HARUS sepenuhnya menggambarkan tempat baru tersebut dari nol.
2. Tulis "environment_dna" dalam BAHASA INGGRIS (sekitar 110–170 kata), padat, visual, dan BEBAS kata "or" (jangan memberi pilihan A or B; pilih satu detail pasti). WAJIB merinci seluruh elemen berikut dengan koordinat jelas (kiri/tengah/kanan/belakang):
   - Jenis bangunan, arsitektur budaya, bentuk & material plafon, warna/tekstur cat dinding, serta warna/material lantai.
   - LETAK & BENTUK JENDELA secara spesifik (misal "tall rectangular aluminum-framed sliding glass window with sheer white curtains pulled back on the left wall" atau "two arched wooden-shutter windows on the rear wall", beserta status kaca terbuka/tertutup).
   - LETAK & JENIS LAMPU SERTA ARAH PENERANGANNYA (misal "one brushed-brass dome pendant lamp hanging centered above the table casting warm 3000K amber glow downward, paired with a small matte-black articulated desk lamp perched on the far-left table corner angled toward the center").
   - TATA LETAK PERABOT utama (posisi meja, kursi, rak buku, lemari, pintu, karpet/keset dengan koordinat kiri/tengah/kanan/belakang).
   - INVENTARIS & POSISI TEPAT BENDA-BENDA KECIL / MICRO-PROPS di ruangan itu (sampai detail posisi alat tulis: misal "an open spiral notebook placed center-left on the desk with a yellow wooden #2 pencil resting diagonally beside its right margin, a chipped white ceramic mug near the upper-right coaster, a round wall clock above the doorway, framed prints, jars, and tools in fixed spots").
   - Tegaskan secara eksplisit: "NO people, NO characters inside the empty environment" agar DNA ini murni mengunci latar, perabot & benda kecil tanpa menyelipkan tokoh acak.
   - Tegaskan larangan drift visual/budaya yang tidak relevan (misal jika tempat Indonesia modern/lokal: "NO Japanese ramen shop, NO noren curtains, NO kanji/hiragana signs").
3. Tulis "weather_dna" dalam BAHASA INGGRIS (sekitar 20–35 kata, BEBAS kata "or"): kunci secara tegas cuaca, bentuk/warna awan di langit, sudut & warna cahaya matahari atau intensitas hujan/kabut/angin, kondisi basah/kering permukaan luar, dan waktu hari (pagi/siang/sore/malam) yang terlihat di luar atau menembus jendela.
4. Output dalam JSON: { "environment_dna": "...", "weather_dna": "..." }.`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              environment_dna: { type: Type.STRING },
              weather_dna: { type: Type.STRING },
            },
            required: ['environment_dna', 'weather_dna'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      const environmentDna = String(parsed?.environment_dna || '').trim();
      const weatherDna = String(parsed?.weather_dna || '').trim();

      if (!environmentDna) {
        throw new Error('Gemini tidak mengembalikan deskripsi DNA latar belakang.');
      }

      res.json({
        environment_dna: environmentDna,
        ...(weatherDna ? { weather_dna: weatherDna } : {}),
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal me-regenerate prompt DNA latar belakang.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 6. Upload Google Flow panel image (base64 JSON with MIME & size validation)
  app.post('/api/assets/upload-image', (req: Request, res: Response) => {
    try {
      const { sceneId, dataUrl, restoreFilename } = req.body ?? {};
      if (typeof sceneId !== 'string' || typeof dataUrl !== 'string') {
        res.status(400).json({ error: 'sceneId dan dataUrl wajib diisi.' });
        return;
      }

      const match = dataUrl.match(/^data:(image\/(png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({
          error: 'Format gambar harus PNG, JPG, atau WEBP yang valid.',
        });
        return;
      }

      const ext = match[2] === 'jpeg' ? 'jpg' : match[2];
      const buffer = Buffer.from(match[3], 'base64');
      if (buffer.length > 10 * 1024 * 1024) {
        res.status(413).json({ error: 'Ukuran gambar maksimal 10 MB.' });
        return;
      }

      const candidateRestore =
        typeof restoreFilename === 'string' &&
        /^[a-zA-Z0-9_.-]+\.(png|jpg|jpeg|webp)$/i.test(restoreFilename.trim())
          ? path.basename(restoreFilename.trim())
          : '';
      const safeName = candidateRestore || `${sanitizeSlug(sceneId)}_${Date.now()}.${ext}`;
      const targetPath = resolveConfinedPath(IMAGES_DIR, safeName);
      if (!targetPath) {
        res.status(400).json({ error: 'Nama file tidak valid.' });
        return;
      }

      fs.writeFileSync(targetPath, buffer);
      res.json({
        imageUrl: `/api/workspace/images/${safeName}`,
        filename: safeName,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal menyimpan gambar.';
      res.status(500).json({ error: message });
    }
  });

  // 6b. Upload slot video clip (.mp4 / .webm / .mov) via raw binary body (no base64 JSON bloat)
  app.post(
    '/api/assets/upload-video',
    express.raw({ type: () => true, limit: '100mb' }),
    async (req: Request, res: Response) => {
      try {
        const rawSceneId =
          typeof req.query.sceneId === 'string' && req.query.sceneId.trim()
            ? req.query.sceneId.trim()
            : 'scene_clip';
        const rawFilename =
          typeof req.query.filename === 'string' ? req.query.filename.trim() : '';
        const contentType = String(req.headers['content-type'] || '').toLowerCase();

        const extMatch = rawFilename.match(/\.(mp4|webm|mov|m4v)$/i);
        let ext = extMatch ? extMatch[1].toLowerCase() : '';
        if (!ext) {
          if (contentType.includes('webm')) ext = 'webm';
          else if (contentType.includes('quicktime')) ext = 'mov';
          else if (contentType.includes('mp4') || contentType.includes('m4v')) ext = 'mp4';
        }
        if (!ext) {
          res.status(400).json({
            error: 'Format video harus MP4, WEBM, atau MOV yang valid.',
          });
          return;
        }

        const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buffer.length < 512) {
          res.status(400).json({ error: 'File video kosong atau terlalu kecil.' });
          return;
        }
        if (buffer.length > 98 * 1024 * 1024) {
          res.status(413).json({ error: 'Ukuran video maksimal 95 MB per slot.' });
          return;
        }

        const safeName = `${sanitizeSlug(rawSceneId)}_${Date.now()}.${ext}`;
        const targetPath = resolveConfinedPath(VIDEOS_DIR, safeName);
        if (!targetPath) {
          res.status(400).json({ error: 'Nama file video tidak valid.' });
          return;
        }

        await fs.promises.writeFile(targetPath, buffer);
        const dims = await probeVideoDimensions(targetPath);
        if (!dims || dims.width <= 0 || dims.height <= 0) {
          try {
            await fs.promises.unlink(targetPath);
          } catch {
            // ignore cleanup failure
          }
          res.status(400).json({
            error: 'File yang diunggah tidak memiliki stream video yang valid / korup.',
          });
          return;
        }

        const durationSec = await probeMediaExactDuration(targetPath);
        res.json({
          videoUrl: `/api/workspace/videos/${safeName}`,
          filename: safeName,
          durationSec: Math.round(durationSec * 10) / 10,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Gagal menyimpan file video.';
        res.status(500).json({ error: message });
      }
    },
  );

  // 6c. Save browser-rendered MP4 into workspace/renders (so Download & Telegram Delivery work seamlessly)
  app.post(
    '/api/assets/upload-render',
    express.raw({ type: () => true, limit: '260mb' }),
    async (req: Request, res: Response) => {
      try {
        const rawPrefix =
          typeof req.query.prefix === 'string' && req.query.prefix.trim()
            ? sanitizeSlug(req.query.prefix.trim())
            : 'story_gpu';
        const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buffer.length < 2048) {
          res.status(400).json({ error: 'File MP4 kosong atau terlalu kecil.' });
          return;
        }
        if (buffer.length > 250 * 1024 * 1024) {
          res.status(413).json({ error: 'Ukuran hasil render maksimal 250 MB.' });
          return;
        }

        const safeName = `${rawPrefix}_${Date.now()}.mp4`;
        const targetPath = resolveConfinedPath(RENDERS_DIR, safeName);
        if (!targetPath) {
          res.status(400).json({ error: 'Nama file render tidak valid.' });
          return;
        }

        await fs.promises.writeFile(targetPath, buffer);
        const probed = await probeMediaViaFfmpeg(targetPath);
        res.json({
          videoUrl: `/api/workspace/renders/${safeName}`,
          filename: safeName,
          durationSec: Math.round((probed.durationSec ?? 0) * 10) / 10,
          fileSizeBytes: buffer.length,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Gagal menyimpan MP4 ke server.';
        res.status(500).json({ error: message });
      }
    },
  );

  // 7. Upload manual VO audio clip (.mp3 / .wav)
  app.post('/api/assets/upload-audio', async (req: Request, res: Response) => {
    try {
      const { lineId, dataUrl } = req.body ?? {};
      if (typeof lineId !== 'string' || typeof dataUrl !== 'string') {
        res.status(400).json({ error: 'lineId dan dataUrl wajib diisi.' });
        return;
      }

      const match = dataUrl.match(
        /^data:(audio\/(mpeg|mp3|wav|x-wav|ogg|webm));base64,([A-Za-z0-9+/=]+)$/,
      );
      if (!match) {
        res.status(400).json({
          error: 'Format audio harus MP3, WAV, OGG, atau WEBM.',
        });
        return;
      }

      const extMap: Record<string, string> = {
        mpeg: 'mp3',
        mp3: 'mp3',
        wav: 'wav',
        'x-wav': 'wav',
        ogg: 'ogg',
        webm: 'webm',
      };
      const ext = extMap[match[2]] || 'mp3';
      const buffer = Buffer.from(match[3], 'base64');
      if (buffer.length > 15 * 1024 * 1024) {
        res.status(413).json({ error: 'Ukuran audio maksimal 15 MB.' });
        return;
      }

      const safeName = `${sanitizeSlug(lineId)}_${Date.now()}.${ext}`;
      const targetPath = resolveConfinedPath(AUDIO_DIR, safeName);
      if (!targetPath) {
        res.status(400).json({ error: 'Nama file tidak valid.' });
        return;
      }

      fs.writeFileSync(targetPath, buffer);
      const durationSec = await probeAudioDuration(targetPath);

      res.json({
        audioUrl: `/api/workspace/audio/${safeName}`,
        audioFile: `assets/audio/${safeName}`,
        durationSec,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Gagal mengunggah audio.';
      res.status(500).json({ error: message });
    }
  });

  // 8a-0. ElevenLabs API: Diagnostic Check (Key sanitization + subscription + voices + optional tiny TTS probe)
  app.get('/api/elevenlabs/check', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const apiKey = resolveElevenLabsApiKey();
    const keyPreview = maskApiKeyPreview(apiKey);
    const startsWithSk = apiKey.startsWith('sk_');
    const shouldTestTts = String(req.query.testTts ?? '1') !== '0';

    if (!apiKey) {
      res.json({
        ok: false,
        configured: false,
        keyPreview: '',
        startsWithSk: false,
        voicesOk: false,
        ttsOk: false,
        diagnosis:
          'ELEVENLABS_API_KEY belum terbaca oleh server. Tambahkan di menu Setting Env lalu restart/refresh preview agar terbaca.',
      });
      return;
    }

    let tier: string | undefined;
    let characterCount: number | undefined;
    let characterLimit: number | undefined;
    let voicesOk = false;
    let voicesCount: number | undefined;
    let ttsOk = false;
    let upstreamStatus: number | undefined;
    let errorStatus: string | undefined;
    let rawDetailMessage: string | undefined;
    let diagnosis = '';

    try {
      // 1) Check subscription/user info (catches invalid_api_key or missing user_read)
      const subRes = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
        headers: { 'xi-api-key': apiKey, Accept: 'application/json' },
      });
      if (subRes.ok) {
        const subData = (await subRes.json()) as {
          tier?: string;
          character_count?: number;
          character_limit?: number;
        };
        tier = subData.tier;
        characterCount = subData.character_count;
        characterLimit = subData.character_limit;
      } else {
        const errTxt = await subRes.text();
        const parsed = parseElevenLabsUpstreamError(subRes.status, errTxt);
        upstreamStatus = subRes.status;
        errorStatus = parsed.errorStatus;
        rawDetailMessage = parsed.detailMessage;
        // missing_permissions on /user/subscription might still allow /voices & /tts
        if (parsed.errorStatus !== 'missing_permissions') {
          diagnosis = parsed.friendlyError;
        }
      }

      // 2) Check /v1/voices
      const voicesRes = await fetch('https://api.elevenlabs.io/v1/voices', {
        headers: { 'xi-api-key': apiKey, Accept: 'application/json' },
      });
      if (voicesRes.ok) {
        const vData = (await voicesRes.json()) as { voices?: unknown[] };
        voicesOk = true;
        voicesCount = Array.isArray(vData.voices) ? vData.voices.length : 0;
      } else {
        const errTxt = await voicesRes.text();
        const parsed = parseElevenLabsUpstreamError(voicesRes.status, errTxt);
        upstreamStatus = voicesRes.status;
        errorStatus = parsed.errorStatus;
        rawDetailMessage = parsed.detailMessage;
        diagnosis = parsed.friendlyError;
      }

      // 3) Probe actual TTS endpoint (this catches Cloud Run Free Tier IP block `detected_unusual_activity` & missing TTS permission!)
      if (shouldTestTts && (!diagnosis || voicesOk)) {
        const probeVoiceId = 'JBFqnCBsd6RMkjVDRZzb'; // George premade free voice
        const ttsRes = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${probeVoiceId}`,
          {
            method: 'POST',
            headers: {
              'xi-api-key': apiKey,
              'Content-Type': 'application/json',
              Accept: 'audio/mpeg',
            },
            body: JSON.stringify({
              text: 'Halo.',
              model_id: 'eleven_flash_v2_5',
              language_code: 'id',
            }),
          },
        );
        if (ttsRes.ok) {
          ttsOk = true;
        } else {
          const errTxt = await ttsRes.text();
          const parsed = parseElevenLabsUpstreamError(ttsRes.status, errTxt);
          upstreamStatus = ttsRes.status;
          errorStatus = parsed.errorStatus;
          rawDetailMessage = parsed.detailMessage;
          diagnosis = parsed.friendlyError;
        }
      }

      const ok = voicesOk && (!shouldTestTts || ttsOk);
      if (ok) {
        diagnosis = `Koneksi ElevenLabs BERHASIL (Tier: ${tier || 'aktif'}${
          typeof characterCount === 'number' && typeof characterLimit === 'number'
            ? `, sisa kuota ${(characterLimit - characterCount).toLocaleString('id-ID')} kar`
            : ''
        }, ${voicesCount ?? 0} suara siap pakai).`;
      } else if (!diagnosis) {
        diagnosis = 'ElevenLabs menolak permintaan tanpa rincian tambahan.';
      }

      res.json({
        ok,
        configured: true,
        keyPreview,
        startsWithSk,
        tier,
        characterCount,
        characterLimit,
        voicesOk,
        voicesCount,
        ttsOk,
        upstreamStatus,
        errorStatus,
        rawDetailMessage,
        diagnosis,
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        configured: true,
        keyPreview,
        startsWithSk,
        voicesOk,
        ttsOk,
        diagnosis:
          err instanceof Error
            ? `Gagal menghubungi server ElevenLabs: ${err.message}`
            : 'Gagal menghubungi server ElevenLabs.',
      });
    }
  });

  // 8a. ElevenLabs API: Fetch available voices on user's account (highlights Free-tier premade voices)
  app.get('/api/elevenlabs/voices', async (_req: Request, res: Response) => {
    try {
      const apiKey = resolveElevenLabsApiKey();
      if (!apiKey) {
        res.status(400).json({
          error: 'ELEVENLABS_API_KEY belum ditambahkan di menu Setting Env.',
        });
        return;
      }

      const { response: upstream } = await elevenLabsFetchWithFailover((key) =>
        fetch('https://api.elevenlabs.io/v1/voices', {
          headers: {
            'xi-api-key': key,
            Accept: 'application/json',
          },
        }),
      );

      if (!upstream.ok) {
        const errBody = await upstream.text();
        const parsed = parseElevenLabsUpstreamError(upstream.status, errBody);
        res.status(upstream.status).json({
          error: parsed.friendlyError,
          errorStatus: parsed.errorStatus,
          rawError: parsed.detailMessage,
        });
        return;
      }

      const data = (await upstream.json()) as {
        voices?: Array<{
          voice_id?: string;
          name?: string;
          category?: string;
          labels?: Record<string, string>;
          description?: string;
        }>;
      };

      const rawVoices = Array.isArray(data.voices) ? data.voices : [];
      const mapped = rawVoices
        .filter((v) => v.voice_id && v.name)
        .map((v) => {
          const cat = String(v.category || 'premade').toLowerCase();
          const freeTierSafe = cat === 'premade';
          return {
            voice_id: String(v.voice_id),
            name: String(v.name),
            category: cat,
            gender: v.labels?.gender || '',
            accent: v.labels?.accent || '',
            description: v.labels?.description || v.description || '',
            freeTierSafe,
          };
        })
        .sort((a, b) => Number(b.freeTierSafe) - Number(a.freeTierSafe));

      res.json({ voices: mapped });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal memuat daftar suara ElevenLabs.';
      res.status(500).json({ error: message });
    }
  });

  // 8b. ElevenLabs API Proxy (Server-side ELEVENLABS_API_KEY)
  app.post('/api/elevenlabs/tts', async (req: Request, res: Response) => {
    try {
      const apiKey = resolveElevenLabsApiKey();
      if (!apiKey) {
        res.status(400).json({
          error:
            'ELEVENLABS_API_KEY belum ditambahkan di menu Setting Env. Tambahkan key ElevenLabs di menu Setting Env untuk render suara ElevenLabs, atau gunakan Edge-TTS.',
        });
        return;
      }

      const {
        lineId,
        text,
        voiceId,
        modelId = 'eleven_multilingual_v2',
        languageCode,
        speed,
        stability,
        similarityBoost,
        style,
        seed,
      } = req.body ?? {};

      if (typeof text !== 'string' || text.trim().length === 0 || text.length > 2500) {
        res.status(400).json({ error: 'Teks narasi harus 1-2500 karakter.' });
        return;
      }

      if (
        typeof voiceId !== 'string' ||
        !/^[a-zA-Z0-9_-]{8,64}$/.test(voiceId.trim()) ||
        voiceId.startsWith('REPLACE_WITH_')
      ) {
        res.status(400).json({
          error:
            'voice_id ElevenLabs belum diisi dengan ID suara asli. Klik "Pasang Suara Gratis Otomatis" di atas.',
        });
        return;
      }

      const safeStability =
        typeof stability === 'number' && Number.isFinite(stability)
          ? Math.max(0, Math.min(1, stability))
          : 0.62;
      const safeSimilarity =
        typeof similarityBoost === 'number' && Number.isFinite(similarityBoost)
          ? Math.max(0, Math.min(1, similarityBoost))
          : 0.78;
      const safeSpeed =
        typeof speed === 'number' && Number.isFinite(speed)
          ? Math.round(Math.max(0.7, Math.min(1.2, speed)) * 100) / 100
          : 0.88;
      const safeStyle =
        typeof style === 'number' && Number.isFinite(style)
          ? Math.round(Math.max(0, Math.min(1, style)) * 100) / 100
          : 0.15;
      const safeSeed =
        typeof seed === 'number' && Number.isInteger(seed) && seed >= 0 && seed <= 4294967295
          ? seed
          : undefined;

      const resolvedModelId = String(modelId || 'eleven_multilingual_v2');
      const resolvedLang = languageCode ? resolveStoryLanguage(languageCode) : undefined;
      // Only Flash v2.5 and Turbo v2.5 accept explicit language_code; Multilingual v2 auto-detects from text
      const supportsLanguageCode =
        resolvedModelId === 'eleven_flash_v2_5' ||
        resolvedModelId === 'eleven_turbo_v2_5';

      const safeVoiceId = voiceId.trim();
      const { response: upstream } = await elevenLabsFetchWithFailover((key) =>
        fetch(
        `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(safeVoiceId)}`,
        {
          method: 'POST',
          headers: {
            'xi-api-key': key,
            'Content-Type': 'application/json',
            Accept: 'audio/mpeg',
          },
          body: JSON.stringify({
            text: stripVoExpressionTags(text) || text.trim(),
            model_id: resolvedModelId,
            ...(supportsLanguageCode && resolvedLang
              ? { language_code: resolvedLang }
              : {}),
            ...(safeSeed !== undefined ? { seed: safeSeed } : {}),
            voice_settings: {
              stability: safeStability,
              similarity_boost: safeSimilarity,
              style: safeStyle,
              speed: safeSpeed,
              use_speaker_boost: true,
            },
          }),
        },
        )
      );

      if (!upstream.ok) {
        const errBody = await upstream.text();
        const parsed = parseElevenLabsUpstreamError(upstream.status, errBody);
        res.status(upstream.status).json({
          error: parsed.friendlyError,
          errorStatus: parsed.errorStatus,
          rawError: parsed.detailMessage,
        });
        return;
      }

      const audioBuffer = Buffer.from(await upstream.arrayBuffer());
      const safeName = `${sanitizeSlug(String(lineId || 'line'))}_el_${Date.now()}.mp3`;
      const targetPath = resolveConfinedPath(AUDIO_DIR, safeName);
      if (!targetPath) {
        res.status(400).json({ error: 'Gagal menyusun path audio.' });
        return;
      }

      fs.writeFileSync(targetPath, audioBuffer);
      const durationSec = await probeAudioDuration(targetPath);

      res.json({
        audioUrl: `/api/workspace/audio/${safeName}`,
        audioFile: `assets/audio/${safeName}`,
        durationSec,
        provider: 'elevenlabs',
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal menghasilkan audio via ElevenLabs.';
      res.status(500).json({ error: message });
    }
  });

  // 8c. Edge-TTS: Fetch Microsoft Edge Neural voice list (cached 6h, filterable by ?lang=)
  app.get('/api/edge-tts/voices', async (req: Request, res: Response) => {
    try {
      const now = Date.now();
      if (!edgeVoiceCache || now - edgeVoiceCache.fetchedAt > 6 * 60 * 60 * 1000) {
        const { listVoices: listEdgeVoices } = await import('edge-tts-universal');
        const rawList = await listEdgeVoices();
        const mapped: ServerEdgeVoice[] = (Array.isArray(rawList) ? rawList : [])
          .filter((v) => v && typeof v.ShortName === 'string' && v.ShortName.trim())
          .map((v) => {
            const locale = String(v.Locale || 'en-US');
            const language = locale.split('-')[0].toLowerCase();
            return {
              shortName: String(v.ShortName),
              friendlyName: String(v.FriendlyName || v.ShortName)
                .replace(/^Microsoft\s+/i, '')
                .replace(/\s+Online\s+\(Natural\)\s*-\s*/i, ' — '),
              gender: String(v.Gender || ''),
              locale,
              language,
              personalities: Array.isArray(v.VoiceTag?.VoicePersonalities)
                ? v.VoiceTag.VoicePersonalities
                : [],
            };
          });
        edgeVoiceCache = { fetchedAt: now, voices: mapped };
      }

      const filterLang =
        typeof req.query.lang === 'string' ? req.query.lang.trim().toLowerCase() : '';
      const voices = filterLang
        ? edgeVoiceCache.voices.filter((v) => v.language === filterLang)
        : edgeVoiceCache.voices;

      res.json({ voices });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal memuat daftar suara Edge-TTS.';
      res.status(500).json({ error: message });
    }
  });

  // 8d. Edge-TTS: Synthesize MP3 audio directly to workspace audio directory with ffprobe duration
  app.post('/api/edge-tts/tts', async (req: Request, res: Response) => {
    try {
      const {
        lineId,
        text,
        voice,
        rate = -8,
        pitch = 0,
        volume = 0,
        language = 'id',
      } = req.body ?? {};

      if (typeof text !== 'string' || text.trim().length === 0 || text.length > 3000) {
        res.status(400).json({ error: 'Teks narasi harus 1-3000 karakter.' });
        return;
      }

      const resolvedLang = resolveStoryLanguage(language);
      const fallbackVoice = SERVER_EDGE_DEFAULT_PROFILES[resolvedLang].char_a.voice;
      const selectedVoice =
        typeof voice === 'string' && voice.trim().length > 0
          ? voice.trim()
          : fallbackVoice;

      const safeRate =
        typeof rate === 'number' && Number.isFinite(rate)
          ? Math.max(-50, Math.min(100, Math.round(rate)))
          : -8;
      const safePitch =
        typeof pitch === 'number' && Number.isFinite(pitch)
          ? Math.max(-50, Math.min(50, Math.round(pitch)))
          : 0;
      const safeVolume =
        typeof volume === 'number' && Number.isFinite(volume)
          ? Math.max(-50, Math.min(50, Math.round(volume)))
          : 0;

      const audioBuffer = await synthesizeEdgeTtsBuffer({
        text: stripVoExpressionTags(text) || text.trim(),
        voice: selectedVoice,
        rateOffset: safeRate,
        pitchOffset: safePitch,
        volumeOffset: safeVolume,
      });

      const safeName = `${sanitizeSlug(String(lineId || 'line'))}_edge_${Date.now()}.mp3`;
      const targetPath = resolveConfinedPath(AUDIO_DIR, safeName);
      if (!targetPath) {
        res.status(400).json({ error: 'Gagal menyusun path audio.' });
        return;
      }

      fs.writeFileSync(targetPath, audioBuffer);
      const durationSec = await probeAudioDuration(targetPath);

      res.json({
        audioUrl: `/api/workspace/audio/${safeName}`,
        audioFile: `assets/audio/${safeName}`,
        durationSec,
        provider: 'edge_tts',
      });
    } catch (err) {
      const rawMsg =
        err instanceof Error ? err.message : 'Gagal menghasilkan audio via Edge-TTS.';
      const friendly = rawMsg.includes('EDGE_WSS_HTTP_403')
        ? 'Server Microsoft Edge-TTS menolak handshake sementara (403). Coba klik render ulang beberapa detik lagi.'
        : rawMsg;
      res.status(500).json({ error: friendly });
    }
  });

  // 9. Built-in Gemini Speech / AI Studio TTS (gemini-3.8-flash-tts & gemini-3.8-flash-lite-tts, full style instructions + vocal expression tags)
  const ALLOWED_GEMINI_TTS_VOICES = new Set([
    'Puck',
    'Charon',
    'Kore',
    'Fenrir',
    'Zephyr',
    'Aoede',
    'Leda',
    'Orus',
    'Enceladus',
    'Iapetus',
    'Umbriel',
    'Algieba',
    'Despina',
    'Erinome',
    'Algenib',
    'Rasalgethi',
    'Laomedeia',
    'Achernar',
    'Alnilam',
    'Schedar',
    'Gacrux',
    'Pulcherrima',
    'Achird',
    'Zubenelgenubi',
    'Vindemiatrix',
    'Sadachbia',
    'Sadaltager',
    'Sulafat',
  ]);

  const handleGeminiTtsRequest = async (
    req: Request,
    res: Response,
    providerTag: 'gemini_tts' | 'gemini_preview',
  ) => {
    try {
      const {
        lineId,
        text,
        voiceName = 'Charon',
        style = '',
        characterStyle = '',
        model,
        language = 'id',
        speed = 0.92,
      } = req.body ?? {};
      if (typeof text !== 'string' || text.trim().length === 0 || text.length > 4000) {
        res.status(400).json({ error: 'Teks narasi harus 1-4000 karakter.' });
        return;
      }

      const selectedVoice = ALLOWED_GEMINI_TTS_VOICES.has(String(voiceName))
        ? String(voiceName)
        : 'Charon';

      const langMeta = STORY_LANGUAGE_CONFIG[resolveStoryLanguage(language)];
      const rawText = text.trim();
      const containsTags = hasVoExpressionTags(rawText);

      // Build rich style instruction (never truncate user's custom style instruction!)
      const customStyle = String(style || '').trim();
      const charNuance = String(characterStyle || '').trim();
      let combinedStyle = '';
      if (customStyle.length > 0) {
        const parts = [customStyle];
        if (charNuance && !customStyle.toLowerCase().includes(charNuance.toLowerCase())) {
          parts.push(`Character voice nuance: ${charNuance}.`);
        }
        if (
          containsTags &&
          !customStyle.toLowerCase().includes('angle bracket') &&
          !customStyle.toLowerCase().includes('expression tag')
        ) {
          parts.push('Perform the expression tags in angle brackets as sounds, never read them aloud.');
        }
        combinedStyle = parts.join(' ').slice(0, 1600);
      } else {
        const safeSpeed =
          typeof speed === 'number' && Number.isFinite(speed)
            ? Math.max(0.7, Math.min(1.2, speed))
            : 0.92;
        const paceDescriptor =
          safeSpeed <= 0.84
            ? 'slow, calm, contemplative storytelling pace with clear natural pauses'
            : safeSpeed <= 0.94
              ? 'relaxed, warm conversational storytelling pace with natural breathing pauses'
              : 'lively, clear conversational narration pace';
        combinedStyle = [
          `Speak in natural, conversational ${langMeta.name}, ${paceDescriptor}.`,
          charNuance ? `Character delivery: ${charNuance}.` : '',
          containsTags
            ? 'Pause briefly at "...". Perform the expression tags in angle brackets as sounds, never read them aloud.'
            : '',
        ]
          .filter(Boolean)
          .join(' ')
          .slice(0, 1600);
      }

      // Prioritize flagship gemini-3.8-flash-tts whenever vocal expression tags are present or user selected it
      const preferredModel: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts' =
        containsTags
          ? 'gemini-3.8-flash-tts'
          : model === 'gemini-3.8-flash-lite-tts'
            ? 'gemini-3.8-flash-lite-tts'
            : 'gemini-3.8-flash-tts';

      const { response, modelUsed } = await generateTtsWithFallback(
        {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: rawText,
                  speechMetadata: {
                    style: combinedStyle,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: selectedVoice },
              },
            },
          },
        },
        preferredModel,
      );

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        throw new Error('Gemini Speech TTS tidak mengembalikan data audio.');
      }

      // Unary generateContent returns a complete WAV file (RIFF header, 24kHz mono 16-bit)
      const wavBuffer = Buffer.from(base64Audio, 'base64');
      const safeName = `${sanitizeSlug(String(lineId || 'line'))}_gem_${Date.now()}.wav`;
      const targetPath = resolveConfinedPath(AUDIO_DIR, safeName);
      if (!targetPath) {
        res.status(400).json({ error: 'Gagal menyusun path audio.' });
        return;
      }

      fs.writeFileSync(targetPath, wavBuffer);
      const durationSec = await probeAudioDuration(targetPath);

      res.json({
        audioUrl: `/api/workspace/audio/${safeName}`,
        audioFile: `assets/audio/${safeName}`,
        durationSec,
        provider: providerTag,
        modelUsed,
        voiceName: selectedVoice,
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal membuat audio VO via Gemini Speech (AI Studio TTS).',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  };

  app.post('/api/gemini/tts', (req: Request, res: Response) => {
    void handleGeminiTtsRequest(req, res, 'gemini_tts');
  });

  app.post('/api/gemini/tts-preview', (req: Request, res: Response) => {
    void handleGeminiTtsRequest(req, res, 'gemini_preview');
  });

  // 9a. Quota-Saver Batch Gemini Speech TTS (1 API request per character/speaker batch -> auto-split WAV per line via FFmpeg silencedetect + DP alignment)
  type SilenceInterval = { start: number; end: number; duration: number; mid: number };

  const detectWavSilences = async (
    wavPath: string,
    noiseDb = -32,
    minDurSec = 0.3,
  ): Promise<SilenceInterval[]> => {
    const { stderr } = await runFfmpeg(
      [
        '-hide_banner',
        '-i',
        wavPath,
        '-af',
        `silencedetect=noise=${noiseDb}dB:d=${minDurSec.toFixed(2)}`,
        '-f',
        'null',
        '-',
      ],
      30_000,
      'silencedetect',
    );
    const intervals: SilenceInterval[] = [];
    let pendingStart: number | null = null;
    for (const line of stderr.split(/\r?\n/)) {
      const startMatch = line.match(/silence_start:\s*(-?\d+(?:\.\d+)?)/);
      if (startMatch) {
        const val = Number.parseFloat(startMatch[1]);
        if (Number.isFinite(val)) pendingStart = Math.max(0, val);
        continue;
      }
      const endMatch = line.match(
        /silence_end:\s*(-?\d+(?:\.\d+)?)\s*\|\s*silence_duration:\s*(-?\d+(?:\.\d+)?)/,
      );
      if (endMatch) {
        const endVal = Number.parseFloat(endMatch[1]);
        const durVal = Number.parseFloat(endMatch[2]);
        if (Number.isFinite(endVal) && Number.isFinite(durVal) && durVal > 0) {
          const startVal =
            pendingStart !== null ? pendingStart : Math.max(0, endVal - durVal);
          intervals.push({
            start: startVal,
            end: endVal,
            duration: durVal,
            mid: (startVal + endVal) / 2,
          });
        }
        pendingStart = null;
      }
    }
    return intervals;
  };

  const computeSpokenWeight = (text: string): number => {
    const withoutTags = text
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const punctMatches = withoutTags.match(/[,.;:!?…]/g);
    const punctBonus = (punctMatches ? punctMatches.length : 0) * 4;
    return Math.max(8, withoutTags.length + punctBonus + 6);
  };

  const computeBatchSplitBounds = (
    totalDur: number,
    texts: string[],
    silences: SilenceInterval[],
  ): {
    segments: Array<{ start: number; end: number }>;
    splitMethod: 'silence' | 'hybrid' | 'proportional';
  } => {
    const n = texts.length;
    const safeTotal = Math.max(0.5, totalDur);

    let speechStart = 0;
    let speechEnd = safeTotal;
    if (silences.length > 0 && silences[0].start <= 0.08) {
      speechStart = Math.min(safeTotal * 0.25, silences[0].end);
    }
    if (
      silences.length > 0 &&
      safeTotal - silences[silences.length - 1].end <= 0.08
    ) {
      speechEnd = Math.max(speechStart + 0.4, silences[silences.length - 1].start);
    }

    const activeSpan = Math.max(0.4, speechEnd - speechStart);
    const weights = texts.map(computeSpokenWeight);
    const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
    const expectedTimes: number[] = [];
    let cumW = 0;
    for (let i = 0; i < n - 1; i++) {
      cumW += weights[i];
      expectedTimes.push(speechStart + (cumW / totalWeight) * activeSpan);
    }

    const internal = silences.filter(
      (s) => s.mid > speechStart + 0.22 && s.mid < speechEnd - 0.22,
    );

    const kCount = n - 1;
    type CutPoint = { time: number; silence?: SilenceInterval };
    const cuts: Array<CutPoint | null> = Array.from({ length: kCount }, () => null);
    let silenceHits = 0;

    if (internal.length >= kCount) {
      // Dynamic programming: pick strictly increasing kCount silence indices maximizing duration & proximity to expected timeline
      const m = internal.length;
      const NEG_INF = -1e9;
      const dp: number[][] = Array.from({ length: kCount }, () =>
        Array(m).fill(NEG_INF),
      );
      const prevIdx: number[][] = Array.from({ length: kCount }, () =>
        Array(m).fill(-1),
      );

      const scorePair = (k: number, j: number): number => {
        const s = internal[j];
        const distNorm = Math.abs(s.mid - expectedTimes[k]) / activeSpan;
        const durBonus = Math.min(s.duration, 2.6) * 2.4;
        return durBonus - distNorm * 9.0;
      };

      for (let j = 0; j <= m - kCount; j++) {
        dp[0][j] = scorePair(0, j);
      }
      for (let k = 1; k < kCount; k++) {
        for (let j = k; j <= m - (kCount - k); j++) {
          let bestPrevScore = NEG_INF;
          let bestPrev = -1;
          for (let p = k - 1; p < j; p++) {
            if (internal[j].mid - internal[p].mid < 0.28) continue;
            if (dp[k - 1][p] > bestPrevScore) {
              bestPrevScore = dp[k - 1][p];
              bestPrev = p;
            }
          }
          if (bestPrev !== -1) {
            dp[k][j] = bestPrevScore + scorePair(k, j);
            prevIdx[k][j] = bestPrev;
          }
        }
      }

      let bestLast = -1;
      let bestTotal = NEG_INF;
      for (let j = kCount - 1; j < m; j++) {
        if (dp[kCount - 1][j] > bestTotal) {
          bestTotal = dp[kCount - 1][j];
          bestLast = j;
        }
      }

      if (bestLast !== -1) {
        const chosen: number[] = Array(kCount).fill(-1);
        let cur = bestLast;
        for (let k = kCount - 1; k >= 0; k--) {
          chosen[k] = cur;
          cur = prevIdx[k][cur];
        }
        const maxAllowedDrift = Math.max(2.2, activeSpan * 0.28);
        for (let k = 0; k < kCount; k++) {
          const s = internal[chosen[k]];
          if (s && Math.abs(s.mid - expectedTimes[k]) <= maxAllowedDrift) {
            cuts[k] = { time: s.mid, silence: s };
            silenceHits += 1;
          }
        }
      }
    } else if (internal.length > 0) {
      // Fewer detected silences than needed: greedily assign each detected silence to its closest boundary
      const usedBoundaries = new Set<number>();
      const sortedByDur = [...internal].sort((a, b) => b.duration - a.duration);
      const maxWindow = Math.max(2.0, activeSpan * 0.26);
      for (const s of sortedByDur) {
        let bestK = -1;
        let bestDist = Infinity;
        for (let k = 0; k < kCount; k++) {
          if (usedBoundaries.has(k)) continue;
          const dist = Math.abs(s.mid - expectedTimes[k]);
          if (dist < bestDist && dist <= maxWindow) {
            bestDist = dist;
            bestK = k;
          }
        }
        if (bestK !== -1) {
          usedBoundaries.add(bestK);
          cuts[bestK] = { time: s.mid, silence: s };
          silenceHits += 1;
        }
      }
    }

    // Fill any missing boundaries proportionally while enforcing strictly increasing timestamps
    for (let k = 0; k < kCount; k++) {
      if (!cuts[k]) {
        cuts[k] = { time: expectedTimes[k] };
      }
    }
    const finalCuts = cuts as CutPoint[];
    for (let k = 0; k < kCount; k++) {
      const minBound = k === 0 ? speechStart + 0.18 : finalCuts[k - 1].time + 0.2;
      const maxBound = speechEnd - (kCount - k) * 0.2;
      if (finalCuts[k].time < minBound || finalCuts[k].time > maxBound) {
        const clamped = Math.max(minBound, Math.min(maxBound, expectedTimes[k]));
        finalCuts[k] = { time: clamped };
      }
    }

    const segments: Array<{ start: number; end: number }> = [];
    for (let i = 0; i < n; i++) {
      const prevCut = i > 0 ? finalCuts[i - 1] : null;
      const nextCut = i < n - 1 ? finalCuts[i] : null;

      let start =
        i === 0
          ? Math.max(0, speechStart - 0.06)
          : prevCut?.silence
            ? Math.max(prevCut.silence.mid, prevCut.silence.end - 0.08)
            : prevCut!.time;

      let end =
        i === n - 1
          ? Math.min(safeTotal, speechEnd + 0.1)
          : nextCut?.silence
            ? Math.min(nextCut.silence.mid, nextCut.silence.start + 0.08)
            : nextCut!.time;

      if (end <= start + 0.15) {
        start = i === 0 ? 0 : finalCuts[i - 1].time;
        end = i === n - 1 ? safeTotal : finalCuts[i].time;
        if (end <= start + 0.1) {
          end = Math.min(safeTotal, start + 0.2);
        }
      }
      segments.push({ start, end });
    }

    const splitMethod: 'silence' | 'hybrid' | 'proportional' =
      silenceHits === kCount
        ? 'silence'
        : silenceHits > 0
          ? 'hybrid'
          : 'proportional';

    return { segments, splitMethod };
  };

  app.post('/api/gemini/tts-batch', async (req: Request, res: Response) => {
    let tempBatchWavPath: string | null = null;
    try {
      const {
        items,
        voiceName = 'Charon',
        style = '',
        characterStyle = '',
        model,
        language = 'id',
        speed = 0.92,
      } = req.body ?? {};

      if (!Array.isArray(items) || items.length === 0 || items.length > 12) {
        res
          .status(400)
          .json({ error: 'Batch Gemini TTS membutuhkan 1 sampai 12 baris per permintaan.' });
        return;
      }

      const cleanItems: Array<{ lineId: string; text: string }> = [];
      for (const rawItem of items) {
        const lineId = String(rawItem?.lineId || '').trim();
        const text = typeof rawItem?.text === 'string' ? rawItem.text.trim() : '';
        if (!lineId || !text) {
          res.status(400).json({ error: 'Setiap item batch wajib memiliki lineId dan teks.' });
          return;
        }
        cleanItems.push({ lineId, text });
      }

      const joinedForLength = cleanItems.map((it) => it.text).join('\n\n...\n\n');
      if (joinedForLength.length > 4800) {
        res.status(400).json({
          error: 'Total teks dalam 1 batch terlalu panjang (>4800 karakter). Bagi menjadi sub-batch lebih kecil.',
        });
        return;
      }

      const selectedVoice = ALLOWED_GEMINI_TTS_VOICES.has(String(voiceName))
        ? String(voiceName)
        : 'Charon';
      const langMeta = STORY_LANGUAGE_CONFIG[resolveStoryLanguage(language)];
      const containsTags = cleanItems.some((it) => hasVoExpressionTags(it.text));

      const customStyle = String(style || '').trim();
      const charNuance = String(characterStyle || '').trim();
      let combinedStyle = '';
      if (customStyle.length > 0) {
        const parts = [customStyle];
        if (charNuance && !customStyle.toLowerCase().includes(charNuance.toLowerCase())) {
          parts.push(`Character voice nuance: ${charNuance}.`);
        }
        if (
          containsTags &&
          !customStyle.toLowerCase().includes('angle bracket') &&
          !customStyle.toLowerCase().includes('expression tag')
        ) {
          parts.push('Perform the expression tags in angle brackets as sounds, never read them aloud.');
        }
        combinedStyle = parts.join(' ');
      } else {
        const safeSpeed =
          typeof speed === 'number' && Number.isFinite(speed)
            ? Math.max(0.7, Math.min(1.2, speed))
            : 0.92;
        const paceDescriptor =
          safeSpeed <= 0.84
            ? 'slow, calm, contemplative storytelling pace with clear natural pauses'
            : safeSpeed <= 0.94
              ? 'relaxed, warm conversational storytelling pace with natural breathing pauses'
              : 'lively, clear conversational narration pace';
        combinedStyle = [
          `Speak in natural, conversational ${langMeta.name}, ${paceDescriptor}.`,
          charNuance ? `Character delivery: ${charNuance}.` : '',
          containsTags
            ? 'Pause briefly at "...". Perform the expression tags in angle brackets as sounds, never read them aloud.'
            : '',
        ]
          .filter(Boolean)
          .join(' ');
      }

      if (cleanItems.length > 1) {
        combinedStyle = `${combinedStyle} SEPARATE CLIPS PACING: The script has ${cleanItems.length} independent lines separated by blank paragraphs and "...". Leave a clear, completely silent pause of about 1.4 seconds between every separated paragraph so each line is cleanly separated. Keep natural energy on every line and never read "..." aloud.`.slice(
          0,
          1900,
        );
      } else {
        combinedStyle = combinedStyle.slice(0, 1600);
      }

      const preferredModel: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts' =
        containsTags
          ? 'gemini-3.8-flash-tts'
          : model === 'gemini-3.8-flash-lite-tts'
            ? 'gemini-3.8-flash-lite-tts'
            : 'gemini-3.8-flash-tts';

      const batchTextPayload =
        cleanItems.length === 1 ? cleanItems[0].text : joinedForLength;

      const { response, modelUsed } = await generateTtsWithFallback(
        {
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: batchTextPayload,
                  speechMetadata: {
                    style: combinedStyle,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: selectedVoice },
              },
            },
          },
        },
        preferredModel,
      );

      const base64Audio =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        throw new Error('Gemini Speech TTS tidak mengembalikan data audio.');
      }

      const wavBuffer = Buffer.from(base64Audio, 'base64');
      const batchStamp = Date.now();

      // Single item fast path (no splitting needed)
      if (cleanItems.length === 1) {
        const only = cleanItems[0];
        const safeName = `${sanitizeSlug(only.lineId)}_gem_${batchStamp}.wav`;
        const targetPath = resolveConfinedPath(AUDIO_DIR, safeName);
        if (!targetPath) {
          res.status(400).json({ error: 'Gagal menyusun path audio.' });
          return;
        }
        fs.writeFileSync(targetPath, wavBuffer);
        const durationSec = await probeAudioDuration(targetPath);
        res.json({
          results: [
            {
              lineId: only.lineId,
              audioUrl: `/api/workspace/audio/${safeName}`,
              audioFile: `assets/audio/${safeName}`,
              durationSec,
              provider: 'gemini_tts' as const,
              modelUsed,
              voiceName: selectedVoice,
            },
          ],
          modelUsed,
          voiceName: selectedVoice,
          splitMethod: 'single',
        });
        return;
      }

      // Multi-item batch: save temp WAV, detect silence pauses, split cleanly per line
      const tempName = `gem_batch_${batchStamp}_${crypto.randomBytes(4).toString('hex')}.wav`;
      tempBatchWavPath = resolveConfinedPath(TMP_DIR, tempName);
      if (!tempBatchWavPath) {
        throw new Error('Gagal menyiapkan file sementara batch audio.');
      }
      fs.writeFileSync(tempBatchWavPath, wavBuffer);

      const totalDur = await probeAudioDuration(tempBatchWavPath);
      let silences = await detectWavSilences(tempBatchWavPath, -32, 0.32);
      const internalCountStrict = silences.filter(
        (s) => s.mid > 0.25 && s.mid < totalDur - 0.25,
      ).length;
      if (internalCountStrict < cleanItems.length - 1) {
        const relaxedSilences = await detectWavSilences(tempBatchWavPath, -26, 0.2);
        if (relaxedSilences.length > silences.length) {
          silences = relaxedSilences;
        }
      }

      const { segments, splitMethod } = computeBatchSplitBounds(
        totalDur,
        cleanItems.map((it) => it.text),
        silences,
      );

      const results: Array<{
        lineId: string;
        audioUrl: string;
        audioFile: string;
        durationSec: number;
        provider: 'gemini_tts';
        modelUsed: string;
        voiceName: string;
      }> = [];

      for (let i = 0; i < cleanItems.length; i++) {
        const item = cleanItems[i];
        const seg = segments[i];
        const segDur = Math.max(0.15, seg.end - seg.start);
        const safeName = `${sanitizeSlug(item.lineId)}_gem_${batchStamp}_${i}.wav`;
        const targetPath = resolveConfinedPath(AUDIO_DIR, safeName);
        if (!targetPath) {
          throw new Error(`Gagal menyusun path audio untuk ${item.lineId}.`);
        }

        const fadeOutStart = Math.max(0.02, segDur - 0.02);
        const trimFilter = `atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.015,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.02`;
        await runFfmpeg(
          [
            '-y',
            '-hide_banner',
            '-i',
            tempBatchWavPath,
            '-af',
            trimFilter,
            '-acodec',
            'pcm_s16le',
            '-ar',
            '24000',
            '-ac',
            '1',
            targetPath,
          ],
          30_000,
          `split_${item.lineId}`,
        );

        const durationSec = await probeAudioDuration(targetPath);
        results.push({
          lineId: item.lineId,
          audioUrl: `/api/workspace/audio/${safeName}`,
          audioFile: `assets/audio/${safeName}`,
          durationSec,
          provider: 'gemini_tts',
          modelUsed,
          voiceName: selectedVoice,
        });
      }

      res.json({
        results,
        modelUsed,
        voiceName: selectedVoice,
        splitMethod,
        totalDurationSec: totalDur,
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal membuat batch audio VO via Gemini Speech (AI Studio TTS).',
      );
      const isRateLimited = isRetryableGeminiError(err);
      res.status(isRateLimited ? 429 : 500).json({
        error: message,
        ...(isRateLimited ? { retryAfterSec: 20 } : {}),
      });
    } finally {
      if (tempBatchWavPath && fs.existsSync(tempBatchWavPath)) {
        try {
          fs.unlinkSync(tempBatchWavPath);
        } catch {
          // Ignore temp cleanup failure
        }
      }
    }
  });

  // 9b. Auto-inject expressive vocal tags (<gasp>, <chuckle>, <cheer>, <pff>, <tsk>) + craft Gemini Speech Style Instruction
  app.post('/api/gemini/enhance-vo-script', async (req: Request, res: Response) => {
    try {
      const { project, topicHint = '' } = req.body ?? {};
      if (!project || !Array.isArray(project.scenes) || project.scenes.length === 0) {
        res.status(400).json({ error: 'Proyek belum memiliki adegan untuk diperkaya dengan tag ekspresi.' });
        return;
      }

      const langCode = resolveStoryLanguage(project.language);
      const langMeta = STORY_LANGUAGE_CONFIG[langCode];
      const deliveryStyle =
        project.delivery_style === 'story' || project.delivery_style === 'education'
          ? project.delivery_style
          : 'auto';

      const sourcePayload = {
        project_title: String(project.project_title || ''),
        story_idea: String(project.story_idea || '').slice(0, 400),
        topic_hint: String(topicHint || '').trim(),
        hook_text: String(project.hook_tts?.text || ''),
        lines: project.scenes.flatMap(
          (sc: { scene_id: string; badge?: string; lines?: Array<{ line_id: string; speaker?: string; text: string }> }) =>
            (Array.isArray(sc.lines) ? sc.lines : []).map((ln) => ({
              line_id: ln.line_id,
              scene_id: sc.scene_id,
              speaker: ln.speaker || 'char_a',
              text: ln.text || '',
            })),
        ),
      };

      const defaultStyleTemplate = buildDefaultGeminiStyleInstructionServer(
        langMeta,
        String(topicHint || project.project_title || '').trim(),
        deliveryStyle,
      );

      const response = await generateTextWithFallback({
        contents: `You are an expert voice-over director preparing a storytelling script for Google AI Studio Gemini Speech (gemini-3.8-flash-tts).

TASK:
1. Keep every line strictly in ${langMeta.name} (${langMeta.code.toUpperCase()}) with identical meaning, character names, and exact "line_id" values.
2. Polish spoken flow so it sounds super warm, conversational, and alive (add brief "..." pauses and natural spoken interjections only where fitting, never distort facts).
3. Weave natural angle-bracket vocal expression tags sparingly at genuine emotional beats (about 1 tag every 1-2 lines, never spam multiple tags in one short sentence):
   - <gasp> (surprise, awe, dramatic reveal)
   - <chuckle> (warm amusement, light humor, ironic smile)
   - <cheer> (excitement, amazement, inspiring peak)
   - <pff> (playful disbelief, modest contrast, lighthearted sigh)
   - <tsk> (curious irony, playful scolding, surprising twist)
   - <laugh> or <breath> (light laugh or dramatic breath before climax)
   Always write the tags in lowercase English inside angle brackets (e.g. <gasp>, <chuckle>, <cheer>, <pff>, <tsk>).
4. Generate a rich, tailored "gemini_tts_style" instruction in English modeled on this exact structure (customize the tone/genre to fit this project's actual subject):
   "${defaultStyleTemplate}"

Return valid JSON matching the schema.

Source Script:
${JSON.stringify(sourcePayload)}`,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          maxOutputTokens: 24576,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              gemini_tts_style: { type: Type.STRING },
              hook_text: { type: Type.STRING },
              lines: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    line_id: { type: Type.STRING },
                    text: { type: Type.STRING },
                  },
                  required: ['line_id', 'text'],
                },
              },
            },
            required: ['gemini_tts_style', 'hook_text', 'lines'],
          },
        },
      });

      const raw = (response.text ?? '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
      const parsed = JSON.parse(raw || '{}');
      res.json({
        gemini_tts_style:
          typeof parsed.gemini_tts_style === 'string' && parsed.gemini_tts_style.trim().length > 20
            ? parsed.gemini_tts_style.trim()
            : defaultStyleTemplate,
        hook_text:
          typeof parsed.hook_text === 'string' && parsed.hook_text.trim()
            ? parsed.hook_text.trim()
            : String(project.hook_tts?.text || ''),
        lines: Array.isArray(parsed.lines) ? parsed.lines : [],
      });
    } catch (err) {
      const message = formatGeminiError(
        err,
        'Gagal menyusun tag ekspresi & Style Instruction dengan Gemini.',
      );
      res.status(isRetryableGeminiError(err) ? 429 : 500).json({ error: message });
    }
  });

  // 10. Server-side FFmpeg Video Renderer (.mp4 assembly with Ken Burns, Badge, Watermark, Subtitles & Audio)
  type RenderJobStatus = 'queued' | 'running' | 'completed' | 'failed';
  interface RenderJobResultPayload {
    videoUrl: string;
    filename: string;
    durationSec: number;
    fileSizeBytes: number;
    scenesRendered: number;
    aspectRatio: '16:9' | '9:16';
    audioLinesUsed: number;
    silentLinesCount: number;
    totalLinesRendered: number;
    sfxUsedCount: number;
  }
  interface RenderJobRecord {
    jobId: string;
    status: RenderJobStatus;
    percent: number;
    stageLabel: string;
    createdAt: number;
    updatedAt: number;
    result?: RenderJobResultPayload;
    error?: string;
  }
  const renderJobs = new Map<string, RenderJobRecord>();
  const renderJobWaiters = new Map<string, Set<() => void>>();

  const notifyRenderJobWaiters = (jobId: string) => {
    const waiters = renderJobWaiters.get(jobId);
    if (!waiters || waiters.size === 0) return;
    renderJobWaiters.delete(jobId);
    for (const wake of waiters) {
      try {
        wake();
      } catch {
        // Ignore individual waiter notification errors
      }
    }
  };

  const cleanupExpiredRenderJobs = () => {
    const cutoff = Date.now() - 60 * 60 * 1000;
    for (const [id, job] of renderJobs.entries()) {
      if (job.updatedAt < cutoff && (job.status === 'completed' || job.status === 'failed')) {
        renderJobs.delete(id);
        renderJobWaiters.delete(id);
      }
    }
  };

  class RenderValidationError extends Error {}

  const runVideoRenderPipeline = async (
    body: Record<string, unknown>,
    jobId: string,
    onProgress?: (percent: number, stageLabel: string) => void,
  ): Promise<RenderJobResultPayload> => {
    const isFfmpegReady = await ensureFfmpegReady();
    await sfxInitPromise;
    if (!isFfmpegReady) {
      throw new RenderValidationError('FFmpeg tidak tersedia di server ini.');
    }

    const {
      project: rawProject,
      selectedSceneIds,
      includeHook = false,
      showSubtitles = true,
      showBadge = true,
      showWatermark = true,
      includeSfx = true,
      previewMaxSec,
    } = body ?? {};

    const project = rawProject as Record<string, unknown> | undefined;
    if (!project || !Array.isArray(project.scenes) || project.scenes.length === 0) {
      throw new RenderValidationError('Minimal 1 adegan diperlukan untuk render.');
    }

    const previewCapSec =
      typeof previewMaxSec === 'number' && Number.isFinite(previewMaxSec) && previewMaxSec >= 5
        ? Math.min(45, previewMaxSec)
        : undefined;

    const rawDirector = (project.video_director || {}) as Partial<VideoDirectorSettings>;
    const directorEnabled = Boolean(rawDirector.enabled);
    const directorTheme = resolveConcreteTheme(
      rawDirector,
      typeof project.delivery_style === 'string' ? project.delivery_style : undefined,
    );
    const directorThemeHex = getThemeAccentHex(directorTheme);
    const directorIntensity =
      rawDirector.intensity === 'subtle' || rawDirector.intensity === 'dynamic'
        ? rawDirector.intensity
        : 'normal';
    const directorEffectVolMult =
      rawDirector.effect_volume === 'soft'
        ? 0.58
        : rawDirector.effect_volume === 'loud'
          ? 1.28
          : 0.92;
    const directorPlanMap = new Map<string, VideoDirectorItem>();
    if (Array.isArray(rawDirector.plan_items)) {
      for (const item of rawDirector.plan_items) {
        if (item && typeof item.scene_id === 'string') {
          directorPlanMap.set(item.scene_id, item);
        }
      }
    }

    const rawBgm = (project.video_bgm || {}) as Partial<VideoBgmConfig>;
    const rawSubtitleStyle = (project.subtitle_style || {}) as Partial<VideoSubtitleStyle>;
    const resolveBgmSourcePath = (url?: string): string | null => {
      if (!url || typeof url !== 'string') return null;
      const clean = url.split('?')[0].split('#')[0];
      if (!clean.startsWith('/api/workspace/bgm/')) return null;
      const fname = clean.slice('/api/workspace/bgm/'.length);
      const resolved = resolveConfinedPath(BGM_DIR, fname);
      return resolved && fs.existsSync(resolved) ? resolved : null;
    };
    const bgmSourcePath = resolveBgmSourcePath(rawBgm.audio_url);

    interface RenderInputScene {
      scene_id: string;
      track?: string;
      badge?: string;
      sfx_id?: string;
      sfx_timing?: string;
      sfx_volume?: number;
      image_url?: string;
      media_type?: string;
      camera_motion?: string;
      primary_speaker?: string;
      is_text_card?: boolean;
      text_card_headline?: string;
      text_card_style?: string;
      extra_images?: Array<{
        image_url?: string;
        media_type?: string;
        camera_motion?: string;
        speaker?: string;
        line_id?: string;
        is_text_card?: boolean;
        text_card_headline?: string;
        text_card_style?: string;
      }>;
      lines?: Array<{
        line_id?: string;
        speaker?: string;
        text: string;
        audio_url?: string;
        duration_sec?: number;
      }>;
    }

    const allProjectScenes = project.scenes as RenderInputScene[];
    const scenesToRender: RenderInputScene[] =
      Array.isArray(selectedSceneIds) && selectedSceneIds.length > 0
        ? selectedSceneIds
            .map((id: string) => allProjectScenes.find((s) => s.scene_id === id))
            .filter((s): s is RenderInputScene => Boolean(s))
        : allProjectScenes.filter((s) => s.track === 'main_spine');

    if (scenesToRender.length === 0) {
      throw new RenderValidationError('Tidak ada adegan yang cocok untuk dirender.');
    }

    const jobDir = path.resolve(TMP_DIR, `job_${jobId}`);
    fs.mkdirSync(jobDir, { recursive: true });

    try {
      const resolvedFfmpeg = await resolveFfmpegBinary();
      const projectLang = resolveStoryLanguage(project.language);
      const langMeta = STORY_LANGUAGE_CONFIG[projectLang];
      const fontPath = findSystemFont(projectLang);
      const watermarkText = String(project.channel_watermark || '').trim();
      const rawRatio = body.aspectRatio || project.aspect_ratio;
      const aspectRatio: '16:9' | '9:16' = rawRatio === '9:16' ? '9:16' : '16:9';
      const isVertical = aspectRatio === '9:16';
      const outW = isVertical ? 720 : 1280;
      const outH = isVertical ? 1280 : 720;
      const segmentFiles: string[] = [];
      let totalDuration = 0;
      let audioLinesUsed = 0;
      let silentLinesCount = 0;
      let sfxUsedCount = 0;

      type RenderShotSpec = {
        imageUrl?: string;
        mediaType?: 'image' | 'video';
        motion: string;
        speaker?: string;
        line_id?: string;
        is_text_card?: boolean;
        text_card_headline?: string;
        text_card_style?: string;
      };
      type RenderLineSpec = {
        line_id?: string;
        speaker?: string;
        text: string;
        audio_url?: string;
        duration_sec?: number;
      };

      const renderItems: Array<{
        id: string;
        shots: RenderShotSpec[];
        badge: string;
        sfx_id?: string;
        sfx_timing?: 'start' | 'middle' | 'end';
        sfx_volume?: number;
        lines: RenderLineSpec[];
        director?: VideoDirectorItem;
      }> = [];

      const extractSceneShots = (scene: RenderInputScene): RenderShotSpec[] => {
        const defaultMotion = String(scene.camera_motion || 'slow_zoom_in');
        const firstVisualLine = scene.lines?.find((l) => l.speaker && l.speaker !== 'narrator');
        const shot1Speaker =
          typeof scene.primary_speaker === 'string' &&
          scene.primary_speaker.trim() &&
          scene.primary_speaker.trim() !== 'narrator'
            ? scene.primary_speaker.trim()
            : firstVisualLine?.speaker;
        const list: RenderShotSpec[] = [];
        if (scene.image_url) {
          list.push({
            imageUrl: scene.image_url,
            ...(scene.media_type === 'video' ? { mediaType: 'video' as const } : {}),
            motion: defaultMotion,
            ...(shot1Speaker ? { speaker: shot1Speaker } : {}),
            ...(scene.is_text_card
              ? {
                  is_text_card: true,
                  text_card_headline: scene.text_card_headline,
                  text_card_style: scene.text_card_style,
                }
              : {}),
          });
        }
        if (Array.isArray(scene.extra_images)) {
          for (const extra of scene.extra_images) {
            if (extra && extra.image_url) {
              list.push({
                imageUrl: extra.image_url,
                ...(extra.media_type === 'video' ? { mediaType: 'video' as const } : {}),
                motion: String(extra.camera_motion || defaultMotion),
                ...(extra.speaker ? { speaker: String(extra.speaker) } : {}),
                ...(extra.line_id ? { line_id: String(extra.line_id) } : {}),
                ...(extra.is_text_card
                  ? {
                      is_text_card: true,
                      text_card_headline: extra.text_card_headline,
                      text_card_style: extra.text_card_style,
                    }
                  : {}),
              });
            }
          }
        }
        return list;
      };

      const buildServerSceneShotTimeline = <T extends { path: string; motion: string; speaker?: string; line_id?: string }>(
        lines: RenderLineSpec[],
        shots: T[],
        lineDurations: number[],
      ): Array<{ shot: T; duration: number }> => {
        const N = lines.length;
        const M = shots.length;
        if (N === 0 || M === 0) return [];

        const safeDurations = lines.map((_, idx) =>
          Math.max(0.4, Number.isFinite(lineDurations[idx]) ? lineDurations[idx] : 2.5),
        );

        if (M === 1) {
          const totalDur = safeDurations.reduce((a, b) => a + b, 0);
          return [{ shot: shots[0], duration: totalDur }];
        }

        if (N === 1) {
          const total = safeDurations[0];
          const perShot = total / M;
          return shots.map((shot) => ({ shot, duration: perShot }));
        }

        const lineVisualSpeakers = new Set(
          lines
            .map((l) => l.speaker)
            .filter((sp): sp is string => Boolean(sp && sp !== 'narrator')),
        );
        const shotSpeakersMatchingLines = new Set(
          shots
            .map((s) => s.speaker)
            .filter((sp): sp is string => Boolean(sp && sp !== 'narrator' && lineVisualSpeakers.has(sp))),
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

          for (let lIdx = 0; lIdx < N; lIdx++) {
            const lineId = lines[lIdx]?.line_id;
            if (!lineId) continue;
            const exactIdx = shots.findIndex((s) => s.line_id === lineId);
            if (exactIdx >= 0) {
              assignedShot[lIdx] = exactIdx;
              usedShots.add(exactIdx);
            }
          }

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

        const merged: Array<{
          shot: T;
          duration: number;
        }> = [];
        for (let lIdx = 0; lIdx < N; lIdx++) {
          const shotIndices = lineShotLists[lIdx];
          const subDur = safeDurations[lIdx] / Math.max(1, shotIndices.length);
          for (const sIdx of shotIndices) {
            const shotObj = shots[sIdx] || shots[0];
            const prev = merged[merged.length - 1];
            if (prev && prev.shot.path === shotObj.path && prev.shot.motion === shotObj.motion) {
              prev.duration += subDur;
            } else {
              merged.push({ shot: shotObj, duration: subDur });
            }
          }
        }
        return merged;
      };

      const hookTts = project.hook_tts as {
        text?: string;
        speaker?: string;
        audio_url?: string;
        duration_sec?: number;
        image_url?: string;
      } | undefined;
      if (includeHook && hookTts?.text) {
        const firstSceneShots = scenesToRender[0]
          ? extractSceneShots(scenesToRender[0])
          : [];
        renderItems.push({
          id: 'hook_intro',
          shots: hookTts.image_url
            ? [{
                imageUrl: hookTts.image_url,
                motion: 'slow_zoom_in',
                speaker: hookTts.speaker,
              }]
            : firstSceneShots[0]
              ? [{
                  imageUrl: firstSceneShots[0].imageUrl,
                  ...(firstSceneShots[0].mediaType ? { mediaType: firstSceneShots[0].mediaType } : {}),
                  motion: 'slow_zoom_in',
                  speaker: hookTts.speaker,
                }]
              : [],
          badge: langMeta.hookBadge,
          lines: [
            {
              line_id: 'hook_tts',
              speaker: String(hookTts.speaker || 'char_a'),
              text: String(hookTts.text),
              audio_url: hookTts.audio_url,
              duration_sec: hookTts.duration_sec,
            },
          ],
        });
      }

      const autoFallbackTransitions = ['fade', 'fadewhite', 'wiperight', 'circleopen', 'slideleft', 'dissolve'] as const;
      for (let sIdx = 0; sIdx < scenesToRender.length; sIdx++) {
        const scene = scenesToRender[sIdx];
        const planned = directorPlanMap.get(String(scene.scene_id));
        const fallbackDir: VideoDirectorItem | undefined = directorEnabled
          ? {
              scene_id: String(scene.scene_id),
              transition: autoFallbackTransitions[sIdx % autoFallbackTransitions.length],
              room_ambience: true,
              micro_sfx: [sIdx === 0 ? 'sub_drop' : sIdx % 2 === 0 ? 'whoosh' : 'tap_soft'],
              camera_shake: false,
            }
          : undefined;
        renderItems.push({
          id: String(scene.scene_id),
          shots: extractSceneShots(scene),
          badge: String(scene.badge || ''),
          sfx_id: normalizeSfxId(scene.sfx_id),
          sfx_timing: normalizeSfxTiming(scene.sfx_timing),
          sfx_volume:
            typeof scene.sfx_volume === 'number' && Number.isFinite(scene.sfx_volume)
              ? Math.max(0.15, Math.min(1, scene.sfx_volume))
              : 0.76,
          lines: Array.isArray(scene.lines) ? scene.lines : [],
          director: planned || fallbackDir,
        });
      }

      if (previewCapSec) {
        // Keep only the opening segments needed to fill the fast preview duration
        let accEst = 0;
        let keepCount = 0;
        for (const it of renderItems) {
          keepCount += 1;
          const estDur = it.lines.reduce(
            (s, l) => s + (typeof l.duration_sec === 'number' && l.duration_sec > 0 ? l.duration_sec : 3.4),
            0,
          );
          accEst += Math.max(3.0, estDur);
          if (accEst >= previewCapSec + 2.5) break;
        }
        if (keepCount < renderItems.length) {
          renderItems.splice(keepCount);
        }
      }

      onProgress?.(
        4,
        previewCapSec
          ? `Menyiapkan Preview cepat ${previewCapSec} dtk (${renderItems.length} segmen)...`
          : `Menyiapkan ${renderItems.length} segmen adegan...`,
      );

      const sceneCrossfadeDur = directorEnabled && rawDirector.enable_transitions_motion !== false ? 0.55 : 0.75;

      const mergeShotClipsWithXfade = async (
        inputFiles: string[],
        fadeDur: number,
        outFile: string,
        prefix: string,
        fps: number,
        passIdx = 0,
      ): Promise<string> => {
        if (inputFiles.length === 0) {
          throw new Error('Tidak ada klip shot untuk digabungkan.');
        }
        if (inputFiles.length === 1) {
          return inputFiles[0];
        }
        const chunkSize = 5;
        if (inputFiles.length > chunkSize) {
          const reduced: string[] = [];
          for (let c = 0; c < inputFiles.length; c += chunkSize) {
            const slice = inputFiles.slice(c, c + chunkSize);
            if (slice.length === 1) {
              reduced.push(slice[0]);
            } else {
              const chunkOut = path.resolve(
                jobDir,
                `${prefix}_p${passIdx}_c${reduced.length}.mp4`,
              );
              await mergeShotClipsWithXfade(
                slice,
                fadeDur,
                chunkOut,
                `${prefix}_p${passIdx}_c${reduced.length}`,
                fps,
                passIdx + 1,
              );
              reduced.push(chunkOut);
            }
          }
          return mergeShotClipsWithXfade(
            reduced,
            fadeDur,
            outFile,
            prefix,
            fps,
            passIdx + 1,
          );
        }

        const durs = await Promise.all(inputFiles.map((f) => probeMediaExactDuration(f)));
        const args: string[] = ['-y', '-threads', '2', '-filter_threads', '2', '-filter_complex_threads', '2'];
        for (const f of inputFiles) {
          args.push('-i', f);
        }
        const filterParts: string[] = [];
        for (let k = 0; k < inputFiles.length; k++) {
          filterParts.push(`[${k}:v]settb=AVTB,fps=${fps},format=yuv420p[v${k}]`);
        }
        let runningDur = durs[0];
        let prevLabel = '[v0]';
        for (let k = 1; k < inputFiles.length; k++) {
          const nextDur = durs[k];
          const safeFade = Math.min(fadeDur, Math.max(0.08, Math.min(runningDur, nextDur) * 0.45));
          const offset = Math.max(0.04, runningDur - safeFade);
          const outLabel = k === inputFiles.length - 1 ? '[vout]' : `[vx${k}]`;
          filterParts.push(
            `${prevLabel}[v${k}]xfade=transition=fade:duration=${safeFade.toFixed(3)}:offset=${offset.toFixed(3)}${outLabel}`,
          );
          prevLabel = outLabel;
          runningDur = offset + nextDur;
        }
        args.push(
          '-filter_complex',
          filterParts.join(';'),
          '-map',
          '[vout]',
          '-an',
          '-c:v',
          'libx264',
          '-profile:v',
          'main',
          '-level',
          '3.1',
          '-preset',
          'ultrafast',
          '-crf',
          '18',
          '-x264-params',
          'rc-lookahead=10:ref=1:threads=2',
          '-pix_fmt',
          'yuv420p',
          '-video_track_timescale',
          '90000',
          '-r',
          String(fps),
          outFile,
        );
        await runFfmpeg(args, 480000, `gabung shot ${prefix}`);
        return outFile;
      };

      const mergeSegmentsWithXfade = async (
        inputFiles: string[],
        fadeDur: number,
        outFile: string,
        fps: number,
        isFinalOutput = true,
        passIdx = 0,
        transitions?: string[],
      ): Promise<string> => {
        if (inputFiles.length === 0) {
          throw new Error('Tidak ada segmen video untuk digabungkan.');
        }
        if (inputFiles.length === 1) {
          if (isFinalOutput && inputFiles[0] !== outFile) {
            await runFfmpeg([
              '-y',
              '-i',
              inputFiles[0],
              '-c:v',
              'copy',
              '-c:a',
              'aac',
              '-ar',
              '44100',
              '-ac',
              '2',
              '-b:a',
              '128k',
              '-movflags',
              '+faststart',
              outFile,
            ]);
          }
          return outFile;
        }

        const chunkSize = 3;
        if (inputFiles.length > chunkSize) {
          const reduced: string[] = [];
          const reducedTransitions: string[] = [];
          const totalChunks = Math.ceil(inputFiles.length / chunkSize);
          for (let c = 0; c < inputFiles.length; c += chunkSize) {
            const slice = inputFiles.slice(c, c + chunkSize);
            const sliceTrans = transitions ? transitions.slice(c, c + chunkSize) : undefined;
            if (slice.length === 1) {
              reduced.push(slice[0]);
              reducedTransitions.push(sliceTrans?.[0] || 'fade');
            } else {
              const chunkIndex = Math.floor(c / chunkSize) + 1;
              onProgress?.(
                Math.min(93, 86 + Math.round((chunkIndex / (totalChunks + 1)) * 6)),
                `Menggabungkan segmen bagian ${chunkIndex}/${totalChunks}...`,
              );
              const chunkOut = path.resolve(
                jobDir,
                `segmerge_p${passIdx}_c${reduced.length}.mp4`,
              );
              await mergeSegmentsWithXfade(
                slice,
                fadeDur,
                chunkOut,
                fps,
                false,
                passIdx + 1,
                sliceTrans,
              );
              reduced.push(chunkOut);
              reducedTransitions.push(sliceTrans?.[0] || 'fade');
            }
          }
          return mergeSegmentsWithXfade(
            reduced,
            fadeDur,
            outFile,
            fps,
            isFinalOutput,
            passIdx + 1,
            reducedTransitions,
          );
        }

        const durs = await Promise.all(inputFiles.map((f) => probeMediaExactDuration(f)));
        const args: string[] = ['-y', '-threads', '2', '-filter_threads', '2', '-filter_complex_threads', '2'];
        for (const f of inputFiles) {
          args.push('-i', f);
        }
        const filterParts: string[] = [];
        for (let k = 0; k < inputFiles.length; k++) {
          filterParts.push(`[${k}:v]settb=AVTB,fps=${fps},format=yuv420p[v${k}]`);
          filterParts.push(`[${k}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${k}]`);
        }
        let runningDur = durs[0];
        let prevV = '[v0]';
        let prevA = '[a0]';
        for (let k = 1; k < inputFiles.length; k++) {
          const nextDur = durs[k];
          const safeFade = Math.min(fadeDur, Math.max(0.08, Math.min(runningDur, nextDur) * 0.45));
          const offset = Math.max(0.04, runningDur - safeFade);
          const outV = k === inputFiles.length - 1 ? '[vout]' : `[vx${k}]`;
          const outA = k === inputFiles.length - 1 ? '[aout]' : `[ax${k}]`;
          const transName = normalizeTransitionId(transitions?.[k] || 'fade');
          filterParts.push(
            `${prevV}[v${k}]xfade=transition=${transName}:duration=${safeFade.toFixed(3)}:offset=${offset.toFixed(3)}${outV}`,
          );
          filterParts.push(
            `${prevA}[a${k}]acrossfade=d=${safeFade.toFixed(3)}:c1=qsin:c2=qsin${outA}`,
          );
          prevV = outV;
          prevA = outA;
          runningDur = offset + nextDur;
        }
        args.push(
          '-filter_complex',
          filterParts.join(';'),
          '-map',
          '[vout]',
          '-map',
          '[aout]',
          '-c:v',
          'libx264',
          '-profile:v',
          'main',
          '-level',
          '3.1',
          '-preset',
          isFinalOutput ? 'superfast' : 'ultrafast',
          '-crf',
          isFinalOutput ? '24' : '18',
          ...(isFinalOutput
            ? ['-maxrate', '1150k', '-bufsize', '2300k', '-x264-params', 'rc-lookahead=16:threads=2']
            : ['-x264-params', 'rc-lookahead=10:ref=1:threads=2']),
          '-pix_fmt',
          'yuv420p',
          '-video_track_timescale',
          '90000',
          '-r',
          String(fps),
          '-c:a',
          'aac',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-b:a',
          isFinalOutput ? '96k' : '128k',
        );
        if (isFinalOutput) {
          args.push('-movflags', '+faststart');
        }
        args.push(outFile);
        const expectedDur = Math.max(1, runningDur);
        let lastXfadePct = -1;
        await runFfmpeg(
          args,
          900000,
          isFinalOutput ? 'finalisasi xfade MP4' : `gabung chunk segmen pass ${passIdx + 1}`,
          isFinalOutput
            ? (sec) => {
                const ratio = Math.max(0, Math.min(0.99, sec / expectedDur));
                const pct = 92 + Math.round(ratio * 7);
                if (pct !== lastXfadePct) {
                  lastXfadePct = pct;
                  onProgress?.(
                    pct,
                    `Finalisasi transisi halus MP4 (${Math.round(ratio * 100)}%)...`,
                  );
                }
              }
            : undefined,
        );
        return outFile;
      };

      const buildStaticScaleFilters = (): string[] => [
        `scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=lanczos`,
        `crop=${outW}:${outH}`,
        'setsar=1',
        'format=yuv420p',
      ];

      const ffmpegBin = resolvedFfmpeg?.bin || 'ffmpeg';

      const decodeCoverImageRgb15x = (
        imagePath: string,
        srcW: number,
        srcH: number,
      ): Promise<Buffer> =>
        new Promise((resolve, reject) => {
          const proc = spawn(
            ffmpegBin,
            [
              '-y',
              '-loglevel',
              'error',
              '-i',
              imagePath,
              '-vf',
              `scale=${srcW}:${srcH}:force_original_aspect_ratio=increase:flags=lanczos,crop=${srcW}:${srcH}`,
              '-frames:v',
              '1',
              '-f',
              'rawvideo',
              '-pix_fmt',
              'rgb24',
              'pipe:1',
            ],
            { stdio: ['ignore', 'pipe', 'pipe'] },
          );
          const chunks: Buffer[] = [];
          let stderr = '';
          proc.stdout.on('data', (chunk: Buffer) => chunks.push(chunk));
          proc.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf-8');
          });
          proc.on('error', reject);
          proc.on('close', (code) => {
            if (code !== 0) {
              reject(new Error(`Gagal decode gambar Ken Burns: ${stderr.trim() || `exit ${code}`}`));
              return;
            }
            const buf = Buffer.concat(chunks);
            const expected = srcW * srcH * 3;
            if (buf.length < expected) {
              reject(
                new Error(
                  `Ukuran frame decode tidak sesuai (${buf.length} < ${expected} bytes).`,
                ),
              );
              return;
            }
            resolve(buf.subarray(0, expected));
          });
        });

      const renderSubpixelKenBurnsClip = async (params: {
        imagePath: string;
        motion: string;
        frames: number;
        fps: number;
        ffmpegOutputArgs: string[];
        stageHint: string;
        timeoutMs?: number;
        cameraShake?: boolean;
      }): Promise<void> => {
        const {
          imagePath,
          motion,
          frames,
          fps,
          ffmpegOutputArgs,
          stageHint,
          timeoutMs = 480000,
          cameraShake = false,
        } = params;
        const srcW = Math.round(outW * 1.18);
        const srcH = Math.round(outH * 1.18);
        const srcRgb = await decodeCoverImageRgb15x(imagePath, srcW, srcH);

        await new Promise<void>((resolve, reject) => {
          const ff = spawn(
            ffmpegBin,
            [
              '-y',
              '-threads',
              '2',
              '-f',
              'rawvideo',
              '-pix_fmt',
              'rgb24',
              '-s',
              `${outW}x${outH}`,
              '-r',
              String(fps),
              '-i',
              'pipe:0',
              ...ffmpegOutputArgs,
            ],
            { stdio: ['pipe', 'ignore', 'pipe'] },
          );

          let stderr = '';
          let settled = false;
          let stdinClosed = false;

          const finishErr = (err: Error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(err);
          };

          const timer = setTimeout(() => {
            try {
              ff.kill('SIGKILL');
            } catch {
              // ignore kill errors
            }
            finishErr(new Error(`Timeout FFmpeg saat ${stageHint}`));
          }, timeoutMs);

          ff.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString('utf-8');
          });
          ff.stdin.on('error', () => {
            stdinClosed = true;
          });
          ff.stdin.on('close', () => {
            stdinClosed = true;
          });
          ff.on('error', (err) => finishErr(err));
          ff.on('close', (code) => {
            clearTimeout(timer);
            if (settled) return;
            settled = true;
            if (code === 0) {
              resolve();
            } else {
              const tail = stderr.trim().split('\n').slice(-6).join(' | ');
              reject(
                new Error(
                  `FFmpeg gagal saat ${stageHint} (kode ${code}): ${tail || 'unknown error'}`,
                ),
              );
            }
          });

          (async () => {
            const buf0 = Buffer.allocUnsafe(outW * outH * 3);
            const buf1 = Buffer.allocUnsafe(outW * outH * 3);
            const p0Col = new Int32Array(outW);
            const fxCol = new Int32Array(outW);
            const ifxCol = new Int32Array(outW);
            const denom = Math.max(1, frames - 1);
            const srcStride = srcW * 3;
            const srcMaxX = srcW - 2;
            const srcMaxY = srcH - 2;

            for (let f = 0; f < frames; f++) {
              if (settled || stdinClosed) break;
              const prog = denom > 0 ? f / denom : 0;

              let z = 1 + 0.08 * prog;
              let cropW = srcW / z;
              let cropH = srcH / z;
              let x0 = (srcW - cropW) * 0.5;
              let y0 = (srcH - cropH) * 0.5;

              if (motion === 'slow_zoom_out') {
                z = 1.08 - 0.08 * prog;
                cropW = srcW / z;
                cropH = srcH / z;
                x0 = (srcW - cropW) * 0.5;
                y0 = (srcH - cropH) * 0.5;
              } else if (motion === 'pan_left') {
                z = 1.08;
                cropW = srcW / z;
                cropH = srcH / z;
                x0 = (srcW - cropW) * (1 - prog);
                y0 = (srcH - cropH) * 0.5;
              } else if (motion === 'pan_right') {
                z = 1.08;
                cropW = srcW / z;
                cropH = srcH / z;
                x0 = (srcW - cropW) * prog;
                y0 = (srcH - cropH) * 0.5;
              }

              // Subtle decaying impact camera shake during opening 0.45s of dramatic shots
              if (cameraShake && f < fps * 0.5) {
                const tSec = f / fps;
                const decay = Math.exp(-tSec * 7.5);
                const amp = Math.min(srcW, srcH) * 0.012 * decay;
                x0 = Math.max(0, Math.min(srcW - cropW, x0 + Math.sin(tSec * 42) * amp));
                y0 = Math.max(0, Math.min(srcH - cropH, y0 + Math.cos(tSec * 37) * amp * 0.8));
              }

              const stepX = cropW / outW;
              const stepY = cropH / outH;

              for (let ox = 0; ox < outW; ox++) {
                const sxFp = Math.round((x0 + (ox + 0.5) * stepX - 0.5) * 256);
                let ix = sxFp >> 8;
                let fx = sxFp & 255;
                if (ix < 0) {
                  ix = 0;
                  fx = 0;
                } else if (ix > srcMaxX) {
                  ix = srcMaxX;
                  fx = 256;
                }
                p0Col[ox] = ix * 3;
                fxCol[ox] = fx;
                ifxCol[ox] = 256 - fx;
              }

              const outBuf = (f & 1) === 0 ? buf0 : buf1;
              let dst = 0;
              for (let oy = 0; oy < outH; oy++) {
                const syFp = Math.round((y0 + (oy + 0.5) * stepY - 0.5) * 256);
                let iy = syFp >> 8;
                let fy = syFp & 255;
                if (iy < 0) {
                  iy = 0;
                  fy = 0;
                } else if (iy > srcMaxY) {
                  iy = srcMaxY;
                  fy = 256;
                }
                const ify = 256 - fy;
                const row0 = iy * srcStride;
                const row1 = row0 + srcStride;
                for (let ox = 0; ox < outW; ox++) {
                  const fx = fxCol[ox];
                  const ifx = ifxCol[ox];
                  const w00 = ifx * ify;
                  const w10 = fx * ify;
                  const w01 = ifx * fy;
                  const w11 = fx * fy;
                  const col = p0Col[ox];
                  const p00 = row0 + col;
                  const p01 = row1 + col;
                  outBuf[dst++] =
                    (srcRgb[p00] * w00 +
                      srcRgb[p00 + 3] * w10 +
                      srcRgb[p01] * w01 +
                      srcRgb[p01 + 3] * w11) >>
                    16;
                  outBuf[dst++] =
                    (srcRgb[p00 + 1] * w00 +
                      srcRgb[p00 + 4] * w10 +
                      srcRgb[p01 + 1] * w01 +
                      srcRgb[p01 + 4] * w11) >>
                    16;
                  outBuf[dst++] =
                    (srcRgb[p00 + 2] * w00 +
                      srcRgb[p00 + 5] * w10 +
                      srcRgb[p01 + 2] * w01 +
                      srcRgb[p01 + 5] * w11) >>
                    16;
                }
              }

              if (!ff.stdin.write(outBuf)) {
                await new Promise<void>((resDrain) => {
                  const done = () => {
                    ff.stdin.off('drain', done);
                    ff.stdin.off('close', done);
                    ff.stdin.off('error', done);
                    resDrain();
                  };
                  ff.stdin.once('drain', done);
                  ff.stdin.once('close', done);
                  ff.stdin.once('error', done);
                });
              } else if ((f & 7) === 7) {
                // Keep Express HTTP status polling responsive on 2-vCPU servers
                await new Promise<void>((resTick) => setImmediate(resTick));
              }
            }
            if (!stdinClosed) {
              ff.stdin.end();
            }
          })().catch((err) => {
            try {
              ff.kill('SIGKILL');
            } catch {
              // ignore
            }
            finishErr(err instanceof Error ? err : new Error(String(err)));
          });
        });
      };

      const prepareVideoShotClip = async (params: {
        videoPath: string;
        frames: number;
        fps: number;
        outMp4: string;
        blurForTextCard?: boolean;
        cameraShake?: boolean;
        stageHint: string;
      }): Promise<void> => {
        const srcDur = await probeMediaExactDuration(params.videoPath);
        const targetDur = Math.max(0.25, params.frames / params.fps);
        const needsLoop = !Number.isFinite(srcDur) || srcDur < targetDur + 0.5;
        const vfParts = [
          'setpts=PTS-STARTPTS',
          `scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=lanczos`,
          `crop=${outW}:${outH}`,
          'setsar=1',
        ];
        if (params.cameraShake) {
          vfParts.push(
            `crop=iw*0.97:ih*0.97:(iw-iw*0.97)*(0.5+0.42*sin(n*0.45)):(ih-ih*0.97)*(0.5+0.38*cos(n*0.37))`,
            `scale=${outW}:${outH}:flags=lanczos`,
          );
        }
        if (params.blurForTextCard) {
          vfParts.push('gblur=sigma=22', 'eq=brightness=-0.22:saturation=0.82');
        }
        vfParts.push(`fps=${params.fps}`, 'format=yuv420p');
        const args: string[] = ['-y'];
        if (needsLoop) {
          args.push('-stream_loop', '-1');
        }
        args.push(
          '-i',
          params.videoPath,
          '-an',
          '-vf',
          vfParts.join(','),
          '-frames:v',
          String(params.frames),
          '-c:v',
          'libx264',
          '-profile:v',
          'main',
          '-level',
          '3.1',
          '-preset',
          'ultrafast',
          '-crf',
          '16',
          '-pix_fmt',
          'yuv420p',
          '-video_track_timescale',
          '90000',
          '-r',
          String(params.fps),
          params.outMp4,
        );
        await runFfmpeg(args, 480000, params.stageHint);
      };

      for (let i = 0; i < renderItems.length; i++) {
        const item = renderItems[i];
        const segPct = 6 + Math.round((i / Math.max(1, renderItems.length)) * 78);
        onProgress?.(segPct, `Merender segmen ${i + 1}/${renderItems.length}: ${item.id}`);
        const segIndex = String(i).padStart(2, '0');
        type ResolvedShot = {
          path: string;
          mediaType: 'image' | 'video';
          motion: string;
          speaker?: string;
          line_id?: string;
          is_text_card?: boolean;
          text_card_headline?: string;
          text_card_style?: string;
        };
        const resolvedShots: ResolvedShot[] = item.shots
          .map((shot): ResolvedShot | null => {
            const resolved = resolveVisualSourcePath(shot.imageUrl, shot.mediaType);
            if (!resolved) return null;
            return {
              path: resolved.path,
              mediaType: resolved.kind,
              motion: shot.motion,
              speaker: shot.speaker,
              line_id: shot.line_id,
              is_text_card: shot.is_text_card,
              text_card_headline: shot.text_card_headline,
              text_card_style: shot.text_card_style,
            };
          })
          .filter((s): s is ResolvedShot => s !== null);

        // Prepare per-line audio tracks & timings (single FFmpeg call per scene instead of N+1 spawns)
        const lineDurs: number[] = [];
        const assLineTimings: Array<{
          start: number;
          end: number;
          text: string;
        }> = [];
        let sceneCursor = 0;

        const linesToUse: RenderLineSpec[] =
          item.lines.length > 0
            ? item.lines
            : [{ text: '', audio_url: undefined }];

        const voInputs: string[] = [];
        const voFilters: string[] = [];
        const voConcatLabels: string[] = [];

        for (let lIdx = 0; lIdx < linesToUse.length; lIdx++) {
          const line = linesToUse[lIdx];
          const audioSrc = resolveAudioSourcePath(line.audio_url);
          let lineDur = 3.5;

          if (audioSrc) {
            audioLinesUsed += 1;
            lineDur = await probeAudioDuration(audioSrc);
            const inIdx = voInputs.length;
            voInputs.push('-i', audioSrc);
            voFilters.push(
              `[${inIdx}:a]aresample=44100,aformat=sample_fmts=s16:channel_layouts=stereo,apad=pad_dur=0.42[vl${lIdx}]`,
            );
            lineDur += 0.42;
          } else {
            silentLinesCount += 1;
            const wordCount = String(line.text || '')
              .trim()
              .split(/\s+/)
              .filter(Boolean).length;
            lineDur = Math.max(2.6, Math.min(8.5, Math.round(wordCount * 0.36 * 10) / 10));
            voFilters.push(
              `anullsrc=r=44100:cl=stereo:d=${lineDur.toFixed(2)},aformat=sample_fmts=s16:channel_layouts=stereo[vl${lIdx}]`,
            );
          }
          voConcatLabels.push(`[vl${lIdx}]`);
          lineDurs.push(lineDur);

          if (showSubtitles && line.text) {
            const cleanSubText = stripVoExpressionTags(String(line.text)).trim();
            if (cleanSubText.length > 0) {
              assLineTimings.push({
                start: sceneCursor,
                end: sceneCursor + lineDur,
                text: cleanSubText,
              });
            }
          }

          sceneCursor += lineDur;
        }

        const sceneVoWav = path.resolve(jobDir, `seg_${segIndex}_vo.wav`);
        if (linesToUse.length > 1) {
          voFilters.push(`${voConcatLabels.join('')}concat=n=${linesToUse.length}:v=0:a=1[voout]`);
        }
        await runFfmpeg([
          '-y',
          '-threads',
          '2',
          ...voInputs,
          '-filter_complex',
          linesToUse.length === 1
            ? voFilters[0].replace(`[vl0]`, `[voout]`)
            : voFilters.join(';'),
          '-map',
          '[voout]',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-c:a',
          'pcm_s16le',
          sceneVoWav,
        ]);

        const isLastSegment = i === renderItems.length - 1;
        const sceneEndPad = !isLastSegment && renderItems.length > 1 ? sceneCrossfadeDur : 0;
        const segTargetDur = sceneCursor + sceneEndPad;

        // Mix Real Recorded Storytelling SFX onto scene audio with automatic VO sidechain ducking (VO always stays crystal clear)
        let sceneAudioWav = sceneVoWav;
        const sfxPath =
          includeSfx !== false ? await resolveSfxSourcePathAsync(item.sfx_id) : null;
        if (sfxPath) {
          const sfxDur = await probeAudioDuration(sfxPath);
          const timing = item.sfx_timing || 'start';
          const isAmbienceLoop =
            Boolean(item.sfx_id && AMBIENCE_SFX_IDS.has(item.sfx_id)) && timing === 'start';
          const defaultPresetVol =
            (item.sfx_id && SFX_DEFAULT_VOLUME_MAP[item.sfx_id]) || (isAmbienceLoop ? 0.24 : 0.36);
          const rawVol = Math.max(0.05, Math.min(1.0, item.sfx_volume ?? defaultPresetVol));
          // Balanced film gain (never boosts over VO!): ambience sits gently underneath, one-shots stay crisp & non-intrusive
          const sfxVol = isAmbienceLoop
            ? Math.min(0.6, Math.max(0.06, rawVol * 0.48))
            : Math.min(0.88, Math.max(0.1, rawVol * 0.72));
          const mixedWav = path.resolve(jobDir, `seg_${segIndex}_audio_mix.wav`);

          if (isAmbienceLoop) {
            const loopDur = Math.max(1.0, sceneCursor);
            const fadeOutStart = Math.max(0.1, loopDur - 0.35);
            await runFfmpeg([
              '-y',
              '-i',
              sceneVoWav,
              '-stream_loop',
              '-1',
              '-i',
              sfxPath,
              '-filter_complex',
              `[0:a]asplit=2[vo_out][vo_sc];[1:a]aresample=44100,aformat=channel_layouts=stereo,highpass=f=70,atrim=0:${loopDur.toFixed(3)},afade=t=in:st=0:d=0.25,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.35,volume=${sfxVol.toFixed(3)}[sfx_raw];[sfx_raw][vo_sc]sidechaincompress=threshold=0.025:ratio=5.5:attack=15:release=280:makeup=1[sfx_ducked];[vo_out][sfx_ducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`,
              '-map',
              '[aout]',
              '-c:a',
              'pcm_s16le',
              mixedWav,
            ]);
          } else {
            let delaySec = 0.03;
            if (timing === 'middle') {
              delaySec = Math.max(0.1, sceneCursor * 0.46 - Math.min(sfxDur, 2.0) * 0.35);
            } else if (timing === 'end') {
              delaySec = Math.max(0.1, sceneCursor - Math.min(sfxDur, 1.4) - 0.12);
            }
            const delayMs = Math.max(0, Math.round(delaySec * 1000));
            await runFfmpeg([
              '-y',
              '-i',
              sceneVoWav,
              '-i',
              sfxPath,
              '-filter_complex',
              `[0:a]asplit=2[vo_out][vo_sc];[1:a]aresample=44100,aformat=channel_layouts=stereo,highpass=f=55,volume=${sfxVol.toFixed(3)},adelay=${delayMs}|${delayMs}[sfx_raw];[sfx_raw][vo_sc]sidechaincompress=threshold=0.035:ratio=3.2:attack=10:release=180:makeup=1[sfx_ducked];[vo_out][sfx_ducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[aout]`,
              '-map',
              '[aout]',
              '-c:a',
              'pcm_s16le',
              mixedWav,
            ]);
          }
          sceneAudioWav = mixedWav;
          sfxUsedCount += 1;
        }

        // Mix AI Director micro-SFX (whoosh/pop/sub_drop/ding) + optional subtle room tone
        const dirItem = item.director;
        if (
          directorEnabled &&
          rawDirector.enable_micro_sfx !== false &&
          dirItem &&
          Array.isArray(dirItem.micro_sfx) &&
          dirItem.micro_sfx.length > 0
        ) {
          const microFiles = dirItem.micro_sfx
            .slice(0, 2)
            .map((id) => ensureMicroSfxWav(MICRO_SFX_DIR, id));
          const useRoomTone = Boolean(dirItem.room_ambience);
          const roomFile = useRoomTone ? ensureMicroSfxWav(MICRO_SFX_DIR, 'room_tone') : null;
          const microMixWav = path.resolve(jobDir, `seg_${segIndex}_micro_mix.wav`);
          const mArgs: string[] = ['-y', '-i', sceneAudioWav];
          const mFilters: string[] = ['[0:a]asplit=2[m_vo][m_sc]'];
          const mixLabels: string[] = ['[m_vo]'];
          let nextIdx = 1;

          for (let mIdx = 0; mIdx < microFiles.length; mIdx++) {
            mArgs.push('-i', microFiles[mIdx]);
            const delayMs =
              mIdx === 0
                ? 25
                : Math.min(Math.max(250, Math.round(sceneCursor * 420)), Math.round(Math.max(0.5, sceneCursor - 0.6) * 1000));
            const mVol = Math.min(0.62, Math.max(0.12, 0.34 * directorEffectVolMult));
            mFilters.push(
              `[${nextIdx}:a]aresample=44100,aformat=channel_layouts=stereo,volume=${mVol.toFixed(3)},adelay=${delayMs}|${delayMs}[msfx${mIdx}]`,
            );
            mixLabels.push(`[msfx${mIdx}]`);
            nextIdx += 1;
          }

          if (roomFile) {
            const loopDur = Math.max(1.0, sceneCursor);
            const rVol = Math.min(0.28, Math.max(0.05, 0.14 * directorEffectVolMult));
            mArgs.push('-stream_loop', '-1', '-i', roomFile);
            mFilters.push(
              `[${nextIdx}:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${loopDur.toFixed(3)},volume=${rVol.toFixed(3)}[rt_raw];[rt_raw][m_sc]sidechaincompress=threshold=0.03:ratio=4:attack=20:release=250:makeup=1[rt_duck]`,
            );
            mixLabels.push('[rt_duck]');
          } else {
            // Consume m_sc cleanly via anullsink if no room tone uses it
            mFilters.push('[m_sc]anullsink');
          }

          mFilters.push(
            `${mixLabels.join('')}amix=inputs=${mixLabels.length}:duration=first:dropout_transition=0:normalize=0,alimiter=limit=0.95[maout]`,
          );
          mArgs.push(
            '-filter_complex',
            mFilters.join(';'),
            '-map',
            '[maout]',
            '-c:a',
            'pcm_s16le',
            microMixWav,
          );
          await runFfmpeg(mArgs, 120000, `mix micro-SFX segmen ${i + 1}`);
          sceneAudioWav = microMixWav;
          sfxUsedCount += microFiles.length;
        }

        // Pad trailing silence by sceneEndPad so scene-to-scene acrossfade never clips dialogue
        if (sceneEndPad > 0) {
          const paddedWav = path.resolve(jobDir, `seg_${segIndex}_audio_pad.wav`);
          await runFfmpeg([
            '-y',
            '-i',
            sceneAudioWav,
            '-af',
            `apad=pad_dur=${sceneEndPad.toFixed(3)}`,
            '-t',
            segTargetDur.toFixed(3),
            '-ar',
            '44100',
            '-ac',
            '2',
            '-c:a',
            'pcm_s16le',
            paddedWav,
          ]);
          sceneAudioWav = paddedWav;
        }

        // Pre-compute multi-shot timeline so per-shot "Jadikan teks" windows align with ASS kinetic cards
        const shotSlices =
          resolvedShots.length >= 2
            ? buildServerSceneShotTimeline(linesToUse, resolvedShots, lineDurs)
            : [];
        const shotTextCards: SegmentShotTextCardWindow[] = [];
        if (shotSlices.length >= 2) {
          let sCursor = 0;
          for (const sl of shotSlices) {
            if (sl.shot.is_text_card) {
              const fallbackLine =
                linesToUse.find((l) => l.line_id && l.line_id === sl.shot.line_id)?.text ||
                item.badge ||
                'MOMEN KUNCI';
              shotTextCards.push({
                start: sCursor + 0.04,
                end: sCursor + Math.max(0.8, sl.duration) - 0.04,
                headline: (sl.shot.text_card_headline || fallbackLine).trim().slice(0, 46),
                style: normalizeKineticStyle(sl.shot.text_card_style),
              });
            }
            sCursor += sl.duration;
          }
        } else if (resolvedShots[0]?.is_text_card) {
          const fallbackLine = item.badge || linesToUse[0]?.text || 'MOMEN KUNCI';
          shotTextCards.push({
            start: 0.06,
            end: Math.max(1.0, segTargetDur - 0.08),
            headline: (resolvedShots[0].text_card_headline || fallbackLine).trim().slice(0, 46),
            style: normalizeKineticStyle(resolvedShots[0].text_card_style),
          });
        }

        // Build unified high-precision ASS overlay (karaoke subtitles + badge + watermark + kinetic title cards + screen elements)
        const overlayFilters: string[] = [];
        if (directorEnabled && rawDirector.enable_film_grade !== false) {
          overlayFilters.push(buildFilmGradeFilter(directorTheme, directorIntensity));
        }

        const allowDirectorTitleCard =
          directorEnabled && rawDirector.enable_title_cards !== false && item.id !== 'hook_intro';
        const allowDirectorElement =
          directorEnabled && rawDirector.enable_screen_elements !== false && item.id !== 'hook_intro';

        const segAssContent = buildSegmentAssContent({
          outW,
          outH,
          isVertical,
          segDur: segTargetDur,
          language: projectLang,
          theme: directorTheme,
          badgeText: showBadge ? item.badge : undefined,
          watermarkText: showWatermark ? watermarkText : undefined,
          subtitleStyle: rawSubtitleStyle,
          showSubtitles: Boolean(showSubtitles) && rawSubtitleStyle.enabled !== false,
          lines: assLineTimings,
          screenElement: allowDirectorElement ? dirItem?.screen_element : undefined,
          titleCard: allowDirectorTitleCard ? dirItem?.title_card : undefined,
          shotTextCards,
          suppressBadgeOnElement: true,
        });

        if (segAssContent) {
          const assFile = path.resolve(jobDir, `seg_${segIndex}_overlay.ass`);
          fs.writeFileSync(assFile, segAssContent, 'utf-8');
          const fontsDirOpt = fontPath
            ? `:fontsdir='${escapeFilterPath(path.dirname(fontPath))}'`
            : '';
          overlayFilters.push(`ass='${escapeFilterPath(assFile)}'${fontsDirOpt}`);
        }

        // Smooth 30fps supersampled Ken Burns motion
        const fps = 30;
        const segMp4 = path.resolve(jobDir, `seg_${segIndex}.mp4`);
        const isIntermediateSegment = renderItems.length > 1;
        const segCameraShake = Boolean(
          directorEnabled && rawDirector.enable_transitions_motion !== false && dirItem?.camera_shake,
        );

        if (resolvedShots.length >= 2) {
          // Multi-shot scene: distribute across ALL uploaded shots with smooth xfade cross-dissolves
          const minSliceDur = Math.min(...shotSlices.map((s) => Math.max(0.25, s.duration)));
          const shotFade = Math.min(0.68, Math.max(0.28, minSliceDur * 0.42));

          if (shotSlices.length <= 5) {
            // Single-pass filter_complex (eliminates 2 extra libx264 encodes & disk probes per scene)
            const singlePassArgs: string[] = ['-y'];
            const filterParts: string[] = [];
            const exactShotDurs: number[] = [];

            for (let sIdx = 0; sIdx < shotSlices.length; sIdx++) {
              const { shot, duration: shotDurRaw } = shotSlices[sIdx];
              const isLastShot = sIdx === shotSlices.length - 1;
              const baseSliceDur = Math.max(0.25, shotDurRaw) + (isLastShot ? sceneEndPad : 0);
              const shotDur = baseSliceDur + (isLastShot ? 0 : shotFade);
              const shotFrames = Math.max(Math.ceil(fps * 0.25), Math.ceil(shotDur * fps));
              const shotBlurSuffix = shot.is_text_card
                ? ',gblur=sigma=22,eq=brightness=-0.22:saturation=0.82'
                : '';
              if (shot.mediaType === 'video') {
                const shotVidMp4 = path.resolve(
                  jobDir,
                  `seg_${segIndex}_shot_${String(sIdx).padStart(2, '0')}_vid.mp4`,
                );
                await prepareVideoShotClip({
                  videoPath: shot.path,
                  frames: shotFrames,
                  fps,
                  outMp4: shotVidMp4,
                  blurForTextCard: Boolean(shot.is_text_card),
                  cameraShake: segCameraShake && sIdx === 0,
                  stageHint: `segmen ${i + 1} shot ${sIdx + 1} normalisasi klip video`,
                });
                singlePassArgs.push('-i', shotVidMp4);
                exactShotDurs.push(shotFrames / fps);
                filterParts.push(
                  `[${sIdx}:v]setsar=1,settb=AVTB,fps=${fps},format=yuv420p[sv${sIdx}]`,
                );
              } else if (shot.motion !== 'static') {
                const shotKbMp4 = path.resolve(
                  jobDir,
                  `seg_${segIndex}_shot_${String(sIdx).padStart(2, '0')}_kb.mp4`,
                );
                await renderSubpixelKenBurnsClip({
                  imagePath: shot.path,
                  motion: shot.motion,
                  frames: shotFrames,
                  fps,
                  cameraShake: segCameraShake && sIdx === 0,
                  stageHint: `segmen ${i + 1} shot ${sIdx + 1} subpixel Ken Burns`,
                  ffmpegOutputArgs: [
                    '-an',
                    '-c:v',
                    'libx264',
                    '-profile:v',
                    'main',
                    '-level',
                    '3.1',
                    '-preset',
                    'ultrafast',
                    '-crf',
                    '15',
                    '-pix_fmt',
                    'yuv420p',
                    '-video_track_timescale',
                    '90000',
                    '-r',
                    String(fps),
                    shotKbMp4,
                  ],
                });
                singlePassArgs.push('-i', shotKbMp4);
                exactShotDurs.push(shotFrames / fps);
                filterParts.push(
                  `[${sIdx}:v]setsar=1${shotBlurSuffix},settb=AVTB,fps=${fps},format=yuv420p[sv${sIdx}]`,
                );
              } else {
                const staticFilters = buildStaticScaleFilters();
                singlePassArgs.push(
                  '-loop',
                  '1',
                  '-framerate',
                  String(fps),
                  '-t',
                  shotDur.toFixed(3),
                  '-i',
                  shot.path,
                );
                exactShotDurs.push(shotDur);
                filterParts.push(
                  `[${sIdx}:v]${staticFilters.join(',')}${shotBlurSuffix},settb=AVTB,fps=${fps},format=yuv420p[sv${sIdx}]`,
                );
              }
            }

            const audioInputIdx = shotSlices.length;
            singlePassArgs.push('-i', sceneAudioWav);

            let runningShotDur = exactShotDurs[0];
            let prevShotLabel = '[sv0]';
            const shotTransPool = ['fade', 'dissolve', 'smoothleft', 'fadewhite'] as const;
            for (let sIdx = 1; sIdx < shotSlices.length; sIdx++) {
              const nextShotDur = exactShotDurs[sIdx];
              const safeFade = Math.min(
                shotFade,
                Math.max(0.08, Math.min(runningShotDur, nextShotDur) * 0.45),
              );
              const offset = Math.max(0.04, runningShotDur - safeFade);
              const isLastMerge = sIdx === shotSlices.length - 1;
              const outLabel =
                isLastMerge && overlayFilters.length === 0
                  ? '[vout]'
                  : isLastMerge
                    ? '[svmerged]'
                    : `[svx${sIdx}]`;
              const shotTrans =
                directorEnabled && rawDirector.enable_transitions_motion !== false
                  ? shotTransPool[(i + sIdx) % shotTransPool.length]
                  : 'fade';
              filterParts.push(
                `${prevShotLabel}[sv${sIdx}]xfade=transition=${shotTrans}:duration=${safeFade.toFixed(3)}:offset=${offset.toFixed(3)}${outLabel}`,
              );
              prevShotLabel = outLabel;
              runningShotDur = offset + nextShotDur;
            }

            if (overlayFilters.length > 0) {
              filterParts.push(`[svmerged]${overlayFilters.join(',')}[vout]`);
            }

            singlePassArgs.push(
              '-filter_complex',
              filterParts.join(';'),
              '-map',
              '[vout]',
              '-map',
              `${audioInputIdx}:a`,
              '-t',
              segTargetDur.toFixed(3),
              '-c:v',
              'libx264',
              '-profile:v',
              'main',
              '-level',
              '3.1',
              '-preset',
              isIntermediateSegment ? 'ultrafast' : 'veryfast',
              '-crf',
              isIntermediateSegment ? '18' : '22',
              '-pix_fmt',
              'yuv420p',
              '-video_track_timescale',
              '90000',
              '-r',
              String(fps),
              '-c:a',
              'aac',
              '-ar',
              '44100',
              '-ac',
              '2',
              '-b:a',
              '128k',
              '-shortest',
              segMp4,
            );
            await runFfmpeg(singlePassArgs, 600000, `segmen ${i + 1} (${item.id})`);
          } else {
            const shotVideoParts: string[] = [];
            for (let sIdx = 0; sIdx < shotSlices.length; sIdx++) {
              const { shot, duration: shotDurRaw } = shotSlices[sIdx];
              const isLastShot = sIdx === shotSlices.length - 1;
              const baseSliceDur = Math.max(0.25, shotDurRaw) + (isLastShot ? sceneEndPad : 0);
              const shotDur = baseSliceDur + (isLastShot ? 0 : shotFade);
              const shotFrames = Math.max(Math.ceil(fps * 0.25), Math.ceil(shotDur * fps));

              const shotMp4 = path.resolve(
                jobDir,
                `seg_${segIndex}_shot_${String(sIdx).padStart(2, '0')}.mp4`,
              );
              if (shot.mediaType === 'video') {
                await prepareVideoShotClip({
                  videoPath: shot.path,
                  frames: shotFrames,
                  fps,
                  outMp4: shotMp4,
                  blurForTextCard: Boolean(shot.is_text_card),
                  cameraShake: segCameraShake && sIdx === 0,
                  stageHint: `segmen ${i + 1} shot ${sIdx + 1} normalisasi klip video`,
                });
              } else if (shot.motion !== 'static') {
                await renderSubpixelKenBurnsClip({
                  imagePath: shot.path,
                  motion: shot.motion,
                  frames: shotFrames,
                  fps,
                  stageHint: `segmen ${i + 1} shot ${sIdx + 1} subpixel Ken Burns`,
                  ffmpegOutputArgs: [
                    '-an',
                    '-c:v',
                    'libx264',
                    '-profile:v',
                    'main',
                    '-level',
                    '3.1',
                    '-preset',
                    'ultrafast',
                    '-crf',
                    '16',
                    '-pix_fmt',
                    'yuv420p',
                    '-video_track_timescale',
                    '90000',
                    '-r',
                    String(fps),
                    shotMp4,
                  ],
                });
              } else {
                const staticFilters = buildStaticScaleFilters();
                await runFfmpeg(
                  [
                    '-y',
                    '-loop',
                    '1',
                    '-framerate',
                    String(fps),
                    '-i',
                    shot.path,
                    '-vf',
                    staticFilters.join(','),
                    '-t',
                    shotDur.toFixed(3),
                    '-an',
                    '-c:v',
                    'libx264',
                    '-profile:v',
                    'main',
                    '-level',
                    '3.1',
                    '-preset',
                    'ultrafast',
                    '-crf',
                    '18',
                    '-pix_fmt',
                    'yuv420p',
                    '-video_track_timescale',
                    '90000',
                    '-r',
                    String(fps),
                    shotMp4,
                  ],
                  480000,
                  `segmen ${i + 1} shot ${sIdx + 1}`,
                );
              }
              shotVideoParts.push(shotMp4);
            }

            let mergedShotsMp4 = shotVideoParts[0];
            if (shotVideoParts.length > 1) {
              mergedShotsMp4 = path.resolve(jobDir, `seg_${segIndex}_merged_shots.mp4`);
              await mergeShotClipsWithXfade(
                shotVideoParts,
                shotFade,
                mergedShotsMp4,
                `seg_${segIndex}_shots`,
                fps,
              );
            }

            const finalSegArgs: string[] = [
              '-y',
              '-i',
              mergedShotsMp4,
              '-i',
              sceneAudioWav,
            ];
            if (overlayFilters.length > 0) {
              finalSegArgs.push(
                '-vf',
                overlayFilters.join(','),
                '-c:v',
                'libx264',
                '-profile:v',
                'main',
                '-level',
                '3.1',
                '-preset',
                isIntermediateSegment ? 'ultrafast' : 'veryfast',
                '-crf',
                isIntermediateSegment ? '18' : '22',
                '-pix_fmt',
                'yuv420p',
                '-video_track_timescale',
                '90000',
                '-r',
                String(fps),
              );
            } else {
              finalSegArgs.push('-c:v', 'copy');
            }
            finalSegArgs.push(
              '-t',
              segTargetDur.toFixed(3),
              '-c:a',
              'aac',
              '-ar',
              '44100',
              '-ac',
              '2',
              '-b:a',
              '128k',
              '-shortest',
              segMp4,
            );
            await runFfmpeg(finalSegArgs, 600000, `segmen ${i + 1} (${item.id})`);
          }
        } else {
          // Single-image or solid-backdrop scene (fast 1-pass render)
          const singleShot = resolvedShots[0];
          const isIntermediateSegment = renderItems.length > 1;
          const singleMotion = singleShot?.motion || 'slow_zoom_in';
          const singleBlurFilters = singleShot?.is_text_card
            ? ['gblur=sigma=22', 'eq=brightness=-0.22:saturation=0.82']
            : [];

          if (singleShot && singleShot.mediaType === 'video') {
            const srcDur = await probeMediaExactDuration(singleShot.path);
            const needsLoop = !Number.isFinite(srcDur) || srcDur < segTargetDur + 0.5;
            const shakeFilter = segCameraShake
              ? [
                  'crop=iw*0.97:ih*0.97:(iw-iw*0.97)*(0.5+0.42*sin(n*0.45)):(ih-ih*0.97)*(0.5+0.38*cos(n*0.37))',
                  `scale=${outW}:${outH}:flags=lanczos`,
                ]
              : [];
            const vidFilters = [
              'setpts=PTS-STARTPTS',
              `scale=${outW}:${outH}:force_original_aspect_ratio=increase:flags=lanczos`,
              `crop=${outW}:${outH}`,
              'setsar=1',
              ...shakeFilter,
              ...singleBlurFilters,
              `fps=${fps}`,
              'format=yuv420p',
              ...overlayFilters,
            ];
            const ffmpegArgs: string[] = ['-y'];
            if (needsLoop) {
              ffmpegArgs.push('-stream_loop', '-1');
            }
            ffmpegArgs.push(
              '-i',
              singleShot.path,
              '-i',
              sceneAudioWav,
              '-filter_complex',
              `[0:v]${vidFilters.join(',')}[vout]`,
              '-map',
              '[vout]',
              '-map',
              '1:a:0',
              '-t',
              segTargetDur.toFixed(3),
              '-c:v',
              'libx264',
              '-profile:v',
              'main',
              '-level',
              '3.1',
              '-preset',
              isIntermediateSegment ? 'ultrafast' : 'veryfast',
              '-crf',
              isIntermediateSegment ? '18' : '22',
              '-pix_fmt',
              'yuv420p',
              '-video_track_timescale',
              '90000',
              '-r',
              String(fps),
              '-c:a',
              'aac',
              '-ar',
              '44100',
              '-ac',
              '2',
              '-b:a',
              '128k',
              '-shortest',
              segMp4,
            );
            await runFfmpeg(ffmpegArgs, 600000, `segmen ${i + 1} (${item.id}) klip video`);
          } else if (singleShot && singleMotion !== 'static') {
            const frames = Math.max(fps, Math.ceil(segTargetDur * fps) + 1);
            const filters = ['setsar=1', ...singleBlurFilters, 'format=yuv420p', ...overlayFilters];
            await renderSubpixelKenBurnsClip({
              imagePath: singleShot.path,
              motion: singleMotion,
              frames,
              fps,
              cameraShake: segCameraShake,
              stageHint: `segmen ${i + 1} (${item.id})`,
              ffmpegOutputArgs: [
                '-i',
                sceneAudioWav,
                '-vf',
                filters.join(','),
                '-t',
                segTargetDur.toFixed(3),
                '-c:v',
                'libx264',
                '-profile:v',
                'main',
                '-level',
                '3.1',
                '-preset',
                isIntermediateSegment ? 'ultrafast' : 'veryfast',
                '-crf',
                isIntermediateSegment ? '18' : '22',
                '-pix_fmt',
                'yuv420p',
                '-video_track_timescale',
                '90000',
                '-r',
                String(fps),
                '-c:a',
                'aac',
                '-ar',
                '44100',
                '-ac',
                '2',
                '-b:a',
                '128k',
                '-shortest',
                segMp4,
              ],
            });
          } else {
            const filters = [...buildStaticScaleFilters(), ...singleBlurFilters, ...overlayFilters];
            const ffmpegArgs: string[] = ['-y'];
            if (singleShot) {
              ffmpegArgs.push('-loop', '1', '-framerate', String(fps), '-i', singleShot.path);
            } else {
              ffmpegArgs.push(
                '-f',
                'lavfi',
                '-i',
                `color=c=0x1e293b:s=${outW}x${outH}:r=${fps}`,
              );
            }
            ffmpegArgs.push(
              '-i',
              sceneAudioWav,
              '-vf',
              filters.join(','),
              '-t',
              segTargetDur.toFixed(3),
              '-c:v',
              'libx264',
              '-profile:v',
              'main',
              '-level',
              '3.1',
              '-preset',
              isIntermediateSegment ? 'ultrafast' : 'veryfast',
              '-crf',
              isIntermediateSegment ? '18' : '22',
              '-pix_fmt',
              'yuv420p',
              '-video_track_timescale',
              '90000',
              '-r',
              String(fps),
              '-c:a',
              'aac',
              '-ar',
              '44100',
              '-ac',
              '2',
              '-b:a',
              '128k',
              '-shortest',
              segMp4,
            );

            await runFfmpeg(ffmpegArgs, 480000, `segmen ${i + 1} (${item.id})`);
          }
        }

        segmentFiles.push(segMp4);
        totalDuration += sceneCursor;
      }

      const finalName = `${previewCapSec ? 'preview15' : 'story'}_${Date.now()}.mp4`;
      const finalPath = resolveConfinedPath(RENDERS_DIR, finalName);
      if (!finalPath) {
        throw new Error('Gagal membuat path output video.');
      }
      const stagedFinalPath = path.resolve(jobDir, finalName);

      const needProgressBar = Boolean(directorEnabled && rawDirector.enable_progress_bar !== false);
      const needHookCover = Boolean(directorEnabled && rawDirector.enable_hook_cover);
      const needFollowCta = Boolean(directorEnabled && rawDirector.enable_follow_cta !== false && !previewCapSec);
      const needLoudnorm = Boolean(directorEnabled && rawDirector.enable_loudnorm_tiktok !== false);
      const needsGlobalPostPass = Boolean(
        bgmSourcePath || needProgressBar || needHookCover || needFollowCta || needLoudnorm || previewCapSec,
      );

      const mergedPreMasterPath = needsGlobalPostPass
        ? path.resolve(jobDir, `merged_pre_master.mp4`)
        : stagedFinalPath;

      onProgress?.(
        86,
        segmentFiles.length > 1
          ? `Menggabungkan ${segmentFiles.length} segmen dengan transisi ${directorEnabled ? 'dinamis' : 'halus'} xfade...`
          : 'Menyiapkan hasil rakitan segmen...',
      );

      const segmentTransitions =
        directorEnabled && rawDirector.enable_transitions_motion !== false
          ? renderItems.map((it) => it.director?.transition || 'fade')
          : undefined;

      if (segmentFiles.length === 1) {
        if (needsGlobalPostPass) {
          fs.copyFileSync(segmentFiles[0], mergedPreMasterPath);
        } else {
          await runFfmpeg([
            '-y',
            '-i',
            segmentFiles[0],
            '-c:v',
            'libx264',
            '-profile:v',
            'main',
            '-level',
            '3.1',
            '-preset',
            'superfast',
            '-crf',
            '24',
            '-maxrate',
            '1150k',
            '-bufsize',
            '2300k',
            '-pix_fmt',
            'yuv420p',
            '-c:a',
            'aac',
            '-ar',
            '44100',
            '-ac',
            '2',
            '-b:a',
            '96k',
            '-movflags',
            '+faststart',
            mergedPreMasterPath,
          ]);
        }
      } else {
        await mergeSegmentsWithXfade(
          segmentFiles,
          sceneCrossfadeDur,
          mergedPreMasterPath,
          30,
          !needsGlobalPostPass,
          0,
          segmentTransitions,
        );
      }

      if (needsGlobalPostPass) {
        onProgress?.(93, 'Mastering akhir: progress bar, BGM, CTA & audio -14 LUFS...');
        const preProbe = await probeMediaViaFfmpeg(mergedPreMasterPath);
        const probedDur = preProbe.durationSec ?? 0;
        const rawMergedDur = probedDur > 0.3 ? probedDur : Math.max(1, totalDuration);
        const effectiveDur = previewCapSec ? Math.min(previewCapSec, rawMergedDur) : rawMergedDur;

        const postVideoFilters: string[] = [];
        const globalAssContent = buildGlobalPostAssContent({
          outW,
          outH,
          isVertical,
          totalDuration: effectiveDur,
          language: projectLang,
          theme: directorTheme,
          hookCoverEnabled: needHookCover,
          hookCoverTitle: rawDirector.hook_cover_title || String(project.project_title || ''),
          hookCoverSubtitle: rawDirector.hook_cover_subtitle || '',
          followCtaEnabled: needFollowCta,
          followCtaQuestion: rawDirector.follow_cta_question || 'SUDAH PAHAM CERITANYA?',
          followCtaButton: rawDirector.follow_cta_button || '+ FOLLOW',
        });
        if (globalAssContent) {
          const postAssFile = path.resolve(jobDir, 'global_post_overlay.ass');
          fs.writeFileSync(postAssFile, globalAssContent, 'utf-8');
          const fontsDirOpt = fontPath
            ? `:fontsdir='${escapeFilterPath(path.dirname(fontPath))}'`
            : '';
          postVideoFilters.push(`ass='${escapeFilterPath(postAssFile)}'${fontsDirOpt}`);
        }
        if (needProgressBar && effectiveDur > 0.5) {
          const barColor = hexToFfmpegColor(directorThemeHex);
          postVideoFilters.push(
            `drawbox=x=0:y=0:w='iw*min(1,t/${effectiveDur.toFixed(3)})':h=${isVertical ? 7 : 5}:color=${barColor}@0.95:t=fill`,
          );
        }

        const masterArgs: string[] = [
          '-y',
          '-threads',
          '2',
          '-filter_threads',
          '2',
          '-filter_complex_threads',
          '2',
          '-i',
          mergedPreMasterPath,
        ];
        const filterComplexParts: string[] = [];

        let vOutMap = '0:v';
        if (postVideoFilters.length > 0) {
          filterComplexParts.push(`[0:v]${postVideoFilters.join(',')}[vfinal]`);
          vOutMap = '[vfinal]';
        }

        let aOutMap = '0:a';
        const loudnormSuffix = needLoudnorm ? ',loudnorm=I=-14:TP=-1.5:LRA=11' : '';
        if (bgmSourcePath) {
          masterArgs.push('-stream_loop', '-1', '-i', bgmSourcePath);
          const bgmVolPct = Math.max(0, Math.min(100, Number(rawBgm.volume ?? 15)));
          const bgmGain = Math.max(0.02, Math.min(0.85, (bgmVolPct / 100) * 0.72));
          const fadeOutStart = Math.max(0.2, effectiveDur - 1.4);
          if (rawBgm.auto_ducking !== false) {
            filterComplexParts.push(
              `[0:a]aresample=44100,aformat=channel_layouts=stereo,asplit=2[vo_main][vo_sc];` +
                `[1:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${effectiveDur.toFixed(3)},afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=1.4,volume=${bgmGain.toFixed(3)}[bgm_bed];` +
                `[bgm_bed][vo_sc]sidechaincompress=threshold=0.022:ratio=6.0:attack=15:release=320:makeup=1[bgm_ducked];` +
                `[vo_main][bgm_ducked]amix=inputs=2:duration=first:dropout_transition=0:normalize=0${loudnormSuffix},alimiter=limit=0.95[afinal]`,
            );
          } else {
            filterComplexParts.push(
              `[0:a]aresample=44100,aformat=channel_layouts=stereo[vo_main];` +
                `[1:a]aresample=44100,aformat=channel_layouts=stereo,atrim=0:${effectiveDur.toFixed(3)},afade=t=in:st=0:d=0.8,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=1.4,volume=${bgmGain.toFixed(3)}[bgm_bed];` +
                `[vo_main][bgm_bed]amix=inputs=2:duration=first:dropout_transition=0:normalize=0${loudnormSuffix},alimiter=limit=0.95[afinal]`,
            );
          }
          aOutMap = '[afinal]';
        } else if (needLoudnorm) {
          filterComplexParts.push(
            `[0:a]aresample=44100,aformat=channel_layouts=stereo,loudnorm=I=-14:TP=-1.5:LRA=11,alimiter=limit=0.95[afinal]`,
          );
          aOutMap = '[afinal]';
        }

        if (filterComplexParts.length > 0) {
          masterArgs.push('-filter_complex', filterComplexParts.join(';'));
        }
        masterArgs.push('-map', vOutMap, '-map', aOutMap);
        if (previewCapSec) {
          masterArgs.push('-t', previewCapSec.toFixed(2));
        }
        masterArgs.push(
          '-c:v',
          'libx264',
          '-profile:v',
          'main',
          '-level',
          '3.1',
          '-preset',
          'superfast',
          '-crf',
          '23',
          '-maxrate',
          '1450k',
          '-bufsize',
          '2900k',
          '-x264-params',
          'rc-lookahead=16:threads=2',
          '-pix_fmt',
          'yuv420p',
          '-r',
          '30',
          '-c:a',
          'aac',
          '-ar',
          '44100',
          '-ac',
          '2',
          '-b:a',
          '112k',
          '-movflags',
          '+faststart',
          stagedFinalPath,
        );

        await runFfmpeg(masterArgs, 600000, 'mastering akhir MP4');
      }

      const verifiedProbe = await probeMediaViaFfmpeg(stagedFinalPath);
      const stagedStat = fs.existsSync(stagedFinalPath) ? fs.statSync(stagedFinalPath) : null;
      if (
        !stagedStat ||
        stagedStat.size < 4096 ||
        !verifiedProbe.durationSec ||
        verifiedProbe.durationSec <= 0.2 ||
        !verifiedProbe.width ||
        !verifiedProbe.height
      ) {
        throw new Error(
          'File MP4 hasil render gagal verifikasi struktur moov/video. Silakan render ulang.',
        );
      }

      try {
        fs.renameSync(stagedFinalPath, finalPath);
      } catch {
        fs.copyFileSync(stagedFinalPath, finalPath);
        fs.unlinkSync(stagedFinalPath);
      }

      const finalDurationSec = verifiedProbe.durationSec;
      const stat = fs.statSync(finalPath);
      const resultPayload: RenderJobResultPayload = {
        videoUrl: `/api/workspace/renders/${finalName}`,
        filename: finalName,
        durationSec: Math.round((finalDurationSec > 0 ? finalDurationSec : totalDuration) * 10) / 10,
        fileSizeBytes: stat.size,
        scenesRendered: renderItems.length,
        aspectRatio,
        audioLinesUsed,
        silentLinesCount,
        totalLinesRendered: audioLinesUsed + silentLinesCount,
        sfxUsedCount,
      };
      onProgress?.(100, 'Video MP4 selesai dirakit!');
      return resultPayload;
    } finally {
      fs.rmSync(jobDir, { recursive: true, force: true });
    }
  };

  // Async background video render start (avoids reverse-proxy HTTP timeouts on long multi-scene FFmpeg jobs)
  app.post('/api/video/render/start', async (req: Request, res: Response) => {
    cleanupExpiredRenderJobs();
    const isFfmpegReady = await ensureFfmpegReady();

    if (!isFfmpegReady) {
      res.status(500).json({ error: 'FFmpeg tidak tersedia di server ini.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const project = body.project as Record<string, unknown> | undefined;
    if (!project || !Array.isArray(project.scenes) || project.scenes.length === 0) {
      res.status(400).json({ error: 'Minimal 1 adegan diperlukan untuk render.' });
      return;
    }

    const jobId = crypto.randomBytes(6).toString('hex');
    const now = Date.now();
    const record: RenderJobRecord = {
      jobId,
      status: 'queued',
      percent: 2,
      stageLabel: 'Memulai antrean render FFmpeg...',
      createdAt: now,
      updatedAt: now,
    };
    renderJobs.set(jobId, record);

    void runVideoRenderPipeline(body, jobId, (percent, stageLabel) => {
      const existing = renderJobs.get(jobId);
      if (!existing) return;
      existing.status = 'running';
      existing.percent = percent;
      existing.stageLabel = stageLabel;
      existing.updatedAt = Date.now();
      notifyRenderJobWaiters(jobId);
    })
      .then((result) => {
        const existing = renderJobs.get(jobId);
        if (!existing) return;
        existing.status = 'completed';
        existing.percent = 100;
        existing.stageLabel = 'Video MP4 selesai dirakit!';
        existing.result = result;
        existing.updatedAt = Date.now();
        notifyRenderJobWaiters(jobId);
      })
      .catch((err) => {
        const existing = renderJobs.get(jobId);
        if (!existing) return;
        existing.status = 'failed';
        existing.error = err instanceof Error ? err.message : 'Gagal merender video MP4.';
        existing.stageLabel = existing.error;
        existing.updatedAt = Date.now();
        notifyRenderJobWaiters(jobId);
      });

    res.status(202).json({
      jobId,
      status: record.status,
      percent: record.percent,
      stageLabel: record.stageLabel,
    });
  });

  app.get('/api/video/render/status/:jobId', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const jobId = String(req.params.jobId || '').trim();
    const job = renderJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Status pekerjaan render tidak ditemukan atau sudah kedaluwarsa.' });
      return;
    }

    const sendJobPayload = () => {
      if (res.writableEnded) return;
      const latest = renderJobs.get(jobId) || job;
      res.json({
        jobId: latest.jobId,
        status: latest.status,
        percent: latest.percent,
        stageLabel: latest.stageLabel,
        ...(latest.result ? { result: latest.result } : {}),
        ...(latest.error ? { error: latest.error } : {}),
      });
    };

    const rawWait = Number(req.query.wait);
    const waitMs =
      Number.isFinite(rawWait) && rawWait > 0
        ? Math.min(20000, Math.round(rawWait))
        : 0;
    const sincePercent = Number(req.query.sincePercent);
    const sinceStage =
      typeof req.query.sinceStage === 'string' ? req.query.sinceStage : undefined;

    const hasChanged =
      (Number.isFinite(sincePercent) && job.percent !== sincePercent) ||
      (sinceStage !== undefined && job.stageLabel !== sinceStage);

    if (
      waitMs <= 0 ||
      job.status === 'completed' ||
      job.status === 'failed' ||
      hasChanged
    ) {
      sendJobPayload();
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const set = renderJobWaiters.get(jobId);
      if (set) {
        set.delete(wake);
        if (set.size === 0) renderJobWaiters.delete(jobId);
      }
      res.off('close', onClose);
    };
    const wake = () => {
      if (settled) return;
      settled = true;
      cleanup();
      sendJobPayload();
    };
    const onClose = () => {
      if (settled) return;
      settled = true;
      cleanup();
    };

    let set = renderJobWaiters.get(jobId);
    if (!set) {
      set = new Set();
      renderJobWaiters.set(jobId, set);
    }
    set.add(wake);
    res.on('close', onClose);
    timer = setTimeout(wake, waitMs);
  });

  app.post('/api/video/render', async (req: Request, res: Response) => {
    const jobId = crypto.randomBytes(6).toString('hex');
    try {
      const result = await runVideoRenderPipeline((req.body ?? {}) as Record<string, unknown>, jobId);
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal merender video MP4.';
      res.status(err instanceof RenderValidationError ? 400 : 500).json({ error: message });
    }
  });

  // 11. Telegram Bot API: Verify bot & target chat, send rendered MP4 (with async job queue), or send status
  const buildTelegramApiUrl = (rawToken: string, method: string): string => {
    const cleaned = rawToken.trim().replace(/^bot/i, '');
    if (!/^[A-Za-z0-9:_-]+$/.test(cleaned)) {
      throw new Error(
        'Format TELEGRAM_BOT_TOKEN tidak valid (harus berbentuk angka:kode seperti 123456789:ABCdef...).',
      );
    }
    return `https://api.telegram.org/bot${cleaned}/${method}`;
  };

  const formatTelegramDeliveryError = (
    rawDescription: string | undefined,
    botUsername: string | undefined,
    chatId: string,
  ): string => {
    const desc = String(rawDescription || '').trim();
    const lower = desc.toLowerCase();
    const botTag = botUsername ? `@${botUsername}` : 'bot';
    if (lower.includes("bots can't send messages to bots")) {
      return `TELEGRAM_CHAT_ID (${chatId}) adalah ID milik BOT (${botTag}), bukan ID akun Telegram Anda! Telegram melarang bot mengirim pesan/video ke sesama bot. Buka @userinfobot di Telegram untuk mendapatkan User ID Anda, lalu ganti TELEGRAM_CHAT_ID di menu Setting Env dan pastikan sudah tekan /start di ${botTag}.`;
    }
    if (lower.includes('chat not found')) {
      return `Chat tujuan (${chatId}) tidak ditemukan atau Anda belum menekan /start di bot ${botTag}. Buka ${botTag} di Telegram → tekan START (/start), atau cek ulang TELEGRAM_CHAT_ID lewat @userinfobot.`;
    }
    if (lower.includes('blocked') || lower.includes('forbidden')) {
      return `Pengiriman ditolak Telegram (${desc || 'Forbidden'}). Pastikan bot ${botTag} tidak diblokir dan Anda sudah mengirim /start ke bot tersebut.`;
    }
    return `Telegram API menolak pengiriman: ${desc || 'Kesalahan tidak diketahui'}`;
  };

  app.get('/api/telegram/verify', async (_req: Request, res: Response) => {
    try {
      const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
      const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
      if (!botToken || !chatId) {
        res.status(400).json({
          ok: false,
          error:
            'TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID belum disetel di menu Setting Env.',
        });
        return;
      }

      const [meRes, chatRes] = await Promise.all([
        fetch(buildTelegramApiUrl(botToken, 'getMe'), {
          signal: AbortSignal.timeout(15000),
        }),
        fetch(
          `${buildTelegramApiUrl(botToken, 'getChat')}?chat_id=${encodeURIComponent(chatId)}`,
          { signal: AbortSignal.timeout(15000) },
        ),
      ]);

      const meData = (await meRes.json()) as {
        ok?: boolean;
        description?: string;
        result?: { id?: number | string; username?: string; first_name?: string };
      };
      const chatData = (await chatRes.json()) as {
        ok?: boolean;
        description?: string;
        result?: {
          id?: number | string;
          type?: string;
          title?: string;
          username?: string;
          first_name?: string;
          last_name?: string;
        };
      };

      if (!meData.ok) {
        res.status(500).json({
          ok: false,
          error: `TELEGRAM_BOT_TOKEN tidak valid: ${meData.description || 'Gagal memeriksa bot.'}`,
        });
        return;
      }

      const botUsername = meData.result?.username || '';
      const botIdStr = meData.result?.id !== undefined ? String(meData.result.id) : '';

      if (!chatData.ok) {
        res.status(500).json({
          ok: false,
          botUsername,
          botName: meData.result?.first_name || '',
          chatId,
          error: formatTelegramDeliveryError(chatData.description, botUsername, chatId),
        });
        return;
      }

      const c = chatData.result || {};
      const resolvedChatIdStr = String(c.id ?? chatId);
      const isBotSelfChat =
        (botIdStr && resolvedChatIdStr === botIdStr) ||
        (Boolean(botUsername) &&
          Boolean(c.username) &&
          botUsername.toLowerCase() === String(c.username).toLowerCase());

      if (isBotSelfChat) {
        res.status(500).json({
          ok: false,
          botUsername,
          botName: meData.result?.first_name || '',
          chatId: resolvedChatIdStr,
          chatType: String(c.type || 'private'),
          error: `TELEGRAM_CHAT_ID (${resolvedChatIdStr}) saat ini berisi ID milik bot @${botUsername} sendiri, BUKAN User ID Telegram Anda! Bot tidak bisa mengirim video ke dirinya sendiri. Buka @userinfobot di Telegram untuk melihat ID akun Anda, masukkan ke TELEGRAM_CHAT_ID di menu Setting Env, lalu tekan /start di chat @${botUsername}.`,
        });
        return;
      }

      const chatTitle =
        c.title ||
        [c.first_name, c.last_name].filter(Boolean).join(' ') ||
        (c.username ? `@${c.username}` : String(c.id || chatId));

      res.json({
        ok: true,
        botUsername,
        botName: meData.result?.first_name || '',
        chatId: resolvedChatIdStr,
        chatType: String(c.type || 'private'),
        chatTitle,
        chatUsername: c.username || '',
      });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Gagal memverifikasi bot Telegram.',
      });
    }
  });

  interface TelegramSendReceiptResult {
    ok: true;
    messageId: number;
    botUsername: string;
    chatTitle: string;
    chatId: string;
    chatType: string;
  }

  interface TelegramSendJobRecord {
    jobId: string;
    status: 'queued' | 'running' | 'completed' | 'failed';
    stageLabel: string;
    result?: TelegramSendReceiptResult;
    error?: string;
    createdAt: number;
    updatedAt: number;
  }

  const telegramSendJobs = new Map<string, TelegramSendJobRecord>();
  const cleanupTelegramJobs = () => {
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const [id, rec] of telegramSendJobs.entries()) {
      if (rec.updatedAt < cutoff) {
        telegramSendJobs.delete(id);
      }
    }
  };

  const executeTelegramVideoUpload = async (
    params: { filename: string; caption: string; asDocument: boolean },
    onStage?: (label: string) => void,
  ): Promise<TelegramSendReceiptResult> => {
    const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
    const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
    if (!botToken || !chatId) {
      throw new Error(
        'TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID belum disetel di menu Setting Env.',
      );
    }

    const { filename, caption, asDocument } = params;
    const resolved = resolveConfinedPath(RENDERS_DIR, filename);
    if (!resolved || !fs.existsSync(resolved)) {
      throw new Error('File video hasil render tidak ditemukan. Silakan Render Video MP4 ulang.');
    }

    const stat = fs.statSync(resolved);
    if (stat.size > 49 * 1024 * 1024) {
      throw new Error(
        `Ukuran video ${(stat.size / (1024 * 1024)).toFixed(1)} MB melebihi batas maksimal Telegram Bot API (50 MB). Unduh langsung file MP4 di atas.`,
      );
    }

    onStage?.('Memeriksa bot & chat tujuan Telegram...');
    const meRes = await fetch(buildTelegramApiUrl(botToken, 'getMe'), {
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    const meData = meRes
      ? ((await meRes.json().catch(() => ({}))) as {
          result?: { id?: number | string; username?: string };
        })
      : {};
    const botIdStr = meData.result?.id !== undefined ? String(meData.result.id) : '';
    const botUsername = meData.result?.username || '';
    if (botIdStr && chatId === botIdStr) {
      throw new Error(
        formatTelegramDeliveryError("bots can't send messages to bots", botUsername, chatId),
      );
    }

    const sizeMb = (stat.size / (1024 * 1024)).toFixed(1);
    onStage?.(
      `Mengunggah ${asDocument ? 'dokumen' : 'video'} MP4 (${sizeMb} MB) ke Telegram...`,
    );

    const videoBuffer = await fs.promises.readFile(resolved);
    const formData = new FormData();
    formData.append('chat_id', chatId);
    if (asDocument) {
      formData.append(
        'document',
        new Blob([videoBuffer], { type: 'video/mp4' }),
        `AlurStudio_${filename}`,
      );
    } else {
      const probedDims = await probeVideoDimensions(resolved);
      formData.append(
        'video',
        new Blob([videoBuffer], { type: 'video/mp4' }),
        `AlurStudio_${filename}`,
      );
      formData.append('supports_streaming', 'true');
      formData.append('width', String(probedDims?.width ?? 1280));
      formData.append('height', String(probedDims?.height ?? 720));
    }
    if (caption.trim()) {
      formData.append('caption', caption.trim().slice(0, 1000));
    }

    const endpoint = asDocument ? 'sendDocument' : 'sendVideo';
    const tgRes = await fetch(buildTelegramApiUrl(botToken, endpoint), {
      method: 'POST',
      body: formData,
      signal: AbortSignal.timeout(180000),
    });

    const tgData = (await tgRes.json().catch(() => ({}))) as {
      ok?: boolean;
      description?: string;
      result?: {
        message_id?: number;
        chat?: {
          id?: number | string;
          type?: string;
          title?: string;
          username?: string;
          first_name?: string;
          last_name?: string;
        };
      };
    };

    if (!tgRes.ok || !tgData.ok || typeof tgData.result?.message_id !== 'number') {
      throw new Error(
        formatTelegramDeliveryError(tgData.description || tgRes.statusText, botUsername, chatId),
      );
    }

    const c = tgData.result.chat;
    const chatTitle =
      c?.title ||
      [c?.first_name, c?.last_name].filter(Boolean).join(' ') ||
      (c?.username ? `@${c.username}` : String(c?.id || chatId));

    return {
      ok: true,
      messageId: tgData.result.message_id,
      botUsername,
      chatTitle,
      chatId: String(c?.id ?? chatId),
      chatType: String(c?.type || 'private'),
    };
  };

  app.post('/api/telegram/send-video/start', (req: Request, res: Response) => {
    cleanupTelegramJobs();
    const { filename, caption = '', asDocument = false } = req.body ?? {};
    if (typeof filename !== 'string' || !filename.endsWith('.mp4')) {
      res.status(400).json({ error: 'File video MP4 tidak valid.' });
      return;
    }
    const resolved = resolveConfinedPath(RENDERS_DIR, filename);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'File video hasil render tidak ditemukan.' });
      return;
    }

    const jobId = crypto.randomBytes(6).toString('hex');
    const now = Date.now();
    const record: TelegramSendJobRecord = {
      jobId,
      status: 'running',
      stageLabel: 'Menyiapkan unggahan MP4 ke Telegram...',
      createdAt: now,
      updatedAt: now,
    };
    telegramSendJobs.set(jobId, record);

    void executeTelegramVideoUpload(
      {
        filename,
        caption: typeof caption === 'string' ? caption : '',
        asDocument: Boolean(asDocument),
      },
      (stageLabel) => {
        const cur = telegramSendJobs.get(jobId);
        if (!cur) return;
        cur.stageLabel = stageLabel;
        cur.updatedAt = Date.now();
      },
    )
      .then((result) => {
        const cur = telegramSendJobs.get(jobId);
        if (!cur) return;
        cur.status = 'completed';
        cur.stageLabel = 'Video MP4 terkirim ke Telegram!';
        cur.result = result;
        cur.updatedAt = Date.now();
      })
      .catch((err) => {
        const cur = telegramSendJobs.get(jobId);
        if (!cur) return;
        cur.status = 'failed';
        cur.error = err instanceof Error ? err.message : 'Gagal mengirim video ke Telegram.';
        cur.stageLabel = cur.error;
        cur.updatedAt = Date.now();
      });

    res.status(202).json({
      jobId,
      status: 'running',
      stageLabel: record.stageLabel,
    });
  });

  app.get('/api/telegram/send-video/status/:jobId', (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const jobId = String(req.params.jobId || '').trim();
    const job = telegramSendJobs.get(jobId);
    if (!job) {
      res.status(404).json({ error: 'Status pengiriman Telegram tidak ditemukan.' });
      return;
    }
    res.json({
      jobId: job.jobId,
      status: job.status,
      stageLabel: job.stageLabel,
      ...(job.result ? { result: job.result } : {}),
      ...(job.error ? { error: job.error } : {}),
    });
  });

  app.post('/api/telegram/send-video', async (req: Request, res: Response) => {
    try {
      const { filename, caption = '', asDocument = false } = req.body ?? {};
      if (typeof filename !== 'string' || !filename.endsWith('.mp4')) {
        res.status(400).json({ error: 'File video MP4 tidak valid.' });
        return;
      }
      const resolved = resolveConfinedPath(RENDERS_DIR, filename);
      if (!resolved || !fs.existsSync(resolved)) {
        res.status(404).json({ error: 'File video hasil render tidak ditemukan.' });
        return;
      }
      const result = await executeTelegramVideoUpload({
        filename,
        caption: typeof caption === 'string' ? caption : '',
        asDocument: Boolean(asDocument),
      });
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal mengirim video ke Telegram.';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/telegram/send-status', async (req: Request, res: Response) => {
    try {
      const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
      const chatId = process.env.TELEGRAM_CHAT_ID?.trim();
      if (!botToken || !chatId) {
        res.status(400).json({
          error:
            'TELEGRAM_BOT_TOKEN dan TELEGRAM_CHAT_ID belum disetel di menu Setting Env.',
        });
        return;
      }

      const { text } = req.body ?? {};
      if (typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Pesan status wajib diisi.' });
        return;
      }

      const [tgRes, meRes] = await Promise.all([
        fetch(buildTelegramApiUrl(botToken, 'sendMessage'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: text.trim().slice(0, 3500),
          }),
          signal: AbortSignal.timeout(15000),
        }),
        fetch(buildTelegramApiUrl(botToken, 'getMe'), {
          signal: AbortSignal.timeout(15000),
        }).catch(() => null),
      ]);

      const tgData = (await tgRes.json().catch(() => ({}))) as {
        ok?: boolean;
        description?: string;
        result?: {
          message_id?: number;
          chat?: {
            id?: number | string;
            type?: string;
            title?: string;
            username?: string;
            first_name?: string;
            last_name?: string;
          };
        };
      };
      const meData = meRes
        ? ((await meRes.json().catch(() => ({}))) as {
            result?: { id?: number | string; username?: string };
          })
        : {};
      const botUsername = meData.result?.username || '';

      if (!tgRes.ok || !tgData.ok || typeof tgData.result?.message_id !== 'number') {
        res.status(500).json({
          error: formatTelegramDeliveryError(
            tgData.description || tgRes.statusText,
            botUsername,
            chatId,
          ),
        });
        return;
      }

      const c = tgData.result.chat;
      const chatTitle =
        c?.title ||
        [c?.first_name, c?.last_name].filter(Boolean).join(' ') ||
        (c?.username ? `@${c.username}` : String(c?.id || chatId));

      res.json({
        ok: true,
        messageId: tgData.result.message_id,
        botUsername,
        chatTitle,
        chatId: String(c?.id ?? chatId),
        chatType: String(c?.type || 'private'),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal mengirim notifikasi Telegram.';
      res.status(500).json({ error: message });
    }
  });

  // 12. Social Publishing APIs: Meta Graph API v21.0 (Instagram & Facebook Feed/Reels/Stories) + YouTube Data API v3 (OAuth + Shorts/Video)
  const getAppBaseUrl = (req: Request): string => {
    const configured = process.env.APP_URL?.trim().replace(/\/+$/, '');
    if (configured && /^https?:\/\//i.test(configured)) {
      return configured;
    }
    const host = req.get('host');
    const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
    return host ? `${proto}://${host}` : `http://localhost:${PORT}`;
  };

  const isSafeMetaAccountId = (raw: string): boolean =>
    /^[A-Za-z0-9_.-]{3,64}$/.test(raw.trim());

  const assertAllowedHttpsUrl = (
    rawUrl: string,
    allowedHosts: string[],
    label: string,
  ): URL => {
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new Error(`URL unggahan ${label} tidak valid.`);
    }
    if (parsed.protocol !== 'https:' || !allowedHosts.includes(parsed.hostname)) {
      throw new Error(
        `Host URL unggahan ${label} (${parsed.hostname}) berada di luar domain resmi yang diizinkan.`,
      );
    }
    return parsed;
  };

  const META_GRAPH_ALLOWED_HOSTS = [
    'graph.facebook.com',
    'graph-video.facebook.com',
    'rupload.facebook.com',
  ];
  const YOUTUBE_UPLOAD_ALLOWED_HOSTS = [
    'www.googleapis.com',
    'upload.googleapis.com',
    'youtube.googleapis.com',
  ];

  // Server-memory OAuth state & access-token vault (never leak raw tokens to localStorage)
  const youtubeOAuthStates = new Map<string, { createdAt: number }>();
  const youtubeTokenVault = new Map<
    string,
    {
      accessToken: string;
      expiresAt: number;
      channelId?: string;
      channelTitle?: string;
    }
  >();

  const cleanupSocialAuthStores = () => {
    const stateCutoff = Date.now() - 15 * 60 * 1000;
    for (const [k, v] of youtubeOAuthStates.entries()) {
      if (v.createdAt < stateCutoff) youtubeOAuthStates.delete(k);
    }
    const now = Date.now();
    for (const [k, v] of youtubeTokenVault.entries()) {
      if (v.expiresAt < now) youtubeTokenVault.delete(k);
    }
  };

  const resolveYoutubeAccessToken = (
    sessionKey?: unknown,
    manualToken?: unknown,
  ): string | null => {
    if (typeof manualToken === 'string' && manualToken.trim().length > 10) {
      return manualToken.trim();
    }
    if (typeof sessionKey === 'string' && sessionKey.trim()) {
      const entry = youtubeTokenVault.get(sessionKey.trim());
      if (entry && entry.expiresAt > Date.now()) {
        return entry.accessToken;
      }
    }
    const envToken = process.env.YOUTUBE_ACCESS_TOKEN?.trim();
    return envToken || null;
  };

  // 12a. Meta Graph API: Verify IG User / FB Page ID + Access Token
  app.post('/api/social/meta/verify', async (req: Request, res: Response) => {
    try {
      const {
        platform = 'instagram',
        accessToken: bodyToken,
        accountId: bodyAccountId,
      } = req.body ?? {};
      const resolvedPlatform = platform === 'facebook' ? 'facebook' : 'instagram';
      const token =
        typeof bodyToken === 'string' && bodyToken.trim()
          ? bodyToken.trim()
          : process.env.META_ACCESS_TOKEN?.trim() || '';
      const defaultEnvId =
        resolvedPlatform === 'facebook'
          ? process.env.META_FB_PAGE_ID?.trim() || ''
          : process.env.META_IG_USER_ID?.trim() || '';
      const accountId =
        typeof bodyAccountId === 'string' && bodyAccountId.trim()
          ? bodyAccountId.trim()
          : defaultEnvId;

      if (!token) {
        res.status(400).json({
          error:
            'Access Token Meta belum diisi (dan META_ACCESS_TOKEN belum disetel di menu Setting Env).',
        });
        return;
      }
      if (!accountId || !isSafeMetaAccountId(accountId)) {
        res.status(400).json({
          error:
            resolvedPlatform === 'facebook'
              ? 'Facebook Page ID wajib diisi dengan format angka/ID yang valid.'
              : 'Instagram User ID wajib diisi dengan format angka/ID yang valid.',
        });
        return;
      }

      const fields = resolvedPlatform === 'facebook' ? 'id,name' : 'id,username,name';
      const url = `https://graph.facebook.com/v21.0/${encodeURIComponent(accountId)}?fields=${fields}`;
      const metaRes = await fetch(url, {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(15000),
      });
      const data = (await metaRes.json().catch(() => ({}))) as {
        id?: string;
        name?: string;
        username?: string;
        error?: { message?: string; code?: number };
      };

      if (!metaRes.ok || !data.id) {
        res.status(500).json({
          error: `Meta Graph API menolak verifikasi: ${data.error?.message || metaRes.statusText}`,
        });
        return;
      }

      res.json({
        ok: true,
        platform: resolvedPlatform,
        accountId: String(data.id),
        name: data.name || '',
        username: data.username || '',
        usingEnvToken: !(typeof bodyToken === 'string' && bodyToken.trim()),
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error ? err.message : 'Gagal memeriksa koneksi Meta API.',
      });
    }
  });

  // 12b. Meta Graph API: Publish rendered MP4 to Instagram or Facebook (Post / Reel / Story)
  app.post('/api/social/meta/publish', async (req: Request, res: Response) => {
    try {
      const {
        platform = 'instagram',
        postType = 'reel',
        filename,
        caption = '',
        accessToken: bodyToken,
        accountId: bodyAccountId,
      } = req.body ?? {};

      if (typeof filename !== 'string' || !filename.endsWith('.mp4')) {
        res.status(400).json({ error: 'File video MP4 hasil render tidak valid.' });
        return;
      }
      const resolvedFile = resolveConfinedPath(RENDERS_DIR, filename);
      if (!resolvedFile || !fs.existsSync(resolvedFile)) {
        res.status(404).json({
          error: 'File video MP4 tidak ditemukan. Render video terlebih dahulu.',
        });
        return;
      }

      const resolvedPlatform = platform === 'facebook' ? 'facebook' : 'instagram';
      const resolvedPostType =
        postType === 'post' || postType === 'story' ? postType : 'reel';
      const token =
        typeof bodyToken === 'string' && bodyToken.trim()
          ? bodyToken.trim()
          : process.env.META_ACCESS_TOKEN?.trim() || '';
      const defaultEnvId =
        resolvedPlatform === 'facebook'
          ? process.env.META_FB_PAGE_ID?.trim() || ''
          : process.env.META_IG_USER_ID?.trim() || '';
      const accountId =
        typeof bodyAccountId === 'string' && bodyAccountId.trim()
          ? bodyAccountId.trim()
          : defaultEnvId;

      if (!token) {
        res.status(400).json({
          error:
            'Access Token Meta wajib diisi sebelum membagikan ke Instagram/Facebook.',
        });
        return;
      }
      if (!accountId || !isSafeMetaAccountId(accountId)) {
        res.status(400).json({
          error:
            resolvedPlatform === 'facebook'
              ? 'Facebook Page ID tidak valid.'
              : 'Instagram User ID tidak valid.',
        });
        return;
      }

      const stat = fs.statSync(resolvedFile);
      const videoBuffer = await fs.promises.readFile(resolvedFile);
      const safeCaption = typeof caption === 'string' ? caption.trim().slice(0, 2200) : '';

      if (resolvedPlatform === 'facebook') {
        if (resolvedPostType === 'post') {
          const form = new FormData();
          form.append(
            'source',
            new Blob([videoBuffer], { type: 'video/mp4' }),
            `AlurStudio_${filename}`,
          );
          if (safeCaption) {
            form.append('description', safeCaption);
            form.append('title', safeCaption.split('\n')[0].slice(0, 120));
          }
          const fbRes = await fetch(
            `https://graph-video.facebook.com/v21.0/${encodeURIComponent(accountId)}/videos`,
            {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` },
              body: form,
              signal: AbortSignal.timeout(180000),
            },
          );
          const fbData = (await fbRes.json().catch(() => ({}))) as {
            id?: string;
            error?: { message?: string };
          };
          if (!fbRes.ok || !fbData.id) {
            res.status(500).json({
              error: `Facebook Feed Upload gagal: ${fbData.error?.message || fbRes.statusText}`,
            });
            return;
          }
          res.json({
            ok: true,
            platform: 'facebook',
            postType: 'post',
            id: String(fbData.id),
            permalink: `https://www.facebook.com/${encodeURIComponent(accountId)}/videos/${encodeURIComponent(String(fbData.id))}`,
            message: 'Postingan video berhasil diunggah ke Halaman Facebook.',
          });
          return;
        }

        // Facebook Reels & Stories use 3-phase Resumable Upload API
        const edge = resolvedPostType === 'reel' ? 'video_reels' : 'video_stories';
        const startRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(accountId)}/${edge}`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ upload_phase: 'start' }),
            signal: AbortSignal.timeout(20000),
          },
        );
        const startData = (await startRes.json().catch(() => ({}))) as {
          video_id?: string;
          upload_url?: string;
          error?: { message?: string };
        };
        if (!startRes.ok || !startData.video_id || !startData.upload_url) {
          res.status(500).json({
            error: `Gagal memulai upload ${resolvedPostType} Facebook: ${startData.error?.message || startRes.statusText}`,
          });
          return;
        }

        const safeUploadUrl = assertAllowedHttpsUrl(
          startData.upload_url,
          META_GRAPH_ALLOWED_HOSTS,
          'Facebook',
        );
        const upRes = await fetch(safeUploadUrl.toString(), {
          method: 'POST',
          headers: {
            Authorization: `OAuth ${token}`,
            offset: '0',
            file_size: String(stat.size),
            'Content-Type': 'application/octet-stream',
          },
          body: videoBuffer,
          signal: AbortSignal.timeout(180000),
        });
        const upData = (await upRes.json().catch(() => ({}))) as {
          success?: boolean;
          error?: { message?: string };
        };
        if (!upRes.ok || upData.error) {
          res.status(500).json({
            error: `Gagal mengunggah file ke server Facebook: ${upData.error?.message || upRes.statusText}`,
          });
          return;
        }

        const finishBody: Record<string, string> = {
          upload_phase: 'finish',
          video_id: String(startData.video_id),
        };
        if (resolvedPostType === 'reel') {
          finishBody.video_state = 'PUBLISHED';
          if (safeCaption) finishBody.description = safeCaption;
        }
        const finishRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(accountId)}/${edge}`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${token}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(finishBody),
            signal: AbortSignal.timeout(30000),
          },
        );
        const finishData = (await finishRes.json().catch(() => ({}))) as {
          success?: boolean;
          post_id?: string;
          error?: { message?: string };
        };
        if (!finishRes.ok || finishData.error) {
          res.status(500).json({
            error: `Gagal mempublikasikan ${resolvedPostType} Facebook: ${finishData.error?.message || finishRes.statusText}`,
          });
          return;
        }

        const finalId = String(finishData.post_id || startData.video_id);
        res.json({
          ok: true,
          platform: 'facebook',
          postType: resolvedPostType,
          id: finalId,
          message:
            resolvedPostType === 'reel'
              ? 'Facebook Reel berhasil dipublikasikan.'
              : 'Facebook Story berhasil dipublikasikan.',
        });
        return;
      }

      // Instagram Graph API Resumable Upload (Post / Reel / Story)
      const igMediaType = resolvedPostType === 'story' ? 'STORIES' : 'REELS';
      const createPayload: Record<string, unknown> = {
        media_type: igMediaType,
        upload_type: 'resumable',
      };
      if (resolvedPostType !== 'story') {
        createPayload.share_to_feed = true;
        if (safeCaption) {
          createPayload.caption = safeCaption;
        }
      }

      const createRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(accountId)}/media`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(createPayload),
          signal: AbortSignal.timeout(25000),
        },
      );
      const createData = (await createRes.json().catch(() => ({}))) as {
        id?: string;
        uri?: string;
        error?: { message?: string };
      };
      if (!createRes.ok || !createData.id || !createData.uri) {
        res.status(500).json({
          error: `Gagal membuat container Instagram (${igMediaType}): ${createData.error?.message || createRes.statusText}`,
        });
        return;
      }

      const creationId = String(createData.id);
      const safeIgUploadUrl = assertAllowedHttpsUrl(
        createData.uri,
        META_GRAPH_ALLOWED_HOSTS,
        'Instagram',
      );
      const uploadRes = await fetch(safeIgUploadUrl.toString(), {
        method: 'POST',
        headers: {
          Authorization: `OAuth ${token}`,
          offset: '0',
          file_size: String(stat.size),
          'Content-Type': 'application/octet-stream',
        },
        body: videoBuffer,
        signal: AbortSignal.timeout(180000),
      });
      const uploadData = (await uploadRes.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        error?: { message?: string };
      };
      if (!uploadRes.ok || uploadData.error) {
        res.status(500).json({
          error: `Gagal mengunggah MP4 ke rupload Instagram: ${uploadData.error?.message || uploadData.message || uploadRes.statusText}`,
        });
        return;
      }

      // Poll container status before publishing
      let containerReady = false;
      let lastContainerErr = '';
      for (let attempt = 0; attempt < 24; attempt++) {
        await new Promise((r) => setTimeout(r, 2500));
        const stRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(creationId)}?fields=status_code,status`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(15000),
          },
        );
        const stData = (await stRes.json().catch(() => ({}))) as {
          status_code?: string;
          status?: string;
        };
        if (stData.status_code === 'FINISHED' || stData.status_code === 'PUBLISHED') {
          containerReady = true;
          break;
        }
        if (stData.status_code === 'ERROR' || stData.status_code === 'EXPIRED') {
          lastContainerErr = stData.status || stData.status_code;
          break;
        }
      }

      if (!containerReady) {
        res.status(500).json({
          error: lastContainerErr
            ? `Instagram gagal memproses video (${lastContainerErr}). Pastikan format/durasi sesuai (Story/Reel 9:16 disarankan).`
            : 'Pemrosesan container video di server Instagram melebihi batas waktu (60 detik).',
        });
        return;
      }

      const publishRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(accountId)}/media_publish`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ creation_id: creationId }),
          signal: AbortSignal.timeout(25000),
        },
      );
      const publishData = (await publishRes.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (!publishRes.ok || !publishData.id) {
        res.status(500).json({
          error: `Gagal mempublikasikan media Instagram: ${publishData.error?.message || publishRes.statusText}`,
        });
        return;
      }

      let permalink = '';
      try {
        const pRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(String(publishData.id))}?fields=permalink`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(10000),
          },
        );
        const pData = (await pRes.json().catch(() => ({}))) as { permalink?: string };
        if (pData.permalink) permalink = pData.permalink;
      } catch {
        // Optional permalink lookup
      }

      res.json({
        ok: true,
        platform: 'instagram',
        postType: resolvedPostType,
        id: String(publishData.id),
        ...(permalink ? { permalink } : {}),
        message:
          resolvedPostType === 'story'
            ? 'Instagram Story berhasil dipublikasikan.'
            : resolvedPostType === 'post'
              ? 'Postingan video Instagram (Share to Feed) berhasil dipublikasikan.'
              : 'Instagram Reel berhasil dipublikasikan.',
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal membagikan video ke Meta API.',
      });
    }
  });

  // 12c. YouTube Data API v3: Google OAuth Popup + Channel Verification + Resumable Upload (Shorts & Video)
  app.get('/api/auth/youtube/url', (req: Request, res: Response) => {
    cleanupSocialAuthStores();
    const clientId = process.env.YOUTUBE_CLIENT_ID?.trim();
    const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim();
    if (!clientId || !clientSecret) {
      res.status(400).json({
        error:
          'YOUTUBE_CLIENT_ID dan YOUTUBE_CLIENT_SECRET belum disetel di menu Setting Env. Anda tetap bisa menempel Access Token OAuth YouTube secara manual.',
      });
      return;
    }

    const baseUrl = getAppBaseUrl(req);
    const redirectUri = `${baseUrl}/auth/youtube/callback`;
    const state = crypto.randomBytes(16).toString('hex');
    youtubeOAuthStates.set(state, { createdAt: Date.now() });

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope:
        'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly',
      access_type: 'offline',
      include_granted_scopes: 'true',
      prompt: 'consent',
      state,
    });

    res.json({
      authUrl: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      redirectUri,
    });
  });

  app.get(
    ['/auth/youtube/callback', '/auth/youtube/callback/'],
    async (req: Request, res: Response) => {
      cleanupSocialAuthStores();
      const renderPopupResult = (payload: Record<string, unknown>, isError = false) => {
        const serialized = JSON.stringify(payload).replace(/</g, '\\u003c');
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!doctype html>
<html><head><meta charset="utf-8"><title>OAuth YouTube</title></head>
<body style="font-family:sans-serif;padding:24px;text-align:center;">
  <p>${isError ? 'Gagal menghubungkan akun YouTube.' : 'Akun YouTube berhasil terhubung! Menutup jendela...'}</p>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage(${serialized}, '*');
      }
    } catch (e) {}
    window.close();
  </script>
</body></html>`);
      };

      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const oauthError = typeof req.query.error === 'string' ? req.query.error : '';

      if (oauthError) {
        renderPopupResult({ type: 'OAUTH_AUTH_ERROR', provider: 'youtube', error: oauthError }, true);
        return;
      }
      if (!code || !state || !youtubeOAuthStates.has(state)) {
        renderPopupResult(
          { type: 'OAUTH_AUTH_ERROR', provider: 'youtube', error: 'Sesi OAuth tidak valid atau kedaluwarsa.' },
          true,
        );
        return;
      }
      youtubeOAuthStates.delete(state);

      const clientId = process.env.YOUTUBE_CLIENT_ID?.trim() || '';
      const clientSecret = process.env.YOUTUBE_CLIENT_SECRET?.trim() || '';
      const redirectUri = `${getAppBaseUrl(req)}/auth/youtube/callback`;

      try {
        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
          }),
          signal: AbortSignal.timeout(15000),
        });
        const tokenData = (await tokenRes.json().catch(() => ({}))) as {
          access_token?: string;
          expires_in?: number;
          error_description?: string;
          error?: string;
        };
        if (!tokenRes.ok || !tokenData.access_token) {
          renderPopupResult(
            {
              type: 'OAUTH_AUTH_ERROR',
              provider: 'youtube',
              error: tokenData.error_description || tokenData.error || 'Gagal menukar kode OAuth Google.',
            },
            true,
          );
          return;
        }

        let channelId = '';
        let channelTitle = '';
        try {
          const chRes = await fetch(
            'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
            {
              headers: { Authorization: `Bearer ${tokenData.access_token}` },
              signal: AbortSignal.timeout(10000),
            },
          );
          const chData = (await chRes.json().catch(() => ({}))) as {
            items?: Array<{ id?: string; snippet?: { title?: string } }>;
          };
          channelId = chData.items?.[0]?.id || '';
          channelTitle = chData.items?.[0]?.snippet?.title || '';
        } catch {
          // Optional channel lookup
        }

        const sessionKey = crypto.randomBytes(18).toString('hex');
        const ttlSec = Math.max(300, Math.min(3600, Number(tokenData.expires_in) || 3500));
        youtubeTokenVault.set(sessionKey, {
          accessToken: tokenData.access_token,
          expiresAt: Date.now() + ttlSec * 1000,
          channelId,
          channelTitle,
        });

        renderPopupResult({
          type: 'OAUTH_AUTH_SUCCESS',
          provider: 'youtube',
          sessionKey,
          channelId,
          channelTitle,
        });
      } catch (err) {
        renderPopupResult(
          {
            type: 'OAUTH_AUTH_ERROR',
            provider: 'youtube',
            error: err instanceof Error ? err.message : 'Kesalahan OAuth YouTube.',
          },
          true,
        );
      }
    },
  );

  app.post('/api/social/youtube/verify', async (req: Request, res: Response) => {
    try {
      const { sessionKey, accessToken: bodyToken } = req.body ?? {};
      const token = resolveYoutubeAccessToken(sessionKey, bodyToken);
      if (!token) {
        res.status(400).json({
          error:
            'Belum ada token akses YouTube. Klik "Hubungkan Google OAuth" atau tempel Access Token OAuth YouTube.',
        });
        return;
      }

      const chRes = await fetch(
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true',
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(15000),
        },
      );
      const chData = (await chRes.json().catch(() => ({}))) as {
        items?: Array<{
          id?: string;
          snippet?: { title?: string; customUrl?: string };
        }>;
        error?: { message?: string };
      };
      const ch = chData.items?.[0];
      if (!chRes.ok || !ch?.id) {
        res.status(500).json({
          error: `Gagal memverifikasi channel YouTube: ${chData.error?.message || 'Channel tidak ditemukan pada token ini.'}`,
        });
        return;
      }

      res.json({
        ok: true,
        channelId: String(ch.id),
        title: ch.snippet?.title || 'Channel YouTube',
        customUrl: ch.snippet?.customUrl || '',
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal memverifikasi channel YouTube.',
      });
    }
  });

  app.post('/api/social/youtube/publish', async (req: Request, res: Response) => {
    try {
      const {
        filename,
        postType = 'video',
        title = '',
        description = '',
        privacyStatus = 'private',
        sessionKey,
        accessToken: bodyToken,
      } = req.body ?? {};

      if (typeof filename !== 'string' || !filename.endsWith('.mp4')) {
        res.status(400).json({ error: 'File video MP4 hasil render tidak valid.' });
        return;
      }
      const resolvedFile = resolveConfinedPath(RENDERS_DIR, filename);
      if (!resolvedFile || !fs.existsSync(resolvedFile)) {
        res.status(404).json({ error: 'File video MP4 tidak ditemukan.' });
        return;
      }

      const token = resolveYoutubeAccessToken(sessionKey, bodyToken);
      if (!token) {
        res.status(400).json({
          error:
            'Belum ada token akses YouTube. Hubungkan akun Google via OAuth atau masukkan Access Token YouTube.',
        });
        return;
      }

      const resolvedType = postType === 'shorts' ? 'shorts' : 'video';
      const safePrivacy =
        privacyStatus === 'public' || privacyStatus === 'unlisted'
          ? privacyStatus
          : 'private';
      let finalTitle = String(title || 'Video AlurStudio').trim().slice(0, 95);
      let finalDesc = String(description || '').trim().slice(0, 4800);
      if (resolvedType === 'shorts') {
        if (!/#shorts\b/i.test(finalTitle) && finalTitle.length <= 86) {
          finalTitle = `${finalTitle} #Shorts`;
        }
        if (!/#shorts\b/i.test(finalDesc)) {
          finalDesc = finalDesc ? `${finalDesc}\n\n#Shorts` : '#Shorts';
        }
      }

      const stat = fs.statSync(resolvedFile);
      const initRes = await fetch(
        'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Length': String(stat.size),
            'X-Upload-Content-Type': 'video/mp4',
          },
          body: JSON.stringify({
            snippet: {
              title: finalTitle,
              description: finalDesc,
              categoryId: '24',
            },
            status: {
              privacyStatus: safePrivacy,
              selfDeclaredMadeForKids: false,
            },
          }),
          signal: AbortSignal.timeout(25000),
        },
      );

      if (!initRes.ok) {
        const errJson = (await initRes.json().catch(() => ({}))) as {
          error?: { message?: string };
        };
        res.status(500).json({
          error: `YouTube API menolak sesi unggahan: ${errJson.error?.message || initRes.statusText}`,
        });
        return;
      }

      const uploadLocation = initRes.headers.get('location') || '';
      if (!uploadLocation) {
        res.status(500).json({
          error: 'YouTube API tidak mengembalikan URL upload resumable.',
        });
        return;
      }

      const safeYtUrl = assertAllowedHttpsUrl(
        uploadLocation,
        YOUTUBE_UPLOAD_ALLOWED_HOSTS,
        'YouTube',
      );
      const videoBuffer = await fs.promises.readFile(resolvedFile);
      const putRes = await fetch(safeYtUrl.toString(), {
        method: 'PUT',
        headers: {
          'Content-Type': 'video/mp4',
          'Content-Length': String(stat.size),
        },
        body: videoBuffer,
        signal: AbortSignal.timeout(240000),
      });
      const putData = (await putRes.json().catch(() => ({}))) as {
        id?: string;
        error?: { message?: string };
      };
      if (!putRes.ok || !putData.id) {
        res.status(500).json({
          error: `Unggahan video ke YouTube gagal: ${putData.error?.message || putRes.statusText}`,
        });
        return;
      }

      const videoId = String(putData.id);
      const watchUrl =
        resolvedType === 'shorts'
          ? `https://www.youtube.com/shorts/${encodeURIComponent(videoId)}`
          : `https://youtu.be/${encodeURIComponent(videoId)}`;

      res.json({
        ok: true,
        videoId,
        watchUrl,
        studioUrl: `https://studio.youtube.com/video/${encodeURIComponent(videoId)}/edit`,
        postType: resolvedType,
      });
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal mengunggah video ke YouTube.',
      });
    }
  });

  // 10. App Distribution: Offline ZIP extractor, Google Account Transfer Kit & Master Build Prompt (.md)
  const buildCrc32Table = () => {
    const table = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      table[i] = c >>> 0;
    }
    return table;
  };
  const CRC32_TABLE = buildCrc32Table();
  const computeCrc32 = (buf: Buffer): number => {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  };

  const createZipBuffer = (entries: Array<{ name: string; data: Buffer }>): Buffer => {
    const localChunks: Buffer[] = [];
    const centralChunks: Buffer[] = [];
    let offset = 0;

    const now = new Date();
    const dosTime =
      ((now.getHours() & 0x1f) << 11) |
      ((now.getMinutes() & 0x3f) << 5) |
      ((now.getSeconds() >> 1) & 0x1f);
    const dosDate =
      ((Math.max(1980, now.getFullYear()) - 1980) << 9) |
      (((now.getMonth() + 1) & 0x0f) << 5) |
      (now.getDate() & 0x1f);

    for (const entry of entries) {
      const nameBuf = Buffer.from(entry.name.replace(/\\/g, '/'), 'utf8');
      const crc = computeCrc32(entry.data);
      const compressed = zlib.deflateRawSync(entry.data);
      const useDeflate = compressed.length < entry.data.length;
      const payload = useDeflate ? compressed : entry.data;
      const method = useDeflate ? 8 : 0;

      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(20, 4);
      localHeader.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
      localHeader.writeUInt16LE(method, 8);
      localHeader.writeUInt16LE(dosTime, 10);
      localHeader.writeUInt16LE(dosDate, 12);
      localHeader.writeUInt32LE(crc, 14);
      localHeader.writeUInt32LE(payload.length, 18);
      localHeader.writeUInt32LE(entry.data.length, 22);
      localHeader.writeUInt16LE(nameBuf.length, 26);
      localHeader.writeUInt16LE(0, 28);

      localChunks.push(localHeader, nameBuf, payload);

      const centralHeader = Buffer.alloc(46);
      centralHeader.writeUInt32LE(0x02014b50, 0);
      centralHeader.writeUInt16LE(20, 4);
      centralHeader.writeUInt16LE(20, 6);
      centralHeader.writeUInt16LE(0x0800, 8);
      centralHeader.writeUInt16LE(method, 10);
      centralHeader.writeUInt16LE(dosTime, 12);
      centralHeader.writeUInt16LE(dosDate, 14);
      centralHeader.writeUInt32LE(crc, 16);
      centralHeader.writeUInt32LE(payload.length, 20);
      centralHeader.writeUInt32LE(entry.data.length, 24);
      centralHeader.writeUInt16LE(nameBuf.length, 28);
      centralHeader.writeUInt16LE(0, 30);
      centralHeader.writeUInt16LE(0, 32);
      centralHeader.writeUInt16LE(0, 34);
      centralHeader.writeUInt16LE(0, 36);
      centralHeader.writeUInt32LE(0, 38);
      centralHeader.writeUInt32LE(offset, 42);

      centralChunks.push(centralHeader, nameBuf);
      offset += localHeader.length + nameBuf.length + payload.length;
    }

    const centralDirBuf = Buffer.concat(centralChunks);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralDirBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localChunks, centralDirBuf, eocd]);
  };

  const collectAppSourceEntries = (): Array<{ name: string; data: Buffer }> => {
    const entries: Array<{ name: string; data: Buffer }> = [];
    const excludedDirs = new Set([
      'node_modules',
      'dist',
      '.workspace',
      '.git',
      '.next',
      'coverage',
    ]);
    const excludedFiles = new Set(['.env', '.env.local', '.DS_Store']);

    const walk = (relDir: string) => {
      const absDir = relDir ? path.resolve(ROOT_DIR, relDir) : ROOT_DIR;
      if (!fs.existsSync(absDir)) return;
      const dirents = fs.readdirSync(absDir, { withFileTypes: true });
      for (const d of dirents) {
        const relPath = relDir ? `${relDir}/${d.name}` : d.name;
        if (d.isDirectory()) {
          if (excludedDirs.has(d.name)) continue;
          if (relPath === 'public/assets/aistudio') continue;
          walk(relPath);
        } else if (d.isFile()) {
          if (excludedFiles.has(d.name)) continue;
          if (d.name.endsWith('.mp4') && relPath.startsWith('.workspace')) continue;
          const full = path.resolve(ROOT_DIR, relPath);
          try {
            entries.push({
              name: `alurstudio-app/${relPath}`,
              data: fs.readFileSync(full),
            });
          } catch {
            // Skip unreadable transient files
          }
        }
      }
    };

    walk('');
    return entries;
  };

  const buildMasterAppPromptMarkdown = (): string => `# MASTER BUILD PROMPT — AlurStudio (Pipeline Produksi Video Storytelling AI)

Gunakan prompt ini langsung di **Google AI Studio Build** (atau Cursor / Windsurf / editor AI) pada akun Google mana pun untuk membangun ulang aplikasi **AlurStudio** secara utuh dari nol.

---

## 1. Perintah Utama (Prompt Untuk AI Builder)

> Bangun aplikasi web full-stack bernama **AlurStudio** — studio produksi video storytelling interaktif 16:9 berbasis **Express + tsx + Vite + React + TypeScript + Tailwind CSS + FFmpeg + Gemini API + Edge-TTS + ElevenLabs API + Telegram Bot API**.
>
> Aplikasi harus memiliki alur produksi **6 langkah berurutan**, mendukung multi-bahasa (**ID, EN, RU, AR, DE**), **Karakter Tetap (Face-Only Character Sheet Vision DNA)**, **Pemilih Gaya Visual (Komik 2D, Komik Doraemon/Shinchan, Webtoon, Manga, Doujin, Anime, Anime Chibi, Donghua, 3D Kartun, Pixar 3D, Claymation, Stickman, Realistic, Pop Art, Dongeng Cat Air, Vektor Flat, Pixel Art 16-bit, Kertas Potong, Noir, Sketsa Pensil)**, **Generator Ide Cerita Pintar**, **Pemisahan Tegas Narator vs Tokoh**, **Multi-Shot 1 Prompt per Baris VO (Suara = Gambar)**, **AI Auto-Prosody (Rate/Pitch/Volume per baris)**, **12 Efek Suara (SFX) Ternormalisasi + Mixing FFmpeg**, **Transisi Silky Crossfade (Pratinjau 0.85s & FFmpeg xfade 0.68s/0.75s)**, **Ekspor Offline ZIP**, dan **Ekspor/Impor \`project.json\` + Skema Android Kotlin**.

---

## 2. Arsitektur & Stack Teknis

- **Frontend**: React 19 + TypeScript + Tailwind CSS v4 (\`@import "tailwindcss";\`) + \`lucide-react\`. Tidak memakai \`window.alert\` / \`window.open\`.
- **Backend**: Express (\`server.ts\`) dijalankan dengan \`tsx server.ts\` di port \`3000\` dengan \`vite.middlewares\` di mode dev.
- **SDK AI**: \`@google/genai\` (gunakan model teks \`gemini-4-hydrogen\` dengan fallback \`gemini-3.1-flash-lite\`, serta \`ThinkingLevel.LOW\` + auto-continuation loop untuk cerita panjang 20–30 adegan).
- **Audio & TTS**:
  - **Edge-TTS** (gratis & unlimited via Microsoft Edge Neural WebSocket / \`edge-tts-universal\` daftar suara + SSML \`rate\`, \`pitch\`, \`volume\`).
  - **ElevenLabs API** (\`ELEVENLABS_API_KEY\`, kontrol speed, stability, similarity, seed, free-tier premade filter).
  - **Gemini TTS Preview** opsional untuk pratinjau cepat.
- **Video Render**: **FFmpeg** (\`libx264\`, profile Main, 1280x720 30fps, supersampling 1080p Lanczos anti-getar untuk \`zoompan\`, transisi \`xfade=transition=fade\` 0.68s antar shot dalam adegan & 0.75s antar adegan beserta \`acrossfade\` \`qsin\`, overlay subtitle multi-bahasa/RTL Arab, badge konteks kiri atas, watermark kanan atas, plus mixing SFX dengan \`adelay\` + \`amix\` + \`alimiter=limit=0.95\`). Dijalankan secara asinkron lewat antrean background (\`POST /api/video/render/start\` + polling \`GET /api/video/render/status/:jobId\`) dengan progres real-time agar render panjang 20–30 adegan bebas timeout proxy.
- **SFX Library**: Generator file WAV prosedural otomatis v2 ternormalisasi di \`.workspace/sfx/*.wav\` (\`whoosh_soft\`, \`notification_ping\`, \`door_knock\`, \`footsteps_calm\`, \`paper_flip\`, \`camera_snap\`, \`heartbeat_tense\`, \`dramatic_hit\`, \`chime_warm\`, \`clock_tick\`, \`rain_soft\`, \`wind_night\`).

---

## 3. Struktur Data Utama (\`StoryProject\`)

- \`project_title\`, \`story_idea\`, \`narrative_mode\` (\`'auto' | 'third_person' | 'first_person' | 'pov'\`), \`include_narrator\` (\`boolean\`, \`true\` = Dengan Narator & Dialog Tokoh, \`false\` = Tanpa Narator / Full Dialog Tokoh), \`target_main_scenes\` (3–30), \`target_include_detour\`, \`channel_watermark\`, \`visual_style_anchor\`, \`language\` (\`'id' | 'en' | 'ru' | 'ar' | 'de'\`).
- \`vo_provider\`: \`'edge_tts' | 'elevenlabs'\`, beserta parameter global \`edge_tts_rate\`, \`edge_tts_pitch\`, \`edge_tts_volume\`, \`voice_speed\`, \`voice_style_exaggeration\`, \`elevenlabs_model_id\`.
- \`hook_tts\`: teks hook 3–10 detik, speaker, \`edge_rate\`, \`edge_pitch\`, \`edge_volume\`, \`prosody_note\`, \`audio_url\`, \`duration_sec\`, \`rendered_voice\`.
- \`narrator_voice\`: konfigurasi suara khusus untuk speaker \`narrator\` (terpisah dari \`char_a\`..\`char_d\`).
- \`characters[]\` (\`char_a\` s/d \`char_d\`): \`id\`, \`name\`, \`role\`, \`visual_bible\` (English, tanpa "or"), \`reference_sheet_url\`, \`dna_locked\`, \`voice_style\`, \`voice_locked\`, \`edge_voice\`, \`edge_rate\`, \`edge_pitch\`, \`edge_volume\`, \`voice_stability\`, \`voice_similarity\`, \`voice_seed\`.
- \`locations[]\`: \`id\`, \`name\`, \`environment_dna\`, \`dna_locked\`.
- \`scenes[]\`:
  - \`scene_id\` (\`scene_01_main\`, cabang \`scene_01_opt_a\`, \`scene_01_opt_b\`), \`track\` (\`'main_spine' | 'detour'\`), \`badge\`, \`location_id\`, \`cast_ids\`, \`primary_speaker\`.
  - \`image_file\`, \`image_url\`, \`image_prompt\`, \`camera_motion\` (\`slow_zoom_in | slow_zoom_out | pan_left | pan_right | static\`).
  - \`extra_images[]\`: untuk adegan dengan 2+ baris VO (baik dialog multi-karakter maupun pembicara sama/narator) agar Shot 1, Shot 2, dst. memiliki prompt & gambar masing-masing (\`speaker\`, \`line_id\`, \`caption\`, \`image_url\`, \`camera_motion\`).
  - \`sfx_id\`, \`sfx_timing\` (\`'start' | 'middle' | 'end'\`), \`sfx_volume\`.
  - \`lines[]\`: \`line_id\`, \`speaker\`, \`text\`, \`audio_url\`, \`duration_sec\`, \`edge_rate\`, \`edge_pitch\`, \`edge_volume\`, \`prosody_note\`, \`rendered_voice\`, \`audio_locked\`.
  - \`interactive_choice\`: opsi detour-and-merge kembali ke \`scene_02_main\`.

---

## 4. Rincian Alur 6 Langkah di UI

### Langkah 01 — Cerita & Gemini (\`StoryGeneratorStep.tsx\`)
1. **Ide Cerita & Generator Ide Pintar**: Textarea ide cerita + tombol **"Tidak Ada Ide? Generate Ide Cerita"** membuka popup berisi kategori (CEO Menyamar, Isekai Overpower, Satir Pemerintahan, Cerita Pinggir Jurang, Komedi Pecah Anti-Garing, Cerita Rakyat, Drama Percintaan, Petualangan, Misteri & Thriller, Drama Keluarga, Fantasi & Sci-Fi), input kata kunci, tombol **Generate Ulang Ide**, serta penanda **"Sudah Pernah / Lewati"** agar ide tidak berulang. Jangan campurkan nama Karakter Tetap ke generator ide kecuali user mencentang opsi inklusi eksplisit.
2. **Pengaturan Dasar**: Gaya Penceritaan (Otomatis, Orang Ketiga, Orang Pertama, POV Kamu), Opsi **Dengan Narator / Tanpa Narator (Full Dialog Tokoh)**, Bahasa Naskah & VO, Target Jumlah Adegan (3–30, fleksibel + auto-continuation di server agar memilih 20 scene benar-benar menghasilkan ~20 scene), Watermark Channel, Toggle Cabang Detour.
3. **Tipe Gambar & Karakter Tetap**:
   - Preset gaya visual: Komik 2D Hangat, Komik Klasik (Doraemon/Shinchan), Komik Webtoon, Manga (Hitam Putih), Doujin (Komik Indie), Anime Cinematic, Anime Chibi, Donghua, 3D Kartun, Pixar 3D Animation, Claymation, Stickman, Realistic (Manusia Nyata), Komik Pop Art, Buku Dongeng Cat Air, Vektor Flat Edukasi, Pixel Art 16-bit, Kertas Potong (Collage), Graphic Novel Noir, Sketsa Pensil Hitam Putih.
   - **Tab Karakter Tetap (\`localStorage\`)**: Unggah Character Sheet PNG/JPG -> Gemini Vision mengekstrak **HANYA detail wajah, ekspresi, usia, rambut, aksesori kepala (Face-Only DNA)** dalam bahasa Inggris; pakaian selalu mengikuti alur cerita baru!
4. **Workspace Hasil Naskah**: Edit judul, Hook TTS (dengan generator 3 variasi hook), Audit Sinkron VO & Visual, editor adegan per baris (termasuk pemisahan \`narrator\` vs tokoh) + pilih SFX, atur slider volume SFX, & putar pratinjau SFX, Tab Tokoh, Tab Karakter Tetap, Tab Tempat & Latar.

### Langkah 02 — Panel Gambar Google Flow (\`GoogleFlowStep.tsx\`)
- Menampilkan daftar adegan dan multi-shot per adegan (\`Shot 01\`, \`Shot 02\`, ...) lengkap dengan tab **Prompt Shot 1 / Shot 2** & pratinjau baris VO pasangannya.
- Tombol **Buat N Prompt Shot (1 per VO)** + saran shot AI Gemini yang membaca baris VO spesifik untuk shot ke-N (termasuk adegan 1 tokoh dengan 2+ kalimat berbeda).
- Auto-inject DNA Karakter Terkunci + DNA Latar Terkunci + Gaya Visual pada prompt Google Flow yang siap salin.
- Unggah 1 atau banyak gambar per adegan; fitur **Gemini Vision Tulis Ulang VO dari Gambar** membaca urutan gambar mulai Shot 01 agar narasi cocok dengan visual yang diunggah.
- Backup gambar otomatis di IndexedDB browser agar tahan restart server.

### Langkah 03 — Suara VO TTS (\`VoiceoverStep.tsx\`)
- Pilihan 2 mesin: **Edge-TTS (Microsoft Neural)** & **ElevenLabs API**, termasuk pemetaan suara khusus untuk **Narator** yang terpisah dari tokoh \`char_a\`..\`char_d\`.
- Setiap baris pemilih suara (Narator & Tokoh A–D, baik Edge-TTS maupun ElevenLabs, termasuk di Tab Karakter Tetap) memakai pemilih dengan **kolom pencarian instan** (nama, bahasa, gender pria/wanita, kode/voice_id) dan tab filter cepat.
- Tombol **Kalibrasi Nada & Tempo AI (Gemini)** menganalisis emosi teks + karakter setiap baris menjadi \`edge_rate\`, \`edge_pitch\`, \`edge_volume\`, dan \`prosody_note\`.
- Sistem **Lock Voice** ketat (\`voice_locked\` & \`rendered_voice\`) + detektor *Lock Voice Mismatch* (otomatis mendeteksi jika file audio tidak sesuai suara tokoh saat ini + tombol perbaikan 1-klik).
- Pemutar audio per baris, uji suara per tokoh, render yang belum ada, dan render ulang semua.

### Langkah 04 — Pratinjau Interaktif (\`InteractivePreviewStep.tsx\`)
- Pemutar 16:9 dengan animasi Ken Burns yang dapat dijeda mulus (\`kb-paused\`), transisi *cross-dissolve* dual-layer sinkron (\`useLayoutEffect\`, 0.85s tanpa kedip 1-frame), pergantian multi-shot sinkron dengan pembicara & durasi audio aktual baris aktif, subtitle bawah, badge konteks, watermark, pemutaran SFX di \`start/middle/end\`, dan overlay pilihan interaktif Detour-and-Merge.

### Langkah 05 — Render MP4 & Telegram (\`RenderTelegramStep.tsx\`)
- Pre-flight check kesiapan gambar, audio VO, Lock Voice, dan SFX.
- Pemilihan cabang detour yang dirender, toggle Hook/Subtitle/Badge/Watermark/SFX.
- Render FFmpeg 1280x720 30fps H.264 Main ke \`.mp4\` dengan transisi \`xfade\` halus (0.68s antar shot dalam 1 adegan & 0.75s antar adegan + \`acrossfade\` kurva sinus + \`alimiter\` untuk SFX) + unduh MP4 + verifikasi bot Telegram & kirim langsung sebagai video/dokumen.

### Langkah 06 — Ekspor, Aplikasi Offline & .MD (\`ExportAndroidStep.tsx\`)
- Ekspor & Impor \`project.json\` lengkap (termasuk \`extra_images\` multi-shot, \`narrator_voice\`, \`location_dna_locks\`, \`sfx_volume\`, dan prosodi Edge-TTS), ringkasan jumlah adegan/prompt/VO/SFX, serta generator data class Kotlin \`StoryProject.kt\` terbaru untuk Android Studio.
- **3 Tombol Paket Aplikasi**:
  1. **Ekstrak Aplikasi Offline (.ZIP)** -> \`/api/app/export-offline-zip?mode=offline\`
  2. **Salin ke Akun Google Lain** -> paket transfer ZIP + salin \`ALURSTUDIO_BUILD_PROMPT.md\` + panduan Remix / buat ulang di akun Google baru.
  3. **Buat File .MD Perintah Aplikasi** -> \`/api/app/build-prompt-md\`.

---

## 5. Variabel Lingkungan (\`.env.example\`)

\`\`\`env
GEMINI_API_KEY=your_gemini_api_key_here
ELEVENLABS_API_KEY=optional_elevenlabs_api_key
TELEGRAM_BOT_TOKEN=optional_telegram_bot_token
TELEGRAM_CHAT_ID=optional_telegram_chat_id
\`\`\`
`;

  const buildOfflineReadmeMarkdown = (): string => `# AlurStudio — Panduan Menjalankan Aplikasi Secara Offline / Lokal

Paket ini berisi seluruh kode sumber lengkap aplikasi **AlurStudio** (bukan file proyek cerita) agar dapat Anda jalankan di laptop/PC sendiri (Windows, macOS, atau Linux).

## Prasyarat Sistem
1. **Node.js versi 20 atau lebih baru** (disarankan LTS: https://nodejs.org)
2. **FFmpeg** terinstal dan terdaftar di \`PATH\` terminal (wajib hanya untuk fitur Render MP4 di Langkah 05):
   - Windows (PowerShell/Winget): \`winget install Gyan.FFmpeg\`
   - macOS (Homebrew): \`brew install ffmpeg\`
   - Ubuntu / Debian: \`sudo apt update && sudo apt install -y ffmpeg\`

## Langkah Menjalankan
1. Ekstrak file ZIP ini ke folder pilihan Anda.
2. Buka terminal di dalam folder \`alurstudio-app\`.
3. Salin \`.env.example\` menjadi \`.env\` lalu isi API Key Anda:
   \`\`\`bash
   GEMINI_API_KEY=AIza...wajib_untuk_fitur_gemini
   # Opsional jika memakai ElevenLabs & Telegram:
   ELEVENLABS_API_KEY=
   TELEGRAM_BOT_TOKEN=
   TELEGRAM_CHAT_ID=
   \`\`\`
4. Instal dependensi:
   \`\`\`bash
   npm install
   \`\`\`
5. Jalankan server pengembangan di port \`3000\`:
   \`\`\`bash
   npm run dev
   \`\`\`
6. Buka browser dan akses: **http://localhost:3000**

## Mode Produksi (Opsional)
\`\`\`bash
npm run build
NODE_ENV=production npm start
\`\`\`
`;

  const buildGoogleTransferGuideMarkdown = (): string => `# Panduan Menyalin AlurStudio ke Akun Google Lain

Ada 2 cara mudah untuk menduplikasi seluruh aplikasi **AlurStudio** ke akun Google lain di Google AI Studio:

## Cara A — Paling Cepat (Remix Langsung di AI Studio)
1. Pastikan aplikasi ini dibagikan (Share URL) dari akun Google lama, atau salin link proyek AI Studio Anda.
2. Buka link tersebut di browser yang sudah login dengan **akun Google baru**.
3. Klik tombol **Remix** di pojok kanan atas layar AI Studio agar salinan aplikasi otomatis masuk ke akun Google baru.
4. Buka menu **menu Setting Env** di akun baru lalu masukkan \`GEMINI_API_KEY\` (dan opsional \`ELEVENLABS_API_KEY\`, \`TELEGRAM_BOT_TOKEN\`, \`TELEGRAM_CHAT_ID\`).

## Cara B — Bangun dari File Perintah (.MD) di Akun Google Baru
1. Login ke https://aistudio.google.com menggunakan **akun Google tujuan**.
2. Buat proyek **Build** baru yang kosong.
3. Buka file \`ALURSTUDIO_BUILD_PROMPT.md\` yang ada di dalam paket transfer ini, salin seluruh isinya, lalu tempel ke kolom perintah Build AI Studio.
4. Setelah aplikasi selesai dibangun, tambahkan \`GEMINI_API_KEY\` di **menu Setting Env**.
`;

  app.get('/api/app/build-prompt-md', (req: Request, res: Response) => {
    const markdown = buildMasterAppPromptMarkdown();
    if (String(req.query.format || '') === 'json') {
      res.json({
        filename: 'ALURSTUDIO_BUILD_PROMPT.md',
        content: markdown,
        bytes: Buffer.byteLength(markdown, 'utf8'),
      });
      return;
    }
    res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="ALURSTUDIO_BUILD_PROMPT.md"',
    );
    res.setHeader('Cache-Control', 'no-store');
    res.send(markdown);
  });

  app.get('/api/app/export-offline-zip', (req: Request, res: Response) => {
    try {
      const mode = String(req.query.mode || 'offline') === 'transfer' ? 'transfer' : 'offline';
      const entries = collectAppSourceEntries();
      entries.push({
        name: 'alurstudio-app/README_OFFLINE.md',
        data: Buffer.from(buildOfflineReadmeMarkdown(), 'utf8'),
      });
      entries.push({
        name: 'alurstudio-app/ALURSTUDIO_BUILD_PROMPT.md',
        data: Buffer.from(buildMasterAppPromptMarkdown(), 'utf8'),
      });
      if (mode === 'transfer') {
        entries.push({
          name: 'alurstudio-app/PANDUAN_PINDAH_AKUN_GOOGLE.md',
          data: Buffer.from(buildGoogleTransferGuideMarkdown(), 'utf8'),
        });
      }

      const zipBuf = createZipBuffer(entries);
      const filename =
        mode === 'transfer'
          ? 'AlurStudio_Transfer_Akun_Google.zip'
          : 'AlurStudio_Offline_App.zip';

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(zipBuf.length));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename}"`,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(zipBuf);
    } catch (err) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : 'Gagal mengekstrak paket aplikasi ke ZIP.',
      });
    }
  });

  // ── Cloudflare Workers AI FLUX.2 Multi-Reference Image Generation (Lock DNA + Character Sheets) ──
  const CLOUDFLARE_FLUX_MODELS = new Set([
    '@cf/black-forest-labs/flux-2-klein-4b',
    '@cf/black-forest-labs/flux-2-klein-9b',
    '@cf/black-forest-labs/flux-2-dev',
  ]);

  const detectImageFormatByMagic = (
    buf: Buffer,
  ): { ext: 'png' | 'jpg' | 'webp'; mime: string } | null => {
    if (buf.length < 12) return null;
    if (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    ) {
      return { ext: 'png', mime: 'image/png' };
    }
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { ext: 'jpg', mime: 'image/jpeg' };
    }
    if (
      buf.toString('ascii', 0, 4) === 'RIFF' &&
      buf.toString('ascii', 8, 12) === 'WEBP'
    ) {
      return { ext: 'webp', mime: 'image/webp' };
    }
    return null;
  };

  const loadLocalReferenceImage = (
    rawRef: string,
  ): { buffer: Buffer; mime: string; ext: 'png' | 'jpg' | 'webp' } | null => {
    const trimmed = String(rawRef || '').trim();
    if (!trimmed) return null;

    // 1. Confined workspace image (/api/workspace/images/<name>, ignoring optional cache-busting query)
    const strippedQuery = trimmed.split('?')[0];
    const wsMatch = strippedQuery.match(/^\/api\/workspace\/images\/([a-zA-Z0-9_.-]+)$/);
    if (wsMatch) {
      const target = resolveConfinedPath(IMAGES_DIR, path.basename(wsMatch[1]));
      if (!target || !fs.existsSync(target)) return null;
      const buf = fs.readFileSync(target);
      if (buf.length > 8 * 1024 * 1024) return null;
      const detected = detectImageFormatByMagic(buf);
      if (!detected) return null;
      return { buffer: buf, mime: detected.mime, ext: detected.ext };
    }

    // 2. Validated base64 image data URL
    const dataMatch = trimmed.match(
      /^data:(image\/(png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/,
    );
    if (dataMatch) {
      const buf = Buffer.from(dataMatch[3], 'base64');
      if (buf.length > 8 * 1024 * 1024) return null;
      const detected = detectImageFormatByMagic(buf);
      if (!detected) return null;
      return { buffer: buf, mime: detected.mime, ext: detected.ext };
    }

    // Reject external arbitrary URLs (no SSRF)
    return null;
  };

  interface NormalizedFluxRefItem {
    url: string;
    name: string;
    role: 'character' | 'continuity' | 'same_pose';
    side: string;
    faceHint: string;
    outfitHint: string;
  }

  const normalizeFluxPromptCore = (rawPrompt: string): string => {
    const trimmed = String(rawPrompt || '').trim();
    if (!trimmed) return '';

    // If the caller sent a Google Flow JSON prompt, extract clean positive prose instead of raw JSON braces
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        const str = (k: string) =>
          typeof obj[k] === 'string' ? String(obj[k]).trim() : '';
        const parts = [
          str('style'),
          str('shot'),
          str('composition'),
          str('time_and_place') ? `Time and place: ${str('time_and_place')}` : '',
          str('setting') ? `Setting and lighting: ${str('setting')}` : '',
          str('action') ? `Action: ${str('action')}` : '',
          str('expression') ? `Expression: ${str('expression')}` : '',
          str('clothing') ? `Exact clothing: ${str('clothing')}` : '',
          str('accessories_lock') ? `Accessories: ${str('accessories_lock')}` : '',
        ].filter(Boolean);
        if (parts.length > 0) {
          return parts.join('. ').replace(/\.{2,}/g, '.').trim();
        }
      } catch {
        // Fall through to plain text cleanup
      }
    }

    // Strip Flow-only negative lists ("Avoid: ...") because FLUX.2 attends positively to words listed inside them
    return trimmed
      .replace(/\s*Avoid:\s*[\s\S]*$/i, '')
      .replace(/\s*text_in_image\s*:\s*none\.?/gi, '')
      .replace(/\s{2,}/g, ' ')
      .trim();
  };

  const buildFlux2BoundPrompt = (
    corePrompt: string,
    boundItems: Array<{ index: number; item: NormalizedFluxRefItem }>,
  ): string => {
    if (boundItems.length === 0) {
      return corePrompt.slice(0, 3200);
    }

    const lines: string[] = [
      'CRITICAL MULTI-REFERENCE IDENTITY LOCK (follow attached images strictly):',
    ];

    for (const { index, item } of boundItems) {
      const safeName = item.name.replace(/[\r\n]+/g, ' ').trim().slice(0, 60) || `Character ${index}`;
      if (item.role === 'same_pose') {
        lines.push(
          `- image ${index} is the EXACT SAME-POSE BASE FRAME (${safeName}): KEEP the EXACT SAME camera angle, zoom level, framing, body posture, hand position, clothing, and background layout from image ${index}. ONLY change the character's facial expression, eyes, eyebrows, mouth, and subtle comic reaction cue (e.g. blush, sweat drop, shocked gasp, angry frown).`,
        );
      } else if (item.role === 'continuity') {
        lines.push(
          `- image ${index} is a STYLE-ONLY continuity reference (${safeName}): match its illustration linework, cel-shading polish, color palette, lighting mood, and general location vibe ONLY. Apply this SAME rendering style to EVERY person in the frame, including background crowd and extras, so all figures look drawn in one illustration. STRICTLY DO NOT copy, trace, or repeat the pose, body position, hand placement, camera angle, framing, character layout, or object/ball positions from image ${index} — draw a completely fresh shot matching the SCENE TO GENERATE below.`,
        );
      } else {
        const sideLabel = item.side ? ` (placed on viewer's ${item.side})` : '';
        const faceClean = item.faceHint
          ? ` Key facial traits to preserve: ${item.faceHint.replace(/[\r\n]+/g, ' ').trim().slice(0, 220)}.`
          : '';
        const outfitRule = item.outfitHint
          ? ` IGNORE any clothing, uniform, blazer, or tank top worn in image ${index}; dress ${safeName} in: ${item.outfitHint.replace(/[\r\n]+/g, ' ').trim().slice(0, 220)}.`
          : '';
        lines.push(
          `- image ${index} is ${safeName}${sideLabel}: copy ${safeName}'s EXACT face shape, eye shape, iris color, eyebrows, nose, mouth proportions, skin tone, hair silhouette/color, and glasses/accessories from image ${index}.${faceClean} IGNORE any text headers, labels, banners, watermarks, or background scenery in image ${index}.${outfitRule}`,
        );
      }
    }

    const header = lines.join('\n');
    const cleanCore = normalizeFluxPromptCore(corePrompt);
    const maxCore = Math.max(800, 3800 - header.length - 80);
    const clippedCore =
      cleanCore.length > maxCore
        ? `${cleanCore.slice(0, maxCore).replace(/\s+\S*$/, '')}.`
        : cleanCore;

    return `${header}\n\nSCENE TO GENERATE:\n${clippedCore}\n\nRender with consistent high-craft facial fidelity, crisp expressive eyes matching each character reference, clean anatomy, and zero text, labels, speech bubbles, or watermarks.`.trim();
  };

  app.post('/api/cloudflare/generate-image', async (req: Request, res: Response) => {
    try {
      const cfEntry = keyPool.pick('cloudflare');
      const accountId = String(cfEntry?.accountId || '').trim();
      const apiToken = String(cfEntry?.apiToken || '').trim();
      if (!accountId || !apiToken) {
        res.status(503).json({
          error:
            'CLOUDFLARE_ACCOUNT_ID atau CLOUDFLARE_API_TOKEN belum diatur di menu Setting Env.',
        });
        return;
      }
      if (!/^[a-f0-9]{16,64}$/i.test(accountId)) {
        res.status(400).json({
          error: 'Format CLOUDFLARE_ACCOUNT_ID tidak valid (harus ID hex akun Cloudflare).',
        });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const rawPrompt = String(body.prompt || '').trim();
      if (!rawPrompt) {
        res.status(400).json({ error: 'Prompt gambar wajib diisi.' });
        return;
      }
      const sceneId = String(body.sceneId || 'scene').trim().slice(0, 80);
      const aspectRatio = body.aspectRatio === '9:16' ? '9:16' : '16:9';
      const resolution = body.resolution === 'standard' ? 'standard' : 'high';
      const rawModel = String(body.model || '@cf/black-forest-labs/flux-2-klein-9b').trim();
      const modelId = CLOUDFLARE_FLUX_MODELS.has(rawModel)
        ? rawModel
        : '@cf/black-forest-labs/flux-2-klein-9b';

      // Multiples of 64: high ~1.0MP (faces stay crisp), standard ~0.59MP (fast/low neuron)
      const width =
        aspectRatio === '9:16'
          ? resolution === 'high'
            ? 768
            : 576
          : resolution === 'high'
            ? 1344
            : 1024;
      const height =
        aspectRatio === '9:16'
          ? resolution === 'high'
            ? 1344
            : 1024
          : resolution === 'high'
            ? 768
            : 576;

      // Normalize reference inputs (prefer structured referenceMeta; fallback to anonymous referenceUrls)
      const candidateRefs: NormalizedFluxRefItem[] = [];
      if (Array.isArray(body.referenceMeta) && body.referenceMeta.length > 0) {
        for (const raw of body.referenceMeta.slice(0, 4)) {
          if (!raw || typeof raw !== 'object') continue;
          const obj = raw as Record<string, unknown>;
          const url = typeof obj.url === 'string' ? obj.url.trim() : '';
          if (!url) continue;
          candidateRefs.push({
            url,
            name: typeof obj.name === 'string' ? obj.name.trim() : '',
            role:
              obj.role === 'same_pose'
                ? 'same_pose'
                : obj.role === 'continuity'
                  ? 'continuity'
                  : 'character',
            side: typeof obj.side === 'string' ? obj.side.trim() : '',
            faceHint: typeof obj.faceHint === 'string' ? obj.faceHint.trim() : '',
            outfitHint: typeof obj.outfitHint === 'string' ? obj.outfitHint.trim() : '',
          });
        }
      } else if (Array.isArray(body.referenceUrls)) {
        for (const rawRef of body.referenceUrls.slice(0, 4)) {
          if (typeof rawRef !== 'string' || !rawRef.trim()) continue;
          candidateRefs.push({
            url: rawRef.trim(),
            name: '',
            role: 'character',
            side: '',
            faceHint: '',
            outfitHint: '',
          });
        }
      }

      const form = new FormData();
      form.append('width', String(width));
      form.append('height', String(height));

      if (modelId === '@cf/black-forest-labs/flux-2-dev') {
        const steps = Math.max(12, Math.min(28, Math.round(Number(body.steps) || 25)));
        form.append('steps', String(steps));
      }

      const boundItems: Array<{ index: number; item: NormalizedFluxRefItem }> = [];
      const boundRefs: string[] = [];
      let refCount = 0;
      let skippedRefs = 0;

      for (const item of candidateRefs) {
        const loaded = loadLocalReferenceImage(item.url);
        if (!loaded) {
          skippedRefs += 1;
          continue;
        }
        const blob = new Blob([new Uint8Array(loaded.buffer)], { type: loaded.mime });
        form.append(`input_image_${refCount}`, blob, `ref_${refCount}.${loaded.ext}`);
        refCount += 1;
        boundItems.push({ index: refCount, item });
        boundRefs.push(item.name || `image ${refCount}`);
        if (refCount >= 4) break;
      }

      const hasStructuredMeta = boundItems.some((b) => Boolean(b.item.name));
      const finalPrompt = hasStructuredMeta
        ? buildFlux2BoundPrompt(rawPrompt, boundItems)
        : normalizeFluxPromptCore(rawPrompt).slice(0, 3800);
      form.append('prompt', finalPrompt);

      const cfRes = await cloudflareRunWithFailover(modelId, form);

      const contentType = String(cfRes.headers.get('content-type') || '').toLowerCase();
      let imageBuffer: Buffer | null = null;

      if (cfRes.ok && contentType.startsWith('image/')) {
        imageBuffer = Buffer.from(await cfRes.arrayBuffer());
      } else {
        const rawText = await cfRes.text();
        let parsed: Record<string, unknown> = {};
        try {
          parsed = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
        } catch {
          parsed = {};
        }

        if (!cfRes.ok || parsed.success === false) {
          const cfErrors = Array.isArray(parsed.errors)
            ? parsed.errors
                .map((e) =>
                  e && typeof e === 'object'
                    ? String((e as { message?: unknown }).message || '')
                    : '',
                )
                .filter(Boolean)
                .join('; ')
            : '';
          const status = cfRes.status === 429 ? 429 : cfRes.status >= 400 ? cfRes.status : 502;
          let friendly = cfErrors || `Cloudflare Workers AI gagal (${cfRes.status}).`;
          if (/neuron|quota|limit|429/i.test(friendly) || cfRes.status === 429) {
            friendly =
              'Kuota harian gratis Cloudflare (10.000 neurons/hari) sedang habis atau dibatasi sementara. Coba lagi nanti, turunkan resolusi ke Hemat, atau ganti ke Klein 4B.';
          } else if (cfRes.status === 401 || cfRes.status === 403) {
            friendly =
              'Token Cloudflare tidak valid atau belum punya izin Workers AI. Periksa CLOUDFLARE_API_TOKEN & CLOUDFLARE_ACCOUNT_ID di menu Setting Env.';
          }
          res.status(status).json({ error: friendly });
          return;
        }

        const resultObj =
          parsed.result && typeof parsed.result === 'object'
            ? (parsed.result as Record<string, unknown>)
            : {};
        const b64 = typeof resultObj.image === 'string' ? resultObj.image.trim() : '';
        if (!b64) {
          res.status(502).json({
            error: 'Respons Cloudflare Workers AI tidak berisi data gambar.',
          });
          return;
        }
        const cleanedB64 = b64.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
        imageBuffer = Buffer.from(cleanedB64, 'base64');
      }

      if (!imageBuffer || imageBuffer.length === 0) {
        res.status(502).json({ error: 'File gambar hasil Cloudflare kosong.' });
        return;
      }
      if (imageBuffer.length > 12 * 1024 * 1024) {
        res.status(502).json({ error: 'Ukuran gambar hasil melebihi batas 12 MB.' });
        return;
      }

      const detected = detectImageFormatByMagic(imageBuffer);
      if (!detected) {
        res.status(502).json({
          error: 'Format gambar yang dikembalikan Cloudflare tidak dikenali.',
        });
        return;
      }

      const safeName = `cf_${sanitizeSlug(sceneId, 'sc')}_${Date.now()}.${detected.ext}`;
      const targetPath = resolveConfinedPath(IMAGES_DIR, safeName);
      if (!targetPath) {
        res.status(400).json({ error: 'Nama file output tidak valid.' });
        return;
      }

      fs.writeFileSync(targetPath, imageBuffer);
      const dataUrl =
        imageBuffer.length <= 4 * 1024 * 1024
          ? `data:${detected.mime};base64,${imageBuffer.toString('base64')}`
          : '';

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        imageUrl: `/api/workspace/images/${safeName}`,
        filename: safeName,
        dataUrl,
        model: modelId,
        refCount,
        skippedRefs,
        boundRefs,
        width,
        height,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Gagal membuat gambar via Cloudflare Workers AI.';
      res.status(500).json({ error: msg });
    }
  });

  // ── Gemini Image Generation (alternative provider with identical payload/response shape) ──
  app.post('/api/gemini/generate-image', async (req: Request, res: Response) => {
    let logSceneId = 'scene';
    let logRefCount = 0;
    try {
      if (!keyPool.hasAny('gemini')) {
        console.error(
          `[gemini-image] failed sceneId=${logSceneId} model=${GEMINI_IMAGE_MODEL} refs=${logRefCount} status=503`,
        );
        res.status(503).json({
          error:
            'GEMINI_API_KEY belum terkonfigurasi di server. Silakan cek pengaturan menu Setting Env.',
        });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const rawPrompt = String(body.prompt || '').trim();
      if (!rawPrompt) {
        res.status(400).json({ error: 'Prompt gambar wajib diisi.' });
        return;
      }
      const sceneId = String(body.sceneId || 'scene').trim().slice(0, 80);
      logSceneId = sceneId;
      const aspectRatio: '16:9' | '9:16' =
        body.aspectRatio === '9:16' ? '9:16' : '16:9';
      const resolution = body.resolution === 'standard' ? 'standard' : 'high';

      // Nominal target dimensions matching Cloudflare response shape
      const width =
        aspectRatio === '9:16'
          ? resolution === 'high'
            ? 768
            : 576
          : resolution === 'high'
            ? 1344
            : 1024;
      const height =
        aspectRatio === '9:16'
          ? resolution === 'high'
            ? 1344
            : 1024
          : resolution === 'high'
            ? 768
            : 576;

      // Normalize up to 4 structured reference images (prefer referenceMeta, fallback to referenceUrls)
      const candidateRefs: NormalizedFluxRefItem[] = [];
      if (Array.isArray(body.referenceMeta) && body.referenceMeta.length > 0) {
        for (const raw of body.referenceMeta.slice(0, 4)) {
          if (!raw || typeof raw !== 'object') continue;
          const obj = raw as Record<string, unknown>;
          const url = typeof obj.url === 'string' ? obj.url.trim() : '';
          if (!url) continue;
          candidateRefs.push({
            url,
            name: typeof obj.name === 'string' ? obj.name.trim() : '',
            role:
              obj.role === 'same_pose'
                ? 'same_pose'
                : obj.role === 'continuity'
                  ? 'continuity'
                  : 'character',
            side: typeof obj.side === 'string' ? obj.side.trim() : '',
            faceHint: typeof obj.faceHint === 'string' ? obj.faceHint.trim() : '',
            outfitHint: typeof obj.outfitHint === 'string' ? obj.outfitHint.trim() : '',
          });
        }
      } else if (Array.isArray(body.referenceUrls)) {
        for (const rawRef of body.referenceUrls.slice(0, 4)) {
          if (typeof rawRef !== 'string' || !rawRef.trim()) continue;
          candidateRefs.push({
            url: rawRef.trim(),
            name: '',
            role: 'character',
            side: '',
            faceHint: '',
            outfitHint: '',
          });
        }
      }

      const boundItems: Array<{ index: number; item: NormalizedFluxRefItem }> = [];
      const boundRefs: string[] = [];
      const inputBlocks: Array<
        | { type: 'image'; data: string; mime_type: string }
        | { type: 'text'; text: string }
      > = [];
      let refCount = 0;
      let skippedRefs = 0;

      for (const item of candidateRefs) {
        // Reads /api/workspace/images/* strictly from disk (no HTTP, path-confined)
        const loaded = loadLocalReferenceImage(item.url);
        if (!loaded) {
          skippedRefs += 1;
          continue;
        }
        inputBlocks.push({
          type: 'image',
          data: loaded.buffer.toString('base64'),
          mime_type: loaded.mime,
        });
        refCount += 1;
        boundItems.push({ index: refCount, item });
        boundRefs.push(item.name || `image ${refCount}`);
        if (refCount >= 4) break;
      }
      logRefCount = refCount;

      const hasStructuredMeta = boundItems.some((b) => Boolean(b.item.name));
      const basePrompt = hasStructuredMeta
        ? buildFlux2BoundPrompt(rawPrompt, boundItems)
        : normalizeFluxPromptCore(rawPrompt).slice(0, 3800);
      const ratioInstruction =
        aspectRatio === '9:16'
          ? 'Compose strictly in vertical 9:16 portrait framing (taller than wide).'
          : 'Compose strictly in horizontal 16:9 widescreen framing (wider than tall).';
      const finalPrompt = `${basePrompt}\n\n${ratioInstruction}`.trim();

      const interaction = await withGeminiFailover((ai) =>
        ai.interactions.create({
          model: GEMINI_IMAGE_MODEL,
          input:
            inputBlocks.length > 0
              ? [...inputBlocks, { type: 'text', text: finalPrompt }]
              : finalPrompt,
          response_format: {
            type: 'image',
            aspect_ratio: aspectRatio,
          },
          store: false,
        }),
      );

      // Read strictly from SDK-verified field Interaction.output_image?: ImageContent
      const rawImgData = interaction.output_image?.data || '';

      if (!rawImgData) {
        const refusalText = String(interaction.output_text || '').trim();
        const statusInfo = interaction.status ? ` (status: ${interaction.status})` : '';
        console.warn(
          `[gemini-image] failed sceneId=${sceneId} model=${GEMINI_IMAGE_MODEL} refs=${refCount} status=502_no_image`,
        );
        res.status(502).json({
          error: refusalText
            ? `Model Gemini tidak mengembalikan gambar${statusInfo}: ${refusalText.slice(0, 260)}`
            : `Model Gemini (${GEMINI_IMAGE_MODEL}) menolak prompt atau tidak mengembalikan gambar${statusInfo}. Coba sesuaikan redaksi prompt.`,
        });
        return;
      }

      const cleanedB64 = rawImgData.replace(/^data:image\/[a-zA-Z+]+;base64,/, '');
      const imageBuffer = Buffer.from(cleanedB64, 'base64');

      if (!imageBuffer || imageBuffer.length === 0) {
        console.warn(
          `[gemini-image] failed sceneId=${sceneId} model=${GEMINI_IMAGE_MODEL} refs=${refCount} status=502_empty`,
        );
        res.status(502).json({ error: 'File gambar hasil Gemini kosong.' });
        return;
      }
      if (imageBuffer.length > 12 * 1024 * 1024) {
        console.warn(
          `[gemini-image] failed sceneId=${sceneId} model=${GEMINI_IMAGE_MODEL} refs=${refCount} status=502_too_large`,
        );
        res.status(502).json({ error: 'Ukuran gambar hasil Gemini melebihi batas 12 MB.' });
        return;
      }

      const detected = detectImageFormatByMagic(imageBuffer);
      if (!detected) {
        console.warn(
          `[gemini-image] failed sceneId=${sceneId} model=${GEMINI_IMAGE_MODEL} refs=${refCount} status=502_bad_format`,
        );
        res.status(502).json({
          error: 'Format gambar yang dikembalikan Gemini tidak dikenali.',
        });
        return;
      }

      const safeName = `gm_${sanitizeSlug(sceneId, 'sc')}_${Date.now()}.${detected.ext}`;
      const targetPath = resolveConfinedPath(IMAGES_DIR, safeName);
      if (!targetPath) {
        res.status(400).json({ error: 'Nama file output tidak valid.' });
        return;
      }

      fs.writeFileSync(targetPath, imageBuffer);
      const dataUrl =
        imageBuffer.length <= 4 * 1024 * 1024
          ? `data:${detected.mime};base64,${imageBuffer.toString('base64')}`
          : '';

      console.info(
        `[gemini-image] success sceneId=${sceneId} model=${GEMINI_IMAGE_MODEL} refs=${refCount} status=200`,
      );
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        ok: true,
        imageUrl: `/api/workspace/images/${safeName}`,
        filename: safeName,
        dataUrl,
        model: GEMINI_IMAGE_MODEL,
        refCount,
        skippedRefs,
        boundRefs,
        width,
        height,
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      const isModelNotFound =
        /404|NOT_FOUND|model\s+not\s+found|is\s+not\s+found/i.test(rawMsg);
      const status =
        /429|RESOURCE_EXHAUSTED/i.test(rawMsg)
          ? 429
          : /403|PERMISSION_DENIED|API_KEY_INVALID/i.test(rawMsg)
            ? 403
            : isModelNotFound
              ? 404
              : 500;
      console.error(
        `[gemini-image] failed sceneId=${logSceneId} model=${GEMINI_IMAGE_MODEL} refs=${logRefCount} status=${status}`,
      );
      const msg = isModelNotFound
        ? `Model gambar Gemini "${GEMINI_IMAGE_MODEL}" tidak ditemukan atau belum tersedia di akun ini. Cek daftar model gambar di AI Studio lalu perbarui konstanta GEMINI_IMAGE_MODEL.`
        : formatGeminiError(
            err,
            `Gagal membuat gambar via model Gemini (${GEMINI_IMAGE_MODEL}).`,
          );
      res.status(status).json({ error: msg });
    }
  });

  // Guarantee all /api errors (including 413 body limit or JSON syntax errors) respond as JSON, never HTML
  app.use('/api', (err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    const errObj = (err && typeof err === 'object' ? err : {}) as {
      status?: number;
      type?: string;
      message?: string;
    };
    const status =
      errObj.type === 'entity.too.large' || errObj.status === 413
        ? 413
        : typeof errObj.status === 'number' && errObj.status >= 400 && errObj.status < 500
          ? errObj.status
          : 500;
    const message =
      status === 413
        ? 'Ukuran data permintaan terlalu besar (maksimal 32 MB). Gunakan gambar yang lebih ringkas.'
        : errObj.message || 'Terjadi kesalahan internal pada server API.';
    if (!res.headersSent) {
      res.status(status).json({ error: message });
    }
  });

  // Frontend serving (Vite dev middleware in dev, dist in production)
  let viteMiddleware: express.RequestHandler | null = null;
  let viteInitError: unknown = null;
  let viteReadyPromise: Promise<void> = Promise.resolve();
  let startViteMiddleware: (() => void) | null = null;

  if (process.env.NODE_ENV !== 'production') {
    let resolveViteStarted!: () => void;
    viteReadyPromise = new Promise<void>((resolve) => {
      resolveViteStarted = resolve;
    });
    let viteStarted = false;
    startViteMiddleware = () => {
      if (viteStarted) return;
      viteStarted = true;
      (async () => {
        try {
          const { createServer: createViteServer } = await import('vite');
          const vite = await createViteServer({
            server: {
              middlewareMode: true,
              hmr: false,
              ws: false,
            },
            appType: 'spa',
          });
          viteMiddleware = vite.middlewares;
        } catch (err) {
          viteInitError = err;
          console.error('Gagal memuat Vite dev middleware:', err);
        } finally {
          resolveViteStarted();
        }
      })();
    };

    app.use(async (req: Request, res: Response, next) => {
      if (!viteMiddleware) {
        startViteMiddleware?.();
        await viteReadyPromise;
      }
      if (viteMiddleware) {
        return viteMiddleware(req, res, next);
      }
      return next(viteInitError || new Error('Vite dev middleware belum siap.'));
    });
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  const httpServer = app.listen(PORT, '0.0.0.0', () => {
    console.log(`AlurStudio server berjalan di http://localhost:${PORT}`);
    setImmediate(() => {
      void ensureFfmpegReady();
    });
    if (startViteMiddleware) {
      setImmediate(startViteMiddleware);
    }
  });
  // Align Node HTTP keep-alive & request timeouts with Nginx / Cloud Run reverse proxies
  httpServer.keepAliveTimeout = 65_000;
  httpServer.headersTimeout = 66_000;
  httpServer.requestTimeout = 0;
}

process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandledRejection:', reason);
});

process.on('uncaughtException', (err) => {
  console.error('[server] uncaughtException:', err);
  const code = (err as { code?: string })?.code;
  if (code === 'EADDRINUSE' || code === 'EACCES') {
    process.exit(1);
  }
});

createServer().catch((err) => {
  console.error('Gagal menjalankan server:', err);
  process.exit(1);
});
