import type { StoryProject, StoryScene } from '../types/project';

/**
 * CTA penutup ditulis Gemini sebagai baris VO terakhir pada adegan terakhir,
 * dan juga disimpan di project.story_cta. Helper ini mencari baris tersebut
 * dengan membandingkan teks, lalu bisa membuangnya dari data render.
 */

function normalize(text: string): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function wordSet(text: string): Set<string> {
  return new Set(normalize(text).split(' ').filter((w) => w.length > 2));
}

function isSameCta(lineText: string, storyCta: string): boolean {
  const a = normalize(lineText);
  const b = normalize(storyCta);
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const wa = wordSet(lineText);
  const wb = wordSet(storyCta);
  if (!wa.size || !wb.size) return false;
  let shared = 0;
  for (const w of wa) if (wb.has(w)) shared += 1;
  return shared / Math.min(wa.size, wb.size) >= 0.7;
}

function lastSceneOf(scenes: StoryScene[], sceneIds: string[]): StoryScene | undefined {
  const lastId = sceneIds[sceneIds.length - 1];
  return scenes.find((s) => s.scene_id === lastId);
}

/** Teks baris CTA di adegan terakhir, atau null jika tidak ditemukan. */
export function findCtaLine(project: StoryProject, sceneIds: string[]): string | null {
  const cta = project.story_cta || '';
  if (!cta.trim()) return null;
  const scene = lastSceneOf(project.scenes, sceneIds);
  const hit = (scene?.lines || []).find((l) => isSameCta(l.text, cta));
  return hit ? hit.text : null;
}

/**
 * Jika CTA disembunyikan, buang baris CTA dari adegan terakhir.
 * Suara dan subtitle baris itu ikut hilang karena dibangun dari data baris.
 */
export function applyCtaVisibility(
  project: StoryProject,
  sceneIds: string[],
  showCta: boolean,
): { project: StoryProject; selectedSceneIds: string[] } {
  if (showCta) return { project, selectedSceneIds: sceneIds };
  const cta = project.story_cta || '';
  const lastId = sceneIds[sceneIds.length - 1];
  if (!cta.trim() || !lastId) return { project, selectedSceneIds: sceneIds };

  let removedSceneId: string | null = null;
  const scenes = project.scenes.map((scene) => {
    if (scene.scene_id !== lastId) return scene;
    const kept = (scene.lines || []).filter((l) => !isSameCta(l.text, cta));
    if (kept.length === (scene.lines || []).length) return scene;
    if (kept.length === 0) {
      removedSceneId = scene.scene_id;
      return scene;
    }
    return { ...scene, lines: kept };
  });

  const selectedSceneIds = removedSceneId
    ? sceneIds.filter((id) => id !== removedSceneId)
    : sceneIds;
  return { project: { ...project, scenes }, selectedSceneIds };
}
