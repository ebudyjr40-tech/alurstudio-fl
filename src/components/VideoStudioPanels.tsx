import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Copy,
  ExternalLink,
  Loader2,
  Music,
  Play,
  Sparkles,
  Square,
  Trash2,
  Type,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import type {
  DirectorEffectVolume,
  DirectorIntensity,
  DirectorThemeId,
  StoryProject,
  StoryScene,
  VideoBgmConfig,
  VideoDirectorSettings,
  VideoSubtitleStyle,
} from '../types/project';
import {
  DEFAULT_VIDEO_BGM_CONFIG,
  DEFAULT_VIDEO_DIRECTOR_SETTINGS,
  DEFAULT_VIDEO_SUBTITLE_STYLE,
  DIRECTOR_THEME_OPTIONS,
  DIRECTOR_THEMES,
  DIRECTOR_TRANSITION_LABELS,
  MICRO_SFX_LABELS,
  SUBTITLE_FONT_PRESETS,
  getSubtitleFontMeta,
  resolveEffectiveTheme,
} from '../lib/videoEffectsPresets';
import {
  generateBgmPromptWithGemini,
  isVideoMediaUrl,
  planDirectorEffectsWithGemini,
  uploadBgmAudioFile,
} from '../lib/api';

interface VideoStudioPanelsProps {
  project: StoryProject;
  resolvedSequence: StoryScene[];
  showSubtitles: boolean;
  onChangeShowSubtitles: (show: boolean) => void;
  onChangeProject: (next: StoryProject) => void;
  onPreview15s: () => void;
  rendering: boolean;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

const GRID_POSITIONS: Array<{ x: number; y: number; label: string }> = [
  { x: 20, y: 16, label: 'Kiri Atas' },
  { x: 50, y: 16, label: 'Tengah Atas' },
  { x: 80, y: 16, label: 'Kanan Atas' },
  { x: 20, y: 50, label: 'Kiri Tengah' },
  { x: 50, y: 50, label: 'Tengah' },
  { x: 80, y: 50, label: 'Kanan Tengah' },
  { x: 20, y: 86, label: 'Kiri Bawah' },
  { x: 50, y: 86, label: 'Tengah Bawah' },
  { x: 80, y: 86, label: 'Kanan Bawah' },
];

export function VideoStudioPanels({
  project,
  resolvedSequence,
  showSubtitles,
  onChangeShowSubtitles,
  onChangeProject,
  onPreview15s,
  rendering,
  onNotify,
}: VideoStudioPanelsProps) {
  const [openDirector, setOpenDirector] = useState(true);
  const [openBgm, setOpenBgm] = useState(true);
  const [openSubtitle, setOpenSubtitle] = useState(true);

  const [planningDirector, setPlanningDirector] = useState(false);
  const [generatingBgmPrompt, setGeneratingBgmPrompt] = useState(false);
  const [uploadingBgm, setUploadingBgm] = useState(false);
  const [copiedBgmPrompt, setCopiedBgmPrompt] = useState(false);
  const [bgmDragOver, setBgmDragOver] = useState(false);
  const [playingBgmPreview, setPlayingBgmPreview] = useState(false);

  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
  const bgmTimerRef = useRef<number | null>(null);
  const previewFrameRef = useRef<HTMLDivElement | null>(null);
  const [draggingSub, setDraggingSub] = useState(false);

  const director: VideoDirectorSettings = useMemo(
    () => ({
      ...DEFAULT_VIDEO_DIRECTOR_SETTINGS,
      ...(project.video_director || {}),
    }),
    [project.video_director],
  );

  const bgm: VideoBgmConfig = useMemo(
    () => ({
      ...DEFAULT_VIDEO_BGM_CONFIG,
      ...(project.video_bgm || {}),
    }),
    [project.video_bgm],
  );

  const subStyle: VideoSubtitleStyle = useMemo(
    () => ({
      ...DEFAULT_VIDEO_SUBTITLE_STYLE,
      ...(project.subtitle_style || {}),
      enabled: showSubtitles,
    }),
    [project.subtitle_style, showSubtitles],
  );

  const effectiveThemeId = useMemo(
    () => resolveEffectiveTheme(director, project.delivery_style),
    [director, project.delivery_style],
  );
  const themeMeta = DIRECTOR_THEMES[effectiveThemeId];

  const patchDirector = (patch: Partial<VideoDirectorSettings>) => {
    onChangeProject({
      ...project,
      video_director: {
        ...director,
        ...patch,
      },
    });
  };

  const patchBgm = (patch: Partial<VideoBgmConfig>) => {
    onChangeProject({
      ...project,
      video_bgm: {
        ...bgm,
        ...patch,
      },
    });
  };

  const patchSubStyle = (patch: Partial<VideoSubtitleStyle>) => {
    const next: VideoSubtitleStyle = {
      ...subStyle,
      ...patch,
    };
    if (typeof patch.enabled === 'boolean') {
      onChangeShowSubtitles(patch.enabled);
    }
    onChangeProject({
      ...project,
      subtitle_style: next,
    });
  };

  // Stop BGM preview cleanly on unmount or audio change
  const stopBgmPreview = () => {
    if (bgmTimerRef.current !== null) {
      window.clearTimeout(bgmTimerRef.current);
      bgmTimerRef.current = null;
    }
    if (bgmAudioRef.current) {
      bgmAudioRef.current.pause();
      bgmAudioRef.current.currentTime = 0;
    }
    setPlayingBgmPreview(false);
  };

  useEffect(() => {
    return () => {
      if (bgmTimerRef.current !== null) {
        window.clearTimeout(bgmTimerRef.current);
      }
      if (bgmAudioRef.current) {
        bgmAudioRef.current.pause();
      }
    };
  }, []);

  useEffect(() => {
    if (bgmAudioRef.current) {
      bgmAudioRef.current.volume = Math.max(0.05, Math.min(1, bgm.volume / 100));
    }
  }, [bgm.volume]);

  const handlePlanDirector = async () => {
    if (resolvedSequence.length === 0) {
      onNotify('Belum ada adegan di proyek ini untuk disusun efeknya.', 'error');
      return;
    }
    setPlanningDirector(true);
    try {
      const res = await planDirectorEffectsWithGemini({
        projectTitle: project.project_title,
        storyIdea: project.story_idea,
        deliveryStyle: project.delivery_style,
        language: project.language,
        intensity: director.intensity,
        theme: director.theme,
        characters: project.characters.map((c) => ({
          id: c.id,
          name: c.name,
          role: c.role,
        })),
        scenes: resolvedSequence.map((sc) => ({
          scene_id: sc.scene_id,
          badge: sc.badge,
          lines: sc.lines.map((l) => ({ speaker: l.speaker, text: l.text })),
        })),
      });
      patchDirector({
        enabled: true,
        resolved_theme: res.resolved_theme,
        hook_cover_title: res.hook_cover_title || director.hook_cover_title || project.project_title,
        hook_cover_subtitle: res.hook_cover_subtitle || director.hook_cover_subtitle || '',
        follow_cta_question: res.follow_cta_question || director.follow_cta_question,
        plan_items: res.items || [],
      });
      onNotify(
        `Sutradara AI menyusun rencana efek untuk ${res.items.length} adegan (${DIRECTOR_THEMES[res.resolved_theme].badgeText}).`,
        'success',
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal menyusun efek otomatis dengan AI.',
        'error',
      );
    } finally {
      setPlanningDirector(false);
    }
  };

  const handleRemoveScreenElement = (sceneId: string) => {
    const nextItems = (director.plan_items || []).map((item) => {
      if (item.scene_id !== sceneId) return item;
      const copy = { ...item };
      delete copy.screen_element;
      return copy;
    });
    patchDirector({ plan_items: nextItems });
  };

  const handleRemoveTitleCard = (sceneId: string) => {
    const nextItems = (director.plan_items || []).map((item) => {
      if (item.scene_id !== sceneId) return item;
      const copy = { ...item };
      delete copy.title_card;
      return copy;
    });
    patchDirector({ plan_items: nextItems });
  };

  const handleGenerateBgmPrompt = async () => {
    setGeneratingBgmPrompt(true);
    try {
      const scenesSummary = resolvedSequence
        .slice(0, 8)
        .map((sc, i) => `#${i + 1} ${sc.badge}: ${sc.lines.map((l) => l.text).join(' ').slice(0, 120)}`)
        .join('\n');
      const res = await generateBgmPromptWithGemini({
        projectTitle: project.project_title,
        storyIdea: project.story_idea,
        deliveryStyle: project.delivery_style,
        theme: effectiveThemeId,
        scenesSummary,
        language: project.language,
      });
      patchBgm({ prompt: res.prompt });
      onNotify('Prompt backsound FlowMusic siap disalin!', 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal membuat prompt backsound.',
        'error',
      );
    } finally {
      setGeneratingBgmPrompt(false);
    }
  };

  const handleCopyBgmPrompt = async () => {
    if (!bgm.prompt?.trim()) return;
    try {
      await navigator.clipboard.writeText(bgm.prompt.trim());
      setCopiedBgmPrompt(true);
      setTimeout(() => setCopiedBgmPrompt(false), 1800);
      onNotify('Prompt backsound disalin ke clipboard.', 'success');
    } catch {
      onNotify('Gagal menyalin prompt.', 'error');
    }
  };

  const handleUploadBgmFile = async (file: File | null | undefined) => {
    if (!file) return;
    stopBgmPreview();
    setUploadingBgm(true);
    try {
      const res = await uploadBgmAudioFile(file);
      patchBgm({
        audio_url: res.audioUrl,
        filename: res.filename,
        duration_sec: res.durationSec,
      });
      onNotify(`Musik latar "${res.filename}" (${Math.round(res.durationSec)} dtk) siap dipakai.`, 'success');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Gagal mengunggah musik latar.',
        'error',
      );
    } finally {
      setUploadingBgm(false);
      if (bgmInputRef.current) bgmInputRef.current.value = '';
    }
  };

  const handleToggleBgmPreview = () => {
    if (!bgm.audio_url) return;
    if (playingBgmPreview) {
      stopBgmPreview();
      return;
    }
    const audio = new Audio(bgm.audio_url);
    audio.volume = Math.max(0.05, Math.min(1, bgm.volume / 100));
    bgmAudioRef.current = audio;
    audio.onended = () => stopBgmPreview();
    void audio.play().then(() => {
      setPlayingBgmPreview(true);
      bgmTimerRef.current = window.setTimeout(() => {
        stopBgmPreview();
      }, 20_000);
    }).catch(() => {
      stopBgmPreview();
      onNotify('Gagal memutar preview musik latar.', 'error');
    });
  };

  const handleClearBgm = () => {
    stopBgmPreview();
    patchBgm({
      audio_url: undefined,
      filename: undefined,
      duration_sec: undefined,
    });
  };

  // Summary counts for AI Director timeline
  const directorStats = useMemo(() => {
    const items = director.plan_items || [];
    const sfxCount = items.reduce((acc, it) => acc + (it.micro_sfx?.length || 0), 0);
    const screenElCount = items.filter((it) => Boolean(it.screen_element)).length;
    const titleCardCount = items.filter((it) => Boolean(it.title_card)).length;
    return { sfxCount, screenElCount, titleCardCount };
  }, [director.plan_items]);

  // Subtitle live preview data
  const previewImageUrl = useMemo(() => {
    for (const sc of resolvedSequence) {
      if (sc.image_url) return sc.image_url;
      const ex = sc.extra_images?.find((f) => Boolean(f.image_url));
      if (ex?.image_url) return ex.image_url;
    }
    return '';
  }, [resolvedSequence]);

  const sampleSubtitleWords = useMemo(() => {
    const raw =
      resolvedSequence
        .flatMap((sc) => sc.lines)
        .find((l) => l.text.trim().length > 6)?.text ||
      project.hook_tts?.text ||
      'kenapa besi biasa bisa jadi magnet kuat';
    const cleaned = raw
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const allWords = cleaned.split(' ').filter(Boolean);
    const limit = subStyle.words_per_view === 0 ? 7 : Math.max(2, subStyle.words_per_view);
    const slice = allWords.slice(0, limit);
    return slice.map((w) => (subStyle.uppercase ? w.toUpperCase() : w));
  }, [resolvedSequence, project.hook_tts?.text, subStyle.words_per_view, subStyle.uppercase]);

  const activeWordColor = subStyle.follow_theme_color
    ? themeMeta.accentHex
    : subStyle.active_word_color;
  const fontMeta = getSubtitleFontMeta(subStyle.font_preset);

  const updateSubPositionFromPointer = (clientX: number, clientY: number) => {
    const el = previewFrameRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const px = Math.max(12, Math.min(88, Math.round(((clientX - rect.left) / Math.max(1, rect.width)) * 100)));
    const py = Math.max(12, Math.min(92, Math.round(((clientY - rect.top) / Math.max(1, rect.height)) * 100)));
    patchSubStyle({ position_x: px, position_y: py });
  };

  const isPortrait = project.aspect_ratio === '9:16';

  const outlinePx = Math.max(0, Math.round((subStyle.outline_percent / 20) * 2.2));
  const previewStrokeShadow =
    outlinePx > 0
      ? [
          `${outlinePx}px 0 0 ${subStyle.outline_color}`,
          `-${outlinePx}px 0 0 ${subStyle.outline_color}`,
          `0 ${outlinePx}px 0 ${subStyle.outline_color}`,
          `0 -${outlinePx}px 0 ${subStyle.outline_color}`,
          `${outlinePx}px ${outlinePx}px 0 ${subStyle.outline_color}`,
          `-${outlinePx}px -${outlinePx}px 0 ${subStyle.outline_color}`,
          `${outlinePx}px -${outlinePx}px 0 ${subStyle.outline_color}`,
          `-${outlinePx}px ${outlinePx}px 0 ${subStyle.outline_color}`,
          `0 ${outlinePx + 2}px 8px rgba(0,0,0,0.65)`,
        ].join(', ')
      : '0 2px 6px rgba(0,0,0,0.65)';

  return (
    <div className="space-y-4">
      {/* ================================================================= */}
      {/* PANEL 1: EFEK OTOMATIS (SUTRADARA AI)                             */}
      {/* ================================================================= */}
      <div className="rounded-xl border border-slate-200 bg-white text-slate-900 overflow-hidden shadow-xs">
        <button
          type="button"
          onClick={() => setOpenDirector((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-slate-50/80 hover:bg-slate-100/80 transition-colors text-left cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2">
            {openDirector ? (
              <ChevronDown className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="text-sm font-semibold text-slate-900">Efek otomatis</span>
            <span className="text-[10px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded-md border border-emerald-200 bg-emerald-50 text-emerald-800">
              Sutradara AI
            </span>
          </div>
          <span className="text-xs text-slate-500">
            {director.enabled
              ? `${themeMeta.label} · ${director.plan_items?.length || 0} adegan`
              : 'Nonaktif'}
          </span>
        </button>

        {openDirector && (
          <div className="p-4 space-y-4 border-t border-slate-200">
            {/* Master toggle */}
            <label className="flex items-center gap-3 px-3.5 py-2.5 rounded-lg border border-emerald-200 bg-emerald-50/60 cursor-pointer">
              <input
                type="checkbox"
                checked={director.enabled}
                onChange={(e) => patchDirector({ enabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 bg-white accent-emerald-700"
              />
              <span className="text-xs sm:text-sm font-medium text-slate-900">
                Bikin video lebih hidup (sutradara AI: suara, animasi, elemen layar)
              </span>
            </label>

            {director.enabled && (
              <>
                {/* 3 Dropdown Controls */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600">Intensitas</span>
                    <select
                      value={director.intensity}
                      onChange={(e) =>
                        patchDirector({ intensity: e.target.value as DirectorIntensity })
                      }
                      className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-slate-900"
                    >
                      <option value="subtle">Halus (Minimalis)</option>
                      <option value="normal">Normal</option>
                      <option value="dynamic">Dinamis (Cepat &amp; Viral)</option>
                    </select>
                  </label>

                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600">Tema</span>
                    <select
                      value={director.theme}
                      onChange={(e) =>
                        patchDirector({ theme: e.target.value as DirectorThemeId })
                      }
                      className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-slate-900"
                    >
                      {DIRECTOR_THEME_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1.5">
                    <span className="block text-[11px] font-medium text-slate-600">Volume efek</span>
                    <select
                      value={director.effect_volume}
                      onChange={(e) =>
                        patchDirector({ effect_volume: e.target.value as DirectorEffectVolume })
                      }
                      className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-slate-900"
                    >
                      <option value="soft">Lembut</option>
                      <option value="normal">Normal</option>
                      <option value="loud">Tegas</option>
                    </select>
                  </label>
                </div>

                {/* Granular Feature Checkboxes */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {(
                    [
                      ['enable_micro_sfx', 'Sound effect + suara latar suasana'],
                      ['enable_transitions_motion', 'Transisi, gerak kamera & goyang'],
                      ['enable_film_grade', 'Efek film + warna sesuai suasana'],
                      ['enable_title_cards', 'Kartu teks beranimasi (14 gaya)'],
                      ['enable_progress_bar', 'Progress bar di atas'],
                      ['enable_screen_elements', 'Elemen layar (nama, angka, kata kunci...)'],
                      ['enable_follow_cta', 'Ajakan FOLLOW di 3 detik terakhir'],
                      ['enable_loudnorm_tiktok', 'Volume standar TikTok/Reels (-14 LUFS)'],
                      ['enable_hook_cover', 'Hook Cover judul di 2 detik pembuka'],
                    ] as Array<[keyof VideoDirectorSettings, string]>
                  ).map(([key, label]) => {
                    const checked = Boolean(director[key]);
                    return (
                      <label
                        key={key}
                        className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border text-xs transition-colors cursor-pointer ${
                          checked
                            ? 'border-emerald-300 bg-emerald-50/70 text-slate-900 font-medium'
                            : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => patchDirector({ [key]: e.target.checked })}
                          className="h-3.5 w-3.5 rounded border-slate-300 bg-white accent-emerald-700 shrink-0"
                        />
                        <span className="leading-snug">{label}</span>
                      </label>
                    );
                  })}
                </div>

                {/* Hook Cover & Follow CTA Quick Text Customization */}
                {(director.enable_hook_cover || director.enable_follow_cta) && (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    {director.enable_hook_cover && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                        <div className="text-[11px] font-semibold text-slate-800">
                          Hook Cover Pembuka (0:00 – 2.3 dtk)
                        </div>
                        <input
                          type="text"
                          value={director.hook_cover_title || ''}
                          onChange={(e) => patchDirector({ hook_cover_title: e.target.value })}
                          placeholder={project.project_title || 'Judul besar pembuka video...'}
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
                        />
                        <input
                          type="text"
                          value={director.hook_cover_subtitle || ''}
                          onChange={(e) => patchDirector({ hook_cover_subtitle: e.target.value })}
                          placeholder="Subjudul singkat (opsional, misal: KISAH SAINS ANAK SMA)"
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
                        />
                      </div>
                    )}

                    {director.enable_follow_cta && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                        <div className="text-[11px] font-semibold text-slate-800">
                          Ajakan FOLLOW di 3 Detik Terakhir
                        </div>
                        <input
                          type="text"
                          value={director.follow_cta_question || ''}
                          onChange={(e) => patchDirector({ follow_cta_question: e.target.value })}
                          placeholder="SUDAH PAHAM CERITANYA?"
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
                        />
                        <input
                          type="text"
                          value={director.follow_cta_button || '+ FOLLOW'}
                          onChange={(e) => patchDirector({ follow_cta_button: e.target.value })}
                          placeholder="+ FOLLOW"
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Action buttons + AI Director Timeline */}
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={planningDirector || rendering}
                      onClick={handlePlanDirector}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {planningDirector ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                      ) : (
                        <Clapperboard className="w-3.5 h-3.5 text-amber-400" />
                      )}
                      <span>
                        {planningDirector
                          ? 'Menyusun rencana efek AI...'
                          : 'Susun efek sekarang (AI)'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={rendering || planningDirector}
                      onClick={onPreview15s}
                      className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {rendering ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current" />
                      )}
                      <span>Preview 15 detik</span>
                    </button>

                    <span className="text-[11px] text-slate-600 ml-auto">
                      <span
                        className="inline-block w-2 h-2 rounded-sm mr-1.5 align-middle"
                        style={{ backgroundColor: themeMeta.accentHex }}
                      />
                      {themeMeta.badgeText}
                      {director.plan_items && director.plan_items.length > 0
                        ? ` · ${directorStats.sfxCount} sound effect · ${directorStats.screenElCount} elemen layar · ${directorStats.titleCardCount} kartu teks`
                        : ' · Klik Susun efek agar AI menata tiap adegan'}
                    </span>
                  </div>

                  {/* Per-scene planned effects list */}
                  {director.plan_items && director.plan_items.length > 0 && (
                    <div className="max-h-64 overflow-y-auto pr-1 space-y-1.5">
                      {director.plan_items.map((item, idx) => {
                        const energyScore = item.energy ?? 3;
                        const dots = Array.from({ length: 5 }, (_, i) => i < energyScore);
                        const transLabel =
                          DIRECTOR_TRANSITION_LABELS[item.transition] || item.transition;
                        const sfxText = (item.micro_sfx || [])
                          .map((s) => MICRO_SFX_LABELS[s] || s)
                          .join(', ');
                        return (
                          <div
                            key={`${item.scene_id}_${idx}`}
                            className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-slate-200 bg-white text-xs"
                          >
                            <div className="flex flex-wrap items-center gap-2 min-w-0">
                              <span className="font-mono text-[11px] text-slate-500 w-7 shrink-0">
                                #{idx + 1}
                              </span>
                              <span className="text-sm leading-none" aria-hidden="true">
                                {item.mood_emoji || '✨'}
                              </span>
                              <span
                                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-slate-50 border border-slate-200"
                                title={`Energi adegan ${item.energy}/5`}
                              >
                                {dots.map((filled, di) => (
                                  <span
                                    key={di}
                                    className={`w-1.5 h-1.5 rounded-sm ${
                                      filled ? 'bg-slate-800' : 'bg-slate-200'
                                    }`}
                                  />
                                ))}
                              </span>
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                                {transLabel}
                              </span>
                              {item.room_ambience && (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium bg-sky-50 text-sky-800 border border-sky-200">
                                  <Volume2 className="w-2.5 h-2.5" />
                                  room
                                </span>
                              )}
                              {item.camera_shake && (
                                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                                  goyang
                                </span>
                              )}
                              {sfxText && (
                                <span className="text-[11px] text-slate-600 font-mono">
                                  ♪ {sfxText}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {item.screen_element && (
                                <span className="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-[11px] text-slate-700">
                                  <span>
                                    <strong className="text-slate-900">
                                      {item.screen_element.title}
                                    </strong>
                                    {item.screen_element.subtitle
                                      ? ` · ${item.screen_element.subtitle}`
                                      : ''}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveScreenElement(item.scene_id)}
                                    title="Hapus elemen layar ini"
                                    className="p-0.5 rounded hover:bg-slate-200 text-slate-500 hover:text-slate-900 cursor-pointer"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              )}
                              {item.title_card && (
                                <span className="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                                  <span>Kartu: “{item.title_card.text}”</span>
                                  <button
                                    type="button"
                                    onClick={() => handleRemoveTitleCard(item.scene_id)}
                                    title="Hapus kartu teks ini"
                                    className="p-0.5 rounded hover:bg-amber-200 text-amber-700 hover:text-amber-950 cursor-pointer"
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* PANEL 2: MUSIK LATAR (OPSIONAL)                                   */}
      {/* ================================================================= */}
      <div className="rounded-xl border border-slate-200 bg-white text-slate-900 overflow-hidden shadow-xs">
        <button
          type="button"
          onClick={() => setOpenBgm((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-slate-50/80 hover:bg-slate-100/80 transition-colors text-left cursor-pointer"
        >
          <div className="flex items-center gap-2">
            {openBgm ? (
              <ChevronDown className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <Music className="w-4 h-4 text-amber-600 shrink-0" />
            <span className="text-sm font-semibold text-slate-900">Musik latar (opsional)</span>
          </div>
          <span className="text-xs text-slate-500">
            {bgm.audio_url
              ? `${bgm.filename || 'BGM aktif'} · ${bgm.volume}%`
              : 'Belum ada lagu'}
          </span>
        </button>

        {openBgm && (
          <div className="p-4 space-y-4 border-t border-slate-200">
            {/* Step 1: FlowMusic prompt */}
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
              <div className="text-xs font-semibold text-slate-900">
                1. Buat lagunya di FlowMusic
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed">
                Prompt disesuaikan dengan judul, format, dan narasi project ini. Lagu cukup 1–2 menit, otomatis diulang sampai video selesai.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={generatingBgmPrompt}
                  onClick={handleGenerateBgmPrompt}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-slate-900 hover:bg-slate-800 text-white disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {generatingBgmPrompt ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  )}
                  <span>Buat prompt backsound</span>
                </button>

                <button
                  type="button"
                  disabled={!bgm.prompt?.trim()}
                  onClick={handleCopyBgmPrompt}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 disabled:opacity-40 transition-colors cursor-pointer"
                >
                  {copiedBgmPrompt ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedBgmPrompt ? 'Tersalin' : 'Salin prompt'}</span>
                </button>

                <a
                  href="https://flowmusic.app"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white hover:bg-slate-100 text-emerald-700 border border-slate-300 transition-colors"
                >
                  <span>Buka flowmusic.app</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <textarea
                rows={3}
                value={bgm.prompt || ''}
                onChange={(e) => patchBgm({ prompt: e.target.value })}
                placeholder="Prompt muncul di sini. Tempel ke flowmusic.app, buat lagunya, download, lalu upload di bawah."
                className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-900"
              />
            </div>

            {/* Step 2: Upload audio + Volume + Auto-ducking */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
              <div className="md:col-span-6">
                <input
                  ref={bgmInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a"
                  className="hidden"
                  onChange={(e) => void handleUploadBgmFile(e.target.files?.[0])}
                />
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => bgmInputRef.current?.click()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      bgmInputRef.current?.click();
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setBgmDragOver(true);
                  }}
                  onDragLeave={() => setBgmDragOver(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setBgmDragOver(false);
                    const file = e.dataTransfer.files?.[0];
                    void handleUploadBgmFile(file);
                  }}
                  className={`rounded-xl border border-dashed p-5 text-center transition-colors cursor-pointer ${
                    bgmDragOver
                      ? 'border-emerald-500 bg-emerald-50'
                      : bgm.audio_url
                        ? 'border-emerald-400 bg-emerald-50/60'
                        : 'border-slate-300 bg-slate-50 hover:border-slate-400'
                  }`}
                >
                  {uploadingBgm ? (
                    <div className="flex flex-col items-center gap-2 text-xs text-emerald-700">
                      <Loader2 className="w-5 h-5 animate-spin" />
                      <span>Mengonversi &amp; menyimpan musik latar...</span>
                    </div>
                  ) : bgm.audio_url ? (
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                        <Music className="w-4 h-4" />
                        <span className="truncate max-w-[240px]">
                          {bgm.filename || 'Musik latar terpasang'}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {bgm.duration_sec ? `Durasi ${Math.round(bgm.duration_sec)} dtk · ` : ''}
                        Otomatis loop sepanjang video · Klik untuk ganti file
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-1">
                      <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                        <Upload className="w-4 h-4 text-emerald-700" />
                        <span>2. Upload lagu</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        MP3, WAV, M4A. Tarik ke sini atau klik.
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="md:col-span-6 space-y-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-700 font-medium">Volume musik</span>
                    <span className="font-mono font-semibold text-emerald-700">{bgm.volume}%</span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={bgm.volume}
                    onChange={(e) => patchBgm({ volume: Number(e.target.value) })}
                    className="w-full accent-slate-900 cursor-pointer"
                  />
                </div>

                <label className="flex items-center gap-2.5 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bgm.auto_ducking}
                    onChange={(e) => patchBgm({ auto_ducking: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 bg-white accent-emerald-700"
                  />
                  <span>Auto-ducking (musik turun saat narator bicara)</span>
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={!bgm.audio_url}
                    onClick={handleToggleBgmPreview}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 disabled:opacity-40 cursor-pointer"
                  >
                    {playingBgmPreview ? (
                      <>
                        <Square className="w-3 h-3 fill-current text-rose-600" />
                        <span>Stop preview</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3 h-3 fill-current text-emerald-700" />
                        <span>Dengar 20 detik</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={!bgm.audio_url}
                    onClick={handleClearBgm}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-300 disabled:opacity-40 cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Hapus lagu</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ================================================================= */}
      {/* PANEL 3: TAMPILAN SUBTITLE (UKURAN, WARNA, POSISI)                */}
      {/* ================================================================= */}
      <div className="rounded-xl border border-slate-200 bg-white text-slate-900 overflow-hidden shadow-xs">
        <button
          type="button"
          onClick={() => setOpenSubtitle((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-slate-50/80 hover:bg-slate-100/80 transition-colors text-left cursor-pointer"
        >
          <div className="flex items-center gap-2">
            {openSubtitle ? (
              <ChevronDown className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <Type className="w-4 h-4 text-slate-800 shrink-0" />
            <span className="text-sm font-semibold text-slate-900">Tampilan subtitle</span>
            <span className="text-xs text-slate-500 font-normal">ukuran, warna, posisi</span>
          </div>
          <span className="text-xs text-slate-500">
            {subStyle.enabled
              ? `${fontMeta.label} · ${subStyle.words_per_view === 0 ? 'Kalimat penuh' : `${subStyle.words_per_view} kata`}`
              : 'Disembunyikan'}
          </span>
        </button>

        {openSubtitle && (
          <div className="p-4 space-y-4 border-t border-slate-200">
            {/* Enable checkbox */}
            <label className="inline-flex items-center gap-2.5 text-xs font-medium text-slate-900 cursor-pointer">
              <input
                type="checkbox"
                checked={subStyle.enabled}
                onChange={(e) => patchSubStyle({ enabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 bg-white accent-slate-900"
              />
              <span>Subtitle di video</span>
            </label>

            {subStyle.enabled && (
              <>
                {/* Size + Outline Sliders */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">Ukuran</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {subStyle.size_percent}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={40}
                      max={130}
                      value={subStyle.size_percent}
                      onChange={(e) =>
                        patchSubStyle({ size_percent: Number(e.target.value) })
                      }
                      className="w-full accent-slate-900 cursor-pointer"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600">Garis tepi</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {subStyle.outline_percent}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={50}
                      value={subStyle.outline_percent}
                      onChange={(e) =>
                        patchSubStyle({ outline_percent: Number(e.target.value) })
                      }
                      className="w-full accent-slate-900 cursor-pointer"
                    />
                  </div>
                </div>

                {/* Color Pickers */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3 items-end">
                  <label className="space-y-1">
                    <span className="block text-[11px] text-slate-600">Warna teks</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={subStyle.text_color}
                        onChange={(e) => patchSubStyle({ text_color: e.target.value })}
                        className="h-8 w-11 rounded border border-slate-300 bg-white cursor-pointer p-0.5"
                      />
                      <span className="text-[11px] font-mono text-slate-600">
                        {subStyle.text_color.toUpperCase()}
                      </span>
                    </div>
                  </label>

                  <label className="space-y-1">
                    <span className="block text-[11px] text-slate-600">Kata diucapkan</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={activeWordColor}
                        disabled={subStyle.follow_theme_color}
                        onChange={(e) =>
                          patchSubStyle({
                            active_word_color: e.target.value,
                            follow_theme_color: false,
                          })
                        }
                        className="h-8 w-11 rounded border border-slate-300 bg-white cursor-pointer p-0.5 disabled:opacity-60"
                      />
                      <span className="text-[11px] font-mono text-slate-600">
                        {activeWordColor.toUpperCase()}
                      </span>
                    </div>
                  </label>

                  <label className="flex items-center gap-2 pb-1.5 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={subStyle.follow_theme_color}
                      onChange={(e) =>
                        patchSubStyle({ follow_theme_color: e.target.checked })
                      }
                      className="h-4 w-4 rounded border-slate-300 bg-white accent-slate-900"
                    />
                    <span>Ikut warna tema</span>
                  </label>

                  <label className="space-y-1">
                    <span className="block text-[11px] text-slate-600">Garis tepi</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="color"
                        value={subStyle.outline_color}
                        onChange={(e) => patchSubStyle({ outline_color: e.target.value })}
                        className="h-8 w-11 rounded border border-slate-300 bg-white cursor-pointer p-0.5"
                      />
                      <span className="text-[11px] font-mono text-slate-600">
                        {subStyle.outline_color.toUpperCase()}
                      </span>
                    </div>
                  </label>
                </div>

                {/* Words per view */}
                <label className="block space-y-1.5">
                  <span className="block text-[11px] text-slate-600">Kata per tampilan</span>
                  <select
                    value={subStyle.words_per_view}
                    onChange={(e) =>
                      patchSubStyle({
                        words_per_view: Number(e.target.value) as VideoSubtitleStyle['words_per_view'],
                      })
                    }
                    className="w-full px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-slate-900"
                  >
                    <option value={2}>2 kata (Super cepat TikTok/Reels)</option>
                    <option value={3}>3 kata</option>
                    <option value={4}>4 kata</option>
                    <option value={5}>5 kata</option>
                    <option value={0}>Kalimat penuh (Standar YouTube)</option>
                  </select>
                </label>

                {/* 15 Font Presets */}
                <div className="space-y-1.5">
                  <span className="block text-[11px] text-slate-600">Huruf</span>
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                    {SUBTITLE_FONT_PRESETS.map((preset) => {
                      const active = subStyle.font_preset === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => patchSubStyle({ font_preset: preset.id })}
                          style={{
                            fontFamily: preset.previewFontFamily,
                            fontWeight: preset.previewWeight,
                            letterSpacing: preset.previewLetterSpacing,
                          }}
                          className={`px-2 py-2 rounded-lg border text-xs truncate transition-colors cursor-pointer ${
                            active
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-400 hover:text-slate-900'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Uppercase, Dark Box, Pop Animation */}
                <div className="flex flex-wrap items-center gap-x-8 gap-y-2 pt-1">
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={subStyle.uppercase}
                      onChange={(e) => patchSubStyle({ uppercase: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 bg-white accent-slate-900"
                    />
                    <span>Huruf besar</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={subStyle.dark_background}
                      onChange={(e) => patchSubStyle({ dark_background: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 bg-white accent-slate-900"
                    />
                    <span>Latar gelap</span>
                  </label>
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={subStyle.pop_animation}
                      onChange={(e) => patchSubStyle({ pop_animation: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 bg-white accent-slate-900"
                    />
                    <span>Animasi muncul</span>
                  </label>
                </div>

                {/* Live Interactive Preview Frame + 9-Grid Position Picker */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start pt-1">
                  <div className="lg:col-span-9">
                    <div
                      ref={previewFrameRef}
                      onPointerDown={(e) => {
                        setDraggingSub(true);
                        e.currentTarget.setPointerCapture(e.pointerId);
                        updateSubPositionFromPointer(e.clientX, e.clientY);
                      }}
                      onPointerMove={(e) => {
                        if (draggingSub) {
                          updateSubPositionFromPointer(e.clientX, e.clientY);
                        }
                      }}
                      onPointerUp={() => setDraggingSub(false)}
                      className={`relative w-full overflow-hidden rounded-xl border border-slate-300 bg-gradient-to-br from-slate-800 via-slate-900 to-slate-950 select-none cursor-move ${
                        isPortrait ? 'max-w-[260px] aspect-[9/16] mx-auto' : 'aspect-video'
                      }`}
                    >
                      {previewImageUrl && (
                        isVideoMediaUrl(previewImageUrl) ? (
                          <video
                            src={previewImageUrl}
                            muted
                            loop
                            autoPlay
                            playsInline
                            className="w-full h-full object-cover opacity-90 pointer-events-none"
                          />
                        ) : (
                          <img
                            src={previewImageUrl}
                            alt="Preview frame subtitle"
                            draggable={false}
                            className="w-full h-full object-cover opacity-90 pointer-events-none"
                          />
                        )
                      )}

                      {/* Top Progress Bar live preview */}
                      {director.enabled && director.enable_progress_bar && (
                        <div className="absolute top-0 left-0 right-0 h-1.5 bg-black/40 pointer-events-none">
                          <div
                            className="h-full w-2/5 rounded-r-sm"
                            style={{ backgroundColor: themeMeta.accentHex }}
                          />
                        </div>
                      )}

                      {/* Draggable Live Karaoke Subtitle */}
                      <div
                        style={{
                          left: `${subStyle.position_x}%`,
                          top: `${subStyle.position_y}%`,
                          transform: 'translate(-50%, -50%)',
                          fontFamily: fontMeta.previewFontFamily,
                          fontWeight: fontMeta.previewWeight,
                          letterSpacing: fontMeta.previewLetterSpacing,
                          fontSize: `${Math.max(12, Math.round(14 + ((subStyle.size_percent - 40) / 90) * 18))}px`,
                        }}
                        className={`absolute max-w-[90%] text-center leading-tight pointer-events-none transition-transform ${
                          subStyle.dark_background
                            ? 'bg-black/70 px-3 py-1.5 rounded-lg'
                            : 'px-1'
                        }`}
                      >
                        {sampleSubtitleWords.map((word, wi) => {
                          const isActiveWord = wi === Math.floor(sampleSubtitleWords.length / 2);
                          return (
                            <span
                              key={`${word}_${wi}`}
                              style={{
                                color: isActiveWord ? activeWordColor : subStyle.text_color,
                                textShadow: previewStrokeShadow,
                              }}
                              className={wi > 0 ? 'ml-1.5' : ''}
                            >
                              {word}
                            </span>
                          );
                        })}
                      </div>

                      <div className="absolute bottom-2 left-2.5 text-[10px] font-mono px-2 py-0.5 rounded bg-black/60 text-slate-200 pointer-events-none">
                        X:{subStyle.position_x}% · Y:{subStyle.position_y}%
                      </div>
                    </div>
                  </div>

                  {/* 9-Grid Quick Position Picker */}
                  <div className="lg:col-span-3 space-y-2.5">
                    <p className="text-xs text-slate-600 leading-relaxed">
                      Geser subtitle di gambar ke mana saja, atau pilih posisi cepat:
                    </p>
                    <div className="inline-grid grid-cols-3 gap-1.5 p-2 rounded-xl border border-slate-200 bg-slate-50">
                      {GRID_POSITIONS.map((pos) => {
                        const isNear =
                          Math.abs(subStyle.position_x - pos.x) <= 12 &&
                          Math.abs(subStyle.position_y - pos.y) <= 12;
                        return (
                          <button
                            key={pos.label}
                            type="button"
                            title={pos.label}
                            aria-label={`Posisi subtitle ${pos.label}`}
                            onClick={() =>
                              patchSubStyle({ position_x: pos.x, position_y: pos.y })
                            }
                            className={`w-8 h-8 rounded-md border transition-colors cursor-pointer ${
                              isNear
                                ? 'bg-emerald-600 border-emerald-700 shadow-xs'
                                : 'bg-white border-slate-300 hover:border-slate-500'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
