/**
 * G'MIC Film LUTs 开源目录（MIT — YahiaAngelo/Film-Luts）
 * 按需拉取 .cube，缩略图使用官方 JPG 预览
 */

import { parseCubeFile } from './lutCubeParser';
import { getCachedLut, setCachedLut, type Lut3DData } from './lut3dCore';

const FILM_LUTS_BASE =
  'https://raw.githubusercontent.com/YahiaAngelo/Film-Luts/main/';
const CATALOG_URL = '/luts/film_luts.json';

export interface FilmLutEntry {
  name: string;
  lut_file: string;
  category: string;
  thumbnail: string;
}

export interface LutBuiltinPreset {
  id: string;
  name: string;
  categoryId: string;
  accent: string;
  lutFile: string;
  thumbnailUrl: string;
}

export interface LutPresetCategory {
  id: string;
  label: string;
}

export const LUT_PRESET_CATEGORIES: LutPresetCategory[] = [
  { id: 'recent', label: '最近' },
  { id: 'recommended', label: '推荐' },
  { id: 'bw', label: '黑白' },
  { id: 'classic-neg', label: '经典负片' },
  { id: 'slide', label: '彩色幻灯片' },
  { id: 'fuji', label: '富士 X-Trans' },
  { id: 'kodak', label: '柯达' },
  { id: 'polaroid', label: '宝丽来' },
  { id: 'cinema', label: '电影' },
];

const CATEGORY_MAP: Record<string, string> = {
  Print: 'cinema',
  'Negative Old': 'classic-neg',
  'Negative New': 'classic-neg',
  'Negative Color': 'classic-neg',
  Bw: 'bw',
  Colorslide: 'slide',
  Fujixtransiii: 'fuji',
  'Instant Pro': 'polaroid',
  'Instant Consumer': 'polaroid',
};

const RECOMMENDED_IDS = new Set([
  'print_kodak_2383_cuspclip',
  'print_fuji_3510_cuspclip',
  'colorslide_fuji_velvia_50',
  'colorslide_kodak_kodachrome_64',
  'negative_old_kodak_portra_400_nc',
  'negative_old_kodak_portra_160_vc',
  'colorslide_fuji_provia_100f',
  'negative_new_kodak_tri-x_400_++',
  'colorslide_polaroid_690',
  'fujixtransiii_fuji_xtrans_iii_classic_chrome',
  'print_kodak_2393_cuspclip',
  'negative_new_fuji_400h',
]);

const ACCENT_PALETTE = [
  '#f97316', '#14b8a6', '#6366f1', '#f472b6', '#eab308',
  '#38bdf8', '#10b981', '#a78bfa', '#ef4444', '#84cc16',
];

let catalogPromise: Promise<FilmLutEntry[]> | null = null;
let presetList: LutBuiltinPreset[] | null = null;

function slugFromLutFile(lutFile: string): string {
  return lutFile
    .replace(/^luts\//, '')
    .replace(/\.cube$/i, '')
    .replace(/[/\\]/g, '_')
    .replace(/[^a-zA-Z0-9_+-]+/g, '_');
}

function accentForId(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return ACCENT_PALETTE[h % ACCENT_PALETTE.length];
}

function mapEntry(entry: FilmLutEntry): LutBuiltinPreset {
  const id = slugFromLutFile(entry.lut_file);
  const mapped = CATEGORY_MAP[entry.category.trim()] ?? 'recommended';
  const nameLower = entry.name.toLowerCase();
  let categoryId = mapped;
  if (nameLower.includes('kodak') && entry.category !== 'Bw') categoryId = 'kodak';
  else if (nameLower.includes('polaroid') || nameLower.includes('instax')) categoryId = 'polaroid';
  else if (nameLower.includes('fuji') && mapped === 'recommended') categoryId = 'fuji';

  return {
    id,
    name: entry.name,
    categoryId,
    accent: accentForId(id),
    lutFile: entry.lut_file,
    thumbnailUrl: `${FILM_LUTS_BASE}${entry.thumbnail}`,
  };
}

export async function loadFilmLutCatalog(): Promise<LutBuiltinPreset[]> {
  if (presetList) return presetList;
  if (!catalogPromise) {
    catalogPromise = fetch(CATALOG_URL, { cache: 'force-cache' })
      .then((r) => {
        if (!r.ok) throw new Error(`LUT 目录加载失败: ${r.status}`);
        return r.json() as Promise<{ filmLUTs: FilmLutEntry[] }>;
      })
      .then((data) => data.filmLUTs ?? []);
  }
  const entries = await catalogPromise;
  const none: LutBuiltinPreset = {
    id: 'none',
    name: '原图',
    categoryId: 'recommended',
    accent: '#9ca3af',
    lutFile: '',
    thumbnailUrl: '',
  };
  presetList = [none, ...entries.map(mapEntry)];
  return presetList;
}

export function getCachedPresetList(): LutBuiltinPreset[] {
  return presetList ?? [];
}

export function getLutPresetById(id: string): LutBuiltinPreset | undefined {
  return getCachedPresetList().find((p) => p.id === id);
}

export function getPresetsForCategory(
  categoryId: string,
  recentIds: string[] = [],
): LutBuiltinPreset[] {
  const all = getCachedPresetList();
  if (!all.length) return [];

  if (categoryId === 'recent') {
    const recent = recentIds
      .map((id) => getLutPresetById(id))
      .filter((p): p is LutBuiltinPreset => !!p && p.id !== 'none');
    if (recent.length) return recent;
    return all.filter((p) => RECOMMENDED_IDS.has(p.id)).slice(0, 9);
  }
  if (categoryId === 'recommended') {
    const picked = all.filter((p) => RECOMMENDED_IDS.has(p.id));
    const list = picked.length ? picked : all.filter((p) => p.id !== 'none').slice(0, 12);
    return [all[0], ...list.filter((p) => p.id !== 'none')];
  }
  const none = all.find((p) => p.id === 'none');
  const items = all.filter((p) => p.categoryId === categoryId && p.id !== 'none');
  return none ? [none, ...items] : items;
}

const RECENT_KEY = 'qiaodoumayi_lut_recent';

export function loadRecentLutPresetIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string').slice(0, 12) : [];
  } catch {
    return [];
  }
}

export function pushRecentLutPresetId(id: string): string[] {
  if (!id || id === 'none') return loadRecentLutPresetIds();
  const prev = loadRecentLutPresetIds().filter((x) => x !== id);
  const next = [id, ...prev].slice(0, 12);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
  return next;
}

const loadingPromises = new Map<string, Promise<Lut3DData | null>>();

/** 按需拉取并缓存 .cube */
export async function ensureLutDataForPreset(presetId: string): Promise<Lut3DData | null> {
  if (!presetId || presetId === 'none') return null;

  const cached = getCachedLut(presetId);
  if (cached) return cached;

  const existing = loadingPromises.get(presetId);
  if (existing) return existing;

  const preset = getLutPresetById(presetId);
  if (!preset?.lutFile) return null;

  const promise = fetch(`${FILM_LUTS_BASE}${preset.lutFile}`, { cache: 'force-cache' })
    .then(async (res) => {
      if (!res.ok) throw new Error(`LUT 下载失败: ${res.status}`);
      const text = await res.text();
      const lut = parseCubeFile(text);
      setCachedLut(presetId, lut);
      return lut;
    })
    .catch((e) => {
      console.warn('[lutFilmCatalog] 加载 LUT 失败:', presetId, e);
      return null;
    })
    .finally(() => {
      loadingPromises.delete(presetId);
    });

  loadingPromises.set(presetId, promise);
  return promise;
}

export function getPresetThumbnail(preset: LutBuiltinPreset): string {
  return preset.thumbnailUrl || '';
}
