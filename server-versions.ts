import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import {
  DynamicConcurrencyPool,
  classifyDownloadError,
  downloadFileOptimized,
} from './server-downloads';

export const MOJANG_MANIFEST_URL = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

export const ALLOWED_MOJANG_HOSTS = new Set([
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launchermeta.mojang.com',
  'launcher.mojang.com',
  'libraries.minecraft.net',
  'resources.download.minecraft.net',
]);

export type VersionType = 'release' | 'snapshot' | 'old_beta' | 'old_alpha' | string;
export type TargetAbi = 'arm64-v8a' | 'armeabi-v7a';
export type AssetScope = 'full' | 'core';
export type DownloadJobState =
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'verifying'
  | 'installing'
  | 'completed'
  | 'cancelled'
  | 'failed';

export type InstallIntegrityState = 'installed' | 'partial' | 'corrupted' | 'missing';

export interface MojangManifestEntry {
  id: string;
  type: VersionType;
  url: string;
  time: string;
  releaseTime: string;
  sha1: string;
  complianceLevel?: number;
}

export interface MojangManifestPayload {
  latest: {
    release: string;
    snapshot: string;
  };
  versions: MojangManifestEntry[];
}

export interface ManifestLibraryRule {
  action: 'allow' | 'disallow';
  os?: { name?: string; arch?: string; version?: string };
  features?: Record<string, boolean>;
}

export interface ManifestArtifact {
  path?: string;
  sha1: string;
  size: number;
  url: string;
}

export interface ManifestLibrary {
  name: string;
  rules?: ManifestLibraryRule[];
  natives?: Record<string, string>;
  downloads?: {
    artifact?: ManifestArtifact;
    classifiers?: Record<string, ManifestArtifact>;
  };
  extract?: { exclude?: string[] };
}

export interface MojangVersionJson {
  id: string;
  type: VersionType;
  releaseTime: string;
  time?: string;
  mainClass: string;
  minimumLauncherVersion?: number;
  javaVersion?: { component: string; majorVersion: number };
  assetIndex?: { id: string; sha1: string; size: number; totalSize: number; url: string };
  assets?: string;
  downloads?: {
    client?: { sha1: string; size: number; url: string };
    client_mappings?: { sha1: string; size: number; url: string };
    server?: { sha1: string; size: number; url: string };
  };
  libraries?: ManifestLibrary[];
  minecraftArguments?: string;
  arguments?: {
    game?: unknown[];
    jvm?: unknown[];
  };
  logging?: {
    client?: {
      argument?: string;
      file?: { id: string; sha1: string; size: number; url: string };
      type?: string;
    };
  };
  inheritsFrom?: string;
}

export interface AssetIndexJson {
  objects: Record<string, { hash: string; size: number }>;
  virtual?: boolean;
  map_to_resources?: boolean;
}

export interface InstalledVersionRecord {
  versionId: string;
  type: VersionType;
  releaseTime: string;
  manifestSha1: string;
  mainClass: string;
  requiredJavaMajor: number;
  recommendedRuntimeId: 'internal-8' | 'internal-17' | 'internal-21' | 'internal-25';
  deviceAbi: TargetAbi;
  assetScope: AssetScope;
  assetIndexId: string;
  clientJarSize: number;
  clientJarSha1: string;
  librariesCount: number;
  librariesBytes: number;
  nativesCount: number;
  nativesExtracted: string[];
  assetsTotalInIndex: number;
  assetsDownloaded: number;
  assetsBytes: number;
  totalBytesOnDisk: number;
  integrityStatus: InstallIntegrityState;
  corruptedFiles: Array<{ kind: string; path: string; expectedSha1: string; actualSha1: string | null; reason: string }>;
  lastVerifiedAt: string | null;
  installedAt: string;
  updatedAt: string;
  minecraftArgumentsPreview: string;
  lwjglGeneration: 2 | 3;
  nativesDir?: string;
  loggingConfigId?: string | null;
  loggingConfigPath?: string | null;
  loggingConfigSha1?: string | null;
  loggingConfigSize?: number;
  loggingConfigArgument?: string | null;
  readyToLaunch?: boolean;
}

export interface VersionDownloadJob {
  id: string;
  versionId: string;
  type: VersionType;
  abi: TargetAbi;
  assetScope: AssetScope;
  state: DownloadJobState;
  phase: string;
  currentFile: string;
  progress: number;
  bytesDone: number;
  bytesTotal: number;
  filesDone: number;
  filesTotal: number;
  verifiedCount: number;
  skippedVerifiedCount: number;
  repairedCount: number;
  failedCount: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  activeConcurrency?: number;
  retryCount?: number;
  error: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  isRepair: boolean;
  forceReinstall?: boolean;
  failedFiles?: Array<{ kind: string; path: string; reason: string }>;
  recentEvents: string[];
}

export interface IntegrityCheckResult {
  versionId: string;
  status: InstallIntegrityState;
  checkedFiles: number;
  validFiles: number;
  missingFiles: number;
  corruptedFiles: Array<{
    kind: 'version-json' | 'client-jar' | 'library' | 'native' | 'asset-index' | 'asset' | 'logging-config';
    path: string;
    expectedSha1: string;
    actualSha1: string | null;
    reason: string;
    sizeBytes?: number;
  }>;
  checkedAt: string;
}

interface DownloadTaskItemInternal {
  kind: 'version-json' | 'client-jar' | 'library' | 'native' | 'asset-index' | 'asset' | 'logging-config';
  label: string;
  url: string;
  sha1: string;
  size: number;
  destPath: string;
  extractNativeDir?: string;
}

const VALID_VERSION_ID_RE = /^[a-zA-Z0-9._-]{1,64}$/;
const SHA1_RE = /^[a-f0-9]{40}$/i;

function assertSafeVersionId(versionId: string): string {
  const clean = String(versionId || '').trim();
  if (!VALID_VERSION_ID_RE.test(clean) || clean.includes('..')) {
    throw new Error(`Invalid Minecraft version ID: "${versionId}"`);
  }
  return clean;
}

function assertAllowedMojangUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`URL tidak valid: ${rawUrl}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Hanya HTTPS yang diizinkan untuk unduhan Mojang: ${parsed.protocol}`);
  }
  if (!ALLOWED_MOJANG_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw new Error(`Host ditolak (bukan server resmi Mojang): ${parsed.hostname}`);
  }
  return parsed;
}

function resolveInside(baseDir: string, ...segments: string[]): string {
  const baseResolved = path.resolve(baseDir);
  const full = path.resolve(baseResolved, ...segments);
  const prefix = baseResolved + path.sep;
  if (full !== baseResolved && !full.startsWith(prefix)) {
    throw new Error(`Path traversal ditolak untuk target: ${segments.join('/')}`);
  }
  return full;
}

function mavenNameToPath(coord: string): string | null {
  const parts = coord.split(':');
  if (parts.length < 3) return null;
  const [group, artifact, version, classifier] = parts;
  if (!group || !artifact || !version) return null;
  const groupPath = group.replace(/\./g, '/');
  const suffix = classifier ? `-${classifier}` : '';
  const rel = `${groupPath}/${artifact}/${version}/${artifact}-${version}${suffix}.jar`;
  if (rel.includes('..') || rel.includes('\0')) return null;
  return rel;
}

function isLibraryAllowed(rules: ManifestLibraryRule[] | undefined, abi: TargetAbi): boolean {
  if (!rules || rules.length === 0) return true;
  const rustArch = abi === 'armeabi-v7a' ? 'arm' : 'aarch64';
  let allowed = false;
  for (const rule of rules) {
    if (rule.features && Object.keys(rule.features).length > 0) continue;
    const osName = rule.os?.name?.toLowerCase();
    const osArch = rule.os?.arch?.toLowerCase();
    const nameMatch = !osName || osName === 'linux';
    const archMatch =
      !osArch ||
      osArch === rustArch ||
      (osArch === 'arm64' && rustArch === 'aarch64') ||
      (osArch === 'arm32' && rustArch === 'arm');
    if (nameMatch && archMatch) {
      allowed = rule.action === 'allow';
    }
  }
  return allowed;
}

function resolveJavaRuntimeForVersion(
  versionId: string,
  metaJavaMajor: number | undefined
): { javaMajor: number; runtimeId: 'internal-8' | 'internal-17' | 'internal-21' | 'internal-25'; reason: string } {
  if (typeof metaJavaMajor === 'number' && Number.isFinite(metaJavaMajor) && metaJavaMajor > 0) {
    if (metaJavaMajor <= 8) {
      return { javaMajor: 8, runtimeId: 'internal-8', reason: `Mojang version JSON mensyaratkan Java ${metaJavaMajor}.` };
    }
    if (metaJavaMajor <= 17) {
      return { javaMajor: metaJavaMajor, runtimeId: 'internal-17', reason: `Mojang version JSON mensyaratkan Java ${metaJavaMajor}.` };
    }
    if (metaJavaMajor <= 21) {
      return { javaMajor: metaJavaMajor, runtimeId: 'internal-21', reason: `Mojang version JSON mensyaratkan Java ${metaJavaMajor}.` };
    }
    return {
      javaMajor: metaJavaMajor,
      runtimeId: 'internal-25',
      reason: `Mojang version JSON mensyaratkan Java ${metaJavaMajor} (slot terbaru/eksperimental).`,
    };
  }

  const clean = versionId.split('-')[0]?.trim() || '';
  const parts = clean.split('.').map(Number);
  if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    const [maj, min, patch = 0] = parts;
    if (maj >= 25) return { javaMajor: 25, runtimeId: 'internal-25', reason: `Rilis ${versionId} dipetakan ke Java 25.` };
    if (maj === 1 && min <= 16) return { javaMajor: 8, runtimeId: 'internal-8', reason: 'Minecraft ≤ 1.16.5 membutuhkan Java 8.' };
    if (maj === 1 && (min <= 19 || (min === 20 && patch <= 4))) {
      return { javaMajor: 17, runtimeId: 'internal-17', reason: 'Minecraft 1.17 – 1.20.4 membutuhkan Java 17.' };
    }
    return { javaMajor: 21, runtimeId: 'internal-21', reason: 'Minecraft 1.20.5+ membutuhkan Java 21.' };
  }
  return { javaMajor: 8, runtimeId: 'internal-8', reason: 'Versi legacy/alpha/beta membutuhkan Java 8.' };
}

function detectLwjglGen(versionId: string): 2 | 3 {
  const clean = versionId.split('-')[0]?.trim() || '';
  const parts = clean.split('.').map(Number);
  if (parts.length >= 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
    if (parts[0] === 1 && parts[1] <= 12) return 2;
    return 3;
  }
  if (/^(rd-|c0\.|inf-|in-|a1\.|b1\.)/.test(versionId)) return 2;
  if (/^1[3-7]w/.test(versionId)) return 2;
  return 3;
}

async function computeFileSha1(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha1');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
  });
}

const MIN_FREE_DISK_MARGIN_BYTES = 64 * 1024 * 1024; // 64 MB safety buffer

function checkFreeDiskSpace(targetDir: string, requiredBytes: number): { ok: boolean; freeBytes: number | null; requiredWithMargin: number } {
  const requiredWithMargin = Math.max(0, requiredBytes) + MIN_FREE_DISK_MARGIN_BYTES;
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    if (typeof fs.statfsSync === 'function') {
      const st = fs.statfsSync(targetDir);
      const freeBytes = Number(st.bavail) * Number(st.bsize);
      if (Number.isFinite(freeBytes) && freeBytes >= 0) {
        return { ok: freeBytes >= requiredWithMargin, freeBytes, requiredWithMargin };
      }
    }
  } catch {
    // Fallback gracefully if statfs is unavailable on this filesystem
  }
  return { ok: true, freeBytes: null, requiredWithMargin };
}

function formatBytesHuman(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

async function verifyZipReadable(filePath: string): Promise<{ ok: boolean; entryCount: number; reason?: string }> {
  try {
    const buf = fs.readFileSync(filePath);
    if (buf.length === 0) return { ok: false, entryCount: 0, reason: 'File ZIP/JAR kosong' };
    const zip = await JSZip.loadAsync(buf);
    const count = Object.keys(zip.files).length;
    if (count === 0) return { ok: false, entryCount: 0, reason: 'Arsip ZIP/JAR tidak memiliki isi' };
    return { ok: true, entryCount: count };
  } catch (err) {
    return { ok: false, entryCount: 0, reason: `Arsip JAR/ZIP rusak: ${err instanceof Error ? err.message : String(err)}` };
  }
}

function isCoreAssetKey(key: string): boolean {
  return (
    key.startsWith('icons/') ||
    key.startsWith('minecraft/icons/') ||
    key.endsWith('pack.mcmeta') ||
    key.includes('lang/en_us') ||
    key.includes('lang/id_id') ||
    key.includes('sounds.json')
  );
}

async function verifyFileSha1(
  filePath: string,
  expectedSha1: string,
  expectedSize = 0
): Promise<{ ok: boolean; actual: string | null; sizeBytes: number; reason?: string }> {
  if (!fs.existsSync(filePath)) return { ok: false, actual: null, sizeBytes: 0, reason: 'File hilang' };
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return { ok: false, actual: null, sizeBytes: 0, reason: 'Bukan file reguler' };
    if (stat.size <= 0 && expectedSize > 0) {
      return { ok: false, actual: null, sizeBytes: 0, reason: 'File kosong (0 byte)' };
    }
    if (expectedSize > 0 && stat.size !== expectedSize) {
      return {
        ok: false,
        actual: null,
        sizeBytes: stat.size,
        reason: `Ukuran file tidak cocok (diharapkan ${expectedSize} byte, didapat ${stat.size} byte)`,
      };
    }
    const actual = await computeFileSha1(filePath);
    if (!expectedSha1 || !SHA1_RE.test(expectedSha1)) {
      return { ok: stat.size > 0, actual, sizeBytes: stat.size, reason: stat.size > 0 ? undefined : 'File kosong' };
    }
    const matched = actual === expectedSha1.toLowerCase();
    return {
      ok: matched,
      actual,
      sizeBytes: stat.size,
      reason: matched ? undefined : 'SHA-1 tidak cocok (korup)',
    };
  } catch (err) {
    return { ok: false, actual: null, sizeBytes: 0, reason: err instanceof Error ? err.message : 'Gagal membaca file' };
  }
}

async function safeExtractZipNatives(zipPath: string, destDir: string): Promise<string[]> {
  fs.mkdirSync(destDir, { recursive: true });
  const buf = fs.readFileSync(zipPath);
  const zip = await JSZip.loadAsync(buf);
  const extracted: string[] = [];

  for (const entryName of Object.keys(zip.files)) {
    const entry = zip.files[entryName];
    if (entry.dir) continue;
    if (entryName.startsWith('META-INF/')) continue;
    if (entryName.includes('..') || entryName.startsWith('/') || entryName.includes('\0')) continue;
    const lower = entryName.toLowerCase();
    if (!lower.endsWith('.so') && !lower.includes('.so.')) continue;

    const baseName = path.basename(entryName);
    const outPath = resolveInside(destDir, baseName);
    const data = await entry.async('nodebuffer');
    fs.writeFileSync(outPath, data);
    extracted.push(baseName);
  }
  return extracted;
}

function formatArgsPreview(meta: MojangVersionJson): string {
  if (typeof meta.minecraftArguments === 'string') return meta.minecraftArguments;
  if (Array.isArray(meta.arguments?.game)) {
    const strings = meta.arguments.game.filter((item): item is string => typeof item === 'string');
    return strings.join(' ');
  }
  return '--username ${auth_player_name} --version ${version_name} --gameDir ${game_directory} --assetsDir ${assets_root} --assetIndex ${assets_index_name}';
}

function formatShortError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

interface ActiveJobController {
  abortController: AbortController;
  paused: boolean;
  cancelled: boolean;
  promise: Promise<void> | null;
}

export interface VersionManagerHooks {
  onJobUpdated?: (job: VersionDownloadJob) => void;
  onVersionInstalled?: (record: InstalledVersionRecord) => void;
  onLog?: (level: 'info' | 'warn' | 'error', source: string, message: string) => void;
}

export class WebVersionManager {
  private readonly rootDir: string;
  private readonly versionsDir: string;
  private readonly librariesDir: string;
  private readonly nativesDir: string;
  private readonly assetsDir: string;
  private readonly assetsIndexesDir: string;
  private readonly assetsObjectsDir: string;
  private readonly assetsLogConfigsDir: string;
  private readonly manifestCachePath: string;
  private readonly activeVersionPath: string;
  private readonly jobsPath: string;

  private manifestCache: { fetchedAt: number; payload: MojangManifestPayload } | null = null;
  private jobs = new Map<string, VersionDownloadJob>();
  private controllers = new Map<string, ActiveJobController>();
  private hooks: VersionManagerHooks;

  constructor(rootDir: string, hooks: VersionManagerHooks = {}) {
    this.rootDir = path.resolve(rootDir);
    this.versionsDir = path.join(this.rootDir, 'versions');
    this.librariesDir = path.join(this.rootDir, 'libraries');
    this.nativesDir = path.join(this.rootDir, 'natives');
    this.assetsDir = path.join(this.rootDir, 'assets');
    this.assetsIndexesDir = path.join(this.assetsDir, 'indexes');
    this.assetsObjectsDir = path.join(this.assetsDir, 'objects');
    this.assetsLogConfigsDir = path.join(this.assetsDir, 'log_configs');
    this.manifestCachePath = path.join(this.rootDir, 'version_manifest_cache.json');
    this.activeVersionPath = path.join(this.rootDir, 'active_version.json');
    this.jobsPath = path.join(this.rootDir, 'download_jobs.json');
    this.hooks = hooks;

    [
      this.rootDir,
      this.versionsDir,
      this.librariesDir,
      this.nativesDir,
      this.assetsIndexesDir,
      this.assetsObjectsDir,
      this.assetsLogConfigsDir,
    ].forEach((dir) => fs.mkdirSync(dir, { recursive: true }));

    this.loadPersistedState();
  }

  private loadPersistedState(): void {
    try {
      if (fs.existsSync(this.manifestCachePath)) {
        const raw = JSON.parse(fs.readFileSync(this.manifestCachePath, 'utf8'));
        if (raw?.payload?.versions && Array.isArray(raw.payload.versions)) {
          this.manifestCache = raw;
        }
      }
    } catch {
      // ignore corrupted cache
    }

    try {
      if (fs.existsSync(this.jobsPath)) {
        const raw = JSON.parse(fs.readFileSync(this.jobsPath, 'utf8'));
        if (Array.isArray(raw)) {
          for (const j of raw as VersionDownloadJob[]) {
            if (j && j.id && j.versionId) {
              // Any previously in-flight job becomes paused after server restart so user can resume cleanly
              if (j.state === 'downloading' || j.state === 'queued' || j.state === 'verifying' || j.state === 'installing') {
                j.state = 'paused';
                j.phase = 'Dijeda (server dimulai ulang — klik Resume untuk melanjutkan)';
              }
              this.jobs.set(j.id, j);
            }
          }
        }
      }
    } catch {
      // ignore corrupted jobs store
    }
  }

  private persistJobs(): void {
    try {
      const list = Array.from(this.jobs.values())
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .slice(0, 60);
      const tmp = `${this.jobsPath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2), 'utf8');
      fs.renameSync(tmp, this.jobsPath);
    } catch {
      // non-fatal
    }
  }

  private emitJob(job: VersionDownloadJob, forcePersist = false): void {
    job.updatedAt = new Date().toISOString();
    this.jobs.set(job.id, job);
    if (forcePersist) {
      this.persistJobs();
    }
    this.hooks.onJobUpdated?.(job);
  }

  private pushJobEvent(job: VersionDownloadJob, line: string): void {
    const stamp = new Date().toISOString().slice(11, 19);
    job.recentEvents.unshift(`[${stamp}] ${line}`);
    if (job.recentEvents.length > 25) job.recentEvents.length = 25;
  }

  private log(level: 'info' | 'warn' | 'error', message: string): void {
    this.hooks.onLog?.(level, 'version-manager', message);
  }

  getActiveVersionId(): string | null {
    try {
      if (!fs.existsSync(this.activeVersionPath)) return null;
      const parsed = JSON.parse(fs.readFileSync(this.activeVersionPath, 'utf8'));
      return typeof parsed?.versionId === 'string' ? parsed.versionId : null;
    } catch {
      return null;
    }
  }

  setActiveVersionId(versionId: string): InstalledVersionRecord {
    const safeId = assertSafeVersionId(versionId);
    const rec = this.getInstalledRecord(safeId);
    if (!rec) {
      throw new Error(`Versi Minecraft ${safeId} belum terinstal. Unduh dan instal terlebih dahulu.`);
    }
    const tmp = `${this.activeVersionPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ versionId: safeId, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
    fs.renameSync(tmp, this.activeVersionPath);
    this.log('info', `Versi utama dipilih: Minecraft ${safeId}`);
    return rec;
  }

  async getManifest(forceRefresh = false): Promise<{
    source: string;
    fetchedAt: string;
    latest: { release: string; snapshot: string };
    counts: { all: number; release: number; snapshot: number; old_beta: number; old_alpha: number; other: number };
    versions: MojangManifestEntry[];
  }> {
    const now = Date.now();
    const cacheFresh = this.manifestCache && now - this.manifestCache.fetchedAt < 10 * 60 * 1000;

    if (forceRefresh || !cacheFresh) {
      const targetUrl = assertAllowedMojangUrl(MOJANG_MANIFEST_URL);
      const res = await fetch(targetUrl.toString(), {
        headers: { 'User-Agent': 'NexoraLauncher/1.0.0' },
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        if (this.manifestCache) {
          this.log('warn', `Mojang manifest HTTP ${res.status}, memakai cache lokal.`);
        } else {
          throw new Error(`Mojang official API mengembalikan HTTP ${res.status}`);
        }
      } else {
        const data = (await res.json()) as MojangManifestPayload;
        if (!data || !Array.isArray(data.versions) || !data.latest) {
          throw new Error('Format manifest resmi Mojang tidak valid.');
        }
        this.manifestCache = { fetchedAt: now, payload: data };
        fs.writeFileSync(this.manifestCachePath, JSON.stringify(this.manifestCache), 'utf8');
      }
    }

    const payload = this.manifestCache!.payload;
    const counts = {
      all: payload.versions.length,
      release: 0,
      snapshot: 0,
      old_beta: 0,
      old_alpha: 0,
      other: 0,
    };
    for (const v of payload.versions) {
      if (v.type === 'release') counts.release += 1;
      else if (v.type === 'snapshot') counts.snapshot += 1;
      else if (v.type === 'old_beta') counts.old_beta += 1;
      else if (v.type === 'old_alpha') counts.old_alpha += 1;
      else counts.other += 1;
    }

    return {
      source: MOJANG_MANIFEST_URL,
      fetchedAt: new Date(this.manifestCache!.fetchedAt).toISOString(),
      latest: payload.latest,
      counts,
      versions: payload.versions,
    };
  }

  private async fetchVersionJsonFromMojang(entry: MojangManifestEntry): Promise<{ rawText: string; parsed: MojangVersionJson }> {
    const safeUrl = assertAllowedMojangUrl(entry.url);
    const res = await fetch(safeUrl.toString(), {
      headers: { 'User-Agent': 'NexoraLauncher/1.0.0' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      throw new Error(`Gagal mengunduh version JSON ${entry.id} (HTTP ${res.status})`);
    }
    const rawText = await res.text();
    const sha1 = crypto.createHash('sha1').update(rawText).digest('hex').toLowerCase();
    if (entry.sha1 && SHA1_RE.test(entry.sha1) && sha1 !== entry.sha1.toLowerCase()) {
      throw new Error(`Verifikasi SHA-1 version JSON ${entry.id} gagal (diharapkan ${entry.sha1}, didapat ${sha1})`);
    }
    const parsed = JSON.parse(rawText) as MojangVersionJson;
    return { rawText, parsed };
  }

  private async resolveVersionMetadataWithInheritance(
    meta: MojangVersionJson,
    manifestVersions: MojangManifestEntry[],
    visited = new Set<string>(),
    chain: string[] = []
  ): Promise<MojangVersionJson> {
    if (!meta.inheritsFrom) return meta;
    const parentId = assertSafeVersionId(meta.inheritsFrom);
    if (visited.has(parentId)) {
      throw new Error(`Inheritance melingkar terdeteksi pada version JSON: ${[...visited, parentId].join(' -> ')}`);
    }
    visited.add(parentId);
    chain.push(parentId);

    const parentEntry = manifestVersions.find((v) => v.id === parentId);
    const parentDir = resolveInside(this.versionsDir, parentId);
    const parentJsonPath = resolveInside(parentDir, `${parentId}.json`);
    let parentMeta: MojangVersionJson | null = null;

    if (parentEntry) {
      const check = await verifyFileSha1(parentJsonPath, parentEntry.sha1);
      if (check.ok) {
        parentMeta = JSON.parse(fs.readFileSync(parentJsonPath, 'utf8')) as MojangVersionJson;
      } else {
        const fetched = await this.fetchVersionJsonFromMojang(parentEntry);
        fs.mkdirSync(parentDir, { recursive: true });
        const tmp = `${parentJsonPath}.tmp`;
        fs.writeFileSync(tmp, fetched.rawText, 'utf8');
        fs.renameSync(tmp, parentJsonPath);
        parentMeta = fetched.parsed;
      }
    } else if (fs.existsSync(parentJsonPath)) {
      parentMeta = JSON.parse(fs.readFileSync(parentJsonPath, 'utf8')) as MojangVersionJson;
    }

    if (!parentMeta) {
      throw new Error(`Parent version JSON "${parentId}" (inheritsFrom) tidak ditemukan di lokal maupun manifest Mojang.`);
    }
    const resolvedParent = await this.resolveVersionMetadataWithInheritance(parentMeta, manifestVersions, visited, chain);

    // Deduplicate libraries preferring child entries over inherited parent entries
    const mergedLibs = [...(resolvedParent.libraries || []), ...(meta.libraries || [])];

    return {
      ...resolvedParent,
      ...meta,
      mainClass: meta.mainClass || resolvedParent.mainClass,
      javaVersion: meta.javaVersion || resolvedParent.javaVersion,
      assetIndex: meta.assetIndex || resolvedParent.assetIndex,
      assets: meta.assets || resolvedParent.assets,
      downloads: meta.downloads?.client ? meta.downloads : resolvedParent.downloads,
      logging: meta.logging?.client?.file ? meta.logging : resolvedParent.logging,
      libraries: mergedLibs,
      arguments: {
        game: [...(resolvedParent.arguments?.game || []), ...(meta.arguments?.game || [])],
        jvm: [...(resolvedParent.arguments?.jvm || []), ...(meta.arguments?.jvm || [])],
      },
    };
  }

  async getVersionDetail(versionId: string, abi: TargetAbi = 'arm64-v8a') {
    const safeId = assertSafeVersionId(versionId);
    const manifest = await this.getManifest(false);
    const entry = manifest.versions.find((v) => v.id === safeId);
    if (!entry) {
      throw new Error(`Versi "${safeId}" tidak ditemukan di manifest resmi Mojang.`);
    }

    const versionDir = resolveInside(this.versionsDir, safeId);
    const localJsonPath = resolveInside(versionDir, `${safeId}.json`);
    let rawMeta: MojangVersionJson;

    const localValid = await verifyFileSha1(localJsonPath, entry.sha1);
    if (localValid.ok) {
      rawMeta = JSON.parse(fs.readFileSync(localJsonPath, 'utf8')) as MojangVersionJson;
    } else {
      const fetched = await this.fetchVersionJsonFromMojang(entry);
      rawMeta = fetched.parsed;
    }
    const inheritsFromChain: string[] = [];
    const meta = await this.resolveVersionMetadataWithInheritance(
      rawMeta,
      manifest.versions,
      new Set([safeId]),
      inheritsFromChain
    );

    const libs = meta.libraries || [];
    const seenPaths = new Set<string>();
    let compatibleCount = 0;
    let skippedCount = 0;
    let compatibleLibBytes = 0;
    let nativeClassifiersCount = 0;
    let nativeClassifiersBytes = 0;
    const sampleCompatible: Array<{ name: string; size: number; sha1: string; url: string }> = [];

    for (const lib of libs) {
      if (!isLibraryAllowed(lib.rules, abi)) {
        skippedCount += 1;
        continue;
      }
      const art = lib.downloads?.artifact;
      if (art) {
        const relPath = art.path || mavenNameToPath(lib.name);
        if (relPath && !seenPaths.has(relPath)) {
          seenPaths.add(relPath);
          compatibleCount += 1;
          compatibleLibBytes += art.size || 0;
          if (sampleCompatible.length < 25) {
            sampleCompatible.push({
              name: lib.name,
              size: art.size || 0,
              sha1: art.sha1 || '',
              url: art.url,
            });
          }
        }
      }
      const nativeKey = lib.natives?.linux;
      const nativeArt = nativeKey ? lib.downloads?.classifiers?.[nativeKey] : undefined;
      if (nativeArt) {
        const relNative = nativeArt.path || mavenNameToPath(`${lib.name}:${nativeKey}`);
        if (relNative && !seenPaths.has(relNative)) {
          seenPaths.add(relNative);
          nativeClassifiersCount += 1;
          nativeClassifiersBytes += nativeArt.size || 0;
        }
      }
    }

    const loggingFile = meta.logging?.client?.file || null;
    const runtimeRec = resolveJavaRuntimeForVersion(safeId, meta.javaVersion?.majorVersion);
    const installed = this.getInstalledRecord(safeId);
    const activeJob = this.findLatestJobForVersion(safeId);

    return {
      id: meta.id,
      type: meta.type || entry.type,
      releaseTime: entry.releaseTime,
      manifestSha1: entry.sha1,
      metadataUrl: entry.url,
      mainClass: meta.mainClass,
      javaVersion: meta.javaVersion || null,
      recommendedRuntimeId: runtimeRec.runtimeId,
      recommendedJavaMajor: runtimeRec.javaMajor,
      runtimeReason: runtimeRec.reason,
      lwjglGeneration: detectLwjglGen(safeId),
      client: meta.downloads?.client || null,
      assetIndex: meta.assetIndex || null,
      loggingConfig: loggingFile
        ? {
            id: loggingFile.id,
            sha1: loggingFile.sha1,
            size: loggingFile.size,
            url: loggingFile.url,
            type: meta.logging?.client?.type || 'log4j2-xml',
            argument: meta.logging?.client?.argument || '-Dlog4j.configurationFile=${path}',
          }
        : null,
      deviceAbi: abi,
      librariesSummary: {
        total: libs.length,
        compatible: compatibleCount,
        skipped: skippedCount,
        nativeClassifiers: nativeClassifiersCount,
        compatibleBytes: compatibleLibBytes + nativeClassifiersBytes,
        sample: sampleCompatible,
      },
      totalDownloadBytes:
        (meta.downloads?.client?.size || 0) +
        compatibleLibBytes +
        nativeClassifiersBytes +
        (meta.assetIndex?.size || 0) +
        (meta.assetIndex?.totalSize || 0) +
        (loggingFile?.size || 0),
      officialMojangOnly: true,
      inheritsFrom: rawMeta.inheritsFrom || null,
      inheritsFromChain,
      installed,
      activeJob,
    };
  }

  listInstalled(): InstalledVersionRecord[] {
    if (!fs.existsSync(this.versionsDir)) return [];
    const results: InstalledVersionRecord[] = [];
    for (const dirent of fs.readdirSync(this.versionsDir, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      if (!VALID_VERSION_ID_RE.test(dirent.name)) continue;
      const rec = this.getInstalledRecord(dirent.name);
      if (rec) results.push(rec);
    }
    return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getInstalledRecord(versionId: string): InstalledVersionRecord | null {
    try {
      const safeId = assertSafeVersionId(versionId);
      const versionDir = resolveInside(this.versionsDir, safeId);
      const manifestPath = resolveInside(versionDir, 'install-manifest.json');
      if (!fs.existsSync(manifestPath)) return null;
      const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as InstalledVersionRecord;
      if (!raw || raw.versionId !== safeId) return null;

      // Cross-check real on-disk artifacts so UI always reflects true install state
      const versionJsonExists = fs.existsSync(resolveInside(versionDir, `${safeId}.json`));
      const clientJarPath = resolveInside(versionDir, `${safeId}.jar`);
      const clientJarStat = fs.existsSync(clientJarPath) ? fs.statSync(clientJarPath) : null;
      const clientJarOk = Boolean(
        clientJarStat &&
          clientJarStat.size > 0 &&
          (!raw.clientJarSize || clientJarStat.size === raw.clientJarSize)
      );
      const idxOk = !raw.assetIndexId || fs.existsSync(resolveInside(this.assetsIndexesDir, `${raw.assetIndexId}.json`));
      const logOk = !raw.loggingConfigId || fs.existsSync(resolveInside(this.assetsLogConfigsDir, path.basename(raw.loggingConfigId)));

      let realStatus: InstallIntegrityState = raw.integrityStatus;
      let realReady = Boolean(raw.readyToLaunch);
      if (!versionJsonExists || !clientJarOk) {
        realStatus = !versionJsonExists && !clientJarStat ? 'missing' : 'corrupted';
        realReady = false;
      } else if (!idxOk || !logOk) {
        realStatus = 'corrupted';
        realReady = false;
      } else if (raw.assetScope === 'core') {
        realStatus = 'partial';
        realReady = false;
      } else if (raw.corruptedFiles && raw.corruptedFiles.length > 0) {
        realStatus = 'corrupted';
        realReady = false;
      }

      return {
        ...raw,
        integrityStatus: realStatus,
        readyToLaunch: realReady && realStatus === 'installed',
      };
    } catch {
      return null;
    }
  }

  private saveInstalledRecord(record: InstalledVersionRecord): void {
    const dir = resolveInside(this.versionsDir, record.versionId);
    fs.mkdirSync(dir, { recursive: true });
    const manifestPath = resolveInside(dir, 'install-manifest.json');
    const tmp = `${manifestPath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2), 'utf8');
    fs.renameSync(tmp, manifestPath);
  }

  listJobs(): VersionDownloadJob[] {
    return Array.from(this.jobs.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  getJob(jobId: string): VersionDownloadJob | null {
    return this.jobs.get(jobId) || null;
  }

  findLatestJobForVersion(versionId: string): VersionDownloadJob | null {
    return (
      this.listJobs().find((j) => j.versionId === versionId) || null
    );
  }

  getDiskUsageSummary(): { totalBytes: number; installedCount: number; assetsObjectsCount: number } {
    let installedCount = 0;
    let totalBytes = 0;
    for (const inst of this.listInstalled()) {
      installedCount += 1;
      totalBytes += inst.totalBytesOnDisk || 0;
    }
    let assetsObjectsCount = 0;
    if (fs.existsSync(this.assetsObjectsDir)) {
      for (const prefix of fs.readdirSync(this.assetsObjectsDir, { withFileTypes: true })) {
        if (!prefix.isDirectory()) continue;
        const sub = path.join(this.assetsObjectsDir, prefix.name);
        try {
          assetsObjectsCount += fs.readdirSync(sub).length;
        } catch {
          // ignore
        }
      }
    }
    return { totalBytes, installedCount, assetsObjectsCount };
  }

  async startDownload(options: {
    versionId: string;
    abi?: TargetAbi;
    assetScope?: AssetScope;
    concurrency?: number;
    isRepair?: boolean;
    forceReinstall?: boolean;
  }): Promise<VersionDownloadJob> {
    const safeId = assertSafeVersionId(options.versionId);
    const abi: TargetAbi = options.abi === 'armeabi-v7a' ? 'armeabi-v7a' : 'arm64-v8a';
    const assetScope: AssetScope = options.assetScope === 'core' ? 'core' : 'full';
    const concurrency = Math.max(1, Math.min(10, Math.round(options.concurrency || 4)));

    // Prevent duplicate active downloads for the same version
    const existingActive = this.listJobs().find(
      (j) =>
        j.versionId === safeId &&
        (j.state === 'downloading' || j.state === 'queued' || j.state === 'verifying' || j.state === 'installing')
    );
    if (existingActive) {
      return existingActive;
    }

    const manifest = await this.getManifest(false);
    const entry = manifest.versions.find((v) => v.id === safeId);
    if (!entry) {
      throw new Error(`Versi "${safeId}" tidak ditemukan di manifest resmi Mojang.`);
    }

    const now = new Date().toISOString();
    const jobId = `vm_${safeId.replace(/[^a-zA-Z0-9_-]/g, '_')}_${crypto.randomBytes(3).toString('hex')}`;
    const job: VersionDownloadJob = {
      id: jobId,
      versionId: safeId,
      type: entry.type,
      abi,
      assetScope,
      state: 'queued',
      phase: options.isRepair ? 'Menyiapkan verifikasi & perbaikan file...' : 'Menghubungi manifest resmi Mojang...',
      currentFile: `${safeId}.json`,
      progress: 0,
      bytesDone: 0,
      bytesTotal: 0,
      filesDone: 0,
      filesTotal: 0,
      verifiedCount: 0,
      skippedVerifiedCount: 0,
      repairedCount: 0,
      failedCount: 0,
      speedBytesPerSec: 0,
      etaSeconds: null,
      error: null,
      startedAt: now,
      updatedAt: now,
      finishedAt: null,
      isRepair: Boolean(options.isRepair),
      forceReinstall: Boolean(options.forceReinstall),
      failedFiles: [],
      recentEvents: [],
    };
    this.pushJobEvent(
      job,
      options.forceReinstall
        ? `Memulai instalasi ulang ${safeId}`
        : options.isRepair
          ? `Memulai perbaikan integritas ${safeId}`
          : `Memulai unduhan resmi ${safeId} (${abi}, assets: ${assetScope})`
    );
    this.emitJob(job, true);

    const ctrl: ActiveJobController = {
      abortController: new AbortController(),
      paused: false,
      cancelled: false,
      promise: null,
    };
    this.controllers.set(jobId, ctrl);
    ctrl.promise = this.runJob(job, entry, ctrl, concurrency);

    return job;
  }

  pauseJob(jobId: string): VersionDownloadJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Job unduhan tidak ditemukan.');
    const ctrl = this.controllers.get(jobId);
    if (ctrl && (job.state === 'downloading' || job.state === 'queued' || job.state === 'verifying')) {
      ctrl.paused = true;
      ctrl.abortController.abort();
      job.state = 'paused';
      job.speedBytesPerSec = 0;
      job.etaSeconds = null;
      job.phase = 'Unduhan dijeda — file terverifikasi tersimpan aman.';
      this.pushJobEvent(job, 'Dijeda oleh pengguna');
      this.emitJob(job, true);
      this.log('info', `Unduhan Minecraft ${job.versionId} dijeda.`);
    }
    return job;
  }

  async resumeJob(jobId: string, concurrency = 4): Promise<VersionDownloadJob> {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Job unduhan tidak ditemukan.');
    if (job.state !== 'paused' && job.state !== 'failed') {
      return job;
    }
    const manifest = await this.getManifest(false);
    const entry = manifest.versions.find((v) => v.id === job.versionId);
    if (!entry) throw new Error(`Versi ${job.versionId} tidak lagi ada di manifest Mojang.`);

    job.state = 'queued';
    job.error = null;
    job.phase = 'Melanjutkan unduhan (file terverifikasi dilewati otomatis)...';
    job.finishedAt = null;
    this.pushJobEvent(job, 'Melanjutkan unduhan...');
    this.emitJob(job, true);

    const ctrl: ActiveJobController = {
      abortController: new AbortController(),
      paused: false,
      cancelled: false,
      promise: null,
    };
    this.controllers.set(jobId, ctrl);
    ctrl.promise = this.runJob(job, entry, ctrl, Math.max(1, Math.min(10, concurrency)));
    this.log('info', `Melanjutkan unduhan Minecraft ${job.versionId}.`);
    return job;
  }

  cancelJob(jobId: string): VersionDownloadJob {
    const job = this.jobs.get(jobId);
    if (!job) throw new Error('Job unduhan tidak ditemukan.');
    const ctrl = this.controllers.get(jobId);
    if (ctrl) {
      ctrl.cancelled = true;
      ctrl.abortController.abort();
    }
    job.state = 'cancelled';
    job.speedBytesPerSec = 0;
    job.etaSeconds = null;
    job.finishedAt = new Date().toISOString();
    job.phase = 'Unduhan dibatalkan.';
    this.pushJobEvent(job, 'Dibatalkan oleh pengguna');
    this.cleanupPartFiles(job.versionId);
    this.emitJob(job, true);
    this.log('warn', `Unduhan Minecraft ${job.versionId} dibatalkan.`);
    return job;
  }

  private cleanupPartFiles(versionId: string): void {
    const cleanDirRecursive = (dir: string, depth = 0) => {
      if (depth > 8 || !fs.existsSync(dir)) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          cleanDirRecursive(full, depth + 1);
        } else if (entry.isFile() && (entry.name.endsWith('.part') || /\.part\.chunk\d+$/.test(entry.name) || entry.name.endsWith('.tmp'))) {
          try {
            fs.unlinkSync(full);
          } catch {
            // ignore
          }
        }
      }
    };

    const roots = [
      resolveInside(this.versionsDir, versionId),
      resolveInside(this.nativesDir, versionId),
      this.assetsIndexesDir,
      this.assetsLogConfigsDir,
      this.assetsObjectsDir,
      this.librariesDir,
    ];
    for (const r of roots) {
      cleanDirRecursive(r);
    }
  }

  private async downloadFileWithResumeAndSha1(
    task: DownloadTaskItemInternal,
    signal: AbortSignal,
    onBytes: (delta: number) => void,
    onRetry?: (attempt: number, maxRetries: number, reason: string) => void
  ): Promise<{ bytesDownloaded: number; repaired: boolean; skipped: boolean }> {
    const hadCorruptFile = fs.existsSync(task.destPath);
    let lastLoggedBytes = 0;
    const result = await downloadFileOptimized(
      {
        url: task.url,
        destPath: task.destPath,
        expectedSize: task.size || 0,
        expectedSha1: task.sha1 || undefined,
        signal,
        allowParallelChunks: (task.size || 0) >= 4 * 1024 * 1024,
        onProgress: (info) => {
          if (info.deltaBytes > 0) {
            lastLoggedBytes += info.deltaBytes;
            onBytes(info.deltaBytes);
          }
        },
        onRetry,
      },
      {
        allowedHosts: ALLOWED_MOJANG_HOSTS,
        userAgent: 'NexoraLauncher/2.0.0',
        maxRetries: 3,
        timeoutMs: 30_000,
        chunkConnections: 4,
      }
    );
    return {
      bytesDownloaded: result.skippedExisting ? 0 : Math.max(lastLoggedBytes, result.sizeBytes),
      repaired: hadCorruptFile && !result.skippedExisting,
      skipped: result.skippedExisting,
    };
  }

  private async runJob(
    job: VersionDownloadJob,
    entry: MojangManifestEntry,
    ctrl: ActiveJobController,
    concurrency: number
  ): Promise<void> {
    const versionDir = resolveInside(this.versionsDir, entry.id);
    const versionJsonPath = resolveInside(versionDir, `${entry.id}.json`);
    const clientJarPath = resolveInside(versionDir, `${entry.id}.jar`);
    const versionNativesDir = resolveInside(versionDir, 'natives', job.abi);
    fs.mkdirSync(versionDir, { recursive: true });
    fs.mkdirSync(versionNativesDir, { recursive: true });
    fs.mkdirSync(this.assetsIndexesDir, { recursive: true });
    fs.mkdirSync(this.assetsObjectsDir, { recursive: true });
    fs.mkdirSync(this.assetsLogConfigsDir, { recursive: true });

    let lastBytesSample = 0;
    let lastSampleTime = Date.now();
    let lastPersistTime = Date.now();
    let liveBytesDownloaded = 0;

    const updateSpeed = (bytesDone: number, bytesTotal: number) => {
      const now = Date.now();
      const dtSec = Math.max(0.25, (now - lastSampleTime) / 1000);
      if (now - lastSampleTime >= 350) {
        const delta = Math.max(0, liveBytesDownloaded - lastBytesSample);
        job.speedBytesPerSec = Math.round(delta / dtSec);
        lastBytesSample = liveBytesDownloaded;
        lastSampleTime = now;
        const remaining = Math.max(0, bytesTotal - bytesDone);
        job.etaSeconds = job.speedBytesPerSec > 0 ? Math.ceil(remaining / job.speedBytesPerSec) : null;
      }
      if (now - lastPersistTime >= 1500) {
        lastPersistTime = now;
        this.emitJob(job, true);
      } else {
        this.emitJob(job, false);
      }
    };

    try {
      job.state = 'downloading';
      job.phase = 'Mengunduh & memverifikasi version JSON resmi Mojang...';
      job.currentFile = `${entry.id}.json`;
      this.emitJob(job, true);

      // Step 1: Version JSON (with optional inheritsFrom resolution)
      const manifest = await this.getManifest(false);
      const jsonCheck = await verifyFileSha1(versionJsonPath, entry.sha1);
      let rawMeta: MojangVersionJson;
      if (jsonCheck.ok) {
        try {
          rawMeta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8')) as MojangVersionJson;
          job.skippedVerifiedCount += 1;
          this.pushJobEvent(job, `Version JSON terverifikasi (cache): ${entry.id}.json`);
        } catch {
          if (ctrl.abortController.signal.aborted) throw new Error('ABORTED');
          const fetched = await this.fetchVersionJsonFromMojang(entry);
          const tmp = `${versionJsonPath}.tmp`;
          fs.writeFileSync(tmp, fetched.rawText, 'utf8');
          fs.renameSync(tmp, versionJsonPath);
          rawMeta = fetched.parsed;
          job.verifiedCount += 1;
          job.repairedCount += 1;
          this.pushJobEvent(job, `Version JSON rusak diperbaiki: ${entry.id}.json`);
        }
      } else {
        if (ctrl.abortController.signal.aborted) throw new Error('ABORTED');
        const fetched = await this.fetchVersionJsonFromMojang(entry);
        const tmp = `${versionJsonPath}.tmp`;
        fs.writeFileSync(tmp, fetched.rawText, 'utf8');
        fs.renameSync(tmp, versionJsonPath);
        rawMeta = fetched.parsed;
        job.verifiedCount += 1;
        if (jsonCheck.actual !== null) job.repairedCount += 1;
        this.pushJobEvent(job, `Version JSON diunduh & SHA-1 valid (${entry.sha1.slice(0, 8)})`);
      }

      const meta = await this.resolveVersionMetadataWithInheritance(rawMeta, manifest.versions);
      if (ctrl.abortController.signal.aborted) throw new Error('ABORTED');

      // Step 2: Asset index JSON
      const assetIndexMeta = meta.assetIndex;
      let assetIndexData: AssetIndexJson | null = null;
      if (assetIndexMeta) {
        job.phase = `Mengunduh asset index ${assetIndexMeta.id}.json...`;
        job.currentFile = `assets/indexes/${assetIndexMeta.id}.json`;
        this.emitJob(job, false);
        const indexPath = resolveInside(this.assetsIndexesDir, `${assetIndexMeta.id}.json`);
        const resIdx = await this.downloadFileWithResumeAndSha1(
          {
            kind: 'asset-index',
            label: `asset index ${assetIndexMeta.id}`,
            url: assetIndexMeta.url,
            sha1: assetIndexMeta.sha1,
            size: assetIndexMeta.size || 0,
            destPath: indexPath,
          },
          ctrl.abortController.signal,
          (delta) => {
            liveBytesDownloaded += delta;
          }
        );
        if (resIdx.skipped) job.skippedVerifiedCount += 1;
        else {
          job.verifiedCount += 1;
          if (resIdx.repaired) job.repairedCount += 1;
        }
        try {
          assetIndexData = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as AssetIndexJson;
        } catch {
          try { fs.unlinkSync(indexPath); } catch { /* ignore */ }
          throw new Error(`Asset index ${assetIndexMeta.id}.json rusak (JSON tidak valid). Coba unduh ulang.`);
        }
        this.pushJobEvent(
          job,
          `Asset index ${assetIndexMeta.id} siap (${Object.keys(assetIndexData.objects || {}).length} objek)`
        );
      }

      // Step 3: Build full verified, deduplicated download plan
      const tasks: DownloadTaskItemInternal[] = [];
      const seenDestPaths = new Set<string>();
      const pushUniqueTask = (task: DownloadTaskItemInternal): boolean => {
        const canonical = path.resolve(task.destPath);
        if (seenDestPaths.has(canonical)) return false;
        seenDestPaths.add(canonical);
        tasks.push(task);
        return true;
      };

      let librariesCount = 0;
      let librariesBytes = 0;
      let nativesCount = 0;

      // Logging config (e.g. log4j2 XML)
      const loggingFile = meta.logging?.client?.file || null;
      const loggingArg = meta.logging?.client?.argument || '-Dlog4j.configurationFile=${path}';
      let loggingConfigPath: string | null = null;
      if (loggingFile && loggingFile.url && loggingFile.id) {
        const safeLogName = path.basename(loggingFile.id);
        loggingConfigPath = resolveInside(this.assetsLogConfigsDir, safeLogName);
        pushUniqueTask({
          kind: 'logging-config',
          label: `log config ${safeLogName}`,
          url: loggingFile.url,
          sha1: loggingFile.sha1 || '',
          size: loggingFile.size || 0,
          destPath: loggingConfigPath,
        });
      }

      // Client JAR
      if (meta.downloads?.client) {
        pushUniqueTask({
          kind: 'client-jar',
          label: `${entry.id}.jar`,
          url: meta.downloads.client.url,
          sha1: meta.downloads.client.sha1,
          size: meta.downloads.client.size || 0,
          destPath: clientJarPath,
        });
      }

      // Libraries & native classifiers (deduplicated by canonical destination path)
      const nativeArtifactPaths: Array<{ name: string; jarPath: string }> = [];
      const seenNativeJars = new Set<string>();
      for (const lib of meta.libraries || []) {
        if (!isLibraryAllowed(lib.rules, job.abi)) continue;

        const art = lib.downloads?.artifact;
        if (art && art.url) {
          const relPath = art.path || mavenNameToPath(lib.name);
          if (relPath) {
            const destPath = resolveInside(this.librariesDir, relPath);
            if (
              pushUniqueTask({
                kind: 'library',
                label: lib.name,
                url: art.url,
                sha1: art.sha1 || '',
                size: art.size || 0,
                destPath,
              })
            ) {
              librariesCount += 1;
              librariesBytes += art.size || 0;
            }
          }
        }

        const nativeClassifierKey = lib.natives?.linux;
        const nativeArt = nativeClassifierKey ? lib.downloads?.classifiers?.[nativeClassifierKey] : undefined;
        if (nativeArt && nativeArt.url) {
          const relPath = nativeArt.path || mavenNameToPath(`${lib.name}:${nativeClassifierKey}`);
          if (relPath) {
            const destPath = resolveInside(this.librariesDir, relPath);
            const added = pushUniqueTask({
              kind: 'native',
              label: `${lib.name} (${nativeClassifierKey})`,
              url: nativeArt.url,
              sha1: nativeArt.sha1 || '',
              size: nativeArt.size || 0,
              destPath,
              extractNativeDir: versionNativesDir,
            });
            if (added) {
              nativesCount += 1;
            }
            const canonicalNative = path.resolve(destPath);
            if (!seenNativeJars.has(canonicalNative)) {
              seenNativeJars.add(canonicalNative);
              nativeArtifactPaths.push({ name: lib.name, jarPath: destPath });
            }
          }
        }
      }

      // Asset objects (deduplicated by SHA-1 hash)
      const allAssetEntries = Object.entries(assetIndexData?.objects || {});
      const selectedAssetEntries =
        job.assetScope === 'core'
          ? allAssetEntries.filter(([key]) => isCoreAssetKey(key))
          : allAssetEntries;

      const seenHashes = new Set<string>();
      let selectedAssetBytes = 0;
      for (const [assetName, obj] of selectedAssetEntries) {
        if (!obj?.hash || !SHA1_RE.test(obj.hash)) continue;
        const hash = obj.hash.toLowerCase();
        if (seenHashes.has(hash)) continue;
        seenHashes.add(hash);
        const prefix = hash.slice(0, 2);
        const destPath = resolveInside(this.assetsObjectsDir, prefix, hash);
        const url = `https://resources.download.minecraft.net/${prefix}/${hash}`;
        if (
          pushUniqueTask({
            kind: 'asset',
            label: assetName,
            url,
            sha1: hash,
            size: obj.size || 0,
            destPath,
          })
        ) {
          selectedAssetBytes += obj.size || 0;
        }
      }

      // Pre-flight disk space check counting only missing/mismatched files
      let estimatedRemainingBytes = 0;
      for (const t of tasks) {
        if (!fs.existsSync(t.destPath)) {
          estimatedRemainingBytes += t.size || 0;
        } else if (t.size > 0) {
          try {
            if (fs.statSync(t.destPath).size !== t.size) {
              estimatedRemainingBytes += t.size;
            }
          } catch {
            estimatedRemainingBytes += t.size || 0;
          }
        }
      }
      const spaceCheck = checkFreeDiskSpace(this.rootDir, estimatedRemainingBytes);
      if (!spaceCheck.ok) {
        throw new Error(
          `Penyimpanan tidak cukup untuk mengunduh Minecraft ${entry.id}. Dibutuhkan sekitar ${formatBytesHuman(
            spaceCheck.requiredWithMargin
          )} (termasuk cadangan 64 MB), tersedia ${formatBytesHuman(spaceCheck.freeBytes || 0)}.`
        );
      }

      // Compute totals accurately
      const totalBytes = tasks.reduce((sum, t) => sum + (t.size || 0), 0);
      job.filesTotal = tasks.length;
      job.bytesTotal = totalBytes;
      job.filesDone = 0;
      job.bytesDone = 0;
      job.phase =
        job.assetScope === 'core'
          ? `Mengunduh core (${tasks.length} file: client JAR, libraries, natives, logging, core assets)...`
          : `Mengunduh lengkap (${tasks.length} file: client JAR, libraries, natives, logging, semua assets)...`;
      this.emitJob(job, true);

      // Step 4: Execute dynamic pooled download queue (HTTP Keep-Alive + Range resume + retry + SHA-1 + size)
      let bytesCompleted = 0;
      let firstError: Error | null = null;
      const inFlightBytes = new Map<number, number>();
      const pool = new DynamicConcurrencyPool(concurrency, 1);

      const calcCurrentBytesDone = () => {
        let inflight = 0;
        for (const v of inFlightBytes.values()) inflight += v;
        return Math.min(totalBytes, bytesCompleted + inflight);
      };

      job.activeConcurrency = pool.limit;
      job.retryCount = 0;

      const executeTask = async (idx: number, task: DownloadTaskItemInternal) => {
        if (ctrl.abortController.signal.aborted) return;
        job.currentFile = task.label;
        job.activeConcurrency = pool.limit;

        // Fast path: already verified (size + SHA-1) on disk (unless forceReinstall)
        if (!job.forceReinstall && fs.existsSync(task.destPath)) {
          const check = await verifyFileSha1(task.destPath, task.sha1, task.size || 0);
          if (check.ok) {
            bytesCompleted += task.size || check.sizeBytes;
            job.filesDone += 1;
            job.skippedVerifiedCount += 1;
            job.bytesDone = calcCurrentBytesDone();
            job.progress =
              totalBytes > 0
                ? Math.min(96, Math.round((job.bytesDone / totalBytes) * 96))
                : Math.round((job.filesDone / Math.max(1, job.filesTotal)) * 96);
            updateSpeed(job.bytesDone, totalBytes);
            return;
          }
          this.pushJobEvent(job, `File rusak/tidak lengkap diunduh ulang: ${task.label} (${check.reason || 'invalid'})`);
          this.log('warn', `File rusak pada ${entry.id}: ${task.label} (${check.reason || 'invalid'}) — mengunduh ulang.`);
        }

        inFlightBytes.set(idx, 0);
        try {
          const dlRes = await this.downloadFileWithResumeAndSha1(
            task,
            ctrl.abortController.signal,
            (delta) => {
              liveBytesDownloaded += delta;
              inFlightBytes.set(idx, (inFlightBytes.get(idx) || 0) + delta);
              job.bytesDone = calcCurrentBytesDone();
              job.progress =
                totalBytes > 0
                  ? Math.min(96, Math.round((job.bytesDone / totalBytes) * 96))
                  : Math.round((job.filesDone / Math.max(1, job.filesTotal)) * 96);
              updateSpeed(job.bytesDone, totalBytes);
            },
            (attempt, maxRetries, reason) => {
              inFlightBytes.set(idx, 0);
              job.retryCount = (job.retryCount || 0) + 1;
              this.pushJobEvent(job, `Retry ${attempt}/${maxRetries} ${task.label}: ${reason}`);
            }
          );
          inFlightBytes.delete(idx);
          bytesCompleted += task.size || dlRes.bytesDownloaded;
          job.filesDone += 1;
          if (dlRes.skipped) job.skippedVerifiedCount += 1;
          else job.verifiedCount += 1;
          if (dlRes.repaired) job.repairedCount += 1;
          job.bytesDone = calcCurrentBytesDone();
          job.activeConcurrency = pool.limit;
          job.progress =
            totalBytes > 0
              ? Math.min(96, Math.round((job.bytesDone / totalBytes) * 96))
              : Math.round((job.filesDone / Math.max(1, job.filesTotal)) * 96);
          updateSpeed(job.bytesDone, totalBytes);
        } catch (err) {
          inFlightBytes.delete(idx);
          if (ctrl.abortController.signal.aborted || (err instanceof Error && err.message === 'ABORTED')) {
            return;
          }
          job.failedCount += 1;
          job.activeConcurrency = pool.limit;
          const classified = classifyDownloadError(err, task.label);
          if (!firstError) firstError = new Error(classified);
          if (!job.failedFiles) job.failedFiles = [];
          if (job.failedFiles.length < 200) {
            job.failedFiles.push({ kind: task.kind, path: task.label, reason: classified });
          }
          this.pushJobEvent(job, `Gagal: ${task.label} (${classified})`);
        }
      };

      await Promise.all(tasks.map((task, idx) => pool.run(() => executeTask(idx, task))));

      if (ctrl.paused) {
        this.emitJob(job, true);
        return;
      }
      if (ctrl.cancelled) {
        this.emitJob(job, true);
        return;
      }

      if (job.failedCount > 0 && firstError) {
        const sampleErr = firstError as Error;
        throw new Error(`${job.failedCount} file gagal diunduh/verifikasi. Contoh: ${sampleErr.message}`);
      }

      // Step 5: Verify client JAR readability & extract natives to versions/<id>/natives/<abi>/
      job.state = 'installing';
      job.phase = 'Memverifikasi client JAR, mengekstrak natives & menyimpan manifest...';
      job.progress = 97;
      this.emitJob(job, true);

      if (fs.existsSync(clientJarPath)) {
        const zipCheck = await verifyZipReadable(clientJarPath);
        if (!zipCheck.ok) {
          try { fs.unlinkSync(clientJarPath); } catch { /* ignore */ }
          throw new Error(`Client JAR ${entry.id}.jar rusak (${zipCheck.reason}). Jalankan Repair.`);
        }
      }

      const nativesExtracted: string[] = [];
      const nativeExtractErrors: string[] = [];
      for (const nat of nativeArtifactPaths) {
        if (fs.existsSync(nat.jarPath)) {
          try {
            const list = await safeExtractZipNatives(nat.jarPath, versionNativesDir);
            nativesExtracted.push(...list);
          } catch (err) {
            const errMsg = `${nat.name}: ${formatShortError(err)}`;
            nativeExtractErrors.push(errMsg);
            this.log('warn', `Gagal ekstraksi native ${errMsg}`);
          }
        }
      }

      const lwjglGen = detectLwjglGen(entry.id);
      const runtimeRec = resolveJavaRuntimeForVersion(entry.id, meta.javaVersion?.majorVersion);
      const uniqueNatives = Array.from(new Set(nativesExtracted));

      const nativesConfig = {
        versionId: entry.id,
        abi: job.abi,
        lwjglGeneration: lwjglGen,
        extractedSharedLibraries: uniqueNatives,
        extractionErrors: nativeExtractErrors,
        androidBridgeLibraries:
          lwjglGen === 2
            ? ['libGL.so.1', 'libopenal.so', 'liblwjgl.so']
            : ['libGL.so.1', 'libopenal.so', 'libglfw.so', 'liblwjgl.so'],
        recommendedRuntimeId: runtimeRec.runtimeId,
        generatedAt: new Date().toISOString(),
      };
      const nativesManifestPath = resolveInside(versionNativesDir, 'natives-manifest.json');
      const tmpNat = `${nativesManifestPath}.tmp`;
      fs.writeFileSync(tmpNat, JSON.stringify(nativesConfig, null, 2), 'utf8');
      fs.renameSync(tmpNat, nativesManifestPath);

      // Step 6: Write install-manifest.json
      const clientSize = meta.downloads?.client?.size || (fs.existsSync(clientJarPath) ? fs.statSync(clientJarPath).size : 0);
      const loggingSize = loggingFile?.size || 0;
      const totalDiskBytes = clientSize + librariesBytes + selectedAssetBytes + loggingSize;
      const nowIso = new Date().toISOString();
      const existingRec = this.getInstalledRecord(entry.id);

      const allRequiredAssetsDownloaded = job.assetScope === 'full' && seenHashes.size >= new Set(
        allAssetEntries.map(([, o]) => o?.hash?.toLowerCase()).filter(Boolean)
      ).size;
      const hasLogging = !loggingFile || (loggingConfigPath !== null && fs.existsSync(loggingConfigPath));
      const readyToLaunch =
        allRequiredAssetsDownloaded &&
        hasLogging &&
        nativeExtractErrors.length === 0 &&
        fs.existsSync(clientJarPath) &&
        fs.existsSync(versionJsonPath);

      const installedRecord: InstalledVersionRecord = {
        versionId: entry.id,
        type: entry.type,
        releaseTime: entry.releaseTime,
        manifestSha1: entry.sha1,
        mainClass: meta.mainClass,
        requiredJavaMajor: runtimeRec.javaMajor,
        recommendedRuntimeId: runtimeRec.runtimeId,
        deviceAbi: job.abi,
        assetScope: job.assetScope,
        assetIndexId: assetIndexMeta?.id || meta.assets || 'legacy',
        clientJarSize: clientSize,
        clientJarSha1: meta.downloads?.client?.sha1 || '',
        librariesCount,
        librariesBytes,
        nativesCount,
        nativesExtracted: uniqueNatives,
        assetsTotalInIndex: allAssetEntries.length,
        assetsDownloaded: seenHashes.size,
        assetsBytes: selectedAssetBytes,
        totalBytesOnDisk: totalDiskBytes,
        integrityStatus: readyToLaunch ? 'installed' : 'partial',
        corruptedFiles: [],
        lastVerifiedAt: nowIso,
        installedAt: existingRec?.installedAt || nowIso,
        updatedAt: nowIso,
        minecraftArgumentsPreview: formatArgsPreview(meta),
        lwjglGeneration: lwjglGen,
        nativesDir: `versions/${entry.id}/natives/${job.abi}`,
        loggingConfigId: loggingFile?.id || null,
        loggingConfigPath: loggingFile?.id ? `assets/log_configs/${path.basename(loggingFile.id)}` : null,
        loggingConfigSha1: loggingFile?.sha1 || null,
        loggingConfigSize: loggingSize,
        loggingConfigArgument: loggingFile ? loggingArg : null,
        readyToLaunch,
      };
      this.saveInstalledRecord(installedRecord);

      job.state = 'completed';
      job.phase = readyToLaunch
        ? `Lengkap & terverifikasi (${installedRecord.librariesCount} libs, ${installedRecord.assetsDownloaded} assets${loggingFile ? ', logging' : ''}).`
        : `Core terinstal (${installedRecord.librariesCount} libs, ${installedRecord.assetsDownloaded}/${installedRecord.assetsTotalInIndex} assets). Unduh paket Lengkap sebelum Play.`;
      job.progress = 100;
      job.bytesDone = totalBytes;
      job.speedBytesPerSec = 0;
      job.etaSeconds = 0;
      job.currentFile = 'Selesai';
      job.finishedAt = nowIso;
      this.pushJobEvent(
        job,
        readyToLaunch
          ? `Instalasi lengkap selesai: Minecraft ${entry.id} siap diluncurkan.`
          : `Instalasi core selesai: aset masih parsial (${installedRecord.assetsDownloaded}/${installedRecord.assetsTotalInIndex}).`
      );
      this.emitJob(job, true);

      this.log('info', `Minecraft ${entry.id} berhasil diunduh, diverifikasi ukuran + SHA-1, dan diinstal (${job.assetScope}).`);
      this.hooks.onVersionInstalled?.(installedRecord);
    } catch (err) {
      if (ctrl.paused) {
        job.state = 'paused';
        job.speedBytesPerSec = 0;
        job.etaSeconds = null;
        this.emitJob(job, true);
        return;
      }
      if (ctrl.cancelled) {
        job.state = 'cancelled';
        job.speedBytesPerSec = 0;
        job.etaSeconds = null;
        this.emitJob(job, true);
        return;
      }
      const msg = classifyDownloadError(err, entry.id);
      job.state = 'failed';
      job.error = msg;
      job.phase = `Gagal: ${msg}`;
      job.speedBytesPerSec = 0;
      job.etaSeconds = null;
      job.finishedAt = new Date().toISOString();
      this.pushJobEvent(job, `ERROR: ${msg}`);
      this.emitJob(job, true);
      this.log('error', `Gagal menginstal Minecraft ${entry.id}: ${msg}`);
    } finally {
      this.controllers.delete(job.id);
    }
  }

  async verifyIntegrity(versionId: string): Promise<IntegrityCheckResult> {
    const safeId = assertSafeVersionId(versionId);
    const manifest = await this.getManifest(false);
    const entry = manifest.versions.find((v) => v.id === safeId);
    const versionDir = resolveInside(this.versionsDir, safeId);
    const versionJsonPath = resolveInside(versionDir, `${safeId}.json`);
    const clientJarPath = resolveInside(versionDir, `${safeId}.jar`);
    const rec = this.getInstalledRecord(safeId);
    const abi: TargetAbi = rec?.deviceAbi || 'arm64-v8a';

    const corrupted: IntegrityCheckResult['corruptedFiles'] = [];
    let checked = 0;
    let valid = 0;
    let missing = 0;

    // 1. Check version JSON (existence, SHA-1, and valid JSON syntax)
    checked += 1;
    const expectedJsonSha = entry?.sha1 || rec?.manifestSha1 || '';
    const jsonCheck = await verifyFileSha1(versionJsonPath, expectedJsonSha);
    let rawMeta: MojangVersionJson | null = null;
    if (!jsonCheck.ok) {
      if (jsonCheck.actual === null) missing += 1;
      corrupted.push({
        kind: 'version-json',
        path: `versions/${safeId}/${safeId}.json`,
        expectedSha1: expectedJsonSha,
        actualSha1: jsonCheck.actual,
        reason: jsonCheck.reason || (jsonCheck.actual === null ? 'File hilang' : 'SHA-1 tidak cocok (korup)'),
      });
    } else {
      try {
        rawMeta = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8')) as MojangVersionJson;
        valid += 1;
      } catch {
        corrupted.push({
          kind: 'version-json',
          path: `versions/${safeId}/${safeId}.json`,
          expectedSha1: expectedJsonSha,
          actualSha1: jsonCheck.actual,
          reason: 'Format JSON tidak valid (korup)',
        });
      }
    }

    if (!rawMeta) {
      const result: IntegrityCheckResult = {
        versionId: safeId,
        status: missing > 0 ? 'missing' : 'corrupted',
        checkedFiles: checked,
        validFiles: valid,
        missingFiles: missing,
        corruptedFiles: corrupted,
        checkedAt: new Date().toISOString(),
      };
      if (rec) {
        rec.integrityStatus = result.status;
        rec.readyToLaunch = false;
        rec.lastVerifiedAt = result.checkedAt;
        rec.corruptedFiles = corrupted.slice(0, 50).map((c) => ({
          kind: c.kind,
          path: c.path,
          expectedSha1: c.expectedSha1,
          actualSha1: c.actualSha1,
          reason: c.reason,
        }));
        this.saveInstalledRecord(rec);
      }
      return result;
    }

    const meta = await this.resolveVersionMetadataWithInheritance(rawMeta, manifest.versions);

    // 2. Check client JAR (size + SHA-1 + valid non-empty ZIP archive)
    if (meta.downloads?.client) {
      checked += 1;
      const clientCheck = await verifyFileSha1(
        clientJarPath,
        meta.downloads.client.sha1,
        meta.downloads.client.size || 0
      );
      if (!clientCheck.ok) {
        if (clientCheck.actual === null && !fs.existsSync(clientJarPath)) missing += 1;
        corrupted.push({
          kind: 'client-jar',
          path: `versions/${safeId}/${safeId}.jar`,
          expectedSha1: meta.downloads.client.sha1,
          actualSha1: clientCheck.actual,
          reason: clientCheck.reason || 'Client JAR hilang/korup',
          sizeBytes: meta.downloads.client.size,
        });
      } else {
        const zipCheck = await verifyZipReadable(clientJarPath);
        if (!zipCheck.ok) {
          corrupted.push({
            kind: 'client-jar',
            path: `versions/${safeId}/${safeId}.jar`,
            expectedSha1: meta.downloads.client.sha1,
            actualSha1: clientCheck.actual,
            reason: zipCheck.reason || 'Client JAR bukan arsip ZIP yang valid',
            sizeBytes: meta.downloads.client.size,
          });
        } else {
          valid += 1;
        }
      }
    }

    // 3. Check logging configuration (if declared in version JSON)
    const loggingFile = meta.logging?.client?.file;
    if (loggingFile && loggingFile.id) {
      const safeLogName = path.basename(loggingFile.id);
      const logPath = resolveInside(this.assetsLogConfigsDir, safeLogName);
      checked += 1;
      const logCheck = await verifyFileSha1(logPath, loggingFile.sha1 || '', loggingFile.size || 0);
      if (!logCheck.ok) {
        if (!fs.existsSync(logPath)) missing += 1;
        corrupted.push({
          kind: 'logging-config',
          path: `assets/log_configs/${safeLogName}`,
          expectedSha1: loggingFile.sha1 || '',
          actualSha1: logCheck.actual,
          reason: logCheck.reason || 'Logging configuration hilang/korup',
          sizeBytes: loggingFile.size,
        });
      } else {
        valid += 1;
      }
    }

    // 4. Check libraries & native classifier JARs (deduplicated, size + SHA-1)
    const seenLibPaths = new Set<string>();
    for (const lib of meta.libraries || []) {
      if (!isLibraryAllowed(lib.rules, abi)) continue;
      const art = lib.downloads?.artifact;
      if (art) {
        const rel = art.path || mavenNameToPath(lib.name);
        if (rel && !seenLibPaths.has(rel)) {
          seenLibPaths.add(rel);
          checked += 1;
          const full = resolveInside(this.librariesDir, rel);
          const check = await verifyFileSha1(full, art.sha1 || '', art.size || 0);
          if (!check.ok) {
            if (!fs.existsSync(full)) missing += 1;
            corrupted.push({
              kind: 'library',
              path: `libraries/${rel}`,
              expectedSha1: art.sha1 || '',
              actualSha1: check.actual,
              reason: check.reason || 'Library hilang/korup',
              sizeBytes: art.size,
            });
          } else {
            valid += 1;
          }
        }
      }

      const nativeKey = lib.natives?.linux;
      const nativeArt = nativeKey ? lib.downloads?.classifiers?.[nativeKey] : undefined;
      if (nativeArt) {
        const relNative = nativeArt.path || mavenNameToPath(`${lib.name}:${nativeKey}`);
        if (relNative && !seenLibPaths.has(relNative)) {
          seenLibPaths.add(relNative);
          checked += 1;
          const fullNative = resolveInside(this.librariesDir, relNative);
          const check = await verifyFileSha1(fullNative, nativeArt.sha1 || '', nativeArt.size || 0);
          if (!check.ok) {
            if (!fs.existsSync(fullNative)) missing += 1;
            corrupted.push({
              kind: 'native',
              path: `libraries/${relNative}`,
              expectedSha1: nativeArt.sha1 || '',
              actualSha1: check.actual,
              reason: check.reason || 'Native classifier hilang/korup',
              sizeBytes: nativeArt.size,
            });
          } else {
            valid += 1;
          }
        }
      }
    }

    // 5. Check asset index & deduplicated assets (size + SHA-1)
    let allAssetsComplete = false;
    if (meta.assetIndex) {
      const idxPath = resolveInside(this.assetsIndexesDir, `${meta.assetIndex.id}.json`);
      checked += 1;
      const idxCheck = await verifyFileSha1(idxPath, meta.assetIndex.sha1, meta.assetIndex.size || 0);
      if (!idxCheck.ok) {
        if (!fs.existsSync(idxPath)) missing += 1;
        corrupted.push({
          kind: 'asset-index',
          path: `assets/indexes/${meta.assetIndex.id}.json`,
          expectedSha1: meta.assetIndex.sha1,
          actualSha1: idxCheck.actual,
          reason: idxCheck.reason || 'Asset index hilang/korup',
          sizeBytes: meta.assetIndex.size,
        });
      } else {
        try {
          const idxData = JSON.parse(fs.readFileSync(idxPath, 'utf8')) as AssetIndexJson;
          valid += 1;
          const entries = Object.entries(idxData.objects || {});
          const checkEntries =
            rec?.assetScope === 'core'
              ? entries.filter(([key]) => isCoreAssetKey(key))
              : entries;
          const seen = new Set<string>();
          let missingInChecked = 0;
          for (const [name, obj] of checkEntries) {
            if (!obj?.hash) continue;
            const hash = obj.hash.toLowerCase();
            if (seen.has(hash)) continue;
            seen.add(hash);
            const objPath = resolveInside(this.assetsObjectsDir, hash.slice(0, 2), hash);
            checked += 1;
            const ok = await verifyFileSha1(objPath, hash, obj.size || 0);
            if (!ok.ok) {
              missingInChecked += 1;
              if (!fs.existsSync(objPath)) missing += 1;
              if (corrupted.length < 250) {
                corrupted.push({
                  kind: 'asset',
                  path: `assets/objects/${hash.slice(0, 2)}/${hash} (${name})`,
                  expectedSha1: hash,
                  actualSha1: ok.actual,
                  reason: ok.reason || 'Asset hilang/korup',
                  sizeBytes: obj.size,
                });
              }
            } else {
              valid += 1;
            }
          }
          allAssetsComplete = rec?.assetScope !== 'core' && missingInChecked === 0;
        } catch {
          corrupted.push({
            kind: 'asset-index',
            path: `assets/indexes/${meta.assetIndex.id}.json`,
            expectedSha1: meta.assetIndex.sha1,
            actualSha1: idxCheck.actual,
            reason: 'Format JSON asset index tidak valid (korup)',
            sizeBytes: meta.assetIndex.size,
          });
        }
      }
    } else {
      allAssetsComplete = true;
    }

    const status: InstallIntegrityState =
      corrupted.length === 0
        ? rec?.assetScope === 'core' || !allAssetsComplete
          ? 'partial'
          : 'installed'
        : 'corrupted';

    const now = new Date().toISOString();
    if (rec) {
      rec.integrityStatus = status;
      rec.readyToLaunch = status === 'installed' && corrupted.length === 0;
      rec.lastVerifiedAt = now;
      rec.corruptedFiles = corrupted.slice(0, 50).map((c) => ({
        kind: c.kind,
        path: c.path,
        expectedSha1: c.expectedSha1,
        actualSha1: c.actualSha1,
        reason: c.reason,
      }));
      this.saveInstalledRecord(rec);
    }

    this.log(
      corrupted.length === 0 ? 'info' : 'warn',
      `Verifikasi integritas ${safeId}: ${valid}/${checked} valid, ${corrupted.length} rusak/hilang (status=${status}).`
    );

    return {
      versionId: safeId,
      status,
      checkedFiles: checked,
      validFiles: valid,
      missingFiles: missing,
      corruptedFiles: corrupted,
      checkedAt: now,
    };
  }

  uninstallVersion(versionId: string): { removed: boolean; versionId: string; freedBytes: number } {
    const safeId = assertSafeVersionId(versionId);
    // Cancel any running job for this version first
    for (const job of this.listJobs()) {
      if (job.versionId === safeId && this.controllers.has(job.id)) {
        this.cancelJob(job.id);
      }
    }

    const rec = this.getInstalledRecord(safeId);
    const versionDir = resolveInside(this.versionsDir, safeId);
    const nativeDir = resolveInside(this.nativesDir, safeId);
    let freedBytes = 0;
    const calcDirSize = (dir: string): number => {
      if (!fs.existsSync(dir)) return 0;
      let sum = 0;
      try {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) sum += calcDirSize(full);
          else if (entry.isFile()) {
            try { sum += fs.statSync(full).size; } catch { /* ignore */ }
          }
        }
      } catch {
        // ignore
      }
      return sum;
    };

    let removed = false;
    if (fs.existsSync(versionDir)) {
      freedBytes += calcDirSize(versionDir);
      fs.rmSync(versionDir, { recursive: true, force: true });
      removed = true;
    }
    if (fs.existsSync(nativeDir)) {
      freedBytes += calcDirSize(nativeDir);
      fs.rmSync(nativeDir, { recursive: true, force: true });
    }
    if (removed && freedBytes === 0 && rec?.clientJarSize) {
      freedBytes = rec.clientJarSize;
    }

    if (this.getActiveVersionId() === safeId) {
      const remaining = this.listInstalled();
      const preferred = remaining.find((r) => r.integrityStatus === 'installed') || remaining[0];
      if (preferred) {
        this.setActiveVersionId(preferred.versionId);
      } else if (fs.existsSync(this.activeVersionPath)) {
        fs.unlinkSync(this.activeVersionPath);
      }
    }

    this.log('info', `Versi Minecraft ${safeId} dihapus dari penyimpanan lokal (${formatBytesHuman(freedBytes)} dibebaskan).`);
    return { removed, versionId: safeId, freedBytes };
  }
}
