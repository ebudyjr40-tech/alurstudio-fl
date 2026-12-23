import type {
  ActiveStorySeries,
  CharacterMeta,
  LocationMeta,
  SequelEpisodeRecap,
  SequelTimeGapMode,
  StoryIdeaEpisode,
  StoryProject,
} from '../types/project';
import {
  buildEpisodeRecapFromProject,
  buildEpisodeStoryIdeaPrompt,
  detectSequelMultiDayGap,
  extractOutfitFromCharacterDna,
  getActiveCharacterIdsInProject,
  normalizeProject,
} from './projectHelpers';

const SEQUEL_ARCHIVE_STORAGE_KEY = 'alurstudio_sequel_archive_v1';
const SEQUEL_AUTOSAVE_ENABLED_KEY = 'alurstudio_sequel_autosave_enabled_v1';
const MAX_ARCHIVED_SERIES = 15;

export interface SequelEpisodeSnapshot {
  episode_number: number;
  episode_title: string;
  project_title: string;
  story_idea: string;
  scenes_count: number;
  saved_at: string;
  project_snapshot: StoryProject;
}

export interface SequelSeriesArchive {
  series_id: string;
  series_title: string;
  series_premise: string;
  total_episodes: number;
  last_episode: number;
  updated_at: string;
  episodes: StoryIdeaEpisode[];
  episode_recaps?: Record<number, SequelEpisodeRecap>;
  episode_snapshots: Record<number, SequelEpisodeSnapshot>;
  characters: CharacterMeta[];
  locations: LocationMeta[];
  voices: StoryProject['voices'];
  visual_style_anchor: string;
  aspect_ratio?: StoryProject['aspect_ratio'];
  language?: StoryProject['language'];
  narrative_mode?: StoryProject['narrative_mode'];
  delivery_style?: StoryProject['delivery_style'];
  include_narrator?: boolean;
  channel_watermark: string;
  vo_provider?: StoryProject['vo_provider'];
  elevenlabs_model_id?: string;
}

export function loadSequelAutoSaveEnabled(): boolean {
  try {
    const raw = localStorage.getItem(SEQUEL_AUTOSAVE_ENABLED_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function saveSequelAutoSaveEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(SEQUEL_AUTOSAVE_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

function cloneSnapshotSafely(
  project: StoryProject,
  stripInlineDataImages = false,
): StoryProject {
  const cloned = JSON.parse(JSON.stringify(project)) as StoryProject;
  if (stripInlineDataImages) {
    cloned.characters = (cloned.characters || []).map((c) => ({
      ...c,
      reference_sheet_url:
        c.reference_sheet_url?.startsWith('data:')
          ? undefined
          : c.reference_sheet_url,
    }));
    cloned.scenes = (cloned.scenes || []).map((s) => ({
      ...s,
      image_url: s.image_url?.startsWith('data:') ? undefined : s.image_url,
      extra_images: (s.extra_images || []).map((ex) => ({
        ...ex,
        image_url: ex.image_url?.startsWith('data:') ? undefined : ex.image_url,
      })),
    }));
  }
  return cloned;
}

export function loadSequelArchives(): SequelSeriesArchive[] {
  try {
    const raw = localStorage.getItem(SEQUEL_ARCHIVE_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SequelSeriesArchive =>
        Boolean(
          item &&
            typeof item === 'object' &&
            typeof item.series_id === 'string' &&
            typeof item.series_title === 'string' &&
            Array.isArray(item.episodes),
        ),
    );
  } catch {
    return [];
  }
}

function persistSequelArchives(archives: SequelSeriesArchive[]): SequelSeriesArchive[] {
  const trimmed = archives.slice(0, MAX_ARCHIVED_SERIES);
  try {
    localStorage.setItem(SEQUEL_ARCHIVE_STORAGE_KEY, JSON.stringify(trimmed));
    return trimmed;
  } catch {
    // Retry once stripping inline base64 images so metadata, scripts & DNA still survive quota limits
    const compacted = trimmed.map((entry) => {
      const nextSnaps: Record<number, SequelEpisodeSnapshot> = {};
      for (const [epKey, snap] of Object.entries(entry.episode_snapshots || {})) {
        const epNum = Number(epKey);
        if (!snap?.project_snapshot) continue;
        nextSnaps[epNum] = {
          ...snap,
          project_snapshot: cloneSnapshotSafely(snap.project_snapshot, true),
        };
      }
      return {
        ...entry,
        characters: (entry.characters || []).map((c) => ({
          ...c,
          reference_sheet_url: c.reference_sheet_url?.startsWith('data:')
            ? undefined
            : c.reference_sheet_url,
        })),
        episode_snapshots: nextSnaps,
      };
    });
    try {
      localStorage.setItem(SEQUEL_ARCHIVE_STORAGE_KEY, JSON.stringify(compacted));
      return compacted;
    } catch {
      return trimmed;
    }
  }
}

export function saveProjectToSequelArchive(
  project: StoryProject,
): SequelSeriesArchive[] {
  const series = project.active_series;
  if (!series || !Array.isArray(series.episodes) || series.episodes.length < 2) {
    return loadSequelArchives();
  }

  const seriesId =
    series.series_id?.trim() ||
    `series_${series.series_title.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
  const currentEp = Math.max(1, series.current_episode || 1);
  const currentEpMeta =
    series.episodes.find((e) => e.episode_number === currentEp) ||
    series.episodes[0];

  const existingList = loadSequelArchives();
  const prev = existingList.find((a) => a.series_id === seriesId);
  const nowIso = new Date().toISOString();

  const existingSnapshots: Record<number, SequelEpisodeSnapshot> = {
    ...(prev?.episode_snapshots || {}),
  };

  const nextRecaps: Record<number, SequelEpisodeRecap> = {
    ...(prev?.episode_recaps || {}),
    ...(series.episode_recaps || {}),
  };
  if (project.scenes && project.scenes.length > 0) {
    const computedRecap = buildEpisodeRecapFromProject(project, currentEp);
    if (computedRecap) {
      nextRecaps[currentEp] = computedRecap;
    }
  }

  const hasMeaningfulEpisodeData =
    (project.scenes && project.scenes.length > 0) ||
    Boolean((project.story_idea || '').trim()) ||
    Boolean((project.hook_tts?.text || '').trim());

  if (hasMeaningfulEpisodeData) {
    existingSnapshots[currentEp] = {
      episode_number: currentEp,
      episode_title:
        currentEpMeta?.episode_title || `Episode ${currentEp}`,
      project_title:
        project.project_title || `${series.series_title} — Ep ${currentEp}`,
      story_idea: project.story_idea || '',
      scenes_count: project.scenes?.length || 0,
      saved_at: nowIso,
      project_snapshot: cloneSnapshotSafely(
        {
          ...project,
          active_series: {
            ...series,
            episode_recaps: nextRecaps,
          },
        },
        false,
      ),
    };
  }

  const updatedEntry: SequelSeriesArchive = {
    series_id: seriesId,
    series_title: series.series_title,
    series_premise: series.series_premise,
    total_episodes: series.episodes.length,
    last_episode: currentEp,
    updated_at: nowIso,
    episodes: series.episodes,
    episode_recaps: nextRecaps,
    episode_snapshots: existingSnapshots,
    characters:
      project.characters && project.characters.length > 0
        ? JSON.parse(JSON.stringify(project.characters))
        : prev?.characters || [],
    locations:
      project.locations && project.locations.length > 0
        ? JSON.parse(JSON.stringify(project.locations))
        : prev?.locations || [],
    voices: project.voices || prev?.voices || { char_a: '', char_b: '' },
    visual_style_anchor:
      project.visual_style_anchor || prev?.visual_style_anchor || '',
    aspect_ratio: project.aspect_ratio || prev?.aspect_ratio || '16:9',
    language: project.language || prev?.language || 'id',
    narrative_mode: project.narrative_mode || prev?.narrative_mode || 'auto',
    delivery_style: project.delivery_style || prev?.delivery_style || 'auto',
    include_narrator: project.include_narrator ?? prev?.include_narrator ?? true,
    channel_watermark:
      project.channel_watermark || prev?.channel_watermark || '',
    vo_provider: project.vo_provider || prev?.vo_provider || 'edge_tts',
    elevenlabs_model_id:
      project.elevenlabs_model_id || prev?.elevenlabs_model_id,
  };

  const nextList = [
    updatedEntry,
    ...existingList.filter((a) => a.series_id !== seriesId),
  ];
  return persistSequelArchives(nextList);
}

export function deleteSequelArchive(seriesId: string): SequelSeriesArchive[] {
  const next = loadSequelArchives().filter((a) => a.series_id !== seriesId);
  return persistSequelArchives(next);
}

export function buildMergedRecapsFromArchive(
  archive: SequelSeriesArchive,
): Record<number, SequelEpisodeRecap> {
  const merged: Record<number, SequelEpisodeRecap> = {
    ...(archive.episode_recaps || {}),
  };
  for (const [epKey, snap] of Object.entries(archive.episode_snapshots || {})) {
    const epNum = Number(epKey);
    if (!Number.isFinite(epNum) || !snap?.project_snapshot) continue;
    if (!merged[epNum] && snap.project_snapshot.scenes?.length > 0) {
      const recap = buildEpisodeRecapFromProject(snap.project_snapshot, epNum);
      if (recap) merged[epNum] = recap;
    }
  }
  return merged;
}

export function buildRestoredProjectFromArchive(
  archive: SequelSeriesArchive,
  targetEpisodeNumber?: number,
  mode: 'restore_episode' | 'next_episode' = 'restore_episode',
): StoryProject {
  const epNumbersWithSnapshots = Object.keys(archive.episode_snapshots || {})
    .map((n) => Number(n))
    .filter((n) => Number.isFinite(n) && n > 0)
    .sort((a, b) => b - a);

  const resolvedEpNum =
    targetEpisodeNumber ||
    (mode === 'restore_episode'
      ? epNumbersWithSnapshots[0] || archive.last_episode || 1
      : Math.min(
          archive.total_episodes,
          (epNumbersWithSnapshots[0] || archive.last_episode || 1) + 1,
        ));

  const mergedRecaps = buildMergedRecapsFromArchive(archive);

  const targetMeta =
    archive.episodes.find((e) => e.episode_number === resolvedEpNum) ||
    archive.episodes[0];
  const resolvedTimeGap: SequelTimeGapMode =
    resolvedEpNum > 1 &&
    targetMeta &&
    detectSequelMultiDayGap(`${targetMeta.episode_title} ${targetMeta.summary}`)
      ? 'multi_day'
      : 'same_day';
  const shouldLockOutfitAndLocation =
    resolvedEpNum <= 1 || resolvedTimeGap !== 'multi_day';

  const activeSeries: ActiveStorySeries = {
    series_id: archive.series_id,
    series_title: archive.series_title,
    series_premise: archive.series_premise,
    total_episodes: archive.episodes.length,
    current_episode: resolvedEpNum,
    episodes: archive.episodes,
    ...(Object.keys(mergedRecaps).length > 0
      ? { episode_recaps: mergedRecaps }
      : {}),
    ...(resolvedEpNum > 1 ? { sequel_time_gap: resolvedTimeGap } : {}),
  };

  const existingSnap = archive.episode_snapshots?.[resolvedEpNum];
  if (mode === 'restore_episode' && existingSnap?.project_snapshot) {
    return normalizeProject({
      ...existingSnap.project_snapshot,
      active_series: activeSeries,
    });
  }

  // Build clean next-episode workspace carrying over locked characters, locations & visual style
  const prevEpSnap =
    resolvedEpNum > 1
      ? archive.episode_snapshots?.[resolvedEpNum - 1]?.project_snapshot
      : undefined;
  const latestSnap =
    prevEpSnap ||
    (epNumbersWithSnapshots.length > 0
      ? archive.episode_snapshots?.[epNumbersWithSnapshots[0]]?.project_snapshot
      : undefined);

  const resolvedVoices =
    latestSnap?.voices && Object.keys(latestSnap.voices).length > 0
      ? latestSnap.voices
      : archive.voices;

  const baseChars =
    latestSnap?.characters && latestSnap.characters.length > 0
      ? latestSnap.characters
      : archive.characters;
  const usedInLatestSnap =
    latestSnap?.scenes && latestSnap.scenes.length > 0
      ? getActiveCharacterIdsInProject(latestSnap)
      : null;
  const lockedChars: CharacterMeta[] = (baseChars || []).map((ch) => {
    const resolvedOutfit =
      (ch.outfit_dna || '').trim() ||
      extractOutfitFromCharacterDna(ch.visual_bible || '');
    const hasCustomName = Boolean(
      ch.name?.trim() && !/^Tokoh\s+[A-D]$/i.test(ch.name.trim()),
    );
    const isActiveCast = usedInLatestSnap
      ? usedInLatestSnap.has(ch.id) ||
        ch.id === 'char_a' ||
        ch.id === 'char_b' ||
        Boolean(ch.dna_locked && hasCustomName)
      : Boolean(ch.visual_bible?.trim()) || hasCustomName || Boolean(ch.dna_locked);
    return {
      ...ch,
      outfit_dna: isActiveCast ? resolvedOutfit : '',
      dna_locked: isActiveCast,
      outfit_locked: isActiveCast ? shouldLockOutfitAndLocation : false,
      voice_locked:
        isActiveCast &&
        (Boolean(resolvedVoices?.[ch.id] || ch.edge_voice) || Boolean(ch.voice_locked)),
    };
  });

  const baseLocs =
    latestSnap?.locations && latestSnap.locations.length > 0
      ? latestSnap.locations
      : archive.locations;
  const lockedLocs: LocationMeta[] = (baseLocs || []).map((loc) => ({
    ...loc,
    dna_locked: shouldLockOutfitAndLocation
      ? Boolean(loc.environment_dna?.trim()) || Boolean(loc.name?.trim())
      : false,
    weather_locked: shouldLockOutfitAndLocation
      ? loc.weather_locked !== false
      : false,
  }));

  const epTitle = targetMeta
    ? `${archive.series_title} — Ep ${resolvedEpNum}: ${targetMeta.episode_title}`
    : `${archive.series_title} — Episode ${resolvedEpNum}`;

  return normalizeProject({
    project_title: epTitle,
    story_idea: buildEpisodeStoryIdeaPrompt(
      archive.series_title,
      archive.series_premise,
      archive.episodes,
      resolvedEpNum,
      mergedRecaps,
      resolvedTimeGap,
    ),
    active_series: activeSeries,
    narrative_mode: archive.narrative_mode || 'auto',
    delivery_style: archive.delivery_style || 'auto',
    include_narrator: archive.include_narrator ?? true,
    channel_watermark: archive.channel_watermark || '',
    visual_style_anchor: archive.visual_style_anchor || '',
    aspect_ratio: archive.aspect_ratio || '16:9',
    language: archive.language || 'id',
    vo_provider: archive.vo_provider || 'edge_tts',
    elevenlabs_model_id: archive.elevenlabs_model_id,
    ...(latestSnap?.narrator_voice
      ? { narrator_voice: latestSnap.narrator_voice }
      : {}),
    auto_inject_locked_dna: true,
    auto_inject_locked_location: shouldLockOutfitAndLocation,
    voices: resolvedVoices || archive.voices || { char_a: '', char_b: '' },
    characters: lockedChars,
    locations: lockedLocs,
    scenes: [],
  });
}
