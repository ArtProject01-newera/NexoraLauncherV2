import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import type { GameInstanceRecord } from './server-launch';
import type { InstalledModView } from './server-mods';
import { GPU_PROFILES, type GpuProfile } from './server-renderers';
import { requestWithKeepAlive } from './server-downloads';
import type { WebLauncherUiStore } from './server-launcher-ui';

export const MODRINTH_SHADER_API_BASE = 'https://api.modrinth.com/v2';
export const ALLOWED_SHADER_DOWNLOAD_HOSTS = new Set([
  'api.modrinth.com',
  'cdn.modrinth.com',
  'api.curseforge.com',
  'edge.forgecdn.net',
  'mediafilez.forgecdn.net',
]);

const USER_AGENT = 'NexoraLauncher/2.0 (official-modrinth-shader-service)';
const MAX_SHADER_BYTES = 60 * 1024 * 1024; // 60 MB
const SHADER_LOADER_TAGS = new Set(['iris', 'optifine', 'oculus', 'canvas', 'vanilla']);
const SHADER_FILE_EXTENSIONS = ['.vsh', '.fsh', '.gsh', '.csh', '.glsl'];

export type ShaderLoaderKey = 'iris' | 'optifine' | 'oculus' | 'canvas' | 'vanilla';
export type ShaderSortKey = 'follows' | 'downloads' | 'newest' | 'updated' | 'relevance';

export interface ShaderSearchItem {
  source: 'modrinth' | 'curseforge';
  kind: 'shader';
  projectId: string;
  slug: string;
  name: string;
  developer: string;
  description: string;
  latestVersion: string | null;
  gameVersions: string[];
  loaders: string[];
  downloads: number;
  follows: number;
  license: string | null;
  iconUrl: string | null;
  projectUrl: string;
  categories: string[];
  dateModified: string | null;
  dateCreated: string | null;
}

export interface ShaderProjectDetail {
  id: string;
  slug: string;
  projectType: 'shader';
  title: string;
  description: string;
  body: string;
  categories: string[];
  loaders: string[];
  gameVersions: string[];
  downloads: number;
  followers: number;
  updated: string | null;
  published: string | null;
  license: string | null;
  iconUrl: string | null;
  sourceUrl: string | null;
  issuesUrl: string | null;
  wikiUrl: string | null;
  clientSide: string | null;
  serverSide: string | null;
  projectUrl: string;
  gallery: Array<{
    url: string;
    title: string | null;
    description: string | null;
    featured: boolean;
  }>;
}

export interface ShaderVersionItem {
  versionId: string;
  name: string;
  versionNumber: string;
  versionType: string;
  gameVersions: string[];
  loaders: string[];
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha1: string | null;
  sha512: string | null;
  datePublished: string | null;
  changelog: string | null;
  primary: boolean;
}

export interface ShaderLoaderDetection {
  detectedLoader: 'iris' | 'oculus' | 'optifine' | 'conflict' | 'none';
  detectedLoaderLabel: string;
  hasIris: boolean;
  hasOculus: boolean;
  hasSodium: boolean;
  hasEmbeddium: boolean;
  hasOptiFine: boolean;
  matchedFiles: {
    iris: string[];
    oculus: string[];
    optifine: string[];
    sodium: string[];
    embeddium: string[];
  };
  canActivateShaders: boolean;
  warning: string | null;
  recommendedLoader: {
    id: 'iris' | 'oculus' | 'optifine';
    label: string;
    modrinthProjectId: string | null;
    supportedGameLoader: string;
    requiresSodium: boolean;
    installUrl: string;
    note: string;
  } | null;
}

export interface ShaderZipValidationResult {
  validStructure: boolean;
  rejectionReason: string | null;
  hasProperties: boolean;
  rootPrefix: string;
  stageCounts: { vsh: number; fsh: number; gsh: number; csh: number; glsl: number };
  profiles: Array<{ name: string; raw: string; values: Record<string, string> }>;
  optionKeys: string[];
  iconDataUrl: string | null;
  entryCount: number;
}

export interface ShaderDownloadJob {
  id: string;
  instanceId: string;
  instanceName: string;
  projectId: string | null;
  versionId: string | null;
  title: string;
  fileName: string;
  downloadUrl: string;
  source: 'modrinth' | 'curseforge';
  expectedSizeBytes: number;
  expectedSha1: string | null;
  expectedSha512: string | null;
  actualSha1: string | null;
  actualSha512: string | null;
  bytesDone: number;
  bytesTotal: number;
  speedBytesPerSec: number;
  progress: number;
  status: 'queued' | 'downloading' | 'verifying' | 'paused' | 'completed' | 'failed' | 'cancelled';
  supportsResume: boolean;
  checksumVerified: boolean;
  error: string | null;
  savedPath: string | null;
  createdAt: string;
  updatedAt: string;
}

// ============================================================================
// SAFE HELPERS & CACHE
// ============================================================================

const shaderCache = new Map<string, { expiresAt: number; value: unknown }>();
const CACHE_TTL_MS = 180_000;
const CACHE_MAX = 100;

function getCache<T>(key: string): T | null {
  const hit = shaderCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    shaderCache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setCache(key: string, value: unknown, ttlMs = CACHE_TTL_MS): void {
  if (shaderCache.size >= CACHE_MAX) {
    const first = shaderCache.keys().next().value;
    if (first !== undefined) shaderCache.delete(first);
  }
  shaderCache.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

export function sanitizeShaderZipName(name: string): string | null {
  const trimmed = name.trim();
  const base = path.basename(trimmed);
  if (
    !base ||
    base !== trimmed ||
    base.includes('..') ||
    base.includes('\0') ||
    base.includes('/') ||
    base.includes('\\')
  ) {
    return null;
  }
  if (!/^[a-zA-Z0-9._+() -]{1,180}$/.test(base)) {
    return null;
  }
  return base;
}

export function confineShaderPath(baseDir: string, fileName: string): string | null {
  const safe = sanitizeShaderZipName(fileName);
  if (!safe) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safe);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) return null;
  return resolvedTarget;
}

function normalizeSort(sort?: string): ShaderSortKey {
  if (sort === 'follows' || sort === 'downloads' || sort === 'newest' || sort === 'updated' || sort === 'relevance') {
    return sort;
  }
  return 'downloads';
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

// ============================================================================
// MODRINTH SHADER API (strictly project_type:shader)
// ============================================================================

export async function searchModrinthShadersPaged(params: {
  query?: string;
  mcVersion?: string;
  loader?: string;
  category?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}): Promise<{
  items: ShaderSearchItem[];
  totalHits: number;
  offset: number;
  limit: number;
  effectiveLoaderFilter: string | null;
  loaderFilterNote: string | null;
}> {
  const facets: string[][] = [['project_type:shader']];
  const mcVersion = params.mcVersion?.trim() || '';
  if (mcVersion && mcVersion.toLowerCase() !== 'semua' && mcVersion.toLowerCase() !== 'all') {
    facets.push([`versions:${mcVersion}`]);
  }

  const rawLoader = params.loader?.trim().toLowerCase() || '';
  let effectiveLoaderFilter: string | null = null;
  let loaderFilterNote: string | null = null;

  if (rawLoader && rawLoader !== 'all' && rawLoader !== 'semua') {
    if (rawLoader === 'oculus') {
      // Modrinth indexes shaderpacks under "iris" rather than "oculus" (Oculus is the Forge/NeoForge port of Iris).
      facets.push(['categories:iris']);
      effectiveLoaderFilter = 'iris';
      loaderFilterNote = 'Oculus memakai format shader yang sama dengan Iris; menampilkan shader kompatibel Iris/Oculus dari Modrinth.';
    } else if (SHADER_LOADER_TAGS.has(rawLoader)) {
      facets.push([`categories:${rawLoader}`]);
      effectiveLoaderFilter = rawLoader;
    }
  }

  const catNorm = params.category?.trim().toLowerCase() || '';
  if (catNorm && catNorm !== 'all' && catNorm !== 'semua' && /^[a-z0-9_+-]{2,40}$/.test(catNorm)) {
    facets.push([`categories:${catNorm}`]);
  }

  const limit = Math.min(Math.max(Math.floor(params.limit || 12), 1), 25);
  const offset = Math.max(0, Math.min(5000, Math.floor(params.offset || 0)));
  const index = normalizeSort(params.sort);

  const url = new URL(`${MODRINTH_SHADER_API_BASE}/search`);
  url.searchParams.set('query', (params.query || '').trim());
  url.searchParams.set('facets', JSON.stringify(facets));
  url.searchParams.set('limit', String(limit));
  url.searchParams.set('offset', String(offset));
  url.searchParams.set('index', index);

  const requestUrl = url.toString();
  const cacheKey = `${rawLoader || 'any'}::${requestUrl}`;
  const cached = getCache<{
    items: ShaderSearchItem[];
    totalHits: number;
    offset: number;
    limit: number;
    effectiveLoaderFilter: string | null;
    loaderFilterNote: string | null;
  }>(cacheKey);
  if (cached) return cached;

  const res = await fetch(requestUrl, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    throw new Error(`Modrinth Shader Search API HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    total_hits?: number;
    offset?: number;
    limit?: number;
    hits?: Array<{
      project_id: string;
      project_type?: string;
      slug: string;
      title: string;
      author: string;
      description: string;
      latest_version?: string;
      versions?: string[];
      categories?: string[];
      display_categories?: string[];
      downloads?: number;
      follows?: number;
      license?: string;
      icon_url?: string;
      date_modified?: string;
      date_created?: string;
    }>;
  };

  // Strictly reject any hit that is NOT project_type === 'shader'
  const shaderHits = (data.hits || []).filter(
    (h) => !h.project_type || h.project_type.toLowerCase() === 'shader'
  );

  const items: ShaderSearchItem[] = shaderHits.map((h) => {
    const rawCats = Array.from(
      new Set([...(h.categories || []), ...(h.display_categories || [])].map((c) => c.toLowerCase()))
    );
    const loaders = rawCats.filter((c) => SHADER_LOADER_TAGS.has(c));
    const cleanCategories = rawCats.filter((c) => !SHADER_LOADER_TAGS.has(c)).slice(0, 6);
    // Keep ALL gameVersions so compatibility badge never falsely flags older supported MC versions.
    const gameVersions = Array.isArray(h.versions) ? h.versions.filter((v) => typeof v === 'string') : [];
    return {
      source: 'modrinth',
      kind: 'shader',
      projectId: h.project_id,
      slug: h.slug,
      name: h.title,
      developer: h.author,
      description: h.description || '',
      latestVersion: h.latest_version || null,
      gameVersions,
      loaders,
      downloads: Number(h.downloads || 0),
      follows: Number(h.follows || 0),
      license: h.license || null,
      iconUrl: safeHttpsUrl(h.icon_url),
      projectUrl: `https://modrinth.com/shader/${encodeURIComponent(h.slug)}`,
      categories: cleanCategories,
      dateModified: h.date_modified || null,
      dateCreated: h.date_created || null,
    };
  });

  const out = {
    totalHits: Number.isFinite(data.total_hits) ? Number(data.total_hits) : items.length,
    offset: Number.isFinite(data.offset) ? Number(data.offset) : offset,
    limit: Number.isFinite(data.limit) ? Number(data.limit) : limit,
    items,
    effectiveLoaderFilter,
    loaderFilterNote,
  };
  setCache(cacheKey, out);
  return out;
}

export async function fetchModrinthShaderDetail(projectId: string): Promise<ShaderProjectDetail> {
  const safeId = projectId.trim();
  if (!/^[a-zA-Z0-9._-]{2,64}$/.test(safeId)) {
    throw new Error('Project ID shader Modrinth tidak valid.');
  }
  const cacheKey = `detail:${safeId}`;
  const cached = getCache<ShaderProjectDetail>(cacheKey);
  if (cached) return cached;

  const res = await fetch(`${MODRINTH_SHADER_API_BASE}/project/${encodeURIComponent(safeId)}`, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    throw new Error(`Modrinth Shader Detail API HTTP ${res.status}`);
  }
  const p = (await res.json()) as {
    id: string;
    slug: string;
    project_type: string;
    title: string;
    description?: string;
    body?: string;
    categories?: string[];
    loaders?: string[];
    game_versions?: string[];
    downloads?: number;
    followers?: number;
    updated?: string;
    published?: string;
    license?: { id?: string; name?: string };
    icon_url?: string;
    source_url?: string;
    issues_url?: string;
    wiki_url?: string;
    client_side?: string;
    server_side?: string;
    gallery?: Array<{
      url?: string;
      raw_url?: string;
      title?: string;
      description?: string;
      featured?: boolean;
    }>;
  };
  if (p.project_type !== 'shader') {
    throw new Error(`Proyek '${p.title}' bukan shader Minecraft (project_type=${p.project_type}).`);
  }

  const detail: ShaderProjectDetail = {
    id: p.id,
    slug: p.slug,
    projectType: 'shader',
    title: p.title,
    description: p.description || '',
    body: typeof p.body === 'string' ? p.body.slice(0, 24_000) : '',
    categories: Array.isArray(p.categories) ? p.categories.slice(0, 12) : [],
    loaders: Array.isArray(p.loaders) ? p.loaders.slice(0, 8) : [],
    gameVersions: Array.isArray(p.game_versions) ? p.game_versions : [],
    downloads: Number(p.downloads || 0),
    followers: Number(p.followers || 0),
    updated: p.updated || null,
    published: p.published || null,
    license: p.license?.name || p.license?.id || null,
    iconUrl: safeHttpsUrl(p.icon_url),
    sourceUrl: safeHttpsUrl(p.source_url),
    issuesUrl: safeHttpsUrl(p.issues_url),
    wikiUrl: safeHttpsUrl(p.wiki_url),
    clientSide: p.client_side || null,
    serverSide: p.server_side || null,
    projectUrl: `https://modrinth.com/shader/${encodeURIComponent(p.slug)}`,
    gallery: (p.gallery || [])
      .map((g) => ({
        url: safeHttpsUrl(g.url || g.raw_url),
        title: typeof g.title === 'string' ? g.title.slice(0, 120) : null,
        description: typeof g.description === 'string' ? g.description.slice(0, 280) : null,
        featured: Boolean(g.featured),
      }))
      .filter((g): g is { url: string; title: string | null; description: string | null; featured: boolean } => Boolean(g.url))
      .slice(0, 10),
  };
  setCache(cacheKey, detail, 300_000);
  return detail;
}

export async function fetchModrinthShaderVersions(
  projectId: string,
  options?: { mcVersion?: string; loader?: string }
): Promise<ShaderVersionItem[]> {
  const safeId = projectId.trim();
  if (!/^[a-zA-Z0-9._-]{2,64}$/.test(safeId)) {
    throw new Error('Project ID shader Modrinth tidak valid.');
  }

  // Ensure the project really is a shader before listing versions
  const detail = await fetchModrinthShaderDetail(safeId);
  if (detail.projectType !== 'shader') {
    throw new Error('Proyek bukan shader Minecraft.');
  }

  const url = new URL(`${MODRINTH_SHADER_API_BASE}/project/${encodeURIComponent(safeId)}/version`);
  const mc = options?.mcVersion?.trim() || '';
  if (mc && mc.toLowerCase() !== 'semua' && mc.toLowerCase() !== 'all') {
    url.searchParams.set('game_versions', JSON.stringify([mc]));
  }
  const rawLoader = options?.loader?.trim().toLowerCase() || '';
  if (rawLoader && rawLoader !== 'semua' && rawLoader !== 'all') {
    const mappedLoader = rawLoader === 'oculus' ? 'iris' : rawLoader;
    if (SHADER_LOADER_TAGS.has(mappedLoader)) {
      url.searchParams.set('loaders', JSON.stringify([mappedLoader]));
    }
  }

  const cacheKey = url.toString();
  const cached = getCache<ShaderVersionItem[]>(cacheKey);
  if (cached) return cached;

  const res = await fetch(cacheKey, {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    throw new Error(`Modrinth Shader Version API HTTP ${res.status}`);
  }

  const data = (await res.json()) as Array<{
    id: string;
    name: string;
    version_number: string;
    version_type?: string;
    date_published?: string;
    changelog?: string | null;
    game_versions: string[];
    loaders: string[];
    files: Array<{
      filename: string;
      url: string;
      size: number;
      primary: boolean;
      hashes?: { sha1?: string; sha512?: string };
    }>;
  }>;

  const versions: ShaderVersionItem[] = data
    .flatMap((v) => {
      const f = v.files.find((x) => x.primary) || v.files[0];
      if (!f || !safeHttpsUrl(f.url)) return [];
      return [
        {
          versionId: v.id,
          name: v.name || v.version_number,
          versionNumber: v.version_number,
          versionType: v.version_type || 'release',
          gameVersions: Array.isArray(v.game_versions) ? v.game_versions : [],
          loaders: Array.isArray(v.loaders) ? v.loaders : [],
          fileName: f.filename,
          downloadUrl: f.url,
          sizeBytes: Number(f.size || 0),
          sha1: f.hashes?.sha1 || null,
          sha512: f.hashes?.sha512 || null,
          datePublished: v.date_published || null,
          changelog: typeof v.changelog === 'string' ? v.changelog.slice(0, 8000) : null,
          primary: Boolean(f.primary),
        },
      ];
    })
    .slice(0, 30);

  setCache(cacheKey, versions, 300_000);
  return versions;
}

// ============================================================================
// STRICT SHADER ZIP VALIDATION (NEVER AUTO-EXTRACTS)
// ============================================================================

function parseProfileTokens(raw: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const token of raw.split(/\s+/)) {
    if (!token || token.startsWith('profile.')) continue;
    if (token.startsWith('!')) {
      values[token.slice(1)] = 'false';
    } else if (token.includes('=')) {
      const idx = token.indexOf('=');
      values[token.slice(0, idx)] = token.slice(idx + 1);
    } else if (/^[A-Z0-9_]+$/i.test(token)) {
      values[token] = 'true';
    }
  }
  return values;
}

export async function validateShaderZipBuffer(buffer: Buffer): Promise<ShaderZipValidationResult> {
  if (!buffer || buffer.length === 0) {
    return {
      validStructure: false,
      rejectionReason: 'File shader kosong (0 byte).',
      hasProperties: false,
      rootPrefix: '',
      stageCounts: { vsh: 0, fsh: 0, gsh: 0, csh: 0, glsl: 0 },
      profiles: [],
      optionKeys: [],
      iconDataUrl: null,
      entryCount: 0,
    };
  }
  if (buffer.length > MAX_SHADER_BYTES) {
    return {
      validStructure: false,
      rejectionReason: 'Ukuran file shader melebihi batas 60 MB.',
      hasProperties: false,
      rootPrefix: '',
      stageCounts: { vsh: 0, fsh: 0, gsh: 0, csh: 0, glsl: 0 },
      profiles: [],
      optionKeys: [],
      iconDataUrl: null,
      entryCount: 0,
    };
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    return {
      validStructure: false,
      rejectionReason: 'File bukan arsip .zip yang valid atau arsip rusak.',
      hasProperties: false,
      rootPrefix: '',
      stageCounts: { vsh: 0, fsh: 0, gsh: 0, csh: 0, glsl: 0 },
      profiles: [],
      optionKeys: [],
      iconDataUrl: null,
      entryCount: 0,
    };
  }

  const keys = Object.keys(zip.files);
  let hasShadersDir = false;
  let rootPrefix = '';
  let propKey: string | null = null;
  let hasShaderCodeInsideShaders = false;
  const stageCounts = { vsh: 0, fsh: 0, gsh: 0, csh: 0, glsl: 0 };

  for (const name of keys) {
    const entry = zip.files[name];
    const norm = name.replace(/\\/g, '/');
    const lower = norm.toLowerCase();

    if (lower.startsWith('shaders/')) {
      hasShadersDir = true;
      rootPrefix = '';
    } else {
      const idx = lower.indexOf('/shaders/');
      if (idx > 0 && norm.slice(0, idx).split('/').length === 1) {
        hasShadersDir = true;
        if (!rootPrefix) rootPrefix = norm.slice(0, idx + 1);
      }
    }

    if (entry.dir) continue;

    const insideShaders = lower.startsWith('shaders/') || lower.includes('/shaders/');
    if (insideShaders) {
      if (lower.endsWith('/shaders.properties') || lower === 'shaders/shaders.properties') {
        propKey = name;
        hasShaderCodeInsideShaders = true;
      } else if (SHADER_FILE_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
        hasShaderCodeInsideShaders = true;
      }
    }
    if (lower.endsWith('.vsh')) stageCounts.vsh += 1;
    else if (lower.endsWith('.fsh')) stageCounts.fsh += 1;
    else if (lower.endsWith('.gsh')) stageCounts.gsh += 1;
    else if (lower.endsWith('.csh')) stageCounts.csh += 1;
    else if (lower.endsWith('.glsl')) stageCounts.glsl += 1;
  }

  if (!hasShadersDir) {
    return {
      validStructure: false,
      rejectionReason:
        'Arsip .zip bukan shader pack Minecraft Java: folder shaders/ tidak ditemukan di root atau subfolder utama.',
      hasProperties: false,
      rootPrefix: '',
      stageCounts,
      profiles: [],
      optionKeys: [],
      iconDataUrl: null,
      entryCount: keys.length,
    };
  }

  if (!hasShaderCodeInsideShaders) {
    return {
      validStructure: false,
      rejectionReason:
        'Folder shaders/ ditemukan, tetapi tidak berisi shaders.properties maupun file shader (.vsh/.fsh/.gsh/.csh/.glsl).',
      hasProperties: false,
      rootPrefix,
      stageCounts,
      profiles: [],
      optionKeys: [],
      iconDataUrl: null,
      entryCount: keys.length,
    };
  }

  const profiles: Array<{ name: string; raw: string; values: Record<string, string> }> = [];
  const optionKeySet = new Set<string>();
  if (propKey && zip.files[propKey]) {
    try {
      const raw = await zip.files[propKey].async('text');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        if (trimmed.startsWith('profile.')) {
          const eqIdx = trimmed.indexOf('=');
          if (eqIdx > 8) {
            const name = trimmed.slice(8, eqIdx).trim();
            const rhs = trimmed.slice(eqIdx + 1).trim();
            const values = parseProfileTokens(rhs);
            Object.keys(values).forEach((k) => optionKeySet.add(k));
            profiles.push({ name, raw: rhs, values });
          }
        } else if (trimmed.startsWith('screen=')) {
          const rhs = trimmed.slice(7);
          for (const tok of rhs.split(/\s+/)) {
            if (/^[A-Z][A-Z0-9_]{2,}$/.test(tok)) optionKeySet.add(tok);
          }
        }
      }
    } catch {
      // keep valid structure even if shaders.properties has unusual encoding
    }
  }

  let iconDataUrl: string | null = null;
  const iconCandidates = [`${rootPrefix}pack.png`, `${rootPrefix}shaders/pack.png`, 'pack.png', 'shaders/pack.png'];
  for (const cand of iconCandidates) {
    const f = zip.file(cand);
    if (f && !f.dir) {
      try {
        const b64 = await f.async('base64');
        iconDataUrl = `data:image/png;base64,${b64}`;
        break;
      } catch {
        // ignore bad icon
      }
    }
  }

  return {
    validStructure: true,
    rejectionReason: null,
    hasProperties: Boolean(propKey),
    rootPrefix,
    stageCounts,
    profiles,
    optionKeys: Array.from(optionKeySet).slice(0, 40),
    iconDataUrl,
    entryCount: keys.length,
  };
}

// ============================================================================
// EXACT SHADER LOADER DETECTION (Iris / Oculus / OptiFine)
// ============================================================================

export function detectExactShaderLoaders(
  inst: GameInstanceRecord,
  mods: InstalledModView[]
): ShaderLoaderDetection {
  const enabledMods = mods.filter((m) => m.enabled);
  const matchFiles = (tokens: string[]) =>
    enabledMods
      .filter((m) => {
        const hay = `${m.modId || ''} ${m.name || ''} ${m.fileName}`.toLowerCase();
        return tokens.some((t) => hay.includes(t));
      })
      .map((m) => m.fileName);

  const irisFiles = matchFiles(['iris']);
  const oculusFiles = matchFiles(['oculus']);
  const sodiumFiles = matchFiles(['sodium']);
  const embeddiumFiles = matchFiles(['embeddium', 'rubidium']);
  const optifineFiles = matchFiles(['optifine', 'optifabric']);

  const hasIris = irisFiles.length > 0;
  const hasOculus = oculusFiles.length > 0;
  const hasSodium = sodiumFiles.length > 0;
  const hasEmbeddium = embeddiumFiles.length > 0;
  const hasOptiFine = inst.modLoader === 'optifine' || optifineFiles.length > 0;

  let detectedLoader: ShaderLoaderDetection['detectedLoader'] = 'none';
  let detectedLoaderLabel = 'Belum ada shader loader';
  let canActivateShaders = false;
  let warning: string | null = null;
  let recommendedLoader: ShaderLoaderDetection['recommendedLoader'] = null;

  const activeIrisOrOculus = hasIris || hasOculus;
  if (activeIrisOrOculus && hasOptiFine) {
    detectedLoader = 'conflict';
    detectedLoaderLabel = hasOculus ? 'Konflik (Oculus + OptiFine)' : 'Konflik (Iris + OptiFine)';
    canActivateShaders = false;
    warning = 'Iris/Oculus dan OptiFine tidak dapat digunakan bersamaan dalam satu instance. Nonaktifkan salah satu.';
  } else if (hasIris) {
    detectedLoader = 'iris';
    detectedLoaderLabel = hasSodium ? 'Iris Shaders + Sodium' : 'Iris Shaders';
    canActivateShaders = true;
    if (!hasSodium) {
      warning = 'Iris terdeteksi tanpa Sodium. Pasang Sodium agar pipeline render stabil dan performa optimal.';
    }
  } else if (hasOculus) {
    detectedLoader = 'oculus';
    detectedLoaderLabel = hasEmbeddium ? 'Oculus + Embeddium' : 'Oculus';
    canActivateShaders = true;
    if (!hasEmbeddium) {
      warning = 'Oculus terdeteksi tanpa Embeddium/Rubidium. Pastikan dependensi grafis terpasang.';
    }
  } else if (hasOptiFine) {
    detectedLoader = 'optifine';
    detectedLoaderLabel = 'OptiFine';
    if (hasSodium || hasEmbeddium) {
      canActivateShaders = false;
      warning = 'OptiFine tidak kompatibel dengan Sodium/Embeddium dalam satu instance.';
    } else {
      canActivateShaders = true;
    }
  } else {
    canActivateShaders = false;
    if (inst.modLoader === 'fabric' || inst.modLoader === 'quilt') {
      recommendedLoader = {
        id: 'iris',
        label: 'Iris Shaders',
        modrinthProjectId: 'YL57xq9U',
        supportedGameLoader: inst.modLoader,
        requiresSodium: true,
        installUrl: 'https://modrinth.com/mod/iris',
        note: `Pasang Iris Shaders (untuk ${inst.modLoader} ${inst.versionId}) agar shader aktif di Minecraft.`,
      };
      warning = `Instance "${inst.name}" belum memiliki Iris Shaders. Shader .zip tetap bisa diunduh ke shaderpacks/, tetapi belum aktif di dalam game sebelum Iris dipasang.`;
    } else if (inst.modLoader === 'forge' || inst.modLoader === 'neoforge') {
      recommendedLoader = {
        id: 'oculus',
        label: 'Oculus',
        modrinthProjectId: 'GchcoXML',
        supportedGameLoader: inst.modLoader,
        requiresSodium: false,
        installUrl: 'https://modrinth.com/mod/oculus',
        note: `Pasang Oculus (untuk ${inst.modLoader} ${inst.versionId}) agar shader aktif di Minecraft.`,
      };
      warning = `Instance "${inst.name}" belum memiliki Oculus. Shader .zip tetap bisa diunduh ke shaderpacks/, tetapi belum aktif di dalam game sebelum Oculus dipasang.`;
    } else {
      recommendedLoader = {
        id: 'optifine',
        label: 'OptiFine / Iris (Fabric)',
        modrinthProjectId: null,
        supportedGameLoader: 'vanilla',
        requiresSodium: false,
        installUrl: 'https://optifine.net/downloads',
        note: 'Instance Vanilla tidak dapat menjalankan shader secara langsung. Gunakan instance Fabric (+ Iris) atau Forge/NeoForge (+ Oculus) atau OptiFine.',
      };
      warning = `Instance "${inst.name}" menggunakan Vanilla tanpa shader loader. Shader tidak akan aktif di dalam game sampai loader dipasang.`;
    }
  }

  return {
    detectedLoader,
    detectedLoaderLabel,
    hasIris,
    hasOculus,
    hasSodium,
    hasEmbeddium,
    hasOptiFine,
    matchedFiles: {
      iris: irisFiles,
      oculus: oculusFiles,
      optifine: optifineFiles,
      sodium: sodiumFiles,
      embeddium: embeddiumFiles,
    },
    canActivateShaders,
    warning,
    recommendedLoader,
  };
}

export function evaluateExactShaderCompatibility(params: {
  inst: GameInstanceRecord;
  mods: InstalledModView[];
  rendererId?: string;
  gpuProfileId?: string;
  stageCounts?: { vsh: number; fsh: number; gsh: number; csh: number };
}) {
  const detection = detectExactShaderLoaders(params.inst, params.mods);
  const rendererId = (params.rendererId && params.rendererId !== 'auto' ? params.rendererId : params.inst.rendererId) || 'mobileglues';
  const gpuProfile: GpuProfile =
    GPU_PROFILES.find((p) => p.id === (params.gpuProfileId || 'host-container')) || GPU_PROFILES[0];
  const rendererLabelMap: Record<string, string> = {
    mobileglues: 'MobileGlues',
    krypton: 'Krypton Wrapper',
    kopper_zink: 'Kopper Zink',
    gl4es: 'GL4ES',
    virglrenderer: 'VirGLRenderer',
    freedreno: 'Freedreno (Adreno)',
    panfrost: 'Panfrost (Mali)',
    auto: 'Auto (MobileGlues)',
  };
  const effectiveRenderer = rendererId === 'auto' ? 'mobileglues' : rendererId;
  const notes: string[] = [];
  let status: 'compatible' | 'limited' | 'unsupported' = detection.canActivateShaders ? 'compatible' : 'unsupported';

  if (detection.warning) notes.push(detection.warning);
  if (effectiveRenderer === 'gl4es') {
    status = 'unsupported';
    notes.push('GL4ES hanya memaparkan OpenGL 2.1 legacy sehingga shader modern biasanya gagal dikompilasi.');
  } else if (effectiveRenderer === 'mobileglues' && status === 'compatible') {
    status = 'limited';
    notes.push('MobileGlues mendukung banyak shader Iris/Oculus modern, tetapi compute shader berat tetap bergantung pada driver.');
  } else if (effectiveRenderer === 'kopper_zink') {
    if (!gpuProfile.vulkanSupported) {
      status = 'unsupported';
      notes.push(`Kopper Zink membutuhkan Vulkan, tetapi profil '${gpuProfile.gpuModel}' tidak mendukung Vulkan.`);
    } else if (status === 'compatible') {
      status = 'limited';
    }
  }
  if (params.stageCounts && params.stageCounts.csh > 0) {
    notes.push(`Shader memakai ${params.stageCounts.csh} compute shader (.csh); butuh GLES 3.2+ / driver modern.`);
  }
  if (gpuProfile.id === 'host-container') {
    notes.push('Preview Web berjalan di Linux container tanpa GPU Android; render akhir hanya dapat diuji pada perangkat Android.');
  }

  return {
    status,
    mcVersion: params.inst.versionId,
    detectedLoader: detection.detectedLoader === 'oculus' ? 'iris' : detection.detectedLoader,
    exactLoader: detection.detectedLoader,
    detectedLoaderLabel: detection.detectedLoaderLabel,
    hasIris: detection.hasIris,
    hasOculus: detection.hasOculus,
    hasSodium: detection.hasSodium,
    hasEmbeddium: detection.hasEmbeddium,
    hasOptiFine: detection.hasOptiFine,
    canActivateShaders: detection.canActivateShaders,
    recommendedLoader: detection.recommendedLoader,
    rendererId: effectiveRenderer,
    rendererLabel: rendererLabelMap[effectiveRenderer] || effectiveRenderer,
    gpuProfileId: gpuProfile.id,
    gpuModel: gpuProfile.gpuModel,
    glesVersion: `GLES ${gpuProfile.glesMajor}.${gpuProfile.glesMinor}`,
    vulkanSupported: gpuProfile.vulkanSupported,
    notes,
    disclaimer:
      'Shader tidak dijamin berjalan pada semua GPU Android. Kompatibilitas bergantung pada versi Minecraft, shader loader (Iris/Oculus/OptiFine), renderer, dan driver GPU.',
  };
}

// ============================================================================
// DOWNLOAD MANAGER FOR SHADERS (Progress, Range Resume, Pause, Cancel, Retry, SHA-1/SHA-512)
// ============================================================================

function computeHashesFromFile(filePath: string): Promise<{ sha1: string; sha512: string; sizeBytes: number }> {
  return new Promise((resolve, reject) => {
    const h1 = crypto.createHash('sha1');
    const h512 = crypto.createHash('sha512');
    let sizeBytes = 0;
    const stream = fs.createReadStream(filePath, { highWaterMark: 128 * 1024 });
    stream.on('data', (chunk: string | Buffer) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      sizeBytes += buf.length;
      h1.update(buf);
      h512.update(buf);
    });
    stream.on('error', reject);
    stream.on('end', () => {
      resolve({
        sha1: h1.digest('hex').toLowerCase(),
        sha512: h512.digest('hex').toLowerCase(),
        sizeBytes,
      });
    });
  });
}

function parseContentRangeStart(header: string | undefined): { start: number; total: number | null } | null {
  if (!header) return null;
  const match = header.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!match) return null;
  const start = Number(match[1]);
  const total = match[3] === '*' ? null : Number(match[3]);
  if (!Number.isFinite(start)) return null;
  return { start, total: total !== null && Number.isFinite(total) ? total : null };
}

export class ShaderDownloadManager {
  private jobs = new Map<string, ShaderDownloadJob>();
  private controllers = new Map<string, AbortController>();
  private jobTargets = new Map<string, GameInstanceRecord>();
  private uiStore: WebLauncherUiStore;

  constructor(uiStore: WebLauncherUiStore) {
    this.uiStore = uiStore;
  }

  listJobs(): ShaderDownloadJob[] {
    return Array.from(this.jobs.values()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  getJob(jobId: string): ShaderDownloadJob | null {
    return this.jobs.get(jobId) || null;
  }

  private syncToUiStore(job: ShaderDownloadJob): void {
    const statusMap: Record<ShaderDownloadJob['status'], 'queued' | 'downloading' | 'paused' | 'completed' | 'failed' | 'cancelled'> = {
      queued: 'queued',
      downloading: 'downloading',
      verifying: 'downloading',
      paused: 'paused',
      completed: 'completed',
      failed: 'failed',
      cancelled: 'cancelled',
    };
    const speedStr =
      job.status === 'downloading' && job.speedBytesPerSec > 0
        ? ` · ${(job.speedBytesPerSec / 1024).toFixed(0)} KB/s`
        : '';
    const detail =
      job.status === 'completed'
        ? `Verified (${job.checksumVerified ? 'SHA' : 'ZIP'}) · ${job.instanceName} · shaderpacks/`
        : job.status === 'failed'
        ? `Gagal: ${job.error || 'unknown'}`
        : job.status === 'verifying'
        ? `Memverifikasi checksum & struktur ZIP shader...`
        : job.status === 'paused'
        ? `Dijeda (${job.supportsResume ? 'mendukung resume HTTP Range' : 'mulai ulang saat resume'})`
        : job.status === 'cancelled'
        ? 'Dibatalkan'
        : `Ke ${job.instanceName}/shaderpacks/${speedStr}`;

    this.uiStore.recordDownload({
      id: job.id,
      title: job.fileName || job.title,
      source: job.source,
      kind: 'shader',
      progress: job.progress,
      bytesDone: job.bytesDone,
      bytesTotal: job.bytesTotal || job.expectedSizeBytes,
      status: statusMap[job.status],
      detail,
    });
  }

  startDownload(
    inst: GameInstanceRecord,
    input: {
      projectId?: string | null;
      versionId?: string | null;
      title?: string;
      fileName: string;
      downloadUrl: string;
      expectedSizeBytes?: number;
      sha1?: string | null;
      sha512?: string | null;
    }
  ): ShaderDownloadJob {
    const safeName = sanitizeShaderZipName(input.fileName);
    if (!safeName || !safeName.toLowerCase().endsWith('.zip')) {
      throw new Error('Nama file shader harus berupa file .zip yang valid.');
    }
    const parsedUrl = safeHttpsUrl(input.downloadUrl);
    if (!parsedUrl) throw new Error('URL unduhan shader harus menggunakan HTTPS.');
    const host = new URL(parsedUrl).hostname.toLowerCase();
    if (!ALLOWED_SHADER_DOWNLOAD_HOSTS.has(host)) {
      throw new Error(`Host '${host}' tidak diizinkan untuk unduhan shader resmi.`);
    }

    const now = new Date().toISOString();
    const id = `sh_${crypto.randomBytes(5).toString('hex')}`;
    const job: ShaderDownloadJob = {
      id,
      instanceId: inst.id,
      instanceName: inst.name,
      projectId: input.projectId || null,
      versionId: input.versionId || null,
      title: input.title || safeName,
      fileName: safeName,
      downloadUrl: parsedUrl,
      source: host.includes('forgecdn') || host.includes('curseforge') ? 'curseforge' : 'modrinth',
      expectedSizeBytes: Math.max(0, Number(input.expectedSizeBytes || 0)),
      expectedSha1: input.sha1 ? input.sha1.trim().toLowerCase() : null,
      expectedSha512: input.sha512 ? input.sha512.trim().toLowerCase() : null,
      actualSha1: null,
      actualSha512: null,
      bytesDone: 0,
      bytesTotal: Math.max(0, Number(input.expectedSizeBytes || 0)),
      speedBytesPerSec: 0,
      progress: 0,
      status: 'queued',
      supportsResume: false,
      checksumVerified: false,
      error: null,
      savedPath: null,
      createdAt: now,
      updatedAt: now,
    };

    this.jobs.set(id, job);
    this.jobTargets.set(id, inst);
    this.syncToUiStore(job);
    void this.runJob(id);
    return job;
  }

  pauseJob(jobId: string): ShaderDownloadJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Tugas unduhan shader tidak ditemukan.');
    if (job.status !== 'downloading' && job.status !== 'queued') {
      throw new Error(`Tugas tidak dapat dijeda (status: ${job.status}).`);
    }
    job.status = 'paused';
    job.speedBytesPerSec = 0;
    job.updatedAt = new Date().toISOString();
    this.controllers.get(jobId)?.abort();
    this.controllers.delete(jobId);
    this.syncToUiStore(job);
    return job;
  }

  resumeJob(jobId: string): ShaderDownloadJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Tugas unduhan shader tidak ditemukan.');
    if (job.status !== 'paused' && job.status !== 'failed') {
      throw new Error(`Tugas tidak dapat dilanjutkan (status: ${job.status}).`);
    }
    job.error = null;
    job.status = 'queued';
    job.updatedAt = new Date().toISOString();
    this.syncToUiStore(job);
    void this.runJob(jobId);
    return job;
  }

  retryJob(jobId: string): ShaderDownloadJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Tugas unduhan shader tidak ditemukan.');
    if (job.status === 'downloading') return job;
    const inst = this.jobTargets.get(jobId);
    if (inst) {
      const partPath = confineShaderPath(inst.shaderpacksDir, `${job.fileName}.part`);
      if (partPath && fs.existsSync(partPath)) {
        try {
          fs.unlinkSync(partPath);
        } catch {
          // ignore
        }
      }
    }
    job.bytesDone = 0;
    job.progress = 0;
    job.speedBytesPerSec = 0;
    job.error = null;
    job.status = 'queued';
    job.updatedAt = new Date().toISOString();
    this.syncToUiStore(job);
    void this.runJob(jobId);
    return job;
  }

  cancelJob(jobId: string): ShaderDownloadJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Tugas unduhan shader tidak ditemukan.');
    job.status = 'cancelled';
    job.speedBytesPerSec = 0;
    job.updatedAt = new Date().toISOString();
    this.controllers.get(jobId)?.abort();
    this.controllers.delete(jobId);
    const inst = this.jobTargets.get(jobId);
    if (inst) {
      const partPath = confineShaderPath(inst.shaderpacksDir, `${job.fileName}.part`);
      if (partPath && fs.existsSync(partPath)) {
        try {
          fs.unlinkSync(partPath);
        } catch {
          // ignore
        }
      }
    }
    this.syncToUiStore(job);
    return job;
  }

  private async runJob(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId);
    const inst = this.jobTargets.get(jobId);
    if (!job || !inst) return;

    const controller = new AbortController();
    this.controllers.set(jobId, controller);

    ensureDir(inst.shaderpacksDir);
    const finalPath = confineShaderPath(inst.shaderpacksDir, job.fileName);
    const partPath = confineShaderPath(inst.shaderpacksDir, `${job.fileName}.part`);
    if (!finalPath || !partPath) {
      job.status = 'failed';
      job.error = 'Path penyimpanan shader tidak aman.';
      job.updatedAt = new Date().toISOString();
      this.syncToUiStore(job);
      return;
    }

    try {
      job.status = 'downloading';
      job.updatedAt = new Date().toISOString();

      let resumeOffset = 0;
      if (fs.existsSync(partPath)) {
        resumeOffset = fs.statSync(partPath).size;
      }

      const headers: Record<string, string> = {};
      if (resumeOffset > 0) {
        headers.Range = `bytes=${resumeOffset}-`;
      }

      const resp = await requestWithKeepAlive(job.downloadUrl, {
        headers,
        allowedHosts: ALLOWED_SHADER_DOWNLOAD_HOSTS,
        userAgent: USER_AGENT,
        timeoutMs: 30_000,
        signal: controller.signal,
      });

      const acceptRanges = String(resp.headers['accept-ranges'] || '').toLowerCase();
      job.supportsResume = acceptRanges.includes('bytes') || resp.statusCode === 206;

      let appendMode = false;
      if (resp.statusCode === 206 && resumeOffset > 0) {
        const rangeInfo = parseContentRangeStart(String(resp.headers['content-range'] || ''));
        if (rangeInfo && rangeInfo.start === resumeOffset) {
          appendMode = true;
          if (rangeInfo.total) job.bytesTotal = rangeInfo.total;
        } else {
          // Wrong 206 offset — abort partial append and restart cleanly
          resp.res.resume();
          if (fs.existsSync(partPath)) fs.unlinkSync(partPath);
          resumeOffset = 0;
          throw new Error('Offset HTTP 206 tidak cocok; silakan ulangi unduhan dari awal.');
        }
      } else if (resp.statusCode === 200) {
        appendMode = false;
        resumeOffset = 0;
        const cl = Number(resp.headers['content-length'] || 0);
        if (cl > 0) job.bytesTotal = cl;
      } else {
        resp.res.resume();
        throw new Error(`Server mengembalikan HTTP ${resp.statusCode}`);
      }

      if (job.bytesTotal > MAX_SHADER_BYTES) {
        resp.res.resume();
        throw new Error('Ukuran file shader melebihi batas 60 MB.');
      }

      job.bytesDone = resumeOffset;
      this.syncToUiStore(job);

      const writeStream = fs.createWriteStream(partPath, { flags: appendMode ? 'a' : 'w' });
      const startedAt = Date.now();
      let lastSyncAt = startedAt;
      let bytesSinceStart = 0;

      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          resp.res.destroy();
          writeStream.end();
          reject(new Error('ABORTED'));
        };
        controller.signal.addEventListener('abort', onAbort, { once: true });

        resp.res.on('data', (chunk: Buffer) => {
          bytesSinceStart += chunk.length;
          job.bytesDone += chunk.length;
          if (job.bytesDone > MAX_SHADER_BYTES) {
            resp.res.destroy(new Error('Ukuran unduhan melebihi batas 60 MB.'));
            return;
          }
          const nowMs = Date.now();
          const elapsedSec = Math.max(0.1, (nowMs - startedAt) / 1000);
          job.speedBytesPerSec = Math.round(bytesSinceStart / elapsedSec);
          if (job.bytesTotal > 0) {
            job.progress = Math.min(99, Math.round((job.bytesDone / job.bytesTotal) * 100));
          }
          if (nowMs - lastSyncAt > 400) {
            lastSyncAt = nowMs;
            job.updatedAt = new Date().toISOString();
            this.syncToUiStore(job);
          }
        });

        resp.res.on('error', (err) => {
          controller.signal.removeEventListener('abort', onAbort);
          writeStream.destroy();
          reject(err);
        });
        writeStream.on('error', (err) => {
          controller.signal.removeEventListener('abort', onAbort);
          reject(err);
        });
        writeStream.on('finish', () => {
          controller.signal.removeEventListener('abort', onAbort);
          resolve();
        });
        resp.res.pipe(writeStream);
      });

      // Verify size + SHA-1/SHA-512 + shader ZIP structure BEFORE marking completed
      job.status = 'verifying';
      job.progress = 99;
      job.speedBytesPerSec = 0;
      job.updatedAt = new Date().toISOString();
      this.syncToUiStore(job);

      const hashes = await computeHashesFromFile(partPath);
      job.actualSha1 = hashes.sha1;
      job.actualSha512 = hashes.sha512;

      if (job.expectedSizeBytes > 0 && hashes.sizeBytes !== job.expectedSizeBytes) {
        fs.unlinkSync(partPath);
        throw new Error(`Ukuran file tidak sesuai (${hashes.sizeBytes} vs ${job.expectedSizeBytes} byte).`);
      }
      if (job.expectedSha512 && hashes.sha512 !== job.expectedSha512) {
        fs.unlinkSync(partPath);
        throw new Error('Verifikasi SHA-512 gagal; file ditolak demi keamanan.');
      }
      if (job.expectedSha1 && hashes.sha1 !== job.expectedSha1) {
        fs.unlinkSync(partPath);
        throw new Error('Verifikasi SHA-1 gagal; file ditolak demi keamanan.');
      }
      job.checksumVerified = Boolean(job.expectedSha512 || job.expectedSha1);

      const buf = fs.readFileSync(partPath);
      const validation = await validateShaderZipBuffer(buf);
      if (!validation.validStructure) {
        fs.unlinkSync(partPath);
        throw new Error(validation.rejectionReason || 'Struktur arsip shader .zip tidak valid.');
      }

      // Atomic move as .zip (NEVER auto-extract)
      fs.renameSync(partPath, finalPath);
      job.savedPath = finalPath;
      job.bytesDone = hashes.sizeBytes;
      job.bytesTotal = hashes.sizeBytes;
      job.progress = 100;
      job.status = 'completed';
      job.error = null;
      job.updatedAt = new Date().toISOString();
      this.syncToUiStore(job);
    } catch (err) {
      if (job.status === 'paused' || job.status === 'cancelled') {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      if (msg === 'ABORTED') return;
      job.status = 'failed';
      job.speedBytesPerSec = 0;
      job.error = msg;
      job.updatedAt = new Date().toISOString();
      this.syncToUiStore(job);
    } finally {
      this.controllers.delete(jobId);
    }
  }
}

// ============================================================================
// SINGLE COMPATIBLE SHADER LOADER INSTALLER (Iris OR Oculus, never both)
// ============================================================================

export async function installSingleCompatibleShaderLoader(
  inst: GameInstanceRecord,
  mods: InstalledModView[],
  requestedLoader: 'iris' | 'oculus'
): Promise<{ fileName: string; loader: 'iris' | 'oculus'; versionNumber: string; sizeBytes: number; sha1: string | null }> {
  const detection = detectExactShaderLoaders(inst, mods);
  if (detection.hasOptiFine) {
    throw new Error('Instance menggunakan OptiFine. Tidak dapat memasang Iris/Oculus bersamaan dengan OptiFine.');
  }
  if (requestedLoader === 'iris' && inst.modLoader !== 'fabric' && inst.modLoader !== 'quilt') {
    throw new Error(`Iris hanya mendukung Fabric/Quilt (instance saat ini: ${inst.modLoader}).`);
  }
  if (requestedLoader === 'oculus' && inst.modLoader !== 'forge' && inst.modLoader !== 'neoforge') {
    throw new Error(`Oculus hanya mendukung Forge/NeoForge (instance saat ini: ${inst.modLoader}).`);
  }

  const projectId = requestedLoader === 'iris' ? 'YL57xq9U' : 'GchcoXML';
  const url = new URL(`${MODRINTH_SHADER_API_BASE}/project/${projectId}/version`);
  url.searchParams.set('game_versions', JSON.stringify([inst.versionId]));
  url.searchParams.set('loaders', JSON.stringify([inst.modLoader]));

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) {
    throw new Error(`Gagal mencari versi ${requestedLoader} di Modrinth (HTTP ${res.status}).`);
  }
  const versions = (await res.json()) as Array<{
    version_number: string;
    files: Array<{ filename: string; url: string; size: number; primary: boolean; hashes?: { sha1?: string; sha512?: string } }>;
  }>;
  const ver = versions[0];
  if (!ver) {
    throw new Error(`Tidak ditemukan rilis ${requestedLoader} untuk ${inst.modLoader} MC ${inst.versionId}.`);
  }
  const file = ver.files.find((f) => f.primary) || ver.files[0];
  if (!file || !safeHttpsUrl(file.url)) {
    throw new Error('File rilis loader tidak tersedia di Modrinth.');
  }

  const dlRes = await fetch(file.url, { headers: { 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(30_000) });
  if (!dlRes.ok) throw new Error(`Gagal mengunduh ${file.filename}: HTTP ${dlRes.status}`);
  const buf = Buffer.from(await dlRes.arrayBuffer());
  if (file.hashes?.sha512) {
    const actual512 = crypto.createHash('sha512').update(buf).digest('hex').toLowerCase();
    if (actual512 !== file.hashes.sha512.toLowerCase()) {
      throw new Error(`Verifikasi SHA-512 gagal untuk ${file.filename}.`);
    }
  } else if (file.hashes?.sha1) {
    const actual1 = crypto.createHash('sha1').update(buf).digest('hex').toLowerCase();
    if (actual1 !== file.hashes.sha1.toLowerCase()) {
      throw new Error(`Verifikasi SHA-1 gagal untuk ${file.filename}.`);
    }
  }

  ensureDir(inst.modsDir);
  const safeName = sanitizeShaderZipName(file.filename);
  if (!safeName || !safeName.toLowerCase().endsWith('.jar')) {
    throw new Error('Nama file JAR shader loader tidak valid.');
  }
  const dest = confineShaderPath(inst.modsDir, safeName);
  if (!dest) throw new Error('Path tujuan mod loader tidak aman.');
  fs.writeFileSync(dest, buf);

  return {
    fileName: safeName,
    loader: requestedLoader,
    versionNumber: ver.version_number,
    sizeBytes: buf.length,
    sha1: file.hashes?.sha1 || null,
  };
}
