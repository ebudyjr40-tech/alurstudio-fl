import type {
  CharacterSlotId,
  ConcreteDirectorThemeId,
  DirectorIntensity,
  DirectorThemeId,
  EdgeTtsVoiceOption,
  ElevenLabsCheckResult,
  ElevenLabsVoiceOption,
  GeminiTtsModelId,
  NarrativeMode,
  RenderResult,
  SequelTimeGapMode,
  ServerConfigStatus,
  SpeakerId,
  StoryDeliveryStyle,
  StoryIdeaCategory,
  StoryIdeaSeriesMode,
  StoryIdeaSuggestion,
  StoryLanguage,
  StoryProject,
  SyncAuditResult,
  TelegramVerifyInfo,
  VideoAspectRatio,
  VideoDirectorItem,
  VoEngineProvider,
} from '../types/project';

class AuthSessionRedirectError extends Error {
  constructor() {
    super(
      'Sesi login browser AI Studio perlu disegarkan sebentar. Silakan muat ulang (refresh) tab browser Anda — data proyek aman tersimpan otomatis.',
    );
    this.name = 'AuthSessionRedirectError';
  }
}

class NonRetryableHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
    this.name = 'NonRetryableHttpError';
  }
}

function isNetworkFetchError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err.name === 'AbortError') return true;
  const msg = err.message.toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('network request failed') ||
    msg.includes('err_network') ||
    msg.includes('err_connection') ||
    msg.includes('econnreset')
  );
}

function isTransientOrRateLimitError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  if (err instanceof AuthSessionRedirectError || err instanceof NonRetryableHttpError) {
    return false;
  }
  const msg = err.message.toLowerCase();
  return (
    isNetworkFetchError(err) ||
    msg.includes('(429)') ||
    msg.includes('429') ||
    msg.includes('rate exceeded') ||
    msg.includes('rate limit') ||
    msg.includes('membatasi frekuensi') ||
    msg.includes('timeout sementara') ||
    msg.includes('warmup') ||
    msg.includes('koneksi proxy terputus') ||
    msg.includes('(502)') ||
    msg.includes('(503)') ||
    msg.includes('(504)')
  );
}

function isWarmupOrHtmlProxyBody(rawText: string): boolean {
  const sample = rawText.trim().slice(0, 400).toLowerCase();
  return (
    sample.startsWith('<!doctype') ||
    sample.startsWith('<html') ||
    sample.includes('warmup') ||
    sample.includes('__aistudio')
  );
}

async function pingServerHealthOnce(): Promise<void> {
  try {
    await fetch('/api/health', {
      cache: 'no-store',
      redirect: 'manual',
    });
  } catch {
    // Ignore health probe error
  }
}

async function apiJsonOnce<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 150_000,
): Promise<T> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  if (init?.signal) {
    if (init.signal.aborted) {
      controller.abort();
    } else {
      init.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
  }

  const hasBody = init?.body !== undefined;
  const baseHeaders: Record<string, string> = {
    ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
    ...((init?.headers as Record<string, string> | undefined) || {}),
  };

  let res: Response;
  try {
    res = await fetch(url, {
      redirect: 'manual',
      ...init,
      headers: baseHeaders,
      signal: controller.signal,
    });
    if (res.type === 'opaqueredirect') {
      // Allow same-origin proxy auth/cookie-refresh redirects to resolve automatically
      try {
        res = await fetch(url, {
          redirect: 'follow',
          ...init,
          headers: baseHeaders,
          signal: controller.signal,
        });
      } catch {
        throw new AuthSessionRedirectError();
      }
    }
  } finally {
    clearTimeout(timeoutId);
  }

  if (res.type === 'opaqueredirect') {
    throw new AuthSessionRedirectError();
  }

  const rawText = await res.text();
  let data: Record<string, unknown> = {};
  let jsonParseFailed = false;
  if (rawText) {
    try {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === 'object') {
        data = parsed as Record<string, unknown>;
      } else {
        jsonParseFailed = true;
      }
    } catch {
      // Non-JSON HTML/text response (e.g. 413/502/504/warmup from reverse proxy)
      jsonParseFailed = true;
    }
  }

  if (!res.ok) {
    if (typeof data.error === 'string' && data.error.trim()) {
      if (res.status >= 400 && res.status < 500 && res.status !== 429) {
        throw new NonRetryableHttpError(res.status, data.error);
      }
      throw new Error(data.error);
    }
    const cleanText = rawText
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    if (res.status === 413) {
      throw new NonRetryableHttpError(
        413,
        'Ukuran data proyek/gambar terlalu besar (413). Gunakan gambar lebih ringan atau pastikan gambar sudah terunggah.',
      );
    }
    if (res.status === 429) {
      throw new Error(
        cleanText
          ? `Server sementara membatasi frekuensi permintaan (429: ${cleanText}). Menunggu sebentar lalu coba lagi.`
          : 'Server sementara membatasi frekuensi permintaan (429 / Rate exceeded). Tunggu beberapa detik lalu coba lagi.',
      );
    }
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(`Koneksi server timeout sementara (${res.status}). Silakan coba lagi.`);
    }
    const msg = cleanText
      ? `Permintaan gagal (${res.status}): ${cleanText}`
      : `Permintaan gagal (${res.status})`;
    if (res.status >= 400 && res.status < 500) {
      throw new NonRetryableHttpError(res.status, msg);
    }
    throw new Error(msg);
  }

  if (!rawText.trim() || jsonParseFailed) {
    if (isWarmupOrHtmlProxyBody(rawText)) {
      throw new Error(
        'Server sedang bersiap kembali (warmup proxy). Mencoba menghubungkan ulang...',
      );
    }
    throw new Error(
      'Server mengembalikan respons kosong atau bukan JSON yang valid (kemungkinan koneksi proxy terputus/timeout). Silakan coba lagi.',
    );
  }

  return data as T;
}

async function apiJson<T>(
  url: string,
  init?: RequestInit,
  options?: { retries?: number; timeoutMs?: number },
): Promise<T> {
  const maxRetries = options?.retries ?? 2;
  const timeoutMs = options?.timeoutMs ?? 150_000;
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await apiJsonOnce<T>(url, init, timeoutMs);
    } catch (err) {
      lastError = err;
      const shouldRetry =
        attempt < maxRetries &&
        !(err instanceof AuthSessionRedirectError) &&
        !(err instanceof NonRetryableHttpError) &&
        isTransientOrRateLimitError(err);

      if (!shouldRetry) {
        break;
      }

      const waitMs = attempt === 0 ? 900 : 2200;
      await new Promise((r) => setTimeout(r, waitMs));
      if (isNetworkFetchError(err)) {
        await pingServerHealthOnce();
      }
    }
  }

  if (lastError instanceof Error) {
    if (lastError.name === 'AbortError') {
      throw new Error(
        'Permintaan ke server melebihi batas waktu tunggu. Pastikan koneksi internet stabil lalu coba lagi.',
      );
    }
    if (isNetworkFetchError(lastError)) {
      throw new Error(
        'Koneksi ke server terputus sementara (Failed to fetch). Periksa internet Anda lalu coba klik lagi; jika tab lama ditinggalkan, muat ulang (refresh) halaman.',
      );
    }
    throw lastError;
  }

  throw new Error('Gagal terhubung ke server.');
}

export function fetchServerStatus(): Promise<ServerConfigStatus> {
  return apiJson<ServerConfigStatus>(
    '/api/config/status',
    { cache: 'no-store' },
    { retries: 3, timeoutMs: 25_000 },
  );
}

export function checkWorkspaceAssets(
  urls: string[],
): Promise<{ missing: string[] }> {
  return apiJson<{ missing: string[] }>('/api/workspace/check-assets', {
    method: 'POST',
    body: JSON.stringify({ urls }),
  });
}

export async function generateStoryIdeasWithGemini(
  payload: {
    category?: StoryIdeaCategory;
    language?: StoryLanguage;
    narrativeMode?: NarrativeMode;
    deliveryStyle?: StoryDeliveryStyle;
    seriesMode?: StoryIdeaSeriesMode;
    episodeCount?: number;
    customKeyword?: string;
    excludeTitles?: string[];
    recurringCastSummary?: string;
  },
  onProgress?: (stageLabel: string) => void,
): Promise<{ ideas: StoryIdeaSuggestion[] }> {
  onProgress?.('Menghubungkan ke Gemini AI...');
  const startRes = await apiJson<{
    jobId: string;
    status: 'running' | 'completed' | 'failed';
    stageLabel?: string;
  }>(
    '/api/gemini/generate-ideas/start',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 1, timeoutMs: 25_000 },
  );

  if (!startRes?.jobId) {
    throw new Error('Server gagal memulai pembuatan ide cerita.');
  }
  if (startRes.stageLabel) {
    onProgress?.(startRes.stageLabel);
  }

  const startedAt = Date.now();
  const maxWaitMs = 120_000;
  let lastStage = startRes.stageLabel || '';
  let consecutiveErrors = 0;

  while (Date.now() - startedAt < maxWaitMs) {
    try {
      const params = new URLSearchParams({
        wait: '12000',
        sinceStage: lastStage,
      });
      const statusRes = await apiJson<{
        jobId: string;
        status: 'running' | 'completed' | 'failed';
        stageLabel?: string;
        result?: { ideas: StoryIdeaSuggestion[] };
        error?: string;
        statusCode?: number;
      }>(
        `/api/gemini/generate-ideas/status/${encodeURIComponent(startRes.jobId)}?${params.toString()}`,
        { cache: 'no-store' },
        { retries: 1, timeoutMs: 22_000 },
      );

      consecutiveErrors = 0;
      if (statusRes.stageLabel && statusRes.stageLabel !== lastStage) {
        lastStage = statusRes.stageLabel;
        onProgress?.(statusRes.stageLabel);
      }
      if (statusRes.status === 'completed' && statusRes.result) {
        return statusRes.result;
      }
      if (statusRes.status === 'failed') {
        throw new NonRetryableHttpError(
          statusRes.statusCode || 500,
          statusRes.error || 'Gagal menghasilkan ide cerita lewat Gemini AI.',
        );
      }
    } catch (err) {
      if (!isTransientOrRateLimitError(err)) {
        throw err;
      }
      consecutiveErrors += 1;
      if (consecutiveErrors >= 5) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 1200 * consecutiveErrors));
    }
  }

  throw new Error('Waktu tunggu pembuatan ide cerita habis. Silakan klik Coba Lagi.');
}

export async function generateStoryWithGemini(
  payload: {
    idea: string;
    watermark: string;
    language: StoryLanguage;
    narrativeMode?: NarrativeMode;
    deliveryStyle?: StoryDeliveryStyle;
    includeNarrator?: boolean;
    mainSceneCount: number;
    includeDetour: boolean;
    aspectRatio?: VideoAspectRatio;
    visualStyleAnchor?: string;
    characters: Array<{
      id: string;
      name: string;
      role: string;
      visual_bible?: string;
      outfit_dna?: string;
      dna_locked?: boolean;
      outfit_locked?: boolean;
    }>;
    locations?: Array<{
      id: string;
      name: string;
      environment_dna: string;
      weather_dna?: string;
      weather_locked?: boolean;
      dna_locked?: boolean;
    }>;
    customCharacters?: string;
    customLocations?: string;
    activeSeries?: {
      series_title: string;
      series_premise?: string;
      current_episode: number;
      total_episodes: number;
      cliffhanger_hook?: string;
      previous_episode_cliffhanger?: string;
      previous_episode_recap?: string;
      previous_ending_location_id?: string;
      previous_ending_location_name?: string;
      sequel_time_gap?: SequelTimeGapMode;
    };
    geminiExpressiveTags?: boolean;
    preferredVoProvider?: VoEngineProvider;
  },
  onProgress?: (stageLabel: string) => void,
): Promise<StoryProject> {
  onProgress?.('Mengirim permintaan naskah cerita ke server...');
  const startRes = await apiJson<{
    jobId: string;
    status: 'queued' | 'running';
    stageLabel?: string;
  }>('/api/gemini/generate-story/start', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (!startRes?.jobId) {
    throw new Error('Server gagal memulai antrean pembuatan cerita.');
  }

  let consecutiveErrors = 0;
  let pollDelayMs = 2500;
  const startedAt = Date.now();
  const maxWaitMs = 7 * 60 * 1000;

  while (Date.now() - startedAt < maxWaitMs) {
    await new Promise((r) => setTimeout(r, pollDelayMs));
    try {
      const statusRes = await apiJson<{
        jobId: string;
        status: 'queued' | 'running' | 'completed' | 'failed';
        percent?: number;
        stageLabel?: string;
        result?: StoryProject;
        error?: string;
        statusCode?: number;
      }>(`/api/gemini/generate-story/status/${encodeURIComponent(startRes.jobId)}`);

      consecutiveErrors = 0;
      pollDelayMs = 2500;
      if (statusRes.stageLabel) {
        onProgress?.(statusRes.stageLabel);
      }
      if (statusRes.status === 'completed' && statusRes.result) {
        return statusRes.result;
      }
      if (statusRes.status === 'failed') {
        throw new NonRetryableHttpError(
          statusRes.statusCode || 500,
          statusRes.error || 'Gagal membuat struktur cerita via Gemini.',
        );
      }
    } catch (err) {
      if (!isTransientOrRateLimitError(err)) {
        throw err;
      }
      consecutiveErrors += 1;
      if (consecutiveErrors >= 12) {
        throw err;
      }
      pollDelayMs = Math.min(10000, 3000 + consecutiveErrors * 1200);
      onProgress?.(
        `Koneksi sempat tersendat, menyambung ulang pemantauan cerita (${Math.round(pollDelayMs / 1000)} dtk)...`,
      );
    }
  }

  throw new Error('Waktu pembuatan cerita melebihi batas maksimal (7 menit).');
}

export function translateProjectWithGemini(payload: {
  project: StoryProject;
  targetLanguage: StoryLanguage;
}): Promise<{
  project_title: string;
  story_summary?: string;
  story_cta?: string;
  hook_tts: {
    text: string;
    tts_notes: string;
    edge_rate?: number;
    edge_pitch?: number;
    edge_volume?: number;
    prosody_note?: string;
  };
  characters: Array<{ id: string; name: string; role: string; voice_style: string }>;
  scenes: Array<{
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
}> {
  return apiJson('/api/gemini/translate-project', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function generateSocialCaptionsWithGemini(payload: {
  project: StoryProject;
  routineHashtags?: string;
  aspectRatio?: '16:9' | '9:16';
}): Promise<{
  telegram_caption: string;
  meta_caption: string;
  youtube_title: string;
  youtube_description: string;
  cta: string;
  hashtags: string[];
}> {
  return apiJson('/api/gemini/generate-social-captions', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function refineHooksWithGemini(payload: {
  projectTitle: string;
  currentHook: string;
  scenesSummary: string;
  language?: StoryLanguage;
  narrativeMode?: NarrativeMode;
  deliveryStyle?: StoryDeliveryStyle;
  includeNarrator?: boolean;
}): Promise<{ hooks: Array<{ angle: string; text: string; tts_notes: string }> }> {
  return apiJson('/api/gemini/refine-hook', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function auditSyncWithGemini(
  project: StoryProject,
): Promise<SyncAuditResult> {
  return apiJson<SyncAuditResult>('/api/gemini/audit-sync', {
    method: 'POST',
    body: JSON.stringify({ project }),
  });
}

export function analyzeVoProsodyWithGemini(payload: {
  project: StoryProject;
}): Promise<{
  hook_tts?: {
    edge_rate: number;
    edge_pitch: number;
    edge_volume: number;
    prosody_note: string;
  };
  lines: Array<{
    line_id: string;
    edge_rate: number;
    edge_pitch: number;
    edge_volume: number;
    prosody_note: string;
  }>;
}> {
  return apiJson('/api/gemini/analyze-vo-prosody', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function regenerateFlowPromptWithGemini(payload: {
  scene: {
    scene_id: string;
    badge: string;
    camera_motion: string;
    primary_speaker?: CharacterSlotId;
    cast_ids?: string[];
    location_id?: string;
    lines: Array<{ line_id?: string; speaker: string; text: string }>;
    extra_shots?: Array<{
      id: string;
      line_id?: string;
      speaker?: CharacterSlotId;
      caption?: string;
    }>;
  };
  visualStyleAnchor: string;
  aspectRatio?: VideoAspectRatio;
  deliveryStyle?: StoryDeliveryStyle;
  characters: Array<{
    id: string;
    name: string;
    visual_bible: string;
    outfit_dna?: string;
    dna_locked?: boolean;
    outfit_locked?: boolean;
  }>;
  location?: {
    id: string;
    name: string;
    environment_dna: string;
    weather_dna?: string;
    weather_locked?: boolean;
    dna_locked?: boolean;
    seating_posture?: string;
  };
  blockingSpec?: string;
  expandShots?: boolean;
  targetShotCount?: number;
}): Promise<{
  image_prompt: string;
  shot_framing?: string;
  present_cast_ids?: CharacterSlotId[];
  shot_captions?: Array<{
    shot_index: number;
    caption: string;
    speaker?: CharacterSlotId;
    shot_framing?: string;
    camera_motion?: 'slow_zoom_in' | 'slow_zoom_out' | 'pan_left' | 'pan_right' | 'static';
  }>;
}> {
  return apiJson('/api/gemini/regenerate-flow-prompt', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function suggestNextShotWithGemini(payload: {
  scene: {
    scene_id: string;
    badge: string;
    image_prompt: string;
    camera_motion: string;
    cast_ids?: string[];
    lines: Array<{ speaker: string; text: string }>;
  };
  shotNumber: number;
  totalShots: number;
  visualStyleAnchor?: string;
  deliveryStyle?: StoryDeliveryStyle;
  targetSpeaker?: CharacterSlotId;
  targetLineIndex?: number;
  targetLineText?: string;
  previousShots: Array<{
    shotNumber: number;
    caption?: string;
    camera_motion?: string;
    speaker?: CharacterSlotId;
  }>;
  characters: Array<{
    id: string;
    name: string;
    visual_bible: string;
    outfit_dna?: string;
    dna_locked?: boolean;
    outfit_locked?: boolean;
  }>;
  location?: {
    id: string;
    name: string;
    environment_dna: string;
    weather_dna?: string;
    weather_locked?: boolean;
    dna_locked?: boolean;
    seating_posture?: string;
  };
  blockingSpec?: string;
}): Promise<{
  caption: string;
  camera_motion: 'slow_zoom_in' | 'slow_zoom_out' | 'pan_left' | 'pan_right' | 'static';
  speaker?: CharacterSlotId;
  shot_framing?: string;
  present_cast_ids?: CharacterSlotId[];
}> {
  return apiJson('/api/gemini/suggest-shot', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function rewriteVoFromImagesWithGemini(payload: {
  projectTitle: string;
  language: StoryLanguage;
  narrativeMode?: NarrativeMode;
  deliveryStyle?: StoryDeliveryStyle;
  includeNarrator?: boolean;
  scene: {
    scene_id: string;
    badge: string;
    track: 'main_spine' | 'detour';
    lines: Array<{ line_id: string; speaker: string; text: string }>;
  };
  imageUrls: string[];
  characters: Array<{
    id: string;
    name: string;
    role: string;
    voice_style?: string;
  }>;
  previousSceneSummary?: string;
  nextSceneSummary?: string;
}): Promise<{
  visual_summary: string;
  badge: string;
  lines: Array<{
    speaker: SpeakerId;
    text: string;
    edge_rate?: number;
    edge_pitch?: number;
    edge_volume?: number;
    prosody_note?: string;
  }>;
  analyzed_image_count: number;
}> {
  return apiJson('/api/gemini/rewrite-vo-from-images', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function separateNarratorLinesWithGemini(
  project: StoryProject,
): Promise<{
  hook_speaker: SpeakerId;
  lines: Array<{
    line_id: string;
    speaker: SpeakerId;
    reason?: string;
  }>;
}> {
  return apiJson('/api/gemini/separate-narrator', {
    method: 'POST',
    body: JSON.stringify({ project }),
  });
}

export function refineCharacterDnaWithGemini(payload: {
  projectTitle: string;
  visualStyleAnchor: string;
  faceOnly?: boolean;
  characters: Array<{
    id: string;
    name: string;
    role: string;
    visual_bible: string;
    outfit_dna?: string;
  }>;
}): Promise<{
  characters: Array<{ id: string; visual_bible: string; outfit_dna?: string }>;
}> {
  return apiJson('/api/gemini/refine-character-dna', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function extractCharacterDnaFromSheetWithGemini(payload: {
  slotId: string;
  name?: string;
  role?: string;
  visualStyleAnchor?: string;
  imageUrl?: string;
  dataUrl?: string;
}): Promise<{
  visual_bible: string;
  outfit_dna?: string;
  summary_id: string;
  suggested_name?: string;
  suggested_role?: string;
}> {
  return apiJson('/api/gemini/character-dna-from-sheet', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function refineLocationDnaWithGemini(payload: {
  projectTitle: string;
  visualStyleAnchor: string;
  locations: Array<{
    id: string;
    name: string;
    environment_dna: string;
    weather_dna?: string;
    weather_locked?: boolean;
    dna_locked?: boolean;
  }>;
  scenes: Array<{
    scene_id: string;
    badge: string;
    image_prompt: string;
    text_summary: string;
  }>;
}): Promise<{
  locations: Array<{
    id: string;
    name: string;
    environment_dna: string;
    weather_dna?: string;
  }>;
  scene_locations: Array<{ scene_id: string; location_id: string }>;
}> {
  return apiJson('/api/gemini/refine-location-dna', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function regenerateSingleLocationDnaWithGemini(payload: {
  projectTitle: string;
  storyIdea?: string;
  visualStyleAnchor: string;
  location: {
    id: string;
    name: string;
    environment_dna?: string;
    weather_dna?: string;
  };
  sceneContextSummary?: string;
}): Promise<{ environment_dna: string; weather_dna?: string }> {
  return apiJson('/api/gemini/regenerate-single-location-dna', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

async function compressOversizedImageDataUrl(dataUrl: string): Promise<string> {
  // Leave normal images (<9.5MB base64 ~7MB file) completely untouched
  if (dataUrl.length <= 9_500_000 || typeof document === 'undefined') {
    return dataUrl;
  }
  return new Promise<string>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const maxDim = 2048;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round((img.width || 1) * scale));
        canvas.height = Math.max(1, Math.round((img.height || 1) * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const compressed = canvas.toDataURL('image/jpeg', 0.9);
        resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function extractWorkspaceImageFilename(
  url?: string | null,
): string | undefined {
  if (!url || typeof url !== 'string') return undefined;
  const clean = url.split('?')[0].split('#')[0];
  if (!clean.startsWith('/api/workspace/images/')) return undefined;
  const name = clean.slice('/api/workspace/images/'.length).trim();
  return /^[a-zA-Z0-9_.-]+\.(png|jpg|jpeg|webp)$/i.test(name)
    ? name
    : undefined;
}

export function isVideoMediaUrl(
  url?: string | null,
  mediaType?: 'image' | 'video',
): boolean {
  if (mediaType === 'video') return true;
  if (!url || typeof url !== 'string') return false;
  const clean = url.trim().toLowerCase();
  if (!clean) return false;
  if (clean.startsWith('data:video/')) return true;
  if (clean.startsWith('/api/workspace/videos/')) return true;
  const pathPart = clean.split('?')[0].split('#')[0];
  return /\.(mp4|webm|mov|m4v)$/.test(pathPart);
}

export async function uploadSceneImage(
  sceneId: string,
  dataUrl: string,
  options?: { restoreFilename?: string },
): Promise<{ imageUrl: string; filename: string }> {
  const safeDataUrl = await compressOversizedImageDataUrl(dataUrl);
  return apiJson('/api/assets/upload-image', {
    method: 'POST',
    body: JSON.stringify({
      sceneId,
      dataUrl: safeDataUrl,
      ...(options?.restoreFilename
        ? { restoreFilename: options.restoreFilename }
        : {}),
    }),
  });
}

export async function uploadSceneVideo(
  sceneId: string,
  file: File,
): Promise<{ videoUrl: string; filename: string; durationSec?: number }> {
  if (file.size > 95 * 1024 * 1024) {
    throw new Error('Ukuran video maksimal 95 MB per slot agar tetap ringan saat render.');
  }
  const qs = new URLSearchParams({
    sceneId,
    filename: file.name || 'clip.mp4',
  });
  const res = await fetch(`/api/assets/upload-video?${qs.toString()}`, {
    method: 'POST',
    headers: {
      'Content-Type': file.type || 'application/octet-stream',
    },
    body: file,
  });
  const text = await res.text();
  let parsed: { videoUrl?: string; filename?: string; durationSec?: number; error?: string } = {};
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(text || `Gagal mengunggah video (${res.status}).`);
  }
  if (!res.ok || !parsed.videoUrl) {
    throw new Error(parsed.error || `Gagal mengunggah video (${res.status}).`);
  }
  return {
    videoUrl: parsed.videoUrl,
    filename: parsed.filename || 'clip.mp4',
    ...(typeof parsed.durationSec === 'number' ? { durationSec: parsed.durationSec } : {}),
  };
}

export function uploadLineAudio(
  lineId: string,
  dataUrl: string,
): Promise<{ audioUrl: string; audioFile: string; durationSec: number }> {
  return apiJson('/api/assets/upload-audio', {
    method: 'POST',
    body: JSON.stringify({ lineId, dataUrl }),
  });
}

export function fetchElevenLabsVoices(): Promise<{
  voices: ElevenLabsVoiceOption[];
}> {
  return apiJson<{ voices: ElevenLabsVoiceOption[] }>('/api/elevenlabs/voices');
}

export function checkElevenLabsConnection(
  testTts = true,
): Promise<ElevenLabsCheckResult> {
  return apiJson<ElevenLabsCheckResult>(
    `/api/elevenlabs/check?testTts=${testTts ? '1' : '0'}`,
    { cache: 'no-store' },
    { retries: 1, timeoutMs: 25_000 },
  );
}

export function generateElevenLabsTts(payload: {
  lineId: string;
  text: string;
  voiceId: string;
  modelId: string;
  languageCode?: StoryLanguage;
  speed?: number;
  stability?: number;
  similarityBoost?: number;
  style?: number;
  seed?: number;
}): Promise<{
  audioUrl: string;
  audioFile: string;
  durationSec: number;
  provider: 'elevenlabs';
}> {
  return apiJson('/api/elevenlabs/tts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function generateGeminiTts(payload: {
  lineId: string;
  text: string;
  voiceName: string;
  style?: string;
  characterStyle?: string;
  model?: GeminiTtsModelId;
  language?: StoryLanguage;
  speed?: number;
}): Promise<{
  audioUrl: string;
  audioFile: string;
  durationSec: number;
  provider: 'gemini_tts';
  modelUsed?: string;
  voiceName?: string;
}> {
  return apiJson(
    '/api/gemini/tts',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 1, timeoutMs: 90_000 },
  );
}

export function generateGeminiTtsBatch(payload: {
  items: Array<{ lineId: string; text: string }>;
  voiceName: string;
  style?: string;
  characterStyle?: string;
  model?: GeminiTtsModelId;
  language?: StoryLanguage;
  speed?: number;
}): Promise<{
  results: Array<{
    lineId: string;
    audioUrl: string;
    audioFile: string;
    durationSec: number;
    provider: 'gemini_tts';
    modelUsed?: string;
    voiceName?: string;
  }>;
  modelUsed?: string;
  voiceName?: string;
  splitMethod?: 'single' | 'silence' | 'hybrid' | 'proportional';
  totalDurationSec?: number;
}> {
  return apiJson(
    '/api/gemini/tts-batch',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 0, timeoutMs: 130_000 },
  );
}

export function enhanceVoScriptWithGemini(payload: {
  project: StoryProject;
  topicHint?: string;
}): Promise<{
  gemini_tts_style: string;
  hook_text: string;
  lines: Array<{ line_id: string; text: string }>;
}> {
  return apiJson(
    '/api/gemini/enhance-vo-script',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 1, timeoutMs: 120_000 },
  );
}

export function syncCharacterScriptWithGemini(project: StoryProject): Promise<{
  summary: string;
  project_title: string;
  story_cta?: string;
  hook_tts_speaker: SpeakerId;
  hook_tts_text: string;
  scenes: Array<{
    scene_id: string;
    badge: string;
    lines: Array<{
      line_id: string;
      speaker: SpeakerId;
      text: string;
    }>;
  }>;
}> {
  return apiJson(
    '/api/gemini/sync-character-script',
    {
      method: 'POST',
      body: JSON.stringify({ project }),
    },
    { retries: 1, timeoutMs: 120_000 },
  );
}

export function generateGeminiTtsPreview(payload: {
  lineId: string;
  text: string;
  voiceName: string;
  style?: string;
  language?: StoryLanguage;
  speed?: number;
}): Promise<{
  audioUrl: string;
  audioFile: string;
  durationSec: number;
  provider: 'gemini_preview';
}> {
  return apiJson('/api/gemini/tts-preview', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function fetchEdgeTtsVoices(language?: StoryLanguage): Promise<{
  voices: EdgeTtsVoiceOption[];
}> {
  const qs = language ? `?lang=${encodeURIComponent(language)}` : '';
  return apiJson<{ voices: EdgeTtsVoiceOption[] }>(`/api/edge-tts/voices${qs}`);
}

export function generateEdgeTts(payload: {
  lineId: string;
  text: string;
  voice: string;
  rate?: number;
  pitch?: number;
  volume?: number;
  language?: StoryLanguage;
}): Promise<{
  audioUrl: string;
  audioFile: string;
  durationSec: number;
  provider: 'edge_tts';
}> {
  return apiJson('/api/edge-tts/tts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface RenderProgressUpdate {
  status: 'queued' | 'running' | 'completed' | 'failed';
  percent: number;
  stageLabel: string;
}

export async function renderVideoMp4(
  payload: {
    project: StoryProject;
    selectedSceneIds: string[];
    includeHook: boolean;
    showSubtitles: boolean;
    showBadge: boolean;
    showWatermark: boolean;
    includeSfx?: boolean;
    previewMaxSec?: number;
  },
  onProgress?: (progress: RenderProgressUpdate) => void,
): Promise<RenderResult> {
  const selectedIdSet = new Set(payload.selectedSceneIds);
  const selectedScenes =
    selectedIdSet.size > 0
      ? payload.project.scenes.filter((sc) => selectedIdSet.has(sc.scene_id))
      : payload.project.scenes.filter((sc) => sc.track === 'main_spine');

  const minimalProject = {
    project_title: payload.project.project_title,
    aspect_ratio: payload.project.aspect_ratio || '16:9',
    language: payload.project.language,
    delivery_style: payload.project.delivery_style,
    channel_watermark: payload.project.channel_watermark,
    video_director: payload.project.video_director,
    video_bgm: payload.project.video_bgm,
    subtitle_style: payload.project.subtitle_style,
    hook_tts: payload.project.hook_tts
      ? {
          text: payload.project.hook_tts.text,
          speaker: payload.project.hook_tts.speaker,
          audio_url: payload.project.hook_tts.audio_url,
          duration_sec: payload.project.hook_tts.duration_sec,
        }
      : undefined,
    scenes: selectedScenes.map((sc) => ({
      scene_id: sc.scene_id,
      track: sc.track,
      badge: sc.badge,
      sfx_id: sc.sfx_id,
      sfx_timing: sc.sfx_timing,
      sfx_volume: sc.sfx_volume,
      image_url: sc.image_url,
      ...(sc.media_type === 'video' ? { media_type: 'video' } : {}),
      camera_motion: sc.camera_motion,
      primary_speaker: sc.primary_speaker,
      is_text_card: sc.is_text_card,
      text_card_headline: sc.text_card_headline,
      text_card_style: sc.text_card_style,
      extra_images: sc.extra_images?.map((ex) => ({
        image_url: ex.image_url,
        ...(ex.media_type === 'video' ? { media_type: 'video' } : {}),
        camera_motion: ex.camera_motion,
        speaker: ex.speaker,
        line_id: ex.line_id,
        is_text_card: ex.is_text_card,
        text_card_headline: ex.text_card_headline,
        text_card_style: ex.text_card_style,
      })),
      lines: sc.lines.map((ln) => ({
        line_id: ln.line_id,
        speaker: ln.speaker,
        text: ln.text,
        audio_url: ln.audio_url,
        duration_sec: ln.duration_sec,
      })),
    })),
  };

  let lastPercent = 2;
  let lastStage = payload.previewMaxSec
    ? `Mengirim antrean preview ${Math.round(payload.previewMaxSec)} detik ke FFmpeg server...`
    : 'Mengirim antrean render ke FFmpeg server...';
  onProgress?.({
    status: 'queued',
    percent: lastPercent,
    stageLabel: lastStage,
  });

  const requestBody = JSON.stringify({
    project: minimalProject,
    selectedSceneIds: payload.selectedSceneIds,
    includeHook: payload.includeHook,
    showSubtitles: payload.showSubtitles,
    showBadge: payload.showBadge,
    showWatermark: payload.showWatermark,
    includeSfx: payload.includeSfx,
    ...(typeof payload.previewMaxSec === 'number' && payload.previewMaxSec > 0
      ? { previewMaxSec: payload.previewMaxSec }
      : {}),
  });

  let startRes:
    | {
        jobId: string;
        status: 'queued' | 'running';
        percent?: number;
        stageLabel?: string;
      }
    | undefined;

  const startRetryDelaysMs = [3000, 5000, 8000, 12000];
  for (let attempt = 0; attempt <= startRetryDelaysMs.length; attempt++) {
    try {
      startRes = await apiJson<{
        jobId: string;
        status: 'queued' | 'running';
        percent?: number;
        stageLabel?: string;
      }>('/api/video/render/start', {
        method: 'POST',
        body: requestBody,
      });
      break;
    } catch (err) {
      if (
        attempt < startRetryDelaysMs.length &&
        isTransientOrRateLimitError(err)
      ) {
        const waitMs = startRetryDelaysMs[attempt];
        onProgress?.({
          status: 'queued',
          percent: lastPercent,
          stageLabel: `Antrean proxy padat (429), mencoba ulang dalam ${Math.round(waitMs / 1000)} dtk...`,
        });
        await new Promise((r) => setTimeout(r, waitMs));
        continue;
      }
      throw err;
    }
  }

  const jobId = startRes?.jobId;
  if (!jobId) {
    throw new Error('Server gagal membuat ID pekerjaan render.');
  }
  if (typeof startRes?.percent === 'number') {
    lastPercent = startRes.percent;
  }
  if (typeof startRes?.stageLabel === 'string' && startRes.stageLabel.trim()) {
    lastStage = startRes.stageLabel;
  }

  let consecutivePollErrors = 0;
  let nextPollDelayMs = 150;
  const maxPollDurationMs = 30 * 60 * 1000;
  const startedAt = Date.now();

  while (Date.now() - startedAt < maxPollDurationMs) {
    if (nextPollDelayMs > 0) {
      await new Promise((r) => setTimeout(r, nextPollDelayMs));
    }

    try {
      const statusUrl = `/api/video/render/status/${encodeURIComponent(jobId)}?wait=8000&sincePercent=${encodeURIComponent(String(lastPercent))}&sinceStage=${encodeURIComponent(lastStage)}`;
      const statusRes = await apiJson<{
        jobId: string;
        status: 'queued' | 'running' | 'completed' | 'failed';
        percent: number;
        stageLabel: string;
        result?: RenderResult;
        error?: string;
      }>(statusUrl, undefined, { retries: 0, timeoutMs: 22_000 });

      consecutivePollErrors = 0;
      nextPollDelayMs = 150;
      if (typeof statusRes.percent === 'number' && statusRes.percent >= lastPercent) {
        lastPercent = statusRes.percent;
      }
      if (typeof statusRes.stageLabel === 'string' && statusRes.stageLabel.trim()) {
        lastStage = statusRes.stageLabel;
      }

      onProgress?.({
        status: statusRes.status,
        percent: statusRes.percent ?? lastPercent,
        stageLabel: statusRes.stageLabel || 'Memproses video MP4...',
      });

      if (statusRes.status === 'completed' && statusRes.result) {
        return statusRes.result;
      }
      if (statusRes.status === 'failed') {
        throw new Error(statusRes.error || 'Gagal merender video MP4 di server.');
      }
    } catch (err) {
      if (!isTransientOrRateLimitError(err)) {
        throw err;
      }
      consecutivePollErrors += 1;
      if (consecutivePollErrors >= 28) {
        throw err;
      }
      nextPollDelayMs = Math.min(12000, 2500 + consecutivePollErrors * 1000);
      onProgress?.({
        status: 'running',
        percent: lastPercent,
        stageLabel: `Jaringan proxy padat, melanjutkan pantauan render (${Math.round(nextPollDelayMs / 1000)} dtk)...`,
      });
    }
  }

  throw new Error('Waktu tunggu render video melebihi batas maksimal (30 menit).');
}

export async function uploadRenderedVideoBlob(
  blob: Blob,
  prefix = 'story_gpu',
): Promise<{
  videoUrl: string;
  filename: string;
  durationSec: number;
  fileSizeBytes: number;
}> {
  const endpoint = `/api/assets/upload-render?prefix=${encodeURIComponent(prefix)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'video/mp4' },
    body: blob,
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = `Gagal menyimpan hasil render (${res.status})`;
    try {
      const parsed = JSON.parse(text) as { error?: string };
      if (parsed.error) msg = parsed.error;
    } catch {
      // ignore parse error
    }
    throw new Error(msg);
  }
  return JSON.parse(text) as {
    videoUrl: string;
    filename: string;
    durationSec: number;
    fileSizeBytes: number;
  };
}

export function verifyTelegramBot(): Promise<TelegramVerifyInfo> {
  return apiJson<TelegramVerifyInfo>('/api/telegram/verify');
}

export interface TelegramSendReceipt {
  ok: boolean;
  messageId?: number;
  botUsername?: string;
  chatTitle?: string;
  chatId?: string;
  chatType?: string;
}

export async function sendVideoToTelegram(
  payload: {
    filename: string;
    caption: string;
    asDocument?: boolean;
  },
  onProgress?: (label: string) => void,
): Promise<TelegramSendReceipt> {
  onProgress?.('Memulai unggahan video MP4 ke Telegram...');
  const startRes = await apiJson<{
    jobId: string;
    status: 'queued' | 'running';
    stageLabel?: string;
  }>(
    '/api/telegram/send-video/start',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 0 },
  );

  if (!startRes?.jobId) {
    throw new Error('Server gagal memulai antrean pengiriman Telegram.');
  }

  let consecutiveErrors = 0;
  let pollDelayMs = 2500;
  const startedAt = Date.now();
  const maxWaitMs = 6 * 60 * 1000;

  while (Date.now() - startedAt < maxWaitMs) {
    await new Promise((r) => setTimeout(r, pollDelayMs));
    try {
      const statusRes = await apiJson<{
        jobId: string;
        status: 'queued' | 'running' | 'completed' | 'failed';
        stageLabel?: string;
        result?: TelegramSendReceipt;
        error?: string;
      }>(`/api/telegram/send-video/status/${encodeURIComponent(startRes.jobId)}`);

      consecutiveErrors = 0;
      pollDelayMs = 2500;
      if (statusRes.stageLabel) {
        onProgress?.(statusRes.stageLabel);
      }
      if (statusRes.status === 'completed' && statusRes.result) {
        if (!statusRes.result.ok || typeof statusRes.result.messageId !== 'number') {
          throw new Error('Telegram tidak mengembalikan ID pesan pengiriman yang sah.');
        }
        return statusRes.result;
      }
      if (statusRes.status === 'failed') {
        throw new Error(statusRes.error || 'Gagal mengirim video MP4 ke Telegram.');
      }
    } catch (err) {
      if (!isTransientOrRateLimitError(err)) {
        throw err;
      }
      consecutiveErrors += 1;
      if (consecutiveErrors >= 10) {
        throw err;
      }
      pollDelayMs = Math.min(10000, 3000 + consecutiveErrors * 1000);
    }
  }

  throw new Error('Waktu pengiriman video ke Telegram melebihi batas maksimal (6 menit).');
}

export function sendStatusToTelegram(payload: {
  text: string;
}): Promise<TelegramSendReceipt> {
  return apiJson<TelegramSendReceipt>(
    '/api/telegram/send-status',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 0 },
  );
}

export async function downloadAppArchiveZip(
  mode: 'offline' | 'transfer',
): Promise<{ blob: Blob; filename: string }> {
  let res: Response;
  try {
    res = await fetch(`/api/app/export-offline-zip?mode=${mode}`, {
      redirect: 'manual',
    });
  } catch (err) {
    if (isNetworkFetchError(err)) {
      throw new Error(
        'Koneksi ke server terputus saat mengunduh paket aplikasi. Silakan coba klik ulang.',
      );
    }
    throw err;
  }
  if (res.type === 'opaqueredirect') {
    throw new AuthSessionRedirectError();
  }
  if (!res.ok) {
    const errObj = await res.json().catch(() => ({}));
    throw new Error(
      typeof errObj?.error === 'string'
        ? errObj.error
        : `Gagal mengekstrak aplikasi (${res.status}).`,
    );
  }
  const blob = await res.blob();
  const filename =
    mode === 'transfer'
      ? 'AlurStudio_Transfer_Akun_Google.zip'
      : 'AlurStudio_Offline_App.zip';
  return { blob, filename };
}

export function fetchAppBuildPromptMarkdown(): Promise<{
  filename: string;
  content: string;
  bytes: number;
}> {
  return apiJson('/api/app/build-prompt-md?format=json');
}

export interface MetaVerifyReceipt {
  ok: boolean;
  platform: 'instagram' | 'facebook';
  accountId: string;
  name?: string;
  username?: string;
  usingEnvToken?: boolean;
}

export interface MetaPublishReceipt {
  ok: boolean;
  platform: 'instagram' | 'facebook';
  postType: 'post' | 'reel' | 'story';
  id: string;
  permalink?: string;
  message?: string;
}

export function verifyMetaAccount(payload: {
  platform: 'instagram' | 'facebook';
  accessToken?: string;
  accountId?: string;
}): Promise<MetaVerifyReceipt> {
  return apiJson<MetaVerifyReceipt>('/api/social/meta/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function publishVideoToMeta(payload: {
  platform: 'instagram' | 'facebook';
  postType: 'post' | 'reel' | 'story';
  filename: string;
  caption?: string;
  accessToken?: string;
  accountId?: string;
}): Promise<MetaPublishReceipt> {
  return apiJson<MetaPublishReceipt>(
    '/api/social/meta/publish',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 0, timeoutMs: 240_000 },
  );
}

export interface YoutubeVerifyReceipt {
  ok: boolean;
  channelId: string;
  title: string;
  customUrl?: string;
}

export interface YoutubePublishReceipt {
  ok: boolean;
  videoId: string;
  watchUrl: string;
  studioUrl: string;
  postType: 'shorts' | 'video';
}

export function fetchYoutubeAuthUrl(): Promise<{
  authUrl: string;
  redirectUri: string;
}> {
  return apiJson('/api/auth/youtube/url');
}

export function verifyYoutubeChannel(payload: {
  sessionKey?: string;
  accessToken?: string;
}): Promise<YoutubeVerifyReceipt> {
  return apiJson<YoutubeVerifyReceipt>('/api/social/youtube/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function publishVideoToYoutube(payload: {
  filename: string;
  postType: 'shorts' | 'video';
  title: string;
  description?: string;
  privacyStatus?: 'private' | 'unlisted' | 'public';
  sessionKey?: string;
  accessToken?: string;
}): Promise<YoutubePublishReceipt> {
  return apiJson<YoutubePublishReceipt>(
    '/api/social/youtube/publish',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 0, timeoutMs: 240_000 },
  );
}

export interface CustomSfxAsset {
  id: string;
  label: string;
  filename: string;
  url: string;
  sizeBytes?: number;
}

export function fetchCustomSfxList(): Promise<{
  ok: boolean;
  items: CustomSfxAsset[];
}> {
  return apiJson('/api/sfx/custom');
}

export async function uploadCustomSfxFile(
  file: File,
  label?: string,
): Promise<{ ok: boolean; item: CustomSfxAsset }> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file audio SFX.'));
    reader.readAsDataURL(file);
  });
  return apiJson(
    '/api/sfx/custom',
    {
      method: 'POST',
      body: JSON.stringify({
        filename: file.name,
        label: label || file.name,
        dataUrl,
      }),
    },
    { retries: 0, timeoutMs: 60_000 },
  );
}

export function deleteCustomSfxFile(id: string): Promise<{ ok: boolean; id: string }> {
  return apiJson(`/api/sfx/custom/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export interface AutoAssignSfxItem {
  scene_id: string;
  sfx_id: string;
  sfx_timing: 'start' | 'middle' | 'end';
  sfx_volume?: number;
  reason: string;
}

export function autoAssignSfxWithGemini(payload: {
  scenes: StoryProject['scenes'];
  locations?: StoryProject['locations'];
  customSfx?: Array<{ id: string; label: string }>;
}): Promise<{ ok: boolean; assignments: AutoAssignSfxItem[] }> {
  return apiJson(
    '/api/gemini/auto-assign-sfx',
    {
      method: 'POST',
      body: JSON.stringify({
        scenes: payload.scenes.map((sc) => ({
          scene_id: sc.scene_id,
          badge: sc.badge,
          location_id: sc.location_id,
          image_prompt: sc.image_prompt,
          lines: sc.lines.map((l) => ({ speaker: l.speaker, text: l.text })),
        })),
        locations: (payload.locations || []).map((loc) => ({
          id: loc.id,
          name: loc.name,
          environment_dna: loc.environment_dna,
        })),
        customSfx: payload.customSfx,
      }),
    },
    { retries: 1, timeoutMs: 90_000 },
  );
}

export async function uploadBgmAudioFile(
  file: File,
): Promise<{
  ok: boolean;
  bgmId: string;
  filename: string;
  audioUrl: string;
  durationSec: number;
}> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file musik latar.'));
    reader.readAsDataURL(file);
  });
  return apiJson(
    '/api/bgm/upload',
    {
      method: 'POST',
      body: JSON.stringify({
        filename: file.name,
        dataUrl,
      }),
    },
    { retries: 0, timeoutMs: 120_000 },
  );
}

export function generateBgmPromptWithGemini(payload: {
  projectTitle: string;
  storyIdea?: string;
  deliveryStyle?: StoryDeliveryStyle;
  theme?: DirectorThemeId;
  scenesSummary?: string;
  language?: StoryLanguage;
}): Promise<{ ok: boolean; prompt: string }> {
  return apiJson(
    '/api/gemini/generate-bgm-prompt',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 1, timeoutMs: 60_000 },
  );
}

export function planDirectorEffectsWithGemini(payload: {
  projectTitle: string;
  storyIdea?: string;
  deliveryStyle?: StoryDeliveryStyle;
  language?: StoryLanguage;
  intensity?: DirectorIntensity;
  theme?: DirectorThemeId;
  characters: Array<{ id: string; name: string; role: string }>;
  scenes: Array<{
    scene_id: string;
    badge?: string;
    lines: Array<{ speaker: string; text: string }>;
  }>;
}): Promise<{
  ok: boolean;
  resolved_theme: ConcreteDirectorThemeId;
  hook_cover_title?: string;
  hook_cover_subtitle?: string;
  follow_cta_question?: string;
  items: VideoDirectorItem[];
}> {
  return apiJson(
    '/api/gemini/plan-director-effects',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 1, timeoutMs: 120_000 },
  );
}

export type CloudflareFluxModelId =
  | '@cf/black-forest-labs/flux-2-klein-4b'
  | '@cf/black-forest-labs/flux-2-klein-9b'
  | '@cf/black-forest-labs/flux-2-dev';

export interface CloudflareReferenceMeta {
  url: string;
  name: string;
  role?: 'character' | 'continuity' | 'same_pose';
  side?: string;
  faceHint?: string;
  outfitHint?: string;
}

export interface CloudflareGenerateImageResult {
  ok: boolean;
  imageUrl: string;
  filename: string;
  dataUrl: string;
  model: string;
  refCount: number;
  skippedRefs?: number;
  boundRefs?: string[];
  width: number;
  height: number;
}

export function generateImageWithCloudflare(payload: {
  prompt: string;
  sceneId: string;
  aspectRatio: VideoAspectRatio;
  model?: CloudflareFluxModelId;
  resolution?: 'standard' | 'high';
  referenceUrls?: string[];
  referenceMeta?: CloudflareReferenceMeta[];
  steps?: number;
}): Promise<CloudflareGenerateImageResult> {
  return apiJson(
    '/api/cloudflare/generate-image',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 0, timeoutMs: 110_000 },
  );
}

export function generateImageWithGemini(payload: {
  prompt: string;
  sceneId: string;
  aspectRatio: VideoAspectRatio;
  resolution?: 'standard' | 'high';
  referenceUrls?: string[];
  referenceMeta?: CloudflareReferenceMeta[];
  steps?: number;
}): Promise<CloudflareGenerateImageResult> {
  return apiJson(
    '/api/gemini/generate-image',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    { retries: 0, timeoutMs: 110_000 },
  );
}

export async function buildSeriesFromIdeaWithGemini(payload: {
  idea: string;
  episodeCount: number;
  language: StoryLanguage;
}): Promise<{
  series: {
    title: string;
    premise: string;
    hook_teaser: string;
    episodes: Array<{
      episode_number: number;
      episode_title: string;
      summary: string;
      cliffhanger_hook?: string;
    }>;
  };
}> {
  return apiJson('/api/gemini/series-from-idea', {
    method: 'POST',
    body: JSON.stringify(payload),
  }, { retries: 0, timeoutMs: 110_000 });
}

export async function translateTextWithGemini(
  text: string,
  target: 'id' | 'en',
): Promise<{ text: string }> {
  return apiJson('/api/gemini/translate-text', {
    method: 'POST',
    body: JSON.stringify({ text, target }),
  }, { retries: 0, timeoutMs: 60_000 });
}
