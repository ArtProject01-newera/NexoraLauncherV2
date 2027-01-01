import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import type { GameInstanceRecord, WebInstanceStore } from './server-launch';

export type ModLoaderId = 'vanilla' | 'optifine' | 'fabric' | 'forge' | 'neoforge' | 'quilt';

export const OFFICIAL_MOD_HOSTS = new Set([
  'api.modrinth.com',
  'cdn.modrinth.com',
  'api.curseforge.com',
  'edge.forgecdn.net',
  'mediafilez.forgecdn.net',
  'meta.fabricmc.net',
  'maven.fabricmc.net',
  'meta.quiltmc.org',
  'maven.quiltmc.org',
  'files.minecraftforge.net',
  'maven.minecraftforge.net',
  'maven.neoforged.net',
  'optifine.net',
  'piston-meta.mojang.com',
  'libraries.minecraft.net',
]);

const MOD_USER_AGENT = 'NexoraLauncher/0.7.0 (official-api-mod-manager)';
const MAX_JAR_BYTES = 45 * 1024 * 1024; // 45 MB safeguard per upload/download

export interface ModDependencyRef {
  modId: string;
  versionRequirement: string;
  required: boolean;
}

export interface InstalledModView {
  fileName: string;
  path: string;
  enabled: boolean;
  loader: string;
  modId: string | null;
  name: string | null;
  version: string | null;
  authors: string[];
  description: string | null;
  license: string | null;
  gameVersionRequirement: string | null;
  dependencies: ModDependencyRef[];
  conflictsWith: string[];
  sizeBytes: number;
  sha256: string;
}

export interface ModDiagnosticIssue {
  severity: 'error' | 'warning';
  kind: 'loader_mismatch' | 'mc_version_mismatch' | 'missing_dependency' | 'declared_conflict' | 'duplicate_mod_id';
  modFile: string;
  message: string;
}

export interface ModCompatibilityReport {
  instanceId: string;
  instanceLoader: ModLoaderId;
  minecraftVersion: string;
  totalMods: number;
  enabledMods: number;
  incompatibleMods: ModDiagnosticIssue[];
  missingDependencies: ModDiagnosticIssue[];
  conflicts: ModDiagnosticIssue[];
  healthy: boolean;
}

export interface ModBackupInfo {
  fileName: string;
  path: string;
  sizeBytes: number;
  modCount: number;
  createdAt: string;
}

export interface LoaderVersionEntry {
  version: string;
  stable: boolean;
  installerUrl: string | null;
  metadataUrl: string | null;
  sourceHost: string;
  releaseDate?: string | null;
}

export interface LoaderAvailabilityItem {
  loader: ModLoaderId;
  status: 'official' | 'available' | 'unavailable' | 'error';
  count: number;
  latestVersion: string | null;
  sourceUrl: string;
  note: string | null;
}

export interface FabricApiInfo {
  available: boolean;
  versionId: string | null;
  versionNumber: string | null;
  fileName: string | null;
  downloadUrl: string | null;
  sha1: string | null;
  sizeBytes: number;
  datePublished: string | null;
  projectUrl: string;
}

export interface RemoteModSearchItem {
  source: 'modrinth' | 'curseforge';
  projectId: string;
  slug: string;
  name: string;
  developer: string;
  description: string;
  latestVersion: string | null;
  gameVersions: string[];
  loaders: string[];
  downloads: number;
  license: string | null;
  iconUrl: string | null;
  projectUrl: string;
  categories?: string[];
  dateModified?: string | null;
}

export interface RemoteModVersionItem {
  versionId: string;
  name: string;
  versionNumber: string;
  gameVersions: string[];
  loaders: string[];
  fileName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha1: string | null;
  datePublished?: string | null;
  changelog?: string | null;
  dependencies: Array<{
    projectId: string | null;
    versionId: string | null;
    dependencyType: string;
    name?: string | null;
  }>;
}

export type LoaderInstallState = 'vanilla' | 'installed' | 'incomplete' | 'manual_required' | 'failed';

export interface LoaderVerificationStatus {
  loader: ModLoaderId;
  loaderVersion: string | null;
  mcVersion: string;
  installState: LoaderInstallState;
  readyToLaunch: boolean;
  versionId: string | null;
  inheritsFrom: string | null;
  mainClass: string | null;
  librariesTotal: number;
  librariesDownloaded: number;
  librariesMissing: string[];
  processorsCount: number;
  processorsPending: boolean;
  hasCustomVersionJson: boolean;
  hasNexoraLoaderJson: boolean;
  hasInstallerFile: boolean;
  statusMessage: string;
  manualDownloadUrl?: string | null;
  checkedAt: string;
}

export interface LoaderInstallManifest {
  loader: ModLoaderId;
  mcVersion: string;
  loaderVersion: string | null;
  versionId?: string | null;
  inheritsFrom?: string | null;
  installState?: LoaderInstallState;
  readyToLaunch?: boolean;
  sourceUrl: string | null;
  mainClass: string | null;
  installerFile: string | null;
  installerSizeBytes: number;
  installerSha256: string | null;
  librariesCount: number;
  librariesDownloaded?: number;
  librariesMissing?: string[];
  librariesSample: Array<{ name: string; url: string; path?: string; downloaded?: boolean }>;
  processorsCount?: number;
  processorsPending?: boolean;
  hasCustomVersionJson?: boolean;
  hasNexoraLoaderJson?: boolean;
  installedAt: string;
  manualDownloadUrl?: string | null;
  note?: string | null;
}

export function assertOfficialHttpsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL mod/loader tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Ditolak: hanya URL HTTPS resmi yang diizinkan (${parsed.protocol}).`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!OFFICIAL_MOD_HOSTS.has(host)) {
    throw new Error(`Ditolak: host '${host}' bukan sumber resmi Modrinth/CurseForge/Loader.`);
  }
  return parsed;
}

export function sanitizeSingleFileName(name: string): string | null {
  const base = path.basename(name.trim());
  if (!base || base !== name.trim() || base.includes('..') || base.includes('\0') || base.includes('/') || base.includes('\\')) {
    return null;
  }
  if (!/^[a-zA-Z0-9._+() -]{1,180}$/.test(base)) {
    return null;
  }
  return base;
}

function confineInside(baseDir: string, fileName: string): string | null {
  const safe = sanitizeSingleFileName(fileName);
  if (!safe) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, safe);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) return null;
  return resolvedTarget;
}

function parseSimpleTomlMods(raw: string, loader: 'forge' | 'neoforge') {
  const modId = raw.match(/modId\s*=\s*"([^"]+)"/)?.[1] || null;
  const name = raw.match(/displayName\s*=\s*"([^"]+)"/)?.[1] || null;
  const version = raw.match(/version\s*=\s*"([^"]+)"/)?.[1] || null;
  const authorsStr = raw.match(/authors\s*=\s*"([^"]+)"/)?.[1] || '';
  const license = raw.match(/license\s*=\s*"([^"]+)"/)?.[1] || null;
  const descMatch = raw.match(/description\s*=\s*'''([\s\S]*?)'''|description\s*=\s*"([^"]+)"/);
  const description = (descMatch?.[1] || descMatch?.[2] || '').trim() || null;

  const deps: ModDependencyRef[] = [];
  let mcReq: string | null = null;
  const depBlocks = raw.split(/\[\[dependencies\.[^\]]+\]\]/).slice(1);
  for (const blk of depBlocks) {
    const depId = blk.match(/modId\s*=\s*"([^"]+)"/)?.[1] || '';
    const verRange = blk.match(/versionRange\s*=\s*"([^"]+)"/)?.[1] || '*';
    const mandatoryMatch = blk.match(/mandatory\s*=\s*(true|false)/)?.[1];
    const typeMatch = blk.match(/type\s*=\s*"([^"]+)"/)?.[1];
    const required = mandatoryMatch === 'true' || typeMatch === 'required';
    if (depId) {
      if (depId === 'minecraft') mcReq = verRange;
      deps.push({ modId: depId, versionRequirement: verRange, required });
    }
  }

  return {
    loader,
    modId,
    name,
    version,
    authors: authorsStr ? authorsStr.split(',').map((s) => s.trim()).filter(Boolean) : [],
    description,
    license,
    gameVersionRequirement: mcReq,
    dependencies: deps,
    conflictsWith: [] as string[],
  };
}

export async function inspectModJarBuffer(buffer: Buffer): Promise<{
  loader: string;
  modId: string | null;
  name: string | null;
  version: string | null;
  authors: string[];
  description: string | null;
  license: string | null;
  gameVersionRequirement: string | null;
  dependencies: ModDependencyRef[];
  conflictsWith: string[];
}> {
  const zip = await JSZip.loadAsync(buffer);

  // 1. Fabric (fabric.mod.json)
  const fabricEntry = zip.file('fabric.mod.json');
  if (fabricEntry) {
    const text = await fabricEntry.async('text');
    const json = JSON.parse(text) as Record<string, unknown>;
    const deps: ModDependencyRef[] = [];
    let mcReq: string | null = null;
    if (json.depends && typeof json.depends === 'object') {
      for (const [k, v] of Object.entries(json.depends as Record<string, unknown>)) {
        const req = typeof v === 'string' ? v : Array.isArray(v) ? v.join(' || ') : '*';
        if (k === 'minecraft') mcReq = req;
        deps.push({ modId: k, versionRequirement: req, required: true });
      }
    }
    const conflicts: string[] = [];
    for (const key of ['breaks', 'conflicts']) {
      const obj = json[key];
      if (obj && typeof obj === 'object') {
        conflicts.push(...Object.keys(obj as Record<string, unknown>));
      }
    }
    const authors = Array.isArray(json.authors)
      ? json.authors
          .map((a) => (typeof a === 'string' ? a : (a as { name?: string })?.name || ''))
          .filter(Boolean)
      : [];
    const lic = json.license;
    const license = typeof lic === 'string' ? lic : Array.isArray(lic) ? String(lic[0] || '') || null : null;
    return {
      loader: 'fabric',
      modId: typeof json.id === 'string' ? json.id : null,
      name: typeof json.name === 'string' ? json.name : null,
      version: typeof json.version === 'string' ? json.version : null,
      authors,
      description: typeof json.description === 'string' ? json.description : null,
      license,
      gameVersionRequirement: mcReq,
      dependencies: deps,
      conflictsWith: conflicts,
    };
  }

  // 2. Quilt (quilt.mod.json)
  const quiltEntry = zip.file('quilt.mod.json');
  if (quiltEntry) {
    const text = await quiltEntry.async('text');
    const json = JSON.parse(text) as {
      quilt_loader?: {
        id?: string;
        version?: string;
        metadata?: { name?: string; description?: string; license?: string; contributors?: Record<string, string> };
        depends?: Array<{ id?: string; versions?: string; optional?: boolean }>;
      };
    };
    const ql = json.quilt_loader || {};
    const deps: ModDependencyRef[] = [];
    let mcReq: string | null = null;
    for (const d of ql.depends || []) {
      if (!d.id) continue;
      const req = typeof d.versions === 'string' ? d.versions : '*';
      if (d.id === 'minecraft') mcReq = req;
      deps.push({ modId: d.id, versionRequirement: req, required: !d.optional });
    }
    return {
      loader: 'quilt',
      modId: ql.id || null,
      name: ql.metadata?.name || null,
      version: ql.version || null,
      authors: ql.metadata?.contributors ? Object.keys(ql.metadata.contributors) : [],
      description: ql.metadata?.description || null,
      license: ql.metadata?.license || null,
      gameVersionRequirement: mcReq,
      dependencies: deps,
      conflictsWith: [],
    };
  }

  // 3. NeoForge & Forge TOML
  const neoEntry = zip.file('META-INF/neoforge.mods.toml');
  if (neoEntry) {
    return parseSimpleTomlMods(await neoEntry.async('text'), 'neoforge');
  }
  const forgeEntry = zip.file('META-INF/mods.toml');
  if (forgeEntry) {
    return parseSimpleTomlMods(await forgeEntry.async('text'), 'forge');
  }

  // 4. Legacy Forge mcmod.info
  const legacyEntry = zip.file('mcmod.info');
  if (legacyEntry) {
    const parsed = JSON.parse(await legacyEntry.async('text')) as unknown;
    const list = Array.isArray(parsed)
      ? parsed
      : (parsed as { modList?: unknown[] })?.modList || [];
    const first = list[0] as Record<string, unknown> | undefined;
    if (first) {
      return {
        loader: 'forge',
        modId: typeof first.modid === 'string' ? first.modid : null,
        name: typeof first.name === 'string' ? first.name : null,
        version: typeof first.version === 'string' ? first.version : null,
        authors: Array.isArray(first.authorList) ? first.authorList.map(String) : [],
        description: typeof first.description === 'string' ? first.description : null,
        license: null,
        gameVersionRequirement: typeof first.mcversion === 'string' ? first.mcversion : null,
        dependencies: [],
        conflictsWith: [],
      };
    }
  }

  return {
    loader: 'unknown',
    modId: null,
    name: null,
    version: null,
    authors: [],
    description: null,
    license: null,
    gameVersionRequirement: null,
    dependencies: [],
    conflictsWith: [],
  };
}

function getBackupDir(inst: GameInstanceRecord): string {
  return path.join(inst.gameDir, 'mods-backups');
}

export async function scanInstanceMods(inst: GameInstanceRecord): Promise<InstalledModView[]> {
  fs.mkdirSync(inst.modsDir, { recursive: true });
  const entries = fs.readdirSync(inst.modsDir, { withFileTypes: true });
  const mods: InstalledModView[] = [];
  for (const dirent of entries) {
    if (!dirent.isFile()) continue;
    const name = dirent.name;
    const enabled = name.endsWith('.jar');
    const disabled = name.endsWith('.jar.disabled');
    if (!enabled && !disabled) continue;

    const fullPath = path.join(inst.modsDir, name);
    const buf = fs.readFileSync(fullPath);
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
    let meta;
    try {
      meta = await inspectModJarBuffer(buf);
    } catch {
      meta = {
        loader: 'unknown',
        modId: null,
        name: null,
        version: null,
        authors: [],
        description: 'Metadata JAR tidak dapat dibaca (arsip rusak atau tidak standar).',
        license: null,
        gameVersionRequirement: null,
        dependencies: [],
        conflictsWith: [],
      };
    }
    mods.push({
      fileName: name,
      path: fullPath,
      enabled,
      ...meta,
      sizeBytes: buf.byteLength,
      sha256,
    });
  }
  return mods.sort((a, b) => a.fileName.toLowerCase().localeCompare(b.fileName.toLowerCase()));
}

const FRIENDLY_DEP_NAMES: Record<string, string> = {
  'fabric-api': 'Fabric API',
  fabric: 'Fabric API',
  'fabric-key-binding-api-v1': 'Fabric API',
  'fabric-resource-loader-v0': 'Fabric API',
  qsl: 'Quilt Standard Libraries',
  quilt_standard_libraries: 'Quilt Standard Libraries',
  'cloth-config': 'Cloth Config',
  cloth_config: 'Cloth Config',
  yet_another_config_lib_v3: 'YetAnotherConfigLib',
  modmenu: 'Mod Menu',
  sodium: 'Sodium',
  iris: 'Iris Shaders',
  geckolib: 'GeckoLib',
  curios: 'Curios API',
  architectury: 'Architectury API',
  kotlinforforge: 'Kotlin for Forge',
  'fabric-language-kotlin': 'Fabric Language Kotlin',
};

function parseVersionTuple(raw: string): number[] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0].split('+')[0];
  if (!cleaned || !/^\d+(?:\.\d+){0,3}$/.test(cleaned)) return null;
  return cleaned.split('.').map((p) => Number(p));
}

function compareVersionTuples(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    if (av !== bv) return av < bv ? -1 : 1;
  }
  return 0;
}

function matchesSingleSemverAtom(atom: string, mc: number[], mcRaw: string): boolean | null {
  const t = atom.trim();
  if (!t || t === '*' || t === 'x' || t === 'X') return true;
  if (/^\d+\.(?:x|X|\*)$/.test(t)) {
    const maj = Number(t.split('.')[0]);
    return mc[0] === maj;
  }
  if (/^\d+\.\d+\.(?:x|X|\*)$/.test(t)) {
    const [maj, min] = t.split('.').map(Number);
    return mc[0] === maj && (mc[1] ?? 0) === min;
  }
  const m = /^(>=|<=|>|<|=|\^|~)?\s*(\d+(?:\.\d+){0,3})$/.exec(t);
  if (!m) {
    if (t === mcRaw) return true;
    return null;
  }
  const op = m[1] || '=';
  const target = parseVersionTuple(m[2]);
  if (!target) return null;
  const cmp = compareVersionTuples(mc, target);
  if (op === '=') return cmp === 0;
  if (op === '>=') return cmp >= 0;
  if (op === '>') return cmp > 0;
  if (op === '<=') return cmp <= 0;
  if (op === '<') return cmp < 0;
  if (op === '~') {
    const sameMinor = mc[0] === target[0] && (mc[1] ?? 0) === (target[1] ?? 0);
    return sameMinor && cmp >= 0;
  }
  if (op === '^') {
    return mc[0] === target[0] && cmp >= 0;
  }
  return null;
}

function matchesMavenRange(range: string, mc: number[]): boolean | null {
  const trimmed = range.trim();
  const m = /^([[(])\s*([^,]*)\s*(?:,\s*([^\]\)]*)\s*)?([\])])$/.exec(trimmed);
  if (!m) return null;
  const [, open, lowRaw, highRaw, close] = m;
  const isSingle = highRaw === undefined;
  if (isSingle) {
    const exact = parseVersionTuple(lowRaw);
    if (!exact) return null;
    if (open === '[' && close === ']') return compareVersionTuples(mc, exact) === 0;
    return null;
  }
  if (lowRaw.trim()) {
    const low = parseVersionTuple(lowRaw);
    if (!low) return null;
    const c = compareVersionTuples(mc, low);
    if (open === '[' ? c < 0 : c <= 0) return false;
  }
  if (highRaw.trim()) {
    const high = parseVersionTuple(highRaw);
    if (!high) return null;
    const c = compareVersionTuples(mc, high);
    if (close === ']' ? c > 0 : c >= 0) return false;
  }
  return true;
}

/**
 * Checks whether a mod's Minecraft version requirement (Fabric SemVer, Forge/NeoForge Maven range,
 * or exact version string) matches the instance's Minecraft version.
 * Returns true (compatible), false (incompatible), or null (cannot be parsed reliably).
 */
export function isMcVersionCompatible(requirement: string, mcVersion: string): boolean | null {
  const req = requirement.trim();
  if (!req || req === '*' || req === mcVersion.trim()) return true;
  if (req.startsWith('${')) return null; // unexpanded Gradle placeholder like ${minecraft_version}

  const mc = parseVersionTuple(mcVersion);
  if (!mc) return req.includes(mcVersion) ? true : null;

  // Maven range syntax used by Forge/NeoForge (supports comma-separated OR unions like "[1.20.1,1.20.4],[1.21,)")
  if (/^[\[(]/.test(req)) {
    const segments = req.match(/[\[(][^\[\])]*[\])]/g);
    if (segments && segments.length > 0) {
      let sawKnown = false;
      for (const seg of segments) {
        const res = matchesMavenRange(seg, mc);
        if (res === true) return true;
        if (res === false) sawKnown = true;
      }
      return sawKnown ? false : null;
    }
  }

  // Fabric/Quilt SemVer syntax (supports || unions and space-separated AND clauses)
  const orGroups = req.split(/\s*\|\|\s*/).map((s) => s.trim()).filter(Boolean);
  if (orGroups.length === 0) return null;
  let sawDeterminate = false;
  for (const grp of orGroups) {
    // Keep operator attached to version e.g. ">= 1.21" -> ">=1.21"
    const normalized = grp.replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1');
    const atoms = normalized.split(/\s+/).filter(Boolean);
    let grpMatch = true;
    let grpKnown = true;
    for (const atom of atoms) {
      const r = matchesSingleSemverAtom(atom, mc, mcVersion.trim());
      if (r === false) {
        grpMatch = false;
        sawDeterminate = true;
        break;
      }
      if (r === null) grpKnown = false;
    }
    if (grpMatch && grpKnown) return true;
    if (grpKnown) sawDeterminate = true;
  }
  return sawDeterminate ? false : null;
}

export function analyzeInstanceMods(
  inst: GameInstanceRecord,
  mods: InstalledModView[]
): ModCompatibilityReport {
  const enabled = mods.filter((m) => m.enabled);
  const incompatibleMods: ModDiagnosticIssue[] = [];
  const missingDependencies: ModDiagnosticIssue[] = [];
  const conflicts: ModDiagnosticIssue[] = [];
  const builtins = new Set(['minecraft', 'java', 'fabricloader', 'quilt_loader', 'forge', 'neoforge', 'fml']);

  const idToFiles = new Map<string, string[]>();
  for (const m of enabled) {
    if (!m.modId) continue;
    const key = m.modId.toLowerCase();
    const list = idToFiles.get(key) || [];
    list.push(m.fileName);
    idToFiles.set(key, list);
  }

  for (const m of enabled) {
    if (m.loader === 'unknown') {
      incompatibleMods.push({
        severity: 'error',
        kind: 'loader_mismatch',
        modFile: m.fileName,
        message: 'Metadata mod tidak ditemukan atau file JAR rusak (tidak ada fabric.mod.json / quilt.mod.json / mods.toml / neoforge.mods.toml / mcmod.info).',
      });
      continue;
    }

    const loaderMatch =
      inst.modLoader === 'vanilla' || inst.modLoader === 'optifine'
        ? false
        : inst.modLoader === 'quilt'
          ? m.loader === 'quilt' || m.loader === 'fabric'
          : m.loader === inst.modLoader;

    if (!loaderMatch) {
      let msg: string;
      if (inst.modLoader === 'vanilla') {
        msg = `Instance menggunakan Vanilla, mod '${m.loader}' tidak akan dimuat Minecraft.`;
      } else if (inst.modLoader === 'optifine') {
        msg = `Instance menggunakan OptiFine (shader/grafis), mod '${m.loader}' tidak didukung tanpa modloader.`;
      } else if (inst.modLoader === 'neoforge' && m.loader === 'forge') {
        msg = `Mod Forge tidak kompatibel langsung dengan instance NeoForge (${inst.versionId}). Gunakan versi mod khusus NeoForge.`;
      } else if (inst.modLoader === 'forge' && m.loader === 'neoforge') {
        msg = `Mod NeoForge tidak kompatibel dengan instance Forge (${inst.versionId}). Gunakan versi mod khusus Forge.`;
      } else {
        msg = `Loader mod '${m.loader}' tidak cocok dengan instance '${inst.modLoader}'.`;
      }
      incompatibleMods.push({
        severity: 'error',
        kind: 'loader_mismatch',
        modFile: m.fileName,
        message: msg,
      });
    }

    if (m.gameVersionRequirement) {
      const req = m.gameVersionRequirement.trim();
      const compat = isMcVersionCompatible(req, inst.versionId);
      if (compat === false) {
        incompatibleMods.push({
          severity: 'error',
          kind: 'mc_version_mismatch',
          modFile: m.fileName,
          message: `Tidak kompatibel dengan Minecraft ${inst.versionId} (mod membutuhkan versi '${req}').`,
        });
      }
    }

    for (const dep of m.dependencies) {
      if (!dep.required) continue;
      const key = dep.modId.toLowerCase();
      if (builtins.has(key)) continue;
      // Treat fabric & fabric-api as equivalent aliases in fabric.mod.json
      const satisfied =
        idToFiles.has(key) ||
        (key === 'fabric' && idToFiles.has('fabric-api')) ||
        (key === 'fabric-api' && idToFiles.has('fabric')) ||
        (key === 'qsl' && idToFiles.has('quilt_standard_libraries')) ||
        (key === 'quilt_standard_libraries' && idToFiles.has('qsl'));
      if (!satisfied) {
        const friendly = FRIENDLY_DEP_NAMES[key];
        missingDependencies.push({
          severity: 'error',
          kind: 'missing_dependency',
          modFile: m.fileName,
          message: `Dependency wajib '${friendly ? `${friendly} (${dep.modId})` : dep.modId}' (${dep.versionRequirement}) tidak ditemukan di folder mods/.`,
        });
      }
    }

    for (const cid of m.conflictsWith) {
      const key = cid.toLowerCase();
      const others = idToFiles.get(key);
      if (others && others.length > 0) {
        conflicts.push({
          severity: 'error',
          kind: 'declared_conflict',
          modFile: m.fileName,
          message: `Menyatakan konflik dengan '${cid}' (${others.join(', ')}).`,
        });
      }
    }
  }

  for (const [modId, files] of idToFiles.entries()) {
    if (files.length > 1) {
      conflicts.push({
        severity: 'error',
        kind: 'duplicate_mod_id',
        modFile: files.join(', '),
        message: `Duplikat modId '${modId}' pada ${files.length} file.`,
      });
    }
  }

  const healthy =
    incompatibleMods.every((i) => i.severity !== 'error') &&
    missingDependencies.length === 0 &&
    conflicts.length === 0;

  return {
    instanceId: inst.id,
    instanceLoader: inst.modLoader,
    minecraftVersion: inst.versionId,
    totalMods: mods.length,
    enabledMods: enabled.length,
    incompatibleMods,
    missingDependencies,
    conflicts,
    healthy,
  };
}

export async function importJarBufferToInstance(
  inst: GameInstanceRecord,
  originalFileName: string,
  buffer: Buffer
): Promise<InstalledModView> {
  if (buffer.byteLength === 0) throw new Error('File JAR kosong.');
  if (buffer.byteLength > MAX_JAR_BYTES) throw new Error('Ukuran JAR melebihi batas aman 45 MB.');

  const safeName = sanitizeSingleFileName(originalFileName);
  if (!safeName || !safeName.toLowerCase().endsWith('.jar')) {
    throw new Error('Nama file tidak valid atau bukan ekstensi .jar.');
  }
  const dest = confineInside(inst.modsDir, safeName);
  if (!dest) throw new Error('Lokasi tujuan mod ditolak.');

  // Validate real ZIP/JAR structure & extract metadata
  const meta = await inspectModJarBuffer(buffer);
  fs.mkdirSync(inst.modsDir, { recursive: true });
  fs.writeFileSync(dest, buffer);

  return {
    fileName: safeName,
    path: dest,
    enabled: true,
    ...meta,
    sizeBytes: buffer.byteLength,
    sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
  };
}

export function toggleInstanceMod(inst: GameInstanceRecord, fileName: string, enabled: boolean): string {
  const src = confineInside(inst.modsDir, fileName);
  if (!src || !fs.existsSync(src)) throw new Error('File mod tidak ditemukan.');

  const base = path.basename(src);
  const nextName = enabled
    ? base.replace(/\.disabled$/i, '')
    : base.endsWith('.disabled')
      ? base
      : `${base}.disabled`;
  const dst = confineInside(inst.modsDir, nextName);
  if (!dst) throw new Error('Nama target mod tidak valid.');
  if (src !== dst) fs.renameSync(src, dst);
  return nextName;
}

export function removeInstanceMod(inst: GameInstanceRecord, fileName: string): void {
  const target = confineInside(inst.modsDir, fileName);
  if (!target || !fs.existsSync(target)) throw new Error('File mod tidak ditemukan.');
  fs.unlinkSync(target);
}

export async function createModsBackup(inst: GameInstanceRecord): Promise<ModBackupInfo> {
  const backupDir = getBackupDir(inst);
  fs.mkdirSync(backupDir, { recursive: true });
  fs.mkdirSync(inst.modsDir, { recursive: true });

  const zip = new JSZip();
  let modCount = 0;
  for (const dirent of fs.readdirSync(inst.modsDir, { withFileTypes: true })) {
    if (!dirent.isFile()) continue;
    if (!dirent.name.endsWith('.jar') && !dirent.name.endsWith('.jar.disabled')) continue;
    zip.file(dirent.name, fs.readFileSync(path.join(inst.modsDir, dirent.name)));
    modCount += 1;
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `mods-backup-${stamp}.zip`;
  const outPath = path.join(backupDir, fileName);
  const content = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(outPath, content);

  return {
    fileName,
    path: outPath,
    sizeBytes: content.byteLength,
    modCount,
    createdAt: new Date().toISOString(),
  };
}

export async function listModsBackups(inst: GameInstanceRecord): Promise<ModBackupInfo[]> {
  const dir = getBackupDir(inst);
  if (!fs.existsSync(dir)) return [];
  const results: ModBackupInfo[] = [];
  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!dirent.isFile() || !dirent.name.endsWith('.zip')) continue;
    const full = path.join(dir, dirent.name);
    const stat = fs.statSync(full);
    let modCount = 0;
    try {
      const z = await JSZip.loadAsync(fs.readFileSync(full));
      modCount = Object.keys(z.files).filter((k) => !z.files[k].dir).length;
    } catch {
      modCount = 0;
    }
    results.push({
      fileName: dirent.name,
      path: full,
      sizeBytes: stat.size,
      modCount,
      createdAt: stat.mtime.toISOString(),
    });
  }
  return results.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function restoreModsBackup(inst: GameInstanceRecord, backupFileName: string): Promise<number> {
  const dir = getBackupDir(inst);
  const target = confineInside(dir, backupFileName);
  if (!target || !fs.existsSync(target) || !target.endsWith('.zip')) {
    throw new Error('File backup tidak ditemukan.');
  }
  const zip = await JSZip.loadAsync(fs.readFileSync(target));
  fs.mkdirSync(inst.modsDir, { recursive: true });
  let restored = 0;
  for (const [entryName, entry] of Object.entries(zip.files)) {
    if (entry.dir) continue;
    const safe = sanitizeSingleFileName(entryName);
    if (!safe || (!safe.endsWith('.jar') && !safe.endsWith('.jar.disabled'))) continue;
    const dest = confineInside(inst.modsDir, safe);
    if (!dest) continue;
    const data = await entry.async('nodebuffer');
    fs.writeFileSync(dest, data);
    restored += 1;
  }
  return restored;
}

// ============================================================================
// Official Mod Loader Metadata Queries
// ============================================================================

const LOADER_META_CACHE = new Map<string, { expiresAt: number; value: unknown }>();
const LOADER_CACHE_TTL_MS = 300_000;

function getLoaderCache<T>(key: string): T | null {
  const hit = LOADER_META_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    LOADER_META_CACHE.delete(key);
    return null;
  }
  return hit.value as T;
}

function setLoaderCache(key: string, value: unknown, ttlMs = LOADER_CACHE_TTL_MS): void {
  if (LOADER_META_CACHE.size >= 80) {
    const firstKey = LOADER_META_CACHE.keys().next().value;
    if (firstKey !== undefined) LOADER_META_CACHE.delete(firstKey);
  }
  LOADER_META_CACHE.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function parseOptiFineDownloadsHtml(html: string): Map<string, LoaderVersionEntry[]> {
  const map = new Map<string, LoaderVersionEntry[]>();
  const headingRe = /<h2[^>]*>\s*Minecraft\s+([0-9]+\.[0-9]+(?:\.[0-9]+)?)\s*<\/h2>/gi;
  const headings: Array<{ mcVersion: string; start: number; end: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = headingRe.exec(html)) !== null) {
    headings.push({ mcVersion: m[1].trim(), start: m.index, end: headingRe.lastIndex });
  }
  for (let i = 0; i < headings.length; i++) {
    const { mcVersion, end } = headings[i];
    const sliceEnd = i + 1 < headings.length ? headings[i + 1].start : html.length;
    const section = html.slice(end, sliceEnd);
    const seen = new Set<string>();
    const entries: LoaderVersionEntry[] = [];
    // Match official OptiFine jar filenames referenced in adloadx/downloadx links
    const linkRe = /(?:adloadx|downloadx)\?f=(OptiFine_[^"'&\s<>]+\.jar)/gi;
    let lm: RegExpExecArray | null;
    while ((lm = linkRe.exec(section)) !== null) {
      const jarName = lm[1];
      if (!jarName.includes(`_${mcVersion}_`)) continue;
      if (seen.has(jarName)) continue;
      seen.add(jarName);
      const cleanLabel = jarName
        .replace(/^OptiFine_/, '')
        .replace(/\.jar$/i, '')
        .replace(`${mcVersion}_`, '')
        .replace(/_/g, ' ');
      const isPreview = /\bpre\d*\b/i.test(cleanLabel);
      entries.push({
        version: cleanLabel,
        stable: !isPreview,
        installerUrl: `https://optifine.net/adloadx?f=${encodeURIComponent(jarName)}`,
        metadataUrl: 'https://optifine.net/downloads',
        sourceHost: 'optifine.net',
        releaseDate: null,
      });
    }
    if (entries.length > 0) map.set(mcVersion, entries.slice(0, 15));
  }
  return map;
}

export async function fetchOfficialLoaderVersions(
  loader: ModLoaderId,
  mcVersion: string
): Promise<{ loader: ModLoaderId; mcVersion: string; source: string; versions: LoaderVersionEntry[]; note?: string }> {
  if (loader === 'vanilla') {
    return {
      loader: 'vanilla',
      mcVersion,
      source: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
      versions: [
        {
          version: mcVersion,
          stable: true,
          installerUrl: null,
          metadataUrl: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
          sourceHost: 'piston-meta.mojang.com',
          releaseDate: null,
        },
      ],
    };
  }

  const cacheKey = `loader:${loader}:${mcVersion}`;
  const cached = getLoaderCache<{ loader: ModLoaderId; mcVersion: string; source: string; versions: LoaderVersionEntry[]; note?: string }>(cacheKey);
  if (cached) return cached;

  if (loader === 'optifine') {
    const url = 'https://optifine.net/downloads';
    assertOfficialHttpsUrl(url);
    const res = await fetch(url, {
      headers: { 'User-Agent': MOD_USER_AGENT, Accept: 'text/html' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Halaman resmi OptiFine HTTP ${res.status}`);
    const html = await res.text();
    const byMc = parseOptiFineDownloadsHtml(html);
    const versions = byMc.get(mcVersion) || [];
    const out = {
      loader: 'optifine' as const,
      mcVersion,
      source: url,
      versions,
      note:
        versions.length === 0
          ? 'OptiFine belum tersedia untuk versi Minecraft ini.'
          : 'OptiFine tidak menyediakan API unduhan langsung; installer diunduh dari halaman resmi optifine.net.',
    };
    setLoaderCache(cacheKey, out, 600_000);
    return out;
  }

  if (loader === 'fabric') {
    const url = `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}`;
    assertOfficialHttpsUrl(url);
    const res = await fetch(url, {
      headers: { 'User-Agent': MOD_USER_AGENT },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Fabric Meta API HTTP ${res.status}`);
    const data = (await res.json()) as Array<{ loader: { version: string; stable: boolean } }>;
    const out = {
      loader,
      mcVersion,
      source: 'https://meta.fabricmc.net',
      versions: data.map((item) => ({
        version: item.loader.version,
        stable: Boolean(item.loader.stable),
        installerUrl: `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(item.loader.version)}/profile/json`,
        metadataUrl: `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(item.loader.version)}/profile/json`,
        sourceHost: 'meta.fabricmc.net',
      })),
      note: data.length === 0 ? 'Fabric belum tersedia untuk versi Minecraft ini.' : undefined,
    };
    setLoaderCache(cacheKey, out);
    return out;
  }

  if (loader === 'quilt') {
    const url = `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}`;
    assertOfficialHttpsUrl(url);
    const res = await fetch(url, {
      headers: { 'User-Agent': MOD_USER_AGENT },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`Quilt Meta API HTTP ${res.status}`);
    const data = (await res.json()) as Array<{ loader: { version: string } }>;
    const out = {
      loader,
      mcVersion,
      source: 'https://meta.quiltmc.org',
      versions: data.map((item) => ({
        version: item.loader.version,
        stable: !item.loader.version.includes('beta'),
        installerUrl: `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(item.loader.version)}/profile/json`,
        metadataUrl: `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(item.loader.version)}/profile/json`,
        sourceHost: 'meta.quiltmc.org',
      })),
      note: data.length === 0 ? 'Quilt belum tersedia untuk versi Minecraft ini.' : undefined,
    };
    setLoaderCache(cacheKey, out);
    return out;
  }

  if (loader === 'neoforge') {
    // Minecraft 1.20.1 uses legacy net.neoforged:forge; 1.20.2+ uses net.neoforged:neoforge
    const isLegacy1201 = mcVersion === '1.20.1';
    const url = isLegacy1201
      ? 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/forge'
      : 'https://maven.neoforged.net/api/maven/versions/releases/net/neoforged/neoforge';
    assertOfficialHttpsUrl(url);
    const res = await fetch(url, {
      headers: { 'User-Agent': MOD_USER_AGENT },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`NeoForge Maven API HTTP ${res.status}`);
    const data = (await res.json()) as { versions?: string[] };
    const all = data.versions || [];
    let filtered: string[] = [];
    if (isLegacy1201) {
      filtered = all.filter((v) => v.startsWith('1.20.1-')).reverse();
    } else {
      const parts = mcVersion.split('.');
      const prefix =
        parts.length >= 2 && parts[0] === '1'
          ? `${parts[1]}.${parts[2] || '0'}.`
          : '';
      filtered = prefix ? all.filter((v) => v.startsWith(prefix)).reverse() : [];
    }
    const artifact = isLegacy1201 ? 'forge' : 'neoforge';
    const out = {
      loader,
      mcVersion,
      source: 'https://maven.neoforged.net',
      versions: filtered.map((ver) => ({
        version: ver,
        stable: !ver.includes('beta') && !ver.includes('alpha'),
        installerUrl: `https://maven.neoforged.net/releases/net/neoforged/${artifact}/${encodeURIComponent(ver)}/${artifact}-${encodeURIComponent(ver)}-installer.jar`,
        metadataUrl: url,
        sourceHost: 'maven.neoforged.net',
      })),
      note:
        filtered.length === 0
          ? `NeoForge belum tersedia untuk Minecraft ${mcVersion} (mendukung 1.20.1 dan 1.20.2+).`
          : isLegacy1201
            ? 'NeoForge 1.20.1 menggunakan artefak resmi net.neoforged:forge.'
            : undefined,
    };
    setLoaderCache(cacheKey, out);
    return out;
  }

  // Forge official promotions index + full maven-metadata.xml catalog
  const promoUrl = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
  const metaUrl = 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml';
  assertOfficialHttpsUrl(promoUrl);
  assertOfficialHttpsUrl(metaUrl);

  const versions: LoaderVersionEntry[] = [];
  const seen = new Set<string>();
  let recommendedVer: string | null = null;
  let latestVer: string | null = null;

  try {
    const res = await fetch(promoUrl, {
      headers: { 'User-Agent': MOD_USER_AGENT },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = (await res.json()) as { promos?: Record<string, string> };
      const promos = data.promos || {};
      if (promos[`${mcVersion}-recommended`]) {
        recommendedVer = `${mcVersion}-${promos[`${mcVersion}-recommended`]}`;
      }
      if (promos[`${mcVersion}-latest`]) {
        latestVer = `${mcVersion}-${promos[`${mcVersion}-latest`]}`;
      }
    }
  } catch {
    // Fall back to maven-metadata.xml below
  }

  for (const [fullVer, isStable] of [
    [recommendedVer, true],
    [latestVer, false],
  ] as const) {
    if (fullVer && !seen.has(fullVer)) {
      seen.add(fullVer);
      versions.push({
        version: fullVer,
        stable: isStable,
        installerUrl: `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(fullVer)}/forge-${encodeURIComponent(fullVer)}-installer.jar`,
        metadataUrl: promoUrl,
        sourceHost: 'maven.minecraftforge.net',
      });
    }
  }

  try {
    const xmlRes = await fetch(metaUrl, {
      headers: { 'User-Agent': MOD_USER_AGENT, Accept: 'application/xml,text/xml' },
      signal: AbortSignal.timeout(10000),
    });
    if (xmlRes.ok) {
      const xml = await xmlRes.text();
      const prefix = `${mcVersion}-`;
      const matches: string[] = [];
      const re = /<version>\s*([^<\s]+)\s*<\/version>/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(xml)) !== null) {
        const v = m[1].trim();
        if (v.startsWith(prefix)) matches.push(v);
      }
      for (const fullVer of matches.reverse()) {
        if (seen.has(fullVer)) continue;
        seen.add(fullVer);
        versions.push({
          version: fullVer,
          stable: fullVer === recommendedVer,
          installerUrl: `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(fullVer)}/forge-${encodeURIComponent(fullVer)}-installer.jar`,
          metadataUrl: metaUrl,
          sourceHost: 'maven.minecraftforge.net',
        });
      }
    }
  } catch {
    // Keep promoted versions if maven-metadata.xml fails
  }

  const out = {
    loader: 'forge' as const,
    mcVersion,
    source: 'https://files.minecraftforge.net',
    versions,
    note: versions.length === 0 ? 'Forge belum tersedia untuk versi Minecraft ini.' : undefined,
  };
  setLoaderCache(cacheKey, out);
  return out;
}

export async function fetchFabricApiDependency(mcVersion: string): Promise<FabricApiInfo> {
  const projectUrl = 'https://modrinth.com/mod/fabric-api';
  const cacheKey = `fabric-api:${mcVersion}`;
  const cached = getLoaderCache<FabricApiInfo>(cacheKey);
  if (cached) return cached;

  const q = new URLSearchParams({
    game_versions: JSON.stringify([mcVersion]),
    loaders: JSON.stringify(['fabric']),
  });
  const url = `https://api.modrinth.com/v2/project/P7dR8mSH/version?${q.toString()}`;
  assertOfficialHttpsUrl(url);
  const res = await fetch(url, {
    headers: { 'User-Agent': MOD_USER_AGENT },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    return {
      available: false,
      versionId: null,
      versionNumber: null,
      fileName: null,
      downloadUrl: null,
      sha1: null,
      sizeBytes: 0,
      datePublished: null,
      projectUrl,
    };
  }
  const rows = (await res.json()) as Array<{
    id: string;
    version_number: string;
    date_published?: string;
    files?: Array<{ filename: string; url: string; size: number; primary: boolean; hashes?: { sha1?: string } }>;
  }>;
  const latest = rows[0];
  const file = latest?.files?.find((f) => f.primary) || latest?.files?.[0];
  const info: FabricApiInfo = latest && file
    ? {
        available: true,
        versionId: latest.id,
        versionNumber: latest.version_number,
        fileName: file.filename,
        downloadUrl: file.url,
        sha1: file.hashes?.sha1 || null,
        sizeBytes: file.size || 0,
        datePublished: latest.date_published || null,
        projectUrl,
      }
    : {
        available: false,
        versionId: null,
        versionNumber: null,
        fileName: null,
        downloadUrl: null,
        sha1: null,
        sizeBytes: 0,
        datePublished: null,
        projectUrl,
      };
  setLoaderCache(cacheKey, info);
  return info;
}

export async function fetchAllLoadersAvailability(mcVersion: string): Promise<LoaderAvailabilityItem[]> {
  const loaders: ModLoaderId[] = ['vanilla', 'optifine', 'fabric', 'forge', 'neoforge', 'quilt'];
  const sourceUrls: Record<ModLoaderId, string> = {
    vanilla: 'https://piston-meta.mojang.com',
    optifine: 'https://optifine.net/downloads',
    fabric: 'https://meta.fabricmc.net',
    forge: 'https://files.minecraftforge.net',
    neoforge: 'https://maven.neoforged.net',
    quilt: 'https://meta.quiltmc.org',
  };
  const settled = await Promise.allSettled(
    loaders.map((loader) => fetchOfficialLoaderVersions(loader, mcVersion))
  );
  return loaders.map((loader, idx) => {
    if (loader === 'vanilla') {
      return {
        loader: 'vanilla',
        status: 'official',
        count: 1,
        latestVersion: mcVersion,
        sourceUrl: sourceUrls.vanilla,
        note: 'Metadata resmi Mojang',
      };
    }
    const r = settled[idx];
    if (r.status === 'rejected') {
      return {
        loader,
        status: 'error',
        count: 0,
        latestVersion: null,
        sourceUrl: sourceUrls[loader],
        note: 'Metadata resmi belum dapat dijangkau.',
      };
    }
    const data = r.value;
    if (data.versions.length === 0) {
      return {
        loader,
        status: 'unavailable',
        count: 0,
        latestVersion: null,
        sourceUrl: data.source,
        note:
          data.note ||
          (loader === 'optifine'
            ? 'OptiFine belum tersedia untuk versi Minecraft ini.'
            : `Belum tersedia untuk Minecraft ${mcVersion}.`),
      };
    }
    return {
      loader,
      status: 'available',
      count: data.versions.length,
      latestVersion: data.versions[0]?.version || null,
      sourceUrl: data.source,
      note: data.note || null,
    };
  });
}

// ============================================================================
// Official Modrinth API v2 & CurseForge API v1 Search/Install
// ============================================================================

const MOD_SEARCH_CACHE = new Map<string, { expiresAt: number; value: unknown }>();
const MOD_SEARCH_CACHE_TTL_MS = 180_000;
const MOD_CACHE_MAX_ENTRIES = 120;

function getModCache<T>(key: string): T | null {
  const hit = MOD_SEARCH_CACHE.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    MOD_SEARCH_CACHE.delete(key);
    return null;
  }
  return hit.value as T;
}

function setModCache(key: string, value: unknown, ttlMs = MOD_SEARCH_CACHE_TTL_MS): void {
  if (MOD_SEARCH_CACHE.size >= MOD_CACHE_MAX_ENTRIES) {
    const firstKey = MOD_SEARCH_CACHE.keys().next().value;
    if (firstKey !== undefined) MOD_SEARCH_CACHE.delete(firstKey);
  }
  MOD_SEARCH_CACHE.set(key, { expiresAt: Date.now() + ttlMs, value });
}

function normalizeModrinthIndex(sort?: string): 'relevance' | 'downloads' | 'newest' | 'updated' {
  if (sort === 'downloads' || sort === 'newest' || sort === 'updated') return sort;
  return 'relevance';
}

export async function searchModrinthPaged(params: {
  query: string;
  mcVersion?: string;
  loader?: string;
  category?: string;
  sort?: string;
  limit?: number;
  offset?: number;
}): Promise<{ items: RemoteModSearchItem[]; totalHits: number; offset: number; limit: number }> {
  const facets: string[][] = [['project_type:mod']];
  if (params.mcVersion) facets.push([`versions:${params.mcVersion}`]);
  if (params.loader && params.loader !== 'vanilla' && params.loader !== 'all') {
    facets.push([`categories:${params.loader}`]);
  }
  if (params.category && params.category !== 'all' && /^[a-z0-9_-]{2,40}$/i.test(params.category)) {
    facets.push([`categories:${params.category.toLowerCase()}`]);
  }
  const limit = Math.max(1, Math.min(25, Math.floor(params.limit || 12)));
  const offset = Math.max(0, Math.min(5000, Math.floor(params.offset || 0)));
  const index = normalizeModrinthIndex(params.sort);
  const query = (params.query || '').trim();
  const url = `https://api.modrinth.com/v2/search?query=${encodeURIComponent(query)}&limit=${limit}&offset=${offset}&index=${index}&facets=${encodeURIComponent(JSON.stringify(facets))}`;
  assertOfficialHttpsUrl(url);

  const cached = getModCache<{ items: RemoteModSearchItem[]; totalHits: number; offset: number; limit: number }>(url);
  if (cached) return cached;

  const res = await fetch(url, {
    headers: { 'User-Agent': MOD_USER_AGENT },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Modrinth API HTTP ${res.status}`);
  const data = (await res.json()) as {
    total_hits?: number;
    offset?: number;
    limit?: number;
    hits?: Array<{
      project_id: string;
      slug: string;
      title: string;
      author: string;
      description: string;
      latest_version?: string;
      versions?: string[];
      categories?: string[];
      downloads?: number;
      license?: string;
      icon_url?: string;
      date_modified?: string;
    }>;
  };

  const loaderSet = new Set(['fabric', 'forge', 'neoforge', 'quilt']);
  const result = {
    totalHits: Number.isFinite(data.total_hits) ? Number(data.total_hits) : (data.hits || []).length,
    offset: Number.isFinite(data.offset) ? Number(data.offset) : offset,
    limit: Number.isFinite(data.limit) ? Number(data.limit) : limit,
    items: (data.hits || []).map((h) => ({
      source: 'modrinth' as const,
      projectId: h.project_id,
      slug: h.slug,
      name: h.title,
      developer: h.author,
      description: h.description,
      latestVersion: h.latest_version || null,
      gameVersions: (h.versions || []).slice(-6),
      loaders: (h.categories || []).filter((c) => loaderSet.has(c)),
      downloads: h.downloads || 0,
      license: h.license || null,
      iconUrl: h.icon_url || null,
      projectUrl: `https://modrinth.com/mod/${h.slug}`,
      categories: (h.categories || []).filter((c) => !loaderSet.has(c)).slice(0, 5),
      dateModified: h.date_modified || null,
    })),
  };
  setModCache(url, result);
  return result;
}

export async function searchModrinth(params: {
  query: string;
  mcVersion?: string;
  loader?: string;
  limit?: number;
}): Promise<RemoteModSearchItem[]> {
  const paged = await searchModrinthPaged(params);
  return paged.items;
}

export async function fetchModrinthVersions(
  projectId: string,
  mcVersion?: string,
  loader?: string
): Promise<RemoteModVersionItem[]> {
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(projectId)) {
    throw new Error('ID proyek Modrinth tidak valid.');
  }
  const q = new URLSearchParams();
  if (mcVersion) q.set('game_versions', JSON.stringify([mcVersion]));
  if (loader && loader !== 'vanilla' && loader !== 'all') q.set('loaders', JSON.stringify([loader]));
  const url = `https://api.modrinth.com/v2/project/${encodeURIComponent(projectId)}/version?${q.toString()}`;
  assertOfficialHttpsUrl(url);

  const cached = getModCache<RemoteModVersionItem[]>(url);
  if (cached) return cached;

  const res = await fetch(url, {
    headers: { 'User-Agent': MOD_USER_AGENT },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`Modrinth Version API HTTP ${res.status}`);
  const rows = (await res.json()) as Array<{
    id: string;
    name: string;
    version_number: string;
    date_published?: string;
    changelog?: string | null;
    game_versions: string[];
    loaders: string[];
    files: Array<{ filename: string; url: string; size: number; primary: boolean; hashes?: { sha1?: string } }>;
    dependencies?: Array<{ project_id: string | null; version_id: string | null; dependency_type: string }>;
  }>;

  const sliced = rows.slice(0, 20);
  const depIds = Array.from(
    new Set(
      sliced
        .flatMap((r) => r.dependencies || [])
        .map((d) => d.project_id)
        .filter((id): id is string => Boolean(id && /^[a-zA-Z0-9_-]{2,64}$/.test(id)))
    )
  ).slice(0, 40);

  const depNames: Record<string, string> = {};
  if (depIds.length > 0) {
    try {
      const lookupUrl = `https://api.modrinth.com/v2/projects?ids=${encodeURIComponent(JSON.stringify(depIds))}`;
      assertOfficialHttpsUrl(lookupUrl);
      const lRes = await fetch(lookupUrl, {
        headers: { 'User-Agent': MOD_USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (lRes.ok) {
        const projects = (await lRes.json()) as Array<{ id: string; title: string }>;
        for (const p of projects) depNames[p.id] = p.title;
      }
    } catch {
      // Non-fatal: keep projectId visible even if batch title lookup fails
    }
  }

  const out = sliced.flatMap((row) => {
    const file = row.files.find((f) => f.primary) || row.files[0];
    if (!file) return [];
    return [
      {
        versionId: row.id,
        name: row.name,
        versionNumber: row.version_number,
        gameVersions: row.game_versions || [],
        loaders: row.loaders || [],
        fileName: file.filename,
        downloadUrl: file.url,
        sizeBytes: file.size || 0,
        sha1: file.hashes?.sha1 || null,
        datePublished: row.date_published || null,
        changelog: typeof row.changelog === 'string' ? row.changelog.slice(0, 8000) : null,
        dependencies: (row.dependencies || []).map((d) => ({
          projectId: d.project_id,
          versionId: d.version_id,
          dependencyType: d.dependency_type,
          name: d.project_id ? depNames[d.project_id] || null : null,
        })),
      },
    ];
  });
  setModCache(url, out, 300_000);
  return out;
}

export async function searchCurseForge(params: {
  query: string;
  mcVersion?: string;
  loader?: string;
  sort?: string;
  offset?: number;
  limit?: number;
}): Promise<
  | { configured: true; items: RemoteModSearchItem[]; totalHits: number; offset: number; limit: number }
  | { configured: false; error: string }
> {
  const apiKey = process.env.CURSEFORGE_API_KEY?.trim();
  if (!apiKey) {
    return {
      configured: false,
      error:
        'CurseForge API resmi memerlukan CURSEFORGE_API_KEY pada environment server. Gunakan Modrinth atau tambahkan API key di server.',
    };
  }
  const loaderTypeMap: Record<string, string> = {
    forge: '1',
    fabric: '4',
    quilt: '5',
    neoforge: '6',
  };
  const sortFieldMap: Record<string, string> = {
    relevance: '1',
    downloads: '6',
    updated: '3',
    newest: '11',
  };
  const limit = Math.max(1, Math.min(25, Math.floor(params.limit || 12)));
  const offset = Math.max(0, Math.min(9000, Math.floor(params.offset || 0)));
  const q = new URLSearchParams({
    gameId: '432', // Minecraft
    classId: '6',  // Mods
    pageSize: String(limit),
    index: String(offset),
    searchFilter: params.query || '',
    sortField: sortFieldMap[params.sort || ''] || '2',
    sortOrder: 'desc',
  });
  if (params.mcVersion) q.set('gameVersion', params.mcVersion);
  if (params.loader && loaderTypeMap[params.loader]) {
    q.set('modLoaderType', loaderTypeMap[params.loader]);
  }
  const url = `https://api.curseforge.com/v1/mods/search?${q.toString()}`;
  assertOfficialHttpsUrl(url);

  const res = await fetch(url, {
    headers: {
      'User-Agent': MOD_USER_AGENT,
      'x-api-key': apiKey,
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`CurseForge API HTTP ${res.status}`);
  const payload = (await res.json()) as {
    pagination?: { index?: number; pageSize?: number; totalCount?: number };
    data?: Array<{
      id: number;
      slug: string;
      name: string;
      summary: string;
      downloadCount: number;
      dateModified?: string;
      authors?: Array<{ name: string }>;
      categories?: Array<{ name: string }>;
      logo?: { thumbnailUrl?: string };
      links?: { websiteUrl?: string };
      latestFilesIndexes?: Array<{ gameVersion: string; filename: string; modLoader?: number }>;
    }>;
  };

  const loaderNameById: Record<number, string> = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' };
  const items: RemoteModSearchItem[] = (payload.data || []).map((m) => ({
    source: 'curseforge',
    projectId: String(m.id),
    slug: m.slug,
    name: m.name,
    developer: m.authors?.map((a) => a.name).join(', ') || 'Unknown',
    description: m.summary || '',
    latestVersion: m.latestFilesIndexes?.[0]?.filename || null,
    gameVersions: Array.from(new Set((m.latestFilesIndexes || []).map((f) => f.gameVersion))).slice(0, 6),
    loaders: Array.from(
      new Set((m.latestFilesIndexes || []).map((f) => loaderNameById[f.modLoader || 0]).filter(Boolean))
    ),
    downloads: m.downloadCount || 0,
    license: 'CurseForge Terms',
    iconUrl: m.logo?.thumbnailUrl || null,
    projectUrl: m.links?.websiteUrl || `https://www.curseforge.com/minecraft/mc-mods/${m.slug}`,
    categories: (m.categories || []).map((c) => c.name).slice(0, 5),
    dateModified: m.dateModified || null,
  }));
  return {
    configured: true,
    items,
    totalHits: Number.isFinite(payload.pagination?.totalCount) ? Number(payload.pagination?.totalCount) : items.length,
    offset: Number.isFinite(payload.pagination?.index) ? Number(payload.pagination?.index) : offset,
    limit: Number.isFinite(payload.pagination?.pageSize) ? Number(payload.pagination?.pageSize) : limit,
  };
}

export async function installModFromOfficialUrl(
  inst: GameInstanceRecord,
  downloadUrl: string,
  fileName: string,
  expectedSha1?: string | null
): Promise<InstalledModView> {
  assertOfficialHttpsUrl(downloadUrl);
  const safeName = sanitizeSingleFileName(fileName);
  if (!safeName || !safeName.toLowerCase().endsWith('.jar')) {
    throw new Error('Nama file unduhan bukan .jar yang valid.');
  }

  const res = await fetch(downloadUrl, { headers: { 'User-Agent': MOD_USER_AGENT } });
  if (!res.ok) throw new Error(`Gagal mengunduh mod dari sumber resmi (HTTP ${res.status}).`);
  const arr = await res.arrayBuffer();
  if (arr.byteLength > MAX_JAR_BYTES) {
    throw new Error('File mod melebihi batas ukuran 45 MB.');
  }
  const buffer = Buffer.from(arr);

  if (expectedSha1) {
    const actualSha1 = crypto.createHash('sha1').update(buffer).digest('hex');
    if (actualSha1.toLowerCase() !== expectedSha1.trim().toLowerCase()) {
      throw new Error(`Checksum SHA-1 tidak cocok (diharapkan ${expectedSha1}, didapat ${actualSha1}).`);
    }
  }

  return importJarBufferToInstance(inst, safeName, buffer);
}

export async function fetchCurseForgeModFiles(
  modId: string,
  mcVersion?: string,
  loader?: string
): Promise<{ configured: true; versions: RemoteModVersionItem[] } | { configured: false; error: string }> {
  const apiKey = process.env.CURSEFORGE_API_KEY?.trim();
  if (!apiKey) {
    return {
      configured: false,
      error: 'CurseForge API memerlukan CURSEFORGE_API_KEY di environment server.',
    };
  }
  if (!/^\d{1,12}$/.test(modId)) {
    throw new Error('ID mod CurseForge tidak valid.');
  }
  const loaderTypeMap: Record<string, string> = { forge: '1', fabric: '4', quilt: '5', neoforge: '6' };
  const q = new URLSearchParams({ pageSize: '15' });
  if (mcVersion) q.set('gameVersion', mcVersion);
  if (loader && loaderTypeMap[loader]) q.set('modLoaderType', loaderTypeMap[loader]);
  const url = `https://api.curseforge.com/v1/mods/${encodeURIComponent(modId)}/files?${q.toString()}`;
  assertOfficialHttpsUrl(url);

  const res = await fetch(url, {
    headers: { 'User-Agent': MOD_USER_AGENT, 'x-api-key': apiKey, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`CurseForge Files API HTTP ${res.status}`);
  const payload = (await res.json()) as {
    data?: Array<{
      id: number;
      displayName: string;
      fileName: string;
      fileLength: number;
      downloadUrl: string | null;
      gameVersions: string[];
      hashes?: Array<{ algo: number; value: string }>;
      dependencies?: Array<{ modId: number; relationType: number }>;
    }>;
  };
  const relType = (t: number) => (t === 3 ? 'required' : t === 2 ? 'optional' : t === 5 ? 'incompatible' : 'embedded');
  const versions: RemoteModVersionItem[] = (payload.data || [])
    .filter((f) => Boolean(f.downloadUrl))
    .map((f) => ({
      versionId: String(f.id),
      name: f.displayName,
      versionNumber: f.fileName,
      gameVersions: f.gameVersions || [],
      loaders: loader ? [loader] : [],
      fileName: f.fileName,
      downloadUrl: f.downloadUrl!,
      sizeBytes: f.fileLength || 0,
      sha1: f.hashes?.find((h) => h.algo === 1)?.value || null,
      dependencies: (f.dependencies || []).map((d) => ({
        projectId: String(d.modId),
        versionId: null,
        dependencyType: relType(d.relationType),
        name: `CurseForge #${d.modId}`,
      })),
    }));
  return { configured: true, versions };
}

function getNexoraLoaderJsonPath(inst: GameInstanceRecord): string {
  return path.join(inst.gameDir, 'nexora-loader.json');
}

function getLoaderManifestPath(inst: GameInstanceRecord): string {
  return path.join(inst.gameDir, 'loaders', 'loader-manifest.json');
}

function mavenCoordToRelPath(coord: string): string | null {
  const clean = coord.trim();
  if (!clean) return null;
  let ext = 'jar';
  let main = clean;
  const atIdx = clean.indexOf('@');
  if (atIdx > 0) {
    ext = clean.slice(atIdx + 1).replace(/[^a-zA-Z0-9]/g, '') || 'jar';
    main = clean.slice(0, atIdx);
  }
  const parts = main.split(':');
  if (parts.length < 3) return null;
  const [group, artifact, version, classifier] = parts;
  if (!group || !artifact || !version) return null;
  const groupPath = group.replace(/\./g, '/');
  const suffix = classifier ? `-${classifier}` : '';
  const rel = `${groupPath}/${artifact}/${version}/${artifact}-${version}${suffix}.${ext}`;
  if (rel.includes('..') || rel.includes('\\') || rel.includes('\0') || path.isAbsolute(rel)) {
    return null;
  }
  return rel;
}

function resolveLibraryFile(minecraftDir: string, relPath: string): string | null {
  const base = path.resolve(minecraftDir, 'libraries');
  const full = path.resolve(base, relPath);
  if (!full.startsWith(base + path.sep)) return null;
  return full;
}

interface RawProfileLibrary {
  name?: string;
  url?: string;
  sha1?: string;
  size?: number;
  downloads?: {
    artifact?: {
      path?: string;
      url?: string;
      sha1?: string;
      size?: number;
    };
  };
}

function buildLibraryDownloadUrl(lib: RawProfileLibrary, defaultMavenBase: string): {
  relPath: string;
  url: string | null;
  sha1: string | null;
  size: number;
} | null {
  const artifact = lib.downloads?.artifact;
  const relPath =
    (artifact?.path && !artifact.path.includes('..') && !path.isAbsolute(artifact.path)
      ? artifact.path
      : null) || (lib.name ? mavenCoordToRelPath(lib.name) : null);
  if (!relPath) return null;

  if (artifact?.url && artifact.url.trim()) {
    return {
      relPath,
      url: artifact.url.trim(),
      sha1: artifact.sha1 || null,
      size: Number(artifact.size || 0),
    };
  }
  if (lib.url && lib.url.trim()) {
    const base = lib.url.trim().replace(/\/+$/, '');
    return {
      relPath,
      url: `${base}/${relPath}`,
      sha1: lib.sha1 || null,
      size: Number(lib.size || 0),
    };
  }
  if (artifact && !artifact.url) {
    // Generated locally by Forge/NeoForge installer processors (empty URL in official version.json)
    return { relPath, url: null, sha1: artifact.sha1 || null, size: Number(artifact.size || 0) };
  }
  if (defaultMavenBase) {
    const base = defaultMavenBase.replace(/\/+$/, '');
    return { relPath, url: `${base}/${relPath}`, sha1: lib.sha1 || null, size: Number(lib.size || 0) };
  }
  return { relPath, url: null, sha1: lib.sha1 || null, size: Number(lib.size || 0) };
}

async function downloadLoaderLibraries(
  libs: RawProfileLibrary[],
  minecraftDir: string,
  defaultMavenBase: string
): Promise<{
  total: number;
  downloaded: number;
  missing: string[];
  sample: Array<{ name: string; url: string; path?: string; downloaded?: boolean }>;
  requiresProcessorGenerated: number;
}> {
  const missing: string[] = [];
  const sample: Array<{ name: string; url: string; path?: string; downloaded?: boolean }> = [];
  let downloaded = 0;
  let requiresProcessorGenerated = 0;

  const jobs = libs
    .map((lib) => {
      const name = String(lib.name || '').trim();
      const spec = buildLibraryDownloadUrl(lib, defaultMavenBase);
      return spec && name ? { name, spec } : null;
    })
    .filter((x): x is { name: string; spec: NonNullable<ReturnType<typeof buildLibraryDownloadUrl>> } => Boolean(x));

  const CONCURRENCY = 4;
  let cursor = 0;

  const worker = async () => {
    while (cursor < jobs.length) {
      const idx = cursor++;
      const { name, spec } = jobs[idx];
      const dest = resolveLibraryFile(minecraftDir, spec.relPath);
      if (!dest) {
        missing.push(name);
        continue;
      }

      if (fs.existsSync(dest)) {
        const st = fs.statSync(dest);
        if (st.size > 0 && (!spec.size || st.size === spec.size)) {
          if (!spec.sha1) {
            downloaded++;
            if (sample.length < 10) sample.push({ name, url: spec.url || 'local', path: spec.relPath, downloaded: true });
            continue;
          }
          const actualSha = crypto.createHash('sha1').update(fs.readFileSync(dest)).digest('hex');
          if (actualSha.toLowerCase() === spec.sha1.toLowerCase()) {
            downloaded++;
            if (sample.length < 10) sample.push({ name, url: spec.url || 'local', path: spec.relPath, downloaded: true });
            continue;
          }
        }
      }

      if (!spec.url) {
        requiresProcessorGenerated++;
        missing.push(name);
        if (sample.length < 10) sample.push({ name, url: 'processor-generated', path: spec.relPath, downloaded: false });
        continue;
      }

      try {
        assertOfficialHttpsUrl(spec.url);
        const res = await fetch(spec.url, {
          headers: { 'User-Agent': MOD_USER_AGENT },
          signal: AbortSignal.timeout(15000),
        });
        if (!res.ok) {
          missing.push(name);
          if (sample.length < 10) sample.push({ name, url: spec.url, path: spec.relPath, downloaded: false });
          continue;
        }
        const buf = Buffer.from(await res.arrayBuffer());
        if (buf.byteLength === 0 || buf.byteLength > MAX_JAR_BYTES) {
          missing.push(name);
          continue;
        }
        if (spec.sha1) {
          const actualSha = crypto.createHash('sha1').update(buf).digest('hex');
          if (actualSha.toLowerCase() !== spec.sha1.toLowerCase()) {
            missing.push(name);
            continue;
          }
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        const tmp = `${dest}.tmp`;
        fs.writeFileSync(tmp, buf);
        fs.renameSync(tmp, dest);
        downloaded++;
        if (sample.length < 10) sample.push({ name, url: spec.url, path: spec.relPath, downloaded: true });
      } catch {
        missing.push(name);
        if (sample.length < 10) sample.push({ name, url: spec.url, path: spec.relPath, downloaded: false });
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, Math.max(1, jobs.length)) }, () => worker()));

  return {
    total: jobs.length,
    downloaded,
    missing,
    sample,
    requiresProcessorGenerated,
  };
}

function writeSafeVersionProfileJson(minecraftDir: string, versionId: string, profileObj: unknown): string {
  const safeId = versionId.trim();
  if (!/^[a-zA-Z0-9._+-]{1,96}$/.test(safeId) || safeId.includes('..')) {
    throw new Error(`ID versi loader tidak valid: ${versionId}`);
  }
  const base = path.resolve(minecraftDir, 'versions');
  const dir = path.resolve(base, safeId);
  if (!dir.startsWith(base + path.sep)) {
    throw new Error('Lokasi version JSON loader ditolak.');
  }
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${safeId}.json`);
  fs.writeFileSync(filePath, JSON.stringify(profileObj, null, 2), 'utf8');
  return filePath;
}

export function readLoaderInstallManifest(inst: GameInstanceRecord): LoaderInstallManifest | null {
  const file = getLoaderManifestPath(inst);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as LoaderInstallManifest;
  } catch {
    return null;
  }
}

export function verifyLoaderInstallation(
  inst: GameInstanceRecord,
  minecraftDir?: string
): LoaderVerificationStatus {
  const checkedAt = new Date().toISOString();
  if (inst.modLoader === 'vanilla') {
    return {
      loader: 'vanilla',
      loaderVersion: null,
      mcVersion: inst.versionId,
      installState: 'vanilla',
      readyToLaunch: true,
      versionId: inst.versionId,
      inheritsFrom: null,
      mainClass: 'net.minecraft.client.main.Main',
      librariesTotal: 0,
      librariesDownloaded: 0,
      librariesMissing: [],
      processorsCount: 0,
      processorsPending: false,
      hasCustomVersionJson: false,
      hasNexoraLoaderJson: false,
      hasInstallerFile: false,
      statusMessage: 'Vanilla resmi Mojang aktif.',
      checkedAt,
    };
  }

  const manifest = readLoaderInstallManifest(inst);
  const nexoraPath = getNexoraLoaderJsonPath(inst);
  const hasNexoraLoaderJson = fs.existsSync(nexoraPath);

  if (inst.modLoader === 'optifine') {
    return {
      loader: 'optifine',
      loaderVersion: inst.modLoaderVersion || manifest?.loaderVersion || null,
      mcVersion: inst.versionId,
      installState: 'manual_required',
      readyToLaunch: false,
      versionId: null,
      inheritsFrom: inst.versionId,
      mainClass: manifest?.mainClass || 'net.minecraft.launchwrapper.Launch',
      librariesTotal: 0,
      librariesDownloaded: 0,
      librariesMissing: [],
      processorsCount: 0,
      processorsPending: false,
      hasCustomVersionJson: false,
      hasNexoraLoaderJson,
      hasInstallerFile: false,
      statusMessage: 'OptiFine belum terpasang otomatis; unduh installer resmi dari optifine.net.',
      manualDownloadUrl: manifest?.manualDownloadUrl || null,
      checkedAt,
    };
  }

  if (!manifest || manifest.loader !== inst.modLoader || manifest.mcVersion !== inst.versionId) {
    return {
      loader: inst.modLoader,
      loaderVersion: inst.modLoaderVersion,
      mcVersion: inst.versionId,
      installState: 'incomplete',
      readyToLaunch: false,
      versionId: null,
      inheritsFrom: inst.versionId,
      mainClass: null,
      librariesTotal: 0,
      librariesDownloaded: 0,
      librariesMissing: [],
      processorsCount: 0,
      processorsPending: false,
      hasCustomVersionJson: false,
      hasNexoraLoaderJson,
      hasInstallerFile: false,
      statusMessage: `Instalasi ${inst.modLoader.toUpperCase()} ${inst.modLoaderVersion || ''} belum selesai atau tidak cocok dengan MC ${inst.versionId}.`,
      checkedAt,
    };
  }

  const customId = manifest.versionId || null;
  let hasCustomVersionJson = false;
  let librariesTotal = manifest.librariesCount || 0;
  let librariesDownloaded = manifest.librariesDownloaded ?? 0;
  const librariesMissing: string[] = [];

  if (minecraftDir && customId && /^[a-zA-Z0-9._+-]{1,96}$/.test(customId) && !customId.includes('..')) {
    const vJsonPath = path.resolve(minecraftDir, 'versions', customId, `${customId}.json`);
    if (vJsonPath.startsWith(path.resolve(minecraftDir, 'versions') + path.sep) && fs.existsSync(vJsonPath)) {
      hasCustomVersionJson = true;
      try {
        const parsed = JSON.parse(fs.readFileSync(vJsonPath, 'utf8')) as { libraries?: RawProfileLibrary[] };
        const libs = Array.isArray(parsed.libraries) ? parsed.libraries : [];
        if (libs.length > 0) {
          librariesTotal = libs.length;
          librariesDownloaded = 0;
          for (const lib of libs) {
            const name = String(lib.name || '').trim();
            const rel =
              (lib.downloads?.artifact?.path && !lib.downloads.artifact.path.includes('..')
                ? lib.downloads.artifact.path
                : null) || (name ? mavenCoordToRelPath(name) : null);
            if (!rel) continue;
            const full = resolveLibraryFile(minecraftDir, rel);
            if (full && fs.existsSync(full) && fs.statSync(full).size > 0) {
              librariesDownloaded++;
            } else {
              librariesMissing.push(name || rel);
            }
          }
        }
      } catch {
        hasCustomVersionJson = false;
      }
    }
  } else if (Array.isArray(manifest.librariesMissing)) {
    librariesMissing.push(...manifest.librariesMissing);
  }

  const slotDir = path.join(inst.gameDir, 'loaders', `${manifest.loader}-${manifest.loaderVersion || ''}`);
  const hasInstallerFile = Boolean(manifest.installerFile && fs.existsSync(path.join(slotDir, manifest.installerFile)));
  const processorsCount = manifest.processorsCount || 0;
  const processorsPending = Boolean(manifest.processorsPending);

  const readyToLaunch =
    hasCustomVersionJson &&
    hasNexoraLoaderJson &&
    librariesTotal > 0 &&
    librariesMissing.length === 0 &&
    !processorsPending;

  let installState: LoaderInstallState = 'installed';
  let statusMessage = `${manifest.loader.toUpperCase()} ${manifest.loaderVersion || ''} lengkap & siap (${librariesDownloaded}/${librariesTotal} library terverifikasi).`;

  if (!hasCustomVersionJson || !hasNexoraLoaderJson) {
    installState = 'incomplete';
    statusMessage = `Konfigurasi instalasi ${manifest.loader.toUpperCase()} ${manifest.loaderVersion || ''} belum lengkap. Klik Install ulang untuk membuat version JSON & nexora-loader.json.`;
  } else if (processorsPending) {
    installState = 'incomplete';
    statusMessage = `Library dasar ${manifest.loader.toUpperCase()} ${manifest.loaderVersion || ''} terunduh (${librariesDownloaded}/${librariesTotal}), tetapi ${processorsCount} installer processor JVM belum dijalankan (memerlukan Android JVM).`;
  } else if (librariesMissing.length > 0) {
    installState = 'incomplete';
    statusMessage = `${librariesMissing.length} dari ${librariesTotal} library ${manifest.loader.toUpperCase()} belum tersedia di disk.`;
  }

  return {
    loader: manifest.loader,
    loaderVersion: manifest.loaderVersion,
    mcVersion: inst.versionId,
    installState,
    readyToLaunch,
    versionId: customId,
    inheritsFrom: manifest.inheritsFrom || inst.versionId,
    mainClass: manifest.mainClass,
    librariesTotal,
    librariesDownloaded,
    librariesMissing,
    processorsCount,
    processorsPending,
    hasCustomVersionJson,
    hasNexoraLoaderJson,
    hasInstallerFile,
    statusMessage,
    manualDownloadUrl: manifest.manualDownloadUrl || null,
    checkedAt,
  };
}

export async function installOfficialLoaderToInstance(
  inst: GameInstanceRecord,
  loader: ModLoaderId,
  loaderVersion: string | null,
  minecraftDir?: string
): Promise<LoaderInstallManifest> {
  const loadersRoot = path.join(inst.gameDir, 'loaders');
  fs.mkdirSync(loadersRoot, { recursive: true });
  const now = new Date().toISOString();

  if (loader === 'vanilla') {
    const nexoraFile = getNexoraLoaderJsonPath(inst);
    if (fs.existsSync(nexoraFile)) {
      try {
        fs.unlinkSync(nexoraFile);
      } catch {
        // ignore
      }
    }
    const manifest: LoaderInstallManifest = {
      loader: 'vanilla',
      mcVersion: inst.versionId,
      loaderVersion: null,
      versionId: inst.versionId,
      inheritsFrom: null,
      installState: 'vanilla',
      readyToLaunch: true,
      sourceUrl: 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
      mainClass: 'net.minecraft.client.main.Main',
      installerFile: null,
      installerSizeBytes: 0,
      installerSha256: null,
      librariesCount: 0,
      librariesDownloaded: 0,
      librariesMissing: [],
      librariesSample: [],
      processorsCount: 0,
      processorsPending: false,
      hasCustomVersionJson: false,
      hasNexoraLoaderJson: false,
      installedAt: now,
    };
    fs.writeFileSync(getLoaderManifestPath(inst), JSON.stringify(manifest, null, 2), 'utf8');
    return manifest;
  }

  if (loader === 'optifine') {
    const available = await fetchOfficialLoaderVersions('optifine', inst.versionId);
    const chosen = available.versions.find((v) => v.version === loaderVersion) || available.versions[0];
    if (!chosen) {
      throw new Error('OptiFine belum tersedia untuk versi Minecraft ini.');
    }
    const manifest: LoaderInstallManifest = {
      loader: 'optifine',
      mcVersion: inst.versionId,
      loaderVersion: chosen.version,
      versionId: null,
      inheritsFrom: inst.versionId,
      installState: 'manual_required',
      readyToLaunch: false,
      sourceUrl: chosen.metadataUrl || 'https://optifine.net/downloads',
      mainClass: 'net.minecraft.launchwrapper.Launch',
      installerFile: null,
      installerSizeBytes: 0,
      installerSha256: null,
      librariesCount: 0,
      librariesDownloaded: 0,
      librariesMissing: [],
      librariesSample: [],
      processorsCount: 0,
      processorsPending: false,
      hasCustomVersionJson: false,
      hasNexoraLoaderJson: false,
      installedAt: now,
      manualDownloadUrl: chosen.installerUrl,
      note: 'OptiFine tidak menyediakan API unduhan langsung. Unduh installer resmi secara manual dari optifine.net; status tidak ditandai aktif sebelum installer dipasang.',
    };
    fs.writeFileSync(getLoaderManifestPath(inst), JSON.stringify(manifest, null, 2), 'utf8');
    return manifest;
  }

  if (!loaderVersion || !/^[a-zA-Z0-9._+-]{1,64}$/.test(loaderVersion)) {
    throw new Error('Versi mod loader tidak valid.');
  }

  const slotDir = path.join(loadersRoot, `${loader}-${loaderVersion}`);
  fs.mkdirSync(slotDir, { recursive: true });

  if (loader === 'fabric' || loader === 'quilt') {
    const profileUrl =
      loader === 'fabric'
        ? `https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(inst.versionId)}/${encodeURIComponent(loaderVersion)}/profile/json`
        : `https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(inst.versionId)}/${encodeURIComponent(loaderVersion)}/profile/json`;
    assertOfficialHttpsUrl(profileUrl);

    const res = await fetch(profileUrl, {
      headers: { 'User-Agent': MOD_USER_AGENT },
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) throw new Error(`Gagal mengunduh profile resmi ${loader} untuk Minecraft ${inst.versionId} (HTTP ${res.status}).`);
    const raw = await res.text();
    const profile = JSON.parse(raw) as {
      id?: string;
      inheritsFrom?: string;
      mainClass?: string;
      arguments?: { game?: unknown[]; jvm?: unknown[] };
      libraries?: RawProfileLibrary[];
    };

    const customId = (profile.id || `${loader}-loader-${loaderVersion}-${inst.versionId}`).trim();
    const inheritsFrom = (profile.inheritsFrom || inst.versionId).trim();
    const mainClass =
      profile.mainClass ||
      (loader === 'fabric'
        ? 'net.fabricmc.loader.impl.launch.knot.KnotClient'
        : 'org.quiltmc.loader.impl.launch.knot.KnotClient');

    const fileName = `${loader}-${loaderVersion}-profile.json`;
    const buf = Buffer.from(raw, 'utf8');
    fs.writeFileSync(path.join(slotDir, fileName), buf);

    const libs = Array.isArray(profile.libraries) ? profile.libraries : [];
    const defaultMaven =
      loader === 'fabric' ? 'https://maven.fabricmc.net/' : 'https://maven.quiltmc.org/repository/release/';

    // Write inheritsFrom version JSON into minecraftDir/versions/<id>/<id>.json
    let hasCustomVersionJson = false;
    let dlResult = {
      total: libs.length,
      downloaded: 0,
      missing: libs.map((l) => String(l.name || 'unknown')),
      sample: libs.slice(0, 10).map((l) => ({
        name: String(l.name || ''),
        url: String(l.url || defaultMaven),
      })),
      requiresProcessorGenerated: 0,
    };

    if (minecraftDir) {
      writeSafeVersionProfileJson(minecraftDir, customId, profile);
      hasCustomVersionJson = true;
      dlResult = await downloadLoaderLibraries(libs, minecraftDir, defaultMaven);
    }

    // Write nexora-loader.json used by Android JavaModLoaderManager.kt
    const nexoraProfile = {
      loader,
      mcVersion: inst.versionId,
      loaderVersion,
      versionId: customId,
      inheritsFrom,
      mainClass,
      arguments: profile.arguments || { game: [], jvm: [] },
      libraries: libs.map((l) => ({
        name: l.name,
        url: l.url || defaultMaven,
      })),
      installedAt: now,
    };
    fs.writeFileSync(getNexoraLoaderJsonPath(inst), JSON.stringify(nexoraProfile, null, 2), 'utf8');

    const ready = hasCustomVersionJson && dlResult.total > 0 && dlResult.missing.length === 0;
    const manifest: LoaderInstallManifest = {
      loader,
      mcVersion: inst.versionId,
      loaderVersion,
      versionId: customId,
      inheritsFrom,
      installState: ready ? 'installed' : 'incomplete',
      readyToLaunch: ready,
      sourceUrl: profileUrl,
      mainClass,
      installerFile: fileName,
      installerSizeBytes: buf.byteLength,
      installerSha256: crypto.createHash('sha256').update(buf).digest('hex'),
      librariesCount: dlResult.total,
      librariesDownloaded: dlResult.downloaded,
      librariesMissing: dlResult.missing,
      librariesSample: dlResult.sample,
      processorsCount: 0,
      processorsPending: false,
      hasCustomVersionJson,
      hasNexoraLoaderJson: true,
      installedAt: now,
      note: ready
        ? `${loader === 'fabric' ? 'Fabric' : 'Quilt'} ${loaderVersion} lengkap (${dlResult.downloaded}/${dlResult.total} library resmi terunduh & terhubung ke Version Manager).`
        : `${dlResult.missing.length} library ${loader} gagal diunduh. Coba pasang ulang saat koneksi stabil.`,
    };
    fs.writeFileSync(getLoaderManifestPath(inst), JSON.stringify(manifest, null, 2), 'utf8');
    return manifest;
  }

  // Forge / NeoForge official installer JAR download & profile extraction
  const isLegacyNeoForge = loader === 'neoforge' && inst.versionId === '1.20.1';
  const installerUrl =
    loader === 'neoforge'
      ? isLegacyNeoForge
        ? `https://maven.neoforged.net/releases/net/neoforged/forge/${encodeURIComponent(loaderVersion)}/forge-${encodeURIComponent(loaderVersion)}-installer.jar`
        : `https://maven.neoforged.net/releases/net/neoforged/neoforge/${encodeURIComponent(loaderVersion)}/neoforge-${encodeURIComponent(loaderVersion)}-installer.jar`
      : `https://maven.minecraftforge.net/net/minecraftforge/forge/${encodeURIComponent(loaderVersion)}/forge-${encodeURIComponent(loaderVersion)}-installer.jar`;
  assertOfficialHttpsUrl(installerUrl);

  const fileName = `${loader}-${loaderVersion}-installer.jar`;
  const res = await fetch(installerUrl, {
    headers: { 'User-Agent': MOD_USER_AGENT },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error(`Gagal mengunduh installer resmi ${loader} (HTTP ${res.status}).`);
  const arr = await res.arrayBuffer();
  if (arr.byteLength > MAX_JAR_BYTES) {
    throw new Error('Ukuran installer resmi melebihi batas 45 MB.');
  }
  const buf = Buffer.from(arr);
  fs.writeFileSync(path.join(slotDir, fileName), buf);

  // Extract real version.json & install_profile.json from the official installer JAR
  const zip = await JSZip.loadAsync(buf);
  const vEntry = zip.file('version.json');
  const ipEntry = zip.file('install_profile.json');

  let extractedVersion: {
    id?: string;
    inheritsFrom?: string;
    mainClass?: string;
    minecraftArguments?: string;
    arguments?: { game?: unknown[]; jvm?: unknown[] };
    libraries?: RawProfileLibrary[];
  } | null = null;
  let processorsCount = 0;

  if (vEntry) {
    extractedVersion = JSON.parse(await vEntry.async('text'));
  }
  if (ipEntry) {
    const ip = JSON.parse(await ipEntry.async('text')) as {
      processors?: unknown[];
      versionInfo?: {
        id?: string;
        inheritsFrom?: string;
        mainClass?: string;
        minecraftArguments?: string;
        libraries?: RawProfileLibrary[];
      };
    };
    if (Array.isArray(ip.processors)) processorsCount = ip.processors.length;
    if (!extractedVersion && ip.versionInfo) {
      extractedVersion = ip.versionInfo;
    }
  }

  if (!extractedVersion) {
    throw new Error(`Installer resmi ${loader} ${loaderVersion} tidak memuat version.json atau install_profile.json yang valid.`);
  }

  const customId = (
    extractedVersion.id ||
    (loader === 'neoforge' ? `neoforge-${loaderVersion}` : `${inst.versionId}-forge-${loaderVersion}`)
  ).trim();
  const inheritsFrom = (extractedVersion.inheritsFrom || inst.versionId).trim();
  const mainClass =
    extractedVersion.mainClass ||
    (loader === 'neoforge'
      ? 'cpw.mods.bootstraplauncher.BootstrapLauncher'
      : 'net.minecraftforge.bootstrap.ForgeBootstrap');

  const libs = Array.isArray(extractedVersion.libraries) ? extractedVersion.libraries : [];
  const defaultMaven =
    loader === 'neoforge' ? 'https://maven.neoforged.net/releases/' : 'https://maven.minecraftforge.net/';

  // Extract launchTarget if present in arguments.game
  let launchTarget = '';
  const gameArgsArr = extractedVersion.arguments?.game;
  if (Array.isArray(gameArgsArr)) {
    for (let i = 0; i < gameArgsArr.length - 1; i++) {
      if (gameArgsArr[i] === '--launchTarget' && typeof gameArgsArr[i + 1] === 'string') {
        launchTarget = String(gameArgsArr[i + 1]);
        break;
      }
    }
  }

  // Save extracted version.json in slot dir AND minecraftDir/versions/<customId>/<customId>.json
  fs.writeFileSync(path.join(slotDir, `${customId}.json`), JSON.stringify(extractedVersion, null, 2), 'utf8');

  let hasCustomVersionJson = false;
  let dlResult = {
    total: libs.length,
    downloaded: 0,
    missing: libs.map((l) => String(l.name || 'unknown')),
    sample: [] as Array<{ name: string; url: string; path?: string; downloaded?: boolean }>,
    requiresProcessorGenerated: 0,
  };

  if (minecraftDir) {
    writeSafeVersionProfileJson(minecraftDir, customId, extractedVersion);
    hasCustomVersionJson = true;
    dlResult = await downloadLoaderLibraries(libs, minecraftDir, defaultMaven);
  }

  // Save nexora-loader.json for Android JavaModLoaderManager.kt
  const nexoraProfile = {
    loader,
    mcVersion: inst.versionId,
    loaderVersion,
    versionId: customId,
    inheritsFrom,
    mainClass,
    launchTarget: launchTarget || (loader === 'neoforge' ? 'forgeclient' : ''),
    arguments: extractedVersion.arguments || { game: [], jvm: [] },
    minecraftArguments: extractedVersion.minecraftArguments || '',
    libraries: libs.map((l) => ({
      name: l.name,
      url: l.downloads?.artifact?.url || l.url || defaultMaven,
      path: l.downloads?.artifact?.path || (l.name ? mavenCoordToRelPath(l.name) : null),
    })),
    processorsCount,
    processorsPending: processorsCount > 0 || dlResult.requiresProcessorGenerated > 0,
    installerFile: fileName,
    installedAt: now,
  };
  fs.writeFileSync(getNexoraLoaderJsonPath(inst), JSON.stringify(nexoraProfile, null, 2), 'utf8');

  const processorsPending = processorsCount > 0 || dlResult.requiresProcessorGenerated > 0;
  const ready = hasCustomVersionJson && dlResult.total > 0 && dlResult.missing.length === 0 && !processorsPending;
  const label = loader === 'neoforge' ? 'NeoForge' : 'Forge';

  const manifest: LoaderInstallManifest = {
    loader,
    mcVersion: inst.versionId,
    loaderVersion,
    versionId: customId,
    inheritsFrom,
    installState: ready ? 'installed' : 'incomplete',
    readyToLaunch: ready,
    sourceUrl: installerUrl,
    mainClass,
    installerFile: fileName,
    installerSizeBytes: buf.byteLength,
    installerSha256: crypto.createHash('sha256').update(buf).digest('hex'),
    librariesCount: dlResult.total,
    librariesDownloaded: dlResult.downloaded,
    librariesMissing: dlResult.missing,
    librariesSample: dlResult.sample,
    processorsCount,
    processorsPending,
    hasCustomVersionJson,
    hasNexoraLoaderJson: true,
    installedAt: now,
    note: ready
      ? `${label} ${loaderVersion} lengkap & siap dijalankan.`
      : processorsPending
        ? `${label} ${loaderVersion}: installer, version JSON (${mainClass}), dan ${dlResult.downloaded}/${dlResult.total} library resmi telah diunduh. ${processorsCount} processor Java belum dijalankan (akan dijalankan oleh runtime JVM Android sebelum game boot).`
        : `${label} ${loaderVersion}: ${dlResult.missing.length} library belum berhasil diunduh.`,
  };
  fs.writeFileSync(getLoaderManifestPath(inst), JSON.stringify(manifest, null, 2), 'utf8');
  return manifest;
}

export function resolveInstanceOrThrow(store: WebInstanceStore, id: string): GameInstanceRecord {
  const inst = store.get(id);
  if (!inst) throw new Error('Instance tidak ditemukan.');
  return inst;
}
