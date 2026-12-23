import { useEffect, useMemo, useRef, useState } from 'react';
import { applyCtaVisibility, findCtaLine } from '../lib/ctaHelpers';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Film,
  Globe,
  Hash,
  KeyRound,
  Languages,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Youtube,
  Zap,
} from 'lucide-react';
import type {
  PipelineStepId,
  RenderResult,
  ServerConfigStatus,
  SpeakerId,
  StoryLanguage,
  StoryProject,
  TelegramVerifyInfo,
  VideoAspectRatio,
} from '../types/project';
import {
  fetchYoutubeAuthUrl,
  generateEdgeTts,
  generateElevenLabsTts,
  generateGeminiTts,
  generateSocialCaptionsWithGemini,
  publishVideoToMeta,
  publishVideoToYoutube,
  renderVideoMp4,
  sendStatusToTelegram,
  sendVideoToTelegram,
  translateProjectWithGemini,
  uploadRenderedVideoBlob,
  verifyMetaAccount,
  verifyTelegramBot,
  verifyYoutubeChannel,
  type MetaPublishReceipt,
  type MetaVerifyReceipt,
  type RenderProgressUpdate,
  type YoutubePublishReceipt,
  type YoutubeVerifyReceipt,
} from '../lib/api';
import {
  detectBrowserRenderCapability,
  renderVideoInBrowserGpu,
  type BrowserRenderCapability,
} from '../lib/browserVideoRenderer';
import {
  applyTranslatedScriptToProject,
  buildDefaultGeminiStyleInstruction,
  buildPathSceneSequence,
  buildStoryCtaText,
  buildStoryHashtags,
  buildVoiceFingerprint,
  collectVoiceMismatchLines,
  estimateLineDuration,
  formatBytes,
  formatDuration,
  getDefaultGeminiVoiceForSpeaker,
  getExpectedCharacterVoiceId,
  getLanguageMeta,
  getSceneUploadedImages,
  getSpeakerVoProvider,
  SUPPORTED_LANGUAGES,
} from '../lib/projectHelpers';
import { getDefaultEdgeProfileForSpeaker } from '../lib/edgeTtsVoices';
import { VideoStudioPanels } from './VideoStudioPanels';

const ROUTINE_HASHTAGS_STORAGE_KEY = 'alurstudio_routine_hashtags_v1';

interface RenderTelegramStepProps {
  project: StoryProject;
  serverStatus: ServerConfigStatus | null;
  serverStatusError?: string | null;
  lastRender: RenderResult | null;
  onChangeProject?: (next: StoryProject) => void;
  onEnsureWorkspaceAssets?: () => Promise<StoryProject>;
  onRefreshServerStatus?: () => Promise<ServerConfigStatus | null>;
  onRenderComplete: (result: RenderResult) => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
  onGoToStep?: (step: PipelineStepId) => void;
}

export function RenderTelegramStep({
  project,
  serverStatus,
  serverStatusError,
  lastRender,
  onChangeProject,
  onEnsureWorkspaceAssets,
  onRefreshServerStatus,
  onRenderComplete,
  onNotify,
  onGoToStep,
}: RenderTelegramStepProps) {
  const choiceScenes = useMemo(
    () =>
      project.scenes.filter(
        (s) =>
          s.track === 'main_spine' &&
          s.interactive_choice.enabled &&
          s.interactive_choice.options.length > 0,
      ),
    [project.scenes],
  );

  const [choiceMap, setChoiceMap] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const sc of project.scenes) {
      if (sc.interactive_choice.enabled && sc.interactive_choice.options[0]) {
        initial[sc.scene_id] = sc.interactive_choice.options[0].option_id;
      }
    }
    return initial;
  });

  const [includeHook, setIncludeHook] = useState(true);
  const [showCta, setShowCta] = useState(true);
  const [showSubtitles, setShowSubtitles] = useState(
    () => project.subtitle_style?.enabled ?? true,
  );
  const [showBadge, setShowBadge] = useState(true);
  const [showWatermark, setShowWatermark] = useState(true);
  const [includeSfx, setIncludeSfx] = useState(true);

  const [rendering, setRendering] = useState(false);
  const [renderEngine, setRenderEngine] = useState<'fast_gpu' | 'server_ffmpeg'>('fast_gpu');
  const [gpuCap, setGpuCap] = useState<BrowserRenderCapability | null>(null);
  const [renderProgress, setRenderProgress] = useState<RenderProgressUpdate | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const activeLangMeta = useMemo(
    () => getLanguageMeta(project.language),
    [project.language],
  );
  const [targetVoLang, setTargetVoLang] = useState<StoryLanguage>(
    project.language || 'id',
  );
  const [autoRenderVoAfterSwitch, setAutoRenderVoAfterSwitch] = useState(true);
  const [switchingVoLang, setSwitchingVoLang] = useState(false);
  const [voSwitchProgress, setVoSwitchProgress] = useState<{
    percent: number;
    stageLabel: string;
  } | null>(null);
  const [voSwitchError, setVoSwitchError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  const [videoPreviewError, setVideoPreviewError] = useState<string | null>(null);
  const cachedRenderRef = useRef<{ filename: string; blob: Blob } | null>(null);
  const prefetchPromiseRef = useRef<{ filename: string; promise: Promise<Blob | null> } | null>(null);
  const [sendingVideo, setSendingVideo] = useState(false);
  const [sendingVideoStage, setSendingVideoStage] = useState<string | null>(null);
  const [sendingStatus, setSendingStatus] = useState(false);
  const [asDocument, setAsDocument] = useState(false);
  const [customRoutineHashtags, setCustomRoutineHashtags] = useState<string>(() => {
    try {
      return localStorage.getItem(ROUTINE_HASHTAGS_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const storyHashtags = useMemo(
    () => buildStoryHashtags(project, customRoutineHashtags),
    [project, customRoutineHashtags],
  );
  const hashtagSuffix = useMemo(() => storyHashtags.join(' '), [storyHashtags]);
  const storyCta = useMemo(() => buildStoryCtaText(project), [project]);
  const [copiedField, setCopiedField] = useState<
    | 'tg_caption'
    | 'meta_caption'
    | 'yt_title'
    | 'yt_description'
    | 'hashtags'
    | 'cta'
    | null
  >(null);

  const [generatingCaptions, setGeneratingCaptions] = useState(false);

  const buildDefaultTelegramCaption = (
    p: StoryProject,
    cta: string,
    tags: string,
  ) => {
    const lang: StoryLanguage = p.language || 'id';
    const donePrefix: Record<StoryLanguage, string> = {
      id: 'Render selesai:',
      en: 'Render complete:',
      de: 'Video fertig:',
      ru: 'Видео готово:',
      ar: 'اكتمل الفيديو:',
    };
    const channelLabel: Record<StoryLanguage, string> = {
      id: 'Channel',
      en: 'Channel',
      de: 'Kanal',
      ru: 'Канал',
      ar: 'القناة',
    };
    const prefix = donePrefix[lang] || donePrefix.id;
    const chLabel = channelLabel[lang] || channelLabel.id;
    return `${prefix} ${p.project_title}${p.channel_watermark ? `\n${chLabel}: ${p.channel_watermark}` : ''}${cta ? `\n\n${cta}` : ''}\n\n${tags}`;
  };
  const buildDefaultMetaCaption = (
    p: StoryProject,
    cta: string,
    tags: string,
  ) =>
    `${p.project_title}${p.channel_watermark ? `\n${p.channel_watermark}` : ''}${cta ? `\n\n${cta}` : ''}\n\n${tags}`;
  const buildDefaultYtDescription = (
    p: StoryProject,
    cta: string,
    tags: string,
  ) => {
    const lang: StoryLanguage = p.language || 'id';
    const summaryText =
      (p.story_summary_localized || '').trim() ||
      (lang === 'id' ? (p.story_idea || '').trim() : '') ||
      p.project_title;
    return `${summaryText}${cta ? `\n\n${cta}` : ''}${p.channel_watermark ? `\n\n${p.channel_watermark}` : ''}\n\n${tags}`;
  };

  const [telegramCaption, setTelegramCaption] = useState(() =>
    buildDefaultTelegramCaption(project, storyCta, storyHashtags.join(' ')),
  );
  const [telegramReceipt, setTelegramReceipt] = useState<{
    messageId?: number;
    botUsername?: string | null;
    chatTitle?: string | null;
    chatId?: string;
    chatType?: string | null;
    asDocument?: boolean;
  } | null>(null);
  const [tgInfo, setTgInfo] = useState<TelegramVerifyInfo | null>(null);
  const [checkingTg, setCheckingTg] = useState(false);

  // Meta API (Instagram & Facebook) — memory-only token & ID state (never persisted to localStorage)
  const [metaPlatform, setMetaPlatform] = useState<'instagram' | 'facebook'>('instagram');
  const [metaPostType, setMetaPostType] = useState<'post' | 'reel' | 'story'>('reel');
  const [metaAccessToken, setMetaAccessToken] = useState('');
  const [metaAccountId, setMetaAccountId] = useState('');
  const [metaCaption, setMetaCaption] = useState(() =>
    buildDefaultMetaCaption(project, storyCta, storyHashtags.join(' ')),
  );
  const [metaVerifying, setMetaVerifying] = useState(false);
  const [metaVerifyInfo, setMetaVerifyInfo] = useState<MetaVerifyReceipt | null>(null);
  const [metaPublishing, setMetaPublishing] = useState(false);
  const [metaReceipt, setMetaReceipt] = useState<MetaPublishReceipt | null>(null);

  // YouTube Data API (Shorts / Video) — memory-only OAuth sessionKey / optional token
  const [ytPostType, setYtPostType] = useState<'shorts' | 'video'>(
    project.aspect_ratio === '9:16' ? 'shorts' : 'video',
  );
  const [ytTitle, setYtTitle] = useState(() => project.project_title.slice(0, 95));
  const [ytDescription, setYtDescription] = useState(() =>
    buildDefaultYtDescription(project, storyCta, storyHashtags.join(' ')),
  );
  const [ytPrivacy, setYtPrivacy] = useState<'private' | 'unlisted' | 'public'>('unlisted');
  const [ytSessionKey, setYtSessionKey] = useState('');
  const [ytManualToken, setYtManualToken] = useState('');
  const [ytConnecting, setYtConnecting] = useState(false);
  const [ytAuthPopupBlockedUrl, setYtAuthPopupBlockedUrl] = useState<string | null>(null);
  const [ytVerifying, setYtVerifying] = useState(false);
  const [ytVerifyInfo, setYtVerifyInfo] = useState<YoutubeVerifyReceipt | null>(null);
  const [ytPublishing, setYtPublishing] = useState(false);
  const [ytReceipt, setYtReceipt] = useState<YoutubePublishReceipt | null>(null);

  const shareSignatureRef = useRef(
    `${project.language || 'id'}::${project.project_title}::${project.story_summary_localized || project.story_idea || ''}::${project.channel_watermark}::${storyCta}::${hashtagSuffix}`,
  );
  useEffect(() => {
    const nextSig = `${project.language || 'id'}::${project.project_title}::${project.story_summary_localized || project.story_idea || ''}::${project.channel_watermark}::${storyCta}::${hashtagSuffix}`;
    if (shareSignatureRef.current !== nextSig) {
      shareSignatureRef.current = nextSig;
      setTelegramCaption(buildDefaultTelegramCaption(project, storyCta, hashtagSuffix));
      setMetaCaption(buildDefaultMetaCaption(project, storyCta, hashtagSuffix));
      setYtTitle(project.project_title.slice(0, 95));
      setYtDescription(buildDefaultYtDescription(project, storyCta, hashtagSuffix));
    }
  }, [project, storyCta, hashtagSuffix]);

  useEffect(() => {
    if (!switchingVoLang) {
      setTargetVoLang(project.language || 'id');
    }
  }, [project.language, switchingVoLang]);

  const handleGenerateAiCaptions = async (overrideProject?: StoryProject) => {
    const targetProject = overrideProject || project;
    setGeneratingCaptions(true);
    try {
      const generated = await generateSocialCaptionsWithGemini({
        project: targetProject,
        routineHashtags: customRoutineHashtags,
        aspectRatio: targetProject.aspect_ratio || '16:9',
      });
      if (generated.telegram_caption?.trim()) {
        setTelegramCaption(generated.telegram_caption.trim());
      }
      if (generated.meta_caption?.trim()) {
        setMetaCaption(generated.meta_caption.trim());
      }
      if (generated.youtube_title?.trim()) {
        setYtTitle(generated.youtube_title.trim().slice(0, 95));
      }
      if (generated.youtube_description?.trim()) {
        setYtDescription(generated.youtube_description.trim());
      }
      if (generated.cta?.trim() && onChangeProject) {
        onChangeProject({
          ...targetProject,
          story_cta: generated.cta.trim(),
        });
      }
      if (!overrideProject) {
        const langMeta = getLanguageMeta(targetProject.language);
        onNotify(
          `Caption Telegram, Meta (IG/FB), & YouTube berhasil dibuat dalam bahasa ${langMeta.label}!`,
          'success',
        );
      }
    } catch (err) {
      if (!overrideProject) {
        onNotify(
          err instanceof Error ? err.message : 'Gagal membuat caption sosial dengan AI.',
          'error',
        );
      }
    } finally {
      setGeneratingCaptions(false);
    }
  };

  const handleCopyShareField = async (
    field:
      | 'tg_caption'
      | 'meta_caption'
      | 'yt_title'
      | 'yt_description'
      | 'hashtags'
      | 'cta',
    text: string,
    label: string,
  ) => {
    if (!text.trim()) {
      onNotify(`${label} masih kosong.`, 'error');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
      onNotify(`${label} berhasil disalin ke clipboard.`, 'success');
    } catch {
      onNotify(`Gagal menyalin ${label}.`, 'error');
    }
  };

  const applyHashtagsToText = (currentText: string): string => {
    const cleaned = currentText.replace(/\n*(?:#[\p{L}\p{N}_]+\s*)+$/gu, '').trimEnd();
    return cleaned ? `${cleaned}\n\n${hashtagSuffix}` : hashtagSuffix;
  };

  const applyCtaAndHashtagsToText = (currentText: string): string => {
    const withoutTags = currentText.replace(/\n*(?:#[\p{L}\p{N}_]+\s*)+$/gu, '').trimEnd();
    const hasCta = storyCta && withoutTags.toLowerCase().includes(storyCta.toLowerCase());
    const withCta = !storyCta || hasCta
      ? withoutTags
      : withoutTags
        ? `${withoutTags}\n\n${storyCta}`
        : storyCta;
    return withCta ? `${withCta}\n\n${hashtagSuffix}` : hashtagSuffix;
  };

  const handleUpdateRoutineHashtags = (value: string) => {
    setCustomRoutineHashtags(value);
    try {
      localStorage.setItem(ROUTINE_HASHTAGS_STORAGE_KEY, value);
    } catch {
      // ignore storage errors
    }
  };

  const resolvedSequence = useMemo(
    () => buildPathSceneSequence(project.scenes, choiceMap),
    [project.scenes, choiceMap],
  );

  const voiceMismatches = useMemo(
    () =>
      collectVoiceMismatchLines(
        project,
        resolvedSequence.map((s) => s.scene_id),
      ),
    [project, resolvedSequence],
  );

  const sfxScenesCount = useMemo(
    () => resolvedSequence.filter((s) => Boolean(s.sfx_id)).length,
    [resolvedSequence],
  );

  const estimatedSequenceSec = useMemo(() => {
    let total = 0;
    if (includeHook && project.hook_tts.text.trim()) {
      total +=
        project.hook_tts.duration_sec ??
        estimateLineDuration(project.hook_tts.text);
    }
    for (const scene of resolvedSequence) {
      const sceneDur = scene.lines.reduce(
        (sum, l) => sum + (l.duration_sec ?? estimateLineDuration(l.text)),
        0,
      );
      total += Math.max(3.2, sceneDur);
    }
    return Math.round(total);
  }, [includeHook, project.hook_tts, resolvedSequence]);

  const handleVerifyTelegram = async (silent = false) => {
    setCheckingTg(true);
    try {
      const info = await verifyTelegramBot();
      setTgInfo(info);
      if (!silent) {
        if (info.ok) {
          onNotify(
            `Bot @${info.botUsername} terhubung ke ${info.chatTitle || info.chatId}.`,
            'success',
          );
        } else {
          onNotify(
            info.error || 'Verifikasi Telegram bermasalah.',
            'error',
          );
        }
      }
    } catch (err) {
      if (!silent) {
        onNotify(
          err instanceof Error ? err.message : 'Gagal memeriksa Bot Telegram.',
          'error',
        );
      }
    } finally {
      setCheckingTg(false);
    }
  };

  useEffect(() => {
    if (serverStatus?.telegramConfigured) {
      handleVerifyTelegram(true);
    }
  }, [serverStatus?.telegramConfigured]);

  const [checkingServer, setCheckingServer] = useState(false);

  useEffect(() => {
    if (!serverStatus || !serverStatus.ffmpegAvailable) {
      void onRefreshServerStatus?.();
    }
  }, []);

  useEffect(() => {
    let active = true;
    void detectBrowserRenderCapability(project.aspect_ratio || '16:9').then((cap) => {
      if (!active) return;
      setGpuCap(cap);
      if (!cap.supported) {
        setRenderEngine('server_ffmpeg');
      }
    });
    return () => {
      active = false;
    };
  }, [project.aspect_ratio]);

  const handleVerifyYoutube = async (overrideSessionKey?: string) => {
    setYtVerifying(true);
    try {
      const info = await verifyYoutubeChannel({
        sessionKey: overrideSessionKey ?? (ytSessionKey || undefined),
        accessToken: ytManualToken.trim() || undefined,
      });
      setYtVerifyInfo(info);
      onNotify(`Channel YouTube terhubung: ${info.title}`, 'success');
    } catch (err) {
      setYtVerifyInfo(null);
      onNotify(
        err instanceof Error ? err.message : 'Gagal memverifikasi channel YouTube.',
        'error',
      );
    } finally {
      setYtVerifying(false);
    }
  };

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      if (
        origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost') &&
        origin !== window.location.origin
      ) {
        return;
      }
      if (
        event.data?.type === 'OAUTH_AUTH_SUCCESS' &&
        event.data?.provider === 'youtube'
      ) {
        const key =
          typeof event.data.sessionKey === 'string' ? event.data.sessionKey : '';
        if (key) {
          setYtSessionKey(key);
          setYtAuthPopupBlockedUrl(null);
          if (event.data.channelId && event.data.channelTitle) {
            setYtVerifyInfo({
              ok: true,
              channelId: String(event.data.channelId),
              title: String(event.data.channelTitle),
            });
          } else {
            void handleVerifyYoutube(key);
          }
          onNotify('Akun YouTube berhasil terhubung melalui Google OAuth.', 'success');
        }
      } else if (
        event.data?.type === 'OAUTH_AUTH_ERROR' &&
        event.data?.provider === 'youtube'
      ) {
        onNotify(
          typeof event.data.error === 'string'
            ? event.data.error
            : 'Otorisasi YouTube dibatalkan atau gagal.',
          'error',
        );
      }
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, []);

  const handleVerifyMeta = async () => {
    setMetaVerifying(true);
    setMetaVerifyInfo(null);
    try {
      const info = await verifyMetaAccount({
        platform: metaPlatform,
        accessToken: metaAccessToken.trim() || undefined,
        accountId: metaAccountId.trim() || undefined,
      });
      setMetaVerifyInfo(info);
      onNotify(
        `Akun ${metaPlatform === 'instagram' ? 'Instagram' : 'Facebook Page'} terhubung: ${info.username ? `@${info.username}` : info.name || info.accountId}.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal memverifikasi akun Meta API.',
        'error',
      );
    } finally {
      setMetaVerifying(false);
    }
  };

  const handlePublishMeta = async () => {
    if (!lastRender) return;
    setMetaPublishing(true);
    setMetaReceipt(null);
    try {
      const receipt = await publishVideoToMeta({
        platform: metaPlatform,
        postType: metaPostType,
        filename: lastRender.filename,
        caption: metaCaption,
        accessToken: metaAccessToken.trim() || undefined,
        accountId: metaAccountId.trim() || undefined,
      });
      setMetaReceipt(receipt);
      onNotify(
        receipt.message ||
          `Video berhasil dikirim ke ${metaPlatform === 'instagram' ? 'Instagram' : 'Facebook'} (${metaPostType.toUpperCase()}).`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengirim video ke Meta API.',
        'error',
      );
    } finally {
      setMetaPublishing(false);
    }
  };

  const handleConnectYoutubeOAuth = async () => {
    setYtConnecting(true);
    setYtAuthPopupBlockedUrl(null);
    try {
      const { authUrl } = await fetchYoutubeAuthUrl();
      const popup = window.open(
        authUrl,
        'youtube_oauth_popup',
        'width=560,height=680',
      );
      if (!popup) {
        setYtAuthPopupBlockedUrl(authUrl);
        onNotify(
          'Popup diblokir browser. Gunakan tautan login Google OAuth yang muncul di bawah tombol.',
          'error',
        );
      }
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal memulai login Google OAuth YouTube.',
        'error',
      );
    } finally {
      setYtConnecting(false);
    }
  };

  const handlePublishYoutube = async () => {
    if (!lastRender) return;
    setYtPublishing(true);
    setYtReceipt(null);
    try {
      const receipt = await publishVideoToYoutube({
        filename: lastRender.filename,
        postType: ytPostType,
        title: ytTitle.trim() || project.project_title,
        description: ytDescription,
        privacyStatus: ytPrivacy,
        sessionKey: ytSessionKey || undefined,
        accessToken: ytManualToken.trim() || undefined,
      });
      setYtReceipt(receipt);
      onNotify(
        `Berhasil diunggah ke YouTube (${receipt.postType === 'shorts' ? 'Shorts' : 'Video'})!`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengunggah video ke YouTube.',
        'error',
      );
    } finally {
      setYtPublishing(false);
    }
  };

  const readiness = useMemo(() => {
    const imagesReady = resolvedSequence.filter(
      (s) => getSceneUploadedImages(s).length > 0,
    ).length;
    const totalUploadedImages = resolvedSequence.reduce(
      (sum, s) => sum + getSceneUploadedImages(s).length,
      0,
    );
    const totalScenes = resolvedSequence.length;
    const sceneLinesTotal = resolvedSequence.reduce(
      (sum, s) => sum + s.lines.length,
      0,
    );
    const sceneLinesAudio = resolvedSequence.reduce(
      (sum, s) => sum + s.lines.filter((l) => Boolean(l.audio_url)).length,
      0,
    );
    const hasHook = includeHook && Boolean(project.hook_tts.text.trim());
    const hookAudioReady = hasHook ? Boolean(project.hook_tts.audio_url) : false;
    const totalAudioNeeded = sceneLinesTotal + (hasHook ? 1 : 0);
    const totalAudioReady = sceneLinesAudio + (hookAudioReady ? 1 : 0);
    return {
      imagesReady,
      totalUploadedImages,
      totalScenes,
      totalAudioReady,
      totalAudioNeeded,
      hookAudioReady,
      hasHook,
    };
  }, [resolvedSequence, includeHook, project.hook_tts]);

  const handleSwitchVoLanguage = async () => {
    if (!onChangeProject || project.scenes.length === 0) return;
    const targetMeta = getLanguageMeta(targetVoLang);
    setSwitchingVoLang(true);
    setVoSwitchError(null);
    setVoSwitchProgress({
      percent: 8,
      stageLabel: `Mengadaptasi naskah & kata kerja alami ke ${targetMeta.label}...`,
    });

    try {
      const translated = await translateProjectWithGemini({
        project,
        targetLanguage: targetVoLang,
      });

      let workingProject = applyTranslatedScriptToProject(
        project,
        translated,
        targetVoLang,
      );
      cachedRenderRef.current = null;
      prefetchPromiseRef.current = null;
      onChangeProject(workingProject);
      void handleGenerateAiCaptions(workingProject);

      if (!autoRenderVoAfterSwitch) {
        setVoSwitchProgress({
          percent: 100,
          stageLabel: `Naskah VO & caption sosial selesai diadaptasi ke ${targetMeta.label}.`,
        });
        onNotify(
          `Naskah VO, subtitle, suara karakter, & caption sosial berhasil diubah ke ${targetMeta.label}. Render audio di Langkah 03 atau centang dubbing otomatis.`,
          'success',
        );
        return;
      }

      type DubTask = {
        targetId: string;
        speaker: SpeakerId;
        text: string;
        edge_rate?: number;
        edge_pitch?: number;
        edge_volume?: number;
      };

      const tasks: DubTask[] = [];
      if (workingProject.hook_tts.text.trim()) {
        tasks.push({
          targetId: 'hook_tts',
          speaker: workingProject.hook_tts.speaker,
          text: workingProject.hook_tts.text.trim(),
          edge_rate: workingProject.hook_tts.edge_rate,
          edge_pitch: workingProject.hook_tts.edge_pitch,
          edge_volume: workingProject.hook_tts.edge_volume,
        });
      }
      for (const sc of workingProject.scenes) {
        for (const line of sc.lines) {
          if (!line.text.trim()) continue;
          tasks.push({
            targetId: line.line_id,
            speaker: line.speaker,
            text: line.text.trim(),
            edge_rate: line.edge_rate,
            edge_pitch: line.edge_pitch,
            edge_volume: line.edge_volume,
          });
        }
      }

      const patchAudio = (
        cur: StoryProject,
        targetId: string,
        audio: {
          audioUrl: string;
          audioFile: string;
          durationSec: number;
          provider: 'edge_tts' | 'elevenlabs' | 'gemini_tts';
          renderedVoice: string;
        },
      ): StoryProject => {
        if (targetId === 'hook_tts') {
          return {
            ...cur,
            hook_tts: {
              ...cur.hook_tts,
              audio_url: audio.audioUrl,
              audio_file: audio.audioFile,
              duration_sec: audio.durationSec,
              tts_provider: audio.provider,
              rendered_voice: audio.renderedVoice,
            },
          };
        }
        return {
          ...cur,
          scenes: cur.scenes.map((sc) => ({
            ...sc,
            lines: sc.lines.map((ln) =>
              ln.line_id === targetId
                ? {
                    ...ln,
                    audio_url: audio.audioUrl,
                    audio_file: audio.audioFile,
                    duration_sec: audio.durationSec,
                    tts_provider: audio.provider,
                    rendered_voice: audio.renderedVoice,
                  }
                : ln,
            ),
          })),
        };
      };

      let succeeded = 0;
      let failed = 0;

      for (let i = 0; i < tasks.length; i += 1) {
        const task = tasks[i];
        const pct = Math.min(
          98,
          20 + Math.round(((i + 1) / Math.max(1, tasks.length)) * 78),
        );
        setVoSwitchProgress({
          percent: pct,
          stageLabel: `Dubbing ulang VO ${targetMeta.shortCode} (${i + 1}/${tasks.length})...`,
        });

        try {
          const preferredProvider = getSpeakerVoProvider(
            workingProject,
            task.speaker,
          );
          const elVoiceId = getExpectedCharacterVoiceId(
            workingProject,
            task.speaker,
            'elevenlabs',
          );
          const useElevenLabs =
            preferredProvider === 'elevenlabs' &&
            Boolean(serverStatus?.elevenLabsConfigured) &&
            Boolean(elVoiceId);
          const useGeminiTts =
            preferredProvider === 'gemini_tts' &&
            Boolean(serverStatus?.geminiConfigured);

          if (useGeminiTts) {
            const profile =
              task.speaker === 'narrator'
                ? workingProject.narrator_voice
                : workingProject.characters.find((c) => c.id === task.speaker);
            const gemVoice =
              profile?.gemini_voice ||
              getDefaultGeminiVoiceForSpeaker(task.speaker);
            const stylePrompt =
              workingProject.gemini_tts_style?.trim() ||
              buildDefaultGeminiStyleInstruction(workingProject);
            const res = await generateGeminiTts({
              lineId: task.targetId,
              text: task.text,
              voiceName: gemVoice,
              model: workingProject.gemini_tts_model || 'gemini-3.8-flash-tts',
              style: stylePrompt,
              language: targetVoLang,
              characterStyle: profile?.voice_style,
            });
            workingProject = patchAudio(workingProject, task.targetId, {
              audioUrl: res.audioUrl,
              audioFile: res.audioFile,
              durationSec: res.durationSec,
              provider: 'gemini_tts',
              renderedVoice: buildVoiceFingerprint(
                'gemini_tts',
                task.speaker,
                gemVoice,
              ),
            });
          } else if (useElevenLabs) {
            const profile =
              task.speaker === 'narrator'
                ? workingProject.narrator_voice
                : workingProject.characters.find((c) => c.id === task.speaker);
            const res = await generateElevenLabsTts({
              lineId: task.targetId,
              text: task.text,
              voiceId: elVoiceId,
              modelId: workingProject.elevenlabs_model_id,
              languageCode: targetVoLang,
              speed: profile?.voice_speed ?? workingProject.voice_speed ?? 0.88,
              stability: profile?.voice_stability ?? 0.62,
              similarityBoost: profile?.voice_similarity ?? 0.78,
              style: workingProject.voice_style_exaggeration ?? 0.15,
              seed: profile?.voice_locked ? profile?.voice_seed : undefined,
            });
            workingProject = patchAudio(workingProject, task.targetId, {
              audioUrl: res.audioUrl,
              audioFile: res.audioFile,
              durationSec: res.durationSec,
              provider: 'elevenlabs',
              renderedVoice: buildVoiceFingerprint(
                'elevenlabs',
                task.speaker,
                elVoiceId,
              ),
            });
          } else {
            const profile =
              task.speaker === 'narrator'
                ? workingProject.narrator_voice
                : workingProject.characters.find((c) => c.id === task.speaker);
            const def = getDefaultEdgeProfileForSpeaker(
              targetVoLang,
              task.speaker,
            );
            const edgeVoice = (profile?.edge_voice || def.voice).trim();
            const res = await generateEdgeTts({
              lineId: task.targetId,
              text: task.text,
              voice: edgeVoice,
              rate:
                task.edge_rate ??
                profile?.edge_rate ??
                workingProject.edge_tts_rate ??
                -2,
              pitch:
                task.edge_pitch ??
                profile?.edge_pitch ??
                workingProject.edge_tts_pitch ??
                0,
              volume:
                task.edge_volume ??
                profile?.edge_volume ??
                workingProject.edge_tts_volume ??
                0,
              language: targetVoLang,
            });
            workingProject = patchAudio(workingProject, task.targetId, {
              audioUrl: res.audioUrl,
              audioFile: res.audioFile,
              durationSec: res.durationSec,
              provider: 'edge_tts',
              renderedVoice: buildVoiceFingerprint(
                'edge_tts',
                task.speaker,
                edgeVoice,
              ),
            });
          }

          succeeded += 1;
          if ((i + 1) % 3 === 0 || i === tasks.length - 1) {
            onChangeProject(workingProject);
          }
        } catch {
          failed += 1;
        }
      }

      onChangeProject(workingProject);
      setVoSwitchProgress({
        percent: 100,
        stageLabel: `Selesai dubbing VO ke ${targetMeta.label}.`,
      });

      if (failed > 0) {
        onNotify(
          `Naskah berubah ke ${targetMeta.label}. ${succeeded}/${tasks.length} audio VO berhasil didubbing (${failed} gagal — bisa lanjutkan di Langkah 03).`,
          'error',
        );
      } else {
        onNotify(
          `Berhasil ganti bahasa VO & dubbing ulang ${succeeded} baris audio ke ${targetMeta.label}! Klik Render Video MP4 untuk membuat video versi ${targetMeta.shortCode}.`,
          'success',
        );
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal mengganti bahasa VO pada proyek ini.';
      setVoSwitchError(msg);
      onNotify(msg, 'error');
    } finally {
      setSwitchingVoLang(false);
    }
  };

  const runRender = async (
    previewMaxSec?: number,
    overrideEngine?: 'fast_gpu' | 'server_ffmpeg',
  ) => {
    const activeEngine = overrideEngine || renderEngine;
    const useFastGpu =
      activeEngine === 'fast_gpu' && (gpuCap === null || gpuCap.supported);

    setRendering(true);
    setRenderError(null);
    setRenderProgress({
      status: 'queued',
      percent: 2,
      stageLabel: previewMaxSec
        ? `Menyiapkan preview cepat ${previewMaxSec} detik...`
        : useFastGpu
          ? 'Memulai Mode Cepat (GPU Perangkat)...'
          : 'Memeriksa & memulihkan aset gambar...',
    });
    setTelegramReceipt(null);
    try {
      const syncedProject = onEnsureWorkspaceAssets
        ? await onEnsureWorkspaceAssets()
        : project;
      const renderSource = applyCtaVisibility(
        syncedProject,
        resolvedSequence.map((s) => s.scene_id),
        showCta,
      );

      let result: RenderResult;
      if (useFastGpu) {
        const gpuOut = await renderVideoInBrowserGpu(
          {
            project: renderSource.project,
            selectedSceneIds: renderSource.selectedSceneIds,
            includeHook,
            showSubtitles,
            showBadge,
            showWatermark,
            includeSfx,
            ...(typeof previewMaxSec === 'number' && previewMaxSec > 0
              ? { previewMaxSec }
              : {}),
          },
          (progress) => setRenderProgress(progress),
        );

        const prefix = previewMaxSec ? 'preview15_gpu' : 'story_gpu';
        setRenderProgress({
          status: 'running',
          percent: 98,
          stageLabel: 'Menyimpan MP4 ke server agar siap Unduh & Kirim Telegram...',
        });

        try {
          const uploaded = await uploadRenderedVideoBlob(gpuOut.blob, prefix);
          cachedRenderRef.current = { filename: uploaded.filename, blob: gpuOut.blob };
          prefetchPromiseRef.current = null;
          result = {
            ...gpuOut.resultMeta,
            videoUrl: uploaded.videoUrl,
            filename: uploaded.filename,
            fileSizeBytes: uploaded.fileSizeBytes || gpuOut.resultMeta.fileSizeBytes,
          };
        } catch {
          // Local instant playback + download fallback if server upload hits temporary limit
          const localName = `${prefix}_${Date.now()}.mp4`;
          const localUrl = URL.createObjectURL(gpuOut.blob);
          cachedRenderRef.current = { filename: localName, blob: gpuOut.blob };
          prefetchPromiseRef.current = null;
          result = {
            ...gpuOut.resultMeta,
            videoUrl: localUrl,
            filename: localName,
          };
          onNotify(
            'Render GPU selesai! MP4 tersimpan langsung di perangkat Anda (unggah ke server dilewati).',
            'success',
          );
        }
      } else {
        if (!serverStatus?.ffmpegAvailable) {
          void onRefreshServerStatus?.();
        }
        result = await renderVideoMp4(
          {
            project: renderSource.project,
            selectedSceneIds: renderSource.selectedSceneIds,
            includeHook,
            showSubtitles,
            showBadge,
            showWatermark,
            includeSfx,
            ...(typeof previewMaxSec === 'number' && previewMaxSec > 0
              ? { previewMaxSec }
              : {}),
          },
          (progress) => {
            setRenderProgress(progress);
          },
        );
        cachedRenderRef.current = null;
        prefetchPromiseRef.current = null;
      }

      setVideoPreviewError(null);
      onRenderComplete(result);
      if (
        !useFastGpu &&
        result.fileSizeBytes > 0 &&
        result.fileSizeBytes <= 45 * 1024 * 1024
      ) {
        const prefetchUrl = `/api/video/download/${encodeURIComponent(result.filename)}`;
        const promise = downloadMp4BlobFromUrl(prefetchUrl, result.fileSizeBytes)
          .then((blob) => {
            cachedRenderRef.current = { filename: result.filename, blob };
            return blob;
          })
          .catch(() => null);
        prefetchPromiseRef.current = { filename: result.filename, promise };
      }
      void onRefreshServerStatus?.();
      const sfxSummary =
        typeof result.sfxUsedCount === 'number' && result.sfxUsedCount > 0
          ? ` + ${result.sfxUsedCount} SFX`
          : '';
      const modeLabel = useFastGpu ? 'Mode Cepat GPU' : 'Server FFmpeg';
      if (previewMaxSec) {
        onNotify(
          `Preview cepat ${formatDuration(result.durationSec)} selesai via ${modeLabel} (${formatBytes(result.fileSizeBytes)})!`,
          'success',
        );
      } else if ((result.audioLinesUsed ?? 0) === 0) {
        onNotify(
          `Video selesai (${formatDuration(result.durationSec)}), NAMUN 0 baris memiliki audio VO (video bisu). Render suara dulu di Langkah 03!`,
          'error',
        );
      } else if ((result.silentLinesCount ?? 0) > 0) {
        onNotify(
          `Video MP4 selesai via ${modeLabel} (${formatDuration(result.durationSec)}), ${result.audioLinesUsed} baris bersuara${sfxSummary} dan ${result.silentLinesCount} baris tanpa audio.`,
          'success',
        );
      } else {
        onNotify(
          `Video MP4 30fps + audio lengkap (${result.audioLinesUsed} baris VO${sfxSummary}) berhasil dirakit via ${modeLabel} (${formatDuration(result.durationSec)}, ${formatBytes(result.fileSizeBytes)}).`,
          'success',
        );
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Gagal merender video MP4.';
      setRenderError(
        useFastGpu
          ? `Mode Cepat GPU gagal: ${message} — Coba klik "Render via Server FFmpeg".`
          : message,
      );
      onNotify(message, 'error');
    } finally {
      setRendering(false);
      setRenderProgress(null);
    }
  };

  const handleRender = () => {
    void runRender();
  };

  const handleRenderServerFallback = () => {
    setRenderEngine('server_ffmpeg');
    void runRender(undefined, 'server_ffmpeg');
  };

  const handlePreview15s = () => {
    void runRender(15);
  };

  const downloadEndpoint = lastRender
    ? lastRender.videoUrl.startsWith('blob:')
      ? lastRender.videoUrl
      : `/api/video/download/${encodeURIComponent(lastRender.filename)}`
    : '';

  async function fetchWithRedirectRetry(url: string, headers?: Record<string, string>): Promise<Response> {
    let res = await fetch(url, { redirect: 'manual', headers });
    if (res.type === 'opaqueredirect') {
      res = await fetch(url, { redirect: 'follow', headers });
    }
    if (res.type === 'opaqueredirect') {
      throw new Error(
        'Sesi browser perlu disegarkan sebentar — silakan refresh halaman atau gunakan tombol "Link Langsung".',
      );
    }
    return res;
  }

  async function downloadMp4BlobFromUrl(
    url: string,
    expectedTotal: number,
    onPct?: (pct: number) => void,
  ): Promise<Blob> {
    const CHUNK_BYTES = 4 * 1024 * 1024;
    const parts: BlobPart[] = [];

    if (expectedTotal > CHUNK_BYTES) {
      let offset = 0;
      while (offset < expectedTotal) {
        const end = Math.min(expectedTotal - 1, offset + CHUNK_BYTES - 1);
        const res = await fetchWithRedirectRetry(url, {
          Range: `bytes=${offset}-${end}`,
        });
        if (!res.ok) {
          const err = new Error(
            res.status === 404
              ? 'File video hasil render tidak lagi ditemukan di server (404).'
              : `Server mengembalikan status ${res.status} saat mengunduh MP4.`,
          ) as Error & { status?: number };
          err.status = res.status;
          throw err;
        }
        const buf = await res.arrayBuffer();
        if (buf.byteLength === 0) {
          throw new Error('Potongan data MP4 kosong saat diunduh.');
        }
        parts.push(buf);
        offset += buf.byteLength;
        onPct?.(Math.min(100, Math.round((offset / expectedTotal) * 100)));
        if (res.status === 200) {
          break;
        }
      }
    } else {
      const res = await fetchWithRedirectRetry(url);
      if (!res.ok) {
        const err = new Error(
          res.status === 404
            ? 'File video hasil render tidak lagi ditemukan di server (404).'
            : `Server mengembalikan status ${res.status} saat mengunduh MP4.`,
        ) as Error & { status?: number };
        err.status = res.status;
        throw err;
      }
      const rawBlob = await res.blob();
      parts.push(rawBlob);
      onPct?.(100);
    }

    const mp4Blob = new Blob(parts, { type: 'video/mp4' });
    if (mp4Blob.size < 4096 || (expectedTotal > 0 && mp4Blob.size !== expectedTotal)) {
      throw new Error(
        `Ukuran unduhan MP4 tidak lengkap (${formatBytes(mp4Blob.size)} dari ${formatBytes(expectedTotal)}). Silakan coba unduh ulang.`,
      );
    }
    return mp4Blob;
  }

  const handleDownloadMp4 = async () => {
    if (!lastRender) return;
    setDownloading(true);
    setDownloadPercent(0);
    try {
      const expectedTotal =
        typeof lastRender.fileSizeBytes === 'number' && lastRender.fileSizeBytes > 0
          ? lastRender.fileSizeBytes
          : 0;

      let mp4Blob: Blob | null = null;
      if (cachedRenderRef.current?.filename === lastRender.filename) {
        mp4Blob = cachedRenderRef.current.blob;
        setDownloadPercent(100);
      } else if (prefetchPromiseRef.current?.filename === lastRender.filename) {
        mp4Blob = await prefetchPromiseRef.current.promise;
        if (mp4Blob) setDownloadPercent(100);
      }

      if (!mp4Blob) {
        try {
          mp4Blob = await downloadMp4BlobFromUrl(
            downloadEndpoint,
            expectedTotal,
            setDownloadPercent,
          );
        } catch (primaryErr) {
          const status = (primaryErr as { status?: number })?.status;
          if (status === 404 && lastRender.videoUrl) {
            try {
              mp4Blob = await downloadMp4BlobFromUrl(
                lastRender.videoUrl,
                expectedTotal,
                setDownloadPercent,
              );
            } catch {
              throw new Error(
                'File video di server sementara terhapus setelah server jeda/restart (404). Klik "Render Video MP4" lagi — file akan otomatis siap diunduh.',
              );
            }
          } else {
            throw primaryErr;
          }
        }
        cachedRenderRef.current = { filename: lastRender.filename, blob: mp4Blob };
      }

      const blobUrl = URL.createObjectURL(mp4Blob);
      const safeName = `AlurStudio_${lastRender.filename}`;
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = safeName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
      onNotify(
        `Mengunduh ${safeName} (${formatBytes(mp4Blob.size)}). Siap diputar di galeri HP & PC.`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengunduh file MP4.',
        'error',
      );
    } finally {
      setDownloading(false);
      setDownloadPercent(null);
    }
  };

  const handleSendVideoTelegram = async () => {
    if (!lastRender) return;
    setSendingVideo(true);
    setSendingVideoStage('Mengunggah MP4 ke Telegram...');
    setTelegramReceipt(null);
    try {
      const res = await sendVideoToTelegram(
        {
          filename: lastRender.filename,
          caption: telegramCaption,
          asDocument,
        },
        (stage) => setSendingVideoStage(stage),
      );
      if (!res.ok || typeof res.messageId !== 'number') {
        throw new Error(
          'Telegram tidak mengembalikan ID pesan yang valid. Pastikan TELEGRAM_CHAT_ID benar dan Anda sudah mengirim /start ke bot.',
        );
      }
      setTelegramReceipt({
        messageId: res.messageId,
        botUsername: res.botUsername,
        chatTitle: res.chatTitle,
        chatId: res.chatId,
        chatType: res.chatType,
        asDocument,
      });
      const destLabel = res.botUsername
        ? `via @${res.botUsername} ke ${res.chatTitle || res.chatId}`
        : `ke Chat ID ${res.chatId || ''}`;
      onNotify(
        `Video MP4 terkirim ${destLabel} (ID Pesan: ${res.messageId}).`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengirim video ke Telegram.',
        'error',
      );
    } finally {
      setSendingVideo(false);
      setSendingVideoStage(null);
    }
  };

  const handleSendStatusTelegram = async () => {
    setSendingStatus(true);
    setTelegramReceipt(null);
    try {
      const res = await sendStatusToTelegram({
        text: `Status Pipeline AlurStudio\nJudul: ${project.project_title}\nAdegan terpilih: ${resolvedSequence.length} adegan (~${formatDuration(estimatedSequenceSec)})\nStatus render: ${lastRender ? `Selesai (${lastRender.filename})` : 'Menunggu render'}`,
      });
      if (!res.ok || typeof res.messageId !== 'number') {
        throw new Error(
          'Telegram tidak mengembalikan ID pesan yang valid. Periksa TELEGRAM_CHAT_ID di menu Setting Env.',
        );
      }
      setTelegramReceipt({
        messageId: res.messageId,
        botUsername: res.botUsername,
        chatTitle: res.chatTitle,
        chatId: res.chatId,
        chatType: res.chatType,
      });
      const destLabel = res.botUsername
        ? `via @${res.botUsername} ke ${res.chatTitle || res.chatId}`
        : `ke Chat ID ${res.chatId || ''}`;
      onNotify(
        `Notifikasi status terkirim ${destLabel} (ID Pesan: ${res.messageId}).`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengirim status Telegram.',
        'error',
      );
    } finally {
      setSendingStatus(false);
    }
  };

  if (project.scenes.length === 0) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-lg mx-auto space-y-3">
        <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
          <Film className="w-5 h-5" />
        </div>
        <h2 className="text-base font-semibold text-slate-900">
          Belum ada adegan untuk dirender ke MP4
        </h2>
        <p className="text-xs text-slate-500 leading-relaxed">
          Mulai dari Langkah 01 untuk membuat cerita dari idemu, unggah panel gambar di Langkah 02, dan isi suara di Langkah 03 sebelum merakit video MP4.
        </p>
        {onGoToStep && (
          <div className="pt-2">
            <button
              type="button"
              onClick={() => onGoToStep('story')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
            >
              <span>← Buat Cerita di Langkah 01</span>
            </button>
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="space-y-8">
      {/* FFmpeg Render Config */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              05. Perakitan Video MP4 (GPU Cepat / FFmpeg 7) &amp; Pengiriman Telegram
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Rakit panel gambar + klip video + audio VO + subtitle + SFX menjadi file <span className="font-mono text-slate-700">.mp4</span> H.264 30fps. Mode Cepat memproses langsung di GPU perangkat Anda agar bebas gagal/timeout server.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={rendering || switchingVoLang}
              onClick={handleRender}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {rendering ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : renderEngine === 'fast_gpu' ? (
                <Zap className="w-4 h-4 text-amber-400" />
              ) : (
                <Film className="w-4 h-4 text-amber-400" />
              )}
              <span>
                {rendering
                  ? `Merakit MP4 (${renderProgress?.percent ?? 0}%)...`
                  : renderEngine === 'fast_gpu'
                    ? 'Render Cepat MP4 (GPU)'
                    : 'Render MP4 (Server)'}
              </span>
            </button>
            {onGoToStep && (
              <button
                type="button"
                onClick={() => onGoToStep('export')}
                className="px-3.5 py-2.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Lanjut ke 06. Ekspor &amp; App →
              </button>
            )}
          </div>
        </div>

        {renderError && !rendering && (
          <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-950 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-0.5 leading-relaxed">
                <div className="font-semibold">Gagal memulai/menyelesaikan render MP4</div>
                <div>{renderError}</div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {renderError.toLowerCase().includes('sesi login') && (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-red-700 hover:bg-red-800 text-white font-medium whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Muat Ulang Halaman</span>
                </button>
              )}
              {renderEngine === 'fast_gpu' && (
                <button
                  type="button"
                  onClick={handleRenderServerFallback}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 text-white font-medium whitespace-nowrap"
                >
                  <Film className="w-3.5 h-3.5 text-amber-400" />
                  <span>Render via Server FFmpeg</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleRender}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-red-300 hover:bg-red-100 text-red-900 font-medium whitespace-nowrap"
              >
                <span>Coba Render Lagi</span>
              </button>
            </div>
          </div>
        )}

        {serverStatus !== null && !serverStatus.ffmpegAvailable && !rendering && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2 min-w-0 flex-1">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="leading-relaxed space-y-0.5">
                <div>
                  Status FFmpeg server belum terkonfirmasi (mungkin server baru bangun dari jeda). Anda tetap bisa langsung klik <strong>Render Video MP4</strong> atau segarkan status.
                </div>
                {serverStatusError && (
                  <div className="text-[11px] text-amber-900/90">
                    Detail koneksi: {serverStatusError}
                  </div>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {serverStatusError?.toLowerCase().includes('sesi login') && (
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-amber-700 hover:bg-amber-800 text-white font-medium whitespace-nowrap"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Muat Ulang Halaman</span>
                </button>
              )}
              {onRefreshServerStatus && (
                <button
                  type="button"
                  disabled={checkingServer}
                  onClick={async () => {
                    setCheckingServer(true);
                    const res = await onRefreshServerStatus();
                    setCheckingServer(false);
                    if (res?.ffmpegAvailable) {
                      onNotify('Server FFmpeg siap digunakan untuk render MP4.', 'success');
                    } else {
                      onNotify('Status server belum terhubung — coba klik Muat Ulang Halaman atau Render Video MP4 langsung.', 'error');
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 font-medium whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${checkingServer ? 'animate-spin' : ''}`} />
                  <span>Cek Ulang Server</span>
                </button>
              )}
            </div>
          </div>
        )}

        {/* Real-time background render progress banner */}
        {rendering && renderProgress && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-4 space-y-2 text-xs text-amber-950">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 font-semibold min-w-0">
                <Loader2 className="w-4 h-4 text-amber-700 animate-spin shrink-0" />
                <span className="truncate">{renderProgress.stageLabel}</span>
              </div>
              <span className="font-mono font-semibold tabular-nums shrink-0">
                {renderProgress.percent}%
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-amber-200/70 overflow-hidden">
              <div
                className="h-full bg-slate-900 transition-all duration-300"
                style={{ width: `${Math.max(4, Math.min(100, renderProgress.percent))}%` }}
              />
            </div>
            <p className="text-[11px] text-amber-900/80">
              {renderEngine === 'fast_gpu'
                ? 'Sedang merender langsung menggunakan akselerasi GPU perangkat Anda (WebCodecs MP4) — jauh lebih cepat dan bebas batas RAM/timeout server.'
                : 'FFmpeg 7 sedang merakit video di server secara asinkron (aman terhadap timeout koneksi untuk video 20–30 adegan). Harap tunggu hingga selesai.'}
            </p>
          </div>
        )}

        {/* Pre-flight Audio & Panel Readiness Check (prevents accidental silent MP4 renders) */}
        <div
          className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-xs ${
            readiness.totalAudioReady === 0
              ? 'bg-red-50 border-red-200 text-red-900'
              : readiness.totalAudioReady < readiness.totalAudioNeeded ||
                  voiceMismatches.length > 0
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {readiness.totalAudioReady === readiness.totalAudioNeeded &&
            readiness.totalAudioNeeded > 0 &&
            voiceMismatches.length === 0 ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle
                className={`w-4 h-4 shrink-0 mt-0.5 ${
                  readiness.totalAudioReady === 0 ? 'text-red-600' : 'text-amber-700'
                }`}
              />
            )}
            <div className="space-y-1 leading-relaxed">
              <div className="font-semibold">
                {readiness.totalAudioReady === 0
                  ? `PERINGATAN: Audio VO masih 0 / ${readiness.totalAudioNeeded} baris — video akan BISU jika dirender sekarang!`
                  : readiness.totalAudioReady < readiness.totalAudioNeeded
                    ? `Audio VO baru siap ${readiness.totalAudioReady} / ${readiness.totalAudioNeeded} baris (${readiness.totalAudioNeeded - readiness.totalAudioReady} baris akan bisu).`
                    : voiceMismatches.length > 0
                      ? `Semua baris punya audio, namun ${voiceMismatches.length} baris belum cocok dengan Lock Voice karakternya saat ini.`
                      : `Semua aset siap: ${readiness.totalUploadedImages} gambar di ${readiness.imagesReady}/${readiness.totalScenes} scene & ${readiness.totalAudioReady}/${readiness.totalAudioNeeded} audio VO terdeteksi.`}
              </div>
              <div className="opacity-90">
                Panel gambar:{' '}
                <strong className="font-mono">
                  {readiness.imagesReady}/{readiness.totalScenes} scene
                  {readiness.totalUploadedImages > readiness.imagesReady
                    ? ` (${readiness.totalUploadedImages} gambar)`
                    : ''}
                </strong>{' '}
                · Audio VO:{' '}
                <strong className="font-mono">{readiness.totalAudioReady}/{readiness.totalAudioNeeded}</strong>
                {readiness.hasHook && !readiness.hookAudioReady
                  ? ' · Hook Pembuka belum punya audio'
                  : ''}
                {sfxScenesCount > 0 ? ` · SFX: ${sfxScenesCount} adegan` : ''}
              </div>
              {voiceMismatches.length > 0 && (
                <div className="text-[11px] font-medium text-amber-900">
                  Lock Voice belum sinkron pada:{' '}
                  {voiceMismatches
                    .slice(0, 4)
                    .map((m) => `${m.sceneId} (${m.speaker.toUpperCase()})`)
                    .join(', ')}
                  {voiceMismatches.length > 4
                    ? ` +${voiceMismatches.length - 4} lainnya`
                    : ''}
                  . Render ulang di Langkah 03 sebelum membuat MP4 agar suara karakter tidak tertukar.
                </div>
              )}
            </div>
          </div>

          {onGoToStep &&
            (readiness.totalAudioReady < readiness.totalAudioNeeded ||
              voiceMismatches.length > 0) && (
              <button
                type="button"
                onClick={() => onGoToStep('voices')}
                className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Buka Langkah 03: Render Suara VO →
              </button>
            )}
        </div>

        {/* Direct Render-Stage VO Language Switch & Natural Re-Dubbing */}
        {onChangeProject && project.scenes.length > 0 && (
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Globe className="w-4 h-4 text-slate-700 shrink-0" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    Ganti Bahasa VO &amp; Dubbing Ulang (Langsung di Render)
                  </h3>
                  <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                    Aktif: {activeLangMeta.label} ({activeLangMeta.shortCode})
                  </span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Adaptasikan seluruh naskah VO, hook, subtitle, dan CTA ke bahasa lain dengan kata kerja (verb) &amp; tata bahasa yang natural, lalu dubbing ulang otomatis tanpa mengubah gambar panel atau Visual DNA.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {SUPPORTED_LANGUAGES.map((lang) => {
                const isSelected = targetVoLang === lang.code;
                return (
                  <button
                    key={lang.code}
                    type="button"
                    disabled={switchingVoLang || rendering}
                    onClick={() => {
                      setTargetVoLang(lang.code);
                      setVoSwitchError(null);
                    }}
                    className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer disabled:opacity-50 ${
                      isSelected
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:border-slate-400'
                    }`}
                  >
                    {lang.label} ({lang.shortCode})
                  </button>
                );
              })}
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoRenderVoAfterSwitch}
                  disabled={switchingVoLang || rendering}
                  onChange={(e) => setAutoRenderVoAfterSwitch(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-slate-900"
                />
                <span>
                  Otomatis render ulang semua audio VO ke suara penutur asli setelah ganti bahasa
                </span>
              </label>

              <button
                type="button"
                disabled={switchingVoLang || rendering}
                onClick={handleSwitchVoLanguage}
                className="inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {switchingVoLang ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Languages className="w-3.5 h-3.5 text-amber-400" />
                )}
                <span>
                  {switchingVoLang
                    ? `${voSwitchProgress?.stageLabel || 'Memproses...'}`
                    : autoRenderVoAfterSwitch
                      ? `Ganti & Dubbing VO ke ${getLanguageMeta(targetVoLang).label}`
                      : `Adaptasikan Naskah VO ke ${getLanguageMeta(targetVoLang).label}`}
                </span>
              </button>
            </div>

            {switchingVoLang && voSwitchProgress && (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center justify-between text-[11px] text-slate-700">
                  <span className="truncate font-medium">
                    {voSwitchProgress.stageLabel}
                  </span>
                  <span className="font-mono font-semibold tabular-nums shrink-0">
                    {voSwitchProgress.percent}%
                  </span>
                </div>
                <progress
                  value={voSwitchProgress.percent}
                  max={100}
                  className="w-full h-2 rounded-full overflow-hidden accent-slate-900"
                />
              </div>
            )}

            {voSwitchError && !switchingVoLang && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                <span>{voSwitchError}</span>
              </div>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Branch Path Selection */}
          <div className="lg:col-span-7 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Pilihan Jalur Cabang yang Dirender
            </h3>
            {choiceScenes.length === 0 ? (
              <p className="text-sm text-slate-500">
                Proyek ini berjalan lurus pada jalur utama ({resolvedSequence.length} adegan).
              </p>
            ) : (
              <div className="space-y-3">
                {choiceScenes.map((sc) => (
                  <div
                    key={sc.scene_id}
                    className="p-4 rounded-lg bg-slate-50 border border-slate-200 space-y-2.5"
                  >
                    <div className="text-xs font-medium text-slate-700">
                      Titik cabang pada <span className="font-mono">{sc.scene_id}</span>:{' '}
                      {sc.interactive_choice.prompt_question}
                    </div>
                    <div className="space-y-2">
                      {sc.interactive_choice.options.map((opt) => (
                        <label
                          key={opt.option_id}
                          className="flex items-start gap-2.5 text-sm text-slate-800 cursor-pointer"
                        >
                          <input
                            type="radio"
                            name={`branch_${sc.scene_id}`}
                            checked={choiceMap[sc.scene_id] === opt.option_id}
                            onChange={() =>
                              setChoiceMap((prev) => ({
                                ...prev,
                                [sc.scene_id]: opt.option_id,
                              }))
                            }
                            className="mt-1 text-slate-900 focus:ring-slate-900"
                          />
                          <span>
                            <span className="font-medium">{opt.label}</span>
                            <span className="block text-xs font-mono text-slate-500">
                              Sisipkan {opt.detour_scene_id} → kembali ke {opt.merges_back_to}
                            </span>
                          </span>
                        </label>
                      ))}
                      <label className="flex items-center gap-2.5 text-sm text-slate-600 cursor-pointer">
                        <input
                          type="radio"
                          name={`branch_${sc.scene_id}`}
                          checked={!choiceMap[sc.scene_id]}
                          onChange={() =>
                            setChoiceMap((prev) => ({
                              ...prev,
                              [sc.scene_id]: '',
                            }))
                          }
                          className="text-slate-900 focus:ring-slate-900"
                        />
                        <span>Lewati cabang (hanya jalur utama)</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="pt-2 space-y-1.5 text-xs text-slate-600">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>
                  Total panel final:{' '}
                  <strong className="font-semibold text-slate-900">
                    {resolvedSequence.length} adegan{readiness.hasHook ? ' + Hook Pembuka' : ' (Tanpa Hook)'}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <span
                  className={
                    estimatedSequenceSec >= 180
                      ? 'font-semibold text-emerald-700'
                      : 'font-medium text-slate-800'
                  }
                >
                  Estimasi durasi: ~{formatDuration(estimatedSequenceSec)}
                </span>
              </div>
              <div className="font-mono text-[11px] text-slate-500 leading-relaxed break-words">
                {readiness.hasHook ? 'hook_tts → ' : ''}
                {resolvedSequence.map((s) => s.scene_id).join(' → ')}
              </div>
            </div>
          </div>

          {/* Overlay toggles & Video Format */}
          <div className="lg:col-span-5 lg:border-l lg:border-slate-100 lg:pl-6 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Format &amp; Elemen Output ({project.aspect_ratio === '9:16' ? '720×1280 Vertikal' : '1280×720 Horizontal'} H.264 30fps)
            </h3>
            {onChangeProject && (
              <div
                role="group"
                aria-label="Format Rasio Video Render"
                className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-slate-200 bg-slate-100"
              >
                {(
                  [
                    ['16:9', '16:9 Horizontal (1280×720)'],
                    ['9:16', '9:16 Vertikal (720×1280)'],
                  ] as Array<[VideoAspectRatio, string]>
                ).map(([ratio, label]) => {
                  const active = (project.aspect_ratio || '16:9') === ratio;
                  return (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => {
                        onChangeProject({
                          ...project,
                          aspect_ratio: ratio,
                        });
                        setYtPostType(ratio === '9:16' ? 'shorts' : 'video');
                      }}
                      className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-slate-900 text-white shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Mesin Render Video
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  {gpuCap === null
                    ? 'Memeriksa GPU...'
                    : gpuCap.supported
                      ? 'GPU siap'
                      : 'Server FFmpeg'}
                </span>
              </div>
              <div
                role="group"
                aria-label="Pilihan Mesin Render Video"
                className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-slate-200 bg-slate-100"
              >
                <button
                  type="button"
                  disabled={gpuCap !== null && !gpuCap.supported}
                  onClick={() => setRenderEngine('fast_gpu')}
                  className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap disabled:opacity-45 ${
                    renderEngine === 'fast_gpu'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Zap className="w-3.5 h-3.5 text-amber-400" />
                  <span>Cepat (GPU Device)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRenderEngine('server_ffmpeg')}
                  className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    renderEngine === 'server_ffmpeg'
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Film className="w-3.5 h-3.5" />
                  <span>Server (FFmpeg 7)</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                {gpuCap && !gpuCap.supported
                  ? gpuCap.reason
                  : renderEngine === 'fast_gpu'
                    ? 'Direkomendasikan: 5–15× lebih cepat menggunakan hardware browser (H.264 + AAC mp4-muxer), bebas gagal akibat RAM/timeout server.'
                    : 'Fallback stabil memakai FFmpeg 7.0.2 bawaan di server dengan batas thread aman & transisi ASS/xfade penuh.'}
              </p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Segmen Hook Pembuka
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  {project.hook_tts.text.trim()
                    ? includeHook
                      ? project.hook_tts.audio_url
                        ? 'Aktif · Audio siap'
                        : 'Aktif · Belum ada audio'
                      : 'Dilewati'
                    : 'Hook kosong'}
                </span>
              </div>
              <div
                role="group"
                aria-label="Opsi Sertakan Hook saat Render"
                className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-slate-200 bg-slate-100"
              >
                <button
                  type="button"
                  onClick={() => setIncludeHook(true)}
                  className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    includeHook
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sertakan Hook
                </button>
                <button
                  type="button"
                  onClick={() => setIncludeHook(false)}
                  className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    !includeHook
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tanpa Hook
                </button>
              </div>
              {project.hook_tts.text.trim() && (
                <p className="text-[11px] text-slate-500 line-clamp-2 leading-snug">
                  {includeHook
                    ? `Hook aktif: "${project.hook_tts.text.trim()}"`
                    : 'Hook dilewati — video langsung dimulai dari adegan pertama.'}
                </p>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">CTA Penutup</span>
                <span className="text-[11px] font-mono text-slate-500">
                  {showCta ? 'Tampil' : 'Disembunyikan'}
                </span>
              </div>
              <div
                role="group"
                aria-label="Tampilkan CTA penutup"
                className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-slate-200 bg-slate-100"
              >
                <button
                  type="button"
                  onClick={() => setShowCta(true)}
                  className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    showCta ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tampilkan CTA
                </button>
                <button
                  type="button"
                  onClick={() => setShowCta(false)}
                  className={`px-2 py-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    !showCta ? 'bg-slate-900 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sembunyikan
                </button>
              </div>
              <p className="text-[11px] text-slate-500 line-clamp-2 leading-snug">
                {findCtaLine(project, resolvedSequence.map((s) => s.scene_id))
                  ? showCta
                    ? `CTA ikut di video: "${findCtaLine(project, resolvedSequence.map((s) => s.scene_id))}"`
                    : 'CTA disembunyikan dari suara dan teks video.'
                  : 'Tidak ada CTA di adegan terakhir.'}
              </p>
            </div>

            <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={showSubtitles}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setShowSubtitles(checked);
                  if (onChangeProject && project.subtitle_style) {
                    onChangeProject({
                      ...project,
                      subtitle_style: {
                        ...project.subtitle_style,
                        enabled: checked,
                      },
                    });
                  }
                }}
                className="h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <span>Tampilkan subtitle narasi di video</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={showBadge}
                onChange={(e) => setShowBadge(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <span>Tampilkan badge konteks pojok kiri atas</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={showWatermark}
                onChange={(e) => setShowWatermark(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <span>Tampilkan watermark channel pojok kanan atas</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSfx}
                onChange={(e) => setIncludeSfx(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-slate-900"
              />
              <span>
                Sertakan efek suara (SFX asli · auto-ducking di bawah VO · {sfxScenesCount} adegan)
              </span>
            </label>

            <p className="text-xs text-slate-500 pt-2 leading-relaxed">
              Efek zoom &amp; pan diproses dengan interpolasi subpiksel halus (30fps) agar pergerakan mulus tanpa getaran, serta audio AAC 44.1kHz + SFX + <span className="font-mono">faststart</span> agar MP4 langsung bisa dibuka di pemutar HP, Reels, Shorts, maupun PC.
            </p>
          </div>
        </div>

        {/* Studio Efek Otomatis (Sutradara AI), Musik Latar (FlowMusic/Upload), & Tampilan Subtitle */}
        {onChangeProject && (
          <VideoStudioPanels
            project={project}
            resolvedSequence={resolvedSequence}
            showSubtitles={showSubtitles}
            onChangeShowSubtitles={setShowSubtitles}
            onChangeProject={onChangeProject}
            onPreview15s={handlePreview15s}
            rendering={rendering}
            onNotify={onNotify}
          />
        )}
      </section>

      {/* Rendered MP4 Preview & Download */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Hasil Render Video (.mp4)
            </h3>
            {lastRender ? (
              <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                {lastRender.filename} · {formatDuration(lastRender.durationSec)} ·{' '}
                {formatBytes(lastRender.fileSizeBytes)} · {lastRender.scenesRendered} segmen
                {typeof lastRender.audioLinesUsed === 'number' &&
                  ` · Audio VO: ${lastRender.audioLinesUsed}/${lastRender.totalLinesRendered ?? lastRender.audioLinesUsed}`}
                {typeof lastRender.sfxUsedCount === 'number' &&
                  lastRender.sfxUsedCount > 0 &&
                  ` · SFX: ${lastRender.sfxUsedCount} efek`}
              </p>
            ) : (
              <p className="text-xs text-slate-500 mt-0.5">
                Belum ada file video yang dirender pada sesi ini.
              </p>
            )}
          </div>

          {lastRender && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={downloading}
                onClick={handleDownloadMp4}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {downloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                <span>
                  {downloading
                    ? downloadPercent !== null
                      ? `Menyiapkan MP4 (${downloadPercent}%)...`
                      : 'Menyiapkan MP4...'
                    : 'Unduh MP4'}
                </span>
              </button>
              <a
                href={downloadEndpoint}
                download={`AlurStudio_${lastRender.filename}`}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
              >
                <span>Link Langsung</span>
              </a>
            </div>
          )}
        </div>

        {lastRender ? (
          <div className="space-y-3">
            <video
              key={lastRender.videoUrl}
              src={lastRender.videoUrl}
              controls
              playsInline
              preload="metadata"
              onLoadedMetadata={() => setVideoPreviewError(null)}
              onError={() =>
                setVideoPreviewError(
                  'Pratinjau video gagal dimuat di pemutar browser (kemungkinan file sudah dibersihkan setelah restart server atau terpotong proxy). Gunakan Unduh MP4 atau klik Render Video MP4 ulang.',
                )
              }
              className={`rounded-lg bg-black border border-slate-200 ${
                (lastRender.aspectRatio || project.aspect_ratio) === '9:16'
                  ? 'aspect-[9/16] w-full max-w-[340px] mx-auto block'
                  : 'w-full aspect-video'
              }`}
            />
            {videoPreviewError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                {videoPreviewError}
              </div>
            )}
            {typeof lastRender.silentLinesCount === 'number' &&
              lastRender.silentLinesCount > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {lastRender.audioLinesUsed === 0
                      ? 'Video ini tidak memiliki suara (0 baris VO aktif). Render suara terlebih dahulu di Langkah 03 lalu klik Render Video MP4 lagi.'
                      : `${lastRender.silentLinesCount} baris pada video ini belum memiliki file suara VO (hening).`}
                  </span>
                  {onGoToStep && (
                    <button
                      type="button"
                      onClick={() => onGoToStep('voices')}
                      className="font-semibold underline text-amber-900 hover:text-slate-900"
                    >
                      Buka Langkah 03 →
                    </button>
                  )}
                </div>
              )}
          </div>
        ) : (
          <div
            className={`rounded-lg border border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center text-center p-6 space-y-3 ${
              project.aspect_ratio === '9:16'
                ? 'aspect-[9/16] w-full max-w-[340px] mx-auto'
                : 'aspect-video w-full'
            }`}
          >
            <Film className="w-8 h-8 text-slate-400" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-700">
                Siap merakit video storytelling{' '}
                {project.aspect_ratio === '9:16' ? '9:16 (720×1280)' : '16:9 (1280×720)'} 30fps
              </p>
              <p className="text-xs text-slate-500 max-w-md">
                Klik tombol &ldquo;Render Video MP4&rdquo; di atas untuk memproses semua gambar, efek pan/zoom halus, subtitle, badge, SFX, dan audio menjadi satu file MP4.
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Standalone Social Captions, CTA & Hashtags Generator (Synced to Active Video Language) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Hash className="w-4 h-4 text-amber-600" />
              <span>Caption, CTA &amp; Hashtag Publikasi ({activeLangMeta.label})</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Mengikuti bahasa video aktif (<span className="font-semibold text-slate-800">{activeLangMeta.label}</span>) untuk Telegram, Instagram/Facebook, &amp; YouTube.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={generatingCaptions}
              onClick={() => void handleGenerateAiCaptions()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {generatingCaptions ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              )}
              <span>
                {generatingCaptions
                  ? `Menulis caption ${activeLangMeta.shortCode}...`
                  : `Buat Ulang Caption & Hashtag AI (${activeLangMeta.shortCode})`}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMetaCaption((prev) => applyCtaAndHashtagsToText(prev));
                setYtDescription((prev) => applyCtaAndHashtagsToText(prev));
                setTelegramCaption((prev) => applyCtaAndHashtagsToText(prev));
                onNotify('CTA alur & 3 hashtag dipasang ke Telegram, Meta & YouTube.', 'success');
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-colors whitespace-nowrap"
            >
              <span>Pasang CTA &amp; 3 Hashtag ke Semua</span>
            </button>
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
          <div className="rounded-md border border-slate-200 bg-white px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="min-w-0 space-y-0.5">
              <div className="text-[11px] font-semibold text-slate-900 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>
                  CTA Penutup Alur ({activeLangMeta.shortCode} ·{' '}
                  {project.delivery_style === 'education'
                    ? 'Pendidikan Sopan'
                    : project.active_series &&
                        project.active_series.current_episode <
                          project.active_series.total_episodes
                      ? 'Sekuel · Ramein Dulu Baru Lanjut'
                      : 'Non-Sekuel · Interaksi Santai'}
                  )
                </span>
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">{storyCta}</p>
            </div>
            <button
              type="button"
              onClick={() =>
                void handleCopyShareField('cta', storyCta, 'CTA Penutup')
              }
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap shrink-0 self-start sm:self-center"
            >
              {copiedField === 'cta' ? (
                <Check className="w-3 h-3 text-emerald-600" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copiedField === 'cta' ? 'Tersalin' : 'Salin CTA'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-800">
                <Hash className="w-3.5 h-3.5 text-amber-600" />
                <span>3 Hashtag Alur &amp; Kebiasaan:</span>
              </span>
              {storyHashtags.map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 rounded-md bg-white border border-slate-200 font-mono text-[11px] text-slate-800"
                >
                  {tag}
                </span>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                void handleCopyShareField(
                  'hashtags',
                  hashtagSuffix,
                  '3 Hashtag',
                )
              }
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap"
            >
              {copiedField === 'hashtags' ? (
                <Check className="w-3 h-3 text-emerald-600" />
              ) : (
                <Copy className="w-3 h-3" />
              )}
              <span>{copiedField === 'hashtags' ? 'Tersalin' : 'Salin 3 Hashtag'}</span>
            </button>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2">
            <label
              htmlFor="routine-hashtags-input"
              className="text-[11px] text-slate-600 whitespace-nowrap"
            >
              Hashtag rutin yang biasa dipakai (opsional):
            </label>
            <input
              id="routine-hashtags-input"
              type="text"
              value={customRoutineHashtags}
              onChange={(e) => handleUpdateRoutineHashtags(e.target.value)}
              placeholder="cth: #yunicho #CeritaPendek (disimpan otomatis)"
              className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-mono text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>
        </div>
      </section>

      {/* Telegram Bot API Delivery */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Pengiriman ke Telegram Bot API
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Menggunakan <span className="font-mono text-slate-700">TELEGRAM_BOT_TOKEN</span> dan{' '}
              <span className="font-mono text-slate-700">TELEGRAM_CHAT_ID</span> di server Secrets.
            </p>
          </div>
          <button
            type="button"
            disabled={checkingTg || !serverStatus?.telegramConfigured}
            onClick={() => handleVerifyTelegram(false)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            {checkingTg ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>Cek Bot & Tujuan Chat</span>
          </button>
        </div>

        {/* Live Telegram Bot & Chat Diagnostic Card */}
        {tgInfo && (
          <div
            className={`rounded-lg border p-3.5 text-xs space-y-1.5 ${
              tgInfo.ok
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950'
                : 'bg-amber-50 border-amber-200 text-amber-950'
            }`}
          >
            <div className="flex items-start gap-2">
              {tgInfo.ok ? (
                <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              )}
              <div className="space-y-1 flex-1 min-w-0">
                <div className="font-semibold">
                  {tgInfo.ok
                    ? `Bot Aktif: @${tgInfo.botUsername || 'unknown'} (${tgInfo.botName || ''})`
                    : tgInfo.botUsername
                      ? `Bot @${tgInfo.botUsername} aktif, tetapi Chat tujuan belum dapat dijangkau`
                      : 'Konfigurasi Bot Telegram bermasalah'}
                </div>
                {tgInfo.chatId && (
                  <div className="font-mono text-[11px] break-all">
                    Tujuan: {tgInfo.chatTitle || '(belum ditemukan)'} · ID: {tgInfo.chatId}
                    {tgInfo.chatType ? ` (${tgInfo.chatType})` : ''}
                  </div>
                )}
                {tgInfo.ok ? (
                  <p className="leading-relaxed opacity-90">
                    Jika pesan terlihat &ldquo;Terkirim&rdquo; tapi belum muncul di Telegram, pastikan Anda membuka chat dengan bot{' '}
                    <strong className="font-semibold">@{tgInfo.botUsername}</strong> pada akun/grup{' '}
                    <strong className="font-semibold">{tgInfo.chatTitle || tgInfo.chatId}</strong> (dan cek apakah ada notifikasi yang ter-mute/diarsipkan).
                  </p>
                ) : (
                  <p className="leading-relaxed">
                    {tgInfo.error}
                    {tgInfo.botUsername && (
                      <>
                        {' '}
                        Buka Telegram → cari <strong>@{tgInfo.botUsername}</strong> → tekan <strong>Start (/start)</strong>, lalu pastikan <span className="font-mono">TELEGRAM_CHAT_ID</span> di Secrets sesuai dengan Chat ID Anda (cek lewat <span className="font-mono">@userinfobot</span>).
                      </>
                    )}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <label
              htmlFor="tg-caption"
              className="block text-xs font-medium text-slate-600"
            >
              Caption Pengiriman Video Telegram
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTelegramCaption((prev) => applyCtaAndHashtagsToText(prev))}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                <Hash className="w-3 h-3 text-amber-600" />
                <span>+ CTA &amp; Hashtag</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleCopyShareField(
                    'tg_caption',
                    telegramCaption,
                    'Caption Telegram',
                  )
                }
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                {copiedField === 'tg_caption' ? (
                  <Check className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedField === 'tg_caption' ? 'Tersalin' : 'Salin Caption'}</span>
              </button>
            </div>
          </div>
          <textarea
            id="tg-caption"
            rows={3}
            value={telegramCaption}
            onChange={(e) => setTelegramCaption(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:border-slate-900"
          />
        </div>

        <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
          <input
            type="checkbox"
            checked={asDocument}
            onChange={(e) => setAsDocument(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900"
          />
          <span>
            <strong className="font-medium text-slate-900">
              Kirim sebagai File Dokumen (sendDocument)
            </strong>{' '}
            — tanpa kompresi ulang Telegram dan lebih cocok jika file video ingin diunduh ulang utuh dari chat.
          </span>
        </label>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!lastRender || sendingVideo}
            onClick={handleSendVideoTelegram}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
          >
            {sendingVideo ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>
              {sendingVideo
                ? sendingVideoStage || 'Mengunggah ke Telegram...'
                : asDocument
                  ? 'Kirim File MP4 (Dokumen) ke Telegram'
                  : 'Kirim Video MP4 ke Telegram'}
            </span>
          </button>

          <button
            type="button"
            disabled={sendingStatus}
            onClick={handleSendStatusTelegram}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
          >
            {sendingStatus ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <MessageSquare className="w-3.5 h-3.5" />
            )}
            <span>Tes Kirim Pesan Teks Saja</span>
          </button>
        </div>

        {telegramReceipt && (
          <div className="flex items-start gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div className="leading-relaxed">
              Terkirim{' '}
              {telegramReceipt.botUsername ? (
                <>
                  melalui bot <strong>@{telegramReceipt.botUsername}</strong>
                </>
              ) : null}{' '}
              ke <strong>{telegramReceipt.chatTitle || telegramReceipt.chatId || 'Chat tujuan'}</strong>{' '}
              {telegramReceipt.chatId ? (
                <span className="font-mono text-[11px]">(ID: {telegramReceipt.chatId})</span>
              ) : null}{' '}
              · ID Pesan: <span className="font-mono">{telegramReceipt.messageId ?? '-'}</span>
            </div>
          </div>
        )}
      </section>

      {/* Meta Graph API Delivery (Instagram & Facebook: Postingan / Reel / Story) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Share2 className="w-4 h-4 text-amber-600" />
              <span>Bagikan ke Meta API (Instagram &amp; Facebook)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Publikasikan langsung MP4 ke Postingan Feed, Reels, atau Story menggunakan Access Token &amp; ID akun Meta milikmu (disimpan sementara di memori sesi, bukan di browser).
            </p>
          </div>
          <button
            type="button"
            disabled={metaVerifying}
            onClick={handleVerifyMeta}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
          >
            {metaVerifying ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            <span>Cek Koneksi Meta</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* Platform Switcher */}
          <div>
            <span className="block text-xs font-medium text-slate-600 mb-1.5">
              Platform Tujuan
            </span>
            <div
              role="group"
              aria-label="Platform Tujuan Meta"
              className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-slate-200 bg-slate-100"
            >
              {(
                [
                  ['instagram', 'Instagram'],
                  ['facebook', 'Facebook Page'],
                ] as const
              ).map(([plat, label]) => (
                <button
                  key={plat}
                  type="button"
                  onClick={() => {
                    setMetaPlatform(plat);
                    setMetaVerifyInfo(null);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    metaPlatform === plat
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Format Jenis Konten */}
          <div>
            <span className="block text-xs font-medium text-slate-600 mb-1.5">
              Jenis Publikasi
            </span>
            <div
              role="group"
              aria-label="Jenis Publikasi Meta"
              className="grid grid-cols-3 gap-1 p-1 rounded-lg border border-slate-200 bg-slate-100"
            >
              {(
                [
                  ['post', 'Postingan'],
                  ['reel', 'Reels'],
                  ['story', 'Story'],
                ] as const
              ).map(([ptype, label]) => (
                <button
                  key={ptype}
                  type="button"
                  onClick={() => setMetaPostType(ptype)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    metaPostType === ptype
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {metaPostType !== 'post' && project.aspect_ratio !== '9:16' && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
            Tips: {metaPostType === 'reel' ? 'Reels' : 'Story'} tampil paling optimal jika video dirender dalam format <strong>9:16 Vertikal</strong> (720×1280).
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="meta-account-id"
              className="block text-xs font-medium text-slate-600 mb-1.5"
            >
              {metaPlatform === 'instagram'
                ? 'Instagram Business/Creator User ID'
                : 'Facebook Page ID'}
            </label>
            <input
              id="meta-account-id"
              type="text"
              value={metaAccountId}
              onChange={(e) => setMetaAccountId(e.target.value)}
              placeholder={
                serverStatus?.metaConfigured
                  ? 'Kosongkan untuk pakai ID default server'
                  : metaPlatform === 'instagram'
                    ? 'cth: 17841400000000000'
                    : 'cth: 102030405060708'
              }
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>
          <div>
            <label
              htmlFor="meta-access-token"
              className="block text-xs font-medium text-slate-600 mb-1.5"
            >
              Meta Graph Access Token
            </label>
            <input
              id="meta-access-token"
              type="password"
              autoComplete="off"
              value={metaAccessToken}
              onChange={(e) => setMetaAccessToken(e.target.value)}
              placeholder={
                serverStatus?.metaConfigured
                  ? 'Kosongkan untuk pakai META_ACCESS_TOKEN server'
                  : 'Tempel Access Token Meta (EAAG...)'
              }
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>
        </div>

        <div>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
            <label
              htmlFor="meta-caption"
              className="block text-xs font-medium text-slate-600"
            >
              Caption {metaPostType === 'story' ? '(opsional, Story tidak menampilkan caption)' : ''}
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMetaCaption((prev) => applyCtaAndHashtagsToText(prev))}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                <Hash className="w-3 h-3 text-amber-600" />
                <span>+ CTA &amp; Hashtag</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleCopyShareField(
                    'meta_caption',
                    metaCaption,
                    'Caption Meta',
                  )
                }
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                {copiedField === 'meta_caption' ? (
                  <Check className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedField === 'meta_caption' ? 'Tersalin' : 'Salin Caption'}</span>
              </button>
            </div>
          </div>
          <textarea
            id="meta-caption"
            rows={3}
            value={metaCaption}
            onChange={(e) => setMetaCaption(e.target.value)}
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:border-slate-900"
          />
        </div>

        {metaVerifyInfo && (
          <div className="flex items-start gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              Terhubung ke{' '}
              <strong>
                {metaVerifyInfo.username
                  ? `@${metaVerifyInfo.username}`
                  : metaVerifyInfo.name || metaVerifyInfo.accountId}
              </strong>{' '}
              <span className="font-mono text-[11px]">(ID: {metaVerifyInfo.accountId})</span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!lastRender || metaPublishing}
            onClick={handlePublishMeta}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
          >
            {metaPublishing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Share2 className="w-3.5 h-3.5 text-amber-400" />
            )}
            <span>
              {metaPublishing
                ? 'Mengunggah ke Meta API...'
                : `Publikasikan ${
                    metaPostType === 'post'
                      ? 'Postingan'
                      : metaPostType === 'reel'
                        ? 'Reels'
                        : 'Story'
                  } ke ${metaPlatform === 'instagram' ? 'Instagram' : 'Facebook'}`}
            </span>
          </button>
          {!lastRender && (
            <span className="text-xs text-slate-500">
              Render video MP4 terlebih dahulu untuk mengaktifkan publikasi.
            </span>
          )}
        </div>

        {metaReceipt && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <strong>{metaReceipt.message || 'Berhasil dipublikasikan ke Meta.'}</strong>{' '}
                <span className="font-mono text-[11px]">(ID: {metaReceipt.id})</span>
              </div>
            </div>
            {metaReceipt.permalink && (
              <a
                href={metaReceipt.permalink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-emerald-900 underline hover:text-slate-900"
              >
                <span>Buka Postingan</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        )}
      </section>

      {/* YouTube Data API Delivery (Shorts & Video) */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div>
            <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Youtube className="w-4 h-4 text-red-600" />
              <span>Upload ke YouTube (Shorts / Video)</span>
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Hubungkan akun Google melalui OAuth popup atau masukkan Access Token OAuth YouTube sementara untuk langsung mengunggah video ke channel Anda.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {serverStatus?.youtubeOAuthConfigured && (
              <button
                type="button"
                disabled={ytConnecting}
                onClick={handleConnectYoutubeOAuth}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
              >
                {ytConnecting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <KeyRound className="w-3.5 h-3.5" />
                )}
                <span>
                  {ytSessionKey ? 'Hubungkan Ulang Google OAuth' : 'Hubungkan Google OAuth'}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={ytVerifying}
              onClick={() => void handleVerifyYoutube()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap"
            >
              {ytVerifying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>Cek Channel YouTube</span>
            </button>
          </div>
        </div>

        {ytAuthPopupBlockedUrl && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2">
            <span>Popup diblokir oleh browser. Klik tautan berikut untuk otorisasi Google YouTube:</span>
            <a
              href={ytAuthPopupBlockedUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold underline text-slate-900"
            >
              <span>Buka Login Google OAuth</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {/* Format Upload YouTube */}
          <div>
            <span className="block text-xs font-medium text-slate-600 mb-1.5">
              Format Upload
            </span>
            <div
              role="group"
              aria-label="Format Upload YouTube"
              className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-slate-200 bg-slate-100"
            >
              {(
                [
                  ['video', 'Video 16:9'],
                  ['shorts', 'Shorts 9:16'],
                ] as const
              ).map(([ptype, label]) => (
                <button
                  key={ptype}
                  type="button"
                  onClick={() => setYtPostType(ptype)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    ytPostType === ptype
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="yt-privacy"
              className="block text-xs font-medium text-slate-600 mb-1.5"
            >
              Visibilitas Video
            </label>
            <select
              id="yt-privacy"
              value={ytPrivacy}
              onChange={(e) =>
                setYtPrivacy(e.target.value as 'private' | 'unlisted' | 'public')
              }
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-900"
            >
              <option value="unlisted">Tidak Publik (Unlisted)</option>
              <option value="private">Pribadi (Private)</option>
              <option value="public">Publik (Public)</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="yt-manual-token"
              className="block text-xs font-medium text-slate-600 mb-1.5"
            >
              Token OAuth Manual (Opsional)
            </label>
            <input
              id="yt-manual-token"
              type="password"
              autoComplete="off"
              value={ytManualToken}
              onChange={(e) => setYtManualToken(e.target.value)}
              placeholder={
                ytSessionKey
                  ? 'Sudah terhubung via OAuth'
                  : serverStatus?.youtubeTokenConfigured
                    ? 'Kosongkan untuk pakai token server'
                    : 'ya29.... (jika tanpa tombol OAuth)'
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>
        </div>

        {ytPostType === 'shorts' && (lastRender?.aspectRatio || project.aspect_ratio) !== '9:16' && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs text-amber-950">
            Catatan: Anda memilih <strong>YouTube Shorts</strong>. Agar otomatis terbaca sebagai Shorts oleh YouTube, pastikan video dirender dengan rasio <strong>9:16 Vertikal</strong> (tag <span className="font-mono">#Shorts</span> ditambahkan otomatis).
          </div>
        )}

        <div className="grid grid-cols-1 gap-3">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="yt-title"
                className="block text-xs font-medium text-slate-600"
              >
                Judul Video YouTube
              </label>
              <button
                type="button"
                onClick={() =>
                  void handleCopyShareField(
                    'yt_title',
                    ytTitle,
                    'Judul Video YouTube',
                  )
                }
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
              >
                {copiedField === 'yt_title' ? (
                  <Check className="w-3 h-3 text-emerald-600" />
                ) : (
                  <Copy className="w-3 h-3" />
                )}
                <span>{copiedField === 'yt_title' ? 'Tersalin' : 'Salin Judul'}</span>
              </button>
            </div>
            <input
              id="yt-title"
              type="text"
              maxLength={95}
              value={ytTitle}
              onChange={(e) => setYtTitle(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
              <label
                htmlFor="yt-description"
                className="block text-xs font-medium text-slate-600"
              >
                Deskripsi Video
              </label>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setYtDescription((prev) => applyCtaAndHashtagsToText(prev))}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                >
                  <Hash className="w-3 h-3 text-amber-600" />
                  <span>+ CTA &amp; Hashtag</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyShareField(
                      'yt_description',
                      ytDescription,
                      'Deskripsi Video YouTube',
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                >
                  {copiedField === 'yt_description' ? (
                    <Check className="w-3 h-3 text-emerald-600" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>
                    {copiedField === 'yt_description' ? 'Tersalin' : 'Salin Deskripsi'}
                  </span>
                </button>
              </div>
            </div>
            <textarea
              id="yt-description"
              rows={3}
              value={ytDescription}
              onChange={(e) => setYtDescription(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:border-slate-900"
            />
          </div>
        </div>

        {ytVerifyInfo && (
          <div className="flex items-start gap-2 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
            <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <div>
              Channel terhubung: <strong>{ytVerifyInfo.title}</strong>{' '}
              {ytVerifyInfo.customUrl ? (
                <span className="font-mono text-[11px]">({ytVerifyInfo.customUrl})</span>
              ) : null}{' '}
              <span className="font-mono text-[11px]">· ID: {ytVerifyInfo.channelId}</span>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={!lastRender || ytPublishing}
            onClick={handlePublishYoutube}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-red-600 hover:bg-red-700 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
          >
            {ytPublishing ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Youtube className="w-3.5 h-3.5" />
            )}
            <span>
              {ytPublishing
                ? 'Mengunggah ke YouTube...'
                : ytPostType === 'shorts'
                  ? 'Upload sebagai YouTube Shorts'
                  : 'Upload sebagai Video YouTube'}
            </span>
          </button>
          {!lastRender && (
            <span className="text-xs text-slate-500">
              Render video MP4 terlebih dahulu untuk mengaktifkan upload YouTube.
            </span>
          )}
        </div>

        {ytReceipt && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-emerald-50 border border-emerald-200 px-3.5 py-2.5 text-xs text-emerald-900">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                Video berhasil diunggah ke YouTube ({ytReceipt.postType === 'shorts' ? 'Shorts' : 'Video'}) · ID:{' '}
                <span className="font-mono">{ytReceipt.videoId}</span>
              </div>
            </div>
            <div className="flex items-center gap-3">
              <a
                href={ytReceipt.watchUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-emerald-900 underline hover:text-slate-900"
              >
                <span>Tonton Video</span>
                <ExternalLink className="w-3 h-3" />
              </a>
              <a
                href={ytReceipt.studioUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-emerald-900 underline hover:text-slate-900"
              >
                <span>YouTube Studio</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

