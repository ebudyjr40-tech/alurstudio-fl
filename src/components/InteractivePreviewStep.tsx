import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  GitBranch,
  Images,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  ChoiceOption,
  PipelineStepId,
  StoryProject,
  StoryScene,
} from '../types/project';
import {
  buildSceneShotTimeline,
  CAMERA_MOTION_LABELS,
  estimateLineDuration,
  getSceneImages,
  getSceneUploadedImages,
  SPEAKER_LABELS,
  stripVoExpressionTags,
} from '../lib/projectHelpers';
import { getSfxAudioUrl, getSfxPreset } from '../lib/sfxLibrary';
import { isVideoMediaUrl } from '../lib/api';
import { makeSlotBackupKey } from '../lib/imageBackupStore';
import { SceneThumbnail } from './SceneThumbnail';

interface InteractivePreviewStepProps {
  project: StoryProject;
  onGoToStep: (step: PipelineStepId) => void;
}

export function InteractivePreviewStep({
  project,
  onGoToStep,
}: InteractivePreviewStepProps) {
  const firstScene =
    project.scenes.find((s) => s.track === 'main_spine') || project.scenes[0];

  const [currentSceneId, setCurrentSceneId] = useState<string>(
    firstScene?.scene_id || '',
  );
  const [lineIndex, setLineIndex] = useState(0);
  const [shotIndex, setShotIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [awaitingChoice, setAwaitingChoice] = useState(false);
  const [pendingMergeTarget, setPendingMergeTarget] = useState<string | null>(
    null,
  );
  const [visitedPath, setVisitedPath] = useState<string[]>(
    firstScene ? [firstScene.scene_id] : [],
  );
  const [finished, setFinished] = useState(false);

  type StageFrameSnapshot = {
    key: string;
    src?: string;
    mediaType?: 'image' | 'video';
    alt: string;
    filename: string;
    motionClass: string;
    backupKey?: string;
    uploadKey?: string;
  };
  const [stageState, setStageState] = useState<{
    active: StageFrameSnapshot;
    outgoing: StageFrameSnapshot | null;
    shouldFadeIn: boolean;
  } | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sfxAudioRef = useRef<HTMLAudioElement | null>(null);
  const sfxPlayedSceneRef = useRef<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const shotTimersRef = useRef<number[]>([]);

  const currentScene: StoryScene | undefined =
    project.scenes.find((s) => s.scene_id === currentSceneId) || firstScene;
  const currentLine = currentScene?.lines[lineIndex];

  const sceneShots = currentScene
    ? (() => {
        const uploaded = getSceneUploadedImages(currentScene);
        return uploaded.length > 0 ? uploaded : [getSceneImages(currentScene)[0]];
      })()
    : [];
  const activeShot = sceneShots[Math.min(shotIndex, Math.max(0, sceneShots.length - 1))];

  const clearShotTimers = () => {
    for (const tid of shotTimersRef.current) {
      window.clearTimeout(tid);
    }
    shotTimersRef.current = [];
  };

  const stopSfxAudio = () => {
    if (sfxAudioRef.current) {
      sfxAudioRef.current.pause();
      sfxAudioRef.current = null;
    }
  };

  const clearPlaybackHandles = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    clearShotTimers();
  };

  useEffect(() => {
    sfxPlayedSceneRef.current = null;
    stopSfxAudio();
    return () => {
      stopSfxAudio();
    };
  }, [currentSceneId]);

  useEffect(() => {
    if (!isPlaying || muted || awaitingChoice || finished) {
      stopSfxAudio();
    }
  }, [isPlaying, muted, awaitingChoice, finished]);

  // Sync if project scenes changed completely
  useEffect(() => {
    if (
      !project.scenes.some((s) => s.scene_id === currentSceneId) &&
      firstScene
    ) {
      clearPlaybackHandles();
      stopSfxAudio();
      sfxPlayedSceneRef.current = null;
      setCurrentSceneId(firstScene.scene_id);
      setLineIndex(0);
      setIsPlaying(false);
      setAwaitingChoice(false);
      setPendingMergeTarget(null);
      setVisitedPath([firstScene.scene_id]);
      setFinished(false);
    }
  }, [project.scenes, currentSceneId, firstScene]);

  const advanceToNextStep = () => {
    if (!currentScene) return;

    // More lines in current scene?
    if (lineIndex + 1 < currentScene.lines.length) {
      setLineIndex((prev) => prev + 1);
      return;
    }

    // End of current scene: does it have an interactive choice?
    if (
      currentScene.interactive_choice.enabled &&
      currentScene.interactive_choice.options.length > 0
    ) {
      setAwaitingChoice(true);
      setIsPlaying(false);
      return;
    }

    // If we are inside a detour scene, merge back to the main spine!
    if (currentScene.track === 'detour' && pendingMergeTarget) {
      const target = project.scenes.find(
        (s) => s.scene_id === pendingMergeTarget,
      );
      setPendingMergeTarget(null);
      if (target) {
        setCurrentSceneId(target.scene_id);
        setLineIndex(0);
        setVisitedPath((prev) => [...prev, target.scene_id]);
        return;
      }
    }

    // Otherwise move to next main_spine scene
    const mainSpines = project.scenes.filter((s) => s.track === 'main_spine');
    const idxInMain = mainSpines.findIndex(
      (s) => s.scene_id === currentScene.scene_id,
    );
    if (idxInMain >= 0 && idxInMain + 1 < mainSpines.length) {
      const nextMain = mainSpines[idxInMain + 1];
      setCurrentSceneId(nextMain.scene_id);
      setLineIndex(0);
      setVisitedPath((prev) => [...prev, nextMain.scene_id]);
      return;
    }

    // Reached the end of the story
    setIsPlaying(false);
    setFinished(true);
  };

  const sceneTimeline = currentScene
    ? buildSceneShotTimeline(
        currentScene.lines,
        sceneShots,
        currentScene.lines.map(
          (l) => l.duration_sec ?? estimateLineDuration(l.text),
        ),
      )
    : [];
  const slicesForCurrentLine = sceneTimeline.filter(
    (s) => s.lineIndex === lineIndex,
  );

  // Sync initial shot index whenever scene or line changes (using unified timeline)
  useEffect(() => {
    if (!currentScene || sceneShots.length <= 1) {
      setShotIndex(0);
      return;
    }
    const firstSlice = slicesForCurrentLine[0];
    setShotIndex(firstSlice ? firstSlice.shotIndex : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSceneId, lineIndex, sceneShots.length, currentScene]);

  useEffect(() => {
    clearPlaybackHandles();
    if (!isPlaying || awaitingChoice || finished || !currentScene) {
      return;
    }

    if (!currentLine) {
      timerRef.current = window.setTimeout(advanceToNextStep, 3200);
      return clearPlaybackHandles;
    }

    // Play scene storytelling SFX once at its configured beat (start / middle / end)
    if (currentScene.sfx_id && !muted) {
      const sfxUrl = getSfxAudioUrl(currentScene.sfx_id);
      const sfxTiming = currentScene.sfx_timing || 'start';
      const targetLineIdx =
        sfxTiming === 'end'
          ? Math.max(0, currentScene.lines.length - 1)
          : sfxTiming === 'middle'
            ? Math.floor(currentScene.lines.length / 2)
            : 0;
      const sfxKey = `${currentScene.scene_id}:${currentScene.sfx_id}`;
      if (
        sfxUrl &&
        lineIndex === targetLineIdx &&
        sfxPlayedSceneRef.current !== sfxKey
      ) {
        sfxPlayedSceneRef.current = sfxKey;
        stopSfxAudio();
        const sfxAudio = new Audio(sfxUrl);
        const sfxPreset = getSfxPreset(currentScene.sfx_id);
        const rawSfxVol =
          currentScene.sfx_volume ?? sfxPreset?.defaultVolume ?? 0.34;
        const previewScale = sfxPreset?.isAmbience ? 0.55 : 0.78;
        sfxAudio.volume = Math.min(
          0.85,
          Math.max(0.08, rawSfxVol * previewScale),
        );
        sfxAudioRef.current = sfxAudio;
        sfxAudio.onended = () => {
          if (sfxAudioRef.current === sfxAudio) {
            sfxAudioRef.current = null;
          }
        };
        sfxAudio.play().catch(() => {});
      }
    }

    const estimatedSec = Math.max(
      0.5,
      currentLine.duration_sec ?? estimateLineDuration(currentLine.text),
    );
    const scheduleSubLineShots = (actualSec: number) => {
      clearShotTimers();
      if (slicesForCurrentLine.length <= 1) return;
      const totalSliceSec = Math.max(
        0.4,
        slicesForCurrentLine.reduce((sum, s) => sum + s.durationSec, 0),
      );
      const safeActualMs = Math.max(400, Math.round(actualSec * 1000));
      let elapsedRatio = slicesForCurrentLine[0].durationSec / totalSliceSec;
      for (let k = 1; k < slicesForCurrentLine.length; k++) {
        const targetShotIdx = slicesForCurrentLine[k].shotIndex;
        const delayMs = Math.max(250, Math.round(elapsedRatio * safeActualMs));
        const tid = window.setTimeout(() => {
          setShotIndex(targetShotIdx);
        }, delayMs);
        shotTimersRef.current.push(tid);
        elapsedRatio += slicesForCurrentLine[k].durationSec / totalSliceSec;
      }
    };

    scheduleSubLineShots(estimatedSec);

    if (currentLine.audio_url && !muted) {
      const audio = new Audio(currentLine.audio_url);
      audioRef.current = audio;
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0.25) {
          scheduleSubLineShots(audio.duration);
        }
      };
      audio.onended = () => {
        timerRef.current = window.setTimeout(advanceToNextStep, 350);
      };
      audio.onerror = () => {
        const ms = estimateLineDuration(currentLine.text) * 1000;
        scheduleSubLineShots(ms / 1000);
        timerRef.current = window.setTimeout(advanceToNextStep, ms);
      };
      audio.play().catch(() => {
        const ms = estimateLineDuration(currentLine.text) * 1000;
        scheduleSubLineShots(ms / 1000);
        timerRef.current = window.setTimeout(advanceToNextStep, ms);
      });
    } else {
      timerRef.current = window.setTimeout(advanceToNextStep, estimatedSec * 1000);
    }

    return clearPlaybackHandles;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying, currentSceneId, lineIndex, awaitingChoice, finished, muted]);

  const handleSelectChoice = (opt: ChoiceOption) => {
    clearPlaybackHandles();
    setAwaitingChoice(false);
    const detourScene = project.scenes.find(
      (s) => s.scene_id === opt.detour_scene_id,
    );
    if (detourScene) {
      setPendingMergeTarget(opt.merges_back_to || null);
      setCurrentSceneId(detourScene.scene_id);
      setLineIndex(0);
      setVisitedPath((prev) => [...prev, detourScene.scene_id]);
      setIsPlaying(true);
    } else if (opt.merges_back_to) {
      setCurrentSceneId(opt.merges_back_to);
      setLineIndex(0);
      setVisitedPath((prev) => [...prev, opt.merges_back_to]);
      setIsPlaying(true);
    }
  };

  const handleRestart = () => {
    clearPlaybackHandles();
    stopSfxAudio();
    sfxPlayedSceneRef.current = null;
    if (!firstScene) return;
    setCurrentSceneId(firstScene.scene_id);
    setLineIndex(0);
    setAwaitingChoice(false);
    setPendingMergeTarget(null);
    setVisitedPath([firstScene.scene_id]);
    setFinished(false);
    setIsPlaying(true);
  };

  const jumpToScene = (sceneId: string) => {
    clearPlaybackHandles();
    stopSfxAudio();
    sfxPlayedSceneRef.current = null;
    setCurrentSceneId(sceneId);
    setLineIndex(0);
    setAwaitingChoice(false);
    setFinished(false);
    setIsPlaying(false);
  };

  const activeMotion =
    activeShot?.camera_motion || currentScene?.camera_motion || 'slow_zoom_in';

  const currentDisplayIsVideo = isVideoMediaUrl(
    activeShot?.image_url || currentScene?.image_url,
    activeShot?.media_type ?? currentScene?.media_type,
  );
  const motionClass =
    currentDisplayIsVideo
      ? ''
      : activeMotion === 'slow_zoom_in'
        ? 'animate-kb-zoom-in'
        : activeMotion === 'slow_zoom_out'
          ? 'animate-kb-zoom-out'
          : activeMotion === 'pan_left'
            ? 'animate-kb-pan-left'
            : activeMotion === 'pan_right'
              ? 'animate-kb-pan-right'
              : '';

  const speakerMeta = currentLine
    ? project.characters.find((c) => c.id === currentLine.speaker)
    : undefined;
  const activeSfxMeta = currentScene?.sfx_id
    ? getSfxPreset(currentScene.sfx_id)
    : undefined;

  const currentDisplaySrc = activeShot?.image_url || currentScene?.image_url;
  const currentDisplayAlt = currentScene?.badge || currentScene?.scene_id || '';
  const currentDisplayFilename = activeShot?.image_file || currentScene?.image_file || '';
  const currentDisplayBackupKey = currentScene
    ? makeSlotBackupKey(currentScene.scene_id, activeShot?.id || 'primary')
    : undefined;
  const currentDisplayUploadKey = currentScene
    ? shotIndex === 0
      ? currentScene.scene_id
      : `${currentScene.scene_id}_shot_${shotIndex + 1}`
    : undefined;
  const currentFrameKey = currentScene
    ? `${currentScene.scene_id}-shot-${shotIndex}-${currentDisplaySrc || 'empty'}`
    : '';

  const currentDisplayMediaType: 'image' | 'video' | undefined =
    currentDisplayIsVideo ? 'video' : activeShot?.media_type ?? currentScene?.media_type;

  useLayoutEffect(() => {
    if (!currentFrameKey) {
      setStageState(null);
      return;
    }
    const incoming: StageFrameSnapshot = {
      key: currentFrameKey,
      src: currentDisplaySrc,
      mediaType: currentDisplayMediaType,
      alt: currentDisplayAlt,
      filename: currentDisplayFilename,
      motionClass,
      backupKey: currentDisplayBackupKey,
      uploadKey: currentDisplayUploadKey,
    };
    setStageState((prev) => {
      if (!prev) {
        return { active: incoming, outgoing: null, shouldFadeIn: false };
      }
      if (prev.active.key === incoming.key) {
        if (
          prev.active.src === incoming.src &&
          prev.active.mediaType === incoming.mediaType &&
          prev.active.alt === incoming.alt &&
          prev.active.motionClass === incoming.motionClass
        ) {
          return prev;
        }
        return { ...prev, active: incoming };
      }
      return {
        active: incoming,
        outgoing: prev.active,
        shouldFadeIn: true,
      };
    });
  }, [currentFrameKey, currentDisplaySrc, currentDisplayMediaType, currentDisplayAlt, currentDisplayFilename, motionClass]);

  useEffect(() => {
    const outKey = stageState?.outgoing?.key;
    if (!outKey) return;
    const tid = window.setTimeout(() => {
      setStageState((prev) =>
        prev && prev.outgoing?.key === outKey ? { ...prev, outgoing: null } : prev,
      );
    }, 900);
    return () => window.clearTimeout(tid);
  }, [stageState?.outgoing?.key]);

  if (!currentScene) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-10 text-center max-w-lg mx-auto space-y-3">
        <div className="w-10 h-10 rounded-lg bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
          <Play className="w-5 h-5" />
        </div>
        <h2 className="text-base font-semibold text-slate-900">
          Belum ada adegan untuk dipratinjau
        </h2>
        <p className="text-xs text-slate-500 leading-relaxed">
          Buat cerita dari idemu di Langkah 01 terlebih dahulu agar kamu bisa menguji pratinjau video interaktif di sini.
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={() => onGoToStep('story')}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
          >
            <span>← Buat Cerita di Langkah 01</span>
          </button>
        </div>
      </section>
    );
  }

  const isVertical = project.aspect_ratio === '9:16';

  return (
    <div className="space-y-8">
      {/* Interactive Video Stage */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-100">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              04. Pratinjau Video Interaktif ({isVertical ? '9:16 Vertikal' : '16:9 Horizontal'})
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Uji ritme gerakan kamera, transisi halus antar gambar, badge konteks pojok kiri atas, watermark kanan atas, subtitle bawah, dan percabangan pilihan sebelum merender MP4.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onGoToStep('render')}
            className="px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Lanjut ke Render MP4 &amp; Publish →
          </button>
        </div>

        {/* Video Frame */}
        <div
          className={`relative overflow-hidden rounded-xl bg-slate-950 border border-slate-900 select-none ${
            isVertical
              ? 'aspect-[9/16] w-full max-w-[340px] mx-auto'
              : 'aspect-video w-full'
          }`}
        >
          {stageState?.outgoing && (
            <div
              key={stageState.outgoing.key}
              className="absolute inset-0 z-0 w-full h-full pointer-events-none animate-shot-crossfade-out"
            >
              <div
                className={`w-full h-full ${stageState.outgoing.motionClass} ${!isPlaying ? 'kb-paused' : ''}`}
              >
                <SceneThumbnail
                  src={stageState.outgoing.src}
                  mediaType={stageState.outgoing.mediaType}
                  alt={stageState.outgoing.alt}
                  filename={stageState.outgoing.filename}
                  backupKey={stageState.outgoing.backupKey}
                  uploadKey={stageState.outgoing.uploadKey}
                  className="w-full h-full"
                />
              </div>
            </div>
          )}
          {stageState?.active && (
            <div
              key={stageState.active.key}
              className={`absolute inset-0 z-10 w-full h-full ${stageState.shouldFadeIn ? 'animate-shot-crossfade' : ''}`}
            >
              <div
                className={`w-full h-full ${stageState.active.motionClass} ${!isPlaying ? 'kb-paused' : ''}`}
              >
                <SceneThumbnail
                  src={stageState.active.src}
                  mediaType={stageState.active.mediaType}
                  alt={stageState.active.alt}
                  filename={stageState.active.filename}
                  backupKey={stageState.active.backupKey}
                  uploadKey={stageState.active.uploadKey}
                  className="w-full h-full"
                />
              </div>
            </div>
          )}

          {/* Contrast scrim for top & bottom overlays */}
          <div className="pointer-events-none absolute inset-0 z-20 bg-gradient-to-b from-black/45 via-transparent to-black/80" />

          {/* Top-left context badge */}
          {currentScene?.badge && (
            <div
              dir={project.language === 'ar' ? 'rtl' : 'ltr'}
              className="absolute top-4 left-4 z-20 bg-slate-950/80 text-white text-xs sm:text-sm font-medium px-3 py-1.5 rounded-md border border-white/15"
            >
              {currentScene.badge}
            </div>
          )}

          {/* Top-right channel watermark */}
          {project.channel_watermark && (
            <div className="absolute top-4 right-4 z-20 bg-slate-950/55 text-white/90 text-xs font-mono px-2.5 py-1 rounded">
              {project.channel_watermark}
            </div>
          )}

          {/* Interactive Choice Overlay (Detour-and-Merge) */}
          {awaitingChoice && currentScene?.interactive_choice.enabled && (
            <div className="absolute inset-0 z-30 bg-slate-950/75 flex items-center justify-center p-6">
              <div
                dir={project.language === 'ar' ? 'rtl' : 'ltr'}
                className="w-full max-w-xl bg-white rounded-xl p-6 space-y-4 shadow-xl"
              >
                <div className="flex items-center gap-2 text-xs font-medium text-amber-700">
                  <GitBranch className="w-4 h-4" />
                  <span>Pilihan Panel Interaktif (Detour-and-Merge)</span>
                </div>
                <h3 className="text-lg font-semibold text-slate-900">
                  {currentScene.interactive_choice.prompt_question}
                </h3>
                <div className="space-y-2.5">
                  {currentScene.interactive_choice.options.map((opt) => (
                    <button
                      key={opt.option_id}
                      type="button"
                      onClick={() => handleSelectChoice(opt)}
                      className="w-full text-start px-4 py-3 rounded-lg border border-slate-200 hover:border-slate-900 hover:bg-slate-50 transition-colors"
                    >
                      <div className="text-sm font-medium text-slate-900">
                        {opt.label}
                      </div>
                      <div
                        dir="ltr"
                        className="text-xs font-mono text-slate-500 mt-1"
                      >
                        Cabang: {opt.detour_scene_id} → menyatu ke{' '}
                        {opt.merges_back_to}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Finished overlay */}
          {finished && (
            <div className="absolute inset-0 z-30 bg-slate-950/75 flex items-center justify-center p-6">
              <div className="text-center space-y-4 max-w-md">
                <p className="text-white text-lg font-semibold">
                  Pratinjau Cerita Selesai
                </p>
                <p className="text-slate-300 text-sm">
                  Jalur yang dilalui:{' '}
                  <span className="font-mono text-amber-300">
                    {visitedPath.join(' → ')}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={handleRestart}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-950 bg-white hover:bg-slate-100 rounded-lg transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>Putar Ulang & Coba Cabang Lain</span>
                </button>
              </div>
            </div>
          )}

          {/* Bottom Subtitle Bar */}
          {currentLine && !awaitingChoice && !finished && (
            <div
              className={`absolute z-20 flex justify-center ${
                isVertical ? 'bottom-8 inset-x-3' : 'bottom-5 inset-x-4 sm:inset-x-10'
              }`}
            >
              <div
                dir={project.language === 'ar' ? 'rtl' : 'ltr'}
                className={`bg-slate-950/85 text-white rounded-lg text-center space-y-1 ${
                  isVertical ? 'w-full px-3.5 py-2.5' : 'max-w-3xl px-5 py-3'
                }`}
              >
                <div className="text-[11px] font-medium text-amber-300">
                  {speakerMeta?.name || SPEAKER_LABELS[currentLine.speaker]}
                </div>
                <p
                  className={`leading-snug font-medium ${
                    isVertical ? 'text-xs sm:text-sm' : 'text-sm sm:text-base'
                  }`}
                >
                  {stripVoExpressionTags(currentLine.text)}
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Transport Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (finished) {
                  handleRestart();
                } else {
                  setIsPlaying((p) => !p);
                }
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4" />
              )}
              <span>{isPlaying ? 'Jeda' : 'Putar Pratinjau'}</span>
            </button>

            <button
              type="button"
              onClick={advanceToNextStep}
              disabled={awaitingChoice || finished}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
            >
              <SkipForward className="w-3.5 h-3.5" />
              <span>Baris Berikutnya</span>
            </button>

            <button
              type="button"
              onClick={handleRestart}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Ulang</span>
            </button>

            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Aktifkan suara' : 'Bisukan suara'}
              className="p-2 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
            >
              {muted ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4" />
              )}
            </button>
          </div>

          {currentScene && (
            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2">
              <span className="font-mono text-slate-800">
                {currentScene.scene_id}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Baris{' '}
                <span className="font-mono tabular-nums text-slate-800">
                  {lineIndex + 1}/{currentScene.lines.length}
                </span>
              </span>
              {sceneShots.length > 1 && (
                <>
                  <span aria-hidden="true">·</span>
                  <div className="inline-flex items-center gap-1">
                    <Images className="w-3.5 h-3.5 text-slate-500" />
                    {sceneShots.map((shot, idx) => (
                      <button
                        key={shot.id}
                        type="button"
                        onClick={() => setShotIndex(idx)}
                        className={`px-1.5 py-0.5 rounded font-mono text-[11px] transition-colors ${
                          idx === shotIndex
                            ? 'bg-slate-900 text-white'
                            : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        }`}
                      >
                        {idx + 1}
                        {shot.speaker
                          ? `·${shot.speaker.replace('char_', '').toUpperCase()}`
                          : ''}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>{CAMERA_MOTION_LABELS[activeMotion]}</span>
              {activeSfxMeta && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-slate-700 font-medium">
                    SFX: {activeSfxMeta.label}
                  </span>
                </>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Detour-and-Merge Structural Map */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Peta Alur Cerita (Detour-and-Merge)
          </h3>
          <p className="text-sm text-slate-500 mt-0.5">
            Klik salah satu panel untuk langsung melompat ke adegan tersebut di pratinjau.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {project.hook_tts?.text?.trim() && (
            <div className="text-left p-4 rounded-lg border border-amber-300 bg-amber-50">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-mono font-semibold text-slate-900">HOOK</span>
                <span className="text-amber-700 font-medium">Pembuka · ±1,8 dtk</span>
              </div>
              {project.hook_tts.image_url && (
                <img
                  src={project.hook_tts.image_url}
                  alt="Gambar Hook Pembuka"
                  className="w-full aspect-[9/16] object-cover rounded-md mt-2 border border-amber-200"
                />
              )}
              <p className="text-sm font-medium text-slate-800 mt-1.5">Hook Pembuka</p>
              <p className="text-xs text-slate-700 mt-1 line-clamp-3">{project.hook_tts.text}</p>
            </div>
          )}
          {project.scenes.map((scene) => {
            const isActive = scene.scene_id === currentScene?.scene_id;
            const isVisited = visitedPath.includes(scene.scene_id);
            const imgCount = getSceneUploadedImages(scene).length;
            return (
              <button
                key={scene.scene_id}
                type="button"
                onClick={() => jumpToScene(scene.scene_id)}
                className={`text-left p-4 rounded-lg border transition-colors ${
                  isActive
                    ? 'border-slate-900 bg-slate-50'
                    : 'border-slate-200 hover:border-slate-400 bg-white'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-semibold text-slate-900">
                    {scene.scene_id}
                  </span>
                  <span
                    className={
                      scene.track === 'detour'
                        ? 'text-amber-700 font-medium'
                        : 'text-slate-600 font-medium'
                    }
                  >
                    {scene.track === 'detour' ? 'Cabang Detour' : 'Jalur Utama'}
                  </span>
                </div>
                <p className="text-sm font-medium text-slate-800 mt-1.5 line-clamp-1">
                  {scene.badge}
                </p>
                <p className="text-xs text-slate-500 mt-1 line-clamp-2">
                  {scene.lines[0]?.text || 'Belum ada baris VO'}
                </p>
                <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                  <span>
                    {scene.lines.length} VO · {imgCount} gambar
                  </span>
                  <span>
                    {isActive
                      ? 'Sedang diputar'
                      : isVisited
                        ? 'Sudah dilalui'
                        : 'Klik untuk lompat'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </section>
    </div>
  );
}
