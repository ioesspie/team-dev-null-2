import type { FestivalLayout } from '../types/festival';

export interface RecentProject {
  id: string;
  name: string;
  updatedAt: number;
  stagesCount: number;
  fencesCount: number;
  adSpotsCount: number;
  layout: FestivalLayout;
}

const STORAGE_KEY = 'hackstage_recent_projects_v1';
const MAX_RECENTS = 8;

export function loadRecents(): RecentProject[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveRecentProject(name: string, layout: FestivalLayout): RecentProject[] {
  const existing = loadRecents();
  const entry: RecentProject = {
    id: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${Date.now()}`,
    name,
    updatedAt: Date.now(),
    stagesCount: layout.stages.length,
    fencesCount: layout.fences.length,
    adSpotsCount: layout.ad_spots.length,
    layout: JSON.parse(JSON.stringify(layout)),
  };

  // Deduplicate by name so updating the same project moves it to the top
  const filtered = existing.filter((r) => r.name !== name);
  const next = [entry, ...filtered].slice(0, MAX_RECENTS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

export function removeRecentProject(id: string): RecentProject[] {
  const next = loadRecents().filter((r) => r.id !== id);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}
